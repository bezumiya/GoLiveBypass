use crate::http::{NetError, Request, Response};
use crate::logger::*;
use crate::report::*;
use chrono::{Local, TimeZone};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::fs;
use std::path::Path;

fn at(d: u32, h: u32, m: u32, s: u32) -> String { stamp(Local.with_ymd_and_hms(2026, 10, d, h, m, s).unwrap()) }
fn log_in(dir: &Path) -> Logger { let l = Logger::default(); l.init(dir); l }

#[test]
fn formato_da_linha_no_arquivo() {
    let d = tempfile::tempdir().unwrap();
    let l = log_in(d.path());
    l.write_at(&at(28, 12, 0, 0), Level::Info, "tor", "tunel.verificado", &[("ms", "342".into()), ("porta", "9060".into())]);
    assert_eq!(fs::read_to_string(d.path().join("gui.log")).unwrap(), "[28/10/2026 - 12:00:00] [info][tor] tunel.verificado | ms=342 porta=9060\n");
}

#[test]
fn rajada_repetida_colapsa_com_a_hora_da_ultima() {
    let l = Logger::default();
    let w = |t: String| l.write_at(&t, Level::Error, "net", "socks.falha", &[("motivo", "handshake".into())]);
    l.write_at(&at(28, 12, 0, 0), Level::Info, "app", "antes", &[]);
    for s in 0..59 { w(at(28, 12, 0, s)); }
    assert_eq!(l.recent(), "[28/10/2026 - 12:00:00] [info][app] antes\n[28/10/2026 - 12:00:00] [error][net] socks.falha | motivo=handshake (x59, ate 12:00:58)");
    let l2 = Logger::default();
    l2.write_at(&at(28, 23, 59, 59), Level::Error, "net", "x", &[]);
    l2.write_at(&at(29, 0, 0, 1), Level::Error, "net", "x", &[]);
    assert_eq!(l2.recent(), "[28/10/2026 - 23:59:59] [error][net] x (x2, ate 29/10/2026 - 00:00:01)");
    assert_eq!(without_repeat(&l2.recent()), "[28/10/2026 - 23:59:59] [error][net] x");
    assert_eq!(without_repeat("a (x5)"), "a");
}

#[test]
fn memoria_e_arquivo_tem_teto_e_guardam_o_fim() {
    let d = tempfile::tempdir().unwrap();
    let l = log_in(d.path());
    for i in 0..1200 { l.info("app", &format!("linha-{i}-{}", "p".repeat(200)), &[]); }
    assert!(l.recent().len() <= 128 * 1024 && l.recent().contains("linha-1199"));
    for _ in 0..3 { l.info("app", &"é".repeat(512 * 1024), &[]); }
    assert!(fs::metadata(d.path().join("gui.log")).unwrap().len() < 2 * 1024 * 1024 + 2048);
}

#[test]
fn sem_pasta_segue_so_em_memoria() {
    let l = log_in(Path::new("/dev/null/impossivel"));
    l.info("app", "sobrevive", &[]);
    assert!(l.recent().contains("sobrevive"));
}

#[test]
fn redacao_igual_a_do_typescript() {
    assert_eq!(redact_patterns(include_str!("../../tests/golden/redact-in.txt")), include_str!("../../tests/golden/redact-out.txt"));
    assert_eq!(redact("senha s3nha TOKEN123", &["s3nha".into(), "TOKEN123".into(), "a".into()]), "senha <proxy-pessoal> <proxy-pessoal>");
}

#[test]
fn corte_guarda_o_fim_sem_partir_linha() {
    let lines: Vec<String> = (0..100).map(|i| format!("linha {i} {}", "ç".repeat(25))).collect();
    let cut = cut_from_end(&lines.join("\n"), 1024);
    assert!(cut.starts_with("[...] linha") && cut.ends_with(&lines[99]) && cut.len() <= 1030);
    assert_eq!(cut_from_end("curto", 1024), "curto");
}

#[test]
fn resumo_igual_ao_do_typescript() {
    assert_eq!(summary(include_str!("../../tests/golden/log-in.txt"), "19/11/2026 - 12:05:00"), include_str!("../../tests/golden/log-resumo.txt"));
}

#[test]
fn resumo_agrupa_avisos_e_falhas_da_tela() {
    let log = "[19/11/2026 - 12:00:00] [warn][proton] falha | erro=A\n[19/11/2026 - 12:01:00] [warn][proton] falha | erro=B\n[11:00:00] [warn][ui] erro.exibido | canal=activate mensagem=Falha (NETWORK: codigo=1).\n[11:00:09] [warn][ui] erro.exibido | canal=activate mensagem=Falha (NETWORK: codigo=1). (x2, ate 11:00:12)";
    let r = summary(log, "agora");
    assert!(r.contains("erro=B [2x no log]") && !r.contains("erro=A"));
    assert!(r.contains("  [11:00:09] activate: Falha (NETWORK: codigo=1). [3x]"));
    assert!(summary("[19/11/2026 - 12:00:00] [info][app] iniciado", "x").contains("(nenhuma operacao, aviso ou erro no log)"));
    let many: Vec<String> = (0..500).map(|i| format!("[19/11/2026 - 12:00:00] [warn][x{i}] evento.{i} | {}", "detalhé ".repeat(40))).collect();
    assert!(summary(&many.join("\n"), "x").len() <= 4 * 1024 + 32);
}

#[test]
fn acao_registrada_com_resultado_e_falha_da_tela() {
    let l = Logger::default();
    record(&l, "tunnel:activate", || Ok(json!({"error": "helper", "detail": "senha cancelada"}))).unwrap();
    record(&l, "proton:logout", || Ok(json!({"ok": true}))).unwrap();
    record(&l, "proton:fetch", || Ok(json!({"ok": false, "error": "app_outdated"}))).unwrap();
    record(&l, "config:import", || Ok(json!({"ok": false, "errors": ["Sem [Peer]."], "warnings": []}))).unwrap();
    assert_eq!(record(&l, "tunnel:restart", || Err("boom".into())), Err("boom".into()));
    let _ = record(&l, "tunnel:status", || Ok(json!({"ok": false, "error": "leitura"})));
    let log = l.recent();
    for s in [
        "fim de operacao serializada | operation=tunnel:activate resultado=erro",
        "erro.exibido | canal=tunnel:activate codigo=helper mensagem=senha cancelada",
        "operation=proton:logout resultado=ok", "codigo=app_outdated",
        "erro.exibido | canal=config:import mensagem=Sem [Peer].", "erro.exibido | canal=tunnel:restart mensagem=boom",
    ] { assert!(log.contains(s), "faltou {s}\n{log}"); }
    assert!(!log.contains("leitura"));
    assert!(summary(&log, "x").contains("tunnel:activate (helper): senha cancelada"));
}

#[test]
fn mensagem_de_erro_nao_leva_segredo_ao_log() {
    let l = Logger::default();
    let _ = record(&l, "proton:fetch", || Ok(json!({"ok": false, "error": "unknown", "detail": "password=abc123 PrivateKey=xyz"})));
    assert!(!l.recent().contains("abc123") && !l.recent().contains("xyz"), "{}", l.recent());
}

#[test]
fn falha_vira_aviso() {
    assert_eq!(level_of("Falha ao ativar: helper"), Level::Warn);
    assert_eq!(level_of("A rota X parou de responder; procurando outra…"), Level::Warn);
    assert_eq!(level_of("Rota trocada para BR#1"), Level::Info);
}

struct Api { sent: RefCell<Vec<(String, Option<String>)>>, block: Value, post: Result<(u16, Value), ()>, retry: Option<&'static str> }
impl Api {
    fn ok() -> Self { Api { sent: RefCell::default(), block: json!({"blocked": false}), post: Ok((201, json!({"issue_url": "https://gh/1", "issue_number": 1}))), retry: None } }
    fn send(&self, l: &Logger, dir: &Path, title: &str, logs: bool) -> Value {
        let ctx = Context { log: l, home: Path::new("/Users/fulano"), log_file: &dir.join("gui.log"), proton_user: Some("contaproton"), meta: json!({"versao": "1.0.0"}) };
        submit(title, "veja", logs, &ctx, &|r: &Request| {
            self.sent.borrow_mut().push((r.url.into(), r.body.map(String::from)));
            let (status, body) = if r.body.is_none() { (200, self.block.clone()) } else { self.post.clone().map_err(|_| NetError::Other("x".into()))? };
            Ok(Response { status, headers: self.retry.map(|v| ("Retry-After".to_string(), v.to_string())).into_iter().collect(), body: body.to_string() })
        })
    }
    fn body(&self) -> String { self.sent.borrow().last().unwrap().1.clone().unwrap() }
}

#[test]
fn relato_sai_redigido_e_com_o_resumo_no_topo() {
    let d = tempfile::tempdir().unwrap();
    let l = log_in(d.path());
    l.warn("tunnel", "ativacao falhou | home=/Users/fulano/Library conta=contaproton", &[]);
    let api = Api::ok();
    assert_eq!(api.send(&l, d.path(), "falhou para contaproton", true), json!({"ok": true, "issueUrl": "https://gh/1", "issueNumber": 1}));
    let v: Value = serde_json::from_str(&api.body()).unwrap();
    assert_eq!(v["meta"], json!({"versao": "1.0.0"}));
    assert!(v["log"].as_str().unwrap().starts_with("=== resumo ===") && api.body().contains("=== sessao macOS (ring buffer) ==="));
    assert!(!api.body().contains("contaproton") && !api.body().contains("fulano"));
}

#[test]
fn relato_sem_titulo_sem_logs_e_sem_repetir_a_sessao() {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("gui.log"), "[01/11/2026 - 10:00:00] [warn][app] sessao antiga\n").unwrap();
    let l = log_in(d.path());
    l.info("app", "sessao nova", &[]);
    let api = Api::ok();
    assert_eq!(api.send(&l, d.path(), "  ", true)["error"], "Informe um resumo do problema.");
    assert!(api.sent.borrow().is_empty());
    api.send(&l, d.path(), "x", false);
    assert!(!api.body().contains("\"log\""));
    api.send(&l, d.path(), "x", true);
    assert!(api.body().contains("=== gui.log (antes do ring buffer) ==="));
    assert_eq!(api.body().matches("sessao nova").count(), 1);
}

#[test]
fn bloqueio_e_falhas_do_servidor() {
    let d = tempfile::tempdir().unwrap();
    let l = Logger::default();
    let api = Api { block: json!({"blocked": true, "retry_after": 90}), ..Api::ok() };
    let r = api.send(&l, d.path(), "x", false);
    assert_eq!((&r["blocked"], &r["retryAfter"], api.sent.borrow().len()), (&json!(true), &json!(90), 1));
    let r = Api { block: Value::Null, post: Ok((429, Value::Null)), retry: Some("30"), ..Api::ok() }.send(&l, d.path(), "x", false);
    assert_eq!(r["retryAfter"], 30);
    let r = Api { post: Err(()), ..Api::ok() }.send(&l, d.path(), "x", false);
    assert_eq!(r, json!({"ok": false, "error": "Não consegui enviar o report. Verifique sua conexão."}));
    let r = Api { post: Ok((413, Value::Null)), ..Api::ok() }.send(&l, d.path(), "x", false);
    assert_eq!(r["error"], "Report grande demais. Tente sem os logs.");
}
