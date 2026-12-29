//! Achar, checar e reiniciar o Discord.
use crate::proc::{run, DEFAULT};
use std::fs;
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::Duration;

fn has_asar(app: &Path) -> bool {
    app.join("Contents/Resources/app.asar").exists()
}

/// No Discord novo, o Discord.app instalado é só um launcher, sem `app.asar`: o app real fica
/// em ~/Library/Application Support/discord/app-X.Y.Z/Discord.app. Devolve o que tem o
/// `app.asar`, na maior versão, ou None se o launcher ainda não baixou nenhum.
pub fn real_app(installed: &Path, home: &Path) -> Option<PathBuf> {
    if has_asar(installed) {
        return Some(installed.into());
    }
    let version = |name: &str| -> Option<[u32; 3]> {
        let parts: Vec<u32> = name.strip_prefix("app-")?.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
        parts.try_into().ok()
    };
    fs::read_dir(home.join("Library/Application Support/discord"))
        .ok()?
        .flatten()
        .filter_map(|e| Some((version(e.file_name().to_str()?)?, e.path().join("Discord.app"))))
        .filter(|(_, app)| has_asar(app))
        .max_by_key(|(v, _)| *v)
        .map(|(_, app)| app)
}

pub fn locate(home: &Path) -> Option<PathBuf> {
    let installed = [PathBuf::from("/Applications/Discord.app"), home.join("Applications/Discord.app")];
    installed.iter().find(|p| p.exists()).and_then(|p| real_app(p, home))
}

pub fn is_running() -> bool {
    run("/usr/bin/pgrep", &["-x", "Discord"], None, DEFAULT).ok()
}

pub fn restart() {
    run("/usr/bin/osascript", &["-e", "tell application \"Discord\" to quit"], None, Duration::from_secs(20));
    sleep(Duration::from_millis(1500));
    run("/usr/bin/pkill", &["-x", "Discord"], None, DEFAULT);
    sleep(Duration::from_millis(500));
    run("/usr/bin/open", &["-a", "Discord"], None, DEFAULT);
}
