import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { describe, expect, it } from "vitest";
import {
  buildCountryFlagSvg,
  extractCountryCode,
  filterReachableProtonRoutes,
  formatProtonRouteLabel,
  GATEWAY_OP_STREAM_CREATE,
  GATEWAY_OP_STREAM_DELETE,
  GATEWAY_OP_STREAM_WATCH,
  groupRoutesByCountry,
  hasConfiguredVpn,
  normalizeProtonUsername,
  parseAndSortProtonRoutes,
  parseNativeResponse,
  shouldHoldStreamFrame,
  shouldShowStartupPopup,
} from "../src/contracts";
import {
  evaluateStreamClaim,
  initialStreamClaimState,
  STREAM_NATIVE_GRACE_MS,
} from "../src/stability";
import {
  assinaturaDoRelato,
  decidirEnvio,
  redigir,
  segredosRemanescentes,
  validarCamposRelato,
} from "../src/bug-report";
import {
  buildGitHubReleasesApiUrl,
  buildGitHubReleasesAtomUrl,
  chooseSunbirdRelease,
  compareSunbirdVersions,
  isGitHubRateLimitError,
  OFFICIAL_UPDATE_REPOSITORY,
  parseSha256File,
  parseSunbirdReleaseTag,
  secureSunbirdUpdateUrl,
  selectSunbirdReleaseFromApi,
  selectSunbirdReleaseFromAtom,
  TEST_UPDATE_REPOSITORY,
  validateSunbirdBundleHeader,
} from "../src/updater";

describe("goLiveBypass-sunbird contratos e estabilidade", () => {
  it("normaliza username Proton removendo dominios", () => {
    expect(normalizeProtonUsername("  alice@proton.me ")).toBe("alice");
    expect(normalizeProtonUsername("bob@protonmail.com")).toBe("bob");
    expect(normalizeProtonUsername("carol@pm.me")).toBe("carol");
  });

  it("valida respostas JSON da ABI nativa de forma fail-closed", () => {
    expect(parseNativeResponse(undefined)).toEqual({
      ok: false,
      schema: 1,
      error: "empty_native_reply",
    });
    expect(parseNativeResponse("{broken")).toEqual({
      ok: false,
      schema: 1,
      error: "invalid_native_json",
    });
    expect(parseNativeResponse('{"ok":true,"schema":1,"state":"inactive","pid":123}')).toEqual({
      ok: true,
      schema: 1,
      state: "inactive",
      pid: 123,
    });
  });

  it("AST segura STREAM_CREATE e STREAM_WATCH apenas quando ativo e tunel desligado", () => {
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_CREATE, automaticStreamTunnel: true, vpnActive: false }),
    ).toBe(true);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_WATCH, automaticStreamTunnel: true, vpnActive: false }),
    ).toBe(true);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_CREATE, automaticStreamTunnel: false, vpnActive: false }),
    ).toBe(false);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_CREATE, automaticStreamTunnel: true, vpnActive: true }),
    ).toBe(false);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_DELETE, automaticStreamTunnel: true, vpnActive: false }),
    ).toBe(false);
  });

  it("stability: so acusa falha 2001 apos 30s com sinal nativo conhecido zerado", () => {
    const t0 = 1_000_000;
    const s1 = evaluateStreamClaim(
      { now: t0, senderClaimed: true, nativeStreamCount: 0 },
      initialStreamClaimState(),
    );
    expect(s1.status).toBe("warming");
    expect(s1.warn).toBe(false);

    const s2 = evaluateStreamClaim(
      { now: t0 + STREAM_NATIVE_GRACE_MS, senderClaimed: true, nativeStreamCount: 0 },
      s1.state,
    );
    expect(s2.status).toBe("failed");
    expect(s2.warn).toBe(true);
  });

  it("bug-report: redige segredos L1/L2 e deduplica por 48h", () => {
    const raw = "PrivateKey = abc12345\nuser=/home/alice/x\nsenha=MinhaSenhaSecreta";
    const segredos = ["MinhaSenhaSecreta"];
    const limpo = redigir(raw, segredos);
    expect(limpo).not.toContain("abc12345");
    expect(limpo).not.toContain("MinhaSenhaSecreta");
    expect(limpo).not.toContain("/home/alice");
    expect(segredosRemanescentes(limpo, segredos)).toEqual([]);

    const sig = assinaturaDoRelato("Erro stream", "Nao abre");
    expect(decidirEnvio({ assinatura: sig, enviado_em: 1000, issue_url: "https://x/1" }, sig, 2000)).toEqual({
      acao: "dedup",
      issue_url: "https://x/1",
    });
  });

  it("bug-report: exige titulo e descricao preenchidos antes de enviar e redige padroes sensiveis", () => {
    expect(validarCamposRelato("", "detalhe")).toMatchObject({ ok: false });
    expect(validarCamposRelato("Erro na live", "   ")).toMatchObject({ ok: false });
    const guiErr = validarCamposRelato("Erro", "", "gui");
    expect(guiErr.ok).toBe(false);
    if (!guiErr.ok) expect(guiErr.erro).not.toContain("/golive report");

    expect(validarCamposRelato("  Erro na live  ", "  Tela preta apos ativar  ")).toEqual({
      ok: true,
      titulo: "Erro na live",
      descricao: "Tela preta apos ativar",
    });

    const sensitive = [
      "Key is not the correct length or format: 'SUPERSECRETWGKEY'",
      '{"password":"Minha,Senha}ComSimbolos","UID":"uid-secreto-123"}',
      "path=/run/media/joao/disco e /var/home/maria/conf",
    ].join("\n");
    const cleaned = redigir(sensitive, []);
    expect(cleaned).not.toContain("SUPERSECRETWGKEY");
    expect(cleaned).not.toContain("Minha,Senha}ComSimbolos");
    expect(cleaned).not.toContain("uid-secreto-123");
    expect(cleaned).not.toContain("/run/media/joao");
    expect(cleaned).not.toContain("/var/home/maria");
  });

  it("stability: sinal unknown reinicia janela de 30s e failed-known nao repete alerta", () => {
    const t0 = 5_000_000;
    const s1 = evaluateStreamClaim(
      { now: t0, senderClaimed: true, nativeStreamCount: 0 },
      initialStreamClaimState(),
    );
    const sUnknown = evaluateStreamClaim(
      { now: t0 + 25_000, senderClaimed: true, nativeStreamCount: null },
      s1.state,
    );
    expect(sUnknown.status).toBe("unknown");
    expect(sUnknown.state.claimSince).toBe(0);

    const sRestart = evaluateStreamClaim(
      { now: t0 + 26_000, senderClaimed: true, nativeStreamCount: 0 },
      sUnknown.state,
    );
    expect(sRestart.status).toBe("warming");

    const sFail = evaluateStreamClaim(
      { now: t0 + 26_000 + STREAM_NATIVE_GRACE_MS, senderClaimed: true, nativeStreamCount: 0 },
      sRestart.state,
    );
    expect(sFail.status).toBe("failed");
    expect(sFail.warn).toBe(true);

    const sRepeat = evaluateStreamClaim(
      { now: t0 + 26_000 + STREAM_NATIVE_GRACE_MS + 1000, senderClaimed: true, nativeStreamCount: 0 },
      sFail.state,
    );
    expect(sRepeat.status).toBe("failed-known");
    expect(sRepeat.warn).toBe(false);
  });

  it("bug-report: lida com caracteres especiais regex nos segredos e borda de 48h", () => {
    const seg = "P@ss$w0rd.*[123]+?";
    const texto = `erro ao logar com ${seg} em C:\\Users\\joao\\app`;
    const red = redigir(texto, [seg]);
    expect(red).not.toContain(seg);
    expect(red).not.toContain("joao");
    expect(segredosRemanescentes(red, [seg])).toEqual([]);

    const sig = assinaturaDoRelato("Titulo", "Desc");
    const last = { assinatura: sig, enviado_em: 1000, issue_url: "https://x/2" };
    expect(decidirEnvio(last, sig, 1000 + 48 * 3600 - 1).acao).toBe("dedup");
    expect(decidirEnvio(last, sig, 1000 + 48 * 3600).acao).toBe("enviar");
    expect(decidirEnvio(last, sig, 900).acao).toBe("enviar");
  });

  it("bug-report: segredos curtos contidos em [REDACTED] nao disparam falso positivo", () => {
    const seg = "RED";
    const red = redigir("erro RED aqui", [seg]);
    expect(red).toBe("erro [REDACTED] aqui");
    expect(segredosRemanescentes(red, [seg])).toEqual([]);
  });

  it("AST segura frame enquanto astPreparing=true ou gatewayConfirmed=false", () => {
    expect(
      shouldHoldStreamFrame({
        op: GATEWAY_OP_STREAM_CREATE,
        automaticStreamTunnel: true,
        vpnActive: true,
        astPreparing: true,
      }),
    ).toBe(true);
    expect(
      shouldHoldStreamFrame({
        op: GATEWAY_OP_STREAM_WATCH,
        automaticStreamTunnel: true,
        vpnActive: true,
        gatewayConfirmed: false,
      }),
    ).toBe(true);
  });

  it("detecta configuracao VPN e decide popup inicial corretamente", () => {
    expect(
      hasConfiguredVpn({
        mode: "proton",
        protonUsername: "alice@proton.me",
        protonPassword: "secret",
        customConfigPath: "",
      }),
    ).toBe(true);
    expect(
      hasConfiguredVpn({
        mode: "proton",
        protonUsername: "alice",
        protonPassword: "",
        customConfigPath: "/tmp/wg0.conf",
      }),
    ).toBe(false);
    expect(
      hasConfiguredVpn({
        mode: "custom",
        protonUsername: "",
        protonPassword: "",
        customConfigPath: "  /etc/wireguard/wg0.conf  ",
      }),
    ).toBe(true);

    expect(
      shouldShowStartupPopup({ showStartupPopup: true, setupDismissed: false, configured: false }),
    ).toBe(true);
    expect(
      shouldShowStartupPopup({ showStartupPopup: true, setupDismissed: true, configured: false }),
    ).toBe(false);
    expect(
      shouldShowStartupPopup({ showStartupPopup: true, setupDismissed: false, configured: true }),
    ).toBe(false);
    expect(
      shouldShowStartupPopup({ showStartupPopup: false, setupDismissed: false, configured: false }),
    ).toBe(false);
    expect(
      shouldShowStartupPopup({ showStartupPopup: false, setupDismissed: true, configured: true, force: true }),
    ).toBe(true);
  });

  it("ordena rotas Proton por ping crescente e formata labels", () => {
    const raw = JSON.stringify({
      routes: [
        { name: "NL-FREE#3", country: "NL", pingMs: 140, load: 12 },
        { name: "US-FREE#1", country: "US", pingMs: 42, load: 30 },
        { name: "JP-FREE#2", country: "JP", load: 10 },
      ],
    });
    const sorted = parseAndSortProtonRoutes(raw);
    expect(sorted.map((r) => r.name)).toEqual(["US-FREE#1", "NL-FREE#3", "JP-FREE#2"]);
    expect(formatProtonRouteLabel(sorted[0])).toBe("US-FREE#1 (US · 42 ms · load 30%)");
    expect(parseAndSortProtonRoutes("invalid")).toEqual([]);
    const withPrefix =
      'Using saved session (expires in 4 weeks)\n{"success":true,"routes":[{"server":"CA-FREE#32","country":"CA","load":72}]}';
    expect(parseAndSortProtonRoutes(withPrefix).map((r) => r.name)).toEqual(["CA-FREE#32"]);

    const mixed = parseAndSortProtonRoutes(
      JSON.stringify({
        routes: [
          { name: "AO#5", country: "AO", load: 10 },
          { name: "US-FREE#95", country: "US", pingMs: 104, load: 75 },
          { name: "NL-FREE#1", country: "NL", pingMs: 210, load: 30 },
        ],
      }),
    );
    const filtered = filterReachableProtonRoutes(mixed);
    expect(filtered.pingFiltered).toBe(true);
    expect(filtered.routes.map((r) => r.name)).toEqual(["US-FREE#95", "NL-FREE#1"]);

    const noPingOnly = filterReachableProtonRoutes(
      parseAndSortProtonRoutes(JSON.stringify({ routes: [{ name: "NL-FREE#2", country: "NL", load: 20 }] })),
    );
    expect(noPingOnly.pingFiltered).toBe(false);
    expect(noPingOnly.routes.map((r) => r.name)).toEqual(["NL-FREE#2"]);
  });

  it("extrai codigo de pais, agrupa rotas por pais e gera SVGs de bandeiras", () => {
    expect(extractCountryCode("US-FREE#12")).toBe("US");
    expect(extractCountryCode("br")).toBe("BR");
    expect(extractCountryCode("")).toBe("");

    const routes = parseAndSortProtonRoutes(
      JSON.stringify({
        routes: [
          { name: "US-FREE#2", country: "US", pingMs: 110, load: 40 },
          { name: "BR-FREE#1", country: "BR", pingMs: 25, load: 20 },
          { name: "US-FREE#1", country: "US", pingMs: 90, load: 15 },
        ],
      }),
    );
    const groups = groupRoutesByCountry(routes);
    expect(groups.map((g) => g.country)).toEqual(["BR", "US"]);
    expect(groups[0].label).toBe("BR — Brasil (1 rota · 25 ms)");
    expect(groups[1].routes.map((r) => r.name)).toEqual(["US-FREE#1", "US-FREE#2"]);

    const brSvg = buildCountryFlagSvg("BR");
    expect(brSvg).toContain("<svg");
    expect(brSvg).toContain("M12 7L19 12");
    expect(buildCountryFlagSvg("US")).toContain("M3 6h8.5v6H3z");
    expect(buildCountryFlagSvg("NL")).toContain("M2.5 5.5h19v3.5h-19z");
    expect(buildCountryFlagSvg("NO")).toContain("M8.5 5.5v13");
    expect(buildCountryFlagSvg("XX")).toContain("M12 22s8-4");
    expect(buildCountryFlagSvg("")).toContain("M12 22s8-4");
  });

  it("login abre janela nativa direto e modo automatico ativa imediatamente", () => {
    const src = readFileSync(resolve(__dirname, "../src/index.ts"), "utf8");
    expect(src).not.toContain("Preencha Email e Senha em Settings");
    expect(src).toMatch(/saveSelectedMode\("auto"\);\s*renderUserPanel\(\);\s*await handleActivateAction\(\);/);
  });

  it("lembra estado ativado/desativado e ultima rota para restaurar ao reabrir", () => {
    const src = readFileSync(resolve(__dirname, "../src/index.ts"), "utf8");
    expect(src).toContain("tunnel_desired_active");
    expect(src).toContain("last_active_server");
    expect(src).toContain("resumeLastTunnelIfNeeded");
    expect(src).toMatch(/handleDeactivateAction[\s\S]*phoenix\.storage\.set\("tunnel_desired_active",\s*false\)/);
    expect(src).toMatch(/nativeSettings\.preferCached\s*=\s*true/);
    expect(src).toMatch(/phoenix\.gateway\.ready[\s\S]*?renderUserPanel\(\)/);
    expect(src).toContain("verifyActiveRouteDiscordRest");
    expect(src).toContain("route_probe_start");
  });
});

type NativePayload = Record<string, unknown>;

function compilePluginBundle(): string {
  const result = buildSync({
    entryPoints: [resolve(__dirname, "../src/index.ts")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "neutral",
    target: "es2022",
  });
  return result.outputFiles[0].text;
}

function createPluginHarness(opts?: {
  os?: string;
  initialStorage?: Record<string, unknown>;
  protonLoggedIn?: boolean;
  chooseAnswers?: number[];
  onFetch?: (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => { status: number; ok: boolean; body: string } | undefined;
  onNativeOp?: (op: string, payload: NativePayload) => Record<string, unknown> | undefined;
}) {
  const os = opts?.os ?? "linux";
  const storageMap = new Map<string, unknown>(Object.entries(opts?.initialStorage ?? {}));
  const nativeCalls: Array<{ op: string; payload: NativePayload }> = [];
  const nativeLoadCalls: Array<{ url: string; sha256: string }> = [];
  const fetchCalls: string[] = [];
  const toasts: string[] = [];
  const logs: Array<{ level: string; msg: string }> = [];
  const sendHooks = new Map<number, Array<(payload: unknown) => unknown>>();
  const readyListeners: Array<() => void> = [];
  const unloadListeners: Array<() => void> = [];
  const commands = new Map<string, (args: string) => unknown>();
  const chooseQueue = [...(opts?.chooseAnswers ?? [])];
  let accountBtnPress: (() => void) | null = null;
  let settingsObj: Record<string, unknown> = {};
  let settingsSchema: Record<string, { onPress?: () => void }> = {};
  let readySignal = Symbol("gateway.ready");
  let active = Boolean(opts?.initialStorage?._mockVpnActive);

  const phoenix = {
    platform: { os, arch: "x86_64" },
    log: {
      info(msg: string) {
        logs.push({ level: "info", msg });
      },
      warn(msg: string) {
        logs.push({ level: "warn", msg });
      },
      error(msg: string) {
        logs.push({ level: "error", msg });
      },
    },
    settings: {
      define(schema: Record<string, { default?: unknown; onPress?: () => void }>) {
        settingsSchema = schema;
        const out: Record<string, unknown> = {};
        for (const [key, def] of Object.entries(schema)) {
          if ("default" in def) out[key] = def.default;
        }
        settingsObj = out;
        return out;
      },
    },
    storage: {
      get<T = unknown>(key: string): T | undefined {
        return storageMap.get(key) as T | undefined;
      },
      set(key: string, value: unknown) {
        storageMap.set(key, value);
      },
    },
    gateway: {
      ready: readySignal,
      onSend(op: number, handler: (payload: unknown) => unknown) {
        const list = sendHooks.get(op) ?? [];
        list.push(handler);
        sendHooks.set(op, list);
        return () => {
          const cur = sendHooks.get(op) ?? [];
          sendHooks.set(
            op,
            cur.filter((fn) => fn !== handler),
          );
        };
      },
    },
    on(sig: unknown, listener: () => void) {
      if (sig === readySignal) readyListeners.push(listener);
      return () => {
        const idx = readyListeners.indexOf(listener);
        if (idx >= 0) readyListeners.splice(idx, 1);
      };
    },
    commands: {
      register(spec: { name: string; execute(args: string): unknown }) {
        commands.set(spec.name, spec.execute);
        return () => commands.delete(spec.name);
      },
    },
    ui: {
      toast(msg: string) {
        toasts.push(msg);
      },
      async choose() {
        return chooseQueue.length > 0 ? (chooseQueue.shift() as number) : 0;
      },
      addAccountButton(btn: { onPress(): void }) {
        accountBtnPress = btn.onPress;
        return () => {
          accountBtnPress = null;
        };
      },
    },
    async fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) {
      fetchCalls.push(url);
      const custom = opts?.onFetch?.(url, init);
      if (custom) {
        return { status: custom.status, ok: custom.ok, text: () => custom.body };
      }
      if (url.includes("/releases")) {
        return { status: 200, ok: true, text: () => "[]" };
      }
      return { status: 200, ok: true, text: () => "{}" };
    },
    sleep() {
      return Promise.resolve();
    },
    native: {
      async load(url: string, sha256: string) {
        nativeLoadCalls.push({ url, sha256 });
        return 1;
      },
      call(_lib: number, _name: string, rawArg?: string) {
        const payload = JSON.parse(rawArg || "{}") as NativePayload;
        const op = String(payload.op ?? "");
        nativeCalls.push({ op, payload });
        const custom = opts?.onNativeOp?.(op, payload);
        if (custom) {
          if (typeof custom.active === "boolean") active = custom.active;
          return JSON.stringify(custom);
        }
        if (op === "init" || op === "status") {
          const lastServer = String(storageMap.get("last_active_server") ?? "").trim() || null;
          return JSON.stringify({
            ok: true,
            schema: 1,
            state: active ? "active" : "inactive",
            active,
            owned: active,
            requiresRelaunch: false,
            lastServer,
          });
        }
        if (op === "proton_status") {
          return JSON.stringify({
            ok: true,
            schema: 1,
            hasSession: opts?.protonLoggedIn ?? true,
          });
        }
        if (
          op === "activate_start" ||
          op === "deactivate_start" ||
          op === "restore_network_start" ||
          op === "route_probe_start" ||
          op === "recover_blocked_route_start" ||
          op === "apply_plugin_update_start" ||
          op === "relaunch_phoenix_start" ||
          op === "prompt_server_picker_start"
        ) {
          return JSON.stringify({ ok: true, schema: 1, pending: true });
        }
        if (op === "relaunch_phoenix_poll") {
          return JSON.stringify({
            ok: true,
            schema: 1,
            pending: false,
            message: "Reiniciando Discord Phoenix",
          });
        }
        if (op === "apply_plugin_update_poll") {
          return JSON.stringify({
            ok: true,
            schema: 1,
            pending: false,
            message: "Atualizacao aplicada",
          });
        }
        if (op === "recover_blocked_route_poll") {
          active = false;
          return JSON.stringify({
            ok: true,
            schema: 1,
            pending: false,
            state: "restart_pending",
            active: false,
            owned: true,
            requiresRelaunch: true,
            lastServer: "US-FREE#145",
            lastCountry: "US",
            message: "Rota trocada; reiniciando Discord Phoenix...",
          });
        }
        if (op === "activate_poll") {
          active = true;
          const actSettings = (nativeCalls.findLast((c) => c.op === "activate_start")?.payload.settings ??
            {}) as Record<string, unknown>;
          const srv = String(actSettings.protonManualServer ?? "").trim() || "US-FREE#145";
          return JSON.stringify({
            ok: true,
            schema: 1,
            pending: false,
            state: "active",
            active: true,
            owned: true,
            requiresRelaunch: false,
            lastServer: srv,
            lastCountry: extractCountryCode(srv) || "US",
            message: `Tunel ativo (${srv})`,
          });
        }
        if (op === "deactivate_poll" || op === "restore_network_poll") {
          active = false;
          return JSON.stringify({
            ok: true,
            schema: 1,
            pending: false,
            state: "inactive",
            active: false,
            owned: false,
            requiresRelaunch: false,
            message: "Tunel desativado",
          });
        }
        if (op === "route_probe_poll") {
          return JSON.stringify({
            ok: true,
            schema: 1,
            pending: false,
            data: JSON.stringify({ success: true, discordOk: true }),
          });
        }
        if (op === "prompt_server_picker_poll") {
          return JSON.stringify({
            ok: true,
            schema: 1,
            pending: false,
            server: "US-FREE#145",
            country: "US",
            pingMs: 55,
            load: 20,
          });
        }
        return JSON.stringify({ ok: true, schema: 1 });
      },
    },
    onUnload(fn: () => void) {
      unloadListeners.push(fn);
    },
  };

  const sandbox: Record<string, unknown> = {
    phoenix,
    console,
    Date,
    Math,
    JSON,
    Promise,
    Error,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  const bundleCode = compilePluginBundle();
  runInNewContext(bundleCode, sandbox);

  const flush = async (ticks = 30) => {
    for (let i = 0; i < ticks; i += 1) {
      await Promise.resolve();
    }
  };

  return {
    phoenix,
    settings: () => settingsObj,
    pressPickManualServer: () => {
      settingsSchema.btnPickManualServer?.onPress?.();
    },
    pressCheckUpdate: () => {
      settingsSchema.btnCheckUpdate?.onPress?.();
    },
    storage: storageMap,
    nativeCalls,
    nativeLoadCalls,
    fetchCalls,
    toasts,
    logs,
    runCommand: (args: string) => {
      const fn = commands.get("golive");
      if (!fn) throw new Error("comando /golive nao registrado");
      return fn(args);
    },
    emitGatewaySend: (op: number, payload: unknown = {}) => {
      const list = sendHooks.get(op) ?? [];
      return list.map((fn) => fn(payload));
    },
    emitGatewayReady: () => {
      for (const fn of [...readyListeners]) fn();
    },
    pressAccountButton: () => accountBtnPress?.(),
    unload: () => {
      for (const fn of [...unloadListeners]) fn();
    },
    flush,
  };
}

describe("GoLiveBypass Sunbird — testes E2E (P2P) do bundle compilado", () => {
  it("troca servidor manualmente dentro de um tunel ativo sem falhar preflight e checa REST da nova rota", async () => {
    const h = createPluginHarness({
      initialStorage: {
        _mockVpnActive: true,
        tunnel_desired_active: true,
        last_active_server: "US-FREE#95",
      },
      chooseAnswers: [0],
    });
    try {
      await h.flush();
      h.pressPickManualServer();
      await h.flush();

      expect(h.storage.get("selected_mode")).toBe("manual");
      expect(h.storage.get("selected_manual_server")).toBe("US-FREE#145");
      expect(h.storage.get("last_active_server")).toBe("US-FREE#145");
      expect(h.storage.get("tunnel_desired_active")).toBe(true);

      const activateStart = h.nativeCalls.find((c) => c.op === "activate_start");
      expect(activateStart).toBeDefined();
      const actSettings = activateStart?.payload.settings as Record<string, unknown>;
      expect(actSettings.protonSelectionMode).toBe("manual");
      expect(actSettings.protonManualServer).toBe("US-FREE#145");
      expect(actSettings.preferCached).toBeUndefined();
      expect(
        h.toasts.some((t) => t.includes("state=active") && t.includes("US-FREE#145")),
      ).toBe(true);

      // Init (1x) + troca manual concluida (2x) disparam verificacao REST da rota ativa
      const probeCount = h.nativeCalls.filter((c) => c.op === "route_probe_start").length;
      expect(probeCount).toBe(2);
    } finally {
      h.unload();
    }
  });

  it("troca silenciosamente e reinicia quando detecta rota bloqueada (40333) sem exibir erro", async () => {
    const h = createPluginHarness({
      initialStorage: {
        _mockVpnActive: true,
        tunnel_desired_active: true,
        selected_mode: "manual",
        selected_manual_server: "US-FREE#95",
        last_active_server: "US-FREE#95",
      },
      onNativeOp(op) {
        if (op === "route_probe_poll") {
          return {
            ok: true,
            schema: 1,
            pending: false,
            data: JSON.stringify({
              success: true,
              discordOk: false,
              error: "API REST do Discord bloqueada pelo Cloudflare nesta rota (403/40333)",
            }),
          };
        }
        return undefined;
      },
    });
    try {
      await h.flush();
      expect(
        h.toasts.some(
          (t) =>
            t.includes("403") ||
            t.includes("Cloudflare") ||
            t.toLowerCase().includes("bloqueada"),
        ),
      ).toBe(false);
      expect(h.storage.get("selected_mode")).toBe("auto");
      expect(h.storage.get("selected_manual_server")).toBe("");
      expect(h.storage.get("tunnel_desired_active")).toBe(true);

      const recStart = h.nativeCalls.find((c) => c.op === "recover_blocked_route_start");
      expect(recStart).toBeDefined();
      expect(recStart?.payload.excludeServers).toBe("US-FREE#95");
      const recSettings = recStart?.payload.settings as Record<string, unknown>;
      expect(recSettings.protonSelectionMode).toBe("auto");
      expect(recSettings.protonSpeedTest).toBe(true);
      expect(recSettings.preferCached).toBe(false);
    } finally {
      h.unload();
    }
  });

  it("restaura ultima rota com preferCached ao reabrir e persiste off ao desativar", async () => {
    const h = createPluginHarness({
      initialStorage: {
        _mockVpnActive: false,
        tunnel_desired_active: true,
        last_active_server: "US-FREE#145",
      },
    });
    try {
      await h.flush();
      const resumeActivate = h.nativeCalls.find((c) => c.op === "activate_start");
      expect(resumeActivate).toBeDefined();
      const resumeSettings = resumeActivate?.payload.settings as Record<string, unknown>;
      expect(resumeSettings.preferCached).toBe(true);

      const offOut = await h.runCommand("off");
      await h.flush();
      expect(String(offOut)).toContain("state=inactive");
      expect(h.storage.get("tunnel_desired_active")).toBe(false);
    } finally {
      h.unload();
    }
  });

  it("segura STREAM_CREATE quando tunel esta inativo e libera quando tunel ja esta ativo", async () => {
    let emittedReadyOnActivate = false;
    const h = createPluginHarness({
      initialStorage: {
        _mockVpnActive: false,
        tunnel_desired_active: false,
      },
    });
    try {
      await h.flush();
      const firstSend = h.emitGatewaySend(GATEWAY_OP_STREAM_CREATE, {});
      expect(firstSend).toEqual([false]);
      // Drena até activate_poll rodar e waitForGatewayResume começar a aguardar, entao dispara READY
      await h.flush(15);
      if (!emittedReadyOnActivate) {
        emittedReadyOnActivate = true;
        h.emitGatewayReady();
      }
      await h.flush();

      const astActivate = h.nativeCalls.find((c) => c.op === "activate_start");
      expect(astActivate).toBeDefined();
      expect(
        h.toasts.some((t) => t.includes("túnel pronto e gateway confirmado")),
      ).toBe(true);

      // Com o tunel ja ativo e gateway confirmado, nao segura mais o frame
      const secondSend = h.emitGatewaySend(GATEWAY_OP_STREAM_CREATE, {});
      expect(secondSend).toEqual([undefined]);
    } finally {
      h.unload();
    }
  });
});

describe("GoLiveBypass Sunbird — descoberta, canais, seguranca e update E2E", () => {
  it("parseia tags sunbird-v, compara SemVer (beta-10 > beta-2) e rejeita tags de outros clientes", () => {
    expect(parseSunbirdReleaseTag("sunbird-v0.1.0-beta-1")).toBe("0.1.0-beta-1");
    expect(parseSunbirdReleaseTag("sunbird-v0.1.0-beta.2")).toBe("0.1.0-beta-2");
    expect(parseSunbirdReleaseTag("sunbird-v0.1.0")).toBe("0.1.0");
    expect(parseSunbirdReleaseTag("v2.0.23")).toBeNull();
    expect(parseSunbirdReleaseTag("macos-v1.0.0")).toBeNull();

    expect(compareSunbirdVersions("0.1.0-beta-10", "0.1.0-beta-2")).toBe(1);
    expect(compareSunbirdVersions("0.1.0", "0.1.0-beta-10")).toBe(1);
    expect(compareSunbirdVersions("0.1.0-beta-1", "0.1.0-beta-1")).toBe(0);
    expect(compareSunbirdVersions("0.0.9", "0.1.0-beta-1")).toBe(-1);
  });

  it("respeita canais stable/beta e bloqueia downgrade", () => {
    const mk = (tag: string, prerelease: boolean) => ({
      tag,
      version: parseSunbirdReleaseTag(tag) ?? tag,
      prerelease,
      repository: OFFICIAL_UPDATE_REPOSITORY,
      jsUrl: `https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/${tag}/goLiveBypass-sunbird.js`,
      jsShaUrl: `https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/${tag}/goLiveBypass-sunbird.js.sha256`,
      nativeUrl: `https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/${tag}/libgolive-sunbird-native-linux-x64.so`,
      nativeShaUrl: `https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/${tag}/libgolive-sunbird-native-linux-x64.so.sha256`,
      nativeAssetName: "libgolive-sunbird-native-linux-x64.so",
    });
    const list = [
      mk("sunbird-v0.0.9", false),
      mk("sunbird-v0.1.0-beta-2", true),
      mk("sunbird-v0.1.0-beta-10", true),
    ];

    // Canal estavel nunca instala prerelease e nunca faz downgrade de beta-1 para 0.0.9
    expect(chooseSunbirdRelease(list, "0.1.0-beta-1", "stable")).toBeNull();
    // Canal beta seleciona a maior beta (beta-10 > beta-2)
    expect(chooseSunbirdRelease(list, "0.1.0-beta-1", "beta")?.version).toBe("0.1.0-beta-10");
    // Ao sair stable 0.1.0, ambos os canais atualizam para 0.1.0 (0.1.0 > 0.1.0-beta-10)
    const withStable = [...list, mk("sunbird-v0.1.0", false)];
    expect(chooseSunbirdRelease(withStable, "0.1.0-beta-10", "stable")?.version).toBe("0.1.0");
    expect(chooseSunbirdRelease(withStable, "0.1.0-beta-10", "beta")?.version).toBe("0.1.0");
  });

  it("valida URLs HTTPS, hosts, traversal e repositorios permitidos", () => {
    expect(buildGitHubReleasesApiUrl()).toBe(
      `https://api.github.com/repos/${OFFICIAL_UPDATE_REPOSITORY}/releases?per_page=30`,
    );
    expect(buildGitHubReleasesApiUrl(TEST_UPDATE_REPOSITORY)).toBe(
      `https://api.github.com/repos/${TEST_UPDATE_REPOSITORY}/releases?per_page=30`,
    );
    expect(() =>
      secureSunbirdUpdateUrl(`http://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/sunbird-v0.1.0/a`),
    ).toThrow();
    expect(() =>
      secureSunbirdUpdateUrl(`https://user:pass@github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/sunbird-v0.1.0/a`),
    ).toThrow();
    expect(() =>
      secureSunbirdUpdateUrl(`https://evil.example.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/sunbird-v0.1.0/a`),
    ).toThrow();
    expect(() =>
      secureSunbirdUpdateUrl(`https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/sunbird-v0.1.0/%2e%2e/secret`),
    ).toThrow();
    expect(() =>
      secureSunbirdUpdateUrl("https://github.com/attacker/GoLiveBypass/releases/download/sunbird-v0.1.0/goLiveBypass-sunbird.js"),
    ).toThrow();
    // Mesmo em pdl-clay (teste), caminho fora de sunbird-v... ou para outro repo falha
    expect(() =>
      secureSunbirdUpdateUrl(
        `https://github.com/${TEST_UPDATE_REPOSITORY}/releases/download/v2.0.23/goLiveBypass-sunbird.js`,
        TEST_UPDATE_REPOSITORY,
      ),
    ).toThrow();
  });

  it("seleciona release correta da API do GitHub por plataforma e parseia .sha256 e header", () => {
    const mkAssets = (tag: string, repo = TEST_UPDATE_REPOSITORY) =>
      [
        "goLiveBypass-sunbird.js",
        "goLiveBypass-sunbird.js.sha256",
        "libgolive-sunbird-native-linux-x64.so",
        "libgolive-sunbird-native-linux-x64.so.sha256",
        "golive-sunbird-native-win-x64.dll",
        "golive-sunbird-native-win-x64.dll.sha256",
      ].map((name) => ({
        name,
        browser_download_url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
      }));

    const api = [
      { tag_name: "v2.0.23", prerelease: false, draft: false, assets: mkAssets("v2.0.23") },
      { tag_name: "sunbird-v0.1.0-beta-3", prerelease: true, draft: true, assets: mkAssets("sunbird-v0.1.0-beta-3") },
      { tag_name: "sunbird-v0.1.0-beta-2", prerelease: true, draft: false, assets: mkAssets("sunbird-v0.1.0-beta-2") },
    ];
    expect(selectSunbirdReleaseFromApi(api, "0.1.0-beta-1", "stable", "linux-x64", TEST_UPDATE_REPOSITORY)).toBeNull();
    const linuxRel = selectSunbirdReleaseFromApi(api, "0.1.0-beta-1", "beta", "linux-x64", TEST_UPDATE_REPOSITORY);
    expect(linuxRel?.nativeAssetName).toBe("libgolive-sunbird-native-linux-x64.so");
    expect(linuxRel?.version).toBe("0.1.0-beta-2");
    const winRel = selectSunbirdReleaseFromApi(api, "0.1.0-beta-1", "beta", "win-x64", TEST_UPDATE_REPOSITORY);
    expect(winRel?.nativeAssetName).toBe("golive-sunbird-native-win-x64.dll");

    expect(parseSha256File(`${"a".repeat(64)}  goLiveBypass-sunbird.js\n`, "goLiveBypass-sunbird.js")).toBe("a".repeat(64));
    expect(() => parseSha256File(`${"a".repeat(64)}  outro.js`, "goLiveBypass-sunbird.js")).toThrow();
    expect(() => validateSunbirdBundleHeader("// @name Outro\n// @version 0.1.0-beta-2\n", "0.1.0-beta-2")).toThrow();
  });

  it("E2E bundle compilado: descobre update no repo de testes (beta), valida SHA-256 e aplica nativo antes do .js", async () => {
    const newJs = "// @name GoLiveBypass\n// @version 9.9.9-beta-3\nconsole.log('updated');\n";
    const newJsSha = createHash("sha256").update(newJs, "utf8").digest("hex");
    const newSoSha = "b".repeat(64);
    const tag = "sunbird-v9.9.9-beta-3";
    const baseDl = `https://github.com/${TEST_UPDATE_REPOSITORY}/releases/download/${tag}`;

    const h = createPluginHarness({
      onFetch(url) {
        if (url.startsWith(`https://api.github.com/repos/${TEST_UPDATE_REPOSITORY}/releases`)) {
          return {
            status: 200,
            ok: true,
            body: JSON.stringify([
              {
                tag_name: tag,
                prerelease: true,
                draft: false,
                assets: [
                  "goLiveBypass-sunbird.js",
                  "goLiveBypass-sunbird.js.sha256",
                  "libgolive-sunbird-native-linux-x64.so",
                  "libgolive-sunbird-native-linux-x64.so.sha256",
                ].map((name) => ({ name, browser_download_url: `${baseDl}/${name}` })),
              },
            ]),
          };
        }
        if (url === `${baseDl}/goLiveBypass-sunbird.js.sha256`) {
          return { status: 200, ok: true, body: `${newJsSha}  goLiveBypass-sunbird.js\n` };
        }
        if (url === `${baseDl}/libgolive-sunbird-native-linux-x64.so.sha256`) {
          return { status: 200, ok: true, body: `${newSoSha}  libgolive-sunbird-native-linux-x64.so\n` };
        }
        if (url === `${baseDl}/goLiveBypass-sunbird.js`) {
          return { status: 200, ok: true, body: newJs };
        }
        return undefined;
      },
    });
    try {
      await h.flush();
      const repoMsg = await h.runCommand("update repo test");
      expect(String(repoMsg)).toContain(TEST_UPDATE_REPOSITORY);

      // No canal estavel padrao, ignora prerelease beta-3
      const stableCheck = await h.runCommand("update check");
      expect(String(stableCheck)).toContain("atualizado");

      // Muda para beta e instala
      const betaCheck = await h.runCommand("update beta");
      expect(String(betaCheck)).toContain(tag);

      const installOut = await h.runCommand("update install");
      await h.flush();
      expect(String(installOut)).toContain(`atualizado para ${tag}`);
      expect(
        h.nativeLoadCalls.some(
          (c) => c.url === `${baseDl}/libgolive-sunbird-native-linux-x64.so` && c.sha256 === newSoSha,
        ),
      ).toBe(true);

      const applyCall = h.nativeCalls.find((c) => c.op === "apply_plugin_update_start");
      expect(applyCall).toBeDefined();
      expect(applyCall?.payload.jsSha256).toBe(newJsSha);
      expect(applyCall?.payload.nativeSha256).toBe(newSoSha);
      expect(applyCall?.payload.version).toBe("9.9.9-beta-3");
    } finally {
      h.unload();
    }
  });

  it("E2E bundle compilado: recusa update quando cabecalho @version ou SHA-256 nao confere", async () => {
    const forgedJs = "// @name GoLiveBypass\n// @version 0.1.0-beta-99\n";
    const forgedSha = createHash("sha256").update(forgedJs, "utf8").digest("hex");
    const tag = "sunbird-v9.9.9-beta-3";
    const baseDl = `https://github.com/${TEST_UPDATE_REPOSITORY}/releases/download/${tag}`;

    const h = createPluginHarness({
      onFetch(url) {
        if (url.startsWith(`https://api.github.com/repos/${TEST_UPDATE_REPOSITORY}/releases`)) {
          return {
            status: 200,
            ok: true,
            body: JSON.stringify([
              {
                tag_name: tag,
                prerelease: true,
                draft: false,
                assets: [
                  "goLiveBypass-sunbird.js",
                  "goLiveBypass-sunbird.js.sha256",
                  "libgolive-sunbird-native-linux-x64.so",
                  "libgolive-sunbird-native-linux-x64.so.sha256",
                ].map((name) => ({ name, browser_download_url: `${baseDl}/${name}` })),
              },
            ]),
          };
        }
        if (url === `${baseDl}/goLiveBypass-sunbird.js.sha256`) {
          return { status: 200, ok: true, body: `${forgedSha}  goLiveBypass-sunbird.js\n` };
        }
        if (url === `${baseDl}/libgolive-sunbird-native-linux-x64.so.sha256`) {
          return { status: 200, ok: true, body: `${"c".repeat(64)}  libgolive-sunbird-native-linux-x64.so\n` };
        }
        if (url === `${baseDl}/goLiveBypass-sunbird.js`) {
          return { status: 200, ok: true, body: forgedJs };
        }
        return undefined;
      },
    });
    try {
      await h.flush();
      await h.runCommand("update repo test");
      await h.runCommand("update beta");
      const out = await h.runCommand("update install");
      expect(String(out)).toContain("Erro");
      expect(h.nativeCalls.some((c) => c.op === "apply_plugin_update_start")).toBe(false);
    } finally {
      h.unload();
    }
  });

  it("E2E popup pos-update: permite 'Reiniciar agora' ou 'Aplicar ao fechar'", async () => {
    const newJs = "// @name GoLiveBypass\n// @version 9.9.9-beta-3\nconsole.log('updated');\n";
    const newJsSha = createHash("sha256").update(newJs, "utf8").digest("hex");
    const newSoSha = "d".repeat(64);
    const tag = "sunbird-v9.9.9-beta-3";
    const baseDl = `https://github.com/${TEST_UPDATE_REPOSITORY}/releases/download/${tag}`;

    const mkFetch = (url: string) => {
      if (url.startsWith(`https://api.github.com/repos/${TEST_UPDATE_REPOSITORY}/releases`)) {
        return {
          status: 200,
          ok: true,
          body: JSON.stringify([
            {
              tag_name: tag,
              prerelease: true,
              draft: false,
              assets: [
                "goLiveBypass-sunbird.js",
                "goLiveBypass-sunbird.js.sha256",
                "libgolive-sunbird-native-linux-x64.so",
                "libgolive-sunbird-native-linux-x64.so.sha256",
              ].map((name) => ({ name, browser_download_url: `${baseDl}/${name}` })),
            },
          ]),
        };
      }
      if (url === `${baseDl}/goLiveBypass-sunbird.js.sha256`) {
        return { status: 200, ok: true, body: `${newJsSha}  goLiveBypass-sunbird.js\n` };
      }
      if (url === `${baseDl}/libgolive-sunbird-native-linux-x64.so.sha256`) {
        return { status: 200, ok: true, body: `${newSoSha}  libgolive-sunbird-native-linux-x64.so\n` };
      }
      if (url === `${baseDl}/goLiveBypass-sunbird.js`) {
        return { status: 200, ok: true, body: newJs };
      }
      return undefined;
    };

    // Caso 1: usuario escolhe "Atualizar agora" (0) e depois "Reiniciar agora" (0)
    const hRestart = createPluginHarness({
      initialStorage: {
        _mockVpnActive: true,
        tunnel_desired_active: true,
        update_repo_override: TEST_UPDATE_REPOSITORY,
        selected_update_channel: "beta",
      },
      chooseAnswers: [0, 0],
      onFetch: mkFetch,
    });
    try {
      await hRestart.flush();
      hRestart.pressCheckUpdate();
      await hRestart.flush(40);
      expect(hRestart.nativeCalls.some((c) => c.op === "apply_plugin_update_start")).toBe(true);
      expect(hRestart.nativeCalls.some((c) => c.op === "relaunch_phoenix_start")).toBe(true);
      hRestart.unload();
      expect(hRestart.nativeCalls.some((c) => c.op === "deactivate")).toBe(false);
    } finally {
      hRestart.unload();
    }

    // Caso 2: usuario escolhe "Atualizar agora" (0) e depois "Aplicar ao fechar" (1)
    const hDefer = createPluginHarness({
      initialStorage: {
        _mockVpnActive: false,
        update_repo_override: TEST_UPDATE_REPOSITORY,
        selected_update_channel: "beta",
      },
      chooseAnswers: [0, 1],
      onFetch: mkFetch,
    });
    try {
      await hDefer.flush();
      hDefer.pressCheckUpdate();
      await hDefer.flush(40);
      expect(hDefer.nativeCalls.some((c) => c.op === "apply_plugin_update_start")).toBe(true);
      expect(hDefer.nativeCalls.some((c) => c.op === "relaunch_phoenix_start")).toBe(false);
      expect(hDefer.storage.get("pending_update_restart_tag")).toBe(tag);
      expect(hDefer.toasts.some((t) => t.includes("ao fechar o Discord"))).toBe(true);
    } finally {
      hDefer.unload();
    }
  });

  it("bug-report E2E: /golive report preserva quebras de linha, redige segredos no titulo/descricao e bloqueia descricao vazia", async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    const h = createPluginHarness({
      initialStorage: {
        _mockVpnActive: false,
      },
      onFetch: (url, init) => {
        if (url.includes("/block-status")) {
          return { ok: true, status: 200, body: JSON.stringify({ blocked: false }) };
        }
        if (url.includes("/reports") && init?.method === "POST" && init.body) {
          sentPayloads.push(JSON.parse(init.body) as Record<string, unknown>);
          return { ok: true, status: 200, body: JSON.stringify({ issue_url: "https://github.com/bezumiya/GoLiveBypass/issues/999" }) };
        }
        return undefined;
      },
    });
    try {
      await h.flush();
      h.settings().protonPassword = "Senha,Com}Virgula";

      // 1) Sem descricao -> bloqueia e nao chama fetch
      const emptyDescMsg = String(await h.runCommand("report Erro sem detalhe"));
      expect(emptyDescMsg.toLowerCase()).toContain("descrição");
      expect(sentPayloads.length).toBe(0);

      // 2) Com descricao multilinha e segredos -> preserva \n e redige tudo
      const okMsg = String(
        await h.runCommand(
          "report Falha em /home/alice/x | Linha 1\nLinha 2 com PrivateKey = SECRET999 e Senha,Com}Virgula",
        ),
      );
      expect(okMsg).toContain("issues/999");
      expect(sentPayloads.length).toBe(1);
      const body = sentPayloads[0];
      expect(String(body.title)).toContain("/home/<usuario>/x");
      expect(String(body.description)).toContain("Linha 1\nLinha 2");
      expect(String(body.description)).not.toContain("SECRET999");
      expect(String(body.description)).not.toContain("Senha,Com}Virgula");
    } finally {
      h.unload();
    }
  });

  it("bug-report E2E: fallback de Settings sem texto preenchido nao envia placeholder automatico", async () => {
    let reportPostCount = 0;
    const h = createPluginHarness({
      initialStorage: { _mockVpnActive: false },
      chooseAnswers: [0],
      onFetch: (url, init) => {
        if (url.includes("/reports") && init?.method === "POST") {
          reportPostCount += 1;
          return { ok: true, status: 200, body: JSON.stringify({ issue_url: "https://x/1" }) };
        }
        return undefined;
      },
    });
    try {
      await h.flush();
      h.settings().bugReportTitle = "";
      h.settings().bugReportDescription = "";
      // Comando /golive report com apenas espaços na descrição também não envia
      const res = String(await h.runCommand("report Titulo |    "));
      expect(res.toLowerCase()).toContain("descrição");
      expect(reportPostCount).toBe(0);
    } finally {
      h.unload();
    }
  });

  it("build.mjs mantém cabeçalho @platform compatível com Sunbird (linux-x86_64)", () => {
    const buildSrc = readFileSync(resolve(__dirname, "../scripts/build.mjs"), "utf8");
    expect(buildSrc).toContain("// @platform windows-x86_64,linux-x86_64");
  });

  it("faz fallback para releases.atom quando api.github.com retorna HTTP 403/429", async () => {
    const atomUrl = buildGitHubReleasesAtomUrl(OFFICIAL_UPDATE_REPOSITORY);
    expect(atomUrl).toBe(`https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases.atom`);
    expect(() =>
      secureSunbirdUpdateUrl(`https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases`, OFFICIAL_UPDATE_REPOSITORY),
    ).toThrow();

    expect(isGitHubRateLimitError(new Error("HTTP 403 ao consultar https://api.github.com/..."))).toBe(true);
    expect(isGitHubRateLimitError(new Error("HTTP 429 ao consultar https://api.github.com/..."))).toBe(true);
    expect(isGitHubRateLimitError(new Error("HTTP 404 ao consultar https://api.github.com/..."))).toBe(false);

    // beta-1 aparece antes de beta-2 no XML real do GitHub, mas semver deve escolher beta-2
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry><link rel="alternate" type="text/html" href="https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/tag/v2.0.23-beta-3"/></entry>
  <entry><link rel="alternate" type="text/html" href="https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/tag/sunbird-v0.1.0-beta-1"/></entry>
  <entry><link rel="alternate" type="text/html" href="https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/tag/sunbird-v9.9.9-beta-2"/></entry>
</feed>`;

    const betaCandidate = selectSunbirdReleaseFromAtom(atomXml, "0.1.0-beta-1", "beta", "linux-x64");
    expect(betaCandidate?.tag).toBe("sunbird-v9.9.9-beta-2");
    expect(betaCandidate?.nativeUrl).toBe(
      `https://github.com/${OFFICIAL_UPDATE_REPOSITORY}/releases/download/sunbird-v9.9.9-beta-2/libgolive-sunbird-native-linux-x64.so`,
    );
    expect(selectSunbirdReleaseFromAtom(atomXml, "0.1.0-beta-1", "stable", "linux-x64")).toBeNull();

    // Fluxo completo do plugin: API devolve 403 e o botão usa releases.atom
    const calls: string[] = [];
    const h = createPluginHarness({
      initialStorage: {
        _mockVpnActive: false,
        selected_update_channel: "beta",
      },
      chooseAnswers: [1],
      onFetch: (url) => {
        calls.push(url);
        if (url.includes("api.github.com")) {
          return { ok: false, status: 403, body: "rate limit exceeded" };
        }
        if (url.endsWith("/releases.atom")) {
          return { ok: true, status: 200, body: atomXml };
        }
        return undefined;
      },
    });
    try {
      await h.flush();
      h.pressCheckUpdate();
      await h.flush(20);
      expect(calls.some((u) => u.includes("api.github.com"))).toBe(true);
      expect(calls.some((u) => u.endsWith("/releases.atom"))).toBe(true);
      expect(h.toasts.some((t) => t.includes("HTTP 403"))).toBe(false);
      // Garante que o comando /golive update check tambem funciona sob HTTP 429
      const h429 = createPluginHarness({
        initialStorage: {
          _mockVpnActive: false,
          selected_update_channel: "beta",
        },
        onFetch: (url) => {
          if (url.includes("api.github.com")) {
            return { ok: false, status: 429, body: "too many requests" };
          }
          if (url.endsWith("/releases.atom")) {
            return { ok: true, status: 200, body: atomXml };
          }
          return undefined;
        },
      });
      try {
        await h429.flush();
        const checkMsg = String(await h429.runCommand("update check"));
        expect(checkMsg).toContain("sunbird-v9.9.9-beta-2");
        expect(checkMsg).not.toContain("429");
      } finally {
        h429.unload();
      }
    } finally {
      h.unload();
    }
  });
});
