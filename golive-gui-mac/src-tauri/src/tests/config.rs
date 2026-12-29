use crate::config::*;
use crate::paths;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

const VALID: &str = "[Interface]\nPrivateKey = a\nAddress = 10.0.0.2/32\n[Peer]\nPublicKey = b\nEndpoint = 1.2.3.4:51820\nAllowedIPs = 10.0.0.0/24";

#[test]
fn separa_interface_e_peer_ignorando_comentarios() {
    let c = parse("# comentário\n[Interface]\nPrivateKey = aaa\n\n[Peer]\nPublicKey = bbb\nEndpoint = 203.0.113.9:51820");
    assert_eq!(c.interface, ["PrivateKey = aaa"]);
    assert_eq!(c.peer, ["PublicKey = bbb", "Endpoint = 203.0.113.9:51820"]);
}

#[test]
fn reescrita_igual_a_do_typescript() {
    let raw = include_str!("../../tests/golden/conf-in.conf");
    assert_eq!(rewrite_split_tunnel(&parse(raw)), include_str!("../../tests/golden/conf-mac.conf"));
}

#[test]
fn poe_keepalive_quando_falta_e_mantem_o_que_existe() {
    assert!(rewrite_split_tunnel(&parse(VALID)).contains("PersistentKeepalive = 25"));
    let t = rewrite_split_tunnel(&parse(&format!("{VALID}\npersistentkeepalive = 15")));
    assert!(t.contains("PersistentKeepalive = 15") && !t.contains("= 25"));
}

#[test]
fn valida_os_campos_obrigatorios() {
    let e = validate(&parse("[Interface]\nPrivateKey = a\n[Peer]\nPublicKey = b"));
    assert_eq!(e, ["O bloco [Peer] não tem Endpoint (servidor)."]);
    assert_eq!(validate(&parse("[Interface]\nPrivateKey = a")), ["O arquivo não tem um bloco [Peer]."]);
    assert!(validate(&parse("[interface]\nprivatekey = a\n[peer]\npublickey = b\nendpoint=1.2.3.4:1")).is_empty());
}

#[test]
fn grava_o_conf_reescrito_com_0600_mesmo_sobre_um_arquivo_aberto() {
    let home = tempfile::tempdir().unwrap();
    let p = paths::conf(home.path());
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(&p, "velho").unwrap();
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert!(import(home.path(), VALID).unwrap().is_empty());
    assert!(std::fs::read_to_string(&p).unwrap().contains("162.159.0.0/16"));
    assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
    assert!(has_config(home.path()));
}

#[test]
fn nao_grava_conf_invalido() {
    let home = tempfile::tempdir().unwrap();
    assert!(!import(home.path(), "[Interface]\nPrivateKey = a").unwrap().is_empty());
    assert!(!paths::conf(home.path()).exists());
    assert!(!has_config(home.path()));
}

#[test]
fn conf_antigo_sem_keepalive_ou_full_tunnel_precisa_de_normalizacao() {
    assert!(needs_normalizing("PersistentKeepalive = 25\nAllowedIPs = 0.0.0.0/0"));
    assert!(needs_normalizing("AllowedIPs = 162.159.0.0/16"));
    assert!(!needs_normalizing("PersistentKeepalive = 25\nAllowedIPs = 162.159.0.0/16"));
}

#[test]
fn pastas_iguais_as_do_electron() {
    assert_eq!(paths::data(Path::new("/Users/bubu")), Path::new("/Users/bubu/Library/Application Support/GoLiveBypass"));
}
