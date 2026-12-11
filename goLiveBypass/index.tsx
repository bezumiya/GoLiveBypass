/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sendBotMessage } from "@api/Commands";
import { definePluginSettings } from "@api/Settings";
// O Button saiu de @webpack/common no Vencord v1.15.14 (commit 2bf2440c, 25/10/2026) e no
// Equicord: importar de lá quebrava o `pnpm build` em qualquer checkout atual. O componente
// próprio (@components/Button) existe nos dois desde o fim de 2025, com as mesmas props
// que o plugin usa (onClick, disabled, children).
import { Button } from "@components/Button";
import { Card } from "@components/Card";
import { FormSwitch } from "@components/FormSwitch";
import { Paragraph } from "@components/Paragraph";
import { copyWithToast } from "@utils/discord";
import { Logger } from "@utils/Logger";
import { useAwaiter } from "@utils/react";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import type { RenderModalProps } from "@vencord/discord-types";
import { findStoreLazy } from "@webpack";
import * as WebpackCommon from "@webpack/common";
import { closeModal as closeDiscordModal, Constants, FluxDispatcher, MaskedLink, Modal, openModal, React, RestAPI, SearchableSelect, TextArea, TextInput, useEffect, UserStore, useState } from "@webpack/common";

import {
    formatProtonRoutePing,
    isProtonRouteSelectable,
    mergeProtonRouteCatalog,
    PROTON_APP_VERSION_UNSUPPORTED_MESSAGE,
    protonLoginPresentation,
    protonRouteLocation,
    protonRouteStateLabel,
    protonRouteTierLabel,
    recommendProtonRoute,
    shouldMeasureRouteCatalogOnFailure,
    sortProtonRouteCandidates,
    type ProtonRouteCandidate,
    type ProtonRouteCatalogEntry,
    type ProtonRouteProgressPhase,
} from "./proton-manual-selection";
import {
    evaluateStreamClaim,
    evaluateStreamObservation,
    initialStreamClaimState,
    normalizeStreamClaim,
    type StreamClaimState,
    type StreamObservation,
    type StreamObservationStatus,
} from "./stability";
import { StreamTunnelGateway, StreamTunnelSessions, StreamTunnelStops, type StreamGatewaySocket, type StreamTunnelStopStatus } from "./stream-tunnel";
import { formatVpnRouteSummary, protonUsernamesMatch, safeDiagnosticDetail, vpnRouteStateLabel, type VpnPlatform, type VpnRouteInfo, type VpnState } from "./vpn-types";

type PluginUpdateChannel = "stable" | "beta";

interface PluginUpdateStatus {
    current: string;
    channel: PluginUpdateChannel;
    enabled: boolean;
    pending: boolean;
    pendingVersion?: string;
    pendingChannel?: PluginUpdateChannel;
    lastCheckedAt: number | null;
    lastError: string | null;
}

interface PluginUpdateCheckResult {
    ok: boolean;
    current?: string;
    channel?: PluginUpdateChannel;
    latest?: string;
    available?: boolean;
    pending?: boolean;
    pendingChannel?: PluginUpdateChannel;
    error?: string;
}

interface PluginUpdateResult {
    ok: boolean;
    updated: boolean;
    current?: string;
    latest?: string;
    channel?: PluginUpdateChannel;
    pending?: boolean;
    pendingChannel?: PluginUpdateChannel;
    reloadRequired?: boolean;
    error?: string;
}

interface PluginUpdateNative {
    configurePluginUpdates?: (input: unknown) => Promise<{ enabled: boolean; channel: PluginUpdateChannel }>;
    getPluginUpdateStatus?: () => Promise<PluginUpdateStatus>;
    restartDiscord?: () => Promise<{ success: boolean; error?: string }>;
}

type PluginIpcExports = Omit<typeof import("./native"), "findLinuxNetnsLauncher">;
const Native = VencordNative?.pluginHelpers?.GoLiveBypass as unknown as (PluginNative<PluginIpcExports> & PluginUpdateNative) | undefined;

const logger = new Logger("GoLiveBypass");

type PluginToastKind = "message" | "success" | "failure" | "custom";
interface PluginToastOptions {
    position?: number;
    duration?: number;
    component?: React.ReactNode;
    /** Texto do toast quando o mod não aceita componente (API nova). */
    fallback?: string;
}
interface LegacyToastsApi {
    create(message: string, type: string, options?: object): unknown;
    show(toast: unknown): void;
}

// Vencord/Equicord trocaram a API de toast em 03/10/2026 (Vencord 0c3c962, "fix Toasts"). Antes:
// showToast(mensagem, tipo, opções) e Toasts.create/show, inclusive o toast "custom" com
// componente. Depois: só o showToast({ text, variant }) do Discord, sem componente. Chamado no
// formato antigo numa versão nova, o toast não aparecia (aviso de falha, de sucesso, de update).
// O plugin roda nas duas: usa Toasts quando o mod ainda o exporta e o formato novo quando não.
function showToast(text: string, kind: PluginToastKind = "message", options: PluginToastOptions = {}): void {
    const { fallback, ...legacyOptions } = options;
    try {
        const legacy = Reflect.get(WebpackCommon, "Toasts") as Partial<LegacyToastsApi> | undefined;
        if (legacy && typeof legacy.create === "function" && typeof legacy.show === "function") {
            legacy.show(legacy.create(text, kind, legacyOptions));
            return;
        }
        const showDiscordToast = Reflect.get(WebpackCommon, "showToast") as (data: {
            text: string;
            variant?: "default" | "success" | "critical";
            duration?: number;
        }) => void;
        showDiscordToast({
            text: kind === "custom" && fallback ? fallback : text,
            variant: kind === "success" ? "success" : kind === "failure" ? "critical" : "default",
            ...(typeof options.duration === "number" ? { duration: options.duration } : {}),
        });
    } catch (error) {
        logger.warn("não consegui mostrar o toast", error);
    }
}

interface RegionStore {
    getPreferredRegion(): string | null;
    getPreferredRegions(): string[] | null;
    shouldIncludePreferredRegion(): boolean;
}

interface VoiceRegion {
    id: string;
    name: string;
    optimal: boolean;
    deprecated: boolean;
    custom: boolean;
}

interface MediaEngineStore {
    supportsInApp(kind: string): boolean;
    supports(kind: string): boolean;
    isSupported(): boolean;
}

interface ApexExperiments {
    getServerAssignment(kind: string, unitId: string, name: string): unknown;
}

interface DiagnosticStore {
    [method: string]: unknown;
}

const RTCRegionStore: RegionStore = findStoreLazy("RTCRegionStore");
const MediaEngineStore: MediaEngineStore = findStoreLazy("MediaEngineStore");
const ApexExperimentStore: ApexExperiments & DiagnosticStore = findStoreLazy("ApexExperimentStore");
const ApplicationStreamingStore: DiagnosticStore = findStoreLazy("ApplicationStreamingStore");
const StreamRTCConnectionStore: DiagnosticStore = findStoreLazy("StreamRTCConnectionStore");
const RTCConnectionStore: DiagnosticStore = findStoreLazy("RTCConnectionStore");
const GatewayConnectionStore: { getSocket(): StreamGatewaySocket } = findStoreLazy("GatewayConnectionStore");

const VIDEO_GUARD = "2026-08-video-guard";

const PLUGIN_VERSION = "2.0.22-beta-5";
const PLUGIN_UPDATE_STATUS_POLL_INTERVAL_MS = 15_000;
const PLUGIN_UPDATE_STATUS_TIMEOUT_MS = 10_000;
const PLUGIN_UPDATE_CHECK_TIMEOUT_MS = 2 * 60_000 + 15_000;
const PLUGIN_UPDATE_INSTALL_TIMEOUT_MS = 3 * 60_000;
const CUSTOM_WIREGUARD_VALIDATION_TIMEOUT_MS = 30_000;
const PLUGIN_UPDATE_DEFER_MS = 6 * 60 * 60 * 1_000;

const AUTOMATIC = "";
const VOICE_KEYS: "voiceRegion"[] = ["voiceRegion"];
const STREAM_KEYS: "streamRegion"[] = ["streamRegion"];

let original: RegionStore | undefined;
let streamClaimTimer: ReturnType<typeof setInterval> | null = null;
let streamTunnelTimer: ReturnType<typeof setInterval> | null = null;
const streamTunnelSessions = new StreamTunnelSessions();
const streamTunnelGateway = new StreamTunnelGateway();
const streamTunnelStops = new StreamTunnelStops();
const streamTunnelToastTimes = new Map<string, number>();
let streamTunnelFeedbackRevision = 0;
// A revogação da permissão do AST já foi pedida para a opção desmarcada, ou não cabe, e o mesmo para o
// plugin desativado sem reiniciar o Discord. Valem true a cada início do plugin: a opção ou o plugin já
// desligado ao iniciar não revoga nada. Só a troca de ligado para desligado, que é ação do usuário, pede
// a revogação, uma vez para cada um dos dois, e assim tenta de novo uma revogação recusada antes.
let streamTunnelControlReleased = true;
let streamTunnelPluginReleased = true;
// Uma preparação que o processo principal descartou pode ter ligado o túnel, e ele guarda a retomada do
// gateway para a próxima live do AST. A live que sai sem passar por ele faz essa retomada antes.
let streamTunnelReconnectOwed = false;
// O aviso do reinício numa live, com a opção do AST marcada e a bridge sem ele, já apareceu neste início
// do plugin.
let streamTunnelRestartWarned = false;
let updateCheckTimer: ReturnType<typeof setTimeout> | null = null;
let lastNotifiedPendingVersion: string | null = null;
let lastNotifiedUpdateErrorKey: string | null = null;
let lastSuppressedUpdateErrorKey: string | null = null;
let streamClaimState: StreamClaimState = initialStreamClaimState();
let streamClaimStatus = "idle";
let streamClaimProbeFailed = false;
let lastStreamObservationKey: string | null = null;
let lastStreamObservation: {
    status: StreamObservationStatus;
    visibleStreamCount: number | null;
    nativeStreamCount: number | null;
} | null = null;
let lastSelectedStreamRegion: string | null = null;
let onboardingTimer: ReturnType<typeof setTimeout> | null = null;
let onboardingOpen = false;
let onboardingModalKey: string | null = null;
let onboardingModalToken = 0;
let pluginLifecycleGeneration = 0;
let pluginUpdateStatusFlight: Promise<PluginUpdateStatus> | null = null;
const pluginUpdateOverlayDismissers = new Set<() => void>();

function normalizedUpdateChannel(value: unknown): PluginUpdateChannel {
    return value === "beta" ? "beta" : "stable";
}

function pluginUpdateStatusMatchesPolicy(status: PluginUpdateStatus, policy: { enabled: boolean; channel: PluginUpdateChannel }): boolean {
    return status.enabled === policy.enabled && status.channel === policy.channel;
}

function pluginUpdateStatusMatchesRendererPolicy(status: PluginUpdateStatus): boolean {
    return pluginUpdateStatusMatchesPolicy(status, {
        enabled: settings.store.autoUpdate !== false,
        channel: normalizedUpdateChannel(settings.store.updateChannel),
    });
}

function withTimeout<T>(operation: () => Promise<T> | T, timeoutMs: number, timeoutMessage: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new Error(timeoutMessage));
        }, timeoutMs);
        const resolveOnce = (value: T) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const rejectOnce = (error: unknown) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(error);
        };
        Promise.resolve().then(operation).then(resolveOnce, rejectOnce);
    });
}

function readPluginUpdateStatus(): Promise<PluginUpdateStatus> | null {
    const getStatus = Native?.getPluginUpdateStatus;
    if (typeof getStatus !== "function") return null;
    if (pluginUpdateStatusFlight) return pluginUpdateStatusFlight;

    const flight = withTimeout(
        () => getStatus(),
        PLUGIN_UPDATE_STATUS_TIMEOUT_MS,
        "A consulta do estado do updater excedeu o tempo limite.",
    );
    pluginUpdateStatusFlight = flight;
    void flight.finally(() => {
        if (pluginUpdateStatusFlight === flight) pluginUpdateStatusFlight = null;
    }).catch(() => undefined);
    return flight;
}

function dismissPluginUpdateOverlays(): void {
    for (const dismiss of pluginUpdateOverlayDismissers) dismiss();
}

function dismissPluginUpdateToast(version: string): void {
    // Permite que o polling do painel mostre novamente a mesma versão quando o
    // adiamento expirar; enquanto isso, updateDeferredUntil faz a supressão.
    lastNotifiedPendingVersion = null;
    settings.store.updateDeferredVersion = version;
    settings.store.updateDeferredUntil = String(Date.now() + PLUGIN_UPDATE_DEFER_MS);
}

function reloadForPreparedPluginUpdate(): void {
    const restart = Native?.restartDiscord;
    if (typeof restart !== "function") {
        showToast("Reinicie o Discord manualmente para aplicar a atualização do GoLiveBypass.", "failure");
        return;
    }
    void restart().then(result => {
        if (result?.success === false) {
            showToast(`GoLiveBypass não conseguiu reiniciar o Discord: ${result.error || "veja o log"}`, "failure");
        }
    }).catch(error => {
        showToast(`GoLiveBypass não conseguiu reiniciar o Discord: ${error instanceof Error ? error.message : String(error)}`, "failure");
    });
}

function PluginUpdateToast({ currentVersion, availableVersion, channel, lifecycleGeneration }: { currentVersion: string; availableVersion: string; channel: PluginUpdateChannel; lifecycleGeneration: number }) {
    const [dismissed, setDismissed] = useState(false);
    const dismiss = React.useCallback(() => setDismissed(true), []);

    useEffect(() => {
        pluginUpdateOverlayDismissers.add(dismiss);
        return () => { pluginUpdateOverlayDismissers.delete(dismiss); };
    }, [dismiss]);

    if (dismissed || lifecycleGeneration !== pluginLifecycleGeneration) return null;

    return (
        <div
            role="status"
            aria-live="polite"
            onClick={event => event.stopPropagation()}
            style={{
                width: "min(360px, calc(100vw - 32px))",
                padding: "16px",
                borderRadius: "8px",
                background: "var(--background-floating)",
                border: "1px solid var(--background-modifier-accent)",
                boxShadow: "var(--elevation-high)",
            }}
        >
            <Paragraph><strong>Atualização do GoLiveBypass pronta</strong></Paragraph>
            <Paragraph>Atual: v{currentVersion} · disponível: v{availableVersion} · Canal: {channel}</Paragraph>
            <Paragraph>A versão disponível foi baixada, verificada e preparada. O Discord não será reiniciado sozinho.</Paragraph>
            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                <Button onClick={() => { dismiss(); dismissPluginUpdateToast(availableVersion); }}>Depois</Button>
                <Button onClick={() => { dismiss(); reloadForPreparedPluginUpdate(); }}>Recarregar Discord</Button>
            </div>
        </div>
    );
}

function PluginUpdateFailureToast({ currentVersion, channel, error, lifecycleGeneration }: { currentVersion: string; channel: PluginUpdateChannel; error: string; lifecycleGeneration: number }) {
    const [dismissed, setDismissed] = useState(false);
    const dismiss = React.useCallback(() => setDismissed(true), []);

    useEffect(() => {
        pluginUpdateOverlayDismissers.add(dismiss);
        return () => { pluginUpdateOverlayDismissers.delete(dismiss); };
    }, [dismiss]);

    if (dismissed || lifecycleGeneration !== pluginLifecycleGeneration) return null;

    return (
        <div
            role="status"
            aria-live="polite"
            onClick={event => event.stopPropagation()}
            style={{
                width: "min(360px, calc(100vw - 32px))",
                padding: "16px",
                borderRadius: "8px",
                background: "var(--background-floating)",
                border: "1px solid var(--status-danger)",
                boxShadow: "var(--elevation-high)",
            }}
        >
            <Paragraph><strong>Falha ao atualizar o GoLiveBypass</strong></Paragraph>
            <Paragraph>Atual: v{currentVersion} · Canal: {channel}</Paragraph>
            <Paragraph>{error.slice(0, 240)}</Paragraph>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <Button onClick={dismiss}>Depois</Button>
            </div>
        </div>
    );
}

interface PluginUpdateErrorContext {
    key: string;
    currentVersion: string;
    channel: PluginUpdateChannel;
    detail: string;
}

function pluginUpdateErrorContext(current: unknown, channel: unknown, error: unknown): PluginUpdateErrorContext | null {
    if (typeof error !== "string" || !error.trim()) return null;
    const currentVersion = typeof current === "string" && current ? current : PLUGIN_VERSION;
    const normalizedChannel = normalizedUpdateChannel(channel);
    const detail = error.trim().slice(0, 240);
    return { key: `${normalizedChannel}:${currentVersion}:${detail}`, currentVersion, channel: normalizedChannel, detail };
}

function suppressPluginUpdateFailure(current: unknown, channel: unknown, error: unknown): void {
    const context = pluginUpdateErrorContext(current, channel, error);
    if (context) lastSuppressedUpdateErrorKey = context.key;
}

function notifyPluginUpdateFailure(current: unknown, channel: unknown, error: unknown): void {
    const context = pluginUpdateErrorContext(current, channel, error);
    if (!context) return;
    if (context.key === lastSuppressedUpdateErrorKey) {
        lastSuppressedUpdateErrorKey = null;
        return;
    }
    lastSuppressedUpdateErrorKey = null;
    if (context.key === lastNotifiedUpdateErrorKey) return;
    lastNotifiedUpdateErrorKey = context.key;
    showToast("Atualização do GoLiveBypass", "custom", {
        position: 1 /* Discord ToastPosition.BOTTOM */,
        duration: 15_000,
        component: <PluginUpdateFailureToast currentVersion={context.currentVersion} channel={context.channel} error={context.detail} lifecycleGeneration={pluginLifecycleGeneration} />,
        fallback: "A atualização do GoLiveBypass falhou. Abra o painel do plugin para ver o motivo e tentar de novo.",
    });
}

function notifyPendingPluginUpdate(current: unknown, version: unknown, channel: unknown): void {
    if (typeof version !== "string" || !version || version === lastNotifiedPendingVersion) return;
    const currentVersion = typeof current === "string" && current ? current : PLUGIN_VERSION;
    const normalizedChannel = normalizedUpdateChannel(channel);
    const deferredVersion = settings.store.updateDeferredVersion;
    const deferredUntil = Number(settings.store.updateDeferredUntil);
    if (deferredVersion === version && Number.isFinite(deferredUntil) && deferredUntil > Date.now()) return;
    lastNotifiedPendingVersion = version;
    showToast("Atualização do GoLiveBypass", "custom", {
        position: 1 /* Discord ToastPosition.BOTTOM */,
        duration: 15_000,
        component: <PluginUpdateToast currentVersion={currentVersion} availableVersion={version} channel={normalizedChannel} lifecycleGeneration={pluginLifecycleGeneration} />,
        fallback: `GoLiveBypass ${version} disponível. Atualize pelo painel do plugin.`,
    });
}

/**
 * A janela lê o plugin do disco a cada carregamento, e o processo principal só ao abrir o Discord. A
 * atualização aplicada na abertura do Discord troca o plugin no disco com o processo principal já
 * carregado: a janela recarregada depois disso, sem reiniciar o Discord, roda o build novo sobre a
 * bridge anterior, sem as funções novas dela. O AST, por exemplo, desliga sem aviso. Os dois lados
 * comparam o BUILD_TIMESTAMP, igual em todos os arquivos de um mesmo build do Vencord e do Equicord. A
 * bridge sem getBridgeBuild é de uma versão anterior a esta. Null quando não há como saber.
 */
function pluginBridgeOutdated(): Promise<boolean | null> {
    const native = Native;
    if (!native) return Promise.resolve(null);
    if (typeof native.getBridgeBuild !== "function") return Promise.resolve(true);
    return withTimeout(
        () => native.getBridgeBuild(),
        PLUGIN_UPDATE_STATUS_TIMEOUT_MS,
        "A consulta do build do processo principal excedeu o tempo limite.",
    ).then(build => build !== BUILD_TIMESTAMP, () => null);
}

/**
 * O aviso do reinício, null sem ele. A bridge anterior pode já ter o AST, e no modo Proton sem a conta a
 * live sai sem o AST de qualquer jeito: o aviso só fala do AST quando é a bridge que o deixa desligado.
 */
function pluginRestartState(): Promise<{ astOff: boolean } | null> {
    return pluginBridgeOutdated().then(outdated => {
        if (!outdated) return null;
        if (!streamTunnelWanted() || streamTunnelActive()) return { astOff: false };
        return Promise.resolve(protonAccountCheck()).then(account => ({ astOff: account !== false }));
    });
}

// Uma vez por início do plugin: a bridge só muda com o Discord reiniciado, que recarrega a janela também.
function notifyOutdatedPluginBridge(lifecycleGeneration: number): void {
    void pluginRestartState().then(state => {
        if (!state || lifecycleGeneration !== pluginLifecycleGeneration) return;
        record(`plugin.bridge | janela v${PLUGIN_VERSION} sobre o processo principal de outro build; pedindo o reinício do Discord`);
        showToast("Atualização do GoLiveBypass", "custom", {
            position: 1 /* Discord ToastPosition.BOTTOM */,
            duration: 15_000,
            component: <PluginRestartToast lifecycleGeneration={lifecycleGeneration} astOff={state.astOff} />,
            fallback: `GoLiveBypass: para concluir a atualização, reinicie o Discord pelo botão Reiniciar Discord no painel do plugin.${state.astOff ? " Até lá, o AST fica desligado." : ""}`,
        });
    }).catch(error => {
        if (lifecycleGeneration === pluginLifecycleGeneration) recordRendererError("Falha ao conferir o build do processo principal", error);
    });
}

function schedulePluginUpdateStatusObservation(lifecycleGeneration: number): void {
    if (updateCheckTimer !== null) clearTimeout(updateCheckTimer);
    let bridgeChecked = false;

    const observe = () => {
        updateCheckTimer = null;
        if (lifecycleGeneration !== pluginLifecycleGeneration) return;
        if (!bridgeChecked) {
            bridgeChecked = true;
            notifyOutdatedPluginBridge(lifecycleGeneration);
        }
        const scheduleNext = () => {
            if (lifecycleGeneration !== pluginLifecycleGeneration) return;
            updateCheckTimer = setTimeout(observe, PLUGIN_UPDATE_STATUS_POLL_INTERVAL_MS);
        };
        const statusRequest = readPluginUpdateStatus();
        if (!statusRequest) {
            scheduleNext();
            return;
        }
        statusRequest.then(status => {
            if (lifecycleGeneration !== pluginLifecycleGeneration) return;
            if (!pluginUpdateStatusMatchesRendererPolicy(status)) return;
            if (status.lastError) notifyPluginUpdateFailure(status.current, status.channel, status.lastError);
            else {
                lastNotifiedUpdateErrorKey = null;
                lastSuppressedUpdateErrorKey = null;
            }
            if (status.pending) notifyPendingPluginUpdate(status.current, status.pendingVersion, status.pendingChannel || status.channel);
        }).catch(error => {
            if (lifecycleGeneration === pluginLifecycleGeneration) recordRendererError("Falha ao consultar atualização pendente do plugin", error);
        }).finally(scheduleNext);
    };

    updateCheckTimer = setTimeout(observe, 8_000);
}

interface RegionSelectProps {
    value: string;
    placeholder: string;
    automaticLabel: string;
    onChange(region: string): void;
}

function RegionSelect({ value, placeholder, automaticLabel, onChange }: RegionSelectProps) {
    const [regions, error, pending] = useAwaiter(
        async () => {
            const { body } = await RestAPI.get({ url: Constants.Endpoints.REGIONS() });
            return (body as VoiceRegion[]).filter(region => !region.deprecated && !region.custom);
        },
        { fallbackValue: [] as VoiceRegion[] }
    );

    if (pending) return <Paragraph>Loading the region list.</Paragraph>;
    if (error) return <Paragraph>Discord did not hand over the region list. Log in and reopen settings to try again.</Paragraph>;

    const options = [
        { label: automaticLabel, value: AUTOMATIC },
        ...regions.map(region => ({ label: region.optimal ? `${region.name}, optimal for you` : region.name, value: region.id }))
    ];

    return (
        <SearchableSelect
            placeholder={placeholder}
            maxVisibleItems={8}
            options={options}
            value={options.find(option => option.value === value)?.value}
            onChange={onChange}
            closeOnSelect
        />
    );
}

function VoiceRegionPicker() {
    const { voiceRegion } = settings.use(VOICE_KEYS);

    return (
        <RegionSelect
            value={voiceRegion}
            placeholder="Pick the region your calls should connect through"
            automaticLabel="Automatic, whatever Discord picks"
            onChange={region => settings.store.voiceRegion = region}
        />
    );
}

function StreamRegionPicker() {
    const { streamRegion } = settings.use(STREAM_KEYS);

    return (
        <RegionSelect
            value={streamRegion}
            placeholder="Pick the region your screen share should go through"
            automaticLabel="Same region as your call"
            onChange={region => settings.store.streamRegion = region}
        />
    );
}

interface ProtonSessionCheck {
    valid: boolean;
    username?: string;
    expiresIn?: string;
    code?: "INVALID_SESSION" | "NETWORK_ERROR" | "TIMEOUT" | "MISSING_EXECUTABLE" | "SESSION_PERSISTENCE" | "APP_VERSION_UNSUPPORTED" | "UNKNOWN";
    error?: string;
}

interface PluginOptimizationStatus {
    active: boolean;
    requestId: string | null;
    phase: "ping" | "preparing" | "testing" | "finalizing" | "completed" | "failed" | "cancelled" | null;
    total: number;
    tested: number;
    succeeded: number;
    server?: string;
    pingMs?: number;
    downloadMbps?: number;
    uploadMbps?: number;
    error?: string;
    updatedAt: number | null;
}

function protonSessionStatusTitle(code: ProtonSessionCheck["code"]): string {
    switch (code) {
        case "NETWORK_ERROR":
        case "TIMEOUT":
            return "Rede indisponível para verificar a sessão";
        case "MISSING_EXECUTABLE":
            return "Componente ProtonVPN ausente";
        case "SESSION_PERSISTENCE":
            return "Armazenamento da sessão indisponível";
        case "INVALID_SESSION":
            return "Sessão precisa ser renovada";
        // A sessão continua guardada; a mensagem de atualização já é o status inteiro.
        case "APP_VERSION_UNSUPPORTED":
            return PROTON_APP_VERSION_UNSUPPORTED_MESSAGE;
        default:
            return "Não foi possível verificar a sessão";
    }
}

/** Complemento do título: o detalhe da verificação, salvo quando o título já diz tudo. */
function protonSessionStatusDetail(session: ProtonSessionCheck): string {
    return session.error && session.code !== "APP_VERSION_UNSUPPORTED" ? ` · ${session.error}` : "";
}

/**
 * Sem senha não há o que tentar. O motivo pelo qual a sessão guardada não serve
 * entra na mensagem, sem chamá-la de expirada: pode ser armazenamento local, rede
 * ou helper. A versão recusada pela Proton não se resolve com senha.
 */
function protonMissingPasswordMessage(session: ProtonSessionCheck | null): string {
    if (session && !session.valid && session.code === "APP_VERSION_UNSUPPORTED") return PROTON_APP_VERSION_UNSUPPORTED_MESSAGE;
    const detail = session && !session.valid && session.code && session.code !== "INVALID_SESSION"
        ? (session.error || protonSessionStatusTitle(session.code))
        : null;
    return detail
        ? `${detail} Informe a senha para entrar novamente.`
        : "Informe a senha para iniciar uma nova sessão ou renovar a sessão atual.";
}

type OnboardingPage = "account" | "route" | "ready";

const onboardingBoxStyle = {
    background: "var(--background-secondary-alt)",
    border: "1px solid var(--background-modifier-accent)",
    borderRadius: "8px",
    padding: "16px",
};

interface PluginRouteDiscoverySnapshot {
    active: boolean;
    requestId: string | null;
    measurementId: string | null;
    phase: ProtonRouteProgressPhase | null;
    routes: ProtonRouteCatalogEntry[];
    error?: string;
    updatedAt: number | null;
    contextMatches?: boolean;
}

interface PluginRouteDiscoveryResult {
    success: boolean;
    measurementId?: string;
    routes?: ProtonRouteCatalogEntry[];
    error?: string;
    cancelled?: boolean;
}

interface PluginRouteSelectionResult {
    success: boolean;
    server?: string;
    error?: string;
    cancelled?: boolean;
}

interface ProtonRouteDiscoveryState {
    active: boolean;
    phase: ProtonRouteProgressPhase | null;
    error: string | null;
}

interface ProtonRouteOptimizationView {
    active: boolean;
    label: string;
    error?: string | null;
    progress?: PluginOptimizationStatus | null;
}

interface ProtonRouteSelectionProps {
    routes: readonly ProtonRouteCandidate[];
    recommendedServer?: string;
    discovery: ProtonRouteDiscoveryState;
    optimization: ProtonRouteOptimizationView;
    applyingServer: string | null;
    selectionError?: string | null;
    /** Sessão inválida: a lista não consulta o catálogo e orienta a recuperação. */
    lockedReason?: string | null;
    emptyMessage: string;
    /** Rota do perfil ativo (sobrevive ao catálogo): o túnel já pode estar valendo sem lista carregada. */
    activeRoute?: VpnRouteInfo | null;
    /** `true` quando o túnel está ativo agora; `false` mostra a rota como preparada. */
    routeActive?: boolean;
    onOptimize(): void;
    onDiscover(): void;
    onSelect(server: string): void;
    onCancelSelection(): void;
}

const PROTON_ROUTE_DISCOVERY_POLL_INTERVAL_MS = 750;

const protonRouteListStyle = {
    listStyle: "none",
    margin: 0,
    padding: 0,
    maxHeight: "min(32vh, 240px)",
    overflowY: "auto" as const,
    border: "1px solid var(--background-modifier-accent)",
    borderRadius: "8px",
};

const protonRouteRowStyle = {
    display: "flex",
    flexDirection: "column" as const,
    gap: "4px",
    padding: "10px 12px",
    borderBottom: "1px solid var(--background-modifier-accent)",
};

const protonRouteRowTopStyle = {
    display: "flex",
    justifyContent: "space-between",
    gap: "8px",
    flexWrap: "wrap" as const,
    alignItems: "baseline",
};

const protonRouteMetaStyle = { color: "var(--text-muted)", fontSize: "12px" };

const protonRouteBadgeStyle = {
    marginLeft: "8px",
    padding: "2px 6px",
    borderRadius: "4px",
    background: "var(--brand-experiment-560)",
    color: "var(--white-500)",
    fontSize: "11px",
    fontWeight: 600,
};

/**
 * Sessão de descoberta compartilhada pelo assistente e pelo painel. O renderer
 * nunca fala com o helper: inicia a descoberta, observa o snapshot nativo (que
 * sobrevive a remount) e aplica a rota escolhida somente com o identificador da
 * medição e o nome exato do servidor.
 */
function useProtonRouteSelection({ active, account, country, freeOnly, autoPing }: {
    active: boolean;
    account: string;
    country: string;
    freeOnly: boolean;
    autoPing: boolean;
}) {
    const [candidates, setCandidates] = useState<Map<string, ProtonRouteCandidate>>(() => new Map());
    const [discovery, setDiscovery] = useState<ProtonRouteDiscoveryState>({ active: false, phase: null, error: null });
    const [applyingServer, setApplyingServer] = useState<string | null>(null);
    const [selectionError, setSelectionError] = useState<string | null>(null);
    const [appliedServer, setAppliedServer] = useState<string | null>(null);
    const [revision, setRevision] = useState(0);
    const measurementIdRef = React.useRef<string | null>(null);
    const requestRef = React.useRef<string | null>(null);
    const statusSignatureRef = React.useRef("");
    const applyingRef = React.useRef(false);
    const mountedRef = React.useRef(true);
    // A conta e os filtros fazem parte da chave: trocar qualquer um deles
    // invalida a medição anterior em vez de aplicar uma rota de outro contexto.
    const filtersKey = `${account}|${country}|${freeOnly ? "free" : "all"}|${autoPing ? "ping" : "noping"}`;
    const filtersKeyRef = React.useRef(filtersKey);

    React.useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    const applySnapshot = React.useCallback((snapshot: PluginRouteDiscoverySnapshot | null) => {
        if (!snapshot) return;
        const compatible = snapshot.contextMatches !== false;
        const incomingMeasurementId = compatible ? snapshot.measurementId ?? null : null;
        const routes = incomingMeasurementId && Array.isArray(snapshot.routes) ? snapshot.routes : [];
        const measurementChanged = incomingMeasurementId !== measurementIdRef.current;
        const signature = `${incomingMeasurementId ?? ""}|${snapshot.active === true}|${snapshot.phase ?? ""}|${snapshot.error ?? ""}|${snapshot.updatedAt ?? 0}|${routes.length}`;
        measurementIdRef.current = incomingMeasurementId;
        if (signature === statusSignatureRef.current) return;
        statusSignatureRef.current = signature;
        setCandidates(current => mergeProtonRouteCatalog(measurementChanged ? new Map() : current, routes));
        if (measurementChanged) setAppliedServer(null);
        setDiscovery({
            active: compatible && snapshot.active === true,
            phase: compatible ? snapshot.phase ?? null : null,
            error: compatible && snapshot.error ? safeDiagnosticDetail(snapshot.error, 240) : null,
        });
    }, []);

    const readSnapshot = React.useCallback(async (): Promise<PluginRouteDiscoverySnapshot | null> => {
        const read = Native?.getProtonRouteDiscoveryStatus;
        if (typeof read !== "function") return null;
        try {
            const snapshot = await read({ username: account, country, freeOnly, autoPing }) as PluginRouteDiscoverySnapshot;
            if (!mountedRef.current || filtersKeyRef.current !== filtersKey) return null;
            return snapshot;
        } catch (error) {
            recordRendererError("Falha ao consultar a descoberta de rotas Proton", error);
            return null;
        }
    }, [account, country, freeOnly, autoPing, filtersKey]);

    React.useEffect(() => {
        const previousRequestId = requestRef.current;
        requestRef.current = null;
        // O catálogo pertence ao contexto (conta|país|freeOnly|autoPing): só uma
        // mudança real dele invalida as rotas medidas. `active=false` (sessão
        // inválida ou verificação temporariamente indisponível) derruba apenas a
        // requisição em voo — esconder a lista foi o relato "sumiu a seleção
        // manual": o usuário fica sem nenhuma saída visual.
        const contextChanged = filtersKeyRef.current !== filtersKey;
        filtersKeyRef.current = filtersKey;
        if (contextChanged) {
            measurementIdRef.current = null;
            statusSignatureRef.current = "";
            setCandidates(new Map());
            setAppliedServer(null);
        }
        setSelectionError(null);
        if (previousRequestId && typeof Native?.cancelProtonRouteDiscovery === "function") {
            void Promise.resolve(Native.cancelProtonRouteDiscovery(previousRequestId))
                .catch(error => recordRendererError("Falha ao cancelar a descoberta anterior de rotas Proton", error));
        }
        if (!active || !Native || typeof Native.discoverProtonRoutes !== "function") {
            setDiscovery({ active: false, phase: null, error: null });
            return;
        }

        let disposed = false;
        let timer: ReturnType<typeof setInterval> | null = null;
        const stopTimer = () => {
            if (timer === null) return;
            clearInterval(timer);
            timer = null;
        };
        const poll = async () => {
            const snapshot = await readSnapshot();
            if (disposed || !snapshot) return;
            // Evento de outra geração: descarta sem tocar na lista atual.
            if (snapshot.requestId && requestRef.current && snapshot.requestId !== requestRef.current) return;
            applySnapshot(snapshot);
            if (!snapshot.active) stopTimer();
        };

        const start = async () => {
            const snapshot = await readSnapshot();
            if (disposed) return;
            if (snapshot?.active && snapshot.contextMatches !== false) {
                // Remount com descoberta em andamento: adota a sessão nativa em
                // vez de abrir uma segunda e perder o progresso já recebido.
                applySnapshot(snapshot);
                requestRef.current = snapshot.requestId ?? null;
                timer = setInterval(() => void poll(), PROTON_ROUTE_DISCOVERY_POLL_INTERVAL_MS);
                return;
            }
            if (snapshot) applySnapshot(snapshot);
            if (snapshot?.active && snapshot.contextMatches === false && typeof Native.cancelProtonRouteDiscovery === "function") {
                await Native.cancelProtonRouteDiscovery(snapshot.requestId ?? undefined);
                if (disposed) return;
            }
            const requestId = `plugin-route-catalog-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            requestRef.current = requestId;
            setDiscovery({ active: true, phase: "catalog", error: null });
            timer = setInterval(() => void poll(), PROTON_ROUTE_DISCOVERY_POLL_INTERVAL_MS);
            let keepPolling = false;
            try {
                const result = await Native.discoverProtonRoutes({ requestId, country, freeOnly, autoPing }) as PluginRouteDiscoveryResult;
                if (disposed) return;
                const failed = result?.success !== true;
                const completed = {
                    active: false,
                    phase: result?.cancelled ? "cancelled" as const : failed ? "failed" as const : "completed" as const,
                    error: failed ? safeDiagnosticDetail(result?.error || "Não foi possível listar as rotas Proton.", 240) : null,
                };
                if (result?.measurementId) {
                    const current = await readSnapshot();
                    if (disposed) return;
                    // O resultado pode chegar antes do primeiro polling: usa a
                    // mesma troca de geração. Se outro componente já substituiu
                    // a operação, o snapshot atual prevalece sobre o retorno.
                    applySnapshot(current ?? {
                        ...completed,
                        error: completed.error ?? undefined,
                        requestId,
                        measurementId: result.measurementId,
                        routes: Array.isArray(result.routes) ? result.routes : [],
                        updatedAt: Date.now(),
                        contextMatches: true,
                    });
                    if (current?.active && current.contextMatches !== false) {
                        requestRef.current = current.requestId;
                        keepPolling = true;
                    }
                } else setDiscovery(completed);
            } catch (error) {
                if (!disposed) {
                    setDiscovery({ active: false, phase: "failed", error: safeDiagnosticDetail(error || "Não foi possível listar as rotas Proton.", 240) });
                }
            } finally {
                if (!keepPolling) stopTimer();
            }
        };

        void start().catch(error => {
            if (!disposed) setDiscovery({ active: false, phase: "failed", error: safeDiagnosticDetail(error, 240) });
        });
        return () => {
            disposed = true;
            stopTimer();
        };
    }, [active, filtersKey, revision, applySnapshot, readSnapshot]);

    const restart = React.useCallback(() => setRevision(value => value + 1), []);

    const refresh = React.useCallback(async () => {
        applySnapshot(await readSnapshot());
    }, [applySnapshot, readSnapshot]);

    const select = React.useCallback((server: string) => {
        const native = Native;
        const measurementId = measurementIdRef.current;
        if (!native || typeof native.selectProtonRoute !== "function") {
            setSelectionError("A ponte nativa do plugin não oferece seleção manual de rota. Atualize ou reinstale o plugin.");
            return;
        }
        if (!measurementId) {
            setSelectionError("A medição de rotas ainda não está disponível. Busque as rotas novamente.");
            return;
        }
        if (applyingRef.current) return;
        applyingRef.current = true;
        setSelectionError(null);
        setApplyingServer(server);
        void Promise.resolve(native.selectProtonRoute({ measurementId, server })).then(result => {
            const answer = result as PluginRouteSelectionResult;
            if (!mountedRef.current) return;
            if (answer?.success === true) {
                setAppliedServer(answer.server || server);
                return;
            }
            setSelectionError(safeDiagnosticDetail(answer?.error || "Não foi possível aplicar essa rota Proton. Escolha outra rota ou execute a otimização automática.", 240));
        }).catch(error => {
            if (mountedRef.current) setSelectionError(safeDiagnosticDetail(error, 240));
        }).finally(() => {
            applyingRef.current = false;
            if (mountedRef.current) setApplyingServer(null);
        });
    }, []);

    const cancelSelection = React.useCallback(() => {
        const cancel = Native?.cancelProtonRouteSelection;
        if (typeof cancel !== "function") return;
        void Promise.resolve(cancel()).catch(error => recordRendererError("Falha ao cancelar a aplicação da rota Proton", error));
    }, []);

    const routes = React.useMemo(() => [...candidates.values()], [candidates]);
    const recommendedServer = React.useMemo(() => recommendProtonRoute(candidates.values()), [candidates]);
    // Saída para a falha da otimização automática: sem rota já medida e
    // selecionável, o catálogo é medido de novo para a lista manual aparecer
    // ordenada por ping. Com rota utilizável na lista, nada é refeito.
    const measureCatalogIfEmpty = React.useCallback(() => {
        if (!active) return;
        if (!shouldMeasureRouteCatalogOnFailure(routes)) return;
        restart();
    }, [active, routes, restart]);

    return {
        routes,
        recommendedServer,
        discovery,
        applyingServer,
        selectionError,
        appliedServer,
        select,
        cancelSelection,
        restart,
        refresh,
        measureCatalogIfEmpty,
    };
}

/** Seção compartilhada pelo assistente e pelo painel. Não chama o helper. */
function ProtonRouteSelection({
    routes,
    recommendedServer,
    discovery,
    optimization,
    applyingServer,
    selectionError,
    lockedReason,
    emptyMessage,
    activeRoute,
    routeActive,
    onOptimize,
    onDiscover,
    onSelect,
    onCancelSelection,
}: ProtonRouteSelectionProps) {
    const ordered = React.useMemo(() => sortProtonRouteCandidates(routes), [routes]);
    const measuredCount = ordered.filter(isProtonRouteSelectable).length;
    const exclusive = optimization.active || discovery.active || applyingServer !== null;
    const progress = optimization.progress ?? null;
    const progressPercent = progress && progress.total > 0
        ? Math.min(100, Math.round((progress.tested / progress.total) * 100))
        : null;
    const progressIsIndeterminate = optimization.active && progressPercent === null;
    const activeRouteSummary = formatVpnRouteSummary(activeRoute ?? null);
    const heading = ordered.length > 0
        ? `Escolha uma rota Proton — ${measuredCount} de ${ordered.length} rotas com ping`
        : "Escolha uma rota Proton";
    const routeList = (
        <ul aria-label="Rotas Proton disponíveis" tabIndex={0} style={protonRouteListStyle}>
            {ordered.map(candidate => {
                const selectable = isProtonRouteSelectable(candidate);
                const stateLabel = protonRouteStateLabel(candidate, { discoveryActive: discovery.active });
                const applying = applyingServer === candidate.server;
                const location = protonRouteLocation(candidate);
                const tier = protonRouteTierLabel(candidate);
                return (
                    <li key={candidate.server} style={protonRouteRowStyle}>
                        <div style={protonRouteRowTopStyle}>
                            <span>
                                <strong>{candidate.server}</strong>
                                {candidate.server === recommendedServer && <span style={protonRouteBadgeStyle}>Recomendada</span>}
                            </span>
                            <span>{formatProtonRoutePing(candidate.pingMs)}</span>
                        </div>
                        {location && <span style={protonRouteMetaStyle}>{location}</span>}
                        {tier && <span style={protonRouteMetaStyle}>{tier}</span>}
                        <div style={protonRouteRowTopStyle}>
                            <span style={protonRouteMetaStyle}>{applying ? `Aplicando rota ${candidate.server}…` : stateLabel}</span>
                            <Button
                                onClick={() => applying ? onCancelSelection() : onSelect(candidate.server)}
                                disabled={applying ? false : (!selectable || exclusive || Boolean(lockedReason))}
                                aria-label={applying ? `Cancelar aplicação da rota ${candidate.server}` : `Selecionar rota ${candidate.server}`}
                                title={applying ? "Cancelar aplicação" : (selectable ? undefined : (stateLabel || "Rota indisponível"))}
                            >
                                {applying ? "Cancelar" : "Selecionar rota"}
                            </Button>
                        </div>
                    </li>
                );
            })}
        </ul>
    );

    return (
        <section aria-label="Seleção manual de rota Proton" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div>
                <Button onClick={onOptimize} disabled={exclusive || Boolean(lockedReason)}>
                    {optimization.active ? "Otimizando automaticamente…" : "Otimizar automaticamente"}
                </Button>
            </div>
            <div style={onboardingBoxStyle} role="status" aria-live="polite" aria-busy={optimization.active}>
                <div style={protonRouteRowTopStyle}>
                    <strong>Estado da rota</strong>
                    <span>{optimization.label}</span>
                </div>
                {(progressPercent !== null || progressIsIndeterminate) && (
                    <progress
                        {...(progressPercent === null ? {} : { value: progressPercent })}
                        max={100}
                        aria-label="Progresso da otimização automática"
                        aria-valuetext={progressPercent === null ? "Otimização em andamento; total ainda não conhecido" : `${progressPercent}%`}
                        style={{ width: "100%", marginTop: "12px" }}
                    />
                )}
                {progress && progress.total > 0 && <Paragraph>{progress.tested} de {progress.total} servidores testados · {progress.succeeded} aprovados</Paragraph>}
                {progress?.server && <Paragraph>Servidor selecionado: {progress.server}</Paragraph>}
                {typeof progress?.pingMs === "number" && <Paragraph>Latência medida: {progress.pingMs} ms</Paragraph>}
                {activeRouteSummary && (
                    <div style={protonRouteRowTopStyle}>
                        <span>{routeActive ? "Rota em uso agora" : "Rota preparada no perfil"}</span>
                        <strong>{activeRouteSummary}</strong>
                    </div>
                )}
            </div>
            {optimization.error && (
                <Paragraph role="alert" aria-live="assertive">
                    <strong>{optimization.error}</strong> A seleção manual continua disponível na lista abaixo, ordenada por ping.
                </Paragraph>
            )}
            <Paragraph><strong>{heading}</strong></Paragraph>
            {discovery.active && (
                <Paragraph role="status" aria-live="polite">
                    Catálogo Proton em atualização: as rotas já medidas aparecem na lista e voltam a aceitar seleção quando a medição terminar.
                </Paragraph>
            )}
            {lockedReason ? (
                <>
                    <Paragraph role="status" aria-live="polite">{lockedReason}</Paragraph>
                    {/* Sessão travada não apaga o catálogo: a lista medida da mesma
                        conta continua visível (com os controles desabilitados pela
                        trava) para o usuário ver onde está e o que vai voltar a
                        funcionar quando a sessão for revalidada. */}
                    {ordered.length > 0 && routeList}
                </>
            ) : (
                <>
                    {discovery.error && (
                        <Paragraph role="alert" aria-live="assertive">
                            <strong>{discovery.error}</strong>{" "}
                            <Button onClick={onDiscover} disabled={exclusive}>Buscar rotas novamente</Button>
                        </Paragraph>
                    )}
                    {ordered.length === 0 ? (
                        // Enquanto o catálogo é medido, "nenhuma rota catalogada" seria
                        // falso: o aviso de atualização acima já descreve o estado.
                        discovery.active ? null : (
                            <Paragraph role="status" aria-live="polite">
                                {routeActive && activeRouteSummary
                                    ? <>O túnel está ativo com <strong>{activeRouteSummary}</strong>. A lista desta sessão ainda não foi carregada — use "Buscar rotas novamente" ou "Otimizar automaticamente" para medir outras rotas.</>
                                    : emptyMessage}
                            </Paragraph>
                        )
                    ) : routeList}
                </>
            )}
            {selectionError && <Paragraph role="alert" aria-live="assertive"><strong>{selectionError}</strong></Paragraph>}
        </section>
    );
}

function OnboardingSteps({ page, customMode }: { page: OnboardingPage; customMode: boolean }) {
    const active = page === "account" ? 0 : page === "route" ? 1 : 2;
    const labels = customMode
        ? ["1  Configuração WireGuard", "2  Rota real", "3  Pronto"]
        : ["1  Conta Proton", "2  Rota real", "3  Pronto"];
    return (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "16px" }} aria-label="Etapas da configuração" role="list">
            {labels.map((label, index) => (
                <div
                    key={label}
                    role="listitem"
                    aria-current={index === active ? "step" : undefined}
                    style={{
                        flex: "1 1 120px",
                        minWidth: 0,
                        padding: "8px 10px",
                        borderRadius: "6px",
                        background: index <= active ? "var(--brand-experiment-560)" : "var(--background-tertiary)",
                        color: index <= active ? "var(--white-500)" : "var(--text-muted)",
                        fontSize: "12px",
                        fontWeight: 600,
                        textAlign: "center",
                    }}
                >
                    {label}
                </div>
            ))}
        </div>
    );
}

function PluginOnboardingModal({ modalProps, onClosed }: { modalProps: RenderModalProps; onClosed: () => void }) {
    const { protonCountry, protonFreeOnly, protonAutoPing, vpnMode } = settings.use(["vpnMode", "protonCountry", "protonFreeOnly", "protonAutoPing"]);
    // Inscrito em `vpnMode`: trocar de modo no meio do assistente re-renderiza a
    // página de conta com o fluxo escolhido, sem fechar nem perder o progresso.
    const customMode = vpnMode === "custom";
    const requiredOnOpen = Boolean(Native && settings.store.onboardingCompleted !== true);
    const [page, setPage] = useState<OnboardingPage>("account");
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [twoFactorCode, setTwoFactorCode] = useState("");
    const [session, setSession] = useState<ProtonSessionCheck | null>(null);
    const [sessionLoading, setSessionLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [customConfigPath, setCustomConfigPath] = useState(
        typeof settings.store.customConfigPath === "string" ? settings.store.customConfigPath : ""
    );
    const [vpnStatus, setVpnStatus] = useState<PluginVpnStatus | null>(null);
    const [optimization, setOptimization] = useState<PluginOptimizationStatus | null>(null);
    const [requestId, setRequestId] = useState<string | null>(null);
    const disposedRef = React.useRef(false);
    const accountRevisionRef = React.useRef(0);
    const sessionCheckRef = React.useRef(0);
    const closedRef = React.useRef(false);
    const pageHeadingRef = React.useRef<HTMLHeadingElement | null>(null);
    const loginRequestIdRef = React.useRef<string | null>(null);
    const optimizationRequestRef = React.useRef<string | null>(null);
    const optimizationAttemptRef = React.useRef(0);
    const optimizationStatusRequestRef = React.useRef(0);
    const requireFreshOptimizationRef = React.useRef(false);
    const passwordRef = React.useRef<HTMLInputElement | null>(null);
    const [loginCancelRequested, setLoginCancelRequested] = useState(false);
    // A rota manual só existe com sessão Proton validada: sem ela a lista nem
    // consulta o catálogo e a etapa de conta orienta a recuperação.
    const routeSelectionActive = page === "route" && !customMode && session?.valid === true;
    const routeSelection = useProtonRouteSelection({
        active: routeSelectionActive,
        account: username,
        country: protonCountry,
        freeOnly: protonFreeOnly !== false,
        autoPing: protonAutoPing !== false,
    });
    const manualRouteServer = routeSelection.appliedServer;
    // Qual caminho escreveu o perfil por último: a tela final precisa nomear a
    // rota certa em vez de mostrar as duas.
    const [routeSource, setRouteSource] = useState<"automatic" | "manual" | null>(null);
    useEffect(() => {
        if (routeSelection.appliedServer) setRouteSource("manual");
    }, [routeSelection.appliedServer]);

    const cancelActiveOptimization = () => {
        optimizationAttemptRef.current++;
        optimizationStatusRequestRef.current++;
        const activeRequestId = optimizationRequestRef.current;
        optimizationRequestRef.current = null;
        if (!activeRequestId || typeof Native?.cancelProtonOptimization !== "function") return;
        void Promise.resolve(Native.cancelProtonOptimization(activeRequestId)).catch(error => recordRendererError("Falha ao cancelar otimização ao fechar o assistente", error));
    };

    const cancelActiveLogin = () => {
        const activeRequestId = loginRequestIdRef.current;
        if (!activeRequestId || typeof Native?.cancelProtonLogin !== "function") return;
        loginRequestIdRef.current = null;
        accountRevisionRef.current++;
        sessionCheckRef.current++;
        setPassword("");
        setTwoFactorCode("");
        if (!disposedRef.current) {
            setLoginCancelRequested(true);
            setError("Cancelando o login Proton…");
        }
        void Promise.resolve(Native.cancelProtonLogin(activeRequestId)).catch(error => recordRendererError("Falha ao cancelar login Proton", error));
    };

    useEffect(() => {
        disposedRef.current = false;
        return () => {
            disposedRef.current = true;
            accountRevisionRef.current++;
            sessionCheckRef.current++;
            cancelActiveLogin();
            cancelActiveOptimization();
            onClosed();
        };
    }, []);
    useEffect(() => {
        let active = true;
        if (typeof Native?.getVpnStatus === "function") {
            void Promise.resolve(Native.getVpnStatus()).then(status => {
                if (active && !disposedRef.current && status) setVpnStatus(status as PluginVpnStatus);
            }).catch(() => {});
        }
        return () => { active = false; };
    }, []);

    useEffect(() => {
        if (!disposedRef.current) {
            const timer = setTimeout(() => {
                if (!disposedRef.current) pageHeadingRef.current?.focus({ preventScroll: true });
            }, 50);
            return () => clearTimeout(timer);
        }
    }, [page]);

    const closeModal = () => {
        if (closedRef.current) return;
        // Fechar sem concluir é um skip explícito e persistente: o assistente não
        // reabre sozinho (o X não trava mais o usuário — #334), o painel e o
        // updater continuam acessíveis e dá para configurar depois pela toolbox.
        // Sem ponte nativa não há estado a gravar.
        if (requiredOnOpen && settings.store.onboardingCompleted !== true) settings.store.onboardingSkipped = true;
        closedRef.current = true;
        if (page === "account" && busy) cancelActiveLogin();
        if (page === "route" && busy) cancelActiveOptimization();
        disposedRef.current = true;
        accountRevisionRef.current++;
        sessionCheckRef.current++;
        onClosed();
        modalProps.onClose();
    };

    const complete = () => {
        settings.store.onboardingCompleted = true;
        settings.store.onboardingSkipped = false;
        closeModal();
        if (typeof Native?.enable !== "function") return;
        // Concluir a configuração precisa deixar o Discord já roteado: o túnel
        // sobe aqui e o cliente reinicia para a rota valer sem um passo manual
        // no painel. "Voltar" continua disponível para quem quiser reconfigurar.
        void Promise.resolve(Native.enable()).then(result => {
            if (result && result.success === false) {
                showToast(
                    `GoLiveBypass não conseguiu ativar a VPN: ${result.error || result.message || "veja o log"}`,
                    "failure"
                );
            }
        }).catch(activationError => {
            recordRendererError("Falha ao ativar a VPN após concluir a configuração", activationError);
        });
    };

    const checkSession = async (value: string) => {
        if (!Native || !value.trim()) {
            if (!disposedRef.current) setSession({ valid: false, code: "INVALID_SESSION", error: "Informe o usuário Proton." });
            return null;
        }
        const revision = accountRevisionRef.current;
        const request = ++sessionCheckRef.current;
        const isCurrent = () => !disposedRef.current
            && revision === accountRevisionRef.current
            && request === sessionCheckRef.current;
        setSessionLoading(true);
        try {
            const result = await Native.checkProtonSession(value.trim()) as ProtonSessionCheck;
            if (!isCurrent()) return null;
            setSession(result);
            return result;
        } catch {
            if (!isCurrent()) return null;
            const result: ProtonSessionCheck = {
                valid: false,
                code: "NETWORK_ERROR",
                error: "Não foi possível verificar a sessão Proton por causa da rede.",
            };
            setSession(result);
            return result;
        } finally {
            if (isCurrent()) setSessionLoading(false);
        }
    };

    useEffect(() => {
        let disposed = false;
        const loadRevision = accountRevisionRef.current;
        const load = async () => {
            if (!Native) {
                if (!disposed) setSessionLoading(false);
                return;
            }
            if (customMode) {
                if (!disposed && !disposedRef.current) {
                    setSession(null);
                    setSessionLoading(false);
                }
                return;
            }
            try {
                const saved = await Native.getProtonSettings();
                const record = saved as { protonUsername?: unknown; sessionUsername?: unknown };
                const savedUsername = typeof record.sessionUsername === "string" && record.sessionUsername.trim()
                    ? record.sessionUsername.trim()
                    : typeof record.protonUsername === "string" ? record.protonUsername.trim() : "";
                if (disposed || disposedRef.current || loadRevision !== accountRevisionRef.current) return;
                if (savedUsername) {
                    setUsername(savedUsername);
                    const result = await checkSession(savedUsername);
                    if (!disposed && !disposedRef.current && result?.valid) {
                        setError(null);
                        // A sessão salva já vale: pedir email e senha de novo é
                        // atrito puro. Vai direto para a rota, que é o passo que
                        // falta; "Voltar" reabre a conta para quem quiser trocar.
                        enterRoute();
                    }
                } else {
                    setSessionLoading(false);
                }
            } catch (loadError) {
                if (!disposed && !disposedRef.current && loadRevision === accountRevisionRef.current) {
                    setSessionLoading(false);
                    setError(loadError instanceof Error ? loadError.message : "Não foi possível ler a sessão Proton.");
                }
            }
        };
        void load();
        return () => {
            disposed = true;
        };
    }, [customMode]);

    useEffect(() => {
        if (page !== "route" || customMode || !Native) return;
        let disposed = false;
        const refresh = async () => {
            const request = ++optimizationStatusRequestRef.current;
            try {
                const next = await Native.getProtonOptimizationStatus() as PluginOptimizationStatus;
                const currentRequestId = optimizationRequestRef.current;
                const belongsToCurrentAttempt = typeof currentRequestId === "string"
                    && currentRequestId.length > 0
                    && next.requestId === currentRequestId;
                if (!disposed && !disposedRef.current && request === optimizationStatusRequestRef.current
                    && !requireFreshOptimizationRef.current && belongsToCurrentAttempt) setOptimization(next);
            } catch (statusError) {
                if (!disposed && !disposedRef.current) recordRendererError("Falha ao ler progresso da otimização Proton", statusError);
            }
        };
        void refresh();
        const timer = setInterval(() => void refresh(), 750);
        return () => {
            disposed = true;
            optimizationStatusRequestRef.current++;
            clearInterval(timer);
        };
    }, [page, customMode]);

    useEffect(() => {
        if (!routeSelectionActive || busy || routeSelection.applyingServer) return;
        // A otimização automática também mede candidatas: reler o snapshot
        // mantém a lista manual com ping e estado mais recentes da sessão.
        void routeSelection.refresh();
    }, [routeSelectionActive, busy, routeSelection.applyingServer]);

    const enterRoute = () => {
        // O status nativo é global e pode refletir uma otimização anterior feita
        // no painel da VPN. A página só deve aceitar dados da tentativa criada
        // por este assistente.
        requireFreshOptimizationRef.current = true;
        optimizationRequestRef.current = null;
        optimizationStatusRequestRef.current++;
        setRequestId(null);
        setOptimization(null);
        setPage("route");
    };
    const selectCustomConfig = async () => {
        if (!Native || busy || typeof Native.selectWireGuardConfig !== "function") return;
        setBusy(true);
        setError(null);
        try {
            const result = await Native.selectWireGuardConfig() as {
                success?: boolean;
                cancelled?: boolean;
                path?: string;
                error?: string;
            };
            if (disposedRef.current || result.cancelled) return;
            if (result.success !== true || typeof result.path !== "string" || !result.path) {
                throw new Error(result.error || "Não foi possível importar a configuração WireGuard.");
            }
            settings.store.customConfigPath = result.path;
            setCustomConfigPath(result.path);
        } catch (selectError) {
            if (!disposedRef.current) {
                setError(selectError instanceof Error ? selectError.message : "Não foi possível importar a configuração WireGuard.");
            }
        } finally {
            if (!disposedRef.current) setBusy(false);
        }
    };

    const switchVpnMode = (mode: "proton" | "custom") => {
        if (busy) return;
        settings.store.vpnMode = mode;
        setPage("account");
        setError(null);
    };

    const continueToRoute = async () => {
        if (!Native || busy || sessionLoading || (!customMode && !username.trim())) return;
        const revision = accountRevisionRef.current;
        setError(null);
        setBusy(true);
        try {
            if (customMode) {
                setSession(null);
                enterRoute();
                return;
            }
            let verified = session?.valid && typeof session.username === "string" && protonUsernamesMatch(session.username, username) ? session : null;
            if (!verified) {
                if (!password) {
                    setError(protonMissingPasswordMessage(session));
                    return;
                }
                const loginRequestId = `plugin-onboarding-login-${Date.now()}-${Math.random().toString(16).slice(2)}`;
                loginRequestIdRef.current = loginRequestId;
                setLoginCancelRequested(false);
                const loginResult = await Native.loginProton({ username: username.trim(), password, twoFactorCode, requestId: loginRequestId });
                if (loginRequestIdRef.current === loginRequestId) loginRequestIdRef.current = null;
                if (disposedRef.current || revision !== accountRevisionRef.current) return;
                if (!loginResult.success) {
                    // Apresentação única: o código estruturado do helper manda.
                    // Só a credencial rejeitada devolve o foco para a senha.
                    const presentation = protonLoginPresentation(loginResult);
                    setError(presentation.message);
                    if (presentation.focusPassword) passwordRef.current?.focus();
                    return;
                }
                setPassword("");
                setTwoFactorCode("");
                const checked = await checkSession(username);
                if (disposedRef.current || revision !== accountRevisionRef.current) return;
                if (!checked) return;
                if (!checked.valid) {
                    if (checked.code === "NETWORK_ERROR" || checked.code === "TIMEOUT") {
                        setError("Login concluído, mas a validação da sessão está temporariamente indisponível pela rede. Tente novamente antes de otimizar.");
                    } else {
                        setError(checked.error || "A sessão salva não passou na validação.");
                    }
                    return;
                }
                verified = checked;
            }
            if (!verified) return;
            if (disposedRef.current || revision !== accountRevisionRef.current) return;
            setSession(verified);
            enterRoute();
        } catch (continueError) {
            if (!disposedRef.current && revision === accountRevisionRef.current) {
                setError(continueError instanceof Error ? continueError.message : "Não foi possível concluir a etapa da conta Proton.");
            }
        } finally {
            loginRequestIdRef.current = null;
            if (!disposedRef.current) setLoginCancelRequested(false);
            if (!disposedRef.current) setBusy(false);
        }
    };

    const optimizeRoute = async () => {
        if (!Native || busy) return;
        const nextRequestId = `plugin-onboarding-${Date.now()}`;
        const attempt = ++optimizationAttemptRef.current;
        const isOptimizationCurrent = () => !disposedRef.current && attempt === optimizationAttemptRef.current;
        optimizationStatusRequestRef.current++;
        requireFreshOptimizationRef.current = false;
        optimizationRequestRef.current = customMode ? null : nextRequestId;
        setRequestId(nextRequestId);
        setOptimization({
            active: true,
            requestId: nextRequestId,
            phase: "preparing",
            total: 0,
            tested: 0,
            succeeded: 0,
            updatedAt: Date.now(),
        });
        setBusy(true);
        setError(null);
        try {
            if (customMode) {
                const result = await withTimeout(
                    () => Native.testWireGuardConfig(customConfigPath) as Promise<{ success?: boolean; error?: string }>,
                    CUSTOM_WIREGUARD_VALIDATION_TIMEOUT_MS,
                    "A validação da configuração WireGuard excedeu o tempo limite. Cancele e tente novamente.",
                );
                if (!isOptimizationCurrent()) return;
                if (result.success !== true) throw new Error(result.error || "A configuração WireGuard personalizada não passou na validação.");
                setOptimization({
                    active: false,
                    requestId: nextRequestId,
                    phase: "completed",
                    total: 0,
                    tested: 0,
                    succeeded: 0,
                    updatedAt: Date.now(),
                });
                setPage("ready");
                return;
            }
            const result = await Native.optimizeProtonRoute({
                requestId: nextRequestId,
                speedTest: true,
                country: settings.store.protonCountry,
                freeOnly: settings.store.protonFreeOnly,
                autoPing: settings.store.protonAutoPing,
            });
            if (!isOptimizationCurrent()) return;
            if (!result.success && "cancelled" in result && result.cancelled) {
                setOptimization(current => current ? { ...current, active: false, phase: "cancelled", error: result.error, updatedAt: Date.now() } : {
                    active: false,
                    requestId: nextRequestId,
                    phase: "cancelled",
                    total: 0,
                    tested: 0,
                    succeeded: 0,
                    error: result.error,
                    updatedAt: Date.now(),
                });
                setError("Otimização cancelada. Você pode tentar novamente.");
                return;
            }
            if (!result.success) throw new Error(result.error || "Não foi possível otimizar a rota Proton.");
            setOptimization({
                active: false,
                requestId: nextRequestId,
                phase: "completed",
                total: result.speedTested || 0,
                tested: result.speedTested || 0,
                succeeded: result.speedSucceeded || 0,
                server: result.server,
                pingMs: result.pingMs,
                downloadMbps: result.downloadMbps,
                uploadMbps: result.uploadMbps,
                updatedAt: Date.now(),
            });
            setRouteSource("automatic");
            setPage("ready");
        } catch (optimizeError) {
            if (isOptimizationCurrent()) {
                const detail = optimizeError instanceof Error ? optimizeError.message : "A otimização Proton falhou.";
                setOptimization(current => ({
                    active: false,
                    requestId: nextRequestId,
                    phase: "failed",
                    total: current?.total ?? 0,
                    tested: current?.tested ?? 0,
                    succeeded: current?.succeeded ?? 0,
                    server: current?.server,
                    pingMs: current?.pingMs,
                    downloadMbps: current?.downloadMbps,
                    uploadMbps: current?.uploadMbps,
                    error: detail,
                    updatedAt: Date.now(),
                }));
                setError(detail);
                // A otimização automática não achou rota utilizável: a lista
                // manual (ordenada por ping) é a saída, e precisa estar medida.
                routeSelection.measureCatalogIfEmpty();
            }
        } finally {
            if (isOptimizationCurrent()) {
                optimizationRequestRef.current = null;
                setBusy(false);
            }
        }
    };

    const cancelOptimization = () => {
        if (!busy) return;
        cancelActiveOptimization();
        setRequestId(null);
        setOptimization(current => current ? {
            ...current,
            active: false,
            phase: "cancelled",
            error: customMode ? "Validação cancelada." : "Otimização cancelada.",
            updatedAt: Date.now(),
        } : null);
        setError(customMode ? "Validação cancelada. Você pode tentar novamente." : "Otimização cancelada. Você pode tentar novamente.");
        setBusy(false);
    };

    const progress = optimization;
    const progressPercent = progress && progress.total > 0
        ? Math.min(100, Math.round((progress.tested / progress.total) * 100))
        : null;
    const progressIsIndeterminate = progress?.active === true && progressPercent === null;
    const phaseLabel = customMode
        ? progress?.phase === "preparing" ? "validando configuração"
            : progress?.phase === "completed" ? "configuração validada"
            : progress?.phase === "failed" ? "validação falhou"
                : progress?.phase === "cancelled" ? "validação cancelada"
                    : "pronto para validar"
        : progress?.phase === "ping" ? "medindo latência"
            : progress?.phase === "testing" ? "testando servidores"
                : progress?.phase === "finalizing" ? "finalizando a configuração"
                    : progress?.phase === "completed" ? "rota preparada"
                        : progress?.phase === "failed" ? "otimização falhou"
                            : progress?.phase === "cancelled" ? "otimização cancelada"
                                : "preparando a seleção";

    const routeReady = progress?.phase === "completed" || manualRouteServer !== null;
    const routeFailure = !busy && (progress?.phase === "failed" || progress?.phase === "cancelled") ? error : null;

    const actions = page === "account" ? [
        { text: busy ? (customMode ? "Validando…" : "Entrando…") : customMode ? "Continuar para rota real" : "Continuar para rota real", variant: "primary" as const, onClick: () => void continueToRoute(), disabled: busy || sessionLoading || (!customMode && !username.trim()) },
        ...(busy && !customMode ? [{ text: loginCancelRequested ? "Cancelando…" : "Cancelar login", variant: "danger" as const, onClick: cancelActiveLogin, disabled: loginCancelRequested }] : []),
        // Adiar é fechar e gravar o skip (closeModal); não conclui o onboarding
        // nem libera ativação automática — só destrava o painel para configurar depois.
        { text: "Configurar depois", variant: "secondary" as const, onClick: closeModal },
    ] : page === "route" ? (customMode ? [
        { text: "Voltar", variant: "secondary" as const, onClick: () => { if (!busy) setPage("account"); }, disabled: busy },
        busy
            ? { text: "Cancelar validação", variant: "danger" as const, onClick: cancelOptimization }
            : { text: progress?.phase === "completed" ? "Continuar" : "Validar rota real", variant: "primary" as const, onClick: progress?.phase === "completed" ? () => setPage("ready") : () => void optimizeRoute() },
    ] : [
        // A ação automática vive na seção compartilhada, acima da lista. O
        // rodapé só progride depois de uma otimização concluída ou de uma rota
        // manual realmente aplicada — nunca com um perfil de outra conta.
        { text: "Voltar", variant: "secondary" as const, onClick: () => { if (!busy && !routeSelection.applyingServer) setPage("account"); }, disabled: busy || Boolean(routeSelection.applyingServer) },
        busy
            ? { text: "Cancelar otimização", variant: "danger" as const, onClick: cancelOptimization }
            : { text: "Continuar", variant: "primary" as const, onClick: () => setPage("ready"), disabled: !routeReady },
    ]) : [
        { text: "Ativar VPN e reiniciar o Discord", variant: "primary" as const, onClick: complete },
    ];
    const pageHeading = page === "account"
        ? customMode ? "1. Configure sua rota WireGuard" : "1. Conecte sua conta ProtonVPN"
        : page === "route"
            ? customMode ? "2. Valide sua rota WireGuard real" : "2. Prepare e teste sua rota real"
            : customMode ? "3. Configuração concluída e validada" : "3. Rota real preparada e pronta";

    if (!Native) {
        return <Modal {...modalProps} onClose={closeModal} title="Configuração do GoLiveBypass" size="md" actions={[{ text: "Fechar", variant: "secondary", onClick: closeModal }]}>
            <Paragraph>A parte nativa do plugin não está disponível nesta instalação. O transporte WireGuard exige a ponte desktop nos clientes homologados (Windows x64 e Linux x64).</Paragraph>
        </Modal>;
    }

    return (
        <Modal {...modalProps} onClose={closeModal} title="Configurar o GoLiveBypass" size="md" actions={actions}>
            <div style={{ maxHeight: "min(60vh, 560px)", overflowY: "auto", overflowX: "hidden", paddingRight: "4px", minWidth: 0 }}>
                <OnboardingSteps page={page} customMode={customMode} />
                <h2 ref={pageHeadingRef} tabIndex={-1} style={{ margin: "0 0 12px", color: "var(--header-primary)" }}>{pageHeading}</h2>
                {page === "account" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    {customMode ? (
                        <>
                            <Paragraph>O modo personalizado não usa conta Proton nem solicita credenciais. Na etapa seguinte, o plugin validará a rota WireGuard real configurada antes de concluir.</Paragraph>
                            {vpnStatus?.platform === "unsupported" && (
                                <Paragraph role="alert" aria-live="polite">
                                    <strong>Plataforma não suportada:</strong> {vpnStatus.externalReason || "O transporte WireGuard exige Windows x64 ou Linux x64."}
                                </Paragraph>
                            )}
                            {Boolean(vpnStatus?.dependencies && vpnStatus.dependencies.length > 0) && (
                                <Paragraph role="alert" aria-live="polite">
                                    <strong>Dependências do sistema:</strong> Pacotes ausentes ({vpnStatus!.dependencies!.join(", ")}). Você pode validar o arquivo agora, mas a ativação exigirá a instalação dos pacotes necessários.
                                </Paragraph>
                            )}
                            <Button onClick={() => void selectCustomConfig()} disabled={busy || sessionLoading}>
                                {customConfigPath.trim() ? "Trocar arquivo .conf" : "Selecionar arquivo .conf"}
                            </Button>
                            <div style={onboardingBoxStyle} role="status" aria-live="polite" aria-busy={busy}>
                                <Paragraph>{customConfigPath.trim() ? "Arquivo WireGuard importado para a pasta privada do plugin." : "Nenhum arquivo WireGuard personalizado foi configurado ainda."}</Paragraph>
                            </div>
                            <Button onClick={() => switchVpnMode("proton")} disabled={busy}>
                                Usar a VPN Proton do plugin
                            </Button>
                            {error && <Paragraph role="alert" aria-live="assertive"><strong>{error}</strong></Paragraph>}
                        </>
                    ) : (
                        <>
                            <Paragraph>A sessão é validada e fica somente no armazenamento protegido do plugin. Senhas e códigos nunca são exibidos no diagnóstico.</Paragraph>
                            {vpnStatus?.sessionStorage === "memory-only" && (
                                <Paragraph role="note" aria-live="polite">
                                    <strong>Esta máquina não guarda a sessão:</strong> o armazenamento seguro do sistema (Secret Service/libsecret) não está disponível. Você entra normalmente, mas a sessão vale só enquanto o Discord estiver aberto e o login será pedido de novo depois de reiniciá-lo — nada é gravado em texto claro no disco.
                                </Paragraph>
                            )}
                            {vpnStatus?.platform === "unsupported" && (
                                <Paragraph role="alert" aria-live="polite">
                                    <strong>Plataforma não suportada:</strong> {vpnStatus.externalReason || "O transporte WireGuard exige Windows x64 ou Linux x64."}
                                </Paragraph>
                            )}
                            {Boolean(vpnStatus?.dependencies && vpnStatus.dependencies.length > 0) && (
                                <Paragraph role="alert" aria-live="polite">
                                    <strong>Dependências do sistema:</strong> Pacotes ausentes ({vpnStatus!.dependencies!.join(", ")}). Você pode preparar a rota agora, mas a ativação exigirá a instalação dos pacotes necessários.
                                </Paragraph>
                            )}
                            <TextInput value={username} onChange={value => {
                                if (!protonUsernamesMatch(value, username)) {
                                    accountRevisionRef.current++;
                                    sessionCheckRef.current++;
                                    setSession(null);
                                    setPassword("");
                                    setTwoFactorCode("");
                                    setOptimization(null);
                                    setRequestId(null);
                                    optimizationRequestRef.current = null;
                                    optimizationAttemptRef.current++;
                                    optimizationStatusRequestRef.current++;
                                    requireFreshOptimizationRef.current = true;
                                    setSessionLoading(false);
                                    setError(null);
                                }
                                setUsername(value);
                            }} placeholder="Usuário ProtonVPN" aria-label="Usuário ProtonVPN" disabled={busy} />
                            <TextInput inputRef={passwordRef} value={password} onChange={setPassword} placeholder="Senha ProtonVPN" aria-label="Senha ProtonVPN" type="password" disabled={busy} />
                            <TextInput value={twoFactorCode} onChange={setTwoFactorCode} placeholder="Código 2FA (se solicitado)" aria-label="Código 2FA (se solicitado)" disabled={busy} />
                            {sessionLoading && <Paragraph>Verificando a sessão salva…</Paragraph>}
                            {!sessionLoading && session?.valid && <Paragraph><strong>Sessão válida</strong>{session.expiresIn ? ` · expira ${session.expiresIn}` : ""}. Você pode continuar sem digitar a senha.</Paragraph>}
                            {!sessionLoading && session && !session.valid && <Paragraph><strong>{protonSessionStatusTitle(session.code)}</strong>{protonSessionStatusDetail(session)}</Paragraph>}
                            {error && <Paragraph role="alert" aria-live="assertive"><strong>{error}</strong></Paragraph>}
                            {!!username.trim() && !sessionLoading && <Button onClick={() => void checkSession(username)} disabled={busy}>Verificar sessão novamente</Button>}
                            <Button onClick={() => switchVpnMode("custom")} disabled={busy || sessionLoading}>
                                Usar minha própria VPN (Mullvad ou outro WireGuard)
                            </Button>
                            <Paragraph>Tem Mullvad ou outra VPN com arquivo .conf? Troque o modo agora e importe o arquivo na próxima etapa, sem login Proton.</Paragraph>
                        </>
                    )}
                    </div>
                )}
                {page === "route" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    <Paragraph>{customMode ? "O plugin vai validar a configuração WireGuard escolhida nas opções. O túnel WireGuard isola apenas o cliente Discord (via AllowedApps no Windows ou network namespace no Linux); probes de rede são diagnósticos de conectividade e não comprovam localização geográfica." : "O plugin pode escolher a rota automaticamente ou você pode escolher uma rota Proton na lista abaixo. O túnel WireGuard isola apenas o cliente Discord (via AllowedApps no Windows ou network namespace no Linux); probes de rede são diagnósticos de conectividade e não comprovam localização geográfica."}</Paragraph>
                    {customMode ? (
                        <>
                        <div style={onboardingBoxStyle} role="status" aria-live="polite" aria-busy={busy}>
                            <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}><strong>Estado da rota</strong><span>{phaseLabel}</span></div>
                            {(progressPercent !== null || progressIsIndeterminate) && <progress {...(progressPercent === null ? {} : { value: progressPercent })} max={100} aria-label="Progresso da validação da rota" aria-valuetext={progressPercent === null ? "Validação em andamento; total ainda não conhecido" : `${progressPercent}%`} style={{ width: "100%", marginTop: "12px" }} />}
                            {progress && progress.total > 0 && <Paragraph>{progress.tested} de {progress.total} servidores testados · {progress.succeeded} aprovados</Paragraph>}
                            {progress?.server && <Paragraph>Servidor selecionado: {progress.server}</Paragraph>}
                            {typeof progress?.pingMs === "number" && <Paragraph>Latência medida: {progress.pingMs} ms</Paragraph>}
                            {progress?.phase === "completed" && <Paragraph>A rota WireGuard foi validada com sucesso. Clique em Continuar e, ao concluir, o plugin ativa o túnel e reinicia o Discord.</Paragraph>}
                        </div>
                        {error && <Paragraph role="alert" aria-live="assertive"><strong>{error}</strong></Paragraph>}
                        </>
                    ) : (
                        <ProtonRouteSelection
                            routes={routeSelection.routes}
                            recommendedServer={routeSelection.recommendedServer}
                            discovery={routeSelection.discovery}
                            optimization={{ active: busy, label: vpnRouteStateLabel({ status: vpnStatus, optimizing: busy, optimizationNotice: phaseLabel }), error: routeFailure, progress }}
                            applyingServer={routeSelection.applyingServer}
                            selectionError={routeSelection.selectionError}
                            lockedReason={routeSelectionActive ? null : "Entre com uma conta Proton válida para listar as rotas."}
                            emptyMessage={routeSelection.discovery.active
                                ? "Buscando rotas Proton e medindo ping…"
                                : "Nenhuma rota Proton foi catalogada. Otimize automaticamente ou use \"Buscar rotas novamente\"."}
                            activeRoute={vpnStatus?.route ?? null}
                            routeActive={Boolean(vpnStatus?.active)}
                            onOptimize={() => void optimizeRoute()}
                            onDiscover={routeSelection.restart}
                            onSelect={routeSelection.select}
                            onCancelSelection={routeSelection.cancelSelection}
                        />
                    )}
                    </div>
                )}
                {page === "ready" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    <div style={onboardingBoxStyle} role="status" aria-live="polite">
                        <Paragraph>{customMode ? "A configuração WireGuard personalizada passou na validação com sucesso. Ao concluir, o plugin ativa o túnel e reinicia o Discord para a rota já valer. Probes de rede são diagnósticos de conectividade e não comprovam localização geográfica." : `${routeSource === "manual" ? "A rota Proton escolhida na lista" : "A rota Proton real"} foi preparada com sucesso. Ao concluir, o plugin ativa o túnel e reinicia o Discord para a rota já valer. Probes de rede são diagnósticos de conectividade e não comprovam localização geográfica.`}</Paragraph>
                        {vpnStatus?.platform === "linux" && (
                            <Paragraph>No Linux, a ativação moverá o cliente Discord para um network namespace exclusivo, solicitando elevação (pkexec) se necessário e relançando o cliente.</Paragraph>
                        )}
                        {routeSource === "manual" && manualRouteServer && <Paragraph>Servidor escolhido na lista: {manualRouteServer}</Paragraph>}
                        {routeSource !== "manual" && progress?.server && <Paragraph>Servidor escolhido: {progress.server}</Paragraph>}
                        {typeof progress?.downloadMbps === "number" && typeof progress.uploadMbps === "number" && <Paragraph>Teste medido: {progress.downloadMbps} Mbps down · {progress.uploadMbps} Mbps up</Paragraph>}
                    </div>
                    </div>
                )}
            </div>
        </Modal>
    );
}

function openPluginOnboarding() {
    if (onboardingOpen) return;
    if (onboardingTimer !== null) {
        clearTimeout(onboardingTimer);
        onboardingTimer = null;
    }
    onboardingOpen = true;
    const modalToken = ++onboardingModalToken;
    try {
        const modalKey = openModal(props => <PluginOnboardingModal modalProps={props} onClosed={() => {
            if (modalToken !== onboardingModalToken) return;
            onboardingOpen = false;
            onboardingModalKey = null;
        }} />);
        if (modalToken === onboardingModalToken && onboardingOpen) onboardingModalKey = modalKey;
    } catch (error) {
        onboardingOpen = false;
        onboardingModalKey = null;
        recordRendererError("Falha ao abrir o assistente do GoLiveBypass", error);
    }
}

function pluginRestartDetail(astOff: boolean): string {
    return `O GoLiveBypass v${PLUGIN_VERSION} foi instalado, mas só termina de carregar com o Discord reiniciado por completo. Fechar e abrir a janela não basta.${astOff ? " Até lá, o AST fica desligado." : ""}`;
}

// O reinício só sai do clique no botão.
function PluginRestartToast({ lifecycleGeneration, astOff }: { lifecycleGeneration: number; astOff: boolean }) {
    const [dismissed, setDismissed] = useState(false);
    const dismiss = React.useCallback(() => setDismissed(true), []);

    useEffect(() => {
        pluginUpdateOverlayDismissers.add(dismiss);
        return () => { pluginUpdateOverlayDismissers.delete(dismiss); };
    }, [dismiss]);

    if (dismissed || lifecycleGeneration !== pluginLifecycleGeneration) return null;

    return (
        <div
            role="status"
            aria-live="polite"
            onClick={event => event.stopPropagation()}
            style={{
                width: "min(360px, calc(100vw - 32px))",
                padding: "16px",
                borderRadius: "8px",
                background: "var(--background-floating)",
                border: "1px solid var(--background-modifier-accent)",
                boxShadow: "var(--elevation-high)",
            }}
        >
            <Paragraph><strong>Reinicie o Discord para concluir a atualização</strong></Paragraph>
            <Paragraph>{pluginRestartDetail(astOff)}</Paragraph>
            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                <Button onClick={dismiss}>Depois</Button>
                <Button onClick={() => { dismiss(); reloadForPreparedPluginUpdate(); }}>Reiniciar Discord</Button>
            </div>
        </div>
    );
}

// O mesmo aviso no topo do painel, para quem dispensou o do início ou usa uma versão do Vencord que só
// mostra o texto dele.
function PluginRestartNotice() {
    const [state] = useAwaiter(pluginRestartState, { fallbackValue: null });
    if (!state) return null;
    return (
        <section>
            <Paragraph><strong>Reinicie o Discord para concluir a atualização</strong></Paragraph>
            <Paragraph>{pluginRestartDetail(state.astOff)}</Paragraph>
            <Button onClick={reloadForPreparedPluginUpdate}>Reiniciar Discord</Button>
        </section>
    );
}

function AboutPlugin() {
    const { vpnMode } = settings.use(["vpnMode"]);
    const customMode = vpnMode === "custom";
    return (
        <>
            <PluginRestartNotice />
            <section>
                <Paragraph><strong>Assistente de configuração</strong> — {customMode ? "valide sua configuração WireGuard personalizada dentro do Discord." : "configure sua conta Proton e prepare a rota WireGuard dentro do Discord."}</Paragraph>
                <Button onClick={openPluginOnboarding}>Abrir guia de configuração</Button>
            </section>
            <VpnPanel />
            <PluginUpdateSettings />
            <Paragraph>
                Feito por bezumiya. Código e issues no <MaskedLink href="https://github.com/bezumiya/GoLiveBypass">GitHub</MaskedLink>, e novidades no <MaskedLink href="https://twitter.com/obezumiya">Twitter</MaskedLink>.
            </Paragraph>
        </>
    );
}

function PluginUpdateSettings() {
    const { updateChannel, autoUpdate } = settings.use(["updateChannel", "autoUpdate"]);
    const [state, setState] = useState<{ label: string; tone: "neutral" | "success" | "warning"; available?: boolean }>({
        label: `v${PLUGIN_VERSION} · instalada`, tone: "neutral", available: false
    });
    const [status, setStatus] = useState<PluginUpdateStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const [operation, setOperation] = useState<"checking" | "updating" | null>(null);
    const mountedRef = React.useRef(false);
    const policyRevisionRef = React.useRef(0);
    const statusRequestRef = React.useRef(0);
    const operationIdRef = React.useRef(0);
    const operationBusyRef = React.useRef(false);
    const selectedUpdatePolicy = {
        enabled: autoUpdate,
        channel: normalizedUpdateChannel(updateChannel),
    };

    const isCurrent = (revision: number) => mountedRef.current && revision === policyRevisionRef.current;

    const refreshStatus = async (revision = policyRevisionRef.current, options?: { preserveAvailable?: boolean }): Promise<PluginUpdateStatus | null> => {
        if (!isCurrent(revision)) return null;
        const request = ++statusRequestRef.current;
        const statusRequest = readPluginUpdateStatus();
        if (!statusRequest) return null;
        const isRequestCurrent = () => isCurrent(revision) && request === statusRequestRef.current;
        try {
            const next = await statusRequest;
            if (!isRequestCurrent()) return null;
            if (!pluginUpdateStatusMatchesPolicy(next, selectedUpdatePolicy)) return null;
            setStatus(next);
            if (next.lastError) {
                notifyPluginUpdateFailure(next.current, next.channel, next.lastError);
            } else {
                lastNotifiedUpdateErrorKey = null;
                lastSuppressedUpdateErrorKey = null;
            }
            if (next.pending) {
                notifyPendingPluginUpdate(next.current, next.pendingVersion, next.pendingChannel || next.channel);
                const version = next.pendingVersion ? `v${next.pendingVersion}` : "a nova versão";
                setState({ label: `${version} pronta; recarregue o Discord`, tone: "warning", available: false });
            } else if (next.lastError) {
                setState({ label: `v${next.current || PLUGIN_VERSION} · atualização falhou`, tone: "neutral", available: false });
            } else if (!options?.preserveAvailable) {
                setState(prev => ({ label: prev.label, tone: prev.tone, available: false }));
            }
            return next;
        } catch (error) {
            if (isRequestCurrent()) {
                recordRendererError("Falha ao consultar o estado do updater do plugin", error);
                setState(prev => ({ ...prev, available: false }));
            }
            return null;
        }
    };

    const beginOperation = (nextOperation: "checking" | "updating") => {
        if (!Native || busy || operationBusyRef.current) return null;
        const operationRevision = policyRevisionRef.current;
        const operationId = ++operationIdRef.current;
        operationBusyRef.current = true;
        setBusy(true);
        setOperation(nextOperation);
        return { operationRevision, operationId };
    };

    const check = async () => {
        const native = Native;
        if (!native) return;
        const operation = beginOperation("checking");
        if (!operation) return;
        const { operationRevision, operationId } = operation;
        const isOperationMounted = () => isCurrent(operationRevision) && operationId === operationIdRef.current;
        try {
            const result = await withTimeout(
                () => native.checkPluginUpdate(selectedUpdatePolicy),
                PLUGIN_UPDATE_CHECK_TIMEOUT_MS,
                "A verificação de atualização excedeu o tempo limite.",
            ) as PluginUpdateCheckResult;
            if (!isOperationMounted()) return;
            const current = result.current || PLUGIN_VERSION;
            let isAvailable = false;
            if (!result.ok) {
                const detailText = result.error || "O updater recusou a verificação.";
                suppressPluginUpdateFailure(result.current, result.channel || selectedUpdatePolicy.channel, detailText);
                const detail = result.error ? ` · ${result.error.slice(0, 48)}` : "";
                setState({ label: `v${current} · verificação falhou${detail}`, tone: "neutral", available: false });
            } else if (result.pending) {
                const version = result.latest ? `v${result.latest}` : "a nova versão";
                notifyPendingPluginUpdate(result.current, result.latest, result.pendingChannel || result.channel || selectedUpdatePolicy.channel);
                setState({ label: `${version} pronta; recarregue o Discord`, tone: "warning", available: false });
            } else if (result.available) {
                isAvailable = true;
                setState({ label: `v${current} · v${result.latest || "nova"} disponível`, tone: "warning", available: true });
            } else {
                setState({ label: `v${current} · sem atualização disponível`, tone: "success", available: false });
            }
            await refreshStatus(operationRevision, { preserveAvailable: isAvailable });
            if (!isOperationMounted()) return;
        } catch (error) {
            if (isOperationMounted()) {
                const detailText = error instanceof Error ? error.message : String(error);
                const currentVersion = status?.current || PLUGIN_VERSION;
                suppressPluginUpdateFailure(currentVersion, status?.channel || selectedUpdatePolicy.channel, detailText);
                const detail = error instanceof Error ? ` · ${error.message.slice(0, 48)}` : "";
                setState({ label: `v${currentVersion} · verificação falhou${detail}`, tone: "neutral", available: false });
            }
        } finally {
            if (operationId === operationIdRef.current) operationBusyRef.current = false;
            if (isOperationMounted()) {
                setBusy(false);
                setOperation(null);
            }
        }
    };

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            policyRevisionRef.current++;
            operationIdRef.current++;
            operationBusyRef.current = false;
        };
    }, []);

    useEffect(() => {
        const revision = ++policyRevisionRef.current;
        let disposed = false;
        const isRevisionCurrent = () => !disposed && isCurrent(revision);
        setState({
            label: `v${status?.current || PLUGIN_VERSION} · instalada`,
            tone: "neutral",
            available: false
        });
        const configure = async () => {
            try {
                const configureUpdates = Native?.configurePluginUpdates;
                if (typeof configureUpdates === "function") {
                    await configureUpdates({
                        enabled: autoUpdate,
                        channel: normalizedUpdateChannel(updateChannel)
                    });
                }
                if (isRevisionCurrent()) await refreshStatus(revision);
            } catch (error) {
                if (isRevisionCurrent()) recordRendererError("Falha ao configurar o updater do plugin", error);
            }
        };
        void configure();

        const timer = setInterval(() => {
            if (isRevisionCurrent()) void refreshStatus(revision);
        }, PLUGIN_UPDATE_STATUS_POLL_INTERVAL_MS);
        return () => {
            disposed = true;
            policyRevisionRef.current++;
            statusRequestRef.current++;
            operationIdRef.current++;
            operationBusyRef.current = false;
            if (mountedRef.current) {
                setBusy(false);
                setOperation(null);
            }
            clearInterval(timer);
        };
    }, [updateChannel, autoUpdate]);

    const update = async () => {
        const native = Native;
        if (!native) return;
        const operation = beginOperation("updating");
        if (!operation) return;
        const { operationRevision, operationId } = operation;
        const isOperationMounted = () => isCurrent(operationRevision) && operationId === operationIdRef.current;
        let failureContext: { current?: string; channel: PluginUpdateChannel; detail: string } | null = null;
        try {
            const result = await withTimeout(
                () => native.updatePlugin(selectedUpdatePolicy),
                PLUGIN_UPDATE_INSTALL_TIMEOUT_MS,
                "A atualização do plugin excedeu o tempo limite.",
            ) as PluginUpdateResult;
            if (!isOperationMounted()) return;
            if (!result.ok) {
                const detail = result.error || "O updater recusou a atualização.";
                failureContext = { current: result.current, channel: result.channel || selectedUpdatePolicy.channel, detail };
                suppressPluginUpdateFailure(failureContext.current, failureContext.channel, failureContext.detail);
                setState({ label: `v${result.current || PLUGIN_VERSION} · atualização falhou`, tone: "warning", available: false });
                throw new Error(detail);
            }
            if (result.updated || result.pending || result.reloadRequired) {
                const version = result.latest || result.current;
                notifyPendingPluginUpdate(result.current, version, result.pendingChannel || result.channel || selectedUpdatePolicy.channel);
                setState({
                    label: version ? `v${version} pronta; recarregue o Discord` : "Atualização pronta; recarregue o Discord",
                    tone: "warning",
                    available: false
                });
                await refreshStatus(operationRevision);
                if (!isOperationMounted()) return;
            } else {
                setState({ label: `v${result.current || PLUGIN_VERSION} · sem atualização disponível`, tone: "success", available: false });
            }
        } catch (error) {
            if (isOperationMounted()) {
                const detail = error instanceof Error ? error.message : String(error);
                const currentVersion = failureContext?.current || status?.current || PLUGIN_VERSION;
                suppressPluginUpdateFailure(
                    currentVersion,
                    failureContext?.channel || status?.channel || selectedUpdatePolicy.channel,
                    failureContext?.detail || detail,
                );
                setState({ label: `v${currentVersion} · atualização falhou`, tone: "warning", available: false });
                showToast(`GoLiveBypass não conseguiu atualizar: ${detail}`, "failure");
            }
        } finally {
            if (operationId === operationIdRef.current) operationBusyRef.current = false;
            if (isOperationMounted()) {
                setBusy(false);
                setOperation(null);
            }
        }
    };

    const channelLabel = updateChannel === "beta" ? "Beta (opt-in)" : "Estável";
    const checkedLabel = typeof status?.lastCheckedAt === "number"
        ? ` · última consulta ${new Date(status.lastCheckedAt).toLocaleTimeString()}`
        : "";
    const operationLabel = operation === "checking"
        ? "Verificando atualizações…"
        : operation === "updating"
            ? "Baixando e preparando a atualização…"
            : state.label;

    return (
        <Card defaultPadding>
            <section aria-label="Estado das atualizações do GoLiveBypass">
                <div role="status" aria-live="polite" aria-busy={busy} aria-atomic="true">
                    <Paragraph>
                        <strong>Atualizações do GoLiveBypass</strong> — canal {channelLabel}; automática {autoUpdate ? "ligada" : "desligada"}{checkedLabel}
                    </Paragraph>
                    <Paragraph><strong>{operationLabel}</strong></Paragraph>
                    {status?.pending && <Paragraph>Atualização {status.pendingVersion ? `v${status.pendingVersion}` : "preparada"} pronta; recarregue o Discord manualmente para aplicar.</Paragraph>}
                    {status?.lastError && <Paragraph>Último erro do updater: {status.lastError.slice(0, 240)}</Paragraph>}
                </div>
                <Paragraph>
                    <Button onClick={() => void check()} disabled={busy}>{busy ? "Em andamento…" : "Verificar"}</Button>{" "}
                    {state.available && <Button onClick={() => void update()} disabled={busy}>Atualizar</Button>}
                </Paragraph>
            </section>
        </Card>
    );
}

const settings = definePluginSettings({
    automaticStreamTunnel: {
        type: OptionType.BOOLEAN,
        description: "Túnel automático para lives (Windows): inicia a VPN automaticamente ao transmitir ou assistir a uma live e solicita o desligamento após 1 s com as conexões prontas, sem reiniciar o Discord. Usa a configuração salva; a primeira preparação pode pedir permissão do Windows para controlar o serviço.",
        hidden: () => IS_WEB || !navigator.platform.startsWith("Win"),
        default: true
    },
    voiceRegion: {
        type: OptionType.COMPONENT,
        component: VoiceRegionPicker,
        default: AUTOMATIC
    },
    streamRegion: {
        type: OptionType.COMPONENT,
        component: StreamRegionPicker,
        default: AUTOMATIC
    },
    updateChannel: {
        type: OptionType.SELECT,
        description: "Escolha se o updater deve receber somente versões estáveis ou também versões beta.",
        options: [
            { label: "Estável", value: "stable", default: true },
            { label: "Beta", value: "beta" }
        ]
    },
    autoUpdate: {
        type: OptionType.BOOLEAN,
        description: "Verificar, baixar e preparar atualizações em segundo plano. O Discord nunca é reiniciado automaticamente.",
        default: true
    },
    updateDeferredVersion: {
        type: OptionType.STRING,
        description: "Versão de atualização cujo aviso foi adiado.",
        default: "",
        hidden: true,
    },
    updateDeferredUntil: {
        type: OptionType.STRING,
        description: "Momento até o qual o aviso de atualização permanece adiado.",
        default: "",
        hidden: true,
    },
    onboardingCompleted: {
        type: OptionType.BOOLEAN,
        description: "Indica se o assistente inicial já foi concluído.",
        default: false,
        hidden: true,
    },
    onboardingSkipped: {
        type: OptionType.BOOLEAN,
        description: "Registra que o assistente inicial foi adiado pelo usuário; o painel pode configurar o VPN depois.",
        default: false,
        hidden: true,
    },
    vpnMode: {
        type: OptionType.SELECT,
        description: "Rota WireGuard isolada para este Discord. O restante do computador continua usando a rede normal.",
        options: [
            { label: "ProtonVPN (recomendado)", value: "proton", default: true },
            { label: "Arquivo WireGuard personalizado", value: "custom" }
        ]
    },
    customConfigPath: {
        type: OptionType.STRING,
        description: "Configuração .conf WireGuard importada para a pasta privada do plugin. Use o botão no assistente ou no painel VPN para selecionar ou trocar o arquivo.",
        default: ""
    },
    protonUsername: {
        type: OptionType.STRING,
        description: "Usuário da conta ProtonVPN. A sessão fica somente na pasta privada do plugin.",
        default: ""
    },
    protonCountry: {
        type: OptionType.STRING,
        description: "Países Proton preferidos, em códigos de duas letras separados por vírgula. Vazio deixa o Proton escolher.",
        default: "",
        isValid: (value: string) => value.trim() === "" || value.trim().split(",").every(part => /^[A-Za-z]{2}$/.test(part.trim()))
            || "Use códigos de país de duas letras, por exemplo US, NL."
    },
    protonFreeOnly: {
        type: OptionType.BOOLEAN,
        description: "Usar somente servidores gratuitos na seleção automática do Proton.",
        default: true
    },
    protonAutoPing: {
        type: OptionType.BOOLEAN,
        description: "Escolher primeiro servidores Proton com menor latência.",
        default: true
    },
    protonExcludeFreeMexico: {
        type: OptionType.BOOLEAN,
        description: "Evitar rotas grátis do México na escolha automática (Windows). Desligado por padrão desde que o WireSock 3.8.2 corrigiu o envio de arquivos nelas; ligue se essas rotas derem problema.",
        default: false
    }
});

interface PluginVpnStatus {
    streamTunnelPaused?: boolean;
    state: VpnState | string;
    managedConflict?: boolean;
    platform?: VpnPlatform | string;
    architecture?: string;
    owned?: boolean;
    active: boolean;
    generation?: number;
    discordPid?: number | null;
    profilePath?: string | null;
    configPath?: string | null;
    namespace?: string | null;
    interfaceName?: string | null;
    requiresRelaunch?: boolean;
    dependencies?: string[];
    externalReason: string | null;
    lastDiagnostic: { detail: string; ok?: boolean; kind?: string } | null;
    message: string;
    sessionStorage?: "safe-storage" | "file" | "memory-only";
    /** Rota do perfil ativo (o plugin novo envia; uma versão antiga do plugin deixa ausente). */
    route?: VpnRouteInfo | null;
}

function VpnPanel() {
    const { vpnMode, customConfigPath, protonCountry, protonFreeOnly, protonAutoPing, automaticStreamTunnel } = settings.use(["vpnMode", "customConfigPath", "protonCountry", "protonFreeOnly", "protonAutoPing", "automaticStreamTunnel"]);
    const customMode = vpnMode === "custom";
    const [status, setStatus] = useState<PluginVpnStatus | null>(null);
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [twoFactorCode, setTwoFactorCode] = useState("");
    const [busy, setBusy] = useState(false);
    const [optimizing, setOptimizing] = useState(false);
    const [loginActive, setLoginActive] = useState(false);
    const [loginCancelRequested, setLoginCancelRequested] = useState(false);
    const [session, setSession] = useState<ProtonSessionCheck | null>(null);
    const [loginError, setLoginError] = useState<string | null>(null);
    const [optimizationError, setOptimizationError] = useState<string | null>(null);
    const [optimizationNotice, setOptimizationNotice] = useState("pronta para otimizar");
    const mountedRef = React.useRef(false);
    const usernameRef = React.useRef("");
    const refreshRequestRef = React.useRef(0);
    const sessionRequestRef = React.useRef(0);
    const checkedUsernameRef = React.useRef("");
    const loginRequestIdRef = React.useRef<string | null>(null);
    const passwordRef = React.useRef<HTMLInputElement | null>(null);
    const routeSelectionActive = !customMode && session?.valid === true;
    const routeSelection = useProtonRouteSelection({
        active: routeSelectionActive,
        account: username,
        country: protonCountry,
        freeOnly: protonFreeOnly !== false,
        autoPing: protonAutoPing !== false,
    });

    // A sessão é verificada uma vez por conta: a lista manual só existe com
    // sessão Proton válida e não vale a pena spawnar o helper a cada refresh.
    const checkSession = async (value: string) => {
        const native = Native;
        if (!native || !value.trim()) {
            setSession(null);
            return;
        }
        const request = ++sessionRequestRef.current;
        try {
            const result = await native.checkProtonSession(value.trim()) as ProtonSessionCheck;
            if (mountedRef.current && request === sessionRequestRef.current) setSession(result);
        } catch {
            if (mountedRef.current && request === sessionRequestRef.current) {
                setSession({ valid: false, code: "UNKNOWN", error: "Não foi possível verificar a sessão Proton." });
            }
        }
    };

    const refresh = async () => {
        if (!Native) return;
        const request = ++refreshRequestRef.current;
        const isCurrent = () => mountedRef.current && request === refreshRequestRef.current;
        try {
            const [nextStatus, saved] = await Promise.all([Native.getVpnStatus(), Native.getProtonSettings()]);
            if (!isCurrent()) return;
            setStatus(nextStatus as PluginVpnStatus);
            const savedRecord = saved as { protonUsername?: unknown; sessionUsername?: unknown };
            const savedUsername = typeof savedRecord.protonUsername === "string" && savedRecord.protonUsername
                ? savedRecord.protonUsername
                : savedRecord.sessionUsername;
            if (!usernameRef.current && typeof savedUsername === "string" && savedUsername) {
                usernameRef.current = savedUsername;
                setUsername(savedUsername);
            }
            const checkTarget = typeof savedUsername === "string" && savedUsername ? savedUsername : "";
            if (checkTarget && checkedUsernameRef.current !== checkTarget) {
                checkedUsernameRef.current = checkTarget;
                void checkSession(checkTarget);
            }
            // A sessão de medição é única no processo: acompanhar o snapshot
            // mantém o painel coerente quando o assistente faz outra descoberta.
            void routeSelection.refresh();
        } catch (error) {
            if (isCurrent()) recordRendererError("Falha ao ler o estado da VPN do plugin", error);
        }
    };

    useEffect(() => {
        mountedRef.current = true;
        void refresh();
        const timer = setInterval(() => void refresh(), 5_000);
        return () => {
            mountedRef.current = false;
            refreshRequestRef.current++;
            const activeRequestId = loginRequestIdRef.current;
            loginRequestIdRef.current = null;
            if (activeRequestId && typeof Native?.cancelProtonLogin === "function") {
                void Promise.resolve(Native.cancelProtonLogin(activeRequestId)).catch(error => recordRendererError("Falha ao cancelar login Proton ao desmontar o painel", error));
            }
            clearInterval(timer);
        };
    }, []);

    const call = async (operation: () => Promise<unknown>, successMessage?: string) => {
        if (busy) return;
        setBusy(true);
        try {
            const result = await operation() as { success?: boolean; error?: string; message?: string; warning?: string };
            if (!mountedRef.current) return;
            if (result.success === false) throw new Error(result.error || result.message || "Operação VPN recusada.");
            // O aviso acompanha uma operação que deu certo, como o logout da Proton que não apagou a
            // cópia do perfil no ProgramData: vai junto da mensagem de sucesso, no mesmo toast.
            if (successMessage) showToast(result.warning ? `${successMessage} ${result.warning}` : successMessage, "success");
            await refresh();
        } catch (error) {
            if (mountedRef.current) showToast(`GoLiveBypass: ${error instanceof Error ? error.message : String(error)}`, "failure");
        } finally {
            if (mountedRef.current) setBusy(false);
        }
    };
    const selectCustomConfig = async () => {
        if (!Native || busy || optimizing || typeof Native.selectWireGuardConfig !== "function") return;
        setBusy(true);
        try {
            const result = await Native.selectWireGuardConfig() as {
                success?: boolean;
                cancelled?: boolean;
                path?: string;
                error?: string;
            };
            if (!mountedRef.current || result.cancelled) return;
            if (result.success !== true || typeof result.path !== "string" || !result.path) {
                throw new Error(result.error || "Não foi possível importar a configuração WireGuard.");
            }
            settings.store.customConfigPath = result.path;
            showToast("Configuração WireGuard importada.", "success");
            await refresh();
        } catch (error) {
            if (mountedRef.current) showToast(`GoLiveBypass: ${error instanceof Error ? error.message : String(error)}`, "failure");
        } finally {
            if (mountedRef.current) setBusy(false);
        }
    };


    const login = async () => {
        if (!Native || busy || optimizing) return;
        const requestId = `plugin-panel-login-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        loginRequestIdRef.current = requestId;
        setLoginActive(true);
        setLoginCancelRequested(false);
        setLoginError(null);
        setBusy(true);
        try {
            const result = await Native.loginProton({ username, password, twoFactorCode, requestId });
            if (!mountedRef.current) return;
            if (!result.success) {
                // Mesma apresentação do assistente: código estruturado manda e
                // só a credencial rejeitada devolve o foco para a senha.
                const presentation = protonLoginPresentation(result);
                setLoginError(presentation.message);
                if (presentation.focusPassword) passwordRef.current?.focus();
                return;
            }
            setLoginError(null);
            checkedUsernameRef.current = "";
            setPassword("");
            setTwoFactorCode("");
            showToast(
                result.persisted === false
                    ? "Sessão Proton ativa nesta execução do Discord; esta máquina não guarda a sessão e o login será pedido de novo ao reiniciar."
                    : "Sessão Proton salva na pasta privada do plugin.",
                "success"
            );
            await refresh();
        } catch (error) {
            if (mountedRef.current) {
                setLoginError(safeDiagnosticDetail(error || "Não foi possível concluir o login Proton.", 240));
            }
        } finally {
            if (loginRequestIdRef.current === requestId) loginRequestIdRef.current = null;
            if (mountedRef.current) {
                setLoginActive(false);
                setLoginCancelRequested(false);
            }
            if (mountedRef.current) setBusy(false);
        }
    };

    const cancelLogin = () => {
        const activeRequestId = loginRequestIdRef.current;
        if (!activeRequestId || loginCancelRequested || typeof Native?.cancelProtonLogin !== "function") return;
        setLoginCancelRequested(true);
        setPassword("");
        setTwoFactorCode("");
        void Promise.resolve(Native.cancelProtonLogin(activeRequestId)).catch(error => recordRendererError("Falha ao cancelar login Proton", error));
    };

    const optimize = async () => {
        if (!Native || busy || optimizing) return;
        setOptimizing(true);
        setOptimizationError(null);
        try {
            const result = await Native.optimizeProtonRoute({
                requestId: `plugin-${Date.now()}`,
                speedTest: true,
                country: settings.store.protonCountry,
                freeOnly: settings.store.protonFreeOnly,
                autoPing: settings.store.protonAutoPing
            });
            if (!mountedRef.current) return;
            if (!result.success) {
                // A falha fica junto da ação automática; a lista manual continua
                // disponível logo abaixo, sem esconder as rotas já medidas. O
                // orçamento cobre a sonda estendida anexada pelo helper.
                setOptimizationError(safeDiagnosticDetail(result.error || "Não foi possível otimizar a rota Proton.", 500));
                setOptimizationNotice("otimização falhou; escolha uma rota na lista");
                routeSelection.measureCatalogIfEmpty();
                return;
            }
            setOptimizationNotice("rota Proton preparada");
            showToast(
                status?.active
                    ? "Rota Proton preparada e aplicada na sessão ativa do Discord."
                    : "Rota Proton preparada. Use \"Ativar agora\" para aplicar a rota; o Discord será reiniciado.",
                "success"
            );
            await refresh();
            await routeSelection.refresh();
        } catch (error) {
            if (mountedRef.current) {
                setOptimizationError(safeDiagnosticDetail(error || "Não foi possível otimizar a rota Proton.", 240));
                setOptimizationNotice("otimização falhou; escolha uma rota na lista");
                routeSelection.measureCatalogIfEmpty();
            }
        } finally {
            if (mountedRef.current) setOptimizing(false);
        }
    };

    useEffect(() => {
        if (!routeSelection.appliedServer) return;
        showToast(`Rota Proton aplicada: ${routeSelection.appliedServer}.`, "success");
        void refresh();
    }, [routeSelection.appliedServer]);

    if (!Native) return <Paragraph>A parte desktop do plugin não está disponível nesta instalação.</Paragraph>;

    const statusLabel = status?.active ? `Ativa · ${status.message}` : status?.message || "Consultando o estado da VPN…";
    const platformLabel = status?.platform === "linux"
        ? `Linux ${status.architecture || "x64"}`
        : status?.platform === "windows"
            ? `Windows ${status.architecture || "x64"}`
            : status?.platform === "unsupported"
                ? `Plataforma não suportada (${status.architecture || "arquitetura incompatível"})`
                : "Plataforma desconhecida";

    const missingDependencies = Boolean(status?.dependencies && status.dependencies.length > 0);
    const requiresRelaunch = Boolean(status?.requiresRelaunch);
    const isAuthorizing = status?.state === "authorizing";
    const isBlockedExternal = status?.state === "blocked_external";
    const isRecoveryRequired = status?.state === "recovery_required";
    const isDependencyMissing = status?.state === "dependency_missing" || missingDependencies;
    const isUnsupported = status?.platform === "unsupported";

    const activationBlockReason = isUnsupported
        ? (status?.externalReason || "Plataforma não suportada")
        : isDependencyMissing
            ? (status?.dependencies?.length ? `Dependências ausentes: ${status.dependencies.join(", ")}` : (status?.externalReason || "Dependências ausentes"))
            : isBlockedExternal && !status?.managedConflict
                ? (status?.externalReason || "Túnel externo ativo")
                : isRecoveryRequired
                    ? "Recuperação de rede pendente"
                    : requiresRelaunch
                        ? "Reinicialização necessária"
                        : null;

    const canActivate = Boolean(status && !busy && !optimizing && !routeSelection.applyingServer && !status.active && !activationBlockReason);

    const isFlatpak = Boolean(
        (status?.externalReason && /flatpak/i.test(status.externalReason))
        || status?.dependencies?.some(d => /flatpak/i.test(d))
    );

    return (
        <section aria-label="Painel de controle da VPN do GoLiveBypass">
            <Paragraph><strong>VPN do plugin</strong> — {statusLabel} ({platformLabel})</Paragraph>
            {status?.streamTunnelPaused && (
                <Paragraph>{automaticStreamTunnel
                    ? "Túnel pausado automaticamente. O Discord usa a conexão direta; o túnel será retomado antes de transmitir ou assistir a outra live."
                    : "Túnel pausado. O Discord usa a conexão direta; ative a VPN no painel para voltar ao túnel."}</Paragraph>
            )}
            {isAuthorizing && status?.platform === "linux" && (
                <Paragraph role="status" aria-live="assertive" aria-busy="true">
                    <strong>Autorização necessária:</strong> Uma janela do sistema solicitará a senha administrativa. Informe a senha do sistema, não a senha da conta Proton.
                </Paragraph>
            )}

            {isBlockedExternal && (
                <Paragraph role="alert" aria-live="polite">
                    <strong>Túnel externo detectado:</strong> {status?.externalReason || "WireSock ou túnel externo detectado. O plugin não vai pará-lo nem assumir seu túnel."}
                </Paragraph>
            )}

            {isRecoveryRequired && (
                <Paragraph role="alert" aria-live="assertive">
                    <strong>Recuperação necessária:</strong> A última limpeza não foi confirmada. Restaure a rede antes de tentar nova ativação.
                </Paragraph>
            )}

            {isDependencyMissing && (
                <Paragraph role="alert" aria-live="polite">
                    <strong>Dependências ausentes:</strong> {status?.dependencies?.length ? status.dependencies.join(", ") : (status?.externalReason || "Dependências de rede não encontradas")}. No Linux, certifique-se de que <code>iproute2</code>, <code>wireguard-tools</code>, <code>pkexec</code> e o módulo WireGuard do kernel em execução estão disponíveis; depois de atualizar o kernel, reinicie antes de tentar novamente.
                </Paragraph>
            )}

            {isFlatpak && (
                <Paragraph role="note" aria-live="polite">
                    <strong>Ambiente Flatpak:</strong> O cliente precisa de permissão para executar comandos no host via <code>flatpak-spawn --host</code>. Se necessário, execute: <code>flatpak override --user --talk-name=org.freedesktop.Flatpak &lt;app-id&gt;</code>.
                </Paragraph>
            )}

            {requiresRelaunch && (
                <Paragraph role="status" aria-live="polite">
                    <strong>Relaunch necessário:</strong> O namespace de rede da VPN está preparado, mas este processo do Discord ainda está fora dele. Reinicie o cliente para que o Discord entre no namespace isolado.
                </Paragraph>
            )}

            {status?.lastDiagnostic && !status.lastDiagnostic.ok && (
                <Paragraph role="status" aria-live="polite">
                    <strong>Diagnóstico:</strong> {status.lastDiagnostic.detail}
                </Paragraph>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {customMode ? (
                    <>
                        <Paragraph>{typeof customConfigPath === "string" && customConfigPath.trim() ? "Modo personalizado: arquivo WireGuard importado; nenhum login Proton é necessário." : "Modo personalizado: selecione um arquivo WireGuard para continuar."}</Paragraph>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                            <Button onClick={() => void selectCustomConfig()} disabled={busy || optimizing}>
                                {typeof customConfigPath === "string" && customConfigPath.trim() ? "Trocar arquivo .conf" : "Selecionar arquivo .conf"}
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        {status?.sessionStorage === "memory-only" && (
                            <Paragraph role="note" aria-live="polite">
                                <strong>Esta máquina não guarda a sessão:</strong> o armazenamento seguro do sistema (Secret Service/libsecret) não está disponível, então a sessão Proton vale só enquanto o Discord estiver aberto e o login será pedido de novo depois de reiniciá-lo.
                            </Paragraph>
                        )}
                        <TextInput value={username} onChange={value => {
                            if (!protonUsernamesMatch(value, username)) {
                                checkedUsernameRef.current = "";
                                setSession(null);
                                setLoginError(null);
                                setPassword("");
                                setTwoFactorCode("");
                            }
                            usernameRef.current = value;
                            setUsername(value);
                        }} placeholder="Usuário ProtonVPN" aria-label="Usuário ProtonVPN" disabled={busy || optimizing} />
                        <TextInput inputRef={passwordRef} value={password} onChange={setPassword} placeholder="Senha ProtonVPN" aria-label="Senha ProtonVPN" type="password" disabled={busy || optimizing} />
                        <TextInput value={twoFactorCode} onChange={setTwoFactorCode} placeholder="Código 2FA (se solicitado)" aria-label="Código 2FA (se solicitado)" disabled={busy || optimizing} />
                        {loginError && <Paragraph role="alert" aria-live="assertive"><strong>{loginError}</strong></Paragraph>}
                        {!session && !loginError && !!username.trim() && <Paragraph role="status" aria-live="polite">Verificando a sessão Proton…</Paragraph>}
                        {session?.valid === true && <Paragraph><strong>Sessão válida</strong>{session.expiresIn ? ` · expira ${session.expiresIn}` : ""}. A lista de rotas abaixo já usa esta conta.</Paragraph>}
                        {session && !session.valid && <Paragraph role="status" aria-live="polite"><strong>{protonSessionStatusTitle(session.code)}</strong>{protonSessionStatusDetail(session)}</Paragraph>}
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                            {loginActive ? <Button onClick={cancelLogin} disabled={loginCancelRequested}>{loginCancelRequested ? "Cancelando…" : "Cancelar login"}</Button> : <Button onClick={() => void login()} disabled={busy || optimizing || !username.trim()}>Entrar no Proton</Button>}{" "}
                            <Button onClick={() => void call(async () => {
                                const result = await Native.logoutProton();
                                // Sair invalida a sessão: catálogo, medição e seleção
                                // pendente são cancelados e apagados da interface.
                                checkedUsernameRef.current = "";
                                sessionRequestRef.current++;
                                setSession(null);
                                return result;
                            }, "Sessão Proton removida.")} disabled={busy || optimizing || Boolean(routeSelection.applyingServer)}>Sair</Button>
                        </div>
                        <ProtonRouteSelection
                            routes={routeSelection.routes}
                            recommendedServer={routeSelection.recommendedServer}
                            discovery={routeSelection.discovery}
                            optimization={{
                                active: optimizing,
                                label: vpnRouteStateLabel({ status, optimizing, optimizationNotice }),
                                error: optimizationError,
                            }}
                            applyingServer={routeSelection.applyingServer}
                            selectionError={routeSelection.selectionError}
                            lockedReason={routeSelectionActive
                                ? null
                                : session && !session.valid
                                    ? `${protonSessionStatusTitle(session.code)}${protonSessionStatusDetail(session)}`
                                    : "Entre na sua conta Proton para listar as rotas."}
                            emptyMessage={routeSelection.discovery.active
                                ? "Buscando rotas Proton e medindo ping…"
                                : "Nenhuma rota Proton foi catalogada. Otimize automaticamente ou use \"Buscar rotas novamente\"."}
                            activeRoute={status?.route ?? null}
                            routeActive={Boolean(status?.active)}
                            onOptimize={() => void optimize()}
                            onDiscover={routeSelection.restart}
                            onSelect={routeSelection.select}
                            onCancelSelection={routeSelection.cancelSelection}
                        />
                    </>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    {requiresRelaunch ? (
                        <Button
                            onClick={() => void call(() => (typeof Native?.restartDiscord === "function" ? Native.restartDiscord() : Native.enable()), "Reiniciando Discord no namespace…")}
                            disabled={busy || optimizing || Boolean(routeSelection.applyingServer)}
                        >
                            Reiniciar Discord no namespace
                        </Button>
                    ) : (
                        <Button
                            onClick={() => void call(() => Native.enable())}
                            disabled={!canActivate}
                            title={activationBlockReason || undefined}
                        >
                            {activationBlockReason ? `Ativar agora (${activationBlockReason})` : "Ativar agora"}
                        </Button>
                    )}{" "}
                    <Button onClick={() => void call(() => Native.restoreNetwork(), "Rede restaurada.")} disabled={busy || optimizing || Boolean(routeSelection.applyingServer)}>Restaurar rede</Button>{" "}
                    <Button onClick={() => void call(() => Native.testWireGuardConfig(customConfigPath))} disabled={busy || optimizing || Boolean(routeSelection.applyingServer)}>Testar .conf</Button>{" "}
                    <Button onClick={openBugReport}>Reportar bug</Button>
                </div>
            </div>
            <Paragraph>
                {status?.platform === "linux"
                    ? `Linux ${status.architecture || "x64"}: isolamento por network namespace dedicado (ip netns exec), mantendo o restante do sistema na rota normal. Probes de rota são apenas diagnóstico de conectividade e não comprovam localização geográfica.`
                    : status?.platform === "windows"
                        ? `Windows ${status.architecture || "x64"}: o túnel usa AllowedApps somente para o executável do Discord e o Update.exe. Probes de rota são apenas diagnóstico de conectividade e não comprovam localização geográfica.`
                        : status?.platform === "unsupported"
                            ? `Plataforma não suportada (${status?.platform || "desconhecido"} ${status?.architecture || ""}). O plugin suporta Windows x64 e Linux x64.`
                            : "Isolamento por processo (AllowedApps no Windows x64 ou network namespace no Linux x64). Probes de rota são apenas diagnósticos de conectividade e não comprovam localização geográfica."}
            </Paragraph>
        </section>
    );
}

function forcedRegion() {
    const region = settings.store.voiceRegion;
    if (typeof region !== "string") return null;

    const trimmed = region.trim();
    return trimmed === AUTOMATIC ? null : trimmed;
}

function forceRegion() {
    if (original !== undefined) return;

    const store = RTCRegionStore;
    if (typeof store.getPreferredRegion !== "function"
        || typeof store.getPreferredRegions !== "function"
        || typeof store.shouldIncludePreferredRegion !== "function") {
        showToast("GoLiveBypass could not find Discord's region picker, so your call region is untouched.", "failure");
        return;
    }

    const saved: RegionStore = {
        getPreferredRegion: store.getPreferredRegion,
        getPreferredRegions: store.getPreferredRegions,
        shouldIncludePreferredRegion: store.shouldIncludePreferredRegion
    };

    store.getPreferredRegion = function () {
        return forcedRegion() ?? saved.getPreferredRegion.call(this);
    };

    store.getPreferredRegions = function () {
        const forced = forcedRegion();
        const ranked = saved.getPreferredRegions.call(this);
        return forced === null ? ranked : [forced, ...(ranked ?? []).filter(region => region !== forced)];
    };

    store.shouldIncludePreferredRegion = function () {
        return forcedRegion() !== null || saved.shouldIncludePreferredRegion.call(this);
    };

    original = saved;
}

function restoreRegion() {
    if (original === undefined) return;

    RTCRegionStore.getPreferredRegion = original.getPreferredRegion;
    RTCRegionStore.getPreferredRegions = original.getPreferredRegions;
    RTCRegionStore.shouldIncludePreferredRegion = original.shouldIncludePreferredRegion;
    original = undefined;
}

function videoIsBlocked() {
    const user = UserStore.getCurrentUser();
    if (user == null) return false;

    const assignment = ApexExperimentStore.getServerAssignment("user", user.id, VIDEO_GUARD);
    if (assignment === null || typeof assignment !== "object") return false;

    // As duas variacoes do experimento desligam video; o balde de controle nao tem nenhuma
    // delas. Ler supportsInApp aqui seria inutil: o patch do plugin deixa esse valor sempre
    // verdadeiro, e a checagem nunca detectaria bloqueio nenhum.
    const { variantId } = assignment as { variantId?: unknown; };
    return variantId === 1 || variantId === 2;
}

// O Logger do Vencord so aparece no console do DevTools, que ninguem abre para relatar um
// problema. Isto vai para o mesmo arquivo do processo principal, entao o registro conta a
// historia inteira num lugar so.
function record(message: string) {
    logger.info(message);
    if (typeof Native?.logFromRenderer === "function") {
        void Native.logFromRenderer(message).catch(() => {
            // Sem o registro em arquivo ainda resta o console; nao vale quebrar o fluxo por isso.
        });
    }
}
function recordRendererError(message: string, error?: unknown) {
    logger.error(message, error);
    if (typeof Native?.logFromRenderer !== "function") return;
    const detail = error instanceof Error ? error.message : error == null ? "" : String(error);
    const payload = `[error][renderer] ${message}${detail ? `: ${detail}` : ""}`;
    void Native.logFromRenderer(payload).catch(() => {
        // Sem o processo principal, o logger do Vencord continua sendo a saída local.
    });
}

// O que so o renderer enxerga. Sem isto o arquivo mostraria qual saida subiu, mas nunca se o
// servidor aceitou, que e a pergunta que importa.
function recordSession() {
    const user = UserStore.getCurrentUser();
    const assignment = user == null ? "sem usuario" : ApexExperimentStore.getServerAssignment("user", user.id, VIDEO_GUARD);

    record(`sessao aberta | atribuicao do video guard: ${JSON.stringify(assignment)}`);
    record(`  o cliente aceita video? supports ${ask(MediaEngineStore, "supports", "VIDEO")} | supportsInApp ${ask(MediaEngineStore, "supportsInApp", "VIDEO")} | desktop ${ask(MediaEngineStore, "supportsInApp", "DESKTOP_CAPTURE")}`);
    record(`  regiao preferida ${ask(RTCRegionStore, "getPreferredRegion")} | lista ${JSON.stringify(ask(RTCRegionStore, "getPreferredRegions"))} | override instalado ${original !== undefined}`);
}

function reportSession() {
    recordSession();
    if (!Native) return;

    // A conexão do gateway não muda a rota: o túnel WireGuard já nasceu antes do
    // Discord conectar e continua isolado por aplicativo. Este registro é somente
    // diagnóstico e não tenta recarregar ou trocar a saída no meio da mídia.
    Native.getVpnStatus().then(status => {
        record(`sessao aberta | VPN ${status.state} | ativa ${status.active} | ownership ${status.owned}`);
        if (videoIsBlocked()) record("o servidor ainda reporta o guard de video; nenhuma troca automatica de rede foi feita");
    }).catch(error => recordRendererError("Falha ao consultar a VPN do plugin", error));
}

function ask(store: object, method: string, ...args: unknown[]) {
    const fn = (store as DiagnosticStore)[method];
    if (typeof fn !== "function") return "metodo ausente";

    try {
        return (fn as (...a: unknown[]) => unknown).apply(store, args) ?? null;
    } catch (error) {
        return `erro: ${error instanceof Error ? error.message : String(error)}`;
    }
}

function readStore(store: object, method: string) {
    const fn = (store as DiagnosticStore)[method];
    if (typeof fn !== "function") return { known: false as const, value: null };

    try {
        return { known: true as const, value: (fn as () => unknown).call(store) };
    } catch {
        return { known: false as const, value: null };
    }
}

function collectionCount(value: unknown): number | null {
    if (Array.isArray(value)) return value.length;
    if (value instanceof Set || value instanceof Map) return value.size;
    if (value !== null && typeof value === "object") {
        try {
            return Object.keys(value).length;
        } catch {
            return null;
        }
    }
    return null;
}

function observationText(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const clean = value.trim().replace(/[|\r\n]+/g, "_").slice(0, 200);
    return clean || null;
}

function observationHostname(value: unknown): string | null {
    const raw = observationText(value);
    if (!raw) return null;
    try {
        return new URL(raw.includes("://") ? raw : `https://${raw}`).hostname || null;
    } catch {
        return raw;
    }
}

function readObservationText(store: object, method: string): string | null {
    const result = readStore(store, method);
    return result.known ? observationText(result.value) : null;
}

function readObservationHostname(store: object, method: string): string | null {
    const result = readStore(store, method);
    return result.known ? observationHostname(result.value) : null;
}

function configuredStreamRegion(): string | null {
    const configured = settings.store.streamRegion;
    return typeof configured === "string" && configured.trim() !== AUTOMATIC
        ? observationText(configured)
        : null;
}

// Guarda especifica para o falso "transmitindo"/erro 2001 visto no fogo da
// beta 13. Nao tenta inferir fps nem fechar sockets: as stores do renderer so
// provam que a UI afirma uma Live e se a conexao nativa de stream chegou a
// existir. Dado ausente falha fechado; a unica acao e um aviso manual.
function pollStreamClaimOnce() {
    const claimed = readStore(ApplicationStreamingStore, "getCurrentUserActiveStream");
    const visibleStreams = readStore(ApplicationStreamingStore, "getAllActiveStreams");
    const nativeKeys = readStore(StreamRTCConnectionStore, "getAllActiveStreamKeys");

    const senderClaimed = !claimed.known ? null : normalizeStreamClaim(claimed.value);
    if (senderClaimed === false) lastSelectedStreamRegion = null;
    const now = Date.now();
    const observation: StreamObservation = {
        now,
        senderClaimed,
        visibleStreamCount: visibleStreams.known ? collectionCount(visibleStreams.value) : null,
        nativeStreamCount: nativeKeys.known ? collectionCount(nativeKeys.value) : null,
        voiceState: readObservationText(RTCConnectionStore, "getState"),
        voiceHostname: readObservationHostname(RTCConnectionStore, "getHostname"),
        selectedRegion: lastSelectedStreamRegion ?? configuredStreamRegion(),
    };
    const observationDecision = evaluateStreamObservation(observation);
    lastStreamObservation = {
        status: observationDecision.status,
        visibleStreamCount: observation.visibleStreamCount,
        nativeStreamCount: observation.nativeStreamCount,
    };
    if (observationDecision.key !== lastStreamObservationKey) {
        lastStreamObservationKey = observationDecision.key;
        record(
            `stream.observation | status=${observationDecision.status}` +
            ` claimed=${observation.senderClaimed ?? "unknown"}` +
            ` visible=${observation.visibleStreamCount ?? "unknown"}` +
            ` native=${observation.nativeStreamCount ?? "unknown"}` +
            ` voice_state=${observation.voiceState ?? "unknown"}` +
            ` voice_host=${observation.voiceHostname ?? "unknown"}` +
            ` selected_region=${observation.selectedRegion ?? "automatic"}`
        );
    }

    const nativeStreamCount = nativeKeys.known ? collectionCount(nativeKeys.value) : null;
    const decision = evaluateStreamClaim({
        now, senderClaimed, nativeStreamCount
    }, streamClaimState);

    streamClaimState = decision.state;
    const previousStatus = streamClaimStatus;
    streamClaimStatus = decision.status;

    if (decision.warn) {
        record("stream.guard | UI afirma transmissao, mas nenhuma conexao nativa apareceu em 30s; possivel erro 2001, sem acao automatica");
        showToast(
            "GoLiveBypass: Discord says you're streaming, but no native Live connection appeared (possible error 2001). Stop the false Live, reload with Ctrl+R, then start it again.",
            "failure"
        );
    } else if (previousStatus.startsWith("failed") && decision.status === "healthy") {
        record("stream.guard | conexao nativa apareceu depois do aviso; estado recuperado");
    }
}

function pollStreamClaim() {
    try {
        pollStreamClaimOnce();
        streamClaimProbeFailed = false;
    } catch (error) {
        // Watchdog e diagnostico: uma mudanca de store nunca pode derrubar o
        // renderer. Registra uma vez e continua tentando nos proximos ciclos.
        if (!streamClaimProbeFailed)
            recordRendererError("Failed to inspect the native stream state", error);
        streamClaimProbeFailed = true;
    }
}

function showStreamTunnelFeedback(text: string, kind: PluginToastKind = "message") {
    const now = Date.now();
    const previous = streamTunnelToastTimes.get(text);
    if (previous !== undefined && now - previous < 3_000) return;
    streamTunnelToastTimes.set(text, now);
    showToast(text, kind, { duration: kind === "message" ? 8_000 : 5_000 });
}

/**
 * O Vencord e o Equicord não param um plugin com patches quando ele é desativado nas configurações:
 * só marcam `enabled` e pedem o reinício do Discord. Até lá os patches seguem passando as lives pelo
 * AST, que confere a mesma marca que o processo principal lê. Ela fica fora das opções do plugin,
 * daí o Reflect.get.
 */
function pluginEnabled(): boolean {
    return Reflect.get(settings.store, "enabled") === true;
}

/**
 * O modo de arquivo WireGuard sem o arquivo importado: a VPN do plugin não tem o que iniciar, e a live
 * sai como sem o AST, sem aviso nem pedido ao processo principal. A conta Proton é conferida na hora da
 * live, por protonAccountCheck.
 */
function customVpnFileMissing(): boolean {
    const { vpnMode, customConfigPath } = settings.store;
    return vpnMode === "custom" && !(typeof customConfigPath === "string" && customConfigPath.trim());
}

/**
 * A conta Proton fica só na cópia das configurações do processo principal: o login grava o usuário lá, e
 * a próxima opção salva no renderer a sobrescreve sem ele. Por isso, no modo Proton, o AST pergunta a ele
 * antes do aviso de preparação. Sem a conta, a VPN do plugin não tem o que iniciar. Null quando não há o
 * que perguntar. Sem a resposta, quem decide é a preparação.
 */
function protonAccountCheck(): Promise<boolean> | null {
    if (settings.store.vpnMode === "custom" || typeof Native?.getProtonSettings !== "function") return null;
    return Native.getProtonSettings().then(saved => {
        const record = saved as { mode?: unknown; protonUsername?: unknown; sessionUsername?: unknown };
        return record.mode === "custom"
            || [record.protonUsername, record.sessionUsername].some(value => typeof value === "string" && value.trim() !== "");
    }, () => true);
}

// O AST só segura os pedidos de live no desktop Windows, com o plugin ativado, a opção marcada e a VPN
// do plugin com o que iniciar.
function streamTunnelWanted(): boolean {
    return !IS_WEB && navigator.platform.startsWith("Win") && pluginEnabled()
        && settings.store.automaticStreamTunnel !== false && !customVpnFileMissing();
}

// E com o prepareStreamTunnel na bridge. A janela recarregada depois de uma atualização, sem reiniciar o
// Discord, roda sobre a bridge da versão anterior, que pode não ter essa função.
function streamTunnelActive(): boolean {
    return streamTunnelWanted() && typeof Native?.prepareStreamTunnel === "function";
}

function pollStreamTunnel() {
    try {
        const enabled = pluginEnabled();
        const automatic = settings.store.automaticStreamTunnel !== false;
        // A troca de ligado para desligado, da opção ou do plugin desativado sem reiniciar, revoga a
        // permissão do AST. As duas na mesma leitura revogam uma vez só.
        const release = (!automatic && !streamTunnelControlReleased) || (!enabled && !streamTunnelPluginReleased);
        streamTunnelControlReleased = !automatic;
        streamTunnelPluginReleased = !enabled;
        if (release && typeof Native?.releaseStreamTunnelControl === "function") {
            void Native.releaseStreamTunnelControl().catch(error => {
                recordRendererError("Falha ao revogar o controle do túnel da live", error);
            });
        }
        // O plugin desativado sem reiniciar conta como a opção desmarcada: não pede pausa.
        if (!enabled || !automatic) {
            streamTunnelSessions.resetObservation();
            return;
        }
        if (typeof Native?.pauseStreamTunnel !== "function") {
            streamTunnelSessions.resetObservation();
            return;
        }
        const active = readStore(ApplicationStreamingStore, "getCurrentUserActiveStream");
        const connections = readStore(StreamRTCConnectionStore, "getRTCConnections");
        if (streamTunnelGateway.isPreparing()) {
            streamTunnelSessions.resetObservation();
            return;
        }
        const key = streamTunnelSessions.observe(
            active.known ? active.value : undefined,
            UserStore.getCurrentUser()?.id,
            connections.known ? connections.value : undefined,
            Date.now()
        );
        if (!key) return;
        const generation = pluginLifecycleGeneration;
        const revision = streamTunnelFeedbackRevision;
        void Native.pauseStreamTunnel(key).then(result => {
            if (generation !== pluginLifecycleGeneration || revision !== streamTunnelFeedbackRevision || result.suppressed) return;
            if (result.success) {
                showStreamTunnelFeedback("AST: túnel desligado. Sua call voltou à conexão direta.", "success");
                return;
            }
            showToast(result.error || "Não consegui pausar o túnel da live. Confira o painel VPN.", "failure");
        }).catch(error => {
            if (generation !== pluginLifecycleGeneration || revision !== streamTunnelFeedbackRevision) return;
            recordRendererError("Falha ao pausar o túnel da live", error);
            showToast("AST: não consegui desligar o túnel. Confira o painel VPN.", "failure");
        });
    } catch (error) {
        recordRendererError("Falha ao observar a live para o túnel automático", error);
    }
}

/**
 * Espera a sessão do gateway antes de uma live que sai sem a preparação do AST. A retomada que uma
 * preparação descartada deixou pendente vem antes, uma vez, porque o pedido pela conexão aberta antes do
 * túnel pode dar o erro 2001. Uma espera já em curso, de um clique anterior por exemplo, também vale.
 */
async function awaitGatewayWithoutTunnel(): Promise<void> {
    const reconnect = streamTunnelReconnectOwed;
    streamTunnelReconnectOwed = false;
    if (!reconnect && !streamTunnelGateway.isPreparing()) return;
    record(`stream.gateway | aguardando sessão do Discord sem o AST | tunnel_started=${reconnect}`);
    await streamTunnelGateway.prepare(GatewayConnectionStore.getSocket(), FluxDispatcher, reconnect);
    record("stream.gateway | sessão confirmada; liberando pedido da live");
}

// Sem o AST, com o plugin desativado sem reiniciar ou a opção desmarcada, a live sai na hora. Com a
// retomada do gateway pendente ou em curso, ela espera numa sessão do AST, que o encerramento cancela.
function sendStreamWithoutTunnel(key: string, send: () => void) {
    if (!streamTunnelReconnectOwed && !streamTunnelGateway.isPreparing()) return send();
    const generation = pluginLifecycleGeneration;
    void streamTunnelSessions.start(key, async () => {
        await awaitGatewayWithoutTunnel();
        return { success: true };
    }, send).catch(error => {
        if (generation !== pluginLifecycleGeneration) return;
        recordRendererError("Falha ao aguardar o gateway antes da live", error);
        showToast("O Discord não confirmou a reconexão antes da live. Tente de novo.", "failure");
    });
}

/**
 * A opção do AST marcada com a bridge sem ele: a live já saiu pela conexão atual, e o aviso diz como
 * ligar o AST. Uma vez por início do plugin, porque o aviso do início e o do painel seguem valendo, e
 * não a cada reenvio da mesma live. No modo Proton sem a conta, a live sairia sem o AST de qualquer
 * jeito, em silêncio, e o aviso não vem.
 */
function warnStreamTunnelNeedsRestart(): void {
    if (streamTunnelRestartWarned) return;
    const generation = pluginLifecycleGeneration;
    void Promise.resolve(protonAccountCheck()).then(account => {
        if (account === false || streamTunnelRestartWarned || generation !== pluginLifecycleGeneration) return;
        streamTunnelRestartWarned = true;
        showStreamTunnelFeedback("AST: desligado até reiniciar o Discord, pelo botão no painel do plugin ou por Sair do Discord na bandeja. A live seguiu pela conexão atual.", "failure");
    });
}

function requestStreamWithTunnel(key: string, send: () => void) {
    streamTunnelStops.confirm(key);
    if (!streamTunnelActive()) {
        if (Native && streamTunnelWanted()) warnStreamTunnelNeedsRestart();
        return sendStreamWithoutTunnel(key, send);
    }
    const generation = pluginLifecycleGeneration;
    let prepared = false;
    // A resposta do processo principal, que a sessão troca pelo descarte quando a live é cancelada.
    let prepareResult: { tunnelKept?: boolean; error?: string } | null = null;
    void streamTunnelSessions.start(key, async () => {
        // Sem a conta Proton, a live sai como sem o AST, sem aviso nem preparação, depois da retomada do
        // gateway que uma preparação descartada tenha deixado.
        const account = protonAccountCheck();
        if (account && !await account) {
            await awaitGatewayWithoutTunnel();
            return { success: true, suppressed: true };
        }
        prepared = true;
        streamTunnelFeedbackRevision++;
        showStreamTunnelFeedback(key === "own"
            ? "AST: preparando a VPN para iniciar sua live..."
            : "AST: preparando a VPN para assistir à live...");
        // streamTunnelActive() já conferiu o prepareStreamTunnel da bridge.
        const result = await Native!.prepareStreamTunnel();
        prepareResult = result;
        // O processo principal guarda a retomada pendente do gateway quando descarta a live, e a entrega
        // com toda live que ele deixa sair.
        streamTunnelReconnectOwed = !result.success && !result.direct;
        if (generation !== pluginLifecycleGeneration) return result;
        // O pedido descartado não espera o gateway, nem a live que segue sem o AST sem túnel iniciado. A
        // live que sai sem o AST pronto (`direct`) espera como a preparada, e o túnel iniciado ou
        // desconhecido também reconecta o gateway antes dela.
        if ((!result.success && !result.direct) || (result.suppressed && result.tunnelStarted !== true)) return result;
        record(`stream.gateway | aguardando sessão do Discord | tunnel_started=${result.tunnelStarted === true}${result.direct ? " | sem o AST pronto" : ""}`);
        await streamTunnelGateway.prepare(GatewayConnectionStore.getSocket(), FluxDispatcher, result.tunnelStarted === true);
        record("stream.gateway | sessão confirmada; liberando pedido da live");
        return result;
    }, send).then(result => {
        if (generation !== pluginLifecycleGeneration) return;
        // Sem o AST pronto, a live saiu pela conexão atual, e o aviso diz o motivo. A live cancelada
        // durante a preparação não sai, mas, se a preparação deixou o túnel ligado sem a autorização da
        // pausa, a call segue na VPN, e o aviso diz isso, sem a parte da live.
        const kept = result.cancelled === true && prepareResult?.tunnelKept === true;
        if (result.direct || kept) {
            const reason = ((kept ? prepareResult?.error : result.error) || "Não consegui preparar o túnel").trim().replace(/[\s.]+$/, "");
            showStreamTunnelFeedback(kept ? `AST: ${reason}.` : `AST: ${reason}. A live seguiu pela conexão atual.`, "failure");
            return;
        }
        if (result.suppressed) return;
        if (result.success) {
            if (prepared) showStreamTunnelFeedback("AST: conectando a live. Aguarde...");
            return;
        }
        showToast(result.error || "Não consegui preparar o túnel para a live.", "failure");
    }).catch(error => {
        // Sem a resposta do processo principal, o túnel pode ter ligado sem a retomada do gateway.
        streamTunnelReconnectOwed = true;
        if (generation !== pluginLifecycleGeneration) return;
        // A rejeição da preparação e o gateway sem confirmação descartam a live, com o aviso: o estado do
        // túnel e do gateway fica desconhecido, e o pedido pela conexão aberta antes do túnel pode dar o
        // erro 2001.
        recordRendererError("Falha ao preparar o túnel da live", error);
        showToast("Não consegui preparar o túnel para a live. Confira o painel VPN.", "failure");
    });
}

function streamTunnelSessionKey(key: string): string {
    return key.split(":").at(-1) === UserStore.getCurrentUser()?.id ? "own" : key;
}

// O Discord pode pedir para assistir à própria live, com a chave real dela. Esse pedido acompanha o
// STREAM_CREATE, como sem o AST: sai logo depois dele quando o AST ainda o prepara, ou na hora, e é
// descartado junto com ele. Não ganha preparação nem sessão própria, porque o encerramento e a pausa
// tratam essa live como "own".
function watchStreamWithTunnel(key: string, send: () => void) {
    if (streamTunnelSessionKey(key) !== "own") return requestStreamWithTunnel(key, send);
    streamTunnelSessions.follow("own", send, error => recordRendererError("Falha ao assistir à própria live", error));
}

// A chave do Discord vai junto: a sessão da própria live é "own", e a pausa do túnel depois dela pede
// a chave real.
function stopStreamTunnelSession(event: { streamKey?: string }): StreamTunnelStopStatus {
    return event.streamKey ? streamTunnelSessions.stop(streamTunnelSessionKey(event.streamKey), event.streamKey) : "none";
}

// A guarda original do Discord: o encerramento só sai com a sessão do gateway estabelecida ou
// retomando, sem espera nem aviso.
function sendStreamDelete(send: () => void) {
    const { connectionState } = GatewayConnectionStore.getSocket();
    if (connectionState === "SESSION_ESTABLISHED" || connectionState === "RESUMING") send();
}

function stopStreamWithTunnel(key: string, send: () => void) {
    if (!streamTunnelActive()) return sendStreamDelete(send);
    const sessionKey = streamTunnelSessionKey(key);
    // A confirmação do encerramento vem do servidor, que nunca recebeu a live com o pedido removido
    // antes do envio. Nesse caso, também quando o STREAM_STOP chegou antes desta guarda, o
    // encerramento sai pela guarda original, sem esperar a confirmação.
    if (stopStreamTunnelSession({ streamKey: key }) === "unsent") {
        streamTunnelStops.confirm(sessionKey);
        record("stream.stop | pedido da live cancelado antes do envio, encerrando sem esperar confirmação");
        return sendStreamDelete(send);
    }
    const generation = pluginLifecycleGeneration;
    record("stream.stop | aguardando gateway para encerrar a live");
    void streamTunnelStops.request(sessionKey,
        () => streamTunnelGateway.prepare(GatewayConnectionStore.getSocket(), FluxDispatcher, false),
        () => { record("stream.stop | enviando encerramento da live"); send(); }
    ).catch(error => {
        if (generation !== pluginLifecycleGeneration) return;
        recordRendererError("Falha ao encerrar a live", error);
        showToast("O Discord não confirmou o encerramento da live. Confira os logs do GoLiveBypass.", "failure");
    });
}

function startStreamClaimWatch() {
    if (streamClaimTimer !== null) return;
    streamTunnelControlReleased = true;
    streamTunnelPluginReleased = true;
    streamTunnelRestartWarned = false;
    streamClaimState = initialStreamClaimState();
    streamClaimStatus = "idle";
    streamClaimProbeFailed = false;
    lastStreamObservationKey = null;
    lastStreamObservation = null;
    lastSelectedStreamRegion = null;
    pollStreamClaim();
    streamClaimTimer = setInterval(pollStreamClaim, 5_000);
    streamTunnelTimer = setInterval(pollStreamTunnel, 1_000);
}

function stopStreamClaimWatch() {
    if (streamTunnelTimer !== null) clearInterval(streamTunnelTimer);
    streamTunnelTimer = null;
    streamTunnelSessions.clear();
    streamTunnelStops.clear();
    streamTunnelToastTimes.clear();
    streamTunnelFeedbackRevision++;
    streamTunnelGateway.cancel();
    if (streamClaimTimer !== null) clearInterval(streamClaimTimer);
    streamClaimTimer = null;
    streamClaimState = initialStreamClaimState();
    streamClaimStatus = "idle";
    streamClaimProbeFailed = false;
    lastStreamObservationKey = null;
    lastStreamObservation = null;
    lastSelectedStreamRegion = null;
}

// Diagnóstico que só o renderer enxerga: alimenta o relato de bug (campo `session`) e,
// junto do processo principal, o texto copiado pelo comando `/golivebypass`.
function buildRendererDiagnostics() {
    const user = UserStore.getCurrentUser();
    const lines: string[] = ["GoLiveBypass, diagnostico"];

    lines.push("", "== o servidor te bloqueia? ==");
    lines.push(`atribuicao do video guard: ${JSON.stringify(user == null ? "sem usuario" : ask(ApexExperimentStore, "getServerAssignment", "user", user.id, VIDEO_GUARD))}`);

    lines.push("", "== o cliente consegue fazer video? ==");
    lines.push(`supports(VIDEO)          ${ask(MediaEngineStore, "supports", "VIDEO")}`);
    lines.push(`supportsInApp(VIDEO)     ${ask(MediaEngineStore, "supportsInApp", "VIDEO")}`);
    lines.push(`supportsInApp(DESKTOP)   ${ask(MediaEngineStore, "supportsInApp", "DESKTOP_CAPTURE")}`);
    lines.push(`motor de midia pronto    ${ask(MediaEngineStore, "isSupported")}`);

    lines.push("", "== transmissao ==");
    const observation = lastStreamObservation;
    lines.push(`observacao stream        ${observation
        ? `${observation.status} | visiveis ${observation.visibleStreamCount ?? "desconhecido"} | nativas ${observation.nativeStreamCount ?? "desconhecido"}`
        : "sem amostra"}`);
    lines.push(`estado da call           ${ask(RTCConnectionStore, "getState")} em ${ask(RTCConnectionStore, "getHostname")}`);
    lines.push(`guarda UI/conexao nativa ${streamClaimStatus}`);

    lines.push("", "== regiao ==");
    lines.push(`preferida  ${ask(RTCRegionStore, "getPreferredRegion")}`);
    lines.push(`lista      ${JSON.stringify(ask(RTCRegionStore, "getPreferredRegions"))}`);
    lines.push(`override instalado ${original !== undefined}`);

    lines.push("", "== configuracao ==");
    const { vpnMode, customConfigPath, protonUsername, protonCountry, protonFreeOnly, protonAutoPing, voiceRegion, streamRegion } = settings.store;
    lines.push(`VPN "${vpnMode}" | conf personalizada "${customConfigPath ? "definida" : "vazia"}" | usuário Proton "${protonUsername ? "definido" : "vazio"}" | países "${protonCountry}" | somente grátis ${protonFreeOnly} | auto-ping ${protonAutoPing} | região de call "${voiceRegion}" | região de stream "${streamRegion}"`);

    return lines.join("\n");
}

async function buildReport() {
    const lines: string[] = [buildRendererDiagnostics()];

    lines.push("", "== processo principal ==");
    if (!Native) {
        lines.push("indisponivel, o plugin esta rodando sem a parte desktop");
    } else {
        try {
            const status = await Native.getVpnStatus();
            lines.push(`VPN agora: ${status.state} | ativa ${status.active} | ownership ${status.owned} | geração ${status.generation}`);
            if (status.externalReason) lines.push(`motivo externo: ${status.externalReason}`);
            if (status.lastDiagnostic) lines.push(`último diagnóstico: ${status.lastDiagnostic.kind} | ok ${status.lastDiagnostic.ok} | ${status.lastDiagnostic.detail}`);
            lines.push(await Native.getLog() || "sem registros");
        } catch (error) {
            lines.push(`nao consegui falar com o processo principal: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    return lines.join("\n");
}

type BugReportPhase = "idle" | "sending" | "success" | "deduped" | "blocked" | "error";

let bugReportOpen = false;
let bugReportModalKey: string | null = null;
let bugReportModalToken = 0;

function openBugReport() {
    if (bugReportOpen) return;
    bugReportOpen = true;
    const modalToken = ++bugReportModalToken;
    try {
        const modalKey = openModal(props => <BugReportModal modalProps={props} onClosed={() => {
            if (modalToken !== bugReportModalToken) return;
            bugReportOpen = false;
            bugReportModalKey = null;
        }} />);
        if (modalToken === bugReportModalToken && bugReportOpen) bugReportModalKey = modalKey;
    } catch (error) {
        bugReportOpen = false;
        bugReportModalKey = null;
        recordRendererError("Falha ao abrir o relato de bug do GoLiveBypass", error);
    }
}

// Relato manual: nada aqui é disparado por falha, boot ou atualização. O envio é feito
// pela parte nativa, que é a única que conhece o endpoint e o token; o renderer manda
// apenas título, descrição e o diagnóstico que ele mesmo enxerga.
function BugReportModal({ modalProps, onClosed }: { modalProps: RenderModalProps; onClosed: () => void }) {
    const [phase, setPhase] = useState<BugReportPhase>("idle");
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [includeLogs, setIncludeLogs] = useState(true);
    const [feedback, setFeedback] = useState<string | null>(null);
    const [issueUrl, setIssueUrl] = useState<string | null>(null);
    const [blockedSeconds, setBlockedSeconds] = useState(0);
    const disposedRef = React.useRef(false);
    const closedRef = React.useRef(false);
    const headingRef = React.useRef<HTMLHeadingElement | null>(null);

    const closeModal = () => {
        if (closedRef.current) return;
        closedRef.current = true;
        disposedRef.current = true;
        onClosed();
        modalProps.onClose();
    };

    useEffect(() => {
        disposedRef.current = false;
        headingRef.current?.focus({ preventScroll: true });
        return () => { disposedRef.current = true; };
    }, []);

    // Consulta inicial: o carimbo do bloqueio é do servidor, nunca um valor fixo daqui.
    useEffect(() => {
        if (!Native || typeof Native.getBugReportStatus !== "function") return;
        void Promise.resolve(Native.getBugReportStatus()).then(status => {
            if (disposedRef.current || !status?.blocked) return;
            setBlockedSeconds(status.retryAfter);
            setPhase("blocked");
        }).catch(error => recordRendererError("Falha ao consultar o bloqueio de relatos", error));
    }, []);

    useEffect(() => {
        if (phase !== "blocked") return;
        const timer = setInterval(() => setBlockedSeconds(seconds => Math.max(0, seconds - 1)), 1_000);
        return () => clearInterval(timer);
    }, [phase]);

    useEffect(() => {
        if (phase === "blocked" && blockedSeconds === 0) setPhase("idle");
    }, [phase, blockedSeconds]);

    const enviar = async () => {
        if (phase === "sending" || !title.trim()) return;
        if (!Native || typeof Native.submitBugReport !== "function") {
            setFeedback("A parte nativa do plugin não oferece o envio de relato. Atualize ou reinstale o plugin.");
            setPhase("error");
            return;
        }

        setPhase("sending");
        setFeedback(null);
        try {
            const resultado = await Native.submitBugReport({ title, description, includeLogs, session: buildRendererDiagnostics() });
            if (disposedRef.current) return;
            if (resultado?.ok) {
                // Sucesso limpa os campos; falha preserva o que o usuário escreveu.
                setTitle("");
                setDescription("");
                setIncludeLogs(true);
                setIssueUrl(resultado.issueUrl ?? null);
                setPhase(resultado.deduped ? "deduped" : "success");
                return;
            }
            if (resultado?.code === "BLOQUEADO") {
                setBlockedSeconds(resultado.retryAfter ?? 0);
                setPhase("blocked");
                return;
            }
            setFeedback(resultado?.error || "Não consegui enviar o relato. Tente novamente.");
            setPhase("error");
        } catch (error) {
            if (disposedRef.current) return;
            recordRendererError("Falha ao enviar o relato de bug", error);
            setFeedback("Não consegui falar com a parte nativa do plugin. Copie o diagnóstico e tente novamente.");
            setPhase("error");
        }
    };

    const copiarDiagnostico = () => {
        void buildReport()
            .then(report => copyWithToast(report, "Diagnóstico copiado."))
            .catch(error => recordRendererError("Falha ao montar o diagnóstico do relato", error));
    };

    const enviando = phase === "sending";
    const bloqueado = phase === "blocked" && blockedSeconds > 0;
    const espera = blockedSeconds >= 60 ? `${Math.floor(blockedSeconds / 60)}min ${blockedSeconds % 60}s` : `${blockedSeconds}s`;
    const concluido = phase === "success" || phase === "deduped";
    const actions = [
        { text: "Fechar", variant: "secondary" as const, onClick: closeModal, disabled: enviando },
        { text: "Copiar diagnóstico", variant: "secondary" as const, onClick: copiarDiagnostico, disabled: enviando },
        { text: enviando ? "Enviando…" : "Enviar", variant: "primary" as const, onClick: () => void enviar(), disabled: enviando || bloqueado || !title.trim() },
    ];

    return (
        <Modal {...modalProps} onClose={closeModal} title="Reportar bug" size="md" actions={actions}>
            <div style={{ maxHeight: "min(60vh, 560px)", overflowY: "auto", overflowX: "hidden", paddingRight: "4px", minWidth: 0, display: "flex", flexDirection: "column", gap: "12px" }}>
                <h2 ref={headingRef} tabIndex={-1} style={{ margin: 0, color: "var(--header-primary)" }}>Reportar um problema do GoLiveBypass</h2>
                {concluido ? (
                    <div style={onboardingBoxStyle} role="status" aria-live="polite">
                        <Paragraph><strong>{phase === "deduped" ? "Esse mesmo relato já foi enviado há pouco." : "Relato enviado. Obrigado por ajudar!"}</strong></Paragraph>
                        <Paragraph>Os logs da sessão foram anexados já redigidos: sem senha, sem chave WireGuard e sem a sua rota de saída.</Paragraph>
                        {issueUrl && <Paragraph><MaskedLink href={issueUrl}>Abrir a issue no GitHub</MaskedLink></Paragraph>}
                    </div>
                ) : (
                    <>
                        <Paragraph>Descreva o problema. O resumo, os detalhes e os logs da sessão do plugin são enviados para a API de relatos, que abre a issue no GitHub. A redação acontece antes de qualquer dado sair da máquina.</Paragraph>
                        <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                            <span>Resumo</span>
                            <TextInput value={title} onChange={setTitle} maxLength={200} disabled={enviando} placeholder="Ex: Go Live ainda bloqueado com a VPN ativa" aria-label="Resumo do problema" />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                            <span>Detalhes</span>
                            <TextArea value={description} onChange={setDescription} maxLength={8192} rows={5} disabled={enviando} placeholder="O que aconteceu? O que esperava? Passos para reproduzir..." aria-label="Detalhes do problema" />
                        </label>
                        <FormSwitch title="Incluir logs da sessão (recomendado)" description="Log do plugin e diagnóstico do renderer, redigidos antes do envio." value={includeLogs} onChange={setIncludeLogs} disabled={enviando} />
                    </>
                )}
                {bloqueado && (
                    <Paragraph role="status" aria-live="polite"><strong>Você está bloqueado por enviar relatos em excesso.</strong> Tente novamente em {espera}.</Paragraph>
                )}
                {feedback && <Paragraph role="alert" aria-live="assertive"><strong>{feedback}</strong></Paragraph>}
            </div>
        </Modal>
    );
}

export default definePlugin({
    name: "GoLiveBypass",
    description: "Turns Go Live and camera back on for Brazilian accounts, and provides an isolated WireGuard VPN for this Discord only.",
    authors: [{ name: "bezumiya", id: 1366453661970071633n }],
    tags: ["Voice", "Privacy"],
    settings,
    settingsAboutComponent: AboutPlugin,
    toolboxActions: {
        "Abrir assistente do GoLiveBypass": openPluginOnboarding,
        "Reportar bug no GoLiveBypass": openBugReport,
    },

    patches: [
        {
            find: "\"2026-08-video-guard\"",
            replacement: {
                match: /(?<=name:"2026-08-video-guard".{0,100}?)variations:\{.{0,120}?\}\}(?=\}\))/,
                replace: "variations:{}"
            }
        },
        {
            find: ".STREAM_CREATE,{type:",
            replacement: [
                {
                    match: /(?<=\.STREAM_CREATE,\{.{0,80}?preferred_region:)\i/,
                    replace: "$self.pickStreamRegion($&)"
                },
                {
                    match: /this\.send\((\i)\.STREAM_CREATE,(\{type:[^{}]+\})\)/,
                    replace: "$self.startStreamWithTunnel(()=>this.send($1.STREAM_CREATE,$2))"
                }
            ]
        },
        {
            find: ".STREAM_WATCH,{stream_key:",
            replacement: {
                match: /this\.send\((\i)\.STREAM_WATCH,(\{stream_key:(\i)[^{}]*\})\)/,
                replace: "$self.watchStreamWithTunnel($3,()=>this.send($1.STREAM_WATCH,$2))"
            }
        },
        {
            find: '"GatewayConnectionStore"',
            replacement: {
                match: /(\i)\.isSessionEstablished\(\)&&\1\.streamDelete\((\i)\)/,
                replace: "$self.stopStreamWithTunnel($2,()=>$1.streamDelete($2))"
            }
        }
    ],

    startStreamWithTunnel(send: () => void) {
        return requestStreamWithTunnel("own", send);
    },

    watchStreamWithTunnel,

    stopStreamWithTunnel,

    pickStreamRegion(fallback: string | null) {
        const region = settings.store.streamRegion;
        const selected = typeof region === "string" && region !== AUTOMATIC ? region : fallback;
        lastSelectedStreamRegion = observationText(selected);
        return selected;
    },

    commands: [
        {
            name: "golivebypass",
            description: "Copia um diagnostico do plugin para voce colar no suporte.",
            async execute(_args, ctx) {
                const report = await buildReport();
                copyWithToast(report, "Diagnostico copiado. Cole no canal de suporte.");
                sendBotMessage(ctx.channel.id, { content: `\`\`\`\n${report.slice(0, 1800)}\n\`\`\`` });
            }
        }
    ],

    flux: {
        // Sem devolver o status do stop: o Vencord tipa os handlers do Flux sem valor de retorno.
        STREAM_STOP(event: { streamKey?: string }) {
            stopStreamTunnelSession(event);
        },
        STREAM_DELETE(event: { streamKey?: string; unavailable?: boolean }) {
            stopStreamTunnelSession(event);
            if (!event.streamKey || event.unavailable) return;
            if (streamTunnelStops.confirm(streamTunnelSessionKey(event.streamKey)))
                record("stream.stop | encerramento confirmado pelo Discord");
        },
        CONNECTION_OPEN() {
            streamTunnelStops.retry();
            reportSession();
        },

        CONNECTION_RESUMED() {
            streamTunnelStops.retry();
        },

        LOGOUT() {
            streamTunnelSessions.clear();
            streamTunnelStops.clear();
            streamTunnelToastTimes.clear();
            streamTunnelFeedbackRevision++;
            streamTunnelGateway.cancel();
            record("voce saiu da conta; a VPN do plugin permanece isolada e nao troca a rota automaticamente");
        }
    },

    start() {
        const lifecycleGeneration = ++pluginLifecycleGeneration;
        const isLifecycleCurrent = () => lifecycleGeneration === pluginLifecycleGeneration;
        forceRegion();
        startStreamClaimWatch();

        const onboardingRequired = Native && settings.store.onboardingCompleted !== true;
        if (onboardingTimer !== null) {
            clearTimeout(onboardingTimer);
            onboardingTimer = null;
        }
        if (onboardingRequired && settings.store.onboardingSkipped !== true) {
            onboardingTimer = setTimeout(() => {
                onboardingTimer = null;
                if (settings.store.onboardingSkipped === true) return;
                if (isLifecycleCurrent() && settings.store.onboardingCompleted !== true) openPluginOnboarding();
            }, 2_500);
        }

        const configure = Native?.configurePluginUpdates;
        if (typeof configure === "function") {
            void configure({
                enabled: settings.store.autoUpdate !== false,
                channel: normalizedUpdateChannel(settings.store.updateChannel)
            }).catch(error => {
                if (isLifecycleCurrent()) recordRendererError("Falha ao configurar o updater do plugin", error);
            });
        }

        // O aviso aparece mesmo para quem nunca abre a aba de configuração. O processo
        // principal faz a checagem/download; o renderer observa continuamente se há
        // reload pendente ou uma falha nova, inclusive depois da primeira consulta.
        schedulePluginUpdateStatusObservation(lifecycleGeneration);

        // A primeira execução precisa deixar o usuário atravessar as três etapas do
        // assistente antes de qualquer ativação que possa relançar o Discord.
        //
        // Este caminho é automático (start do renderer), então usa `enableAutomatic`: ele não
        // relança o Discord e respeita a suspensão de autostart. O relaunch ficou reservado
        // para o botão do painel (`Native.enable`), porque repeti-lo a cada boot transformava
        // um relaunch não confirmado num ciclo infinito de reinícios do Discord. Bridge antiga
        // sem `enableAutomatic` simplesmente não ativa sozinha -- o painel continua ativando.
        if (!onboardingRequired && typeof Native?.enableAutomatic === "function") {
            void Native.enableAutomatic().then(result => {
                if (!isLifecycleCurrent()) return;
                if (result?.success === false && !result.suppressed)
                    showToast(`GoLiveBypass não conseguiu ativar a VPN: ${result.error || result.message || "veja o log"}`, "failure");
            }).catch(error => {
                if (isLifecycleCurrent()) recordRendererError("Failed to reach the desktop process", error);
            });
        }
    },

    stop() {
        dismissPluginUpdateOverlays();
        pluginLifecycleGeneration++;
        lastNotifiedPendingVersion = null;
        lastNotifiedUpdateErrorKey = null;
        lastSuppressedUpdateErrorKey = null;
        if (onboardingTimer !== null) {
            clearTimeout(onboardingTimer);
            onboardingTimer = null;
        }
        if (updateCheckTimer !== null) {
            clearTimeout(updateCheckTimer);
            updateCheckTimer = null;
        }
        if (onboardingModalKey !== null) {
            const modalKey = onboardingModalKey;
            onboardingModalToken++;
            onboardingModalKey = null;
            onboardingOpen = false;
            closeDiscordModal(modalKey);
        } else {
            onboardingModalToken++;
            onboardingOpen = false;
        }
        if (bugReportModalKey !== null) {
            const modalKey = bugReportModalKey;
            bugReportModalToken++;
            bugReportModalKey = null;
            bugReportOpen = false;
            closeDiscordModal(modalKey);
        } else {
            bugReportModalToken++;
            bugReportOpen = false;
        }
        stopStreamClaimWatch();
        restoreRegion();
        if (typeof Native?.shutdown === "function") {
            // Parar o plugin é ação do usuário: além de parar a VPN, revoga a permissão do AST. Ao desativar
            // um plugin com patches, o Vencord e o Equicord não chamam este stop, e o pollStreamTunnel revoga.
            void Native.shutdown({ releaseControl: true }).catch(error => recordRendererError("Failed to reach the desktop process", error));
        }
    }
});
