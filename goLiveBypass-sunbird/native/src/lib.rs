mod linux;
mod logger;
mod proton;
mod types;
mod windows;

use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::slice;

use crate::logger::{log_line, snapshot_logs};
use crate::types::{json_escape, VPN_SCHEMA_VERSION};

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

fn default_data_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local).join("GoLiveBypass").join("sunbird-vpn");
        }
    } else if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
        return PathBuf::from(xdg).join("GoLiveBypass").join("sunbird-vpn");
    } else if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home)
            .join(".local/share")
            .join("GoLiveBypass")
            .join("sunbird-vpn");
    }
    std::env::temp_dir().join("golivebypass-sunbird-vpn")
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

    format!(
        "{{\"ok\":{},\"schema\":{},\"state\":{},\"platform\":{},\"arch\":{},\"owned\":{},\"active\":{},\"generation\":0,\"discordPid\":{},\"exe\":{},\"requiresRelaunch\":{},\"externalReason\":{},\"dependencies\":{},\"message\":{}}}",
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
        format_dependencies(deps),
        json_escape(message),
    )
}

fn current_status_json(data_dir: &PathBuf) -> String {
    if cfg!(target_os = "windows") {
        let st = windows::inspect_windows_status(data_dir);
        format_status_json(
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
        format_status_json(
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

pub fn handle_request(req: &str) -> String {
    let op = extract_json_string(req, "op").unwrap_or_else(|| "unknown".into());
    // Nunca confiar em dataDir arbitrario para localizar executaveis nativos.
    let data_dir = default_data_dir();

    match op.as_str() {
        "ping" | "init" | "status" => current_status_json(&data_dir),
        "activate" => {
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

            let profile = match proton::resolve_activation_profile(
                &data_dir,
                &explicit_profile,
                &mode,
                &custom_path,
                &username,
                &password,
                &country,
                free_only,
            ) {
                Ok(p) => p,
                Err(err) => {
                    return format_status_json(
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
                let st = windows::activate_windows(&profile, &data_dir);
                format_status_json(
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
                let st = linux::activate_linux(&profile, &data_dir);
                format_status_json(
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
        "deactivate" | "restore_network" => {
            if cfg!(target_os = "windows") {
                let st = windows::deactivate_windows(&data_dir);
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
                let st = linux::deactivate_linux(&data_dir);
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
        "logs_snapshot" => format!(
            "{{\"ok\":true,\"schema\":{},\"logs\":{}}}",
            VPN_SCHEMA_VERSION,
            json_escape(&snapshot_logs()),
        ),
        "proton_login" => {
            let user = extract_json_string(req, "username").unwrap_or_default();
            let pass = extract_json_string(req, "password").unwrap_or_default();
            let captcha = extract_json_string(req, "captchaToken");
            match proton::proton_login(&data_dir, &user, &pass, captcha.as_deref()) {
                Ok(raw) => format!("{{\"ok\":true,\"schema\":{},\"data\":{}}}", VPN_SCHEMA_VERSION, json_escape(&raw)),
                Err(err) => format!("{{\"ok\":false,\"schema\":{},\"error\":{}}}", VPN_SCHEMA_VERSION, json_escape(&err)),
            }
        }
        "proton_routes" => {
            let free_only = extract_json_bool(req, "freeOnly").unwrap_or(true);
            let country = extract_json_string(req, "country").unwrap_or_default();
            match proton::proton_routes(&data_dir, free_only, &country) {
                Ok(raw) => format!("{{\"ok\":true,\"schema\":{},\"data\":{}}}", VPN_SCHEMA_VERSION, json_escape(&raw)),
                Err(err) => format!("{{\"ok\":false,\"schema\":{},\"error\":{}}}", VPN_SCHEMA_VERSION, json_escape(&err)),
            }
        }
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
}
