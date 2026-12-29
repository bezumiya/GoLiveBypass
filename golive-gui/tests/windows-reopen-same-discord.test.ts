import { spawn } from "child_process";
import { once } from "events";
import fs from "fs";
import os from "os";
import path from "path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { normalizePreferredDiscordClient, selectLaunchInstalls } from "../electron/discord-client-selection";
import { sanitizeDiscoveryPath } from "../electron/discordscan";
import { findOpenDiscords, opensPhoenix } from "../electron/open-phoenix";

// #530 e #537: com o Phoenix aberto, a ativacao reabria o iniciador da raiz, e o iniciador abria o
// Discord comum. Aqui rodam as funcoes reais do main.ts, de antes de fechar ate o spawn.
const source = fs.readFileSync(path.join(__dirname, "../electron/main.ts"), "utf8");
const file = ts.createSourceFile("main.ts", source, ts.ScriptTarget.ES2023, true);
const REAL_FUNCTIONS = [
  "getPreferredDiscordClient",
  "isFlavourRunningInImages",
  "runningFlavoursFromImages",
  "captureRunningFlavoursBeforeKill",
  "killDiscord",
  "startDiscord",
  "startDiscordAndConfirm",
];
const texts = REAL_FUNCTIONS.map((name) => {
  const found = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!found) throw new Error(`funcao nao encontrada: ${name}`);
  return found.getText(file);
});
const compiled = ts.transpileModule(texts.join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.None },
}).outputText;

const LOCAL = "C:\\Users\\João Silva\\AppData\\Local";
const LAUNCHER = `${LOCAL}\\Discord\\Discord.exe`;
const COMMON = `${LOCAL}\\Discord\\app-1.0.9275\\Discord.exe`;
const PHOENIX = `${LOCAL}\\Discord\\phoenix-2.0.101989\\Discord.exe`;
const PHOENIX_OWN_FOLDER = `${LOCAL}\\DiscordPhoenix\\app\\Discord.exe`;
const PHOENIX_NAMED_EXE = `${LOCAL}\\DiscordPhoenix\\app\\discord-phoenix.exe`;
const PTB_LAUNCHER = `${LOCAL}\\DiscordPTB\\DiscordPTB.exe`;
const PTB_PHOENIX = `${LOCAL}\\DiscordPTB\\phoenix-2.0.101989\\DiscordPTB.exe`;
const CANARY_PHOENIX = `${LOCAL}\\DiscordCanary\\phoenix-2.0.101989\\DiscordCanary.exe`;
const SUNBIRD = `${LOCAL}\\Sunbird\\sunbird.exe`;
const SUNBIRD_DLL = `${LOCAL}\\Sunbird\\phoenix.dll`;
const VESKTOP = `${LOCAL}\\vesktop\\Vesktop.exe`;
const OTHER_ACCOUNT = "C:\\Users\\Public\\Discord\\phoenix-2.0.101989\\Discord.exe";
const WORKING_FOLDER = "Discord\\phoenix-2.0.101989\\Discord.exe";

function machine(options: { preferred?: string; localAppData?: string } = {}) {
  const files = new Set([LAUNCHER, COMMON, PHOENIX, PHOENIX_OWN_FOLDER, PTB_LAUNCHER, PTB_PHOENIX, CANARY_PHOENIX, SUNBIRD, VESKTOP, OTHER_ACCOUNT, WORKING_FOLDER]);
  const installs = [
    { flavour: "Discord", resources: "", exePath: LAUNCHER },
    { flavour: "DiscordPTB", resources: "", exePath: PTB_LAUNCHER },
    { flavour: "Vesktop", resources: "", exePath: VESKTOP },
  ];
  const spawned: { exe: string; args: string[]; options: Record<string, unknown> }[] = [];
  const logged: unknown[] = [];
  const waits: number[][] = [];
  let open: string[] = [];
  let tasklistFails = false;
  const disk = {
    listDirectory: async (target: string) => {
      const names = [...files].filter((exe) => exe.startsWith(`${target}\\`)).map((exe) => exe.slice(target.length + 1).split("\\")[0]);
      if (names.length === 0) throw new Error("ENOENT");
      return [...new Set(names)];
    },
    isInUse: async (target: string) => open.includes(target),
  };
  const ctx: Record<string, unknown> = {
    IS_WINDOWS: true, isMac: false, path: path.win32,
    process: { env: { LOCALAPPDATA: "localAppData" in options ? options.localAppData : LOCAL } },
    FLAVOURS: ["Discord", "DiscordPTB", "DiscordCanary"],
    ALL_APPS: ["Discord", "DiscordPTB", "DiscordCanary", "Vesktop", "Equibop", "Legcord", "Serein", "RustCord", "DiscordPhoenix", "Sunbird"],
    NATIVE_TUNNEL_APPS: ["Serein", "RustCord", "DiscordPhoenix", "Sunbird"],
    normalizePreferredDiscordClient, selectLaunchInstalls, opensPhoenix,
    findOpenDiscords: (localAppData: string | undefined, flavours: string[]) => findOpenDiscords(localAppData, flavours, disk),
    lastRunningFlavoursBeforeKill: [], lastOpenPhoenixBeforeKill: [],
    readSharedSettings: () => ({ preferredDiscordClient: options.preferred ?? "auto", experimentalDesativarQuic: true }),
    argsExperimentaisDoDiscord: () => ["--disable-quic"],
    diskFs: { existsSync: (target: string) => files.has(target) },
    logger: { info: (_scope: string, event: string, data: unknown) => { if (event === "inicio") logged.push(data); }, warn: () => {}, error: () => {} },
    discordscan: { sanitizeDiscoveryPath },
    waitUntilDiscordRunning: async (...args: number[]) => { waits.push(args); return true; },
    waitUntilDiscordGone: async () => open.length === 0,
    waitUntilDiscordUpdaterGone: async () => true,
    killDiscordUpdater: async () => {},
    execFileTextAsync: async (_file: string, args: string[]) => {
      open = open.filter((file) => !file.startsWith(SUNBIRD_DLL) && path.win32.basename(file).toLowerCase() !== args.at(-1)!.toLowerCase());
    },
    listRunningImageNamesAsync: async () => (tasklistFails ? null : new Set(open.map((exe) => path.win32.basename(exe).toLowerCase()))),
    spawn: (exe: string, args: string[], spawnOptions: Record<string, unknown>) => {
      spawned.push({ exe, args, options: spawnOptions });
      return { once: () => {}, unref: () => {} };
    },
  };
  const app = new Function("ctx", `with (ctx) { ${compiled}\nreturn { ${REAL_FUNCTIONS.join(", ")} }; }`)(ctx) as {
    killDiscord: () => Promise<void>;
    startDiscordAndConfirm: (installs: unknown, operation: string) => Promise<boolean>;
  };
  return {
    spawned, files, logged, waits,
    userOpens: (...exes: string[]) => { open = exes; },
    breakTasklist: () => { tasklistFails = true; },
    close: () => app.killDiscord(),
    reopen: async (found = installs) => { await app.startDiscordAndConfirm(found, "ativacao"); return spawned.at(-1)!; },
  };
}

describe("Windows: o Phoenix volta quando era ele que estava aberto", () => {
  it("reabre o Phoenix pelo proprio executavel, solto do app e com a janela visivel", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX);
    await pc.close();
    // Sem --disable-quic, que e uma opcao do Chromium: o Phoenix nao e Electron.
    expect(await pc.reopen()).toEqual({
      exe: PHOENIX, args: [], options: { stdio: "ignore", detached: true, cwd: path.win32.dirname(PHOENIX) },
    });
  });

  it("vale tambem com o cliente escolhido na lista", async () => {
    const stable = machine({ preferred: "Discord" });
    stable.userOpens(PHOENIX);
    await stable.close();
    expect((await stable.reopen()).exe).toBe(PHOENIX);

    const ptb = machine({ preferred: "DiscordPTB" });
    ptb.userOpens(COMMON, PTB_PHOENIX);
    await ptb.close();
    expect((await ptb.reopen()).exe).toBe(PTB_PHOENIX);
  });

  it("reabre o Phoenix instalado em pasta propria", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX_OWN_FOLDER);
    await pc.close();
    expect(await pc.reopen()).toMatchObject({ exe: PHOENIX_OWN_FOLDER, args: [] });
  });

  it("com o Sunbird, reabre pelo sunbird.exe e espera ele se atualizar", async () => {
    // A .old e a DLL em uso depois que o Sunbird se atualiza com o Phoenix aberto.
    for (const opened of [[PHOENIX, SUNBIRD_DLL], [PHOENIX_OWN_FOLDER, SUNBIRD_DLL], [PHOENIX, `${SUNBIRD_DLL}.old`]]) {
      const pc = machine();
      pc.userOpens(...opened);
      await pc.close();
      expect(await pc.reopen()).toEqual({
        exe: SUNBIRD, args: [], options: { stdio: "ignore", detached: true, cwd: path.win32.dirname(SUNBIRD) },
      });
      expect(pc.waits).toEqual([[60, 1_000]]);
    }
  });

  it("reabre o Phoenix do PTB ou do Canary, e nao o Discord estavel", async () => {
    for (const exe of [PTB_PHOENIX, CANARY_PHOENIX]) {
      const pc = machine();
      pc.userOpens(exe);
      await pc.close();
      expect((await pc.reopen()).exe).toBe(exe);
    }
  });

  it("nao depende do tasklist", async () => {
    for (const exe of [PHOENIX, PTB_PHOENIX]) {
      const pc = machine();
      pc.breakTasklist();
      pc.userOpens(exe);
      await pc.close();
      expect((await pc.reopen()).exe).toBe(exe);
    }
  });

  it("sem o tasklist, o Discord comum aberto depois apaga o Phoenix que estava na memoria", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX);
    await pc.close();
    pc.breakTasklist();
    pc.userOpens(COMMON);
    await pc.close();
    expect((await pc.reopen()).exe).toBe(LAUNCHER);
  });

  it("nao depende da varredura, que volta vazia quando o PowerShell estoura o prazo", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX_OWN_FOLDER);
    await pc.close();
    expect((await pc.reopen([])).exe).toBe(PHOENIX_OWN_FOLDER);
  });

  it("lembra do que estava aberto quando a operacao fecha o Discord duas vezes", async () => {
    for (const exe of [PHOENIX, VESKTOP]) {
      const pc = machine();
      pc.userOpens(exe);
      await pc.close();
      await pc.close();
      expect((await pc.reopen()).exe).toBe(exe);
    }
  });

  it("vale para uma abertura so: depois dela, sem nada aberto, volta o iniciador", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX);
    await pc.close();
    await pc.reopen();
    await pc.close();
    expect((await pc.reopen()).exe).toBe(LAUNCHER);
  });

  it("o Discord comum continua abrindo pelo iniciador", async () => {
    const pc = machine();
    pc.userOpens(COMMON);
    await pc.close();
    expect(await pc.reopen()).toEqual({ exe: LAUNCHER, args: ["--disable-quic"], options: { stdio: "ignore", windowsHide: true } });
    expect(pc.waits).toEqual([[]]);
  });

  it("o Vesktop abre solto do app, para nao fechar junto com ele", async () => {
    const pc = machine();
    pc.userOpens(VESKTOP);
    await pc.close();
    expect(await pc.reopen()).toEqual({
      exe: VESKTOP, args: ["--disable-quic"], options: { stdio: "ignore", detached: true, cwd: path.win32.dirname(VESKTOP) },
    });
  });

  it("com os dois abertos, mantem o iniciador e abre um cliente so", async () => {
    for (const phoenix of [PHOENIX, PTB_PHOENIX]) {
      const pc = machine();
      pc.userOpens(phoenix, COMMON);
      await pc.close();
      expect((await pc.reopen()).exe).toBe(LAUNCHER);
      expect(pc.spawned).toHaveLength(1);
    }
  });

  it("outro cliente escolhido na lista vence o Phoenix que estava aberto", async () => {
    const pc = machine({ preferred: "Vesktop" });
    pc.userOpens(PHOENIX);
    await pc.close();
    expect((await pc.reopen()).exe).toBe(VESKTOP);
  });

  it("usa o iniciador se a versao que estava aberta saiu do disco", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX);
    await pc.close();
    pc.files.delete(PHOENIX);
    expect((await pc.reopen()).exe).toBe(LAUNCHER);
  });

  it("a conferencia so olha o perfil da pessoa", async () => {
    const otherAccount = machine();
    otherAccount.userOpens(OTHER_ACCOUNT);
    await otherAccount.close();
    expect((await otherAccount.reopen()).exe).toBe(LAUNCHER);

    const withoutProfile = machine({ localAppData: undefined });
    withoutProfile.userOpens(WORKING_FOLDER);
    await withoutProfile.close();
    expect((await withoutProfile.reopen()).exe).toBe(LAUNCHER);
  });

  it("registra no log qual Discord abriu, sem o nome da pessoa", async () => {
    vi.stubEnv("LOCALAPPDATA", LOCAL);
    const pc = machine();
    for (const abertos of [[PHOENIX], [PHOENIX, SUNBIRD_DLL]]) {
      pc.userOpens(...abertos);
      await pc.close();
      await pc.reopen();
    }
    vi.unstubAllEnvs();
    expect(pc.logged).toEqual([
      { operation: "ativacao", flavour: "Discord", exe: "%LOCALAPPDATA%\\Discord\\phoenix-2.0.101989\\Discord.exe" },
      { operation: "ativacao", flavour: "Discord", exe: "%LOCALAPPDATA%\\Sunbird\\sunbird.exe" },
    ]);
  });

  it("abre o Sunbird escolhido nas opcoes mesmo com o Discord fechado, solto do app e com prazo de 60s", async () => {
    const pc = machine({ preferred: "Sunbird" });
    const installsWithSunbird = [
      { flavour: "Discord", resources: "", exePath: LAUNCHER },
      { flavour: "Sunbird", resources: "", exePath: SUNBIRD },
    ];
    expect(await pc.reopen(installsWithSunbird)).toEqual({
      exe: SUNBIRD, args: [], options: { stdio: "ignore", detached: true, cwd: path.win32.dirname(SUNBIRD) },
    });
    expect(pc.waits).toEqual([[60, 1_000]]);
  });

  it("reabre pelo Sunbird quando discord-phoenix.exe estava rodando com phoenix.dll do Sunbird", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX_NAMED_EXE, SUNBIRD_DLL);
    await pc.close();
    const installs = [
      { flavour: "Discord", resources: "", exePath: LAUNCHER },
      { flavour: "DiscordPhoenix", resources: "", exePath: PHOENIX_NAMED_EXE },
      { flavour: "Sunbird", resources: "", exePath: SUNBIRD },
    ];
    expect(await pc.reopen(installs)).toEqual({
      exe: SUNBIRD, args: [], options: { stdio: "ignore", detached: true, cwd: path.win32.dirname(SUNBIRD) },
    });
    expect(pc.waits).toEqual([[60, 1_000]]);
  });

  it("reabre discord-phoenix.exe direto quando a DLL do Sunbird nao esta em uso", async () => {
    const pc = machine();
    pc.userOpens(PHOENIX_NAMED_EXE);
    await pc.close();
    const installs = [
      { flavour: "Discord", resources: "", exePath: LAUNCHER },
      { flavour: "DiscordPhoenix", resources: "", exePath: PHOENIX_NAMED_EXE },
    ];
    expect(await pc.reopen(installs)).toEqual({
      exe: PHOENIX_NAMED_EXE, args: [], options: { stdio: "ignore", detached: true, cwd: path.win32.dirname(PHOENIX_NAMED_EXE) },
    });
  });
});

// O conserto depende de um comportamento do Windows: aqui ele e testado com um processo de verdade.
describe.runIf(process.platform === "win32")("Windows real: o exe de um processo vivo", () => {
  it("e reconhecido como aberto, e deixa de ser quando o processo sai", async () => {
    const local = fs.mkdtempSync(path.join(os.tmpdir(), "phoenix-João-"));
    const exePath = path.join(local, "Discord", "phoenix-2.0.1", "Discord.exe");
    fs.mkdirSync(path.dirname(exePath), { recursive: true });
    fs.copyFileSync(process.execPath, exePath);
    let child: ReturnType<typeof spawn> | undefined;
    try {
      expect(await findOpenDiscords(local, ["Discord"])).toEqual([]);
      child = spawn(exePath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      await once(child, "spawn");
      expect(await findOpenDiscords(local, ["Discord"])).toEqual([{ flavour: "Discord", phoenix: exePath }]);
      child.kill();
      await once(child, "exit");
      await vi.waitFor(async () => expect(await findOpenDiscords(local, ["Discord"])).toEqual([]), { timeout: 5_000 });
    } finally {
      child?.kill();
      fs.rmSync(local, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 30_000);
});
