#!/bin/bash
# GoLiveBypass privileged helper v4 — não edite; gerado pelo app.
# bins: BINS_HASH
set -euo pipefail
export PATH='/Library/PrivilegedHelperTools/GoLiveBypass/bin:/usr/bin:/bin:/usr/sbin:/sbin'
export WG_QUICK_USERSPACE_IMPLEMENTATION=wireguard-go
umask 077

sudouser="${SUDO_USER:-}"
case "$sudouser" in ''|root|*[!A-Za-z0-9._-]*) echo bad_user >&2; exit 64;; esac
home=$(dscl . -read "/Users/$sudouser" NFSHomeDirectory 2>/dev/null | awk '{print $2}')
[ -n "$home" ] && [ -d "$home" ] || { echo bad_home >&2; exit 64; }
src="$home/Library/Application Support/GoLiveBypass/golive.conf"
conf='/Library/PrivilegedHelperTools/GoLiveBypass/golive.conf'
name_file=/var/run/wireguard/golive.name

sanitize() {
  [ -f "$src" ] && [ ! -L "$src" ] || { echo no_config >&2; exit 65; }
  awk -v allowed='162.159.0.0/16, 104.16.0.0/12' '
    BEGIN {
      keep["privatekey"]="PrivateKey"; keep["address"]="Address"; keep["listenport"]="ListenPort"
      keep["mtu"]="MTU"; keep["publickey"]="PublicKey"; keep["presharedkey"]="PresharedKey"
      keep["endpoint"]="Endpoint"; keep["persistentkeepalive"]="PersistentKeepalive"
    }
    { t=$0; sub(/\r$/,"",t); gsub(/^[ \t]+|[ \t]+$/,"",t); lt=tolower(t) }
    lt=="[interface]" {print "[Interface]"; next}
    lt=="[peer]" {print "[Peer]"; print "AllowedIPs = " allowed; next}
    {
      i=index(t,"="); if (i==0) next
      k=tolower(substr(t,1,i-1)); gsub(/[ \t]+$/,"",k)
      v=substr(t,i+1); gsub(/^[ \t]+/,"",v)
      if (k in keep) print keep[k] " = " v
    }
  ' "$src" > "$conf.tmp"
  mv -f "$conf.tmp" "$conf"
}

v6_reject_add() { for n in 2606:4700::/32 2a06:98c0::/29; do route -q -n add -inet6 -net "$n" ::1 -reject >/dev/null 2>&1 || true; done; }
v6_reject_del() { for n in 2606:4700::/32 2a06:98c0::/29; do route -q -n delete -inet6 -net "$n" ::1 -reject >/dev/null 2>&1 || true; done; }

case "${1:-}" in
  up)
    sanitize
    wg-quick down "$conf" >/dev/null 2>&1 || true
    rm -f "$name_file" 2>/dev/null || true
    wg-quick up "$conf"
    real_iface=golive
    [ -f "$name_file" ] && real_iface="$(cat "$name_file")"

    ok=0
    for i in $(seq 1 15); do
      hs=$(wg show "$real_iface" latest-handshakes 2>/dev/null | awk '{print $2}' | head -1 || true)
      if [ -n "$hs" ] && [ "$hs" != "0" ]; then ok=1; break; fi
      sleep 1
    done
    if [ "$ok" != "1" ]; then
      wg-quick down "$conf" || true
      echo handshake_timeout >&2; exit 2
    fi
    # Discord via IPv6 escaparia do túnel (IPv4-only): rejeita só os ranges dele
    v6_reject_add
    ;;

  down)
    v6_reject_del
    [ -f "$conf" ] || sanitize
    wg-quick down "$conf" || true
    ;;

  *) echo usage >&2; exit 64;;
esac
