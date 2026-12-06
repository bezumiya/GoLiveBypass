import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { WIRESOCK_FOLDER_WRITE_RIGHTS, WIRESOCK_SLOT_EXIT } from "../../goLiveBypass/vpn-windows";

const names = ["wiresock-client-service", "wiresock-pro-client-service"];
const config = "C:\\fixture user\\wiresock-discord.conf";
// O perfil do plugin, que a conferência de outro WireSock aceita junto com o do serviço.
const pluginConfig = "C:\\fixture user\\plugin-vpn\\wiresock-discord.conf";
const executable = "C:\\fixture\\wiresock-client.exe";
const source = ts.createSourceFile("vpn-windows.ts", fs.readFileSync(path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts"), "utf8"), ts.ScriptTarget.Latest, true);
const functions = source.statements.filter(node => ts.isFunctionDeclaration(node)
    && ["quotePowerShell", "wireSockSnapshotScript", "pauseServiceScript", "otherWireSockGuard", "serviceFolderScript", "serviceScript", "pluginServiceCommand", "resumeServiceScript"].includes(node.name?.text ?? ""));
// O script da pausa também aceita o perfil que o serviço do AST usa, e sem ele nem é montado aqui.
const sandbox = {
    path, VPN_SERVICE_NAMES: names, WIRESOCK_FOLDER_WRITE_RIGHTS, WIRESOCK_SLOT_EXIT,
    streamTunnelServiceConfigPath: () => "C:\\ProgramData\\GoLiveBypass\\wiresock-discord.conf",
} as {
    path: typeof path;
    VPN_SERVICE_NAMES: string[];
    streamTunnelServiceConfigPath: () => string;
    wireSockSnapshotScript: (names: string[]) => string;
    pauseServiceScript: (config: string, names: string[]) => string;
    otherWireSockGuard: (allowed: string[], elevated: boolean) => { define: string; before: string; after: string };
    serviceFolderScript: () => string;
    serviceScript: (exe: string, config: string, source: string, sha256: string) => string;
    resumeServiceScript: (exe: string, config: string, pluginConfig: string) => string;
};
vm.runInNewContext(ts.transpileModule(functions.map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, sandbox);

interface Fixture {
    foreign?: boolean; linger?: boolean; running?: boolean; wmiFails?: boolean; denied?: boolean; stuck?: boolean;
    other?: "Running" | "StartPending"; stranger?: "perfil" | "oculto"; late?: boolean; hidden?: boolean; guardFails?: "antes" | "depois";
    profile?: string; strangerConfig?: string;
}

/**
 * Serviço, processos e comandos do Windows trocados por funções: nada é consultado nem alterado. Com
 * `wmiFails`, só a consulta dos serviços com OR, a da leitura do estado, falha. Com `denied`, o
 * sc.exe stop sai com 5, de acesso negado, e com `stuck`, a espera pelo serviço parado se esgota.
 * Outro WireSock: `other` é o estado do serviço Pro, e `stranger`, um wiresock-client.exe com outro
 * perfil ou sem a linha de comando, como o Windows mostra um processo do SYSTEM a quem não é admin.
 * Com `late`, eles só aparecem depois do Start-Service. Com `hidden`, o processo do serviço do plugin
 * vem sem a linha de comando. `guardFails` faz a consulta do serviço Pro falhar antes do início ou
 * só depois dele. `profile` troca o perfil do serviço do plugin, e `strangerConfig`, o do processo alheio.
 */
function fixture(options: Fixture): string {
    const command = `"${executable}" service -config "${options.profile ?? config}${options.foreign ? ".bak" : ""}" -log-level info -network-lock disabled`;
    const stranger = `"C:\\other\\wiresock-client.exe" run -config "${options.strangerConfig ?? String.raw`C:\other\tunnel.conf`}"`;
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
  $up=$${options.late ? "false" : "true"} -or $script:starts -gt 0
  if($ClassName -eq 'Win32_Service'){
    if($Filter -eq "Name='wiresock-pro-client-service'" -and ('${options.guardFails ?? ""}' -eq 'antes' -or ('${options.guardFails ?? ""}' -eq 'depois' -and $script:starts -gt 0))){ throw 'fixture: conferencia falhou' }
    if($Filter -like "*'wiresock-client-service'*"){
      [PSCustomObject]@{Name='wiresock-client-service';State=$(if($script:running){'Running'}else{'Stopped'});PathName=$script:command;ProcessId=$(if($script:running){4242}else{0})}
    }
    if('${options.other ?? ""}' -and $up -and $Filter -like "*'wiresock-pro-client-service'*"){
      [PSCustomObject]@{Name='wiresock-pro-client-service';State='${options.other ?? ""}';PathName='${stranger}';ProcessId=5151}
    }
  } else {
    if($script:running -or $${options.linger ? "true" : "false"}){
      [PSCustomObject]@{ProcessId=4242;CommandLine=$(if($${options.hidden ? "true" : "false"}){$null}else{$script:command})}
    }
    if('${options.stranger ?? ""}' -and $up){
      [PSCustomObject]@{ProcessId=5151;CommandLine=$(if('${options.stranger ?? ""}' -eq 'oculto'){$null}else{'${stranger}'})}
    }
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
  [Console]::Error.WriteLine('fixture: sc.exe stop')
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
 * dentro de & { } e escreve um JSON depois, então não vê esse código. Os inícios e as paradas do
 * serviço são contados pelo stderr.
 */
function runAlone(script: string, options: Fixture = {}) {
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(`${fixture(options)}\n${script}`, "utf16le").toString("base64")], {
        encoding: "utf8", windowsHide: true, timeout: 10_000,
    });
    const stderr = String(result.stderr ?? "");
    return {
        error: result.error, status: result.status, stdout: String(result.stdout ?? "").trim(), stderr,
        starts: stderr.split("fixture: Start-Service").length - 1, stops: stderr.split("fixture: sc.exe stop").length - 1,
    };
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
        const result = run(sandbox.resumeServiceScript(executable, config, pluginConfig), { running: false });
        expect(result.starts).toBe(1);
        expect(result.stops).toBe(0);
        expect(JSON.parse(result.snapshot).services[0].state).toBe("Running");
    });

    it("lê o estado depois do catch da retomada, num try que não sai com erro", () => {
        const script = sandbox.resumeServiceScript(executable, config, pluginConfig);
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
        const script = sandbox.resumeServiceScript(executable, config, pluginConfig);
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
        const result = runAlone(sandbox.resumeServiceScript(executable, config, pluginConfig), { running: false, foreign: true });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(1);
        expect(result.starts).toBe(0);
        expect(result.stdout).toBe("");
    });

    // A inspeção que decide iniciar o serviço do plugin pode ter segundos, e o UAC da publicação, bem
    // mais. Os dois scripts conferem outro WireSock logo antes do início e logo depois dele.
    it("confere outro WireSock logo antes e logo depois do início, na retomada e na publicação", () => {
        // Na publicação, as funções da pasta e do perfil do serviço também vêm antes do try.
        const scripts = [
            ["retomada", sandbox.resumeServiceScript(executable, config, pluginConfig), sandbox.otherWireSockGuard([config, pluginConfig], false), ""],
            ["publicação", sandbox.serviceScript(executable, config, pluginConfig, "0".repeat(64)), sandbox.otherWireSockGuard([config, pluginConfig], true), `${sandbox.serviceFolderScript()}\n`],
        ] as const;
        for (const [name, script, guard, functions] of scripts) {
            // A função vem antes do try, e as duas conferências ficam no try, em volta do único início.
            expect(script.startsWith(`$ErrorActionPreference='Stop'\n${guard.define}\n${functions}try {`), name).toBe(true);
            expect(script.split("Start-Service"), name).toHaveLength(2);
            expect(script, name).toContain(`  ${guard.before}\n  Start-Service -Name $name\n  (Get-Service -Name $name).WaitForStatus('Running',[TimeSpan]::FromSeconds(20))\n  ${guard.after}\n} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`);
        }
    });

    it("conferência sai com códigos próprios e só para de novo o serviço do plugin com o comando dele", () => {
        // Os códigos não repetem os que os scripts já usam: 1 da falha e 2 da pausa que nem pediu a parada.
        expect(WIRESOCK_SLOT_EXIT).toEqual({ refused: 3, stopped: 4, residual: 5 });
        // Na retomada, sem elevação, a parada de volta é o sc.exe stop, como na pausa, que funciona com a
        // permissão do AST. No script elevado, é o Stop-Service, como no resto dele.
        const resume = sandbox.otherWireSockGuard([config, pluginConfig], false);
        const elevated = sandbox.otherWireSockGuard([config, pluginConfig], true);
        expect(resume.after).not.toContain("Stop-Service");
        for (const [guard, command] of [[resume, "& sc.exe stop $name | Out-Null"], [elevated, "Stop-Service -Name $name -Force"]] as const) {
            expect(guard.before).toMatch(/^if\(Test-OtherWireSock\)\{ .+; exit 3 \}$/);
            // Depois do início, a conferência que falha só vai ao stderr: a retomada que funcionou não vira falha.
            expect(guard.after.startsWith("$conflict=$false\n  try { $conflict=Test-OtherWireSock } catch { [Console]::Error.WriteLine($_.Exception.Message) }\n  if($conflict){")).toBe(true);
            const pathCheck = guard.after.indexOf("if(-not $started -or $started.PathName -cne $expected){ throw");
            const stop = guard.after.indexOf(command);
            expect(pathCheck, command).toBeGreaterThan(-1);
            expect(stop, command).toBeGreaterThan(pathCheck);
            expect(guard.after.indexOf("(Get-Service -Name $name).WaitForStatus('Stopped'", stop), command).toBeGreaterThan(stop);
            expect(guard.after.indexOf("exit 5 }"), command).toBeGreaterThan(stop);
            expect(guard.after.indexOf("exit 4"), command).toBeGreaterThan(guard.after.indexOf("exit 5 }"));
            expect(guard.define, command).toBe(resume.define);
        }
        const { define } = resume;
        // Outro serviço é só o Pro, fora de Stopped. Um processo só é do plugin com um dos dois perfis
        // dele ou, sem a linha de comando, com o PID do serviço do plugin.
        expect(define).toContain("foreach($other in @('wiresock-pro-client-service')){");
        expect(define).toContain("if($found.Count -gt 0 -and $found[0].State -ne 'Stopped'){ return $true }");
        expect(define).toContain(`$allowed=@('${config}','${pluginConfig}')`);
        expect(define).toContain("if($ownPid -gt 0 -and [int]$client.ProcessId -eq $ownPid){ continue }\n      return $true");
    });

    // Como no inspectWireSock, o perfil de cada processo é comparado como texto, sem resolver o caminho:
    // sem as aspas, com as barras normalizadas e com o -notcontains, que não diferencia maiúsculas.
    it("compara o perfil dos processos como texto, como a leitura do plugin", () => {
        const { define } = sandbox.otherWireSockGuard([config, pluginConfig], true);
        expect(define).toContain(String.raw`$normalized=($actual.Trim().Trim('"') -replace '[\\/]+','\')`);
        expect(define).toContain("if($allowed -notcontains $normalized){ return $true }");
        expect(define).not.toMatch(/GetFullPath|Resolve-Path|Convert-Path|Test-Path|Get-Item/i);
    });

    it.runIf(process.platform === "win32")("retomada com outro WireSock ativo não inicia o serviço do plugin e sai com 3", () => {
        const script = sandbox.resumeServiceScript(executable, config, pluginConfig);
        const cases: Array<[string, Fixture]> = [
            ["serviço Pro em execução", { other: "Running" }],
            ["serviço Pro iniciando", { other: "StartPending" }],
            ["wiresock-client.exe com outro perfil", { stranger: "perfil" }],
        ];
        for (const [name, options] of cases) {
            const result = runAlone(script, { running: false, ...options });
            expect(result.error, name).toBeUndefined();
            expect(result.status, `${name}: ${result.stderr}`).toBe(3);
            expect(result.starts, name).toBe(0);
            expect(result.stdout, name).toBe("");
            expect(result.stderr, name).toContain("Outro WireSock");
        }
        // A conferência que falha antes do início também não deixa iniciar.
        const unread = runAlone(script, { running: false, guardFails: "antes" });
        expect(unread.status, unread.stderr).toBe(1);
        expect(unread.starts).toBe(0);
        expect(unread.stderr).toContain("fixture: conferencia falhou");
    }, 120_000);

    it.runIf(process.platform === "win32")("processo sem a linha de comando só conta como do plugin com o PID do serviço dele", () => {
        const script = sandbox.resumeServiceScript(executable, config, pluginConfig);
        const stranger = runAlone(script, { running: false, stranger: "oculto" });
        expect(stranger.status, stranger.stderr).toBe(3);
        expect(stranger.starts).toBe(0);
        const own = runAlone(script, { running: false, hidden: true });
        expect(own.status, own.stderr).toBe(0);
        expect([own.starts, own.stops]).toEqual([1, 0]);
        expect(JSON.parse(own.stdout).services[0].state).toBe("Running");
    }, 120_000);

    it.runIf(process.platform === "win32")("perfil do plugin com nome curto ou escrito de outro jeito continua do plugin, e um caminho que só bate resolvido conta como outro WireSock", () => {
        // C:\PROGRA~1 existe no Windows com nomes curtos: resolvido, o caminho viraria C:\Program Files.
        const short = String.raw`C:\PROGRA~1\fixture\wiresock-discord.conf`;
        const own = runAlone(sandbox.resumeServiceScript(executable, short, pluginConfig), { running: false, profile: short });
        expect(own.error).toBeUndefined();
        expect(own.status, own.stderr).toBe(0);
        expect([own.starts, own.stops]).toEqual([1, 0]);
        const script = sandbox.resumeServiceScript(executable, config, pluginConfig);
        const written = runAlone(script, { running: false, stranger: "perfil", strangerConfig: "C:/FIXTURE USER//plugin-vpn/WIRESOCK-DISCORD.conf" });
        expect(written.status, written.stderr).toBe(0);
        expect([written.starts, written.stops]).toEqual([1, 0]);
        const resolved = runAlone(script, { running: false, stranger: "perfil", strangerConfig: String.raw`C:\fixture user\outro\..\plugin-vpn\wiresock-discord.conf` });
        expect(resolved.status, resolved.stderr).toBe(3);
        expect(resolved.starts).toBe(0);
    }, 120_000);

    it.runIf(process.platform === "win32")("retomada que vê outro WireSock subir durante o início para o serviço do plugin e sai com 4, ou com 5 se não consegue", () => {
        const script = sandbox.resumeServiceScript(executable, config, pluginConfig);
        const cases: Array<[string, Fixture]> = [["serviço Pro", { other: "Running" }], ["processo alheio", { stranger: "perfil" }]];
        for (const [name, options] of cases) {
            const result = runAlone(script, { running: false, late: true, ...options });
            expect(result.error, name).toBeUndefined();
            expect(result.status, `${name}: ${result.stderr}`).toBe(4);
            expect([result.starts, result.stops], name).toEqual([1, 1]);
            expect(result.stdout, name).toBe("");
            expect(result.stderr, name).toContain("Outro WireSock subiu");
        }
        const residual = runAlone(script, { running: false, late: true, stranger: "perfil", denied: true });
        expect(residual.status, residual.stderr).toBe(5);
        expect([residual.starts, residual.stops]).toEqual([1, 0]);
        expect(residual.stderr).toContain("Falha ao solicitar parada");
    }, 120_000);

    it.runIf(process.platform === "win32")("conferência que falha depois do início só vai ao stderr, e a retomada sai com 0 e com a leitura", () => {
        const result = runAlone(sandbox.resumeServiceScript(executable, config, pluginConfig), { running: false, guardFails: "depois" });
        expect(result.error).toBeUndefined();
        expect(result.status, result.stderr).toBe(0);
        expect([result.starts, result.stops]).toEqual([1, 0]);
        expect(result.stderr).toContain("fixture: conferencia falhou");
        expect(JSON.parse(result.stdout).services[0].state).toBe("Running");
    });
});
