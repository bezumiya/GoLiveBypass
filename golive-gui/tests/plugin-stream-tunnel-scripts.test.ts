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
// O script da pausa também aceita o perfil que o serviço do AST usa, e sem ele nem é montado aqui.
const sandbox = { path, VPN_SERVICE_NAMES: names, streamTunnelServiceConfigPath: () => "C:\\ProgramData\\GoLiveBypass\\wiresock-discord.conf" } as {
    path: typeof path;
    VPN_SERVICE_NAMES: string[];
    streamTunnelServiceConfigPath: () => string;
    wireSockSnapshotScript: (names: string[]) => string;
    pauseServiceScript: (config: string, names: string[]) => string;
    resumeServiceScript: (exe: string, config: string) => string;
};
vm.runInNewContext(ts.transpileModule(functions.map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, sandbox);

interface Fixture { foreign?: boolean; linger?: boolean; running?: boolean; wmiFails?: boolean; denied?: boolean; stuck?: boolean }

/**
 * Serviço, processos e comandos do Windows trocados por funções: nada é consultado nem alterado. Com
 * `wmiFails`, só a consulta dos serviços com OR, a da leitura do estado, falha. Com `denied`, o
 * sc.exe stop sai com 5, de acesso negado, e com `stuck`, a espera pelo serviço parado se esgota.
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
  $controller | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value {param($state,$timeout);if($${options.stuck ? "true" : "false"}){throw 'fixture: espera esgotada'};$this.Status=$state} -PassThru
}
function sc.exe {
  param($action,$Name)
  if($${options.foreign ? "true" : "false"}){throw 'STOP_MUST_NOT_RUN'}
  if($${options.denied ? "true" : "false"}){$global:LASTEXITCODE=5;return}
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

    it.runIf(process.platform === "win32")("recusa outro perfil antes de solicitar a parada e sai com 2", () => {
        // O sc.exe do fixture lança STOP_MUST_NOT_RUN: o motivo no stderr mostra que ele não rodou.
        const result = runAlone(sandbox.pauseServiceScript(config, [names[0]]), { foreign: true });
        expect(result.error).toBeUndefined();
        expect(result.status, result.stderr).toBe(2);
        expect(result.stderr).toContain("perfil do plugin");
        expect(result.stdout).toBe("");
    });

    it("pausa sai com 2 quando nenhuma parada foi pedida e com 1 quando a pedida não se confirmou", () => {
        const script = sandbox.pauseServiceScript(config, [names[0]]);
        // A marca começa desligada, antes do try, e só liga logo antes da espera, fora do bloco do
        // StopPending: depois da checagem do perfil e do sc.exe stop aceito, ou com a parada já em curso.
        expect(script.startsWith("$ErrorActionPreference='Stop'\n$requested=$false\ntry {")).toBe(true);
        expect(script.split("$requested=$true")).toHaveLength(2);
        const profileRefused = script.indexOf("throw 'O serviço WireSock não usa o perfil do plugin'");
        const stopRefused = script.indexOf("throw 'Falha ao solicitar parada do serviço WireSock'");
        const requested = script.indexOf("      }\n      $requested=$true\n      $controller.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(20))");
        expect(profileRefused).toBeGreaterThan(-1);
        expect(stopRefused).toBeGreaterThan(profileRefused);
        expect(requested).toBeGreaterThan(stopRefused);
        expect(script.endsWith("} catch { [Console]::Error.WriteLine($_.Exception.Message); if($requested){ exit 1 }; exit 2 }")).toBe(true);
    });

    it.runIf(process.platform === "win32")("pausa com o sc.exe stop negado sai com 2, e a parada pedida que não se confirma sai com 1", () => {
        const denied = runAlone(sandbox.pauseServiceScript(config, [names[0]]), { denied: true });
        expect(denied.error).toBeUndefined();
        expect(denied.status, denied.stderr).toBe(2);
        expect(denied.stderr).toContain("Falha ao solicitar parada");
        const stuck = runAlone(sandbox.pauseServiceScript(config, [names[0]]), { stuck: true });
        expect(stuck.error).toBeUndefined();
        expect(stuck.status, stuck.stderr).toBe(1);
        expect(stuck.stderr).toContain("fixture: espera esgotada");
        expect(stuck.stdout).toBe("");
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
