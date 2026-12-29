use crate::proc::run;
use std::time::{Duration, Instant};

const T: Duration = Duration::from_secs(5);

#[test]
fn saida_codigo_e_stdin() {
    let r = run("/bin/sh", &["-c", "cat; echo erro >&2; exit 3"], Some("olá"), T);
    assert_eq!((r.code, r.stdout.as_str(), r.stderr.trim()), (Some(3), "olá", "erro"));
}

#[test]
fn binario_ausente_resolve_com_erro() {
    let r = run("/nao/existe", &[], None, T);
    assert!(r.code.is_none() && !r.timed_out && r.stderr.contains("No such file"));
}

#[test]
fn mata_o_processo_que_passa_do_prazo() {
    let t = Instant::now();
    let r = run("/bin/sleep", &["5"], None, Duration::from_millis(150));
    assert!(r.timed_out && t.elapsed() < Duration::from_secs(2));
}

#[test]
fn processo_em_segundo_plano_que_herda_a_saida_nao_prende_a_chamada() {
    let t = Instant::now();
    let r = run("/bin/sh", &["-c", "sleep 8 & echo pronto"], None, T);
    assert_eq!((r.code, r.stdout.trim()), (Some(0), "pronto"));
    assert!(t.elapsed() < Duration::from_secs(4));
}

#[test]
fn saida_grande_nao_trava() {
    let r = run("/bin/sh", &["-c", "head -c 3000000 /dev/zero | tr '\\0' a"], None, T);
    assert_eq!(r.stdout.len(), 3_000_000);
}
