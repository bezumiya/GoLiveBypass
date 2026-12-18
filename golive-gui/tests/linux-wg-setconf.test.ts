import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const standalonePath = path.resolve(process.cwd(), "../standalone/golivebypass-standalone.sh");
const itLinux = process.platform === "linux" ? it : it.skip;

function extractWgSetconfHelper(): string {
  const source = fs.readFileSync(standalonePath, "utf8");
  const start = source.indexOf('_WG_SETCONF_ETC_DIR="/etc/wireguard"');
  const end = source.indexOf("\nsetup_wireguard_netns() {");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "golive-wg-setconf-"));
  const etcDir = path.join(root, "etc-wireguard");
  const srcDir = path.join(root, "src");
  const binDir = path.join(root, "bin");
  fs.mkdirSync(etcDir, { mode: 0o700 });
  fs.mkdirSync(srcDir, { mode: 0o700 });
  fs.mkdirSync(binDir, { mode: 0o700 });
  const confFile = path.join(srcDir, "tmp.abcdef");
  fs.writeFileSync(
    confFile,
    "[Interface]\nPrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n[Peer]\nPublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=\nEndpoint = 1.2.3.4:51820\nAllowedIPs = 0.0.0.0/0\n",
    { mode: 0o600 },
  );
  const logFile = path.join(root, "calls.log");
  const elevateLog = path.join(root, "elevate.log");
  return { root, etcDir, srcDir, binDir, confFile, logFile, elevateLog };
}

function runHelper(
  fixture: ReturnType<typeof makeFixture>,
  wgScript: string,
  options: { iface?: string; src?: string; netns?: string; etcDir?: string; ipScript?: string } = {},
) {
  const wgBin = path.join(fixture.binDir, "wg");
  fs.writeFileSync(wgBin, `#!/bin/sh\n${wgScript}\n`, { mode: 0o755 });
  const ipBin = path.join(fixture.binDir, "ip");
  fs.writeFileSync(
    ipBin,
    `#!/bin/sh\n${options.ipScript ?? 'printf "ip %s\\n" "$*" >> "$CALL_LOG"\nif [ "$1" = "netns" ] && [ "$2" = "exec" ]; then\n  shift 3\n  exec "$@"\nfi\nexit 1'}\n`,
    { mode: 0o755 },
  );

  const helper = extractWgSetconfHelper();
  const driver = [
    "set -u",
    helper,
    `elevate() { printf "elevate\\n" >> ${JSON.stringify(fixture.elevateLog)}; "$@"; }`,
    `WG_BINARY=${JSON.stringify(wgBin)}`,
    `IP_BINARY=${JSON.stringify(ipBin)}`,
    `SH_BINARY="/bin/sh"`,
    `_WG_SETCONF_ETC_DIR=${JSON.stringify(options.etcDir ?? fixture.etcDir)}`,
    `export CALL_LOG=${JSON.stringify(fixture.logFile)}`,
    `export ETC_DIR=${JSON.stringify(options.etcDir ?? fixture.etcDir)}`,
    `wg_setconf_apply ${JSON.stringify(options.iface ?? "wg-discord")} ${JSON.stringify(options.src ?? fixture.confFile)} ${JSON.stringify(options.netns ?? "")}`,
  ].join("\n");

  const result = spawnSync("/bin/sh", ["-c", driver], { encoding: "utf8" });
  const calls = fs.existsSync(fixture.logFile)
    ? fs.readFileSync(fixture.logFile, "utf8").trim().split("\n").filter(Boolean)
    : [];
  const elevateCalls = fs.existsSync(fixture.elevateLog)
    ? fs.readFileSync(fixture.elevateLog, "utf8").trim().split("\n").filter(Boolean).length
    : 0;
  return { result, calls, elevateCalls };
}

describe("wg_setconf_apply (standalone Linux / AppArmor)", () => {
  it("não enfraquece a política AppArmor do sistema automaticamente", () => {
    const helper = extractWgSetconfHelper();
    expect(helper).not.toMatch(/aa-complain|aa-disable|apparmor_parser/);
    expect(helper).not.toMatch(/>\s*\/etc\/apparmor\.d/);
    expect(helper).toContain('"/etc/wireguard"');
  });

  it("evita que chamadas diretas a elevate wg setconf permaneçam no script", () => {
    const source = fs.readFileSync(standalonePath, "utf8");
    expect(source).not.toMatch(/elevate(?:\s+ip\s+netns\s+exec\s+"\$NETNS_NAME")?\s+wg\s+setconf/);
    expect(source).toContain('wg_setconf_apply "$WG_IF" "$tmp_conf"');
    expect(source).toContain('wg_setconf_apply "$WG_IF" "$tmp_conf" "$NETNS_NAME"');
  });

  itLinux("funciona sob AppArmor em enforce via /etc/wireguard/golive-*.conf 0600 em uma única elevação", () => {
    const fixture = makeFixture();
    try {
      const { result, calls, elevateCalls } = runHelper(
        fixture,
        [
          'printf "wg %s %s %s\\n" "$1" "$2" "$3" >> "$CALL_LOG"',
          'case "$3" in',
          '  "$ETC_DIR"/golive-*.conf)',
          '    mode=$(stat -c "%a" "$3")',
          '    [ "$mode" = "600" ] || { printf "bad mode %s\\n" "$mode" >&2; exit 2; }',
          '    grep -q "^\\[Interface\\]" "$3" || exit 3',
          '    exit 0 ;;',
          '  *)',
          '    printf "fopen: Permission denied\\n" >&2',
          '    exit 1 ;;',
          'esac',
        ].join("\n"),
      );
      expect(result.status).toBe(0);
      expect(elevateCalls).toBe(1);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatch(/golive-[A-Za-z0-9-]+\.conf$/);
      expect(fs.readdirSync(fixture.etcDir)).toEqual([]);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  itLinux("passa pelo ip netns exec no modo wireguard-go", () => {
    const fixture = makeFixture();
    try {
      const { result, calls, elevateCalls } = runHelper(
        fixture,
        'printf "wg %s %s %s\\n" "$1" "$2" "$3" >> "$CALL_LOG"; exit 0',
        { netns: "discord-vpn" },
      );
      expect(result.status).toBe(0);
      expect(elevateCalls).toBe(1);
      expect(calls[0]).toMatch(/^ip netns exec discord-vpn .*\/wg setconf wg-discord /);
      expect(calls[1]).toMatch(/^wg setconf wg-discord .*golive-[A-Za-z0-9-]+\.conf$/);
      expect(fs.readdirSync(fixture.etcDir)).toEqual([]);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  itLinux("recusa symlink em /etc/wireguard e cai para pipe anônimo /dev/stdin", () => {
    const fixture = makeFixture();
    const realTarget = path.join(fixture.root, "real-etc");
    const linkEtc = path.join(fixture.root, "link-etc");
    fs.mkdirSync(realTarget, { mode: 0o700 });
    fs.symlinkSync(realTarget, linkEtc);
    try {
      const { result, calls } = runHelper(
        fixture,
        [
          'printf "wg %s %s %s\\n" "$1" "$2" "$3" >> "$CALL_LOG"',
          'if [ "$3" = "/dev/stdin" ]; then',
          '  cat | grep -q "^\\[Interface\\]" || exit 3',
          '  exit 0',
          'fi',
          'printf "fopen: Permission denied\\n" >&2; exit 1',
        ].join("\n"),
        { etcDir: linkEtc },
      );
      expect(result.status).toBe(0);
      expect(calls).toEqual(["wg setconf wg-discord /dev/stdin"]);
      expect(fs.readdirSync(realTarget)).toEqual([]);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  itLinux("cai para /dev/stdin e depois para o caminho original quando há negação de abertura", () => {
    const fixture = makeFixture();
    try {
      const { result, calls, elevateCalls } = runHelper(
        fixture,
        [
          'printf "wg %s %s %s\\n" "$1" "$2" "$3" >> "$CALL_LOG"',
          `if [ "$3" = ${JSON.stringify(fixture.confFile)} ]; then exit 0; fi`,
          'printf "fopen: Permission denied\\n" >&2',
          'exit 1',
        ].join("\n"),
      );
      expect(result.status).toBe(0);
      expect(elevateCalls).toBe(1);
      expect(calls).toHaveLength(3);
      expect(calls[0]).toMatch(/golive-[A-Za-z0-9-]+\.conf$/);
      expect(calls[1]).toBe("wg setconf wg-discord /dev/stdin");
      expect(calls[2]).toBe(`wg setconf wg-discord ${fixture.confFile}`);
      expect(fs.readdirSync(fixture.etcDir)).toEqual([]);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  itLinux("não mascara erros reais de sintaxe ou CAP_NET_ADMIN com fallback ou dica AppArmor", () => {
    const fixture = makeFixture();
    try {
      const { result, calls } = runHelper(
        fixture,
        [
          'printf "wg %s %s %s\\n" "$1" "$2" "$3" >> "$CALL_LOG"',
          'printf "Unable to modify interface: Operation not permitted\\n" >&2',
          'exit 1',
        ].join("\n"),
      );
      expect(result.status).toBe(1);
      expect(calls).toHaveLength(1);
      expect(result.stderr).toContain("Unable to modify interface: Operation not permitted");
      expect(result.stderr).not.toContain("AppArmor");
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  itLinux("exibe dica AppArmor e redige chaves quando todas as tentativas falham com Permission denied", () => {
    const fixture = makeFixture();
    try {
      const { result, calls } = runHelper(
        fixture,
        [
          'printf "wg %s %s %s\\n" "$1" "$2" "$3" >> "$CALL_LOG"',
          'printf "fopen: Permission denied\\nLine unrecognized: PrivateKey = SECRETVALUE\\n" >&2',
          'exit 1',
        ].join("\n"),
      );
      expect(result.status).toBe(1);
      expect(calls).toHaveLength(3);
      expect(result.stderr).toContain("fopen: Permission denied");
      expect(result.stderr).toContain("PrivateKey = [REDACTED]");
      expect(result.stderr).not.toContain("SECRETVALUE");
      expect(result.stderr).toContain("/etc/apparmor.d/local/wg");
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  itLinux("rejeita nome de interface/namespace inválido e arquivo fonte symlink antes de elevar", () => {
    const fixture = makeFixture();
    const linkSrc = path.join(fixture.srcDir, "link.conf");
    fs.symlinkSync(fixture.confFile, linkSrc);
    try {
      for (const options of [
        { iface: "wg0;id" },
        { iface: "interface-muito-longa" },
        { netns: "../evil" },
        { src: linkSrc },
      ]) {
        const { result, elevateCalls } = runHelper(fixture, "exit 0", options);
        expect(result.status).toBe(1);
        expect(elevateCalls).toBe(0);
      }
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });
});
