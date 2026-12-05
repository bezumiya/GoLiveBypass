import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ownStreamConnection, StreamTunnelGateway, StreamTunnelObserver, StreamTunnelSessions, StreamTunnelStops, type StreamGatewayEvents, type StreamGatewaySocket } from "../../goLiveBypass/stream-tunnel";
import { PluginVpnController } from "../../goLiveBypass/vpn-controller";
import { VPN_OWNER_KIND } from "../../goLiveBypass/vpn-types";
import * as proton from "../../goLiveBypass/vpn-proton";
import * as windows from "../../goLiveBypass/vpn-windows";
import { forcePluginHost } from "./helpers/plugin-host";

const KEY = "guild:1:2:3";
const STREAM = { ownerId: "3", channelId: "2" };
const CONFIG = `[Interface]
PrivateKey = EJmruxrw1y1dxNMn/MwWNjqh6RdtbrrajBqlnlxjoFw=
Address = 10.2.0.2/32
[Peer]
PublicKey = VIsNLxZusibbokXCLvUmRHmYhdIEUsWm+vGHoEvWd20=
AllowedIPs = 0.0.0.0/0
Endpoint = test.invalid:51820
`;

describe("identificação da live própria", () => {
    it("atrasa o envio de STREAM_CREATE sem perder a região escolhida", () => {
        const source = fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/index.tsx"), "utf8");
        const patch = source.slice(source.indexOf('find: ".STREAM_CREATE,{type:"'), source.indexOf('find: ".STREAM_WATCH,{stream_key:"'));
        const replacements = [...patch.matchAll(/match: (\/.+\/),\r?\n\s+replace: "([^"]+)"/g)];
        expect(replacements).toHaveLength(2);
        let method = "streamCreate(e,t,n){let i=arguments.length>3&&void 0!==arguments[3]?arguments[3]:null;this.send(eQ.STREAM_CREATE,{type:e,guild_id:t,channel_id:n,preferred_region:i})}";
        for (const [, expression, replacement] of replacements) {
            const regex = new RegExp(expression.slice(1, -1).replaceAll("\\i", "(?:[A-Za-z_$][\\w$]*)"));
            expect(method.match(regex)).not.toBeNull();
            method = method.replace(regex, replacement.replaceAll("$self", "plugin"));
        }
        const prepare = vi.fn();
        const send = vi.fn();
        const plugin = { startStreamWithTunnel: prepare, pickStreamRegion: () => "atlanta" };
        const gateway = new Function("plugin", "eQ", `return { send: null, ${method} };`)(plugin, { STREAM_CREATE: 18 });
        gateway.send = send;
        gateway.streamCreate("guild", "1", "2", "brazil");
        expect(send).not.toHaveBeenCalled();
        expect(prepare).toHaveBeenCalledTimes(1);
        prepare.mock.calls[0][0]();
        expect(send).toHaveBeenCalledWith(18, { type: "guild", guild_id: "1", channel_id: "2", preferred_region: "atlanta" });
    });

    it("atrasa STREAM_WATCH até preparar o túnel e preserva a live escolhida", () => {
        const source = fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/index.tsx"), "utf8");
        const patch = source.slice(source.indexOf('find: ".STREAM_WATCH,{stream_key:"'), source.indexOf('find: \'"GatewayConnectionStore"\''));
        const replacements = [...patch.matchAll(/match: (\/.+\/),\r?\n\s+replace: "([^"]+)"/g)];
        expect(replacements).toHaveLength(1);
        let method = "streamWatch(e){this.send(eQ.STREAM_WATCH,{stream_key:e})}";
        for (const [, expression, replacement] of replacements) {
            const regex = new RegExp(expression.slice(1, -1).replaceAll("\\i", "(?:[A-Za-z_$][\\w$]*)"));
            expect(method.match(regex)).not.toBeNull();
            method = method.replace(regex, replacement.replaceAll("$self", "plugin"));
        }
        const prepare = vi.fn();
        const send = vi.fn();
        const gateway = new Function("plugin", "eQ", `return { send: null, ${method} };`)({ watchStreamWithTunnel: prepare }, { STREAM_WATCH: 20 });
        gateway.send = send;
        gateway.streamWatch("guild:1:2:4");
        expect(send).not.toHaveBeenCalled();
        expect(prepare).toHaveBeenCalledWith("guild:1:2:4", expect.any(Function));
        prepare.mock.calls[0][1]();
        expect(send).toHaveBeenCalledWith(20, { stream_key: "guild:1:2:4" });
    });

    it("intercepta o encerramento antes da guarda que descartava pedidos durante a reconexão", () => {
        const source = fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/index.tsx"), "utf8");
        const patch = source.slice(source.indexOf('find: \'"GatewayConnectionStore"\''), source.indexOf("startStreamWithTunnel(send:"));
        const replacements = [...patch.matchAll(/match: (\/.+\/),\r?\n\s+replace: "([^"]+)"/g)];
        expect(replacements).toHaveLength(1);
        let method = "function ti(e){Y.isSessionEstablished()&&Y.streamDelete(e)}";
        const [, expression, replacement] = replacements[0];
        const regex = new RegExp(expression.slice(1, -1).replaceAll("\\i", "(?:[A-Za-z_$][\\w$]*)"));
        expect(method.match(regex)).not.toBeNull();
        method = method.replace(regex, replacement.replaceAll("$self", "plugin"));
        const stop = vi.fn();
        const send = vi.fn();
        const socket = { isSessionEstablished: () => false, streamDelete: send };
        const cancel = new Function("plugin", "Y", `${method};return ti;`)({ stopStreamWithTunnel: stop }, socket);
        cancel(KEY);
        expect(send).not.toHaveBeenCalled();
        expect(stop).toHaveBeenCalledWith(KEY, expect.any(Function));
        stop.mock.calls[0][1]();
        expect(send).toHaveBeenCalledWith(KEY);
    });

    it("não confunde uma live assistida com a própria live ainda conectando", () => {
        expect(ownStreamConnection(STREAM, "3", {
            [KEY]: { state: "RTC_CONNECTING" },
            "guild:1:2:4": { state: "RTC_CONNECTED" },
        })).toEqual({ key: KEY, connected: false });
        expect(ownStreamConnection(STREAM, "3", { "guild:1:2:4": { state: "RTC_CONNECTED" } })).toBeNull();
    });

    it("reconhece calls privadas e ignora conexões de outro canal ou stores desconhecidas", () => {
        expect(ownStreamConnection(STREAM, "3", { "call:2:3": { state: "RTC_CONNECTED" } }))
            .toEqual({ key: "call:2:3", connected: true });
        expect(ownStreamConnection(STREAM, "3", { "call:5:3": { state: "RTC_CONNECTED" } })).toBeNull();
        expect(ownStreamConnection(undefined, "3", {})).toBeNull();
        expect(ownStreamConnection(STREAM, "3", { [KEY]: {} })).toBeNull();
        expect(ownStreamConnection(null, "3", {})).toEqual({ key: "", connected: false });
    });

    it("reinicia a margem de um segundo se a leitura da conexão ficar desconhecida", () => {
        const observer = new StreamTunnelObserver();
        const connected = { key: KEY, connected: true };
        expect(observer.observe(connected, 0)).toBeNull();
        expect(observer.observe(null, 900)).toBeNull();
        expect(observer.observe(connected, 1_000)).toBeNull();
        expect(observer.observe(connected, 1_999)).toBeNull();
        expect(observer.observe(connected, 2_000)).toBe(KEY);
    });

    it("aguarda um segundo contínuo e pausa só uma vez, inclusive após reconectar", () => {
        const observer = new StreamTunnelObserver();
        const connected = { key: KEY, connected: true };
        expect(observer.observe(connected, 0)).toBeNull();
        expect(observer.observe(connected, 999)).toBeNull();
        expect(observer.observe({ key: KEY, connected: false }, 1_000)).toBeNull();
        expect(observer.observe(connected, 2_000)).toBeNull();
        expect(observer.observe(connected, 2_999)).toBeNull();
        expect(observer.observe(connected, 3_000)).toBe(KEY);
        observer.observe(null, 3_500);
        observer.observe({ key: KEY, connected: false }, 4_000);
        expect(observer.observe(connected, 5_000)).toBeNull();
        expect(observer.observe(connected, 10_000)).toBeNull();
        observer.observe({ key: "", connected: false }, 11_000);
        observer.observe(connected, 12_000);
        expect(observer.observe(connected, 12_999)).toBeNull();
        expect(observer.observe(connected, 13_000)).toBe(KEY);
    });
});

describe("coordenação de lives transmitidas e assistidas", () => {
    const FRIEND = "guild:1:2:4";
    const OTHER = "guild:1:2:5";
    const ready = { state: "RTC_CONNECTED" };

    it("prepara a live da amiga mesmo depois de pausar a própria e só pausa novamente após conectar", async () => {
        const sessions = new StreamTunnelSessions();
        const prepare = vi.fn(async () => ({ success: true }));
        await sessions.start("own", prepare, vi.fn());
        expect(sessions.observe(STREAM, "3", { [KEY]: ready }, 0)).toBeNull();
        expect(sessions.observe(STREAM, "3", { [KEY]: ready }, 5_000)).toBe(KEY);
        const send = vi.fn();
        const watching = sessions.start(FRIEND, prepare, send);
        expect(send).not.toHaveBeenCalled();
        expect(sessions.observe(STREAM, "3", { [KEY]: ready }, 6_000)).toBeNull();
        await watching;
        expect(prepare).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenCalledOnce();
        expect(sessions.observe(STREAM, "3", { [KEY]: ready, [FRIEND]: { state: "RTC_CONNECTING" } }, 12_000)).toBeNull();
        expect(sessions.observe(STREAM, "3", { [KEY]: ready, [FRIEND]: ready }, 13_000)).toBeNull();
        expect(sessions.observe(STREAM, "3", { [KEY]: ready, [FRIEND]: ready }, 13_999)).toBeNull();
        expect(sessions.observe(STREAM, "3", { [KEY]: ready, [FRIEND]: ready }, 14_000)).toBe(KEY);
    });

    it("funciona somente assistindo e espera todas as lives assistidas pendentes", async () => {
        const sessions = new StreamTunnelSessions();
        await sessions.start(FRIEND, async () => ({ success: true }), vi.fn());
        sessions.observe(null, "3", { [FRIEND]: ready }, 0);
        expect(sessions.observe(null, "3", { [FRIEND]: ready }, 5_000)).toBe(FRIEND);
        await sessions.start(OTHER, async () => ({ success: true }), vi.fn());
        expect(sessions.observe(null, "3", { [FRIEND]: ready }, 6_000)).toBeNull();
        sessions.observe(null, "3", { [FRIEND]: ready, [OTHER]: ready }, 7_000);
        expect(sessions.observe(null, "3", { [FRIEND]: ready, [OTHER]: ready }, 7_999)).toBeNull();
        expect(sessions.observe(null, "3", { [FRIEND]: ready, [OTHER]: ready }, 8_000)).toBe(FRIEND);
    });

    it("iniciar a própria live enquanto assiste também aguarda a nova conexão", async () => {
        const sessions = new StreamTunnelSessions();
        await sessions.start(FRIEND, async () => ({ success: true }), vi.fn());
        sessions.observe(null, "3", { [FRIEND]: ready }, 0);
        sessions.observe(null, "3", { [FRIEND]: ready }, 5_000);
        await sessions.start("own", async () => ({ success: true }), vi.fn());
        expect(sessions.observe(null, "3", { [FRIEND]: ready }, 6_000)).toBeNull();
        expect(sessions.observe(STREAM, "3", { [FRIEND]: ready, [KEY]: { state: "RTC_CONNECTING" } }, 15_000)).toBeNull();
        sessions.observe(STREAM, "3", { [FRIEND]: ready, [KEY]: ready }, 16_000);
        expect(sessions.observe(STREAM, "3", { [FRIEND]: ready, [KEY]: ready }, 16_999)).toBeNull();
        expect(sessions.observe(STREAM, "3", { [FRIEND]: ready, [KEY]: ready }, 17_000)).toBe(KEY);
    });

    it("não reabre uma live assistida cancelada durante a preparação nem interfere na própria", async () => {
        const sessions = new StreamTunnelSessions();
        await sessions.start("own", async () => ({ success: true }), vi.fn());
        let finish!: (result: { success: boolean }) => void;
        const send = vi.fn();
        const watching = sessions.start(FRIEND, () => new Promise(resolve => { finish = resolve; }), send);
        sessions.stop(FRIEND);
        finish({ success: true });
        expect(await watching).toMatchObject({ success: false, suppressed: true });
        expect(send).not.toHaveBeenCalled();
        sessions.observe(STREAM, "3", { [KEY]: ready }, 0);
        expect(sessions.observe(STREAM, "3", { [KEY]: ready }, 5_000)).toBe(KEY);
    });

    it("reconectar a mesma live não retoma o túnel nem inicia outro ciclo", async () => {
        const sessions = new StreamTunnelSessions();
        const prepare = vi.fn(async () => ({ success: true }));
        const send = vi.fn();
        await sessions.start(FRIEND, prepare, send);
        sessions.observe(null, "3", { [FRIEND]: ready }, 0);
        expect(sessions.observe(null, "3", { [FRIEND]: ready }, 5_000)).toBe(FRIEND);
        await sessions.start(FRIEND, prepare, send);
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledTimes(2);
        expect(sessions.observe(null, "3", { [FRIEND]: ready }, 10_000)).toBeNull();
        sessions.stop(FRIEND);
        await sessions.start(FRIEND, prepare, send);
        expect(prepare).toHaveBeenCalledTimes(2);
    });

    it("falha de preparação não envia o pedido de assistir nem bloqueia outra tentativa", async () => {
        const sessions = new StreamTunnelSessions();
        const send = vi.fn();
        expect(await sessions.start(FRIEND, async () => ({ success: false, error: "fixture" }), send)).toMatchObject({ success: false });
        expect(send).not.toHaveBeenCalled();
        await sessions.start(FRIEND, async () => ({ success: true }), send);
        expect(send).toHaveBeenCalledOnce();
    });

    // Sem o AST pronto, a live sai pela conexão atual, e o pedido conta como enviado, com os envios que
    // esperavam por ele.
    it("resultado direto ainda envia o pedido, que conta como enviado no encerramento", async () => {
        const sessions = new StreamTunnelSessions();
        const sent: string[] = [];
        let finish!: (result: { success: boolean; direct: boolean; error: string }) => void;
        const creating = sessions.start("own", () => new Promise(resolve => { finish = resolve; }), () => sent.push("create"));
        sessions.follow("own", () => sent.push("watch-own"), vi.fn());
        finish({ success: false, direct: true, error: "fixture" });
        expect(await creating).toEqual({ success: false, direct: true, error: "fixture" });
        expect(sent).toEqual(["create", "watch-own"]);
        expect(sessions.stop("own")).toBe("sent");
    });

    it("desativar o plugin cancela pedidos que ainda aguardam o túnel", async () => {
        const sessions = new StreamTunnelSessions();
        let finish!: (result: { success: boolean }) => void;
        const send = vi.fn();
        const watching = sessions.start(FRIEND, () => new Promise(resolve => { finish = resolve; }), send);
        sessions.clear();
        finish({ success: true });
        expect(await watching).toMatchObject({ suppressed: true });
        expect(send).not.toHaveBeenCalled();
    });

    it("cancela a entrada sem deixar o túnel ligado quando não há outra live", async () => {
        const sessions = new StreamTunnelSessions();
        await sessions.start(FRIEND, async () => ({ success: true }), vi.fn());
        sessions.stop(FRIEND);
        expect(sessions.observe(undefined, "3", {}, 0)).toBeNull();
        expect(sessions.observe(null, "3", {}, 1_000)).toBeNull();
        expect(sessions.observe(null, "3", {}, 1_999)).toBeNull();
        expect(sessions.observe(null, "3", {}, 2_000)).toBe(FRIEND);
    });

    it("uma segunda solicitação pendente substitui a anterior sem enviar pedidos atrasados", async () => {
        const sessions = new StreamTunnelSessions();
        let finish!: (result: { success: boolean }) => void;
        const firstSend = vi.fn();
        const secondSend = vi.fn();
        const first = sessions.start(FRIEND, () => new Promise(resolve => { finish = resolve; }), firstSend);
        await sessions.start(FRIEND, async () => ({ success: true }), secondSend);
        finish({ success: true });
        expect(await first).toMatchObject({ suppressed: true });
        expect(firstSend).not.toHaveBeenCalled();
        expect(secondSend).toHaveBeenCalledOnce();
    });

    // O pedido que sai antes do envio diz se foi cancelado, para o aviso do túnel que a preparação
    // deixou ligado. O substituído por um repetido não conta como cancelado.
    it("o pedido parado durante a preparação volta como cancelado, e o substituído por um repetido não", async () => {
        const sessions = new StreamTunnelSessions();
        let finish!: (result: { success: boolean; direct?: boolean }) => void;
        const stopped = sessions.start(FRIEND, () => new Promise(resolve => { finish = resolve; }), vi.fn());
        sessions.stop(FRIEND);
        finish({ success: false, direct: true });
        expect(await stopped).toEqual({ success: false, suppressed: true, cancelled: true });
        let fail!: (error: Error) => void;
        const rejected = sessions.start(OTHER, () => new Promise((_resolve, reject) => { fail = reject; }), vi.fn());
        sessions.stop(OTHER);
        fail(new Error("fixture"));
        expect(await rejected).toEqual({ success: false, suppressed: true, cancelled: true });
        const replaced = sessions.start(FRIEND, () => new Promise(resolve => { finish = resolve; }), vi.fn());
        await sessions.start(FRIEND, async () => ({ success: true }), vi.fn());
        finish({ success: false, direct: true });
        expect(await replaced).toEqual({ success: false, suppressed: true });
    });

    // A guarda do encerramento e o STREAM_STOP chamam o stop da mesma live, em qualquer ordem, e só a
    // live com o pedido enviado espera a confirmação do Discord.
    it("o stop informa se o pedido da live saiu, também na segunda chamada", async () => {
        const sessions = new StreamTunnelSessions();
        let finish!: (result: { success: boolean }) => void;
        const send = vi.fn();
        const starting = sessions.start("own", () => new Promise(resolve => { finish = resolve; }), send);
        expect(sessions.stop("own")).toBe("unsent");
        expect(sessions.stop("own")).toBe("unsent");
        finish({ success: true });
        expect(await starting).toMatchObject({ success: false, suppressed: true });
        expect(send).not.toHaveBeenCalled();
        // A live seguinte, com o pedido enviado, conta como enviada, e a marca não fica.
        await sessions.start("own", async () => ({ success: true }), send);
        expect(send).toHaveBeenCalledOnce();
        expect(sessions.stop("own")).toBe("sent");
        expect(sessions.stop("own")).toBe("none");
        expect(sessions.stop(FRIEND)).toBe("none");
    });

    it("a live que falhou na preparação conta como não enviada no encerramento", async () => {
        const sessions = new StreamTunnelSessions();
        await sessions.start(FRIEND, async () => ({ success: false, error: "fixture" }), vi.fn());
        expect(sessions.stop(FRIEND)).toBe("unsent");
        await expect(sessions.start("own", async () => { throw new Error("fixture"); }, vi.fn())).rejects.toThrow("fixture");
        expect(sessions.stop("own")).toBe("unsent");
        // A live própria que a observação encontra conectada conta como enviada, mesmo com a marca.
        sessions.observe(STREAM, "3", { [KEY]: ready }, 0);
        expect(sessions.stop("own")).toBe("sent");
        expect(sessions.stop("own")).toBe("none");
        sessions.clear();
        expect(sessions.stop(FRIEND)).toBe("none");
    });

    // A sessão da própria live é "own", e a pausa do túnel pede a chave real da live, que vem do
    // encerramento. Sem ela, o túnel que a preparação ligou continuava ligado.
    it("cancelar a própria live durante a preparação pede a pausa pela chave real, e assistir antes dela espera a nova conexão", async () => {
        const sessions = new StreamTunnelSessions();
        let finish!: (result: { success: boolean }) => void;
        const send = vi.fn();
        const starting = sessions.start("own", () => new Promise(resolve => { finish = resolve; }), send);
        // A guarda do encerramento e o STREAM_STOP trazem a chave real.
        expect(sessions.stop("own", KEY)).toBe("unsent");
        expect(sessions.stop("own", KEY)).toBe("unsent");
        finish({ success: true });
        expect(await starting).toMatchObject({ success: false, suppressed: true });
        expect(sessions.observe(null, "3", {}, 0)).toBeNull();
        expect(sessions.observe(null, "3", {}, 999)).toBeNull();
        expect(sessions.observe(null, "3", {}, 1_000)).toBe(KEY);
        // Outra live própria cancelada e, antes da pausa dela, assistir a uma live: nada é pausado
        // enquanto a live assistida conecta.
        const again = sessions.start("own", () => new Promise(resolve => { finish = resolve; }), send);
        sessions.stop("own", KEY);
        finish({ success: true });
        await again;
        expect(sessions.observe(null, "3", {}, 2_000)).toBeNull();
        const watching = vi.fn();
        await sessions.start(FRIEND, async () => ({ success: true }), watching);
        expect(watching).toHaveBeenCalledOnce();
        expect(sessions.observe(null, "3", { [FRIEND]: { state: "RTC_CONNECTING" } }, 3_500)).toBeNull();
        expect(sessions.observe(null, "3", { [FRIEND]: { state: "RTC_CONNECTING" } }, 5_000)).toBeNull();
        expect(sessions.observe(null, "3", { [FRIEND]: ready }, 6_000)).toBeNull();
        expect(sessions.observe(null, "3", { [FRIEND]: ready }, 7_000)).toBe(FRIEND);
        expect(send).not.toHaveBeenCalled();
    });

    it.each(["falha", "rejeição"])("a própria live com %s na preparação pede a pausa quando o Discord encerra a tentativa", async mode => {
        const sessions = new StreamTunnelSessions();
        const send = vi.fn();
        // A falha dentro do start, como o gateway que não confirma a reconexão, não tem a chave real.
        const starting = sessions.start("own", async () => {
            if (mode === "rejeição") throw new Error("fixture");
            return { success: false, error: "fixture" };
        }, send);
        if (mode === "rejeição") await expect(starting).rejects.toThrow("fixture");
        else expect(await starting).toMatchObject({ success: false, error: "fixture" });
        // A tentativa continua no Discord, sem conexão da live, e nada é pausado.
        expect(sessions.observe(STREAM, "3", {}, 0)).toBeNull();
        expect(sessions.observe(STREAM, "3", {}, 5_000)).toBeNull();
        // O encerramento da tentativa traz a chave, e a pausa vem um segundo depois.
        expect(sessions.stop("own", KEY)).toBe("unsent");
        expect(sessions.observe(null, "3", {}, 6_000)).toBeNull();
        expect(sessions.observe(null, "3", {}, 6_999)).toBeNull();
        expect(sessions.observe(null, "3", {}, 7_000)).toBe(KEY);
        expect(send).not.toHaveBeenCalled();
    });

    it("a própria live enviada que termina sem conectar pede a pausa uma vez", async () => {
        const sessions = new StreamTunnelSessions();
        const send = vi.fn();
        await sessions.start("own", async () => ({ success: true }), send);
        expect(send).toHaveBeenCalledOnce();
        const connecting = { [KEY]: { state: "RTC_CONNECTING" } };
        expect(sessions.observe(STREAM, "3", connecting, 0)).toBeNull();
        expect(sessions.observe(STREAM, "3", connecting, 5_000)).toBeNull();
        // O Discord encerra a live, pela parada do usuário ou pelo STREAM_DELETE.
        expect(sessions.stop("own", KEY)).toBe("sent");
        expect(sessions.stop("own", KEY)).toBe("none");
        expect(sessions.observe(null, "3", {}, 6_000)).toBeNull();
        expect(sessions.observe(null, "3", {}, 6_999)).toBeNull();
        expect(sessions.observe(null, "3", {}, 7_000)).toBe(KEY);
        expect(sessions.observe(null, "3", {}, 9_000)).toBeNull();
    });

    // O Discord pode pedir para assistir à própria live. Esse pedido acompanha o STREAM_CREATE, como
    // sem o AST, sem outra preparação.
    it("assistir à própria live sai na hora sem pedido pendente e logo depois do STREAM_CREATE que ainda espera a preparação", async () => {
        const sessions = new StreamTunnelSessions();
        const report = vi.fn();
        const sent: string[] = [];
        sessions.follow("own", () => sent.push("watch-before"), report);
        expect(sent).toEqual(["watch-before"]);
        let finish!: (result: { success: boolean }) => void;
        const prepare = vi.fn(() => new Promise<{ success: boolean }>(resolve => { finish = resolve; }));
        const starting = sessions.start("own", prepare, () => sent.push("create"));
        sessions.follow("own", () => sent.push("watch"), report);
        expect(sent).toEqual(["watch-before"]);
        finish({ success: true });
        expect(await starting).toMatchObject({ success: true });
        expect(sent).toEqual(["watch-before", "create", "watch"]);
        // Com o pedido da própria live já enviado, sai na hora.
        sessions.follow("own", () => sent.push("watch-after"), report);
        expect(sent).toEqual(["watch-before", "create", "watch", "watch-after"]);
        expect(prepare).toHaveBeenCalledOnce();
        expect(report).not.toHaveBeenCalled();
        expect(sessions.stop("own", KEY)).toBe("sent");
    });

    it.each(["cancelada", "com falha", "rejeitada", "descartada ao desativar o plugin"])("assistir à própria live não sai sem o STREAM_CREATE, com a preparação %s", async mode => {
        const sessions = new StreamTunnelSessions();
        let finish!: (result: { success: boolean; error?: string }) => void;
        let fail!: (error: Error) => void;
        const create = vi.fn();
        const watch = vi.fn();
        const starting = sessions.start("own", () => new Promise((resolve, reject) => { finish = resolve; fail = reject; }), create);
        sessions.follow("own", watch, vi.fn());
        if (mode === "cancelada") sessions.stop("own", KEY);
        if (mode === "descartada ao desativar o plugin") sessions.clear();
        if (mode === "rejeitada") {
            fail(new Error("fixture"));
            await expect(starting).rejects.toThrow("fixture");
        } else {
            finish(mode === "com falha" ? { success: false, error: "fixture" } : { success: true });
            expect(await starting).toMatchObject({ success: false });
        }
        // A próxima live própria não leva o pedido de assistir descartado.
        await sessions.start("own", async () => ({ success: true }), create);
        expect(create).toHaveBeenCalledOnce();
        expect(watch).not.toHaveBeenCalled();
    });

    it("o STREAM_CREATE repetido durante a preparação leva junto o pedido de assistir à própria live", async () => {
        const sessions = new StreamTunnelSessions();
        const sent: string[] = [];
        let finishFirst!: (result: { success: boolean }) => void;
        let finishSecond!: (result: { success: boolean }) => void;
        const first = sessions.start("own", () => new Promise(resolve => { finishFirst = resolve; }), () => sent.push("create-1"));
        sessions.follow("own", () => sent.push("watch"), vi.fn());
        const second = sessions.start("own", () => new Promise(resolve => { finishSecond = resolve; }), () => sent.push("create-2"));
        finishFirst({ success: true });
        expect(await first).toMatchObject({ success: false, suppressed: true });
        expect(sent).toEqual([]);
        finishSecond({ success: true });
        expect(await second).toMatchObject({ success: true });
        expect(sent).toEqual(["create-2", "watch"]);
    });

    it("a falha ao enviar o pedido de assistir à própria live vai para o log e não desfaz o STREAM_CREATE enviado", async () => {
        const sessions = new StreamTunnelSessions();
        const report = vi.fn();
        const error = new Error("fixture");
        let finish!: (result: { success: boolean }) => void;
        const create = vi.fn();
        const next = vi.fn();
        const starting = sessions.start("own", () => new Promise(resolve => { finish = resolve; }), create);
        sessions.follow("own", () => { throw error; }, report);
        sessions.follow("own", next, report);
        finish({ success: true });
        expect(await starting).toMatchObject({ success: true });
        expect(create).toHaveBeenCalledOnce();
        expect(report).toHaveBeenCalledOnce();
        expect(report).toHaveBeenCalledWith(error);
        // Cada envio adiado tem a própria falha, e a sessão da própria live continua com o pedido enviado.
        expect(next).toHaveBeenCalledOnce();
        expect(sessions.stop("own", KEY)).toBe("sent");
    });
});

describe("confirmação do gateway antes do pedido da live", () => {
    let gateway: StreamTunnelGateway;
    let socket: StreamGatewaySocket;
    let events: StreamGatewayEvents;
    let listeners: Map<string, Set<() => void>>;
    let stops: StreamTunnelStops;

    const emit = (name: string) => { for (const listener of [...(listeners.get(name) ?? [])]) listener(); };

    beforeEach(() => {
        vi.useFakeTimers();
        gateway = new StreamTunnelGateway();
        stops = new StreamTunnelStops();
        listeners = new Map();
        socket = {
            connectionState: "SESSION_ESTABLISHED",
            close: vi.fn(() => { socket.connectionState = "CLOSED"; }),
            connect: vi.fn(() => { socket.connectionState = "RESUMING"; }),
        };
        events = {
            subscribe: (name, listener) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(listener); },
            unsubscribe: (name, listener) => { listeners.get(name)?.delete(listener); },
        };
    });

    afterEach(() => {
        stops.clear();
        gateway.cancel();
        vi.useRealTimers();
    });

    it.each([2_000, 20_279])("o primeiro clique só envia após RESUMED, mesmo com reconexão de %i ms", async delay => {
        const sessions = new StreamTunnelSessions();
        const send = vi.fn();
        const pending = sessions.start("own", async () => {
            await gateway.prepare(socket, events, true);
            return { success: true };
        }, send);
        expect(socket.close).toHaveBeenCalledWith(true);
        expect(socket.connect).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(delay);
        expect(send).not.toHaveBeenCalled();
        expect(gateway.isPreparing()).toBe(true);
        emit("CONNECTION_RESUMED");
        expect(await pending).toMatchObject({ success: true });
        expect(send).toHaveBeenCalledOnce();
        expect(gateway.isPreparing()).toBe(false);
        expect([...listeners.values()].every(set => set.size === 0)).toBe(true);
    });

    it.each([false, true])("transmitir e assistir compartilham a reconexão; cancelamento da própria: %s", async cancelOwn => {
        const sessions = new StreamTunnelSessions();
        const ownSend = vi.fn();
        const watchSend = vi.fn();
        const own = sessions.start("own", async () => { await gateway.prepare(socket, events, true); return { success: true }; }, ownSend);
        const watch = sessions.start("guild:1:2:4", async () => { await gateway.prepare(socket, events, false); return { success: true }; }, watchSend);
        expect(socket.connect).toHaveBeenCalledOnce();
        expect(ownSend).not.toHaveBeenCalled();
        expect(watchSend).not.toHaveBeenCalled();
        if (cancelOwn) sessions.stop("own");
        emit("CONNECTION_RESUMED");
        await Promise.all([own, watch]);
        expect(ownSend).toHaveBeenCalledTimes(cancelOwn ? 0 : 1);
        expect(watchSend).toHaveBeenCalledOnce();
    });

    it("uma espera sem túnel novo ainda força a reconexão quando o túnel inicia, e os dois pedidos saem na confirmação dela", async () => {
        socket.connectionState = "RESUMING";
        const passive = gateway.prepare(socket, events, false);
        expect(socket.close).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(20_000);
        const forced = gateway.prepare(socket, events, true);
        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.close).toHaveBeenCalledWith(true);
        expect(socket.connect).toHaveBeenCalledOnce();
        // Continua uma espera só, sem outra inscrição nem outro prazo.
        expect(listeners.get("CONNECTION_RESUMED")?.size).toBe(1);
        expect(vi.getTimerCount()).toBe(1);
        let settled = false;
        void Promise.allSettled([passive, forced]).then(() => { settled = true; });
        await vi.advanceTimersByTimeAsync(15_000);
        expect(settled).toBe(false);
        emit("CONNECTION_RESUMED");
        await Promise.all([passive, forced]);
        expect(gateway.isPreparing()).toBe(false);
        expect([...listeners.values()].every(set => set.size === 0)).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("o prazo da espera recomeça na reconexão forçada pelo túnel novo", async () => {
        socket.connectionState = "RESUMING";
        const passive = gateway.prepare(socket, events, false);
        await vi.advanceTimersByTimeAsync(20_000);
        const forced = gateway.prepare(socket, events, true);
        const rejected = Promise.allSettled([passive, forced]);
        await vi.advanceTimersByTimeAsync(29_999);
        expect(gateway.isPreparing()).toBe(true);
        await vi.advanceTimersByTimeAsync(1);
        for (const result of await rejected) {
            expect(result).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: expect.stringContaining("não confirmou a reconexão") }) });
        }
        expect(gateway.isPreparing()).toBe(false);
        expect([...listeners.values()].every(set => set.size === 0)).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("encerrar a live com o gateway reconectando e logo transmitir só envia o pedido depois da reconexão forçada", async () => {
        socket.connectionState = "RESUMING";
        const remove = vi.fn();
        const stopping = stops.request("own", () => gateway.prepare(socket, events, false), remove);
        await vi.advanceTimersByTimeAsync(1);
        expect(gateway.isPreparing()).toBe(true);
        // O novo clique em Transmitir descarta o encerramento pendente, como requestStreamWithTunnel.
        stops.confirm("own");
        await stopping;
        const sessions = new StreamTunnelSessions();
        const create = vi.fn();
        const starting = sessions.start("own", async () => {
            await gateway.prepare(socket, events, true);
            return { success: true };
        }, create);
        expect(socket.close).toHaveBeenCalledWith(true);
        expect(socket.connect).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(1);
        expect(create).not.toHaveBeenCalled();
        emit("CONNECTION_RESUMED");
        expect(await starting).toMatchObject({ success: true });
        expect(create).toHaveBeenCalledOnce();
        expect(remove).not.toHaveBeenCalled();
    });

    it("o túnel novo logo depois da confirmação de outra espera ainda força a própria reconexão", async () => {
        socket.connectionState = "RESUMING";
        const passive = gateway.prepare(socket, events, false);
        // A espera anterior termina aqui, e a limpeza dela só roda depois.
        emit("CONNECTION_RESUMED");
        const forced = gateway.prepare(socket, events, true);
        expect(socket.close).toHaveBeenCalledWith(true);
        expect(socket.connect).toHaveBeenCalledOnce();
        await passive;
        let ready = false;
        void forced.then(() => { ready = true; });
        await vi.advanceTimersByTimeAsync(1);
        expect(ready).toBe(false);
        emit("CONNECTION_RESUMED");
        await forced;
        expect(ready).toBe(true);
        expect(gateway.isPreparing()).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("RESUMING ainda aguarda confirmação e CONNECTION_OPEN também libera uma sessão nova", async () => {
        socket.connectionState = "RESUMING";
        let ready = false;
        const pending = gateway.prepare(socket, events, false).then(() => { ready = true; });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(ready).toBe(false);
        expect(socket.close).not.toHaveBeenCalled();
        emit("CONNECTION_OPEN");
        await pending;
        expect(ready).toBe(true);
    });

    it("mantém o gateway estabelecido quando o túnel não mudou", async () => {
        await gateway.prepare(socket, events, false);
        expect(socket.close).not.toHaveBeenCalled();
        expect(socket.connect).not.toHaveBeenCalled();
    });

    it.each(["WILL_RECONNECT", "RESUMING"])("encerra no primeiro clique mesmo com gateway em %s", async state => {
        socket.connectionState = state;
        const send = vi.fn();
        const stopped = stops.request("own", () => gateway.prepare(socket, events, false), send);
        await vi.advanceTimersByTimeAsync(1);
        expect(send).not.toHaveBeenCalled();
        socket.connectionState = "SESSION_ESTABLISHED";
        stops.retry();
        emit("CONNECTION_RESUMED");
        await vi.advanceTimersByTimeAsync(1);
        expect(send).toHaveBeenCalledOnce();
        stops.confirm("own");
        await stopped;
        stops.retry();
        expect(send).toHaveBeenCalledOnce();
        expect(socket.close).not.toHaveBeenCalled();
        expect(socket.connect).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("reenvia o encerramento perdido ao desligar o túnel até receber STREAM_DELETE", async () => {
        const send = vi.fn();
        const stopped = stops.request("own", () => gateway.prepare(socket, events, false), send);
        await vi.advanceTimersByTimeAsync(1);
        expect(send).toHaveBeenCalledOnce();
        stops.retry();
        expect(send).toHaveBeenCalledTimes(2);
        stops.confirm("own");
        await stopped;
        stops.retry();
        expect(send).toHaveBeenCalledTimes(2);
        expect(socket.close).not.toHaveBeenCalled();
    });

    it("confirmar a própria live não cancela o encerramento da live assistida", async () => {
        const own = vi.fn();
        const friend = vi.fn();
        const pendingOwn = stops.request("own", async () => {}, own);
        const pendingFriend = stops.request("guild:1:2:4", async () => {}, friend);
        await vi.advanceTimersByTimeAsync(1);
        stops.confirm("own");
        await pendingOwn;
        stops.retry();
        expect(own).toHaveBeenCalledOnce();
        expect(friend).toHaveBeenCalledTimes(2);
        stops.confirm("guild:1:2:4");
        await pendingFriend;
    });

    it("cancelar enquanto prepara não envia uma live nem deixa um encerramento atrasado", async () => {
        const sessions = new StreamTunnelSessions();
        const create = vi.fn();
        const remove = vi.fn();
        const starting = sessions.start("own", async () => {
            await gateway.prepare(socket, events, true);
            return { success: true };
        }, create);
        sessions.stop("own");
        const stopping = stops.request("own", () => gateway.prepare(socket, events, false), remove);
        await vi.advanceTimersByTimeAsync(1);
        stops.confirm("own");
        await stopping;
        emit("CONNECTION_RESUMED");
        await starting;
        await vi.advanceTimersByTimeAsync(1);
        stops.retry();
        expect(create).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
    });

    it("falha de preparação e falta de confirmação liberam os pedidos sem reenvio infinito", async () => {
        const send = vi.fn();
        await expect(stops.request("own", async () => { throw new Error("gateway indisponível"); }, send)).rejects.toThrow("gateway indisponível");
        const pending = stops.request("own", async () => {}, send);
        const rejected = expect(pending).rejects.toThrow("não confirmou o encerramento");
        await vi.advanceTimersByTimeAsync(30_000);
        await rejected;
        stops.retry();
        expect(send).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("logout ou desativação limpa encerramentos sem reenviá-los ao retornar", async () => {
        const send = vi.fn();
        const pending = stops.request("own", () => gateway.prepare(socket, events, false), send);
        await vi.advanceTimersByTimeAsync(1);
        stops.clear();
        await pending;
        stops.retry();
        expect(send).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("cancelamento imediato não inicia uma espera de gateway depois de desativar o plugin", async () => {
        const prepare = vi.fn(() => gateway.prepare(socket, events, false));
        const send = vi.fn();
        const pending = stops.request("own", prepare, send);
        stops.clear();
        await pending;
        await vi.advanceTimersByTimeAsync(1);
        expect(prepare).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(gateway.isPreparing()).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("aguarda a conexão do gateway que já estava fechado", async () => {
        socket.connectionState = "CLOSED";
        const pending = gateway.prepare(socket, events, false);
        expect(socket.close).not.toHaveBeenCalled();
        expect(socket.connect).toHaveBeenCalledOnce();
        emit("CONNECTION_RESUMED");
        await pending;
    });

    it("cancelar o pedido durante a reconexão não envia uma live atrasada", async () => {
        const sessions = new StreamTunnelSessions();
        const send = vi.fn();
        const pending = sessions.start("own", async () => { await gateway.prepare(socket, events, true); return { success: true }; }, send);
        await vi.advanceTimersByTimeAsync(16_000);
        sessions.stop("own");
        await vi.advanceTimersByTimeAsync(4_279);
        emit("CONNECTION_RESUMED");
        expect(await pending).toMatchObject({ success: false, suppressed: true });
        expect(send).not.toHaveBeenCalled();
    });

    it("timeout libera recursos e permite outra tentativa sem enviar o pedido perdido", async () => {
        const sessions = new StreamTunnelSessions();
        const send = vi.fn();
        const pending = sessions.start("own", async () => { await gateway.prepare(socket, events, true); return { success: true }; }, send);
        const rejected = expect(pending).rejects.toThrow("não confirmou a reconexão");
        await vi.advanceTimersByTimeAsync(30_000);
        await rejected;
        expect(gateway.isPreparing()).toBe(false);
        expect([...listeners.values()].every(set => set.size === 0)).toBe(true);
        emit("CONNECTION_RESUMED");
        expect(send).not.toHaveBeenCalled();
        const retry = gateway.prepare(socket, events, false);
        emit("CONNECTION_RESUMED");
        await retry;
    });

    it("desativar o plugin cancela a espera do gateway e remove listeners e timeout", async () => {
        const sessions = new StreamTunnelSessions();
        const send = vi.fn();
        const pending = sessions.start("own", async () => { await gateway.prepare(socket, events, true); return { success: true }; }, send);
        sessions.clear();
        gateway.cancel();
        expect(await pending).toMatchObject({ success: false, suppressed: true });
        expect(send).not.toHaveBeenCalled();
        expect(gateway.isPreparing()).toBe(false);
        expect([...listeners.values()].every(set => set.size === 0)).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe("ciclo automático do túnel Windows", () => {
    let restoreHost: () => void;
    let root: string;
    let instance: PluginVpnController;
    let inspection: windows.WireSockInspection;
    let automaticStreamTunnel: boolean;
    let pluginEnabled: boolean;
    const relaunch = vi.fn();

    beforeEach(async () => {
        restoreHost = forcePluginHost("win32");
        vi.useFakeTimers();
        automaticStreamTunnel = true;
        pluginEnabled = true;
        root = fs.mkdtempSync(path.join(os.tmpdir(), "golive-stream-tunnel-"));
        const profile = path.join(root, "source.conf");
        fs.writeFileSync(profile, CONFIG);
        inspection = { active: true, owned: true, reliable: true, origin: "plugin", services: ["wiresock-client-service"], processIds: [4242], managedServices: [], managedProcessIds: [], reason: null, configPath: windows.streamTunnelServiceConfigPath() };
        vi.spyOn(windows, "inspectWireSock").mockImplementation(() => inspection);
        vi.spyOn(windows, "inspectWireSockUntilReliableAsync").mockImplementation(async () => inspection);
        vi.spyOn(windows, "diagnoseWindowsNetwork").mockResolvedValue({ ok: true, detail: "fixture" } as never);
        vi.spyOn(proton, "findProtonConfgenExe").mockImplementation(() => { throw new Error("fixture sem probe"); });
        vi.spyOn(windows, "ensureStreamTunnelControl").mockResolvedValue("ok");
        vi.spyOn(windows, "revokeStreamTunnelControl").mockResolvedValue(true);
        vi.spyOn(windows, "stopOwnedWireSock").mockImplementation(async () => {
            inspection = { ...inspection, active: false, owned: false, services: [], processIds: [] };
            return { stopped: true, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false };
        });
        vi.spyOn(windows, "startWireSockService").mockImplementation(async (configPath, _raw, apps) => {
            inspection = { ...inspection, active: true, owned: true };
            return { configPath, executable: "fixture.exe", allowedApps: apps.join(", "), serviceReused: true };
        });
        instance = new PluginVpnController({
            dataDir: root,
            guiDataDir: path.join(root, "gui"),
            readSettings: () => ({ mode: "custom", customConfigPath: profile, automaticStreamTunnel }),
            isEnabled: () => pluginEnabled,
            log: vi.fn(),
            requestRelaunch: relaunch,
        });
        fs.writeFileSync(instance.paths.ownerPath, JSON.stringify({ kind: VPN_OWNER_KIND, pid: process.pid, generation: 1, profilePath: instance.paths.profilePath, configPath: instance.paths.serviceConfigPath, restarting: false, createdAt: Date.now() }));
        await instance.initialize();
        await instance.prepareStreamTunnel();
    });

    afterEach(async () => {
        await instance.shutdown(false);
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.restoreAllMocks();
        relaunch.mockReset();
        restoreHost();
        expect(path.basename(root)).toMatch(/^golive-stream-tunnel-/);
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("pausa só o túnel próprio e retoma para a próxima live sem relançar o Discord", async () => {
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true });
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
        expect(instance.getStatus(inspection)).toMatchObject({ active: false, streamTunnelPaused: true });
        expect(windows.stopOwnedWireSock).toHaveBeenCalledTimes(1);
        expect(windows.stopOwnedWireSock).toHaveBeenCalledWith(instance.paths.serviceConfigPath, expect.any(Function), expect.objectContaining({ owned: true }), { manual: false, serviceOnly: true });
        await instance.pauseStreamTunnel(KEY);
        expect(windows.stopOwnedWireSock).toHaveBeenCalledTimes(1);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(windows.startWireSockService).toHaveBeenCalledTimes(1);
        expect(windows.startWireSockService).toHaveBeenCalledWith(instance.paths.serviceConfigPath, expect.any(String), expect.any(Array), expect.any(Function), expect.objectContaining({ preferExisting: true, confirmedInspection: expect.objectContaining({ reliable: true, active: false }) }));
        expect(instance.getStatus(inspection)).toMatchObject({ active: true, streamTunnelPaused: false });
        expect(relaunch).not.toHaveBeenCalled();
    });

    it("informa ao renderer quando é necessário retomar o gateway", async () => {
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, tunnelStarted: false });
        await instance.pauseStreamTunnel(KEY);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, tunnelStarted: true });
        expect(relaunch).not.toHaveBeenCalled();
    });

    it("reutiliza as permissões e uma única inspeção por etapa nos ciclos seguintes", async () => {
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        vi.mocked(windows.inspectWireSockUntilReliableAsync).mockClear();
        await instance.pauseStreamTunnel(KEY);
        expect(windows.inspectWireSockUntilReliableAsync).toHaveBeenCalledOnce();
        await instance.prepareStreamTunnel();
        expect(windows.inspectWireSockUntilReliableAsync).toHaveBeenCalledTimes(2);
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
    });

    it("refaz as permissões quando o serviço precisou ser recriado", async () => {
        await instance.pauseStreamTunnel(KEY);
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        vi.mocked(windows.startWireSockService).mockImplementationOnce(async (configPath, _raw, apps) => {
            inspection = { ...inspection, active: true, owned: true };
            return { configPath, executable: "fixture.exe", allowedApps: apps.join(", "), serviceReused: false };
        });
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
    });

    // O probe de rota tem nome novo a cada ativação: no AllowedApps do AST, o perfil do serviço
    // mudaria a cada live e a retomada sem UAC, que só vale para o perfil já publicado, nunca viria.
    it("o início automático não põe o probe de rota no AllowedApps; a ativação pelo painel continua com ele", async () => {
        vi.mocked(proton.findProtonConfgenExe).mockReturnValue(path.join(root, "proton-confgen.exe"));
        vi.spyOn(windows, "copyRouteProbe").mockImplementation(() => {});
        const probes = (apps: string[]) => apps.filter(app => windows.isManagedRouteProbePath(root, app));
        for (let cycle = 0; cycle < 2; cycle++) {
            expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
            expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        }
        const automatic = vi.mocked(windows.startWireSockService).mock.calls.map(([, , apps]) => apps);
        expect(automatic).toHaveLength(2);
        expect(automatic.map(probes)).toEqual([[], []]);
        expect(automatic[1]).toEqual(automatic[0]);
        expect(windows.copyRouteProbe).not.toHaveBeenCalled();

        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
        await instance.enable();
        expect(windows.startWireSockService).toHaveBeenCalledTimes(3);
        const [, , manual] = vi.mocked(windows.startWireSockService).mock.calls[2];
        expect(probes(manual)).toHaveLength(1);
        expect(windows.copyRouteProbe).toHaveBeenCalledOnce();
    });

    it("reconfigura o serviço de instalações antigas antes de conceder o controle", async () => {
        await instance.shutdown(false);
        vi.mocked(windows.startWireSockService).mockClear();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        inspection = { ...inspection, active: true, owned: true, configPath: instance.paths.serviceConfigPath };
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true });
        expect(windows.startWireSockService).toHaveBeenCalledOnce();
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledWith(windows.streamTunnelServiceConfigPath(), expect.any(Function));
    });

    // O pedido da live não pode sair pela conexão do gateway aberta antes de o túnel (re)iniciar:
    // é o cenário do erro 2001. Todo (re)início deixa a retomada pendente até uma preparação dar certo.
    const migrateToProtectedProfile = async (configPath: string, _raw: string, apps: string[]) => {
        inspection = { ...inspection, active: true, owned: true, configPath: windows.streamTunnelServiceConfigPath() };
        return { configPath, executable: "fixture.exe", allowedApps: apps.join(", "), serviceReused: false };
    };

    it("pede a retomada do gateway depois de migrar o serviço de instalações antigas", async () => {
        inspection = { ...inspection, configPath: instance.paths.serviceConfigPath };
        vi.mocked(windows.startWireSockService).mockImplementationOnce(migrateToProtectedProfile);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: true });
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: false });
        expect(windows.startWireSockService).toHaveBeenCalledOnce();
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
    });

    it("migração recusada mantém o túnel anterior ativo, com lock e watchdog, e a próxima live tenta de novo", async () => {
        const legacy = { ...inspection, configPath: instance.paths.serviceConfigPath };
        inspection = legacy;
        vi.mocked(windows.startWireSockService).mockRejectedValueOnce(new Error("Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs."));
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: false, state: "active", error: expect.stringContaining("Não foi possível configurar/iniciar") });
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
        expect(inspection).toBe(legacy);
        expect(instance.getStatus(inspection)).toMatchObject({ state: "active", active: true, owned: true, lastDiagnostic: expect.objectContaining({ kind: "wireguard", ok: false }) });
        expect(JSON.parse(fs.readFileSync(instance.paths.ownerPath, "utf8"))).toMatchObject({ pid: process.pid });
        // O watchdog continua conferindo o túnel que ficou ativo.
        const watched = vi.spyOn(windows, "inspectWireSockAsync").mockImplementation(async () => inspection);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(watched).toHaveBeenCalled();
        expect(instance.getStatus(inspection).state).toBe("active");

        vi.mocked(windows.startWireSockService).mockImplementationOnce(migrateToProtectedProfile);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: true });
        expect(windows.startWireSockService).toHaveBeenCalledTimes(2);
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
    });

    it("migração que falha depois de outra instância assumir o lock não marca o túnel como ativo", async () => {
        inspection = { ...inspection, configPath: instance.paths.serviceConfigPath };
        // Outra instância viva assume o lock durante a migração: o túnel ativo deixa de ser deste processo.
        const foreign = { kind: VPN_OWNER_KIND, pid: process.ppid, generation: 7, profilePath: instance.paths.profilePath, configPath: instance.paths.serviceConfigPath, restarting: false, createdAt: Date.now() + 1 };
        vi.mocked(windows.startWireSockService).mockImplementationOnce(async () => {
            fs.writeFileSync(instance.paths.ownerPath, JSON.stringify(foreign));
            throw new Error("Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs.");
        });
        const result = await instance.prepareStreamTunnel();
        expect(result).toMatchObject({ success: false });
        expect(result.state).not.toBe("active");
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
        const log = (instance as unknown as { options: { log: ReturnType<typeof vi.fn> } }).options.log;
        expect(log).not.toHaveBeenCalledWith("warn", expect.stringContaining("o túnel anterior continua ativo"), expect.anything());
    });

    // Sem a permissão do AST, recusada no UAC ou com falha, o túnel iniciado não pausa depois da live.
    // A live sai por ele, com a retomada do gateway que o início deixou pendente e o aviso de que a call
    // fica na VPN.
    it.each([
        ["declined", "A autorização do Windows para pausar o túnel foi recusada. A call fica na VPN até você usar Restaurar rede."],
        ["failed", "Não consegui a autorização do Windows para pausar o túnel. A call fica na VPN até você usar Restaurar rede."],
    ] as const)("a permissão que volta %s deixa a live sair pelo túnel iniciado, com a retomada do gateway e o aviso", async (permission, warning) => {
        await instance.shutdown(false);
        vi.mocked(windows.startWireSockService).mockClear();
        vi.mocked(windows.stopOwnedWireSock).mockClear();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockResolvedValueOnce(permission);
        expect(await instance.prepareStreamTunnel()).toEqual({ success: false, direct: true, state: "active", tunnelStarted: true, tunnelKept: true, error: warning });
        expect(windows.startWireSockService).toHaveBeenCalledOnce();
        // A call fica na VPN: sem a permissão, a pausa não acontece.
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, suppressed: true });
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
    });

    it("a falha da permissão não fica guardada: a live seguinte pede a permissão de novo", async () => {
        await instance.shutdown(false);
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockResolvedValueOnce("failed");
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: false, direct: true, tunnelStarted: true });
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, state: "active", tunnelStarted: false });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    // A opção desmarcada com o UAC da permissão aberto deixa a live seguir como sem o AST, com a
    // retomada do gateway que o início deixou pendente, e a recusa dada nesse UAC não fica guardada.
    it("desmarcar a opção com o UAC da permissão aberto e a resposta declined deixa a live sair sem o AST", async () => {
        await instance.shutdown(false);
        let answerUac!: (result: windows.WireSockElevationResult) => void;
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockImplementationOnce(() => new Promise(resolve => { answerUac = resolve; }));
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(answerUac).toBeTypeOf("function"));
        automaticStreamTunnel = false;
        answerUac("declined");
        expect(await prepare).toEqual({ success: true, suppressed: true, state: "active", tunnelStarted: true });
        automaticStreamTunnel = true;
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, state: "active", tunnelStarted: false });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    it("remove a permissão do serviço ao desativar o plugin", async () => {
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        await instance.shutdown(false, { releaseControl: true });
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledWith(expect.any(Function), windows.streamTunnelServiceConfigPath());
    });

    // Quem revoga ao desmarcar a opção é o renderer, que chama releaseStreamTunnelControl na troca.
    // Uma live pedida com a opção desmarcada não revoga nem pede UAC.
    it("revoga a permissão quando a opção é desmarcada, e não na live pedida com ela desmarcada", async () => {
        automaticStreamTunnel = false;
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, suppressed: true });
        expect(windows.revokeStreamTunnelControl).not.toHaveBeenCalled();
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledWith(expect.any(Function), windows.streamTunnelServiceConfigPath());
    });

    /** O Discord reaberto: um controlador novo, que não pediu a permissão do AST nesta sessão. */
    const reopenDiscord = async () => {
        await instance.shutdown(false);
        instance = new PluginVpnController({
            dataDir: root,
            guiDataDir: path.join(root, "gui"),
            readSettings: () => ({ mode: "custom", customConfigPath: path.join(root, "source.conf"), automaticStreamTunnel }),
            isEnabled: () => pluginEnabled,
            log: vi.fn(),
            requestRelaunch: relaunch,
        });
        await instance.initialize();
    };

    // As ações do usuário que revogam a permissão do AST. O fechamento do Discord não está entre elas.
    const releases: Array<[string, (controller: PluginVpnController) => Promise<unknown>]> = [
        ["desmarcar a opção", controller => controller.releaseStreamTunnelControl()],
        ["desativar o plugin", controller => controller.shutdown(false, { releaseControl: true })],
        ["Restaurar rede", controller => controller.restoreNetwork()],
    ];

    it.each(releases)("%s revoga a permissão deixada por uma sessão anterior, uma vez só", async (_name, release) => {
        await reopenDiscord();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        await release(instance);
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledWith(expect.any(Function), windows.streamTunnelServiceConfigPath());
        // Revogada, a permissão não volta a ser conferida pelas ações seguintes.
        for (const [, again] of releases) await again(instance);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
    });

    // A recusa fica guardada, e cada live não abre outro UAC da permissão. Só as ações do usuário que
    // revogam a permissão a esquecem. Ativar pelo painel não está entre elas.
    it.each(releases)("a permissão recusada não é pedida de novo a cada live, até %s", async (_name, release) => {
        await instance.shutdown(false);
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockResolvedValueOnce("declined");
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: false, direct: true, tunnelStarted: true });
        const declined = { success: false, direct: true, state: "active", tunnelStarted: false, tunnelKept: true, error: expect.stringContaining("foi recusada") };
        expect(await instance.prepareStreamTunnel()).toEqual(declined);
        await instance.enable();
        expect(await instance.prepareStreamTunnel()).toEqual(declined);
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        await release(instance);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    it("Ativar pelo painel não faz esquecer a permissão dada antes, e desmarcar a opção depois a revoga", async () => {
        await instance.enable();
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledWith(expect.any(Function), windows.streamTunnelServiceConfigPath());
    });

    it("fechar o Discord não revoga a permissão, nem a pedida nesta sessão nem a de uma sessão anterior", async () => {
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        await reopenDiscord();
        await instance.shutdown(false);
        expect(windows.revokeStreamTunnelControl).not.toHaveBeenCalled();
    });

    it("revogação recusada fica no log, e só a próxima ação do usuário tenta de novo", async () => {
        const log = (instance as unknown as { options: { log: ReturnType<typeof vi.fn> } }).options.log;
        vi.mocked(windows.revokeStreamTunnelControl).mockClear().mockResolvedValueOnce(false);
        expect(await instance.releaseStreamTunnelControl()).toBe(false);
        expect(log).toHaveBeenCalledWith("warn", "a permissão do AST pode continuar no serviço WireSock; a próxima ação do usuário tenta revogar de novo");
        // Nada tenta de novo sozinho: nem o tempo, nem uma live com a opção desmarcada, nem o fechamento.
        vi.spyOn(windows, "inspectWireSockAsync").mockImplementation(async () => inspection);
        await vi.advanceTimersByTimeAsync(60_000);
        automaticStreamTunnel = false;
        await instance.prepareStreamTunnel();
        await instance.shutdown(false);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledTimes(2);
        // Feita a revogação, a marca sai.
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    it("um novo pedido da permissão, mesmo recusado, volta a marcá-la para a revogação", async () => {
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockResolvedValueOnce("declined");
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: false, direct: true, error: expect.stringContaining("foi recusada") });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    // A revogação entra na fila do controlador: não corre ao lado do UAC da permissão, que edita a
    // mesma DACL, e o controle dado por esse UAC não fica pronto depois dela.
    it("desmarcar a opção com o UAC da permissão do AST aberto revoga depois da resposta dele", async () => {
        await instance.shutdown(false);
        vi.mocked(windows.stopOwnedWireSock).mockClear();
        let answerUac!: (result: windows.WireSockElevationResult) => void;
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockImplementationOnce(() => new Promise(resolve => { answerUac = resolve; }));
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(answerUac).toBeTypeOf("function"));
        automaticStreamTunnel = false;
        const release = instance.releaseStreamTunnelControl();
        await vi.advanceTimersByTimeAsync(10);
        expect(windows.revokeStreamTunnelControl).not.toHaveBeenCalled();
        answerUac("ok");
        expect(await prepare).toMatchObject({ success: true });
        expect(await release).toBe(true);
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        const [granted] = vi.mocked(windows.ensureStreamTunnelControl).mock.invocationCallOrder;
        const [revoked] = vi.mocked(windows.revokeStreamTunnelControl).mock.invocationCallOrder;
        expect(granted).toBeLessThan(revoked);
        // Com a opção marcada de novo, a pausa seguinte não usa a permissão revogada.
        automaticStreamTunnel = true;
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, suppressed: true });
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
    });

    // A revogação pede UAC e tira o início/parada que o sc stop usa sem elevação: feita antes da
    // parada, a parada pedia outro UAC.
    const endings: Array<[string, (controller: PluginVpnController) => Promise<unknown>]> = [
        ["desativar o plugin", controller => controller.shutdown(false, { releaseControl: true })],
        ["Restaurar rede", controller => controller.restoreNetwork()],
    ];

    it.each(endings)("%s para o serviço ainda com a permissão do AST e só depois a revoga", async (_name, end) => {
        let finishStop!: () => void;
        vi.mocked(windows.stopOwnedWireSock).mockImplementationOnce(() => new Promise(resolve => {
            finishStop = () => {
                inspection = { ...inspection, active: false, owned: false, services: [], processIds: [] };
                resolve({ stopped: true, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false });
            };
        }));
        vi.mocked(windows.revokeStreamTunnelControl).mockClear().mockResolvedValueOnce(false);
        const operation = end(instance);
        await vi.waitFor(() => expect(finishStop).toBeTypeOf("function"));
        const revokedDuringStop = vi.mocked(windows.revokeStreamTunnelControl).mock.calls.length;
        finishStop();
        expect(revokedDuringStop).toBe(0);
        // O resultado é o da parada, mesmo com a revogação falhando.
        expect(await operation).toMatchObject({ success: true, state: "inactive" });
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledWith(expect.any(Function), windows.streamTunnelServiceConfigPath());
    });

    it.each(endings)("%s revoga mesmo se a parada lançar, sem esconder o erro", async (_name, end) => {
        vi.mocked(windows.stopOwnedWireSock).mockClear().mockRejectedValueOnce(new Error("fixture: parada lançou"));
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        await expect(end(instance)).rejects.toThrow("fixture: parada lançou");
        expect(windows.stopOwnedWireSock).toHaveBeenCalledOnce();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledWith(expect.any(Function), windows.streamTunnelServiceConfigPath());
        const [stopped] = vi.mocked(windows.stopOwnedWireSock).mock.invocationCallOrder;
        const [revoked] = vi.mocked(windows.revokeStreamTunnelControl).mock.invocationCallOrder;
        expect(stopped).toBeLessThan(revoked);
    });

    it("inicia automaticamente após reabrir o Discord com a VPN desligada", async () => {
        await instance.shutdown(false);
        instance = new PluginVpnController({
            dataDir: root,
            guiDataDir: path.join(root, "gui"),
            readSettings: () => ({ mode: "custom", customConfigPath: path.join(root, "source.conf"), automaticStreamTunnel }),
            isEnabled: () => true,
            log: vi.fn(),
            requestRelaunch: relaunch,
        });
        await instance.initialize();
        expect(instance.getStatus(inspection).state).toBe("inactive");
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(windows.startWireSockService).toHaveBeenCalledWith(instance.paths.serviceConfigPath, expect.any(String), expect.any(Array), expect.any(Function), expect.objectContaining({ preferExisting: true }));
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
        expect(relaunch).not.toHaveBeenCalled();
    });

    it("Restaurar rede cancela a preparação pendente, mas uma nova live inicia a VPN automaticamente", async () => {
        const pending = instance.prepareStreamTunnel();
        const restore = instance.restoreNetwork();
        expect(await pending).toMatchObject({ success: false, suppressed: true });
        await restore;
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(relaunch).not.toHaveBeenCalled();
    });

    // Cancelamentos que chegam no meio de uma etapa demorada da preparação: a live é descartada em
    // silêncio, sem o resultado da etapa.
    const cancels: Array<[string, (controller: PluginVpnController) => Promise<unknown>]> = [
        ["Restaurar rede", controller => controller.restoreNetwork()],
        ["desativar o plugin", controller => controller.shutdown(false, { releaseControl: true })],
        ["o plugin desligado", async () => { pluginEnabled = false; }],
    ];

    // A resposta do UAC chega depois do cancelamento. Aceito, ele não envia a live. Recusado, não mostra
    // o aviso da permissão.
    const uacAnswers = cancels.flatMap(([name, cancel]) => (["ok", "declined"] as const).map(answer => [name, answer, cancel] as const));

    it.each(uacAnswers)("%s com o UAC da permissão do AST aberto e a resposta %s descarta a live em silêncio e não marca o controle como pronto", async (name, answer, cancel) => {
        await instance.shutdown(false);
        let answerUac!: (result: windows.WireSockElevationResult) => void;
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockImplementationOnce(() => new Promise(resolve => { answerUac = resolve; }));
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(answerUac).toBeTypeOf("function"));
        vi.mocked(windows.revokeStreamTunnelControl).mockClear();
        const cancelled = cancel(instance);
        // A revogação espera a resposta do UAC: a permissão aceita nele também sai.
        await vi.advanceTimersByTimeAsync(10);
        expect(windows.revokeStreamTunnelControl).not.toHaveBeenCalled();
        answerUac(answer);
        expect(await prepare).toEqual({ success: false, state: "active", suppressed: true });
        await cancelled;
        // Restaurar rede e a desativação do plugin revogam depois da resposta. O plugin desligado sem
        // reiniciar não passa por aqui: quem pede a revogação nesse caso é o renderer.
        expect(windows.revokeStreamTunnelControl).toHaveBeenCalledTimes(name === "o plugin desligado" ? 0 : 1);
        pluginEnabled = true;
        // A live seguinte confere a permissão de novo.
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    it.each(cancels)("%s durante a ativação que falha descarta a live sem o erro da ativação", async (_name, cancel) => {
        await instance.shutdown(false);
        let failStart!: (error: Error) => void;
        vi.mocked(windows.startWireSockService).mockImplementationOnce(() => new Promise((_resolve, reject) => { failStart = reject; }));
        vi.mocked(windows.inspectWireSockUntilReliableAsync).mockClear();
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(failStart).toBeTypeOf("function"));
        const cancelled = cancel(instance);
        failStart(new Error("Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs."));
        expect(await prepare).toEqual({ success: false, state: "inactive", suppressed: true });
        // O cancelamento é conferido logo depois da ativação, antes de qualquer outra leitura do WireSock.
        expect(windows.inspectWireSockUntilReliableAsync).toHaveBeenCalledOnce();
        await cancelled;
    });

    // As outras etapas demoradas: a primeira leitura do WireSock e a ativação que dá certo, também com a
    // recusa da permissão guardada. O cancelamento nelas descarta a live sem pedir a permissão.
    const startPending = () => {
        let finishStart!: () => void;
        vi.mocked(windows.startWireSockService).mockImplementationOnce((configPath, _raw, apps) => new Promise(resolve => {
            finishStart = () => {
                inspection = { ...inspection, active: true, owned: true };
                resolve({ configPath, executable: "fixture.exe", allowedApps: apps.join(", "), serviceReused: true });
            };
        }));
        return () => finishStart;
    };

    it.each(cancels)("%s durante a primeira leitura do WireSock descarta a live sem pedir a permissão", async (_name, cancel) => {
        let answerRead!: () => void;
        vi.mocked(windows.inspectWireSockUntilReliableAsync).mockImplementationOnce(() => new Promise(resolve => { answerRead = () => resolve(inspection); }));
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(answerRead).toBeTypeOf("function"));
        const cancelled = cancel(instance);
        answerRead();
        expect(await prepare).toMatchObject({ success: false, suppressed: true });
        await cancelled;
        pluginEnabled = true;
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
    });

    it.each(cancels)("%s durante a ativação que dá certo descarta a live sem pedir a permissão", async (_name, cancel) => {
        await instance.shutdown(false);
        const finish = startPending();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(finish()).toBeTypeOf("function"));
        const cancelled = cancel(instance);
        finish()();
        expect(await prepare).toMatchObject({ success: false, suppressed: true });
        await cancelled;
        pluginEnabled = true;
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
    });

    it.each(cancels)("%s durante a ativação que dá certo, com a recusa guardada, descarta a live em vez de deixá-la sair", async (_name, cancel) => {
        await instance.shutdown(false);
        vi.mocked(windows.ensureStreamTunnelControl).mockResolvedValueOnce("declined");
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: false, direct: true });
        await instance.shutdown(false);
        const finish = startPending();
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(finish()).toBeTypeOf("function"));
        const cancelled = cancel(instance);
        finish()();
        expect(await prepare).toMatchObject({ success: false, suppressed: true });
        await cancelled;
        pluginEnabled = true;
    });

    // Outra instância do GoLiveBypass, de outro Discord aberto como o PTB, ligou a VPN do plugin: o túnel
    // é do plugin, mas o lock é dela, que está viva. A adoção recusada conta como a ativação que falha,
    // e a live sai pela conexão atual com o motivo, sem mexer no túnel nem no lock.
    it("outra instância no controle da VPN deixa a live sair pela conexão atual, com o motivo", async () => {
        await instance.shutdown(false);
        fs.writeFileSync(instance.paths.ownerPath, JSON.stringify({ kind: VPN_OWNER_KIND, pid: process.ppid, generation: 7, profilePath: instance.paths.profilePath, configPath: instance.paths.serviceConfigPath, restarting: false, createdAt: Date.now() + 1 }));
        inspection = { ...inspection, active: true, owned: true, services: ["wiresock-client-service"], processIds: [4242] };
        vi.mocked(windows.startWireSockService).mockClear();
        vi.mocked(windows.stopOwnedWireSock).mockClear();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        // O aviso leva só a primeira frase do erro, como na ativação que falha.
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: false, direct: true, error: "Outra instância do GoLiveBypass já controla a VPN" });
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
        expect(JSON.parse(fs.readFileSync(instance.paths.ownerPath, "utf8"))).toMatchObject({ pid: process.ppid });
        fs.rmSync(instance.paths.ownerPath);
    });

    it("mantém a ativação automática desligada quando a opção foi desmarcada", async () => {
        await instance.shutdown(false);
        automaticStreamTunnel = false;
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, suppressed: true });
        expect(windows.startWireSockService).not.toHaveBeenCalled();
    });

    it("prepara a permissão de pausa também na primeira ativação automática", async () => {
        await instance.shutdown(false);
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledWith(windows.streamTunnelServiceConfigPath(), expect.any(Function));
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
    });

    it("preserva VPN externa, inspeção desconhecida e configuração desligada", async () => {
        inspection = { ...inspection, owned: false, origin: "external" };
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, suppressed: true });
        await instance.pauseStreamTunnel(KEY);
        inspection = { ...inspection, reliable: false };
        await instance.pauseStreamTunnel(KEY);
        automaticStreamTunnel = false;
        await instance.pauseStreamTunnel(KEY);
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
        expect(windows.startWireSockService).not.toHaveBeenCalled();
    });

    it("uma nova solicitação de live invalida uma pausa ainda na fila", async () => {
        const pause = instance.pauseStreamTunnel(KEY);
        const prepare = instance.prepareStreamTunnel();
        await Promise.all([pause, prepare]);
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
    });

    it("não leva a automação Windows para o namespace Linux", async () => {
        const restoreWindows = forcePluginHost("linux");
        try {
            expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, suppressed: true });
            expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, suppressed: true });
            expect(windows.startWireSockService).not.toHaveBeenCalled();
            expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
        } finally {
            restoreWindows();
        }
    });

    it("retoma quando uma nova live é solicitada enquanto a pausa anterior termina", async () => {
        let finishPause!: () => void;
        vi.mocked(windows.stopOwnedWireSock).mockImplementationOnce(() => new Promise(resolve => {
            finishPause = () => {
                inspection = { ...inspection, active: false, owned: false, services: [], processIds: [] };
                resolve({ stopped: true, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false });
            };
        }));
        const pause = instance.pauseStreamTunnel(KEY);
        await vi.waitFor(() => expect(finishPause).toBeTypeOf("function"));
        const prepare = instance.prepareStreamTunnel();
        finishPause();
        expect(await pause).toMatchObject({ success: true });
        expect(await prepare).toMatchObject({ success: true, state: "active" });
        expect(instance.getStatus(inspection).streamTunnelPaused).toBe(false);
        expect(relaunch).not.toHaveBeenCalled();
    });

    it("falha de parada não autoriza uma retomada automática posterior", async () => {
        vi.mocked(windows.stopOwnedWireSock).mockResolvedValueOnce({ stopped: false, servicesResidual: ["wiresock-client-service"], processResidual: [4242], networkLockReset: false, dnsCleared: false, dnsFlushed: false, error: "fixture: parada falhou" });
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: false });
        expect(instance.getStatus(inspection).streamTunnelPaused).toBe(false);
        expect(windows.startWireSockService).not.toHaveBeenCalled();
    });

    /** Pausa que a limpeza não confirma; `afterStop` muda o que a releitura do controlador vê. */
    const failPause = (afterStop: () => void = () => {}) => vi.mocked(windows.stopOwnedWireSock).mockImplementationOnce(async () => {
        afterStop();
        return { stopped: false, servicesResidual: ["wiresock-client-service"], processResidual: [4242], networkLockReset: false, dnsCleared: false, dnsFlushed: false, error: "O WireSock próprio ainda permanece ativo." };
    });
    const stoppedLate = () => { inspection = { ...inspection, active: false, owned: false, services: [], processIds: [] }; };

    it("pausa que falha com o túnel próprio no ar mantém a VPN ativa, com lock e watchdog, e a próxima live confere a permissão", async () => {
        failPause();
        expect(await instance.pauseStreamTunnel(KEY)).toEqual({ success: false, state: "active", error: "Não consegui desligar o túnel automático. A call continua na VPN. Use Restaurar rede para voltar à conexão direta." });
        expect(instance.getStatus(inspection)).toMatchObject({ state: "active", active: true, owned: true, streamTunnelPaused: false, lastDiagnostic: expect.objectContaining({ kind: "wireguard", ok: false }) });
        expect(JSON.parse(fs.readFileSync(instance.paths.ownerPath, "utf8"))).toMatchObject({ pid: process.pid });
        // O watchdog volta a conferir o túnel que ficou ativo.
        const watched = vi.spyOn(windows, "inspectWireSockAsync").mockImplementation(async () => inspection);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(watched).toHaveBeenCalled();
        expect(instance.getStatus(inspection).state).toBe("active");
        // A próxima live confere a permissão do AST de novo, e o túnel não reinicia.
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: false });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(relaunch).not.toHaveBeenCalled();
    });

    it("parada que termina depois da pausa que falhou é vista pelo watchdog sem reiniciar o túnel, e a próxima live o retoma", async () => {
        failPause();
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: false, state: "active" });
        stoppedLate();
        vi.spyOn(windows, "inspectWireSockAsync").mockImplementation(async () => inspection);
        // 15 s até a leitura do watchdog e 5 s das confirmações da ausência.
        await vi.advanceTimersByTimeAsync(21_000);
        expect(instance.getStatus(inspection)).toMatchObject({ state: "inactive", active: false, streamTunnelPaused: false });
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(fs.existsSync(instance.paths.ownerPath)).toBe(true);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: true });
        expect(windows.startWireSockService).toHaveBeenCalledOnce();
        expect(relaunch).not.toHaveBeenCalled();
    });

    it("pausa que a limpeza não confirmou, com o serviço já parado na releitura, conta como pausa", async () => {
        failPause(stoppedLate);
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
        expect(instance.getStatus(inspection)).toMatchObject({ state: "inactive", streamTunnelPaused: true });
        expect(fs.existsSync(instance.paths.ownerPath)).toBe(false);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: true });
        expect(relaunch).not.toHaveBeenCalled();
    });

    // A releitura só mantém a VPN ativa com o túnel próprio confirmado e o lock deste processo.
    it.each([
        ["leitura desconhecida", () => { inspection = { ...inspection, reliable: false, active: false, owned: false, origin: "unknown", reason: "fixture: leitura desconhecida" }; }],
        ["outro WireSock ao lado do próprio", () => { inspection = { ...inspection, owned: false, origin: "mixed", reason: "fixture: WireSock próprio e externo" }; }],
        ["o lock com outra instância viva", () => {
            fs.writeFileSync(instance.paths.ownerPath, JSON.stringify({ kind: VPN_OWNER_KIND, pid: process.ppid, generation: 7, profilePath: instance.paths.profilePath, configPath: instance.paths.serviceConfigPath, restarting: false, createdAt: Date.now() + 1 }));
        }],
    ])("pausa que falha com %s na releitura fica na recuperação manual, sem watchdog", async (_name, afterStop) => {
        failPause(afterStop);
        const reads = vi.mocked(windows.inspectWireSockUntilReliableAsync);
        reads.mockClear();
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: false, state: "recovery_required", error: "O WireSock próprio ainda permanece ativo." });
        // A decisão veio de uma leitura feita depois da parada.
        const [stop] = vi.mocked(windows.stopOwnedWireSock).mock.invocationCallOrder;
        expect(Math.max(...reads.mock.invocationCallOrder)).toBeGreaterThan(stop);
        const watched = vi.spyOn(windows, "inspectWireSockAsync").mockImplementation(async () => inspection);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(watched).not.toHaveBeenCalled();
    });

    /** O próximo início falha com `error`, e a releitura do controlador vê `read`. */
    const startFails = (read: () => windows.WireSockInspection, error: Error) => vi.mocked(windows.startWireSockService).mockImplementationOnce(async () => {
        inspection = read();
        throw error;
    });
    const unknownRead = () => ({ ...inspection, reliable: false, active: false, owned: false, origin: "unknown" as const, reason: "fixture: leitura desconhecida" });
    /** Pausa que deu certo: o lock sai, e o que sobrar depois do início é da ativação seguinte. */
    const pauseCleanly = async () => {
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
        expect(fs.existsSync(instance.paths.ownerPath)).toBe(false);
        vi.mocked(windows.stopOwnedWireSock).mockClear();
    };

    // O serviço do plugin ligado ao lado de outro WireSock: a parada própria recusa essa leitura, e
    // soltar o lock deixaria o serviço sem dono. A live sai pela conexão atual, com a retomada do
    // gateway e o aviso, que pede Restaurar rede quando a leitura de depois mostra os dois.
    it.each([
        ["erro comum e a releitura com o serviço próprio ao lado de outro WireSock", () => ({
            ...inspection, active: true, owned: false, origin: "mixed" as const, reason: "fixture: WireSock próprio e externo",
            services: ["wiresock-client-service"], processIds: [4242, 5151], ownServices: ["wiresock-client-service"], ownProcessIds: [4242],
        }), () => new Error("fixture: a ativação falhou"), "Outro WireSock está ativo, e o serviço do plugin ficou ligado ao lado dele. Desative o outro WireSock e use Restaurar rede."],
        ["o erro residual do início e a releitura desconhecida", unknownRead,
            () => Object.assign(new Error("fixture: serviço ao lado de outro WireSock"), { serviceStarted: true, residual: true }), null],
    ])("ativação automática que falha com %s fica na recuperação manual, com o lock e sem watchdog", async (_name, read, error, warning) => {
        await pauseCleanly();
        const failure = error();
        startFails(read, failure);
        expect(await instance.prepareStreamTunnel()).toEqual({ success: false, direct: true, state: "recovery_required", tunnelStarted: true, error: warning ?? failure.message });
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
        expect(JSON.parse(fs.readFileSync(instance.paths.ownerPath, "utf8"))).toMatchObject({ pid: process.pid });
        const log = (instance as unknown as { options: { log: ReturnType<typeof vi.fn> } }).options.log;
        expect(log).toHaveBeenCalledWith("error", "ativação deixou o serviço WireSock próprio ao lado de outro WireSock; lock mantido para recuperação manual", expect.objectContaining({ erro: failure.message }));
        const watched = vi.spyOn(windows, "inspectWireSockAsync").mockImplementation(async () => inspection);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(watched).not.toHaveBeenCalled();
    });

    it("ativação automática que não se confirmou, com a releitura desconhecida, tenta a parada própria e fica com o lock", async () => {
        await pauseCleanly();
        vi.mocked(windows.stopOwnedWireSock).mockResolvedValueOnce({ stopped: false, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false, error: "fixture: estado desconhecido" });
        startFails(unknownRead, Object.assign(new Error("O serviço WireSock não confirmou o perfil do plugin após a ativação."), { serviceStarted: true }));
        expect(await instance.prepareStreamTunnel()).toEqual({ success: false, direct: true, state: "recovery_required", tunnelStarted: true, error: "A ativação falhou e a rede não foi restaurada: fixture: estado desconhecido." });
        expect(windows.stopOwnedWireSock).toHaveBeenCalledOnce();
        expect(JSON.parse(fs.readFileSync(instance.paths.ownerPath, "utf8"))).toMatchObject({ pid: process.pid });
    });

    // Só a ativação pelo painel retoma a GUI. O início automático que encontra o túnel dela falha sem
    // pará-lo, e a live sai sem aviso pelo túnel da GUI, com a retomada do gateway.
    it("início automático que encontra a GUI ativa durante a ativação deixa a live sair sem parar o túnel dela", async () => {
        await pauseCleanly();
        const takeover = vi.spyOn(windows, "stopManagedWireSock").mockResolvedValue({ stopped: true, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false });
        startFails(() => ({
            ...inspection, active: true, owned: false, origin: "gui" as const, reason: "fixture: GUI ativa",
            services: [], processIds: [5151], managedServices: [], managedProcessIds: [5151],
        }), new Error("Outro WireSock está ativo. Desative-o antes de usar a VPN do plugin."));
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, suppressed: true, state: "inactive", tunnelStarted: true });
        expect(takeover).not.toHaveBeenCalled();
        expect(windows.startWireSockService).toHaveBeenCalledOnce();
        expect(relaunch).not.toHaveBeenCalled();
    });

    // O AST nunca piora a live: quando não prepara o túnel próprio, ela sai como sem ele. O aviso leva só
    // a primeira frase do erro da ativação, porque a live já saiu, e o erro inteiro vai ao log.
    it.each([
        ["Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs.", "Não foi possível configurar/iniciar o serviço WireSock"],
        ["Não consegui conferir o WireSock instalado porque o Windows demorou a responder. Nada foi reinstalado. Tente de novo.", "Não consegui conferir o WireSock instalado porque o Windows demorou a responder"],
    ])("a ativação que falha deixa a live sair pela conexão atual, com a primeira frase do erro no aviso: %s", async (error, reason) => {
        await pauseCleanly();
        startFails(() => inspection, new Error(error));
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        expect(await instance.prepareStreamTunnel()).toEqual({ success: false, direct: true, state: "inactive", tunnelStarted: true, error: reason });
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
        const log = (instance as unknown as { options: { log: ReturnType<typeof vi.fn> } }).options.log;
        expect(log).toHaveBeenCalledWith("warn", "AST não ficou pronto, e a live segue pela conexão atual", { motivo: error });
    });

    it("sem confirmar o estado do WireSock, a live sai pela conexão atual com a retomada do gateway", async () => {
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        inspection = unknownRead();
        expect(await instance.prepareStreamTunnel()).toEqual({ success: false, direct: true, state: "active", tunnelStarted: true, error: "Não consegui confirmar o estado do WireSock." });
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
    });

    // Outro WireSock sozinho, da GUI ou do usuário, já cuida do Discord, e a live sai sem aviso. Ao lado
    // do serviço do plugin, ela sai com o aviso para usar Restaurar rede. Nenhum túnel é parado.
    const besideWarning = "Outro WireSock está ativo, e o serviço do plugin ficou ligado ao lado dele. Desative o outro WireSock e use Restaurar rede.";
    const own = { ownServices: ["wiresock-client-service"], ownProcessIds: [4242] };
    it.each([
        ["da GUI", { origin: "gui" as const, services: [], processIds: [5151], managedProcessIds: [5151] }, null],
        ["do usuário", { origin: "external" as const, services: ["wiresock-externo"], processIds: [5151] }, null],
        ["do usuário ao lado da GUI", { origin: "mixed" as const, services: ["wiresock-externo"], processIds: [5151, 6161], managedProcessIds: [6161] }, null],
        ["da GUI ao lado do serviço do plugin", { origin: "managed" as const, services: ["wiresock-client-service"], processIds: [4242, 6161], managedProcessIds: [6161], ...own }, besideWarning],
        ["do usuário ao lado do serviço do plugin", { origin: "mixed" as const, services: ["wiresock-client-service", "wiresock-externo"], processIds: [4242, 5151], ...own }, besideWarning],
    ])("outro WireSock ativo %s deixa a live sair sem iniciar nem parar túnel", async (_name, read, warning) => {
        await instance.shutdown(false);
        vi.mocked(windows.stopOwnedWireSock).mockClear();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        inspection = { ...inspection, active: true, owned: false, reason: "fixture: outro WireSock", managedServices: [], ...read };
        expect(await instance.prepareStreamTunnel()).toEqual(warning
            ? { success: false, direct: true, state: "inactive", tunnelStarted: false, error: warning }
            : { success: true, suppressed: true, state: "inactive", tunnelStarted: false });
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(windows.stopOwnedWireSock).not.toHaveBeenCalled();
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
    });

    // Sem a conta Proton ou o arquivo .conf, o AST não tem túnel para preparar: a live sai como sem ele,
    // sem ler o WireSock nem pedir UAC.
    it.each([
        ["o arquivo WireGuard no modo personalizado", { mode: "custom", customConfigPath: "" }],
        ["a conta Proton no modo Proton", { mode: "proton", protonUsername: "" }],
    ])("sem %s, a live sai sem o AST e sem ler o WireSock", async (_name, vpn) => {
        await instance.shutdown(false);
        instance = new PluginVpnController({
            dataDir: root,
            guiDataDir: path.join(root, "gui"),
            readSettings: () => ({ ...vpn, automaticStreamTunnel }),
            isEnabled: () => pluginEnabled,
            log: vi.fn(),
            requestRelaunch: relaunch,
        });
        await instance.initialize();
        vi.mocked(windows.inspectWireSockUntilReliableAsync).mockClear();
        vi.mocked(windows.ensureStreamTunnelControl).mockClear();
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, state: "inactive", suppressed: true });
        expect(windows.inspectWireSockUntilReliableAsync).not.toHaveBeenCalled();
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
    });

    // A otimização, a troca de rota e o login Proton mexem no perfil: a live pedida durante elas é
    // descartada de propósito, com o aviso para aguardar.
    it("a live pedida durante outra operação VPN é descartada, com o aviso para aguardar que vale também para assistir", async () => {
        const busy = instance as unknown as { optimization: { id: string; controller: AbortController } | null };
        busy.optimization = { id: "fixture", controller: new AbortController() };
        try {
            expect(await instance.prepareStreamTunnel()).toEqual({ success: false, state: "active", error: "Aguarde a operação VPN atual terminar antes de transmitir ou assistir." });
        } finally {
            busy.optimization = null;
        }
    });

    /**
     * O Windows sem a permissão do AST no serviço do plugin, como depois de uma revogação. A retomada
     * sem elevação só inicia o serviço com a permissão, e sem ela a ativação publica o perfil com um
     * UAC. O pedido da permissão abre um UAC quando ela falta, e `answer` é a resposta dele. A
     * conferência diz que a ativação retomaria o serviço, registrado com o comando da retomada e com o
     * perfil publicado por último. Os UACs e as publicações ficam contados.
     */
    const withoutPermission = () => {
        const service = { granted: false, uacs: 0, publishes: 0, answer: "ok" as windows.WireSockElevationResult };
        vi.mocked(windows.ensureStreamTunnelControl).mockClear().mockImplementation(async () => {
            if (service.granted) return "ok";
            service.uacs++;
            if (service.answer === "ok") service.granted = true;
            return service.answer;
        });
        vi.mocked(windows.revokeStreamTunnelControl).mockImplementation(async () => {
            service.granted = false;
            return true;
        });
        vi.mocked(windows.startWireSockService).mockClear().mockImplementation(async (configPath, _raw, apps) => {
            const serviceReused = service.granted;
            if (!serviceReused) {
                service.uacs++;
                service.publishes++;
            }
            inspection = { ...inspection, active: true, owned: true };
            return { configPath, executable: "fixture.exe", allowedApps: apps.join(", "), serviceReused };
        });
        const resumable = vi.spyOn(windows, "streamTunnelServiceResumable").mockResolvedValue(true);
        return { service, resumable };
    };

    /** A live conectou e o túnel pausou, e depois a opção foi desmarcada e marcada de novo. */
    const pauseAndRevoke = async () => {
        await pauseCleanly();
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        return withoutPermission();
    };

    const invocations = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder;

    // Sem a permissão, a retomada era negada, a ativação publicava o perfil com um UAC e a permissão
    // vinha depois, com outro.
    it("depois da revogação, com o serviço do plugin parado e o mesmo perfil, a live pede a permissão antes e retoma o serviço sem publicar, com um UAC só", async () => {
        const { service, resumable } = await pauseAndRevoke();
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, state: "active", tunnelStarted: true });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.startWireSockService).toHaveBeenCalledOnce();
        expect(invocations(vi.mocked(windows.ensureStreamTunnelControl))[0]).toBeLessThan(invocations(vi.mocked(windows.startWireSockService))[0]);
        await expect(vi.mocked(windows.startWireSockService).mock.results[0].value).resolves.toMatchObject({ serviceReused: true });
        expect(service).toMatchObject({ granted: true, uacs: 1, publishes: 0 });
        // A conferência recebe o perfil e o AllowedApps que a ativação publica.
        const [[configPath, raw, apps]] = vi.mocked(windows.startWireSockService).mock.calls;
        expect(raw).toBe(CONFIG);
        expect(resumable).toHaveBeenCalledOnce();
        expect(resumable).toHaveBeenCalledWith(configPath, raw, apps);
        // Com o controle pronto, a pausa depois da live acontece, e a live seguinte retoma sem pedir nada.
        expect(await instance.pauseStreamTunnel(KEY)).toMatchObject({ success: true, state: "inactive" });
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, state: "active", tunnelStarted: true });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        expect(resumable).toHaveBeenCalledOnce();
        expect(service).toMatchObject({ uacs: 1, publishes: 0 });
    });

    it("a permissão recusada antes da retomada fica guardada, e a live sai pela conexão atual sem ligar o túnel nem pedir outro UAC", async () => {
        const { service } = await pauseAndRevoke();
        service.answer = "declined";
        const declined = { success: false, direct: true, state: "inactive", tunnelStarted: false, error: "A autorização do Windows para ligar e pausar o túnel foi recusada." };
        expect(await instance.prepareStreamTunnel()).toEqual(declined);
        // A live seguinte não pede a permissão nem publica o perfil com UAC.
        expect(await instance.prepareStreamTunnel()).toEqual(declined);
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        expect(service).toMatchObject({ uacs: 1, publishes: 0 });
        // Desmarcar a opção esquece a recusa, e a live seguinte pede a permissão de novo.
        service.answer = "ok";
        expect(await instance.releaseStreamTunnelControl()).toBe(true);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: true });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
        expect(service).toMatchObject({ uacs: 2, publishes: 0 });
    });

    it("a permissão que falha antes da retomada deixa a ativação seguir como antes, com a publicação e o pedido de novo depois dela", async () => {
        const { service } = await pauseAndRevoke();
        vi.mocked(windows.ensureStreamTunnelControl).mockResolvedValueOnce("failed");
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, state: "active", tunnelStarted: true });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
        const [first, second] = invocations(vi.mocked(windows.ensureStreamTunnelControl));
        const [started] = invocations(vi.mocked(windows.startWireSockService));
        expect(first).toBeLessThan(started);
        expect(started).toBeLessThan(second);
        expect(service).toMatchObject({ granted: true, uacs: 2, publishes: 1 });
    });

    // A conferência diz não com o serviço ausente, com outro comando nele ou com outro perfil que o da
    // última publicação. A publicação pede o UAC de qualquer forma, e a permissão vem depois dela.
    it("sem a retomada prevista, a ativação publica primeiro e a permissão vem depois, como antes", async () => {
        const { service, resumable } = await pauseAndRevoke();
        resumable.mockResolvedValue(false);
        expect(await instance.prepareStreamTunnel()).toEqual({ success: true, state: "active", tunnelStarted: true });
        expect(resumable).toHaveBeenCalledOnce();
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        expect(invocations(vi.mocked(windows.startWireSockService))[0]).toBeLessThan(invocations(vi.mocked(windows.ensureStreamTunnelControl))[0]);
        expect(service).toMatchObject({ granted: true, uacs: 2, publishes: 1 });
    });

    it("na migração do serviço de instalações antigas, a permissão continua depois da ativação, sem a conferência da retomada", async () => {
        await instance.shutdown(false);
        const { resumable } = withoutPermission();
        inspection = { ...inspection, active: true, owned: true, configPath: instance.paths.serviceConfigPath };
        vi.mocked(windows.startWireSockService).mockImplementationOnce(migrateToProtectedProfile);
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: true });
        expect(resumable).not.toHaveBeenCalled();
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledOnce();
        expect(invocations(vi.mocked(windows.startWireSockService))[0]).toBeLessThan(invocations(vi.mocked(windows.ensureStreamTunnelControl))[0]);
    });

    // No modo Proton, a conferência recebe o perfil salvo quando ele ainda serve à conta e à rota. O
    // perfil que a ativação vai gerar de novo nem passa por ela, e a ordem continua a de antes.
    it.each([
        ["o perfil salvo serve à conta e à rota", true],
        ["a ativação vai gerar outro perfil", false],
    ])("no modo Proton, quando %s", async (_name, reusable) => {
        await instance.shutdown(false);
        instance = new PluginVpnController({
            dataDir: root,
            guiDataDir: path.join(root, "gui"),
            readSettings: () => ({ mode: "proton", protonUsername: "conta", automaticStreamTunnel }),
            isEnabled: () => pluginEnabled,
            log: vi.fn(),
            requestRelaunch: relaunch,
        });
        await instance.initialize();
        fs.writeFileSync(instance.paths.profilePath, CONFIG);
        const internals = instance as unknown as { settings(): unknown; protonProfileSelection(settings: unknown): unknown; writeProtonProfileAccount(username: string, selection: unknown): void };
        if (reusable) internals.writeProtonProfileAccount("conta", internals.protonProfileSelection(internals.settings()));
        const generate = vi.spyOn(proton, "generateOptimalProtonConfig").mockImplementation(async dataDir => {
            fs.writeFileSync(path.join(dataDir, "wireguard.conf"), CONFIG);
            return { success: true, server: "US-FREE#1" } as never;
        });
        const { resumable } = withoutPermission();
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active", tunnelStarted: true });
        const [granted] = invocations(vi.mocked(windows.ensureStreamTunnelControl));
        const [started] = invocations(vi.mocked(windows.startWireSockService));
        if (reusable) {
            expect(resumable).toHaveBeenCalledWith(instance.paths.serviceConfigPath, CONFIG, expect.any(Array));
            expect(generate).not.toHaveBeenCalled();
            expect(granted).toBeLessThan(started);
        } else {
            expect(resumable).not.toHaveBeenCalled();
            expect(generate).toHaveBeenCalledOnce();
            expect(started).toBeLessThan(granted);
        }
    });

    // O UAC da permissão pedida antes da retomada também pode ficar aberto por muito tempo. Cancelada
    // nesse meio, a preparação descarta a live em silêncio, sem ligar o túnel e sem guardar a resposta.
    it.each(uacAnswers)("%s com o UAC da permissão aberto antes da retomada e a resposta %s descarta a live sem ligar o túnel", async (_name, answer, cancel) => {
        await pauseAndRevoke();
        let answerUac!: (result: windows.WireSockElevationResult) => void;
        vi.mocked(windows.ensureStreamTunnelControl).mockImplementationOnce(() => new Promise(resolve => { answerUac = resolve; }));
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(answerUac).toBeTypeOf("function"));
        const cancelled = cancel(instance);
        answerUac(answer);
        expect(await prepare).toEqual({ success: false, state: "inactive", suppressed: true });
        await cancelled;
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        pluginEnabled = true;
        // Nem o controle pronto nem a recusa ficam: a live seguinte pede a permissão de novo.
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    it("desmarcar a opção com o UAC da permissão aberto antes da retomada deixa a live sair sem o AST e sem ligar o túnel", async () => {
        await pauseAndRevoke();
        let answerUac!: (result: windows.WireSockElevationResult) => void;
        vi.mocked(windows.ensureStreamTunnelControl).mockImplementationOnce(() => new Promise(resolve => { answerUac = resolve; }));
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(answerUac).toBeTypeOf("function"));
        automaticStreamTunnel = false;
        answerUac("declined");
        expect(await prepare).toEqual({ success: true, suppressed: true, state: "inactive", tunnelStarted: false });
        expect(windows.startWireSockService).not.toHaveBeenCalled();
        // A recusa dada nesse UAC não fica guardada.
        automaticStreamTunnel = true;
        expect(await instance.prepareStreamTunnel()).toMatchObject({ success: true, state: "active" });
        expect(windows.ensureStreamTunnelControl).toHaveBeenCalledTimes(2);
    });

    it("Restaurar rede durante a conferência da retomada descarta a live sem pedir a permissão nem ligar o túnel", async () => {
        const { resumable } = await pauseAndRevoke();
        let answerCheck!: (value: boolean) => void;
        resumable.mockImplementationOnce(() => new Promise(resolve => { answerCheck = resolve; }));
        const prepare = instance.prepareStreamTunnel();
        await vi.waitFor(() => expect(answerCheck).toBeTypeOf("function"));
        const restore = instance.restoreNetwork();
        answerCheck(true);
        expect(await prepare).toEqual({ success: false, state: "inactive", suppressed: true });
        await restore;
        expect(windows.ensureStreamTunnelControl).not.toHaveBeenCalled();
        expect(windows.startWireSockService).not.toHaveBeenCalled();
    });
});
