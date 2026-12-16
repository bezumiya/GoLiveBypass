use std::path::{Path, PathBuf};
use std::process::Command;

use crate::logger::log_line;
use crate::types::normalize_proton_username;

pub fn find_proton_confgen(data_dir: &Path) -> Option<PathBuf> {
    let bin_name = if cfg!(target_os = "windows") {
        "proton-confgen.exe"
    } else {
        "proton-confgen"
    };
    let local = data_dir.join("bin").join(bin_name);
    if local.is_file() {
        return Some(local);
    }
    if let Ok(path_var) = std::env::var("PATH") {
        let sep = if cfg!(target_os = "windows") { ';' } else { ':' };
        for dir in path_var.split(sep) {
            let candidate = Path::new(dir).join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn run_proton_confgen(
    data_dir: &Path,
    args: &[&str],
    env_pairs: &[(&str, &str)],
) -> Result<String, String> {
    let Some(bin) = find_proton_confgen(data_dir) else {
        return Err("Helper proton-confgen nao encontrado em dataDir/bin ou PATH.".into());
    };
    let mut cmd = Command::new(&bin);
    cmd.args(args);
    for (k, v) in env_pairs {
        cmd.env(k, v);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("Falha ao executar proton-confgen: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        log_line("warn", "proton", &format!("proton-confgen falhou: {stderr}"));
        return Err(if stdout.trim().is_empty() {
            format!("proton-confgen retornou erro ({})", output.status)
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
    let state_dir = data_dir.to_string_lossy().into_owned();
    let mut args = vec!["login", "--state-dir", &state_dir, "--username", &clean_user];
    let captcha_val;
    if let Some(tok) = captcha_token.map(str::trim).filter(|t| !t.is_empty()) {
        if tok.starts_with('-') {
            return Err("Token de captcha invalido.".into());
        }
        captcha_val = tok.to_string();
        args.push("--captcha-token");
        args.push(&captcha_val);
    }
    // Passa senha por variavel de ambiente para nunca expor em argv/ps.
    run_proton_confgen(data_dir, &args, &[("PROTON_PASSWORD", password)])
}

pub fn proton_routes(data_dir: &Path, free_only: bool, country: &str) -> Result<String, String> {
    let state_dir = data_dir.to_string_lossy().into_owned();
    let mut args = vec!["routes", "--state-dir", &state_dir];
    if free_only {
        args.push("--free-only");
    }
    let clean_country = country.trim();
    if !clean_country.is_empty() {
        if clean_country.starts_with('-') {
            return Err("Codigo de pais invalido.".into());
        }
        args.push("--country");
        args.push(clean_country);
    }
    run_proton_confgen(data_dir, &args, &[])
}

pub fn proton_logout(data_dir: &Path) -> Result<String, String> {
    let state_dir = data_dir.to_string_lossy().into_owned();
    let res = run_proton_confgen(data_dir, &["logout", "--state-dir", &state_dir], &[]);
    // Remove copia local do perfil ativo mesmo se helper nao existir.
    let _ = std::fs::remove_file(data_dir.join("sunbird-active.conf"));
    res
}

pub fn resolve_activation_profile(
    data_dir: &Path,
    explicit_profile: &str,
    mode: &str,
    custom_config_path: &str,
    username: &str,
    password: &str,
    country: &str,
    free_only: bool,
) -> Result<String, String> {
    if !explicit_profile.trim().is_empty() {
        return Ok(explicit_profile.to_string());
    }
    if mode == "custom" {
        let path = custom_config_path.trim();
        if path.is_empty() {
            return Err("Informe o caminho do perfil WireGuard (.conf) nas configuracoes.".into());
        }
        return std::fs::read_to_string(path)
            .map_err(|e| format!("Nao foi possivel ler o perfil customizado: {e}"));
    }
    // Modo Proton: tenta gerar/atualizar perfil via proton-confgen quando disponivel,
    // ou reaproveita o perfil salvo em sunbird-active.conf.
    let state_dir = data_dir.to_string_lossy().into_owned();
    if find_proton_confgen(data_dir).is_some() {
        if !username.trim().is_empty() && !password.is_empty() {
            let _ = proton_login(data_dir, username, password, None);
        }
        let mut args = vec!["connect", "--state-dir", &state_dir];
        if free_only {
            args.push("--free-only");
        }
        let clean_country = country.trim();
        if !clean_country.is_empty() && !clean_country.starts_with('-') {
            args.push("--country");
            args.push(clean_country);
        }
        if let Ok(conf) = run_proton_confgen(data_dir, &args, &[]) {
            if !conf.trim().is_empty() {
                return Ok(conf);
            }
        }
    }
    let cached = data_dir.join("sunbird-active.conf");
    if cached.is_file() {
        return std::fs::read_to_string(&cached)
            .map_err(|e| format!("Falha ao ler perfil Proton salvo: {e}"));
    }
    Err("Nenhum perfil Proton/WireGuard pronto. Faca login com /golive login ou configure um .conf.".into())
}
