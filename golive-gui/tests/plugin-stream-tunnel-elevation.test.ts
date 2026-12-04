import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { safeDiagnosticDetail } from "../../goLiveBypass/vpn-types";
import { describeWireSockInstallerExit, WIRESOCK_FOLDER_WRITE_RIGHTS, wireSockInstallerArguments, wireSockNetworkRestoreScript } from "../../goLiveBypass/vpn-windows";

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
    elevatedPowerShellArgs(script: string): string[];
    logError(error: unknown): string;
    runWindowsCommand(file: string, args: string[], timeoutMs: number): Promise<string>;
    runElevatedInstaller(installer: string, mode: "install" | "uninstall" | "repair"): Promise<void>;
}

// As funções não são exportadas: o teste as compila a partir da fonte, como os outros testes do AST.
const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const names = ["quotePowerShell", "serviceScript", "elevatedPowerShellArgs", "withoutCommandEcho", "logError", "runWindowsCommand", "runElevatedInstaller"];
const javascript = ts.transpileModule(source.statements
    .filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
    .map(node => node.getText(source))
    .join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const sandbox = {
    Buffer,
    safeDiagnosticDetail,
    wireSockInstallerArguments,
    WIRESOCK_FOLDER_WRITE_RIGHTS,
    WIRESOCK_INSTALLER_TIMEOUT_MS: 5 * 60_000,
    runWireSockCommandOutsideMainThread: vi.fn(),
    execFile: vi.fn(),
    execFileSync: vi.fn(),
    plugin: null as unknown as PluginFunctions,
};
vm.runInNewContext(`${javascript}
plugin = { quotePowerShell, serviceScript, elevatedPowerShellArgs, logError, runWindowsCommand, runElevatedInstaller };`, sandbox);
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
