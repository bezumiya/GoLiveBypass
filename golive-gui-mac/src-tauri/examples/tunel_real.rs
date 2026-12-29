//! Teste manual: sobe e derruba o túnel de verdade com o helper já instalado, sem senha e sem
//! mexer no Discord. Uso: cargo run --example tunel_real
use golivebypass_mac::helper::{has_v6_rejects, Helper};
use golivebypass_mac::http::get_direct_v4;
use golivebypass_mac::proc::{run, DEFAULT};
use golivebypass_mac::tunnel::{self, active_in_routes, parse_ping_ms, parse_trace, Action, Privileged};
use std::time::{Duration, Instant};

fn state(when: &str) {
    let net = |f| run("/usr/sbin/netstat", &["-rn", "-f", f], None, DEFAULT).stdout;
    let exit = get_direct_v4("https://www.cloudflare.com/cdn-cgi/trace", Duration::from_secs(8)).and_then(|b| parse_trace(&b));
    let ping = parse_ping_ms(&run("/sbin/ping", &["-c", "1", "-t", "3", "gateway.discord.gg"], None, DEFAULT).stdout);
    let country = exit.and_then(|e| e.country);
    println!("{when}: túnel={} ipv6_rejeitado={} país={country:?} ping={ping:?}", active_in_routes(&net("inet")), has_v6_rejects(&net("inet6")));
}

fn main() {
    let helper = Helper {
        bin_dir: "/Library/PrivilegedHelperTools/GoLiveBypass/bin".into(),
        user: std::env::var("USER").unwrap(),
    };
    if !helper.ready() {
        println!("o helper instalado não é desta versão; teste cancelado para não pedir senha");
        return;
    }
    state("antes");
    for action in [Action::Up, Action::Down] {
        let t = Instant::now();
        let r = tunnel::run(&helper, action);
        println!("{} -> {r:?} em {:.1}s", action.arg(), t.elapsed().as_secs_f32());
        state(action.arg());
    }
}
