//! Conf do celular: gerada com a sessão Proton salva, sem tocar na do Mac.
use crate::config::{self, has_key, normalize, parse, render, write_private, DISCORD_ALLOWED_IPS, DISCORD_REJECT_V6};
use crate::paths;
use crate::proton::{lowest_ping, FetchOpts, FetchResult, Mode};
use base64::Engine;
use chrono::{SecondsFormat, Utc};
use qrcode::{Color, EcLevel, QrCode};
use serde_json::{json, Value};
use std::fmt::Write;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const DEVICE_NAME: &str = "GoLiveBypass-Celular";
const TTL: Duration = Duration::from_secs(300);
const PROBE_ATTEMPTS: usize = 3;

/// Uma conf para iPhone e Android: split por IP como no Mac, com o IPv6 da Cloudflare num
/// buraco negro para o Discord cair no IPv4 tunelado. Sem DNS: o celular mantém o dele.
pub fn build_conf(raw: &str) -> Option<String> {
    let c = parse(raw);
    let (iface, peer) = (normalize(&c.interface), normalize(&c.peer));
    let complete = ["PrivateKey", "Address"].iter().all(|k| has_key(&iface, k))
        && ["PublicKey", "Endpoint"].iter().all(|k| has_key(&peer, k));
    complete.then(|| render(iface, peer, &format!("{DISCORD_ALLOWED_IPS}, {}", DISCORD_REJECT_V6.join(", "))))
}

/// QR gerado no próprio processo: a conf nunca sai do Mac por rede.
pub fn qr_data_url(conf: &str) -> Result<String, String> {
    const MARGIN: usize = 4;
    let qr = QrCode::with_error_correction_level(conf, EcLevel::M).map_err(|_| "qr_too_large")?;
    let (w, size) = (qr.width(), qr.width() + 2 * MARGIN);
    let mut path = String::new();
    for (i, _) in qr.to_colors().iter().enumerate().filter(|(_, c)| **c == Color::Dark) {
        let _ = write!(path, "M{},{}h1v1h-1z", i % w + MARGIN, i / w + MARGIN);
    }
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges"><path fill="white" d="M0,0h{size}v{size}h-{size}z"/><path fill="black" d="{path}"/></svg>"#
    );
    Ok(format!("data:image/svg+xml;base64,{}", base64::engine::general_purpose::STANDARD.encode(svg)))
}

/// O arquivo com a chave privada iria para o iCloud? `docs_synced`: "Mesa e Documentos" ligado.
pub fn is_cloud_synced(file: &Path, home: &Path, docs_synced: bool, real: &dyn Fn(&Path) -> PathBuf) -> bool {
    let parent = file.parent().unwrap_or(file);
    let dir = real(parent);
    if [&dir, file].iter().any(|p| p.to_string_lossy().contains("/Library/Mobile Documents/")) {
        return true;
    }
    docs_synced && ["Desktop", "Documents"].iter().any(|d| dir.starts_with(home.join(d)) || parent.starts_with(home.join(d)))
}

#[derive(Debug)]
pub struct Generated {
    pub meta: Value,
    pub qr: Option<String>,
}

#[derive(Default)]
struct State {
    /// Chave privada: só aqui, até o painel fechar, o prazo vencer ou outra geração.
    conf: Option<(String, Instant)>,
    saved: Vec<PathBuf>,
    run: u64,
    busy: bool,
}

pub struct PhoneService {
    home: PathBuf,
    st: Mutex<State>,
}

struct Cleanup<'a>(&'a PhoneService, PathBuf);
impl Drop for Cleanup<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.1);
        self.0.st.lock().unwrap().busy = false;
    }
}

impl PhoneService {
    pub fn new(home: &Path) -> Self {
        PhoneService { home: home.into(), st: Mutex::default() }
    }

    pub fn generating(&self) -> bool {
        self.st.lock().unwrap().busy
    }

    pub fn generate(&self, want_qr: bool, fetch: &dyn Fn(&FetchOpts) -> FetchResult) -> Result<Generated, String> {
        let run = {
            let mut st = self.st.lock().unwrap();
            if st.busy {
                return Err("busy".into());
            }
            st.busy = true;
            st.conf = None;
            st.run += 1;
            st.run
        };
        let tmp = paths::data(&self.home).join(format!("phone-raw-{}-{}.conf", std::process::id(), Utc::now().timestamp_millis()));
        let _cleanup = Cleanup(self, tmp.clone());
        config::ensure_data_dir(&self.home).map_err(|_| "unknown")?;
        // O painel fechou no meio: o resultado não interessa mais
        let call = |o: FetchOpts| {
            let r = fetch(&FetchOpts { conf_out: tmp.clone(), ..o });
            if self.st.lock().unwrap().run == run { Ok(r) } else { Err("unknown".to_string()) }
        };
        let pass = |e: &str| matches!(e, "auth_failed" | "app_outdated" | "timeout");

        let cat = call(FetchOpts { mode: Mode::Catalog, ..Default::default() })?;
        if !cat.ok {
            return Err(if pass(&cat.error) { cat.error } else { "unknown".into() });
        }
        let mut left = cat.routes.unwrap_or_default();
        let mut best = lowest_ping(&left).ok_or("no_routes")?;
        // Gerar de novo escolheria o mesmo servidor: quem falha no teste dá a vez ao próximo por ping
        let mut attempt = 1;
        let gen = loop {
            let r = call(FetchOpts {
                mode: Mode::Manual,
                server: Some(best.server.clone()),
                device_name: Some(DEVICE_NAME.into()),
                ..Default::default()
            })?;
            if r.ok {
                break r;
            }
            // Conta, versão recusada e demora não dependem do servidor: trocar de rota não ajuda
            if pass(&r.error) {
                return Err(r.error);
            }
            left.retain(|x| x.server != best.server);
            best = lowest_ping(&left).filter(|_| attempt < PROBE_ATTEMPTS).ok_or("probe_failed")?;
            attempt += 1;
        };

        let raw = fs::read_to_string(&tmp).map_err(|_| "unknown")?;
        let conf = build_conf(&raw).ok_or("invalid_conf")?;
        let chosen = gen.chosen.unwrap_or(best);
        let mut meta = json!({ "server": chosen.server, "country": chosen.country, "city": chosen.city });
        if let Some(e) = gen.expires_at {
            meta["expiresAt"] = e.into();
        }
        meta["generatedAt"] = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true).into();
        let qr = if want_qr { Some(qr_data_url(&conf)?) } else { None };
        let mut st = self.st.lock().unwrap();
        if st.run != run {
            return Err("unknown".into());
        }
        st.conf = Some((conf, Instant::now() + TTL));
        Ok(Generated { meta, qr })
    }

    pub fn save_to(&self, path: &Path) -> Result<(), &'static str> {
        let mut st = self.st.lock().unwrap();
        let conf = &st.conf.as_ref().ok_or("no_conf")?.0;
        let docs_synced = self.home.join("Library/Mobile Documents/com~apple~CloudDocs/Desktop").exists();
        let real = |d: &Path| fs::canonicalize(d).unwrap_or_else(|_| d.into());
        if is_cloud_synced(path, &self.home, docs_synced, &real) {
            return Err("cloud_folder");
        }
        write_private(path, conf).map_err(|_| "unknown")?;
        if !st.saved.iter().any(|p| p == path) {
            st.saved.push(path.into());
        }
        Ok(())
    }

    /// Todo .conf salvo nesta sessão, de qualquer geração: cada um tem uma chave.
    pub fn saved_paths(&self) -> Vec<PathBuf> {
        self.st.lock().unwrap().saved.clone()
    }

    pub fn delete_saved(&self) -> bool {
        let saved = std::mem::take(&mut self.st.lock().unwrap().saved);
        for p in &saved {
            let _ = fs::remove_file(p);
        }
        !saved.is_empty()
    }

    /// Painel fechado. O bloqueio só sai quando o proton-confgen terminar: dois
    /// processos não podem disputar a mesma sessão salva.
    pub fn clear(&self) {
        let mut st = self.st.lock().unwrap();
        st.run += 1;
        st.conf = None;
    }

    pub fn expire(&self, now: Instant) {
        let mut st = self.st.lock().unwrap();
        if st.conf.as_ref().is_some_and(|(_, until)| now >= *until) {
            st.conf = None;
        }
    }
}
