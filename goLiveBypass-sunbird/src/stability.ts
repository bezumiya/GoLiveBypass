export const STREAM_NATIVE_GRACE_MS = 30_000;

export interface StreamClaimState {
  claimSince: number;
  warned: boolean;
}

export interface StreamObservation {
  now: number;
  senderClaimed: boolean | null;
  visibleStreamCount: number | null;
  nativeStreamCount: number | null;
  voiceState: string | null;
  voiceHostname: string | null;
  selectedRegion: string | null;
}

export type StreamObservationStatus = "unknown" | "claimed-without-native" | "native-connected" | "idle";

export interface StreamObservationDecision {
  status: StreamObservationStatus;
  key: string;
}

export function normalizeStreamClaim(value: unknown): boolean | null {
  if (value === undefined) return null;
  return value !== null && value !== false;
}

export function evaluateStreamObservation(sample: StreamObservation): StreamObservationDecision {
  const key = [
    sample.senderClaimed,
    sample.visibleStreamCount,
    sample.nativeStreamCount,
    sample.voiceState,
    sample.voiceHostname,
    sample.selectedRegion,
  ]
    .map((value) => String(value ?? "null"))
    .join("|");

  if (sample.nativeStreamCount === null) return { status: "unknown", key };
  if (sample.nativeStreamCount > 0) return { status: "native-connected", key };
  if (sample.senderClaimed === true) return { status: "claimed-without-native", key };
  if (sample.senderClaimed === false && sample.visibleStreamCount === 0) return { status: "idle", key };
  return { status: "unknown", key };
}

export interface StreamClaimSample {
  now: number;
  senderClaimed: boolean | null;
  nativeStreamCount: number | null;
}

export interface StreamClaimDecision {
  state: StreamClaimState;
  status: "idle" | "unknown" | "warming" | "healthy" | "failed" | "failed-known";
  warn: boolean;
}

export function initialStreamClaimState(): StreamClaimState {
  return { claimSince: 0, warned: false };
}

export function evaluateStreamClaim(
  sample: StreamClaimSample,
  previous: StreamClaimState,
  graceMs = STREAM_NATIVE_GRACE_MS,
): StreamClaimDecision {
  if (sample.senderClaimed === false) {
    return { state: initialStreamClaimState(), status: "idle", warn: false };
  }
  if (sample.senderClaimed === null || sample.nativeStreamCount === null) {
    return { state: initialStreamClaimState(), status: "unknown", warn: false };
  }
  if (sample.nativeStreamCount > 0) {
    return { state: initialStreamClaimState(), status: "healthy", warn: false };
  }
  const claimSince = previous.claimSince > 0 ? previous.claimSince : sample.now;
  if (sample.now - claimSince < graceMs) {
    return {
      state: { claimSince, warned: previous.warned },
      status: "warming",
      warn: false,
    };
  }
  if (previous.warned) {
    return {
      state: { claimSince, warned: true },
      status: "failed-known",
      warn: false,
    };
  }
  return {
    state: { claimSince, warned: true },
    status: "failed",
    warn: true,
  };
}
