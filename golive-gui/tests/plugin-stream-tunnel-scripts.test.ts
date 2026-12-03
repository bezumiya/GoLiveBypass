import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const names = ["wiresock-client-service", "wiresock-pro-client-service"];
const config = "C:\\fixture user\\wiresock-discord.conf";
const executable = "C:\\fixture\\wiresock-client.exe";
const source = ts.createSourceFile("vpn-windows.ts", fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts"), "utf8"), ts.ScriptTarget.Latest, true);
const functions = source.statements.filter(node => ts.isFunctionDeclaration(node)
    && ["quotePowerShell", "wireSockSnapshotScript", "pauseServiceScript", "resumeServiceScript"].includes(node.name?.text ?? ""));
const sandbox = { path, VPN_SERVICE_NAMES: names } as {
    path: typeof path;
    VPN_SERVICE_NAMES: string[];
    wireSockSnapshotScript: (names: string[]) => string;
    pauseServiceScript: (config: string, names: string[]) => string;
    resumeServiceScript: (exe: string, config: string) => string;
};
vm.runInNewContext(ts.transpileModule(functions.map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, sandbox);

interface Fixture { foreign?: boolean; linger?: boolean; running?: boolean; wmiFails?: boolean }

/**
 * Serviço, processos e comandos do Windows trocados por funções: nada é consultado nem alterado. Com
 * `wmiFails`, só a consulta dos serviços com OR, a da leitura do estado, falha.
 */
function fixture(options: Fixture): string {
    const command = `"${executable}" service -config "${config}${options.foreign ? ".bak" : ""}" -log-level info -network-lock disabled`;
    return `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
$script:running=$${options.running === false ? "false" : "true"}
$script:stops=0
$script:starts=0
$script:command='${command}'
function Get-CimInstance {
  param($ClassName,$Filter,$ErrorAction)
  if($${options.wmiFails ? "true" : "false"} -and $Filter -like '* OR *'){ throw 'fixture: WMI falhou' }
  if($ClassName -eq 'Win32_Service'){
    [PSCustomObject]@{Name='wiresock-client-service';State=$(if($script:running){'Running'}else{'Stopped'});PathName=$script:command;ProcessId=$(if($script:running){4242}else{0})}
  } elseif($script:running -or $${options.linger ? "true" : "false"}) {
    [PSCustomObject]@{ProcessId=4242;CommandLine=$script:command}
  }
}
function Get-Service {
  param($Name)
  $controller=[PSCustomObject]@{Status=$(if($script:running){'Running'}else{'Stopped'})}
  $controller | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value {param($state,$timeout);$this.Status=$state} -PassThru
}
function sc.exe {
  param($action,$Name)
  if($${options.foreign ? "true" : "false"}){throw 'STOP_MUST_NOT_RUN'}
  $script:stops++
  $script:running=$false
  $global:LASTEXITCODE=0
}
function Start-Service {param($Name);$script:starts++;$script:running=$true;[Console]::Error.WriteLine('fixture: Start-Service')}
`;
}

function run(script: string, options: Fixture = {}) {
    const command = `${fixture(options)}
$snapshot=& {
${script}
}
[PSCustomObject]@{stops=$script:stops;starts=$script:starts;snapshot=[string]$snapshot} | ConvertTo-Json -Compress
`;
    return JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
        encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 10_000,
    }));
}

/**
 * Roda o script sozinho, como o plugin o manda, e devolve o código de saída dele. O run() o põe
 * dentro de & { } e escreve um JSON depois, então não vê esse código. Os inícios do serviço são
 * contados pelo stderr.
 */
function runAlone(script: string, options: Fixture = {}) {
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(`${fixture(options)}\n${script}`, "utf16le").toString("base64")], {
        encoding: "utf8", windowsHide: true, timeout: 10_000,
    });
    const stderr = String(result.stderr ?? "");
    return { error: result.error, status: result.status, stdout: String(result.stdout ?? "").trim(), stderr, starts: stderr.split("fixture: Start-Service").length - 1 };
}

describe("scripts de troca do AST no PowerShell com serviços simulados", () => {
    it.runIf(process.platform === "win32")("pausa e confirma os serviços e processos na mesma execução", () => {
        const result = run(sandbox.pauseServiceScript(config, [names[0]]));
        const snapshot = JSON.parse(result.snapshot);
        expect(result.stops).toBe(1);
        expect(snapshot.services[0].state).toBe("Stopped");
        expect(snapshot.services[1].state).toBe("Missing");
        expect(snapshot.processes).toEqual([]);
    });

    it.runIf(process.platform === "win32")("não confunde um processo residual com uma parada concluída", () => {
        const result = run(sandbox.pauseServiceScript(config, [names[0]]), { linger: true });
        const snapshot = JSON.parse(result.snapshot);
        expect(snapshot.services[0].state).toBe("Stopped");
        expect(snapshot.processes).toHaveLength(1);
    });

    it.runIf(process.platform === "win32")("recusa outro perfil antes de solicitar a parada", () => {
        expect(() => run(sandbox.pauseServiceScript(config, [names[0]]), { foreign: true })).toThrow(/perfil do plugin/);
    });

    it.runIf(process.platform === "win32")("retoma o serviço com comando exato e perfil com espaços", () => {
        const result = run(sandbox.resumeServiceScript(executable, config), { running: false });
        expect(result.starts).toBe(1);
        expect(result.stops).toBe(0);
        expect(JSON.parse(result.snapshot).services[0].state).toBe("Running");
    });

    it("lê o estado depois do catch da retomada, num try que não sai com erro", () => {
        const script = sandbox.resumeServiceScript(executable, config);
        const resumeCatch = "} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }";
        const readCatch = "} catch { [Console]::Error.WriteLine($_.Exception.Message) }";
        expect(script.indexOf("Start-Service -Name $name")).toBeLessThan(script.indexOf(resumeCatch));
        // A leitura fica num try só dela, depois do catch da retomada, e uma falha dela não muda o
        // código de saída do script: a retomada que funcionou não vira falha.
        expect(script).toContain(`${resumeCatch}\ntry {\n  ${sandbox.wireSockSnapshotScript(names)}\n${readCatch}`);
        expect(script.endsWith(readCatch)).toBe(true);
        expect(script.slice(script.indexOf(resumeCatch) + resumeCatch.length)).not.toMatch(/\bexit\b/);
    });

    it.runIf(process.platform === "win32")("retomada sai com 0 e com a leitura, e sem ela quando o WMI falha depois do Start-Service", () => {
        const script = sandbox.resumeServiceScript(executable, config);
        const read = runAlone(script, { running: false });
        expect(read.error).toBeUndefined();
        expect(read.status, read.stderr).toBe(0);
        expect(read.starts).toBe(1);
        expect(JSON.parse(read.stdout).services[0].state).toBe("Running");
        const unread = runAlone(script, { running: false, wmiFails: true });
        expect(unread.status, unread.stderr).toBe(0);
        expect(unread.starts).toBe(1);
        expect(unread.stdout).toBe("");
        expect(unread.stderr).toContain("fixture: WMI falhou");
    });

    it.runIf(process.platform === "win32")("retomada recusada sai com 1, sem iniciar o serviço nem ler o estado", () => {
        const result = runAlone(sandbox.resumeServiceScript(executable, config), { running: false, foreign: true });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(1);
        expect(result.starts).toBe(0);
        expect(result.stdout).toBe("");
    });
});
