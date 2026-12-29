use crate::discord::*;
use crate::vencord::*;
use serde_json::{json, Value};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

fn app(at: PathBuf, asar: bool) -> PathBuf {
    let r = at.join("Contents/Resources");
    fs::create_dir_all(&r).unwrap();
    if asar { fs::write(r.join("app.asar"), "").unwrap(); }
    at
}
fn versioned(home: &Path, v: &str, asar: bool) -> PathBuf {
    app(home.join("Library/Application Support/discord").join(v).join("Discord.app"), asar)
}

#[test]
fn discord_antigo_e_o_proprio_app_instalado() {
    let h = tempfile::tempdir().unwrap();
    let a = app(h.path().join("Discord.app"), true);
    versioned(h.path(), "app-9.9.9", true);
    assert_eq!(real_app(&a, h.path()), Some(a));
}

#[test]
fn launcher_novo_usa_a_maior_versao_com_asar() {
    let h = tempfile::tempdir().unwrap();
    let a = app(h.path().join("Discord.app"), false);
    assert_eq!(real_app(&a, h.path()), None);
    versioned(h.path(), "app-0.0.99", true);
    let best = versioned(h.path(), "app-0.0.429", true);
    versioned(h.path(), "app-0.1.0", false);
    versioned(h.path(), "app-0.9.0-lixo", true);
    assert_eq!(real_app(&a, h.path()), Some(best.clone()));
    let newer = versioned(h.path(), "app-1.0.2", true);
    assert_eq!(real_app(&a, h.path()), Some(newer), "campo mais alto ganha dos seguintes");
}

#[test]
fn fakenitro_liga_uma_vez_e_depois_respeita_a_pessoa() {
    let h = tempfile::tempdir().unwrap();
    let mark = h.path().join("cache/fakenitro-ligado");
    let p = settings_path(h.path());
    let read = || serde_json::from_str::<Value>(&fs::read_to_string(&p).unwrap()).unwrap();
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    // Ilegível: não reescreve nem gasta a única vez
    for bad in ["{quebrado", "[]", r#"{"plugins": 3}"#] {
        fs::write(&p, bad).unwrap();
        assert!(!enable_fakenitro_once(h.path(), &mark));
        assert_eq!(fs::read_to_string(&p).unwrap(), bad);
        assert!(!mark.exists());
    }
    // O Vencord grava "enabled": false em todo plugin na primeira abertura: não é escolha de ninguém
    fs::write(&p, json!({"themeLinks": ["x"], "plugins": {"Other": {"enabled": false}, "FakeNitro": {"enabled": false, "transformEmojis": true}}}).to_string()).unwrap();
    assert!(enable_fakenitro_once(h.path(), &mark));
    assert_eq!(read(), json!({"themeLinks": ["x"], "plugins": {"Other": {"enabled": false}, "FakeNitro": {"enabled": true, "transformEmojis": true}}}));
    // Desligado depois disso, é escolha da pessoa
    fs::write(&p, json!({"plugins": {"FakeNitro": {"enabled": false}}}).to_string()).unwrap();
    assert!(!enable_fakenitro_once(h.path(), &mark));
    assert_eq!(read()["plugins"]["FakeNitro"]["enabled"], false);
}

#[test]
fn fakenitro_sem_configuracao_ou_ja_ligado() {
    let h = tempfile::tempdir().unwrap();
    let mark = h.path().join("cache/fakenitro-ligado");
    assert!(enable_fakenitro_once(h.path(), &mark));
    let text = fs::read_to_string(settings_path(h.path())).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&text).unwrap()["plugins"]["FakeNitro"]["enabled"], true);
    fs::remove_file(&mark).unwrap();
    assert!(!enable_fakenitro_once(h.path(), &mark), "já ligado: nada muda");
    assert!(mark.exists());
}

#[test]
fn sonda_de_permissao_nao_deixa_rastro() {
    let h = tempfile::tempdir().unwrap();
    let a = app(h.path().join("Discord.app"), false);
    assert!(can_modify(&a).unwrap());
    assert_eq!(fs::read_dir(a.join("Contents/Resources")).unwrap().count(), 0);
}

#[test]
fn sem_permissao_nao_grava_nada_no_vencord() {
    let h = tempfile::tempdir().unwrap();
    let a = app(h.path().join("Discord.app"), false);
    let r = a.join("Contents/Resources");
    fs::set_permissions(&r, fs::Permissions::from_mode(0o555)).unwrap();
    let e = inject(h.path(), &a, &h.path().join("c"), &|_| {});
    fs::set_permissions(&r, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(matches!(e, Err(InjectError::Denied)));
    assert!(!settings_path(h.path()).exists());
}

#[test]
fn ja_injetado_nao_baixa_nada() {
    let h = tempfile::tempdir().unwrap();
    let a = app(h.path().join("Discord.app"), false);
    fs::write(a.join("Contents/Resources/_app.asar"), "").unwrap();
    assert!(inject(h.path(), &a, &h.path().join("c"), &|_| {}).is_ok());
    assert!(!h.path().join("c/VencordInstallerCli-darwin").exists());
}
