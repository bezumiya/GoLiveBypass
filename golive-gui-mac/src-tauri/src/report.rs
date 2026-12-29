//! Relato de bug: mesmo formato, mesma API e mesmas garantias de privacidade da GUI Windows/Linux.
//!   1. padrões (credenciais em URL, cabeçalhos, tokens, e-mail, pasta do usuário)
//!   2. ocorrências literais da pasta do usuário e da conta Proton
//!   3. se algum segredo conhecido sobrar, nada sai do Mac
use crate::http::{NetError, Request, Response};
use crate::logger::{stamp, without_repeat, Level, Logger};
use chrono::Local;
use regex::{Captures, Regex};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

const API: &str = "https://bugs.golivebypass.dev/bugs/v1/reports";
const BLOCK_STATUS: &str = "https://bugs.golivebypass.dev/bugs/v1/block-status";
// Compartilhado com a GUI e extraível por design: só cria issue num repo público, com limite por IP.
const TOKEN: &str = "c3d0bff691ecc3ddc6f6ca10037b9ac967c62547e681d3749204e50800504511";

const LOG_TAIL: usize = 96 * 1024;
// O GitHub recusa corpo acima de 64 KB e a API corta o log no meio: ele já sai dentro do limite
const LOG_ISSUE_MAX: usize = 52 * 1024;
const LOG_PREVIOUS_MAX: usize = 8 * 1024;
const SUMMARY_SOURCE: usize = 512 * 1024;
const SUMMARY_MAX: usize = 4 * 1024;

fn re(s: &str) -> Regex {
    Regex::new(s).unwrap()
}
fn clip(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.into(),
    }
}

// ─── Redação ─────────────────────────────────────────────────────────────────

pub fn redact_patterns(text: &str) -> String {
    let steps = [
        (r"([A-Za-z0-9_][A-Za-z0-9_+.-]*://)([^\s/:@]+):([^\s/@]+)@", "${1}${2}:***@"),
        (r"(?im)^((?:proxy-)?authorization\s*:\s*).+$", "${1}***"),
        (r"(?-u:\b)(mfa\.[A-Za-z0-9_-]{20,}|[MN][A-Za-z0-9_-]{23}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,40})(?-u:\b)", "***"),
        (r"(https://gateway[^?\s]+)\?\S*", "${1}?<params>"),
        (r"(?i)(?-u:\b)[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?-u:\b)", "<email>"),
        (r"(/(?:home|var/home|Users)/)[^/\s]+", "${1}<usuario>"),
        (r"(?i)([A-Z]:\\Users\\)[^\\\s]+", "${1}<usuario>"),
    ];
    let out = steps.iter().fold(text.to_string(), |t, (r, to)| re(r).replace_all(&t, *to).into_owned());
    // "another user: Not authorized" é a frase fixa do pkexec, não um nome
    re(r"(?i)(another\s)?(?-u:\b)(nome|name|usu[aá]rio|username|user)\s*([:=])(\s*)([^\s,;]+)")
        .replace_all(&out, |c: &Captures| match c.get(1) {
            Some(prefix) => format!("{}{}{}{}{}", prefix.as_str(), &c[2], &c[3], &c[4], redact_patterns(&c[5])),
            None => format!("{}{}<usuario>", &c[2], &c[3]),
        })
        .into_owned()
}

pub fn redact(text: &str, secrets: &[String]) -> String {
    secrets.iter().filter(|s| s.len() >= 3).fold(redact_patterns(text), |t, s| t.replace(s.as_str(), "<proxy-pessoal>"))
}

/// Senhas e chaves em mensagens que vão para o log.
pub fn redact_value(text: &str) -> String {
    re(r"(?i)((?:password|senha|token|secret|privatekey|private_key|session|credential|auth)\s*[=:]\s*)[^\s,;]+")
        .replace_all(text, "${1}[redacted]")
        .into_owned()
}

/// Corta preservando o fim (o recente importa mais) sem partir uma linha.
pub fn cut_from_end(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.into();
    }
    let tail = String::from_utf8_lossy(&text.as_bytes()[text.len() - max..]).into_owned();
    format!("[...] {}", tail.split_once('\n').map_or(tail.as_str(), |(_, t)| t))
}

// ─── Resumo que abre o relato ────────────────────────────────────────────────

struct Line<'a> {
    text: &'a str,
    stamp: &'a str,
    info: bool,
    cat: &'a str,
    event: String,
    /// "k=v k=v", sem o sufixo de repetição.
    data: String,
    count: usize,
}

fn parse_line(text: &str) -> Option<Line<'_>> {
    // O gui.log de versões antigas tem só "[HH:MM:SS]"
    let format = re(r"^\[((?:\d{2}/\d{2}/\d{4} - )?\d{2}:\d{2}:\d{2})\] \[(info|warn|error)\]\[([^\]]+)\] (.*)$");
    let c = format.captures(text)?;
    let msg = c.get(4)?.as_str();
    let bare = without_repeat(msg);
    let (event, data) = bare.split_once(" | ").unwrap_or((&bare, ""));
    let count = re(r" \(x(\d+)(?:, ate [^)]*)?\)$").captures(msg).and_then(|m| m[1].parse().ok()).unwrap_or(1);
    Some(Line {
        text,
        stamp: c.get(1)?.as_str(),
        info: &c[2] == "info",
        cat: c.get(3)?.as_str(),
        event: event.trim().into(),
        data: data.into(),
        count,
    })
}

fn field<'a>(data: &'a str, key: &str) -> Option<&'a str> {
    data.split(' ').find_map(|p| p.strip_prefix(key)?.strip_prefix('=')).filter(|v| !v.is_empty())
}

/// Junta por chave mantendo a linha mais recente, com a contagem; a ordem é a da última aparição.
fn group<'a, 'l>(lines: impl Iterator<Item = &'a Line<'l>>, key: impl Fn(&Line) -> String, max: usize) -> Vec<(&'a Line<'l>, usize)>
where
    'l: 'a,
{
    let mut found: Vec<(String, &Line, usize)> = vec![];
    for l in lines {
        let k = key(l);
        let before = found.iter().position(|f| f.0 == k).map_or(0, |i| found.remove(i).2);
        found.push((k, l, before + l.count));
    }
    let skip = found.len().saturating_sub(max);
    found.into_iter().skip(skip).map(|(_, l, n)| (l, n)).collect()
}

fn last_n<T>(v: Vec<T>, n: usize) -> impl Iterator<Item = T> {
    let skip = v.len().saturating_sub(n);
    v.into_iter().skip(skip)
}

pub fn summary(text: &str, now: &str) -> String {
    let lines: Vec<Line> = text.lines().filter_map(parse_line).collect();
    let mut out = vec!["=== resumo ===".to_string(), format!("relato enviado em {now}")];

    let mut ops = vec![];
    let mut pending: Option<&Line> = None;
    for l in &lines {
        let op = field(&l.data, "operation").unwrap_or("?");
        if l.event == "inicio de operacao serializada" {
            pending = Some(l);
        } else if l.event == "fim de operacao serializada" {
            pending = pending.filter(|p| field(&p.data, "operation") != Some(op));
            let result = field(&l.data, "resultado").map(|r| format!(" {r}")).unwrap_or_default();
            let took = field(&l.data, "duracao_ms").and_then(|d| d.parse::<f64>().ok());
            let took = took.map(|ms| format!(" em {}s", (ms / 100.).round() / 10.)).unwrap_or_default();
            ops.push(format!("  [{}] {op}{result}{took}", l.stamp));
        }
    }
    if let Some(p) = pending {
        ops.push(format!("  [{}] {} em andamento", p.stamp, field(&p.data, "operation").unwrap_or("?")));
    }
    if !ops.is_empty() {
        out.push("operacoes:".into());
        out.extend(last_n(ops, 8));
    }

    let activation: Vec<&Line> = last_n(lines.iter().filter(|l| l.event.starts_with("ativacao ")).collect(), 4).collect();
    if !activation.is_empty() {
        out.push("ativacao:".into());
        out.extend(activation.iter().map(|l| format!("  {}", clip(l.text, 240))));
    }

    if let Some(l) = lines.iter().rev().find(|l| l.event.starts_with("servidor ótimo selecionado")) {
        let ping = field(&l.data, "ping").map(|p| format!(" (ping {p}ms)")).unwrap_or_default();
        out.push(format!("servidor escolhido: {}{ping} em {}", field(&l.data, "server").unwrap_or("?"), l.stamp));
    }

    // A mesma falha repetida (a pessoa tentou de novo) vira uma linha só, com a contagem
    let on_screen = |l: &&Line| l.event == "erro.exibido";
    let shown = group(lines.iter().filter(on_screen), |l| l.data.clone(), 5);
    if !shown.is_empty() {
        out.push("erros mostrados na tela:".into());
        for (l, n) in shown {
            // mensagem= é o último campo e pode conter "codigo=1" no texto
            let (before, msg) = l.data.split_once("mensagem=").unwrap_or((&l.data, &l.data));
            let code = field(before, "codigo").map(|c| format!(" ({c})")).unwrap_or_default();
            let times = if n > 1 { format!(" [{n}x]") } else { String::new() };
            let text = format!("[{}] {}{code}: {msg}", l.stamp, field(before, "canal").unwrap_or("?"));
            out.push(format!("  {}{times}", clip(&text, 460)));
        }
    }

    let rest = lines.iter().filter(|l| !l.info && !on_screen(l) && !activation.iter().any(|a| a.text == l.text));
    let warnings = group(rest, |l| format!("{}|{}", l.cat, l.event), 8);
    if !warnings.is_empty() {
        out.push("avisos e erros (ultimo de cada tipo):".into());
        for (l, n) in warnings {
            let times = if n > 1 { format!(" [{n}x no log]") } else { String::new() };
            out.push(format!("  {}{times}", clip(l.text, 240)));
        }
    }
    if out.len() == 2 {
        out.push("(nenhuma operacao, aviso ou erro no log)".into());
    }
    let text = out.join("\n");
    if text.len() <= SUMMARY_MAX {
        return text;
    }
    let end = text.as_bytes()[..SUMMARY_MAX].iter().rposition(|b| *b == b'\n').unwrap_or(0);
    format!("{}\n[resumo cortado]", &text[..end])
}

// ─── Registro das ações da janela ────────────────────────────────────────────

/// A pessoa clicou. Leituras ficam fora: devolvem "sem sessão" e afins como resultado normal.
const ACTIONS: [&str; 12] = [
    "config:import", "tunnel:activate", "tunnel:deactivate", "tunnel:restart", "tunnel:restoreNetwork",
    "proton:fetch", "proton:logout", "vencord:retry", "vencord:setOptIn", "app:downloadUpdate", "phone:generate",
    "phone:save",
];

/// Código e mensagem do que a tela mostrou; None quando não houve falha.
fn screen_failure(v: &Value) -> Option<(Option<&str>, String)> {
    if let Some(list) = v["errors"].as_array().filter(|_| v["ok"] == false) {
        return Some((None, list.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")));
    }
    let code = v["error"].as_str().filter(|_| v["ok"] != true)?;
    Some((Some(code), v["detail"].as_str().unwrap_or(code).into()))
}

pub fn record(log: &Logger, channel: &str, f: impl FnOnce() -> Result<Value, String>) -> Result<Value, String> {
    if !ACTIONS.contains(&channel) {
        return f();
    }
    log.info("app", "inicio de operacao serializada", &[("operation", channel.into())]);
    let start = Instant::now();
    let r = f();
    let failure = match &r {
        Ok(v) => screen_failure(v),
        Err(e) => Some((None, e.clone())),
    };
    if let Some((code, msg)) = &failure {
        let mut data = vec![("canal", channel.to_string())];
        data.extend(code.map(|c| ("codigo", c.to_string())));
        let one_line = msg.split_whitespace().collect::<Vec<_>>().join(" ");
        data.push(("mensagem", redact_value(&clip(&one_line, 400))));
        log.warn("ui", "erro.exibido", &data);
    }
    let result = if failure.is_some() { "erro" } else { "ok" };
    let ms = start.elapsed().as_millis().to_string();
    log.info("app", "fim de operacao serializada", &[("operation", channel.into()), ("resultado", result.into()), ("duracao_ms", ms)]);
    r
}

/// Mensagens do painel de log: falha vira aviso para o resumo pegar.
pub fn level_of(msg: &str) -> Level {
    if re(r"(?i)(?-u:\b)(falh|não deu|erro|parou de responder|não responde|ainda não)").is_match(msg) { Level::Warn } else { Level::Info }
}

// ─── Envio ───────────────────────────────────────────────────────────────────

pub struct Context<'a> {
    pub log: &'a Logger,
    pub home: &'a Path,
    pub log_file: &'a Path,
    /// Só para a redação local; nunca entra no relato.
    pub proton_user: Option<&'a str>,
    pub meta: Value,
}

fn build_log(ctx: &Context) -> String {
    let recent = ctx.log.recent();
    let file = fs::read(ctx.log_file).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let tail = |max| cut_from_end(&file, max).trim_start_matches("[...] ").to_string();
    let source = if file.is_empty() { recent.clone() } else { tail(SUMMARY_SOURCE) };
    let mut rest = vec![summary(&source, &stamp(Local::now()))];
    // Do gui.log só interessa o que veio antes da primeira linha em memória
    let tail = tail(LOG_TAIL);
    let first = recent.lines().next().map(without_repeat);
    let before = first.and_then(|f| tail.find(&f)).map_or(tail.as_str(), |i| &tail[..i]);
    let title = "=== sessao macOS (ring buffer) ===";
    if !before.trim().is_empty() {
        rest.push("=== gui.log (antes do ring buffer) ===".into());
        rest.push(cut_from_end(before.trim_end(), LOG_PREVIOUS_MAX));
    }
    let used: usize = rest.iter().map(|r| r.len() + 1).sum::<usize>() + title.len() + 2;
    let quota = LOG_ISSUE_MAX.saturating_sub(used).max(8 * 1024);
    rest.insert(1, title.into());
    rest.insert(2, cut_from_end(&recent, quota));
    rest.join("\n")
}

type Send<'a> = &'a dyn Fn(&Request) -> Result<Response, NetError>;

pub fn submit(title: &str, description: &str, include_logs: bool, ctx: &Context, send: Send) -> Value {
    let fail = |e: String| json!({ "ok": false, "error": e });
    if title.trim().is_empty() {
        return fail("Informe um resumo do problema.".into());
    }
    let name = ctx.home.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut secrets = vec![ctx.home.to_string_lossy().into_owned(), name, ctx.proton_user.unwrap_or("").trim().into(), TOKEN.into()];
    secrets.retain(|s| s.len() >= 3);
    let mut body = json!({
        "title": redact(title.trim(), &secrets),
        "description": redact(description, &secrets),
        "meta": ctx.meta,
    });
    if include_logs {
        body["log"] = redact(&build_log(ctx), &secrets).into();
    }
    // O meta fica fora: é do app, e um usuário chamado "mac" bloquearia todo relato por causa de "macos"
    let leaks = |k: &str| body[k].as_str().is_some_and(|t| secrets.iter().any(|s| t.contains(s.as_str())));
    if ["title", "description", "log"].into_iter().any(leaks) {
        ctx.log.warn("report", "envio bloqueado: segredo remanescente no payload", &[]);
        return fail("Envio bloqueado por segurança: um dado sensível apareceu no relato. O report NÃO foi enviado.".into());
    }

    let blocked = |secs: u64| {
        ctx.log.warn("report", "bloqueado por excesso de envios", &[("retry_after", secs.to_string())]);
        let error = format!("Você está bloqueado por enviar reports em excesso. Tente de novo em {secs}s.");
        json!({ "ok": false, "blocked": true, "retryAfter": secs, "error": error })
    };
    let auth = format!("Authorization: Bearer {TOKEN}");
    let headers = [auth.as_str()];
    let req = |url, body, secs| Request { url, headers: &headers, body, timeout: Duration::from_secs(secs) };
    // Falha na consulta = não bloqueado; o POST dá o veredito
    if let Ok(r) = send(&req(BLOCK_STATUS, None, 5)) {
        let v: Value = serde_json::from_str(&r.body).unwrap_or(Value::Null);
        if r.status == 200 && v["blocked"] == true {
            return blocked(v["retry_after"].as_f64().map_or(1, |s| s.round() as u64).max(1));
        }
    }
    let body = body.to_string();
    match send(&req(API, Some(&body), 15)) {
        Ok(r) => match r.status {
            201 => {
                let v: Value = serde_json::from_str(&r.body).unwrap_or(Value::Null);
                ctx.log.info("report", "enviado", &[("issue", v["issue_number"].to_string())]);
                json!({ "ok": true, "issueUrl": v["issue_url"], "issueNumber": v["issue_number"] })
            }
            429 => blocked(r.header("Retry-After").and_then(|s| s.parse().ok()).filter(|s| *s > 0).unwrap_or(60)),
            401 => fail("Autenticação recusada pelo servidor.".into()),
            413 => fail("Report grande demais. Tente sem os logs.".into()),
            s => {
                ctx.log.warn("report", "servidor recusou", &[("status", s.to_string())]);
                fail(format!("O servidor recusou o report (HTTP {s})."))
            }
        },
        Err(NetError::Timeout) => fail("Sem resposta do servidor (rede/timeout). Verifique sua conexão.".into()),
        Err(NetError::Other(e)) => {
            ctx.log.warn("report", "falha de rede no envio", &[("erro", e)]);
            fail("Não consegui enviar o report. Verifique sua conexão.".into())
        }
    }
}
