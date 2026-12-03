import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({ execFile: vi.fn(), execFileSync: vi.fn() }));

import * as windows from "../../goLiveBypass/vpn-windows";
import { PluginVpnController } from "../../goLiveBypass/vpn-controller";
import { VPN_OWNER_KIND } from "../../goLiveBypass/vpn-types";
import { forcePluginHost } from "./helpers/plugin-host";
import { inspectWireSock, ownWireSockBesideOther, stopManagedWireSock, stopOwnedWireSock } from "../../goLiveBypass/vpn-windows";

const windowsSource = fs.readFileSync(
    path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts"),
    "utf8",
);
const controllerSource = fs.readFileSync(
    path.resolve(__dirname, "../../goLiveBypass/vpn-controller.ts"),
    "utf8",
);
const rendererSource = fs.readFileSync(
    path.resolve(__dirname, "../../goLiveBypass/index.tsx"),
    "utf8",
);

const PLUGIN_CONFIG = String.raw`C:\Users\teste\AppData\Local\GoLiveBypass\plugin-vpn\wiresock-discord.conf`;
const SERVICE_COMMAND = `"C:\\Program Files\\WireSock Secure Connect\\wiresock-client.exe" -config "${PLUGIN_CONFIG}" -allowed-apps "discord.exe"`;
const GUI_CONFIG = String.raw`C:\Users\Ana Silva\AppData\Local\GoLiveBypass\wiresock-discord.conf`;
const GUI_POOL_CONFIG = String.raw`C:\Users\Ana Silva\AppData\Local\GoLiveBypass\proton-route-pool\br-free-01.conf`;
const GUI_SERVICE_COMMAND = `"C:\\Program Files\\WireSock Secure Connect\\wiresock-client.exe" -config "${GUI_CONFIG}" -allowed-apps "discord.exe"`;

// A leitura inteira do WireSock vem de uma única resposta do PowerShell; os testes de
// comportamento alimentam essa resposta e observam o veredito público. O CIM devolve o
// serviço ausente como uma linha própria ("Missing"), como faz o script de inspeção.
function snapshot(processes: Array<{ pid: number; commandLine: string | null }>, clientProcessId: number | null = null): string {
    return JSON.stringify({
        services: [
            { name: "wiresock-client-service", state: clientProcessId === null ? "Missing" : "Running", command: clientProcessId === null ? null : SERVICE_COMMAND, processId: clientProcessId ?? 0 },
            { name: "wiresock-pro-client-service", state: "Missing", command: null, processId: 0 },
        ],
        processes,
    });
}

function stoppedSnapshot(processes: Array<{ pid: number; commandLine: string | null }>): string {
    return JSON.stringify({
        services: [
            { name: "wiresock-client-service", state: "Stopped", command: SERVICE_COMMAND, processId: 0 },
            { name: "wiresock-pro-client-service", state: "Missing", command: null, processId: 0 },
        ],
        processes,
    });
}

function customSnapshot(command: string, processes: Array<{ pid: number; commandLine: string | null }>, clientProcessId: number | null = null): string {
    return JSON.stringify({
        services: [
            { name: "wiresock-client-service", state: clientProcessId === null ? "Missing" : "Running", command: clientProcessId === null ? null : command, processId: clientProcessId ?? 0 },
            { name: "wiresock-pro-client-service", state: "Missing", command: null, processId: 0 },
        ],
        processes,
    });
}

function inactiveSnapshot(): string {
    return JSON.stringify({
        services: [
            { name: "wiresock-client-service", state: "Stopped", command: GUI_SERVICE_COMMAND, processId: 0 },
            { name: "wiresock-pro-client-service", state: "Missing", command: null, processId: 0 },
        ],
        processes: [],
    });
}

describe("atribuição do WireSock pelo PID do serviço próprio", () => {
    const originalPlatform = process.platform;
    const windows = (value: string) => vi.mocked(execFileSync).mockReturnValue(value as never);

    beforeEach(() => {
        Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    });

    afterEach(() => {
        Object.defineProperty(process, "platform", { value: originalPlatform, configurable: true });
        vi.mocked(execFileSync).mockReset();
        vi.useRealTimers();
    });

    it("reconhece como próprio o processo sem linha de comando cujo PID é do serviço do plugin", () => {
        windows(snapshot([{ pid: 4242, commandLine: null }], 4242));
        expect(inspectWireSock(PLUGIN_CONFIG)).toMatchObject({
            active: true,
            owned: true,
            reliable: true,
            services: ["wiresock-client-service"],
            processIds: [4242],
        });
    });

    it("não adivinha a origem de um processo sem linha de comando que não pertence ao serviço do plugin", () => {
        windows(snapshot([{ pid: 4242, commandLine: null }, { pid: 9999, commandLine: null }], 4242));
        expect(inspectWireSock(PLUGIN_CONFIG)).toMatchObject({
            active: false,
            owned: false,
            reliable: false,
            processIds: [4242, 9999],
        });
    });

    it("sem a leitura do CIM, reporta os serviços do sc.exe sem afirmar que o túnel caiu", () => {
        vi.mocked(execFileSync).mockImplementation(((file: string, args?: readonly string[]) => {
            if (file === "powershell.exe") throw new Error("CIM indisponível");
            return args?.[1] === "wiresock-client-service" ? "STATE : 4 RUNNING" : "STATE : 1 STOPPED";
        }) as never);
        expect(inspectWireSock(PLUGIN_CONFIG)).toMatchObject({
            active: false,
            owned: false,
            reliable: false,
            services: ["wiresock-client-service"],
            processIds: [],
            reason: "Não foi possível confirmar o estado do WireSock; estado desconhecido.",
        });
    });

    it("não executa parada destrutiva quando a inspeção inicial é desconhecida", async () => {
        vi.mocked(execFileSync).mockImplementation(((file: string, args?: readonly string[]) => {
            const script = args?.[3] ?? "";
            if (file === "powershell.exe" && script.includes("ConvertTo-Json"))
                return stoppedSnapshot([{ pid: 4242, commandLine: null }]);
            return "";
        }) as never);

        const cleanup = await stopOwnedWireSock(PLUGIN_CONFIG, vi.fn());

        expect(cleanup).toMatchObject({
            stopped: false,
            processResidual: [4242],
            error: "Não foi possível confirmar o perfil do processo WireSock; estado desconhecido.",
        });
        expect(vi.mocked(execFileSync).mock.calls.some(([file]) => file === "sc.exe" || file === "taskkill.exe")).toBe(false);
    });

    it("aguarda o processo em encerramento perder o PID antes de concluir a limpeza", async () => {
        vi.useFakeTimers();
        let snapshotCall = 0;
        vi.mocked(execFileSync).mockImplementation(((file: string, args?: readonly string[]) => {
            const script = args?.[3] ?? "";
            if (file === "powershell.exe" && script.includes("ConvertTo-Json")) {
                snapshotCall++;
                if (snapshotCall === 1) return snapshot([{ pid: 4242, commandLine: null }], 4242);
                if (snapshotCall === 2) return stoppedSnapshot([{ pid: 4242, commandLine: null }]);
                return stoppedSnapshot([]);
            }
            if (file === "powershell.exe" && script.includes(".PathName")) return SERVICE_COMMAND;
            return "";
        }) as never);

        const cleanupPromise = stopOwnedWireSock(PLUGIN_CONFIG, vi.fn());
        await vi.runAllTimersAsync();
        const cleanup = await cleanupPromise;

        expect(cleanup).toMatchObject({ stopped: true, servicesResidual: [], processResidual: [] });
        expect(snapshotCall).toBeGreaterThanOrEqual(4);
        expect(vi.mocked(execFileSync).mock.calls.some(([file]) => file === "taskkill.exe")).toBe(false);
    });

    it("parada própria não reseta lock nem DNS global de adaptadores externos", async () => {
        vi.useFakeTimers();
        let snapshotCall = 0;
        vi.mocked(execFileSync).mockImplementation(((file: string, args?: readonly string[]) => {
            if (file === "powershell.exe" && (args?.[3] ?? "").includes("ConvertTo-Json")) {
                snapshotCall++;
                return snapshotCall === 1 ? snapshot([{ pid: 4242, commandLine: SERVICE_COMMAND }], 4242) : stoppedSnapshot([]);
            }
            if (file === "powershell.exe" && (args?.[3] ?? "").includes(".PathName")) return SERVICE_COMMAND;
            return "";
        }) as never);
        const pending = stopOwnedWireSock(PLUGIN_CONFIG, vi.fn());
        await vi.runAllTimersAsync();
        expect(await pending).toMatchObject({ stopped: true, networkLockReset: false, dnsCleared: false });
        expect(vi.mocked(execFileSync).mock.calls.some(([, args]) => (args ?? []).some(arg => /reset-network-lock|Set-DnsClientServerAddress|Get-NetAdapter/.test(String(arg))))).toBe(false);
    });

    it("classifica a config exata da GUI mesmo com espaços no caminho", () => {
        windows(customSnapshot(GUI_SERVICE_COMMAND, [{ pid: 4242, commandLine: GUI_SERVICE_COMMAND }], 4242));

        expect(inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG)).toMatchObject({
            active: true,
            owned: false,
            reliable: true,
            origin: "gui",
            managedServices: ["wiresock-client-service"],
            managedProcessIds: [4242],
        });
    });

    it("classifica o pool de rotas da GUI como gerenciado", () => {
        const command = GUI_SERVICE_COMMAND.replace(GUI_CONFIG, GUI_POOL_CONFIG);
        windows(customSnapshot(command, [{ pid: 4242, commandLine: command }], 4242));

        expect(inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG)).toMatchObject({
            origin: "gui",
            managedServices: ["wiresock-client-service"],
            managedProcessIds: [4242],
        });
    });

    it("não aceita sufixo de arquivo como config gerenciada", () => {
        const command = GUI_SERVICE_COMMAND.replace(GUI_CONFIG, `${GUI_CONFIG}.bak`);
        windows(customSnapshot(command, [{ pid: 4242, commandLine: command }], 4242));

        expect(inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG)).toMatchObject({
            active: true,
            owned: false,
            reliable: true,
            origin: "external",
            managedServices: [],
            managedProcessIds: [],
        });
    });

    it("atribui processo sem CommandLine ao serviço gerenciado pelo PID", () => {
        windows(customSnapshot(GUI_SERVICE_COMMAND, [{ pid: 4242, commandLine: null }], 4242));

        expect(inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG)).toMatchObject({
            reliable: true,
            origin: "gui",
            managedProcessIds: [4242],
        });
    });

    // A parada própria recusa a leitura com WireSock alheio. Quem ativou precisa saber se o serviço
    // do plugin está entre os recursos ativos, para não soltar o lock dele.
    it("expõe o serviço e o PID do plugin ativos ao lado de outro WireSock", () => {
        const externalCommand = `"C:\\WireSock\\wiresock-client.exe" -config "D:\\VPN\\pessoal.conf"`;
        windows(snapshot([{ pid: 4242, commandLine: SERVICE_COMMAND }, { pid: 9999, commandLine: externalCommand }], 4242));
        const mixed = inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG);
        expect(mixed).toMatchObject({ reliable: true, active: true, owned: false, origin: "mixed", ownServices: ["wiresock-client-service"], ownProcessIds: [4242] });
        expect(ownWireSockBesideOther(mixed)).toBe(true);

        windows(snapshot([{ pid: 4242, commandLine: SERVICE_COMMAND }, { pid: 5151, commandLine: GUI_SERVICE_COMMAND }], 4242));
        const managed = inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG);
        expect(managed).toMatchObject({ origin: "managed", ownServices: ["wiresock-client-service"], ownProcessIds: [4242], managedProcessIds: [5151] });
        expect(ownWireSockBesideOther(managed)).toBe(true);

        // Só a GUI ou só o plugin: nada do plugin ao lado de outro.
        windows(customSnapshot(GUI_SERVICE_COMMAND, [{ pid: 4242, commandLine: GUI_SERVICE_COMMAND }], 4242));
        const gui = inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG);
        expect(gui).toMatchObject({ origin: "gui", ownServices: [], ownProcessIds: [] });
        expect(ownWireSockBesideOther(gui)).toBe(false);
        windows(snapshot([{ pid: 4242, commandLine: SERVICE_COMMAND }], 4242));
        expect(ownWireSockBesideOther(inspectWireSock(PLUGIN_CONFIG, GUI_CONFIG))).toBe(false);
    });

    it("preserva WireSock externo sem tentar sc.exe ou taskkill.exe", async () => {
        const externalCommand = `"C:\\WireSock\\wiresock-client.exe" -config "D:\\VPN\\pessoal.conf"`;
        windows(customSnapshot(externalCommand, [{ pid: 9999, commandLine: externalCommand }], 9999));

        const cleanup = await stopManagedWireSock(PLUGIN_CONFIG, GUI_CONFIG, vi.fn());

        expect(cleanup).toMatchObject({ stopped: false, processResidual: [9999] });
        expect(vi.mocked(execFileSync).mock.calls.some(([file]) => file === "sc.exe" || file === "taskkill.exe")).toBe(false);
    });

    it("encerra a instância da GUI apenas pelos serviços e PIDs classificados", async () => {
        vi.useFakeTimers();
        let snapshotCall = 0;
        vi.mocked(execFileSync).mockImplementation(((file: string, args?: readonly string[]) => {
            const script = args?.[3] ?? "";
            if (file === "powershell.exe" && script.includes("ConvertTo-Json")) {
                snapshotCall++;
                if (snapshotCall < 3)
                    return customSnapshot(GUI_SERVICE_COMMAND, [{ pid: 4242, commandLine: GUI_SERVICE_COMMAND }], 4242);
                return inactiveSnapshot();
            }
            return "";
        }) as never);

        const cleanupPromise = stopManagedWireSock(PLUGIN_CONFIG, GUI_CONFIG, vi.fn());
        await vi.runAllTimersAsync();
        const cleanup = await cleanupPromise;

        expect(cleanup).toMatchObject({ stopped: true, servicesResidual: [], processResidual: [] });
        expect(vi.mocked(execFileSync).mock.calls).toContainEqual([
            "sc.exe",
            ["stop", "wiresock-client-service"],
            expect.any(Object),
        ]);
        expect(vi.mocked(execFileSync).mock.calls).toContainEqual([
            "taskkill.exe",
            ["/F", "/T", "/PID", "4242"],
            expect.any(Object),
        ]);
        expect(vi.mocked(execFileSync).mock.calls.some(([, args]) => Array.isArray(args) && args.includes("/IM"))).toBe(false);
        expect(cleanup).toMatchObject({ networkLockReset: false, dnsCleared: false });
        expect(vi.mocked(execFileSync).mock.calls.some(([, args]) => (args ?? []).some(arg => /reset-network-lock|Set-DnsClientServerAddress|Get-NetAdapter/.test(String(arg))))).toBe(false);
    });

    it("UAC recusado ao parar a instância da GUI vai ao log como recusa e não segue para o taskkill", async () => {
        vi.mocked(execFileSync).mockImplementation(((file: string, args?: readonly string[]) => {
            const script = args?.[3] ?? "";
            if (file === "powershell.exe" && script.includes("-Verb RunAs")) throw Object.assign(new Error("fixture: UAC recusado"), { status: 1223 });
            if (file === "powershell.exe" && script.includes("ConvertTo-Json"))
                return customSnapshot(GUI_SERVICE_COMMAND, [{ pid: 4242, commandLine: GUI_SERVICE_COMMAND }], 4242);
            // Sem elevação, o usuário não para o serviço da GUI.
            if (file === "sc.exe" && args?.[0] === "stop") throw Object.assign(new Error("fixture: acesso negado"), { status: 5 });
            return "";
        }) as never);
        const log = vi.fn();

        const cleanup = await stopManagedWireSock(PLUGIN_CONFIG, GUI_CONFIG, log);

        expect(cleanup).toMatchObject({ stopped: false, error: "O Windows não autorizou encerrar a instância anterior do GoLiveBypass." });
        expect(log).toHaveBeenCalledWith("warn", "elevação do WireSock recusada no UAC", { codigo: 1223 });
        expect(log).not.toHaveBeenCalledWith("warn", "operação elevada do WireSock falhou", expect.anything());
        const elevated = vi.mocked(execFileSync).mock.calls.filter(([file, args]) => file === "powershell.exe" && String(args?.[3]).includes("-Verb RunAs"));
        expect(elevated).toHaveLength(1);
        expect(String(elevated[0][1]?.[3])).toMatch(/^try \{ \$p=Start-Process -FilePath 'sc\.exe' -ArgumentList @\('stop','wiresock-client-service'\) -Verb RunAs .* -ErrorAction Stop; /);
        expect(vi.mocked(execFileSync).mock.calls.some(([file]) => file === "taskkill.exe")).toBe(false);
    });
});

describe("recuperação segura para inspeção WireSock desconhecida", () => {
    let restoreHost = () => { };

    beforeEach(() => {
        restoreHost = forcePluginHost("win32");
        vi.mocked(execFileSync).mockReset();
        // Restaurar rede também revoga a permissão do AST, que pode vir de uma sessão anterior.
        vi.spyOn(windows, "revokeStreamTunnelControl").mockResolvedValue(true);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.mocked(execFileSync).mockReset();
        restoreHost();
    });

    const unknown = (): windows.WireSockInspection => ({
        active: false,
        owned: false,
        reliable: false,
        services: ["wiresock-client-service"],
        processIds: [4242],
        reason: "Não foi possível confirmar o estado do WireSock; estado desconhecido.",
        origin: "unknown",
        managedServices: [],
        managedProcessIds: [],
    });

    const inactive = (): windows.WireSockInspection => ({
        active: false,
        owned: false,
        reliable: true,
        services: [],
        processIds: [],
        reason: null,
        origin: "unknown",
        managedServices: [],
        managedProcessIds: [],
    });

    const ownActive = (): windows.WireSockInspection => ({
        active: true,
        owned: true,
        reliable: true,
        services: ["wiresock-client-service"],
        processIds: [4242],
        reason: null,
        origin: "plugin",
        managedServices: [],
        managedProcessIds: [],
    });

    function controller(dataDir: string): PluginVpnController {
        return new PluginVpnController({
            dataDir,
            guiDataDir: dataDir,
            readSettings: () => ({}),
            isEnabled: () => true,
            log: () => { },
        });
    }

    it("não deixa a primeira inspeção incompleta prender o estado em recovery_required", async () => {
        const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "golive-recovery-retry-"));
        try {
            vi.spyOn(windows, "inspectWireSock").mockReturnValueOnce(unknown()).mockReturnValue(inactive());
            const inspectRetry = vi.spyOn(windows, "inspectWireSockUntilReliableAsync").mockResolvedValue(inactive());
            const instance = controller(dataDir);

            await instance.initialize();

            expect(inspectRetry).toHaveBeenCalled();
            expect(instance.getStatus(inactive()).state).toBe("inactive");
        } finally {
            fs.rmSync(dataDir, { recursive: true, force: true });
        }
    });

    it("restauração manual limpa mesmo sem ownership comprovado (#306)", async () => {
        const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "golive-recovery-manual-"));
        try {
            vi.spyOn(windows, "inspectWireSock").mockReturnValue(unknown());
            vi.spyOn(windows, "inspectWireSockUntilReliableAsync").mockResolvedValue(unknown());
            const cleanup = vi.spyOn(windows, "stopOwnedWireSock").mockResolvedValue({
                stopped: true,
                servicesResidual: [],
                processResidual: [],
                networkLockReset: false,
                dnsCleared: false,
                dnsFlushed: false,
            });
            const instance = controller(dataDir);
            const result = await instance.restoreNetwork();

            expect(cleanup).toHaveBeenCalledWith(
                instance.paths.serviceConfigPath,
                expect.any(Function),
                expect.objectContaining({ reliable: false }),
                { manual: true },
            );
            expect(result).toMatchObject({ success: true, state: "inactive" });
        } finally {
            fs.rmSync(dataDir, { recursive: true, force: true });
        }
    });

    it("ações automáticas continuam sem chamar limpeza com inspeção desconhecida (#306)", async () => {
        const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "golive-recovery-external-"));
        try {
            vi.spyOn(windows, "inspectWireSock").mockReturnValue(unknown());
            vi.spyOn(windows, "inspectWireSockUntilReliableAsync").mockResolvedValue(unknown());
            const cleanup = vi.spyOn(windows, "stopOwnedWireSock");

            // Quit/parada em segundo plano: sem o sinal manual nada é destruído.
            const result = await controller(dataDir).shutdown(false);
            expect(cleanup).not.toHaveBeenCalled();
            expect(result).toMatchObject({ success: false, state: "recovery_required" });

            // Boot também continua não-destrutivo: leitura desconhecida adia o
            // cleanup em modo diagnóstico, sem tocar em serviço ou processo.
            await controller(dataDir).initialize();
            expect(cleanup).not.toHaveBeenCalled();
        } finally {
            fs.rmSync(dataDir, { recursive: true, force: true });
        }
    });

    it("com owner/config próprios, tenta só cleanup próprio e sanitiza falha sem confirmação", async () => {
        const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "golive-recovery-owned-"));
        try {
            const instance = controller(dataDir);
            fs.writeFileSync(instance.paths.ownerPath, JSON.stringify({
                kind: VPN_OWNER_KIND,
                pid: process.pid,
                generation: 1,
                profilePath: instance.paths.profilePath,
                configPath: instance.paths.serviceConfigPath,
                createdAt: Date.now(),
            }));
            vi.spyOn(windows, "inspectWireSock").mockReturnValue(unknown());
            vi.spyOn(windows, "inspectWireSockUntilReliableAsync").mockResolvedValue(ownActive());
            const cleanup = vi.spyOn(windows, "stopOwnedWireSock").mockResolvedValue({
                stopped: false,
                servicesResidual: ["wiresock-client-service"],
                processResidual: [4242],
                networkLockReset: false,
                dnsCleared: false,
                dnsFlushed: false,
                error: "token=super-secret\nstack interno",
            });

            const result = await instance.restoreNetwork();

            expect(cleanup).toHaveBeenCalled();
            expect(result.success).toBe(false);
            expect(result.state).toBe("recovery_required");
            expect(result.error).toMatch(/token=<redacted>/);
            expect(result.error).not.toContain("super-secret");
            expect(result.error).not.toContain("\n");
        } finally {
            fs.rmSync(dataDir, { recursive: true, force: true });
        }
    });

});
describe("plugin v2 WireSock ownership regression", () => {
    it("does not treat a stopped legacy service registration as an active external tunnel", () => {
        expect(windowsSource).toMatch(
            /async function assertPluginServiceSlot\(configPath: string\): Promise<void> \{[\s\S]*?await inspectWireSockAsync\(configPath\);[\s\S]*?if \(!inspection.reliable\) throw[\s\S]*?if \(inspection.active && !inspection.owned\)/,
        );
        expect(windowsSource).toContain(
            "O serviço WireSock já está registrado com outro perfil",
        );
    });

    it("keeps the active external service guard before service retargeting", () => {
        const inspection = windowsSource.indexOf("const current = options.confirmedInspection ?? await inspectWireSockAsync(configPath);");
        const activeGuard = windowsSource.indexOf(
            'if (!current.reliable) throw new Error(current.reason || UNKNOWN_WIRESOCK_STATE);',
            inspection,
        );
        const externalGuard = windowsSource.indexOf(
            'if (current.active && !current.owned) throw new Error(current.reason || "WireSock externo já está ativo.");',
            inspection,
        );
        const slotGuard = windowsSource.indexOf("assertPluginServiceSlot(configPath);", inspection);

        expect(inspection).toBeGreaterThanOrEqual(0);
        expect(activeGuard).toBeGreaterThan(inspection);
        expect(externalGuard).toBeGreaterThan(activeGuard);
        expect(slotGuard).toBeGreaterThan(externalGuard);
    });

    it("confirma uma leitura inativa sem transformar o watchdog em bloqueio", () => {
        expect(controllerSource).toMatch(
            /if \(!inspection\.reliable\) \{[\s\S]*?let confirmation = inspection;[\s\S]*?for \(let attempt = 0; attempt < 5 && confirmation\.reliable && !confirmation\.active; attempt\+\+\) \{[\s\S]*?setTimeout\(resolve, 1_000\)[\s\S]*?confirmation = await windows\.inspectWireSockAsync\(this\.serviceConfigPath\);[\s\S]*?if \(!confirmation\.reliable\)[\s\S]*?if \(!confirmation\.active\)/,
        );
        expect(controllerSource).toContain("watchdog não confirmou o WireSock próprio");
        expect(controllerSource).toMatch(
            /if \(inspection\.reliable && inspection\.active && !inspection\.owned[^{]*\) \{[\s\S]*?this\.blockExternal\(reason\)/,
        );
        expect(controllerSource).toMatch(
            /if \(!confirmation\.active\) \{[\s\S]*?this\.state = "inactive";[\s\S]*?this\.discordPid = null;[\s\S]*?this\.stopWatchdog\(\);/,
        );
        expect(controllerSource).not.toMatch(
            /if \(!confirmation\.active\) \{[\s\S]*?this\.state = "recovery_required"[\s\S]*?this\.stopWatchdog\(\);/,
        );
    });

    it("limita a retomada gerenciada à ativação explícita", () => {
        expect(controllerSource).toMatch(
            /const managedConflict = relaunch && existing\.active && !existing\.owned[\s\S]*?windows\.stopManagedWireSock\(this\.serviceConfigPath, this\.guiConfigPath, this\.options\.log\)/,
        );
    });

    it("mantém o botão habilitado para conflito gerenciado", () => {
        expect(controllerSource).toContain("managedConflict: inspection.reliable && inspection.active && !inspection.owned");
        expect(rendererSource).toContain("isBlockedExternal && !status?.managedConflict");
    });

    it("mantém inspeção não confiável fora do bloqueio externo", () => {
        expect(windowsSource).toMatch(
            /if \(!reliable\) \{[\s\S]*?active: false,[\s\S]*?owned: false,[\s\S]*?reliable: false,[\s\S]*?estado desconhecido/,
        );
        expect(controllerSource).toContain("if (isUnknownWireSockInspection(inspection))");
        expect(controllerSource).toContain('this.state = "recovery_required";');
    });
});
