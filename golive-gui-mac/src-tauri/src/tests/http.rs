use crate::http::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread::JoinHandle;
use std::time::Duration;

/// Servidor de uma resposta só; devolve o pedido recebido.
fn serve(answer: &'static str) -> (String, JoinHandle<String>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/x", l.local_addr().unwrap());
    (url, std::thread::spawn(move || {
        let (s, _) = l.accept().unwrap();
        let mut r = BufReader::new(s);
        let (mut req, mut len) = (String::new(), 0);
        loop {
            let mut line = String::new();
            r.read_line(&mut line).unwrap();
            if let Some(v) = line.to_lowercase().strip_prefix("content-length:") { len = v.trim().parse().unwrap(); }
            req += &line;
            if line.trim().is_empty() { break; }
        }
        let mut body = vec![0; len];
        r.read_exact(&mut body).unwrap();
        r.get_mut().write_all(answer.as_bytes()).unwrap();
        req + &String::from_utf8(body).unwrap()
    }))
}

#[test]
fn post_com_corpo_status_cabecalho_e_resposta() {
    let (url, h) = serve("HTTP/1.1 429 Too Many\r\nRetry-After: 30\r\nContent-Length: 2\r\n\r\noi");
    let r = send(&Request { url: &url, headers: &["Authorization: Bearer t"], body: Some("{\"a\":\"ç\"}"), timeout: Duration::from_secs(5) }).unwrap();
    assert_eq!((r.status, r.header("retry-after"), r.body.as_str()), (429, Some("30"), "oi"));
    let req = h.join().unwrap();
    assert!(req.starts_with("POST /x") && req.contains("Authorization: Bearer t") && req.ends_with("{\"a\":\"ç\"}"));
}

#[test]
fn baixa_arquivo_e_recusa_erro_http() {
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("f");
    let (url, _h) = serve("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\ndados");
    download(&url, &f).unwrap();
    assert_eq!(std::fs::read(&f).unwrap(), b"dados");
    let (url, _h) = serve("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
    assert!(download(&url, &f).unwrap_err().contains("404"));
}

#[test]
fn http_so_para_localhost() {
    assert!(get_text("http://example.com/").unwrap_err().contains("não permitida"));
    assert!(get_text("file:///etc/passwd").unwrap_err().contains("não permitida"));
    assert!(get_text("http://127.0.0.1.evil.com/").unwrap_err().contains("não permitida"));
}

#[test]
fn sem_servidor_e_falha_de_rede() {
    let r = send(&Request { url: "http://127.0.0.1:1/", headers: &[], body: None, timeout: Duration::from_secs(2) });
    assert!(matches!(r, Err(NetError::Other(_))));
}
