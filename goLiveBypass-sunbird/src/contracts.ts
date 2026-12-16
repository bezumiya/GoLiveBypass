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
