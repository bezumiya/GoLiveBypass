use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::logger::log_line;
use crate::types::normalize_proton_username;

fn helper_bin_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "proton-confgen.exe"
    } else {
        "proton-confgen"
    }
}

fn is_usable_helper(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path)
            .map(|m| m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn is_versioned_helper_name(name: &str) -> bool {
    if cfg!(target_os = "windows") {
        name.starts_with("proton-confgen-") && name.ends_with("-win-x64.exe")
    } else {
        name.starts_with("proton-confgen-") && name.ends_with("-linux-x64")
    }
}

fn find_helper_in_dir(dir: &Path, bin_name: &str) -> Option<PathBuf> {
    let exact = dir.join(bin_name);
    if is_usable_helper(&exact) {
        return Some(exact);
    }
    let entries = std::fs::read_dir(dir).ok()?;
    let mut candidates: Vec<(std::time::SystemTime, String, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_versioned_helper_name(&name) {
            continue;
        }
        let path = entry.path();
        if !is_usable_helper(&path) {
            continue;
        }
        let mtime = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        candidates.push((mtime, name, path));
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    candidates.into_iter().next().map(|(_, _, p)| p)
}

fn find_helper_in_runtime_dir(runtime_dir: &Path, bin_name: &str) -> Option<PathBuf> {
    let entries = std::fs::read_dir(runtime_dir).ok()?;
    let mut candidates: Vec<(std::time::SystemTime, String, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let sub = entry.path();
        if !sub.is_dir() {
            continue;
        }
        if let Some(found) = find_helper_in_dir(&sub, bin_name) {
            let mtime = std::fs::metadata(&found)
                .and_then(|m| m.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            let name = found
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            candidates.push((mtime, name, found));
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    candidates.into_iter().next().map(|(_, _, p)| p)
}

fn abs_env_dir(raw: Option<&str>) -> Option<PathBuf> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    path.is_absolute().then_some(path)
}

fn find_proton_confgen_with_env(
    data_dir: &Path,
    path_var: Option<&str>,
    home: Option<&str>,
    xdg_data_home: Option<&str>,
    local_app_data: Option<&str>,
    app_data: Option<&str>,
    user_profile: Option<&str>,
    exe_dir: Option<&Path>,
) -> Option<PathBuf> {
    let bin_name = helper_bin_name();

    // 1. data_dir/bin (exact or versioned)
    if let Some(found) = find_helper_in_dir(&data_dir.join("bin"), bin_name) {
        return Some(found);
    }

    // 2. PATH (skipping empty segments so "" never probes cwd)
    if let Some(raw_path) = path_var {
        let sep = if cfg!(target_os = "windows") { ';' } else { ':' };
        for dir in raw_path.split(sep) {
            let trimmed = dir.trim();
            if trimmed.is_empty() {
                continue;
            }
            let candidate = Path::new(trimmed).join(bin_name);
            if is_usable_helper(&candidate) {
                return Some(candidate);
            }
        }
    }

    // 3. Sibling GoLiveBypass/runtime/* relative to data_dir
    if let Some(parent) = data_dir.parent() {
        if let Some(found) = find_helper_in_runtime_dir(&parent.join("runtime"), bin_name) {
            return Some(found);
        }
    }

    // 4. Dynamic GoLiveBypass base dirs (covers XDG_DATA_HOME / Flatpak / launcher mismatch)
    let mut golive_bases: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "windows") {
        if let Some(local) = abs_env_dir(local_app_data) {
            golive_bases.push(local.join("GoLiveBypass"));
        }
        if let Some(app) = abs_env_dir(app_data) {
            golive_bases.push(app.join("GoLiveBypass"));
        }
        if let Some(profile) = abs_env_dir(user_profile) {
            golive_bases.push(profile.join("AppData").join("Local").join("GoLiveBypass"));
        }
    } else {
        if let Some(xdg) = abs_env_dir(xdg_data_home) {
            golive_bases.push(xdg.join("GoLiveBypass"));
        }
        if let Some(h) = abs_env_dir(home) {
            golive_bases.push(h.join(".local").join("share").join("GoLiveBypass"));
        }
    }
    for base in golive_bases {
        if let Some(found) = find_helper_in_dir(&base.join("sunbird-vpn").join("bin"), bin_name) {
            return Some(found);
        }
        if let Some(found) = find_helper_in_runtime_dir(&base.join("runtime"), bin_name) {
            return Some(found);
        }
    }

    // 5. Adjacent to current executable (portable installs)
    if let Some(dir) = exe_dir {
        if let Some(found) = find_helper_in_dir(dir, bin_name) {
            return Some(found);
        }
        if let Some(found) = find_helper_in_dir(&dir.join("bin"), bin_name) {
            return Some(found);
        }
    }

    // 6. Standard user/system bin directories on Unix
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(h) = abs_env_dir(home) {
            let home_bin = h.join(".local").join("bin").join(bin_name);
            if is_usable_helper(&home_bin) {
                return Some(home_bin);
            }
        }
        for fallback_dir in ["/usr/local/bin", "/usr/bin"] {
            let cand = Path::new(fallback_dir).join(bin_name);
            if is_usable_helper(&cand) {
                return Some(cand);
            }
        }
    }

    None
}

pub fn find_proton_confgen(data_dir: &Path) -> Option<PathBuf> {
    let path_var = std::env::var("PATH").ok();
    let home = std::env::var("HOME").ok();
    let xdg_data_home = std::env::var("XDG_DATA_HOME").ok();
    let local_app_data = std::env::var("LOCALAPPDATA").ok();
    let app_data = std::env::var("APPDATA").ok();
    let user_profile = std::env::var("USERPROFILE").ok();
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));

    find_proton_confgen_with_env(
        data_dir,
        path_var.as_deref(),
        home.as_deref(),
        xdg_data_home.as_deref(),
        local_app_data.as_deref(),
        app_data.as_deref(),
        user_profile.as_deref(),
        exe_dir.as_deref(),
    )
}

pub fn session_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("proton-session.json")
}

pub fn sanitize_exclude_servers(raw: &str) -> String {
    raw.split(',')
        .map(str::trim)
        .filter(|s| {
            !s.is_empty()
                && !s.starts_with('-')
                && s.len() <= 64
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '#' | '-' | '_' | '.'))
        })
        .collect::<Vec<_>>()
        .join(",")
}

pub fn run_proton_confgen(
    data_dir: &Path,
    args: &[&str],
    stdin_payload: Option<&str>,
) -> Result<String, String> {
    run_proton_confgen_with_progress(data_dir, args, stdin_payload, None, None)
}

pub fn run_proton_confgen_with_progress(
    data_dir: &Path,
    args: &[&str],
    stdin_payload: Option<&str>,
    cancel_flag: Option<&Arc<AtomicBool>>,
    mut on_progress: Option<&mut dyn FnMut(&str)>,
) -> Result<String, String> {
    let Some(bin) = find_proton_confgen(data_dir) else {
        return Err(format!(
            "Helper proton-confgen nao encontrado em {}/bin, runtime GoLiveBypass ou PATH.",
            data_dir.display()
        ));
    };
    let mut cmd = Command::new(&bin);
    cmd.args(args);
    if stdin_payload.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Falha ao executar proton-confgen: {e}"))?;

    if let Some(payload) = stdin_payload {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(payload.as_bytes());
        }
    }

    let stdout_pipe = child.stdout.take();
    let stdout_thread = std::thread::spawn(move || {
        let mut buf = String::new();
        if let Some(mut pipe) = stdout_pipe {
            let _ = pipe.read_to_string(&mut buf);
        }
        buf
    });

    let mut stderr_buf = String::new();
    let mut cancelled = false;
    if let Some(stderr_pipe) = child.stderr.take() {
        let reader = BufReader::new(stderr_pipe);
        for line_res in reader.lines() {
            if cancel_flag.is_some_and(|f| f.load(Ordering::Relaxed)) {
                cancelled = true;
                let _ = child.kill();
                break;
            }
            let Ok(line) = line_res else { break };
            if let Some(json_part) = line.strip_prefix("GOLIVE_PROGRESS ") {
                if let Some(ref mut cb) = on_progress {
                    cb(json_part.trim());
                }
            } else {
                stderr_buf.push_str(&line);
                stderr_buf.push('\n');
            }
        }
    }

    if !cancelled && cancel_flag.is_some_and(|f| f.load(Ordering::Relaxed)) {
        cancelled = true;
        let _ = child.kill();
    }

    let status = child
        .wait()
        .map_err(|e| format!("Falha ao aguardar proton-confgen: {e}"))?;
    let stdout = stdout_thread.join().unwrap_or_default();

    if cancelled {
        return Err("Selecao automatica de rota cancelada.".into());
    }
    if !status.success() {
        let detail = if stderr_buf.trim().is_empty() {
            stdout.trim()
        } else {
            stderr_buf.trim()
        };
        log_line("warn", "proton", &format!("proton-confgen falhou: {detail}"));
        if let Some(err_msg) = extract_json_str_field(&stdout, "error") {
            return Err(err_msg);
        }
        return Err(if stdout.trim().is_empty() {
            format!("proton-confgen retornou erro ({status})")
        } else {
            stdout
        });
    }
    Ok(stdout)
}

pub fn proton_login(
    data_dir: &Path,
    username: &str,
    password: &str,
    captcha_token: Option<&str>,
) -> Result<String, String> {
    let clean_user = normalize_proton_username(username);
    if clean_user.is_empty() || password.is_empty() {
        return Err("Usuario e senha Proton sao obrigatorios.".into());
    }
    if clean_user.starts_with('-') {
        return Err("Usuario Proton invalido.".into());
    }
    let session_file = session_file_path(data_dir).to_string_lossy().into_owned();
    let args = vec![
        "-login-only",
        "-username",
        &clean_user,
        "-session-file",
        &session_file,
        "-stdin-secrets",
        "-json",
    ];
    let hv = captcha_token
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(|t| format!(",\"humanVerificationToken\":{}", crate::types::json_escape(t)))
        .unwrap_or_default();
    let secrets_json = format!(
        "{{\"password\":{}{}}}",
        crate::types::json_escape(password),
        hv
    );
    run_proton_confgen(data_dir, &args, Some(&secrets_json))
}

pub fn proton_routes(
    data_dir: &Path,
    username: &str,
    free_only: bool,
    country: &str,
) -> Result<String, String> {
    let session_file = session_file_path(data_dir).to_string_lossy().into_owned();
    let mut args = vec![
        "-route-catalog",
        "-auto-ping",
        "-exclude-countries",
        "BR",
        "-session-file",
        &session_file,
        "-json",
    ];
    let clean_user = normalize_proton_username(username);
    if !clean_user.is_empty() {
        if clean_user.starts_with('-') {
            return Err("Usuario Proton invalido.".into());
        }
        args.push("-username");
        args.push(&clean_user);
    }
    if free_only {
        args.push("-free-only");
    }
    let clean_country = country.trim();
    if !clean_country.is_empty() {
        if clean_country.starts_with('-') {
            return Err("Codigo de pais invalido.".into());
        }
        args.push("-countries");
        args.push(clean_country);
    }
    run_proton_confgen(data_dir, &args, None)
}

pub fn probe_active_route(data_dir: &Path) -> Result<String, String> {
    let raw = run_proton_confgen(data_dir, &["-discord-rest-check"], None)?;
    let discord_ok = raw.contains("\"discordOk\":true");
    let err_msg = extract_json_str_field(&raw, "error");
    if !discord_ok {
        if let Some(ref msg) = err_msg {
            let lower = msg.to_ascii_lowercase();
            if lower.contains("40333") || lower.contains("403") {
                log_line(
                    "warn",
                    "proton",
                    &format!("Rota ativa bloqueada para REST do Discord; invalidando cache: {msg}"),
                );
                let _ = std::fs::remove_file(data_dir.join("sunbird-active.conf"));
            }
        }
    }
    Ok(raw)
}

pub fn proton_logout(data_dir: &Path) -> Result<String, String> {
    let session_file = session_file_path(data_dir);
    let session_str = session_file.to_string_lossy().into_owned();
    let res = run_proton_confgen(
        data_dir,
        &["-clear-session", "-session-file", &session_str, "-json"],
        None,
    );
    let _ = std::fs::remove_file(&session_file);
    let _ = std::fs::remove_file(data_dir.join("sunbird-active.conf"));
    let _ = std::fs::remove_file(data_dir.join("last-route.json"));
    res
}

fn last_route_path(data_dir: &Path) -> PathBuf {
    data_dir.join("last-route.json")
}

fn extract_json_str_field(raw: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = raw.find(&needle)? + needle.len();
    let rest = &raw[start..];
    let mut out = String::new();
    let mut chars = rest.chars();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => {
                let trimmed = out.trim();
                return if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.to_string())
                };
            }
            '\\' => match chars.next()? {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'b' => out.push('\x08'),
                'f' => out.push('\x0c'),
                'u' => {
                    let mut hex = String::with_capacity(4);
                    for _ in 0..4 {
                        hex.push(chars.next()?);
                    }
                    if let Ok(code) = u32::from_str_radix(&hex, 16) {
                        if let Some(decoded) = char::from_u32(code) {
                            out.push(decoded);
                        }
                    }
                }
                other => out.push(other),
            },
            _ => out.push(ch),
        }
    }
    None
}

pub fn save_last_route(data_dir: &Path, server: &str, country: &str) {
    let s = server.trim();
    if s.is_empty() {
        return;
    }
    let cc = if country.trim().is_empty() {
        s.split(['-', '#']).next().unwrap_or("").trim().to_uppercase()
    } else {
        country.trim().to_uppercase()
    };
    let body = format!(
        "{{\"server\":{},\"country\":{}}}",
        crate::types::json_escape(s),
        crate::types::json_escape(&cc),
    );
    let _ = std::fs::write(last_route_path(data_dir), body);
}

pub fn read_last_route(data_dir: &Path) -> (Option<String>, Option<String>) {
    let Ok(raw) = std::fs::read_to_string(last_route_path(data_dir)) else {
        return (None, None);
    };
    (
        extract_json_str_field(&raw, "server"),
        extract_json_str_field(&raw, "country"),
    )
}

pub fn has_cached_profile(data_dir: &Path) -> bool {
    let p = data_dir.join("sunbird-active.conf");
    p.is_file() && std::fs::read_to_string(&p).map(|c| !c.trim().is_empty()).unwrap_or(false)
}

pub struct ProtonActivationOptions<'a> {
    pub explicit_profile: &'a str,
    pub mode: &'a str,
    pub custom_config_path: &'a str,
    pub username: &'a str,
    pub password: &'a str,
    pub country: &'a str,
    pub free_only: bool,
    pub selection_mode: &'a str,
    pub manual_server: &'a str,
    pub auto_ping: bool,
    pub speed_test: bool,
    pub avoid_free_mexico: bool,
    pub prefer_cached: bool,
    pub exclude_servers: &'a str,
}

pub fn resolve_activation_profile(data_dir: &Path, opts: &ProtonActivationOptions<'_>) -> Result<String, String> {
    resolve_activation_profile_with_progress(data_dir, opts, None, None)
}

pub fn resolve_activation_profile_with_progress(
    data_dir: &Path,
    opts: &ProtonActivationOptions<'_>,
    cancel_flag: Option<&Arc<AtomicBool>>,
    mut on_progress: Option<&mut dyn FnMut(&str)>,
) -> Result<String, String> {
    if !opts.explicit_profile.trim().is_empty() {
        return Ok(opts.explicit_profile.to_string());
    }
    if opts.mode == "custom" {
        let path = opts.custom_config_path.trim();
        if path.is_empty() {
            return Err("Informe o caminho do perfil WireGuard (.conf) nas configuracoes.".into());
        }
        return std::fs::read_to_string(path)
            .map_err(|e| format!("Nao foi possivel ler o perfil customizado: {e}"));
    }

    if opts.prefer_cached {
        let cached = data_dir.join("sunbird-active.conf");
        if cached.is_file() {
            if let Ok(conf) = std::fs::read_to_string(&cached) {
                if !conf.trim().is_empty() {
                    return Ok(conf);
                }
            }
        }
    }

    let clean_user = normalize_proton_username(opts.username);
    if find_proton_confgen(data_dir).is_some() {
        let session_path = session_file_path(data_dir);
        if !session_path.is_file() && !clean_user.is_empty() && !opts.password.is_empty() {
            let _ = proton_login(data_dir, &clean_user, opts.password, None);
        }

        let session_str = session_path.to_string_lossy().into_owned();
        let staging_path = data_dir.join("sunbird-staging.conf");
        let staging_str = staging_path.to_string_lossy().into_owned();
        let mut args = vec![
            "-output",
            &staging_str,
            "-session-file",
            &session_str,
            "-ipv6",
            "-json",
        ];
        if !clean_user.is_empty() && !clean_user.starts_with('-') {
            args.push("-username");
            args.push(&clean_user);
        }

        let exclude_countries = if opts.avoid_free_mexico && opts.free_only {
            "BR,MX"
        } else {
            "BR"
        };
        args.push("-exclude-countries");
        args.push(exclude_countries);

        if opts.free_only {
            args.push("-free-only");
        }

        let clean_server = opts.manual_server.trim();
        let clean_country = opts.country.trim();
        let clean_excluded = sanitize_exclude_servers(opts.exclude_servers);
        if opts.selection_mode == "manual" {
            if clean_server.is_empty() {
                return Err("Modo manual selecionado, mas nenhum servidor foi escolhido.".into());
            }
            if clean_server.starts_with('-') {
                return Err("Nome de servidor Proton invalido.".into());
            }
            args.push("-server");
            args.push(clean_server);
        } else {
            if !clean_country.is_empty() && !clean_country.starts_with('-') {
                args.push("-countries");
                args.push(clean_country);
            }
            if !clean_excluded.is_empty() {
                args.push("-exclude-servers");
                args.push(&clean_excluded);
            }
            if opts.speed_test {
                // Etapa 1: medicao de ping (-auto-ping). Etapa 2: velocidade (-speed-test), priorizando maior capacidade.
                args.push("-auto-ping");
                args.push("-speed-test");
                args.push("-require-discord");
            } else if opts.auto_ping || clean_country.is_empty() {
                args.push("-auto-ping");
            }
            if on_progress.is_some() {
                args.push("-progress-json");
            }
        }

        let mut confgen_res = run_proton_confgen_with_progress(
            data_dir,
            &args,
            None,
            cancel_flag,
            match on_progress {
                Some(ref mut f) => Some(*f),
                None => None,
            },
        );
        if let Err(ref err) = confgen_res {
            if cancel_flag.is_some_and(|f| f.load(Ordering::Relaxed)) {
                return Err(err.clone());
            }
            let lower = err.to_ascii_lowercase();
            let looks_auth = lower.contains("session")
                || lower.contains("auth")
                || lower.contains("401")
                || lower.contains("login")
                || lower.contains("token");
            if looks_auth && !clean_user.is_empty() && !opts.password.is_empty() {
                if proton_login(data_dir, &clean_user, opts.password, None).is_ok() {
                    confgen_res = run_proton_confgen_with_progress(
                        data_dir,
                        &args,
                        None,
                        cancel_flag,
                        on_progress,
                    );
                }
            }
        }
        match confgen_res {
            Ok(ref stdout) if staging_path.is_file() => {
                if let Ok(conf) = std::fs::read_to_string(&staging_path) {
                    let _ = std::fs::remove_file(&staging_path);
                    if !conf.trim().is_empty() {
                        let srv = extract_json_str_field(stdout, "server")
                            .unwrap_or_else(|| opts.manual_server.trim().to_string());
                        let cc = extract_json_str_field(stdout, "country").unwrap_or_default();
                        save_last_route(data_dir, &srv, &cc);
                        let _ = std::fs::write(data_dir.join("sunbird-active.conf"), &conf);
                        return Ok(conf);
                    }
                }
            }
            Ok(_) => {
                let _ = std::fs::remove_file(&staging_path);
            }
            Err(err) => {
                let _ = std::fs::remove_file(&staging_path);
                let cached = data_dir.join("sunbird-active.conf");
                if cached.is_file() && opts.selection_mode != "manual" {
                    if let Ok(conf) = std::fs::read_to_string(&cached) {
                        if !conf.trim().is_empty() {
                            return Ok(conf);
                        }
                    }
                }
                return Err(err);
            }
        }
        let _ = std::fs::remove_file(&staging_path);
    }

    let cached = data_dir.join("sunbird-active.conf");
    if cached.is_file() {
        return std::fs::read_to_string(&cached)
            .map_err(|e| format!("Falha ao ler perfil Proton salvo: {e}"));
    }
    Err("Nenhum perfil Proton/WireGuard pronto. Faca login ou configure um .conf.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_activation_profile_handles_explicit_custom_and_manual_guards() {
        let dir = std::env::temp_dir().join(format!("sunbird-proton-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let base = ProtonActivationOptions {
            explicit_profile: "[Interface]\nPrivateKey = x\n[Peer]\nPublicKey = y\nEndpoint = 1.2.3.4:51820\n",
            mode: "proton",
            custom_config_path: "",
            username: "",
            password: "",
            country: "",
            free_only: true,
            selection_mode: "auto",
            manual_server: "",
            auto_ping: true,
            speed_test: true,
            avoid_free_mexico: false,
            prefer_cached: false,
            exclude_servers: "",
        };
        assert!(resolve_activation_profile(&dir, &base).unwrap().contains("PrivateKey = x"));

        let empty_custom = ProtonActivationOptions {
            explicit_profile: "",
            mode: "custom",
            ..base
        };
        assert!(resolve_activation_profile(&dir, &empty_custom).is_err());

        // Em diretorio sem binarios, ainda exige arquivo salvo ou retorna erro claro.
        let missing_manual = ProtonActivationOptions {
            explicit_profile: "",
            mode: "proton",
            selection_mode: "manual",
            manual_server: "",
            ..base
        };
        assert!(resolve_activation_profile(&dir, &missing_manual).is_err());

        // Reativacao rapida (prefer_cached=true) reutiliza sunbird-active.conf e last-route.json.
        save_last_route(&dir, "US-FREE#95", "US");
        std::fs::write(dir.join("sunbird-active.conf"), "[Interface]\nPrivateKey = cached\n").unwrap();
        assert!(has_cached_profile(&dir));
        assert_eq!(read_last_route(&dir), (Some("US-FREE#95".into()), Some("US".into())));
        let cached_opts = ProtonActivationOptions {
            explicit_profile: "",
            prefer_cached: true,
            ..base
        };
        assert!(resolve_activation_profile(&dir, &cached_opts).unwrap().contains("PrivateKey = cached"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn route_probe_invalidates_cached_profile_on_cloudflare_40333() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("sunbird-proton-probe-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let bin_dir = dir.join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();

        let confgen = bin_dir.join("proton-confgen");
        let active_conf = dir.join("sunbird-active.conf");
        let write_confgen = |body: &str| {
            let _ = std::fs::remove_file(&confgen);
            std::fs::write(&confgen, body).unwrap();
            let mut perms = std::fs::metadata(&confgen).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&confgen, perms).unwrap();
        };

        std::fs::write(&active_conf, "[Interface]\nPrivateKey = cached\n").unwrap();
        write_confgen(
            "#!/bin/sh\nif [ \"$1\" = \"-discord-rest-check\" ]; then\n  printf '{\"success\":true,\"discordOk\":false,\"error\":\"API REST do Discord bloqueada pelo Cloudflare nesta rota (403/40333)\"}\\n'\n  exit 0\nfi\nexit 1\n",
        );

        let raw = probe_active_route(&dir).unwrap();
        assert!(raw.contains("40333"));
        assert!(!active_conf.exists(), "cache bloqueado com 40333 deve ser removido");

        std::fs::write(&active_conf, "[Interface]\nPrivateKey = healthy\n").unwrap();
        write_confgen(
            "#!/bin/sh\nif [ \"$1\" = \"-discord-rest-check\" ]; then\n  printf '{\"success\":true,\"discordOk\":true}\\n'\n  exit 0\nfi\nexit 1\n",
        );
        let raw_ok = probe_active_route(&dir).unwrap();
        assert!(raw_ok.contains("\"discordOk\":true"));
        assert!(active_conf.exists(), "cache saudavel deve permanecer");

        // Modo manual deve gerar o perfil diretamente sem -manual-probe (funciona inclusive com tunel ativo)
        let _ = std::fs::remove_file(&active_conf);
        write_confgen(
            "#!/bin/sh\nprintf '%s\\n' \"$*\" > \"$(dirname \"$0\")/../args-manual.txt\"\nout=\"\"\nwhile [ \"$#\" -gt 0 ]; do\n  if [ \"$1\" = \"-output\" ] || [ \"$1\" = \"-out\" ]; then\n    out=\"$2\"\n    shift 2\n    continue\n  fi\n  shift\ndone\n[ -n \"$out\" ] && printf '[Interface]\\nPrivateKey = manual\\n' > \"$out\"\nprintf '{\"success\":true,\"server\":\"US-FREE#145\",\"country\":\"US\"}\\n'\nexit 0\n",
        );
        let manual_opts = ProtonActivationOptions {
            explicit_profile: "",
            mode: "proton",
            custom_config_path: "",
            username: "alice",
            password: "",
            country: "",
            free_only: true,
            selection_mode: "manual",
            manual_server: "US-FREE#145",
            auto_ping: true,
            speed_test: true,
            avoid_free_mexico: false,
            prefer_cached: false,
            exclude_servers: "",
        };
        let manual_prof = resolve_activation_profile(&dir, &manual_opts).unwrap();
        assert!(manual_prof.contains("PrivateKey = manual"));
        let manual_args = std::fs::read_to_string(dir.join("args-manual.txt")).unwrap();
        assert!(manual_args.contains("-server US-FREE#145"));
        assert!(!manual_args.contains("-manual-probe"), "modo manual nao pode rodar -manual-probe: {manual_args}");
        assert!(!manual_args.contains("-require-discord"), "modo manual nao pode rodar -require-discord sem -manual-probe: {manual_args}");
        assert_eq!(read_last_route(&dir), (Some("US-FREE#145".into()), Some("US".into())));

        // Reabertura (prefer_cached=true) reaproveita perfil salvo sem invocar confgen novamente
        write_confgen("#!/bin/sh\nexit 99\n");
        let reopen_opts = ProtonActivationOptions {
            prefer_cached: true,
            ..manual_opts
        };
        let cached_prof = resolve_activation_profile(&dir, &reopen_opts).unwrap();
        assert!(cached_prof.contains("PrivateKey = manual"));

        // Modo automatico com speed_test passa -require-discord e extrai erro JSON com aspas escapadas sem truncar em 'Get \'
        let _ = std::fs::remove_file(&active_conf);
        write_confgen(
            "#!/bin/sh\nprintf '%s\\n' \"$*\" > \"$(dirname \"$0\")/../args-auto.txt\"\nprintf '%s\\n' '{\"success\":false,\"error\":\"falha na rota: Get \\\"https://discord.com/api/v9/users/@me\\\": context deadline exceeded\"}'\nexit 1\n",
        );
        let auto_opts = ProtonActivationOptions {
            explicit_profile: "",
            mode: "proton",
            custom_config_path: "",
            username: "alice",
            password: "",
            country: "US",
            free_only: true,
            selection_mode: "auto",
            manual_server: "",
            auto_ping: true,
            speed_test: true,
            avoid_free_mexico: false,
            prefer_cached: false,
            exclude_servers: "US-FREE#95",
        };
        let err = resolve_activation_profile(&dir, &auto_opts).unwrap_err();
        assert_eq!(
            err,
            "falha na rota: Get \"https://discord.com/api/v9/users/@me\": context deadline exceeded"
        );
        assert!(!err.ends_with('\\'), "nao pode truncar em aspas escapadas: {err}");
        let auto_args = std::fs::read_to_string(dir.join("args-auto.txt")).unwrap();
        assert!(auto_args.contains("-speed-test"));
        assert!(auto_args.contains("-require-discord"));
        assert!(auto_args.contains("-exclude-servers US-FREE#95"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn find_proton_confgen_resolves_dynamically_and_skips_non_executable() {
        use std::os::unix::fs::PermissionsExt;

        let root = std::env::temp_dir().join(format!("sunbird-proton-find-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);

        let fake_home = root.join("home");
        let xdg_data = root.join("xdg-data");
        let data_dir = xdg_data.join("GoLiveBypass").join("sunbird-vpn");
        let bin_dir = data_dir.join("bin");
        let runtime_v1 = xdg_data.join("GoLiveBypass").join("runtime").join("2.0.10");
        let home_sunbird_bin = fake_home
            .join(".local/share/GoLiveBypass/sunbird-vpn/bin");
        let exe_dir = root.join("exe");
        let exe_bin = exe_dir.join("bin");

        for d in [&bin_dir, &runtime_v1, &home_sunbird_bin, &exe_bin] {
            std::fs::create_dir_all(d).unwrap();
        }

        let make_exec = |p: &Path, mode: u32| {
            std::fs::write(p, "#!/bin/sh\nexit 0\n").unwrap();
            let mut perms = std::fs::metadata(p).unwrap().permissions();
            perms.set_mode(mode);
            std::fs::set_permissions(p, perms).unwrap();
        };

        // 1. Arquivo sem permissao de execucao em data_dir/bin e ignorado
        let non_exec = bin_dir.join("proton-confgen");
        make_exec(&non_exec, 0o644);
        assert!(
            find_proton_confgen_with_env(
                &data_dir,
                Some(""),
                Some(fake_home.to_str().unwrap()),
                Some(xdg_data.to_str().unwrap()),
                None,
                None,
                None,
                None,
            )
            .is_none(),
            "arquivo sem +x e sem fallback nao deve ser aceito"
        );

        // 2. Encontra helper em exe_dir/bin quando demais fallbacks nao existem
        let exe_helper = exe_bin.join("proton-confgen");
        make_exec(&exe_helper, 0o755);
        assert_eq!(
            find_proton_confgen_with_env(
                &data_dir,
                Some(":::"),
                Some(fake_home.to_str().unwrap()),
                Some(xdg_data.to_str().unwrap()),
                None,
                None,
                None,
                Some(&exe_dir),
            ),
            Some(exe_helper)
        );

        // 3. Encontra helper em $HOME/.local/share/GoLiveBypass/sunbird-vpn/bin
        //    (caso XDG_DATA_HOME divirja entre instalador e Sunbird/Flatpak)
        let home_helper = home_sunbird_bin.join("proton-confgen");
        make_exec(&home_helper, 0o755);
        assert_eq!(
            find_proton_confgen_with_env(
                &data_dir,
                None,
                Some(fake_home.to_str().unwrap()),
                Some(""),
                None,
                None,
                None,
                Some(&exe_dir),
            ),
            Some(home_helper)
        );

        // 4. Encontra helper versionado em runtime irmao de data_dir
        let rt_helper = runtime_v1.join("proton-confgen-2.0.10-linux-x64");
        make_exec(&rt_helper, 0o755);
        assert_eq!(
            find_proton_confgen_with_env(
                &data_dir,
                None,
                Some(fake_home.to_str().unwrap()),
                Some(xdg_data.to_str().unwrap()),
                None,
                None,
                None,
                Some(&exe_dir),
            ),
            Some(rt_helper)
        );

        // 5. Helper versionado em data_dir/bin tem prioridade sobre runtime e HOME
        let local_ver = bin_dir.join("proton-confgen-2.0.17-linux-x64");
        make_exec(&local_ver, 0o755);
        assert_eq!(
            find_proton_confgen_with_env(
                &data_dir,
                None,
                Some(fake_home.to_str().unwrap()),
                Some(xdg_data.to_str().unwrap()),
                None,
                None,
                None,
                Some(&exe_dir),
            ),
            Some(local_ver)
        );

        let _ = std::fs::remove_dir_all(&root);
    }
}
