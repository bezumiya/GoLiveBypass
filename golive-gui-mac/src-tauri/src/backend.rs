//! Coordena túnel, Proton, Vencord e preferências. A janela fala com ele pelos canais de
//! `handle`; tudo que toca o sistema passa por `Host`, que os testes trocam por um falso.
use crate::config;
use crate::http::{NetError, Request, Response};
use crate::logger::{stamp, Logger};
use crate::paths;
use crate::phone::PhoneService;
use crate::proton::{clear_account, saved_account, Chosen, FetchOpts, FetchResult, Mode};
use crate::report::{self, level_of, record};
use crate::tunnel::{Action, ExitInfo, Failure, Failures};
use crate::updater::Update;
use crate::vencord::InjectError;
use chrono::{Local, SecondsFormat, Utc};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{mpsc, Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

const TRAFFIC: Duration = Duration::from_secs(10);
const FAILOVER: Duration = Duration::from_secs(15);
const DEFERRED: Duration = Duration::from_secs(10);
const UPDATE: Duration = Duration::from_secs(6 * 3600);
const PLAN_CACHE: Duration = Duration::from_secs(30 * 60);
/// Sair espera a operação em andamento até este prazo; depois derruba o túnel assim mesmo.
const QUIT_WAIT: Duration = Duration::from_secs(45);
/// Tentativas de religar ao acordar: o Wi-Fi volta aos poucos.
const WAKE_TRIES: u32 = 3;
/// Prazo da saída inteira, com o pedido de senha que o macOS pode mostrar ao derrubar o túnel.
const QUIT_TOTAL: Duration = Duration::from_secs(90);
const APP_MANAGEMENT_PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_AppBundles";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Inactive,
    Active,
    /// Desliga quando o Discord fechar.
    Pending,
    Activating,
    Deactivating,
}

impl Phase {
    fn name(self) -> &'static str {
        match self {
            Phase::Inactive => "inactive",
            Phase::Active => "active",
            Phase::Pending => "pending",
            Phase::Activating => "activating",
            Phase::Deactivating => "deactivating",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Task {
    Traffic,
    Failover,
    Deferred,
    Update,
}

/// O Mac: comandos, rede, janela e diálogos.
pub trait Host: Send + Sync + 'static {
    /// Evento para a janela. Não pode esperar a thread principal.
    fn emit(&self, channel: &str, payload: Value);
    fn tray(&self, phase: Phase);
    fn tunnel(&self, action: Action) -> Result<(), Failure>;
    fn cleanup_stale_v6(&self) -> bool;
    fn tunnel_in_routes(&self) -> bool;
    fn online(&self) -> bool;
    fn wait_network(&self);
    fn discord_running(&self) -> bool;
    fn restart_discord(&self);
    /// None quando o Discord não está instalado.
    fn inject_vencord(&self, log: &dyn Fn(&str)) -> Option<Result<(), InjectError>>;
    fn can_modify_discord(&self) -> bool;
    fn exit_info(&self, attempts: u32) -> Option<ExitInfo>;
    fn ping(&self) -> Option<u32>;
    fn discord_reachable(&self) -> bool;
    fn fetch(&self, opts: &FetchOpts, progress: &dyn Fn(&str)) -> FetchResult;
    fn check_plan(&self, username: &str) -> Option<Value>;
    fn check_update(&self) -> Option<Update>;
    fn install_update(&self, update: &Update, progress: &dyn Fn(&str)) -> Result<(), String>;
    fn open_url(&self, url: &str);
    fn login_item(&self) -> bool;
    fn set_login_item(&self, on: bool);
    fn set_theme(&self, theme: &str);
    fn pick_conf(&self) -> Option<PathBuf>;
    fn pick_save(&self) -> Option<PathBuf>;
    fn version(&self) -> String;
    fn meta(&self) -> Value;
    fn http(&self, request: &Request) -> Result<Response, NetError>;
}

struct State {
    active: bool,
    /// Desativação adiada: o túnel cai quando o Discord fechar.
    deferred: bool,
    /// Túnel derrubado pela suspensão: volta sozinho ao acordar.
    resume: bool,
    failures: Failures,
    traffic_due: Option<Instant>,
    failover_due: Option<Instant>,
    deferred_due: Instant,
    update_due: Instant,
    running: HashSet<Task>,
    update: Option<Update>,
    plan: Option<(String, Option<Value>, Instant)>,
}

/// Operação exclusiva do túnel. `seq` muda a cada uma, para descartar leituras antigas.
#[derive(Default)]
struct Op {
    busy: bool,
    seq: u64,
}

pub struct Backend {
    pub log: Logger,
    home: PathBuf,
    host: Box<dyn Host>,
    st: Mutex<State>,
    op: Mutex<Op>,
    op_done: Condvar,
    settings: Mutex<()>,
    /// Uma busca Proton por vez: a da tela, a do celular e a da troca de rota gravam a mesma sessão.
    proton_busy: AtomicBool,
    phone: PhoneService,
    quit: Mutex<bool>,
    started: Instant,
}

struct OpGuard<'a>(&'a Backend);
impl Drop for OpGuard<'_> {
    fn drop(&mut self) {
        lock(&self.0.op).busy = false;
        self.0.op_done.notify_all();
    }
}

struct Slot<'a>(&'a AtomicBool);
impl<'a> Slot<'a> {
    fn take(flag: &'a AtomicBool) -> Option<Self> {
        (!flag.swap(true, SeqCst)).then_some(Slot(flag))
    }
}
impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0.store(false, SeqCst);
    }
}

/// Um pânico numa operação não pode travar o app inteiro: o estado continua utilizável.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn busy() -> Value {
    json!({ "error": "busy" })
}

fn string(v: &Value, max: usize) -> Option<String> {
    v.as_str().filter(|s| s.chars().count() <= max).map(String::from)
}

impl Backend {
    pub fn new(home: &Path, host: Box<dyn Host>) -> Arc<Self> {
        let now = Instant::now();
        Arc::new(Backend {
            log: Logger::default(),
            home: home.into(),
            host,
            st: Mutex::new(State {
                active: false,
                deferred: false,
                resume: false,
                failures: Failures::default(),
                traffic_due: None,
                failover_due: None,
                deferred_due: now,
                update_due: now + UPDATE,
                running: HashSet::new(),
                update: None,
                plan: None,
            }),
            op: Mutex::default(),
            op_done: Condvar::new(),
            settings: Mutex::default(),
            proton_busy: AtomicBool::new(false),
            phone: PhoneService::new(home),
            quit: Mutex::new(false),
            started: now,
        })
    }

    fn st(&self) -> MutexGuard<'_, State> {
        lock(&self.st)
    }

    // ─── Preferências ────────────────────────────────────────────────────────

    fn load(&self) -> Map<String, Value> {
        fs::read_to_string(paths::settings(&self.home))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    /// Mescla o patch. Grava ao lado e troca: uma queda no meio não corrompe o arquivo.
    fn save(&self, patch: Value) {
        let _lock = lock(&self.settings);
        let mut all = self.load();
        all.extend(patch.as_object().cloned().unwrap_or_default());
        let path = paths::settings(&self.home);
        let tmp = path.with_extension("json.tmp");
        let written = config::ensure_data_dir(&self.home)
            .and_then(|_| fs::write(&tmp, serde_json::to_string_pretty(&all).unwrap()))
            .and_then(|_| fs::rename(&tmp, &path));
        if let Err(e) = written {
            self.log.warn("app", "não consegui gravar as preferências", &[("erro", e.to_string())]);
        }
    }

    fn proton_mode(s: &Map<String, Value>) -> bool {
        s.get("connectionMode").and_then(Value::as_str).unwrap_or("proton") == "proton"
    }

    fn account(&self) -> Option<crate::proton::Account> {
        saved_account(&paths::session(&self.home))
    }

    // ─── Estado e avisos ─────────────────────────────────────────────────────

    /// Painel de log da janela e gui.log.
    fn say(&self, msg: impl AsRef<str>) {
        let msg = msg.as_ref();
        self.log.write_at(&stamp(Local::now()), level_of(msg), "app", msg, &[]);
        self.host.emit("log", msg.into());
    }

    fn phase(&self) -> Phase {
        let st = self.st();
        match (st.active, st.deferred) {
            (false, _) => Phase::Inactive,
            (true, true) => Phase::Pending,
            (true, false) => Phase::Active,
        }
    }

    fn push(&self) {
        self.push_phase(self.phase(), None);
    }

    /// `error` mostra o Restaurar internet quando a falha não veio de um clique.
    fn push_phase(&self, phase: Phase, error: Option<&str>) {
        let mut payload = json!({ "state": phase.name() });
        if let Some(e) = error {
            payload["error"] = e.into();
        }
        let now = Instant::now();
        {
            let mut st = self.st();
            match phase {
                Phase::Active | Phase::Pending => st.traffic_due = st.traffic_due.or(Some(now)),
                Phase::Inactive => st.traffic_due = None,
                _ => {}
            }
            if phase != Phase::Active {
                st.failover_due = None;
            } else if st.failover_due.is_none() {
                st.failures.reset();
                st.failover_due = Some(now + FAILOVER);
            }
        }
        self.host.emit("tunnel:state", payload);
        self.host.tray(phase);
    }

    // ─── Operações do túnel ──────────────────────────────────────────────────

    /// Uma por vez; um pedido durante outra recebe None.
    fn exclusive<T>(&self, f: impl FnOnce() -> T) -> Option<T> {
        {
            let mut op = lock(&self.op);
            if op.busy {
                return None;
            }
            op.busy = true;
            op.seq += 1;
        }
        let _guard = OpGuard(self);
        Some(f())
    }

    fn busy(&self) -> bool {
        lock(&self.op).busy
    }

    /// Sobe o túnel e reinicia o Discord para ele reconectar por dentro.
    fn bring_up(&self) -> Result<Value, Failure> {
        self.host.tunnel(Action::Up)?;
        {
            let mut st = self.st();
            st.active = true;
            st.resume = false;
        }
        self.save(json!({ "lastTunnelState": "active" }));
        // Antes do restart, para o Discord já subir com o Vencord
        if self.vencord_opt_in() {
            self.inject_vencord();
        }
        // A frio, o servidor da Proton derruba as conexões por uns 5 s depois do handshake:
        // reabrir o Discord nesse intervalo faz ele começar com erro de rede
        let ip = self.host.exit_info(4).map(|e| e.ip);
        if ip.is_none() {
            self.say("O túnel subiu, mas ainda não responde; reabrindo o Discord assim mesmo.");
        }
        self.host.restart_discord();
        Ok(json!({ "state": "active", "publicIp": ip }))
    }

    fn mark_down(&self, forget: bool) {
        let mut st = self.st();
        st.active = false;
        st.deferred = false;
        if forget {
            st.resume = false;
            drop(st);
            self.save(json!({ "lastTunnelState": "inactive" }));
        }
    }

    pub fn activate(&self) -> Value {
        self.exclusive(|| {
            // Desativação adiada e túnel ainda no ar: basta cancelar a espera
            if self.phase() == Phase::Pending {
                self.st().deferred = false;
                self.save(json!({ "lastTunnelState": "active" }));
                self.push();
                return json!({ "state": "active", "publicIp": null });
            }
            self.push_phase(Phase::Activating, None);
            let r = self.bring_up();
            match &r {
                Ok(_) => {
                    let server = self.load().get("protonServer").and_then(|s| s["server"].as_str().map(String::from));
                    let server = server.unwrap_or("conf importada".into());
                    self.log.info("tunnel", "ativacao concluida", &[("servidor", server)]);
                }
                Err(e) => {
                    self.log.warn("tunnel", "ativacao falhou", &[("erro", e.to_string())]);
                    self.say(format!("Falha ao ativar: {e}"));
                }
            }
            self.push();
            r.unwrap_or_else(|e| e.json())
        })
        .unwrap_or_else(busy)
    }

    fn deactivate(&self, now: bool) -> Value {
        self.exclusive(|| {
            if !now && self.st().active && self.host.discord_running() {
                {
                    let mut st = self.st();
                    st.deferred = true;
                    st.deferred_due = Instant::now() + DEFERRED;
                    st.resume = false;
                }
                self.save(json!({ "lastTunnelState": "inactive" }));
                self.push();
                self.say("Desativação pendente: o túnel desliga quando você fechar o Discord.");
                return json!({ "state": "pending" });
            }
            self.st().deferred = false;
            self.push_phase(Phase::Deactivating, None);
            let r = self.host.tunnel(Action::Down);
            match &r {
                Ok(()) => {
                    self.mark_down(true);
                    // Aberto, ele ficaria preso às conexões do túnel
                    if self.host.discord_running() {
                        self.host.restart_discord();
                    }
                }
                Err(e) => self.say(format!("Falha ao desativar: {e}")),
            }
            self.push();
            r.map_or_else(|e| e.json(), |_| json!({ "state": "inactive" }))
        })
        .unwrap_or_else(busy)
    }

    /// Derruba e sobe o túnel numa operação só e reinicia o Discord.
    fn restart(&self) -> Value {
        self.exclusive(|| {
            self.st().deferred = false;
            self.push_phase(Phase::Activating, None);
            let r = match self.host.tunnel(Action::Down) {
                Err(e) => {
                    self.say(format!("Falha ao reiniciar (desligar): {e}"));
                    Err(e)
                }
                Ok(()) => {
                    self.mark_down(false);
                    self.bring_up().inspect_err(|e| {
                        self.save(json!({ "lastTunnelState": "inactive" }));
                        self.say(format!("Falha ao reiniciar (ligar): {e}"));
                    })
                }
            };
            self.push();
            r.unwrap_or_else(|e| e.json())
        })
        .unwrap_or_else(busy)
    }

    /// Rede presa depois de uma falha: tira rotas e IPv6 do helper, mesmo sem túnel conhecido.
    fn restore_network(&self) -> Value {
        self.exclusive(|| {
            self.st().deferred = false;
            self.push_phase(Phase::Deactivating, None);
            let r = match self.host.tunnel(Action::Down) {
                Ok(()) => {
                    self.mark_down(true);
                    let online = self.host.discord_reachable();
                    self.say(if online {
                        "Rede restaurada: o Discord responde direto."
                    } else {
                        "Túnel limpo, mas o Discord ainda não responde."
                    });
                    json!({ "ok": true, "online": online })
                }
                Err(e) => {
                    self.say(format!("Falha ao restaurar a rede: {e}"));
                    let mut v = json!({ "ok": false });
                    v.as_object_mut().unwrap().extend(e.json().as_object().cloned().unwrap());
                    v
                }
            };
            self.push();
            r
        })
        .unwrap_or_else(busy)
    }

    fn status(&self) -> Value {
        let seq = lock(&self.op).seq;
        let active = self.host.tunnel_in_routes();
        let busy = {
            let op = lock(&self.op);
            // Uma operação que começou ou terminou durante a leitura sabe mais do que ela
            if !op.busy && op.seq == seq {
                let mut st = self.st();
                st.active = active;
                st.deferred &= active;
            }
            op.busy
        };
        let pending = active && self.st().deferred;
        let state = if pending { "pending" } else if active { "active" } else { "inactive" };
        json!({ "state": state, "hasConfig": config::has_config(&self.home), "busy": busy })
    }

    /// Ao sair, desligar ou suspender. Não grava lastTunnelState: a intenção continua
    /// "ativo" e o túnel volta ao reabrir ou acordar.
    fn bring_down_quietly(&self) -> bool {
        let ok = self.st().active && self.host.tunnel(Action::Down).is_ok();
        if ok {
            self.mark_down(false);
            self.push();
        }
        ok
    }

    // ─── Ciclo de vida ───────────────────────────────────────────────────────

    pub fn suspend(&self) {
        // Desativação pendente: a pessoa já pediu para desligar, então não volta ao acordar
        let keep = {
            let mut st = self.st();
            if !st.active {
                return;
            }
            !std::mem::take(&mut st.deferred)
        };
        self.exclusive(|| {
            if self.bring_down_quietly() && keep {
                self.st().resume = true;
            }
        });
    }

    pub fn resume(&self) {
        if !self.st().resume {
            return;
        }
        self.say("Mac acordou; reativando o bypass…");
        for left in (0..WAKE_TRIES).rev() {
            self.host.wait_network();
            // Com outra operação no meio, a próxima volta confere de novo
            let done = self.exclusive(|| self.wake_up(left == 0)).unwrap_or(false);
            if done {
                return;
            }
        }
        self.st().resume = false;
    }

    /// Uma tentativa de religar ao acordar. Devolve true quando não há mais o que tentar.
    fn wake_up(&self, last: bool) -> bool {
        {
            let mut st = self.st();
            // Ativar ou desativar entre as tentativas ganha
            if st.active || !st.resume {
                st.resume = false;
                return true;
            }
        }
        self.push_phase(Phase::Activating, None);
        // Sem reiniciar o Discord: as conexões dele caíram na suspensão e voltam pelo túnel
        let r = self.host.tunnel(Action::Up);
        // Só a falta de resposta passa sozinha; repetir outro erro poderia pedir a senha de novo
        let retry = !last && r.as_ref().is_err_and(|e| e.error == "handshake_timeout");
        {
            let mut st = self.st();
            st.active = r.is_ok();
            st.resume = retry;
        }
        match r {
            Err(_) if retry => self.say("O túnel ainda não respondeu depois da suspensão; tentando de novo…"),
            Err(e) => self.say(format!("Falha ao reativar após suspensão: {e}")),
            Ok(()) => {}
        }
        self.push();
        !retry
    }

    /// Derruba o túnel e bloqueia novas operações. Quem chamar de novo espera a primeira terminar.
    pub fn shutdown(self: &Arc<Self>) {
        self.shutdown_within(QUIT_TOTAL);
    }

    pub(crate) fn shutdown_within(self: &Arc<Self>, total: Duration) {
        let until = Instant::now() + total;
        let mut done = lock(&self.quit);
        if *done {
            return;
        }
        self.st().deferred = false;
        let op = lock(&self.op);
        let (mut op, _) = self.op_done.wait_timeout_while(op, QUIT_WAIT.min(total), |op| op.busy).unwrap_or_else(PoisonError::into_inner);
        op.busy = true;
        op.seq += 1;
        drop(op);
        let (tx, rx) = mpsc::channel();
        let me = self.clone();
        thread::spawn(move || {
            me.bring_down_quietly();
            let _ = tx.send(());
        });
        let in_time = rx.recv_timeout(until.saturating_duration_since(Instant::now())).is_ok();
        *done = true;
        if in_time {
            self.log.info("app", "encerrado", &[]);
        } else {
            self.log.warn("app", "encerrado sem confirmar que o túnel caiu", &[]);
        }
    }

    /// Restaura o último estado. Roda fora da thread principal.
    pub fn startup(&self, reconnect_delay: Duration) {
        let s = self.load();
        self.host.set_theme(s.get("theme").and_then(Value::as_str).unwrap_or("system"));
        if let Ok(conf) = fs::read_to_string(paths::conf(&self.home)) {
            if config::needs_normalizing(&conf) {
                let _ = config::import(&self.home, &conf);
            }
        }
        let was_active = s.get("lastTunnelState").and_then(Value::as_str) == Some("active");
        if was_active && config::has_config(&self.home) {
            // O app caiu e o túnel continuou vivo: assume sem reiniciar o Discord
            let adopted = self.exclusive(|| {
                let alive = self.host.tunnel_in_routes() && self.host.exit_info(1).is_some();
                if alive {
                    self.st().active = true;
                    self.push();
                }
                alive
            });
            if adopted == Some(false) {
                thread::sleep(reconnect_delay);
                self.say("Auto-reconectando bypass…");
                self.activate();
            }
            return;
        }
        self.exclusive(|| {
            let mut failure = None;
            if !self.host.tunnel_in_routes() {
                if self.host.cleanup_stale_v6() {
                    self.say("Rotas IPv6 de uma sessão anterior removidas.");
                }
            } else {
                self.st().active = true;
                // Ativo e sem conf utilizável: não há como refazer o túnel, então ele fica
                let orphan = !was_active;
                if orphan && self.host.discord_running() {
                    // O app morreu com a desativação pendente
                    let mut st = self.st();
                    st.deferred = true;
                    st.deferred_due = Instant::now() + DEFERRED;
                    drop(st);
                    self.say("Desativação pendente retomada: o túnel desliga quando você fechar o Discord.");
                } else if orphan {
                    match self.host.tunnel(Action::Down) {
                        Ok(()) => {
                            self.mark_down(false);
                            self.say("Túnel de uma sessão anterior desligado.");
                        }
                        Err(e) => {
                            let msg = format!("Falha ao desligar o túnel de uma sessão anterior: {e}");
                            self.say(&msg);
                            failure = Some(msg);
                        }
                    }
                }
            }
            // A janela que carregou no meio recebeu busy=true: só isto devolve o botão Ativar
            self.push_phase(self.phase(), failure.as_deref());
        });
    }

    // ─── Tarefas periódicas ──────────────────────────────────────────────────

    /// Roda para sempre, disparando cada tarefa na hora dela.
    pub fn run_timers(self: Arc<Self>) {
        loop {
            thread::sleep(Duration::from_secs(1));
            for task in self.due(Instant::now()) {
                let me = self.clone();
                thread::spawn(move || me.run_task(task));
            }
        }
    }

    pub fn due(&self, now: Instant) -> Vec<Task> {
        self.phone.expire(now);
        let mut st = self.st();
        let mut tasks = vec![];
        if st.traffic_due.is_some_and(|d| now >= d) {
            st.traffic_due = Some(now + TRAFFIC);
            tasks.push(Task::Traffic);
        }
        if st.failover_due.is_some_and(|d| now >= d) {
            st.failover_due = Some(now + FAILOVER);
            tasks.push(Task::Failover);
        }
        if st.deferred && now >= st.deferred_due {
            st.deferred_due = now + DEFERRED;
            tasks.push(Task::Deferred);
        }
        if now >= st.update_due {
            st.update_due = now + UPDATE;
            tasks.push(Task::Update);
        }
        tasks
    }

    pub fn run_task(&self, task: Task) {
        // A anterior ainda não terminou
        if !self.st().running.insert(task) {
            return;
        }
        match task {
            Task::Traffic => self.host.emit("tunnel:traffic", json!({ "pingMs": self.host.ping() })),
            Task::Failover => self.probe_route(),
            Task::Deferred => self.check_deferred(),
            Task::Update => {
                let info = self.check_update();
                if info["available"] == true {
                    self.host.emit("update:available", info);
                }
            }
        }
        self.st().running.remove(&task);
    }

    fn check_deferred(&self) {
        if !self.st().deferred || self.host.discord_running() {
            return;
        }
        // Com outra operação no meio, `deferred` continua ligado e a próxima volta tenta de novo
        self.exclusive(|| {
            // Reativado enquanto o pgrep rodava: a reativação ganha
            if !std::mem::take(&mut self.st().deferred) {
                return;
            }
            self.push_phase(Phase::Deactivating, None);
            let failure = match self.host.tunnel(Action::Down) {
                Ok(()) => {
                    self.mark_down(false);
                    self.say("Discord fechado: túnel desligado e rede restaurada.");
                    None
                }
                Err(e) => {
                    let msg = format!("Falha ao desligar o túnel depois de o Discord fechar: {e}");
                    self.say(&msg);
                    Some(msg)
                }
            };
            self.push_phase(self.phase(), failure.as_deref());
        });
    }

    fn failover_enabled(&self) -> bool {
        let s = self.load();
        s.get("autoFailover") != Some(&json!(false))
            && Self::proton_mode(&s)
            && s.get("protonRoutePreference") != Some(&json!("manual"))
            && self.account().is_some()
    }

    fn probe_route(&self) {
        if self.busy() || !self.failover_enabled() {
            return;
        }
        let ok = self.host.exit_info(1).is_some();
        // Sem internet nenhuma o problema não é a rota
        let ok = ok || !self.host.online();
        if self.st().failures.record(ok) {
            self.switch_route();
        }
    }

    /// A rota Proton parou de responder: gera a próxima melhor e troca o túnel sem reiniciar o Discord.
    fn switch_route(&self) {
        let Some(account) = self.account() else { return };
        let Some(_slot) = Slot::take(&self.proton_busy) else { return };
        let current = self.load().get("protonServer").and_then(|s| s["server"].as_str().map(String::from));
        // A sonda leva segundos: a pessoa pode ter desativado, ou o app estar saindo
        let wanted = || {
            let st = self.st();
            st.active && !st.deferred
        };
        self.exclusive(|| {
            if !wanted() {
                return;
            }
            self.say(format!("A rota {} parou de responder; procurando outra…", current.as_deref().unwrap_or("atual")));
            let opts = FetchOpts { username: account.username, exclude: current.into_iter().collect(), ..Default::default() };
            let r = self.run_fetch(opts, &|_| {});
            if !r.ok {
                let detail = r.detail.map(|d| format!(" — {d}")).unwrap_or_default();
                self.say(format!("Troca de rota falhou: {}{detail}", r.error));
                return;
            }
            if !wanted() {
                return;
            }
            self.push_phase(Phase::Activating, None);
            let _ = self.host.tunnel(Action::Down);
            match self.host.tunnel(Action::Up) {
                Ok(()) => {
                    self.st().active = true;
                    let server = r.chosen.map_or("outra".into(), |c| c.server);
                    self.say(format!("Rota trocada para {server}; o Discord reconecta sozinho."));
                }
                Err(e) => {
                    self.mark_down(true);
                    self.say(format!("Falha ao subir a rota nova: {e}"));
                }
            }
            self.push();
            self.host.emit("proton:route", self.load().get("protonServer").cloned().unwrap_or_default());
        });
    }

    // ─── Proton ──────────────────────────────────────────────────────────────

    /// Roda o proton-confgen e, se gerou perfil, grava com a reescrita split tunnel.
    fn run_fetch(&self, mut o: FetchOpts, progress: &dyn Fn(&str)) -> FetchResult {
        if let Err(e) = config::ensure_data_dir(&self.home) {
            return FetchResult::unknown(e.to_string());
        }
        let name = format!("proton-raw-{}-{}.conf", std::process::id(), Utc::now().timestamp_millis());
        o.conf_out = paths::data(&self.home).join(name);
        let r = self.host.fetch(&o, progress);
        let raw = fs::read_to_string(&o.conf_out);
        let _ = fs::remove_file(&o.conf_out);
        if let Some(routes) = r.routes.as_ref().filter(|r| !r.is_empty()) {
            let at = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
            let _ = fs::write(paths::routes(&self.home), json!({ "routes": routes, "at": at }).to_string());
        }
        if !r.ok || o.mode == Mode::Catalog {
            return r;
        }
        // O conf do Proton vem full-tunnel
        match raw.and_then(|raw| config::import(&self.home, &raw)) {
            Err(e) => return FetchResult::unknown(e.to_string()),
            Ok(errors) if !errors.is_empty() => return FetchResult::unknown(errors.join(" ")),
            Ok(_) => {}
        }
        self.save(json!({ "connectionMode": "proton" }));
        if let Some(c) = &r.chosen {
            self.save(json!({ "protonServer": c }));
            self.log_server(c);
        }
        r
    }

    fn log_server(&self, c: &Chosen) {
        let mut data = vec![("server", c.server.clone())];
        data.extend(c.ping_ms.map(|p| ("ping", p.round().to_string())));
        self.log.info("proton", "servidor ótimo selecionado", &data);
    }

    fn saved_routes(&self) -> Value {
        fs::read_to_string(paths::routes(&self.home))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .map(|v| v["routes"].clone())
            .filter(Value::is_array)
            .unwrap_or_else(|| json!([]))
    }

    fn fetch_proton(&self, p: &Value) -> Value {
        let Some(_slot) = Slot::take(&self.proton_busy) else { return json!({ "ok": false, "error": "busy" }) };
        let mode = p["mode"].as_str().and_then(Mode::parse).unwrap_or_default();
        let opts = FetchOpts {
            username: p["username"].as_str().unwrap_or_default().into(),
            password: string(&p["password"], 1024),
            server: string(&p["server"], 40),
            mode,
            ..Default::default()
        };
        let r = self.run_fetch(opts, &|m| self.host.emit("proton:progress", m.into()));
        if r.ok && mode == Mode::Manual {
            self.save(json!({ "protonRoutePreference": "manual", "protonRoutePreferencePrompted": true }));
        }
        let mut v = serde_json::to_value(r).unwrap();
        if v["routes"].is_null() {
            v["routes"] = self.saved_routes();
        }
        v
    }

    fn plan(&self, force: bool) -> Value {
        let Some(account) = self.account() else { return json!({ "plan": null }) };
        let cached = self.st().plan.clone().filter(|(u, _, at)| !force && *u == account.username && at.elapsed() < PLAN_CACHE);
        if let Some((_, plan, _)) = cached {
            return json!({ "plan": plan });
        }
        let plan = self.host.check_plan(&account.username);
        self.st().plan = Some((account.username, plan.clone(), Instant::now()));
        json!({ "plan": plan })
    }

    // ─── Celular ─────────────────────────────────────────────────────────────

    fn phone_eligible(&self) -> bool {
        Self::proton_mode(&self.load()) && self.account().is_some()
    }

    fn phone_generate(&self, delivery: &Value) -> Value {
        let fail = |e: &str| json!({ "ok": false, "error": e });
        let want_qr = match delivery.as_str() {
            Some("qr") => true,
            Some("file") => false,
            _ => return fail("unknown"),
        };
        let Some(account) = self.account().filter(|_| self.phone_eligible()) else { return fail("not_eligible") };
        let Some(_slot) = Slot::take(&self.proton_busy) else { return fail("busy") };
        let fetch = |o: &FetchOpts| self.host.fetch(&FetchOpts { username: account.username.clone(), ..o.clone() }, &|_| {});
        match self.phone.generate(want_qr, &fetch) {
            Ok(g) => {
                self.save(json!({ "phoneConf": g.meta }));
                self.say(format!("Conf do celular gerada: {}", g.meta["server"].as_str().unwrap_or_default()));
                let mut v = json!({ "ok": true, "meta": g.meta });
                if let Some(qr) = g.qr {
                    v["qr"] = qr.into();
                }
                v
            }
            Err(e) => {
                self.say(format!("Falha ao gerar a conf do celular: {e}"));
                fail(&e)
            }
        }
    }

    // ─── Vencord ─────────────────────────────────────────────────────────────

    fn vencord_opt_in(&self) -> bool {
        self.load().get("vencordOptIn") == Some(&json!(true))
    }

    fn inject_vencord(&self) -> &'static str {
        let permission = |granted: bool| self.host.emit("vencord:permission", json!({ "granted": granted }));
        match self.host.inject_vencord(&|m| self.say(m)) {
            None => {
                self.say("Discord não encontrado; Vencord não injetado.");
                "no_discord"
            }
            Some(Ok(())) => {
                permission(true);
                "ok"
            }
            Some(Err(InjectError::Denied)) => {
                self.say("O macOS precisa liberar o GoLiveBypass em Gerenciamento de Apps para alterar o Discord.");
                permission(false);
                "needs_permission"
            }
            Some(Err(InjectError::Failed(e))) => {
                self.say(format!("Falha ao injetar Vencord: {e}"));
                "failed"
            }
        }
    }

    fn inject_and_restart(&self) -> &'static str {
        let outcome = self.inject_vencord();
        if outcome == "ok" && self.st().active {
            self.host.restart_discord();
        }
        outcome
    }

    // ─── Atualização, preferências e relato ──────────────────────────────────

    fn update_info(&self, u: &Update) -> Value {
        json!({ "available": true, "latestVersion": u.version, "downloadUrl": u.url, "currentVersion": self.host.version() })
    }

    /// Guarda a última checagem: some se a release sumir, troca se sair outra.
    fn check_update(&self) -> Value {
        let found = self.host.check_update();
        self.st().update = found.clone();
        match found {
            Some(u) => self.update_info(&u),
            None => json!({ "available": false, "currentVersion": self.host.version() }),
        }
    }

    /// Só a release que o próprio app encontrou, com o SHA-256 dela.
    fn download_update(&self, version: Option<&str>) -> Value {
        let Some(u) = self.st().update.clone() else {
            return json!({ "ok": false, "error": "nenhuma atualização pendente" });
        };
        // O aviso pode estar mostrando uma versão anterior à última checagem
        if version.is_some_and(|v| v != u.version) {
            let error = format!("a versão disponível agora é a {}; confira o aviso e clique de novo", u.version);
            return json!({ "ok": false, "error": error, "update": self.update_info(&u) });
        }
        match self.host.install_update(&u, &|m| self.host.emit("update:progress", m.into())) {
            Ok(()) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    fn get_settings(&self) -> Value {
        let s = self.load();
        let text = |k: &str| s.get(k).and_then(Value::as_str);
        let route = text("protonRoutePreference");
        let used_route = s.get("protonServer").and_then(Value::as_object).is_some_and(|r| !r.is_empty());
        // Pergunta única: só no modo Proton e para quem ainda não decidiu nada
        let ask = s.get("protonRoutePreferencePrompted") != Some(&json!(true))
            && Self::proton_mode(&s)
            && !matches!(route, Some("auto" | "manual"))
            && !used_route;
        json!({
            "openAtLogin": self.host.login_item(),
            "devMode": s.get("devMode") == Some(&json!(true)),
            "theme": text("theme").unwrap_or("system"),
            "routePreference": if route == Some("manual") { "manual" } else { "auto" },
            "autoFailover": s.get("autoFailover") != Some(&json!(false)),
            "connectionMode": text("connectionMode").unwrap_or("proton"),
            "askRoutePreference": ask,
        })
    }

    fn set_settings(&self, p: &Value) -> Value {
        if let Some(on) = p["openAtLogin"].as_bool() {
            self.host.set_login_item(on);
        }
        let mut patch = Map::new();
        if let Some(t) = p["theme"].as_str().filter(|t| matches!(*t, "system" | "light" | "dark")) {
            self.host.set_theme(t);
            patch.insert("theme".into(), t.into());
        }
        for k in ["devMode", "autoFailover"] {
            if let Some(on) = p[k].as_bool() {
                patch.insert(k.into(), on.into());
            }
        }
        let route = p["routePreference"].as_str().filter(|r| matches!(*r, "auto" | "manual"));
        if let Some(r) = route {
            patch.insert("protonRoutePreference".into(), r.into());
        }
        if route.is_some() || p["routePromptAnswered"] == true {
            patch.insert("protonRoutePreferencePrompted".into(), true.into());
        }
        if !patch.is_empty() {
            self.save(patch.into());
        }
        self.get_settings()
    }

    /// Diagnóstico sem identificar a pessoa nem expor a saída escolhida.
    fn meta(&self) -> Value {
        let s = self.load();
        let yes = |b: bool| if b { "sim" } else { "nao" };
        let mut m = self.host.meta();
        let own = json!({
            "versao": self.host.version(),
            "modoRoteamento": "wireguard-split-ip",
            "bypass": self.phase().name(),
            "conexao": s.get("connectionMode").and_then(Value::as_str).unwrap_or("proton"),
            "rota": if s.get("protonRoutePreference") == Some(&json!("manual")) { "manual" } else { "auto" },
            "troca_automatica": yes(s.get("autoFailover") != Some(&json!(false))),
            "vencord": yes(self.vencord_opt_in()),
            "uptime_s": self.started.elapsed().as_secs().to_string(),
        });
        m.as_object_mut().unwrap().extend(own.as_object().cloned().unwrap());
        m
    }

    fn report(&self, p: &Value) -> Value {
        let clip = |v: &Value, max| v.as_str().unwrap_or_default().chars().take(max).collect::<String>();
        let account = self.account();
        let ctx = report::Context {
            log: &self.log,
            home: &self.home,
            log_file: &paths::logs(&self.home).join("gui.log"),
            proton_user: account.as_ref().map(|a| a.username.as_str()),
            meta: self.meta(),
        };
        report::submit(&clip(&p["title"], 200), &clip(&p["description"], 8192), p["includeLogs"] != false, &ctx, &|r| self.host.http(r))
    }

    // ─── Canais da janela ────────────────────────────────────────────────────

    pub fn handle(&self, channel: &str, p: Value) -> Result<Value, String> {
        record(&self.log, channel, || self.route(channel, &p))
    }

    fn route(&self, channel: &str, p: &Value) -> Result<Value, String> {
        let ok = json!({ "ok": true });
        Ok(match channel {
            "config:pick" => match self.host.pick_conf() {
                Some(path) => fs::read_to_string(path).map_err(|e| format!("não consegui ler o arquivo: {e}"))?.into(),
                None => Value::Null,
            },
            "config:import" => {
                let raw = p["rawText"].as_str().unwrap_or_default();
                let errors = config::import(&self.home, raw).map_err(|e| e.to_string())?;
                if errors.is_empty() {
                    self.save(json!({ "connectionMode": "conf" }));
                }
                json!({ "ok": errors.is_empty(), "errors": errors, "warnings": [] })
            }
            "tunnel:activate" => self.activate(),
            "tunnel:deactivate" => self.deactivate(p["now"] == true),
            "tunnel:restart" => self.restart(),
            "tunnel:restoreNetwork" => self.restore_network(),
            "tunnel:status" => self.status(),
            "tunnel:exit" => json!(self.host.exit_info(3)),
            "proton:fetch" => self.fetch_proton(p),
            "proton:routes" => {
                let s = self.load();
                let current = s.get("protonServer").filter(|_| Self::proton_mode(&s));
                json!({ "routes": self.saved_routes(), "current": current })
            }
            "proton:plan" => self.plan(p["force"] == true),
            "proton:account" => json!(self.account()),
            "proton:logout" => {
                clear_account(&paths::session(&self.home));
                self.st().plan = None;
                ok
            }
            "vencord:permission" => json!({ "granted": self.host.can_modify_discord() }),
            "vencord:openSettings" => {
                self.host.open_url(APP_MANAGEMENT_PANE);
                ok
            }
            "vencord:getOptIn" => json!({ "enabled": self.vencord_opt_in() }),
            "vencord:retry" => {
                json!({ "outcome": if self.vencord_opt_in() { self.inject_and_restart() } else { "disabled" } })
            }
            "vencord:setOptIn" => {
                let enabled = p["enabled"] == true;
                self.save(json!({ "vencordOptIn": enabled }));
                if enabled {
                    return Ok(json!({ "enabled": true, "outcome": self.inject_and_restart() }));
                }
                self.host.emit("vencord:permission", json!({ "granted": true }));
                self.say("Vencord/FakeNitro desligado no GoLiveBypass: o app não mexe mais no Discord. Um Vencord já instalado continua lá.");
                json!({ "enabled": false, "outcome": "disabled" })
            }
            "app:info" => json!({ "version": self.host.version() }),
            "app:checkUpdate" => self.check_update(),
            "app:downloadUpdate" => self.download_update(p["version"].as_str()),
            "report:send" => self.report(p),
            "settings:get" => self.get_settings(),
            "settings:set" => self.set_settings(p),
            "phone:status" => {
                let saved: Vec<PathBuf> = self.phone.saved_paths().into_iter().filter(|p| p.exists()).collect();
                json!({ "eligible": self.phone_eligible(), "meta": self.load().get("phoneConf"), "savedPaths": saved })
            }
            "phone:generate" => self.phone_generate(&p["delivery"]),
            // O destino sai do diálogo: a janela não escolhe onde gravar a chave
            "phone:save" => match self.host.pick_save() {
                None => json!({ "ok": false, "error": "cancelled" }),
                Some(path) => match self.phone.save_to(&path) {
                    Ok(()) => json!({ "ok": true, "path": path }),
                    Err(e) => json!({ "ok": false, "error": e }),
                },
            },
            "phone:deleteSaved" => json!({ "ok": self.phone.delete_saved() }),
            "phone:clear" => {
                self.phone.clear();
                ok
            }
            _ => return Err(format!("Canal IPC desconhecido: {channel}")),
        })
    }
}
