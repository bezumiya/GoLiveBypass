use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::logger::log_line;
use crate::types::{validate_wireguard_profile, VpnState, LINUX_IFACE_NAME, LINUX_NETNS_NAME};

#[derive(Debug, Clone)]
pub struct LinuxStatus {
    pub state: VpnState,
    pub owned: bool,
    pub active: bool,
    pub requires_relaunch: bool,
    pub dependencies: Vec<String>,
    pub message: String,
}

pub fn owner_marker_path(data_dir: &Path) -> PathBuf {
    data_dir.join("sunbird-owner.json")
}

pub fn sunbird_profile_path(data_dir: &Path) -> PathBuf {
    data_dir.join("sunbird-active.conf")
}

fn command_exists(bin: &str) -> bool {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in path_var.split(':').filter(|d| !d.is_empty()) {
            let candidate = Path::new(dir).join(bin);
            if let Ok(meta) = fs::metadata(&candidate) {
                if meta.is_file() {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        if meta.permissions().mode() & 0o111 != 0 {
                            return true;
                        }
                    }
                    #[cfg(not(unix))]
                    return true;
                }
            }
        }
    }
    false
}

pub fn missing_linux_dependencies() -> Vec<String> {
    let mut missing = Vec::new();
    if !command_exists("ip") {
        missing.push("iproute2".into());
    }
    if !command_exists("wg") {
        missing.push("wireguard-tools".into());
    }
    if !command_exists("pkexec") && !command_exists("sudo") {
        missing.push("polkit (pkexec) ou sudo".into());
    }
    if !Path::new("/dev/net/tun").exists() {
        missing.push("/dev/net/tun".into());
    }
    missing
}

fn linux_kernel_has_ipv6() -> bool {
    return Path::new("/proc/net/if_inet6").exists();
}

pub fn netns_exists() -> bool {
    Path::new("/run/netns").join(LINUX_NETNS_NAME).exists()
}

fn current_pid_in_host_netns() -> bool {
    let host_ns = Path::new("/proc/1/ns/net");
    let self_ns = Path::new("/proc/self/ns/net");
    match (fs::metadata(host_ns), fs::metadata(self_ns)) {
        #[cfg(unix)]
        (Ok(a), Ok(b)) => {
            use std::os::unix::fs::MetadataExt;
            a.dev() == b.dev() && a.ino() == b.ino()
        }
        _ => true,
    }
}

pub fn is_inside_sunbird_netns() -> bool {
    current_pid_in_sunbird_netns()
}

fn current_pid_in_sunbird_netns() -> bool {
    let target_ns = Path::new("/run/netns").join(LINUX_NETNS_NAME);
    let self_ns = Path::new("/proc/self/ns/net");
    match (fs::metadata(target_ns), fs::metadata(self_ns)) {
        #[cfg(unix)]
        (Ok(a), Ok(b)) => {
            use std::os::unix::fs::MetadataExt;
            a.dev() == b.dev() && a.ino() == b.ino()
        }
        _ => false,
    }
}

pub fn inspect_linux_status(data_dir: &Path) -> LinuxStatus {
    let missing = missing_linux_dependencies();
    if !missing.is_empty() {
        return LinuxStatus {
            state: VpnState::DependencyMissing,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: missing,
            message: "Dependencias Linux ausentes para o namespace WireGuard".into(),
        };
    }

    let owner_exists = owner_marker_path(data_dir).is_file();
    let ns_up = netns_exists();
    let in_ns = current_pid_in_sunbird_netns();

    if ns_up && owner_exists && in_ns {
        return LinuxStatus {
            state: VpnState::Active,
            owned: true,
            active: true,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: format!("Ativo no namespace {LINUX_NETNS_NAME} ({LINUX_IFACE_NAME})"),
        };
    }

    if ns_up && owner_exists && !in_ns {
        return LinuxStatus {
            state: VpnState::RestartPending,
            owned: true,
            active: false,
            requires_relaunch: true,
            dependencies: Vec::new(),
            message: format!(
                "Namespace {LINUX_NETNS_NAME} pronto; reinicie o Discord Phoenix dentro dele."
            ),
        };
    }

    if !ns_up && owner_exists {
        return LinuxStatus {
            state: VpnState::RecoveryRequired,
            owned: true,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Sessao anterior encerrada sem limpeza; use Restaurar rede.".into(),
        };
    }

    LinuxStatus {
        state: VpnState::Inactive,
        owned: false,
        active: false,
        requires_relaunch: false,
        dependencies: Vec::new(),
        message: "Tunel Linux inativo".into(),
    }
}

struct ParsedWgNet {
    setconf_body: String,
    ipv4_cidr: String,
    ipv6_cidr: String,
    dns_list: Vec<String>,
}

fn is_safe_cidr(val: &str, is_v6: bool) -> bool {
    if val.is_empty() || val.len() > 64 {
        return false;
    }
    if is_v6 {
        val.contains(':') && val.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '/')
    } else {
        val.contains('.') && val.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '/')
    }
}

fn is_safe_ip(val: &str) -> bool {
    !val.is_empty()
        && val.len() <= 64
        && val.chars().all(|c| c.is_ascii_hexdigit() || c == '.' || c == ':')
}

fn parse_wg_net_fields(profile_raw: &str) -> Result<ParsedWgNet, &'static str> {
    let mut out_lines = Vec::new();
    let mut ipv4_cidr = String::new();
    let mut ipv6_cidr = String::new();
    let mut dns_list = Vec::new();

    for raw_line in profile_raw.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with(';') {
            continue;
        }
        if trimmed.starts_with('[') {
            out_lines.push(trimmed.to_string());
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            match key.as_str() {
                "address" => {
                    for part in val.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                        if part.contains(':') && linux_kernel_has_ipv6() {
                            if ipv6_cidr.is_empty() && is_safe_cidr(part, true) {
                                ipv6_cidr = part.to_string();
                            }
                        } else if ipv4_cidr.is_empty() && is_safe_cidr(part, false) {
                            ipv4_cidr = part.to_string();
                        }
                    }
                }
                "dns" => {
                    for part in val.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                        if is_safe_ip(part) {
                            dns_list.push(part.to_string());
                        }
                    }
                }
                "allowedapps" | "disallowedapps" | "mtu" | "table" => {}
                _ => out_lines.push(format!("{key_orig} = {val}", key_orig = k.trim())),
            }
        }
    }

    if ipv4_cidr.is_empty() {
        return Err("Perfil WireGuard sem Address IPv4 valido.");
    }
    if dns_list.is_empty() {
        dns_list.push("10.2.0.1".into());
    }

    Ok(ParsedWgNet {
        setconf_body: out_lines.join("\n") + "\n",
        ipv4_cidr,
        ipv6_cidr,
        dns_list,
    })
}

fn write_mode_600(path: &Path, content: &str) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .and_then(|mut f| f.write_all(content.as_bytes()))
    }
    #[cfg(not(unix))]
    {
        fs::write(path, content)
    }
}

fn resolve_sunbird_launcher_bin() -> String {
    if let Ok(home) = std::env::var("HOME") {
        let candidate = Path::new(&home).join(".local/bin/sunbird");
        if candidate.is_file() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "sunbird".into())
}

macro_rules! wg_setconf_shell_fn {
    () => {
        r#"
apply_wg_setconf() {
  (
    set -u
    netns="$1"
    iface="$2"
    src="$3"
    etc_dir="${WG_ETC_DIR:-/etc/wireguard}"
    etc_tmp=""
    err_file=""
    cleanup_wg_tmp() {
      if [ -n "$etc_tmp" ]; then
        rm -f -- "$etc_tmp" 2>/dev/null || true
        etc_tmp=""
      fi
    }
    cleanup_all() {
      cleanup_wg_tmp
      if [ -n "$err_file" ]; then
        rm -f -- "$err_file" 2>/dev/null || true
        err_file=""
      fi
    }
    trap cleanup_all 0
    trap 'cleanup_all; exit 129' HUP
    trap 'cleanup_all; exit 130' INT
    trap 'cleanup_all; exit 143' TERM

    if [ ! -f "$src" ] || [ -L "$src" ]; then
      printf '%s\n' "Arquivo temporario WireGuard invalido ou symlink." >&2
      exit 1
    fi
    conf_data="$(cat -- "$src")" || {
      printf '%s\n' "Nao consegui ler a configuracao temporaria do WireGuard." >&2
      exit 1
    }
    if [ -z "$conf_data" ]; then
      printf '%s\n' "Configuracao temporaria do WireGuard vazia." >&2
      exit 1
    fi

    err_file="$(mktemp 2>/dev/null || true)"
    last_rc=1
    last_err=""
    open_denied=0
    redact_err() {
      printf '%s\n' "$1" | sed \
        -e 's/\([Pp][Rr][Ii][Vv][Aa][Tt][Ee][Kk][Ee][Yy][[:space:]]*=[[:space:]]*\).*/\1[REDACTED]/g' \
        -e 's/\([Pp][Rr][Ee][Ss][Hh][Aa][Rr][Ee][Dd][Kk][Ee][Yy][[:space:]]*=[[:space:]]*\).*/\1[REDACTED]/g' \
        -e "s/\(Key is not the correct length or format:[[:space:]]*'\)\([^']*\)\('\)/\1[REDACTED]\3/g"
    }
    read_err() {
      if [ -n "$err_file" ] && [ -f "$err_file" ]; then
        cat -- "$err_file" 2>/dev/null || true
      fi
    }
    is_open_error() {
      msg="$1"
      target="$2"
      case "$msg" in
        *"Unable to modify interface"*) return 1 ;;
        *"fopen:"*|*"Permission denied"*|*"Operation not permitted"*) return 0 ;;
      esac
      if [ -n "$target" ]; then
        case "$msg" in
          *"$target"*": No such file or directory"*) return 0 ;;
        esac
      fi
      return 1
    }
    try_file() {
      target="$1"
      if [ -n "$err_file" ]; then
        : > "$err_file"
        LC_ALL=C $NSRUN ip netns exec "$netns" wg setconf "$iface" "$target" 2>"$err_file"
        last_rc=$?
        last_err="$(read_err)"
      else
        LC_ALL=C $NSRUN ip netns exec "$netns" wg setconf "$iface" "$target"
        last_rc=$?
        last_err=""
      fi
      return "$last_rc"
    }
    try_stdin() {
      if [ -n "$err_file" ]; then
        : > "$err_file"
        printf '%s\n' "$conf_data" | LC_ALL=C $NSRUN ip netns exec "$netns" wg setconf "$iface" /dev/stdin 2>"$err_file"
        last_rc=$?
        last_err="$(read_err)"
      else
        printf '%s\n' "$conf_data" | LC_ALL=C $NSRUN ip netns exec "$netns" wg setconf "$iface" /dev/stdin
        last_rc=$?
        last_err=""
      fi
      return "$last_rc"
    }

    tried=0
    should_fallback=1
    if [ -n "$etc_dir" ] && [ -d "$etc_dir" ] && [ ! -L "$etc_dir" ]; then
      old_umask="$(umask)"
      umask 077
      set -C
      i=0
      while [ "$i" -lt 8 ]; do
        tok=""
        if [ -r /proc/sys/kernel/random/uuid ]; then
          tok="$(cat /proc/sys/kernel/random/uuid 2>/dev/null || true)"
        fi
        if [ -z "$tok" ]; then
          tok="$$-${i}-$(od -An -N8 -tx1 /dev/urandom 2>/dev/null | tr -d ' \n' || true)"
        fi
        tok="$(printf '%s' "$tok" | tr -cd 'A-Za-z0-9-')"
        [ -n "$tok" ] || tok="$$-${i}"
        cand="$etc_dir/golive-${tok}.conf"
        if (printf '%s\n' "$conf_data" > "$cand") 2>/dev/null; then
          etc_tmp="$cand"
          break
        fi
        i=$((i + 1))
      done
      set +C
      umask "$old_umask"
      if [ -n "$etc_tmp" ] && [ -f "$etc_tmp" ] && [ ! -L "$etc_tmp" ]; then
        tried=1
        tried_etc_path="$etc_tmp"
        if try_file "$etc_tmp"; then
          cleanup_wg_tmp
          exit 0
        fi
        cleanup_wg_tmp
        if is_open_error "$last_err" "$tried_etc_path"; then
          open_denied=1
        elif [ -n "$err_file" ]; then
          should_fallback=0
        fi
      fi
    fi

    if [ "$should_fallback" -eq 1 ]; then
      tried=1
      if try_stdin; then
        exit 0
      fi
      if is_open_error "$last_err" "/dev/stdin"; then
        open_denied=1
      elif [ -n "$err_file" ]; then
        open_denied=0
        should_fallback=0
      else
        open_denied=0
      fi
    fi

    if [ "$should_fallback" -eq 1 ]; then
      tried=1
      if try_file "$src"; then
        exit 0
      fi
      if is_open_error "$last_err" "$src"; then
        open_denied=1
      else
        open_denied=0
      fi
    fi

    if [ -n "$last_err" ]; then
      redact_err "$last_err" >&2
    fi
    if [ "$open_denied" -eq 1 ]; then
      printf '%s\n' "Dica AppArmor: o utilitario wg pode estar em modo enforce bloqueando a leitura da configuracao. Verifique dmesg/journalctl e, se confirmar negacao no perfil do wg, libere /etc/wireguard/golive-*.conf r, ou /tmp/tmp.* r, em /etc/apparmor.d/local/wg e recarregue o perfil." >&2
    fi
    [ "$tried" -eq 1 ] || printf '%s\n' "Nao foi possivel aplicar a configuracao WireGuard." >&2
    exit "${last_rc:-1}"
  )
}
"#
    };
}

#[cfg(test)]
const WG_SETCONF_SHELL_FN: &str = wg_setconf_shell_fn!();

const LINUX_UP_SCRIPT: &str = concat!(
    r#"set -eu
"#,
    wg_setconf_shell_fn!(),
    r#"
NETNS="$1"
IFACE="$2"
WG_CONF="$3"
ADDR4="$4"
ADDR6="$5"
DNS_CSV="$6"
OLD_PID="$7"
TARGET_USER="$8"
LAUNCH_BIN="$9"
SHIFT9_HOME="${10:-}"
SHIFT9_DISPLAY="${11:-}"
SHIFT9_WAYLAND="${12:-}"
SHIFT9_XDG="${13:-}"
SHIFT9_DBUS="${14:-}"
SHIFT9_PATH="${15:-/usr/local/bin:/usr/bin:/bin}"
SUNBIRD="${16}"
SUNBIRD_TRAY_PYTHON="${17}"
SUNBIRD_DISCORD_VERSION="${18}"
XDG_DATA_DIRS="${19}"
GIO="${20}"
GST="${21}"
LD_PRELOAD="$(grep -aPo '(?<=\x0LD_PRELOAD=)[^\x0]*' /proc/$(pidof -s $(basename "$LAUNCH_BIN"))/environ)"

NSRUN=""
if [ -r /proc/1/ns/net ] && command -v nsenter >/dev/null 2>&1; then
  NSRUN="nsenter --net=/proc/1/ns/net --"
fi

$NSRUN ip netns delete "$NETNS" 2>/dev/null || true
$NSRUN ip link del "$IFACE" 2>/dev/null || true
$NSRUN ip netns add "$NETNS"
$NSRUN ip -n "$NETNS" link set lo up
$NSRUN ip link add "$IFACE" type wireguard
$NSRUN ip link set "$IFACE" netns "$NETNS"
apply_wg_setconf "$NETNS" "$IFACE" "$WG_CONF"
$NSRUN ip -n "$NETNS" addr add "$ADDR4" dev "$IFACE"
if [ -n "$ADDR6" ]; then
  $NSRUN ip -n "$NETNS" addr add "$ADDR6" dev "$IFACE"
fi
$NSRUN ip -n "$NETNS" link set "$IFACE" up
$NSRUN ip -n "$NETNS" route replace default dev "$IFACE"
if [ -n "$ADDR6" ]; then
  $NSRUN ip -n "$NETNS" -6 route replace default dev "$IFACE" || true
fi

mkdir -p "/etc/netns/$NETNS"
: > "/etc/netns/$NETNS/resolv.conf"
OLD_IFS="$IFS"
IFS=','
for d in $DNS_CSV; do
  [ -n "$d" ] && printf 'nameserver %s\n' "$d" >> "/etc/netns/$NETNS/resolv.conf"
done
IFS="$OLD_IFS"

if [ -n "$OLD_PID" ] && [ -n "$TARGET_USER" ] && [ -n "$LAUNCH_BIN" ]; then
  setsid sh -c '
    NETNS="$1"; OLD_PID="$2"; TARGET_USER="$3"; LAUNCH_BIN="$4"
    H="$5"; D="$6"; W="$7"; X="$8"; B="$9"; P="${10}"
    SUNBIRD="${11}"
    SUNBIRD_DISCORD_VERSION="${12}"
    SUNBIRD_TRAY_PYTHON="${13}"
    XDG_DATA_DIRS="${14}"
    LD_PRELOAD="${15}"
    GIO="${16}"
    GST="${17}"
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
    UNCLEAN_FILE="$H/.local/share/discord-phoenix/sunbird/unclean-starts"
    if [ -f "$UNCLEAN_FILE" ]; then
      runuser -u "$TARGET_USER" -- sh -c "printf 0 > \"\$1\"" _ "$UNCLEAN_FILE" 2>/dev/null || true
    fi
    NS_PREFIX=""
    if [ -r /proc/1/ns/net ] && command -v nsenter >/dev/null 2>&1; then
      NS_PREFIX="nsenter --net=/proc/1/ns/net --"
    fi
    RELAUNCH_LOG="${X:-$H/.local/share/GoLiveBypass/sunbird-vpn}/sunbird-relaunch.log"
    exec $NS_PREFIX ip netns exec "$NETNS" runuser -u "$TARGET_USER" -- env \
      HOME="$H" DISPLAY="$D" WAYLAND_DISPLAY="$W" XDG_RUNTIME_DIR="$X" DBUS_SESSION_BUS_ADDRESS="$B" PATH="$P" \
      SUNBIRD="$SUNBIRD" SUNBIRD_DISCORD_VERSION="$SUNBIRD_DISCORD_VERSION" SUNBIRD_TRAY_PYTHON="$SUNBIRD_TRAY_PYTHON" \
      XDG_DATA_DIRS="$XDG_DATA_DIRS" LD_PRELOAD="$LD_PRELOAD" GIO_EXTRA_MODULES="$GIO" GST_PLUGIN_SYSTEM_PATH_1_0="$GST" \
      sh -c "mkdir -p \"\$(dirname \"\$2\")\" 2>/dev/null || true; exec \"\$1\" >\"\$2\" 2>&1" _ "$LAUNCH_BIN" "$RELAUNCH_LOG"
  ' _ "$NETNS" "$OLD_PID" "$TARGET_USER" "$LAUNCH_BIN" \
    "$SHIFT9_HOME" "$SHIFT9_DISPLAY" "$SHIFT9_WAYLAND" "$SHIFT9_XDG" "$SHIFT9_DBUS" "$SHIFT9_PATH" \
    "$SUNBIRD" "$SUNBIRD_DISCORD_VERSION" "$SUNBIRD_TRAY_PYTHON" "$XDG_DATA_DIRS" "$LD_PRELOAD" "$GIO" "$GST" \
    </dev/null >/dev/null 2>&1 &
fi
"#
);

const LINUX_DOWN_SCRIPT: &str = r#"set -eu
NETNS="$1"
OLD_PID="$2"
TARGET_USER="$3"
LAUNCH_BIN="$4"
H="${5:-}"
D="${6:-}"
W="${7:-}"
X="${8:-}"
B="${9:-}"
P="${10:-/usr/local/bin:/usr/bin:/bin}"
SUNBIRD="${11}"
SUNBIRD_TRAY_PYTHON="${12}"
SUNBIRD_DISCORD_VERSION="${13}"
XDG_DATA_DIRS="${14}"
GIO="${15}"
GST="${16}"
LD_PRELOAD="$(grep -aPo '(?<=\x0LD_PRELOAD=)[^\x0]*' /proc/$(pidof -s $(basename "$LAUNCH_BIN"))/environ)"

NSRUN=""
if [ -r /proc/1/ns/net ] && command -v nsenter >/dev/null 2>&1; then
  NSRUN="nsenter --net=/proc/1/ns/net --"
fi

$NSRUN ip netns delete "$NETNS" 2>/dev/null || true
$NSRUN ip link del wg-sunbird0 2>/dev/null || true
rm -f "/etc/netns/$NETNS/resolv.conf" 2>/dev/null || true
rmdir "/etc/netns/$NETNS" 2>/dev/null || true

if [ -n "$OLD_PID" ] && [ -n "$TARGET_USER" ] && [ -n "$LAUNCH_BIN" ]; then
  setsid sh -c '
    OLD_PID="$1"; TARGET_USER="$2"; LAUNCH_BIN="$3"
    H="$4"; D="$5"; W="$6"; X="$7"; B="$8"; P="$9"
    SUNBIRD="${10}"
    SUNBIRD_DISCORD_VERSION="${11}"
    SUNBIRD_TRAY_PYTHON="${12}"
    XDG_DATA_DIRS="${13}"
    LD_PRELOAD="${14}"
    GIO="${15}"
    GST="${16}"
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
    UNCLEAN_FILE="$H/.local/share/discord-phoenix/sunbird/unclean-starts"
    if [ -f "$UNCLEAN_FILE" ]; then
      runuser -u "$TARGET_USER" -- sh -c "printf 0 > \"\$1\"" _ "$UNCLEAN_FILE" 2>/dev/null || true
    fi
    NS_PREFIX=""
    if [ -r /proc/1/ns/net ] && command -v nsenter >/dev/null 2>&1; then
      NS_PREFIX="nsenter --net=/proc/1/ns/net --"
    fi
    RELAUNCH_LOG="${X:-$H/.local/share/GoLiveBypass/sunbird-vpn}/sunbird-relaunch.log"
    exec $NS_PREFIX runuser -u "$TARGET_USER" -- env \
      HOME="$H" DISPLAY="$D" WAYLAND_DISPLAY="$W" XDG_RUNTIME_DIR="$X" DBUS_SESSION_BUS_ADDRESS="$B" PATH="$P" \
      SUNBIRD="$SUNBIRD" SUNBIRD_DISCORD_VERSION="$SUNBIRD_DISCORD_VERSION" SUNBIRD_TRAY_PYTHON="$SUNBIRD_TRAY_PYTHON" \
      XDG_DATA_DIRS="$XDG_DATA_DIRS" LD_PRELOAD="$LD_PRELOAD" GIO_EXTRA_MODULES="$GIO" GST_PLUGIN_SYSTEM_PATH_1_0="$GST" \
      sh -c "mkdir -p \"\$(dirname \"\$2\")\" 2>/dev/null || true; exec \"\$1\" >\"\$2\" 2>&1" _ "$LAUNCH_BIN" "$RELAUNCH_LOG"
  ' _ "$OLD_PID" "$TARGET_USER" "$LAUNCH_BIN" "$H" "$D" "$W" "$X" "$B" "$P" \
    "$SUNBIRD" "$SUNBIRD_DISCORD_VERSION" "$SUNBIRD_TRAY_PYTHON" "$XDG_DATA_DIRS" "$LD_PRELOAD" "$GIO" "$GST" \
    </dev/null >/dev/null 2>&1 &
fi
"#;

pub fn parse_no_new_privs(status_text: &str) -> bool {
    status_text.lines().any(|line| {
        let trimmed = line.trim();
        trimmed
            .strip_prefix("NoNewPrivs:")
            .map(|val| val.trim() == "1")
            .unwrap_or(false)
    })
}

pub fn is_process_no_new_privs() -> bool {
    #[cfg(target_os = "linux")]
    {
        fs::read_to_string("/proc/self/status")
            .map(|content| parse_no_new_privs(&content))
            .unwrap_or(false)
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

const SYSTEMD_ENV_KEYS: &[&str] = &[
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "PATH",
];

fn systemd_run_prefix_with_env(extra_env: &[(&str, &str)]) -> Vec<String> {
    // KillMode=process evita que o systemd --user mate ou congele o cgroup do processo
    // desacoplado (setsid) que relanca o Discord Phoenix apos sudo/pkexec encerrar.
    let mut args: Vec<String> = vec![
        "--user".into(),
        "--collect".into(),
        "--quiet".into(),
        "--wait".into(),
        "--pipe".into(),
        "-p".into(),
        "KillMode=process".into(),
    ];
    for key in SYSTEMD_ENV_KEYS {
        if let Some((_, val)) = extra_env.iter().find(|(k, _)| k == key) {
            if !val.is_empty() {
                args.push(format!("--setenv={key}={val}"));
            }
            continue;
        }
        if let Ok(val) = std::env::var(key) {
            if !val.is_empty() {
                args.push(format!("--setenv={key}={val}"));
            }
        }
    }
    for (k, v) in extra_env {
        if !SYSTEMD_ENV_KEYS.contains(k) && !v.is_empty() {
            args.push(format!("--setenv={k}={v}"));
        }
    }
    args.push("--".into());
    args
}

fn build_pkexec_command(
    no_new_privs: bool,
    has_systemd_run: bool,
    has_setsid: bool,
    script_path: &Path,
    args: &[&str],
) -> Result<(String, Vec<String>), String> {
    let script_str = script_path.to_string_lossy().into_owned();
    if no_new_privs {
        if !has_systemd_run {
            return Err(
                "O processo atual esta com NoNewPrivs ativo (impede o setuid do pkexec). Garanta que 'systemd-run --user' esta disponivel na sessao do usuario e tente de novo."
                    .into(),
            );
        }
        let mut cmd_args = systemd_run_prefix_with_env(&[]);
        cmd_args.extend(["pkexec".into(), "sh".into(), script_str]);
        cmd_args.extend(args.iter().map(|s| (*s).to_string()));
        return Ok(("systemd-run".into(), cmd_args));
    }

    if has_setsid {
        let mut cmd_args: Vec<String> = vec!["-w".into(), "pkexec".into(), "sh".into(), script_str];
        cmd_args.extend(args.iter().map(|s| (*s).to_string()));
        Ok(("setsid".into(), cmd_args))
    } else {
        let mut cmd_args: Vec<String> = vec!["sh".into(), script_str];
        cmd_args.extend(args.iter().map(|s| (*s).to_string()));
        Ok(("pkexec".into(), cmd_args))
    }
}

const TERMINAL_PKEXEC_WRAPPER: &str =
    "#!/bin/sh\nrc_file=\"$1\"\nshift\npkexec sh \"$@\"\nrc=$?\nprintf '%s' \"$rc\" > \"$rc_file\"\nexit \"$rc\"\n";

fn build_terminal_pkexec_command(
    term: &str,
    flag: &str,
    wrapper_path: &Path,
    rc_file: &Path,
    no_new_privs: bool,
    has_systemd_run: bool,
    script_path: &Path,
    args: &[&str],
) -> Result<(String, Vec<String>), String> {
    if no_new_privs && !has_systemd_run {
        return Err(
            "O processo atual esta com NoNewPrivs ativo e 'systemd-run --user' nao esta disponivel para abrir o terminal de autorizacao."
                .into(),
        );
    }

    let wrapper_str = wrapper_path.to_string_lossy().into_owned();
    let rc_str = rc_file.to_string_lossy().into_owned();
    let script_str = script_path.to_string_lossy().into_owned();
    let mut term_args: Vec<String> = vec![
        flag.into(),
        "sh".into(),
        wrapper_str,
        rc_str,
        script_str,
    ];
    term_args.extend(args.iter().map(|s| (*s).to_string()));

    if no_new_privs {
        let mut wrapped = systemd_run_prefix_with_env(&[]);
        wrapped.push(term.into());
        wrapped.extend(term_args);
        Ok(("systemd-run".into(), wrapped))
    } else {
        Ok((term.into(), term_args))
    }
}

fn build_sudo_askpass_command(
    askpass_path: &Path,
    no_new_privs: bool,
    has_systemd_run: bool,
    script_path: &Path,
    args: &[&str],
) -> Option<(String, Vec<String>)> {
    let askpass_str = askpass_path.to_string_lossy().into_owned();
    let script_str = script_path.to_string_lossy().into_owned();
    if no_new_privs {
        if !has_systemd_run {
            return None;
        }
        let mut cmd_args = systemd_run_prefix_with_env(&[("SUDO_ASKPASS", &askpass_str)]);
        cmd_args.extend(["sudo".into(), "-A".into(), "sh".into(), script_str]);
        cmd_args.extend(args.iter().map(|s| (*s).to_string()));
        return Some(("systemd-run".into(), cmd_args));
    }

    let mut cmd_args: Vec<String> = vec!["-A".into(), "sh".into(), script_str];
    cmd_args.extend(args.iter().map(|s| (*s).to_string()));
    Some(("sudo".into(), cmd_args))
}

fn should_fallback_from_pkexec(stderr: &str, status_code: Option<i32>) -> bool {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("pkexec must be setuid root") || lower.contains("no_new_privs") {
        return false;
    }
    lower.contains("textual authentication agent")
        || lower.contains("/dev/tty")
        || lower.contains("no authentication agent")
        || lower.contains("not authorized")
        || status_code == Some(127)
}

#[cfg(not(target_os = "windows"))]
fn build_sudo_askpass_script() -> Option<String> {
    let fallback = if command_exists("zenity") {
        "exec zenity --password --title=\"GoLiveBypass — Autenticacao sudo\""
    } else if command_exists("kdialog") {
        "exec kdialog --password \"GoLiveBypass — Digite sua senha sudo:\""
    } else {
        ""
    };

    if command_exists("python3") {
        let css = crate::prompt::GTK_DARK_CSS;
        let fallback_block = if fallback.is_empty() {
            "exit \"$rc\"".to_string()
        } else {
            format!("if [ \"$rc\" -eq 2 ]; then\n  {fallback}\nfi\nexit \"$rc\"")
        };
        return Some(format!(
            r#"#!/bin/sh
python3 -I - <<'PYEOF'
import sys
try:
    import gi
    gi.require_version("Gtk", "3.0")
    from gi.repository import Gtk, Gdk
except Exception:
    sys.exit(2)

CSS = '''{css}'''
provider = Gtk.CssProvider()
provider.load_from_data(CSS.encode("utf-8"))
Gtk.StyleContext.add_provider_for_screen(
    Gdk.Screen.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
)

win = Gtk.Window(title="GoLiveBypass")
win.get_style_context().add_class("golive-win")
win.set_default_size(400, -1)
win.set_resizable(False)
win.set_position(Gtk.WindowPosition.CENTER)
win.set_keep_above(True)
win.set_border_width(14)

card = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
card.get_style_context().add_class("golive-card")
win.add(card)

hdr = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
t = Gtk.Label(label="Autorização necessária")
t.set_xalign(0.0)
t.get_style_context().add_class("golive-title")
s = Gtk.Label(label="Digite sua senha sudo para gerenciar o túnel de rede isolado.")
s.set_xalign(0.0)
s.set_line_wrap(True)
s.get_style_context().add_class("golive-subtitle")
hdr.pack_start(t, False, False, 0)
hdr.pack_start(s, False, False, 0)
card.pack_start(hdr, False, False, 0)

lbl = Gtk.Label(label="Senha do sistema")
lbl.set_xalign(0.0)
lbl.get_style_context().add_class("golive-label")
card.pack_start(lbl, False, False, 0)

pw = Gtk.Entry()
pw.set_visibility(False)
pw.set_invisible_char("•")
pw.get_style_context().add_class("golive-input")
card.pack_start(pw, False, False, 0)

btns = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
btns.set_halign(Gtk.Align.END)
btns.set_margin_top(4)
cancel = Gtk.Button(label="Cancelar")
cancel.get_style_context().add_class("golive-btn-secondary")
ok = Gtk.Button(label="Autorizar")
ok.get_style_context().add_class("golive-btn-primary")
btns.pack_start(cancel, False, False, 0)
btns.pack_start(ok, False, False, 0)
card.pack_start(btns, False, False, 0)

res = {{"ok": False}}

def submit(*_):
    res["ok"] = True
    Gtk.main_quit()

def abort(*_):
    Gtk.main_quit()

ok.connect("clicked", submit)
pw.connect("activate", submit)
cancel.connect("clicked", abort)
win.connect("delete-event", lambda *_: (abort(), True)[1])
win.connect("key-press-event", lambda _w, e: (abort(), True)[1] if e.keyval == Gdk.KEY_Escape else False)

win.show_all()
pw.grab_focus()
Gtk.main()

if not res["ok"]:
    sys.exit(1)
sys.stdout.write(pw.get_text() + "\n")
sys.stdout.flush()
PYEOF
rc=$?
{fallback_block}
"#
        ));
    }

    if fallback.is_empty() {
        None
    } else {
        Some(format!("#!/bin/sh\n{fallback}\n"))
    }
}

#[cfg(target_os = "windows")]
fn build_sudo_askpass_script() -> Option<String> {
    None
}

fn try_sudo_askpass(data_dir: &Path, script_path: &Path, args: &[&str]) -> Option<Result<(), String>> {
    if !command_exists("sudo") {
        return None;
    }
    let askpass_cmd = build_sudo_askpass_script()?;

    let askpass_path = data_dir.join(format!("sunbird-askpass-{}.sh", std::process::id()));
    #[cfg(unix)]
    let wrote = {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o700)
            .open(&askpass_path)
            .and_then(|mut f| f.write_all(askpass_cmd.as_bytes()))
            .is_ok()
    };
    #[cfg(not(unix))]
    let wrote = fs::write(&askpass_path, askpass_cmd).is_ok();
    if !wrote {
        return None;
    }

    let no_new_privs = is_process_no_new_privs();
    let has_systemd_run = command_exists("systemd-run");
    let Some((prog, full_args)) = build_sudo_askpass_command(
        &askpass_path,
        no_new_privs,
        has_systemd_run,
        script_path,
        args,
    ) else {
        let _ = fs::remove_file(&askpass_path);
        return None;
    };
    let mut cmd = Command::new(&prog);
    if prog == "sudo" {
        cmd.env("SUDO_ASKPASS", &askpass_path);
    }
    let out = cmd.args(&full_args).output();
    let _ = fs::remove_file(&askpass_path);

    match out {
        Ok(res) if res.status.success() => Some(Ok(())),
        Ok(res) => {
            let err = String::from_utf8_lossy(&res.stderr).trim().to_string();
            Some(Err(if err.is_empty() {
                "Autenticacao sudo cancelada ou falhou.".into()
            } else {
                err
            }))
        }
        Err(e) => Some(Err(format!("Falha ao executar sudo -A: {e}"))),
    }
}

fn try_terminal_pkexec(data_dir: &Path, script_path: &Path, args: &[&str]) -> Option<Result<(), String>> {
    let term_flag: (&str, &str) = if command_exists("kitty") {
        ("kitty", "-e")
    } else if command_exists("alacritty") {
        ("alacritty", "-e")
    } else if command_exists("foot") {
        ("foot", "-e")
    } else if command_exists("xterm") {
        ("xterm", "-e")
    } else {
        return None;
    };

    let _ = fs::create_dir_all(data_dir);
    let rc_file = data_dir.join(format!("sunbird-term-rc-{}.txt", std::process::id()));
    let wrapper_path = data_dir.join(format!("sunbird-term-wrap-{}.sh", std::process::id()));
    let _ = fs::remove_file(&rc_file);
    if write_mode_600(&wrapper_path, TERMINAL_PKEXEC_WRAPPER).is_err() {
        return None;
    }

    let (prog, cmd_args) = match build_terminal_pkexec_command(
        term_flag.0,
        term_flag.1,
        &wrapper_path,
        &rc_file,
        is_process_no_new_privs(),
        command_exists("systemd-run"),
        script_path,
        args,
    ) {
        Ok(spec) => spec,
        Err(err) => {
            let _ = fs::remove_file(&wrapper_path);
            return Some(Err(err));
        }
    };

    let out = Command::new(&prog).args(&cmd_args).output();
    let recorded_rc = fs::read_to_string(&rc_file)
        .ok()
        .and_then(|s| s.trim().parse::<i32>().ok());
    let _ = fs::remove_file(&rc_file);
    let _ = fs::remove_file(&wrapper_path);

    match out {
        Ok(res) if res.status.success() && recorded_rc == Some(0) => Some(Ok(())),
        Ok(res) => {
            let err = String::from_utf8_lossy(&res.stderr).trim().to_string();
            let detail = match recorded_rc {
                Some(126) => "Autorizacao no terminal cancelada pelo usuario.".into(),
                Some(127) => "Falha ao autorizar pkexec no terminal (codigo 127).".into(),
                Some(code) => format!("Comando privilegiado no terminal falhou (codigo {code})."),
                None if !err.is_empty() => err,
                None => "Autorizacao no terminal cancelada ou falhou.".into(),
            };
            Some(Err(detail))
        }
        Err(e) => Some(Err(format!("Falha ao abrir terminal ({}): {e}", term_flag.0))),
    }
}

fn has_graphical_polkit_agent() -> bool {
    let Ok(entries) = fs::read_dir("/proc") else {
        return false;
    };
    // /proc/<pid>/comm e truncado em 15 bytes pelo kernel.
    const AGENTS: &[&str] = &[
        "polkit-gnome",
        "polkit-kde",
        "lxpolkit",
        "lxqt-policykit",
        "hyprpolkitagent",
        "mate-polkit",
        "polkit-mate",
        "xfce-polkit",
        "soteria",
        "pantheon-agent",
        "io.elementary.",
        "gnome-shell",
        "cinnamon",
        "cosmic-osd",
    ];
    for entry in entries.flatten() {
        let name = entry.file_name();
        let s = name.to_string_lossy();
        if !s.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        if let Ok(comm) = fs::read_to_string(entry.path().join("comm")) {
            let lower = comm.trim().to_ascii_lowercase();
            if AGENTS.iter().any(|agent| lower.contains(agent)) {
                return true;
            }
        }
    }
    false
}

fn is_explicit_user_cancel(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("cancelad") || lower.contains("dismissed") || lower.contains("no password was provided")
}

fn run_privileged_script(data_dir: &Path, script: &str, args: &[&str]) -> Result<(), String> {
    let _ = fs::create_dir_all(data_dir);
    let script_path = data_dir.join(format!("sunbird-priv-{}.sh", std::process::id()));
    write_mode_600(&script_path, script)
        .map_err(|e| format!("Falha ao gravar script privilegiado temporario: {e}"))?;

    let result = (|| -> Result<(), String> {
        if !has_graphical_polkit_agent() {
            if let Some(res) = try_sudo_askpass(data_dir, &script_path, args) {
                match res {
                    Ok(()) => return Ok(()),
                    Err(err) if is_explicit_user_cancel(&err) => return Err(err),
                    Err(err) => {
                        log_line("warn", "linux", &format!("sudo -A falhou, tentando pkexec: {err}"));
                    }
                }
            }
        }

        if command_exists("pkexec") {
            let no_new_privs = is_process_no_new_privs();
            let has_systemd_run = command_exists("systemd-run");
            let has_setsid = command_exists("setsid");
            let (prog, full_args) =
                build_pkexec_command(no_new_privs, has_systemd_run, has_setsid, &script_path, args)?;
            let output = Command::new(&prog)
                .args(&full_args)
                .stdin(std::process::Stdio::null())
                .output();
            match output {
                Ok(res) if res.status.success() => return Ok(()),
                Ok(res) => {
                    let stderr = String::from_utf8_lossy(&res.stderr).trim().to_string();
                    log_line("warn", "linux", &format!("pkexec falhou: {stderr}"));
                    if !should_fallback_from_pkexec(&stderr, res.status.code()) {
                        let lower = stderr.to_ascii_lowercase();
                        if lower.contains("pkexec must be setuid root") || lower.contains("no_new_privs") {
                            return Err(
                                "O processo atual esta com NoNewPrivs ativo (impede o setuid do pkexec). Garanta que 'systemd-run --user' esta disponivel na sessao do usuario e tente de novo."
                                    .into(),
                            );
                        }
                        return Err(if stderr.is_empty() {
                            "Autorizacao pkexec cancelada ou falhou.".into()
                        } else {
                            stderr
                        });
                    }
                }
                Err(err) => {
                    log_line("warn", "linux", &format!("Erro ao iniciar pkexec: {err}"));
                }
            }
        }

        if let Some(res) = try_sudo_askpass(data_dir, &script_path, args) {
            match res {
                Ok(()) => return Ok(()),
                Err(err) if is_explicit_user_cancel(&err) => return Err(err),
                Err(err) => {
                    log_line("warn", "linux", &format!("sudo -A falhou no fallback, tentando terminal: {err}"));
                }
            }
        }
        if let Some(res) = try_terminal_pkexec(data_dir, &script_path, args) {
            return res;
        }
        Err("Nenhum agente polkit grafico, zenity/kdialog ou terminal suportado encontrado para autorizar.".into())
    })();

    let _ = fs::remove_file(&script_path);
    result
}

pub fn activate_linux(profile_raw: &str, data_dir: &Path) -> LinuxStatus {
    let status = inspect_linux_status(data_dir);
    if status.state == VpnState::DependencyMissing {
        return status;
    }

    if let Err(err) = validate_wireguard_profile(profile_raw) {
        return LinuxStatus {
            state: VpnState::Inactive,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: err.into(),
        };
    }

    let parsed = match parse_wg_net_fields(profile_raw) {
        Ok(p) => p,
        Err(err) => {
            return LinuxStatus {
                state: VpnState::Inactive,
                owned: false,
                active: false,
                requires_relaunch: false,
                dependencies: Vec::new(),
                message: err.into(),
            };
        }
    };

    if fs::create_dir_all(data_dir).is_err() {
        return LinuxStatus {
            state: VpnState::RecoveryRequired,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Falha ao criar diretorio de estado Linux.".into(),
        };
    }

    let conf_path = sunbird_profile_path(data_dir);
    let wg_conf_path = data_dir.join("sunbird-wg.conf");
    if write_mode_600(&conf_path, profile_raw).is_err()
        || write_mode_600(&wg_conf_path, &parsed.setconf_body).is_err()
    {
        return LinuxStatus {
            state: VpnState::RecoveryRequired,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Falha ao gravar perfil WireGuard Linux.".into(),
        };
    }

    let in_ns = current_pid_in_sunbird_netns();
    let target_user = std::env::var("USER").unwrap_or_default();
    let launch_bin = resolve_sunbird_launcher_bin();
    let old_pid = std::process::id().to_string();
    let dns_csv = parsed.dns_list.join(",");
    let wg_conf_str = wg_conf_path.to_string_lossy();
    let env_home = std::env::var("HOME").unwrap_or_default();
    let env_display = std::env::var("DISPLAY").unwrap_or_default();
    let env_wayland = std::env::var("WAYLAND_DISPLAY").unwrap_or_default();
    let env_xdg = std::env::var("XDG_RUNTIME_DIR").unwrap_or_default();
    let env_dbus = std::env::var("DBUS_SESSION_BUS_ADDRESS").unwrap_or_default();
    let env_path = std::env::var("PATH").unwrap_or_else(|_| "/usr/local/bin:/usr/bin:/bin".into());
    let env_sunbird = std::env::var("SUNBIRD").unwrap_or_default();
    let env_sunbird_tray_python = std::env::var("SUNBIRD_TRAY_PYTHON").unwrap_or_default();
    let env_sunbird_discord_version = std::env::var("SUNBIRD_DISCORD_VERSION").unwrap_or_default();
    let env_xdg_data = std::env::var("XDG_DATA_DIRS").unwrap_or_default();
    let env_gio = std::env::var("GIO_EXTRA_MODULES").unwrap_or_default();
    let env_gst = std::env::var("GST_PLUGIN_SYSTEM_PATH_1_0").unwrap_or_default();

    let args = [
        LINUX_NETNS_NAME,
        LINUX_IFACE_NAME,
        wg_conf_str.as_ref(),
        parsed.ipv4_cidr.as_str(),
        parsed.ipv6_cidr.as_str(),
        dns_csv.as_str(),
        old_pid.as_str(),
        target_user.as_str(),
        launch_bin.as_str(),
        env_home.as_str(),
        env_display.as_str(),
        env_wayland.as_str(),
        env_xdg.as_str(),
        env_dbus.as_str(),
        env_path.as_str(),
        env_sunbird.as_str(),
        env_sunbird_tray_python.as_str(),
        env_sunbird_discord_version.as_str(),
        env_xdg_data.as_str(),
        env_gio.as_str(),
        env_gst.as_str(),
    ];

    let owner_json = format!(
        "{{\"kind\":\"golivebypass-sunbird-vpn\",\"pid\":{},\"namespace\":\"{}\",\"interfaceName\":\"{}\"}}",
        std::process::id(),
        LINUX_NETNS_NAME,
        LINUX_IFACE_NAME,
    );
    let _ = fs::write(owner_marker_path(data_dir), owner_json);

    let priv_res = run_privileged_script(data_dir, LINUX_UP_SCRIPT, &args);
    let _ = fs::remove_file(&wg_conf_path);
    if let Err(err) = priv_res {
        if !in_ns {
            let _ = fs::remove_file(owner_marker_path(data_dir));
        }
        return LinuxStatus {
            state: if in_ns { VpnState::Active } else { VpnState::Inactive },
            owned: in_ns,
            active: in_ns,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: format!("Falha ao subir tunel Linux: {err}"),
        };
    }

    log_line(
        "info",
        "linux",
        &format!("Tunel WireGuard criado em {LINUX_NETNS_NAME} ({})", parsed.ipv4_cidr),
    );

    LinuxStatus {
        state: VpnState::RestartPending,
        owned: true,
        active: false,
        requires_relaunch: true,
        dependencies: Vec::new(),
        message: format!(
            "Tunel criado em {LINUX_NETNS_NAME}! Reiniciando Discord Phoenix dentro do tunel..."
        ),
    }
}

pub fn deactivate_linux(data_dir: &Path) -> LinuxStatus {
    let owner_exists = owner_marker_path(data_dir).is_file();
    if !owner_exists && current_pid_in_host_netns() && !netns_exists() {
        return LinuxStatus {
            state: VpnState::Inactive,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Nenhum tunel gerenciado pelo plugin no Linux".into(),
        };
    }

    if netns_exists() || !current_pid_in_host_netns() {
        let need_relaunch = current_pid_in_sunbird_netns() || !current_pid_in_host_netns();
        let target_user = std::env::var("USER").unwrap_or_default();
        let launch_bin = if need_relaunch {
            resolve_sunbird_launcher_bin()
        } else {
            String::new()
        };
        let old_pid = if need_relaunch {
            std::process::id().to_string()
        } else {
            String::new()
        };
        let env_home = std::env::var("HOME").unwrap_or_default();
        let env_display = std::env::var("DISPLAY").unwrap_or_default();
        let env_wayland = std::env::var("WAYLAND_DISPLAY").unwrap_or_default();
        let env_xdg = std::env::var("XDG_RUNTIME_DIR").unwrap_or_default();
        let env_dbus = std::env::var("DBUS_SESSION_BUS_ADDRESS").unwrap_or_default();
        let env_path = std::env::var("PATH").unwrap_or_else(|_| "/usr/local/bin:/usr/bin:/bin".into());
        let env_sunbird = std::env::var("SUNBIRD").unwrap_or_default();
        let env_sunbird_tray_python = std::env::var("SUNBIRD_TRAY_PYTHON").unwrap_or_default();
        let env_sunbird_discord_version = std::env::var("SUNBIRD_DISCORD_VERSION").unwrap_or_default();
        let env_xdg_data = std::env::var("XDG_DATA_DIRS").unwrap_or_default();
        let env_gio = std::env::var("GIO_EXTRA_MODULES").unwrap_or_default();
        let env_gst = std::env::var("GST_PLUGIN_SYSTEM_PATH_1_0").unwrap_or_default();

        let args = [
            LINUX_NETNS_NAME,
            old_pid.as_str(),
            target_user.as_str(),
            launch_bin.as_str(),
            env_home.as_str(),
            env_display.as_str(),
            env_wayland.as_str(),
            env_xdg.as_str(),
            env_dbus.as_str(),
            env_path.as_str(),
            env_sunbird.as_str(),
            env_sunbird_tray_python.as_str(),
            env_sunbird_discord_version.as_str(),
            env_xdg_data.as_str(),
            env_gio.as_str(),
            env_gst.as_str(),
        ];
        if let Err(err) = run_privileged_script(data_dir, LINUX_DOWN_SCRIPT, &args) {
            if netns_exists() {
                return LinuxStatus {
                    state: VpnState::RecoveryRequired,
                    owned: true,
                    active: current_pid_in_sunbird_netns(),
                    requires_relaunch: false,
                    dependencies: Vec::new(),
                    message: format!("Nao foi possivel remover o namespace Linux: {err}"),
                };
            }
        }
    }
    let _ = fs::remove_file(owner_marker_path(data_dir));
    log_line("info", "linux", "Estado Linux limpo");

    LinuxStatus {
        state: VpnState::Inactive,
        owned: false,
        active: false,
        requires_relaunch: false,
        dependencies: Vec::new(),
        message: "Tunel Linux encerrado".into(),
    }
}

const LINUX_RECOVER_SCRIPT: &str = concat!(
    r#"set -eu
"#,
    wg_setconf_shell_fn!(),
    r#"
NETNS="$1"
IFACE="$2"
WG_CONF="$3"
ACTIVE_CONF="$4"
STAGING_CONF="$5"
SESSION_FILE="$6"
CONFGEN_BIN="$7"
OWNER_JSON="$8"
OWNER_PAYLOAD="$9"
shift 9
TARGET_USER="$1"
LAUNCH_BIN="$2"
OLD_PID="$3"
USERNAME="$4"
EXCL_COUNTRIES="$5"
COUNTRY="$6"
FREE_ONLY="$7"
EXCL_SERVERS="$8"
LAST_ROUTE_JSON="$9"
shift 9
ENV_HOME="${1:-}"
ENV_DISPLAY="${2:-}"
ENV_WAYLAND="${3:-}"
ENV_XDG="${4:-}"
ENV_DBUS="${5:-}"
ENV_PATH="${6:-/usr/local/bin:/usr/bin:/bin}"

NSRUN=""
if [ -r /proc/1/ns/net ] && command -v nsenter >/dev/null 2>&1; then
  NSRUN="nsenter --net=/proc/1/ns/net --"
fi

relaunch_with_ns() {
  USE_NETNS="$1"
  if [ -n "$OLD_PID" ] && [ -n "$TARGET_USER" ] && [ -n "$LAUNCH_BIN" ]; then
    setsid sh -c '
      USE_NETNS="$1"; NETNS="$2"; OLD_PID="$3"; TARGET_USER="$4"; LAUNCH_BIN="$5"
      H="$6"; D="$7"; W="$8"; X="$9"; B="${10}"; P="${11}"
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
      UNCLEAN_FILE="$H/.local/share/discord-phoenix/sunbird/unclean-starts"
      if [ -f "$UNCLEAN_FILE" ]; then
        runuser -u "$TARGET_USER" -- sh -c "printf 0 > \"\$1\"" _ "$UNCLEAN_FILE" 2>/dev/null || true
      fi
      NS_PREFIX=""
      if [ -r /proc/1/ns/net ] && command -v nsenter >/dev/null 2>&1; then
        NS_PREFIX="nsenter --net=/proc/1/ns/net --"
      fi
      RELAUNCH_LOG="${X:-$H/.local/share/GoLiveBypass/sunbird-vpn}/sunbird-relaunch.log"
      if [ "$USE_NETNS" = "1" ]; then
        exec $NS_PREFIX ip netns exec "$NETNS" runuser -u "$TARGET_USER" -- env \
          HOME="$H" DISPLAY="$D" WAYLAND_DISPLAY="$W" XDG_RUNTIME_DIR="$X" DBUS_SESSION_BUS_ADDRESS="$B" PATH="$P" \
          sh -c "mkdir -p \"\$(dirname \"\$2\")\" 2>/dev/null || true; exec \"\$1\" >\"\$2\" 2>&1" _ "$LAUNCH_BIN" "$RELAUNCH_LOG"
      else
        exec $NS_PREFIX runuser -u "$TARGET_USER" -- env \
          HOME="$H" DISPLAY="$D" WAYLAND_DISPLAY="$W" XDG_RUNTIME_DIR="$X" DBUS_SESSION_BUS_ADDRESS="$B" PATH="$P" \
          sh -c "mkdir -p \"\$(dirname \"\$2\")\" 2>/dev/null || true; exec \"\$1\" >\"\$2\" 2>&1" _ "$LAUNCH_BIN" "$RELAUNCH_LOG"
      fi
    ' _ "$USE_NETNS" "$NETNS" "$OLD_PID" "$TARGET_USER" "$LAUNCH_BIN" \
      "$ENV_HOME" "$ENV_DISPLAY" "$ENV_WAYLAND" "$ENV_XDG" "$ENV_DBUS" "$ENV_PATH" \
      </dev/null >/dev/null 2>&1 &
  fi
}

$NSRUN ip netns delete "$NETNS" 2>/dev/null || true
$NSRUN ip link del "$IFACE" 2>/dev/null || true
rm -f "/etc/netns/$NETNS/resolv.conf" 2>/dev/null || true
rmdir "/etc/netns/$NETNS" 2>/dev/null || true

CONFGEN_OUT="$STAGING_CONF.out"
PARSED_META="$STAGING_CONF.meta"
rm -f "$STAGING_CONF" "$CONFGEN_OUT" "$PARSED_META"

set -- "$CONFGEN_BIN" -output "$STAGING_CONF" -session-file "$SESSION_FILE" \
  -exclude-countries "$EXCL_COUNTRIES" -auto-ping -speed-test -require-discord -ipv6 -json
if [ -n "$USERNAME" ]; then
  set -- "$@" -username "$USERNAME"
fi
if [ -n "$COUNTRY" ]; then
  set -- "$@" -countries "$COUNTRY"
fi
if [ "$FREE_ONLY" = "1" ]; then
  set -- "$@" -free-only
fi
if [ -n "$EXCL_SERVERS" ]; then
  set -- "$@" -exclude-servers "$EXCL_SERVERS"
fi

if ! $NSRUN runuser -u "$TARGET_USER" -- env HOME="$ENV_HOME" PATH="$ENV_PATH" "$@" >"$CONFGEN_OUT" 2>&1 \
   || [ ! -s "$STAGING_CONF" ]; then
  rm -f "$STAGING_CONF" "$CONFGEN_OUT" "$PARSED_META" "$ACTIVE_CONF" "$OWNER_JSON" "$LAST_ROUTE_JSON"
  relaunch_with_ns 0
  exit 1
fi

umask 077
if ! awk -v wg_out="$WG_CONF" -v meta_out="$PARSED_META" '
  BEGIN { ipv4=""; ipv6=""; dns=""; body="" }
  /^[[:space:]]*$/ || /^[[:space:]]*[#;]/ { next }
  /^[[:space:]]*\[/ {
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", $0)
    body = body $0 "\n"
    next
  }
  {
    idx = index($0, "=")
    if (idx == 0) next
    k = substr($0, 1, idx - 1)
    v = substr($0, idx + 1)
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", k)
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", v)
    kl = tolower(k)
    if (kl == "address") {
      n = split(v, parts, ",")
      for (i = 1; i <= n; i++) {
        p = parts[i]
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", p)
        if (p == "") continue
        if (index(p, ":") > 0) {
          if (ipv6 == "" && p ~ /^[0-9a-fA-F:\/]+$/ && length(p) <= 64) ipv6 = p
        } else {
          if (ipv4 == "" && p ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(\/[0-9]+)?$/ && length(p) <= 64) ipv4 = p
        }
      }
      next
    }
    if (kl == "dns") {
      n = split(v, parts, ",")
      for (i = 1; i <= n; i++) {
        p = parts[i]
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", p)
        if (p ~ /^[0-9a-fA-F.:]+$/ && length(p) <= 64) {
          dns = (dns == "" ? p : dns "," p)
        }
      }
      next
    }
    if (kl == "allowedapps" || kl == "disallowedapps" || kl == "mtu" || kl == "table" \
        || kl == "postup" || kl == "preup" || kl == "postdown" || kl == "predown") {
      next
    }
    body = body k " = " v "\n"
  }
  END {
    if (ipv4 == "" || body == "") exit 1
    if (dns == "") dns = "10.2.0.1"
    printf "%s", body > wg_out
    close(wg_out)
    printf "%s|%s|%s\n", ipv4, ipv6, dns > meta_out
    close(meta_out)
  }
' "$STAGING_CONF"; then
  rm -f "$STAGING_CONF" "$CONFGEN_OUT" "$PARSED_META" "$OWNER_JSON"
  relaunch_with_ns 0
  exit 1
fi

chmod 600 "$WG_CONF" 2>/dev/null || true
IFS='|' read -r ADDR4 ADDR6 DNS_CSV < "$PARSED_META"
rm -f "$PARSED_META"

if [ -z "$ADDR4" ]; then
  rm -f "$STAGING_CONF" "$CONFGEN_OUT" "$OWNER_JSON"
  relaunch_with_ns 0
  exit 1
fi

runuser -u "$TARGET_USER" -- cp "$STAGING_CONF" "$ACTIVE_CONF" 2>/dev/null || cp "$STAGING_CONF" "$ACTIVE_CONF"
chmod 600 "$ACTIVE_CONF" 2>/dev/null || true
rm -f "$STAGING_CONF"

ROUTE_INFO=$(awk '
  /"server"[[:space:]]*:[[:space:]]*"/ {
    srv = $0
    sub(/.*"server"[[:space:]]*:[[:space:]]*"/, "", srv)
    sub(/".*/, "", srv)
    cc = ""
    if (match($0, /"country"[[:space:]]*:[[:space:]]*"[^"]*"/)) {
      cc = substr($0, RSTART, RLENGTH)
      sub(/.*"country"[[:space:]]*:[[:space:]]*"/, "", cc)
      sub(/".*/, "", cc)
    }
    gsub(/[^A-Za-z0-9#_-]/, "", srv)
    gsub(/[^A-Za-z0-9_-]/, "", cc)
    if (srv != "") res = srv "|" cc
  }
  END { if (res != "") print res }
' "$CONFGEN_OUT")
rm -f "$CONFGEN_OUT"

if [ -n "$ROUTE_INFO" ]; then
  NEW_SRV="${ROUTE_INFO%%|*}"
  NEW_CC="${ROUTE_INFO#*|}"
  NEW_ROUTE_JSON=$(printf '{"server":"%s","country":"%s"}' "$NEW_SRV" "$NEW_CC")
  runuser -u "$TARGET_USER" -- sh -c 'printf "%s\n" "$2" > "$1"' _ "$LAST_ROUTE_JSON" "$NEW_ROUTE_JSON" 2>/dev/null || true
fi

bring_up_recovered_netns() {
  $NSRUN ip netns add "$NETNS"
  $NSRUN ip -n "$NETNS" link set lo up
  $NSRUN ip link add "$IFACE" type wireguard
  $NSRUN ip link set "$IFACE" netns "$NETNS"
  apply_wg_setconf "$NETNS" "$IFACE" "$WG_CONF"
  $NSRUN ip -n "$NETNS" addr add "$ADDR4" dev "$IFACE"
  if [ -n "$ADDR6" ]; then
    $NSRUN ip -n "$NETNS" addr add "$ADDR6" dev "$IFACE"
  fi
  $NSRUN ip -n "$NETNS" link set "$IFACE" up
  $NSRUN ip -n "$NETNS" route replace default dev "$IFACE"
  if [ -n "$ADDR6" ]; then
    $NSRUN ip -n "$NETNS" -6 route replace default dev "$IFACE" || true
  fi
  mkdir -p "/etc/netns/$NETNS"
  : > "/etc/netns/$NETNS/resolv.conf"
  OLD_IFS="$IFS"
  IFS=','
  for d in $DNS_CSV; do
    [ -n "$d" ] && printf 'nameserver %s\n' "$d" >> "/etc/netns/$NETNS/resolv.conf"
  done
  IFS="$OLD_IFS"
}

if ! bring_up_recovered_netns; then
  rm -f "$WG_CONF" "$OWNER_JSON" 2>/dev/null || true
  $NSRUN ip netns delete "$NETNS" 2>/dev/null || true
  $NSRUN ip link del "$IFACE" 2>/dev/null || true
  rm -f "/etc/netns/$NETNS/resolv.conf" 2>/dev/null || true
  rmdir "/etc/netns/$NETNS" 2>/dev/null || true
  relaunch_with_ns 0
  exit 1
fi
rm -f "$WG_CONF" 2>/dev/null || true
runuser -u "$TARGET_USER" -- sh -c 'printf "%s" "$2" > "$1"' _ "$OWNER_JSON" "$OWNER_PAYLOAD" 2>/dev/null || printf "%s" "$OWNER_PAYLOAD" > "$OWNER_JSON"

relaunch_with_ns 1
"#
);

pub fn recover_blocked_route_linux(
    data_dir: &Path,
    confgen_bin: &Path,
    username: &str,
    exclude_countries: &str,
    country: &str,
    free_only: bool,
    exclude_servers: &str,
) -> LinuxStatus {
    let missing = missing_linux_dependencies();
    if !missing.is_empty() {
        return LinuxStatus {
            state: VpnState::DependencyMissing,
            owned: false,
            active: false,
            requires_relaunch: false,
            dependencies: missing,
            message: "Dependencias Linux ausentes para o namespace WireGuard".into(),
        };
    }

    if let Err(err) = fs::create_dir_all(data_dir) {
        return LinuxStatus {
            state: VpnState::Inactive,
            owned: false,
            active: current_pid_in_sunbird_netns(),
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: format!("Falha ao preparar pasta de dados: {err}"),
        };
    }

    let target_user = std::env::var("USER").unwrap_or_default();
    if target_user.trim().is_empty() {
        return LinuxStatus {
            state: VpnState::Inactive,
            owned: false,
            active: current_pid_in_sunbird_netns(),
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Usuario Linux nao identificado para trocar a rota.".into(),
        };
    }

    let clean_country = country.trim();
    if !clean_country.is_empty()
        && (clean_country.starts_with('-')
            || !clean_country
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == ','))
    {
        return LinuxStatus {
            state: VpnState::Inactive,
            owned: false,
            active: current_pid_in_sunbird_netns(),
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: "Codigo de pais invalido.".into(),
        };
    }

    let wg_conf = data_dir.join("sunbird-wg.conf");
    let active_conf = sunbird_profile_path(data_dir);
    let staging_conf = data_dir.join("sunbird-staging.conf");
    let session_file = data_dir.join("proton-session.json");
    let owner_json = owner_marker_path(data_dir);
    let last_route_json = data_dir.join("last-route.json");

    let launch_bin = resolve_sunbird_launcher_bin();
    let old_pid = std::process::id().to_string();
    let env_home = std::env::var("HOME").unwrap_or_default();
    let env_display = std::env::var("DISPLAY").unwrap_or_default();
    let env_wayland = std::env::var("WAYLAND_DISPLAY").unwrap_or_default();
    let env_xdg = std::env::var("XDG_RUNTIME_DIR").unwrap_or_default();
    let env_dbus = std::env::var("DBUS_SESSION_BUS_ADDRESS").unwrap_or_default();
    let env_path = std::env::var("PATH").unwrap_or_else(|_| "/usr/local/bin:/usr/bin:/bin".into());

    let owner_payload = format!(
        "{{\"kind\":\"golivebypass-sunbird-vpn\",\"pid\":{},\"namespace\":\"{}\",\"interfaceName\":\"{}\"}}",
        std::process::id(),
        LINUX_NETNS_NAME,
        LINUX_IFACE_NAME,
    );

    let wg_conf_str = wg_conf.to_string_lossy();
    let active_conf_str = active_conf.to_string_lossy();
    let staging_conf_str = staging_conf.to_string_lossy();
    let session_file_str = session_file.to_string_lossy();
    let confgen_str = confgen_bin.to_string_lossy();
    let owner_json_str = owner_json.to_string_lossy();
    let last_route_str = last_route_json.to_string_lossy();
    let free_only_flag = if free_only { "1" } else { "0" };

    let args = [
        LINUX_NETNS_NAME,
        LINUX_IFACE_NAME,
        wg_conf_str.as_ref(),
        active_conf_str.as_ref(),
        staging_conf_str.as_ref(),
        session_file_str.as_ref(),
        confgen_str.as_ref(),
        owner_json_str.as_ref(),
        owner_payload.as_str(),
        target_user.as_str(),
        launch_bin.as_str(),
        old_pid.as_str(),
        username,
        exclude_countries,
        clean_country,
        free_only_flag,
        exclude_servers,
        last_route_str.as_ref(),
        env_home.as_str(),
        env_display.as_str(),
        env_wayland.as_str(),
        env_xdg.as_str(),
        env_dbus.as_str(),
        env_path.as_str(),
    ];

    if let Err(err) = run_privileged_script(data_dir, LINUX_RECOVER_SCRIPT, &args) {
        return LinuxStatus {
            state: if current_pid_in_sunbird_netns() {
                VpnState::Active
            } else {
                VpnState::Inactive
            },
            owned: netns_exists(),
            active: current_pid_in_sunbird_netns(),
            requires_relaunch: false,
            dependencies: Vec::new(),
            message: format!("Falha ao trocar rota bloqueada: {err}"),
        };
    }

    log_line(
        "info",
        "linux",
        "Rota bloqueada substituida automaticamente; reiniciando Discord Phoenix no novo tunel.",
    );

    LinuxStatus {
        state: VpnState::RestartPending,
        owned: true,
        active: false,
        requires_relaunch: true,
        dependencies: Vec::new(),
        message: "Rota trocada; reiniciando Discord Phoenix...".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_reports_inactive_in_fresh_temp_dir() {
        let dir = std::env::temp_dir().join(format!("sunbird-linux-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let st = inspect_linux_status(&dir);
        assert!(matches!(st.state, VpnState::Inactive | VpnState::DependencyMissing));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_wg_fields_and_strips_non_wg_keys() {
        let sample = "[Interface]\nPrivateKey = abc\nAddress = 10.2.0.2/32, fc00::2/128\nDNS = 10.2.0.1\n\n[Peer]\nPublicKey = def\nEndpoint = 1.2.3.4:51820\nAllowedIPs = 0.0.0.0/0\n";
        let parsed = parse_wg_net_fields(sample).unwrap();
        assert_eq!(parsed.ipv4_cidr, "10.2.0.2/32");
        if linux_kernel_has_ipv6() {
            assert_eq!(parsed.ipv6_cidr, "fc00::2/128");
        }
        assert_eq!(parsed.dns_list, vec!["10.2.0.1"]);
        assert!(!parsed.setconf_body.contains("Address"));
        assert!(!parsed.setconf_body.contains("DNS"));
        assert!(parsed.setconf_body.contains("PrivateKey = abc"));
    }

    #[test]
    fn detects_headless_pkexec_agent_error() {
        assert!(should_fallback_from_pkexec(
            "Error creating textual authentication agent: Error opening current controlling terminal (`/dev/tty`)",
            Some(127),
        ));
        assert!(!should_fallback_from_pkexec("Request dismissed", Some(126)));
    }

    #[test]
    fn linux_scripts_support_host_nsenter_and_clean_relaunch() {
        assert!(LINUX_UP_SCRIPT.contains("nsenter --net=/proc/1/ns/net --"));
        assert!(LINUX_UP_SCRIPT.contains("ip netns delete \"$NETNS\""));
        assert!(LINUX_UP_SCRIPT.contains("ip link del \"$IFACE\""));
        assert!(LINUX_UP_SCRIPT.contains("apply_wg_setconf \"$NETNS\" \"$IFACE\" \"$WG_CONF\""));
        assert!(LINUX_RECOVER_SCRIPT.contains("apply_wg_setconf \"$NETNS\" \"$IFACE\" \"$WG_CONF\""));
        assert!(LINUX_DOWN_SCRIPT.contains("nsenter --net=/proc/1/ns/net --"));
    }

    #[test]
    fn parses_no_new_privs_from_proc_status() {
        assert!(parse_no_new_privs("Name:\tdiscord\nNoNewPrivs:\t1\nSeccomp:\t2\n"));
        assert!(!parse_no_new_privs("Name:\tdiscord\nNoNewPrivs:\t0\n"));
        assert!(!parse_no_new_privs("Name:\tdiscord\n"));
    }

    #[test]
    fn builds_pkexec_and_terminal_commands_for_no_new_privs() {
        let script_path = Path::new("/tmp/priv.sh");
        let (prog, args) = build_pkexec_command(true, true, true, script_path, &["a"]).unwrap();
        assert_eq!(prog, "systemd-run");
        assert_eq!(
            &args[..7],
            &["--user", "--collect", "--quiet", "--wait", "--pipe", "-p", "KillMode=process"]
        );
        let sep = args.iter().position(|a| a == "--").unwrap();
        assert_eq!(args[sep + 1], "pkexec");
        assert_eq!(args[sep + 2], "sh");
        assert_eq!(args[sep + 3], "/tmp/priv.sh");
        assert!(!args.iter().any(|a| a.contains("${")), "systemd-run nao deve receber $VAR inline");

        let err = build_pkexec_command(true, false, true, script_path, &[]).unwrap_err();
        assert!(err.contains("NoNewPrivs") && err.contains("systemd-run"));

        let wrap_path = Path::new("/tmp/wrap.sh");
        let rc_path = Path::new("/tmp/rc.txt");
        let (tprog, targs) =
            build_terminal_pkexec_command("alacritty", "-e", wrap_path, rc_path, true, true, script_path, &["x"])
                .unwrap();
        assert_eq!(tprog, "systemd-run");
        let tsep = targs.iter().position(|a| a == "--").unwrap();
        assert_eq!(targs[tsep + 1], "alacritty");
        assert_eq!(targs[tsep + 3], "sh");
        assert_eq!(targs[tsep + 4], "/tmp/wrap.sh");
        assert!(
            build_terminal_pkexec_command("alacritty", "-e", wrap_path, rc_path, true, false, script_path, &[])
                .is_err()
        );

        let prefix = systemd_run_prefix_with_env(&[("DISPLAY", ":0"), ("WAYLAND_DISPLAY", "wayland-1")]);
        assert!(prefix.iter().any(|a| a == "KillMode=process"));
        assert!(prefix.iter().any(|a| a == "--setenv=DISPLAY=:0"));
        assert!(prefix.iter().any(|a| a == "--setenv=WAYLAND_DISPLAY=wayland-1"));

        let (sprog, sargs) =
            build_sudo_askpass_command(Path::new("/tmp/ask.sh"), true, true, script_path, &[])
                .unwrap();
        assert_eq!(sprog, "systemd-run");
        assert!(sargs.iter().any(|a| a == "--setenv=SUDO_ASKPASS=/tmp/ask.sh"));
        assert!(sargs.iter().any(|a| a == "sudo"));
        assert!(sargs.iter().any(|a| a == "/tmp/priv.sh"));
        assert!(build_sudo_askpass_command(Path::new("/tmp/ask.sh"), true, false, script_path, &[]).is_none());

        assert!(!should_fallback_from_pkexec("pkexec must be setuid root", Some(127)));
    }

    #[cfg(unix)]
    #[test]
    fn terminal_pkexec_wrapper_does_not_report_false_success_when_pkexec_returns_126() {
        use std::os::unix::fs::PermissionsExt;

        let root = std::env::temp_dir().join(format!("sunbird-term-rc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let bin_dir = root.join("bin");
        fs::create_dir_all(&bin_dir).unwrap();

        // Terminal mock que executa o comando após -e mas SEMPRE retorna exit 0 (como xterm/alacritty)
        let term_mock = bin_dir.join("xterm");
        fs::write(&term_mock, "#!/bin/sh\nshift\n\"$@\"\nexit 0\n").unwrap();
        fs::set_permissions(&term_mock, fs::Permissions::from_mode(0o755)).unwrap();

        // pkexec mock que retorna 126 (cancelado pelo usuario)
        let pkexec_mock = bin_dir.join("pkexec");
        fs::write(&pkexec_mock, "#!/bin/sh\nexit 126\n").unwrap();
        fs::set_permissions(&pkexec_mock, fs::Permissions::from_mode(0o755)).unwrap();

        let wrap_file = root.join("wrap.sh");
        fs::write(&wrap_file, TERMINAL_PKEXEC_WRAPPER).unwrap();
        let priv_script = root.join("priv.sh");
        fs::write(&priv_script, "echo never\n").unwrap();
        let rc_file = root.join("rc.txt");
        let (prog, args) = build_terminal_pkexec_command(
            term_mock.to_str().unwrap(),
            "-e",
            &wrap_file,
            &rc_file,
            false,
            false,
            &priv_script,
            &[],
        )
        .unwrap();

        let path_env = format!("{}:{}", bin_dir.display(), std::env::var("PATH").unwrap_or_default());
        let out = Command::new(&prog).args(&args).env("PATH", &path_env).output().unwrap();
        assert!(out.status.success(), "terminal mock sai com 0");
        assert_eq!(fs::read_to_string(&rc_file).unwrap().trim(), "126");

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn apply_wg_setconf_falls_back_to_stdin_on_apparmor_and_redacts_secrets() {
        use std::os::unix::fs::PermissionsExt;

        let root = std::env::temp_dir().join(format!("sunbird-wg-apparmor-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let bin_dir = root.join("bin");
        let etc_dir = root.join("etc-wg");
        fs::create_dir_all(&bin_dir).unwrap();
        fs::create_dir_all(&etc_dir).unwrap();

        let conf_file = root.join("user-wg.conf");
        fs::write(&conf_file, "[Interface]\nPrivateKey = SUPERSECRETKEY123\n[Peer]\nPublicKey = PUB\n").unwrap();

        let ip_mock = bin_dir.join("ip");
        fs::write(
            &ip_mock,
            "#!/bin/sh\n# ip netns exec <ns> wg setconf <iface> <target>\nshift 3\nexec \"$@\"\n",
        )
        .unwrap();
        fs::set_permissions(&ip_mock, fs::Permissions::from_mode(0o755)).unwrap();

        // Caso 1: bloqueia etc_dir com fopen: Permission denied, mas aceita /dev/stdin
        let wg_mock = bin_dir.join("wg");
        let stdin_capture = root.join("stdin-captured.conf");
        fs::write(
            &wg_mock,
            format!(
                "#!/bin/sh\ntarget=\"$3\"\nif [ \"$target\" = \"/dev/stdin\" ]; then\n  cat > \"{}\"\n  exit 0\nfi\necho \"fopen: Permission denied\" >&2\nexit 1\n",
                stdin_capture.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&wg_mock, fs::Permissions::from_mode(0o755)).unwrap();

        let runner = format!(
            "set -eu\nNSRUN=\"\"\n{}\napply_wg_setconf glb-test wg0 \"{}\"\n",
            WG_SETCONF_SHELL_FN,
            conf_file.display()
        );
        let path_env = format!("{}:{}", bin_dir.display(), std::env::var("PATH").unwrap_or_default());
        let out = Command::new("sh")
            .args(["-c", &runner])
            .env("PATH", &path_env)
            .env("WG_ETC_DIR", &etc_dir)
            .output()
            .unwrap();
        assert!(out.status.success(), "stderr: {}", String::from_utf8_lossy(&out.stderr));
        let captured = fs::read_to_string(&stdin_capture).unwrap();
        assert!(captured.contains("PrivateKey = SUPERSECRETKEY123"));
        // Garante que nenhum temporario ficou em etc_dir
        assert_eq!(fs::read_dir(&etc_dir).unwrap().count(), 0);

        // Caso 2: todos os caminhos negados -> imprime dica AppArmor e redige PrivateKey e Key is not the correct length or format
        fs::write(
            &wg_mock,
            "#!/bin/sh\necho \"fopen: Permission denied (PrivateKey = SUPERSECRETKEY123) Key is not the correct length or format: 'RAWKEY999'\" >&2\nexit 1\n",
        )
        .unwrap();
        let out2 = Command::new("sh")
            .args(["-c", &runner])
            .env("PATH", &path_env)
            .env("WG_ETC_DIR", &etc_dir)
            .output()
            .unwrap();
        assert!(!out2.status.success());
        let err2 = String::from_utf8_lossy(&out2.stderr);
        assert!(err2.contains("Dica AppArmor"), "stderr: {err2}");
        assert!(!err2.contains("SUPERSECRETKEY123"), "vazou segredo: {err2}");
        assert!(!err2.contains("RAWKEY999"), "vazou chave em parse_key: {err2}");

        // Caso 3: /etc/wireguard e /dev/stdin negados, mas $src funciona (verifica LC_ALL=C e 3o fallback)
        fs::write(
            &wg_mock,
            format!(
                "#!/bin/sh\ntarget=\"$3\"\nif [ \"$target\" = \"{}\" ] && [ \"$LC_ALL\" = \"C\" ]; then\n  exit 0\nfi\necho \"fopen: Permission denied\" >&2\nexit 1\n",
                conf_file.display()
            ),
        )
        .unwrap();
        let out3 = Command::new("sh")
            .args(["-c", &runner])
            .env("PATH", &path_env)
            .env("WG_ETC_DIR", &etc_dir)
            .output()
            .unwrap();
        assert!(out3.status.success(), "3o fallback com LC_ALL=C deveria suceder: {}", String::from_utf8_lossy(&out3.stderr));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recover_script_rolls_back_and_relaunches_host_on_wg_failure() {
        assert!(LINUX_RECOVER_SCRIPT.contains("bring_up_recovered_netns()"));
        assert!(LINUX_RECOVER_SCRIPT.contains("if ! bring_up_recovered_netns; then"));
        assert!(LINUX_RECOVER_SCRIPT.contains("relaunch_with_ns 0"));
        assert!(LINUX_DOWN_SCRIPT.contains("rm -f \"/etc/netns/$NETNS/resolv.conf\""));
        assert!(!LINUX_UP_SCRIPT.contains("/tmp/sunbird-relaunch.log"));
        assert!(!LINUX_DOWN_SCRIPT.contains("/tmp/sunbird-relaunch.log"));
        assert!(!LINUX_RECOVER_SCRIPT.contains("/tmp/sunbird-relaunch.log"));
    }

    #[test]
    fn intentional_relaunch_clears_sunbird_unclean_starts_safemode() {
        for script in [LINUX_UP_SCRIPT, LINUX_DOWN_SCRIPT] {
            assert!(script.contains("unclean-starts"));
            assert!(script.contains(
                "runuser -u \"$TARGET_USER\" -- sh -c \"printf 0 > \\\"\\$1\\\"\" _ \"$UNCLEAN_FILE\""
            ));
        }
    }

    #[cfg(unix)]
    #[test]
    fn linux_relaunch_scripts_execute_setsid_kill_and_launch_without_quote_breakage() {
        use std::os::unix::fs::PermissionsExt;
        use std::process::Stdio;
        use std::time::{Duration, Instant};

        let root = std::env::temp_dir().join(format!("sunbird-relaunch-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let bin_dir = root.join("bin");
        let home_dir = root.join("home");
        let unclean_dir = home_dir.join(".local/share/discord-phoenix/sunbird");
        fs::create_dir_all(&bin_dir).unwrap();
        fs::create_dir_all(&unclean_dir).unwrap();

        let write_exe = |name: &str, body: &str| {
            let p = bin_dir.join(name);
            fs::write(&p, body).unwrap();
            let mut perms = fs::metadata(&p).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&p, perms).unwrap();
            p
        };

        // Simula setsid/nsenter/ip/runuser sem precisar de root e preserva o PATH com os mocks.
        write_exe("setsid", "#!/bin/sh\nexec \"$@\"\n");
        write_exe(
            "nsenter",
            "#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = \"--\" ]; then shift; break; fi\n  shift\ndone\nexec \"$@\"\n",
        );
        write_exe(
            "ip",
            "#!/bin/sh\nif [ \"$1\" = \"netns\" ] && [ \"$2\" = \"exec\" ]; then shift 3; exec \"$@\"; fi\nexit 0\n",
        );
        write_exe(
            "runuser",
            "#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = \"--\" ]; then shift; break; fi\n  shift\ndone\nexec \"$@\"\n",
        );

        let launched_marker = root.join("launched.txt");
        let launch_bin = write_exe(
            "sunbird-mock",
            &format!("#!/bin/sh\nprintf 'launched' > \"{}\"\n", launched_marker.display()),
        );

        let path_with_mocks = format!(
            "{}:{}",
            bin_dir.display(),
            std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into())
        );

        for (label, script, is_up) in [("up", LINUX_UP_SCRIPT, true), ("down", LINUX_DOWN_SCRIPT, false)] {
            // 1. Sintaxe do script completo
            let mut syntax = Command::new("sh")
                .arg("-n")
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            {
                use std::io::Write;
                syntax.stdin.as_mut().unwrap().write_all(script.as_bytes()).unwrap();
            }
            assert!(syntax.wait().unwrap().success(), "{label} script falhou em sh -n");

            // 2. Executa o bloco de relaunch com um processo dummy vivo e unclean-starts="2"
            let _ = fs::remove_file(&launched_marker);
            let unclean_file = unclean_dir.join("unclean-starts");
            fs::write(&unclean_file, "2").unwrap();

            let mut dummy = Command::new("sleep").arg("30").spawn().unwrap();
            let dummy_pid = dummy.id().to_string();

            let relaunch_idx = script
                .find("if [ -n \"$OLD_PID\" ]")
                .expect("bloco de relaunch ausente");
            let relaunch_block = &script[relaunch_idx..];

            let wrapper = if is_up {
                format!(
                    "set -eu\nNETNS=\"$1\"; OLD_PID=\"$2\"; TARGET_USER=\"$3\"; LAUNCH_BIN=\"$4\"\n\
                     SHIFT9_HOME=\"$5\"; SHIFT9_DISPLAY=\"$6\"; SHIFT9_WAYLAND=\"$7\"; SHIFT9_XDG=\"$8\"; SHIFT9_DBUS=\"$9\"; SHIFT9_PATH=\"${{10}}\"\n\
                     {relaunch_block}"
                )
            } else {
                format!(
                    "set -eu\nOLD_PID=\"$1\"; TARGET_USER=\"$2\"; LAUNCH_BIN=\"$3\"\n\
                     H=\"$4\"; D=\"$5\"; W=\"$6\"; X=\"$7\"; B=\"$8\"; P=\"$9\"\n\
                     {relaunch_block}"
                )
            };

            let mut cmd = Command::new("sh");
            cmd.arg("-c")
                .arg(&wrapper)
                .arg("test-relaunch")
                .env("PATH", &path_with_mocks);
            if is_up {
                cmd.args([
                    "golivebypass-sunbird",
                    dummy_pid.as_str(),
                    "testuser",
                    launch_bin.to_str().unwrap(),
                    home_dir.to_str().unwrap(),
                    ":0",
                    "wayland-1",
                    "/run/user/1000",
                    "unix:path=/run/user/1000/bus",
                    path_with_mocks.as_str(),
                ]);
            } else {
                cmd.args([
                    dummy_pid.as_str(),
                    "testuser",
                    launch_bin.to_str().unwrap(),
                    home_dir.to_str().unwrap(),
                    ":0",
                    "wayland-1",
                    "/run/user/1000",
                    "unix:path=/run/user/1000/bus",
                    path_with_mocks.as_str(),
                ]);
            }

            let status = cmd.status().unwrap();
            assert!(status.success(), "{label} bloco de relaunch falhou ao iniciar");

            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline && !launched_marker.is_file() {
                std::thread::sleep(Duration::from_millis(50));
            }
            let _ = dummy.wait();

            assert!(
                launched_marker.is_file(),
                "{label} nao relancou LAUNCH_BIN (possivel erro de aspas no setsid sh -c)"
            );
            assert_eq!(
                fs::read_to_string(&unclean_file).unwrap(),
                "0",
                "{label} nao zerou unclean-starts"
            );
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn askpass_and_relaunch_latency_regressions() {
        assert!(!LINUX_UP_SCRIPT.contains("sleep 0.8"));
        assert!(!LINUX_DOWN_SCRIPT.contains("sleep 0.8"));
        assert!(LINUX_UP_SCRIPT.contains("sleep 0.12"));
        assert!(LINUX_DOWN_SCRIPT.contains("sleep 0.12"));
        assert!(LINUX_UP_SCRIPT.contains("sleep 0.05"));
        assert!(LINUX_DOWN_SCRIPT.contains("sleep 0.05"));
        if let Some(script) = build_sudo_askpass_script() {
            assert!(script.starts_with("#!/bin/sh\n"));
            assert!(script.contains("Autorização necessária") || script.contains("zenity") || script.contains("kdialog"));
        }
    }

    #[cfg(unix)]
    #[test]
    fn linux_recover_script_replaces_blocked_route_and_relaunches_cleanly() {
        use std::os::unix::fs::PermissionsExt;
        use std::process::Stdio;
        use std::time::{Duration, Instant};

        let root = std::env::temp_dir().join(format!("sunbird-recover-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let bin_dir = root.join("bin");
        let data_dir = root.join("data");
        let home_dir = root.join("home");
        let unclean_dir = home_dir.join(".local/share/discord-phoenix/sunbird");
        fs::create_dir_all(&bin_dir).unwrap();
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(&unclean_dir).unwrap();

        let write_exe = |name: &str, body: &str| {
            let p = bin_dir.join(name);
            fs::write(&p, body).unwrap();
            let mut perms = fs::metadata(&p).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&p, perms).unwrap();
            p
        };

        write_exe(
            "ip",
            "#!/bin/sh\nprintf 'ip %s\\n' \"$*\" >> \"$(dirname \"$0\")/../ops.log\"\nexit 0\n",
        );
        write_exe(
            "wg",
            "#!/bin/sh\nprintf 'wg %s\\n' \"$*\" >> \"$(dirname \"$0\")/../ops.log\"\nexit 0\n",
        );
        write_exe(
            "runuser",
            "#!/bin/sh\nwhile [ \"$#\" -gt 0 ]; do\n  case \"$1\" in\n    -u) shift 2 ;; \n    --) shift; break ;; \n    *) shift ;; \n  esac\ndone\nexec \"$@\"\n",
        );
        let launch_marker = root.join("launched-netns.txt");
        let launch_bin = write_exe(
            "mock-sunbird",
            &format!("#!/bin/sh\nprintf 'launched\\n' > \"{}\"\n", launch_marker.display()),
        );
        let confgen_bin = write_exe(
            "mock-confgen",
            "#!/bin/sh\nprintf '%s\\n' \"$*\" > \"$(dirname \"$0\")/../confgen-args.txt\"\nout=\"\"\nwhile [ \"$#\" -gt 0 ]; do\n  if [ \"$1\" = \"-output\" ]; then out=\"$2\"; shift 2; continue; fi\n  shift\ndone\nprintf '[Interface]\\nPrivateKey = newkey\\nAddress = 10.2.0.2/32, 2a07:b944::2:2/128\\nDNS = 10.2.0.1\\nPostUp = evil\\n[Peer]\\nPublicKey = pub\\nEndpoint = 5.6.7.8:51820\\n' > \"$out\"\nprintf '{\"success\":true,\"server\":\"US-FREE#145\",\"country\":\"US\"}\\n'\nexit 0\n",
        );

        let etc_netns = root.join("etc-netns-unused");
        fs::create_dir_all(&etc_netns).unwrap();
        // Usa netns fake apenas testando que sh -n compila e o fluxo sem /etc/netns falha fechado sem tocar host /etc
        let syntax = Command::new("sh")
            .arg("-n")
            .arg("-c")
            .arg(LINUX_RECOVER_SCRIPT)
            .status()
            .unwrap();
        assert!(syntax.success(), "LINUX_RECOVER_SCRIPT deve ter sintaxe POSIX valida");

        // Simula caminho de falha do confgen -> limpeza e relaunch em modo host
        let fail_confgen = write_exe("mock-confgen-fail", "#!/bin/sh\nexit 1\n");
        let unclean_file = unclean_dir.join("unclean-starts");
        fs::write(&unclean_file, "2").unwrap();
        fs::write(data_dir.join("sunbird-owner.json"), "{}").unwrap();
        fs::write(data_dir.join("sunbird-active.conf"), "old").unwrap();

        let mut dummy = Command::new("sh")
            .arg("-c")
            .arg("sleep 30")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let dummy_pid = dummy.id().to_string();

        let base_path = std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into());
        let path_with_mocks = format!("{}:{}", bin_dir.display(), base_path);
        let wg_conf = data_dir.join("sunbird-wg.conf");
        let active_conf = data_dir.join("sunbird-active.conf");
        let staging_conf = data_dir.join("sunbird-staging.conf");
        let session_file = data_dir.join("proton-session.json");
        let owner_json = data_dir.join("sunbird-owner.json");
        let last_route = data_dir.join("last-route.json");

        let status = Command::new("sh")
            .env("PATH", &path_with_mocks)
            .arg("-c")
            .arg(LINUX_RECOVER_SCRIPT)
            .arg("golive-test")
            .args([
                "golivebypass-sunbird",
                "wg-sunbird0",
                wg_conf.to_str().unwrap(),
                active_conf.to_str().unwrap(),
                staging_conf.to_str().unwrap(),
                session_file.to_str().unwrap(),
                fail_confgen.to_str().unwrap(),
                owner_json.to_str().unwrap(),
                "{\"kind\":\"test\"}",
                "testuser",
                launch_bin.to_str().unwrap(),
                dummy_pid.as_str(),
                "alice",
                "BR",
                "",
                "1",
                "US-FREE#95",
                last_route.to_str().unwrap(),
                home_dir.to_str().unwrap(),
                ":0",
                "wayland-1",
                "/run/user/1000",
                "unix:path=/run/user/1000/bus",
                path_with_mocks.as_str(),
            ])
            .status()
            .unwrap();
        assert!(!status.success(), "falha do confgen deve retornar exit != 0");
        assert!(!owner_json.exists(), "owner marker deve ser removido na falha");
        assert!(!active_conf.exists(), "cache bloqueado deve permanecer removido");

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline && !launch_marker.is_file() {
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = dummy.wait();
        assert!(launch_marker.is_file(), "relaunch fallback no host deve rodar na falha");
        assert_eq!(fs::read_to_string(&unclean_file).unwrap(), "0");

        // Confirma que awk extrai campos seguros e filtra PostUp no script
        let awk_check = LINUX_RECOVER_SCRIPT.contains("kl == \"postup\"")
            && confgen_bin.is_file();
        assert!(awk_check);

        let _ = fs::remove_dir_all(&root);
    }
}
