use crate::proc::Output;
use crate::tunnel::*;
use std::cell::RefCell;

const HEADER: &str = "Destination        Gateway            Flags               Netif Expire";

#[test]
fn notacao_abreviada_do_netstat() {
    assert_eq!(netstat_forms("162.159.0.0/16"), ["162.159", "162.159.0.0/16"]);
    assert_eq!(netstat_forms("104.16.0.0/12"), ["104.16/12", "104.16.0.0/12"]);
}

#[test]
fn detecta_as_rotas_do_discord_so_por_utun() {
    assert!(active_in_routes(&format!("{HEADER}\ndefault 192.168.18.1 UGScg en0\n104.16/12          utun6              USc                 utun6")));
    assert!(!active_in_routes(&format!("{HEADER}\ndefault 192.168.18.1 UGScg en0\n100.64/10 link#18 UCS utun4")));
    assert!(!active_in_routes(&format!("{HEADER}\n162.159            192.168.18.1       UGSc   en0")));
    assert!(!active_in_routes("104.160/16 utun3 USc utun3\n104.200.1.0/24 10.104.20.1 UGSc utun3\n10.162.159.0/24 link#9 UCS utun3"));
}

#[test]
fn le_o_ping() {
    assert_eq!(parse_ping_ms("64 bytes from 162.159.135.234: icmp_seq=0 ttl=58 time=119.203 ms"), Some(119));
    assert_eq!(parse_ping_ms("time=0.2 ms"), Some(1));
    assert_eq!(parse_ping_ms("Request timeout for icmp_seq 0"), None);
}

#[test]
fn le_ip_e_pais_do_trace() {
    let e = parse_trace("fl=1\nip=185.184.195.142\nloc=NL\nwarp=off\n").unwrap();
    assert_eq!((e.ip.as_str(), e.country.as_deref()), ("185.184.195.142", Some("NL")));
    assert_eq!(parse_trace("ip=1.2.3.4\nloc=XX1").unwrap().country, None);
    assert!(parse_trace("loc=NL").is_none());
}

struct Fake { ready: bool, install: Result<(), String>, run: (i32, &'static str), down: bool, calls: RefCell<Vec<String>> }
impl Default for Fake {
    fn default() -> Self { Fake { ready: true, install: Ok(()), run: (0, ""), down: false, calls: RefCell::default() } }
}
impl Privileged for Fake {
    fn ready(&self) -> bool { self.ready }
    fn install(&self) -> Result<(), String> { self.calls.borrow_mut().push("install".into()); self.install.clone() }
    fn run(&self, a: Action) -> Output {
        self.calls.borrow_mut().push(format!("run {}", a.arg()));
        Output { code: Some(self.run.0), stderr: self.run.1.into(), ..Default::default() }
    }
    fn down_installed(&self) -> bool { self.calls.borrow_mut().push("atalho".into()); self.down }
}

#[test]
fn helper_pronto_so_executa() {
    let f = Fake::default();
    assert!(run(&f, Action::Up).is_ok());
    assert_eq!(*f.calls.borrow(), ["run up"]);
}

#[test]
fn erros_tipados() {
    let err = |code, out| run(&Fake { run: (code, out), ..Default::default() }, Action::Up).unwrap_err().error;
    assert_eq!(err(2, "handshake_timeout"), "handshake_timeout");
    assert_eq!(err(1, "User canceled."), "user_cancelled");
    assert_eq!(err(1, "erro (-128)"), "user_cancelled");
    assert_eq!(err(127, "wg-quick: command not found"), "binary_missing");
    assert_eq!(err(1, "outra coisa"), "wg_failed");
}

#[test]
fn helper_ausente_instala_e_continua() {
    let f = Fake { ready: false, ..Default::default() };
    assert!(run(&f, Action::Up).is_ok());
    assert_eq!(*f.calls.borrow(), ["install", "run up"], "ativar nunca usa o atalho do helper antigo");
}

#[test]
fn instalacao_cancelada_ou_falha_nao_executa() {
    let f = Fake { ready: false, install: Err("user_cancelled".into()), ..Default::default() };
    assert_eq!(run(&f, Action::Up).unwrap_err(), Failure { error: "user_cancelled".into(), detail: None });
    let f = Fake { ready: false, install: Err("disco cheio".into()), ..Default::default() };
    assert_eq!(run(&f, Action::Up).unwrap_err(), Failure { error: "wg_failed".into(), detail: Some("disco cheio".into()) });
    assert_eq!(*f.calls.borrow(), ["install"]);
}

#[test]
fn desligar_com_helper_antigo_usa_o_instalado_sem_senha() {
    let f = Fake { ready: false, down: true, ..Default::default() };
    assert!(run(&f, Action::Down).is_ok());
    assert_eq!(*f.calls.borrow(), ["atalho"]);
    let f = Fake { ready: false, ..Default::default() };
    assert!(run(&f, Action::Down).is_ok());
    assert_eq!(*f.calls.borrow(), ["atalho", "install", "run down"]);
}

#[test]
fn troca_de_rota_so_depois_de_tres_falhas_seguidas() {
    let mut m = Failures::default();
    let seen: Vec<bool> = [false, false, true, false, false, false].iter().map(|ok| m.record(*ok)).collect();
    assert_eq!(seen, [false, false, false, false, false, true]);
    assert!(!m.record(false), "a contagem recomeça depois da troca");
}
