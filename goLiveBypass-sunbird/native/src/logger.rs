use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};

const MAX_LOG_BYTES: usize = 240 * 1024;

#[derive(Default)]
struct RingLogger {
    lines: VecDeque<String>,
    total_bytes: usize,
}

static LOGGER: OnceLock<Mutex<RingLogger>> = OnceLock::new();

fn ring() -> &'static Mutex<RingLogger> {
    LOGGER.get_or_init(|| Mutex::new(RingLogger::default()))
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
        {
            out.push_str("[REDACTED_SENSITIVE_LINE]\n");
            continue;
        }
        out.push_str(line);
    }
    out
}

pub fn log_line(level: &str, category: &str, msg: &str) {
    let entry = format!("[{level}] [{category}] {}", redact_l1(msg).trim_end());
    let len = entry.len() + 1;
    if let Ok(mut guard) = ring().lock() {
        guard.total_bytes += len;
        guard.lines.push_back(entry);
        while guard.total_bytes > MAX_LOG_BYTES {
            if let Some(old) = guard.lines.pop_front() {
                guard.total_bytes = guard.total_bytes.saturating_sub(old.len() + 1);
            } else {
                break;
            }
        }
    }
}

pub fn snapshot_logs() -> String {
    if let Ok(guard) = ring().lock() {
        guard.lines.iter().cloned().collect::<Vec<_>>().join("\n")
    } else {
        String::new()
    }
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
}
