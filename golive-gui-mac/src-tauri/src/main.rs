mod power;

use serde_json::{json, Value};
use tauri::{
    image::Image,
    menu::{MenuBuilder, MenuItemBuilder},
    path::BaseDirectory,
    tray::TrayIconBuilder,
    window::{Effect, EffectState, EffectsBuilder},
    AppHandle, Manager, TitleBarStyle, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

/// PROTÓTIPO: respostas fixas. Não lê dados do usuário nem toca no túnel.
#[tauri::command]
fn golive(app: AppHandle, channel: &str, payload: Value) -> Result<Value, String> {
    let _ = payload;
    if channel == "settings:get" {
        mark("tela");
    }
    Ok(match channel {
        "app:info" => json!({ "version": app.package_info().version.to_string() }),
        "tunnel:status" => json!({ "state": "inactive", "hasConfig": false, "busy": false }),
        "settings:get" => json!({
            "openAtLogin": false, "devMode": false, "theme": "system", "routePreference": "auto",
            "autoFailover": true, "connectionMode": "proton", "askRoutePreference": false
        }),
        "app:checkUpdate" => json!({ "available": false, "currentVersion": "0" }),
        "vencord:getOptIn" => json!({ "enabled": false }),
        "proton:account" | "proton:routes" | "tunnel:exit" => Value::Null,
        other => return Err(format!("não implementado no protótipo: {other}")),
    })
}

/// Marca de tempo para medir a abertura (só com GLB_BENCH definido).
fn mark(what: &str) {
    if std::env::var_os("GLB_BENCH").is_some() {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap();
        println!("MARK {what} {}", now.as_millis());
    }
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .invoke_handler(tauri::generate_handler![golive])
        .setup(|app| {
            power::observe(|e| println!("ENERGIA {e:?}"));

            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("GoLiveBypass")
                .inner_size(420.0, 680.0)
                .min_inner_size(380.0, 520.0)
                .title_bar_style(TitleBarStyle::Overlay)
                .hidden_title(true)
                .transparent(true)
                .effects(EffectsBuilder::new().effect(Effect::UnderWindowBackground).state(EffectState::Active).build())
                .initialization_script(include_str!("../../src/bridge/bridge.js"))
                .build()?;

            let open = MenuItemBuilder::with_id("open", "Abrir janela").build(app)?;
            let quit = MenuItemBuilder::with_id("quit", "Sair").build(app)?;
            let menu = MenuBuilder::new(app).item(&open).separator().item(&quit).build()?;
            let icon = app.path().resolve("tray/iconTemplate@2x.png", BaseDirectory::Resource)?;
            TrayIconBuilder::new()
                .icon_templated(Image::from_path(icon)?)
                .menu(&menu)
                .on_menu_event(|app, e| match e.id().as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|w, e| {
            // Fechar esconde na barra de menu, não encerra o app
            if let WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("falha ao iniciar o GoLiveBypass");
}
