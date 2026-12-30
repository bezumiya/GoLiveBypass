//! Subir/derrubar o túnel pelo helper e ler o estado dele sem privilégio.
use crate::config::DISCORD_ALLOWED_IPS;
use crate::proc::Output;
use regex::Regex;
use serde_json::{json, Value};
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Up,
    Down,
}

impl Action {
    pub fn arg(self) -> &'static str {
        match self {
            Action::Up => "up",
            Action::Down => "down",
        }
    }
}

/// O que precisa de root; os testes trocam por um falso.
pub trait Privileged {
    /// Helper instalado com o conteúdo desta versão e destes binários.
    fn ready(&self) -> bool;
    fn install(&self) -> Result<(), String>;
    fn run(&self, action: Action) -> Output;
    fn down_installed(&self) -> bool;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    /// Código que a tela traduz: user_cancelled, handshake_timeout, binary_missing ou wg_failed.
    pub error: String,
    pub detail: Option<String>,
}

impl Failure {
    pub fn json(&self) -> Value {
        match &self.detail {
            Some(d) => json!({ "error": self.error, "detail": d }),
            None => json!({ "error": self.error }),
        }
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match &self.detail {
            Some(d) => write!(f, "{} — {d}", self.error),
            None => f.write_str(&self.error),
        }
    }
}

fn classify(out: &str) -> &'static str {
    let s = out.to_lowercase();
    if s.contains("user cancel") || s.contains("(-128)") {
        "user_cancelled"
    } else if s.contains("handshake_timeout") {
        "handshake_timeout"
    } else if s.contains("command not found") || s.contains("no such file") {
        "binary_missing"
    } else {
        "wg_failed"
    }
}

/// Últimos `max` caracteres.
pub fn tail(s: &str, max: usize) -> &str {
    s.char_indices().rev().nth(max.saturating_sub(1)).map_or(s, |(i, _)| &s[i..])
}

pub fn run(p: &dyn Privileged, action: Action) -> Result<(), Failure> {
    if !p.ready() {
        // Helper desatualizado não pode impedir de restaurar a rede nem exigir senha para isso
        if action == Action::Down && p.down_installed() {
            return Ok(());
        }
        p.install().map_err(|e| match e.as_str() {
            "user_cancelled" => Failure { error: e, detail: None },
            _ => Failure { error: "wg_failed".into(), detail: Some(e) },
        })?;
    }
    let r = p.run(action);
    if r.ok() {
        return Ok(());
    }
    let out = r.all();
    let detail = tail(out.trim(), 500).to_string();
    Err(Failure { error: classify(&out).into(), detail: (!detail.is_empty()).then_some(detail) })
}

/// Formas como o `netstat -rn` escreve uma rede: sem os octetos zero do fim e sem o /len quando
/// ele é implícito ("162.159" = 162.159.0.0/16). A forma CIDR completa também é aceita.
pub fn netstat_forms(cidr: &str) -> [String; 2] {
    let (addr, len) = cidr.trim().split_once('/').unwrap();
    let mut octets: Vec<&str> = addr.split('.').collect();
    while octets.len() > 1 && octets.last() == Some(&"0") {
        octets.pop();
    }
    let short = octets.join(".");
    let implied = len == (octets.len() * 8).to_string();
    [if implied { short } else { format!("{short}/{len}") }, format!("{addr}/{len}")]
}

/// Algum range do Discord está roteado por um utun (colunas: Destination Gateway Flags Netif).
pub fn active_in_routes(netstat: &str) -> bool {
    let ours: Vec<String> = DISCORD_ALLOWED_IPS.split(',').flat_map(netstat_forms).collect();
    netstat.lines().any(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        f.len() > 3
            && ours.iter().any(|r| r == f[0])
            && f[3].strip_prefix("utun").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    })
}

pub fn parse_ping_ms(out: &str) -> Option<u32> {
    let c = Regex::new(r"time[=<]([\d.]+)\s*ms").unwrap().captures(out)?;
    Some((c[1].parse::<f64>().ok()?.round() as u32).max(1))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ExitInfo {
    pub ip: String,
    pub country: Option<String>,
}

pub fn parse_trace(body: &str) -> Option<ExitInfo> {
    let get = |key: &str| {
        body.lines().filter_map(|l| l.split_once('=')).find(|(k, _)| k.trim() == key).map(|(_, v)| v.trim().to_string())
    };
    let ip = get("ip").filter(|s| !s.is_empty())?;
    let country = get("loc").filter(|c| c.len() == 2 && c.bytes().all(|b| b.is_ascii_uppercase()));
    Some(ExitInfo { ip, country })
}

/// Falhas seguidas da sonda. Uma isolada (Wi-Fi piscando) não troca de servidor; três
/// seguidas (~45 s com sonda a cada 15 s) trocam.
#[derive(Default)]
pub struct Failures(u32);

impl Failures {
    pub fn reset(&mut self) {
        self.0 = 0;
    }
    /// Devolve true quando chegou a hora de trocar.
    pub fn record(&mut self, ok: bool) -> bool {
        self.0 = if ok { 0 } else { self.0 + 1 };
        let switch = self.0 >= 3;
        if switch {
            self.0 = 0;
        }
        switch
    }
}
