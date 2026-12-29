//! Vencord/FakeNitro: só com o opt-in ligado.
use crate::http::download;
use crate::proc::run;
use crate::tunnel::tail;
use crate::updater::file_sha256;
use serde_json::{json, Value};
use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

const CLI_URL: &str = "https://github.com/Vencord/Installer/releases/download/v1.4.2/VencordInstallerCli-darwin";
const CLI_SHA256: &str = "f4c77a9dddd4a12deaae270b3dadfda25969dfcfa141cc2354cafe6344044b75";

#[derive(Debug)]
pub enum InjectError {
    /// Bloqueio do macOS "Gerenciamento de Apps" ao alterar o bundle do Discord.
    Denied,
    Failed(String),
}

fn failed(e: impl ToString) -> InjectError {
    InjectError::Failed(e.to_string())
}

/// O instalador do Vencord move o asar original para _app.asar e põe o shim no lugar.
fn is_injected(app: &Path) -> bool {
    app.join("Contents/Resources/_app.asar").exists()
}

/// Criar um arquivo no bundle do Discord é a mesma operação que o instalador faz. A tentativa
/// negada também faz o macOS listar o GoLiveBypass no painel, pronto para ser ligado.
pub fn can_modify(app: &Path) -> io::Result<bool> {
    let probe = app.join("Contents/Resources/.golivebypass-probe");
    match fs::write(&probe, "") {
        Ok(()) => fs::remove_file(&probe).map(|_| true),
        Err(e) if e.kind() == io::ErrorKind::PermissionDenied => Ok(false),
        Err(e) => Err(e),
    }
}

pub fn settings_path(home: &Path) -> PathBuf {
    home.join("Library/Application Support/Vencord/settings/settings.json")
}

/// Liga o FakeNitro uma única vez; `mark` guarda que isso já foi feito e, daí em diante, vale o
/// que a pessoa escolher no Vencord. O "enabled": false que já estiver lá não conta como escolha:
/// o Vencord grava isso em todo plugin na primeira abertura. Devolve se o arquivo mudou.
pub fn enable_fakenitro_once(home: &Path, mark: &Path) -> bool {
    if mark.exists() {
        return false;
    }
    let p = settings_path(home);
    let mut s: Value = match fs::read_to_string(&p) {
        Ok(t) => serde_json::from_str(&t).unwrap_or(Value::Null),
        Err(e) if e.kind() == io::ErrorKind::NotFound => json!({}),
        Err(_) => return false,
    };
    // Ilegível ou com outro formato: não reescreve
    let Some(root) = s.as_object_mut() else { return false };
    let Some(plugins) = root.entry("plugins").or_insert_with(|| json!({})).as_object_mut() else { return false };
    let Some(nitro) = plugins.entry("FakeNitro").or_insert_with(|| json!({})).as_object_mut() else { return false };
    let changed = nitro.insert("enabled".into(), true.into()) != Some(true.into());
    if changed {
        let _ = fs::create_dir_all(p.parent().unwrap());
        if fs::write(&p, serde_json::to_string_pretty(&s).unwrap()).is_err() {
            return false;
        }
    }
    let _ = fs::create_dir_all(mark.parent().unwrap());
    let _ = fs::write(mark, "");
    changed
}

fn installer(cache: &Path, log: &dyn Fn(&str)) -> Result<PathBuf, InjectError> {
    let cli = cache.join("VencordInstallerCli-darwin");
    let valid = |p: &Path| file_sha256(p).is_ok_and(|h| h == CLI_SHA256);
    if valid(&cli) {
        return Ok(cli);
    }
    log("Baixando instalador do Vencord…");
    fs::create_dir_all(cache).map_err(failed)?;
    let tmp = cli.with_extension("download");
    download(CLI_URL, &tmp).map_err(failed)?;
    if !valid(&tmp) {
        let _ = fs::remove_file(&tmp);
        return Err(failed("SHA-256 do instalador do Vencord não confere"));
    }
    fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755)).map_err(failed)?;
    fs::rename(&tmp, &cli).map_err(failed)?;
    Ok(cli)
}

/// Injeta o Vencord, se ainda não estiver, e liga o FakeNitro na primeira vez. O
/// app do Discord só é tocado depois de a permissão de Gerenciamento de Apps estar confirmada.
pub fn inject(home: &Path, app: &Path, cache: &Path, log: &dyn Fn(&str)) -> Result<(), InjectError> {
    let nitro = || match enable_fakenitro_once(home, &cache.join("fakenitro-ligado")) {
        true => "FakeNitro ligado.",
        false => "FakeNitro mantido como você deixou no Vencord.",
    };
    if is_injected(app) {
        log(&format!("Vencord já injetado. {}", nitro()));
        return Ok(());
    }
    if !can_modify(app).map_err(failed)? {
        return Err(InjectError::Denied);
    }
    let cli = installer(cache, log)?;
    log("Injetando Vencord no Discord…");
    let r = run(&cli.to_string_lossy(), &["-install", "-location", &app.to_string_lossy()], None, Duration::from_secs(120));
    if !is_injected(app) || !r.ok() {
        let out = if r.stderr.trim().is_empty() { r.stdout.trim() } else { r.stderr.trim() };
        return Err(if r.all().to_lowercase().contains("operation not permitted") {
            InjectError::Denied
        } else if r.ok() {
            failed(format!("instalador terminou sem injetar: {}", tail(out, 300)))
        } else {
            failed(tail(out, 400))
        });
    }
    log(&format!("Vencord injetado. {}", nitro()));
    Ok(())
}
