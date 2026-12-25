use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: usize = 240 * 1024;
const MAX_STATIC_LOG_BYTES: u64 = 1024 * 1024;

#[derive(Default)]
struct RingLogger {
    lines: VecDeque<String>,
    total_bytes: usize,
    file_path: Option<PathBuf>,
}

static LOGGER: OnceLock<Mutex<RingLogger>> = OnceLock::new();

fn ring() -> &'static Mutex<RingLogger> {
    LOGGER.get_or_init(|| Mutex::new(RingLogger::default()))
}

pub fn set_log_dir(data_dir: &Path) {
    let logs_dir = data_dir.join("logs");
    if fs::create_dir_all(&logs_dir).is_err() {
        return;
    }
    let path = logs_dir.join("golivebypass-sunbird.log");
    if let Ok(mut guard) = ring().lock() {
        guard.file_path = Some(path);
    }
}

fn append_static_line(path: &Path, line: &str) {
    if let Ok(meta) = fs::metadata(path) {
        if meta.len() >= MAX_STATIC_LOG_BYTES {
            let rotated = path.with_extension("log.1");
            let _ = fs::rename(path, rotated);
        }
    }
    #[cfg(unix)]
    let file_res = {
        use std::os::unix::fs::OpenOptionsExt;
        OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(path)
    };
    #[cfg(not(unix))]
    let file_res = OpenOptions::new().create(true).append(true).open(path);
    if let Ok(mut f) = file_res {
        let _ = writeln!(f, "{line}");
    }
}

pub fn redact_l1(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for line in input.split_inclusive('\n') {
        let lower = line.to_ascii_lowercase();
        if lower.contains("privatekey")
            || lower.contains("presharedkey")
            || lower.contains("password")
            || lower.contains("authorization")
            || lower.contains("accesstoken")
            || lower.contains("refreshtoken")
            || lower.contains("captchatoken")
            || lower.contains("sessionid")
            || lower.contains("bearer ")
            || lower.contains("cookie")
            || lower.contains("key is not the correct length or format")
        {
            out.push_str("[REDACTED_SENSITIVE_LINE]\n");
            continue;
        }
        out.push_str(line);
    }
    out
}

pub fn log_line(level: &str, category: &str, msg: &str) {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let entry = format!("[{ts}] [{level}] [{category}] {}", redact_l1(msg).trim_end());
    let len = entry.len() + 1;
    let file_path = if let Ok(mut guard) = ring().lock() {
        guard.total_bytes += len;
        guard.lines.push_back(entry.clone());
        while guard.total_bytes > MAX_LOG_BYTES {
            if let Some(old) = guard.lines.pop_front() {
                guard.total_bytes = guard.total_bytes.saturating_sub(old.len() + 1);
            } else {
                break;
            }
        }
        guard.file_path.clone()
    } else {
        None
    };
    if let Some(path) = file_path {
        append_static_line(&path, &entry);
    }
}

fn run_diag_cmd(bin: &str, args: &[&str]) -> String {
    match std::process::Command::new(bin).args(args).output() {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            let combined = if stdout.trim().is_empty() {
                stderr.trim().to_string()
            } else {
                stdout.trim().to_string()
            };
            if combined.is_empty() {
                format!("(exit {})", out.status.code().unwrap_or(-1))
            } else {
                combined
            }
        }
        Err(e) => format!("(indisponivel: {e})"),
    }
}

pub fn collect_network_diagnostics(data_dir: &Path) -> String {
    let mut sections = Vec::new();
    #[cfg(not(target_os = "windows"))]
    {
        sections.push(format!("-- ip netns list --\n{}", run_diag_cmd("ip", &["netns", "list"])));
        sections.push(format!("-- ip -br addr --\n{}", run_diag_cmd("ip", &["-br", "addr"])));
        sections.push(format!("-- ip route --\n{}", run_diag_cmd("ip", &["route"])));
        sections.push(format!("-- wg show --\n{}", run_diag_cmd("wg", &["show"])));
        if let Ok(resolv) = fs::read_to_string("/etc/resolv.conf") {
            sections.push(format!("-- /etc/resolv.conf --\n{}", resolv.trim()));
        }
        let netns_resolv = Path::new("/etc/netns/golivebypass-sunbird/resolv.conf");
        if let Ok(resolv) = fs::read_to_string(netns_resolv) {
            sections.push(format!("-- /etc/netns/golivebypass-sunbird/resolv.conf --\n{}", resolv.trim()));
        }
    }
    #[cfg(target_os = "windows")]
    {
        sections.push(format!("-- sc query wiresock-client-service --\n{}", run_diag_cmd("sc", &["query", "wiresock-client-service"])));
        sections.push(format!("-- sc query wiresock-pro-client-service --\n{}", run_diag_cmd("sc", &["query", "wiresock-pro-client-service"])));
        sections.push(format!("-- ipconfig --\n{}", run_diag_cmd("ipconfig", &["/all"])));
        sections.push(format!("-- route print -4 --\n{}", run_diag_cmd("route", &["print", "-4"])));
    }
    let active_conf = data_dir.join("sunbird-active.conf");
    if let Ok(conf_raw) = fs::read_to_string(&active_conf) {
        let safe_conf: Vec<&str> = conf_raw
            .lines()
            .filter(|l| {
                let low = l.trim_start().to_ascii_lowercase();
                low.starts_with('[')
                    || low.starts_with("address")
                    || low.starts_with("dns")
                    || low.starts_with("endpoint")
                    || low.starts_with("allowedips")
            })
            .collect();
        if !safe_conf.is_empty() {
            sections.push(format!("-- sunbird-active.conf (resumo) --\n{}", safe_conf.join("\n")));
        }
    }
    redact_l1(&sections.join("\n\n"))
}

pub fn snapshot_logs() -> String {
    let mut parts = Vec::new();
    let file_path = ring().lock().ok().and_then(|g| g.file_path.clone());
    if let Some(path) = file_path {
        if let Ok(content) = fs::read_to_string(&path) {
            let start = content.len().saturating_sub(MAX_LOG_BYTES / 2);
            let tail = content[start..].trim();
            if !tail.is_empty() {
                parts.push(format!("=== golivebypass-sunbird.log ===\n{}", redact_l1(tail)));
            }
        }
    } else if let Ok(guard) = ring().lock() {
        if !guard.lines.is_empty() {
            parts.push(guard.lines.iter().cloned().collect::<Vec<_>>().join("\n"));
        }
    }
    parts.join("\n\n")
}

pub fn snapshot_logs_with_network(data_dir: &Path) -> String {
    let mut parts = Vec::new();
    let hist = snapshot_logs();
    if !hist.trim().is_empty() {
        parts.push(hist);
    }
    let net = collect_network_diagnostics(data_dir);
    if !net.trim().is_empty() {
        parts.push(format!("=== Diagnostico de rede ===\n{net}"));
    }
    parts.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_wireguard_private_key_and_passwords() {
        let raw = "PrivateKey = secretkey123\npassword = hunter2\nok line";
        let redacted = redact_l1(raw);
        assert!(!redacted.contains("secretkey123"));
        assert!(!redacted.contains("hunter2"));
        assert!(redacted.contains("ok line"));
    }

    #[test]
    fn persists_redacted_logs_to_static_file() {
        let dir = std::env::temp_dir().join(format!("sunbird-log-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        set_log_dir(&dir);
        log_line("info", "test", "PrivateKey = topsecret\nhello static log");
        let log_file = dir.join("logs").join("golivebypass-sunbird.log");
        let content = fs::read_to_string(&log_file).unwrap();
        assert!(content.contains("[info] [test]"));
        assert!(content.contains("hello static log"));
        assert!(!content.contains("topsecret"));
        let _ = fs::remove_dir_all(&dir);
    }
}
