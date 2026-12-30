use golivebypass_mac::backend::Backend;
use golivebypass_mac::helper::Helper;
use golivebypass_mac::host::{MacHost, Tray};
use golivebypass_mac::logger::{stamp, Level};
use golivebypass_mac::power::{self, PowerEvent};
use golivebypass_mac::{launch, paths, updater};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Duration;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::path::BaseDirectory;
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::{
    image::Image, AppHandle, Manager, RunEvent, State, TitleBarStyle, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry,
};

/// O macOS dá até 30 s para o app reagir à suspensão; derrubar o túnel leva ~2 s.
const SLEEP_WAIT: Duration = Duration::from_secs(15);

#[tauri::command]
async fn golive(backend: State<'_, Arc<Backend>>, channel: String, payload: Value) -> Result<Value, String> {
    #[cfg(feature = "sandbox")]
    if channel == "sandbox:log" {
        println!("{}", payload.as_str().unwrap_or_default());
        return Ok(Value::Null);
    }
    // Senha do roteiro: só pela entrada padrão, nunca em arquivo ou argumento
    #[cfg(feature = "sandbox")]
    if channel == "sandbox:secret" {
        let mut line = String::new();
        let _ = std::io::stdin().read_line(&mut line);
        return Ok(line.trim_end().into());
    }
    let backend = backend.inner().clone();
    tauri::async_runtime::spawn_blocking(move || backend.handle(&channel, payload)).await.map_err(|e| e.to_string())?
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Saída única: derruba o túnel e só então encerra.
fn quit(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        app.state::<Arc<Backend>>().shutdown();
        app.exit(0);
    });
}

fn on_power(app: &AppHandle, event: PowerEvent) {
    let app = app.clone();
    let backend = app.state::<Arc<Backend>>().inner().clone();
    let (tx, rx) = mpsc::channel();
    let wait = event != PowerEvent::Resume;
    thread::spawn(move || {
        match event {
            PowerEvent::Suspend => backend.suspend(),
            PowerEvent::Resume => backend.resume(),
            PowerEvent::Shutdown => backend.shutdown(),
        }
        let _ = tx.send(());
        // Se outro app cancelar o desligamento, este não pode ficar aberto recusando comandos
        if event == PowerEvent::Shutdown {
            app.exit(0);
        }
    });
    // Segura a suspensão até o túnel cair: sem isto o Mac dorme no meio
    if wait {
        let _ = rx.recv_timeout(SLEEP_WAIT);
    }
}

/// Editar precisa existir para copiar e colar funcionarem na janela. O Sair é nosso: o do
/// sistema encerra sem passar pela limpeza do túnel.
fn app_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let quit = MenuItemBuilder::with_id("quit", "Encerrar GoLiveBypass").accelerator("Cmd+Q").build(app)?;
    let main = SubmenuBuilder::new(app, "GoLiveBypass")
        .item(&PredefinedMenuItem::hide(app, Some("Ocultar GoLiveBypass"))?)
        .item(&PredefinedMenuItem::hide_others(app, Some("Ocultar Outros"))?)
        .separator()
        .item(&quit)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Editar")
        .item(&PredefinedMenuItem::undo(app, Some("Desfazer"))?)
        .item(&PredefinedMenuItem::redo(app, Some("Refazer"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some("Recortar"))?)
        .item(&PredefinedMenuItem::copy(app, Some("Copiar"))?)
        .item(&PredefinedMenuItem::paste(app, Some("Colar"))?)
        .item(&PredefinedMenuItem::select_all(app, Some("Selecionar Tudo"))?)
        .build()?;
    let window = SubmenuBuilder::new(app, "Janela")
        .item(&PredefinedMenuItem::minimize(app, Some("Minimizar"))?)
        .item(&PredefinedMenuItem::close_window(app, Some("Fechar"))?)
        .build()?;
    MenuBuilder::new(app).items(&[&main, &edit, &window]).build()
}

fn create_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let status = MenuItemBuilder::with_id("status", "Bypass: inativo").enabled(false).build(app)?;
    let open = MenuItemBuilder::with_id("open", "Abrir janela").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Sair").build(app)?;
    let menu = MenuBuilder::new(app).item(&status).separator().item(&open).separator().item(&quit).build()?;
    let png = app.path().resolve("tray/iconTemplate@2x.png", BaseDirectory::Resource)?;
    let icon = TrayIconBuilder::new().icon_templated(Image::from_path(png)?).tooltip("GoLiveBypass").menu(&menu).build(app)?;
    app.manage(Tray { icon, status });
    Ok(())
}

fn create_window(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("GoLiveBypass")
        .inner_size(420.0, 680.0)
        .min_inner_size(380.0, 520.0)
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        .transparent(true)
        .effects(EffectsBuilder::new().effect(Effect::UnderWindowBackground).state(EffectState::Active).build())
        .initialization_script(include_str!("../../src/bridge/bridge.js"))
        // Aberto no login, o app sobe só na barra de menu
        .visible(!launch::at_login())
        .on_navigation(|url| url.scheme() == "tauri")
        // Links externos (créditos, CAPTCHA) abrem no navegador, nunca numa janela do app
        .on_new_window(|url, _| {
            if cfg!(feature = "sandbox") {
                println!("ABRIRIA {url}");
            } else if url.scheme() == "https" {
                let _ = std::process::Command::new("/usr/bin/open").arg(url.as_str()).spawn();
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let home = PathBuf::from(std::env::var_os("HOME").ok_or("HOME não definido")?);
    let helper = Helper {
        bin_dir: app.path().resolve("bin", BaseDirectory::Resource)?,
        user: std::env::var("USER").unwrap_or_default(),
    };
    let backend = Backend::new(&home, Box::new(MacHost { app: app.clone(), home: home.clone(), helper }));
    backend.log.init(&paths::logs(&home));
    let version = app.package_info().version.to_string();
    backend.log.info("app", "inicio", &[("versao", version), ("tauri", tauri::VERSION.into()), ("arch", updater::arch().into())]);

    let log = backend.clone();
    std::panic::set_hook(Box::new(move |info| {
        log.log.write_at(&stamp(chrono::Local::now()), Level::Error, "app", &format!("pânico: {info}").replace('\n', " "), &[]);
        eprintln!("{info}");
    }));

    app.manage(backend.clone());
    app.set_menu(app_menu(app)?)?;
    create_tray(app)?;
    create_window(app)?;

    let on_event = app.clone();
    power::observe(move |e| on_power(&on_event, e));

    // kill e encerramento de sessão mandam SIGTERM: sem isto o túnel fica no ar
    let mut signals = signal_hook::iterator::Signals::new([signal_hook::consts::SIGTERM, signal_hook::consts::SIGINT])?;
    let handle = app.clone();
    thread::spawn(move || {
        if signals.forever().next().is_some() {
            quit(&handle);
        }
    });

    // Roteiro de teste da janela: GLB_SCRIPT aponta para um arquivo JavaScript
    #[cfg(feature = "sandbox")]
    if let Some(script) = std::env::var_os("GLB_SCRIPT").and_then(|p| std::fs::read_to_string(p).ok()) {
        let window = app.get_webview_window("main").unwrap();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(3));
            window.eval(script).unwrap();
        });
    }

    let timers = backend.clone();
    thread::spawn(move || timers.run_timers());
    thread::spawn(move || backend.startup(Duration::from_millis(1500)));
    Ok(())
}

fn main() {
    let context: tauri::Context = tauri::generate_context!();
    // Lido por scripts/release-mac.mjs e scripts/build-tauri.mjs para conferir o que foi empacotado
    if std::env::args().nth(1).as_deref() == Some("--build-info") {
        let info = serde_json::json!({
            "version": context.config().version,
            "updateRepo": golivebypass_mac::updater::repo(option_env!("GOLIVE_UPDATE_REPO")),
            "sandbox": cfg!(feature = "sandbox"),
        });
        println!("{info}");
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![golive])
        .setup(|app| setup(app.handle()))
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => show(app),
            "quit" => quit(app),
            _ => {}
        })
        .on_window_event(|w, e| {
            // Fechar esconde na barra de menu, não encerra o app
            if let WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .build(context)
        .expect("falha ao iniciar o GoLiveBypass")
        .run(|app, event| match event {
            RunEvent::Reopen { .. } => show(app),
            // Encerrar pelo Dock ou pelo sistema não passa pelo nosso menu
            RunEvent::Exit => app.state::<Arc<Backend>>().shutdown(),
            _ => {}
        });
}
