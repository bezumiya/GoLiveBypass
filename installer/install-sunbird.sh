#!/bin/sh
# GoLiveBypass (Sunbird / Discord Phoenix) — Instalador Linux x64 (1 comando)
# Uso recomendado:
#   curl -fsSL https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/install-sunbird.sh | sh

set -eu

main() {
  REPO="bezumiya/GoLiveBypass"
  CHANNEL="auto"
  TARGET_TAG=""
  SUNBIRD_DIR=""
  DATA_DIR=""
  NO_LAUNCH=0
  GITHUB_API_BASE="${GOLIVE_SUNBIRD_API_BASE:-https://api.github.com}"

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --repo)
        REPO="${2:-}"
        shift 2
        ;;
      --channel)
        CHANNEL="${2:-}"
        shift 2
        ;;
      --tag)
        TARGET_TAG="${2:-}"
        shift 2
        ;;
      --sunbird-dir)
        SUNBIRD_DIR="${2:-}"
        shift 2
        ;;
      --data-dir)
        DATA_DIR="${2:-}"
        shift 2
        ;;
      --no-launch)
        NO_LAUNCH=1
        shift
        ;;
      -h|--help)
        cat <<'EOF'
GoLiveBypass Sunbird — Instalador Linux x64

Opções:
  --channel auto|stable|beta   Canal da release (padrão: auto)
  --tag TAG                    Tag específica (ex.: sunbird-v0.1.0-beta-2)
  --repo OWNER/REPO            Repositório permitido (padrão: bezumiya/GoLiveBypass)
  --sunbird-dir DIR            Pasta do Sunbird (sobrescreve detecção)
  --data-dir DIR               Pasta de dados VPN (sobrescreve padrão)
  --no-launch                  Não pergunta/inicia o Sunbird no final
EOF
        return 0
        ;;
      *)
        printf '[GoLiveBypass] Opção desconhecida: %s\n' "$1" >&2
        return 1
        ;;
    esac
  done

  case "$REPO" in
    "bezumiya/GoLiveBypass"|"pdl-clay/GoLiveBypass") ;;
    *)
      printf '[GoLiveBypass] Repositório recusado pela política de segurança: %s\n' "$REPO" >&2
      return 1
      ;;
  esac

  case "$CHANNEL" in
    auto|stable|beta) ;;
    *)
      printf '[GoLiveBypass] Canal inválido (use auto, stable ou beta): %s\n' "$CHANNEL" >&2
      return 1
      ;;
  esac

  if [ -n "$TARGET_TAG" ]; then
    case "$TARGET_TAG" in
      sunbird-v*) ;;
      *)
        printf '[GoLiveBypass] Tag inválida para Sunbird: %s\n' "$TARGET_TAG" >&2
        return 1
        ;;
    esac
  fi

  for dep in curl sha256sum python3; do
    if ! command -v "$dep" >/dev/null 2>&1; then
      printf '[GoLiveBypass] Dependência obrigatória ausente para instalar: %s\n' "$dep" >&2
      return 1
    fi
  done

  XDG_BASE="${XDG_DATA_HOME:-$HOME/.local/share}"
  if [ -z "$SUNBIRD_DIR" ]; then
    if [ -d "$XDG_BASE/discord-phoenix/sunbird" ]; then
      SUNBIRD_DIR="$XDG_BASE/discord-phoenix/sunbird"
    elif [ -d "$HOME/.local/share/discord-phoenix/sunbird" ]; then
      SUNBIRD_DIR="$HOME/.local/share/discord-phoenix/sunbird"
    else
      SUNBIRD_DIR="$XDG_BASE/discord-phoenix/sunbird"
    fi
  fi
  if [ -z "$DATA_DIR" ]; then
    DATA_DIR="$XDG_BASE/GoLiveBypass/sunbird-vpn"
  fi

  TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/golive-sunbird-install.XXXXXX")
  cleanup() {
    rm -rf "$TMP_DIR"
  }
  trap cleanup EXIT INT TERM

  RELEASES_JSON="$TMP_DIR/releases.json"
  API_URL="${GITHUB_API_BASE%/}/repos/${REPO}/releases?per_page=30"

  printf '[GoLiveBypass] Buscando última versão do Sunbird (%s · canal=%s)...\n' "$REPO" "$CHANNEL"
  curl -fsSL --proto '=https' --proto-redir '=https' \
    -H 'Accept: application/vnd.github+json' \
    -H 'User-Agent: GoLiveBypass-Sunbird-Installer/1.0' \
    "$API_URL" -o "$RELEASES_JSON" </dev/null

  META_ENV="$TMP_DIR/selected.env"
  python3 - "$RELEASES_JSON" "$REPO" "$CHANNEL" "$TARGET_TAG" "$META_ENV" <<'PYEOF'
import json, re, shlex, sys

releases_path, repo, channel, target_tag, out_path = sys.argv[1:6]
with open(releases_path, "r", encoding="utf-8") as f:
    releases = json.load(f)

if not isinstance(releases, list):
    raise SystemExit("Resposta inválida da API de releases.")

SUNBIRD_RE = re.compile(r"^sunbird-v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$")
V2_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$")

def parse_ver(tag, pattern):
    m = pattern.match(tag or "")
    if not m:
        return None
    core = tuple(int(m.group(i)) for i in (1, 2, 3))
    pre_raw = m.group(4)
    if pre_raw is None:
        return (core, True, ())
    parts = re.sub(r"^beta-(\d+)$", r"beta.\1", pre_raw).split(".")
    parsed = []
    for p in parts:
        parsed.append((0, int(p), "") if p.isdigit() else (1, 0, p))
    return (core, False, tuple(parsed))

def ver_key(v):
    core, is_stable, pre = v
    # Em SemVer: estavel > prerelease do mesmo core
    return (core, 1 if is_stable else 0, pre)

def safe_dl_url(url):
    if not isinstance(url, str):
        return ""
    u = url.strip()
    if "\\" in u or ".." in u or "%2e" in u.lower() or "%2f" in u.lower() or "%5c" in u.lower():
        return ""
    if u.startswith(f"https://github.com/{repo}/releases/download/"):
        return u
    return ""

def find_asset(assets, exact_name):
    for a in assets:
        if isinstance(a, dict) and a.get("name") == exact_name:
            u = safe_dl_url(a.get("browser_download_url", ""))
            if u:
                return u
    return ""

def find_helper(assets):
    for a in assets:
        if not isinstance(a, dict):
            continue
        name = a.get("name") or ""
        if re.match(r"^proton-confgen(?:-[0-9A-Za-z.-]+)?-linux-x64$", name):
            u = safe_dl_url(a.get("browser_download_url", ""))
            sha_u = find_asset(assets, name + ".sha256")
            if u and sha_u:
                return name, u, sha_u
    return "", "", ""

sunbird_candidates = []
helper_candidates = []

for r in releases:
    if not isinstance(r, dict) or r.get("draft") is True:
        continue
    tag = r.get("tag_name") or ""
    assets = r.get("assets") if isinstance(r.get("assets"), list) else []
    prerelease = bool(r.get("prerelease"))

    sv = parse_ver(tag, SUNBIRD_RE)
    if sv:
        js_u = find_asset(assets, "goLiveBypass-sunbird.js")
        js_sha = find_asset(assets, "goLiveBypass-sunbird.js.sha256")
        so_u = find_asset(assets, "libgolive-sunbird-native-linux-x64.so")
        so_sha = find_asset(assets, "libgolive-sunbird-native-linux-x64.so.sha256")
        if js_u and js_sha and so_u and so_sha:
            h_name, h_u, h_sha = find_helper(assets)
            is_pre = prerelease or (not sv[1])
            sunbird_candidates.append((sv, is_pre, tag, js_u, js_sha, so_u, so_sha, h_name, h_u, h_sha))

    hv = parse_ver(tag, V2_RE)
    if hv:
        h_name, h_u, h_sha = find_helper(assets)
        if h_u and h_sha:
            is_pre = prerelease or (not hv[1])
            helper_candidates.append((hv, is_pre, tag, h_name, h_u, h_sha))

chosen = None
if target_tag:
    for c in sunbird_candidates:
        if c[2] == target_tag:
            chosen = c
            break
    if not chosen:
        raise SystemExit(f"Release {target_tag} não encontrada ou sem artefatos Linux.")
else:
    if channel == "stable":
        pool = [c for c in sunbird_candidates if not c[1]]
    elif channel == "beta":
        pool = sunbird_candidates
    else:
        stable_pool = [c for c in sunbird_candidates if not c[1]]
        pool = stable_pool if stable_pool else sunbird_candidates
    if not pool:
        raise SystemExit("Nenhuma release compatível do GoLiveBypass Sunbird encontrada.")
    pool.sort(key=lambda c: ver_key(c[0]), reverse=True)
    chosen = pool[0]

_, chosen_pre, tag, js_u, js_sha, so_u, so_sha, h_name, h_u, h_sha = chosen
if not h_u:
    h_pool = [h for h in helper_candidates if not h[1]] if not chosen_pre else helper_candidates
    if not h_pool:
        h_pool = helper_candidates
    if h_pool:
        h_pool.sort(key=lambda c: ver_key(c[0]), reverse=True)
        _, _, _, h_name, h_u, h_sha = h_pool[0]

installed_channel = "beta" if chosen_pre else "stable"
lines = [
    f"SEL_TAG={shlex.quote(tag)}",
    f"SEL_CHANNEL={shlex.quote(installed_channel)}",
    f"JS_URL={shlex.quote(js_u)}",
    f"JS_SHA_URL={shlex.quote(js_sha)}",
    f"SO_URL={shlex.quote(so_u)}",
    f"SO_SHA_URL={shlex.quote(so_sha)}",
    f"HELPER_NAME={shlex.quote(h_name)}",
    f"HELPER_URL={shlex.quote(h_u)}",
    f"HELPER_SHA_URL={shlex.quote(h_sha)}",
]
with open(out_path, "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")
PYEOF

  # shellcheck source=/dev/null
  . "$META_ENV"

  printf '[GoLiveBypass] Baixando e verificando %s...\n' "$SEL_TAG"

  download_verified() {
    url="$1"
    sha_url="$2"
    dest="$3"
    expected_name="$4"
    sha_file="$TMP_DIR/chk.sha256"

    curl -fsSL --proto '=https' --proto-redir '=https' "$sha_url" -o "$sha_file" </dev/null
    curl -fsSL --proto '=https' --proto-redir '=https' "$url" -o "$dest" </dev/null

    python3 - "$sha_file" "$dest" "$expected_name" <<'PYEOF'
import hashlib, re, sys
sha_file, target_file, expected_name = sys.argv[1:4]
raw = open(sha_file, "r", encoding="utf-8").read().strip().splitlines()
first = next((l.strip() for l in raw if l.strip()), "")
m = re.match(r"^([0-9a-fA-F]{64})(?:\s+[*]?(.*))?$", first)
if not m:
    raise SystemExit(f"Formato .sha256 inválido para {expected_name}")
want = m.group(1).lower()
listed = (m.group(2) or "").strip().replace("\\", "/").split("/")[-1]
if listed and listed != expected_name:
    raise SystemExit(f"Checksum pertence a {listed}, esperado {expected_name}")
h = hashlib.sha256()
with open(target_file, "rb") as f:
    for chunk in iter(lambda: f.read(65536), b""):
        h.update(chunk)
got = h.hexdigest().lower()
if got != want:
    raise SystemExit(f"SHA-256 inválido para {expected_name}: esperado {want}, obtido {got}")
print(want)
PYEOF
  }

  JS_STAGE="$TMP_DIR/goLiveBypass-sunbird.js"
  JS_HASH=$(download_verified "$JS_URL" "$JS_SHA_URL" "$JS_STAGE" "goLiveBypass-sunbird.js")

  python3 - "$JS_STAGE" <<'PYEOF'
import sys
head = open(sys.argv[1], "r", encoding="utf-8").read(2048)
if not head.startswith("// @name GoLiveBypass") or "linux-x86_64" not in head:
    raise SystemExit("Arquivo do plugin inválido ou incompatível com Sunbird Linux.")
PYEOF

  SO_STAGE="$TMP_DIR/libgolive-sunbird-native-linux-x64.so"
  SO_HASH=$(download_verified "$SO_URL" "$SO_SHA_URL" "$SO_STAGE" "libgolive-sunbird-native-linux-x64.so")

  HELPER_STAGE=""
  if [ -n "$HELPER_URL" ] && [ -n "$HELPER_SHA_URL" ]; then
    HELPER_STAGE="$TMP_DIR/proton-confgen"
    download_verified "$HELPER_URL" "$HELPER_SHA_URL" "$HELPER_STAGE" "$HELPER_NAME" >/dev/null
  fi

  mkdir -p "$SUNBIRD_DIR/plugins" "$SUNBIRD_DIR/native" "$DATA_DIR/bin"
  chmod 700 "$DATA_DIR" 2>/dev/null || true

  cp -f "$JS_STAGE" "$SUNBIRD_DIR/plugins/goLiveBypass-sunbird.js.tmp"
  chmod 644 "$SUNBIRD_DIR/plugins/goLiveBypass-sunbird.js.tmp"
  mv -f "$SUNBIRD_DIR/plugins/goLiveBypass-sunbird.js.tmp" "$SUNBIRD_DIR/plugins/goLiveBypass-sunbird.js"

  cp -f "$SO_STAGE" "$SUNBIRD_DIR/native/$SO_HASH.so.tmp"
  chmod 755 "$SUNBIRD_DIR/native/$SO_HASH.so.tmp"
  mv -f "$SUNBIRD_DIR/native/$SO_HASH.so.tmp" "$SUNBIRD_DIR/native/$SO_HASH.so"

  if [ -n "$HELPER_STAGE" ]; then
    cp -f "$HELPER_STAGE" "$DATA_DIR/bin/proton-confgen.tmp"
    chmod 755 "$DATA_DIR/bin/proton-confgen.tmp"
    mv -f "$DATA_DIR/bin/proton-confgen.tmp" "$DATA_DIR/bin/proton-confgen"
  fi

  python3 - "$SUNBIRD_DIR" "$SO_URL" "$SO_HASH" "$SEL_CHANNEL" <<'PYEOF'
import json, pathlib, sys
sunbird_dir, so_url, so_hash, channel = sys.argv[1:5]
base = pathlib.Path(sunbird_dir)

pj = base / "plugins.json"
pdata = {}
if pj.exists():
    try:
        pdata = json.loads(pj.read_text(encoding="utf-8"))
    except Exception:
        pdata = {}
if not isinstance(pdata, dict):
    pdata = {}
disabled = pdata.get("disabled")
if isinstance(disabled, list):
    pdata["disabled"] = [x for x in disabled if x != "goLiveBypass-sunbird"]
settings = pdata.setdefault("settings", {})
if not isinstance(settings, dict):
    settings = {}
    pdata["settings"] = settings
ps = settings.setdefault("goLiveBypass-sunbird", {})
if not isinstance(ps, dict):
    ps = {}
    settings["goLiveBypass-sunbird"] = ps
ps["nativeUrl"] = so_url
ps["nativeSha256"] = so_hash
ps.setdefault("updateChannel", channel)
pj.write_text(json.dumps(pdata, indent=2) + "\n", encoding="utf-8")

nj = base / "native.json"
ndata = {}
if nj.exists():
    try:
        ndata = json.loads(nj.read_text(encoding="utf-8"))
    except Exception:
        ndata = {}
if not isinstance(ndata, dict):
    ndata = {}
entry = ndata.setdefault("goLiveBypass-sunbird", {})
if not isinstance(entry, dict):
    entry = {}
    ndata["goLiveBypass-sunbird"] = entry
libs = entry.setdefault("libraries", [])
if not isinstance(libs, list):
    libs = []
    entry["libraries"] = libs
if so_hash not in libs:
    libs.append(so_hash)
nj.write_text(json.dumps(ndata, indent=2) + "\n", encoding="utf-8")
PYEOF

  printf '\n[GoLiveBypass] Instalação concluída (%s · SHA-256 verificado)!\n' "$SEL_TAG"
  printf '  • Plugin: %s\n' "$SUNBIRD_DIR/plugins/goLiveBypass-sunbird.js"
  printf '  • Nativo: %s\n' "$SUNBIRD_DIR/native/$SO_HASH.so"
  if [ -x "$DATA_DIR/bin/proton-confgen" ]; then
    printf '  • Helper Proton: %s\n' "$DATA_DIR/bin/proton-confgen"
  fi

  MISSING_SYS=""
  for sysdep in ip wg; do
    if ! command -v "$sysdep" >/dev/null 2>&1; then
      MISSING_SYS="$MISSING_SYS $sysdep"
    fi
  done
  if [ ! -e /dev/net/tun ]; then
    MISSING_SYS="$MISSING_SYS /dev/net/tun"
  fi
  if [ -n "$MISSING_SYS" ]; then
    printf '\n[Aviso] Instale as dependências do WireGuard antes de ativar o túnel:%s\n' "$MISSING_SYS"
    printf '  Arch/CachyOS: sudo pacman -S iproute2 wireguard-tools\n'
    printf '  Ubuntu/Debian: sudo apt install iproute2 wireguard-tools\n'
    printf '  Fedora: sudo dnf install iproute wireguard-tools\n'
  fi

  if [ "$NO_LAUNCH" = "0" ]; then
    SUNBIRD_BIN=""
    if command -v sunbird >/dev/null 2>&1; then
      SUNBIRD_BIN=$(command -v sunbird)
    elif [ -x "$HOME/.local/bin/sunbird" ]; then
      SUNBIRD_BIN="$HOME/.local/bin/sunbird"
    fi
    if [ -n "$SUNBIRD_BIN" ]; then
      printf '\nPróximos passos:\n'
      printf '  1. Abra (ou recarregue) o Discord Phoenix (%s)\n' "$SUNBIRD_BIN"
      printf '  2. Se pedir "Native code", clique em Aceitar / Reload\n'
      printf '  3. Entre na Proton na janela que abrir e inicie sua live!\n'
    else
      printf '\n[Aviso] Launcher "sunbird" não encontrado no PATH. Instale o Sunbird (https://sunbird.tools) e abra o Discord Phoenix.\n'
    fi
  fi
}

main "$@"
