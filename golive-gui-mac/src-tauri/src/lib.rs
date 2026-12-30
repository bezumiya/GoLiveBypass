//! Backend do GoLiveBypass para macOS. A janela fala com ele por canais (ver backend.rs).
pub mod backend;
pub mod config;
pub mod discord;
pub mod helper;
pub mod host;
pub mod http;
pub mod launch;
pub mod logger;
pub mod paths;
pub mod phone;
pub mod power;
pub mod proc;
pub mod proton;
pub mod report;
pub mod tunnel;
pub mod updater;
pub mod vencord;

#[cfg(test)]
mod tests {
    mod backend;
    mod config;
    mod discord;
    mod helper;
    mod http;
    mod phone;
    mod proc;
    mod proton;
    mod report;
    mod tunnel;
    mod updater;
}
