//! Mesmas pastas da versão Electron: conta, conf e preferências continuam valendo.
use std::path::{Path, PathBuf};

pub fn data(home: &Path) -> PathBuf {
    home.join("Library/Application Support/GoLiveBypass")
}
pub fn conf(home: &Path) -> PathBuf {
    data(home).join("golive.conf")
}
pub fn settings(home: &Path) -> PathBuf {
    data(home).join("app-settings.json")
}
pub fn session(home: &Path) -> PathBuf {
    data(home).join("proton-session")
}
pub fn routes(home: &Path) -> PathBuf {
    data(home).join("proton-routes.json")
}
pub fn logs(home: &Path) -> PathBuf {
    home.join("Library/Logs/GoLiveBypass")
}
