//! Log em arquivo rotacionado e em memória, no formato da GUI Windows/Linux:
//!   [DD/MM/AAAA - HH:MM:SS] [nivel][categoria] mensagem | chave=valor
//! Nunca derruba o app por falha de escrita.
use chrono::{DateTime, Local};
use regex::Regex;
use std::collections::VecDeque;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const FILE_MAX: u64 = 2 * 1024 * 1024;
const RING_MAX: usize = 1000;
const RECENT_MAX: usize = 128 * 1024;
const STAMP_LEN: usize = 21;
const DATE_LEN: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Info,
    Warn,
    Error,
}

struct Entry {
    line: String,
    /// Repetições seguidas viram uma linha só.
    count: usize,
    last: String,
}

#[derive(Default)]
struct State {
    file: Option<PathBuf>,
    ring: VecDeque<Entry>,
}

#[derive(Default)]
pub struct Logger(Mutex<State>);

pub fn stamp(t: DateTime<Local>) -> String {
    t.format("%d/%m/%Y - %H:%M:%S").to_string()
}

impl Logger {
    pub fn init(&self, dir: &Path) {
        if fs::create_dir_all(dir).is_ok() {
            self.0.lock().unwrap().file = Some(dir.join("gui.log"));
        }
    }

    pub fn info(&self, cat: &str, msg: &str, data: &[(&str, String)]) {
        self.write_at(&stamp(Local::now()), Level::Info, cat, msg, data);
    }
    pub fn warn(&self, cat: &str, msg: &str, data: &[(&str, String)]) {
        self.write_at(&stamp(Local::now()), Level::Warn, cat, msg, data);
    }

    pub fn write_at(&self, stamp: &str, level: Level, cat: &str, msg: &str, data: &[(&str, String)]) {
        let level = match level {
            Level::Info => "info",
            Level::Warn => "warn",
            Level::Error => "error",
        };
        let mut line = format!("[{stamp}] [{level}][{cat}] {msg}");
        for (i, (k, v)) in data.iter().enumerate() {
            line += &format!("{}{k}={v}", if i == 0 { " | " } else { " " });
        }
        let mut st = self.0.lock().unwrap();
        if let Some(f) = &st.file {
            let _ = append(f, &line);
        }
        let body = |l: &str| l[STAMP_LEN + 2..].to_string();
        if let Some(e) = st.ring.back_mut().filter(|e| body(&e.line) == body(&line)) {
            e.count += 1;
            e.last = stamp.into();
            return;
        }
        st.ring.push_back(Entry { line, count: 1, last: stamp.into() });
        if st.ring.len() > RING_MAX {
            st.ring.pop_front();
        }
    }

    /// Linhas em memória, da mais antiga à mais recente, cortando pelo começo se passar do teto.
    pub fn recent(&self) -> String {
        let st = self.0.lock().unwrap();
        let mut lines = vec![];
        let mut size = 0;
        for e in st.ring.iter().rev() {
            let start = &e.line[1..=STAMP_LEN];
            let until = if e.last == start {
                String::new()
            } else if e.last[..DATE_LEN] == start[..DATE_LEN] {
                format!(", ate {}", &e.last[DATE_LEN + 3..])
            } else {
                format!(", ate {}", e.last)
            };
            let text = if e.count > 1 { format!("{} (x{}{until})", e.line, e.count) } else { e.line.clone() };
            size += text.len() + 1;
            if size > RECENT_MAX {
                break;
            }
            lines.push(text);
        }
        lines.reverse();
        lines.join("\n")
    }
}

fn append(file: &Path, line: &str) -> std::io::Result<()> {
    if fs::metadata(file).is_ok_and(|m| m.len() + line.len() as u64 >= FILE_MAX) {
        let old = fs::read(file)?;
        fs::write(file, String::from_utf8_lossy(&old[old.len() - old.len().min(FILE_MAX as usize / 2)..]).as_bytes())?;
    }
    writeln!(fs::OpenOptions::new().create(true).append(true).open(file)?, "{line}")
}

/// Linha do recent() como foi gravada no arquivo (sem o sufixo de repetição).
pub fn without_repeat(line: &str) -> String {
    Regex::new(r" \(x\d+(?:, ate (?:\d{2}/\d{2}/\d{4} - )?\d{2}:\d{2}:\d{2})?\)$").unwrap().replace(line, "").into()
}
