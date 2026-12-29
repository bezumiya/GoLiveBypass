import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { ProtonOptimizationCoordinator } from "../electron/proton-optimization";

const mainPath = path.resolve(process.cwd(), "electron/main.ts");
const mainSource = fs.readFileSync(mainPath, "utf8");
const mainFile = ts.createSourceFile(mainPath, mainSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function handlerSource(): string {
  let body: ts.Block | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(mainFile) === "ipcMain.handle" &&
        node.arguments[0]?.getText(mainFile) === '"optimize-proton-route"') {
      const callback = node.arguments[1];
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && callback.body && ts.isBlock(callback.body)) body = callback.body;
    }
    if (!body) ts.forEachChild(node, visit);
  };
  visit(mainFile);
  if (!body) throw new Error("handler optimize-proton-route não encontrado");
  return ts.transpileModule(`async function optimize(event, options) ${body.getText(mainFile)}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
}
function discoveryHandlerSource(): string {
  let body: ts.Block | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(mainFile) === "ipcMain.handle" &&
        node.arguments[0]?.getText(mainFile) === '"discover-proton-routes"') {
      const callback = node.arguments[1];
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && callback.body && ts.isBlock(callback.body)) body = callback.body;
    }
    if (!body) ts.forEachChild(node, visit);
  };
  visit(mainFile);
  if (!body) throw new Error("handler discover-proton-routes não encontrado");
  return ts.transpileModule(`async function discover(event, options) ${body.getText(mainFile)}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
}


function manualHandlerSource(): string {
  let body: ts.Block | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(mainFile) === "ipcMain.handle" &&
        node.arguments[0]?.getText(mainFile) === '"select-proton-route"') {
      const callback = node.arguments[1];
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && callback.body && ts.isBlock(callback.body)) body = callback.body;
    }
    if (!body) ts.forEachChild(node, visit);
  };
  visit(mainFile);
  if (!body) throw new Error("handler select-proton-route não encontrado");
  return ts.transpileModule(`async function select(event, options) ${body.getText(mainFile)}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
}

type Harness = {
  run: (options?: Record<string, unknown>) => Promise<any>;
  settings: Record<string, any>;
  events: any[];
  calls: Record<string, number>;
  coordinator: ProtonOptimizationCoordinator;
  sessions: Map<number, unknown>;
  ctx: Record<string, any>;
  resolveGeneration?: () => void;
};

type ManualHarness = {
  selectManual: (options?: Record<string, unknown>, ownerId?: number) => Promise<any>;
  settings: Record<string, any>;
  calls: Record<string, any>;
  order: string[];
  sessions: Map<number, any>;
  inFlight: Set<string>;
};
type DiscoveryHarness = {
  run: (options?: Record<string, unknown>) => Promise<any>;
  settings: Record<string, any>;
  calls: { catalog?: Record<string, any> };
  events: any[];
  sessions: Map<number, any>;
};

function makeDiscoveryHarness(overrides: Record<string, any> = {}): DiscoveryHarness {
  const settings: Record<string, any> = {
    protonUsername: "user@example.test",
    protonCountry: "",
    protonLastServer: { server: "US#8", pingMs: 144 },
  };
  const calls: { catalog?: Record<string, any> } = {};
  const events: any[] = [];
  const sessions = new Map<number, any>();
  const sender = {
    id: 41,
    isDestroyed: () => false,
    send: (channel: string, payload: any) => events.push({ channel, payload }),
    once: () => {},
    removeListener: () => {},
  };
  const event = { sender };
  const coordinator = new ProtonOptimizationCoordinator();
  const ctx: any = new Proxy({
    isMac: false,
    startupRestoreInFlight: false,
    quitting: false,
    settingsDir: () => "/tmp/test-settings",
    readSharedSettings: () => settings,
    resolveProtonPlan: async () => ({ success: true, status: "free", maxTier: 0 }),
    withWireSockLifecycle: async (_name: string, task: () => Promise<any>) => task(),
    proton: {
      generateProtonRouteCatalog: async (_dir: string, options: Record<string, any>) => {
        calls.catalog = options;
        options.onProgress?.({
          phase: "catalog",
          total: 3,
          tested: 1,
          succeeded: 1,
          server: "NL#2",
          country: "NL",
          city: "Amsterdam",
          tier: "Free",
          load: 21,
          score: 2,
          ...(options.measurePing ? { pingMs: 81 } : {}),
          status: "success",
        });
        return {
          success: true,
          routes: [
            { server: "US#8", country: "US", city: "New York", tier: "Free", load: 12, score: 1, ...(options.measurePing ? { pingMs: 80 } : {}) },
            { server: "NL#2", country: "NL", city: "Amsterdam", tier: "Free", load: 21, score: 2, ...(options.measurePing ? { pingMs: 81 } : {}) },
            { server: "DE#4", country: "DE", city: "Berlin", tier: "Free", load: 19, score: 3, ...(options.measurePing ? { pingMs: 92 } : {}) },
          ],
        };
      },
    },
    protonOptimizations: coordinator,
    manualMeasurementSessions: sessions,
    fs, Date, Error, String, Number, Boolean, Object, Promise, Math, Map, console,
  }, { has: () => true, get: (target, property) => property in target ? target[property as any] : undefined });
  Object.assign(ctx, overrides);
  const compiled = discoveryHandlerSource();
  const factory = new Function("ctx", `with (ctx) { ${compiled}; return discover; }`);
  const fn = factory(ctx);
  return {
    run: (options = {}) => fn(event, options),
    settings,
    calls,
    events,
    sessions,
  };
}


function makeHarness(overrides: Record<string, any> = {}): Harness {
  const settings: Record<string, any> = { protonUsername: "user@example.test" };
  const events: any[] = [];
  const calls: Record<string, number> = {};
  const sessions = new Map<number, unknown>();
  const sender = {
    id: 41,
    isDestroyed: () => false,
    send: (_channel: string, payload: any) => events.push(payload),
    once: () => {},
    removeListener: () => {},
  };
  const event = { sender };
  const coordinator = new ProtonOptimizationCoordinator();
  const ctx: any = new Proxy({
    isMac: false, IS_LINUX: false, IS_WINDOWS: false, quitting: false,
    settingsDir: () => "/tmp/test-settings",
    readSharedSettings: () => settings,
    updateSharedSettings: (patch: any) => { Object.assign(settings, patch); return true; },
    getStatus: () => "INACTIVE",
    getStatusAsync: async () => "INACTIVE",
    linuxStatus: async () => "INACTIVE",
    isWireSockActive: () => false,
    isWireSockActiveAsync: async () => false,
    withWireSockLifecycle: async (_name: string, task: () => Promise<any>) => task(),
    refreshWindowStatus: () => {}, refreshTray: async () => {},
    beginWindowsRouteOperation: () => 1, stopWindowsRouteWatchdog: () => {}, pararWgStatsWatchdog: () => {},
    windowsAllowedAppPaths: () => [], getDiscordInstalls: () => [],
    getDiscordInstallsAsync: async () => [],
    killDiscord: async () => { calls.killDiscord = (calls.killDiscord || 0) + 1; },
    recoverWireSockNetwork: async () => ({ ok: true, residual: [] }), startWireSockService: async () => { calls.startWireSock = (calls.startWireSock || 0) + 1; },
    startDiscordAndConfirm: async () => { calls.startDiscord = (calls.startDiscord || 0) + 1; return true; },
    waitForWindowsRouteSettle: async () => {},
    assertWindowsRouteGeneration: () => {}, windowsRouteStarted: false, windowsRouteState: "inactive",
    startWindowsRouteWatchdog: () => {}, iniciarWgStatsWatchdog: () => {}, waitForWindowsWgReady: async () => ({}),
    linuxDeactivate: async () => {}, linuxActivate: async () => {}, linuxPreflight: async () => ({ ok: true }),
    linuxPreflightRepairable: () => true, linuxPreflightMessage: () => "preflight", runScript: async () => ({ code: 0 }),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    resolveProtonPlan: async () => ({ success: true, status: "free", maxTier: 0 }),
    proton: {
      canReuseMeasuredProfile: () => false,
      matchesMeasuredProfile: () => false,
      MEASUREMENT_CRITERION_VERSION: "test-v2",
      generateOptimalProtonConfig: async (_dir: string, opts: any) => {
        calls.generate = (calls.generate || 0) + 1;
        if (opts.signal.aborted) return { success: false, error: "aborted" };
        return { success: true, server: "US#1", endpoint: "198.51.100.1:51820", downloadMbps: 100, uploadMbps: 20 };
      },
    },
    event,
    Date, Error, String, Number, Boolean, Object, Promise, Math, console, AbortController,
    protonOptimizations: coordinator,
    manualMeasurementSessions: sessions,
  }, { has: () => true, get: (target, property) => property in target ? target[property as any] : undefined });
  Object.assign(ctx, overrides);
  const compiled = handlerSource();
  const factory = new Function("ctx", `with (ctx) { ${compiled}; return optimize; }`);
  const fn = factory(ctx);
  return { run: (options = {}) => fn(event, options), settings, events, calls, coordinator, sessions, ctx };
}

function makeManualHarness(overrides: Record<string, any> = {}): ManualHarness {
  const settings: Record<string, any> = {
    protonUsername: "user@example.test",
    protonCountry: "US",
    protonAutoPing: true,
  };
  const calls: Record<string, any> = {};
  const order: string[] = [];
  const sessions = new Map<number, any>([[41, {
    measurementId: "measurement-1",
    ownerId: 41,
    username: "user@example.test",
    country: "US",
    freeOnly: true,
    autoPing: true,
    candidates: new Map([
      ["US#8", {
        server: "US#8", pingMs: 188, pingStatus: "success",
        preflightStatus: "not-tested", speedStatus: "not-tested",
      }],
      ["NL#2", {
        server: "NL#2", pingStatus: "not-tested",
        preflightStatus: "not-tested", speedStatus: "not-tested",
      }],
      ["US#72", {
        server: "US#72", pingMs: 205, pingStatus: "failed",
        preflightStatus: "not-tested", speedStatus: "not-tested",
      }],
      ["US#99", {
        server: "US#99", pingMs: 210, pingStatus: "success",
        preflightStatus: "failed", speedStatus: "not-tested",
      }],
    ]),
    expiresAt: Date.now() + 10 * 60_000,
  }]]);
  const inFlight = new Set<string>();
  const sender = {
    id: 41,
    isDestroyed: () => false,
    send: () => {},
  };
  const event = { sender };
  const defaultProton = {
    generateManualProtonConfig: async (_dir: string, options: any) => {
      order.push("generate-manual");
      calls.generateManualOptions = options;
      return {
        success: true,
        manual: true,
        server: options.server,
        pingMs: 188,
        endpoint: "198.51.100.8:51820",
        confFile: ".manual-proton-route.test.tmp",
        staged: true,
      };
    },
    promoteStagedProtonConfig: () => order.push("promote"),
    removeStagedProtonConfig: vi.fn(),
    protonIdentityMatches: (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase(),
  };
  const defaultApply = async (generated: any, context: any) => {
    order.push("apply");
    calls.applyContext = context;
    return { ...generated, success: true, manual: true };
  };
  const ctx: any = new Proxy({
    isMac: false, IS_LINUX: false, IS_WINDOWS: false, quitting: false,
    settingsDir: () => "/tmp/test-settings",
    readSharedSettings: () => settings,
    updateSharedSettings: (patch: any) => { Object.assign(settings, patch); return true; },
    getStatus: () => "INACTIVE",
    getStatusAsync: async () => "INACTIVE",
    linuxStatus: async () => "INACTIVE",
    isWireSockActiveAsync: async () => false,
    withWireSockLifecycle: async (_name: string, task: () => Promise<any>) => task(),
    refreshWindowStatus: () => {}, refreshTray: async () => {},
    windowsAllowedAppPaths: () => [], getDiscordInstalls: () => [],
    getDiscordInstallsAsync: async () => [],
    killDiscord: async () => calls.killDiscord = (calls.killDiscord || 0) + 1,
    recoverWireSockNetwork: async () => ({ ok: true, residual: [] }),
    startWireSockService: async () => calls.startWireSock = (calls.startWireSock || 0) + 1,
    startDiscordAndConfirm: async () => { calls.startDiscord = (calls.startDiscord || 0) + 1; return true; },
    waitForWindowsRouteSettle: async () => {},
    beginWindowsRouteOperation: () => 1, assertWindowsRouteGeneration: () => {},
    stopWindowsRouteWatchdog: () => {}, pararWgStatsWatchdog: () => {},
    startWindowsRouteWatchdog: () => {}, iniciarWgStatsWatchdog: () => {},
    linuxDeactivate: async () => {}, linuxActivate: async () => {}, linuxPreflight: async () => ({ ok: true }),
    linuxPreflightRepairable: () => true, linuxPreflightMessage: () => "preflight",
    runScript: async () => ({ code: 0 }),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    resolveProtonPlan: async () => ({ success: true, status: "free", maxTier: 0 }),
    backupProtonConfig: () => { order.push("backup"); return "backup-file"; },
    restoreProtonConfigBackup: () => { order.push("restore"); },
    removeProtonConfigBackup: () => { order.push("backup-remove"); },
    applyProtonRouteResult: defaultApply,
    randomUUID: () => "manual-id",
    manualMeasurementSessions: sessions,
    manualRouteSelectionsInFlight: inFlight,
    proton: defaultProton,
    event,
    Date, Error, String, Number, Boolean, Object, Promise, Math, console, AbortController,
  }, { has: () => true, get: (target, property) => property in target ? target[property as any] : undefined });
  Object.assign(ctx, overrides);
  const compiled = manualHandlerSource();
  const factory = new Function("ctx", `with (ctx) { ${compiled}; return select; }`);
  const fn = factory(ctx);
  return {
    selectManual: (options = {}, ownerId = 41) => fn({ sender: { ...sender, id: ownerId } }, options),
    settings,
    calls,
    order,
    sessions,
    inFlight,
  };
}

describe("handler real de descoberta Proton", () => {
  it("carrega todas as rotas catalogadas sem alterar a rota manual ativa", async () => {
    const h = makeDiscoveryHarness();
    const result = await h.run({ requestId: "discover-me" });

    expect(result).toMatchObject({
      success: true,
      measurementId: "discover-me",
      routes: [
        { server: "NL#2", country: "NL", city: "Amsterdam", tier: "Free", load: 21, score: 2 },
        { server: "DE#4", country: "DE", city: "Berlin", tier: "Free", load: 19, score: 3 },
      ],
    });
    expect(h.calls.catalog).toMatchObject({
      freeOnly: true,
      excludeServers: ["US#8"],
    });
    expect(h.calls.catalog).not.toHaveProperty("size");
    expect(h.calls.catalog).not.toHaveProperty("autoPing");
    expect(h.settings.protonLastServer).toMatchObject({ server: "US#8" });
    expect(h.sessions.get(41)).toMatchObject({
      measurementId: "discover-me",
      username: "user@example.test",
      freeOnly: true,
    });
    expect([...h.sessions.get(41).candidates.keys()]).toEqual(["NL#2", "DE#4"]);
    expect(h.sessions.get(41).candidates.get("NL#2")).toMatchObject({
      server: "NL#2",
      pingStatus: "not-tested",
      preflightStatus: "not-tested",
      speedStatus: "not-tested",
    });
    expect(h.sessions.get(41).candidates.get("NL#2")).not.toHaveProperty("pingMs");
  });
  it("carrega ping medido e disponibiliza as rotas na sessão manual", async () => {
    const h = makeDiscoveryHarness();
    const result = await h.run({ requestId: "discover-ping", measurePing: true });

    expect(h.calls.catalog).toMatchObject({
      measurePing: true,
    });
    expect(result.routes).toEqual([
      { server: "NL#2", country: "NL", city: "Amsterdam", tier: "Free", load: 21, score: 2, pingMs: 81 },
      { server: "DE#4", country: "DE", city: "Berlin", tier: "Free", load: 19, score: 3, pingMs: 92 },
    ]);
    expect(h.sessions.get(41).candidates.get("NL#2")).toMatchObject({
      pingMs: 81,
      pingStatus: "success",
    });
  });

  it("encaminha progresso de catálogo com requestId e metadados públicos", async () => {
    const h = makeDiscoveryHarness();
    await h.run({ requestId: "discover-progress" });

    expect(h.events).toContainEqual({
      channel: "proton-route-discovery-progress",
      payload: expect.objectContaining({
        requestId: "discover-progress",
        phase: "catalog",
        server: "NL#2",
        country: "NL",
        city: "Amsterdam",
        load: 21,
        score: 2,
        status: "success",
      }),
    });
  });

  it("libera a filtragem de servidores para conta Premium", async () => {
    const h = makeDiscoveryHarness({
      resolveProtonPlan: async () => ({ success: true, status: "premium", maxTier: 2 }),
    });
    await h.run({ requestId: "discover-premium" });
    expect(h.calls.catalog).toMatchObject({ freeOnly: false });
    expect(h.sessions.get(41)).toMatchObject({ freeOnly: false });
  });
});

describe("handler real de otimização Proton", () => {
  it("reutiliza cache compatível sem medir", async () => {
    const cached = { success: true, server: "DE#1", endpoint: "198.51.100.2:51820", measurementUsername: "user@example.test" };
    const h = makeHarness({ proton: { canReuseMeasuredProfile: () => true, MEASUREMENT_CRITERION_VERSION: "test-v2", generateOptimalProtonConfig: vi.fn() } });
    h.settings.protonLastServer = cached;
    const result = await h.run({ reuseMeasured: true });
    expect(result).toMatchObject({ success: true, server: "DE#1" });
    expect(h.calls.generate).toBeUndefined();
  });

  it("refaz a medição automática na abertura mesmo com cache compatível", async () => {
    let generated = 0;
    const h = makeHarness({ proton: {
      canReuseMeasuredProfile: () => true,
      MEASUREMENT_CRITERION_VERSION: "test-v2",
      generateOptimalProtonConfig: async () => {
        generated += 1;
        return { success: true, server: "US#1", endpoint: "198.51.100.1:51820", downloadMbps: 100, uploadMbps: 20 };
      },
    } });
    h.settings.protonLastServer = { success: true, server: "DE#1", endpoint: "198.51.100.2:51820", measurementUsername: "user@example.test" };
    const result = await h.run({ refreshOnStartup: true });
    expect(result).toMatchObject({ success: true, server: "US#1" });
    expect(generated).toBe(1);
  });

  it("mede na seleção inicial, persiste velocidade e conserva candidatas", async () => {
    const h = makeHarness();
    const result = await h.run({ speedTest: true });
    expect(result).toMatchObject({ success: true, downloadMbps: 100, uploadMbps: 20 });
    expect(result).not.toHaveProperty("speedSkipped");
    expect(h.events.map(({ phase }) => phase)).not.toContain("resuming");
    expect(h.calls.generate).toBe(1);
    expect(h.settings.protonLastServer).toMatchObject({ measurementVersion: "test-v2", measurementUsername: "user@example.test" });
    expect(h.events.at(-1)).toMatchObject({ phase: "completed", requestId: expect.any(String) });
    expect(h.sessions.has(41)).toBe(true);
  });

  it("adianta quando o túnel está ativo e há reutilização solicitada", async () => {
    const h = makeHarness({ getStatusAsync: async () => "ACTIVE", isWireSockActiveAsync: async () => true });
    h.settings.protonLastServer = { server: "DE#1", endpoint: "198.51.100.2:51820" };
    const result = await h.run({ reuseMeasured: true });
    expect(result).toEqual({ success: true, deferred: true });
    expect(h.calls.generate).toBeUndefined();
    expect(h.calls.killDiscord).toBeUndefined();
  });

  it("adia a nova medição automática quando o túnel já está ativo", async () => {
    let generated = 0;
    const h = makeHarness({
      getStatusAsync: async () => "ACTIVE",
      isWireSockActiveAsync: async () => true,
      proton: {
        canReuseMeasuredProfile: () => true,
        MEASUREMENT_CRITERION_VERSION: "test-v2",
        generateOptimalProtonConfig: async () => {
          generated += 1;
          return { success: true, server: "US#1" };
        },
      },
    });
    h.settings.protonLastServer = { server: "DE#1", endpoint: "198.51.100.2:51820" };
    const result = await h.run({ refreshOnStartup: true });
    expect(result).toEqual({ success: true, deferred: true });
    expect(generated).toBe(0);
    expect(h.calls.killDiscord).toBeUndefined();
  });

  it("troca rota Windows ativa em ordem: pausa, mede, inicia WireSock e reabre Discord", async () => {
    const order: string[] = [];
    const h = makeHarness({ IS_WINDOWS: true, getStatusAsync: async () => "ACTIVE", killDiscord: async () => order.push("kill"),
      recoverWireSockNetwork: async () => { order.push("recover"); return { ok: true, residual: [] }; },
      startWireSockService: async () => order.push("start-wg"),
      waitForWindowsRouteSettle: async () => order.push("settle"),
      startDiscordAndConfirm: async () => { order.push("start-discord"); return true; } });
    const result = await h.run({ speedTest: false });
    expect(result.success).toBe(true);
    expect(order).toEqual(["kill", "recover", "start-wg", "settle", "start-discord"]);
  });

  it("preserva preferências quando a geração falha", async () => {
    const h = makeHarness({ proton: { MEASUREMENT_CRITERION_VERSION: "test-v2", canReuseMeasuredProfile: () => false,
      generateOptimalProtonConfig: async () => ({ success: false, error: "sem candidatos" }) } });
    h.settings.protonCountry = "old";
    const result = await h.run({ speedTest: true, country: "new" });
    expect(result.success).toBe(false);
    expect(h.settings.protonCountry).toBe("old");
    expect(h.settings.protonLastServer).toBeUndefined();
  });

  describe("medição que falha", () => {
    const saved = {
      server: "NL#7", endpoint: "198.51.100.7:51820", country: "NL", tier: "Free", pingMs: 200, downloadMbps: 12, uploadMbps: 6,
      measurementUsername: "user@example.test", measurementVersion: "test-v2", measuredAt: "2026-12-20T10:00:00.000Z",
    };
    const settingsBefore = { protonUsername: "user@example.test", protonRoutePreference: "auto", protonLastServer: saved };
    const timeout = { error: "nenhum candidato respondeu pelo túnel na verificação rápida (12 tempo_esgotado)" };
    const refused = { error: "nenhum candidato respondeu pelo túnel na verificação rápida (12 http_403)", speedSourceRefused: true };
    const resumedOrder = ["fecha-discord", "encerra-tunel", "fecha-discord", "encerra-tunel", "liga-tunel", "assenta", "abre-discord", "vigia"];

    function failing(failure: Record<string, any>, overrides: Record<string, any> = {}, protonOverrides: Record<string, any> = {}) {
      const asked: any[] = [];
      const h = makeHarness({
        proton: {
          MEASUREMENT_CRITERION_VERSION: "test-v2",
          canReuseMeasuredProfile: () => false,
          matchesMeasuredProfile: () => true,
          canKeepSavedRoute: () => true,
          generateOptimalProtonConfig: async (_dir: string, { signal, onProgress, ...filters }: any) => {
            asked.push({ ...filters, cancellable: signal instanceof AbortSignal, progress: typeof onProgress });
            return filters.speedTest
              ? { success: false, ...failure }
              : { success: true, server: "US#9", endpoint: "198.51.100.9:51820", pingMs: 150 };
          },
          ...protonOverrides,
        },
        ...overrides,
      });
      Object.assign(h.settings, structuredClone(settingsBefore));
      return { ...h, asked, speedTests: () => asked.map((filters) => filters.speedTest) };
    }

    function windowsActive(order: string[]) {
      return {
        IS_WINDOWS: true,
        getStatusAsync: async () => "ACTIVE",
        killDiscord: async () => { order.push("fecha-discord"); },
        recoverWireSockNetwork: async () => { order.push("encerra-tunel"); return { ok: true, residual: [] }; },
        startWireSockService: async () => { order.push("liga-tunel"); },
        waitForWindowsRouteSettle: async () => { order.push("assenta"); },
        startDiscordAndConfirm: async () => { order.push("abre-discord"); return true; },
        startWindowsRouteWatchdog: () => { order.push("vigia"); },
      };
    }

    it("com o bypass ligado, volta para a rota que estava em uso e reabre o Discord", async () => {
      const order: string[] = [];
      const h = failing(timeout, windowsActive(order));
      await expect(h.run({ speedTest: true })).resolves.toEqual({
        success: false,
        resumed: true,
        error: `${timeout.error}. A rota anterior voltou e o Discord foi reaberto.`,
      });
      expect(order).toEqual(resumedOrder);
      expect([h.ctx.windowsRouteStarted, h.ctx.windowsRouteState]).toEqual([true, "active"]);
      expect(h.speedTests()).toEqual([true]);
      expect(h.settings).toEqual(settingsBefore);
      expect(h.events.map(({ phase }) => phase)).toEqual(["ping", "resuming", "failed"]);
    });

    it("volta também quando o medidor estoura o tempo ou nem abre", async () => {
      const order: string[] = [];
      const error = "Tempo limite excedido (210s) ao executar proton-confgen.";
      const h = failing(timeout, windowsActive(order), { generateOptimalProtonConfig: async () => { throw new Error(error); } });
      await expect(h.run({ speedTest: true })).resolves
        .toEqual({ success: false, resumed: true, error: `${error} A rota anterior voltou e o Discord foi reaberto.` });
      expect(order).toEqual(resumedOrder);
      expect(h.settings).toEqual(settingsBefore);
    });

    it("não repete que a rota anterior foi preservada", async () => {
      const h = failing({ error: "nenhum servidor concluiu download e upload pelo túnel; a rota anterior foi preservada (6 tempo_esgotado)" }, windowsActive([]));
      const result = await h.run({ speedTest: true });
      expect(result.error).toBe("nenhum servidor concluiu download e upload pelo túnel (6 tempo_esgotado). A rota anterior voltou e o Discord foi reaberto.");
    });

    it("com o site recusando, volta para a mesma rota sem mostrar erro nem velocidade antiga", async () => {
      const order: string[] = [];
      const matches = vi.fn(() => true);
      const h = failing(refused, windowsActive(order), { matchesMeasuredProfile: matches });
      await expect(h.run({ speedTest: true })).resolves
        .toEqual({ success: true, resumed: true, speedSkipped: "kept", server: "NL#7", pingMs: 200 });
      expect(matches).toHaveBeenCalledExactlyOnceWith("/tmp/test-settings", "NL#7", "198.51.100.7:51820");
      expect(order).toEqual(resumedOrder);
      expect(h.speedTests()).toEqual([true]);
      expect(h.settings).toEqual(settingsBefore);
      expect(h.events.map(({ phase }) => phase)).toEqual(["ping", "resuming", "completed"]);
    });

    it.each([["outra rota salva", saved], ["nenhuma rota salva", undefined]])("não dá nome à rota quando o perfil em uso é um .conf próprio: %s", async (_nome, protonLastServer) => {
      const order: string[] = [];
      const h = failing(refused, windowsActive(order), { matchesMeasuredProfile: () => false, canKeepSavedRoute: () => false });
      Object.assign(h.settings, { protonLastServer });
      await expect(h.run({ speedTest: true })).resolves.toEqual({ success: true, resumed: true, speedSkipped: "kept" });
      expect(order).toEqual(resumedOrder);
      expect(h.speedTests()).toEqual([true]);
    });

    it.each([["a medição falha", timeout], ["o site recusa", refused], ["a medição dá certo", { success: true, server: "US#1" }]])("quando %s, reabre o cliente que só é achado enquanto está aberto", async (_nome, outcome) => {
      const portable = { flavour: "Serein", resources: "", exePath: "D:\\Apps\\Serein\\Serein.exe" };
      const seen: Record<string, unknown> = {};
      let open = true;
      const h = failing(outcome, {
        ...windowsActive([]),
        killDiscord: async () => { open = false; },
        getDiscordInstallsAsync: async () => (open ? [portable] : []),
        windowsAllowedAppPaths: (installs: unknown) => { seen.tunnel = installs; return []; },
        startDiscordAndConfirm: async (installs: unknown) => { seen.reopened = installs; return true; },
      });
      await h.run({ speedTest: true });
      expect(seen).toEqual({ tunnel: [portable], reopened: [portable] });
    });

    it("a lista lida antes de fechar só completa a de depois, que pode achar mais clientes", async () => {
      const stable = { flavour: "Discord", resources: "", exePath: "C:\\Discord\\Discord.exe" };
      const vesktop = { flavour: "Vesktop", resources: "", exePath: "D:\\Apps\\Vesktop\\Vesktop.exe" };
      const readings = [[stable], [stable, vesktop]];
      const seen: Record<string, unknown> = {};
      const h = failing(timeout, {
        ...windowsActive([]),
        getDiscordInstallsAsync: async () => readings.shift() ?? [],
        windowsAllowedAppPaths: (installs: unknown) => { seen.tunnel = installs; return []; },
        startDiscordAndConfirm: async (installs: unknown) => { seen.reopened = installs; return true; },
      });
      await h.run({ speedTest: true });
      expect(seen).toEqual({ tunnel: [stable, vesktop, stable], reopened: [stable, vesktop, stable] });
    });

    it("cancelar enquanto o app ainda lê a lista de clientes não fecha nada", async () => {
      const order: string[] = [];
      const h = failing(timeout, {
        ...windowsActive(order),
        getDiscordInstallsAsync: async () => { h.coordinator.cancel("cancela", 41); return []; },
      });
      await expect(h.run({ speedTest: true, requestId: "cancela" })).resolves.toMatchObject({ success: false, cancelled: true });
      expect(order).toEqual([]);
      expect(h.asked).toEqual([]);
    });

    // As limpezas, na ordem: antes de medir, ao religar e ao desfazer.
    it.each([
      ["o túnel não sobe", [true, true, true], "o túnel não subiu", true, "o túnel não subiu. Ative o Bypass para tentar de novo."],
      ["o Discord não abre", [true, true, true], "", false, "o túnel subiu, mas o Discord não iniciou. Ative o Bypass para tentar de novo."],
      ["a limpeza ao religar falha", [true, false, true], "", true, "a rede não foi liberada (wiresock-client.exe). Ative o Bypass para tentar de novo."],
      ["as limpezas ao religar e ao desfazer falham", [true, false, false], "", true, "a rede não foi liberada (wiresock-client.exe). Use Restaurar internet."],
      ["o erro do WireSock já traz instrução", [true, true, true], "Sobrou um processo. Use Restaurar internet antes de tentar novamente. [CODIGO]", true, "Sobrou um processo. [CODIGO]. Ative o Bypass para tentar de novo."],
    ])("diz as duas falhas e uma instrução só quando a rota anterior não volta: %s", async (_nome, cleanups, startError, discordOpens, ending) => {
      const pending = [...cleanups];
      const h = failing(timeout, {
        ...windowsActive([]),
        recoverWireSockNetwork: async () => (pending.shift() ? { ok: true, residual: [] } : { ok: false, residual: ["wiresock-client.exe"] }),
        startWireSockService: async () => { if (startError) throw new Error(startError); },
        startDiscordAndConfirm: async () => discordOpens,
      });
      await expect(h.run({ speedTest: true })).resolves
        .toEqual({ success: false, error: `${timeout.error}. A rota anterior também não voltou: ${ending}` });
      expect(h.ctx.windowsRouteStarted).toBe(false);
      expect(h.settings).toEqual(settingsBefore);
    });

    it("o Discord que não fecha na volta também deixa uma instrução só", async () => {
      const closes = [true, false, false];
      const h = failing(timeout, {
        ...windowsActive([]),
        killDiscord: async () => {
          if (!closes.shift()) throw new Error("Não foi possível encerrar completamente o Discord. Feche o cliente e tente novamente antes de alterar a rota.");
        },
      });
      await expect(h.run({ speedTest: true })).resolves.toEqual({
        success: false,
        error: `${timeout.error}. A rota anterior também não voltou: Não foi possível encerrar completamente o Discord. Use Restaurar internet.`,
      });
    });

    it("cancelar com o bypass ligado continua sem religar nada", async () => {
      const order: string[] = [];
      const h = failing(timeout, windowsActive(order), {
        generateOptimalProtonConfig: async () => {
          h.coordinator.cancel("cancela", 41);
          return { success: false, error: "Operação Proton cancelada." };
        },
      });
      await expect(h.run({ speedTest: true, requestId: "cancela" })).resolves
        .toEqual({ success: false, cancelled: true, error: "Teste cancelado. Ative o Bypass para retomar a configuração salva." });
      expect(order).toEqual(["fecha-discord", "encerra-tunel"]);
      expect(h.settings).toEqual(settingsBefore);
      expect(h.events.map(({ phase }) => phase)).toEqual(["ping", "cancelled"]);
    });

    it("cancelar enquanto a rota anterior volta é recusado, e a volta termina", async () => {
      const seen: unknown[] = [];
      const h = failing(timeout, {
        ...windowsActive([]),
        startWireSockService: async () => { seen.push(h.coordinator.cancel("volta", 41), h.events.at(-1).phase); },
      });
      await expect(h.run({ speedTest: true, requestId: "volta" })).resolves.toMatchObject({ success: false, resumed: true });
      expect(seen).toEqual([false, "resuming"]);
      expect(h.events.at(-1)).toMatchObject({ phase: "failed" });
    });

    it("com o bypass desligado e o site recusando, a rota salva fica sem nova escolha", async () => {
      const h = failing(refused);
      await expect(h.run({ speedTest: true, refreshOnStartup: true })).resolves
        .toEqual({ success: true, speedSkipped: "kept", server: "NL#7", pingMs: 200 });
      expect(h.speedTests()).toEqual([true]);
      expect(h.settings).toEqual(settingsBefore);
    });

    it("decide se a rota fica com a conta, os filtros e o plano de agora", async () => {
      const keep = vi.fn(() => true);
      const h = failing(refused, {}, { canKeepSavedRoute: keep });
      Object.assign(h.settings, { protonUsername: "outra@example.test", protonAvoidFreeMexico: true });
      await h.run({ speedTest: true, country: "NL" });
      expect(keep).toHaveBeenCalledExactlyOnceWith("/tmp/test-settings", saved, {
        username: "outra@example.test", country: "NL", avoidFreeMexico: true, plan: "free",
      });
    });

    it("sem rota salva que sirva, escolhe sem medir e não grava como medida", async () => {
      const h = failing(refused, {}, { canKeepSavedRoute: () => false });
      await expect(h.run({ speedTest: true })).resolves.toMatchObject({ success: true, speedSkipped: "quick", server: "US#9" });
      expect(h.settings.protonRoutePreference).toBe("auto");
      expect(h.settings.protonLastServer).toEqual({
        success: true, server: "US#9", endpoint: "198.51.100.9:51820", pingMs: 150, measurementUsername: "user@example.test",
      });
    });

    it("a medição e a escolha sem medição usam os mesmos filtros", async () => {
      const h = failing(refused, { resolveProtonPlan: async () => ({ success: true, status: "premium", maxTier: 2 }) }, { canKeepSavedRoute: () => false });
      Object.assign(h.settings, { protonAvoidFreeMexico: true, protonAutoPing: false });
      await h.run({ speedTest: true, country: "US" });
      const filters = { username: "user@example.test", countries: "US", freeOnly: false, autoPing: false, avoidFreeMexico: true, cancellable: true, progress: "function" };
      expect(h.asked).toEqual([{ ...filters, speedTest: true }, { ...filters, speedTest: false }]);
    });

    it("mostra o erro da escolha sem medição quando ela também falha", async () => {
      const h = failing(refused, {}, {
        canKeepSavedRoute: () => false,
        generateOptimalProtonConfig: async (_dir: string, opts: any) => {
          if (opts.speedTest) return { success: false, ...refused };
          throw new Error("sem internet");
        },
      });
      await expect(h.run({ speedTest: true })).resolves.toEqual({ success: false, error: "sem internet" });
      expect(h.settings).toEqual(settingsBefore);
    });

    it("cancelar durante a escolha sem medição não troca a rota salva", async () => {
      const h = failing(refused, {}, {
        canKeepSavedRoute: () => false,
        generateOptimalProtonConfig: async (_dir: string, opts: any) => {
          if (opts.speedTest) return { success: false, ...refused };
          h.coordinator.cancel("cancela", 41);
          throw new Error("Operação Proton cancelada.");
        },
      });
      await expect(h.run({ speedTest: true, requestId: "cancela" })).resolves
        .toEqual({ success: false, cancelled: true, error: "Teste cancelado. A configuração anterior foi preservada." });
      expect(h.settings).toEqual(settingsBefore);
    });

    it("com o bypass desligado e outra falha, só mostra o erro, como antes", async () => {
      const h = failing(timeout);
      await expect(h.run({ speedTest: true })).resolves.toEqual({ success: false, error: timeout.error });
      expect(h.speedTests()).toEqual([true]);
      expect(h.settings).toEqual(settingsBefore);
    });

    it.each([
      ["a rota salva fica", refused, true],
      ["a rota é escolhida sem medição", refused, false],
      ["outra falha", timeout, true],
    ])("com o bypass desligado no Windows, não abre nem fecha nada: %s", async (_nome, failure, keep) => {
      const order: string[] = [];
      const h = failing(failure, { ...windowsActive(order), getStatusAsync: async () => "INACTIVE" }, { canKeepSavedRoute: () => keep });
      await h.run({ speedTest: true });
      expect(order).toEqual([]);
    });

    it("'Continuar sem medição' que falha com o bypass ligado não mexe no Discord nem no túnel", async () => {
      const order: string[] = [];
      const h = failing(timeout, windowsActive(order), { generateOptimalProtonConfig: async () => ({ success: false, error: "sem internet" }) });
      await expect(h.run({ speedTest: false })).resolves.toEqual({ success: false, error: "sem internet" });
      expect(order).toEqual([]);
    });

    it("'Continuar sem medição' que dá certo não diz que o site recusou nem grava como medida", async () => {
      const h = failing(timeout);
      const result = await h.run({ speedTest: false });
      expect(h.speedTests()).toEqual([false]);
      expect(result).not.toHaveProperty("speedSkipped");
      expect(h.settings.protonLastServer).not.toHaveProperty("measuredAt");
    });
  });

  it("cancelamento por requestId aborta a geração e conserva candidatas para seleção manual", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const h = makeHarness({ proton: { MEASUREMENT_CRITERION_VERSION: "test-v2", canReuseMeasuredProfile: () => false,
      generateOptimalProtonConfig: async (_dir: string, opts: any) => {
        await pending;
        return opts.signal.aborted ? { success: false, error: "aborted" } : { success: true, server: "US#1" };
      } } });
    const run = h.run({ speedTest: true, requestId: "cancel-me" });
    await Promise.resolve();
    expect(h.coordinator.cancel("cancel-me", 41)).toBe(true);
    release();
    await expect(run).resolves.toMatchObject({ success: false, cancelled: true });
    expect(h.settings.protonLastServer).toBeUndefined();
    expect(h.sessions.has(41)).toBe(true);
    expect(h.sessions.get(41)).toMatchObject({ measurementId: "cancel-me" });
  });

  it("persiste preferência automática ao concluir uma nova medição", async () => {
    const h = makeHarness();
    await expect(h.run({ speedTest: true })).resolves.toMatchObject({ success: true });
    expect(h.settings.protonRoutePreference).toBe("auto");
  });

  it("coordenador rejeita concorrência e protege cancelamento por owner", () => {
    const c = new ProtonOptimizationCoordinator();
    const first = c.start("r1", 1)!;
    expect(c.start("r2", 2)).toBeUndefined();
    expect(c.cancel("r1", 2)).toBe(false);
    expect(c.cancel("r1", 1)).toBe(true);
    c.finish(first);
    const second = c.start("r2", 2)!;
    c.finish(first);
    expect(c.isCurrent(second)).toBe(true);
  });

  it("handler rejeita uma segunda seleção enquanto a primeira ainda mede", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const h = makeHarness({ proton: { MEASUREMENT_CRITERION_VERSION: "test-v2", canReuseMeasuredProfile: () => false,
      generateOptimalProtonConfig: async () => { await pending; return { success: true, server: "US#1" }; } } });
    const first = h.run({ speedTest: true, requestId: "first" });
    await Promise.resolve();
    await expect(h.run({ speedTest: true, requestId: "second" })).resolves.toEqual({ success: false, error: "Já existe uma seleção de rota em andamento." });
    release();
    await expect(first).resolves.toMatchObject({ success: true });
  });

  it("rejeita seleção manual fora da sessão e não chama o helper", async () => {
    const h = makeManualHarness();
    const result = await h.selectManual({ measurementId: "old", server: "US#8" });

    expect(result.success).toBe(false);
    expect(result.error).toContain("medição");
    expect(h.calls.generateManualOptions).toBeUndefined();
  });

  it("rejeita proprietário diferente, servidor ausente e ping inválido", async () => {
    const h = makeManualHarness();
    await expect(h.selectManual({ measurementId: "measurement-1", server: "US#8" }, 42))
      .resolves.toMatchObject({ success: false });
    await expect(h.selectManual({ measurementId: "measurement-1", server: "DE#1" }))
      .resolves.toMatchObject({ success: false });
    await expect(h.selectManual({ measurementId: "measurement-1", server: "US#72" }))
      .resolves.toMatchObject({ success: false });
    expect(h.calls.generateManualOptions).toBeUndefined();
  });

  it("rejeita rota explicitamente reprovada no preflight", async () => {
    const h = makeManualHarness();
    const result = await h.selectManual({ measurementId: "measurement-1", server: "US#99" });

    expect(result.success).toBe(false);
    expect(result.error).toContain("preflight");
    expect(h.calls.generateManualOptions).toBeUndefined();
  });
  it("valida sob demanda uma rota catalogada sem ping armazenado", async () => {
    const h = makeManualHarness();
    const result = await h.selectManual({ measurementId: "measurement-1", server: "NL#2" });

    expect(h.calls.generateManualOptions).toMatchObject({ server: "NL#2" });
    expect(result).toMatchObject({ success: true, manual: true, server: "NL#2" });
  });

  it("seleciona servidor exato e conserva sessão para outra escolha", async () => {
    const h = makeManualHarness();
    const result = await h.selectManual({ measurementId: "measurement-1", server: "US#8" });

    expect(h.calls.generateManualOptions).toMatchObject({ server: "US#8" });
    expect(h.order).toEqual(["generate-manual", "backup", "promote", "apply", "backup-remove"]);
    expect(result).toMatchObject({ success: true, manual: true, server: "US#8" });
    expect(h.calls.startDiscord).toBeUndefined();
    expect(h.sessions.has(41)).toBe(true);
  });

  it("preserva o perfil anterior e a sessão quando a aplicação manual falha", async () => {
    const h = makeManualHarness({
      applyProtonRouteResult: async () => {
        h?.order.push("apply");
        return { success: false, manual: true, error: "rota indisponível" };
      },
    });
    const result = await h.selectManual({ measurementId: "measurement-1", server: "US#8" });

    expect(result).toMatchObject({ success: false });
    expect(h.order).toContain("restore");
    expect(h.order).toContain("backup-remove");
    expect(h.sessions.has(41)).toBe(true);
  });

  it("recusa a segunda seleção enquanto a primeira está aplicando", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const h = makeManualHarness({
      applyProtonRouteResult: async (generated: any) => {
        h?.order.push("apply");
        await pending;
        return { ...generated, success: true, manual: true };
      },
    });
    const first = h.selectManual({ measurementId: "measurement-1", server: "US#8" });
    await Promise.resolve();
    await expect(h.selectManual({ measurementId: "measurement-1", server: "US#8" }))
      .resolves.toMatchObject({ success: false, error: expect.stringContaining("andamento") });
    release();
    await expect(first).resolves.toMatchObject({ success: true });
  });
});
