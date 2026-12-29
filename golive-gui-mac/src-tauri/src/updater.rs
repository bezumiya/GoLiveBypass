//! Atualização pelas releases do GitHub: nunca baixa sem SHA-256 publicado.
use crate::http::{download, get_text};
use crate::proc::{run, DEFAULT};
use regex::Regex;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::fs;
use std::io;
use std::path::Path;

const DEFAULT_REPO: &str = "bezumiya/GoLiveBypass";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Update {
    pub version: String,
    pub url: String,
    pub sha256: String,
}

pub fn file_sha256(p: &Path) -> io::Result<String> {
    let mut h = Sha256::new();
    io::copy(&mut fs::File::open(p)?, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}

/// Repositório das releases: GOLIVE_UPDATE_REPO definido no build (forks) ou o oficial.
pub fn repo(built: Option<&str>) -> &str {
    let valid = Regex::new(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$").unwrap();
    built.filter(|r| valid.is_match(r)).unwrap_or(DEFAULT_REPO)
}

fn releases_url() -> String {
    // GOLIVE_UPDATE_FEED aponta para um feed local (http://127.0.0.1) só em testes
    std::env::var("GOLIVE_UPDATE_FEED").unwrap_or_else(|_| {
        format!("https://api.github.com/repos/{}/releases?per_page=100", repo(option_env!("GOLIVE_UPDATE_REPO")))
    })
}

fn version_cmp(a: &str, b: &str) -> Ordering {
    let parse = |v: &str| {
        let (core, pre) = v.split_once('-').map_or((v, None), |(c, p)| (c, Some(p.to_string())));
        let mut n = core.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
        let mut next = || n.next().unwrap_or(0);
        ([next(), next(), next()], pre)
    };
    let ((ac, ap), (bc, bp)) = (parse(a), parse(b));
    // Uma versão estável é maior que o próprio beta
    ac.cmp(&bc).then_with(|| match (ap, bp) {
        (None, None) => Ordering::Equal,
        (None, _) => Ordering::Greater,
        (_, None) => Ordering::Less,
        (a, b) => a.cmp(&b),
    })
}

/// Só o DMG deste app; o GoLiveBypass.dmg das releases do projeto é outro produto.
pub fn pick_asset<'a>(assets: &'a Value, arch: &str) -> Option<&'a Value> {
    let ending = |suffix: &str| {
        let suffix = format!("-{suffix}.dmg");
        assets.as_array()?.iter().find(|a| {
            a["name"].as_str().is_some_and(|n| n.starts_with("GoLiveBypass-macos-") && n.ends_with(&suffix))
        })
    };
    ending(arch).or_else(|| ending("universal"))
}

/// Digest do GitHub ou o arquivo <nome>.sha256 ao lado.
pub fn expected_sha256(asset: &Value, assets: &Value, get: &dyn Fn(&str) -> Result<String, String>) -> Option<String> {
    let valid = |h: &str| {
        let h = h.to_lowercase();
        (h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())).then_some(h)
    };
    if let Some(h) = asset["digest"].as_str().and_then(|d| d.strip_prefix("sha256:")).and_then(valid) {
        return Some(h);
    }
    let name = format!("{}.sha256", asset["name"].as_str()?);
    let side = assets.as_array()?.iter().find(|a| a["name"] == name.as_str())?;
    valid(get(side["browser_download_url"].as_str()?).ok()?.split_whitespace().next()?)
}

/// Maior versão estável com DMG deste app acima da atual: (versão, asset, assets).
pub fn pick_release<'a>(releases: &'a Value, current: &str, arch: &str) -> Option<(String, &'a Value, &'a Value)> {
    // Releases macOS usam macos-vX.Y.Z; vX.Y.Z fica aceito para releases de forks
    let tag = Regex::new(r"^(?:macos-)?v?(\d+\.\d+\.\d+)$").unwrap();
    releases
        .as_array()?
        .iter()
        .filter(|r| r["draft"] != true && r["prerelease"] != true)
        .filter_map(|r| {
            let version = tag.captures(r["tag_name"].as_str()?)?[1].to_string();
            Some((version, pick_asset(&r["assets"], arch)?, &r["assets"]))
        })
        .filter(|(v, ..)| version_cmp(v, current).is_gt())
        .max_by(|a, b| version_cmp(&a.0, &b.0))
}

pub fn arch() -> &'static str {
    if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" }
}

pub fn check(current: &str) -> Option<Update> {
    let releases: Value = serde_json::from_str(&get_text(&releases_url()).ok()?).ok()?;
    let (version, asset, assets) = pick_release(&releases, current, arch())?;
    Some(Update {
        version,
        url: asset["browser_download_url"].as_str()?.into(),
        // Sem hash publicado não há como conferir o download: a atualização não é oferecida
        sha256: expected_sha256(asset, assets, &get_text)?,
    })
}

/// Baixa, confere o SHA-256 e só então abre o DMG.
pub fn install(u: &Update, progress: &dyn Fn(&str)) -> Result<(), String> {
    let dir = std::env::temp_dir().join("golivebypass-update");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dmg = dir.join("GoLiveBypass-update.dmg");
    progress("Baixando atualização…");
    download(&u.url, &dmg)?;
    progress("Conferindo SHA-256…");
    if file_sha256(&dmg).map_err(|e| e.to_string())? != u.sha256 {
        let _ = fs::remove_file(&dmg);
        return Err("o arquivo baixado não confere com o SHA-256 publicado".into());
    }
    progress("Abrindo instalador…");
    let r = run("/usr/bin/open", &[&dmg.to_string_lossy()], None, DEFAULT);
    if r.ok() { Ok(()) } else { Err(r.all().trim().into()) }
}
