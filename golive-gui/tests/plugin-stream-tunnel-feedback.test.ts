import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StreamTunnelSessions, StreamTunnelStops } from "../../goLiveBypass/stream-tunnel";

const source = ts.createSourceFile("index.tsx", fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/index.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = source.statements.filter(node => ts.isFunctionDeclaration(node)
    && ["showStreamTunnelFeedback", "pluginEnabled", "customVpnFileMissing", "protonAccountCheck", "streamTunnelWanted", "streamTunnelActive", "warnStreamTunnelNeedsRestart", "requestStreamWithTunnel", "pollStreamTunnel", "startStreamClaimWatch",
        "streamTunnelSessionKey", "watchStreamWithTunnel", "stopStreamTunnelSession", "sendStreamDelete", "stopStreamWithTunnel"].includes(node.name?.text ?? ""));
// O estado da revogação vem da fonte, com o valor inicial dela, e não do fixture.
const state = source.statements.filter(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(declaration => declaration.name.getText(source) === "streamTunnelControlReleased"));
// O mesmo para o plugin desativado e a retomada pendente do gateway, com os envios sem o AST.
const withoutTunnel = source.statements.filter(node => (ts.isVariableStatement(node)
    && node.declarationList.declarations.some(declaration => ["streamTunnelPluginReleased", "streamTunnelReconnectOwed", "streamTunnelRestartWarned"].includes(declaration.name.getText(source))))
    || (ts.isFunctionDeclaration(node) && ["awaitGatewayWithoutTunnel", "sendStreamWithoutTunnel"].includes(node.name?.text ?? "")));
const javascript = ts.transpileModule([...state, ...withoutTunnel, ...functions].map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture() {
    const sandbox = {
        Date,
        IS_WEB: false,
        navigator: { platform: "Win32" },
        // `enabled` é a marca do plugin ativado nas configurações do Vencord e do Equicord.
        settings: { store: { automaticStreamTunnel: true, enabled: true } },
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
        GatewayConnectionStore: { getSocket: () => ({ connectionState: "SESSION_ESTABLISHED" }) },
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
        watchStreamWithTunnel: (key: string, send: () => void) => void;
        stopStreamWithTunnel: (key: string, send: () => void) => void;
        stopStreamTunnelSession: (event: { streamKey?: string }) => unknown;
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

    it.each(["disabled", "linux", "plugin-off"])("não mostra feedback de AST no caminho %s", async mode => {
        const app = fixture();
        if (mode === "disabled") app.settings.store.automaticStreamTunnel = false;
        else if (mode === "linux") app.navigator.platform = "Linux x86_64";
        else {
            // Desativado nas configurações sem reiniciar o Discord, o plugin segue com os patches, e o
            // processo principal descarta a preparação com o plugin desativado.
            app.settings.store.enabled = false;
            app.Native.prepareStreamTunnel.mockResolvedValue({ success: false, state: "inactive", suppressed: true } as never);
        }
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(send).toHaveBeenCalledOnce();
        expect(app.Native.prepareStreamTunnel).not.toHaveBeenCalled();
        expect(app.showToast).not.toHaveBeenCalled();
    });

    // A janela recarregada depois de uma atualização, sem reiniciar o Discord, roda sobre a bridge anterior,
    // sem o prepareStreamTunnel. No teste real, a live saiu direta sem aviso nenhum.
    const restartWarning = "AST: desligado até reiniciar o Discord, pelo botão no painel do plugin ou por Sair do Discord na bandeja. A live seguiu pela conexão atual.";
    function beforeAst(account: Record<string, unknown> = { mode: "proton", protonUsername: "fixture", sessionUsername: null }) {
        const app = fixture();
        Reflect.deleteProperty(app.Native, "prepareStreamTunnel");
        (app.Native as Record<string, unknown>).getProtonSettings = vi.fn(async () => account);
        return app;
    }

    it.each(["own", "guild:1:2:4"])("com a bridge sem o AST, a live sai na hora pela conexão atual, com o aviso do reinício uma vez; %s", async key => {
        const app = beforeAst();
        const send = vi.fn();
        app.requestStreamWithTunnel(key, send);
        app.requestStreamWithTunnel(key, send);
        // A live não espera a resposta da conta.
        expect(send).toHaveBeenCalledTimes(2);
        await flush();
        expect(app.showToast.mock.calls).toEqual([[restartWarning, "failure", { duration: 5_000 }]]);
    });

    it("a mesma live reenviada depois, numa reconexão, e a live seguinte não repetem o aviso; o início seguinte do plugin avisa de novo", async () => {
        const app = beforeAst();
        let now = 0;
        Reflect.set(app, "Date", { now: () => now });
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        // Bem depois dos 3 s em que o mesmo texto não se repete.
        now = 60_000;
        app.requestStreamWithTunnel("own", send);
        app.requestStreamWithTunnel("guild:1:2:4", send);
        await flush();
        expect(send).toHaveBeenCalledTimes(3);
        expect(app.showToast).toHaveBeenCalledOnce();
        // O plugin parado e iniciado de novo.
        app.startStreamClaimWatch();
        now = 120_000;
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(app.showToast.mock.calls).toEqual([
            [restartWarning, "failure", { duration: 5_000 }],
            [restartWarning, "failure", { duration: 5_000 }],
        ]);
    });

    it("no modo Proton sem a conta, a live sai sem o aviso do reinício, como sairia com a bridge nova; com a conta depois, o aviso vem", async () => {
        const app = beforeAst({ mode: "proton", protonUsername: "", sessionUsername: null });
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(send).toHaveBeenCalledOnce();
        expect(app.showToast).not.toHaveBeenCalled();
        (app.Native as Record<string, unknown>).getProtonSettings = vi.fn(async () => ({ mode: "proton", protonUsername: "", sessionUsername: "fixture" }));
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(send).toHaveBeenCalledTimes(2);
        expect(app.showToast.mock.calls).toEqual([[restartWarning, "failure", { duration: 5_000 }]]);
    });

    it.each<[string, (app: ReturnType<typeof beforeAst>) => void]>([
        ["de uma bridge sem o getProtonSettings", app => { Reflect.deleteProperty(app.Native, "getProtonSettings"); }],
        ["que não lê a conta", app => { (app.Native as Record<string, unknown>).getProtonSettings = vi.fn(async () => { throw new Error("fixture"); }); }],
        ["no modo WireGuard com o arquivo", app => { Object.assign(app.settings.store, { vpnMode: "custom", customConfigPath: "C:\\fixture.conf" }); }],
    ])("sem como saber da conta Proton, o aviso do reinício vem; %s", async (_case, setup) => {
        const app = beforeAst({ mode: "proton", protonUsername: "", sessionUsername: null });
        setup(app);
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(send).toHaveBeenCalledOnce();
        expect(app.showToast.mock.calls).toEqual([[restartWarning, "failure", { duration: 5_000 }]]);
    });

    it("o plugin parado antes da resposta da conta não mostra o aviso do reinício", async () => {
        const app = beforeAst();
        let answer!: (value: unknown) => void;
        (app.Native as Record<string, unknown>).getProtonSettings = vi.fn(() => new Promise(resolve => { answer = resolve; }));
        app.requestStreamWithTunnel("own", vi.fn());
        app.pluginLifecycleGeneration = 2;
        answer({ mode: "proton", protonUsername: "fixture", sessionUsername: null });
        await flush();
        expect(app.showToast).not.toHaveBeenCalled();
    });

    it.each(["disabled", "linux", "plugin-off", "no-bridge"])("sem o AST pedido, ou sem bridge nenhuma, a live sai sem o aviso do reinício; %s", async mode => {
        const app = fixture();
        Reflect.deleteProperty(app.Native, "prepareStreamTunnel");
        if (mode === "disabled") app.settings.store.automaticStreamTunnel = false;
        else if (mode === "linux") app.navigator.platform = "Linux x86_64";
        else if (mode === "plugin-off") app.settings.store.enabled = false;
        else Reflect.set(app, "Native", undefined);
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(send).toHaveBeenCalledOnce();
        expect(app.showToast).not.toHaveBeenCalled();
    });

    // O modo de arquivo WireGuard sem o arquivo não tem o que iniciar. A conta Proton quem confere é o
    // processo principal, porque o usuário do login não fica nas configurações do renderer.
    it("sem o arquivo WireGuard no modo personalizado, a live sai sem o AST, sem aviso nem pedido ao processo principal", async () => {
        const app = fixture();
        const send = vi.fn();
        for (const customConfigPath of ["", "  "]) {
            Object.assign(app.settings.store, { vpnMode: "custom", customConfigPath });
            app.requestStreamWithTunnel("own", send);
        }
        expect(send).toHaveBeenCalledTimes(2);
        expect(app.Native.prepareStreamTunnel).not.toHaveBeenCalled();
        expect(app.showToast).not.toHaveBeenCalled();
        // Com o arquivo, e no modo Proton mesmo sem o usuário nas configurações do renderer, o AST prepara.
        Object.assign(app.settings.store, { customConfigPath: "C:\\fixture.conf" });
        app.requestStreamWithTunnel("guild:1:2:4", send);
        Object.assign(app.settings.store, { vpnMode: "proton", protonUsername: "" });
        app.requestStreamWithTunnel("guild:1:2:5", send);
        await flush();
        expect(app.Native.prepareStreamTunnel).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenCalledTimes(4);
    });

    // O usuário do login Proton fica só nas configurações do processo principal, e o AST pergunta a ele
    // pela conta antes do aviso. Sem a resposta, quem decide é a preparação.
    it("no modo Proton sem a conta no processo principal, a live sai sem o AST, sem aviso nem preparação", async () => {
        const app = fixture();
        const getProtonSettings = vi.fn()
            .mockResolvedValueOnce({ mode: "proton", protonUsername: "", sessionUsername: null })
            .mockResolvedValueOnce({ mode: "proton", protonUsername: "", sessionUsername: "conta@fixture" })
            .mockRejectedValueOnce(new Error("fixture"));
        (app.Native as Record<string, unknown>).getProtonSettings = getProtonSettings;
        Object.assign(app.settings.store, { vpnMode: "proton", protonUsername: "" });
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(send).toHaveBeenCalledOnce();
        expect(app.Native.prepareStreamTunnel).not.toHaveBeenCalled();
        expect(app.streamTunnelGateway.prepare).not.toHaveBeenCalled();
        expect(app.showToast).not.toHaveBeenCalled();
        // Com a sessão salva, e sem a resposta, o AST prepara, com o aviso.
        app.requestStreamWithTunnel("guild:1:2:4", send);
        app.requestStreamWithTunnel("guild:1:2:5", send);
        await flush();
        expect(getProtonSettings).toHaveBeenCalledTimes(3);
        expect(app.Native.prepareStreamTunnel).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenCalledTimes(3);
        expect(app.showToast.mock.calls[0][0]).toBe("AST: preparando a VPN para assistir à live...");
    });

    it("sem a conta Proton, a live ainda faz antes a retomada do gateway que uma preparação descartada deixou", async () => {
        const app = fixture();
        app.Native.prepareStreamTunnel.mockResolvedValueOnce({ success: false, state: "active", suppressed: true } as never);
        const first = vi.fn();
        app.requestStreamWithTunnel("own", first);
        await flush();
        expect(first).not.toHaveBeenCalled();
        (app.Native as Record<string, unknown>).getProtonSettings = vi.fn(async () => ({ mode: "proton", protonUsername: "", sessionUsername: null }));
        const second = vi.fn();
        app.requestStreamWithTunnel("own", second);
        await flush();
        expect(second).toHaveBeenCalledOnce();
        expect(app.Native.prepareStreamTunnel).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledWith(expect.anything(), app.FluxDispatcher, true);
    });

    // Sem o AST pronto, a live não fica presa: ela sai pela conexão atual, com o aviso do motivo. O
    // gateway é retomado antes quando o túnel iniciou ou o estado dele ficou desconhecido.
    it.each([true, false])("a live sai sem o AST pronto, com o aviso do motivo; túnel iniciado: %s", async tunnelStarted => {
        const app = fixture();
        app.Native.prepareStreamTunnel.mockResolvedValueOnce({ success: false, direct: true, state: "active", tunnelStarted, error: "Não consegui confirmar o estado do WireSock." } as never);
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledWith(expect.anything(), app.FluxDispatcher, tunnelStarted);
        expect(send).toHaveBeenCalledOnce();
        expect(app.showToast.mock.calls.map(([text, kind]) => [text, kind])).toEqual([
            ["AST: preparando a VPN para iniciar sua live...", "message"],
            ["AST: Não consegui confirmar o estado do WireSock. A live seguiu pela conexão atual.", "failure"],
        ]);
        expect(app.stopStreamTunnelSession({ streamKey: "guild:1:2:3" })).toBe("sent");
    });

    // Cancelada durante a preparação, a live não sai. Se a preparação deixou o túnel ligado sem a
    // autorização da pausa, a call segue na VPN, e o aviso diz isso, sem a parte da live. Outro motivo
    // não mostra nada, e o pedido substituído por um repetido segue com o aviso do novo.
    it.each(["own", "guild:1:2:4"])("a live cancelada que deixa o túnel ligado sem a autorização da pausa avisa que a call fica na VPN; %s", async key => {
        const warning = "A autorização do Windows para pausar o túnel foi recusada. A call fica na VPN até você usar Restaurar rede.";
        const streamKey = key === "own" ? "guild:1:2:3" : key;
        const failures = (app: ReturnType<typeof fixture>) => app.showToast.mock.calls.filter(([, kind]) => kind === "failure").map(([text]) => text);
        const cancelDuring = async (result: Record<string, unknown>) => {
            const app = fixture();
            let finish!: (value: unknown) => void;
            app.Native.prepareStreamTunnel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
            const send = vi.fn();
            app.requestStreamWithTunnel(key, send);
            await flush();
            app.stopStreamTunnelSession({ streamKey });
            finish({ success: false, direct: true, state: "active", tunnelStarted: true, ...result });
            await flush();
            expect(send).not.toHaveBeenCalled();
            return failures(app);
        };
        expect(await cancelDuring({ tunnelKept: true, error: warning })).toEqual([`AST: ${warning}`]);
        expect(await cancelDuring({ error: "Não consegui confirmar o estado do WireSock." })).toEqual([]);
        const app = fixture();
        let finish!: (value: unknown) => void;
        app.Native.prepareStreamTunnel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
        const send = vi.fn();
        app.requestStreamWithTunnel(key, send);
        app.requestStreamWithTunnel(key, send);
        await flush();
        finish({ success: false, direct: true, state: "active", tunnelStarted: true, tunnelKept: true, error: warning });
        await flush();
        expect(send).toHaveBeenCalledOnce();
        expect(failures(app)).toEqual([]);
    });

    // A live que segue sem o AST, com outro WireSock ativo ou a opção desmarcada durante a preparação,
    // não tem aviso. Ela só espera a retomada do gateway quando o túnel do plugin iniciou.
    it("a live que segue sem o AST espera a retomada do gateway só depois de o túnel iniciar, sem aviso", async () => {
        const app = fixture();
        app.Native.prepareStreamTunnel
            .mockResolvedValueOnce({ success: true, suppressed: true, state: "active", tunnelStarted: true } as never)
            .mockResolvedValueOnce({ success: true, suppressed: true, state: "inactive", tunnelStarted: false } as never);
        const send = vi.fn();
        app.requestStreamWithTunnel("own", send);
        await flush();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledWith(expect.anything(), app.FluxDispatcher, true);
        expect(send).toHaveBeenCalledOnce();
        app.requestStreamWithTunnel("guild:1:2:4", send);
        await flush();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledTimes(2);
        expect(app.showToast.mock.calls.map(([, kind]) => kind)).toEqual(["message", "message"]);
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

// O Vencord e o Equicord não chamam o stop de um plugin com patches desativado nas configurações: só
// trocam `enabled` e pedem o reinício do Discord. Até lá os patches e a observação da live seguem
// rodando, e o plugin desativado conta como o AST desligado.
describe("plugin desativado sem reiniciar o Discord", () => {
    it("descarta em silêncio a live que o AST já preparava, e o clique seguinte sai sem o AST depois de retomar o gateway", async () => {
        const app = fixture();
        let finish!: (value: { success: boolean; state: string; suppressed: boolean }) => void;
        // Depois de desativado, o processo principal descarta toda preparação.
        app.Native.prepareStreamTunnel
            .mockResolvedValue({ success: false, state: "active", suppressed: true } as never)
            .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
        const first = vi.fn();
        app.requestStreamWithTunnel("own", first);
        app.settings.store.enabled = false;
        finish({ success: false, state: "active", suppressed: true });
        await flush();
        expect(first).not.toHaveBeenCalled();
        // Só o aviso da preparação, dado antes de desativar.
        expect(app.showToast).toHaveBeenCalledOnce();
        // A preparação descartada pode ter ligado o túnel, e o processo principal guarda a retomada do
        // gateway para a próxima live do AST. O clique seguinte, que não passa por ele, a faz antes.
        const second = vi.fn();
        app.requestStreamWithTunnel("own", second);
        await flush();
        expect(second).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledWith(expect.anything(), app.FluxDispatcher, true);
        expect(app.streamTunnelGateway.prepare.mock.invocationCallOrder[0]).toBeLessThan(second.mock.invocationCallOrder[0]);
        expect(app.Native.prepareStreamTunnel).toHaveBeenCalledOnce();
        expect(app.showToast).toHaveBeenCalledOnce();
        // A retomada vem uma vez: o clique depois dela sai na hora.
        const third = vi.fn();
        app.requestStreamWithTunnel("guild:1:2:4", third);
        expect(third).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledOnce();
    });

    it("espera a retomada do gateway em curso, e o encerramento nesse meio descarta a live", async () => {
        const app = fixture();
        app.settings.store.enabled = false;
        let preparing = true;
        let ready!: () => void;
        app.streamTunnelGateway.isPreparing = () => preparing;
        app.streamTunnelGateway.prepare.mockImplementation(() => new Promise<void>(resolve => {
            ready = () => {
                preparing = false;
                resolve();
            };
        }));
        const first = vi.fn();
        app.requestStreamWithTunnel("own", first);
        expect(first).not.toHaveBeenCalled();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledWith(expect.anything(), app.FluxDispatcher, false);
        // O STREAM_STOP da própria live chega antes da sessão do gateway.
        app.stopStreamTunnelSession({ streamKey: "guild:1:2:3" });
        ready();
        await flush();
        expect(first).not.toHaveBeenCalled();
        // Sem espera em curso, a live seguinte sai na hora.
        const second = vi.fn();
        app.requestStreamWithTunnel("own", second);
        expect(second).toHaveBeenCalledOnce();
        expect(app.streamTunnelGateway.prepare).toHaveBeenCalledOnce();
        expect(app.showToast).not.toHaveBeenCalled();
    });

    it("encerra a live pela guarda original do Discord, sem esperar o gateway nem a confirmação", () => {
        const app = fixture();
        app.settings.store.enabled = false;
        const request = vi.spyOn(app.streamTunnelStops, "request");
        const send = vi.fn();
        app.stopStreamWithTunnel("guild:1:2:3", send);
        expect(send).toHaveBeenCalledOnce();
        expect(request).not.toHaveBeenCalled();
    });

    it("não pede a pausa do túnel e revoga a permissão do AST uma vez", async () => {
        const app = fixture();
        app.pollStreamTunnel();
        vi.spyOn(app.streamTunnelSessions, "observe").mockReturnValue("guild:1:2:3");
        app.settings.store.enabled = false;
        app.pollStreamTunnel();
        app.pollStreamTunnel();
        await flush();
        expect(app.Native.pauseStreamTunnel).not.toHaveBeenCalled();
        expect(app.Native.releaseStreamTunnelControl).toHaveBeenCalledOnce();
        expect(app.recordRendererError).not.toHaveBeenCalled();
    });

    // Como a opção já desmarcada no início do plugin, o plugin já desativado na primeira leitura não é
    // uma troca feita pelo usuário.
    it("já desativado na primeira leitura, não pede a pausa nem revoga", async () => {
        const app = fixture();
        app.settings.store.enabled = false;
        vi.spyOn(app.streamTunnelSessions, "observe").mockReturnValue("guild:1:2:3");
        app.pollStreamTunnel();
        app.pollStreamTunnel();
        await flush();
        expect(app.Native.pauseStreamTunnel).not.toHaveBeenCalled();
        expect(app.Native.releaseStreamTunnelControl).not.toHaveBeenCalled();
    });

    // Cada troca é uma ação do usuário, e a revogação recusada antes só volta numa delas.
    it("revoga a cada troca de ligado para desligado, da opção ou do plugin, e uma vez só com as duas juntas", async () => {
        const app = fixture();
        const poll = (automatic: boolean, enabled: boolean) => {
            app.settings.store.automaticStreamTunnel = automatic;
            app.settings.store.enabled = enabled;
            app.pollStreamTunnel();
        };
        // A revogação da opção desmarcada é recusada no UAC.
        app.Native.releaseStreamTunnelControl.mockResolvedValueOnce(false);
        poll(true, true);
        poll(false, true);
        await flush();
        expect(app.Native.releaseStreamTunnelControl).toHaveBeenCalledOnce();
        // Desativar o plugin com a opção já desmarcada revoga de novo. Marcar a opção com o plugin
        // desativado não revoga.
        poll(false, false);
        poll(true, false);
        await flush();
        expect(app.Native.releaseStreamTunnelControl).toHaveBeenCalledTimes(2);
        poll(true, true);
        poll(false, false);
        poll(false, false);
        await flush();
        expect(app.Native.releaseStreamTunnelControl).toHaveBeenCalledTimes(3);
        poll(true, true);
        poll(true, false);
        await flush();
        expect(app.Native.releaseStreamTunnelControl).toHaveBeenCalledTimes(4);
        expect(app.recordRendererError).not.toHaveBeenCalled();
    });
});

// A confirmação do encerramento vem do servidor, que nunca recebeu uma live com o pedido removido
// antes do envio. A guarda do GatewayConnectionStore e o STREAM_STOP do plugin encerram a mesma live,
// e a ordem entre os dois no Flux não é conhecida.
describe("encerramento de uma live que o AST preparava", () => {
    const KEY = "guild:1:2:3";
    const failures = (app: ReturnType<typeof fixture>) => app.showToast.mock.calls.filter(([, kind]) => kind === "failure");
    const stop = (app: ReturnType<typeof fixture>, order: string, remove: () => void) => {
        if (order === "guarda primeiro") {
            app.stopStreamWithTunnel(KEY, remove);
            app.stopStreamTunnelSession({ streamKey: KEY });
        } else {
            app.stopStreamTunnelSession({ streamKey: KEY });
            app.stopStreamWithTunnel(KEY, remove);
        }
    };

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each(["guarda primeiro", "STREAM_STOP primeiro"])("cancelada antes do envio, encerra sem esperar a confirmação, e a live seguinte ainda espera; %s", async order => {
        vi.useFakeTimers();
        const app = fixture();
        // A preparação não termina, e o pedido da live não sai.
        app.Native.prepareStreamTunnel.mockImplementationOnce(() => new Promise(() => {}) as never);
        const create = vi.fn();
        const remove = vi.fn();
        app.requestStreamWithTunnel("own", create);
        stop(app, order, remove);
        // Sai na hora pela guarda original, sem prazo de confirmação.
        expect(remove).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(failures(app)).toEqual([]);
        expect(create).not.toHaveBeenCalled();
        // A live seguinte sai, e o encerramento dela ainda espera a confirmação do Discord.
        app.requestStreamWithTunnel("own", create);
        await vi.advanceTimersByTimeAsync(1);
        expect(create).toHaveBeenCalledOnce();
        stop(app, order, remove);
        await vi.advanceTimersByTimeAsync(1);
        expect(remove).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(29_998);
        expect(failures(app)).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(failures(app)).toEqual([[expect.stringContaining("não confirmou o encerramento"), "failure"]]);
    });

    it("depois de uma preparação que falhou, encerra sem esperar a confirmação nem outro aviso", async () => {
        vi.useFakeTimers();
        const app = fixture();
        app.Native.prepareStreamTunnel.mockResolvedValueOnce({ success: false, state: "inactive", error: "fixture" } as never);
        const create = vi.fn();
        const remove = vi.fn();
        app.requestStreamWithTunnel("own", create);
        await vi.advanceTimersByTimeAsync(1);
        expect(failures(app)).toEqual([["fixture", "failure"]]);
        app.stopStreamWithTunnel(KEY, remove);
        expect(remove).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(failures(app)).toEqual([["fixture", "failure"]]);
        expect(create).not.toHaveBeenCalled();
    });
});

// A sessão da própria live é "own", e a pausa do túnel pede a chave real da live. A guarda do
// encerramento e o STREAM_STOP do plugin trazem essa chave.
describe("pausa do túnel depois da própria live que não saiu", () => {
    const KEY = "guild:1:2:3";

    it.each([false, true])("pede a pausa pela chave real, cancelada durante a preparação ou depois do gateway sem confirmação; gateway sem confirmação: %s", async gatewayFails => {
        const app = fixture();
        let finish!: (value: { success: boolean; state: string; tunnelStarted: boolean }) => void;
        app.Native.prepareStreamTunnel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
        if (gatewayFails) app.streamTunnelGateway.prepare.mockRejectedValueOnce(new Error("fixture"));
        const create = vi.fn();
        app.requestStreamWithTunnel("own", create);
        const end = () => {
            app.stopStreamWithTunnel(KEY, vi.fn());
            app.stopStreamTunnelSession({ streamKey: KEY });
        };
        // Cancelada com a preparação em curso, ou encerrada pelo usuário depois da falha.
        if (!gatewayFails) end();
        finish({ success: true, state: "active", tunnelStarted: true });
        await flush();
        if (gatewayFails) end();
        expect(create).not.toHaveBeenCalled();
        // Depois do encerramento, o Discord não tem mais a própria live nem conexões de live.
        app.readStore = ((_store: unknown, method: string) => ({
            known: true,
            value: method === "getCurrentUserActiveStream" ? null : {},
        })) as unknown as typeof app.readStore;
        const now = vi.spyOn(Date, "now");
        try {
            now.mockReturnValue(10_000);
            app.pollStreamTunnel();
            now.mockReturnValue(10_999);
            app.pollStreamTunnel();
            expect(app.Native.pauseStreamTunnel).not.toHaveBeenCalled();
            now.mockReturnValue(11_000);
            app.pollStreamTunnel();
            expect(app.Native.pauseStreamTunnel).toHaveBeenCalledOnce();
            expect(app.Native.pauseStreamTunnel).toHaveBeenCalledWith(KEY);
            await flush();
            expect(app.showToast).toHaveBeenLastCalledWith(expect.stringContaining("túnel desligado"), "success", expect.anything());
        } finally {
            now.mockRestore();
        }
    });
});

// O Discord pode pedir para assistir à própria live, com a chave real dela. A sessão da própria live é
// "own", e esse pedido acompanha o STREAM_CREATE, sem preparação nem sessão própria.
describe("assistir à própria live", () => {
    const KEY = "guild:1:2:3";
    const FRIEND = "guild:1:2:4";

    it("sai logo depois do STREAM_CREATE, sem outra preparação, e a live assistida depois do fim dela ainda pausa o túnel", async () => {
        const app = fixture();
        let finish!: (value: { success: boolean; state: string; tunnelStarted: boolean }) => void;
        app.Native.prepareStreamTunnel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
        const sent: string[] = [];
        app.requestStreamWithTunnel("own", () => sent.push("create"));
        app.watchStreamWithTunnel(KEY, () => sent.push("watch-own"));
        expect(sent).toEqual([]);
        finish({ success: true, state: "active", tunnelStarted: true });
        await flush();
        expect(sent).toEqual(["create", "watch-own"]);
        // Com o pedido da própria live enviado, sai na hora.
        app.watchStreamWithTunnel(KEY, () => sent.push("watch-own-again"));
        expect(sent).toEqual(["create", "watch-own", "watch-own-again"]);
        expect(app.Native.prepareStreamTunnel).toHaveBeenCalledOnce();
        expect(app.showToast.mock.calls.map(([text]) => text)).toEqual([
            "AST: preparando a VPN para iniciar sua live...",
            "AST: conectando a live. Aguarde...",
        ]);
        // A própria live termina, e a live de uma amiga, já conectada, leva à pausa um segundo depois.
        app.stopStreamTunnelSession({ streamKey: KEY });
        const watchFriend = vi.fn();
        app.watchStreamWithTunnel(FRIEND, watchFriend);
        await flush();
        expect(watchFriend).toHaveBeenCalledOnce();
        expect(app.Native.prepareStreamTunnel).toHaveBeenCalledTimes(2);
        app.readStore = ((_store: unknown, method: string) => ({
            known: true,
            value: method === "getCurrentUserActiveStream" ? null : { [FRIEND]: { state: "RTC_CONNECTED" } },
        })) as unknown as typeof app.readStore;
        const now = vi.spyOn(Date, "now");
        try {
            now.mockReturnValue(20_000);
            app.pollStreamTunnel();
            now.mockReturnValue(20_999);
            app.pollStreamTunnel();
            expect(app.Native.pauseStreamTunnel).not.toHaveBeenCalled();
            now.mockReturnValue(21_000);
            app.pollStreamTunnel();
            expect(app.Native.pauseStreamTunnel).toHaveBeenCalledOnce();
            expect(app.Native.pauseStreamTunnel).toHaveBeenCalledWith(FRIEND);
        } finally {
            now.mockRestore();
        }
    });

    it("a falha ao enviar o pedido de assistir fica no log, sem aviso, e a própria live segue enviada", async () => {
        const app = fixture();
        let finish!: (value: { success: boolean; state: string; tunnelStarted: boolean }) => void;
        app.Native.prepareStreamTunnel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
        const create = vi.fn();
        const error = new Error("fixture");
        app.requestStreamWithTunnel("own", create);
        app.watchStreamWithTunnel(KEY, () => { throw error; });
        finish({ success: true, state: "active", tunnelStarted: true });
        await flush();
        expect(create).toHaveBeenCalledOnce();
        expect(app.recordRendererError).toHaveBeenCalledOnce();
        expect(app.recordRendererError).toHaveBeenCalledWith(expect.stringContaining("assistir à própria live"), error);
        expect(app.showToast.mock.calls.filter(([, kind]) => kind === "failure")).toEqual([]);
        expect(app.showToast).toHaveBeenLastCalledWith("AST: conectando a live. Aguarde...", "message", expect.anything());
        expect(app.stopStreamTunnelSession({ streamKey: KEY })).toBe("sent");
    });
});
