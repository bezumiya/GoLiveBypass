import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { ProtonOptimizationCoordinator } from "../electron/proton-optimization";
import { tailErroScript } from "../electron/script-stderr";

// Troca de rota no Linux com o tunel ativo: desativar e reativar sao uma operacao so,
// e a senha do sudo e pedida no maximo uma vez (AGENTS.md). Desde o #473 o --uninstall
// sempre autoriza; com um fallback por chamada, desativar + reativar pediam duas vezes.
// Aqui rodam os fluxos reais do main.ts (applyProtonRouteResult, optimize-proton-route,
// linuxDeactivate/linuxActivate, fallback e parser de elevacao) contra um runScript
// que segue o protocolo do standalone com GOLIVE_SUDO_UI=1: sem o arquivo da janela,
// provider_missing antes de mexer em qualquer coisa; com ele, valida a senha.
const mainPath = path.resolve(process.cwd(), "electron/main.ts");
const mainSource = fs.readFileSync(mainPath, "utf8");
const mainFile = ts.createSourceFile(mainPath, mainSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function declarationText(names: string[]): string {
  const found = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) {
      found.set(node.name.text, node.getText(mainFile));
    } else if (ts.isVariableStatement(node) && node.parent === mainFile) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && names.includes(declaration.name.text)) {
          found.set(declaration.name.text, node.getText(mainFile));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(mainFile);
  const missing = names.filter((name) => !found.has(name));
  if (missing.length > 0) throw new Error(`nao encontrado no main.ts: ${missing.join(", ")}`);
  return names.map((name) => found.get(name)).join("\n\n");
}

function handlerText(channel: string): string {
  let body: string | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText(mainFile) === "ipcMain.handle"
      && node.arguments[0]?.getText(mainFile) === `"${channel}"`) {
      const callback = node.arguments[1];
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && ts.isBlock(callback.body)) {
        body = callback.body.getText(mainFile);
      }
    }
    if (!body) ts.forEachChild(node, visit);
  };
  visit(mainFile);
  if (!body) throw new Error(`handler ${channel} nao encontrado`);
  return `async function optimize(event, options) ${body}`;
}

const compiled = ts.transpileModule([
  declarationText([
    "LINUX_ELEVATION_PREFIX", "LINUX_ELEVATION_MAX_LINE_LENGTH", "LINUX_ELEVATION_LOG_EVENTS",
    "LINUX_ELEVATION_PROVIDERS", "LINUX_ELEVATION_RESULTS", "LINUX_ELEVATION_DETAIL_RULES",
    "LINUX_ELEVATION_DETAIL_VALUES", "LINUX_GUI_PASSWORD_ATTEMPTS", "parseLinuxElevationLine",
    "persistLinuxElevationEvent", "consumeLinuxElevationEvents", "createLinuxPasswordFallback",
    "createLinuxOperationPasswordFallback", "linuxActivate", "linuxActivateInner", "linuxDeactivate",
    "applyProtonRouteResult",
  ]),
  handlerText("optimize-proton-route"),
].join("\n\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;

const CORRECT = "senha-certa";
type Spawn = { args: string; passFile: string | null; ui: string | undefined };
type Result = { code: number; stdout: string; stderr: string };

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function makeOperation(options: {
  answers: Array<string | null>;
  tunnelUp?: boolean;
  activationFails?: boolean;
  preflightFailsOnce?: boolean;
  measurementFails?: boolean;
  cancelDuringMeasurement?: boolean;
}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "golive-operacao-"));
  cleanups.push(tmp);
  const system = { tunnelUp: options.tunnelUp ?? true };
  const spawns: Spawn[] = [];
  const order: string[] = [];
  const answers = [...options.answers];
  const prompts: boolean[] = [];
  const warnings: string[] = [];
  const watchdogs: string[] = [];
  const optimizations = new ProtonOptimizationCoordinator();
  let preflights = 0;

  // O standalone com GOLIVE_SUDO_UI=1: autoriza antes de fechar o Discord ou mexer no
  // namespace. Sem o arquivo da janela, sinaliza provider_missing e para.
  const runScript = async (args: string[], onChunk?: (chunk: string) => void, extraEnv?: Record<string, string>): Promise<Result> => {
    const joined = args.join(" ");
    const passFile = extraEnv?.GOLIVE_SUDO_PASS_FILE ?? null;
    spawns.push({ args: joined, passFile, ui: extraEnv?.GOLIVE_SUDO_UI });
    order.push(joined);
    const reply = (code: number, stderr: string): Result => {
      if (stderr) onChunk?.(stderr);
      return { code, stdout: code === 0 && joined.startsWith("--status") ? JSON.stringify({ discords: [] }) : "", stderr };
    };
    if (joined.startsWith("--status")) return reply(0, "");
    const password = passFile && fs.existsSync(passFile) ? fs.readFileSync(passFile, "utf8").trim() : "";
    if (!password) {
      return reply(1, [
        "[elevation] prompt.unavailable provider=none result=unavailable input=not_applicable reason=provider_missing",
        "Falha: nao foi possivel autorizar o sudo (resultado unavailable). A ativacao foi cancelada sem alterar o sistema.",
        "[X] nao foi possivel autorizar o sudo (resultado unavailable). A desativacao foi cancelada; o Discord continua aberto.",
        "",
      ].join("\n"));
    }
    if (password !== CORRECT) {
      return reply(1, "[elevation] sudo.validation provider=gui result=rejected code=1 phase=password reason=incorrect_password\n");
    }
    onChunk?.("[elevation] sudo.validation provider=gui result=accepted code=0 phase=password\n");
    if (joined === "--uninstall") system.tunnelUp = false;
    if (joined === "--yes --cleanup-legacy") {
      // Falha comum depois de autorizar (namespace, launcher): nada de senha nela.
      if (options.activationFails) return reply(1, "[X] Nao foi possivel criar o namespace WireGuard.\n");
      system.tunnelUp = true;
    }
    return reply(0, "");
  };

  const ctx: Record<string, unknown> = {
    fs, path, tmpdir: () => tmp, tailErroScript, runScript,
    linuxReadAccess: { retryAfterPassword: () => {}, read: () => runScript(["--status", "--json", "--non-interactive"]) },
    promptLinuxSudoPassword: async (incorrect: boolean) => {
      prompts.push(incorrect);
      order.push("janela");
      return answers.length > 1 ? answers.shift() : answers[0];
    },
    logger: {
      info: () => {}, error: () => {}, logEvent: () => {},
      warn: (_area: string, event: string) => warnings.push(event),
    },
    IS_LINUX: true, IS_WINDOWS: false, isMac: false, quitting: false, startupRestoreInFlight: false,
    stopProtonFailoverMonitor: () => watchdogs.push("stop-failover"),
    pararWgStatsWatchdog: () => watchdogs.push("stop-wgstats"),
    stopLinuxHealthWatchdog: () => watchdogs.push("stop-health"),
    iniciarWgStatsWatchdog: () => watchdogs.push("start-wgstats"),
    startLinuxHealthWatchdog: () => watchdogs.push("start-health"),
    linuxWgStats: async () => ({ ok: false }),
    linuxStatus: async () => (system.tunnelUp ? "ACTIVE" : "INACTIVE"),
    linuxPreflight: async () => {
      preflights += 1;
      return options.preflightFailsOnce && preflights === 1 ? { ok: false, errors: ["teste"] } : { ok: true, errors: [] };
    },
    linuxPreflightRepairable: () => false,
    linuxPreflightMessage: () => "Preflight reprovado no teste.",
    clearSessionMarker: () => {}, writeSessionMarker: () => {}, sessionMarkerPaths: () => [],
    persistBypassEnabled: () => {}, ensureProtonActivationProfile: async () => {},
    readSharedSettings: () => ({ protonUsername: "conta@example.test", protonCountry: "", protonAutoPing: true }),
    updateSharedSettings: () => true,
    protonCanonicalConfig: () => path.join(tmp, "wireguard.conf"),
    restoreProtonConfigBackup: () => {},
    settingsDir: () => tmp,
    withWireSockLifecycle: async (_name: string, task: () => Promise<unknown>) => task(),
    resolveProtonPlan: async () => ({ success: true, status: "free", maxTier: 0 }),
    proton: {
      canReuseMeasuredProfile: () => false,
      MEASUREMENT_CRITERION_VERSION: "teste",
      generateOptimalProtonConfig: async () => {
        order.push("medicao");
        if (options.cancelDuringMeasurement) optimizations.cancel("teste-velocidade", 41);
        return options.measurementFails
          ? { success: false, error: "medicao falhou no teste" }
          : { success: true, server: "US#1", endpoint: "198.51.100.1:51820" };
      },
    },
    protonOptimizations: optimizations,
    manualMeasurementSessions: new Map(),
    MANUAL_MEASUREMENT_TTL_MS: 600_000,
    refreshWindowStatus: () => {}, refreshTray: async () => {},
  };
  const gui = new Function("ctx", `with (ctx) {
    let linuxStatusCache = null;
    ${compiled}
    return { linuxDeactivate, linuxActivate, applyProtonRouteResult, optimize };
  }`)(new Proxy(ctx, { has: (target, key) => key in target })) as {
    linuxDeactivate: (onChunk: (chunk: string) => void) => Promise<void>;
    linuxActivate: (onChunk: (chunk: string) => void) => Promise<void>;
    applyProtonRouteResult: (generated: Record<string, unknown>, context: Record<string, unknown>) => Promise<{ success: boolean; error?: string }>;
    optimize: (event: unknown, options: Record<string, unknown>) => Promise<{ success: boolean; error?: string }>;
  };
  const event = { sender: { id: 41, isDestroyed: () => false, send: () => {}, once: () => {}, removeListener: () => {} } };
  return {
    gui,
    system,
    spawns,
    order,
    prompts,
    warnings,
    watchdogs,
    selectManualRoute: () => gui.applyProtonRouteResult(
      { success: true, manual: true, server: "NL#2", pingMs: 81, endpoint: "198.51.100.8:51820" },
      { status: "ACTIVE", username: "conta@example.test", country: "", freeOnly: true, autoPing: true, configBackup: "backup", previousSettings: {} },
    ),
    speedTest: () => gui.optimize(event, { speedTest: true, requestId: "teste-velocidade" }),
    elevated: () => spawns.filter((spawn) => !spawn.args.startsWith("--status")),
    passFilesLeft: () => fs.readdirSync(tmp).filter((name) => name.startsWith("golive-sudo-")),
  };
}

describe("senha do sudo uma vez por operacao na troca de rota do Linux", () => {
  it("rota manual com o tunel ativo: desativar e reativar pedem a senha uma vez", async () => {
    const op = makeOperation({ answers: [CORRECT] });
    const result = await op.selectManualRoute();
    expect(result.success).toBe(true);
    expect(op.prompts).toEqual([false]);
    const elevated = op.elevated();
    expect(elevated.map((spawn) => spawn.args)).toEqual(["--uninstall", "--uninstall", "--yes --cleanup-legacy"]);
    expect(elevated.every((spawn) => spawn.ui === "1")).toBe(true);
    expect(elevated[0]?.passFile).toBeNull();
    // A reativacao leva o mesmo arquivo 0600 da desativacao, apagado no fim.
    expect(elevated[2]?.passFile).toBe(elevated[1]?.passFile);
    expect(op.passFilesLeft()).toEqual([]);
    expect(op.system.tunnelUp).toBe(true);
  });

  it("rota manual: cancelar a janela encerra a troca, sem segundo pedido no rollback", async () => {
    const op = makeOperation({ answers: [null, CORRECT] });
    const result = await op.selectManualRoute();
    expect(result.success).toBe(false);
    expect(result.error).toContain("A desativacao foi cancelada");
    expect(op.prompts).toHaveLength(1);
    expect(op.elevated().map((spawn) => spawn.args)).toEqual(["--uninstall"]);
    expect(op.warnings).toContain("rota manual.rollback.sem-senha");
    // O tunel nao chegou a cair: a rota anterior segue e os vigias voltam.
    expect(op.system.tunnelUp).toBe(true);
    expect(op.watchdogs.slice(-2)).toEqual(["start-wgstats", "start-health"]);
    expect(op.passFilesLeft()).toEqual([]);
  });

  it("rota manual: o rollback reaproveita a senha da troca", async () => {
    const op = makeOperation({ answers: [CORRECT], preflightFailsOnce: true });
    const result = await op.selectManualRoute();
    expect(result.success).toBe(false);
    expect(op.prompts).toHaveLength(1);
    const elevated = op.elevated();
    expect(elevated.map((spawn) => spawn.args)).toEqual(["--uninstall", "--uninstall", "--uninstall", "--yes --cleanup-legacy"]);
    expect(new Set(elevated.slice(1).map((spawn) => spawn.passFile)).size).toBe(1);
    expect(op.passFilesLeft()).toEqual([]);
    expect(op.system.tunnelUp).toBe(true);
  });

  it("rota manual: falha da ativacao depois da senha aceita nao reabre a janela", async () => {
    const op = makeOperation({ answers: [CORRECT], activationFails: true });
    const result = await op.selectManualRoute();
    expect(result.success).toBe(false);
    expect(op.prompts).toHaveLength(1);
    expect(op.elevated().filter((spawn) => spawn.passFile === null)).toHaveLength(1);
    expect(op.passFilesLeft()).toEqual([]);
  });

  it("teste de velocidade com o tunel ativo: uma senha para desativar antes e reativar depois", async () => {
    const op = makeOperation({ answers: [CORRECT] });
    const result = await op.speedTest();
    expect(result.success).toBe(true);
    expect(op.prompts).toEqual([false]);
    expect(op.order).toEqual(["--uninstall", "janela", "--uninstall", "medicao", "--yes --cleanup-legacy", "--status --json --non-interactive"]);
    const elevated = op.elevated();
    expect(elevated[2]?.passFile).toBe(elevated[1]?.passFile);
    expect(op.passFilesLeft()).toEqual([]);
    expect(op.system.tunnelUp).toBe(true);
  });

  it("teste de velocidade: a medicao que falha religa a rota anterior com a mesma senha", async () => {
    const op = makeOperation({ answers: [CORRECT], measurementFails: true });
    const result = await op.speedTest();
    expect(result).toMatchObject({ success: false, resumed: true });
    expect(op.prompts).toEqual([false]);
    const elevated = op.elevated();
    expect(elevated.map((spawn) => spawn.args)).toEqual(["--uninstall", "--uninstall", "--yes --cleanup-legacy"]);
    expect(elevated[2]?.passFile).toBe(elevated[1]?.passFile);
    expect(op.system.tunnelUp).toBe(true);
    expect(op.passFilesLeft()).toEqual([]);
  });

  it("teste de velocidade: o arquivo da janela some mesmo quando a rota anterior nao volta", async () => {
    const op = makeOperation({ answers: [CORRECT], measurementFails: true, activationFails: true });
    const result = await op.speedTest();
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty("resumed");
    expect(result.error).toContain("medicao falhou no teste");
    expect(result.error).toContain("A rota anterior também não voltou");
    expect(op.prompts).toHaveLength(1);
    expect(op.passFilesLeft()).toEqual([]);
  });

  it("teste de velocidade: cancelar a medicao nao religa nada e o arquivo da janela some", async () => {
    const op = makeOperation({ answers: [CORRECT], measurementFails: true, cancelDuringMeasurement: true });
    const result = await op.speedTest();
    expect(result).toMatchObject({ success: false, cancelled: true });
    expect(op.prompts).toEqual([false]);
    expect(op.elevated().map((spawn) => spawn.args)).toEqual(["--uninstall", "--uninstall"]);
    expect(op.passFilesLeft()).toEqual([]);
  });

  it("teste de velocidade: cancelar a janela para antes da medicao", async () => {
    const op = makeOperation({ answers: [null, CORRECT] });
    const result = await op.speedTest();
    expect(result.success).toBe(false);
    expect(op.prompts).toHaveLength(1);
    expect(op.order).toEqual(["--uninstall", "janela"]);
    expect(op.system.tunnelUp).toBe(true);
  });

  // Bandeja, Sair e os botoes seguem com o fallback da propria chamada.
  it("chamadas avulsas continuam com fallback proprio, apagado no fim de cada uma", async () => {
    const op = makeOperation({ answers: [CORRECT] });
    await op.gui.linuxDeactivate(() => {});
    expect(op.passFilesLeft()).toEqual([]);
    await op.gui.linuxActivate(() => {});
    expect(op.prompts).toHaveLength(2);
    const files = op.elevated().map((spawn) => spawn.passFile).filter(Boolean);
    expect(new Set(files).size).toBe(2);
    expect(op.passFilesLeft()).toEqual([]);
  });
});
