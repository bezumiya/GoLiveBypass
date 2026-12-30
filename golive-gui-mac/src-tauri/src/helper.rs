//! Helper root que sobe e derruba o túnel. O conteúdo instalado precisa ser byte a byte o da
//! versão Electron: se mudar, o app pede a senha de administrador de novo.
use crate::config::DISCORD_REJECT_V6;
use crate::proc::{run, Output, DEFAULT};
use crate::tunnel::{Action, Privileged};
use base64::Engine;
use regex::Regex;
use sha2::{Digest, Sha256};
use std::fs;
use std::io;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

const HELPER_DIR: &str = "/Library/PrivilegedHelperTools/GoLiveBypass";
const HELPER: &str = "/Library/PrivilegedHelperTools/GoLiveBypass/helper";
const SUDOERS_PATH: &str = "/etc/sudoers.d/golivebypass";
pub const BINS: [&str; 3] = ["wg", "wg-quick", "wireguard-go"];

/// Vale para qualquer administrador; o helper acha o conf de cada um pelo SUDO_USER.
pub const SUDOERS: &str = "Defaults!/Library/PrivilegedHelperTools/GoLiveBypass/helper !requiretty\n\
%admin ALL=(root) NOPASSWD: /Library/PrivilegedHelperTools/GoLiveBypass/helper up, /Library/PrivilegedHelperTools/GoLiveBypass/helper down\n";

// O pedido de senha espera a pessoa: precisa de mais tempo que um comando comum
const PROMPT: Duration = Duration::from_secs(300);

/// O conf do usuário é sanitizado e o AllowedIPs é sempre o do Discord. Os
/// binários ficam numa pasta do root, nunca no bundle gravável do app.
pub fn script(bins: &str) -> String {
    include_str!("helper.sh").replace("__BINS__", bins)
}

/// Mudar qualquer binário empacotado força reinstalar o helper.
pub fn bins_hash(dir: &Path) -> io::Result<String> {
    let mut h = Sha256::new();
    for b in BINS {
        h.update(b);
        h.update(fs::read(dir.join(b))?);
    }
    Ok(format!("{:x}", h.finalize()))
}

fn shq(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

pub fn install_script(bin_dir: &Path, hash: &str) -> String {
    format!(
        r#"
set -e
mkdir -p {dir}/bin
for b in {bins}; do cp -f {src}/"$b" {dir}/bin/"$b"; done
chown -R root:wheel {dir}
chmod 755 {dir} {dir}/bin {dir}/bin/*
cat > {helper} << 'HELPEREOF'
{script}HELPEREOF
chmod 755 {helper}
chown root:wheel {helper}
cat > {sudoers}.tmp << 'SUDOERSEOF'
{SUDOERS}SUDOERSEOF
chmod 440 {sudoers}.tmp
chown root:wheel {sudoers}.tmp
visudo -c -f {sudoers}.tmp >/dev/null
mv -f {sudoers}.tmp {sudoers}
"#,
        dir = shq(HELPER_DIR),
        bins = BINS.join(" "),
        src = shq(&bin_dir.to_string_lossy()),
        helper = shq(HELPER),
        script = script(hash),
        sudoers = shq(SUDOERS_PATH),
    )
}

/// Rotas de rejeição IPv6 do helper ainda no sistema (sobram se o app morrer com o túnel ativo).
pub fn has_v6_rejects(netstat: &str) -> bool {
    netstat.lines().any(|l| {
        let mut f = l.split_whitespace();
        f.next().is_some_and(|dest| DISCORD_REJECT_V6.contains(&dest)) && f.nth(1).is_some_and(|flags| flags.contains('R'))
    })
}

pub fn sudo_denied(out: &str) -> bool {
    Regex::new(r"(?i)sudo:\s*(no tty|a terminal|a password is required|password is required)").unwrap().is_match(out)
}

fn as_admin(shell: &str) -> Output {
    run("/usr/bin/osascript", &["-e", &format!("do shell script \"{shell}\" with administrator privileges")], None, PROMPT)
}

pub struct Helper {
    pub bin_dir: PathBuf,
    pub user: String,
}

impl Helper {
    /// Helper e sudoers de alguma versão, do root; não confere se batem com este app.
    fn installed() -> bool {
        Path::new(SUDOERS_PATH).exists() && fs::metadata(HELPER).is_ok_and(|m| m.uid() == 0 && m.mode() & 0o022 == 0)
    }

    /// Remove rejeições IPv6 que sobraram de um crash. Nunca pede senha: roda na abertura do app.
    pub fn cleanup_stale_v6(&self) -> bool {
        has_v6_rejects(&run("/usr/sbin/netstat", &["-rn", "-f", "inet6"], None, DEFAULT).stdout) && self.down_installed()
    }
}

impl Privileged for Helper {
    fn ready(&self) -> bool {
        Self::installed()
            && bins_hash(&self.bin_dir).is_ok_and(|h| fs::read_to_string(HELPER).is_ok_and(|s| s == script(&h)))
    }

    fn install(&self) -> Result<(), String> {
        let hash = bins_hash(&self.bin_dir).map_err(|e| format!("binários do app ilegíveis: {e}"))?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(install_script(&self.bin_dir, &hash));
        let r = as_admin(&format!("printf %s '{b64}' | base64 -D | bash 2>&1"));
        if r.ok() {
            return Ok(());
        }
        let out = r.all();
        let low = out.to_lowercase();
        Err(if r.timed_out {
            "o pedido de senha expirou sem resposta".into()
        } else if low.contains("user cancel") || low.contains("-128") {
            "user_cancelled".into()
        } else if out.trim().is_empty() {
            "install_failed".into()
        } else {
            out.trim().into()
        })
    }

    /// `sudo -n` pelo sudoers; cai no pedido de administrador se o sudo negar.
    fn run(&self, action: Action) -> Output {
        let r = run("/usr/bin/sudo", &["-n", HELPER, action.arg()], None, DEFAULT);
        if r.ok() || !sudo_denied(&r.all()) {
            return r;
        }
        let safe = |c: char| c.is_ascii_alphanumeric() || "._-".contains(c);
        if self.user.is_empty() || !self.user.chars().all(safe) {
            return Output { code: Some(64), stderr: "bad_user".into(), ..Default::default() };
        }
        // Fora do sudo não há SUDO_USER; o helper usa-o para achar o conf do usuário
        as_admin(&format!("SUDO_USER={} {HELPER} {} 2>&1", self.user, action.arg()))
    }

    /// O helper instalado, mesmo de outra versão, derruba o túnel com os binários da pasta dele.
    fn down_installed(&self) -> bool {
        Self::installed() && run("/usr/bin/sudo", &["-n", HELPER, "down"], None, DEFAULT).ok()
    }
}
