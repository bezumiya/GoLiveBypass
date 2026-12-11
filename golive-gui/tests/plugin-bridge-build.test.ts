import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

/**
 * Teste real com a 2.0.22-beta-5 vindo da 2.0.21: a atualização foi aplicada na abertura do Discord pelo
 * processo principal da 2.0.21, e a janela recarregada depois, sem reiniciar o Discord, rodou a beta-5 sobre
 * a bridge da 2.0.21. A opção do AST apareceu, mas sem o prepareStreamTunnel o AST ficou desligado sem
 * aviso, e a live saiu direta. O renderer agora compara o build dele com o da bridge e pede o reinício.
 */

const rendererText = fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/index.tsx"), "utf8");
const nativeText = fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/native.ts"), "utf8");
const renderer = ts.createSourceFile("index.tsx", rendererText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const native = ts.createSourceFile("native.ts", nativeText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const VERSION = rendererText.match(/^const PLUGIN_VERSION = "([^"]+)";$/m)?.[1] ?? "";
// O BUILD_TIMESTAMP que o Vencord grava no build da janela.
const BUILD = 1_765_000_000_000;
const ACCOUNT = { mode: "proton", protonUsername: "fixture", sessionUsername: null };
const NO_ACCOUNT = { mode: "proton", protonUsername: "", sessionUsername: null };
const TITLE = "Reinicie o Discord para concluir a atualização";
const DETAIL = `O GoLiveBypass v${VERSION} foi instalado, mas só termina de carregar com o Discord reiniciado por completo. Fechar e abrir a janela não basta.`;
const AST_OFF = " Até lá, o AST fica desligado.";
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function statements(source: ts.SourceFile, names: string[]): ts.Statement[] {
    const found = source.statements.filter(node => (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
        || (ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => names.includes(declaration.name.getText(source)))));
    expect(found).toHaveLength(names.length);
    return found;
}

// As funções do renderer rodam com o que o fixture dá no lugar dos módulos do Discord e do Vencord.
function load<T extends object>(names: string[], sandbox: T): T {
    const javascript = ts.transpileModule(statements(renderer, names).map(node => node.getText(renderer)).join("\n"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
        fileName: "trecho.tsx",
    }).outputText;
    vm.runInNewContext(javascript, sandbox);
    return sandbox;
}

// O elemento do React no fixture é só o tipo, as props e os filhos.
type Element = { type: unknown; props: Record<string, unknown> };

function createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): Element {
    return { type, props: children.length ? { ...props, children: children.length === 1 ? children[0] : children } : { ...props } };
}

function text(node: unknown): string {
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(text).join("");
    if (node && typeof node === "object") return text((node as Element).props.children);
    return "";
}

function find(node: unknown, type: unknown): Element[] {
    if (Array.isArray(node)) return node.flatMap(child => find(child, type));
    if (!node || typeof node !== "object") return [];
    const element = node as Element;
    return [...(element.type === type ? [element] : []), ...find(element.props.children, type)];
}

function Paragraph() {
    return null;
}

function Button() {
    return null;
}

function PluginRestartToast() {
    return null;
}

// Os hooks de um componente montado: o useState guarda o estado entre as renderizações, o useCallback
// devolve a mesma função, os efeitos rodam na montagem e a limpeza deles na desmontagem.
class Hooks {
    readonly factories: unknown[] = [];
    private readonly awaited: unknown;
    private readonly slots: unknown[] = [];
    private readonly effects: Array<() => unknown> = [];
    private readonly cleanups: Array<() => void> = [];
    private cursor = 0;
    private mounted = false;

    constructor(awaited: unknown) {
        this.awaited = awaited;
    }

    useState = (initial: unknown) => {
        const slot = this.cursor++;
        if (!(slot in this.slots)) this.slots[slot] = initial;
        return [this.slots[slot], (value: unknown) => { this.slots[slot] = value; }];
    };

    useCallback = (callback: unknown) => {
        const slot = this.cursor++;
        if (!(slot in this.slots)) this.slots[slot] = callback;
        return this.slots[slot];
    };

    useEffect = (effect: () => unknown) => {
        if (!this.mounted) this.effects.push(effect);
    };

    useAwaiter = (factory: unknown, options: { fallbackValue: unknown }) => {
        this.factories.push(factory);
        return [this.awaited ?? options.fallbackValue, null, false];
    };

    render<P>(component: (props: P) => unknown, props: P): unknown {
        this.cursor = 0;
        const output = component(props);
        if (!this.mounted) {
            this.mounted = true;
            for (const effect of this.effects.splice(0)) {
                const cleanup = effect();
                if (typeof cleanup === "function") this.cleanups.push(cleanup as () => void);
            }
        }
        return output;
    }

    unmount(): void {
        for (const cleanup of this.cleanups.splice(0)) cleanup();
    }
}

function fixture(bridge: Record<string, unknown> | undefined) {
    const sandbox = {
        Native: bridge,
        BUILD_TIMESTAMP: BUILD,
        PLUGIN_UPDATE_STATUS_TIMEOUT_MS: 50,
        pluginLifecycleGeneration: 1,
        IS_WEB: false,
        navigator: { platform: "Win32" },
        settings: { store: { automaticStreamTunnel: true, enabled: true, vpnMode: "proton" } as Record<string, unknown> },
        React: { createElement },
        PluginRestartToast,
        record: vi.fn(),
        recordRendererError: vi.fn(),
        showToast: vi.fn(),
        reloadForPreparedPluginUpdate: vi.fn(),
        setTimeout,
        clearTimeout,
    };
    return load(["PLUGIN_VERSION", "withTimeout", "pluginBridgeOutdated", "pluginRestartState", "notifyOutdatedPluginBridge",
        "protonAccountCheck", "streamTunnelWanted", "streamTunnelActive", "pluginEnabled", "customVpnFileMissing"], sandbox) as typeof sandbox & {
        pluginBridgeOutdated: () => Promise<boolean | null>;
        pluginRestartState: () => Promise<{ astOff: boolean } | null>;
        notifyOutdatedPluginBridge: (lifecycleGeneration: number) => void;
    };
}

type App = ReturnType<typeof fixture>;

// A bridge da 2.0.21, sem o getBridgeBuild e sem o prepareStreamTunnel.
function before(account: unknown = ACCOUNT) {
    return { getProtonSettings: vi.fn(async () => account), restartDiscord: vi.fn() };
}

describe("bridge de outro build do processo principal", () => {
    it("a bridge devolve o BUILD_TIMESTAMP do build que ela carregou", () => {
        const javascript = ts.transpileModule(statements(native, ["getBridgeBuild"]).map(node => node.getText(native)).join("\n"), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText;
        const exports = {} as { getBridgeBuild?: (event: unknown) => unknown };
        new Function("exports", "BUILD_TIMESTAMP", javascript)(exports, BUILD);
        expect(exports.getBridgeBuild?.(null)).toBe(BUILD);
    });

    it.each([
        ["sem getBridgeBuild, de antes desta versão", { prepareStreamTunnel: vi.fn() }, true],
        ["de outro build", { getBridgeBuild: async () => BUILD - 1 }, true],
        ["do mesmo build", { getBridgeBuild: async () => BUILD }, false],
        ["que recusa a consulta", { getBridgeBuild: async () => { throw new Error("ipc"); } }, null],
        ["que não responde", { getBridgeBuild: () => new Promise(() => {}) }, null],
    ])("bridge %s", async (_case, bridge, expected) => {
        await expect(fixture(bridge).pluginBridgeOutdated()).resolves.toBe(expected);
    });

    it("sem bridge nenhuma, como no Discord web, não há o que comparar", async () => {
        await expect(fixture(undefined).pluginBridgeOutdated()).resolves.toBeNull();
    });

    // O AST só entra no aviso quando é a bridge que o deixa desligado: no modo Proton sem a conta, a live
    // sairia sem ele de qualquer jeito, e uma bridge de outro build pode já ter o prepareStreamTunnel.
    it.each<[string, () => Record<string, unknown>, (app: App) => void, { astOff: boolean } | null]>([
        ["da 2.0.21, com a conta Proton", () => before(), () => {}, { astOff: true }],
        ["da 2.0.21, sem a conta Proton", () => before(NO_ACCOUNT), () => {}, { astOff: false }],
        ["da 2.0.21, sem ler a conta", () => ({ ...before(), getProtonSettings: vi.fn(async () => { throw new Error("ipc"); }) }), () => {}, { astOff: true }],
        ["da 2.0.21, no modo WireGuard com o arquivo", () => before(NO_ACCOUNT), app => Object.assign(app.settings.store, { vpnMode: "custom", customConfigPath: "C:\\fixture.conf" }), { astOff: true }],
        ["da 2.0.21, com a opção do AST desmarcada", () => before(), app => { app.settings.store.automaticStreamTunnel = false; }, { astOff: false }],
        ["da 2.0.21, no Linux", () => before(), app => { app.navigator.platform = "Linux x86_64"; }, { astOff: false }],
        ["de outro build, já com o AST", () => ({ ...before(), getBridgeBuild: async () => BUILD - 1, prepareStreamTunnel: vi.fn() }), () => {}, { astOff: false }],
        ["do mesmo build", () => ({ ...before(), getBridgeBuild: async () => BUILD, prepareStreamTunnel: vi.fn() }), () => {}, null],
    ])("o aviso com a bridge %s", async (_case, bridge, setup, expected) => {
        const app = fixture(bridge());
        setup(app);
        await expect(app.pluginRestartState()).resolves.toEqual(expected);
    });

    it.each([[true, ACCOUNT, AST_OFF], [false, NO_ACCOUNT, ""]])("pede o reinício num toast, com o texto para o Vencord sem componente, e registra no log; AST desligado pela bridge: %s", async (astOff, account, suffix) => {
        const bridge = before(account);
        const app = fixture(bridge);
        app.notifyOutdatedPluginBridge(1);
        await flush();
        expect(app.showToast.mock.calls).toEqual([["Atualização do GoLiveBypass", "custom", {
            position: 1,
            duration: 15_000,
            component: { type: PluginRestartToast, props: { lifecycleGeneration: 1, astOff } },
            fallback: `GoLiveBypass: para concluir a atualização, reinicie o Discord pelo botão Reiniciar Discord no painel do plugin.${suffix}`,
        }]]);
        expect(app.record.mock.calls).toEqual([[`plugin.bridge | janela v${VERSION} sobre o processo principal de outro build; pedindo o reinício do Discord`]]);
        // O aviso não reinicia nada sozinho.
        expect(app.reloadForPreparedPluginUpdate).not.toHaveBeenCalled();
        expect(bridge.restartDiscord).not.toHaveBeenCalled();
    });

    it.each([
        ["do mesmo build", { getBridgeBuild: async () => BUILD }],
        ["que recusa a consulta", { getBridgeBuild: async () => { throw new Error("ipc"); } }],
        ["que não responde", { getBridgeBuild: () => new Promise(() => {}) }],
    ])("a bridge %s não mostra nada", async (_case, bridge) => {
        const app = fixture(bridge);
        app.notifyOutdatedPluginBridge(1);
        // Depois do limite de 50 ms do fixture.
        await new Promise(resolve => setTimeout(resolve, 80));
        expect(app.showToast).not.toHaveBeenCalled();
        expect(app.record).not.toHaveBeenCalled();
        expect(app.recordRendererError).not.toHaveBeenCalled();
    });

    it("o plugin parado antes da resposta não mostra o toast", async () => {
        let answer!: (build: number) => void;
        const app = fixture({ getBridgeBuild: () => new Promise(resolve => { answer = resolve; }) });
        app.notifyOutdatedPluginBridge(1);
        await flush();
        app.pluginLifecycleGeneration = 2;
        answer(BUILD - 1);
        await flush();
        expect(app.showToast).not.toHaveBeenCalled();
    });

    it("uma falha inesperada fica no log, sem toast", async () => {
        const app = fixture(before());
        Object.defineProperty(app.navigator, "platform", { get: () => { throw new Error("fixture"); } });
        app.notifyOutdatedPluginBridge(1);
        await flush();
        expect(app.showToast).not.toHaveBeenCalled();
        expect(app.recordRendererError).toHaveBeenCalledWith("Falha ao conferir o build do processo principal", expect.any(Error));
    });

    it.each<[string, () => Promise<unknown> | null]>([
        ["sem a consulta do updater", () => null],
        ["com a consulta pendente", () => new Promise(() => {})],
        ["com a consulta respondida", () => Promise.resolve({ pending: false })],
    ])("confere a bridge uma vez por início do plugin, na primeira observação do updater; %s", async (_case, readPluginUpdateStatus) => {
        const timers: Array<{ callback: () => void; delay: number }> = [];
        const app = load(["schedulePluginUpdateStatusObservation"], {
            updateCheckTimer: null as unknown,
            pluginLifecycleGeneration: 1,
            PLUGIN_UPDATE_STATUS_POLL_INTERVAL_MS: 15_000,
            setTimeout: (callback: () => void, delay: number) => timers.push({ callback, delay }),
            clearTimeout: () => {},
            readPluginUpdateStatus,
            pluginUpdateStatusMatchesRendererPolicy: () => false,
            notifyOutdatedPluginBridge: vi.fn(),
            recordRendererError: vi.fn(),
        });
        const schedule = (generation: number) => (app as unknown as { schedulePluginUpdateStatusObservation: (generation: number) => void }).schedulePluginUpdateStatusObservation(generation);
        const run = async () => {
            timers.shift()!.callback();
            await flush();
        };
        schedule(1);
        expect(timers.map(timer => timer.delay)).toEqual([8_000]);
        expect(app.notifyOutdatedPluginBridge).not.toHaveBeenCalled();
        await run();
        expect(app.notifyOutdatedPluginBridge.mock.calls).toEqual([[1]]);
        // As observações seguintes do mesmo início não conferem de novo.
        for (let observation = 0; observation < 3 && timers.length; observation++) {
            expect(timers[0].delay).toBe(15_000);
            await run();
        }
        expect(app.notifyOutdatedPluginBridge).toHaveBeenCalledOnce();
        expect(app.recordRendererError).not.toHaveBeenCalled();
        // O plugin parado antes da primeira observação não confere; o início seguinte confere de novo.
        timers.length = 0;
        app.pluginLifecycleGeneration = 2;
        schedule(2);
        app.pluginLifecycleGeneration = 3;
        await run();
        expect(app.notifyOutdatedPluginBridge).toHaveBeenCalledOnce();
        schedule(3);
        await run();
        expect(app.notifyOutdatedPluginBridge.mock.calls).toEqual([[1], [3]]);
    });
});

describe("aviso do reinício na tela", () => {
    function screen(awaited: unknown = null) {
        const hooks = new Hooks(awaited);
        const sandbox = {
            React: { createElement, useCallback: hooks.useCallback, Fragment: "fragment" },
            useState: hooks.useState,
            useEffect: hooks.useEffect,
            useAwaiter: hooks.useAwaiter,
            Paragraph,
            Button,
            pluginLifecycleGeneration: 1,
            pluginUpdateOverlayDismissers: new Set<() => void>(),
            pluginRestartState: vi.fn(),
            reloadForPreparedPluginUpdate: vi.fn(),
        };
        const app = load(["PLUGIN_VERSION", "pluginRestartDetail", "PluginRestartToast", "PluginRestartNotice", "dismissPluginUpdateOverlays"], sandbox) as typeof sandbox & {
            PluginRestartToast: (props: { lifecycleGeneration: number; astOff: boolean }) => unknown;
            PluginRestartNotice: (props: Record<string, never>) => unknown;
            dismissPluginUpdateOverlays: () => void;
        };
        return { app, hooks };
    }

    const click = (buttons: Element[], label: string) => (buttons.find(button => text(button) === label)!.props.onClick as () => void)();

    it.each(["Depois", "Reiniciar Discord"])("o toast só reinicia o Discord pelo botão; %s", label => {
        const { app, hooks } = screen();
        const props = { lifecycleGeneration: 1, astOff: true };
        const toast = hooks.render(app.PluginRestartToast, props);
        expect(find(toast, Paragraph).map(text)).toEqual([TITLE, DETAIL + AST_OFF]);
        const buttons = find(toast, Button);
        expect(buttons.map(text)).toEqual(["Depois", "Reiniciar Discord"]);
        // Montar e mostrar não reinicia; o toast entra na lista que o stop do plugin dispensa.
        expect(app.reloadForPreparedPluginUpdate).not.toHaveBeenCalled();
        expect(app.pluginUpdateOverlayDismissers.size).toBe(1);
        click(buttons, label);
        expect(app.reloadForPreparedPluginUpdate).toHaveBeenCalledTimes(label === "Depois" ? 0 : 1);
        expect(hooks.render(app.PluginRestartToast, props)).toBeNull();
        hooks.unmount();
        expect(app.pluginUpdateOverlayDismissers.size).toBe(0);
    });

    it("o toast some com o plugin parado, pelo stop e pela geração", () => {
        const props = { lifecycleGeneration: 1, astOff: false };
        const stopped = screen();
        expect(find(stopped.hooks.render(stopped.app.PluginRestartToast, props), Paragraph).map(text)).toEqual([TITLE, DETAIL]);
        stopped.app.dismissPluginUpdateOverlays();
        expect(stopped.hooks.render(stopped.app.PluginRestartToast, props)).toBeNull();
        const restarted = screen();
        expect(restarted.hooks.render(restarted.app.PluginRestartToast, props)).not.toBeNull();
        restarted.app.pluginLifecycleGeneration = 2;
        expect(restarted.hooks.render(restarted.app.PluginRestartToast, props)).toBeNull();
        expect(stopped.app.reloadForPreparedPluginUpdate).not.toHaveBeenCalled();
        expect(restarted.app.reloadForPreparedPluginUpdate).not.toHaveBeenCalled();
    });

    it("o painel não mostra o aviso sem o reinício pendente", () => {
        const { app, hooks } = screen(null);
        expect(hooks.render(app.PluginRestartNotice, {})).toBeNull();
        expect(hooks.factories).toEqual([app.pluginRestartState]);
    });

    it.each([[false, DETAIL], [true, DETAIL + AST_OFF]])("o painel mostra o aviso com o reinício pendente e só reinicia pelo botão; AST desligado pela bridge: %s", (astOff, detail) => {
        const { app, hooks } = screen({ astOff });
        const notice = hooks.render(app.PluginRestartNotice, {});
        expect(hooks.factories).toEqual([app.pluginRestartState]);
        expect(find(notice, Paragraph).map(text)).toEqual([TITLE, detail]);
        const buttons = find(notice, Button);
        expect(buttons.map(text)).toEqual(["Reiniciar Discord"]);
        expect(app.reloadForPreparedPluginUpdate).not.toHaveBeenCalled();
        click(buttons, "Reiniciar Discord");
        expect(app.reloadForPreparedPluginUpdate).toHaveBeenCalledOnce();
    });

    it("o painel do plugin começa pelo aviso do reinício", () => {
        const app = load(["AboutPlugin"], {
            React: { createElement, Fragment: "fragment" },
            settings: { use: () => ({ vpnMode: "proton" }) },
            Paragraph,
            Button,
            MaskedLink: "MaskedLink",
            VpnPanel: "VpnPanel",
            PluginUpdateSettings: "PluginUpdateSettings",
            PluginRestartNotice: "PluginRestartNotice",
            openPluginOnboarding: vi.fn(),
        }) as unknown as { AboutPlugin: () => Element };
        const about = app.AboutPlugin();
        expect(about.type).toBe("fragment");
        expect((about.props.children as Element[])[0]).toEqual({ type: "PluginRestartNotice", props: {} });
    });
});
