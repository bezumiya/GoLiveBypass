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
  type NativeCallResponse,
} from "./contracts";
import {
  assinaturaDoRelato,
  cortarCauda,
  decidirEnvio,
  DESCRIPTION_MAX,
  redigir,
  segredosRemanescentes,
  validarCamposRelato,
  type BugReportState,
} from "./bug-report";
import { initialStreamClaimState } from "./stability";
import {
  buildGitHubReleasesApiUrl,
  buildGitHubReleasesAtomUrl,
  isGitHubRateLimitError,
  OFFICIAL_UPDATE_REPOSITORY,
  parseSha256File,
  PLUGIN_JS_ASSET,
  PLUGIN_VERSION,
  resolveSunbirdPlatformKey,
  resolveUpdateRepository,
  secureSunbirdUpdateUrl,
  selectSunbirdReleaseFromApi,
  selectSunbirdReleaseFromAtom,
  SUNBIRD_RELEASE_TAG,
  TEST_UPDATE_REPOSITORY,
  validateSunbirdBundleHeader,
  type SunbirdReleaseCandidate,
  type SunbirdUpdateChannel,
} from "./updater";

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
    choose?(options: { title?: string; message?: string; options: string[] }): Promise<number>;
    showSheet?(options: {
      title?: string;
      text: string;
      monospace?: boolean;
      highlight?: string;
      options?: string[];
    }): Promise<number>;
    openPage?(options: {
      title: string;
      sections: Array<
        | {
            type: "buttons";
            title?: string;
            buttons: Array<{ label: string; onPress(): void }>;
          }
        | {
            type: "code";
            title?: string;
            text: string;
            monospace?: boolean;
            highlight?: boolean;
          }
      >;
    }): unknown;
    addAccountButton?(options: {
      id?: string;
      label: string;
      svg?: string;
      icon?: string;
      onPress(): void;
    }): (() => void) | void;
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

const BUG_API_URL = "https://bugs.golivebypass.dev/bugs/v1/reports";
const BUG_STATUS_URL = "https://bugs.golivebypass.dev/bugs/v1/block-status";
const BUG_API_TOKEN = "c3d0bff691ecc3ddc6f6ca10037b9ac967c62547e681d3749204e50800504511";
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_NATIVE_ASSETS: Readonly<Record<string, { url: string; sha256: string }>> = {
  windows: {
    url: `https://github.com/bezumiya/GoLiveBypass/releases/download/${SUNBIRD_RELEASE_TAG}/golive-sunbird-native-win-x64.dll`,
    sha256: "b2a64ec97f7aebbd658e2f31b13fd70bb0dc00f7330af186350e4cb68672478e",
  },
  linux: {
    url: `https://github.com/bezumiya/GoLiveBypass/releases/download/${SUNBIRD_RELEASE_TAG}/libgolive-sunbird-native-linux-x64.so`,
    sha256: "c0bc8d4c732ebae25bd409610ee82c1210383f7b628867d48d0686bb103da235",
  },
};

const settings = phoenix.settings.define<{
  mode: "proton" | "custom";
  customConfigPath: string;
  protonUsername: string;
  protonPassword: string;
  protonSelectionMode: "auto" | "manual";
  protonManualServer: string;
  protonCountry: string;
  protonFreeOnly: boolean;
  protonAutoPing: boolean;
  protonSpeedTest: boolean;
  protonAvoidFreeMexico: boolean;
  automaticStreamTunnel: boolean;
  showStartupPopup: boolean;
  updateChannel: SunbirdUpdateChannel;
  autoCheckUpdates: boolean;
  nativeUrl: string;
  nativeSha256: string;
  bugReportTitle: string;
  bugReportDescription: string;
}>({
  mode: {
    type: "select",
    title: "Tipo de VPN",
    default: "proton",
    options: [
      { value: "proton", label: "Proton VPN" },
      { value: "custom", label: "WireGuard (.conf)" },
    ],
  },
  protonUsername: {
    type: "text",
    title: "Email",
    default: "",
  },
  protonPassword: {
    type: "secret",
    title: "Senha",
    default: "",
  },
  btnProtonLogin: {
    type: "button",
    title: "Login Proton",
    onPress: () => {
      void handleProtonLoginAction(true);
    },
  },
  protonSelectionMode: {
    type: "select",
    title: "Modo de servidor",
    default: "auto",
    options: [
      { value: "auto", label: "Automático (triagem)" },
      { value: "manual", label: "Manual (país / servidor)" },
    ],
  },
  protonManualServer: {
    type: "text",
    title: "Servidor manual (opcional, ex.: US-FREE#12)",
    default: "",
  },
  btnPickManualServer: {
    type: "button",
    title: "Escolher país e servidor por ping",
    onPress: () => {
      void handlePickManualServerAction();
    },
  },
  protonSpeedTest: {
    type: "switch",
    title: "Triagem em 2 etapas (ping + velocidade, prioriza velocidade)",
    default: true,
  },
  protonFreeOnly: {
    type: "switch",
    title: "Somente servidores gratuitos",
    default: true,
  },
  protonAutoPing: {
    type: "switch",
    title: "Medir ping automaticamente",
    default: true,
  },
  protonAvoidFreeMexico: {
    type: "switch",
    title: "Evitar servidores gratuitos do México",
    default: false,
  },
  protonCountry: {
    type: "text",
    title: "País (opcional, ex.: US, NL)",
    default: "",
  },
  customConfigPath: {
    type: "text",
    title: "Caminho do .conf (WireGuard próprio)",
    default: "",
  },
  btnActivate: {
    type: "button",
    title: "Ativar túnel",
    onPress: () => {
      void handleActivateAction();
    },
  },
  btnDeactivate: {
    type: "button",
    title: "Desativar túnel",
    onPress: () => {
      void handleDeactivateAction(true);
    },
  },
  btnStatus: {
    type: "button",
    title: "Status",
    onPress: () => {
      void handleStatusAction();
    },
  },
  automaticStreamTunnel: {
    type: "switch",
    title: "Túnel automático ao transmitir/assistir",
    default: true,
  },
  showStartupPopup: {
    type: "switch",
    title: "Pedir login ao abrir sem credenciais",
    default: true,
  },
  updateChannel: {
    type: "select",
    title: "Canal de atualizações",
    default: "stable",
    options: [
      { value: "stable", label: "Estável (padrão)" },
      { value: "beta", label: "Beta (testadores)" },
    ],
  },
  autoCheckUpdates: {
    type: "switch",
    title: "Verificar atualizações automaticamente ao abrir",
    default: true,
  },
  btnCheckUpdate: {
    type: "button",
    title: "Verificar atualização agora",
    onPress: () => {
      void handleCheckUpdateAction(true, false);
    },
  },
  nativeUrl: {
    type: "text",
    title: "URL da biblioteca nativa (opcional)",
    default: "",
  },
  nativeSha256: {
    type: "text",
    title: "SHA-256 da biblioteca nativa (opcional)",
    default: "",
  },
  bugReportTitle: {
    type: "text",
    title: "Título do relato de bug",
    default: "",
  },
  bugReportDescription: {
    type: "text",
    title: "Descrição do relato de bug",
    default: "",
  },
  btnBugReport: {
    type: "button",
    title: "Enviar relato de bug",
    onPress: () => {
      void openBugReportFromFlagMenu();
    },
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
let startupPopupAttempted = false;
let startupResumeAttempted = false;
let authInProgress = false;
let autoUpdateCheckDone = false;
let updateCheckPromise: Promise<SunbirdReleaseCandidate | null> | null = null;
let updateApplyInProgress = false;
let relaunchForUpdatePending = false;
let lastNativeUnavailableReason = "Biblioteca nativa indisponível.";
let removeAccountButton: (() => void) | null = null;

function resolvedActiveCountry(): string {
  const manualCountry = extractCountryCode(resolvedManualServer());
  if (resolvedSelectionMode() === "manual" && manualCountry) {
    return manualCountry;
  }
  const activeCountry = extractCountryCode(String(phoenix.storage.get<string>("active_country") ?? ""));
  if (activeCountry) return activeCountry;
  const lastCountry = extractCountryCode(String(phoenix.storage.get<string>("last_active_country") ?? ""));
  if (lastCountry) return lastCountry;
  const storedCountry = extractCountryCode(String(phoenix.storage.get<string>("selected_country") ?? ""));
  if (storedCountry) return storedCountry;
  if (manualCountry) return manualCountry;
  return extractCountryCode(settings.protonCountry);
}

function buildFlagSvg(active: boolean): string {
  if (active) {
    return buildCountryFlagSvg(resolvedActiveCountry());
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#80848e" stroke-width="2">' +
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />' +
    '<path d="m2 2 20 20" />' +
    "</svg>"
  );
}

function resolvedProtonUsernameRaw(): string {
  const fromSettings = settings.protonUsername.trim();
  if (fromSettings) return fromSettings;
  return String(phoenix.storage.get<string>("proton_stored_username") ?? "").trim();
}

function resolvedProtonPassword(): string {
  const fromSettings = settings.protonPassword;
  if (fromSettings) return fromSettings;
  return String(phoenix.storage.get<string>("proton_stored_password") ?? "");
}

async function openBugReportFromFlagMenu(): Promise<void> {
  const lib = await ensureNativeLoaded();
  if (lib !== null) {
    const promptRes = await callNativeAsync(
      "prompt_bug_report_start",
      "prompt_bug_report_poll",
      {},
      180000,
    );
    const rec = promptRes as unknown as Record<string, unknown>;
    if (promptRes.ok && rec.cancelled === true) {
      return;
    }
    if (promptRes.ok && rec.cancelled === false) {
      const titleInput = typeof rec.title === "string" ? rec.title.trim() : "";
      const descInput = typeof rec.description === "string" ? rec.description.trim() : "";
      const validacao = validarCamposRelato(titleInput, descInput, "gui");
      if (!validacao.ok) {
        phoenix.ui.toast(validacao.erro);
        return;
      }
      phoenix.ui.toast("Enviando relato de bug... aguarde.");
      const msg = await enviarBugReport(titleInput, descInput, "gui");
      phoenix.ui.toast(msg);
      return;
    }
  }

  const titleSet = settings.bugReportTitle.trim();
  const descSet = settings.bugReportDescription.trim();
  if (typeof phoenix.ui.choose === "function") {
    try {
      const msg = titleSet || descSet
        ? `Título: ${titleSet || "(padrão)"}\nDescrição: ${descSet || "(padrão)"}\n\nPara editar os campos de texto, abra Settings > Sunbird > Plugins > goLiveBypass-sunbird (engrenagem).`
        : "Não foi possível abrir o formulário nativo. Preencha 'Título do relato de bug' e 'Descrição do relato de bug' nas Settings do plugin (ou use /golive report Título | Descrição no chat).";
      const choice = await phoenix.ui.choose({
        title: "Relatar bug — GoLiveBypass by PDL",
        message: msg,
        options: ["Enviar relato agora", "Fechar"],
      });
      if (!unloaded && choice === 0) {
        await handleQuickBugReportAction();
      }
      return;
    } catch {
      /* fallback */
    }
  }
  phoenix.ui.toast("Abra Settings > Sunbird > Plugins > goLiveBypass-sunbird para preencher o relato de bug.");
}

async function openFlagButtonMenu(): Promise<void> {
  const loggedUser =
    phoenix.storage.get<string>("proton_logged_in_user") ||
    (isVpnConfigured() ? normalizeProtonUsername(resolvedProtonUsernameRaw()) : "");
  if (!loggedUser) {
    await handleProtonLoginAction(true);
    return;
  }
  const country = resolvedActiveCountry();
  const modeText =
    resolvedSelectionMode() === "manual"
      ? `Manual (${resolvedManualServer() || "nenhum servidor"})`
      : settings.protonSpeedTest
        ? "Automático (ping + velocidade)"
        : "Automático (ping)";
  const stateText = vpnActive ? `Ativo${country ? ` [${country}]` : ""}` : "Desativado";
  if (typeof phoenix.ui.choose === "function") {
    try {
      const choice = await phoenix.ui.choose({
        title: `GoLiveBypass by PDL — ${stateText}`,
        message: `Conta: ${loggedUser}\nModo: ${modeText}`,
        options: [vpnActive ? "Desativar túnel" : "Ativar túnel", "Trocar modo / servidor", "Relatar bug"],
      });
      if (unloaded) return;
      if (choice === 0) {
        await (vpnActive ? handleDeactivateAction(true) : handleActivateAction());
      } else if (choice === 1) {
        await promptPostLoginMode();
      } else if (choice === 2) {
        await openBugReportFromFlagMenu();
      }
      return;
    } catch {
      /* fallback para toast */
    }
  }
  phoenix.ui.toast(`GoLiveBypass (${stateText}) · ${modeText}`);
}

function renderUserPanel(): void {
  if (unloaded || typeof phoenix.ui.addAccountButton !== "function") return;
  try {
    if (removeAccountButton) {
      removeAccountButton();
      removeAccountButton = null;
    }
    const country = resolvedActiveCountry();
    const modeText =
      resolvedSelectionMode() === "manual"
        ? `Manual: ${resolvedManualServer() || "escolher"}`
        : "Automático (triagem)";
    const label = vpnActive
      ? `GoLiveBypass · Ativo${country ? ` (${country})` : ""} · ${modeText}`
      : `GoLiveBypass · Desativado · ${modeText}`;
    const remover = phoenix.ui.addAccountButton({
      id: "golivebypass-flag",
      label,
      icon: buildFlagSvg(vpnActive),
      onPress() {
        void openFlagButtonMenu();
      },
    });
    if (typeof remover === "function") {
      removeAccountButton = remover;
    }
  } catch (err) {
    phoenix.log.warn(`addAccountButton falhou: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function nativeUnavailableMessage(): string {
  return lastNativeUnavailableReason;
}

async function showInfoSheet(title: string, text: string, fallbackToast: string): Promise<void> {
  if (typeof phoenix.ui.showSheet === "function") {
    try {
      await phoenix.ui.showSheet({ title, text, options: ["Fechar"] });
      return;
    } catch {
      /* fallback para toast */
    }
  }
  phoenix.ui.toast(fallbackToast);
}

function isVpnConfigured(): boolean {
  return hasConfiguredVpn({
    mode: settings.mode,
    protonUsername: resolvedProtonUsernameRaw(),
    protonPassword: resolvedProtonPassword(),
    customConfigPath: settings.customConfigPath,
  });
}

function formatStatusText(status: NativeCallResponse): string {
  const configured = isVpnConfigured() ? "sim" : "não";
  const currentMode = resolvedSelectionMode();
  const currentServer = resolvedManualServer();
  const selectionInfo =
    currentMode === "manual"
      ? `Manual (${currentServer || "nenhum servidor escolhido"})`
      : settings.protonSpeedTest
        ? "Automático (triagem completa com speed test)"
        : "Automático (triagem rápida)";
  const lines = [
    `GoLiveBypass by PDL (${SUNBIRD_RELEASE_TAG})`,
    `Plataforma: ${phoenix.platform.os} (${phoenix.platform.arch})`,
    `Estado do túnel: ${status.state ?? "desconhecido"}`,
    `Ativo: ${status.active ? "sim" : "não"}`,
    `Tipo VPN: ${settings.mode === "custom" ? "WireGuard (.conf)" : "Proton VPN"} (configurado: ${configured})`,
    `Seleção Proton: ${selectionInfo}`,
    `AST (túnel automático em lives): ${settings.automaticStreamTunnel ? "ativado" : "desativado"}`,
    `PID Discord Phoenix: ${status.discordPid ?? status.pid ?? "?"}`,
  ];
  if (status.exe) lines.push(`Executável: ${status.exe}`);
  if (status.message) lines.push(`Detalhe: ${status.message}`);
  if (status.error) lines.push(`Erro: ${status.error}`);
  lines.push("", "Comandos no chat: /golive status | on | off | restore | login | routes | setup | report <título> | <descrição>");
  return lines.join("\n");
}

async function handleStatusAction(showModal = true): Promise<string> {
  const lib = await ensureNativeLoaded();
  if (lib === null) {
    const msg = nativeUnavailableMessage();
    if (showModal) phoenix.ui.toast(msg);
    return msg;
  }
  const status = callNative({ op: "status" });
  const short = `GoLiveBypass: state=${status.state ?? "?"} pid=${status.discordPid ?? "?"} exe=${status.exe ?? "?"}`;
  if (showModal) {
    await showInfoSheet("Status — GoLiveBypass by PDL", formatStatusText(status), short);
  }
  return short;
}

async function handleActivateAction(showToast = true, preferCached = false): Promise<string> {
  const lib = await ensureNativeLoaded();
  if (lib === null) {
    const msg = nativeUnavailableMessage();
    if (showToast) phoenix.ui.toast(msg);
    return msg;
  }
  const rememberedServer = String(phoenix.storage.get<string>("last_active_server") ?? "").trim();
  const modeSel = resolvedSelectionMode();
  if (showToast && settings.mode === "proton") {
    phoenix.ui.toast(
      preferCached && rememberedServer
        ? `Reativando última rota (${rememberedServer})... aguarde.`
        : modeSel === "auto"
          ? settings.protonSpeedTest
            ? "Automático (1/2 ping -> 2/2 velocidade)... aguarde."
            : "Executando triagem por ping na Proton... aguarde."
          : `Validando e conectando no servidor ${resolvedManualServer() || "selecionado"}... aguarde.`,
    );
  }
  astCancelled = false;
  logStatic(
    "info",
    "vpn",
    `Ativando tunel mode=${settings.mode} sel=${modeSel} server=${resolvedManualServer() || rememberedServer || "auto"} preferCached=${preferCached} speedTest=${settings.protonSpeedTest}`,
  );
  const activateTimeoutMs =
    !preferCached && settings.mode === "proton" && modeSel === "auto" && settings.protonSpeedTest
      ? 240000
      : 180000;
  const nativeSettings = currentNativeSettingsPayload(true);
  if (preferCached) {
    nativeSettings.preferCached = true;
  }
  const res = await callNativeAsync(
    "activate_start",
    "activate_poll",
    {
      settings: nativeSettings,
    },
    activateTimeoutMs,
  );
  if (res.ok || res.active || res.requiresRelaunch) {
    phoenix.storage.set("tunnel_desired_active", true);
  }
  renderUserPanel();
  if (res.active && !res.requiresRelaunch) {
    routeRestCheckScheduled = false;
    autoRouteRecoveryInProgress = false;
    void verifyActiveRouteDiscordRest();
  }
  const msg = `GoLiveBypass: state=${res.state ?? "?"} — ${res.message ?? res.error ?? "ok"}`;
  logStatic(res.ok ? "info" : "warn", "vpn", msg);
  if (showToast) phoenix.ui.toast(msg);
  return msg;
}

async function handleDeactivateAction(restore = false, showToast = true): Promise<string> {
  const lib = await ensureNativeLoaded();
  if (lib === null) {
    const msg = nativeUnavailableMessage();
    if (showToast) phoenix.ui.toast(msg);
    return msg;
  }
  phoenix.storage.set("tunnel_desired_active", false);
  astCancelled = true;
  activeStreams = 0;
  if (showToast) phoenix.ui.toast("Desativando túnel... aguarde.");
  const res = await callNativeAsync(
    restore ? "restore_network_start" : "deactivate_start",
    restore ? "restore_network_poll" : "deactivate_poll",
    {},
    180000,
  );
  renderUserPanel();
  const msg = `GoLiveBypass: state=${res.state ?? "?"} — ${res.message ?? res.error ?? "ok"}`;
  if (showToast) phoenix.ui.toast(msg);
  return msg;
}

async function promptPostLoginMode(): Promise<void> {
  if (unloaded || typeof phoenix.ui.choose !== "function") return;
  const currentMode = resolvedSelectionMode();
  const currentServer = resolvedManualServer();
  const currentLabel =
    currentMode === "manual"
      ? `Manual${currentServer ? ` (${currentServer})` : ""}`
      : "Automático (triagem)";
  try {
    const choice = await phoenix.ui.choose({
      title: "Modo de servidor — GoLiveBypass by PDL",
      message:
        `Atual: ${currentLabel}\n\n` +
        "• Automático: Etapa 1 mede ping das rotas; Etapa 2 testa velocidade (maior peso) e escolhe a mais rápida.\n" +
        "• Manual: escolha o país e depois qualquer servidor que respondeu ao ping.",
      options: ["Manual (país / ping)", "Automático (ping + velocidade)", "Fechar"],
    });
    if (unloaded) return;
    if (choice === 0) {
      saveSelectedMode("manual");
      renderUserPanel();
      await handlePickManualServerAction();
    } else if (choice === 1) {
      saveSelectedMode("auto");
      renderUserPanel();
      await handleActivateAction();
    }
  } catch {
    /* ignora se modal fechado */
  }
}

async function callNativeAsync(
  startOp: string,
  pollOp: string,
  payload: Record<string, unknown>,
  timeoutMs = 45000,
): Promise<NativeCallResponse> {
  const started = callNative({ ...payload, op: startOp });
  if (started.pending !== true) {
    return started;
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (unloaded) {
      return { ok: false, schema: 1, error: "plugin_unloaded" };
    }
    await phoenix.sleep(50);
    const polled = callNative({ op: pollOp });
    if (polled.pending !== true) {
      return polled;
    }
  }
  return { ok: false, schema: 1, error: "native_async_timeout" };
}

async function handleProtonLoginAction(interactive = true): Promise<string> {
  if (authInProgress) return "Login já em andamento...";
  const lib = await ensureNativeLoaded();
  if (lib === null) {
    const msg = nativeUnavailableMessage();
    if (interactive) phoenix.ui.toast(msg);
    return msg;
  }

  let rawUser = resolvedProtonUsernameRaw();
  let user = normalizeProtonUsername(rawUser);
  let pass = resolvedProtonPassword();

  if ((!user || !pass) && interactive) {
    const promptRes = await callNativeAsync(
      "prompt_proton_login_start",
      "prompt_proton_login_poll",
      {},
      180000,
    );
    const rec = promptRes as unknown as Record<string, unknown>;
    if (promptRes.ok && rec.cancelled === true) {
      return "Login cancelado.";
    }
    if (promptRes.ok && rec.cancelled === false) {
      const u = typeof rec.username === "string" ? rec.username.trim() : "";
      const p = typeof rec.password === "string" ? rec.password : "";
      if (u && p) {
        rawUser = u;
        user = normalizeProtonUsername(u);
        pass = p;
        phoenix.storage.set("proton_stored_username", u);
        phoenix.storage.set("proton_stored_password", p);
      }
    }
  }

  if (!user || !pass) {
    const missing: string[] = [];
    if (!user) missing.push("Email");
    if (!pass) missing.push("Senha");
    const msg = `Informe ${missing.join(" e ")} para entrar na conta Proton.`;
    if (interactive) phoenix.ui.toast(msg);
    return msg;
  }
  authInProgress = true;
  try {
    if (interactive) {
      phoenix.ui.toast("Autenticando na conta Proton... aguarde.");
    }
    const res = await callNativeAsync("proton_login_start", "proton_login_poll", {
      username: user,
      password: pass,
    });
    const msg = res.ok
      ? "Login Proton concluído com sucesso."
      : `Falha no login Proton: ${res.error ?? res.message ?? "erro"}`;
    if (res.ok) {
      phoenix.storage.set("proton_logged_in_user", user);
      renderUserPanel();
    }
    if (interactive) {
      phoenix.ui.toast(msg);
      if (res.ok) {
        await promptPostLoginMode();
      }
    }
    return msg;
  } finally {
    authInProgress = false;
  }
}

interface PagedListItem {
  display: string;
  shortLabel?: string;
}

async function pickFromPagedList(
  title: string,
  subtitle: string,
  items: PagedListItem[],
): Promise<number> {
  if (items.length === 0 || typeof phoenix.ui.choose !== "function") return -1;
  const chooseFn = phoenix.ui.choose;
  const pageSize = 10;
  let offset = 0;
  while (!unloaded && offset < items.length) {
    const slice = items.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < items.length;
    const hasPrev = offset > 0;
    const listText = [
      subtitle,
      "",
      ...slice.map((item, idx) => `${offset + idx + 1}. ${item.display}`),
    ].join("\n");

    if (slice.length <= 10 && !hasMore && !hasPrev) {
      try {
        const opts = [...slice.map((item) => item.display), "Fechar"];
        const idx = await chooseFn({ title, options: opts });
        if (idx >= 0 && idx < slice.length) return offset + idx;
        return -1;
      } catch {
        /* fallback para paginacao em 3 botoes */
      }
    }

    // Fallback seguro de 2 itens + navegacao quando lista grande ou modal com 3 botoes.
    const pair = items.slice(offset, offset + 2);
    const optLabels = pair.map((item, idx) => `${offset + idx + 1}. ${(item.shortLabel || item.display).slice(0, 26)}`);
    const nextOffset = offset + 2 < items.length ? offset + 2 : 0;
    const thirdBtn =
      items.length > 2
        ? offset + 2 < items.length
          ? `Mais (${offset + 3}-${Math.min(items.length, offset + 4)} de ${items.length})`
          : "Voltar ao topo"
        : "Fechar";
    try {
      const modalOptions = [...optLabels, thirdBtn];
      const idx =
        typeof phoenix.ui.showSheet === "function"
          ? await phoenix.ui
              .showSheet({ title, text: listText, monospace: true, options: modalOptions })
              .catch(() => chooseFn({ title, message: listText, options: modalOptions }))
          : await chooseFn({ title, message: listText, options: modalOptions });
      if (idx === 0 || idx === 1) {
        if (idx < pair.length) return offset + idx;
        return -1;
      }
      if (idx === 2 && items.length > 2) {
        offset = nextOffset;
        continue;
      }
      return -1;
    } catch {
      return -1;
    }
  }
  return -1;
}

async function handlePickManualServerAction(): Promise<string> {
  try {
    phoenix.log.info("[manual] step 1: ensureNativeLoaded");
    const lib = await ensureNativeLoaded();
    if (lib === null) {
      const msg = nativeUnavailableMessage();
      phoenix.ui.toast(msg);
      return msg;
    }

    phoenix.log.info("[manual] step 2: opening native server picker (skeleton -> cards)");
    const pickerRes = await callNativeAsync(
      "prompt_server_picker_start",
      "prompt_server_picker_poll",
      {
        username: normalizeProtonUsername(resolvedProtonUsernameRaw()),
        freeOnly: settings.protonFreeOnly,
        country: settings.protonCountry.trim(),
      },
      180000,
    );
    const pickerRec = pickerRes as unknown as Record<string, unknown>;
    if (pickerRes.ok) {
      if (pickerRec.cancelled === true) {
        return "Seleção de servidor cancelada.";
      }
      const chosenServer = typeof pickerRec.server === "string" ? pickerRec.server.trim() : "";
      if (chosenServer) {
        const chosenCountry =
          (typeof pickerRec.country === "string" && pickerRec.country.trim()) ||
          extractCountryCode(chosenServer) ||
          "";
        const pingMs = typeof pickerRec.pingMs === "number" ? pickerRec.pingMs : undefined;
        const load = typeof pickerRec.load === "number" ? pickerRec.load : undefined;
        saveSelectedMode("manual");
        saveSelectedManualServer(chosenServer);
        if (chosenCountry) {
          phoenix.storage.set("selected_country", chosenCountry);
        }
        renderUserPanel();
        phoenix.ui.toast(`Servidor manual selecionado: ${chosenServer}`);
        if (typeof phoenix.ui.choose === "function") {
          try {
            const label = formatProtonRouteLabel({
              name: chosenServer,
              country: chosenCountry,
              pingMs,
              load,
            });
            const activateNow = await phoenix.ui.choose({
              title: `Servidor ${chosenServer} selecionado`,
              message: `${label}\n\nDeseja ativar o túnel com este servidor agora?`,
              options: ["Ativar agora", "Só salvar", "Fechar"],
            });
            if (!unloaded && activateNow === 0) {
              await handleActivateAction();
            }
          } catch {
            /* modal fechado */
          }
        }
        return `Servidor selecionado: ${chosenServer}`;
      }
    }

    phoenix.log.info("[manual] fallback to paged modal list");
    phoenix.ui.toast("Medindo ping dos servidores Proton... aguarde.");
    phoenix.log.info("[manual] step 2b: calling proton_routes_start");
    const res = await callNativeAsync("proton_routes_start", "proton_routes_poll", {
      username: normalizeProtonUsername(resolvedProtonUsernameRaw()),
      freeOnly: settings.protonFreeOnly,
      country: settings.protonCountry.trim(),
    }, 65000);
    phoenix.log.info(`[manual] step 3: ok=${res.ok} dataLen=${typeof res.data === "string" ? res.data.length : 0}`);
    const rawData = typeof res.data === "string" ? res.data : "";
    if (!res.ok) {
      const errMsg = `Erro ao listar servidores Proton: ${res.error ?? res.message ?? "falha"}`;
      phoenix.ui.toast(errMsg);
      return errMsg;
    }

    const parsedRoutes = parseAndSortProtonRoutes(rawData);
    const { routes, pingFiltered } = filterReachableProtonRoutes(parsedRoutes);
    phoenix.log.info(
      `[manual] step 4: parsed=${parsedRoutes.length} reachable=${routes.length} pingFiltered=${pingFiltered}`,
    );
    if (routes.length === 0) {
      const fallbackMsg = rawData
        ? `Nenhuma rota estruturada encontrada. Retorno:\n${rawData}`
        : "Nenhum servidor Proton disponível para os filtros atuais.";
      await showInfoSheet("Servidores Proton — GoLiveBypass by PDL", fallbackMsg, fallbackMsg);
      return fallbackMsg;
    }
    if (!pingFiltered) {
      phoenix.ui.toast("Ping indisponível nesta rede; listando rotas por carga.");
    }

    const groups = groupRoutesByCountry(routes);
    let candidateRoutes = routes;
    let selectedCountryLabel = "Todos os países";

    if (groups.length > 1 && !settings.protonCountry.trim()) {
      const countryOptions: PagedListItem[] = [
        { display: `Todos os países (${routes.length} servidores)`, shortLabel: "Todos os países" },
        ...groups.map((g) => ({
          display: g.label,
          shortLabel: g.label.split(" (")[0],
        })),
      ];
      const countrySubtitle = pingFiltered
        ? `Somente servidores que responderam ao ping (${routes.length} de ${parsedRoutes.length}):`
        : "Selecione um país para filtrar os servidores ordenados por carga:";
      const countryChoice = await pickFromPagedList(
        "1/2 · Escolha o país Proton",
        countrySubtitle,
        countryOptions,
      );
      if (unloaded || countryChoice < 0) {
        return routes.slice(0, 20).map((r, i) => `${i + 1}. ${formatProtonRouteLabel(r)}`).join("\n");
      }
      if (countryChoice > 0 && countryChoice - 1 < groups.length) {
        const group = groups[countryChoice - 1];
        candidateRoutes = group.routes;
        selectedCountryLabel = group.country;
      }
    } else if (groups.length === 1) {
      selectedCountryLabel = groups[0].country;
    }

    const serverSlice = candidateRoutes.slice(0, 30);
    const serverItems: PagedListItem[] = serverSlice.map((r) => ({
      display: formatProtonRouteLabel(r),
      shortLabel: typeof r.pingMs === "number" ? `${r.name} (${r.pingMs}ms)` : r.name,
    }));
    const serverChoice = await pickFromPagedList(
      `2/2 · Servidor em ${selectedCountryLabel}`,
      `Mostrando ${serverSlice.length} servidor(es) ordenados por ping/carga:`,
      serverItems,
    );

    const listText = serverSlice.map((r, i) => `${i + 1}. ${formatProtonRouteLabel(r)}`).join("\n");
    if (unloaded || serverChoice < 0 || serverChoice >= serverSlice.length) {
      return listText;
    }

    const chosen = serverSlice[serverChoice];
    const chosenCountry = extractCountryCode(chosen.name) || chosen.country || "";
    saveSelectedMode("manual");
    saveSelectedManualServer(chosen.name);
    if (chosenCountry) {
      phoenix.storage.set("selected_country", chosenCountry);
    }
    renderUserPanel();
    phoenix.ui.toast(`Servidor manual selecionado: ${chosen.name}`);

    if (typeof phoenix.ui.choose === "function") {
      try {
        const activateNow = await phoenix.ui.choose({
          title: `Servidor ${chosen.name} selecionado`,
          message:
            `${formatProtonRouteLabel(chosen)}\n\n` +
            "Deseja ativar o túnel com este servidor agora?",
          options: ["Ativar agora", "Só salvar", "Fechar"],
        });
        if (!unloaded && activateNow === 0) {
          await handleActivateAction();
        }
      } catch {
        /* modal fechado */
      }
    }

    return listText;
  } catch (err) {
    const msg = `Erro ao abrir lista de servidores: ${err instanceof Error ? err.message : String(err)}`;
    phoenix.log.error(msg);
    phoenix.ui.toast(msg);
    return msg;
  }
}

async function handleProtonRoutesAction(showModal = true): Promise<string> {
  const lib = await ensureNativeLoaded();
  if (lib === null) {
    const msg = nativeUnavailableMessage();
    if (showModal) phoenix.ui.toast(msg);
    return msg;
  }
  const res = await callNativeAsync("proton_routes_start", "proton_routes_poll", {
    username: normalizeProtonUsername(resolvedProtonUsernameRaw()),
    freeOnly: settings.protonFreeOnly,
    country: settings.protonCountry.trim(),
  });
  const data = typeof res.data === "string" ? res.data : "";
  if (!res.ok) {
    const errMsg = `Erro: ${res.error ?? res.message ?? "falha"}`;
    if (showModal) phoenix.ui.toast(errMsg);
    return errMsg;
  }
  const sorted = parseAndSortProtonRoutes(data);
  const formatted =
    sorted.length > 0
      ? sorted
          .slice(0, 25)
          .map((r, i) => `${i + 1}. ${formatProtonRouteLabel(r)}`)
          .join("\n")
      : data || "ok";
  if (showModal) {
    await showInfoSheet("Servidores Proton (ordenados por ping)", formatted, formatted);
  }
  return formatted;
}

async function handleQuickBugReportAction(): Promise<void> {
  const lib = await ensureNativeLoaded();
  if (lib === null) {
    phoenix.ui.toast("GoLiveBypass: biblioteca nativa indisponível para coletar logs.");
    return;
  }
  const status = callNative({ op: "status" });
  const modeDesc =
    resolvedSelectionMode() === "manual"
      ? `Manual (${resolvedManualServer() || "nenhum"})`
      : settings.protonSpeedTest
        ? "Automático (ping + velocidade)"
        : "Automático (ping)";
  const validacao = validarCamposRelato(
    settings.bugReportTitle,
    settings.bugReportDescription,
    "gui",
  );
  if (!validacao.ok) {
    phoenix.ui.toast(`${validacao.erro} Preencha os campos nas Settings do plugin.`);
    return;
  }
  const { titulo, descricao } = validacao;
  void modeDesc;
  void status;

  if (typeof phoenix.ui.choose === "function") {
    try {
      const confirm = await phoenix.ui.choose({
        title: "Confirmar envio de relato de bug",
        message:
          `Título: ${titulo}\n` +
          `Descrição: ${descricao}\n\n` +
          "Serão anexados apenas logs sanitizados do plugin e diagnóstico de rede.",
        options: ["Enviar relato", "Cancelar"],
      });
      if (unloaded || confirm !== 0) return;
    } catch {
      /* segue em frente se modal falhar */
    }
  }
  const msg = await enviarBugReport(titulo, descricao, "gui");
  phoenix.ui.toast(msg);
}

async function isProtonLoggedIn(): Promise<boolean> {
  if (settings.mode !== "proton") return isVpnConfigured();
  if (nativeLibId !== null) {
    const st = callNative({ op: "proton_status" });
    if (st.ok && typeof st.hasSession === "boolean") {
      return st.hasSession;
    }
  }
  return isVpnConfigured();
}

let startupRetryScheduled = false;
let routeRestCheckScheduled = false;
let autoRouteRecoveryInProgress = false;

async function verifyActiveRouteDiscordRest(): Promise<void> {
  if (unloaded || !vpnActive || routeRestCheckScheduled || autoRouteRecoveryInProgress) return;
  const rawPlat =
    typeof phoenix.platform === "string" ? phoenix.platform : String(phoenix.platform?.os ?? "");
  if (!rawPlat.toLowerCase().includes("linux")) return;
  routeRestCheckScheduled = true;
  try {
    const res = await callNativeAsync("route_probe_start", "route_probe_poll", {}, 15000);
    if (unloaded || !res.ok || typeof res.data !== "string") return;
    const probe = JSON.parse(res.data) as { discordOk?: boolean; error?: string };
    if (probe.discordOk === false && typeof probe.error === "string" && probe.error.includes("403")) {
      const blockedServer = String(
        phoenix.storage.get<string>("last_active_server") ?? resolvedManualServer() ?? "",
      ).trim();
      logStatic(
        "warn",
        "vpn",
        `Rota ${blockedServer || "ativa"} bloqueada (403/40333); trocando silenciosamente.`,
      );
      if (settings.mode !== "proton" || astPreparing || autoRouteRecoveryInProgress) {
        return;
      }
      autoRouteRecoveryInProgress = true;
      saveSelectedMode("auto");
      saveSelectedManualServer("");
      phoenix.storage.set("tunnel_desired_active", true);
      renderUserPanel();
      const recoverySettings = currentNativeSettingsPayload(true);
      recoverySettings.protonSelectionMode = "auto";
      recoverySettings.protonManualServer = "";
      recoverySettings.protonAutoPing = true;
      recoverySettings.protonSpeedTest = true;
      recoverySettings.preferCached = false;
      const rec = await callNativeAsync(
        "recover_blocked_route_start",
        "recover_blocked_route_poll",
        {
          settings: recoverySettings,
          excludeServers: blockedServer,
        },
        240000,
      );
      if (!unloaded) {
        renderUserPanel();
        if (!rec.ok && !rec.requiresRelaunch) {
          logStatic(
            "warn",
            "vpn",
            `Troca silenciosa de rota nao concluiu: ${rec.error ?? rec.message ?? "falha"}`,
          );
        }
      }
    }
  } catch {
    /* ignora falha transitoria do probe diagnostico */
  }
}

async function resumeLastTunnelIfNeeded(): Promise<void> {
  if (unloaded || startupResumeAttempted || authInProgress) return;
  startupResumeAttempted = true;
  if (!Boolean(phoenix.storage.get<boolean>("tunnel_desired_active"))) {
    return;
  }
  if (vpnActive) {
    renderUserPanel();
    return;
  }
  const loggedIn = await isProtonLoggedIn();
  if (unloaded || !loggedIn) return;
  await handleActivateAction(true, true);
}

async function openStartupSetupPopup(force = false): Promise<void> {
  if (unloaded || authInProgress) return;
  const lib = await ensureNativeLoaded();
  if (unloaded) return;
  if (lib === null) {
    if (!force && !startupRetryScheduled) {
      startupRetryScheduled = true;
      void phoenix.sleep(1500).then(() => {
        startupRetryScheduled = false;
        if (!unloaded && !startupPopupAttempted) {
          void openStartupSetupPopup(false);
        }
      });
    }
    return;
  }

  const dismissed = Boolean(phoenix.storage.get<boolean>("setup_popup_dismissed"));
  const loggedIn = await isProtonLoggedIn();
  if (unloaded) return;
  if (loggedIn && !force) {
    startupPopupAttempted = true;
    void resumeLastTunnelIfNeeded();
    return;
  }
  if (!force && startupPopupAttempted) return;
  if (
    !shouldShowStartupPopup({
      showStartupPopup: settings.showStartupPopup,
      setupDismissed: dismissed,
      configured: loggedIn,
      force,
    })
  ) {
    return;
  }
  startupPopupAttempted = true;
  await handleProtonLoginAction(true);
}

function resolvedUpdateChannel(): SunbirdUpdateChannel {
  const settingsChan: SunbirdUpdateChannel = settings.updateChannel === "beta" ? "beta" : "stable";
  const lastSettingsChan = phoenix.storage.get<string>("last_settings_update_channel");
  if (lastSettingsChan !== undefined && settingsChan !== lastSettingsChan) {
    phoenix.storage.set("last_settings_update_channel", settingsChan);
    phoenix.storage.set("selected_update_channel", settingsChan);
    return settingsChan;
  }
  const stored = phoenix.storage.get<string>("selected_update_channel");
  if (stored === "beta" || stored === "stable") return stored;
  return settingsChan;
}

function saveUpdateChannel(channel: SunbirdUpdateChannel): void {
  phoenix.storage.set("selected_update_channel", channel);
  phoenix.storage.set("last_settings_update_channel", settings.updateChannel === "beta" ? "beta" : "stable");
}

function activeUpdateRepository(): string {
  return resolveUpdateRepository(phoenix.storage.get<string>("update_repo_override"));
}

function setUpdateRepositoryOverride(repo: string | null): string {
  const clean = resolveUpdateRepository(repo);
  if (clean === TEST_UPDATE_REPOSITORY) {
    phoenix.storage.set("update_repo_override", TEST_UPDATE_REPOSITORY);
  } else {
    phoenix.storage.set("update_repo_override", OFFICIAL_UPDATE_REPOSITORY);
  }
  phoenix.storage.set("last_update_check_at", 0);
  return clean;
}

async function fetchTrustedUpdateText(url: string, repository: string): Promise<string> {
  const safeUrl = secureSunbirdUpdateUrl(url, repository);
  const resp = await phoenix.fetch(safeUrl, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json, text/plain;q=0.9, */*;q=0.8",
      "User-Agent": `GoLiveBypass-sunbird/${PLUGIN_VERSION}`,
    },
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} ao consultar ${safeUrl}`);
  }
  return resp.text();
}

async function checkForSunbirdUpdate(): Promise<SunbirdReleaseCandidate | null> {
  if (updateCheckPromise) return updateCheckPromise;
  updateCheckPromise = (async () => {
    const platKey = resolveSunbirdPlatformKey(phoenix.platform);
    if (!platKey) {
      throw new Error("Plataforma atual não suportada pelo updater automático.");
    }
    const channel = resolvedUpdateChannel();
    const repo = activeUpdateRepository();
    const apiUrl = buildGitHubReleasesApiUrl(repo);
    let candidate: SunbirdReleaseCandidate | null;
    try {
      const raw = await fetchTrustedUpdateText(apiUrl, repo);
      const parsed = JSON.parse(raw) as unknown;
      candidate = selectSunbirdReleaseFromApi(parsed, PLUGIN_VERSION, channel, platKey, repo);
    } catch (apiErr) {
      if (!isGitHubRateLimitError(apiErr)) {
        throw apiErr;
      }
      logStatic(
        "warn",
        "updater",
        `API do GitHub limitou requisições (${apiErr instanceof Error ? apiErr.message : String(apiErr)}); tentando fallback Atom.`,
      );
      const atomUrl = buildGitHubReleasesAtomUrl(repo);
      const atomRaw = await fetchTrustedUpdateText(atomUrl, repo);
      candidate = selectSunbirdReleaseFromAtom(atomRaw, PLUGIN_VERSION, channel, platKey, repo);
    }
    phoenix.storage.set("last_update_check_at", Date.now());
    phoenix.storage.set("last_update_check_channel", channel);
    phoenix.storage.set("last_update_check_repo", repo);
    return candidate;
  })();
  try {
    return await updateCheckPromise;
  } finally {
    updateCheckPromise = null;
  }
}

async function downloadAndApplySunbirdUpdate(candidate: SunbirdReleaseCandidate): Promise<string> {
  if (updateApplyInProgress) return "Atualização já está em andamento.";
  if (!phoenix.native) {
    return nativeUnavailableMessage();
  }
  const lib = await ensureNativeLoaded();
  if (lib === null) {
    return nativeUnavailableMessage();
  }
  updateApplyInProgress = true;
  try {
    const repo = candidate.repository;
    const jsShaRaw = await fetchTrustedUpdateText(candidate.jsShaUrl, repo);
    const jsSha256 = parseSha256File(jsShaRaw, PLUGIN_JS_ASSET);
    const nativeShaRaw = await fetchTrustedUpdateText(candidate.nativeShaUrl, repo);
    const nativeSha256 = parseSha256File(nativeShaRaw, candidate.nativeAssetName);
    const safeNativeUrl = secureSunbirdUpdateUrl(candidate.nativeUrl, repo);

    // Baixa e valida SHA-256 da nova biblioteca nativa no loader Sunbird antes de alterar o .js.
    await phoenix.native.load(safeNativeUrl, nativeSha256);

    const jsSource = await fetchTrustedUpdateText(candidate.jsUrl, repo);
    validateSunbirdBundleHeader(jsSource, candidate.version);

    const res = await callNativeAsync(
      "apply_plugin_update_start",
      "apply_plugin_update_poll",
      {
        jsSource,
        jsSha256,
        version: candidate.version,
        nativeUrl: safeNativeUrl,
        nativeSha256,
      },
      30000,
    );
    if (!res.ok) {
      const errMsg = `Falha ao aplicar atualização ${candidate.tag}: ${res.error ?? res.message ?? "erro"}`;
      logStatic("warn", "updater", errMsg);
      return errMsg;
    }
    phoenix.storage.set("last_update_installed_tag", candidate.tag);
    phoenix.storage.set("pending_update_restart_tag", candidate.tag);
    const doneMsg = `GoLiveBypass atualizado para ${candidate.tag}. Use 'Reload All Plugins' ou reinicie o Discord Phoenix.`;
    logStatic("info", "updater", doneMsg);
    return doneMsg;
  } finally {
    updateApplyInProgress = false;
  }
}

async function promptPostUpdateRestart(tag: string): Promise<string> {
  if (unloaded) return "";
  if (typeof phoenix.ui.choose === "function") {
    try {
      const choice = await phoenix.ui.choose({
        title: "Atualização pronta — GoLiveBypass by PDL",
        message:
          `A versão ${tag} foi baixada e verificada com SHA-256.\n\n` +
          "Deseja reiniciar o Discord Phoenix agora para aplicar ou continuar na versão atual e aplicar ao fechar/reiniciar?",
        options: ["Reiniciar agora", "Aplicar ao fechar"],
      });
      if (!unloaded && choice === 0) {
        relaunchForUpdatePending = true;
        phoenix.ui.toast(`Reiniciando Discord Phoenix para aplicar ${tag}...`);
        const r = await callNativeAsync("relaunch_phoenix_start", "relaunch_phoenix_poll", {}, 15000);
        if (!r.ok) {
          relaunchForUpdatePending = false;
          const errMsg = `Não foi possível reiniciar automaticamente: ${r.error ?? r.message ?? "erro"}`;
          logStatic("warn", "updater", errMsg);
          phoenix.ui.toast(errMsg);
          return errMsg;
        }
        return `Reiniciando Discord Phoenix para aplicar ${tag}...`;
      }
      const deferMsg = `Versão ${tag} preparada; será aplicada ao fechar o Discord ou reiniciar o PC.`;
      phoenix.ui.toast(deferMsg);
      return deferMsg;
    } catch {
      /* fallback silencioso caso modal seja fechado */
    }
  }
  const deferMsg = `GoLiveBypass ${tag} preparado; reinicie ou feche o Discord Phoenix para aplicar.`;
  phoenix.ui.toast(deferMsg);
  return deferMsg;
}

async function handleCheckUpdateAction(interactive = true, autoInstall = false): Promise<string> {
  const channel = resolvedUpdateChannel();
  const repo = activeUpdateRepository();
  try {
    if (interactive) {
      phoenix.ui.toast(`Verificando atualizações (${channel})...`);
    }
    const candidate = await checkForSunbirdUpdate();
    if (!candidate) {
      const upToDate = `GoLiveBypass já está atualizado (${PLUGIN_VERSION} · canal ${channel} · ${repo}).`;
      if (interactive) phoenix.ui.toast(upToDate);
      return upToDate;
    }
    if (autoInstall) {
      const applied = await downloadAndApplySunbirdUpdate(candidate);
      if (applied.startsWith("GoLiveBypass atualizado")) {
        if (interactive) return await promptPostUpdateRestart(candidate.tag);
        phoenix.ui.toast(applied);
      } else if (interactive) {
        phoenix.ui.toast(applied);
      }
      return applied;
    }
    if (interactive && typeof phoenix.ui.choose === "function") {
      try {
        const choice = await phoenix.ui.choose({
          title: "Atualização disponível — GoLiveBypass by PDL",
          message:
            `Nova versão: ${candidate.tag}\n` +
            `Versão atual: ${PLUGIN_VERSION}\n` +
            `Canal: ${channel === "beta" ? "Beta (testadores)" : "Estável"}\n\n` +
            "Deseja baixar, verificar SHA-256 e instalar agora?",
          options: ["Atualizar agora", "Depois"],
        });
        if (!unloaded && choice === 0) {
          phoenix.ui.toast(`Baixando e verificando ${candidate.tag}...`);
          const applied = await downloadAndApplySunbirdUpdate(candidate);
          if (applied.startsWith("GoLiveBypass atualizado")) {
            return await promptPostUpdateRestart(candidate.tag);
          }
          phoenix.ui.toast(applied);
          return applied;
        }
        return `Atualização ${candidate.tag} adiada.`;
      } catch {
        /* ignora se modal fechado */
      }
    }
    const availMsg = `Atualização disponível: ${candidate.tag} (use '/golive update install' ou clique em Verificar atualização).`;
    if (interactive) phoenix.ui.toast(availMsg);
    return availMsg;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const errMsg = `Erro ao verificar atualização: ${detail}`;
    logStatic("warn", "updater", errMsg);
    if (interactive) phoenix.ui.toast(errMsg);
    return errMsg;
  }
}

async function maybeAutoCheckUpdates(): Promise<void> {
  if (unloaded || autoUpdateCheckDone || !settings.autoCheckUpdates) return;
  autoUpdateCheckDone = true;
  if (phoenix.storage.get<string>("pending_update_restart_tag") === SUNBIRD_RELEASE_TAG) {
    phoenix.storage.set("pending_update_restart_tag", "");
  }
  const channel = resolvedUpdateChannel();
  const repo = activeUpdateRepository();
  const lastAt = Number(phoenix.storage.get<number>("last_update_check_at") ?? 0);
  const lastChan = phoenix.storage.get<string>("last_update_check_channel");
  const lastRepo = phoenix.storage.get<string>("last_update_check_repo");
  if (
    lastAt > 0 &&
    Date.now() - lastAt < UPDATE_CHECK_INTERVAL_MS &&
    lastChan === channel &&
    lastRepo === repo
  ) {
    return;
  }
  try {
    const candidate = await checkForSunbirdUpdate();
    if (!candidate || unloaded) return;
    const lastPrompted = phoenix.storage.get<string>("last_prompted_update_tag");
    const lastInstalled = phoenix.storage.get<string>("last_update_installed_tag");
    if (lastInstalled === candidate.tag || lastPrompted === candidate.tag) return;
    phoenix.storage.set("last_prompted_update_tag", candidate.tag);
    if (typeof phoenix.ui.choose === "function") {
      try {
        const choice = await phoenix.ui.choose({
          title: "Atualização disponível — GoLiveBypass by PDL",
          message:
            `Versão ${candidate.tag} disponível (atual: ${PLUGIN_VERSION}).\n` +
            `Canal: ${channel === "beta" ? "Beta" : "Estável"}\n\n` +
            "Deseja instalar agora com verificação SHA-256?",
          options: ["Atualizar agora", "Depois"],
        });
        if (!unloaded && choice === 0) {
          phoenix.ui.toast(`Baixando e verificando ${candidate.tag}...`);
          const applied = await downloadAndApplySunbirdUpdate(candidate);
          if (applied.startsWith("GoLiveBypass atualizado")) {
            await promptPostUpdateRestart(candidate.tag);
            return;
          }
          phoenix.ui.toast(applied);
          return;
        }
      } catch {
        /* modal fechado */
      }
    } else {
      phoenix.ui.toast(`GoLiveBypass: atualização ${candidate.tag} disponível (/golive update install).`);
    }
  } catch {
    /* verificacao automatica em segundo plano falha silenciosamente */
  }
}

function saveSelectedMode(mode: "auto" | "manual"): void {
  phoenix.storage.set("selected_mode", mode);
  phoenix.storage.set("last_settings_mode", settings.protonSelectionMode);
}

function saveSelectedManualServer(server: string): void {
  phoenix.storage.set("selected_manual_server", server);
  phoenix.storage.set("last_settings_manual_server", settings.protonManualServer.trim());
}

function resolvedSelectionMode(): "auto" | "manual" {
  const settingsMode = settings.protonSelectionMode === "manual" ? "manual" : "auto";
  const lastSettingsMode = phoenix.storage.get<string>("last_settings_mode");
  if (lastSettingsMode !== undefined && settingsMode !== lastSettingsMode) {
    phoenix.storage.set("last_settings_mode", settingsMode);
    phoenix.storage.set("selected_mode", settingsMode);
    return settingsMode;
  }
  const stored = phoenix.storage.get<string>("selected_mode");
  if (stored === "manual" || stored === "auto") return stored;
  return settingsMode;
}

function resolvedManualServer(): string {
  const settingsServer = settings.protonManualServer.trim();
  const lastSettingsServer = phoenix.storage.get<string>("last_settings_manual_server");
  if (lastSettingsServer !== undefined && settingsServer !== lastSettingsServer) {
    phoenix.storage.set("last_settings_manual_server", settingsServer);
    if (settingsServer) {
      phoenix.storage.set("selected_manual_server", settingsServer);
      return settingsServer;
    }
  }
  const stored = String(phoenix.storage.get<string>("selected_manual_server") ?? "").trim();
  return stored || settingsServer;
}

function currentNativeSettingsPayload(includeSecret = false): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    mode: settings.mode,
    customConfigPath: settings.customConfigPath.trim(),
    protonUsername: normalizeProtonUsername(resolvedProtonUsernameRaw()),
    protonSelectionMode: resolvedSelectionMode(),
    protonManualServer: resolvedManualServer(),
    protonCountry: settings.protonCountry.trim(),
    protonFreeOnly: settings.protonFreeOnly,
    protonAutoPing: settings.protonAutoPing,
    protonSpeedTest: settings.protonSpeedTest,
    protonAvoidFreeMexico: settings.protonAvoidFreeMexico,
  };
  const pass = resolvedProtonPassword();
  if (includeSecret && pass) {
    payload.protonPassword = pass;
  }
  return payload;
}

function resolveDefaultNativeAsset(): { url: string; sha256: string } | undefined {
  const raw =
    typeof phoenix.platform === "string"
      ? phoenix.platform
      : String(phoenix.platform?.os ?? "");
  const osNorm = raw.toLowerCase();
  if (osNorm.includes("win")) return DEFAULT_NATIVE_ASSETS.windows;
  if (osNorm.includes("linux")) return DEFAULT_NATIVE_ASSETS.linux;
  return undefined;
}

async function ensureNativeLoaded(): Promise<number | null> {
  if (nativeLibId !== null) return nativeLibId;
  if (nativeLoadPromise) return nativeLoadPromise;
  if (!phoenix.native) {
    lastNativeUnavailableReason = "Permissão 'Native code' não foi aceita no Sunbird (clique em Reload e aceite).";
    phoenix.log.warn("Permissão 'native' não aceita ou indisponível.");
    return null;
  }
  const fallback = resolveDefaultNativeAsset();
  const url = settings.nativeUrl.trim() || fallback?.url || "";
  const sha = (settings.nativeSha256.trim() || fallback?.sha256 || "").toLowerCase();
  if (!url || !/^[0-9a-f]{64}$/.test(sha)) {
    lastNativeUnavailableReason = `URL ou SHA-256 da biblioteca nativa inválidos (platform=${JSON.stringify(phoenix.platform)}).`;
    phoenix.log.warn(lastNativeUnavailableReason);
    return null;
  }
  const nativeApi = phoenix.native;
  nativeLoadPromise = (async () => {
    try {
      const id = await nativeApi.load(url, sha);
      if (unloaded) return null;
      nativeLibId = id;
      const initResp = callNative({ op: "init", settings: currentNativeSettingsPayload() });
      renderUserPanel();
      phoenix.log.info(`GoLiveBypass nativo carregado: ${JSON.stringify(initResp)}`);
      if (initResp.active) {
        void verifyActiveRouteDiscordRest();
      }
      return nativeLibId;
    } catch (err) {
      lastNativeUnavailableReason = `Falha ao carregar biblioteca nativa: ${err instanceof Error ? err.message : String(err)}`;
      phoenix.log.error(lastNativeUnavailableReason);
      return null;
    } finally {
      nativeLoadPromise = null;
    }
  })();
  return nativeLoadPromise;
}

function logStatic(level: "info" | "warn" | "error", category: string, message: string): void {
  if (level === "error") phoenix.log.error(message);
  else if (level === "warn") phoenix.log.warn(message);
  else phoenix.log.info(message);
  if (phoenix.native && nativeLibId !== null) {
    try {
      phoenix.native.call(
        nativeLibId,
        "golive_call",
        JSON.stringify({ op: "log_append", level, category, message }),
      );
    } catch {
      /* melhor esforco para persistencia de log */
    }
  }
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
  const respRec = resp as unknown as Record<string, unknown>;
  const lastSrv = typeof respRec.lastServer === "string" ? respRec.lastServer.trim() : "";
  const lastCc = typeof respRec.lastCountry === "string" ? extractCountryCode(respRec.lastCountry) : "";
  if (lastSrv) {
    phoenix.storage.set("last_active_server", lastSrv);
  }
  if (lastCc) {
    phoenix.storage.set("last_active_country", lastCc);
  }
  const serverHint =
    lastSrv ||
    (typeof respRec.server === "string"
      ? respRec.server
      : typeof resp.message === "string"
        ? resp.message
        : "");
  const match = serverHint.match(/\b([A-Z]{2}(?:-[A-Z0-9]+)?#\d+)\b/i);
  if (match && resp.active) {
    const code = extractCountryCode(match[1]);
    if (code) phoenix.storage.set("active_country", code);
  } else if (resp.active && lastCc) {
    phoenix.storage.set("active_country", lastCc);
  } else if (resp.active === false) {
    phoenix.storage.set("active_country", "");
  }
  return resp;
}

async function waitForGatewayResume(since: number, timeoutMs = 8000): Promise<boolean> {
  if (!phoenix.gateway.ready) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (unloaded || astCancelled) return false;
    if (gatewayReadyAt >= since) return true;
    await phoenix.sleep(50);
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
    const res = await callNativeAsync(
      "activate_start",
      "activate_poll",
      { settings: currentNativeSettingsPayload(true) },
      180000,
    );
    renderUserPanel();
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

async function enviarBugReport(
  tituloRaw: string,
  descricaoRaw: string,
  origem: "cli" | "gui" = "cli",
): Promise<string> {
  const validacao = validarCamposRelato(tituloRaw, descricaoRaw, origem);
  if (!validacao.ok) return validacao.erro;

  const rawUser = resolvedProtonUsernameRaw();
  const normalizedUser = normalizeProtonUsername(rawUser);
  const segredos = [resolvedProtonPassword(), rawUser, normalizedUser, BUG_API_TOKEN].filter(Boolean);
  const titulo = redigir(validacao.titulo, segredos);
  const descricao = redigir(validacao.descricao, segredos);
  const status = callNative({ op: "status" });
  logStatic(
    "info",
    "bug-report",
    `Coletando relato: state=${status.state ?? "?"} active=${Boolean(status.active)} mode=${resolvedSelectionMode()} server=${resolvedManualServer() || "auto"} freeOnly=${settings.protonFreeOnly} speedTest=${settings.protonSpeedTest} ast=${settings.automaticStreamTunnel}`,
  );
  const snap = callNative({ op: "logs_snapshot" });
  const rawLogs = typeof snap.logs === "string" ? snap.logs : "";
  const logLimpo = cortarCauda(redigir(rawLogs, segredos));
  if (
    segredosRemanescentes(logLimpo, segredos).length > 0 ||
    segredosRemanescentes(titulo, segredos).length > 0 ||
    segredosRemanescentes(descricao, segredos).length > 0
  ) {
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

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    Authorization: `Bearer ${BUG_API_TOKEN}`,
    "User-Agent": "GoLiveBypass-sunbird/0.1",
  };

  try {
    const st = await phoenix.fetch(BUG_STATUS_URL, { method: "GET", headers });
    if (st.ok) {
      const stJson = JSON.parse(st.text()) as { blocked?: boolean; retry_after?: number };
      if (stJson.blocked) {
        const waitSec = typeof stJson.retry_after === "number" ? stJson.retry_after : 60;
        return `Limite de relatos atingido no servidor; aguarde ${waitSec}s.`;
      }
    }
  } catch {
    /* segue para o envio principal */
  }

  let resp: { status: number; ok: boolean; text(): string };
  try {
    resp = await phoenix.fetch(BUG_API_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: titulo,
        description: descricao,
        log: logLimpo,
        meta: {
          client: "sunbird-phoenix",
          version: SUNBIRD_RELEASE_TAG,
          os: String(status.platform ?? (typeof phoenix.platform === "string" ? phoenix.platform : phoenix.platform?.os ?? "linux")),
          arch: String(status.arch ?? (typeof phoenix.platform === "object" ? phoenix.platform?.arch ?? "x86_64" : "x86_64")),
          state: String(status.state ?? "unknown"),
          mode: resolvedSelectionMode(),
          server: resolvedManualServer() || "auto",
          protonUser: normalizedUser ? "configurado" : "vazio",
        },
      }),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logStatic("error", "bug-report", `Falha de rede ao enviar relato: ${detail}`);
    return `Falha de rede ao enviar relato: ${detail}`;
  }
  if (!resp.ok) {
    let errDetail = "";
    try {
      const errJson = JSON.parse(resp.text()) as { error?: string };
      if (typeof errJson.error === "string" && errJson.error.trim()) {
        errDetail = `: ${errJson.error.trim()}`;
      }
    } catch {
      /* ignora corpo nao-JSON */
    }
    logStatic("warn", "bug-report", `Falha HTTP ${resp.status}${errDetail}`);
    return `Falha ao enviar relato (HTTP ${resp.status})${errDetail}.`;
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
    description: "Controla o túnel GoLiveBypass by PDL no Discord Phoenix",
    async execute(args: string) {
      const trimmed = args.trim();
      const parts = trimmed ? trimmed.split(/\s+/) : [];
      const [sub = "status", ...rest] = parts;
      if (sub === "setup") {
        await openStartupSetupPopup(true);
        return "Assistente de configuração aberto.";
      }
      if (sub === "report") {
        const lib = await ensureNativeLoaded();
        if (lib === null) {
          return nativeUnavailableMessage();
        }
        const rawReport = trimmed.replace(/^report(?:\s+|$)/i, "");
        const [titlePart, ...descParts] = rawReport.split("|");
        return await enviarBugReport(titlePart ?? "", descParts.join("|"), "cli");
      }
      if (sub === "login") return await handleProtonLoginAction(false);
      if (sub === "routes") return await handleProtonRoutesAction(false);
      if (sub === "on") return await handleActivateAction(false);
      if (sub === "off" || sub === "restore") return await handleDeactivateAction(sub === "restore", false);
      if (sub === "update") {
        const arg1 = (rest[0] ?? "check").toLowerCase();
        if (arg1 === "beta" || arg1 === "stable") {
          saveUpdateChannel(arg1);
          phoenix.storage.set("last_update_check_at", 0);
          return await handleCheckUpdateAction(false, false);
        }
        if (arg1 === "repo") {
          const arg2 = (rest[1] ?? "official").toLowerCase();
          const selected = setUpdateRepositoryOverride(
            arg2 === "test" || arg2 === TEST_UPDATE_REPOSITORY.toLowerCase()
              ? TEST_UPDATE_REPOSITORY
              : OFFICIAL_UPDATE_REPOSITORY,
          );
          return `Repositório de update definido para ${selected}.`;
        }
        if (arg1 === "install") {
          return await handleCheckUpdateAction(false, true);
        }
        return await handleCheckUpdateAction(true, false);
      }
      return await handleStatusAction(false);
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
    renderUserPanel();
    void phoenix.sleep(200).then(() => {
      void openStartupSetupPopup(false);
    });
    void phoenix.sleep(1000).then(() => {
      void maybeAutoCheckUpdates();
    });
  });
  if (typeof readyRemover === "function") removers.push(readyRemover);
}

renderUserPanel();
if (phoenix.native) {
  void phoenix.sleep(50).then(async () => {
    if (unloaded) return;
    const lib = await ensureNativeLoaded();
    if (!unloaded && lib !== null) {
      void openStartupSetupPopup(false);
    }
  });
}

void phoenix.sleep(1500).then(() => {
  void openStartupSetupPopup(false);
});

phoenix.onUnload(() => {
  unloaded = true;
  astCancelled = true;
  try {
    if (removeAccountButton) {
      removeAccountButton();
    }
  } catch {
    /* ignora falha ao remover botão */
  }
  removeAccountButton = null;
  if (vpnActive && nativeLibId !== null && !relaunchForUpdatePending) {
    const rawPlat =
      typeof phoenix.platform === "string" ? phoenix.platform : String(phoenix.platform?.os ?? "");
    const isWin = rawPlat.toLowerCase().includes("win");
    const keepActiveOnReopen = Boolean(phoenix.storage.get<boolean>("tunnel_desired_active"));
    if (isWin || !keepActiveOnReopen) {
      try {
        callNative({ op: "deactivate" });
      } catch {
        /* ignora falha no unload */
      }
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
