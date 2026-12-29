use crate::backend::*;
use crate::http::{NetError, Request, Response};
use crate::proton::{Chosen, FetchOpts, FetchResult, Mode, Route};
use crate::tunnel::{Action, ExitInfo, Failure};
use crate::updater::Update;
use crate::vencord::InjectError;
use crate::paths;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tempfile::TempDir;

const CONF: &str = "[Interface]\nPrivateKey = a\nAddress = 10.0.0.2/32\n[Peer]\nPublicKey = b\nEndpoint = 1.2.3.4:51820\n";

/// Mac de mentira: guarda o que o app fez e responde o que o teste mandar.
#[derive(Default)]
struct Mac {
    did: Mutex<Vec<String>>,
    events: Mutex<Vec<(String, Value)>>,
    routes_active: AtomicBool,
    discord: AtomicBool,
    fail_up: Mutex<Option<Failure>>,
    /// Sem limite quando None.
    fail_up_times: Mutex<Option<u32>>,
    fail_down: AtomicBool,
    route_dead: AtomicBool,
    offline: AtomicBool,
    fetch_error: Mutex<Option<String>>,
    fetches: Mutex<Vec<FetchOpts>>,
    inject: Mutex<Option<InjectError>>,
    slow_up: AtomicBool,
    update: Mutex<Option<Update>>,
    save_to: Mutex<Option<PathBuf>>,
    /// Quantas medidas da saída já tinham sido feitas quando o Discord reabriu.
    measures: AtomicU32,
    measures_at_restart: AtomicU32,
    /// Desativa enquanto a sonda da rota ainda espera resposta.
    deactivate_in_probe: Mutex<Option<Arc<Backend>>>,
    slow_down: AtomicBool,
}

#[derive(Clone)]
struct Fake(Arc<Mac>);

impl Fake {
    fn note(&self, s: impl Into<String>) { self.0.did.lock().unwrap().push(s.into()); }
}

impl Host for Fake {
    fn emit(&self, c: &str, p: Value) { self.0.events.lock().unwrap().push((c.into(), p)); }
    fn tray(&self, _: Phase) {}
    fn tunnel(&self, a: Action) -> Result<(), Failure> {
        self.note(a.arg());
        match a {
            Action::Up => {
                if self.0.slow_up.load(SeqCst) { thread::sleep(Duration::from_millis(150)); }
                if let Some(f) = self.0.fail_up.lock().unwrap().clone() {
                    let mut left = self.0.fail_up_times.lock().unwrap();
                    if *left != Some(0) {
                        *left = left.map(|n| n - 1);
                        return Err(f);
                    }
                }
                self.0.routes_active.store(true, SeqCst);
            }
            Action::Down => {
                if self.0.slow_down.load(SeqCst) { thread::sleep(Duration::from_secs(2)); }
                if self.0.fail_down.load(SeqCst) { return Err(Failure { error: "wg_failed".into(), detail: Some("preso".into()) }); }
                self.0.routes_active.store(false, SeqCst);
            }
        }
        Ok(())
    }
    fn cleanup_stale_v6(&self) -> bool { self.note("limpa-v6"); true }
    fn tunnel_in_routes(&self) -> bool { self.0.routes_active.load(SeqCst) }
    fn online(&self) -> bool { !self.0.offline.load(SeqCst) }
    fn wait_network(&self) { self.note("espera-rede"); }
    fn discord_running(&self) -> bool { self.0.discord.load(SeqCst) }
    fn restart_discord(&self) {
        self.note("reinicia-discord");
        self.0.measures_at_restart.store(self.0.measures.load(SeqCst), SeqCst);
    }
    fn inject_vencord(&self, _: &dyn Fn(&str)) -> Option<Result<(), InjectError>> {
        self.note("vencord");
        Some(self.0.inject.lock().unwrap().take().map_or(Ok(()), Err))
    }
    fn can_modify_discord(&self) -> bool { true }
    fn exit_info(&self, _: u32) -> Option<ExitInfo> {
        self.0.measures.fetch_add(1, SeqCst);
        if let Some(b) = self.0.deactivate_in_probe.lock().unwrap().take() {
            b.handle("tunnel:deactivate", json!({"now": true})).unwrap();
        }
        (!self.0.route_dead.load(SeqCst)).then(|| ExitInfo { ip: "203.0.113.5".into(), country: Some("US".into()) })
    }
    fn ping(&self) -> Option<u32> { Some(42) }
    fn discord_reachable(&self) -> bool { true }
    fn fetch(&self, o: &FetchOpts, progress: &dyn Fn(&str)) -> FetchResult {
        self.note(format!("proton {:?}", o.mode));
        self.0.fetches.lock().unwrap().push(o.clone());
        progress("andando");
        if let Some(e) = self.0.fetch_error.lock().unwrap().clone() { return FetchResult::fail(&e); }
        fs::write(&o.conf_out, CONF).unwrap();
        let route = Route { server: "US-FREE#2".into(), country: "US".into(), city: "M".into(), load: 1., ping_ms: Some(90.) };
        FetchResult { ok: true, chosen: Some(Chosen { server: o.server.clone().unwrap_or("US-FREE#2".into()), ping_ms: Some(90.), ..Default::default() }), routes: Some(vec![route]), ..Default::default() }
    }
    fn check_plan(&self, _: &str) -> Option<Value> { self.note("plano"); Some(json!({"status": "free", "maxTier": 0})) }
    fn check_update(&self) -> Option<Update> { self.0.update.lock().unwrap().clone() }
    fn install_update(&self, u: &Update, _: &dyn Fn(&str)) -> Result<(), String> { self.note(format!("instala {}", u.version)); Ok(()) }
    fn open_url(&self, u: &str) { self.note(format!("abre {u}")); }
    fn login_item(&self) -> bool { false }
    fn set_login_item(&self, on: bool) { self.note(format!("login {on}")); }
    fn set_theme(&self, t: &str) { self.note(format!("tema {t}")); }
    fn pick_conf(&self) -> Option<PathBuf> { None }
    fn pick_save(&self) -> Option<PathBuf> { self.0.save_to.lock().unwrap().clone() }
    fn version(&self) -> String { "1.0.0".into() }
    fn meta(&self) -> Value { json!({"plataforma": "darwin-x64"}) }
    fn http(&self, _: &Request) -> Result<Response, NetError> { Err(NetError::Timeout) }
}

struct T { b: Arc<Backend>, mac: Arc<Mac>, home: TempDir }

impl T {
    fn new(settings: Value) -> T {
        let home = tempfile::tempdir().unwrap();
        fs::create_dir_all(paths::session(home.path())).unwrap();
        fs::write(paths::settings(home.path()), settings.to_string()).unwrap();
        fs::write(paths::conf(home.path()), format!("{CONF}PersistentKeepalive = 25\n")).unwrap();
        let mac = Arc::new(Mac::default());
        T { b: Backend::new(home.path(), Box::new(Fake(mac.clone()))), mac, home }
    }
    fn login(self) -> T {
        fs::write(paths::session(self.home.path()).join("session.json"), r#"{"username":"u","expires_at":"2099-01-01T00:00:00Z"}"#).unwrap();
        self
    }
    fn call(&self, c: &str, p: Value) -> Value { self.b.handle(c, p).unwrap() }
    fn active(self) -> T { self.call("tunnel:activate", Value::Null); self.did(); self }
    fn did(&self) -> Vec<String> { std::mem::take(&mut *self.mac.did.lock().unwrap()) }
    fn settings(&self) -> Value { serde_json::from_str(&fs::read_to_string(paths::settings(self.home.path())).unwrap()).unwrap() }
    fn states(&self) -> Vec<String> {
        self.mac.events.lock().unwrap().iter().filter(|e| e.0 == "tunnel:state").map(|e| e.1["state"].as_str().unwrap().into()).collect()
    }
    fn logs(&self) -> String {
        self.mac.events.lock().unwrap().iter().filter(|e| e.0 == "log").map(|e| e.1.as_str().unwrap().to_string() + "\n").collect()
    }
    fn set(&self, f: &AtomicBool, v: bool) { f.store(v, SeqCst); }
}

#[test]
fn ativar_reinicia_o_discord_e_guarda_a_intencao() {
    let t = T::new(json!({"outra": 1}));
    assert_eq!(t.call("tunnel:activate", Value::Null), json!({"state": "active", "publicIp": "203.0.113.5"}));
    assert_eq!(t.did(), ["up", "reinicia-discord"]);
    assert_eq!(t.states(), ["activating", "active"]);
    assert_eq!(t.settings(), json!({"outra": 1, "lastTunnelState": "active"}));
    assert_eq!(t.call("tunnel:status", Value::Null), json!({"state": "active", "hasConfig": true, "busy": false}));
}

/// A frio, o servidor da Proton derruba as conexões por uns 5 s depois do handshake.
#[test]
fn discord_so_reabre_depois_de_o_tunel_responder() {
    let t = T::new(json!({}));
    t.call("tunnel:activate", Value::Null);
    assert_eq!(t.mac.measures_at_restart.load(SeqCst), 1);
}

#[test]
fn tunel_que_nao_responde_avisa_e_reabre_o_discord_assim_mesmo() {
    let t = T::new(json!({}));
    t.set(&t.mac.route_dead, true);
    assert_eq!(t.call("tunnel:activate", Value::Null), json!({"state": "active", "publicIp": null}));
    assert_eq!(t.did(), ["up", "reinicia-discord"]);
    assert!(t.logs().contains("O túnel subiu, mas ainda não responde"));
}

#[test]
fn falha_ao_ativar_nao_toca_no_discord() {
    let t = T::new(json!({}));
    *t.mac.fail_up.lock().unwrap() = Some(Failure { error: "handshake_timeout".into(), detail: None });
    assert_eq!(t.call("tunnel:activate", Value::Null), json!({"error": "handshake_timeout"}));
    assert_eq!(t.did(), ["up"]);
    assert_eq!(t.states(), ["activating", "inactive"]);
    assert!(t.logs().contains("Falha ao ativar: handshake_timeout"));
}

#[test]
fn vencord_so_com_opt_in_e_antes_de_reiniciar() {
    let t = T::new(json!({"vencordOptIn": true}));
    t.call("tunnel:activate", Value::Null);
    assert_eq!(t.did(), ["up", "vencord", "reinicia-discord"]);
    let t = T::new(json!({}));
    assert_eq!(t.call("vencord:retry", Value::Null), json!({"outcome": "disabled"}));
    assert!(t.did().is_empty());
    *t.mac.inject.lock().unwrap() = Some(InjectError::Denied);
    assert_eq!(t.call("vencord:setOptIn", json!({"enabled": true})), json!({"enabled": true, "outcome": "needs_permission"}));
}

#[test]
fn uma_operacao_por_vez() {
    let t = T::new(json!({}));
    t.set(&t.mac.slow_up, true);
    let b = t.b.clone();
    let h = thread::spawn(move || b.handle("tunnel:activate", Value::Null).unwrap());
    thread::sleep(Duration::from_millis(40));
    assert_eq!(t.call("tunnel:deactivate", json!({"now": true})), json!({"error": "busy"}));
    assert_eq!(t.call("tunnel:status", Value::Null)["busy"], true);
    assert_eq!(h.join().unwrap()["state"], "active");
}

#[test]
fn desativar_com_discord_aberto_espera_ele_fechar() {
    let t = T::new(json!({})).active();
    t.set(&t.mac.discord, true);
    assert_eq!(t.call("tunnel:deactivate", json!({"now": false})), json!({"state": "pending"}));
    assert_eq!(t.call("tunnel:status", Value::Null)["state"], "pending");
    assert_eq!(t.settings()["lastTunnelState"], "inactive");
    t.b.run_task(Task::Deferred);
    assert!(t.did().is_empty(), "Discord aberto: túnel fica");
    t.set(&t.mac.discord, false);
    t.b.run_task(Task::Deferred);
    t.b.run_task(Task::Deferred);
    assert_eq!(t.did(), ["down"]);
    assert_eq!(t.states().last().unwrap(), "inactive");
}

#[test]
fn reativar_cancela_a_espera_sem_derrubar() {
    let t = T::new(json!({})).active();
    t.set(&t.mac.discord, true);
    t.call("tunnel:deactivate", Value::Null);
    assert_eq!(t.call("tunnel:activate", Value::Null)["state"], "active");
    t.set(&t.mac.discord, false);
    t.b.run_task(Task::Deferred);
    assert!(t.did().is_empty());
}

#[test]
fn desativar_agora_reinicia_o_discord_aberto() {
    let t = T::new(json!({})).active();
    t.set(&t.mac.discord, true);
    assert_eq!(t.call("tunnel:deactivate", json!({"now": true})), json!({"state": "inactive"}));
    assert_eq!(t.did(), ["down", "reinicia-discord"]);
}

#[test]
fn falha_no_desligamento_adiado_aparece_na_tela() {
    let t = T::new(json!({})).active();
    t.set(&t.mac.discord, true);
    t.call("tunnel:deactivate", Value::Null);
    t.set(&t.mac.discord, false);
    t.set(&t.mac.fail_down, true);
    t.b.run_task(Task::Deferred);
    let ev = t.mac.events.lock().unwrap();
    let last = ev.iter().rev().find(|e| e.0 == "tunnel:state").unwrap();
    assert_eq!(last.1["state"], "active");
    assert!(last.1["error"].as_str().unwrap().contains("preso"));
}

#[test]
fn dormir_derruba_e_acordar_religa_sem_reiniciar_o_discord() {
    let t = T::new(json!({})).active();
    t.b.suspend();
    assert_eq!(t.did(), ["down"]);
    assert_eq!(t.settings()["lastTunnelState"], "active", "a intenção continua");
    t.b.resume();
    assert_eq!(t.did(), ["espera-rede", "up"]);
    t.b.resume();
    assert!(t.did().is_empty(), "só uma vez");
}

/// O Wi-Fi volta aos poucos: o primeiro handshake depois de acordar pode falhar.
#[test]
fn acordar_tenta_de_novo_se_o_tunel_nao_responder() {
    let t = T::new(json!({})).active();
    t.b.suspend();
    t.did();
    *t.mac.fail_up.lock().unwrap() = Some(Failure { error: "handshake_timeout".into(), detail: None });
    *t.mac.fail_up_times.lock().unwrap() = Some(2);
    t.b.resume();
    assert_eq!(t.did(), ["espera-rede", "up", "espera-rede", "up", "espera-rede", "up"]);
    assert_eq!(t.call("tunnel:status", Value::Null)["state"], "active");
}

#[test]
fn acordar_desiste_depois_de_tres_tentativas_e_nao_repete_outros_erros() {
    // Repetir um pedido de senha recusado abriria a janela de novo
    for (error, ups) in [("handshake_timeout", 3), ("user_cancelled", 1), ("wg_failed", 1)] {
        let t = T::new(json!({})).active();
        t.b.suspend();
        t.did();
        *t.mac.fail_up.lock().unwrap() = Some(Failure { error: error.into(), detail: None });
        t.b.resume();
        assert_eq!(t.did().iter().filter(|d| *d == "up").count(), ups, "{error}");
        assert_eq!(t.states().last().unwrap(), "inactive");
        assert!(t.logs().contains("Falha ao reativar após suspensão"));
        t.b.resume();
        assert!(t.did().is_empty(), "desistiu de vez");
    }
}

#[test]
fn dormir_com_desativacao_pendente_nao_religa() {
    let t = T::new(json!({})).active();
    t.set(&t.mac.discord, true);
    t.call("tunnel:deactivate", Value::Null);
    t.b.suspend();
    t.b.resume();
    assert_eq!(t.did(), ["down"]);
}

#[test]
fn dormir_desligado_nao_faz_nada() {
    let t = T::new(json!({}));
    t.b.suspend();
    t.b.resume();
    assert!(t.did().is_empty());
}

#[test]
fn sair_derruba_uma_vez_e_bloqueia_novas_operacoes() {
    let t = T::new(json!({})).active();
    t.b.shutdown();
    t.b.shutdown();
    assert_eq!(t.did(), ["down"]);
    assert_eq!(t.settings()["lastTunnelState"], "active", "volta ao reabrir");
    assert_eq!(t.call("tunnel:activate", Value::Null), json!({"error": "busy"}));
}

#[test]
fn sair_no_meio_da_ativacao_espera_e_derruba() {
    let t = T::new(json!({}));
    t.set(&t.mac.slow_up, true);
    let b = t.b.clone();
    let h = thread::spawn(move || b.handle("tunnel:activate", Value::Null));
    thread::sleep(Duration::from_millis(40));
    t.b.shutdown();
    let _ = h.join();
    assert!(!t.mac.routes_active.load(SeqCst));
    assert_eq!(t.did().iter().filter(|d| *d == "down").count(), 1);
}

#[test]
fn abertura_reconecta_quando_estava_ligado() {
    let t = T::new(json!({"lastTunnelState": "active"}));
    t.b.startup(Duration::ZERO);
    assert_eq!(t.did(), ["tema system", "up", "reinicia-discord"]);
}

#[test]
fn abertura_com_tunel_orfao() {
    let t = T::new(json!({"lastTunnelState": "inactive"}));
    t.set(&t.mac.routes_active, true);
    t.b.startup(Duration::ZERO);
    assert_eq!(t.did(), ["tema system", "down"]);
    let t = T::new(json!({"lastTunnelState": "inactive"}));
    t.set(&t.mac.routes_active, true);
    t.set(&t.mac.discord, true);
    t.b.startup(Duration::ZERO);
    assert_eq!(t.did(), ["tema system"]);
    assert_eq!(t.states(), ["pending"]);
}

#[test]
fn abertura_limpa_sobras_de_ipv6_e_libera_o_botao() {
    let t = T::new(json!({}));
    t.b.startup(Duration::ZERO);
    assert_eq!(t.did(), ["tema system", "limpa-v6"]);
    assert_eq!(t.states(), ["inactive"]);
}

#[test]
fn abertura_normaliza_conf_antigo() {
    let t = T::new(json!({}));
    fs::write(paths::conf(t.home.path()), format!("{CONF}AllowedIPs = 0.0.0.0/0\n")).unwrap();
    t.b.startup(Duration::ZERO);
    let c = fs::read_to_string(paths::conf(t.home.path())).unwrap();
    assert!(c.contains("162.159.0.0/16") && c.contains("PersistentKeepalive = 25") && !c.contains("0.0.0.0/0"));
}

#[test]
fn rota_morta_troca_de_servidor_sem_reiniciar_o_discord() {
    let t = T::new(json!({"protonServer": {"server": "US-FREE#1", "country": "US", "city": "X"}})).login().active();
    t.set(&t.mac.route_dead, true);
    t.b.run_task(Task::Failover);
    t.b.run_task(Task::Failover);
    assert!(t.did().is_empty());
    t.b.run_task(Task::Failover);
    assert_eq!(t.did(), ["proton Auto", "down", "up"]);
    assert_eq!(t.mac.fetches.lock().unwrap()[0].exclude, ["US-FREE#1"]);
    assert_eq!(t.settings()["protonServer"]["server"], "US-FREE#2");
    assert!(t.mac.events.lock().unwrap().iter().any(|e| e.0 == "proton:route" && e.1["server"] == "US-FREE#2"));
}

#[test]
fn desativar_durante_a_sonda_cancela_a_troca_de_rota() {
    let t = T::new(json!({})).login().active();
    t.set(&t.mac.route_dead, true);
    t.b.run_task(Task::Failover);
    t.b.run_task(Task::Failover);
    *t.mac.deactivate_in_probe.lock().unwrap() = Some(t.b.clone());
    t.b.run_task(Task::Failover);
    assert_eq!(t.did(), ["down"]);
    assert!(!t.mac.routes_active.load(SeqCst));
}

#[test]
fn sair_nao_espera_para_sempre_o_tunel_cair() {
    let t = T::new(json!({})).active();
    t.set(&t.mac.slow_down, true);
    let start = Instant::now();
    t.b.shutdown_within(Duration::from_millis(100));
    assert!(start.elapsed() < Duration::from_secs(1));
}

#[test]
fn nao_troca_de_rota_quando_nao_deve() {
    let run = |s: Value, login: bool, offline: bool| {
        let t = T::new(s);
        let t = if login { t.login() } else { t }.active();
        t.set(&t.mac.route_dead, true);
        t.set(&t.mac.offline, offline);
        for _ in 0..6 { t.b.run_task(Task::Failover); }
        t.did()
    };
    let none: Vec<String> = vec![];
    assert_eq!(run(json!({"autoFailover": false}), true, false), none);
    assert_eq!(run(json!({"protonRoutePreference": "manual"}), true, false), none);
    assert_eq!(run(json!({"connectionMode": "conf"}), true, false), none);
    assert_eq!(run(json!({}), false, false), none);
    assert_eq!(run(json!({}), true, true), none, "sem internet o problema não é a rota");
}

#[test]
fn troca_que_nao_acha_rota_mantem_o_tunel() {
    let t = T::new(json!({})).login().active();
    t.set(&t.mac.route_dead, true);
    *t.mac.fetch_error.lock().unwrap() = Some("timeout".into());
    for _ in 0..3 { t.b.run_task(Task::Failover); }
    assert_eq!(t.did(), ["proton Auto"]);
    assert!(t.logs().contains("Troca de rota falhou: timeout"));
}

#[test]
fn tarefas_periodicas_seguem_o_estado() {
    let t = T::new(json!({}));
    let now = Instant::now();
    let later = |s| now + Duration::from_secs(s);
    assert!(t.b.due(later(3600)).is_empty(), "desligado não sonda nada");
    t.call("tunnel:activate", Value::Null);
    assert_eq!(t.b.due(later(0)), []);
    assert_eq!(t.b.due(later(1)), [Task::Traffic]);
    assert_eq!(t.b.due(later(5)), []);
    assert_eq!(t.b.due(later(20)), [Task::Traffic, Task::Failover]);
    t.set(&t.mac.discord, true);
    t.call("tunnel:deactivate", Value::Null);
    assert_eq!(t.b.due(later(40)), [Task::Traffic, Task::Deferred], "pendente não troca de rota");
    t.b.run_task(Task::Traffic);
    assert!(t.mac.events.lock().unwrap().iter().any(|e| e.0 == "tunnel:traffic" && e.1 == json!({"pingMs": 42})));
    assert!(t.b.due(later(6 * 3600 + 60)).contains(&Task::Update));
}

#[test]
fn login_proton_grava_o_conf_e_a_rota() {
    let t = T::new(json!({}));
    let r = t.call("proton:fetch", json!({"username": "a", "password": "p", "mode": "rm -rf", "server": "US-FREE#1"}));
    assert_eq!((&r["ok"], &r["routes"][0]["server"]), (&json!(true), &json!("US-FREE#2")));
    let f = t.mac.fetches.lock().unwrap()[0].clone();
    assert_eq!((f.mode, f.password.as_deref()), (Mode::Auto, Some("p")));
    assert!(!f.conf_out.exists(), "o conf bruto sai do disco");
    assert!(fs::read_to_string(paths::conf(t.home.path())).unwrap().contains("AllowedIPs = 162.159.0.0/16"));
    assert_eq!(t.settings()["connectionMode"], "proton");
    assert_eq!(t.call("proton:routes", Value::Null)["current"]["server"], "US-FREE#1");
    let log = t.b.log.recent();
    assert!(log.contains("servidor ótimo selecionado | server=US-FREE#1 ping=90"), "{log}");
}

#[test]
fn escolha_manual_vira_preferencia_e_catalogo_nao_mexe_no_conf() {
    let t = T::new(json!({}));
    t.call("proton:fetch", json!({"username": "a", "mode": "manual", "server": "US-FREE#1"}));
    assert_eq!(t.settings()["protonRoutePreference"], "manual");
    let t = T::new(json!({"connectionMode": "conf"}));
    t.call("proton:fetch", json!({"username": "a", "mode": "catalog"}));
    assert_eq!(t.settings(), json!({"connectionMode": "conf"}));
}

#[test]
fn preferencias() {
    let t = T::new(json!({}));
    assert_eq!(t.call("settings:get", Value::Null), json!({"openAtLogin": false, "devMode": false, "theme": "system", "routePreference": "auto", "autoFailover": true, "connectionMode": "proton", "askRoutePreference": true}));
    let r = t.call("settings:set", json!({"openAtLogin": true, "devMode": "sim", "theme": "dark", "routePreference": "qualquer", "extra": 1}));
    assert_eq!((&r["theme"], &r["devMode"], &r["askRoutePreference"]), (&json!("dark"), &json!(false), &json!(true)));
    assert_eq!(t.did(), ["login true", "tema dark"]);
    assert_eq!(t.settings(), json!({"theme": "dark"}));
    assert_eq!(t.call("settings:set", json!({"routePromptAnswered": true}))["askRoutePreference"], false);
    for (s, ask) in [(json!({"protonServer": {}}), true), (json!({"protonServer": {"server": "x"}}), false), (json!({"connectionMode": "conf"}), false), (json!({"protonRoutePreference": "auto"}), false)] {
        assert_eq!(T::new(s.clone()).call("settings:get", Value::Null)["askRoutePreference"], ask, "{s}");
    }
}

#[test]
fn celular_exige_conta_e_a_janela_nao_escolhe_o_destino() {
    let t = T::new(json!({}));
    assert_eq!(t.call("phone:generate", json!({"delivery": "qr"}))["error"], "not_eligible");
    let t = t.login();
    assert_eq!(t.call("phone:generate", json!({"delivery": "email"}))["error"], "unknown");
    let r = t.call("phone:generate", json!({"delivery": "file"}));
    assert_eq!((&r["ok"], r.get("qr")), (&json!(true), None));
    assert_eq!(t.mac.fetches.lock().unwrap()[0].username, "u");
    assert!(t.settings()["phoneConf"]["server"].is_string());
    assert_eq!(t.call("phone:save", json!({"path": "/etc/passwd"}))["error"], "cancelled");
    let dest = t.home.path().join("x.conf");
    *t.mac.save_to.lock().unwrap() = Some(dest.clone());
    assert_eq!(t.call("phone:save", Value::Null), json!({"ok": true, "path": dest}));
    assert_eq!(t.call("phone:status", Value::Null)["savedPaths"], json!([dest]));
    assert_eq!(t.call("phone:deleteSaved", Value::Null), json!({"ok": true}));
}

#[test]
fn atualizacao_so_instala_a_versao_que_o_aviso_mostra() {
    let t = T::new(json!({}));
    assert_eq!(t.call("app:checkUpdate", Value::Null), json!({"available": false, "currentVersion": "1.0.0"}));
    assert_eq!(t.call("app:downloadUpdate", Value::Null)["ok"], false);
    *t.mac.update.lock().unwrap() = Some(Update { version: "1.1.0".into(), url: "https://x".into(), sha256: "a".into() });
    assert_eq!(t.call("app:checkUpdate", Value::Null)["latestVersion"], "1.1.0");
    assert_eq!(t.call("app:downloadUpdate", json!({"version": "1.0.5"}))["update"]["latestVersion"], "1.1.0");
    assert!(t.did().is_empty());
    assert_eq!(t.call("app:downloadUpdate", json!({"version": "1.1.0"})), json!({"ok": true}));
    assert_eq!(t.did(), ["instala 1.1.0"]);
}

#[test]
fn plano_em_cache_e_logout_limpa() {
    let t = T::new(json!({})).login();
    t.call("proton:plan", Value::Null);
    assert_eq!(t.call("proton:plan", Value::Null)["plan"]["status"], "free");
    assert_eq!(t.did(), ["plano"]);
    t.call("proton:plan", json!({"force": true}));
    assert_eq!(t.did(), ["plano"]);
    t.call("proton:logout", Value::Null);
    assert_eq!(t.call("proton:account", Value::Null), Value::Null);
    assert_eq!(t.call("proton:plan", Value::Null), json!({"plan": null}));
}

#[test]
fn restaurar_rede_e_reiniciar() {
    let t = T::new(json!({})).active();
    assert_eq!(t.call("tunnel:restart", Value::Null)["state"], "active");
    assert_eq!(t.did(), ["down", "up", "reinicia-discord"]);
    assert_eq!(t.call("tunnel:restoreNetwork", Value::Null), json!({"ok": true, "online": true}));
    t.set(&t.mac.fail_down, true);
    assert_eq!(t.call("tunnel:restoreNetwork", Value::Null), json!({"ok": false, "error": "wg_failed", "detail": "preso"}));
}

#[test]
fn conf_importado_muda_o_modo_e_canal_desconhecido_falha() {
    let t = T::new(json!({}));
    assert_eq!(t.call("config:import", json!({"rawText": CONF})), json!({"ok": true, "errors": [], "warnings": []}));
    assert_eq!(t.settings()["connectionMode"], "conf");
    assert_eq!(t.call("config:import", json!({"rawText": "x"}))["ok"], false);
    assert!(t.b.handle("canal:invalido", Value::Null).is_err());
}

#[test]
fn reabrir_depois_de_um_crash_adota_o_tunel_vivo_sem_reiniciar_o_discord() {
    let t = T::new(json!({"lastTunnelState": "active"}));
    t.set(&t.mac.routes_active, true);
    t.b.startup(Duration::ZERO);
    assert_eq!(t.did(), ["tema system"]);
    assert_eq!(t.states(), ["active"]);
    let t = T::new(json!({"lastTunnelState": "active"}));
    t.set(&t.mac.routes_active, true);
    t.set(&t.mac.route_dead, true);
    t.b.startup(Duration::ZERO);
    assert_eq!(t.did(), ["tema system", "up", "reinicia-discord"], "túnel morto é refeito");
}

#[test]
fn preferencias_ilegiveis_nao_derrubam_o_app() {
    let t = T::new(json!({}));
    fs::write(paths::settings(t.home.path()), "{quebrado").unwrap();
    assert_eq!(t.call("settings:get", Value::Null)["theme"], "system");
    t.call("settings:set", json!({"devMode": true}));
    assert_eq!(t.settings(), json!({"devMode": true}));
}
