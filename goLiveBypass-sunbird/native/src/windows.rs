use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

pub fn parse_sc_service_state(sc_output: &str) -> Option<u32> {
    for line in sc_output.lines() {
        let Some((lhs, rhs)) = line.split_once(':') else {
            continue;
        };
        let label = lhs.trim();
        if label.is_empty() || label.chars().any(|c| c.is_ascii_digit() || c == '/' || c == '\\') {
            continue;
        }
        let mut tokens = rhs.split_whitespace();
        let Some(first) = tokens.next() else {
            continue;
        };
        let Some(second) = tokens.next() else {
            continue;
        };
        // sc.exe mantem os identificadores simbolicos de TYPE em ingles em todas as localizacoes.
        let second_upper = second.to_ascii_uppercase();
        if second_upper.ends_with("_PROCESS") || second_upper.ends_with("_DRIVER") {
            continue;
        }
        if let Ok(code) = first.parse::<u32>() {
            if (1..=7).contains(&code) {
                return Some(code);
            }
        }
    }
    let upper = sc_output.to_ascii_uppercase();
    if upper.contains("RUNNING") {
        Some(4)
    } else if upper.contains("STOPPED") {
        Some(1)
    } else {
        None
    }
}

pub fn parse_owner_wiresock_pid(raw_owner: &str) -> Option<u32> {
    let key_pos = raw_owner.find("\"wiresockPid\"")?;
    let after_key = raw_owner[key_pos + 13..].trim_start();
    let after_colon = after_key.strip_prefix(':')?.trim_start();
    let digits: String = after_colon
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse::<u32>().ok().filter(|&pid| pid > 0)
}

fn parse_csv_quoted_columns(line: &str) -> Vec<String> {
    let mut cols = Vec::new();
    let mut chars = line.trim().chars().peekable();
    while let Some(&c) = chars.peek() {
        if c == '"' {
            chars.next();
            let mut val = String::new();
            while let Some(ch) = chars.next() {
                if ch == '"' {
                    if chars.peek() == Some(&'"') {
                        chars.next();
                        val.push('"');
                    } else {
                        break;
                    }
                } else {
                    val.push(ch);
                }
            }
            cols.push(val);
            if chars.peek() == Some(&',') {
                chars.next();
            }
        } else {
            break;
        }
    }
    cols
}

pub fn tasklist_csv_matches_wiresock_pid(output: &str, pid: u32) -> bool {
    let pid_str = pid.to_string();
    output.lines().any(|line| {
        let cols = parse_csv_quoted_columns(line);
        cols.len() >= 2
            && cols[0].eq_ignore_ascii_case("wiresock-client.exe")
            && cols[1] == pid_str
    })
}

#[cfg(target_os = "windows")]
fn is_wiresock_pid_alive(pid: u32) -> bool {
    let filter = format!("PID eq {pid}");
    let Ok(out) = Command::new("tasklist")
        .args(["/FI", &filter, "/FO", "CSV", "/NH"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    tasklist_csv_matches_wiresock_pid(&text, pid)
}

#[cfg(not(target_os = "windows"))]
fn is_wiresock_pid_alive(_pid: u32) -> bool {
    false
}

pub fn classify_service_state(sc_output: &str, owner_exists: bool) -> (bool, WireSockOrigin) {
    let running = parse_sc_service_state(sc_output) == Some(4);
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
        if let Ok(out) = Command::new("sc")
            .args(["query", svc])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if parse_sc_service_state(&text).is_some() {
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
    let owner_path = owner_marker_path(data_dir);
    let owner_raw = fs::read_to_string(&owner_path).ok();
    let owner_exists = owner_raw.is_some();
    let child_pid = owner_raw.as_deref().and_then(parse_owner_wiresock_pid);
    let child_alive = child_pid.map(is_wiresock_pid_alive).unwrap_or(false);
    let sc_out = query_wiresock_service();
    let (service_running, origin) = classify_service_state(&sc_out, owner_exists);

    if service_running && origin == WireSockOrigin::External {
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

    if child_alive || (service_running && origin == WireSockOrigin::SunbirdPlugin) {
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

    if owner_exists && !child_alive && !service_running {
        // Limpa marcador orfao (ex.: apos crash/reboot) para evitar taskkill em PID reciclado.
        let _ = fs::remove_file(&owner_path);
    }

    WindowsStatus {
        state: VpnState::Inactive,
        owned: false,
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
    if status.owned && status.active {
        let stopped = deactivate_windows(data_dir);
        if stopped.active || stopped.state == VpnState::RecoveryRequired {
            return stopped;
        }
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

    let mut ws_cmd = Command::new(ws_exe);
    ws_cmd
        .args(["run", "-config"])
        .arg(&conf_path)
        .args(["-log-level", "error"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        ws_cmd.creation_flags(CREATE_NO_WINDOW);
    }
    match ws_cmd.spawn()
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

    let managed_pid = fs::read_to_string(owner_marker_path(data_dir))
        .ok()
        .as_deref()
        .and_then(parse_owner_wiresock_pid);
    #[cfg(target_os = "windows")]
    {
        if let Some(pid) = managed_pid {
            if is_wiresock_pid_alive(pid) {
                let filter = format!("PID eq {pid}");
                let _ = Command::new("taskkill")
                    .args(["/F", "/FI", &filter, "/IM", "wiresock-client.exe"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();
            }
        }
    }
    let after = query_wiresock_service();
    let still_running = parse_sc_service_state(&after) == Some(4)
        || managed_pid.map(is_wiresock_pid_alive).unwrap_or(false);
    if still_running {
        return WindowsStatus {
            state: VpnState::RecoveryRequired,
            owned: true,
            active: true,
            managed_conflict: false,
            external_reason: None,
            dependencies: Vec::new(),
            message: "WireSock ainda em execucao apos tentativa de parada.".into(),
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
    fn parses_localized_sc_query_states_and_ignores_driver_type() {
        let pt_br_running = "NOME_DO_SERVIÇO: wiresock-client-service\n        TIPO               : 10  WIN32_OWN_PROCESS\n        ESTADO             : 4  EM EXECUÇÃO\n";
        let pt_br_stopped = "        ESTADO             : 1  PARADO\n";
        let de_running = "        ZUSTAND            : 4  RUNNING\n";
        let driver_then_running = "SERVICE_NAME: wiresock-client-service\n        TYPE               : 1  KERNEL_DRIVER\n        STATE              : 4  RUNNING\n";
        let vi_running = "        TRẠNG THÁI         : 4  ĐANG CHẠY\n";
        let ru_running = "        СОСТОЯНИЕ          : 4  РАБОТАЕТ\n";
        assert_eq!(parse_sc_service_state(pt_br_running), Some(4));
        assert_eq!(parse_sc_service_state(pt_br_stopped), Some(1));
        assert_eq!(parse_sc_service_state(de_running), Some(4));
        assert_eq!(parse_sc_service_state(driver_then_running), Some(4));
        assert_eq!(parse_sc_service_state(vi_running), Some(4));
        assert_eq!(parse_sc_service_state(ru_running), Some(4));
        assert_eq!(classify_service_state(pt_br_running, false), (true, WireSockOrigin::External));
        assert_eq!(classify_service_state(pt_br_running, true), (true, WireSockOrigin::SunbirdPlugin));
        assert_eq!(classify_service_state(pt_br_stopped, true), (false, WireSockOrigin::None));
    }

    #[test]
    fn parses_owner_wiresock_pid_and_matches_exact_tasklist_csv_columns() {
        let owner = r#"{"kind":"sunbird-plugin-vpn","pid":42,"wiresockPid":9876,"profilePath":"C:\\x.conf"}"#;
        let owner_spaced = r#"{"wiresockPid" : 4321}"#;
        assert_eq!(parse_owner_wiresock_pid(owner), Some(9876));
        assert_eq!(parse_owner_wiresock_pid(owner_spaced), Some(4321));
        assert_eq!(parse_owner_wiresock_pid(r#"{"wiresockPid":0}"#), None);

        let csv_ok = "\"wiresock-client.exe\",\"9876\",\"Console\",\"1\",\"12.000 K\"\n";
        let csv_other = "\"notepad.exe\",\"9876\",\"Console\",\"1\",\"5.000 K\"\n";
        let csv_fake_name = "\"my-wiresock-helper.exe\",\"9876\",\"Console\",\"1\",\"5.000 K\"\n";
        let csv_none = "INFO: Nenhuma tarefa executando com o criterio especificado.\n";
        assert!(tasklist_csv_matches_wiresock_pid(csv_ok, 9876));
        // Nao pode casar com a coluna Session# ("1") quando pid == 1
        assert!(!tasklist_csv_matches_wiresock_pid(csv_ok, 1));
        assert!(!tasklist_csv_matches_wiresock_pid(csv_other, 9876));
        assert!(!tasklist_csv_matches_wiresock_pid(csv_fake_name, 9876));
        assert!(!tasklist_csv_matches_wiresock_pid(csv_none, 9876));
    }

    #[test]
    fn cleans_stale_owner_marker_when_no_process_or_service_alive() {
        let dir = std::env::temp_dir().join(format!("sunbird-win-stale-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let owner_file = owner_marker_path(&dir);
        fs::write(&owner_file, r#"{"kind":"sunbird-plugin-vpn","pid":1,"wiresockPid":999999}"#).unwrap();

        let status = inspect_windows_status(&dir);
        assert!(!status.active);
        assert!(!status.owned);
        if status.state == VpnState::Inactive {
            assert!(!owner_file.exists(), "owner marker orfao deve ser removido");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checks_wiresock_version_compatibility() {
        assert!(is_wiresock_version_compatible("3.8.2.1"));
        assert!(is_wiresock_version_compatible("3.4.8.1"));
        assert!(!is_wiresock_version_compatible("3.1.0.0"));
    }
}
