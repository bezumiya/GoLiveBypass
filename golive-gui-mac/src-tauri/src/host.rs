//! O Mac de verdade: helper, Discord, rede, janela, diálogos e item de login.
use crate::backend::{Host, Phase};
use crate::discord;
use crate::helper::Helper;
use crate::http::{self, NetError, Request, Response};
use crate::paths;
use crate::proc::{run, DEFAULT};
use crate::proton::{Confgen, FetchOpts, FetchResult};
use crate::tunnel::{self, active_in_routes, parse_ping_ms, parse_trace, Action, ExitInfo, Failure};
use crate::updater::{self, Update};
use crate::vencord::{self, InjectError};
use objc2_foundation::NSLocale;
use objc2_service_management::{SMAppService, SMAppServiceStatus};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::thread::sleep;
use std::time::{Duration, Instant};
use tauri::menu::MenuItem;
use tauri::tray::TrayIcon;
use tauri::{AppHandle, Emitter, Manager, Theme, Wry};
use tauri_plugin_dialog::DialogExt;

/// Item de estado do menu da bandeja, atualizado a cada mudança.
pub struct Tray {
    pub icon: TrayIcon,
    pub status: MenuItem<Wry>,
}

pub struct MacHost {
    pub app: AppHandle,
    pub home: PathBuf,
    pub helper: Helper,
}

fn netstat(family: &str) -> String {
    run("/usr/sbin/netstat", &["-rn", "-f", family], None, DEFAULT).stdout
}

impl MacHost {
    fn confgen(&self) -> Confgen {
        Confgen::new(&self.helper.bin_dir, &paths::session(&self.home))
    }
}

/// Túnel simulado do recurso `sandbox`; nunca entra no app publicado.
static FAKE_TUNNEL: AtomicBool = AtomicBool::new(false);
const SANDBOX: bool = cfg!(feature = "sandbox");

impl Host for MacHost {
    fn emit(&self, channel: &str, payload: Value) {
        let _ = self.app.emit(channel, payload);
    }

    fn tray(&self, phase: Phase) {
        let app = self.app.clone();
        // Só agenda: quem chama pode estar com a thread principal esperando (suspensão e saída)
        let _ = self.app.run_on_main_thread(move || {
            let Some(tray) = app.try_state::<Tray>() else { return };
            let (label, tip) = match phase {
                Phase::Active => ("Bypass: ATIVO", "GoLiveBypass — ATIVO"),
                Phase::Pending => ("Bypass: desliga ao fechar o Discord", "GoLiveBypass — ATIVO"),
                Phase::Activating => ("Bypass: ligando…", "GoLiveBypass"),
                Phase::Deactivating => ("Bypass: desligando…", "GoLiveBypass"),
                Phase::Inactive => ("Bypass: inativo", "GoLiveBypass"),
            };
            let _ = tray.status.set_text(label);
            let _ = tray.icon.set_tooltip(Some(tip));
        });
    }

    fn tunnel(&self, action: Action) -> Result<(), Failure> {
        if SANDBOX {
            sleep(Duration::from_millis(700));
            FAKE_TUNNEL.store(action == Action::Up, SeqCst);
            return Ok(());
        }
        tunnel::run(&self.helper, action)
    }
    fn cleanup_stale_v6(&self) -> bool {
        if SANDBOX {
            return false;
        }
        self.helper.cleanup_stale_v6()
    }
    fn tunnel_in_routes(&self) -> bool {
        if SANDBOX {
            return FAKE_TUNNEL.load(SeqCst);
        }
        active_in_routes(&netstat("inet"))
    }
    fn online(&self) -> bool {
        netstat("inet").lines().any(|l| l.starts_with("default"))
    }
    fn wait_network(&self) {
        let until = Instant::now() + Duration::from_secs(30);
        while !self.online() && Instant::now() < until {
            sleep(Duration::from_secs(1));
        }
        // A rota pode aparecer antes de a rede responder
        sleep(Duration::from_secs(2));
    }

    fn discord_running(&self) -> bool {
        if SANDBOX {
            return false;
        }
        discord::is_running()
    }
    fn restart_discord(&self) {
        if SANDBOX {
            return;
        }
        discord::restart()
    }
    fn inject_vencord(&self, log: &dyn Fn(&str)) -> Option<Result<(), InjectError>> {
        if SANDBOX {
            return None;
        }
        let app = discord::locate(&self.home)?;
        Some(vencord::inject(&self.home, &app, &paths::data(&self.home).join("vencord"), log))
    }
    fn can_modify_discord(&self) -> bool {
        if SANDBOX {
            return true;
        }
        discord::locate(&self.home).is_some_and(|app| vencord::can_modify(&app).unwrap_or(false))
    }

    /// Como o Discord vê: www.cloudflare.com fica nos ranges tunelados.
    fn exit_info(&self, attempts: u32) -> Option<ExitInfo> {
        (0..attempts).find_map(|i| {
            if i > 0 {
                sleep(Duration::from_millis(1500));
            }
            parse_trace(&http::get_direct_v4("https://www.cloudflare.com/cdn-cgi/trace", Duration::from_secs(5))?)
        })
    }
    /// O gateway do Discord fica nos ranges tunelados, então mede o caminho real.
    fn ping(&self) -> Option<u32> {
        parse_ping_ms(&run("/sbin/ping", &["-c", "1", "-t", "3", "gateway.discord.gg"], None, DEFAULT).stdout)
    }
    fn discord_reachable(&self) -> bool {
        let url = "https://discord.com/api/v9/gateway";
        http::send(&Request { url, headers: &[], body: None, timeout: Duration::from_secs(8) }).is_ok()
    }

    fn fetch(&self, opts: &FetchOpts, progress: &dyn Fn(&str)) -> FetchResult {
        self.confgen().fetch(opts, progress)
    }
    fn check_plan(&self, username: &str) -> Option<Value> {
        self.confgen().check_plan(username)
    }
    fn check_update(&self) -> Option<Update> {
        updater::check(&self.version())
    }
    fn install_update(&self, update: &Update, progress: &dyn Fn(&str)) -> Result<(), String> {
        updater::install(update, progress)
    }
    fn open_url(&self, url: &str) {
        run("/usr/bin/open", &[url], None, DEFAULT);
    }

    /// Mesmo registro que o Electron usa no macOS 13+: a escolha continua valendo.
    fn login_item(&self) -> bool {
        if SANDBOX {
            return false;
        }
        unsafe { SMAppService::mainAppService().status() == SMAppServiceStatus::Enabled }
    }
    fn set_login_item(&self, on: bool) {
        if SANDBOX {
            return;
        }
        let service = unsafe { SMAppService::mainAppService() };
        let r = unsafe { if on { service.registerAndReturnError() } else { service.unregisterAndReturnError() } };
        if let Err(e) = r {
            self.emit("log", format!("Não consegui mudar a abertura no login: {}", e.localizedDescription()).into());
        }
    }
    fn set_theme(&self, theme: &str) {
        self.app.set_theme(match theme {
            "light" => Some(Theme::Light),
            "dark" => Some(Theme::Dark),
            _ => None,
        });
    }

    fn pick_conf(&self) -> Option<PathBuf> {
        self.app.dialog().file().add_filter("WireGuard", &["conf"]).blocking_pick_file()?.into_path().ok()
    }
    fn pick_save(&self) -> Option<PathBuf> {
        let mut d = self.app.dialog().file().add_filter("WireGuard", &["conf"]);
        d = d.set_directory(self.home.join("Downloads")).set_file_name("GoLiveBypass.conf");
        if let Some(w) = self.app.get_webview_window("main") {
            d = d.set_parent(&w);
        }
        d.blocking_save_file()?.into_path().ok()
    }

    fn version(&self) -> String {
        self.app.package_info().version.to_string()
    }
    fn meta(&self) -> Value {
        let zone = std::fs::read_link("/etc/localtime").unwrap_or_default().to_string_lossy().into_owned();
        json!({
            "plataforma": format!("darwin-{}", updater::arch()),
            "macos": run("/usr/bin/sw_vers", &["-productVersion"], None, DEFAULT).stdout.trim(),
            "tauri": tauri::VERSION,
            "locale": NSLocale::currentLocale().localeIdentifier().to_string(),
            "fuso": zone.split_once("zoneinfo/").map_or("?", |(_, z)| z),
        })
    }
    fn http(&self, request: &Request) -> Result<Response, NetError> {
        http::send(request)
    }
}
