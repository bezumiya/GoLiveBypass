use std::fs;
use std::path::{Path, PathBuf};

use crate::logger::log_line;

const MAX_PLUGIN_JS_BYTES: usize = 4 * 1024 * 1024;

pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(((data.len() + 9 + 63) / 64) * 64);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while padded.len() % 64 != 56 {
        padded.push(0x00);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        out.push_str(&format!("{word:08x}"));
    }
    out
}

fn is_valid_sha256_hex(val: &str) -> bool {
    val.len() == 64 && val.bytes().all(|b| b.is_ascii_hexdigit())
}

fn is_trusted_native_url(url: &str) -> bool {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") || trimmed.contains('\\') {
        return false;
    }
    let after_scheme = &trimmed["https://".len()..];
    let Some(slash_idx) = after_scheme.find('/') else {
        return false;
    };
    let authority = &after_scheme[..slash_idx];
    let path = &after_scheme[slash_idx..];
    if authority.contains('@') || authority.contains(':') {
        return false;
    }
    let host_ok = matches!(
        authority.to_ascii_lowercase().as_str(),
        "github.com"
            | "objects.githubusercontent.com"
            | "release-assets.githubusercontent.com"
            | "github-releases.githubusercontent.com"
    );
    if !host_ok {
        return false;
    }
    let lower_path = path.to_ascii_lowercase();
    if lower_path.contains("..")
        || lower_path.contains("%2e")
        || lower_path.contains("%2f")
        || lower_path.contains("%5c")
    {
        return false;
    }
    if authority.eq_ignore_ascii_case("github.com") {
        return path.starts_with("/bezumiya/GoLiveBypass/releases/download/sunbird-v")
            || path.starts_with("/pdl-clay/GoLiveBypass/releases/download/sunbird-v");
    }
    true
}

pub fn discover_sunbird_root(override_dir: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(dir) = override_dir {
        if dir.join("plugins").join("goLiveBypass-sunbird.js").exists() {
            return Ok(dir.to_path_buf());
        }
        return Err("Pasta Sunbird informada nao contem plugins/goLiveBypass-sunbird.js.".into());
    }

    let mut candidates = Vec::new();
    if cfg!(target_os = "windows") {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            candidates.push(PathBuf::from(&local).join("discord-phoenix").join("sunbird"));
            candidates.push(PathBuf::from(&local).join("sunbird"));
        }
        if let Ok(app) = std::env::var("APPDATA") {
            candidates.push(PathBuf::from(&app).join("discord-phoenix").join("sunbird"));
            candidates.push(PathBuf::from(&app).join("sunbird"));
        }
    } else {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            candidates.push(PathBuf::from(xdg).join("discord-phoenix").join("sunbird"));
        }
        if let Ok(home) = std::env::var("HOME") {
            candidates.push(
                PathBuf::from(home)
                    .join(".local")
                    .join("share")
                    .join("discord-phoenix")
                    .join("sunbird"),
            );
        }
    }

    for dir in candidates {
        if dir.join("plugins").join("goLiveBypass-sunbird.js").exists() {
            return Ok(dir);
        }
    }
    Err("Diretorio do plugin goLiveBypass-sunbird no Discord Phoenix nao encontrado.".into())
}

fn validate_plugin_header(js_source: &str, expected_version: &str) -> Result<(), String> {
    if !js_source.starts_with("// @name GoLiveBypass") {
        return Err("Arquivo do plugin invalido: cabecalho @name GoLiveBypass ausente.".into());
    }
    let clean_expected = expected_version.trim().trim_start_matches("sunbird-").trim_start_matches('v');
    if clean_expected.is_empty() {
        return Err("Versao esperada da atualizacao vazia.".into());
    }
    for line in js_source.lines().take(16) {
        if let Some(rest) = line.trim().strip_prefix("// @version ") {
            let found = rest.trim().trim_start_matches("sunbird-").trim_start_matches('v');
            if found == clean_expected {
                return Ok(());
            }
            return Err(format!(
                "Versao no cabecalho do plugin ({found}) diverge da release ({clean_expected})."
            ));
        }
    }
    Err("Cabecalho @version ausente no bundle do plugin.".into())
}

fn update_plugins_json_native_override(
    sunbird_root: &Path,
    native_url: &str,
    native_sha256: &str,
) -> Result<(), String> {
    let plugins_json_path = sunbird_root.join("plugins.json");
    let meta = match fs::symlink_metadata(&plugins_json_path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(format!("Falha ao inspecionar plugins.json: {e}")),
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("plugins.json inseguro (symlink ou tipo invalido).".into());
    }

    let raw = fs::read_to_string(&plugins_json_path)
        .map_err(|e| format!("Falha ao ler plugins.json: {e}"))?;

    // Atualiza nativeSha256 / nativeUrl somente se o bloco do plugin ja existir
    let Some(plugin_pos) = raw.find("\"goLiveBypass-sunbird\"") else {
        return Ok(());
    };
    let rest = &raw[plugin_pos..];
    let Some(open_brace_rel) = rest.find('{') else {
        return Ok(());
    };
    let mut depth = 0i32;
    let mut close_brace_rel = None;
    let mut in_str = false;
    let mut escaped = false;
    for (idx, ch) in rest[open_brace_rel..].char_indices() {
        if in_str {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        match ch {
            '"' => in_str = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    close_brace_rel = Some(open_brace_rel + idx);
                    break;
                }
            }
            _ => {}
        }
    }
    let Some(close_rel) = close_brace_rel else {
        return Ok(());
    };

    let block_start = plugin_pos + open_brace_rel;
    let block_end = plugin_pos + close_rel + 1;
    let mut block = raw[block_start..block_end].to_string();
    let has_sha = block.contains("\"nativeSha256\"");
    let has_url = block.contains("\"nativeUrl\"");
    if !has_sha && !has_url {
        return Ok(());
    }

    if has_sha {
        block = replace_json_string_prop(&block, "nativeSha256", native_sha256);
    }
    if has_url {
        block = replace_json_string_prop(&block, "nativeUrl", native_url);
    }

    let mut updated = String::with_capacity(raw.len() + 64);
    updated.push_str(&raw[..block_start]);
    updated.push_str(&block);
    updated.push_str(&raw[block_end..]);

    let tmp_path = sunbird_root.join(format!("plugins.json.tmp.{}", std::process::id()));
    fs::write(&tmp_path, updated.as_bytes())
        .map_err(|e| format!("Falha ao gravar plugins.json temporario: {e}"))?;
    fs::rename(&tmp_path, &plugins_json_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Falha ao atualizar plugins.json: {e}")
    })?;
    Ok(())
}

fn replace_json_string_prop(obj: &str, key: &str, new_val: &str) -> String {
    let needle = format!("\"{key}\"");
    let Some(key_idx) = obj.find(&needle) else {
        return obj.to_string();
    };
    let after_key = &obj[key_idx + needle.len()..];
    let Some(colon_rel) = after_key.find(':') else {
        return obj.to_string();
    };
    let after_colon = &after_key[colon_rel + 1..];
    let Some(q1_rel) = after_colon.find('"') else {
        return obj.to_string();
    };
    let val_start_abs = key_idx + needle.len() + colon_rel + 1 + q1_rel + 1;
    let mut escaped = false;
    let mut val_end_abs = None;
    for (idx, ch) in obj[val_start_abs..].char_indices() {
        if escaped {
            escaped = false;
        } else if ch == '\\' {
            escaped = true;
        } else if ch == '"' {
            val_end_abs = Some(val_start_abs + idx);
            break;
        }
    }
    let Some(end_abs) = val_end_abs else {
        return obj.to_string();
    };
    let mut out = String::with_capacity(obj.len() + new_val.len());
    out.push_str(&obj[..val_start_abs]);
    out.push_str(new_val);
    out.push_str(&obj[end_abs..]);
    out
}

pub fn apply_sunbird_js_update(
    sunbird_root_override: Option<&Path>,
    js_source: &str,
    expected_js_sha256: &str,
    expected_version: &str,
    native_url: &str,
    native_sha256: &str,
) -> Result<String, String> {
    if js_source.is_empty() || js_source.len() > MAX_PLUGIN_JS_BYTES {
        return Err("Tamanho do bundle da atualizacao invalido.".into());
    }
    let want_js_sha = expected_js_sha256.trim().to_ascii_lowercase();
    let want_native_sha = native_sha256.trim().to_ascii_lowercase();
    if !is_valid_sha256_hex(&want_js_sha) {
        return Err("SHA-256 esperado do bundle JS invalido.".into());
    }
    if !is_valid_sha256_hex(&want_native_sha) {
        return Err("SHA-256 esperado da biblioteca nativa invalido.".into());
    }
    if !is_trusted_native_url(native_url) {
        return Err("URL nativa da atualizacao recusada pela politica de seguranca.".into());
    }

    validate_plugin_header(js_source, expected_version)?;

    let actual_js_sha = sha256_hex(js_source.as_bytes());
    if actual_js_sha != want_js_sha {
        return Err(format!(
            "SHA-256 do plugin diverge (esperado {want_js_sha}, obtido {actual_js_sha})."
        ));
    }

    let sunbird_root = discover_sunbird_root(sunbird_root_override)?;
    let plugin_path = sunbird_root.join("plugins").join("goLiveBypass-sunbird.js");
    let meta = fs::symlink_metadata(&plugin_path)
        .map_err(|e| format!("Falha ao inspecionar plugin instalado: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("Plugin instalado e um symlink ou entrada invalida; atualizacao abortada.".into());
    }

    let backup_path = sunbird_root.join("plugins").join("goLiveBypass-sunbird.js.bak");
    let tmp_path = sunbird_root
        .join("plugins")
        .join(format!("goLiveBypass-sunbird.js.tmp.{}", std::process::id()));

    fs::copy(&plugin_path, &backup_path)
        .map_err(|e| format!("Falha ao criar backup antes da atualizacao: {e}"))?;
    if let Err(e) = fs::write(&tmp_path, js_source.as_bytes()) {
        let _ = fs::remove_file(&tmp_path);
        let _ = fs::remove_file(&backup_path);
        return Err(format!("Falha ao gravar atualizacao temporaria: {e}"));
    }

    // Confere arquivo gravado antes da troca final
    let written = fs::read(&tmp_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        let _ = fs::remove_file(&backup_path);
        format!("Falha ao reler atualizacao temporaria: {e}")
    })?;
    if sha256_hex(&written) != want_js_sha {
        let _ = fs::remove_file(&tmp_path);
        let _ = fs::remove_file(&backup_path);
        return Err("Integridade pos-gravacao do arquivo temporario falhou.".into());
    }

    #[cfg(windows)]
    {
        // Em Windows fs::rename falha se destino existir; move atual para .old antes.
        let old_path = sunbird_root.join("plugins").join("goLiveBypass-sunbird.js.old");
        let _ = fs::remove_file(&old_path);
        if let Err(e) = fs::rename(&plugin_path, &old_path) {
            let _ = fs::remove_file(&tmp_path);
            let _ = fs::remove_file(&backup_path);
            return Err(format!("Falha ao preparar substituicao no Windows: {e}"));
        }
        if let Err(e) = fs::rename(&tmp_path, &plugin_path) {
            let _ = fs::rename(&old_path, &plugin_path);
            let _ = fs::remove_file(&tmp_path);
            let _ = fs::remove_file(&backup_path);
            return Err(format!("Falha ao aplicar atualizacao no Windows: {e}"));
        }
        let _ = fs::remove_file(&old_path);
    }

    #[cfg(not(windows))]
    {
        if let Err(e) = fs::rename(&tmp_path, &plugin_path) {
            let _ = fs::copy(&backup_path, &plugin_path);
            let _ = fs::remove_file(&tmp_path);
            let _ = fs::remove_file(&backup_path);
            return Err(format!("Falha ao aplicar atualizacao do plugin: {e}"));
        }
    }

    let _ = fs::remove_file(&backup_path);
    update_plugins_json_native_override(&sunbird_root, native_url.trim(), &want_native_sha)?;

    log_line(
        "info",
        "updater",
        &format!(
            "Plugin atualizado para v{} (js={} native={})",
            expected_version.trim(),
            &want_js_sha[..12],
            &want_native_sha[..12]
        ),
    );
    Ok(format!("Atualizacao para {} aplicada com sucesso.", expected_version.trim()))
}

const UNIX_RELAUNCH_SCRIPT: &str = r#"set -eu
OLD_PID="$1"
LAUNCH_BIN="$2"
HOME_DIR="$3"
DISP="$4"
WAY="$5"
XDG="$6"
DBUS="$7"
PATH_VAR="$8"

sleep 0.12
kill "$OLD_PID" 2>/dev/null || true
i=0
while [ "$i" -lt 80 ] && kill -0 "$OLD_PID" 2>/dev/null; do
  sleep 0.05
  i=$((i + 1))
done
if kill -0 "$OLD_PID" 2>/dev/null; then
  kill -KILL "$OLD_PID" 2>/dev/null || true
  sleep 0.1
fi

UNCLEAN_FILE="$HOME_DIR/.local/share/discord-phoenix/sunbird/unclean-starts"
if [ -f "$UNCLEAN_FILE" ]; then
  printf "0" > "$UNCLEAN_FILE" 2>/dev/null || true
fi

exec env \
  HOME="$HOME_DIR" \
  DISPLAY="$DISP" \
  WAYLAND_DISPLAY="$WAY" \
  XDG_RUNTIME_DIR="$XDG" \
  DBUS_SESSION_BUS_ADDRESS="$DBUS" \
  PATH="$PATH_VAR" \
  "$LAUNCH_BIN" >/tmp/sunbird-relaunch.log 2>&1
"#;

fn resolve_unix_sunbird_bin() -> String {
    if let Ok(home) = std::env::var("HOME") {
        let candidate = Path::new(&home).join(".local").join("bin").join("sunbird");
        if candidate.is_file() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "sunbird".into())
}

fn build_windows_relaunch_ps_script() -> &'static str {
    "$p = [int]$env:GOLIVE_OLD_PID; Start-Sleep -Milliseconds 150; \
     try { Wait-Process -Id $p -Timeout 4 -ErrorAction SilentlyContinue } catch {}; \
     try { $proc = Get-Process -Id $p -ErrorAction SilentlyContinue; if ($proc) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 150 } } catch {}; \
     Start-Process -FilePath $env:GOLIVE_LAUNCH_EXE"
}

pub fn relaunch_phoenix() -> Result<String, String> {
    #[cfg(unix)]
    {
        let launch_bin = resolve_unix_sunbird_bin();
        let old_pid = std::process::id().to_string();
        let env_home = std::env::var("HOME").unwrap_or_default();
        let env_display = std::env::var("DISPLAY").unwrap_or_default();
        let env_wayland = std::env::var("WAYLAND_DISPLAY").unwrap_or_default();
        let env_xdg = std::env::var("XDG_RUNTIME_DIR").unwrap_or_default();
        let env_dbus = std::env::var("DBUS_SESSION_BUS_ADDRESS").unwrap_or_default();
        let env_path = std::env::var("PATH").unwrap_or_else(|_| "/usr/local/bin:/usr/bin:/bin".into());

        // Herda o namespace atual (host ou golivebypass-sunbird), sem exigir novo sudo.
        std::process::Command::new("setsid")
            .arg("sh")
            .arg("-c")
            .arg(UNIX_RELAUNCH_SCRIPT)
            .arg("golive-update-relaunch")
            .args([
                old_pid.as_str(),
                launch_bin.as_str(),
                env_home.as_str(),
                env_display.as_str(),
                env_wayland.as_str(),
                env_xdg.as_str(),
                env_dbus.as_str(),
                env_path.as_str(),
            ])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Falha ao reiniciar Discord Phoenix: {e}"))?;

        log_line("info", "updater", "Reiniciando Discord Phoenix para aplicar atualizacao.");
        return Ok("Reiniciando Discord Phoenix para aplicar a atualizacao...".into());
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let exe = std::env::current_exe()
            .map_err(|e| format!("Nao foi possivel localizar executavel do Phoenix: {e}"))?;
        let old_pid = std::process::id().to_string();
        std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                build_windows_relaunch_ps_script(),
            ])
            .env("GOLIVE_OLD_PID", &old_pid)
            .env("GOLIVE_LAUNCH_EXE", exe)
            .creation_flags(DETACHED_PROCESS | CREATE_NO_WINDOW)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Falha ao reiniciar Discord Phoenix no Windows: {e}"))?;

        log_line("info", "updater", "Reiniciando Discord Phoenix (Windows) para aplicar atualizacao.");
        return Ok("Reiniciando Discord Phoenix para aplicar a atualizacao...".into());
    }

    #[allow(unreachable_code)]
    Err("Reinicio automatico nao suportado nesta plataforma.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn apply_update_verifies_sha256_header_and_updates_plugins_json_atomically() {
        let dir = std::env::temp_dir().join(format!("sunbird-updater-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let plugins_dir = dir.join("plugins");
        fs::create_dir_all(&plugins_dir).unwrap();

        let existing_js = "// @name GoLiveBypass\n// @version 0.1.0-beta-1\nconsole.log('old');\n";
        let plugin_file = plugins_dir.join("goLiveBypass-sunbird.js");
        fs::write(&plugin_file, existing_js).unwrap();
        fs::write(
            dir.join("plugins.json"),
            "{\n  \"settings\": {\n    \"goLiveBypass-sunbird\": {\n      \"nativeSha256\": \"oldsha\",\n      \"nativeUrl\": \"https://github.com/pdl-clay/GoLiveBypass/releases/download/sunbird-v0.1.0-beta-1/lib.so\",\n      \"mode\": \"proton\"\n    }\n  }\n}\n",
        )
        .unwrap();

        let new_js = "// @name GoLiveBypass\n// @version 0.1.0-beta-2\nconsole.log('new');\n";
        let new_sha = sha256_hex(new_js.as_bytes());
        let good_native_url =
            "https://github.com/pdl-clay/GoLiveBypass/releases/download/sunbird-v0.1.0-beta-2/libgolive-sunbird-native-linux-x64.so";
        let good_native_sha = "a".repeat(64);

        // Rejeita hash errado antes de mexer no disco
        let bad_hash = apply_sunbird_js_update(
            Some(&dir),
            new_js,
            &"f".repeat(64),
            "0.1.0-beta-2",
            good_native_url,
            &good_native_sha,
        );
        assert!(bad_hash.is_err());
        assert_eq!(fs::read_to_string(&plugin_file).unwrap(), existing_js);

        // Rejeita versao divergente no cabecalho
        let bad_ver = apply_sunbird_js_update(
            Some(&dir),
            new_js,
            &new_sha,
            "0.1.0-beta-99",
            good_native_url,
            &good_native_sha,
        );
        assert!(bad_ver.is_err());
        assert_eq!(fs::read_to_string(&plugin_file).unwrap(), existing_js);

        // Rejeita URL fora do host/repositorio confiavel
        let bad_url = apply_sunbird_js_update(
            Some(&dir),
            new_js,
            &new_sha,
            "0.1.0-beta-2",
            "https://evil.example.com/lib.so",
            &good_native_sha,
        );
        assert!(bad_url.is_err());

        // Aplica com sucesso
        let ok = apply_sunbird_js_update(
            Some(&dir),
            new_js,
            &new_sha,
            "0.1.0-beta-2",
            good_native_url,
            &good_native_sha,
        );
        assert!(ok.is_ok(), "apply failed: {ok:?}");
        assert_eq!(fs::read_to_string(&plugin_file).unwrap(), new_js);

        let pj = fs::read_to_string(dir.join("plugins.json")).unwrap();
        assert!(pj.contains(&good_native_sha));
        assert!(pj.contains(good_native_url));
        assert!(pj.contains("\"mode\": \"proton\""));

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn apply_update_rejects_symlink_target() {
        let dir = std::env::temp_dir().join(format!("sunbird-updater-sym-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let plugins_dir = dir.join("plugins");
        fs::create_dir_all(&plugins_dir).unwrap();
        let victim = dir.join("victim.txt");
        fs::write(&victim, "keep").unwrap();
        std::os::unix::fs::symlink(&victim, plugins_dir.join("goLiveBypass-sunbird.js")).unwrap();

        let new_js = "// @name GoLiveBypass\n// @version 0.1.0-beta-2\n";
        let new_sha = sha256_hex(new_js.as_bytes());
        let res = apply_sunbird_js_update(
            Some(&dir),
            new_js,
            &new_sha,
            "0.1.0-beta-2",
            "https://github.com/bezumiya/GoLiveBypass/releases/download/sunbird-v0.1.0-beta-2/libgolive-sunbird-native-linux-x64.so",
            &"b".repeat(64),
        );
        assert!(res.is_err());
        assert_eq!(fs::read_to_string(&victim).unwrap(), "keep");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn windows_relaunch_script_uses_env_without_interpolation() {
        let ps = build_windows_relaunch_ps_script();
        assert!(ps.contains("$env:GOLIVE_OLD_PID"));
        assert!(ps.contains("$env:GOLIVE_LAUNCH_EXE"));
        assert!(!ps.contains("Invoke-Expression"));
    }

    #[cfg(unix)]
    #[test]
    fn unix_update_relaunch_script_kills_old_clears_unclean_starts_and_launches() {
        use std::os::unix::fs::PermissionsExt;
        use std::process::{Command, Stdio};
        use std::time::{Duration, Instant};

        let root = std::env::temp_dir().join(format!("sunbird-upd-relaunch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let home_dir = root.join("home");
        let unclean_dir = home_dir.join(".local/share/discord-phoenix/sunbird");
        fs::create_dir_all(&unclean_dir).unwrap();
        let unclean_file = unclean_dir.join("unclean-starts");
        fs::write(&unclean_file, "2").unwrap();

        let launched_marker = root.join("relaunch-done.txt");
        let launch_bin = root.join("mock-sunbird.sh");
        fs::write(
            &launch_bin,
            format!("#!/bin/sh\nprintf 'ok\\n' > \"{}\"\n", launched_marker.display()),
        )
        .unwrap();
        let mut perms = fs::metadata(&launch_bin).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&launch_bin, perms).unwrap();

        let mut dummy = Command::new("sh")
            .arg("-c")
            .arg("sleep 30")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let old_pid = dummy.id().to_string();

        let child = Command::new("setsid")
            .arg("sh")
            .arg("-c")
            .arg(UNIX_RELAUNCH_SCRIPT)
            .arg("golive-update-relaunch")
            .args([
                old_pid.as_str(),
                launch_bin.to_str().unwrap(),
                home_dir.to_str().unwrap(),
                ":0",
                "wayland-1",
                "/run/user/1000",
                "unix:path=/run/user/1000/bus",
                "/usr/bin:/bin",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        drop(child);

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline && !launched_marker.is_file() {
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = dummy.wait();

        assert!(launched_marker.is_file(), "mock-sunbird deveria ter sido executado");
        assert_eq!(fs::read_to_string(&unclean_file).unwrap(), "0");

        let _ = fs::remove_dir_all(&root);
    }
}
