//! Conf WireGuard: leitura, validação e reescrita para split tunnel.
use crate::paths;
use regex::Regex;
use std::fs;
use std::io;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::Path;

/// Ranges Cloudflare usados pelo Discord (gateway, API e voz *.discord.media).
/// Split tunnel: só esse tráfego passa pela VPN; o resto fica na conexão direta.
pub const DISCORD_ALLOWED_IPS: &str = "162.159.0.0/16, 104.16.0.0/12";

/// Ranges IPv6 da Cloudflare rejeitados com o túnel ativo, para o Discord cair no IPv4 tunelado.
pub const DISCORD_REJECT_V6: [&str; 2] = ["2606:4700::/32", "2a06:98c0::/29"];

/// Sem keepalive o handshake só sai com tráfego para os ranges do Discord, e o
/// helper desiste em 15 s se o Discord estiver fechado.
const DEFAULT_KEEPALIVE: u32 = 25;

const KEYS: [&str; 8] = [
    "PrivateKey", "Address", "ListenPort", "MTU", "PublicKey", "PresharedKey", "Endpoint", "PersistentKeepalive",
];

#[derive(Default)]
pub struct WgConfig {
    pub interface: Vec<String>,
    pub peer: Vec<String>,
}

pub fn parse(text: &str) -> WgConfig {
    let mut c = WgConfig::default();
    let mut section: Option<bool> = None;
    for line in text.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        match line.to_lowercase().as_str() {
            "[interface]" => section = Some(false),
            "[peer]" => section = Some(true),
            _ => match section {
                Some(false) => c.interface.push(line.into()),
                Some(true) => c.peer.push(line.into()),
                None => {}
            },
        }
    }
    c
}

/// Mensagens de erro para a tela; vazio quando o conf serve.
pub fn validate(c: &WgConfig) -> Vec<String> {
    let has = |lines: &[String], key: &str| lines.iter().any(|l| l.to_lowercase().starts_with(key));
    let mut errors = vec![];
    if !has(&c.interface, "privatekey") {
        errors.push("O bloco [Interface] não tem PrivateKey.");
    }
    if c.peer.is_empty() {
        errors.push("O arquivo não tem um bloco [Peer].");
    } else {
        if !has(&c.peer, "publickey") {
            errors.push("O bloco [Peer] não tem PublicKey.");
        }
        if !has(&c.peer, "endpoint") {
            errors.push("O bloco [Peer] não tem Endpoint (servidor).");
        }
    }
    errors.into_iter().map(String::from).collect()
}

/// Só as chaves que o helper aceita, com a capitalização canônica. DNS e hooks (PostUp etc.) saem.
pub fn normalize(lines: &[String]) -> Vec<String> {
    lines
        .iter()
        .filter_map(|l| {
            let (key, value) = l.split_once('=')?;
            let key = KEYS.iter().find(|k| k.eq_ignore_ascii_case(key.trim()))?;
            Some(format!("{key} = {}", value.trim()))
        })
        .collect()
}

pub fn has_key(lines: &[String], key: &str) -> bool {
    lines.iter().any(|l| l.starts_with(&format!("{key} =")))
}

/// Monta o conf final a partir de linhas já normalizadas.
pub fn render(interface: Vec<String>, mut peer: Vec<String>, allowed_ips: &str) -> String {
    if !has_key(&peer, "PersistentKeepalive") {
        peer.push(format!("PersistentKeepalive = {DEFAULT_KEEPALIVE}"));
    }
    format!("[Interface]\n{}\n\n[Peer]\n{}\nAllowedIPs = {allowed_ips}\n", interface.join("\n"), peer.join("\n"))
}

pub fn rewrite_split_tunnel(c: &WgConfig) -> String {
    render(normalize(&c.interface), normalize(&c.peer), DISCORD_ALLOWED_IPS)
}

/// Grava só para o dono, inclusive quando o arquivo já existia com outra permissão.
pub fn write_private(path: &Path, data: &str) -> io::Result<()> {
    use std::io::Write;
    let mut f = fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path)?;
    f.set_permissions(fs::Permissions::from_mode(0o600))?;
    f.write_all(data.as_bytes())
}

pub fn ensure_data_dir(home: &Path) -> io::Result<()> {
    fs::DirBuilder::new().recursive(true).mode(0o700).create(paths::data(home))
}

/// Valida, reescreve e grava. Devolve os erros de validação (vazio = gravado).
pub fn import(home: &Path, raw: &str) -> io::Result<Vec<String>> {
    let parsed = parse(raw);
    let errors = validate(&parsed);
    if errors.is_empty() {
        ensure_data_dir(home)?;
        write_private(&paths::conf(home), &rewrite_split_tunnel(&parsed))?;
    }
    Ok(errors)
}

pub fn has_config(home: &Path) -> bool {
    fs::read_to_string(paths::conf(home)).is_ok_and(|t| validate(&parse(&t)).is_empty())
}

/// Confs de versões antigas podem estar full-tunnel ou sem keepalive.
pub fn needs_normalizing(text: &str) -> bool {
    Regex::new(r"(?i)AllowedIPs\s*=.*(0\.0\.0\.0/0|::/0)").unwrap().is_match(text)
        || !Regex::new(r"(?im)^PersistentKeepalive\s*=").unwrap().is_match(text)
}
