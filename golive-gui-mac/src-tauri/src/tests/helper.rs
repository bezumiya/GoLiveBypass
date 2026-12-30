use crate::helper::*;
use std::fs;
use std::path::Path;
use std::process::Command;

#[test]
fn script_e_sudoers_identicos_aos_do_electron() {
    assert_eq!(script("BINS_HASH"), include_str!("../../tests/golden/helper.sh"));
    assert_eq!(SUDOERS, include_str!("../../tests/golden/sudoers"));
}

#[test]
fn hash_dos_binarios_igual_ao_do_electron() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../resources/bin");
    assert_eq!(bins_hash(&dir).unwrap(), include_str!("../../tests/golden/bins-hash.txt"));
}

#[test]
fn hash_muda_com_qualquer_binario() {
    let d = tempfile::tempdir().unwrap();
    for b in BINS { fs::write(d.path().join(b), b).unwrap(); }
    let h = bins_hash(d.path()).unwrap();
    fs::write(d.path().join("wg-quick"), "mudou").unwrap();
    assert_ne!(bins_hash(d.path()).unwrap(), h);
}

fn sanitize(conf: &str) -> String {
    let s = script("");
    let re = regex::Regex::new(r#"awk -v allowed='([^']+)' '([\s\S]+?)' "\$src""#).unwrap();
    let c = re.captures(&s).unwrap();
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("in.conf");
    fs::write(&src, conf).unwrap();
    let out = Command::new("awk").args(["-v", &format!("allowed={}", &c[1]), &c[2]]).arg(&src).output().unwrap();
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn sanitize_forca_allowedips_e_descarta_postup_e_dns() {
    let out = sanitize("[interface]\r\nprivatekey=k\r\nDNS = 1.1.1.1\r\nPostUp = touch /tmp/pwn\r\n[PEER]\r\npublickey = p\r\nAllowedIPs = 0.0.0.0/0, ::/0\r\nENDPOINT= 1.2.3.4:51820\r\n");
    assert_eq!(out, "[Interface]\nPrivateKey = k\n[Peer]\nAllowedIPs = 162.159.0.0/16, 104.16.0.0/12\nPublicKey = p\nEndpoint = 1.2.3.4:51820\n");
}

#[test]
fn script_de_instalacao_e_bash_valido_e_carrega_helper_e_sudoers() {
    let s = install_script(Path::new("/tmp/pasta com 'aspas'"), "abc");
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("i.sh");
    fs::write(&f, &s).unwrap();
    assert!(Command::new("bash").arg("-n").arg(&f).status().unwrap().success());
    assert!(s.contains(&script("abc")) && s.contains(SUDOERS));
}

#[test]
fn acha_as_rejeicoes_ipv6_do_helper() {
    assert!(has_v6_rejects("Destination Gateway Flags Netif\n2606:4700::/32    ::1    UGRSc    lo0"));
    assert!(!has_v6_rejects("2606:4700::/32  fe80::1%en0  UGSc  en0\ndefault  fe80::1%en0  UGcg  en0"));
}

#[test]
fn reconhece_quando_o_sudo_pede_senha() {
    assert!(sudo_denied("sudo: a password is required"));
    assert!(!sudo_denied("handshake_timeout"));
}
