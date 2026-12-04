/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { VpnOperationResult } from "./vpn-types";

export interface StreamGatewaySocket {
    connectionState: string;
    close(preserveSession: boolean): void;
    connect(): unknown;
}

type GatewayReadyEvent = "CONNECTION_OPEN" | "CONNECTION_RESUMED";

export interface StreamGatewayEvents {
    subscribe(event: GatewayReadyEvent, listener: () => void): void;
    unsubscribe(event: GatewayReadyEvent, listener: () => void): void;
}

export class StreamTunnelGateway {
    private pending: Promise<void> | null = null;
    private cancelPending: (() => void) | null = null;
    // Força a reconexão na espera em curso. Só existe enquanto ela não terminou.
    private reconnectPending: ((socket: StreamGatewaySocket) => void) | null = null;

    public isPreparing(): boolean {
        return this.pending !== null;
    }

    public prepare(socket: StreamGatewaySocket, events: StreamGatewayEvents, tunnelStarted: boolean): Promise<void> {
        // A espera em curso serve aos pedidos seguintes, mas o túnel iniciado depois dela ainda força a
        // reconexão: a retomada em curso pode ser a da conexão aberta antes do túnel. A espera que já
        // terminou e só falta limpar não é reaproveitada.
        if (this.pending && this.reconnectPending) {
            if (tunnelStarted) this.reconnectPending(socket);
            return this.pending;
        }
        if (!tunnelStarted && socket.connectionState === "SESSION_ESTABLISHED") return Promise.resolve();
        const pending = new Promise<void>((resolve, reject) => {
            let finished = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = (error?: Error) => {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                events.unsubscribe("CONNECTION_OPEN", ready);
                events.unsubscribe("CONNECTION_RESUMED", ready);
                this.cancelPending = null;
                this.reconnectPending = null;
                if (error) reject(error);
                else resolve();
            };
            const ready = () => finish();
            const arm = () => {
                clearTimeout(timer);
                timer = setTimeout(() => finish(new Error("O gateway do Discord não confirmou a reconexão para iniciar a live.")), 30_000);
            };
            // Cada reconexão forçada tem o prazo inteiro para ser confirmada.
            const reconnect = (target: StreamGatewaySocket) => {
                arm();
                try {
                    target.close(true);
                    target.connect();
                } catch (error) {
                    finish(error instanceof Error ? error : new Error(String(error)));
                }
            };
            arm();
            this.cancelPending = () => finish(new Error("Preparação da live cancelada."));
            this.reconnectPending = reconnect;
            try {
                events.subscribe("CONNECTION_OPEN", ready);
                events.subscribe("CONNECTION_RESUMED", ready);
                if (tunnelStarted) reconnect(socket);
                else if (socket.connectionState === "CLOSED") socket.connect();
            } catch (error) {
                finish(error instanceof Error ? error : new Error(String(error)));
            }
        });
        this.pending = pending;
        const clear = () => { if (this.pending === pending) this.pending = null; };
        void pending.then(clear, clear);
        return pending;
    }

    public cancel(): void {
        this.cancelPending?.();
    }
}

export class StreamTunnelStops {
    private readonly pending = new Map<string, { sent: boolean; send: () => void; finish: (error?: Error) => void }>();

    public request(key: string, prepare: () => Promise<void>, send: () => void): Promise<void> {
        this.confirm(key);
        return new Promise<void>((resolve, reject) => {
            const finish = (error?: Error) => {
                if (this.pending.get(key) !== request) return;
                this.pending.delete(key);
                clearTimeout(timer);
                if (error) reject(error);
                else resolve();
            };
            const request = { sent: false, send, finish };
            const timer = setTimeout(() => finish(new Error("O Discord não confirmou o encerramento da live.")), 30_000);
            this.pending.set(key, request);
            void Promise.resolve().then(() => {
                if (this.pending.get(key) === request) return prepare();
            }).then(() => {
                if (this.pending.get(key) !== request) return;
                request.sent = true;
                send();
            }).catch(error => finish(error instanceof Error ? error : new Error(String(error))));
        });
    }

    public retry(): void {
        for (const request of this.pending.values()) {
            if (!request.sent) continue;
            try {
                request.send();
            } catch (error) {
                request.finish(error instanceof Error ? error : new Error(String(error)));
            }
        }
    }

    public confirm(key: string): boolean {
        const request = this.pending.get(key);
        if (!request) return false;
        request.finish();
        return true;
    }

    public clear(): void {
        for (const request of this.pending.values()) request.finish();
    }
}

export interface OwnStreamConnection {
    key: string;
    connected: boolean;
}

export function ownStreamConnection(activeStream: unknown, userId: unknown, connections: unknown): OwnStreamConnection | null {
    if (activeStream === null || activeStream === false) return { key: "", connected: false };
    if (!activeStream || typeof activeStream !== "object" || typeof userId !== "string"
        || !connections || typeof connections !== "object") return null;
    const stream = activeStream as Record<string, unknown>;
    if (stream.ownerId !== userId) return null;
    const entries = Object.entries(connections).filter(([key]) => {
        const parts = key.split(":");
        return parts.at(-1) === userId && parts.at(-2) === stream.channelId;
    });
    if (entries.length !== 1) return null;
    const [key, connection] = entries[0];
    if (!connection || typeof connection !== "object") return null;
    const { state } = connection as { state?: unknown };
    if (typeof state !== "string") return null;
    return { key, connected: state === "RTC_CONNECTED" };
}

export class StreamTunnelObserver {
    private key = "";
    private connectedSince: number | null = null;
    private requested = false;

    public observe(sample: OwnStreamConnection | null, now: number): string | null {
        if (sample === null) {
            this.connectedSince = null;
            return null;
        }
        if (sample?.key !== this.key) {
            this.key = sample?.key ?? "";
            this.connectedSince = null;
            this.requested = false;
        }
        if (!sample?.connected) {
            this.connectedSince = null;
            return null;
        }
        this.connectedSince ??= now;
        if (this.requested || now - this.connectedSince < 1_000) return null;
        this.requested = true;
        return this.key;
    }
}

// `cancelled`: o pedido saiu durante a preparação e não sobrou outro para a live, como no cancelamento.
// Com um pedido repetido no lugar dele, o resultado vem sem a marca.
type StreamTunnelResult = Pick<VpnOperationResult, "success" | "suppressed" | "error" | "direct"> & { cancelled?: boolean };

// O que o stop encontrou: o pedido da live enviado, removido antes do envio ou nenhum pedido.
export type StreamTunnelStopStatus = "sent" | "unsent" | "none";

interface StreamTunnelRequest {
    sent: boolean;
    // Envios que só saem depois deste pedido, como assistir à própria live depois do STREAM_CREATE.
    followers: Array<() => void>;
}

export class StreamTunnelSessions {
    private readonly requests = new Map<string, StreamTunnelRequest>();
    // Lives com o pedido removido antes do envio, até um novo pedido da mesma live. A marca responde
    // também à segunda chamada do stop, da guarda do encerramento ou do STREAM_STOP, em qualquer ordem.
    private readonly unsent = new Set<string>();
    private observer = new StreamTunnelObserver();
    // Chave da última live encerrada, cancelada ou que falhou, para pedir a pausa quando não sobra
    // nenhuma. A sessão da própria live é "own", e a chave dela vem do encerramento.
    private idleKey: string | null = null;

    public async start(key: string, prepare: () => Promise<StreamTunnelResult>, send: () => void): Promise<StreamTunnelResult> {
        const previous = this.requests.get(key);
        if (previous?.sent) {
            send();
            return { success: true };
        }
        // O pedido repetido substitui o que ainda não saiu e leva junto os envios que esperavam por ele.
        const request: StreamTunnelRequest = { sent: false, followers: previous?.followers.splice(0) ?? [] };
        this.requests.set(key, request);
        this.unsent.delete(key);
        this.idleKey = null;
        this.resetObservation();
        let result: StreamTunnelResult;
        try {
            result = await prepare();
            if (this.requests.get(key) !== request) return this.dropped(key);
            // A falha com `direct` não descarta o pedido: sem o AST pronto, ele sai pela conexão atual.
            if (!result.success && !result.direct) {
                this.stop(key);
                return result;
            }
            request.sent = true;
            send();
        } catch (error) {
            if (this.requests.get(key) !== request) return this.dropped(key);
            // A rejeição, da preparação ou do gateway sem confirmação, descarta o pedido: o estado do
            // túnel e do gateway fica desconhecido (veja requestStreamWithTunnel no index.tsx).
            this.stop(key);
            throw error;
        }
        // Fora do try: o pedido já saiu. Cada envio que o acompanha trata a própria falha, que não o desfaz.
        for (const follow of request.followers.splice(0)) follow();
        return result;
    }

    /**
     * O pedido que saiu do mapa antes do resultado não é enviado. Quando não sobra nenhum pedido para a
     * live, o resultado diz que ela foi cancelada. Com um pedido repetido no lugar, quem segue é o novo.
     */
    private dropped(key: string): StreamTunnelResult {
        return this.requests.has(key) ? { success: false, suppressed: true } : { success: false, suppressed: true, cancelled: true };
    }

    /**
     * Envia junto com o pedido `key`: na hora, quando ele já saiu ou não existe, ou logo depois dele,
     * quando ainda espera a preparação. O envio adiado é descartado com o pedido cancelado ou que falhou,
     * e a falha dele vai para `report`, porque o pedido que ele acompanha já saiu.
     */
    public follow(key: string, send: () => void, report: (error: unknown) => void): void {
        const request = this.requests.get(key);
        if (!request || request.sent) {
            send();
            return;
        }
        request.followers.push(() => {
            try {
                send();
            } catch (error) {
                report(error);
            }
        });
    }

    public observe(activeStream: unknown, userId: unknown, connections: unknown, now: number): string | null {
        if (activeStream === undefined || !connections || typeof connections !== "object") return this.observer.observe(null, now);
        const own = ownStreamConnection(activeStream, userId, connections);
        const samples: Array<OwnStreamConnection | null> = [];
        if (this.requests.has("own") || own?.key) samples.push(own);
        for (const key of this.requests.keys()) {
            if (key === "own") continue;
            const connection = (connections as Record<string, { state?: unknown }>)[key];
            samples.push({ key, connected: connection?.state === "RTC_CONNECTED" });
        }
        const idle = samples.length === 0 && own?.key === "" ? this.idleKey : null;
        const key = samples.find(sample => sample?.key)?.key ?? idle ?? "";
        const connected = samples.length > 0
            && samples.every(sample => sample?.connected)
            && [...this.requests.values()].every(request => request.sent);
        if (own?.connected && !this.requests.has("own")) this.requests.set("own", { sent: true, followers: [] });
        return this.observer.observe({ key, connected: connected || idle !== null }, now);
    }

    /**
     * `streamKey` é a chave do Discord da live encerrada. Com ela, a própria live cancelada, que falhou
     * na preparação ou que termina sem conectar também pede a pausa do túnel. A falha dentro do start
     * não tem a chave, e o encerramento seguinte a traz pela marca do pedido não enviado.
     */
    public stop(key: string, streamKey?: string): StreamTunnelStopStatus {
        const request = this.requests.get(key);
        this.requests.delete(key);
        const idleKey = key === "own" ? streamKey : key;
        if (idleKey && (request || this.unsent.has(key))) this.idleKey = idleKey;
        this.resetObservation();
        if (request?.sent) {
            this.unsent.delete(key);
            return "sent";
        }
        if (request) this.unsent.add(key);
        return this.unsent.has(key) ? "unsent" : "none";
    }

    public resetObservation(): void {
        this.observer = new StreamTunnelObserver();
    }

    public clear(): void {
        this.requests.clear();
        this.unsent.clear();
        this.idleKey = null;
        this.resetObservation();
    }
}
