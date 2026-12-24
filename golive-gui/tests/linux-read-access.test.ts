import { spawn, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import ts from "typescript";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyLinuxHealth } from "../electron/linux-health";
import { createLinuxReadAccess } from "../electron/linux-read-access";

const STANDALONE = path.resolve(process.cwd(), "../standalone/golivebypass-standalone.sh");
const STATUS = ["--status", "--json", "--non-interactive"];
const PROBE = ["--probe", "--json", "--non-interactive"];
const READ_TUNNEL = "ip netns exec discord-vpn wg show wg-discord";

// Quem consulta sozinho sao as funcoes reais do main.ts; so o script e o relogio sao de mentira.
function backgroundReaders(sudoAsksPassword: () => boolean) {
  const source = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
  const file = ts.createSourceFile("main.ts", source, ts.ScriptTarget.ES2023, true);
  const code = ["linuxWgStats", "checkLinuxTunnelHealth"].map((name) => {
    const found = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
    if (!found) throw new Error(`funcao nao encontrada: ${name}`);
    return found.getText(file);
  }).join("\n");
  const refusals: string[] = [];
  const spawned: string[] = [];
  const runScript = async (args: string[]) => {
    spawned.push(args.join(" "));
    const denied = args.includes("--no-sudo") || sudoAsksPassword();
    if (denied && !args.includes("--no-sudo")) refusals.push(args[0]);
    const discords = [{ running: "sim", inNamespace: "sim" }];
    const body = args[0] === "--probe"
      ? (denied ? { ready: false, state: "permission_denied", permissionDenied: true } : { ready: true })
      : { netns: true, discords, wg: denied ? { ok: false, permissionDenied: true, error: "sem privilegio para ler" } : { ok: true, handshakeAgoS: 5, rxBytes: 9, txBytes: 9 } };
    return { code: args[0] === "--probe" && denied ? 1 : 0, stdout: JSON.stringify(body), stderr: "" };
  };
  const linuxReadAccess = createLinuxReadAccess(runScript);
  const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.None } }).outputText;
  const readers = new Function("linuxReadAccess", "classifyLinuxHealth", `${js}; return { linuxWgStats, checkLinuxTunnelHealth };`)(linuxReadAccess, classifyLinuxHealth) as {
    linuxWgStats: () => Promise<{ ok: boolean; error?: string }>;
    checkLinuxTunnelHealth: () => Promise<{ healthy: boolean; reason: string }>;
  };
  /** Uma hora do app em segundo plano: saude a cada 15 s (mais o estado da janela) e estatisticas a cada 45 s. */
  const oneHour = async () => {
    for (let tick = 1; tick <= 240; tick += 1) {
      vi.advanceTimersByTime(15_000);
      await readers.checkLinuxTunnelHealth();
      await linuxReadAccess.read("--status");
      if (tick % 3 === 0) await readers.linuxWgStats();
    }
  };
  return { ...readers, linuxReadAccess, oneHour, refusals, spawned };
}

describe("consultas em segundo plano no Linux (#532)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("com sudo que exige senha, uma hora gera duas recusas em vez de 800", async () => {
    const app = backgroundReaders(() => true);
    await app.oneHour();
    expect(app.refusals).toEqual(["--status", "--status"]);
  });

  it("volta a tentar logo depois de uma operacao com senha", async () => {
    const app = backgroundReaders(() => true);
    await app.checkLinuxTunnelHealth();
    await app.checkLinuxTunnelHealth();
    expect(app.refusals).toHaveLength(1);
    app.linuxReadAccess.retryAfterPassword();
    await app.checkLinuxTunnelHealth();
    expect(app.refusals).toHaveLength(2);
  });

  it("uma recusa passageira nao deixa quem usa sudo sem senha sem leitura do tunel", async () => {
    let first = true;
    const app = backgroundReaders(() => { const asks = first; first = false; return asks; });
    expect((await app.linuxWgStats()).ok).toBe(false);
    vi.advanceTimersByTime(29 * 60_000);
    expect((await app.linuxWgStats()).ok).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect((await app.linuxWgStats()).ok).toBe(true);
  });

  it("com sudo sem senha, nada muda: toda consulta continua lendo o tunel", async () => {
    const app = backgroundReaders(() => false);
    await app.oneHour();
    expect(app.spawned.some((args) => args.includes("--no-sudo"))).toBe(false);
    expect((await app.checkLinuxTunnelHealth()).healthy).toBe(true);
    expect((await app.linuxWgStats()).ok).toBe(true);
  });

  it("volta a ler o tunel quando a operacao com senha libera o sudo", async () => {
    let asksPassword = true;
    const app = backgroundReaders(() => asksPassword);
    expect((await app.linuxWgStats()).ok).toBe(false);
    asksPassword = false;
    expect((await app.linuxWgStats()).ok).toBe(false);
    app.linuxReadAccess.retryAfterPassword();
    expect((await app.linuxWgStats()).ok).toBe(true);
  });

  it("diz que falta permissao, sem tratar como tunel parado e sem rodar a sonda", async () => {
    const app = backgroundReaders(() => true);
    expect(await app.checkLinuxTunnelHealth()).toEqual({ healthy: false, reason: "sem permissão para consultar o túnel" });
    expect(app.spawned).toEqual([STATUS.join(" ")]);
  });

  it("tunel parado nao e recusa do sudo: as consultas continuam lendo", async () => {
    const calls: string[][] = [];
    const access = createLinuxReadAccess(async (args) => {
      calls.push(args);
      return args[0] === "--probe"
        ? { code: 1, stdout: '{"ready":false,"state":"tunnel_down"}', stderr: "" }
        : { code: 0, stdout: '{"wg":{"ok":false,"error":"namespace inativo"}}', stderr: "" };
    });
    await access.read("--status");
    await access.read("--probe");
    await access.read("--status");
    expect(calls).toEqual([STATUS, PROBE, STATUS]);
  });

  it("uma consulta que comecou antes da senha nao desfaz a autorizacao nova", async () => {
    const calls: string[][] = [];
    let finishFirst: (value: { code: number; stdout: string; stderr: string }) => void = () => {};
    const access = createLinuxReadAccess((args) => {
      calls.push(args);
      if (calls.length === 1) return new Promise((resolve) => { finishFirst = resolve; });
      return Promise.resolve({ code: 0, stdout: '{"wg":{"ok":true}}', stderr: "" });
    });
    const first = access.read("--status");
    access.retryAfterPassword();
    finishFirst({ code: 0, stdout: '{"wg":{"ok":false,"permissionDenied":true}}', stderr: "" });
    await first;
    await access.read("--status");
    expect(calls[1]).toEqual(STATUS);
  });
});

// O script de verdade, inteiro. So `ip`, `wg`, `curl` e `sudo` sao de mentira, e o sudo anota cada
// chamada: cada linha anotada aqui e uma linha no journal de quem usa.
const canRunScript = process.platform === "linux" && process.getuid?.() !== 0;
describe.runIf(canRunScript)("script do Linux: leitura do tunel sem senha", () => {
  let dir = "";
  const executable = (name: string, lines: string[]) => fs.writeFileSync(path.join(dir, "bin", name), `${lines.join("\n")}\n`, { mode: 0o755 });

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "golive-read-access-"));
    fs.mkdirSync(path.join(dir, "bin"));
    // O primeiro lugar em que o script procura: um Discord instalado na maquina vem depois.
    const discord = path.join(dir, "home/.config/discord/app-1.0.0");
    fs.mkdirSync(path.join(discord, "resources"), { recursive: true });
    fs.writeFileSync(path.join(discord, "resources/app.asar"), "");
    fs.writeFileSync(path.join(discord, "Discord"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    executable("ip", [
      "#!/bin/sh",
      'if [ "$1 $2" = "netns list" ]; then [ "$NETNS_UP" = 0 ] || echo discord-vpn; exit 0; fi',
      'if [ "$1 $2" = "netns exec" ]; then shift 3; exec "$@"; fi',
      "exit 1",
    ]);
    executable("wg", [
      "#!/bin/sh",
      '[ "$WG_UP" = 1 ] || { echo "Unable to access interface: No such device" >&2; exit 1; }',
      '[ "${3:-}" = dump ] && printf \'priv\\tpub\\t1\\toff\\npeer\\tpsk\\tend\\tips\\t%s\\t2048\\t1024\\t10\\n\' "$(date +%s)"',
      "exit 0",
    ]);
    executable("curl", ["#!/bin/sh", "printf 404"]);
    executable("sudo", [
      "#!/bin/sh",
      'printf \'%s\\n\' "$*" >> "$SUDO_LOG"',
      '[ "$SUDO_FREE" = 1 ] || { echo "sudo: a password is required" >&2; exit 1; }',
      'while [ "${1#-}" != "$1" ]; do shift; done',
      'exec "$@"',
    ]);
    // O script pula um sudo sem setuid e acharia o verdadeiro da maquina.
    fs.chmodSync(path.join(dir, "bin/sudo"), 0o4755);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  function run(args: string[], state: { sudoFree?: boolean; wgUp?: boolean; netnsUp?: boolean } = {}) {
    const log = path.join(dir, "sudo.log");
    fs.rmSync(log, { force: true });
    const result = spawnSync("sh", [STANDALONE, ...args], {
      encoding: "utf8", timeout: 60_000,
      env: {
        PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, HOME: path.join(dir, "home"), LANG: "C",
        GOLIVE_GUI: "1", SUDO_LOG: log, SUDO_FREE: state.sudoFree ? "1" : "0", WG_UP: state.wgUp ? "1" : "0",
        NETNS_UP: state.netnsUp === false ? "0" : "1",
      },
    });
    const sudoCalls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];
    return { json: args.includes("--json") ? JSON.parse(result.stdout) : null, sudoCalls };
  }

  /** Sem as chamadas que provam a rede de um Discord aberto: a maquina que roda o teste pode ter um. */
  const tunnelReads = (calls: string[]) => calls.filter((call) => !/ (?:identify|stat) /.test(call));

  it("a primeira consulta tenta o sudo uma vez e responde que falta permissao", { timeout: 60_000 }, () => {
    const status = run(STATUS);
    expect(status.json.netns).toBe(true);
    expect(status.json.wg).toMatchObject({ ok: false, permissionDenied: true });
    expect(tunnelReads(status.sudoCalls)).toEqual(["-n true"]);
    const probe = run(PROBE);
    expect(probe.json).toMatchObject({ ready: false, state: "permission_denied", permissionDenied: true });
    expect(probe.sudoCalls).toEqual([`-n ${READ_TUNNEL}`, "-n true"]);
  });

  it("com --no-sudo a resposta e a mesma, sem chamar o sudo", { timeout: 60_000 }, () => {
    const status = run([...STATUS, "--no-sudo"]);
    expect(status.json.netns).toBe(true);
    expect(status.json.wg).toMatchObject({ ok: false, permissionDenied: true });
    expect(status.sudoCalls).toEqual([]);
    const probe = run([...PROBE, "--no-sudo"]);
    expect(probe.json.state).toBe("permission_denied");
    expect(probe.sudoCalls).toEqual([]);
    expect(run(["--status", "--non-interactive", "--no-sudo"]).sudoCalls).toEqual([]);
  });

  it("com o sudo sem senha, nenhuma chamada a mais", { timeout: 60_000 }, () => {
    const status = run(STATUS, { sudoFree: true, wgUp: true });
    expect(status.json.wg).toMatchObject({ ok: true, rxBytes: 2048, txBytes: 1024 });
    expect(tunnelReads(status.sudoCalls)).toEqual(["-n true", `-n ${READ_TUNNEL} dump`]);
    const probe = run(PROBE, { sudoFree: true, wgUp: true });
    expect(probe.json).toMatchObject({ ready: true, state: "ready", httpCode: "404" });
    expect(probe.sudoCalls).toEqual([
      `-n ${READ_TUNNEL}`, expect.stringContaining("curl"), "-n true", `-n ${READ_TUNNEL} dump`,
    ]);
  });

  it("com o sudo liberado, so chama de inativo o tunel que nao responde", { timeout: 60_000 }, () => {
    const stopped = run(PROBE, { sudoFree: true, wgUp: false }).json;
    expect(stopped).toMatchObject({ ready: false, state: "tunnel_down" });
    expect(stopped.permissionDenied).toBeUndefined();
    expect(run(STATUS, { sudoFree: true, wgUp: false }).json.wg).toEqual({ ok: false, error: "sem peer no dump do wg" });
  });

  it("com o Discord aberto fora do tunel, tambem nao insiste no sudo", { timeout: 60_000 }, async () => {
    // Discord que usa o Electron do sistema: o script o reconhece pelo argumento. A copia garante o
    // nome "node", que o script aceita: o Fedora instala o binario como node-22.
    const asar = path.join(dir, "home/.config/discord/app-1.0.0/resources/app.asar");
    const node = path.join(dir, "node");
    fs.copyFileSync(process.execPath, node);
    const discord = spawn(node, ["-e", "process.stdout.write('ok'); process.stdin.resume()", asar], { stdio: ["pipe", "pipe", "ignore"] });
    try {
      await new Promise((resolve) => discord.stdout.once("data", resolve));
      const outside = run(STATUS);
      expect(outside.json.discords[0]).toMatchObject({ running: "sim", inNamespace: "nao" });
      expect(outside.sudoCalls.length).toBeGreaterThan(1);
      expect(run([...STATUS, "--no-sudo"]).sudoCalls).toEqual([]);
      // Com o bypass desligado nao ha namespace a provar, entao nem a primeira consulta tenta.
      const off = run(STATUS, { netnsUp: false });
      expect(off.json).toMatchObject({ netns: false, wg: { ok: false, error: "namespace inativo" } });
      expect(off.json.discords[0]).toMatchObject({ running: "sim", inNamespace: "nao" });
      expect(off.sudoCalls).toEqual([]);
    } finally {
      discord.kill();
    }
  });
});
