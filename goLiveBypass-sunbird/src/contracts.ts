export type VpnState =
  | "inactive"
  | "authorizing"
  | "preparing"
  | "starting"
  | "restart_pending"
  | "active"
  | "stopping"
  | "blocked_external"
  | "dependency_missing"
  | "recovery_required";

export interface NativeCallResponse {
  ok: boolean;
  schema: number;
  op?: string;
  state?: VpnState;
  platform?: string;
  arch?: string;
  pid?: number;
  discordPid?: number;
  exe?: string;
  owned?: boolean;
  active?: boolean;
  requiresRelaunch?: boolean;
  externalReason?: string | null;
  dependencies?: string[];
  logs?: string;
  data?: string;
  pending?: boolean;
  message?: string;
  error?: string;
}

export const GATEWAY_OP_STREAM_CREATE = 18;
export const GATEWAY_OP_STREAM_DELETE = 19;
export const GATEWAY_OP_STREAM_WATCH = 20;

export function normalizeProtonUsername(value: string): string {
  return value.trim().replace(/@(protonmail\.com|proton\.me|pm\.me)$/i, "");
}

export function parseNativeResponse(raw: string | undefined): NativeCallResponse {
  if (!raw) {
    return { ok: false, schema: 1, error: "empty_native_reply" };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<NativeCallResponse>;
    if (typeof parsed !== "object" || parsed === null || typeof parsed.ok !== "boolean") {
      return { ok: false, schema: 1, error: "invalid_native_json" };
    }
    return {
      schema: typeof parsed.schema === "number" ? parsed.schema : 1,
      ...parsed,
      ok: parsed.ok,
    };
  } catch {
    return { ok: false, schema: 1, error: "invalid_native_json" };
  }
}

export interface StreamTunnelGateInput {
  op: number;
  automaticStreamTunnel: boolean;
  vpnActive: boolean;
  astPreparing?: boolean;
  gatewayConfirmed?: boolean;
}

export function shouldHoldStreamFrame(input: StreamTunnelGateInput): boolean {
  if (!input.automaticStreamTunnel) return false;
  if (input.op !== GATEWAY_OP_STREAM_CREATE && input.op !== GATEWAY_OP_STREAM_WATCH) {
    return false;
  }
  if (input.astPreparing) return true;
  if (!input.vpnActive) return true;
  if (input.gatewayConfirmed === false) return true;
  return false;
}

export interface VpnConfigPresenceInput {
  mode: "proton" | "custom";
  protonUsername: string;
  protonPassword: string;
  customConfigPath: string;
}

export function hasConfiguredVpn(input: VpnConfigPresenceInput): boolean {
  if (input.mode === "custom") {
    return input.customConfigPath.trim().length > 0;
  }
  return normalizeProtonUsername(input.protonUsername).length > 0 && input.protonPassword.length > 0;
}

export interface StartupPopupInput {
  showStartupPopup: boolean;
  setupDismissed: boolean;
  configured: boolean;
  force?: boolean;
}

export function shouldShowStartupPopup(input: StartupPopupInput): boolean {
  if (input.force) return true;
  if (!input.showStartupPopup) return false;
  if (input.setupDismissed) return false;
  return !input.configured;
}

export interface ProtonRouteEntry {
  name: string;
  country: string;
  pingMs?: number;
  load?: number;
}

function asPositiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function asNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function tryParseJsonPayload(trimmed: string): unknown {
  try {
    return JSON.parse(trimmed);
  } catch {
    const braceIdx = trimmed.indexOf("{");
    const bracketIdx = trimmed.indexOf("[");
    const startIdx =
      braceIdx >= 0 && bracketIdx >= 0
        ? Math.min(braceIdx, bracketIdx)
        : Math.max(braceIdx, bracketIdx);
    if (startIdx >= 0) {
      try {
        return JSON.parse(trimmed.slice(startIdx));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function parseAndSortProtonRoutes(raw: string): ProtonRouteEntry[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  let items: unknown[] = [];
  const parsed = tryParseJsonPayload(trimmed);
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.routes)) items = obj.routes;
    else if (Array.isArray(obj.servers)) items = obj.servers;
  } else {
    return [];
  }

  const mapped: ProtonRouteEntry[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name =
      (typeof rec.name === "string" && rec.name.trim()) ||
      (typeof rec.server === "string" && rec.server.trim()) ||
      (typeof rec.Name === "string" && rec.Name.trim()) ||
      "";
    if (!name) continue;
    const country =
      (typeof rec.country === "string" && rec.country.trim()) ||
      (typeof rec.exitCountry === "string" && rec.exitCountry.trim()) ||
      (typeof rec.ExitCountry === "string" && rec.ExitCountry.trim()) ||
      "";
    const pingMs =
      asPositiveNumber(rec.pingMs) ??
      asPositiveNumber(rec.ping_ms) ??
      asPositiveNumber(rec.latencyMs);
    const load = asNonNegativeNumber(rec.load) ?? asNonNegativeNumber(rec.Load);
    mapped.push({ name, country, pingMs, load });
  }

  mapped.sort((a, b) => {
    const ap = a.pingMs ?? 1e9;
    const bp = b.pingMs ?? 1e9;
    if (ap !== bp) return ap - bp;
    const al = a.load ?? 1e9;
    const bl = b.load ?? 1e9;
    if (al !== bl) return al - bl;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  return mapped;
}

export function filterReachableProtonRoutes(routes: ProtonRouteEntry[]): {
  routes: ProtonRouteEntry[];
  pingFiltered: boolean;
} {
  const pinged = routes.filter(
    (r) => typeof r.pingMs === "number" && Number.isFinite(r.pingMs) && r.pingMs > 0 && r.pingMs < 999,
  );
  if (pinged.length > 0) {
    return { routes: pinged, pingFiltered: true };
  }
  return { routes, pingFiltered: false };
}

export function formatProtonRouteLabel(route: ProtonRouteEntry): string {
  const parts = [route.name];
  const meta: string[] = [];
  if (route.country) meta.push(route.country);
  if (route.pingMs !== undefined) meta.push(`${Math.round(route.pingMs)} ms`);
  if (route.load !== undefined) meta.push(`load ${Math.round(route.load)}%`);
  if (meta.length > 0) parts.push(`(${meta.join(" · ")})`);
  return parts.join(" ");
}

export function extractCountryCode(value: string): string {
  const trimmed = value.trim().toUpperCase();
  if (!trimmed) return "";
  const match = /^([A-Z]{2})(?:[-_#]|$)/.exec(trimmed);
  return match ? match[1] : "";
}

const COUNTRY_NAMES_PT: Readonly<Record<string, string>> = {
  BR: "Brasil",
  CA: "Canadá",
  CH: "Suíça",
  DE: "Alemanha",
  ES: "Espanha",
  FR: "França",
  GB: "Reino Unido",
  IT: "Itália",
  JP: "Japão",
  MX: "México",
  NL: "Países Baixos",
  NO: "Noruega",
  PL: "Polônia",
  PT: "Portugal",
  RO: "Romênia",
  SE: "Suécia",
  SG: "Singapura",
  UA: "Ucrânia",
  US: "Estados Unidos",
};

export interface CountryRouteGroup {
  country: string;
  label: string;
  routes: ProtonRouteEntry[];
}

export function groupRoutesByCountry(routes: ProtonRouteEntry[]): CountryRouteGroup[] {
  const buckets = new Map<string, ProtonRouteEntry[]>();
  for (const route of routes) {
    const code = extractCountryCode(route.country) || extractCountryCode(route.name) || "OUTROS";
    const list = buckets.get(code);
    if (list) list.push(route);
    else buckets.set(code, [route]);
  }
  const groups: CountryRouteGroup[] = [];
  for (const [country, list] of buckets.entries()) {
    const best = list[0];
    const stat =
      best?.pingMs !== undefined
        ? `${Math.round(best.pingMs)} ms`
        : best?.load !== undefined
          ? `load ${Math.round(best.load)}%`
          : "";
    const name = COUNTRY_NAMES_PT[country] ?? country;
    const details = [`${list.length} ${list.length === 1 ? "rota" : "rotas"}`, stat].filter(Boolean).join(" · ");
    groups.push({
      country,
      label: `${country} — ${name} (${details})`,
      routes: list,
    });
  }
  return groups;
}

export function buildCountryFlagSvg(countryCode: string): string {
  const cc = extractCountryCode(countryCode);
  // GPUI do Sunbird aplica tint monocromatico sobre icones de addAccountButton:
  // usar contorno e geometria negativa em <path> evita bloco cinza solido.
  const frame =
    '<path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />';
  let detail = "";
  switch (cc) {
    case "US":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M3 6h8.5v6H3z" />' +
        '<path d="M13 7.5h7.5M13 10.5h7.5M3.5 14h17M3.5 17h17" />';
      break;
    case "BR":
      detail =
        '<path d="M12 7L19 12l-7 5-7-5z" />' +
        '<path fill="#FFFFFF" stroke="none" d="M12 9.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 1 0 0-4.4z" />';
      break;
    case "NL":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h19v3.5h-19zM2.5 15h19v3.5h-19z" />';
      break;
    case "DE":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h19v4h-19z" />' +
        '<path d="M2.5 14.2h19" />';
      break;
    case "FR":
    case "RO":
    case "IT":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h6v13h-6zM15.5 5.5h6v13h-6z" />';
      break;
    case "MX":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h5.5v13H2.5zM16 5.5h5.5v13H16zM12 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 1 0 0-3.6z" />';
      break;
    case "JP":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 1 0 0-7.6z" />';
      break;
    case "CA":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h4v13h-4zM17.5 5.5h4v13h-4z" />' +
        '<path fill="#FFFFFF" stroke="none" d="M12 7.5l1.1 2.5 1.9-.4-.7 1.7 1.2.8-2.1.7.3 1.7h-3.4l.3-1.7-2.1-.7 1.2-.8-.7-1.7 1.9.4z" />';
      break;
    case "GB":
      detail =
        '<path d="M12 5.5v13M2.5 12h19M4 6.8l16 10.4M20 6.8L4 17.2" />';
      break;
    case "PL":
      detail = '<path fill="#FFFFFF" stroke="none" d="M2.5 12h19v6.5h-19z" />';
      break;
    case "UA":
      detail = '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h19v6.5h-19z" />';
      break;
    case "CH":
      return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round">' +
        '<path d="M5 5h14v14H5z" />' +
        '<path fill="#FFFFFF" stroke="none" d="M10.5 7.5h3v3h3v3h-3v3h-3v-3h-3v-3h3z" />' +
        "</svg>"
      );
    case "NO":
    case "SE":
      detail = '<path d="M8.5 5.5v13M2.5 12h19" />';
      break;
    case "SG":
      detail =
        '<path d="M2.5 12h19" />' +
        '<path fill="#FFFFFF" stroke="none" d="M8.5 7.2a2.1 2.1 0 1 0 0 3.6 1.6 1.6 0 1 1 0-3.6z" />';
      break;
    case "PT":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h6.5v13H2.5z" />' +
        '<path d="M9 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4z" />';
      break;
    case "ES":
      detail =
        '<path fill="#FFFFFF" stroke="none" d="M2.5 5.5h19v2.8h-19zM2.5 15.7h19v2.8h-19z" />' +
        '<path d="M7.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3z" />';
      break;
    default:
      return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2">' +
        '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />' +
        '<path d="m9 12 2 2 4-4" />' +
        "</svg>"
      );
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    frame +
    detail +
    "</svg>"
  );
}
