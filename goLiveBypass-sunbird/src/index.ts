import {
  GATEWAY_OP_STREAM_CREATE,
  GATEWAY_OP_STREAM_DELETE,
  GATEWAY_OP_STREAM_WATCH,
  normalizeProtonUsername,
  parseNativeResponse,
  shouldHoldStreamFrame,
  type NativeCallResponse,
} from "./contracts";
import {
  assinaturaDoRelato,
  cortarCauda,
  decidirEnvio,
  DESCRIPTION_MAX,
  redigir,
  segredosRemanescentes,
  TITLE_MAX,
  type BugReportState,
} from "./bug-report";
import { initialStreamClaimState } from "./stability";

interface SunbirdPhoenix {
  platform: { os: string; arch: string };
  log: {
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
  };
  settings: {
    define<T extends Record<string, unknown>>(schema: Record<string, unknown>): T;
  };
  storage: {
    get<T = unknown>(key: string): T | undefined;
    set(key: string, value: unknown): void;
  };
  gateway: {
    ready?: unknown;
    onSend(op: number, handler: (payload: unknown) => unknown | false | void): () => void;
  };
  on(sig: unknown, listener: (payload: unknown) => void): (() => void) | void;
  commands: {
    register(spec: {
      name: string;
      description?: string;
      execute(args: string): string | void | Promise<string | void>;
    }): () => void;
  };
  ui: {
    toast(message: string): void;
  };
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{
    status: number;
    ok: boolean;
    text(): string;
  }>;
  sleep(ms: number): Promise<void>;
  native?: {
    load(url: string, sha256: string): Promise<number>;
    call(library: number, name: string, arg?: string): string | undefined;
  };
  onUnload(cleanup: () => void): void;
}

declare const phoenix: SunbirdPhoenix;

const BUG_API_URL = "https://golivebypass.duckdns.org/api/report";
const SUNBIRD_RELEASE_TAG = "sunbird-v0.1.0-beta-1";
const DEFAULT_NATIVE_ASSETS: Readonly<Record<string, { url: string; sha256: string }>> = {
  windows: {
    url: `https://github.com/bezumiya/GoLiveBypass/releases/download/${SUNBIRD_RELEASE_TAG}/golive-sunbird-native-win-x64.dll`,
    sha256: "084dc37a8f1c157687e2bb13e725e6bb3071c5fff5f81c250c46a17537bb499a",
  },
  linux: {
    url: `https://github.com/bezumiya/GoLiveBypass/releases/download/${SUNBIRD_RELEASE_TAG}/libgolive-sunbird-native-linux-x64.so`,
    sha256: "cc65f5e9b5ccb4da9db9f2ab0efee66c1ebfaae786d0f9d439635613edb8d3f6",
  },
};

const settings = phoenix.settings.define<{
  mode: "proton" | "custom";
  customConfigPath: string;
  protonUsername: string;
  protonPassword: string;
  protonCountry: string;
  protonFreeOnly: boolean;
  protonAutoPing: boolean;
  protonAvoidFreeMexico: boolean;
  automaticStreamTunnel: boolean;
  nativeUrl: string;
  nativeSha256: string;
}>({
  mode: {
    type: "select",
    title: "Modo VPN",
    default: "proton",
    options: [
      { value: "proton", label: "Proton VPN" },
      { value: "custom", label: "WireGuard próprio (.conf)" },
    ],
  },
  customConfigPath: {
    type: "text",
    title: "Caminho do perfil WireGuard (.conf)",
    default: "",
  },
  protonUsername: {
    type: "text",
    title: "Usuário Proton",
    default: "",
  },
  protonPassword: {
    type: "secret",
    title: "Senha Proton",
    default: "",
  },
  protonCountry: {
    type: "text",
    title: "País Proton (ex.: US, NL)",
    default: "",
  },
  protonFreeOnly: {
    type: "switch",
    title: "Somente servidores gratuitos (Proton Free)",
    default: true,
  },
  protonAutoPing: {
    type: "switch",
    title: "Medir ping automaticamente",
    default: true,
  },
  protonAvoidFreeMexico: {
    type: "switch",
    title: "Evitar rotas gratuitas do México",
    default: false,
  },
  automaticStreamTunnel: {
    type: "switch",
    title: "Túnel automático ao transmitir/assistir (AST)",
    default: true,
  },
  nativeUrl: {
    type: "text",
    title: "URL da biblioteca nativa (.dll/.so)",
    default: "",
  },
  nativeSha256: {
    type: "text",
    title: "SHA-256 da biblioteca nativa",
    default: "",
  },
});

let nativeLibId: number | null = null;
let nativeLoadPromise: Promise<number | null> | null = null;
let vpnActive = false;
let gatewayReadyAt = 0;
let gatewayConfirmed = true;
let activeStreams = 0;
let claimState = initialStreamClaimState();
let astPreparing = false;
let astCancelled = false;
let unloaded = false;

function currentNativeSettingsPayload(includeSecret = false): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    mode: settings.mode,
    customConfigPath: settings.customConfigPath.trim(),
    protonUsername: normalizeProtonUsername(settings.protonUsername),
    protonCountry: settings.protonCountry.trim(),
    protonFreeOnly: settings.protonFreeOnly,
    protonAutoPing: settings.protonAutoPing,
    protonAvoidFreeMexico: settings.protonAvoidFreeMexico,
  };
  if (includeSecret && settings.protonPassword) {
    payload.protonPassword = settings.protonPassword;
  }
  return payload;
}

async function ensureNativeLoaded(): Promise<number | null> {
  if (nativeLibId !== null) return nativeLibId;
  if (nativeLoadPromise) return nativeLoadPromise;
  if (!phoenix.native) {
    phoenix.log.warn("Permissão 'native' não aceita ou indisponível.");
    return null;
  }
  const fallback = DEFAULT_NATIVE_ASSETS[phoenix.platform.os];
  const url = settings.nativeUrl.trim() || fallback?.url || "";
  const sha = (settings.nativeSha256.trim() || fallback?.sha256 || "").toLowerCase();
  if (!url || !/^[0-9a-f]{64}$/.test(sha)) {
    return null;
  }
  const nativeApi = phoenix.native;
  nativeLoadPromise = (async () => {
    try {
      const id = await nativeApi.load(url, sha);
      if (unloaded) return null;
      nativeLibId = id;
      const initResp = callNative({ op: "init", settings: currentNativeSettingsPayload() });
      phoenix.log.info(`GoLiveBypass nativo carregado: ${JSON.stringify(initResp)}`);
      return nativeLibId;
    } finally {
      nativeLoadPromise = null;
    }
  })();
  return nativeLoadPromise;
}

function callNative(payload: Record<string, unknown>): NativeCallResponse {
  if (!phoenix.native || nativeLibId === null) {
    return { ok: false, schema: 1, error: "native_not_loaded" };
  }
  const raw = phoenix.native.call(nativeLibId, "golive_call", JSON.stringify(payload));
  const resp = parseNativeResponse(raw);
  if (typeof resp.active === "boolean") {
    vpnActive = resp.active;
  }
  return resp;
}

async function waitForGatewayResume(since: number, timeoutMs = 8000): Promise<boolean> {
  if (!phoenix.gateway.ready) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (unloaded || astCancelled) return false;
    if (gatewayReadyAt >= since) return true;
    await phoenix.sleep(150);
  }
  return false;
}

async function prepareStreamTunnel(): Promise<void> {
  if (astPreparing || vpnActive || unloaded) return;
  astPreparing = true;
  astCancelled = false;
  gatewayConfirmed = false;
  try {
    const lib = await ensureNativeLoaded();
    if (unloaded || astCancelled) return;
    if (lib === null) {
      phoenix.ui.toast("GoLiveBypass: configure a biblioteca nativa nas opções do Sunbird.");
      return;
    }
    const before = Date.now();
    const res = callNative({ op: "activate", settings: currentNativeSettingsPayload(true) });
    if (unloaded || astCancelled) return;
    if (res.active) {
      const resumed = await waitForGatewayResume(before);
      if (unloaded || astCancelled) return;
      gatewayConfirmed = resumed;
      phoenix.ui.toast(
        resumed
          ? "GoLiveBypass: túnel pronto e gateway confirmado. Pode iniciar a live."
          : "GoLiveBypass: túnel ativo; aguarde a reconexão antes de transmitir.",
      );
    } else if (res.requiresRelaunch) {
      phoenix.ui.toast(res.message || "Reinicie o Discord Phoenix dentro do namespace.");
    } else if (res.message) {
      phoenix.ui.toast(`GoLiveBypass: ${res.message}`);
    }
  } finally {
    astPreparing = false;
  }
}

async function enviarBugReport(tituloRaw: string, descricaoRaw: string): Promise<string> {
  const titulo = tituloRaw.trim().slice(0, TITLE_MAX);
  const descricao = descricaoRaw.trim().slice(0, DESCRIPTION_MAX);
  if (!titulo) return "Informe um título para o relato: /golive report <título>";

  const normalizedUser = normalizeProtonUsername(settings.protonUsername);
  const segredos = [settings.protonPassword, settings.protonUsername, normalizedUser].filter(Boolean);
  const snap = callNative({ op: "logs_snapshot" });
  const rawLogs = typeof snap.logs === "string" ? snap.logs : "";
  const logLimpo = cortarCauda(redigir(rawLogs, segredos));
  if (segredosRemanescentes(logLimpo, segredos).length > 0) {
    return "Relato abortado: segredo detectado após redação.";
  }

  const assinatura = assinaturaDoRelato(titulo, descricao);
  const stored = phoenix.storage.get<BugReportState>("last_bug_report");
  const ultimo = stored && typeof stored.assinatura === "string" && typeof stored.enviado_em === "number"
    ? stored
    : null;
  const agora = Math.floor(Date.now() / 1000);
  const decisao = decidirEnvio(ultimo, assinatura, agora);
  if (decisao.acao === "dedup") {
    return `Relato já enviado recentemente: ${decisao.issue_url}`;
  }

  let resp: { status: number; ok: boolean; text(): string };
  try {
    resp = await phoenix.fetch(BUG_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: titulo,
        description: descricao || "Enviado via comando /golive report (Sunbird).",
        logs: logLimpo,
        meta: {
          client: "sunbird-phoenix",
          platform: phoenix.platform.os,
          arch: phoenix.platform.arch,
          protonUser: normalizedUser ? "configurado" : "vazio",
        },
      }),
    });
  } catch {
    return "Falha de rede ao enviar relato.";
  }
  if (!resp.ok) {
    return `Falha ao enviar relato (HTTP ${resp.status}).`;
  }
  let issueUrl = "enviado";
  try {
    const parsed = JSON.parse(resp.text()) as { issue_url?: string; url?: string };
    if (typeof parsed.issue_url === "string") issueUrl = parsed.issue_url;
    else if (typeof parsed.url === "string") issueUrl = parsed.url;
  } catch {
    /* mantém fallback */
  }
  phoenix.storage.set("last_bug_report", {
    assinatura,
    enviado_em: agora,
    issue_url: issueUrl,
  } satisfies BugReportState);
  return issueUrl === "enviado" ? "Relato enviado com logs sanitizados." : `Relato enviado: ${issueUrl}`;
}

const removers: Array<() => void> = [];

for (const op of [GATEWAY_OP_STREAM_CREATE, GATEWAY_OP_STREAM_WATCH]) {
  removers.push(
    phoenix.gateway.onSend(op, () => {
      if (
        shouldHoldStreamFrame({
          op,
          automaticStreamTunnel: settings.automaticStreamTunnel,
          vpnActive,
          astPreparing,
          gatewayConfirmed,
        })
      ) {
        void prepareStreamTunnel();
        return false;
      }
      activeStreams += 1;
    }),
  );
}

removers.push(
  phoenix.gateway.onSend(GATEWAY_OP_STREAM_DELETE, () => {
    if (activeStreams > 0) activeStreams -= 1;
    if (activeStreams === 0 && settings.automaticStreamTunnel && vpnActive && phoenix.platform.os === "windows") {
      callNative({ op: "deactivate" });
    }
  }),
);

removers.push(
  phoenix.commands.register({
    name: "golive",
    description: "Controla o túnel GoLiveBypass no Discord Phoenix",
    async execute(args: string) {
      const trimmed = args.trim();
      const parts = trimmed ? trimmed.split(/\s+/) : [];
      const [sub = "status", ...rest] = parts;
      const lib = await ensureNativeLoaded();
      if (sub === "report") {
        return await enviarBugReport(rest.join(" "), "");
      }
      if (lib === null) {
        return "Biblioteca nativa não configurada (preencha URL e SHA-256 em Settings > Sunbird).";
      }
      if (sub === "login") {
        const res = callNative({
          op: "proton_login",
          username: normalizeProtonUsername(settings.protonUsername),
          password: settings.protonPassword,
        });
        return res.ok ? "Login Proton concluído." : `Falha no login Proton: ${res.error ?? res.message ?? "erro"}`;
      }
      if (sub === "routes") {
        const res = callNative({
          op: "proton_routes",
          freeOnly: settings.protonFreeOnly,
          country: settings.protonCountry.trim(),
        });
        return res.ok ? `Rotas Proton: ${(res as { data?: string }).data ?? "ok"}` : `Erro: ${res.error ?? "falha"}`;
      }
      if (sub === "on") {
        astCancelled = false;
        const res = callNative({ op: "activate", settings: currentNativeSettingsPayload(true) });
        return `GoLiveBypass: state=${res.state ?? "?"} — ${res.message ?? ""}`;
      }
      if (sub === "off" || sub === "restore") {
        astCancelled = true;
        activeStreams = 0;
        const res = callNative({ op: sub === "restore" ? "restore_network" : "deactivate" });
        return `GoLiveBypass: state=${res.state ?? "?"} — ${res.message ?? ""}`;
      }
      const status = callNative({ op: "status" });
      return `GoLiveBypass: state=${status.state ?? "?"} pid=${status.discordPid ?? "?"} exe=${status.exe ?? "?"}`;
    },
  }),
);

if (phoenix.gateway.ready) {
  const readyRemover = phoenix.on(phoenix.gateway.ready, () => {
    gatewayReadyAt = Date.now();
    gatewayConfirmed = true;
    activeStreams = 0;
    claimState = initialStreamClaimState();
    void claimState;
    phoenix.log.info("Gateway READY confirmado pelo GoLiveBypass Sunbird.");
  });
  if (typeof readyRemover === "function") removers.push(readyRemover);
}

phoenix.onUnload(() => {
  unloaded = true;
  astCancelled = true;
  if (vpnActive && nativeLibId !== null) {
    try {
      callNative({ op: "deactivate" });
    } catch {
      /* ignora falha no unload */
    }
  }
  for (const remove of removers) {
    try {
      remove();
    } catch {
      /* ignora falha de cleanup */
    }
  }
  nativeLibId = null;
  vpnActive = false;
  activeStreams = 0;
});
