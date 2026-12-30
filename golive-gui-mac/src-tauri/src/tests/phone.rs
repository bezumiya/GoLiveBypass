use crate::phone::*;
use crate::proton::{Chosen, FetchOpts, FetchResult, Mode, Route};
use std::cell::RefCell;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::time::{Duration, Instant};
use tempfile::TempDir;

const RAW: &str = "[Interface]\nPrivateKey = cHI=\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\n\n[Peer]\nPublicKey = cHU=\nAllowedIPs = 0.0.0.0/0\nEndpoint = 1.2.3.4:51820\n";

#[test]
fn conf_do_celular_igual_a_do_typescript() {
    assert_eq!(build_conf(include_str!("../../tests/golden/conf-in.conf")).unwrap(), include_str!("../../tests/golden/conf-phone.conf"));
    assert!(build_conf(&RAW.replace("PrivateKey = cHI=\n", "")).is_none());
    assert!(build_conf(&RAW.replace("Endpoint = 1.2.3.4:51820\n", "")).is_none());
}

#[test]
fn qr_em_svg_sem_a_conf_em_texto() {
    use base64::Engine;
    let url = qr_data_url(RAW).unwrap();
    let b64 = url.strip_prefix("data:image/svg+xml;base64,").unwrap();
    let svg = String::from_utf8(base64::engine::general_purpose::STANDARD.decode(b64).unwrap()).unwrap();
    assert!(svg.starts_with("<svg") && svg.contains("<path") && !svg.contains("PrivateKey"));
    assert!(qr_data_url(&"x".repeat(4000)).is_err());
}

#[test]
fn pastas_do_icloud() {
    let same = |p: &Path| p.to_path_buf();
    let h = Path::new("/Users/u");
    let c = |f: &str, docs| is_cloud_synced(Path::new(f), h, docs, &same);
    assert!(c("/Users/u/Library/Mobile Documents/com~apple~CloudDocs/x.conf", false));
    assert!(c("/Users/u/Desktop/x.conf", true) && c("/Users/u/Documents/sub/x.conf", true));
    assert!(!c("/Users/u/Desktop/x.conf", false) && !c("/Users/u/Downloads/x.conf", true));
    assert!(!c("/Users/u/DesktopBackup/x.conf", true));
    let link = |_: &Path| Path::new("/Users/u/Library/Mobile Documents/pasta").to_path_buf();
    assert!(is_cloud_synced(Path::new("/Users/u/atalho/x.conf"), h, false, &link));
}

fn route(s: &str, ping: Option<f64>) -> Route { Route { server: s.into(), country: "US".into(), city: "X".into(), load: 10., ping_ms: ping } }
fn catalog() -> FetchResult { FetchResult { ok: true, routes: Some(vec![route("US-FREE#7", Some(160.)), route("MX-FREE#16", Some(120.)), route("US-FREE#9", Some(170.)), route("US-FREE#3", Some(180.))]), ..Default::default() } }
fn fail(e: &str) -> FetchResult { FetchResult { error: e.into(), ..Default::default() } }

struct Setup { home: TempDir, svc: PhoneService, tried: RefCell<Vec<String>> }
impl Setup {
    fn new() -> Self { let home = tempfile::tempdir().unwrap(); Setup { svc: PhoneService::new(home.path()), home, tried: RefCell::default() } }
    /// Gera respondendo ao catálogo e aceitando só o servidor `ok_on` ("*" = qualquer um).
    fn gen(&self, ok_on: &str) -> Result<Generated, String> {
        self.svc.generate(true, &|o: &FetchOpts| {
            if o.mode == Mode::Catalog { return catalog(); }
            assert_eq!(o.device_name.as_deref(), Some("GoLiveBypass-Celular"));
            let server = o.server.clone().unwrap();
            self.tried.borrow_mut().push(server.clone());
            fs::write(&o.conf_out, RAW).unwrap();
            if ok_on != "*" && ok_on != server { return fail("unknown"); }
            FetchResult { ok: true, chosen: Some(Chosen { server, country: "MX".into(), city: "Q".into(), ..Default::default() }), expires_at: Some(1824000000), ..Default::default() }
        })
    }
    fn dest(&self, n: &str) -> std::path::PathBuf { self.home.path().join(n) }
    fn leftovers(&self) -> usize { fs::read_dir(crate::paths::data(self.home.path())).map_or(0, |d| d.count()) }
}

#[test]
fn escolhe_o_menor_ping_e_apaga_o_temporario() {
    let s = Setup::new();
    let g = s.gen("*").unwrap();
    assert_eq!(g.meta["server"], "MX-FREE#16");
    assert_eq!(g.meta["expiresAt"], 1824000000);
    assert!(g.qr.unwrap().starts_with("data:image/svg+xml;base64,"));
    assert_eq!(s.leftovers(), 0);
}

#[test]
fn servidor_que_falha_tenta_os_proximos_ate_tres() {
    let s = Setup::new();
    assert_eq!(s.gen("US-FREE#9").unwrap().meta["server"], "US-FREE#9");
    assert_eq!(*s.tried.borrow(), ["MX-FREE#16", "US-FREE#7", "US-FREE#9"]);
    s.tried.borrow_mut().clear();
    assert_eq!(s.gen("nenhum").err().unwrap(), "probe_failed");
    assert_eq!(s.tried.borrow().len(), 3);
    assert_eq!(s.leftovers(), 0);
}

#[test]
fn erro_que_nao_depende_do_servidor_passa_direto() {
    let s = Setup::new();
    for e in ["auth_failed", "timeout", "app_outdated"] {
        assert_eq!(s.svc.generate(true, &|_| fail(e)).err().unwrap(), e);
        let tries = RefCell::new(0);
        let r = s.svc.generate(true, &|o| if o.mode == Mode::Catalog { catalog() } else { *tries.borrow_mut() += 1; fail(e) });
        assert_eq!((r.err().unwrap().as_str(), *tries.borrow()), (e, 1));
    }
    let no_ping = |_: &FetchOpts| FetchResult { ok: true, routes: Some(vec![route("X", None)]), ..Default::default() };
    assert_eq!(s.svc.generate(true, &no_ping).err().unwrap(), "no_routes");
}

#[test]
fn salva_0600_lembra_de_todos_e_apaga() {
    let s = Setup::new();
    assert_eq!(s.svc.save_to(&s.dest("x.conf")), Err("no_conf"));
    s.gen("*").unwrap();
    s.svc.save_to(&s.dest("a.conf")).unwrap();
    s.svc.save_to(&s.dest("a.conf")).unwrap();
    s.gen("*").unwrap();
    s.svc.save_to(&s.dest("b.conf")).unwrap();
    assert_eq!(fs::metadata(s.dest("a.conf")).unwrap().permissions().mode() & 0o777, 0o600);
    assert!(fs::read_to_string(s.dest("a.conf")).unwrap().contains("AllowedIPs = 162.159.0.0/16"));
    s.svc.clear();
    assert_eq!(s.svc.saved_paths().len(), 2);
    assert!(s.svc.delete_saved());
    assert!(!s.dest("a.conf").exists() && !s.dest("b.conf").exists() && !s.svc.delete_saved());
}

#[test]
fn recusa_pasta_do_icloud() {
    let s = Setup::new();
    s.gen("*").unwrap();
    let d = s.dest("Library/Mobile Documents/x.conf");
    assert_eq!(s.svc.save_to(&d), Err("cloud_folder"));
    assert!(!d.exists());
}

#[test]
fn fechar_o_painel_no_meio_descarta_o_resultado_e_segura_o_bloqueio() {
    let s = Setup::new();
    let r = s.svc.generate(true, &|_| {
        s.svc.clear();
        assert!(s.svc.generating());
        assert_eq!(s.svc.generate(true, &|_| catalog()).err().unwrap(), "busy");
        catalog()
    });
    assert_eq!(r.err().unwrap(), "unknown");
    assert!(!s.svc.generating());
    assert_eq!(s.svc.save_to(&s.dest("x.conf")), Err("no_conf"));
}

#[test]
fn conf_expira_da_memoria_em_cinco_minutos() {
    let s = Setup::new();
    s.gen("*").unwrap();
    s.svc.expire(Instant::now() + Duration::from_secs(299));
    assert!(s.svc.save_to(&s.dest("x.conf")).is_ok());
    s.svc.expire(Instant::now() + Duration::from_secs(301));
    assert_eq!(s.svc.save_to(&s.dest("y.conf")), Err("no_conf"));
}
