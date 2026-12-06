import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { disposeWireSockSnapshotWorker, runWireSockCommandOutsideMainThread } from "../../goLiveBypass/vpn-snapshot-worker";
import { safeDiagnosticDetail, VPN_SERVICE_NAMES } from "../../goLiveBypass/vpn-types";
import { describeWireSockInstallerExit, SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, WIRESOCK_FOLDER_WRITE_RIGHTS, WIRESOCK_SLOT_EXIT, wireSockInstallerArguments, wireSockNetworkRestoreScript } from "../../goLiveBypass/vpn-windows";

// CreateProcess aceita até 32.767 caracteres na linha de comando, contando o NUL final. Na
// 2.0.22-beta-2 o comando elevado do serviço do AST passava de 70 mil e o Windows recusava o
// processo (erro 206) antes de qualquer UAC.
const WINDOWS_COMMAND_LINE_LIMIT = 32_767;

// Nome longo e com aspa simples: a aspa é dobrada no script interno e de novo no literal do wrapper.
const userName = "Ana D'Avila".padEnd(40, "x");
const executable = String.raw`C:\Program Files\WireSock Secure Connect\sdk\wiresock-client.exe`;
const serviceConfig = String.raw`C:\ProgramData\GoLiveBypass\wiresock-discord.conf`;
const userProfile = `C:\\Users\\${userName}\\AppData\\Local\\GoLiveBypass\\plugin-vpn\\wiresock-discord.conf`;
const restoreResult = `C:\\Users\\${userName}\\AppData\\Local\\Temp\\golive-plugin-restore-AbC123\\restore.json`;
const installer = `C:\\Users\\${userName}\\AppData\\Local\\Temp\\golive-plugin-wiresock-AbC123\\wiresock-sdk.exe`;
const digest = "0123456789abcdef".repeat(4);

interface PluginFunctions {
    quotePowerShell(value: string): string;
    serviceScript(executable: string, configPath: string, sourcePath: string, sha256: string): string;
    serviceProfileRemovalScript(configPath: string): string;
    elevatedPowerShellArgs(script: string): string[];
    elevatedStartCommand(file: string, args: string[]): string;
    logError(error: unknown): string;
    runWindowsCommand(file: string, args: string[], timeoutMs: number): Promise<string>;
    runElevatedInstaller(installer: string, mode: "install" | "uninstall" | "repair"): Promise<void>;
}

// As funções não são exportadas: o teste as compila a partir da fonte, como os outros testes do AST.
const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const names = ["quotePowerShell", "otherWireSockGuard", "serviceFolderScript", "serviceScript", "serviceProfileRemovalFunction", "serviceProfileRemovalScript", "elevatedPowerShellArgs", "elevatedStartCommand", "withoutCommandEcho", "logError", "unwrapPowerShellErrorStream", "windowsCommandError", "runWindowsCommand", "runElevatedInstaller"];
const javascript = ts.transpileModule(source.statements
    .filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
    .map(node => node.getText(source))
    .join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const sandbox = {
    Buffer,
    path,
    safeDiagnosticDetail,
    wireSockInstallerArguments,
    WIRESOCK_FOLDER_WRITE_RIGHTS,
    WIRESOCK_SLOT_EXIT,
    SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT,
    VPN_SERVICE_NAMES,
    WIRESOCK_INSTALLER_TIMEOUT_MS: 5 * 60_000,
    runWireSockCommandOutsideMainThread: vi.fn(),
    execFile: vi.fn(),
    execFileSync: vi.fn(),
    plugin: null as unknown as PluginFunctions,
};
vm.runInNewContext(`${javascript}
plugin = { quotePowerShell, serviceScript, serviceProfileRemovalScript, elevatedPowerShellArgs, elevatedStartCommand, logError, runWindowsCommand, runElevatedInstaller };`, sandbox);
const plugin = sandbox.plugin;

const scripts: Record<string, () => string> = {
    "serviço do AST": () => plugin.serviceScript(executable, serviceConfig, userProfile, digest),
    "recuperação de rede": () => wireSockNetworkRestoreScript([executable], restoreResult),
};

function commandLine(command: string, args: readonly string[]): string {
    return [command, ...args].join(" ");
}

/** Mensagem do Node para um comando que saiu com erro: o comando inteiro e, depois, o stderr. */
function failed(command: string, args: readonly string[], stderr = ""): string {
    return `Command failed: ${commandLine(command, args)}${stderr ? `\n${stderr}` : ""}`;
}

function decodeWrapper(args: readonly string[]): string {
    expect(args.slice(0, 3)).toEqual(["-NoProfile", "-NonInteractive", "-EncodedCommand"]);
    return Buffer.from(args[3], "base64").toString("utf16le");
}

/** Aspas simples para o PowerShell: a ' e as tipográficas ‘ ’ ‚ ‛. */
const isPowerShellSingleQuote = (char: string | undefined) => char !== undefined && /^['\u2018-\u201b]$/.test(char);

/**
 * Lê o literal entre aspas simples que começa em `start`, como o tokenizador do PowerShell:
 * qualquer aspa simples, inclusive as tipográficas, fecha o texto, e duas seguidas valem a segunda.
 */
function readPowerShellLiteral(text: string, start: number): string {
    expect(text[start]).toBe("'");
    let value = "";
    for (let index = start + 1; index < text.length; index++) {
        if (!isPowerShellSingleQuote(text[index])) value += text[index];
        else if (isPowerShellSingleQuote(text[index + 1])) value += text[++index];
        else return value;
    }
    throw new Error("literal sem aspa de fechamento");
}

// Nome com as aspas tipográficas que o PowerShell também trata como aspa simples.
const typographicUser = "Ana D’Avila ‘Lu’ ‚x‛";

/** Textos UTF-16 que qualquer trecho em base64 da mensagem revelaria. */
function base64Payloads(text: string): string[] {
    return [...text.matchAll(/[A-Za-z0-9+/]{16,}={0,2}/g)]
        .map(([run]) => Buffer.from(run.slice(0, run.length - (run.length % 4)), "base64").toString("utf16le"));
}

describe("comando elevado do serviço WireSock no limite do Windows", () => {
    it.each(Object.entries(scripts))("%s: o comando cabe na linha de comando e leva o script uma vez", (_name, build) => {
        const script = build();
        const outer = commandLine("powershell.exe", plugin.elevatedPowerShellArgs(script));
        const elevated = commandLine("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]);
        expect(outer.length).toBeLessThan(WINDOWS_COMMAND_LINE_LIMIT);
        expect(elevated.length).toBeLessThan(WINDOWS_COMMAND_LINE_LIMIT);
        // UTF-16 em base64 rende 8/3 caracteres por caractere do script; o resto é o wrapper fixo.
        expect(outer.length).toBeLessThan(3 * script.length + 2_000);
    });

    // O logout roda o script sem elevação e, com a saída de quem achou a cópia, de novo pelo UAC, com o
    // mesmo base64 dentro do Start-Process.
    it("remoção da cópia no logout: os dois comandos cabem na linha de comando e levam o script uma vez", () => {
        const script = plugin.serviceProfileRemovalScript(serviceConfig);
        const args = ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
        const unelevated = commandLine("powershell.exe", args);
        const elevated = commandLine("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", plugin.elevatedStartCommand("powershell.exe", args)]);
        expect(unelevated.length).toBeLessThan(WINDOWS_COMMAND_LINE_LIMIT);
        expect(elevated.length).toBeLessThan(WINDOWS_COMMAND_LINE_LIMIT);
        expect(elevated.split(args[3])).toHaveLength(2);
    });

    it.each(Object.entries(scripts))("%s: o wrapper entrega o script idêntico aos dois caminhos de elevação", (_name, build) => {
        const script = build();
        const wrapper = decodeWrapper(plugin.elevatedPowerShellArgs(script));
        expect(wrapper.split(plugin.quotePowerShell(script))).toHaveLength(2);
        expect(readPowerShellLiteral(wrapper, wrapper.indexOf("$inner=") + "$inner=".length)).toBe(script);
        expect(wrapper).not.toContain(Buffer.from(script, "utf16le").toString("base64"));
        expect(wrapper).toContain("$encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($inner))");
        expect(wrapper).toContain("Administrator)){ & powershell.exe -NoProfile -NonInteractive -EncodedCommand $encoded; exit $LASTEXITCODE }");
        expect(wrapper).toContain("-Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList ('-NoProfile -NonInteractive -EncodedCommand ' + $encoded)");
        expect(wrapper.trimEnd().endsWith("exit $child.ExitCode")).toBe(true);
    });

    it.each([
        ["serviço do AST", (name: string) => plugin.serviceScript(executable, serviceConfig, `C:\\Users\\${name}\\AppData\\Local\\GoLiveBypass\\plugin-vpn\\wiresock-discord.conf`, digest), "$source=", "\\plugin-vpn\\wiresock-discord.conf"],
        ["recuperação de rede", (name: string) => wireSockNetworkRestoreScript([executable], `C:\\Users\\${name}\\AppData\\Local\\Temp\\golive-plugin-restore-AbC123\\restore.json`), "$resultPath = ", "\\restore.json"],
    ] as const)("%s: caminho com aspas tipográficas chega inteiro ao script e ao processo elevado", (_name, build, marker, suffix) => {
        const script = build(typographicUser);
        const literal = readPowerShellLiteral(script, script.indexOf(marker) + marker.length);
        expect(literal).toContain(`\\${typographicUser}\\`);
        expect(literal.endsWith(suffix)).toBe(true);
        const wrapper = decodeWrapper(plugin.elevatedPowerShellArgs(script));
        expect(readPowerShellLiteral(wrapper, wrapper.indexOf("$inner=") + "$inner=".length)).toBe(script);
    });

    it.runIf(process.platform === "win32")("no PowerShell, o wrapper recodifica o script como o Node e repassa o código de saída", () => {
        // Script inofensivo, maior que o limite antigo, com aspas (também as tipográficas), $, crase,
        // comentários e acentos. powershell.exe e Start-Process viram funções do fixture: nada é
        // executado nem elevado, e o que iria para o processo elevado sai no stdout.
        const script = Array.from({ length: 60 }, (_, line) =>
            `# ${line}: 'aspas' ''dobradas'' ‘curvas’ ‚baixa‛ "duplas" $variavel \`crase <# bloco #> @'here'@ ação ${userName}`).join("\n");
        const fixture = `function powershell.exe { [Console]::Out.WriteLine(($args -join ' ')); $global:LASTEXITCODE=7 }
function Start-Process { param($FilePath,$Verb,$WindowStyle,[switch]$Wait,[switch]$PassThru,$ArgumentList) [Console]::Out.WriteLine("$Verb $ArgumentList"); [PSCustomObject]@{ ExitCode=7 } }
${decodeWrapper(plugin.elevatedPowerShellArgs(script))}`;
        const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(fixture, "utf16le").toString("base64")], {
            encoding: "utf8", windowsHide: true, timeout: 30_000,
        });
        expect(result.error).toBeUndefined();
        expect(result.status, result.stderr).toBe(7);
        expect(result.stdout).toContain("-NoProfile -NonInteractive -EncodedCommand ");
        expect(Buffer.from(result.stdout.trim().split(/\s+/).at(-1) ?? "", "base64").toString("utf16le")).toBe(script);
    });
});

describe("erros dos comandos do WireSock sem o eco da linha de comando", () => {
    it.each([
        ["wrapper elevado do serviço", () => plugin.elevatedPowerShellArgs(scripts["serviço do AST"]()), ""],
        ["script do serviço codificado direto", () => ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(scripts["serviço do AST"](), "utf16le").toString("base64")], ""],
        ["wrapper da recuperação com stderr", () => plugin.elevatedPowerShellArgs(scripts["recuperação de rede"]()), "Start-Process : The operation was canceled by the user."],
    ])("o log do %s não traz caminhos do usuário, nem em base64", (_name, build, stderr) => {
        const logged = plugin.logError(new Error(failed("powershell.exe", build(), stderr)));
        expect(logged.startsWith("Command failed: powershell.exe")).toBe(true);
        expect(logged).not.toContain(userName);
        expect(base64Payloads(logged).filter(text => text.includes("Users"))).toEqual([]);
        if (stderr) expect(logged).toContain(stderr);
    });

    it("o erro de um comando sobe sem o comando, com o código, e outras falhas seguem iguais", async () => {
        const run = (args: string[]) => plugin.runWindowsCommand("powershell.exe", args, 1_000)
            .then(() => null, (failure: unknown) => failure as Error & { code?: unknown });
        const multiline = ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'\ntry {\n  $allowed=@('${userProfile}')\n} catch { exit 1 }`];
        for (const args of [plugin.elevatedPowerShellArgs(scripts["serviço do AST"]()), multiline]) {
            sandbox.runWireSockCommandOutsideMainThread.mockResolvedValueOnce({ ran: true, stdout: null, error: { message: failed("powershell.exe", args), code: 1 } });
            const error = await run(args);
            expect(error?.message).toBe("Command failed: powershell.exe");
            expect(error?.code).toBe(1);
        }
        sandbox.runWireSockCommandOutsideMainThread.mockResolvedValueOnce({ ran: true, stdout: null, error: { message: "spawnSync powershell.exe ETIMEDOUT", code: "ETIMEDOUT" } });
        const timeout = await run(multiline);
        expect(timeout?.message).toBe("spawnSync powershell.exe ETIMEDOUT");
        expect(timeout?.code).toBe("ETIMEDOUT");
    });

    it("o instalador que pede reinício sobe com o código de saída, sem o caminho do instalador", async () => {
        sandbox.execFile.mockImplementationOnce((command: string, args: string[], _options: unknown, callback: (error: Error) => void) => {
            queueMicrotask(() => callback(Object.assign(new Error(`${failed(command, args)}\n`), { code: 3010, killed: false, signal: null, cmd: commandLine(command, args) })));
            return { once: vi.fn(), pid: 4242 };
        });
        const error = await plugin.runElevatedInstaller(installer, "install")
            .then(() => null, (failure: unknown) => failure as Error & { code?: unknown; cmd?: unknown });
        expect(commandLine("powershell.exe", sandbox.execFile.mock.calls[0][1])).toContain(plugin.quotePowerShell(installer));
        expect(error?.code).toBe(3010);
        expect(error?.message).toMatch(/^Command failed: powershell\.exe\s*$/);
        expect(error?.cmd).toBeUndefined();
    });

    it.each([3010, 1641])("o reinício pedido pelo instalador (%s) chega ao painel com o que fazer e o código", async code => {
        // Sem o comando, a mensagem do erro do instalador fica só "Command failed: powershell.exe":
        // ensureWireSockInstalledOnce precisa dizer o que aconteceu. Nada é baixado nem instalado.
        const install = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "ensureWireSockInstalledOnce");
        expect(install).toBeDefined();
        const installer = vi.fn(async () => {
            throw Object.assign(new Error("Command failed: powershell.exe\n"), { code });
        });
        const restoreWireSockNetwork = vi.fn();
        const local = {
            ensure: null as unknown as (log: () => void) => Promise<string>,
            isWindows: () => true,
            process: { arch: "x64" },
            validatedSdk: null,
            lastWireSockSelection: null,
            upgradeFailedThisSession: false,
            candidatePairs: () => [],
            wireSockCandidateStamp: () => null,
            scanWireSockCandidatesAsync: async () => [],
            selectWireSockCandidate: () => null,
            WIRESOCK_FALLBACK_VERSION: "fixture",
            WIRESOCK_VERSION: "fixture",
            WIRESOCK_INSTALLER_SHA256: "fixture",
            sha256: () => "FIXTURE",
            fs: { promises: { mkdtemp: async (prefix: string) => `${prefix}AbC123`, rm: async () => {} } },
            path: path.win32,
            os: { tmpdir: () => `C:\\Users\\${userName}\\AppData\\Local\\Temp` },
            downloadInstaller: async () => {},
            detectWireSockInstallState: async () => "absent",
            runElevatedInstaller: installer,
            describeWireSockInstallerExit,
            restoreWireSockNetwork,
        };
        const javascript = ts.transpileModule(install!.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
        vm.runInNewContext(`${javascript}\nensure = ensureWireSockInstalledOnce;`, local);
        const error = await local.ensure(vi.fn()).then(() => null, (failure: unknown) => failure as Error & { code?: unknown });
        expect(installer).toHaveBeenCalledWith(expect.stringContaining("wiresock-sdk.exe"), "install");
        expect(error?.message).toBe(`O instalador do WireSock pediu para reiniciar o Windows (código ${code}). Reinicie o computador e ative a VPN de novo.`);
        expect(error?.code).toBe(code);
        // A instalação pode estar pela metade: nada de recuperação de rede nem de usar o SDK anterior.
        expect(restoreWireSockNetwork).not.toHaveBeenCalled();
    });
});

describe("motivo do stderr nos erros dos comandos do WireSock", () => {
    const clixml = (body: string) => `#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">${body}</Objs>`;
    // Progresso que o PowerShell manda ao carregar módulos, da captura real da GUI (VM win11).
    const progress = `<Obj S="progress" RefId="0"><TN RefId="0"><T>System.Management.Automation.PSCustomObject</T><T>System.Object</T></TN><MS><I64 N="SourceId">1</I64><PR N="Record"><AV>Preparing modules for first use.</AV><AI>0</AI><Nil /><PI>-1</PI><PC>-1</PC><T>Completed</T><SR>-1</SR><SD> </SD></PR></MS></Obj>`;
    // Aviso que o Start-Service escreve a cada 2 s enquanto o serviço não sobe.
    const waiting = `<S S="warning">Waiting for service 'WireSock (wiresock-client-service)' to start..._x000D__x000A_</S>`;
    // Registro de informação no formato do CLIXML: objetos dentro dele, o usuário e o computador.
    const information = `<Obj S="information" RefId="1"><TN RefId="1"><T>System.Management.Automation.InformationRecord</T><T>System.Object</T></TN><ToString>texto do host</ToString><Props><Obj N="MessageData" RefId="2"><TN RefId="2"><T>System.Management.Automation.HostInformationMessage</T><T>System.Object</T></TN><ToString>texto do host</ToString><Props><S N="Message">texto do host</S><B N="NoNewLine">false</B></Props></Obj><S N="Source">Write-Host</S><Obj N="Tags" RefId="3"><TN RefId="3"><T>System.Collections.Generic.List\`1[[System.String]]</T><T>System.Object</T></TN><LST><S>PSHOST</S></LST></Obj><S N="User">DESKTOP-FIXTURE\\ana</S><S N="Computer">DESKTOP-FIXTURE</S><U32 N="ProcessId">4242</U32></Props></Obj>`;
    // Captura real da GUI (VM win11, wrapper elevado com script inexistente): registros de erro do PowerShell.
    const errorRecords = `#< CLIXML
<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><Obj S="progress" RefId="0"><TN RefId="0"><T>System.Management.Automation.PSCustomObject</T><T>System.Object</T></TN><MS><I64 N="SourceId">1</I64><PR N="Record"><AV>Preparing modules for first use.</AV><AI>0</AI><Nil /><PI>-1</PI><PC>-1</PC><T>Completed</T><SR>-1</SR><SD> </SD></PR></MS></Obj><S S="Error">DIRECT_WORKER_EXITED: worker encerrou sem resultado_x000D__x000A_</S><S S="Error">At line:14 char:28_x000D__x000A_</S><S S="Error">+ ... asExited) { throw 'DIRECT_WORKER_EXITED: worker encerrou sem resultad ..._x000D__x000A_</S><S S="Error">    + FullyQualifiedErrorId : DIRECT_WORKER_EXITED: worker encerrou sem resultado_x000D__x000A_</S></Objs>`;
    const encoded = () => ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(scripts["serviço do AST"](), "utf16le").toString("base64")];
    const pause = () => ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'\ntry {\n  $allowed=@('${userProfile}')\n} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`];

    /** Falha do comando como a worker devolve: a mensagem do Node, só com o comando, e o stderr à parte. */
    function fail(args: string[], failure: { message?: string; code?: string | number; stderr?: string }) {
        sandbox.runWireSockCommandOutsideMainThread.mockResolvedValueOnce({ ran: true, stdout: null, error: { message: failed("powershell.exe", args), code: 1, ...failure } });
        return plugin.runWindowsCommand("powershell.exe", args, 1_000)
            .then(() => null, (error: unknown) => error as Error & { code?: unknown; stderr?: unknown });
    }

    it.each([
        ["retomada em CLIXML, com progresso e seis avisos antes do motivo", encoded, clixml(`${progress}${waiting.repeat(6)}O serviço WireSock mudou; ative a VPN novamente pelo painel\r\n`), "O serviço WireSock mudou; ative a VPN novamente pelo painel"],
        ["pausa com o motivo em texto simples", pause, "Falha ao solicitar parada do serviço WireSock\r\n", "Falha ao solicitar parada do serviço WireSock"],
        ["registros de erro do próprio PowerShell", encoded, errorRecords, "DIRECT_WORKER_EXITED: worker encerrou sem resultado At line:14 char:28 + ... asExited) { throw 'DIRECT_WORKER_EXITED: worker encerrou sem resultad ... + FullyQualifiedErrorId : DIRECT_WORKER_EXITED: worker encerrou sem resultado"],
        ["informação, verbose e debug antes do motivo", encoded, clixml(`${information}<S S="verbose">detalhe_x000D__x000A_</S><S S="debug">depuração_x000D__x000A_</S>${waiting}Falha ao instalar o serviço WireSock\r\n`), "Falha ao instalar o serviço WireSock"],
    ])("%s: o log leva o motivo e o código de saída, sem o comando", async (_name, args, stderr, reason) => {
        const error = await fail(args(), { stderr });
        expect(error?.message).toBe("Command failed: powershell.exe");
        expect(error?.code).toBe(1);
        const logged = plugin.logError(error);
        expect(logged).toBe(`[powershell.exe exit=1] ${reason}`);
        expect(logged).not.toContain(userName);
        expect(base64Payloads(logged).filter(text => text.includes("Users"))).toEqual([]);
    });

    it("um stderr maior que o corte do log fica com o começo e o fim", async () => {
        const head = "Start-Process : This command cannot be run due to the error: The operation was canceled by the user.";
        const tail = "+ FullyQualifiedErrorId : InvalidOperationException,Microsoft.PowerShell.Commands.StartProcessCommand";
        const error = await fail(encoded(), { stderr: `${head}\r\n${"+ ~~~~~~~~~~~~~~~~\r\n".repeat(60)}${tail}\r\n` });
        const logged = plugin.logError(error);
        expect(logged.length).toBeLessThanOrEqual(500);
        expect(logged.startsWith(`[powershell.exe exit=1] ${head}`)).toBe(true);
        expect(logged.endsWith(tail)).toBe(true);
    });

    it("sem motivo no stderr o erro fica como era, e com ele até um timeout leva o motivo", async () => {
        const timeout = { message: "spawnSync powershell.exe ETIMEDOUT", code: "ETIMEDOUT" };
        const quiet = await fail(encoded(), { ...timeout, stderr: clixml(`${progress}${waiting.repeat(3)}`) });
        expect(quiet?.stderr).toBeUndefined();
        expect(plugin.logError(quiet)).toBe("spawnSync powershell.exe ETIMEDOUT");
        const stuck = await fail(encoded(), { ...timeout, stderr: "Falha ao solicitar parada do serviço WireSock" });
        expect(stuck?.code).toBe("ETIMEDOUT");
        expect(plugin.logError(stuck)).toBe("[powershell.exe ETIMEDOUT] Falha ao solicitar parada do serviço WireSock");
    });

    it("com a worker de verdade, o motivo chega ao log e o comando não", async () => {
        // Script de várias linhas com um caminho da pasta do usuário, como os do WireSock.
        const script = `const perfil = ${JSON.stringify(userProfile)};\nprocess.stderr.write("Falha ao solicitar parada do serviço WireSock\\n");\nprocess.exitCode = 1;`;
        sandbox.runWireSockCommandOutsideMainThread.mockImplementationOnce(runWireSockCommandOutsideMainThread);
        try {
            const error = await plugin.runWindowsCommand(process.execPath, ["-e", script], 10_000)
                .then(() => null, (failure: unknown) => failure as Error & { code?: unknown; stderr?: unknown });
            expect(error?.message).toBe(`Command failed: ${process.execPath}`);
            expect(error?.code).toBe(1);
            const logged = plugin.logError(error);
            expect(logged).toBe(`[${path.win32.basename(process.execPath)} exit=1] Falha ao solicitar parada do serviço WireSock`);
            expect(`${error?.message} ${String(error?.stderr)} ${logged}`).not.toContain(userName);
        } finally {
            disposeWireSockSnapshotWorker();
        }
    });
});

describe("UAC recusado no comando que abre um programa elevado", () => {
    const command = () => plugin.elevatedStartCommand("sc.exe", ["stop", "wiresock-client-service"]);
    // Forma da 2.0.22-beta-2, sem try, para conferir que a função do teste reproduz a recusa contada como sucesso.
    const beta2 = "$p=Start-Process -FilePath 'sc.exe' -ArgumentList @('stop','wiresock-client-service') -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode";

    /**
     * Roda o comando com o Start-Process trocado por uma função avançada do teste, com os mesmos
     * parâmetros: nada é aberto nem elevado. A função escreve no stdout o que recebeu e roda `body`,
     * que devolve o processo ou falha como o cmdlet, com um erro que encerra só a instrução.
     */
    function runWithStartProcess(script: string, body: string) {
        const fixture = `function Start-Process {
  [CmdletBinding()]
  param($FilePath,$ArgumentList,$Verb,$WindowStyle,[switch]$Wait,[switch]$PassThru)
  [Console]::Out.WriteLine("$Verb $FilePath $($ArgumentList -join ' ') wait=$($Wait.IsPresent) passthru=$($PassThru.IsPresent)")
  ${body}
}
${script}`;
        return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(fixture, "utf16le").toString("base64")], {
            encoding: "utf8", windowsHide: true, timeout: 30_000,
        });
    }

    /** Falha como a do Start-Process quando o Windows não abre o programa. */
    const fail = (exception: string) => `$PSCmdlet.ThrowTerminatingError([Management.Automation.ErrorRecord]::new(${exception}, 'InvalidOperationException', [Management.Automation.ErrorCategory]::InvalidOperation, $null))`;
    // Como no Start-Process do Windows PowerShell: a mensagem do Windows para o código, dentro de uma
    // InvalidOperationException sem ele. O começo do texto vem do PowerShell, traduzido.
    const shellError = (code: number) => fail(`[InvalidOperationException]::new('Este comando não pode ser executado devido ao erro: ' + (New-Object ComponentModel.Win32Exception ${code}).Message + '.')`);

    it.runIf(process.platform === "win32").each([
        ["UAC recusado, só com a mensagem do Windows", shellError(1223), 1223],
        ["UAC recusado, com o código e uma mensagem em outro idioma", fail("[Exception]::new('mensagem em outro idioma', [ComponentModel.Win32Exception]::new(1223))"), 1223],
        ["outra falha ao abrir o programa", shellError(2), 1],
        ["programa elevado que sai com 7", "[PSCustomObject]@{ ExitCode = 7 }", 7],
        ["programa elevado que sai com 0", "[PSCustomObject]@{ ExitCode = 0 }", 0],
        ["Start-Process sem processo", "", 1223],
    ] as const)("no PowerShell, %s dá o código de saída certo", (_name, body, status) => {
        const result = runWithStartProcess(command(), body);
        expect(result.error).toBeUndefined();
        expect(result.status, result.stderr).toBe(status);
        expect(result.stdout).toContain("RunAs sc.exe stop wiresock-client-service wait=True passthru=True");
        // Só o trecho ASCII: o stderr sai na página de código do console.
        if (status === 1) expect(result.stderr).toContain("executado devido ao erro");
    });

    it.runIf(process.platform === "win32")("no PowerShell, a função do teste reproduz a recusa que a 2.0.22-beta-2 contava como sucesso", () => {
        const result = runWithStartProcess(beta2, shellError(1223));
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
    });
});
