//! Execução de comandos do sistema com prazo.
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Default, Clone)]
pub struct Output {
    /// None quando o processo não iniciou, foi morto ou passou do prazo.
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

impl Output {
    pub fn ok(&self) -> bool {
        self.code == Some(0)
    }
    pub fn all(&self) -> String {
        format!("{}{}", self.stdout, self.stderr)
    }
}

pub const DEFAULT: Duration = Duration::from_secs(90);

type Buffer = Arc<Mutex<Vec<u8>>>;

fn collect(mut from: impl Read + Send + 'static, done: mpsc::Sender<()>) -> Buffer {
    let buf = Buffer::default();
    let sink = buf.clone();
    thread::spawn(move || {
        let mut chunk = [0u8; 16 * 1024];
        while let Ok(n) = from.read(&mut chunk) {
            if n == 0 {
                break;
            }
            sink.lock().unwrap().extend_from_slice(&chunk[..n]);
        }
        let _ = done.send(());
    });
    buf
}

pub fn run(cmd: &str, args: &[&str], stdin: Option<&str>, timeout: Duration) -> Output {
    let spawned = Command::new(cmd)
        .args(args)
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();
    let mut child = match spawned {
        Ok(c) => c,
        Err(e) => return Output { stderr: format!("{cmd}: {e}"), ..Default::default() },
    };
    if let (Some(text), Some(mut pipe)) = (stdin.map(str::to_owned), child.stdin.take()) {
        thread::spawn(move || {
            let _ = pipe.write_all(text.as_bytes());
        });
    }
    let (tx, rx) = mpsc::channel();
    let out = collect(child.stdout.take().unwrap(), tx.clone());
    let err = collect(child.stderr.take().unwrap(), tx);

    let until = Instant::now() + timeout;
    let mut pause = Duration::from_millis(2);
    let (code, timed_out) = loop {
        match child.try_wait() {
            Ok(Some(status)) => break (status.code(), false),
            Ok(None) if Instant::now() < until => {
                thread::sleep(pause);
                pause = (pause * 2).min(Duration::from_millis(50));
            }
            _ => {
                // O sudo roda como root e ignora o nosso kill: recolher aqui prenderia a chamada
                let _ = child.kill();
                thread::spawn(move || child.wait());
                break (None, true);
            }
        }
    };
    // Um neto em segundo plano (wireguard-go) pode herdar a saída: não espera por ele para sempre
    let drained = Instant::now() + Duration::from_secs(1);
    for _ in 0..2 {
        let _ = rx.recv_timeout(drained.saturating_duration_since(Instant::now()));
    }
    let text = |b: Buffer| String::from_utf8_lossy(&b.lock().unwrap()).into_owned();
    Output { code, stdout: text(out), stderr: text(err), timed_out }
}
