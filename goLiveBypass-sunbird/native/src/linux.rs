use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::logger::log_line;
use crate::types::{validate_wireguard_profile, VpnState, LINUX_IFACE_NAME, LINUX_NETNS_NAME};

#[derive(Debug, Clone)]
pub struct LinuxStatus {
    pub state: VpnState,
    pub owned: bool,
    pub active: bool,
    pub requires_relaunch: bool,
    pub dependencies: Vec<String>,
    pub message: String,
}

pub fn owner_marker_path(data_dir: &Path) -> PathBuf {
    data_dir.join("sunbird-owner.json")
}

pub fn sunbird_profile_path(data_dir: &Path) -> PathBuf {
    data_dir.join("sunbird-active.conf")
}

fn command_exists(bin: &str) -> bool {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in path_var.split(':').filter(|d| !d.is_empty()) {
            let candidate = Path::new(dir).join(bin);
            if let Ok(meta) = fs::metadata(&candidate) {
                if meta.is_file() {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        if meta.permissions().mode() & 0o111 != 0 {
                            return true;
                        }
                    }
                    #[cfg(not(unix))]
                    return true;
                }
            }
        }
    }
    false
}

pub fn missing_linux_dependencies() -> Vec<String> {
    let mut missing = Vec::new();
    if !command_exists("ip") {
        missing.push("iproute2".into());
    }
    if !command_exists("wg") {
        missing.push("wireguard-tools".into());
    }
    if !Path::new("/dev/net/tun").exists() {
        missing.push("/dev/net/tun".into());
    }
    missing
}

pub fn netns_exists() -> bool {
    Path::new("/run/netns").join(LINUX_NETNS_NAME).exists()
}

fn current_pid_in_sunbird_netns() -> bool {
    let target_ns = Path::new("/run/netns").join(LINUX_NETNS_NAME);
    let self_ns = Path::new("/proc/self/ns/net");
    match (fs::metadata(target_ns), fs::metadata(self_ns)) {
        #[cfg(unix)]
        (Ok(a), Ok(b)) => {
            use std::os::unix::fs::MetadataExt;
            a.dev() == b.dev() && a.ino() == b.ino()
        }
        _ => false,
    }
}

pub fn inspect_linux_status(data_dir: &Path) -> LinuxStatus {
    let missing = missing_linux_dependencies();
    if !missing.is_empty() {
        return LinuxStatus {
            state: VpnState::DependencyMissing,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: missing,
            message: "Dependencias Linux ausentes para o namespace WireGuard".into(),
        };
    }

    let owner_exists = owner_marker_path(data_dir).is_file();
    let ns_up = netns_exists();
    let in_ns = current_pid_in_sunbird_netns();

    if ns_up && owner_exists && in_ns {
        return LinuxStatus {
            state: VpnState::Active,
            owned: true,
            active: true,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: format!("Ativo no namespace {LINUX_NETNS_NAME} ({LINUX_IFACE_NAME})"),
        };
    }

    if ns_up && owner_exists && !in_ns {
        return LinuxStatus {
            state: VpnState::RestartPending,
            owned: true,
            active: false,
            requires_relaunch: true,
            dependencies: Vec::new(),
            message: format!(
                "Namespace {LINUX_NETNS_NAME} pronto; reinicie o Discord Phoenix dentro dele."
            ),
        };
    }

    if !ns_up && owner_exists {
        return LinuxStatus {
            state: VpnState::RecoveryRequired,
            owned: true,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Sessao anterior encerrada sem limpeza; use Restaurar rede.".into(),
        };
    }

    LinuxStatus {
        state: VpnState::Inactive,
        owned: false,
        active: false,
        requires_relaunch: false,
        dependencies: Vec::new(),
        message: "Tunel Linux inativo".into(),
    }
}

pub fn activate_linux(profile_raw: &str, data_dir: &Path) -> LinuxStatus {
    let status = inspect_linux_status(data_dir);
    if status.state == VpnState::DependencyMissing {
        return status;
    }

    if let Err(err) = validate_wireguard_profile(profile_raw) {
        return LinuxStatus {
            state: VpnState::Inactive,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: err.into(),
        };
    }

    if fs::create_dir_all(data_dir).is_err() {
        return LinuxStatus {
            state: VpnState::RecoveryRequired,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Falha ao criar diretorio de estado Linux.".into(),
        };
    }

    let conf_path = sunbird_profile_path(data_dir);
    #[cfg(unix)]
    let write_res = {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(&conf_path)
            .and_then(|mut f| f.write_all(profile_raw.as_bytes()))
    };
    #[cfg(not(unix))]
    let write_res = fs::write(&conf_path, profile_raw);

    if write_res.is_err() {
        return LinuxStatus {
            state: VpnState::RecoveryRequired,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Falha ao gravar perfil WireGuard Linux.".into(),
        };
    }

    let owner_json = format!(
        "{{\"kind\":\"golivebypass-sunbird-vpn\",\"pid\":{},\"namespace\":\"{}\",\"interfaceName\":\"{}\"}}",
        std::process::id(),
        LINUX_NETNS_NAME,
        LINUX_IFACE_NAME,
    );
    let _ = fs::write(owner_marker_path(data_dir), owner_json);
    log_line(
        "info",
        "linux",
        &format!("Perfil gravado em {}; aguardando entrada no netns {LINUX_NETNS_NAME}", conf_path.display()),
    );

    if current_pid_in_sunbird_netns() {
        LinuxStatus {
            state: VpnState::Active,
            owned: true,
            active: true,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: format!("Tunel ativo em {LINUX_NETNS_NAME}"),
        }
    } else {
        LinuxStatus {
            state: VpnState::RestartPending,
            owned: true,
            active: false,
            requires_relaunch: true,
            dependencies: Vec::new(),
            message: format!(
                "Perfil preparado. Execute o Discord Phoenix em `ip netns exec {LINUX_NETNS_NAME}`."
            ),
        }
    }
}

pub fn deactivate_linux(data_dir: &Path) -> LinuxStatus {
    let owner_exists = owner_marker_path(data_dir).is_file();
    if !owner_exists {
        return LinuxStatus {
            state: VpnState::Inactive,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Nenhum tunel gerenciado pelo plugin no Linux".into(),
        };
    }

    if netns_exists() && command_exists("pkexec") {
        let ok = Command::new("pkexec")
            .args(["ip", "netns", "delete", LINUX_NETNS_NAME])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !ok && netns_exists() {
            return LinuxStatus {
                state: VpnState::RecoveryRequired,
                owned: true,
                active: false,
                requires_relaunch: false,
                dependencies: Vec::new(),
                message: "Nao foi possivel remover o namespace Linux (autorizacao cancelada ou falhou).".into(),
            };
        }
    }
    let _ = fs::remove_file(owner_marker_path(data_dir));
    log_line("info", "linux", "Estado Linux limpo");

    LinuxStatus {
        state: VpnState::Inactive,
        owned: false,
        active: false,
        requires_relaunch: false,
        dependencies: Vec::new(),
        message: "Tunel Linux encerrado".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_reports_inactive_in_fresh_temp_dir() {
        let dir = std::env::temp_dir().join(format!("sunbird-linux-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let st = inspect_linux_status(&dir);
        assert!(matches!(st.state, VpnState::Inactive | VpnState::DependencyMissing));
        let _ = fs::remove_dir_all(&dir);
    }
}
