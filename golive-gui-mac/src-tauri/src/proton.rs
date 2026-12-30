//! Conta Proton salva e geração de conf pelo proton-confgen.
use crate::proc::{run, Output};
use crate::updater::file_sha256;
use chrono::{DateTime, SecondsFormat, Utc};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

const COUNTRIES: &str = "MX,US";
// O catálogo com ping de todos os servidores MX/US leva bem menos que isto
const RUN_TIMEOUT: Duration = Duration::from_secs(180);
// O speed test valida até doze rotas e mede até seis (~3 min pelo próprio helper)
const SPEED_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Mode {
    /// Mede o ping do catálogo e gera o de menor ping.
    #[default]
    Auto,
    /// Valida e gera o servidor escolhido.
    Manual,
    /// Mede download/upload por um túnel em espaço de usuário, sem tocar nas rotas do Mac.
    Speed,
    /// Só lista as rotas com ping, sem gerar perfil.
    Catalog,
}

impl Mode {
    pub fn parse(s: &str) -> Option<Mode> {
        Some(match s {
            "auto" => Mode::Auto,
            "manual" => Mode::Manual,
            "speed" => Mode::Speed,
            "catalog" => Mode::Catalog,
            _ => return None,
        })
    }
}

#[derive(Default, Clone)]
pub struct FetchOpts {
    pub username: String,
    pub password: Option<String>,
    pub conf_out: PathBuf,
    pub mode: Mode,
    pub server: Option<String>,
    /// Servidores fora da escolha automática (troca de rota quando a atual cai).
    pub exclude: Vec<String>,
    /// Nome da conf no painel do Proton (conf de outro aparelho).
    pub device_name: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chosen {
    pub server: String,
    pub country: String,
    pub city: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ping_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_mbps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upload_mbps: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    pub server: String,
    pub country: String,
    pub city: String,
    pub load: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ping_ms: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchResult {
    pub ok: bool,
    /// captcha, auth_failed, app_outdated, no_servers, binary_missing, binary_integrity, timeout, busy ou unknown.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Validade do certificado emitido (Unix, segundos).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub captcha_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chosen: Option<Chosen>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub routes: Option<Vec<Route>>,
}

impl FetchResult {
    pub fn fail(error: &str) -> Self {
        FetchResult { error: error.into(), ..Default::default() }
    }
    pub fn unknown(detail: impl Into<String>) -> Self {
        FetchResult { detail: Some(detail.into()), ..Self::fail("unknown") }
    }
}

/// Servidor com menor ping medido; empate desempata pela menor carga.
pub fn lowest_ping(routes: &[Route]) -> Option<Chosen> {
    let best = routes
        .iter()
        .filter(|r| r.ping_ms.is_some())
        .min_by(|a, b| a.ping_ms.unwrap().total_cmp(&b.ping_ms.unwrap()).then(a.load.total_cmp(&b.load)))?;
    Some(Chosen {
        server: best.server.clone(),
        country: best.country.clone(),
        city: best.city.clone(),
        ping_ms: best.ping_ms,
        ..Default::default()
    })
}

/// Última linha JSON da saída (o -json imprime um objeto por execução).
pub fn last_json(out: &str) -> Value {
    out.lines()
        .rev()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .find(|v| v.is_object() || v.is_array())
        .unwrap_or(Value::Null)
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().into()
}
fn positive(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite() && *n > 0.)
}

pub fn routes_from(raw: &Value) -> Vec<Route> {
    raw.as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["server"].as_str().is_some_and(|s| !s.is_empty()))
        .map(|r| Route {
            server: text(&r["server"]),
            country: text(&r["country"]),
            city: text(&r["city"]),
            load: r["load"].as_f64().unwrap_or(100.),
            ping_ms: positive(&r["pingMs"]),
        })
        .collect()
}

fn chosen_from(j: &Value) -> Option<Chosen> {
    if j["success"] != true || text(&j["server"]).is_empty() {
        return None;
    }
    Some(Chosen {
        server: text(&j["server"]),
        country: text(&j["country"]),
        city: text(&j["city"]),
        ping_ms: positive(&j["pingMs"]),
        download_mbps: positive(&j["downloadMbps"]),
        upload_mbps: positive(&j["uploadMbps"]),
    })
}

/// Contrato do -check-plan; maxTier ausente ou inválido nunca vira "Free".
pub fn plan_from(v: &Value) -> Option<Value> {
    let tier = v["maxTier"].as_u64().filter(|_| v["success"] == true)?;
    let mut plan = json!({ "status": if tier == 0 { "free" } else { "premium" }, "maxTier": tier });
    // planName é um código ("free", "vpn2022"); só o planTitle serve para a tela
    let title = v["planTitle"].as_str().map(str::trim).filter(|t| !t.is_empty() && t.chars().count() <= 120);
    if let Some(t) = title {
        plan["planTitle"] = t.into();
    }
    Some(plan)
}

pub fn classify(out: &str) -> FetchResult {
    let is = |re: &str| Regex::new(&format!("(?i){re}")).unwrap().is_match(out);
    let last = last_json(out);
    // A Proton recusa cliente desatualizado (5003); o texto antigo parecia senha errada
    if last["code"] == "APP_VERSION_UNSUPPORTED"
        || is(r"app_version_unsupported|with code: 50(01|03|05)\b|no longer (supported|accepts)")
    {
        return FetchResult::fail("app_outdated");
    }
    if is(r"captcha|human.?verif|hv.?token|recaptcha|9001") {
        let url = Regex::new(r"(?i)https?://\S+captcha\S*").unwrap().find(out).map(|m| m.as_str().into());
        return FetchResult { captcha_url: url, ..FetchResult::fail("captcha") };
    }
    if is(r"incorrect.*password|invalid.*credential|auth.*fail|wrong.*password") {
        return FetchResult::fail("auth_failed");
    }
    if is(r"no.*server|zero.*server|sem.*servidor|nenhum servidor") {
        return FetchResult::fail("no_servers");
    }
    match last["error"].as_str() {
        Some(d) => FetchResult::unknown(d.chars().take(300).collect::<String>()),
        None => FetchResult::fail("unknown"),
    }
}

/// O binário só roda se o hash bater com o manifesto gerado por scripts/build-proton.mjs.
pub fn matches_manifest(bin: &Path) -> bool {
    let expected = fs::read_to_string(bin.with_file_name("proton-confgen-manifest.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|m| m["universal"]["sha256"].as_str().map(String::from));
    expected.is_some_and(|e| e.len() == 64 && file_sha256(bin).is_ok_and(|h| h == e))
}

pub struct Confgen {
    bin: PathBuf,
    sess_dir: PathBuf,
}

impl Confgen {
    pub fn new(bin_dir: &Path, sess_dir: &Path) -> Self {
        let bin = bin_dir.with_file_name("extra").join("proton-confgen/proton-confgen");
        Confgen { bin, sess_dir: sess_dir.into() }
    }

    fn session(&self) -> String {
        self.sess_dir.join("session.json").to_string_lossy().into_owned()
    }

    fn run(&self, args: &[&str], stdin: Option<&str>, timeout: Duration) -> Output {
        run(&self.bin.to_string_lossy(), args, stdin, timeout)
    }

    /// Plano da conta pela sessão salva; não pede senha nem gera perfil.
    pub fn check_plan(&self, username: &str) -> Option<Value> {
        if !matches_manifest(&self.bin) {
            return None;
        }
        let args = ["-username", username, "-session-file", &self.session(), "-check-plan", "-json"];
        let r = self.run(&args, None, Duration::from_secs(20));
        r.ok().then(|| plan_from(&last_json(&r.stdout))).flatten()
    }

    pub fn fetch(&self, o: &FetchOpts, progress: &dyn Fn(&str)) -> FetchResult {
        if !self.bin.exists() {
            return FetchResult::fail("binary_missing");
        }
        if !matches_manifest(&self.bin) {
            return FetchResult::fail("binary_integrity");
        }
        if let Err(e) = fs::create_dir_all(&self.sess_dir) {
            return FetchResult::unknown(e.to_string());
        }
        // A senha vai pelo stdin, nunca na linha de comando visível no `ps`.
        // Sem senha, o proton-confgen reutiliza a sessão salva.
        let secrets = o.password.as_ref().filter(|p| !p.is_empty()).map(|p| json!({ "password": p }).to_string());
        let secrets = secrets.as_deref();
        let safe = |s: &str, extra: &str| {
            (1..=40).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
        };
        let exclude: Vec<&str> = o.exclude.iter().map(String::as_str).filter(|s| safe(s, "_#-")).collect();
        let exclude = exclude.join(",");
        let session = self.session();
        let conf_out = o.conf_out.to_string_lossy();

        let mut common = vec!["-username", &o.username];
        if secrets.is_some() {
            common.push("-stdin-secrets");
        }
        common.extend(["-session-file", &session, "-free-only", "-countries", COUNTRIES, "-json"]);
        let mut generate = common.clone();
        if let Some(d) = o.device_name.as_deref().filter(|d| safe(d, "_-")) {
            generate.extend(["-device-name", d]);
        }
        let skip: &[&str] = if exclude.is_empty() { &[] } else { &["-exclude-servers", &exclude] };
        let done = |r: &Output, chosen, routes| {
            progress("Configuração obtida com sucesso!");
            let expires_at = last_json(&r.stdout)["expiresAt"].as_i64().filter(|e| *e > 0);
            FetchResult { ok: true, chosen, routes, expires_at, ..Default::default() }
        };

        if matches!(o.mode, Mode::Manual | Mode::Speed) {
            let manual = o.mode == Mode::Manual;
            if manual {
                let Some(server) = o.server.as_deref().filter(|s| !s.is_empty()) else {
                    return FetchResult::unknown("nenhum servidor escolhido");
                };
                progress(&format!("Validando {server}…"));
                generate.extend(["-server", server, "-manual-probe"]);
            } else {
                progress("Medindo download e upload das melhores rotas (até 3 min)…");
                generate.push("-speed-test");
                generate.extend(skip);
            }
            generate.extend(["-output", &conf_out]);
            let r = self.run(&generate, secrets, if manual { RUN_TIMEOUT } else { SPEED_TIMEOUT });
            if r.timed_out {
                return FetchResult::fail("timeout");
            }
            let chosen = chosen_from(&last_json(&r.stdout)).filter(|_| r.ok());
            let measured = |c: &Chosen| manual || (c.download_mbps.is_some() && c.upload_mbps.is_some());
            return match chosen {
                Some(c) if !measured(&c) => {
                    FetchResult::unknown("A medição não retornou velocidades válidas de download e upload.")
                }
                Some(c) if o.conf_out.exists() => done(&r, Some(c), None),
                _ => classify(&r.all()),
            };
        }

        progress("[1/3] Medindo ping dos servidores do México e EUA…");
        let mut catalog = common;
        catalog.extend(["-route-catalog", "-auto-ping"]);
        let cat = self.run(&catalog, secrets, RUN_TIMEOUT);
        if cat.timed_out {
            return FetchResult::fail("timeout");
        }
        if !cat.ok() {
            return classify(&cat.all());
        }
        let routes = routes_from(&last_json(&cat.stdout)["routes"]);
        if o.mode == Mode::Catalog {
            return FetchResult { ok: true, routes: Some(routes), ..Default::default() };
        }
        let allowed: Vec<Route> = routes.iter().filter(|r| !o.exclude.contains(&r.server)).cloned().collect();
        let chosen = lowest_ping(&allowed);
        progress(&match &chosen {
            Some(c) => format!("[2/3] Melhor: {} ({}) · {} ms", c.server, c.city, c.ping_ms.unwrap_or_default().round()),
            None => "[2/3] Nenhum ping respondeu; usando a escolha automática do Proton…".into(),
        });
        progress("[3/3] Gerando configuração WireGuard…");
        match &chosen {
            Some(c) => generate.extend(["-server", c.server.as_str()]),
            None => {
                generate.push("-auto-ping");
                generate.extend(skip);
            }
        }
        generate.extend(["-output", &conf_out]);
        let r = self.run(&generate, secrets, RUN_TIMEOUT);
        if r.timed_out {
            return FetchResult::fail("timeout");
        }
        if r.ok() && o.conf_out.exists() {
            let chosen = chosen.clone().or_else(|| chosen_from(&last_json(&r.stdout)));
            return done(&r, chosen, Some(routes));
        }
        classify(&r.all())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub username: String,
    pub expires_at: String,
}

/// Conta da sessão salva pelo proton-confgen; None se ausente ou expirada.
pub fn saved_account(sess_dir: &Path) -> Option<Account> {
    let d: Value = serde_json::from_str(&fs::read_to_string(sess_dir.join("session.json")).ok()?).ok()?;
    let username = d["username"].as_str().filter(|u| !u.is_empty())?;
    let exp = DateTime::parse_from_rfc3339(d["expires_at"].as_str()?).ok()?.with_timezone(&Utc);
    (exp > Utc::now())
        .then(|| Account { username: username.into(), expires_at: exp.to_rfc3339_opts(SecondsFormat::Millis, true) })
}

pub fn clear_account(sess_dir: &Path) {
    for f in ["session.json", "session.json.lock"] {
        let _ = fs::remove_file(sess_dir.join(f));
    }
}
