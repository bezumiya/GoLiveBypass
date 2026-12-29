use crate::updater::*;
use serde_json::{json, Value};

fn dmg(v: &str) -> Value { json!({ "name": format!("GoLiveBypass-macos-{v}-universal.dmg"), "browser_download_url": format!("https://x/{v}.dmg") }) }

#[test]
fn pega_a_maior_versao_macos() {
    let rel = json!([
        { "tag_name": "v2.0.10-beta-3", "prerelease": true, "assets": [{ "name": "GoLiveBypass.exe" }] },
        { "tag_name": "v2.0.9", "assets": [{ "name": "GoLiveBypass.exe" }, { "name": "GoLiveBypass.dmg" }] },
        { "tag_name": "macos-v0.6.0", "assets": [dmg("0.6.0")] },
        { "tag_name": "macos-v0.7.0", "assets": [dmg("0.7.0")] },
        { "tag_name": "macos-v0.8.0", "draft": true, "assets": [dmg("0.8.0")] },
    ]);
    let v = |cur| pick_release(&rel, cur, "arm64").map(|r| r.0);
    assert_eq!(v("0.5.1").as_deref(), Some("0.7.0"));
    assert_eq!(v("0.7.0"), None);
    assert_eq!(v("0.7.0-beta.1").as_deref(), Some("0.7.0"));
    assert_eq!(v("0.6.9-beta.1").as_deref(), Some("0.7.0"));
    assert_eq!(pick_release(&json!([{ "tag_name": "v0.10.0", "assets": [dmg("0.10.0")] }]), "0.9.0", "x64").unwrap().0, "0.10.0", "tag de fork e comparação numérica");
    assert!(pick_release(&Value::Null, "0.1.0", "x64").is_none());
}

#[test]
fn prefere_o_dmg_da_arquitetura_e_cai_no_universal() {
    let assets = json!([dmg("1.0.0"), { "name": "GoLiveBypass-macos-1.0.0-arm64.dmg" }]);
    assert_eq!(pick_asset(&assets, "arm64").unwrap()["name"], "GoLiveBypass-macos-1.0.0-arm64.dmg");
    assert_eq!(pick_asset(&assets, "x64").unwrap()["name"], "GoLiveBypass-macos-1.0.0-universal.dmg");
}

#[test]
fn sha256_publicado() {
    let mut a = dmg("0.6.0");
    let nada = |_: &str| -> Result<String, String> { panic!("não deveria baixar") };
    assert_eq!(expected_sha256(&a, &json!([a]), &nada), None);
    let side = json!([a, { "name": "GoLiveBypass-macos-0.6.0-universal.dmg.sha256", "browser_download_url": "https://x/side" }]);
    assert_eq!(expected_sha256(&a, &side, &|_| Ok(format!("{}  nome\n", "b".repeat(64)))), Some("b".repeat(64)));
    assert_eq!(expected_sha256(&a, &side, &|_| Ok("lixo".into())), None);
    a["digest"] = json!(format!("sha256:{}", "A".repeat(64)));
    assert_eq!(expected_sha256(&a, &side, &nada), Some("a".repeat(64)));
}

#[test]
fn repositorio_do_build_ou_o_oficial() {
    assert_eq!(repo(Some("GabrielRanna/GoLiveBypass")), "GabrielRanna/GoLiveBypass");
    assert_eq!(repo(Some("../../evil?x=1")), "bezumiya/GoLiveBypass");
    assert_eq!(repo(None), "bezumiya/GoLiveBypass");
}
