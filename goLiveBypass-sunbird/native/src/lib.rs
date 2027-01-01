mod linux;
mod logger;
mod prompt;
mod proton;
mod types;
mod updater;
mod windows;

use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::slice;
use std::sync::{Mutex, OnceLock};
use std::thread;

use crate::logger::log_line;
use crate::types::{json_escape, VPN_SCHEMA_VERSION};

enum AsyncJobState {
    Idle,
    Running,
    Done(Result<String, String>),
}

static PROTON_LOGIN_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static PROTON_ROUTES_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static ACTIVATE_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static DEACTIVATE_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static PROMPT_BUG_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static PROMPT_LOGIN_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static PROMPT_SERVER_PICKER_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static ROUTE_PROBE_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static RECOVER_ROUTE_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static APPLY_UPDATE_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();
static RELAUNCH_JOB: OnceLock<Mutex<AsyncJobState>> = OnceLock::new();

fn start_json_job<F>(slot: &'static OnceLock<Mutex<AsyncJobState>>, work: F) -> String
where
    F: FnOnce() -> String + Send + 'static,
{
    let lock = slot.get_or_init(|| Mutex::new(AsyncJobState::Idle));
    if let Ok(mut guard) = lock.lock() {
        if matches!(*guard, AsyncJobState::Running) {
            return format!("{{\"ok\":true,\"schema\":{},\"pending\":true}}", VPN_SCHEMA_VERSION);
        }
        *guard = AsyncJobState::Running;
    }
    thread::spawn(move || {
        let json_resp = work();
        let lock = slot.get_or_init(|| Mutex::new(AsyncJobState::Idle));
        if let Ok(mut guard) = lock.lock() {
            *guard = AsyncJobState::Done(Ok(json_resp));
        }
    });
    format!("{{\"ok\":true,\"schema\":{},\"pending\":true}}", VPN_SCHEMA_VERSION)
}

fn poll_raw_json_job(slot: &'static OnceLock<Mutex<AsyncJobState>>) -> String {
    let lock = slot.get_or_init(|| Mutex::new(AsyncJobState::Idle));
    let mut guard = match lock.lock() {
        Ok(g) => g,
        Err(_) => {
            return format!(
                "{{\"ok\":false,\"schema\":{},\"pending\":false,\"error\":\"job_lock_poisoned\"}}",
                VPN_SCHEMA_VERSION
            );
        }
    };
    match std::mem::replace(&mut *guard, AsyncJobState::Idle) {
        AsyncJobState::Running => {
            *guard = AsyncJobState::Running;
            format!("{{\"ok\":true,\"schema\":{},\"pending\":true}}", VPN_SCHEMA_VERSION)
        }
        AsyncJobState::Idle => format!(
            "{{\"ok\":false,\"schema\":{},\"pending\":false,\"error\":\"no_job_running\"}}",
            VPN_SCHEMA_VERSION
        ),
        AsyncJobState::Done(Ok(status_json)) => status_json,
        AsyncJobState::Done(Err(err)) => format!(
            "{{\"ok\":false,\"schema\":{},\"pending\":false,\"error\":{}}}",
            VPN_SCHEMA_VERSION,
            json_escape(&err)
        ),
    }
}

fn start_async_job<F>(slot: &'static OnceLock<Mutex<AsyncJobState>>, work: F) -> String
where
    F: FnOnce() -> Result<String, String> + Send + 'static,
{
    let lock = slot.get_or_init(|| Mutex::new(AsyncJobState::Idle));
    if let Ok(mut guard) = lock.lock() {
        if matches!(*guard, AsyncJobState::Running) {
            return format!("{{\"ok\":true,\"schema\":{},\"pending\":true}}", VPN_SCHEMA_VERSION);
        }
        *guard = AsyncJobState::Running;
    }
    thread::spawn(move || {
        let res = work();
        let lock = slot.get_or_init(|| Mutex::new(AsyncJobState::Idle));
        if let Ok(mut guard) = lock.lock() {
            *guard = AsyncJobState::Done(res);
        }
    });
    format!("{{\"ok\":true,\"schema\":{},\"pending\":true}}", VPN_SCHEMA_VERSION)
}

fn poll_async_job(slot: &'static OnceLock<Mutex<AsyncJobState>>) -> String {
    let lock = slot.get_or_init(|| Mutex::new(AsyncJobState::Idle));
    let mut guard = match lock.lock() {
        Ok(g) => g,
        Err(_) => {
            return format!(
                "{{\"ok\":false,\"schema\":{},\"pending\":false,\"error\":\"job_lock_poisoned\"}}",
                VPN_SCHEMA_VERSION
            );
        }
    };
    match std::mem::replace(&mut *guard, AsyncJobState::Idle) {
        AsyncJobState::Running => {
            *guard = AsyncJobState::Running;
            format!("{{\"ok\":true,\"schema\":{},\"pending\":true}}", VPN_SCHEMA_VERSION)
        }
        AsyncJobState::Idle => {
            format!(
                "{{\"ok\":false,\"schema\":{},\"pending\":false,\"error\":\"no_job_running\"}}",
                VPN_SCHEMA_VERSION
            )
        }
        AsyncJobState::Done(Ok(raw)) => format!(
            "{{\"ok\":true,\"schema\":{},\"pending\":false,\"data\":{}}}",
            VPN_SCHEMA_VERSION,
            json_escape(&raw)
        ),
        AsyncJobState::Done(Err(err)) => format!(
            "{{\"ok\":false,\"schema\":{},\"pending\":false,\"error\":{}}}",
            VPN_SCHEMA_VERSION,
            json_escape(&err)
        ),
    }
}

pub type ReplyFn = unsafe extern "C" fn(slot: *mut c_void, bytes: *const u8, len: usize);

#[no_mangle]
pub extern "C" fn sunbird_native_init(_api: *const c_void) -> i32 {
    catch_unwind(|| {
        log_line("info", "abi", "sunbird_native_init");
        0
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn sunbird_native_unload() {
    let _ = catch_unwind(|| {
        log_line("info", "abi", "sunbird_native_unload");
    });
}

fn non_empty_abs_path(raw: Option<&str>) -> Option<PathBuf> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    path.is_absolute().then_some(path)
}

fn default_data_dir_from_env(
    is_windows: bool,
    local_app_data: Option<&str>,
    user_profile: Option<&str>,
    xdg_data_home: Option<&str>,
    home: Option<&str>,
) -> PathBuf {
    if is_windows {
        if let Some(local) = non_empty_abs_path(local_app_data) {
            return local.join("GoLiveBypass").join("sunbird-vpn");
        }
        if let Some(profile) = non_empty_abs_path(user_profile) {
            return profile
                .join("AppData")
                .join("Local")
                .join("GoLiveBypass")
                .join("sunbird-vpn");
        }
    } else {
        if let Some(xdg) = non_empty_abs_path(xdg_data_home) {
            return xdg.join("GoLiveBypass").join("sunbird-vpn");
        }
        if let Some(home_dir) = non_empty_abs_path(home) {
            return home_dir
                .join(".local")
                .join("share")
                .join("GoLiveBypass")
                .join("sunbird-vpn");
        }
    }
    std::env::temp_dir().join("golivebypass-sunbird-vpn")
}

fn default_data_dir() -> PathBuf {
    let local_app_data = std::env::var("LOCALAPPDATA").ok();
    let user_profile = std::env::var("USERPROFILE").ok();
    let xdg_data_home = std::env::var("XDG_DATA_HOME").ok();
    let home = std::env::var("HOME").ok();
    default_data_dir_from_env(
        cfg!(target_os = "windows"),
        local_app_data.as_deref(),
        user_profile.as_deref(),
        xdg_data_home.as_deref(),
        home.as_deref(),
    )
}

fn parse_json_string_at(bytes: &[u8], mut i: usize) -> Option<(String, usize)> {
    if bytes.get(i).copied() != Some(b'"') {
        return None;
    }
    i += 1;
    let mut out = String::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' {
            return Some((out, i + 1));
        }
        if b == b'\\' {
            i += 1;
            let esc = *bytes.get(i)?;
            match esc {
                b'"' => out.push('"'),
                b'\\' => out.push('\\'),
                b'/' => out.push('/'),
                b'b' => out.push('\u{0008}'),
                b'f' => out.push('\u{000c}'),
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'u' => {
                    let hex = std::str::from_utf8(bytes.get(i + 1..i + 5)?).ok()?;
                    let code = u32::from_str_radix(hex, 16).ok()?;
                    if let Some(ch) = char::from_u32(code) {
                        out.push(ch);
                    }
                    i += 4;
                }
                _ => return None,
            }
            i += 1;
            continue;
        }
        let s = std::str::from_utf8(&bytes[i..]).ok()?;
        let ch = s.chars().next()?;
        out.push(ch);
        i += ch.len_utf8();
    }
    None
}

fn skip_ws(bytes: &[u8], mut i: usize) -> usize {
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    i
}

fn skip_json_value(bytes: &[u8], i: usize) -> Option<usize> {
    let i = skip_ws(bytes, i);
    let b = *bytes.get(i)?;
    match b {
        b'"' => parse_json_string_at(bytes, i).map(|(_, next)| next),
        b'{' => {
            let mut cur = skip_ws(bytes, i + 1);
            if bytes.get(cur).copied() == Some(b'}') {
                return Some(cur + 1);
            }
            loop {
                let (_, after_key) = parse_json_string_at(bytes, skip_ws(bytes, cur))?;
                let colon = skip_ws(bytes, after_key);
                if bytes.get(colon).copied() != Some(b':') {
                    return None;
                }
                let after_val = skip_json_value(bytes, colon + 1)?;
                cur = skip_ws(bytes, after_val);
                match bytes.get(cur).copied() {
                    Some(b',') => cur += 1,
                    Some(b'}') => return Some(cur + 1),
                    _ => return None,
                }
            }
        }
        b'[' => {
            let mut cur = skip_ws(bytes, i + 1);
            if bytes.get(cur).copied() == Some(b']') {
                return Some(cur + 1);
            }
            loop {
                let after_val = skip_json_value(bytes, cur)?;
                cur = skip_ws(bytes, after_val);
                match bytes.get(cur).copied() {
                    Some(b',') => cur += 1,
                    Some(b']') => return Some(cur + 1),
                    _ => return None,
                }
            }
        }
        _ => {
            let mut cur = i;
            while cur < bytes.len() && !matches!(bytes[cur], b',' | b'}' | b']' | b' ' | b'\t' | b'\r' | b'\n') {
                cur += 1;
            }
            if cur > i { Some(cur) } else { None }
        }
    }
}

fn extract_top_level_json_raw<'a>(req: &'a str, target_key: &str) -> Option<&'a str> {
    let bytes = req.as_bytes();
    let mut cur = skip_ws(bytes, 0);
    if bytes.get(cur).copied() != Some(b'{') {
        return None;
    }
    cur = skip_ws(bytes, cur + 1);
    if bytes.get(cur).copied() == Some(b'}') {
        return None;
    }
    loop {
        let (key, after_key) = parse_json_string_at(bytes, skip_ws(bytes, cur))?;
        let colon = skip_ws(bytes, after_key);
        if bytes.get(colon).copied() != Some(b':') {
            return None;
        }
        let val_start = skip_ws(bytes, colon + 1);
        let val_end = skip_json_value(bytes, val_start)?;
        if key == target_key {
            return Some(&req[val_start..val_end]);
        }
        cur = skip_ws(bytes, val_end);
        match bytes.get(cur).copied() {
            Some(b',') => cur += 1,
            Some(b'}') => return None,
            _ => return None,
        }
    }
}

fn extract_json_string(req: &str, key: &str) -> Option<String> {
    let raw = extract_top_level_json_raw(req, key)?;
    parse_json_string_at(raw.as_bytes(), 0).map(|(s, _)| s)
}

fn extract_json_bool(req: &str, key: &str) -> Option<bool> {
    match extract_top_level_json_raw(req, key)?.trim() {
        "true" => Some(true),
        "false" => Some(false),
        _ => None,
    }
}

fn format_dependencies(deps: &[String]) -> String {
    let items: Vec<String> = deps.iter().map(|d| json_escape(d)).collect();
    format!("[{}]", items.join(","))
}

fn format_status_json_with_dir(
    data_dir: Option<&Path>,
    ok: bool,
    state: &str,
    owned: bool,
    active: bool,
    requires_relaunch: bool,
    external_reason: Option<&str>,
    deps: &[String],
    message: &str,
) -> String {
    let platform = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "unsupported"
    };
    let pid = std::process::id();
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext_json = external_reason
        .map(json_escape)
        .unwrap_or_else(|| "null".to_string());
    let (last_srv, last_cc) = data_dir
        .map(proton::read_last_route)
        .unwrap_or((None, None));
    let last_srv_json = last_srv.as_deref().map(json_escape).unwrap_or_else(|| "null".into());
    let last_cc_json = last_cc.as_deref().map(json_escape).unwrap_or_else(|| "null".into());

    format!(
        "{{\"ok\":{},\"schema\":{},\"state\":{},\"platform\":{},\"arch\":{},\"owned\":{},\"active\":{},\"generation\":0,\"discordPid\":{},\"exe\":{},\"requiresRelaunch\":{},\"externalReason\":{},\"lastServer\":{},\"lastCountry\":{},\"dependencies\":{},\"message\":{}}}",
        ok,
        VPN_SCHEMA_VERSION,
        json_escape(state),
        json_escape(platform),
        json_escape(std::env::consts::ARCH),
        owned,
        active,
        pid,
        json_escape(&exe),
        requires_relaunch,
        ext_json,
        last_srv_json,
        last_cc_json,
        format_dependencies(deps),
        json_escape(message),
    )
}

fn format_status_json(
    ok: bool,
    state: &str,
    owned: bool,
    active: bool,
    requires_relaunch: bool,
    external_reason: Option<&str>,
    deps: &[String],
    message: &str,
) -> String {
    format_status_json_with_dir(None, ok, state, owned, active, requires_relaunch, external_reason, deps, message)
}

fn current_status_json(data_dir: &PathBuf) -> String {
    if cfg!(target_os = "windows") {
        let st = windows::inspect_windows_status(data_dir);
        format_status_json_with_dir(
            Some(data_dir),
            true,
            st.state.as_str(),
            st.owned,
            st.active,
            false,
            st.external_reason.as_deref(),
            &st.dependencies,
            &st.message,
        )
    } else if cfg!(target_os = "linux") {
        let st = linux::inspect_linux_status(data_dir);
        format_status_json_with_dir(
            Some(data_dir),
            true,
            st.state.as_str(),
            st.owned,
            st.active,
            st.requires_relaunch,
            None,
            &st.dependencies,
            &st.message,
        )
    } else {
        format_status_json(
            false,
            "unsupported",
            false,
            false,
            false,
            None,
            &[],
            "Plataforma nao suportada",
        )
    }
}

fn extract_nested_json_string(req: &str, object_key: &str, field_key: &str) -> Option<String> {
    let obj_raw = extract_top_level_json_raw(req, object_key)?;
    extract_json_string(obj_raw, field_key)
}

fn extract_nested_json_bool(req: &str, object_key: &str, field_key: &str) -> Option<bool> {
    let obj_raw = extract_top_level_json_raw(req, object_key)?;
    extract_json_bool(obj_raw, field_key)
}

fn run_activate_request(req: &str, data_dir: &PathBuf) -> String {
    let explicit_profile = extract_json_string(req, "profile").unwrap_or_default();
    let mode = extract_nested_json_string(req, "settings", "mode")
        .unwrap_or_else(|| "proton".into());
    let custom_path = extract_nested_json_string(req, "settings", "customConfigPath")
        .unwrap_or_default();
    let username = extract_nested_json_string(req, "settings", "protonUsername")
        .unwrap_or_default();
    let password = extract_nested_json_string(req, "settings", "protonPassword")
        .unwrap_or_default();
    let country = extract_nested_json_string(req, "settings", "protonCountry")
        .unwrap_or_default();
    let free_only = extract_nested_json_bool(req, "settings", "protonFreeOnly")
        .unwrap_or(true);
    let selection_mode = extract_nested_json_string(req, "settings", "protonSelectionMode")
        .unwrap_or_else(|| "auto".into());
    let manual_server = extract_nested_json_string(req, "settings", "protonManualServer")
        .unwrap_or_default();
    let auto_ping = extract_nested_json_bool(req, "settings", "protonAutoPing")
        .unwrap_or(true);
    let speed_test = extract_nested_json_bool(req, "settings", "protonSpeedTest")
        .unwrap_or(false);
    let avoid_free_mexico = extract_nested_json_bool(req, "settings", "protonAvoidFreeMexico")
        .unwrap_or(false);
    let prefer_cached = extract_nested_json_bool(req, "settings", "preferCached")
        .or_else(|| extract_json_bool(req, "preferCached"))
        .unwrap_or(false);
    let exclude_servers = extract_json_string(req, "excludeServers")
        .or_else(|| extract_nested_json_string(req, "settings", "excludeServers"))
        .unwrap_or_default();

    let using_cached_profile = prefer_cached && proton::has_cached_profile(data_dir);
    let mut progress_win = if !using_cached_profile
        && explicit_profile.trim().is_empty()
        && mode == "proton"
        && selection_mode != "manual"
    {
        prompt::AutoProgressWindow::spawn(data_dir)
    } else {
        None
    };

    let profile_res = if let Some(ref pw) = progress_win {
        let cancel_flag = pw.cancelled.clone();
        let mut cb = |ev: &str| {
            pw.push_event_json(ev);
        };
        proton::resolve_activation_profile_with_progress(
            data_dir,
            &proton::ProtonActivationOptions {
                explicit_profile: &explicit_profile,
                mode: &mode,
                custom_config_path: &custom_path,
                username: &username,
                password: &password,
                country: &country,
                free_only,
                selection_mode: &selection_mode,
                manual_server: &manual_server,
                auto_ping,
                speed_test,
                avoid_free_mexico,
                prefer_cached,
                exclude_servers: &exclude_servers,
            },
            Some(&cancel_flag),
            Some(&mut cb),
        )
    } else {
        proton::resolve_activation_profile(
            data_dir,
            &proton::ProtonActivationOptions {
                explicit_profile: &explicit_profile,
                mode: &mode,
                custom_config_path: &custom_path,
                username: &username,
                password: &password,
                country: &country,
                free_only,
                selection_mode: &selection_mode,
                manual_server: &manual_server,
                auto_ping,
                speed_test,
                avoid_free_mexico,
                prefer_cached,
                exclude_servers: &exclude_servers,
            },
        )
    };

    let profile = match profile_res {
        Ok(p) => {
            if let Some(ref mut pw) = progress_win {
                pw.finish(true, "");
            }
            drop(progress_win);
            p
        }
        Err(err) => {
            if let Some(ref mut pw) = progress_win {
                let was_cancelled = pw.cancelled.load(std::sync::atomic::Ordering::Relaxed);
                if was_cancelled {
                    drop(progress_win);
                } else {
                    pw.finish(false, &err);
                    drop(progress_win);
                }
            }
            return format_status_json_with_dir(Some(data_dir), false, "inactive", false, false, false, None, &[], &err);
        }
    };
    if cfg!(target_os = "windows") {
        let st = windows::activate_windows(&profile, data_dir);
        format_status_json_with_dir(
            Some(data_dir),
            st.active,
            st.state.as_str(),
            st.owned,
            st.active,
            false,
            st.external_reason.as_deref(),
            &st.dependencies,
            &st.message,
        )
    } else if cfg!(target_os = "linux") {
        let st = linux::activate_linux(&profile, data_dir);
        format_status_json_with_dir(
            Some(data_dir),
            st.active || st.requires_relaunch,
            st.state.as_str(),
            st.owned,
            st.active,
            st.requires_relaunch,
            None,
            &st.dependencies,
            &st.message,
        )
    } else {
        format_status_json(false, "unsupported", false, false, false, None, &[], "Plataforma nao suportada")
    }
}

fn run_recover_blocked_route_request(req: &str, data_dir: &PathBuf) -> String {
    let mode = extract_nested_json_string(req, "settings", "mode")
        .unwrap_or_else(|| "proton".into());
    let raw_exclude = extract_json_string(req, "excludeServers")
        .or_else(|| extract_nested_json_string(req, "settings", "excludeServers"))
        .unwrap_or_default();
    let exclude_servers = proton::sanitize_exclude_servers(&raw_exclude);

    if cfg!(target_os = "linux") && linux::is_inside_sunbird_netns() && mode == "proton" {
        let Some(confgen_bin) = proton::find_proton_confgen(data_dir) else {
            return format_status_json_with_dir(
                Some(data_dir),
                false,
                "active",
                true,
                true,
                false,
                None,
                &[],
                "proton-confgen nao encontrado.",
            );
        };
        let username = types::normalize_proton_username(
            &extract_nested_json_string(req, "settings", "protonUsername").unwrap_or_default(),
        );
        let country = extract_nested_json_string(req, "settings", "protonCountry").unwrap_or_default();
        let free_only = extract_nested_json_bool(req, "settings", "protonFreeOnly").unwrap_or(true);
        let avoid_free_mexico =
            extract_nested_json_bool(req, "settings", "protonAvoidFreeMexico").unwrap_or(false);
        let exclude_countries = if avoid_free_mexico && free_only {
            "BR,MX"
        } else {
            "BR"
        };

        let st = linux::recover_blocked_route_linux(
            data_dir,
            &confgen_bin,
            &username,
            exclude_countries,
            &country,
            free_only,
            &exclude_servers,
        );
        return format_status_json_with_dir(
            Some(data_dir),
            st.active || st.requires_relaunch,
            st.state.as_str(),
            st.owned,
            st.active,
            st.requires_relaunch,
            None,
            &st.dependencies,
            &st.message,
        );
    }

    let custom_path = extract_nested_json_string(req, "settings", "customConfigPath")
        .unwrap_or_default();
    let username = extract_nested_json_string(req, "settings", "protonUsername").unwrap_or_default();
    let password = extract_nested_json_string(req, "settings", "protonPassword").unwrap_or_default();
    let country = extract_nested_json_string(req, "settings", "protonCountry").unwrap_or_default();
    let free_only = extract_nested_json_bool(req, "settings", "protonFreeOnly").unwrap_or(true);
    let avoid_free_mexico =
        extract_nested_json_bool(req, "settings", "protonAvoidFreeMexico").unwrap_or(false);

    let profile = match proton::resolve_activation_profile(
        data_dir,
        &proton::ProtonActivationOptions {
            explicit_profile: "",
            mode: &mode,
            custom_config_path: &custom_path,
            username: &username,
            password: &password,
            country: &country,
            free_only,
            selection_mode: "auto",
            manual_server: "",
            auto_ping: true,
            speed_test: true,
            avoid_free_mexico,
            prefer_cached: false,
            exclude_servers: &exclude_servers,
        },
    ) {
        Ok(p) => p,
        Err(err) => {
            return format_status_json_with_dir(
                Some(data_dir),
                false,
                "inactive",
                false,
                false,
                false,
                None,
                &[],
                &err,
            );
        }
    };

    if cfg!(target_os = "windows") {
        let st = windows::activate_windows(&profile, data_dir);
        format_status_json_with_dir(
            Some(data_dir),
            st.active,
            st.state.as_str(),
            st.owned,
            st.active,
            false,
            st.external_reason.as_deref(),
            &st.dependencies,
            &st.message,
        )
    } else if cfg!(target_os = "linux") {
        let st = linux::activate_linux(&profile, data_dir);
        format_status_json_with_dir(
            Some(data_dir),
            st.active || st.requires_relaunch,
            st.state.as_str(),
            st.owned,
            st.active,
            st.requires_relaunch,
            None,
            &st.dependencies,
            &st.message,
        )
    } else {
        format_status_json(false, "unsupported", false, false, false, None, &[], "Plataforma nao suportada")
    }
}

fn run_deactivate_request(data_dir: &PathBuf) -> String {
    if cfg!(target_os = "windows") {
        let st = windows::deactivate_windows(data_dir);
        format_status_json(
            !st.active && st.state == types::VpnState::Inactive,
            st.state.as_str(),
            st.owned,
            st.active,
            false,
            st.external_reason.as_deref(),
            &st.dependencies,
            &st.message,
        )
    } else if cfg!(target_os = "linux") {
        let st = linux::deactivate_linux(data_dir);
        format_status_json(
            !st.active,
            st.state.as_str(),
            st.owned,
            st.active,
            st.requires_relaunch,
            None,
            &st.dependencies,
            &st.message,
        )
    } else {
        format_status_json(false, "unsupported", false, false, false, None, &[], "Plataforma nao suportada")
    }
}

pub fn handle_request(req: &str) -> String {
    let op = extract_json_string(req, "op").unwrap_or_else(|| "unknown".into());
    // Nunca confiar em dataDir arbitrario para localizar executaveis nativos.
    let data_dir = default_data_dir();
    logger::set_log_dir(&data_dir);

    match op.as_str() {
        "ping" | "init" | "status" => current_status_json(&data_dir),
        "activate_start" => {
            let req_owned = req.to_string();
            let dir = data_dir.clone();
            start_json_job(&ACTIVATE_JOB, move || run_activate_request(&req_owned, &dir))
        }
        "activate_poll" => poll_raw_json_job(&ACTIVATE_JOB),
        "activate" => run_activate_request(req, &data_dir),
        "deactivate_start" | "restore_network_start" => {
            let dir = data_dir.clone();
            start_json_job(&DEACTIVATE_JOB, move || run_deactivate_request(&dir))
        }
        "deactivate_poll" | "restore_network_poll" => poll_raw_json_job(&DEACTIVATE_JOB),
        "deactivate" | "restore_network" => run_deactivate_request(&data_dir),
        "logs_snapshot" => format!(
            "{{\"ok\":true,\"schema\":{},\"logs\":{}}}",
            VPN_SCHEMA_VERSION,
            json_escape(&logger::snapshot_logs_with_network(&data_dir)),
        ),
        "log_append" => {
            let level = extract_json_string(req, "level").unwrap_or_else(|| "info".into());
            let category = extract_json_string(req, "category").unwrap_or_else(|| "plugin".into());
            let message = extract_json_string(req, "message").unwrap_or_default();
            if !message.trim().is_empty() {
                log_line(&level, &category, &message);
            }
            format!("{{\"ok\":true,\"schema\":{VPN_SCHEMA_VERSION}}}")
        }
        "proton_login" => {
            let user = extract_json_string(req, "username").unwrap_or_default();
            let pass = extract_json_string(req, "password").unwrap_or_default();
            let captcha = extract_json_string(req, "captchaToken");
            match proton::proton_login(&data_dir, &user, &pass, captcha.as_deref()) {
                Ok(raw) => format!("{{\"ok\":true,\"schema\":{},\"data\":{}}}", VPN_SCHEMA_VERSION, json_escape(&raw)),
                Err(err) => format!("{{\"ok\":false,\"schema\":{},\"error\":{}}}", VPN_SCHEMA_VERSION, json_escape(&err)),
            }
        }
        "proton_login_start" => {
            let user = extract_json_string(req, "username").unwrap_or_default();
            let pass = extract_json_string(req, "password").unwrap_or_default();
            let captcha = extract_json_string(req, "captchaToken");
            let dir = data_dir.clone();
            start_async_job(&PROTON_LOGIN_JOB, move || {
                proton::proton_login(&dir, &user, &pass, captcha.as_deref())
            })
        }
        "proton_login_poll" => poll_async_job(&PROTON_LOGIN_JOB),
        "proton_routes" => {
            let user = extract_json_string(req, "username").unwrap_or_default();
            let free_only = extract_json_bool(req, "freeOnly").unwrap_or(true);
            let country = extract_json_string(req, "country").unwrap_or_default();
            match proton::proton_routes(&data_dir, &user, free_only, &country) {
                Ok(raw) => format!("{{\"ok\":true,\"schema\":{},\"data\":{}}}", VPN_SCHEMA_VERSION, json_escape(&raw)),
                Err(err) => format!("{{\"ok\":false,\"schema\":{},\"error\":{}}}", VPN_SCHEMA_VERSION, json_escape(&err)),
            }
        }
        "proton_routes_start" => {
            let user = extract_json_string(req, "username").unwrap_or_default();
            let free_only = extract_json_bool(req, "freeOnly").unwrap_or(true);
            let country = extract_json_string(req, "country").unwrap_or_default();
            let dir = data_dir.clone();
            start_async_job(&PROTON_ROUTES_JOB, move || {
                proton::proton_routes(&dir, &user, free_only, &country)
            })
        }
        "proton_routes_poll" => poll_async_job(&PROTON_ROUTES_JOB),
        "prompt_bug_report_start" => start_json_job(&PROMPT_BUG_JOB, || {
            prompt::prompt_bug_report().unwrap_or_else(|e| {
                format!("{{\"ok\":false,\"schema\":{VPN_SCHEMA_VERSION},\"error\":{}}}", json_escape(&e))
            })
        }),
        "prompt_bug_report_poll" => poll_raw_json_job(&PROMPT_BUG_JOB),
        "prompt_proton_login_start" => start_json_job(&PROMPT_LOGIN_JOB, || {
            prompt::prompt_proton_login().unwrap_or_else(|e| {
                format!("{{\"ok\":false,\"schema\":{VPN_SCHEMA_VERSION},\"error\":{}}}", json_escape(&e))
            })
        }),
        "prompt_proton_login_poll" => poll_raw_json_job(&PROMPT_LOGIN_JOB),
        "prompt_server_picker_start" => {
            let user = extract_json_string(req, "username").unwrap_or_default();
            let free_only = extract_json_bool(req, "freeOnly").unwrap_or(true);
            let country = extract_json_string(req, "country").unwrap_or_default();
            let dir = data_dir.clone();
            start_json_job(&PROMPT_SERVER_PICKER_JOB, move || {
                prompt::prompt_server_picker(&dir, &user, free_only, &country).unwrap_or_else(|e| {
                    format!("{{\"ok\":false,\"schema\":{VPN_SCHEMA_VERSION},\"error\":{}}}", json_escape(&e))
                })
            })
        }
        "prompt_server_picker_poll" => poll_raw_json_job(&PROMPT_SERVER_PICKER_JOB),
        "route_probe_start" => {
            let dir = data_dir.clone();
            start_async_job(&ROUTE_PROBE_JOB, move || proton::probe_active_route(&dir))
        }
        "route_probe_poll" => poll_async_job(&ROUTE_PROBE_JOB),
        "recover_blocked_route_start" => {
            let req_owned = req.to_string();
            let dir = data_dir.clone();
            start_json_job(&RECOVER_ROUTE_JOB, move || {
                run_recover_blocked_route_request(&req_owned, &dir)
            })
        }
        "recover_blocked_route_poll" => poll_raw_json_job(&RECOVER_ROUTE_JOB),
        "apply_plugin_update" => {
            let js_source = extract_json_string(req, "jsSource").unwrap_or_default();
            let js_sha = extract_json_string(req, "jsSha256").unwrap_or_default();
            let version = extract_json_string(req, "version").unwrap_or_default();
            let native_url = extract_json_string(req, "nativeUrl").unwrap_or_default();
            let native_sha = extract_json_string(req, "nativeSha256").unwrap_or_default();
            match updater::apply_sunbird_js_update(
                None,
                &js_source,
                &js_sha,
                &version,
                &native_url,
                &native_sha,
            ) {
                Ok(msg) => format!(
                    "{{\"ok\":true,\"schema\":{},\"message\":{}}}",
                    VPN_SCHEMA_VERSION,
                    json_escape(&msg)
                ),
                Err(err) => format!(
                    "{{\"ok\":false,\"schema\":{},\"error\":{}}}",
                    VPN_SCHEMA_VERSION,
                    json_escape(&err)
                ),
            }
        }
        "apply_plugin_update_start" => {
            let js_source = extract_json_string(req, "jsSource").unwrap_or_default();
            let js_sha = extract_json_string(req, "jsSha256").unwrap_or_default();
            let version = extract_json_string(req, "version").unwrap_or_default();
            let native_url = extract_json_string(req, "nativeUrl").unwrap_or_default();
            let native_sha = extract_json_string(req, "nativeSha256").unwrap_or_default();
            start_async_job(&APPLY_UPDATE_JOB, move || {
                updater::apply_sunbird_js_update(
                    None,
                    &js_source,
                    &js_sha,
                    &version,
                    &native_url,
                    &native_sha,
                )
            })
        }
        "apply_plugin_update_poll" => poll_async_job(&APPLY_UPDATE_JOB),
        "relaunch_phoenix_start" => start_async_job(&RELAUNCH_JOB, updater::relaunch_phoenix),
        "relaunch_phoenix_poll" => poll_async_job(&RELAUNCH_JOB),
        "proton_logout" => {
            let msg = proton::proton_logout(&data_dir).unwrap_or_else(|e| e);
            format!("{{\"ok\":true,\"schema\":{},\"message\":{}}}", VPN_SCHEMA_VERSION, json_escape(&msg))
        }
        _ => format!(
            "{{\"ok\":false,\"schema\":{},\"error\":\"unsupported_op\",\"op\":{}}}",
            VPN_SCHEMA_VERSION,
            json_escape(&op),
        ),
    }
}

#[no_mangle]
pub unsafe extern "C" fn golive_call(
    arg: *const u8,
    len: usize,
    reply: Option<ReplyFn>,
    slot: *mut c_void,
) {
    // Nunca permitir unwind de panic atraves da fronteira C ABI.
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let resp = if !arg.is_null() && len > 0 && len <= isize::MAX as usize {
            let bytes = unsafe { slice::from_raw_parts(arg, len) };
            let req = std::str::from_utf8(bytes).unwrap_or("");
            handle_request(req)
        } else {
            handle_request("")
        };
        if let Some(cb) = reply {
            unsafe { cb(slot, resp.as_ptr(), resp.len()) };
        }
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_returns_schema_1() {
        let out = handle_request(r#"{"op":"status"}"#);
        assert!(out.contains(r#""ok":true"#));
        assert!(out.contains(r#""schema":1"#));
    }

    #[test]
    fn logs_snapshot_returns_valid_json() {
        log_line("info", "test", "PrivateKey = supersecret");
        let out = handle_request(r#"{"op":"logs_snapshot"}"#);
        assert!(out.contains(r#""ok":true"#));
        assert!(!out.contains("supersecret"));
    }

    #[test]
    fn unknown_op_fails_closed() {
        let out = handle_request(r#"{"op":"nope"}"#);
        assert!(out.contains(r#""ok":false"#));
        assert!(out.contains(r#""error":"unsupported_op""#));
    }

    #[test]
    fn ffi_handles_null_and_invalid_utf8_without_panicking() {
        unsafe extern "C" fn dummy(_slot: *mut c_void, _bytes: *const u8, _len: usize) {}
        unsafe {
            golive_call(std::ptr::null(), 0, Some(dummy), std::ptr::null_mut());
            let bad = [0xffu8, 0xfe, 0x00];
            golive_call(bad.as_ptr(), bad.len(), Some(dummy), std::ptr::null_mut());
        }
    }

    #[test]
    fn proton_login_rejects_empty_credentials() {
        let out = handle_request(r#"{"op":"proton_login","username":"","password":""}"#);
        assert!(out.contains(r#""ok":false"#));
    }

    #[test]
    fn extract_json_string_handles_escaped_quotes_and_newlines() {
        let req = "{\"op\":\"activate\",\"profile\":\"[Interface]\\nPrivateKey = \\\"x\\\"\"}";
        assert_eq!(extract_json_string(req, "op").as_deref(), Some("activate"));
        assert!(extract_json_string(req, "profile").unwrap().contains('\n'));
    }

    #[test]
    fn json_parser_ignores_nested_key_collisions_and_decodes_unicode() {
        let req = r#"{"profile":"{\"op\":\"deactivate\"}","op":"status","note":"line\u000aend"}"#;
        assert_eq!(extract_json_string(req, "op").as_deref(), Some("status"));
        assert_eq!(extract_json_string(req, "note").as_deref(), Some("line\nend"));
        assert_eq!(extract_json_bool(r#"{"freeOnly": false}"#, "freeOnly"), Some(false));
    }

    #[test]
    fn recover_blocked_route_sanitizes_excluded_servers_and_fails_closed_when_unconfigured() {
        assert_eq!(
            proton::sanitize_exclude_servers("US-FREE#95, -bad, NL#1;whoami, CA-FREE#2"),
            "US-FREE#95,CA-FREE#2"
        );
        let dir = std::env::temp_dir().join(format!("sunbird-recover-rpc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let req = r#"{"op":"recover_blocked_route","settings":{"mode":"custom","customConfigPath":""},"excludeServers":"US-FREE#95"}"#;
        let out = run_recover_blocked_route_request(req, &dir);
        assert!(out.contains(r#""ok":false"#));
        assert!(out.contains(r#""state":"inactive""#));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn default_data_dir_ignores_empty_and_relative_env_vars() {
        assert_eq!(
            default_data_dir_from_env(false, None, None, Some(""), Some("/home/tester")),
            PathBuf::from("/home/tester/.local/share/GoLiveBypass/sunbird-vpn")
        );
        assert_eq!(
            default_data_dir_from_env(false, None, None, Some("relative/xdg"), Some("/home/tester")),
            PathBuf::from("/home/tester/.local/share/GoLiveBypass/sunbird-vpn")
        );
        assert_eq!(
            default_data_dir_from_env(false, None, None, Some("/custom/xdg"), Some("/home/tester")),
            PathBuf::from("/custom/xdg/GoLiveBypass/sunbird-vpn")
        );
        assert_eq!(
            default_data_dir_from_env(false, None, None, Some(""), Some("")),
            std::env::temp_dir().join("golivebypass-sunbird-vpn")
        );
    }
}
