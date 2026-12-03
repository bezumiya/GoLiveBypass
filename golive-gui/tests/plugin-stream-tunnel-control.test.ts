import { execFileSync } from "child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("child_process", () => ({ execFileSync: vi.fn(), execFile: vi.fn() }));
vi.mock("../../goLiveBypass/vpn-snapshot-worker", async () => {
    const childProcess = await import("child_process");
    const run = async (file: string, args: string[]) => {
        try {
            return { ran: true, stdout: String(childProcess.execFileSync(file, args)) };
        } catch (error) {
            return { ran: true, stdout: null, error: { message: String(error) } };
        }
    };
    return {
        runWireSockCommandOutsideMainThread: vi.fn(run),
        runWireSockSnapshotOutsideMainThread: vi.fn((script: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script])),
    };
});

import { ensureStreamTunnelControl, revokeStreamTunnelControl, streamTunnelServiceConfigPath, stopOwnedWireSock, wireSockSearchRoots, type WireSockInspection } from "../../goLiveBypass/vpn-windows";
import { forcePluginHost } from "./helpers/plugin-host";

const PROTECTED_CONFIG = String.raw`C:\ProgramData\GoLiveBypass\wiresock-discord.conf`;
// DACL padrão de um serviço do Windows: SYSTEM, Administradores, Interativo e Serviço.
const SERVICE_DEFAULT_DACL = "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)";

/** Argumentos da chamada de RemoveAccess do script de revogação, na ordem. */
function removeAccessArguments(script: string): string[] | null {
    return script.match(/^ {2}\$null=\$security\.DiscretionaryAcl\.RemoveAccess\(([^()]*)\)$/m)?.[1].split(",") ?? null;
}

/** ACEs de uma DACL em SDDL, sem depender da ordem. */
function aces(dacl: string): string[] {
    expect(dacl.startsWith("D:"), dacl).toBe(true);
    return (dacl.slice(2).match(/\([^()]*\)/g) ?? []).sort();
}

/**
 * Roda o script de revogação com Get-CimInstance e sc.exe trocados por funções: o serviço usa o
 * perfil protegido, o sdshow devolve a DACL do fixture e o sdset só escreve no stdout a DACL que
 * gravaria. Nenhum serviço é consultado nem alterado. As saídas são conferidas só em trechos
 * ASCII, que não dependem da página de código do console.
 */
async function runRevokeScript(script: string, dacl: string) {
    const { spawnSync } = await vi.importActual<typeof import("child_process")>("child_process");
    const command = `"C:\\Program Files\\WireSock Secure Connect\\sdk\\wiresock-client.exe" service -config "${PROTECTED_CONFIG}" -log-level info -network-lock disabled`;
    const fixture = `function Get-CimInstance { [PSCustomObject]@{ PathName='${command}' } }
function sc.exe { $global:LASTEXITCODE=0; if($args[0] -eq 'sdshow'){ ''; '${dacl}' } elseif($args[0] -eq 'sdset'){ [Console]::Out.WriteLine('SDSET ' + $args[2]) } else { $global:LASTEXITCODE=1 } }
${script}`;
    return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(fixture, "utf16le").toString("base64")], {
        encoding: "utf8", windowsHide: true, timeout: 30_000,
    });
}

describe("início automático com serviço existente ou ainda não preparado", () => {
    it.each([
        { reliable: true, active: false, owned: false, allowed: true },
        { reliable: true, active: true, owned: true, allowed: true },
        { reliable: true, active: true, owned: false, allowed: false },
        { reliable: false, active: false, owned: false, allowed: false },
    ])("preserva a guarda de ownership na consulta assíncrona: %j", async ({ allowed, ...inspection }) => {
        const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
        const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "assertPluginServiceSlot")!;
        const sandbox = {
            inspectWireSockAsync: vi.fn(async () => inspection),
            guard: null as unknown as (configPath: string) => Promise<void>,
        };
        const javascript = ts.transpileModule(declaration.getText(source), {
            compilerOptions: { target: ts.ScriptTarget.ES2022 },
        }).outputText;
        vm.runInNewContext(`${javascript}; guard = assertPluginServiceSlot;`, sandbox);
        if (allowed) await expect(sandbox.guard("fixture.conf")).resolves.toBeUndefined();
        else await expect(sandbox.guard("fixture.conf")).rejects.toThrow();
        expect(sandbox.inspectWireSockAsync).toHaveBeenCalledWith("fixture.conf");
    });

    it.each([
        { mode: "reutiliza sem elevação", options: { preferExisting: true }, directFailure: false, configure: false, rejects: false },
        { mode: "configura quando ainda necessário", options: { preferExisting: true }, directFailure: true, configure: true, rejects: false },
        { mode: "mantém retomada estrita sem reconfiguração", options: { resumeExisting: true }, directFailure: true, configure: false, rejects: true },
    ])("$mode", async ({ options, directFailure, configure, rejects }) => {
        const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
        const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "startWireSockService")!;
        const shell = vi.fn((_file: string, args: string[]) => {
            if (args[0] !== "elevated" && directFailure) throw new Error("fixture: serviço não preparado");
            return "";
        });
        const sandbox = {
            exports: {} as { startWireSockService: typeof import("../../goLiveBypass/vpn-windows").startWireSockService },
            Buffer, crypto, path, Date,
            process: { arch: "x64", pid: 1 },
            isWindows: () => true,
            formatAllowedApps: () => "Discord.exe",
            validateWireGuardProfile: () => ({ valid: true }),
            inspectWireSockAsync: async () => ({ reliable: true, active: true, owned: true }),
            assertPluginServiceSlot: vi.fn(),
            ensureWireSockInstalled: async () => "fixture.exe",
            streamTunnelServiceConfigPath: () => String.raw`C:\ProgramData\GoLiveBypass\wiresock-discord.conf`,
            sanitizeWireGuardConfig: () => "fixture",
            fs: { mkdirSync: vi.fn(), writeFileSync: vi.fn(), renameSync: vi.fn(), rmSync: vi.fn() },
            resumeServiceScript: () => "resume",
            wireSockSnapshotScript: () => "snapshot",
            VPN_SERVICE_NAMES: ["wiresock-client-service"],
            parseWireSockSnapshot: () => ({ fixture: true }),
            inspectWireSock: () => ({ reliable: true, active: true, owned: true }),
            serviceScript: () => "configure",
            elevatedPowerShellArgs: () => ["elevated"],
            runWindowsCommand: shell,
            logError: (error: Error) => error.message,
        };
        const javascript = ts.transpileModule(declaration.getText(source), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText;
        vm.runInNewContext(javascript, sandbox);
        const inspectAsync = vi.spyOn(sandbox, "inspectWireSockAsync");
        const operation = sandbox.exports.startWireSockService("fixture.conf", "fixture", ["Discord.exe"], vi.fn(), {
            ...options, confirmedInspection: { reliable: true, active: false, owned: false } as WireSockInspection,
        });
        if (rejects) await expect(operation).rejects.toThrow("Não foi possível configurar/iniciar");
        else await expect(operation).resolves.toMatchObject({ executable: "fixture.exe" });
        expect(shell.mock.calls.filter(([, args]) => args[0] === "elevated")).toHaveLength(configure ? 1 : 0);
        expect(shell).toHaveBeenCalledTimes(configure ? 2 : 1);
        expect(inspectAsync).toHaveBeenCalledTimes(configure ? 1 : 0);
    });
});

describe("permissão de controle do serviço da live", () => {
    let restoreHost: () => void;

    beforeEach(() => {
        restoreHost = forcePluginHost("win32");
        vi.mocked(execFileSync).mockImplementation(((file: string) => file === "whoami.exe"
            ? '"fixture","S-1-5-21-1-2-3-4"'
            : "") as never);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.mocked(execFileSync).mockReset();
        restoreHost();
    });

    it("confere o perfil do serviço e concede apenas consulta, início e parada ao usuário atual", async () => {
        expect(await ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", vi.fn())).toBe(true);
        const [, args] = vi.mocked(execFileSync).mock.calls.find(([file]) => file === "powershell.exe")!;
        const script = Buffer.from(args![3] as string, "base64").toString("utf16le");
        expect(script).toContain("C:\\fixture\\wiresock-discord.conf");
        expect(script).toContain("S-1-5-21-1-2-3-4");
        expect(script).toContain("$mask=0x35");
        expect(script.indexOf("O serviço WireSock não usa o perfil do plugin")).toBeLessThan(script.indexOf("sc.exe sdset"));
        expect(script).toContain("if(($granted -band $mask) -eq $mask){ exit 0 }");
        expect(script).not.toMatch(/Everyone|Authenticated Users|SetAccess|Purge|ChangeServiceConfig|Invoke-CimMethod/);
    });

    it("recusa identidade desconhecida sem pedir elevação", async () => {
        vi.mocked(execFileSync).mockReturnValue('"fixture","S-1-5-18"' as never);
        expect(await ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", vi.fn())).toBe(false);
        expect(vi.mocked(execFileSync).mock.calls).toHaveLength(1);
    });

    it("permissão negada não é apresentada como controle preparado", async () => {
        vi.mocked(execFileSync).mockImplementation(((file: string) => {
            if (file === "whoami.exe") return '"fixture","S-1-5-21-1-2-3-4"';
            throw new Error("fixture: permissão negada");
        }) as never);
        expect(await ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", vi.fn())).toBe(false);
    });

    it("revoga só o start/stop do perfil protegido, sem tocar em serviço de outro perfil", async () => {
        const config = "C:\\ProgramData\\GoLiveBypass\\wiresock-discord.conf";
        expect(await revokeStreamTunnelControl(vi.fn(), config)).toBe(true);
        const [, args] = vi.mocked(execFileSync).mock.calls.find(([file]) => file === "powershell.exe")!;
        const script = Buffer.from(args![3] as string, "base64").toString("utf16le");
        expect(script).toContain("S-1-5-21-1-2-3-4");
        expect(script).toContain("$mask=0x35");
        expect(script).toContain("if(-not $service){ exit 0 }");
        // No powershell.exe não há RemoveAccessSpecific de três argumentos: a revogação saía com erro.
        expect(script).not.toContain("RemoveAccessSpecific");
        expect(removeAccessArguments(script)).toEqual([
            "[Security.AccessControl.AccessControlType]::Allow",
            "$sid",
            "$mask",
            "[Security.AccessControl.InheritanceFlags]::None",
            "[Security.AccessControl.PropagationFlags]::None",
        ]);
        expect(script).toContain("sc.exe sdset");
        expect(script).not.toContain("AddAccess");
        expect(script.indexOf("if(-not $match.Success")).toBeLessThan(script.indexOf("sc.exe sdset"));
        expect(script.indexOf("RemoveAccess(")).toBeLessThan(script.indexOf("sc.exe sdset"));
    });

    it.runIf(process.platform === "win32")("no PowerShell, a revogação tira só o início/parada do usuário e mantém o resto da DACL", async () => {
        expect(await revokeStreamTunnelControl(vi.fn(), PROTECTED_CONFIG)).toBe(true);
        const [, args] = vi.mocked(execFileSync).mock.calls.find(([file]) => file === "powershell.exe")!;
        const script = Buffer.from(args![3] as string, "base64").toString("utf16le");
        const user = "S-1-5-21-1-2-3-4";
        const others = `${SERVICE_DEFAULT_DACL}(A;;CCLCRPWP;;;S-1-5-21-5-6-7-8)`;
        const cases: Array<[string, string, string | null]> = [
            ["ACE só com o controle do AST", `${others}(A;;CCLCRPWP;;;${user})`, others],
            ["ACE do usuário que reúne outros direitos", `${others}(A;;CCLCSWRPWPLO;;;${user})`, `${others}(A;;SWLO;;;${user})`],
            ["usuário sem o controle do AST", `${others}(A;;SWLO;;;${user})`, null],
        ];
        for (const [name, dacl, expected] of cases) {
            const result = await runRevokeScript(script, dacl);
            expect(result.error, name).toBeUndefined();
            expect(result.status, `${name}: ${result.stderr}`).toBe(0);
            const written = result.stdout.split(/\r?\n/).filter(line => line.startsWith("SDSET "));
            if (expected === null) expect(written, name).toEqual([]);
            else expect(written.map(line => aces(line.slice("SDSET ".length))), name).toEqual([aces(expected)]);
        }
    }, 120_000);

    it("revogação sem identidade do usuário não edita a DACL", async () => {
        vi.mocked(execFileSync).mockReturnValue('"fixture","S-1-5-18"' as never);
        expect(await revokeStreamTunnelControl(vi.fn(), "C:\\ProgramData\\GoLiveBypass\\wiresock-discord.conf")).toBe(false);
        expect(vi.mocked(execFileSync).mock.calls).toHaveLength(1);
    });

    it("usa um perfil protegido e não procura o SDK em pasta gravável pelo usuário", () => {
        expect(streamTunnelServiceConfigPath({ ProgramData: "C:\\ProgramData" }))
            .toBe("C:\\ProgramData\\GoLiveBypass\\wiresock-discord.conf");
        const roots = wireSockSearchRoots({ ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" });
        expect(roots.some(root => root.includes("WinGet"))).toBe(false);
        expect(roots.some(root => root.includes("Users"))).toBe(false);
    });

    it.each([false, true])("pausa sem encerrar processo nem elevar se a parada falhar: %s", async failStop => {
        vi.useFakeTimers();
        const config = "C:\\fixture\\wiresock-discord.conf";
        const command = `"C:\\fixture\\wiresock-client.exe" service -config "${config}"`;
        let snapshots = 0;
        vi.mocked(execFileSync).mockImplementation(((file: string, args: string[]) => {
            if (file === "powershell.exe" && args[3]?.includes("sc.exe stop") && failStop) throw new Error("fixture: acesso negado");
            if (file === "powershell.exe" && args[3]?.includes("ConvertTo-Json")) {
                const running = failStop || (!args[3].includes("sc.exe stop") && ++snapshots < 3);
                return JSON.stringify({
                    services: [
                        { name: "wiresock-client-service", state: running ? "Running" : "Stopped", command, processId: running ? 4242 : 0 },
                        { name: "wiresock-pro-client-service", state: "Missing", command: null, processId: 0 },
                    ],
                    processes: running ? [{ pid: 4242, commandLine: command }] : [],
                });
            }
            if (file === "powershell.exe" && args[3]?.includes("$s.PathName")) return command;
            return "";
        }) as never);
        const own: WireSockInspection = { active: true, owned: true, reliable: true, origin: "plugin", services: ["wiresock-client-service"], processIds: [4242], managedServices: [], managedProcessIds: [], reason: null };
        const result = stopOwnedWireSock(config, vi.fn(), own, { serviceOnly: true });
        await vi.runAllTimersAsync();
        const cleanup = await result;
        expect(cleanup.stopped, cleanup.error).toBe(!failStop);
        const commands = vi.mocked(execFileSync).mock.calls;
        const pauseCommands = commands.filter(([file, args]) => file === "powershell.exe" && String(args?.[3]).includes("sc.exe stop"));
        expect(pauseCommands).toHaveLength(1);
        const script = String(pauseCommands[0][1]?.[3]);
        expect(script.indexOf("O serviço WireSock não usa o perfil do plugin")).toBeLessThan(script.indexOf("sc.exe stop"));
        expect(script).not.toContain("Stop-Service");
        if (!failStop) expect(commands).toHaveLength(1);
        expect(cleanup.dnsFlushed).toBe(false);
        expect(vi.mocked(execFileSync).mock.calls.some(([file, args]) => file === "taskkill.exe" || args?.includes("-EncodedCommand"))).toBe(false);
    });
});
