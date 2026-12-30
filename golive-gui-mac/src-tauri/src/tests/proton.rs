use crate::proton::*;
use serde_json::{json, Value};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

fn route(server: &str, load: f64, ping: Option<f64>) -> Route {
    Route { server: server.into(), country: "US".into(), city: "Miami".into(), load, ping_ms: ping }
}

#[test]
fn menor_ping_com_desempate_pela_carga() {
    let r = [route("A", 72., Some(123.)), route("B", 81., Some(116.)), route("C", 60., Some(116.)), route("D", 10., None)];
    assert_eq!(lowest_ping(&r).unwrap().server, "C");
    assert!(lowest_ping(&r[3..]).is_none());
}

#[test]
fn ultima_linha_json_ignora_texto() {
    assert_eq!(last_json("aviso\n{\"a\":1}\n{\"b\":2}\nfim"), json!({"b": 2}));
    assert_eq!(last_json("nada"), Value::Null);
}

#[test]
fn rotas_so_com_os_campos_usados_e_ping_invalido_sai() {
    let r = routes_from(&json!([{ "server": "US-FREE#1", "country": "US", "city": "Miami", "load": 40, "pingMs": 0, "extra": 1 }, { "nome": "x" }]));
    assert_eq!(serde_json::to_value(r).unwrap(), json!([{ "server": "US-FREE#1", "country": "US", "city": "Miami", "load": 40.0 }]));
    assert!(routes_from(&Value::Null).is_empty());
}

#[test]
fn plano_invalido_nunca_vira_free() {
    assert_eq!(plan_from(&json!({"success": true, "maxTier": 0, "planTitle": "Proton VPN Free"})), Some(json!({"status": "free", "maxTier": 0, "planTitle": "Proton VPN Free"})));
    assert_eq!(plan_from(&json!({"success": true, "maxTier": 2})), Some(json!({"status": "premium", "maxTier": 2})));
    assert_eq!(plan_from(&json!({"success": true, "maxTier": 0, "planTitle": ""})), Some(json!({"status": "free", "maxTier": 0})));
    assert_eq!(plan_from(&json!({"success": true})), None);
    assert_eq!(plan_from(&json!({"success": false, "maxTier": 0})), None);
}

#[test]
fn classifica_as_falhas() {
    let e = |s: &str| classify(s).error;
    assert_eq!(e(r#"{"success":false,"error":"x","code":"APP_VERSION_UNSUPPORTED"}"#), "app_outdated");
    assert_eq!(e("authentication failed with code: 5003"), "app_outdated");
    assert_eq!(e("authentication failed: incorrect username or password"), "auth_failed");
    assert_eq!(e("nenhum servidor"), "no_servers");
    let c = classify("human verification https://verify.proton.me/captcha?x=1 fim");
    assert_eq!((c.error.as_str(), c.captcha_url.as_deref()), ("captcha", Some("https://verify.proton.me/captcha?x=1")));
    let u = classify(r#"{"success":false,"error":"algo raro"}"#);
    assert_eq!((u.error.as_str(), u.detail.as_deref()), ("unknown", Some("algo raro")));
}

/// Um proton-confgen falso, com manifesto válido, que registra os argumentos e o stdin.
struct Fake { dir: TempDir, bin_dir: PathBuf }
impl Fake {
    fn new(answer: Value, writes_conf: bool, code: i32) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let pc = dir.path().join("extra/proton-confgen");
        fs::create_dir_all(&pc).unwrap();
        let bin = pc.join("proton-confgen");
        fs::write(&bin, format!(
            "#!/bin/bash\necho \"$@\" >> '{0}/args'\ncase \"$*\" in *-stdin-secrets*) cat >> '{0}/stdin';; esac\n{1}cat <<'E'\n{2}\nE\nexit {code}\n",
            dir.path().display(),
            if writes_conf { "while [ $# -gt 0 ]; do [ \"$1\" = -output ] && echo conf > \"$2\"; shift; done\n" } else { "" },
            answer)).unwrap();
        fs::set_permissions(&bin, fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(pc.join("proton-confgen-manifest.json"), json!({"universal": {"sha256": crate::updater::file_sha256(&bin).unwrap()}}).to_string()).unwrap();
        let bin_dir = dir.path().join("bin");
        Fake { dir, bin_dir }
    }
    fn fetch(&self, over: impl FnOnce(&mut FetchOpts)) -> FetchResult {
        let mut o = FetchOpts { username: "u".into(), conf_out: self.dir.path().join("out.conf"), ..Default::default() };
        over(&mut o);
        Confgen::new(&self.bin_dir, &self.dir.path().join("sess")).fetch(&o, &|_| {})
    }
    fn read(&self, f: &str) -> String { fs::read_to_string(self.dir.path().join(f)).unwrap_or_default() }
}

#[test]
fn manual_valida_o_servidor_escolhido() {
    let f = Fake::new(json!({"success": true, "server": "MX-FREE#16", "country": "MX", "city": "Q", "pingMs": 140, "expiresAt": 1824000000}), true, 0);
    let r = f.fetch(|o| { o.mode = Mode::Manual; o.server = Some("MX-FREE#16".into()); o.device_name = Some("GoLiveBypass-iPhone".into()); });
    assert!(r.ok);
    assert_eq!((r.chosen.unwrap().server.as_str(), r.expires_at), ("MX-FREE#16", Some(1824000000)));
    assert!(f.read("args").contains("-device-name GoLiveBypass-iPhone -server MX-FREE#16 -manual-probe"));
}

#[test]
fn manual_sem_servidor_nem_roda_o_binario() {
    let f = Fake::new(json!({"success": true}), true, 0);
    assert_eq!(f.fetch(|o| o.mode = Mode::Manual).error, "unknown");
    assert_eq!(f.read("args"), "");
}

#[test]
fn auto_escolhe_o_menor_ping_fora_dos_excluidos_e_a_senha_vai_so_pelo_stdin() {
    let f = Fake::new(json!({"success": true, "routes": [
        {"server": "US-FREE#1", "country": "US", "city": "A", "load": 1, "pingMs": 100},
        {"server": "US-FREE#2", "country": "US", "city": "B", "load": 1, "pingMs": 120}]}), true, 0);
    let r = f.fetch(|o| { o.password = Some("s3gr\"edo".into()); o.exclude = vec!["US-FREE#1".into(), "x; rm".into()]; });
    assert!(r.ok);
    assert_eq!(r.chosen.unwrap().server, "US-FREE#2");
    assert_eq!(r.routes.unwrap().len(), 2);
    assert!(f.read("args").contains("-route-catalog -auto-ping") && f.read("args").contains("-server US-FREE#2"));
    assert!(!f.read("args").contains("s3gr"));
    assert!(f.read("stdin").contains(r#"{"password":"s3gr\"edo"}"#));
}

#[test]
fn auto_sem_ping_deixa_o_proton_escolher() {
    let f = Fake::new(json!({"success": true, "routes": [], "server": "US-FREE#9", "country": "US", "city": "Z"}), true, 0);
    let r = f.fetch(|o| o.exclude = vec!["US-FREE#1".into()]);
    assert_eq!(r.chosen.unwrap().server, "US-FREE#9");
    assert!(f.read("args").contains("-auto-ping -exclude-servers US-FREE#1 -output"));
}

#[test]
fn catalogo_nunca_leva_nome_de_dispositivo_e_nome_invalido_e_ignorado() {
    let f = Fake::new(json!({"success": true, "routes": []}), false, 0);
    assert!(f.fetch(|o| { o.mode = Mode::Catalog; o.device_name = Some("GoLiveBypass-iPhone".into()); }).ok);
    let g = Fake::new(json!({"success": true, "server": "M", "country": "", "city": ""}), true, 0);
    assert!(g.fetch(|o| { o.mode = Mode::Manual; o.server = Some("M".into()); o.device_name = Some("x; rm -rf".into()); }).ok);
    assert!(!format!("{}{}", f.read("args"), g.read("args")).contains("-device-name"));
}

#[test]
fn speed_exige_download_e_upload_medidos() {
    let f = Fake::new(json!({"success": true, "server": "US-FREE#7", "country": "US", "city": "NY", "downloadMbps": 22.7, "uploadMbps": 8.7}), true, 0);
    let r = f.fetch(|o| { o.mode = Mode::Speed; o.exclude = vec!["US-FREE#1".into()]; });
    assert_eq!(r.chosen.unwrap().download_mbps, Some(22.7));
    assert!(f.read("args").contains("-speed-test -exclude-servers US-FREE#1"));
    let g = Fake::new(json!({"success": true, "server": "US-FREE#7", "country": "US", "city": "NY"}), true, 0);
    assert_eq!(g.fetch(|o| o.mode = Mode::Speed).detail.unwrap(), "A medição não retornou velocidades válidas de download e upload.");
}

#[test]
fn versao_recusada_nao_vira_senha_errada() {
    let f = Fake::new(json!({"success": false, "error": "authentication failed with code: 5003", "code": "APP_VERSION_UNSUPPORTED"}), false, 1);
    assert_eq!(f.fetch(|_| {}).error, "app_outdated");
    let g = Fake::new(json!({"success": false, "error": "authentication failed: incorrect username or password", "code": "INVALID_CREDENTIALS"}), false, 1);
    assert_eq!(g.fetch(|_| {}).error, "auth_failed");
}

#[test]
fn binario_ausente_ou_adulterado_nao_roda() {
    let f = Fake::new(json!({"success": true}), true, 0);
    let bin = f.dir.path().join("extra/proton-confgen/proton-confgen");
    fs::write(&bin, "#!/bin/bash\ntouch /tmp/nao-deveria\n").unwrap();
    assert_eq!(f.fetch(|_| {}).error, "binary_integrity");
    fs::remove_file(&bin).unwrap();
    assert_eq!(f.fetch(|_| {}).error, "binary_missing");
}

#[test]
fn conta_salva_valida_expirada_e_corrompida() {
    let d = tempfile::tempdir().unwrap();
    let w = |s: &str| fs::write(d.path().join("session.json"), s).unwrap();
    assert!(saved_account(d.path()).is_none());
    w(r#"{"username":"a@b.c","expires_at":"2099-01-01T00:00:00Z","session":{}}"#);
    assert_eq!(serde_json::to_value(saved_account(d.path())).unwrap(), json!({"username": "a@b.c", "expiresAt": "2099-01-01T00:00:00.000Z"}));
    w(r#"{"username":"a@b.c","expires_at":"2099-01-01T00:00:00.123456789-03:00"}"#);
    assert!(saved_account(d.path()).is_some(), "formato de data do Go");
    w(r#"{"username":"a@b.c","expires_at":"2000-01-01T00:00:00Z"}"#);
    assert!(saved_account(d.path()).is_none());
    w("{");
    assert!(saved_account(d.path()).is_none());
    clear_account(d.path());
    assert!(!d.path().join("session.json").exists());
}

#[test]
fn proton_confgen_empacotado_confere_com_o_manifesto() {
    let bin = Path::new(env!("CARGO_MANIFEST_DIR")).join("../resources/extra/proton-confgen/proton-confgen");
    if bin.exists() { assert!(matches_manifest(&bin)); }
}
