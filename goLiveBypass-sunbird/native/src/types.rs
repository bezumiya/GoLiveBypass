use std::path::Path;

pub const VPN_SCHEMA_VERSION: u32 = 1;
pub const VPN_OWNER_KIND: &str = "golivebypass-sunbird-vpn";
pub const WIRESOCK_MIN_VERSION: &str = "3.8.2.1";
pub const WIRESOCK_FALLBACK_VERSION: &str = "3.4.8.1";
pub const LINUX_NETNS_NAME: &str = "golivebypass-sunbird";
pub const LINUX_IFACE_NAME: &str = "wg-sunbird0";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VpnState {
    Inactive,
    Authorizing,
    Preparing,
    Starting,
    RestartPending,
    Active,
    Stopping,
    BlockedExternal,
    DependencyMissing,
    RecoveryRequired,
}

impl VpnState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Inactive => "inactive",
            Self::Authorizing => "authorizing",
            Self::Preparing => "preparing",
            Self::Starting => "starting",
            Self::RestartPending => "restart_pending",
            Self::Active => "active",
            Self::Stopping => "stopping",
            Self::BlockedExternal => "blocked_external",
            Self::DependencyMissing => "dependency_missing",
            Self::RecoveryRequired => "recovery_required",
        }
    }
}

pub fn normalize_proton_username(value: &str) -> String {
    let trimmed = value.trim();
    for suffix in ["@protonmail.com", "@proton.me", "@pm.me"] {
        if trimmed.len() >= suffix.len()
            && trimmed[trimmed.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
        {
            return trimmed[..trimmed.len() - suffix.len()].to_string();
        }
    }
    trimmed.to_string()
}

pub fn validate_wireguard_profile(raw: &str) -> Result<(), &'static str> {
    let mut has_interface = false;
    let mut has_private_key = false;
    let mut has_address = false;
    let mut has_peer = false;
    let mut has_public_key = false;
    let mut has_endpoint = false;
    let mut section = "";

    for raw_line in raw.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            if line.eq_ignore_ascii_case("[Interface]") {
                section = "interface";
                has_interface = true;
            } else if line.eq_ignore_ascii_case("[Peer]") {
                section = "peer";
                has_peer = true;
            } else {
                section = "other";
            }
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim();
            let val = v.trim();
            if val.is_empty() {
                continue;
            }
            if section == "interface" {
                if key.eq_ignore_ascii_case("PrivateKey") {
                    has_private_key = true;
                } else if key.eq_ignore_ascii_case("Address") {
                    has_address = true;
                }
            } else if section == "peer" {
                if key.eq_ignore_ascii_case("PublicKey") {
                    has_public_key = true;
                } else if key.eq_ignore_ascii_case("Endpoint") {
                    has_endpoint = true;
                }
            }
        }
    }

    if !has_interface || !has_private_key || !has_address {
        return Err("Perfil WireGuard sem [Interface] valido (PrivateKey/Address).");
    }
    if !has_peer || !has_public_key || !has_endpoint {
        return Err("Perfil WireGuard sem [Peer] valido (PublicKey/Endpoint).");
    }
    Ok(())
}

/// Remove diretivas de rede/filtro e rejeita diretivas de execucao de comandos;
/// injeta `#@ws:AllowedApps = <exe>` em cada bloco `[Peer]`.
pub fn sanitize_wiresock_config(raw: &str, allowed_exe: &Path) -> Result<String, &'static str> {
    validate_wireguard_profile(raw)?;
    let exe_str = allowed_exe.to_str().ok_or("Caminho de executavel invalido.")?;
    if exe_str.contains('\r') || exe_str.contains('\n') || exe_str.contains(',') {
        return Err("Caminho incompativel com AllowedApps.");
    }

    let mut out = Vec::new();
    let mut in_peer = false;
    let mut inserted_for_peer = false;

    for raw_line in raw.lines() {
        let trimmed = raw_line.trim();
        let lower = trimmed.to_ascii_lowercase();
        for forbidden in ["preup", "postup", "predown", "postdown"] {
            if lower.starts_with(forbidden)
                && lower[forbidden.len()..].trim_start().starts_with('=')
            {
                return Err("Perfil WireGuard contem diretiva de comando nao permitida.");
            }
        }
        if lower.starts_with("dns") && lower[3..].trim_start().starts_with('=') {
            continue;
        }
        if lower.starts_with("allowedapps") || lower.starts_with("#@ws:") {
            continue;
        }
        if trimmed.eq_ignore_ascii_case("[Peer]") {
            if in_peer && !inserted_for_peer {
                out.push(format!("#@ws:AllowedApps = {exe_str}"));
            }
            in_peer = true;
            inserted_for_peer = false;
            out.push(raw_line.to_string());
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            if in_peer && !inserted_for_peer {
                out.push(format!("#@ws:AllowedApps = {exe_str}"));
                inserted_for_peer = true;
            }
            in_peer = false;
        }
        out.push(raw_line.to_string());
    }

    if in_peer && !inserted_for_peer {
        out.push(format!("#@ws:AllowedApps = {exe_str}"));
    }

    Ok(format!("{}\n", out.join("\n")))
}

pub fn json_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    out.push('"');
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub fn compare_dotted_version(a: &str, b: &str) -> std::cmp::Ordering {
    let parse = |s: &str| -> Vec<u64> {
        s.trim()
            .split('.')
            .map(|part| part.parse::<u64>().unwrap_or(0))
            .collect()
    };
    let va = parse(a);
    let vb = parse(b);
    let len = va.len().max(vb.len());
    for i in 0..len {
        let pa = *va.get(i).unwrap_or(&0);
        let pb = *vb.get(i).unwrap_or(&0);
        match pa.cmp(&pb) {
            std::cmp::Ordering::Equal => continue,
            other => return other,
        }
    }
    std::cmp::Ordering::Equal
}

#[cfg(test)]
mod tests {
    use super::*;

    const VALID_CONF: &str = "\
[Interface]
PrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
Address = 10.2.0.2/32
DNS = 10.2.0.1

[Peer]
PublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=
Endpoint = 1.2.3.4:51820
AllowedIPs = 0.0.0.0/0
";

    #[test]
    fn normalizes_proton_usernames() {
        assert_eq!(normalize_proton_username(" alice@proton.me "), "alice");
        assert_eq!(normalize_proton_username("bob@protonmail.com"), "bob");
        assert_eq!(normalize_proton_username("carol@pm.me"), "carol");
    }

    #[test]
    fn sanitizes_wiresock_profile_with_single_allowed_app() {
        let sanitized =
            sanitize_wiresock_config(VALID_CONF, Path::new("C:\\Discord\\Discord.exe")).unwrap();
        assert!(!sanitized.contains("DNS ="));
        assert!(sanitized.contains("#@ws:AllowedApps = C:\\Discord\\Discord.exe"));
    }

    #[test]
    fn rejects_incomplete_wireguard_profile() {
        assert!(validate_wireguard_profile("[Interface]\nAddress = 10.0.0.2/32\n").is_err());
    }

    #[test]
    fn rejects_unsafe_characters_in_allowed_apps_path() {
        assert!(sanitize_wiresock_config(VALID_CONF, Path::new("C:\\Bad,Path\\a.exe")).is_err());
        assert!(sanitize_wiresock_config(VALID_CONF, Path::new("C:\\Bad\nPath\\a.exe")).is_err());
        assert!(sanitize_wiresock_config(VALID_CONF, Path::new("C:\\Bad\rPath\\a.exe")).is_err());
    }

    #[test]
    fn strips_multiple_dns_and_allowed_apps_and_compares_versions() {
        let noisy = "\
[Interface]
PrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
Address = 10.2.0.2/32
DNS = 1.1.1.1
dns=8.8.8.8

[Peer]
AllowedApps = evil.exe
#@ws:AllowedApps = old.exe
PublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=
Endpoint = 1.2.3.4:51820
";
        let clean = sanitize_wiresock_config(noisy, Path::new("C:\\Phoenix\\discord-phoenix.exe")).unwrap();
        assert!(!clean.contains("1.1.1.1"));
        assert!(!clean.contains("8.8.8.8"));
        assert!(!clean.contains("evil.exe"));
        assert!(!clean.contains("old.exe"));
        assert_eq!(clean.matches("AllowedApps").count(), 1);
        assert_eq!(
            compare_dotted_version("3.10.0.0", "3.8.2.1"),
            std::cmp::Ordering::Greater
        );
    }

    #[test]
    fn rejects_command_directives_and_handles_multiple_peers() {
        let with_preup = "\
[Interface]
PrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
Address = 10.2.0.2/32
PreUp = calc.exe

[Peer]
PublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=
Endpoint = 1.2.3.4:51820
";
        assert!(sanitize_wiresock_config(with_preup, Path::new("C:\\Discord\\Discord.exe")).is_err());

        let two_peers = "\
[Interface]
PrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
Address = 10.2.0.2/32

[Peer]
PublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=
Endpoint = 1.2.3.4:51820
[Peer]
PublicKey = CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=
Endpoint = 5.6.7.8:51820
";
        let clean = sanitize_wiresock_config(two_peers, Path::new("C:\\Discord\\Discord.exe")).unwrap();
        assert_eq!(clean.matches("#@ws:AllowedApps = C:\\Discord\\Discord.exe").count(), 2);
    }
}
