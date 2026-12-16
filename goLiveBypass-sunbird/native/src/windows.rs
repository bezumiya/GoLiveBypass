use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::logger::log_line;
use crate::types::{
    compare_dotted_version, json_escape, sanitize_wiresock_config, VpnState, VPN_OWNER_KIND,
    WIRESOCK_FALLBACK_VERSION, WIRESOCK_MIN_VERSION,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WireSockOrigin {
    None,
    SunbirdPlugin,
    External,
}

#[derive(Debug, Clone)]
pub struct WindowsStatus {
    pub state: VpnState,
    pub owned: bool,
    pub active: bool,
    pub managed_conflict: bool,
    pub external_reason: Option<String>,
    pub dependencies: Vec<String>,
    pub message: String,
}

pub fn wiresock_search_paths() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(base) = std::env::var(var) {
            roots.push(PathBuf::from(&base).join("WireSock Secure Connect").join("bin"));
            roots.push(PathBuf::from(&base).join("WireSock VPN Client").join("bin"));
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        roots.push(PathBuf::from(local).join("GoLiveBypass").join("wiresock"));
    }
    roots
}

pub fn find_wiresock_exe() -> Option<PathBuf> {
    for dir in wiresock_search_paths() {
        let candidate = dir.join("wiresock-client.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn owner_marker_path(data_dir: &Path) -> PathBuf {
    data_dir.join("sunbird-owner.json")
}

pub fn sunbird_profile_path(data_dir: &Path) -> PathBuf {
    data_dir.join("sunbird-active.conf")
}

pub fn classify_service_state(sc_output: &str, owner_exists: bool) -> (bool, WireSockOrigin) {
    let running = sc_output.contains("RUNNING");
    if !running {
        return (false, WireSockOrigin::None);
    }
    if owner_exists {
        (true, WireSockOrigin::SunbirdPlugin)
    } else {
        (true, WireSockOrigin::External)
    }
}

pub fn is_wiresock_version_compatible(version: &str) -> bool {
    compare_dotted_version(version, WIRESOCK_MIN_VERSION) != std::cmp::Ordering::Less
        || version.trim() == WIRESOCK_FALLBACK_VERSION
}

#[cfg(target_os = "windows")]
fn query_wiresock_service() -> String {
    for svc in ["wiresock-client-service", "wiresock-pro-client-service"] {
        if let Ok(out) = Command::new("sc").args(["query", svc]).output() {
            let text = String::from_utf8_lossy(&out.stdout);
            if text.contains("RUNNING") || text.contains("STOPPED") {
                return text.into_owned();
            }
        }
    }
    String::new()
}

#[cfg(not(target_os = "windows"))]
fn query_wiresock_service() -> String {
    String::new()
}

pub fn inspect_windows_status(data_dir: &Path) -> WindowsStatus {
    let exe = find_wiresock_exe();
    let owner_exists = owner_marker_path(data_dir).is_file();
    let sc_out = query_wiresock_service();
    let (running, origin) = classify_service_state(&sc_out, owner_exists);

    if running && origin == WireSockOrigin::External {
        return WindowsStatus {
            state: VpnState::BlockedExternal,
            owned: false,
            active: false,
            managed_conflict: false,
            external_reason: Some(
                "Servico WireSock externo em execucao; o plugin recusa assumir ou parar.".into(),
            ),
            dependencies: Vec::new(),
            message: "WireSock externo detectado".into(),
        };
    }

    if exe.is_none() {
        return WindowsStatus {
            state: VpnState::DependencyMissing,
            owned: false,
            active: false,
            managed_conflict: false,
            external_reason: None,
            dependencies: vec!["wiresock".into()],
            message: "WireSock nao encontrado no Windows".into(),
        };
    }

    if running && origin == WireSockOrigin::SunbirdPlugin {
        return WindowsStatus {
            state: VpnState::Active,
            owned: true,
            active: true,
            managed_conflict: false,
            external_reason: None,
            dependencies: Vec::new(),
            message: "Tunel WireSock ativo para o Discord Phoenix".into(),
        };
    }

    WindowsStatus {
        state: VpnState::Inactive,
        owned: owner_exists,
        active: false,
        managed_conflict: false,
        external_reason: None,
        dependencies: Vec::new(),
        message: "Tunel inativo".into(),
    }
}

pub fn activate_windows(profile_raw: &str, data_dir: &Path) -> WindowsStatus {
    let status = inspect_windows_status(data_dir);
    if status.state == VpnState::BlockedExternal || status.state == VpnState::DependencyMissing {
        return status;
    }

    let current_exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => {
            return WindowsStatus {
                state: VpnState::RecoveryRequired,
                owned: false,
                active: false,
                managed_conflict: false,
                external_reason: None,
                dependencies: Vec::new(),
                message: "Nao foi possivel identificar o executavel do Discord Phoenix.".into(),
            };
        }
    };

    let sanitized = match sanitize_wiresock_config(profile_raw, &current_exe) {
        Ok(cfg) => cfg,
        Err(err) => {
            return WindowsStatus {
                state: VpnState::Inactive,
                owned: false,
                active: false,
                managed_conflict: false,
                external_reason: None,
                dependencies: Vec::new(),
                message: err.into(),
            };
        }
    };

    if fs::create_dir_all(data_dir).is_err() {
        return WindowsStatus {
            state: VpnState::RecoveryRequired,
            owned: false,
            active: false,
            managed_conflict: false,
            external_reason: None,
            dependencies: Vec::new(),
            message: "Falha ao criar diretorio de estado do plugin.".into(),
        };
    }

    let conf_path = sunbird_profile_path(data_dir);
    if fs::write(&conf_path, sanitized).is_err() {
        return WindowsStatus {
            state: VpnState::RecoveryRequired,
            owned: false,
            active: false,
            managed_conflict: false,
            external_reason: None,
            dependencies: Vec::new(),
            message: "Falha ao gravar perfil WireSock.".into(),
        };
    }

    let Some(ws_exe) = find_wiresock_exe() else {
        return inspect_windows_status(data_dir);
    };

    log_line(
        "info",
        "windows",
        &format!("Iniciando WireSock para {}", current_exe.display()),
    );

    match Command::new(ws_exe)
        .args(["run", "-config"])
        .arg(&conf_path)
        .args(["-log-level", "all"])
        .spawn()
    {
        Ok(mut child) => {
            let ws_pid = child.id();
            std::thread::sleep(std::time::Duration::from_millis(150));
            if let Ok(Some(exit)) = child.try_wait() {
                let _ = fs::remove_file(owner_marker_path(data_dir));
                return WindowsStatus {
                    state: VpnState::RecoveryRequired,
                    owned: false,
                    active: false,
                    managed_conflict: false,
                    external_reason: None,
                    dependencies: Vec::new(),
                    message: format!("WireSock encerrou logo apos iniciar ({exit})."),
                };
            }
            let owner_json = format!(
                "{{\"kind\":{},\"pid\":{},\"wiresockPid\":{},\"profilePath\":{}}}",
                json_escape(VPN_OWNER_KIND),
                std::process::id(),
                ws_pid,
                json_escape(&conf_path.to_string_lossy()),
            );
            let _ = fs::write(owner_marker_path(data_dir), owner_json);
            WindowsStatus {
                state: VpnState::Active,
                owned: true,
                active: true,
                managed_conflict: false,
                external_reason: None,
                dependencies: Vec::new(),
                message: "Tunel WireSock iniciado".into(),
            }
        }
        Err(err) => {
            let _ = fs::remove_file(owner_marker_path(data_dir));
            log_line("error", "windows", &format!("Falha ao iniciar WireSock: {err}"));
            WindowsStatus {
                state: VpnState::RecoveryRequired,
                owned: false,
                active: false,
                managed_conflict: false,
                external_reason: None,
                dependencies: Vec::new(),
                message: format!("Falha ao iniciar WireSock: {err}"),
            }
        }
    }
}

pub fn deactivate_windows(data_dir: &Path) -> WindowsStatus {
    let status = inspect_windows_status(data_dir);
    if status.state == VpnState::BlockedExternal && !status.owned {
        return status;
    }
    if !status.owned {
        return WindowsStatus {
            state: VpnState::Inactive,
            owned: false,
            active: false,
            managed_conflict: false,
            external_reason: None,
            dependencies: Vec::new(),
            message: "Nenhum tunel gerenciado ativo".into(),
        };
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(raw_owner) = fs::read_to_string(owner_marker_path(data_dir)) {
            if let Some(ws_pid_pos) = raw_owner.find("\"wiresockPid\":") {
                let digits: String = raw_owner[ws_pid_pos + 14..]
                    .trim_start()
                    .chars()
                    .take_while(|c| c.is_ascii_digit())
                    .collect();
                if let Ok(pid) = digits.parse::<u32>() {
                    if pid > 0 {
                        let _ = Command::new("taskkill")
                            .args(["/F", "/PID", &pid.to_string()])
                            .output();
                    }
                }
            }
        }
    }
    let after = query_wiresock_service();
    if after.contains("RUNNING") {
        return WindowsStatus {
            state: VpnState::RecoveryRequired,
            owned: true,
            active: true,
            managed_conflict: false,
            external_reason: None,
            dependencies: Vec::new(),
            message: "Servico WireSock ainda em execucao apos tentativa de parada.".into(),
        };
    }
    let _ = fs::remove_file(owner_marker_path(data_dir));
    log_line("info", "windows", "Tunel WireSock do plugin encerrado");

    WindowsStatus {
        state: VpnState::Inactive,
        owned: false,
        active: false,
        managed_conflict: false,
        external_reason: None,
        dependencies: Vec::new(),
        message: "Tunel encerrado".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_external_wiresock_when_no_owner_marker() {
        let (running, origin) = classify_service_state("STATE : 4 RUNNING", false);
        assert!(running);
        assert_eq!(origin, WireSockOrigin::External);
    }

    #[test]
    fn recognizes_owned_wiresock_when_owner_marker_present() {
        let (running, origin) = classify_service_state("STATE : 4 RUNNING", true);
        assert!(running);
        assert_eq!(origin, WireSockOrigin::SunbirdPlugin);
    }

    #[test]
    fn checks_wiresock_version_compatibility() {
        assert!(is_wiresock_version_compatible("3.8.2.1"));
        assert!(is_wiresock_version_compatible("3.4.8.1"));
        assert!(!is_wiresock_version_compatible("3.1.0.0"));
    }
}
