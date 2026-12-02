import { execFileSync } from "node:child_process";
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
const sandbox = { path, VPN_SERVICE_NAMES: names } as { path: typeof path; VPN_SERVICE_NAMES: string[]; pauseServiceScript: (config: string, names: string[]) => string; resumeServiceScript: (exe: string, config: string) => string };
vm.runInNewContext(ts.transpileModule(functions.map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, sandbox);

function run(script: string, options: { foreign?: boolean; linger?: boolean; running?: boolean } = {}) {
    const command = `"${executable}" service -config "${config}${options.foreign ? ".bak" : ""}" -log-level info -network-lock disabled`;
    const fixture = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
$script:running=$${options.running === false ? "false" : "true"}
$script:stops=0
$script:starts=0
$script:command='${command}'
function Get-CimInstance {
  param($ClassName,$Filter,$ErrorAction)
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
function Start-Service {param($Name);$script:starts++;$script:running=$true}
$snapshot=& {
${script}
}
[PSCustomObject]@{stops=$script:stops;starts=$script:starts;snapshot=[string]$snapshot} | ConvertTo-Json -Compress
`;
    return JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", fixture], {
        encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 10_000,
    }));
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
    });
});
