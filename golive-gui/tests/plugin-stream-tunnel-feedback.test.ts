import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { StreamTunnelSessions, StreamTunnelStops } from "../../goLiveBypass/stream-tunnel";

const source = ts.createSourceFile("index.tsx", fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/index.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = source.statements.filter(node => ts.isFunctionDeclaration(node)
    && ["showStreamTunnelFeedback", "requestStreamWithTunnel", "pollStreamTunnel", "startStreamClaimWatch"].includes(node.name?.text ?? ""));
// O estado da revogação vem da fonte, com o valor inicial dela, e não do fixture.
const state = source.statements.filter(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(declaration => declaration.name.getText(source) === "streamTunnelControlReleased"));
const javascript = ts.transpileModule([...state, ...functions].map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture() {
    const sandbox = {
        Date,
        IS_WEB: false,
        navigator: { platform: "Win32" },
        settings: { store: { automaticStreamTunnel: true } },
        Native: {
            prepareStreamTunnel: vi.fn(async () => ({ success: true, state: "active", tunnelStarted: true })),
            pauseStreamTunnel: vi.fn(async () => ({ success: true, state: "inactive", suppressed: false })),
            releaseStreamTunnelControl: vi.fn(async () => true),
        },
        pluginLifecycleGeneration: 1,
        streamTunnelFeedbackRevision: 0,
        streamTunnelToastTimes: new Map<string, number>(),
        streamTunnelSessions: new StreamTunnelSessions(),
        streamTunnelStops: new StreamTunnelStops(),
        streamTunnelGateway: { prepare: vi.fn(async () => {}), isPreparing: () => false },
        GatewayConnectionStore: { getSocket: () => ({}) },
        FluxDispatcher: {},
        ApplicationStreamingStore: {},
        StreamRTCConnectionStore: {},
        UserStore: { getCurrentUser: () => ({ id: "3" }) },
        readStore: () => ({ known: false }),
        showToast: vi.fn(),
        record: vi.fn(),
        recordRendererError: vi.fn(),
        // O início da observação, com o estado dela, sem os timers e a sondagem da live.
        streamClaimTimer: null,
        streamTunnelTimer: null,
        streamClaimState: null,
        streamClaimStatus: "idle",
        streamClaimProbeFailed: false,
        lastStreamObservationKey: null,
        lastStreamObservation: null,
        lastSelectedStreamRegion: null,
        initialStreamClaimState: () => ({}),
        pollStreamClaim: () => {},
        setInterval: () => 1,
    };
    vm.runInNewContext(javascript, sandbox);
    return sandbox as typeof sandbox & {
        requestStreamWithTunnel: (key: string, send: () => void) => void;
        pollStreamTunnel: () => void;
        startStreamClaimWatch: () => void;
    };
}

describe("feedback das etapas do AST", () => {
    it("avisa a preparação imediatamente e não repete o fluxo numa reconexão da mesma live", async () => {
        const app = fixture();
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        expect(app.showToast).toHaveBeenCalledOnce();
        expect(send).not.toHaveBeenCalled();
        await flush();
        expect(app.showToast).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenCalledOnce();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(app.showToast).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenCalledTimes(2);
    });

    it("agrupa cliques repetidos durante a preparação", async () => {
        const app = fixture();
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(app.showToast).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenCalledOnce();
    });

    it("não anuncia conexão de um pedido cancelado durante a preparação", async () => {
        const app = fixture();
        let finish!: (value: { success: boolean; state: string; tunnelStarted: boolean }) => void;
        app.Native.prepareStreamTunnel.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        app.streamTunnelSessions.stop("own");
        finish({ success: true, state: "active", tunnelStarted: true });
        await flush();
        expect(app.showToast).toHaveBeenCalledOnce();
        expect(send).not.toHaveBeenCalled();
    });

    it.each(["disabled", "linux"])("não mostra feedback de AST no caminho %s", async mode => {
        const app = fixture();
        if (mode === "disabled") app.settings.store.automaticStreamTunnel = false;
        else app.navigator.platform = "Linux x86_64";
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(send).toHaveBeenCalledOnce();
        expect(app.Native.prepareStreamTunnel).not.toHaveBeenCalled();
        expect(app.showToast).not.toHaveBeenCalled();
    });

    it.each([false, true])("anuncia retorno à rede direta somente após uma pausa real; suprimida: %s", async suppressed => {
        const app = fixture();
        vi.spyOn(app.streamTunnelSessions, "observe").mockReturnValue("guild:1:2:3");
        app.Native.pauseStreamTunnel.mockResolvedValue({ success: true, state: "inactive", suppressed });
        app.pollStreamTunnel();
        expect(app.showToast).not.toHaveBeenCalled();
        await flush();
        expect(app.showToast).toHaveBeenCalledTimes(suppressed ? 0 : 1);
        if (!suppressed) expect(app.showToast.mock.calls[0][1]).toBe("success");
    });

    it("não mostra um retorno antigo à rede direta após começar outro ciclo", async () => {
        const app = fixture();
        vi.spyOn(app.streamTunnelSessions, "observe").mockReturnValue("guild:1:2:3");
        let finish!: (value: { success: boolean; state: string; suppressed: boolean }) => void;
        app.Native.pauseStreamTunnel.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        app.pollStreamTunnel();
        app.requestStreamWithTunnel("own", vi.fn());
        finish({ success: true, state: "inactive", suppressed: false });
        await flush();
        expect(app.showToast.mock.calls.every(([, kind]) => kind !== "success")).toBe(true);
    });

    it("mostra falha de pausa em vez de confirmar retorno à rede direta", async () => {
        const app = fixture();
        vi.spyOn(app.streamTunnelSessions, "observe").mockReturnValue("guild:1:2:3");
        app.Native.pauseStreamTunnel.mockRejectedValue(new Error("fixture"));
        app.pollStreamTunnel();
        await flush();
        expect(app.showToast).toHaveBeenCalledOnce();
        expect(app.showToast.mock.calls[0][1]).toBe("failure");
    });

    // Só a troca da opção de ligada para desligada é ação do usuário. Desligada desde o início do
    // plugin, ela não revoga a permissão nem pede UAC sozinha.
    it("não revoga na primeira leitura depois do início com a opção já desmarcada", async () => {
        const app = fixture();
        app.settings.store.automaticStreamTunnel = false;
        app.pollStreamTunnel();
        app.pollStreamTunnel();
        await flush();
        expect(app.Native.releaseStreamTunnelControl).not.toHaveBeenCalled();
        expect(app.recordRendererError).not.toHaveBeenCalled();
    });

    it("revoga o controle do serviço uma vez a cada troca da opção de ligada para desligada", async () => {
        const app = fixture();
        const poll = (automatic: boolean) => {
            app.settings.store.automaticStreamTunnel = automatic;
            app.pollStreamTunnel();
        };
        poll(false);
        poll(true);
        poll(false);
        poll(false);
        await flush();
        expect(app.Native.releaseStreamTunnelControl).toHaveBeenCalledOnce();
        poll(true);
        poll(false);
        await flush();
        expect(app.Native.releaseStreamTunnelControl).toHaveBeenCalledTimes(2);
        expect(app.recordRendererError).not.toHaveBeenCalled();
    });

    it("volta a não revogar na primeira leitura a cada início do plugin", async () => {
        const app = fixture();
        app.pollStreamTunnel();
        // O plugin parado e iniciado de novo, agora com a opção desmarcada.
        app.startStreamClaimWatch();
        app.settings.store.automaticStreamTunnel = false;
        app.pollStreamTunnel();
        await flush();
        expect(app.Native.releaseStreamTunnelControl).not.toHaveBeenCalled();
    });
});
