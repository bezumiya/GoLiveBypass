//! Rede pelo curl do macOS: usa os certificados do sistema e não pesa no app.
use crate::proc::run;
use std::path::Path;
use std::time::Duration;

const AGENT: &str = "User-Agent: GoLiveBypass-Updater";
/// Código do curl para prazo estourado.
const TIMED_OUT: i32 = 28;

pub struct Request<'a> {
    pub url: &'a str,
    pub headers: &'a [&'a str],
    /// Com corpo é POST de JSON; vai pelo stdin.
    pub body: Option<&'a str>,
    pub timeout: Duration,
}

pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

#[derive(Debug)]
pub enum NetError {
    Timeout,
    Other(String),
}

/// https para qualquer lugar; http só para o próprio Mac (feed de teste).
fn protocol(url: &str) -> Result<&'static str, String> {
    let local = ["http://127.0.0.1", "http://localhost"]
        .iter()
        .filter_map(|p| url.strip_prefix(p))
        .any(|rest| rest.starts_with([':', '/']) && !rest.contains('@'));
    if url.starts_with("https://") {
        Ok("=https")
    } else if local {
        Ok("=http")
    } else {
        Err(format!("URL não permitida: {url}"))
    }
}

pub fn send(r: &Request) -> Result<Response, NetError> {
    let proto = protocol(r.url).map_err(NetError::Other)?;
    let secs = r.timeout.as_secs_f64().to_string();
    let mut args = vec!["-q", "-sS", "-i", "--proto", proto, "--max-time", &secs, "-H", "Expect:"];
    for h in r.headers {
        args.extend(["-H", h]);
    }
    if r.body.is_some() {
        args.extend(["-H", "Content-Type: application/json", "--data-binary", "@-"]);
    }
    args.extend(["--", r.url]);
    let out = run("/usr/bin/curl", &args, r.body, r.timeout + Duration::from_secs(2));
    if out.timed_out || out.code == Some(TIMED_OUT) {
        return Err(NetError::Timeout);
    }
    if !out.ok() {
        return Err(NetError::Other(out.stderr.trim().into()));
    }
    parse(&out.stdout).ok_or_else(|| NetError::Other("resposta ilegível".into()))
}

fn parse(raw: &str) -> Option<Response> {
    let mut rest = raw;
    loop {
        let (head, body) = rest.split_once("\r\n\r\n")?;
        let mut lines = head.lines();
        let status: u16 = lines.next()?.split_whitespace().nth(1)?.parse().ok()?;
        // Proxy (CONNECT) e 1xx respondem um bloco antes do definitivo
        if body.starts_with("HTTP/") && (status < 200 || head.to_lowercase().contains("connection established")) {
            rest = body;
            continue;
        }
        let headers = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().into(), v.trim().into())).collect();
        return Some(Response { status, headers, body: body.into() });
    }
}

fn fetch(url: &str, extra: &[&str], limit: Duration) -> Result<String, String> {
    let proto = protocol(url)?;
    let mut args = vec![
        "-q", "-fsSL", "--proto", proto, "--proto-redir", "=https", "--max-redirs", "5", "--connect-timeout", "30",
        // Conexão parada por 30 s cai, mas um download lento e vivo continua
        "--speed-limit", "1", "--speed-time", "30", "-H", AGENT,
    ];
    args.extend(extra);
    args.extend(["--", url]);
    let out = run("/usr/bin/curl", &args, None, limit);
    if out.ok() {
        Ok(out.stdout)
    } else if out.timed_out {
        Err("timeout".into())
    } else {
        Err(out.stderr.trim().trim_start_matches("curl: ").into())
    }
}

pub fn get_text(url: &str) -> Result<String, String> {
    fetch(url, &["-H", "Accept: application/vnd.github+json, application/octet-stream"], Duration::from_secs(60))
}

pub fn download(url: &str, dest: &Path) -> Result<(), String> {
    fetch(url, &["-o", &dest.to_string_lossy()], Duration::from_secs(3600)).map(drop)
}

/// Corpo por IPv4, em conexão nova e sem proxy: mede por onde o Discord sai.
pub fn get_direct_v4(url: &str, timeout: Duration) -> Option<String> {
    let secs = timeout.as_secs().to_string();
    let args = ["-q", "-4", "-fsS", "--proto", "=https", "--noproxy", "*", "--max-time", &secs, "--", url];
    let out = run("/usr/bin/curl", &args, None, timeout + Duration::from_secs(2));
    out.ok().then_some(out.stdout)
}
