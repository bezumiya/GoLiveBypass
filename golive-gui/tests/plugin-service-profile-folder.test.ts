import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { VPN_SERVICE_NAMES } from "../../goLiveBypass/vpn-types";
import { SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, streamTunnelServiceConfigPath, WIRESOCK_FOLDER_WRITE_RIGHTS, WIRESOCK_SLOT_EXIT } from "../../goLiveBypass/vpn-windows";

// As funções não são exportadas: o teste as compila a partir da fonte, como os outros testes do AST.
const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const names = ["quotePowerShell", "otherWireSockGuard", "serviceFolderScript", "serviceScript", "serviceProfileRemovalFunction", "serviceProfileRemovalScript"];
const javascript = ts.transpileModule(source.statements
    .filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
    .map(node => node.getText(source))
    .join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const sandbox = {
    path,
    VPN_SERVICE_NAMES,
    WIRESOCK_FOLDER_WRITE_RIGHTS,
    WIRESOCK_SLOT_EXIT,
    SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT,
    plugin: null as unknown as {
        serviceFolderScript(): string;
        serviceScript(executable: string, configPath: string, sourcePath: string, sha256: string): string;
        serviceProfileRemovalFunction(): string;
        serviceProfileRemovalScript(configPath: string): string;
    },
};
vm.runInNewContext(`${javascript}
plugin = { serviceFolderScript, serviceScript, serviceProfileRemovalFunction, serviceProfileRemovalScript };`, sandbox);
const { plugin } = sandbox;

const executable = String.raw`C:\Program Files\WireSock Secure Connect\sdk\wiresock-client.exe`;
const serviceConfig = streamTunnelServiceConfigPath({ ProgramData: "C:\\ProgramData" });
const pluginProfile = String.raw`C:\fixture\plugin-vpn\wiresock-discord.conf`;
const digest = "0123456789abcdef".repeat(4);
const publication = plugin.serviceScript(executable, serviceConfig, pluginProfile, digest);
const removal = plugin.serviceProfileRemovalScript(serviceConfig);
const rootCheck = [
    "$dir=Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'GoLiveBypass'",
    "if(-not [string]::Equals($target,(Join-Path $dir 'wiresock-discord.conf'),[StringComparison]::Ordinal)){ throw 'O perfil do serviço precisa ficar no ProgramData do sistema' }",
];
const outsideRoot = "O perfil do serviço precisa ficar no ProgramData do sistema";

/** As posições de cada trecho no script, que precisam vir nessa ordem e existir. */
function order(script: string, parts: string[]): number[] {
    const positions = parts.map(part => script.indexOf(part));
    positions.forEach((position, index) => expect(position, parts[index]).toBeGreaterThan(-1));
    return positions;
}

describe("pasta e perfil do serviço do AST no ProgramData", () => {
    it("o perfil do serviço fica na pasta que os scripts conferem, no ProgramData do sistema", () => {
        expect(serviceConfig).toBe(String.raw`C:\ProgramData\GoLiveBypass\wiresock-discord.conf`);
        for (const [name, script] of [["publicação", publication], ["logout", removal]] as const) {
            const lines = script.split("\n").map(line => line.trim());
            for (const line of rootCheck) expect(lines, name).toContain(line);
            // Os dois scripts pedem a pasta ao Windows e comparam o caminho caractere por caractere.
            expect(script, name).not.toMatch(/\$env:/i);
            expect(script, name).not.toMatch(/\$target\s+-[ic]?(?:eq|ne)\b/i);
        }
    });

    it("a publicação confere o perfil antes de mexer na pasta e só reativa o serviço depois de gravar o perfil", () => {
        const positions = order(publication, [
            "if(-not (Test-Path -LiteralPath $source -PathType Leaf))",
            rootCheck[1],
            "$data=[IO.File]::ReadAllBytes($source)",
            "if(([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)) -replace '-') -ine $sha){ throw 'O perfil do serviço mudou durante a preparação' }",
            "Disable-ServiceProfileService $target",
            "Initialize-ServiceFolder $dir $admins @('S-1-5-18','S-1-5-32-544')",
            "Stop-Service -Name $name -Force",
            "Write-ServiceProfile $target $data $admins",
            "install -start-type 3",
            "$change=Invoke-CimMethod -InputObject $info -MethodName Change -Arguments @{PathName=$expected;StartMode='Manual'}",
            "Start-Service -Name $name",
        ]);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        // O perfil é sempre um arquivo novo, gravado pela Write-ServiceProfile.
        expect(publication).not.toMatch(/Copy-Item|Set-Acl|New-Item|Get-FileHash|Remove-Item/);
        // O serviço só volta ao início manual no Change, depois do perfil gravado.
        expect(publication.match(/StartupType|StartMode/g)).toEqual(["StartupType", "StartMode"]);
    });

    // Os dois scripts desativam o serviço pela mesma função, que só o desativa quando ele lê a cópia.
    it("a publicação e o logout só desativam o serviço que lê a cópia", () => {
        const folder = plugin.serviceFolderScript();
        expect(folder).toContain("if($info -and ([string]$info.PathName).IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0){ Set-Service -Name $info.Name -StartupType Disabled }");
        for (const [name, script] of [["publicação", publication], ["logout", removal]] as const) {
            expect(script, name).toContain(folder);
            expect(script.match(/Set-Service/g), name).toHaveLength(1);
        }
    });

    it("o logout confere o caminho e, com elevação, desativa o serviço antes da remoção", () => {
        const body = removal.slice(removal.indexOf("\ntry {"));
        const elevated = "$elevated=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)";
        const disable = "if($elevated){ Disable-ServiceProfileService $target }";
        const call = "exit (Remove-ServiceProfile $dir @('S-1-5-18','S-1-5-32-544') $elevated)";
        const positions = order(body, [...rootCheck, elevated, disable, call]);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        const lines = body.split("\n").map(line => line.trim());
        for (const line of [elevated, disable, call]) expect(lines).toContain(line);
        expect(removal).toContain(plugin.serviceProfileRemovalFunction());
        // O corpo do script não cria, não renomeia nem apaga nada: isso fica com a Remove-ServiceProfile.
        expect(body).not.toMatch(/Initialize-ServiceFolder|Write-ServiceProfile|Move\(|Delete\(/);
        // O código que leva ao UAC não é o da falha nem o da cópia que não existe.
        expect([0, 1]).not.toContain(SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT);
    });

    it("a remoção só apaga o perfil, com elevação e com a pasta no estado da publicação", () => {
        const removalFunction = plugin.serviceProfileRemovalFunction();
        const positions = order(removalFunction, [
            "if(-not [IO.File]::Exists($file)){ return 0 }",
            `if(-not $elevated){ return ${SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT} }`,
            "if(-not (Test-ServiceFolder $dir $owners $true)){ throw",
            "[IO.File]::Delete($file)",
        ]);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        expect(removalFunction).not.toMatch(/Initialize-ServiceFolder|Write-ServiceProfile|Move\(/);
        expect(removalFunction.split("Delete(")).toHaveLength(2);
    });

    // Os testes abaixo, que executam essas funções numa pasta temporária, só rodam no Windows e à mão.
    // O texto das funções do PowerShell fica fixo aqui, e uma mudança nele pede rodar esses testes.
    it("as funções da pasta e da remoção são as que os testes no Windows executam", () => {
        expect(plugin.serviceFolderScript().split("\n")).toEqual([
            "function Test-ServiceItem($item,[string[]]$owners,[bool]$protected){",
            "  if(-not $item.Exists -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)){ return $false }",
            "  try { $acl=$item.GetAccessControl() } catch { return $false }",
            "  return ((-not $protected -or $acl.AreAccessRulesProtected) -and ($owners -contains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value))",
            "}",
            "function Test-ServiceFolder([string]$dir,[string[]]$owners,[bool]$required){",
            "  if(-not (Test-ServiceItem ([IO.DirectoryInfo]::new($dir)) $owners $true)){ return $false }",
            "  $file=Join-Path $dir 'wiresock-discord.conf'",
            "  if([IO.Directory]::Exists($file)){ return $false }",
            "  $item=[IO.FileInfo]::new($file)",
            "  if(-not $item.Exists){ return (-not $required) }",
            "  return (Test-ServiceItem $item $owners $false)",
            "}",
            "function Initialize-ServiceFolder([string]$dir,[Security.Principal.SecurityIdentifier]$owner,[string[]]$owners){",
            "  $all=[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'",
            "  $users=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')",
            "  $acl=[Security.AccessControl.DirectorySecurity]::new()",
            "  $acl.SetOwner($owner)",
            "  $acl.SetAccessRuleProtection($true,$false)",
            "  foreach($sid in [Security.Principal.SecurityIdentifier]::new('S-1-5-18'),$owner){",
            "    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl',$all,'None','Allow'))",
            "  }",
            "  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($users,'Traverse','None','None','Allow'))",
            "  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($users,'ReadAttributes',$all,'None','Allow'))",
            "  if(Test-ServiceFolder $dir $owners $true){ [IO.Directory]::SetAccessControl($dir,$acl) } else {",
            "    if([IO.Directory]::Exists($dir) -or [IO.File]::Exists($dir)){",
            "      $old=\"$dir.$([guid]::NewGuid().ToString('N')).old\"",
            "      [IO.Directory]::Move($dir,$old)",
            "      try { [IO.Directory]::Delete($old,$false) } catch {}",
            "    }",
            "    $new=\"$dir.$([guid]::NewGuid().ToString('N')).new\"",
            "    $null=[IO.Directory]::CreateDirectory($new,$acl)",
            "    try { [IO.Directory]::Move($new,$dir) } catch { try { [IO.Directory]::Delete($new,$false) } catch {}; throw }",
            "  }",
            "  if(-not (Test-ServiceFolder $dir (@($owner.Value)+$owners) $false)){ throw 'A pasta do perfil do serviço não ficou protegida' }",
            "}",
            "function Write-ServiceProfile([string]$file,[byte[]]$data,[Security.Principal.SecurityIdentifier]$owner){",
            "  $acl=[Security.AccessControl.FileSecurity]::new()",
            "  $acl.SetOwner($owner)",
            "  $acl.SetAccessRuleProtection($true,$false)",
            "  foreach($sid in [Security.Principal.SecurityIdentifier]::new('S-1-5-18'),$owner){",
            "    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'))",
            "  }",
            "  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545'),'ReadAttributes','Allow'))",
            "  $new=\"$file.$([guid]::NewGuid().ToString('N')).new\"",
            "  try {",
            "    $stream=[IO.FileStream]::new($new,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$acl)",
            "    try { $stream.Write($data,0,$data.Length) } finally { $stream.Dispose() }",
            "    if([IO.File]::Exists($file)){ [IO.File]::Delete($file) }",
            "    [IO.File]::Move($new,$file)",
            "  } finally { try { if([IO.File]::Exists($new)){ [IO.File]::Delete($new) } } catch {} }",
            "}",
            "function Disable-ServiceProfileService([string]$target){",
            "  $info=Get-CimInstance Win32_Service -Filter \"Name='wiresock-client-service'\"",
            "  if($info -and ([string]$info.PathName).IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0){ Set-Service -Name $info.Name -StartupType Disabled }",
            "}",
        ]);
        expect(plugin.serviceProfileRemovalFunction().split("\n")).toEqual([
            "function Remove-ServiceProfile([string]$dir,[string[]]$owners,[bool]$elevated){",
            "  $file=Join-Path $dir 'wiresock-discord.conf'",
            "  if(-not [IO.File]::Exists($file)){ return 0 }",
            `  if(-not $elevated){ return ${SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT} }`,
            "  if(-not (Test-ServiceFolder $dir $owners $true)){ throw 'A pasta do perfil do serviço não está no estado da publicação' }",
            "  [IO.File]::Delete($file)",
            "  return 0",
            "}",
        ]);
    });
});

describe("pedido da remoção da cópia do ProgramData no logout", () => {
    /** Compila removeServiceProfileCopy com a elevação simulada. */
    function harness(options: { windows?: boolean; elevation?: () => Promise<string> } = {}) {
        const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "removeServiceProfileCopy")!;
        const elevate = vi.fn(async (_file: string, _args: string[], _log: unknown, _options: { elevateOnExit?: number; elevatedTimeoutMs?: number }) => (options.elevation ?? (async () => "ok"))());
        const box = {
            exports: {} as { removeServiceProfileCopy: (log: (...args: unknown[]) => void, configPath?: string) => Promise<string> },
            Buffer,
            isWindows: () => options.windows ?? true,
            streamTunnelServiceConfigPath: () => serviceConfig,
            serviceProfileRemovalScript: plugin.serviceProfileRemovalScript,
            runAsAdministratorAsync: elevate,
            SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT,
            logError: (error: Error) => error.message,
        };
        vm.runInNewContext(ts.transpileModule(declaration.getText(source), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText, box);
        const log = vi.fn();
        return { elevate, log, remove: () => box.exports.removeServiceProfileCopy(log) };
    }

    it("pede a elevação com o script do logout e com a saída que leva ao UAC", async () => {
        const run = harness({ elevation: async () => "declined" });
        await expect(run.remove()).resolves.toBe("declined");
        expect(run.elevate).toHaveBeenCalledOnce();
        const [file, args, log, options] = run.elevate.mock.calls[0];
        expect(file).toBe("powershell.exe");
        expect(args.slice(0, 3)).toEqual(["-NoProfile", "-NonInteractive", "-EncodedCommand"]);
        expect(Buffer.from(args[3], "base64").toString("utf16le")).toBe(removal);
        expect(log).toBe(run.log);
        // O prazo da tentativa elevada inclui a resposta ao UAC: é o mesmo da publicação.
        expect(options).toEqual({ elevateOnExit: SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, elevatedTimeoutMs: 120_000 });
    });

    it("uma falha sem resposta vai para o log e conta como cópia não apagada", async () => {
        const run = harness({ elevation: async () => { throw new Error("fixture: a worker parou"); } });
        await expect(run.remove()).resolves.toBe("failed");
        expect(run.log).toHaveBeenCalledWith("warn", "não consegui apagar a cópia do perfil do serviço WireSock", { erro: "fixture: a worker parou" });
    });

    it("fora do Windows não roda nada", async () => {
        const run = harness({ windows: false });
        await expect(run.remove()).resolves.toBe("ok");
        expect(run.elevate).not.toHaveBeenCalled();
    });
});

/**
 * Roda as funções da pasta, do perfil e da remoção numa pasta nova dentro do TEMP do usuário, apagada
 * no fim, e devolve o `$result` do trecho como JSON. Sem elevação, o dono das pastas e arquivos
 * criados é o próprio usuário ($me), que também é o dono aceito. O serviço usa os Administradores nos
 * dois. Na limpeza, as junções saem antes, só o link, porque o Delete recursivo do .NET Framework
 * falha nelas. Uma pasta que não dá para listar, como a de regras ilegíveis quando o teste para no
 * meio, também sai antes, sem o Delete recursivo.
 */
function scenario(body: string): Record<string, unknown> & { me: string } {
    const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
${plugin.serviceFolderScript()}
${plugin.serviceProfileRemovalFunction()}
function Get-State([string]$path){
  $info=[IO.DirectoryInfo]::new($path)
  $item=[IO.FileInfo]::new($path)
  $state=[ordered]@{ directory=$info.Exists; file=$item.Exists }
  if($info.Exists -or $item.Exists){
    $state.reparse=(([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0)
    if(-not $state.reparse){
      $acl=if($info.Exists){ $info.GetAccessControl() }else{ $item.GetAccessControl() }
      $state.owner=$acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
      $state.protected=$acl.AreAccessRulesProtected
      $state.rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.IdentityReference.Value,[int]$_.FileSystemRights,[int]$_.InheritanceFlags,$_.IsInherited })
    }
  }
  $state
}
function Get-Names([string]$path){ [IO.Directory]::GetFileSystemEntries($path) | ForEach-Object { [IO.Path]::GetFileName($_) } | Sort-Object }
$me=[Security.Principal.WindowsIdentity]::GetCurrent().User
$root=Join-Path ([IO.Path]::GetTempPath()) ('golive-pasta-servico-' + [guid]::NewGuid().ToString('N'))
$null=[IO.Directory]::CreateDirectory($root)
$dir=Join-Path $root 'GoLiveBypass'
$result=[ordered]@{ me=$me.Value }
try {
${body}
} catch { $result.error=$_.Exception.Message }
finally {
  try {
    foreach($entry in [IO.Directory]::GetDirectories($root)){
      if(([IO.File]::GetAttributes($entry) -band [IO.FileAttributes]::ReparsePoint) -ne 0){ [IO.Directory]::Delete($entry,$false); continue }
      try { $null=[IO.Directory]::GetFileSystemEntries($entry) } catch { [IO.Directory]::Delete($entry,$false) }
    }
    [IO.Directory]::Delete($root,$true)
  } catch { $result.cleanup=$_.Exception.Message }
}
$result | ConvertTo-Json -Compress -Depth 5`;
    const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
        encoding: "utf8", windowsHide: true, timeout: 30_000,
    });
    expect(run.error).toBeUndefined();
    expect(run.status, run.stderr).toBe(0);
    const result = JSON.parse(String(run.stdout).trim()) as Record<string, unknown> & { me: string };
    expect(result.cleanup).toBeUndefined();
    return result;
}

const FULL_CONTROL = 0x1F01FF;
// O .NET soma Synchronize às regras de permissão.
const TRAVERSE = 0x20 | 0x10_0000;
const READ_ATTRIBUTES = 0x80 | 0x10_0000;
const BOTH = 3; // ContainerInherit e ObjectInherit
const folderRules = (owner: string) => [
    `S-1-5-18|${FULL_CONTROL}|${BOTH}|False`,
    `${owner}|${FULL_CONTROL}|${BOTH}|False`,
    `S-1-5-32-545|${TRAVERSE}|0|False`,
    `S-1-5-32-545|${READ_ATTRIBUTES}|${BOTH}|False`,
].sort();
const profileRules = (owner: string) => [
    `S-1-5-18|${FULL_CONTROL}|0|False`,
    `${owner}|${FULL_CONTROL}|0|False`,
    `S-1-5-32-545|${READ_ATTRIBUTES}|0|False`,
].sort();

interface State { directory: boolean; file: boolean; reparse?: boolean; owner?: string; protected?: boolean; rules?: string[] }

/** A pasta como a publicação a deixa: de verdade, com o dono e só as regras dela, sem herança. */
function expectPublishedFolder(state: unknown, owner: string) {
    const folder = state as State;
    expect(folder).toMatchObject({ directory: true, file: false, reparse: false, owner, protected: true });
    expect([...folder.rules ?? []].sort()).toEqual(folderRules(owner));
}

const oldName = /^GoLiveBypass\.[0-9a-f]{32}\.old$/;
const notPublished = "A pasta do perfil do serviço não está no estado da publicação";

describe.runIf(process.platform === "win32")("no PowerShell, a pasta e o perfil do serviço numa pasta temporária", () => {
    it("cria a pasta com o dono e as regras", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.names=@(Get-Names $root)`);
        expect(result.error).toBeUndefined();
        expectPublishedFolder(result.state, result.me);
        expect(result.names).toEqual(["GoLiveBypass"]);
    }, 60_000);

    // Aqui o usuário controla só a pasta de cima, e o que ele cria nela herda de OWNER RIGHTS a
    // troca das regras, mas não a do dono. Pôr o dono depois de criar é negado, e o teste falha
    // se o script fizer isso. Sem elevação, o dono aqui é o próprio usuário, que já é o dono
    // padrão do que ele cria, e uma criação sem o dono passaria igual. Elevado, como no runner do
    // CI, o dono padrão é o grupo Administradores, e o teste pega também a falta do dono. Pôr só
    // as regras depois de criar também daria certo, porque criar já com elas pede a mesma troca
    // das regras. Essas duas partes ficam com o teste do texto fixo. Cada objeto de regras é
    // usado uma vez, porque o .NET só grava o que mudou desde a última gravação.
    it("cria a pasta e o perfil já com o dono, mesmo onde não dá para pô-lo depois de criar", () => {
        const result = scenario(`$ownerRights=[Security.Principal.SecurityIdentifier]::new('S-1-3-4')
$parent=[Security.AccessControl.DirectorySecurity]::new()
$parent.SetOwner($me)
$parent.SetAccessRuleProtection($true,$false)
$parent.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','None','None','Allow'))
$parent.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($ownerRights,'Modify,Synchronize,ReadPermissions,ChangePermissions','ContainerInherit,ObjectInherit','InheritOnly','Allow'))
[IO.Directory]::SetAccessControl($root,$parent)
$profileDir=Join-Path $root 'perfil'
$probe=Join-Path $root 'sonda'
try {
  $null=[IO.Directory]::CreateDirectory($profileDir)
  $null=[IO.Directory]::CreateDirectory($probe)
  $later=[Security.AccessControl.DirectorySecurity]::new()
  $later.SetOwner($me)
  $later.SetAccessRuleProtection($true,$false)
  $later.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  try { [IO.Directory]::SetAccessControl($probe,$later); $result.later=$true } catch { $result.later=$false }
  $probeFile=Join-Path $profileDir 'sonda.txt'
  [IO.File]::WriteAllBytes($probeFile,[byte[]](1))
  $laterFile=[Security.AccessControl.FileSecurity]::new()
  $laterFile.SetOwner($me)
  $laterFile.SetAccessRuleProtection($true,$false)
  $laterFile.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','Allow'))
  try { [IO.File]::SetAccessControl($probeFile,$laterFile); $result.laterFile=$true } catch { $result.laterFile=$false }
  Initialize-ServiceFolder $dir $me @($me.Value)
  $file=Join-Path $profileDir 'wiresock-discord.conf'
  Write-ServiceProfile $file ([byte[]](1,2,3)) $me
  $result.state=Get-State $dir
  $result.file=Get-State $file
  $result.inside=@(Get-Names $profileDir)
} finally {
  foreach($folder in @($root,$profileDir,$probe)){
    if([IO.Directory]::Exists($folder)){
      $full=[Security.AccessControl.DirectorySecurity]::new()
      $full.SetAccessRuleProtection($true,$false)
      $full.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
      [IO.Directory]::SetAccessControl($folder,$full)
    }
  }
}
$result.names=@(Get-Names $root)`);
        expect(result.error).toBeUndefined();
        // A pasta de cima nega mesmo pôr o dono depois de criar, numa pasta e num arquivo.
        expect(result.later).toBe(false);
        expect(result.laterFile).toBe(false);
        expectPublishedFolder(result.state, result.me);
        const profile = result.file as State;
        expect(profile).toMatchObject({ directory: false, file: true, reparse: false, owner: result.me, protected: true });
        expect([...profile.rules ?? []].sort()).toEqual(profileRules(result.me));
        expect(result.inside).toEqual(["sonda.txt", "wiresock-discord.conf"]);
        expect(result.names).toEqual(["GoLiveBypass", "perfil", "sonda"]);
    }, 60_000);

    it("reaproveita a pasta no estado da publicação, sem renomear, com o que tem dentro e só com as regras dela", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
Write-ServiceProfile (Join-Path $dir 'wiresock-discord.conf') ([byte[]](1,2,3)) $me
[IO.File]::WriteAllText((Join-Path $dir 'marca.txt'),'x')
$extra=[IO.DirectoryInfo]::new($dir).GetAccessControl()
$extra.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545'),'Modify','ContainerInherit,ObjectInherit','None','Allow'))
[IO.Directory]::SetAccessControl($dir,$extra)
$result.before=Get-State $dir
Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.names=@(Get-Names $root)
$result.inside=@(Get-Names $dir)`);
        expect(result.error).toBeUndefined();
        // Uma regra a mais numa pasta reaproveitada sai: ela fica só com as regras da publicação.
        const before = result.before as State;
        expect(before).toMatchObject({ directory: true, owner: result.me, protected: true });
        expect([...before.rules ?? []].sort()).not.toEqual(folderRules(result.me));
        expectPublishedFolder(result.state, result.me);
        expect(result.names).toEqual(["GoLiveBypass"]);
        expect(result.inside).toEqual(["marca.txt", "wiresock-discord.conf"]);
    }, 60_000);

    it("recria a pasta com as permissões herdadas, como a que ficava quando o script falhava antes das regras, e apaga a antiga vazia", () => {
        const result = scenario(`$null=[IO.Directory]::CreateDirectory($dir)
$result.before=Get-State $dir
Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.names=@(Get-Names $root)`);
        expect(result.error).toBeUndefined();
        expect(result.before).toMatchObject({ directory: true, protected: false });
        expectPublishedFolder(result.state, result.me);
        expect(result.names).toEqual(["GoLiveBypass"]);
    }, 60_000);

    it("recria a pasta com as permissões herdadas mesmo com o dono aceito, e o nome antigo fica com o que ela tinha", () => {
        // Num processo elevado, o Windows põe o grupo Administradores como dono do que ele cria, e
        // não o usuário. O dono vai explícito para a pasta ter o dono aceito também no runner do CI.
        const result = scenario(`$null=[IO.Directory]::CreateDirectory($dir)
$owned=[IO.DirectoryInfo]::new($dir).GetAccessControl()
$owned.SetOwner($me)
[IO.Directory]::SetAccessControl($dir,$owned)
[IO.File]::WriteAllText((Join-Path $dir 'wiresock-discord.conf'),'antigo')
$result.before=Get-State $dir
Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.inside=@(Get-Names $dir)
$old=@([IO.Directory]::GetDirectories($root,'GoLiveBypass.*.old'))
$result.old=@($old | ForEach-Object { [IO.Path]::GetFileName($_) })
$result.oldContent=[IO.File]::ReadAllText((Join-Path $old[0] 'wiresock-discord.conf'))`);
        expect(result.error).toBeUndefined();
        // Só a falta da proteção recusa a pasta: o dono é o aceito.
        expect(result.before).toMatchObject({ directory: true, owner: result.me, protected: false });
        expectPublishedFolder(result.state, result.me);
        expect(result.inside).toEqual([]);
        // Nada é apagado dentro do nome antigo.
        expect(result.old).toEqual([expect.stringMatching(oldName)]);
        expect(result.oldContent).toBe("antigo");
    }, 60_000);

    it("recria a pasta vazia, como a que fica depois do logout, e apaga a antiga", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
[IO.Directory]::SetCreationTimeUtc($dir,[datetime]::new(2000,1,1,0,0,0,[DateTimeKind]::Utc))
$result.before=Test-ServiceFolder $dir @($me.Value) $false
Initialize-ServiceFolder $dir $me @($me.Value)
$result.recreated=([IO.Directory]::GetCreationTimeUtc($dir).Year -gt 2000)
$result.state=Get-State $dir
$result.names=@(Get-Names $root)`);
        expect(result.error).toBeUndefined();
        // A pasta está no estado da publicação, mas sem o perfil não é reaproveitada.
        expect(result.before).toBe(true);
        expect(result.recreated).toBe(true);
        expectPublishedFolder(result.state, result.me);
        expect(result.names).toEqual(["GoLiveBypass"]);
    }, 60_000);

    it("recria a pasta de um dono que não é aceito e não mexe no que ela tinha, no nome antigo", () => {
        // O perfil antigo também ganha o dono explícito. Elevado, o arquivo ficaria com o grupo
        // Administradores, e a pasta já seria recusada pelo perfil, antes da troca dos donos aceitos.
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$conf=Join-Path $dir 'wiresock-discord.conf'
[IO.File]::WriteAllText($conf,'antigo')
$owned=[IO.FileInfo]::new($conf).GetAccessControl()
$owned.SetOwner($me)
[IO.File]::SetAccessControl($conf,$owned)
$result.before=Test-ServiceFolder $dir @($me.Value) $true
Initialize-ServiceFolder $dir $me @('S-1-5-18','S-1-5-32-544')
$result.state=Get-State $dir
$result.inside=@(Get-Names $dir)
$old=@([IO.Directory]::GetDirectories($root,'GoLiveBypass.*.old'))
$result.old=@($old | ForEach-Object { [IO.Path]::GetFileName($_) })
$result.oldContent=[IO.File]::ReadAllText((Join-Path $old[0] 'wiresock-discord.conf'))`);
        expect(result.error).toBeUndefined();
        expect(result.before).toBe(true);
        expectPublishedFolder(result.state, result.me);
        expect(result.inside).toEqual([]);
        expect(result.old).toEqual([expect.stringMatching(oldName)]);
        expect(result.oldContent).toBe("antigo");
    }, 60_000);

    it("recria uma pasta cujas regras não dá para ler", () => {
        const result = scenario(`$sec=[Security.AccessControl.DirectorySecurity]::new()
$sec.SetOwner($me)
$sec.SetAccessRuleProtection($true,$false)
$sec.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-3-4'),'Traverse','Allow'))
$null=[IO.Directory]::CreateDirectory($dir,$sec)
try { $null=[IO.DirectoryInfo]::new($dir).GetAccessControl(); $result.readable=$true } catch { $result.readable=$false }
$result.before=Test-ServiceFolder $dir @($me.Value) $false
Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.names=@(Get-Names $root)`);
        expect(result.error).toBeUndefined();
        expect(result.readable).toBe(false);
        expect(result.before).toBe(false);
        expectPublishedFolder(result.state, result.me);
        expect(result.names).toEqual(["GoLiveBypass"]);
    }, 60_000);

    // Só uma pasta comum é reaproveitada.
    it("troca por uma pasta nova o que não é uma pasta comum", () => {
        const result = scenario(`$target=Join-Path $root 'destino'
Initialize-ServiceFolder $target $me @($me.Value)
[IO.File]::WriteAllText((Join-Path $target 'wiresock-discord.conf'),'destino')
$result.targetBefore=Get-State $target
$null=New-Item -ItemType Junction -Path $dir -Target $target
$own=[Security.AccessControl.DirectorySecurity]::new()
$own.SetOwner($me)
$own.SetAccessRuleProtection($true,$false)
$own.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','Allow'))
[IO.Directory]::SetAccessControl($dir,$own)
$link=[IO.DirectoryInfo]::new($dir).GetAccessControl()
$result.link=@{ owner=$link.GetOwner([Security.Principal.SecurityIdentifier]).Value; protected=$link.AreAccessRulesProtected }
$result.before=Test-ServiceFolder $dir @($me.Value) $true
Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.inside=@(Get-Names $dir)
$result.names=@(Get-Names $root)
$result.target=Get-State $target
$result.targetInside=@(Get-Names $target)
$result.targetContent=[IO.File]::ReadAllText((Join-Path $target 'wiresock-discord.conf'))`);
        expect(result.error).toBeUndefined();
        expect(result.link).toEqual({ owner: result.me, protected: true });
        expect(result.before).toBe(false);
        expectPublishedFolder(result.state, result.me);
        expect(result.inside).toEqual([]);
        // O nome antigo sai, e a outra pasta fica como estava.
        expect(result.names).toEqual(["destino", "GoLiveBypass"]);
        expect(result.target).toEqual(result.targetBefore);
        expect(result.targetInside).toEqual(["wiresock-discord.conf"]);
        expect(result.targetContent).toBe("destino");
    }, 60_000);

    it("troca por uma pasta nova uma entrada quebrada no caminho", () => {
        const result = scenario(`$target=Join-Path $root 'destino'
$null=[IO.Directory]::CreateDirectory($target)
$null=New-Item -ItemType Junction -Path $dir -Target $target
[IO.Directory]::Delete($target)
$result.before=Test-ServiceFolder $dir @($me.Value) $false
Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.names=@(Get-Names $root)`);
        expect(result.error).toBeUndefined();
        expect(result.before).toBe(false);
        expectPublishedFolder(result.state, result.me);
        expect(result.names).toEqual(["GoLiveBypass"]);
    }, 60_000);

    it("troca um arquivo no lugar da pasta, que fica no nome antigo", () => {
        const result = scenario(`[IO.File]::WriteAllText($dir,'arquivo')
$result.before=Test-ServiceFolder $dir @($me.Value) $false
Initialize-ServiceFolder $dir $me @($me.Value)
$result.state=Get-State $dir
$result.old=@(Get-Names $root | Where-Object { $_ -ne 'GoLiveBypass' })`);
        expect(result.error).toBeUndefined();
        expect(result.before).toBe(false);
        expectPublishedFolder(result.state, result.me);
        expect(result.old).toEqual([expect.stringMatching(oldName)]);
    }, 60_000);

    it("recusa no fim a pasta que não ficou protegida depois de criada", () => {
        // A segunda conferência, a do fim, encontra a pasta sem a proteção das regras.
        const result = scenario(`$real=(Get-Item function:Test-ServiceFolder).ScriptBlock
$global:calls=0
function Test-ServiceFolder([string]$dir,[string[]]$owners,[bool]$required){
  $global:calls++
  if($global:calls -eq 2){
    $acl=[IO.DirectoryInfo]::new($dir).GetAccessControl()
    $acl.SetAccessRuleProtection($false,$true)
    [IO.Directory]::SetAccessControl($dir,$acl)
  }
  & $real $dir $owners $required
}
Initialize-ServiceFolder $dir $me @($me.Value)`);
        expect(result.error).toBe("A pasta do perfil do serviço não ficou protegida");
    }, 60_000);

    it("grava o perfil como arquivo novo, com o dono e as regras, sem herança da pasta", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$file=Join-Path $dir 'wiresock-discord.conf'
Write-ServiceProfile $file ([Text.Encoding]::UTF8.GetBytes('perfil novo')) $me
$result.content=[IO.File]::ReadAllText($file)
$result.state=Get-State $file
$result.inside=@(Get-Names $dir)`);
        expect(result.error).toBeUndefined();
        expect(result.content).toBe("perfil novo");
        // O nome temporário não fica na pasta.
        expect(result.inside).toEqual(["wiresock-discord.conf"]);
        const state = result.state as State;
        expect(state).toMatchObject({ directory: false, file: true, reparse: false, owner: result.me, protected: true });
        expect([...state.rules ?? []].sort()).toEqual(profileRules(result.me));
    }, 60_000);

    // O perfil novo é gravado num nome temporário e só depois toma o nome do antigo, que é apagado.
    it("troca o perfil que já estava lá por um arquivo novo", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$file=Join-Path $dir 'wiresock-discord.conf'
[IO.File]::WriteAllText($file,'antigo')
$old=[IO.File]::Open($file,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]'ReadWrite,Delete')
try {
  Write-ServiceProfile $file ([Text.Encoding]::UTF8.GetBytes('novo')) $me
  $bytes=[Text.Encoding]::UTF8.GetBytes('escrito no antigo')
  $old.SetLength(0)
  $old.Write($bytes,0,$bytes.Length)
  $old.Flush()
} finally { $old.Dispose() }
$result.content=[IO.File]::ReadAllText($file)
$result.state=Get-State $file`);
        expect(result.error).toBeUndefined();
        expect(result.content).toBe("novo");
        expect(result.state).toMatchObject({ file: true, owner: result.me, protected: true });
    }, 60_000);

    it("uma falha ao criar o perfil novo deixa o antigo no lugar", () => {
        // A pasta passa a negar a criação de arquivos: o nome temporário não sai do papel.
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$file=Join-Path $dir 'wiresock-discord.conf'
Write-ServiceProfile $file ([Text.Encoding]::UTF8.GetBytes('antigo')) $me
$deny=[IO.DirectoryInfo]::new($dir).GetAccessControl()
$deny.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'CreateFiles','Deny'))
[IO.Directory]::SetAccessControl($dir,$deny)
try { Write-ServiceProfile $file ([Text.Encoding]::UTF8.GetBytes('novo')) $me; $result.written=$true } catch { $result.written=$false }
$result.content=[IO.File]::ReadAllText($file)
$result.inside=@(Get-Names $dir)`);
        expect(result.error).toBeUndefined();
        expect(result.written).toBe(false);
        expect(result.content).toBe("antigo");
        expect(result.inside).toEqual(["wiresock-discord.conf"]);
    }, 60_000);

    it("não grava o perfil quando há uma pasta com o nome dele, e o nome temporário não fica", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$file=Join-Path $dir 'wiresock-discord.conf'
$null=[IO.Directory]::CreateDirectory($file)
try { Write-ServiceProfile $file ([byte[]](1,2,3)) $me; $result.written=$true } catch { $result.written=$false }
$result.directory=[IO.Directory]::Exists($file)
$result.inside=@(Get-Names $dir)`);
        expect(result.error).toBeUndefined();
        expect(result.written).toBe(false);
        expect(result.directory).toBe(true);
        expect(result.inside).toEqual(["wiresock-discord.conf"]);
    }, 60_000);

    it("a conferência da pasta recusa o caminho que não existe e um arquivo, mesmo protegido", () => {
        const result = scenario(`$result.missing=Test-ServiceFolder $dir @($me.Value) $false
[IO.File]::WriteAllText($dir,'x')
$result.file=Test-ServiceFolder $dir @($me.Value) $false
[IO.File]::Delete($dir)
$sec=[Security.AccessControl.FileSecurity]::new()
$sec.SetOwner($me)
$sec.SetAccessRuleProtection($true,$false)
$sec.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','Allow'))
$stream=[IO.FileStream]::new($dir,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$sec)
$stream.Dispose()
$result.protectedFile=Test-ServiceFolder $dir @($me.Value) $false`);
        expect(result.error).toBeUndefined();
        expect(result.missing).toBe(false);
        expect(result.file).toBe(false);
        expect(result.protectedFile).toBe(false);
    }, 60_000);

    it("a conferência da pasta aceita o perfil gravado pela publicação, pede o perfil quando é para reaproveitar e recusa uma pasta ou um perfil ilegível no lugar dele", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$file=Join-Path $dir 'wiresock-discord.conf'
$result.empty=Test-ServiceFolder $dir @($me.Value) $false
$result.emptyRequired=Test-ServiceFolder $dir @($me.Value) $true
Write-ServiceProfile $file ([byte[]](1,2,3)) $me
$result.published=Test-ServiceFolder $dir @($me.Value) $true
[IO.File]::Delete($file)
$null=[IO.Directory]::CreateDirectory($file)
$result.directory=Test-ServiceFolder $dir @($me.Value) $false
[IO.Directory]::Delete($file)
$sec=[Security.AccessControl.FileSecurity]::new()
$sec.SetOwner($me)
$sec.SetAccessRuleProtection($true,$false)
$sec.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-3-4'),'ReadAttributes','Allow'))
$stream=[IO.FileStream]::new($file,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$sec)
$stream.Dispose()
$result.unreadable=Test-ServiceFolder $dir @($me.Value) $true`);
        expect(result.error).toBeUndefined();
        expect(result.empty).toBe(true);
        expect(result.emptyRequired).toBe(false);
        expect(result.published).toBe(true);
        expect(result.directory).toBe(false);
        expect(result.unreadable).toBe(false);
    }, 60_000);

    it("o hash da publicação aceita o perfil que o plugin preparou e recusa outro", () => {
        const hash = publication.split("\n").map(line => line.trim()).find(line => line.includes("ComputeHash($data)"))!;
        const profile = "[Interface]\nPrivateKey = fixture\n";
        const sha = crypto.createHash("sha256").update(profile, "utf8").digest("hex");
        const result = scenario(`$data=[Convert]::FromBase64String('${Buffer.from(profile, "utf8").toString("base64")}')
$sha='${sha}'
try { ${hash}; $result.accepted=$true } catch { $result.accepted=$false }
$sha='${"0".repeat(64)}'
try { ${hash}; $result.other=$true } catch { $result.other=$_.Exception.Message }`);
        expect(result.error).toBeUndefined();
        expect(result.accepted).toBe(true);
        expect(result.other).toBe("O perfil do serviço mudou durante a preparação");
    }, 60_000);

    // As duas linhas vêm do script da publicação. Só confere o caminho: nada é lido nem gravado no ProgramData.
    it("a conferência do caminho só aceita o perfil do ProgramData do sistema escrito igual, caractere por caractere", () => {
        const lines = publication.split("\n").map(line => line.trim());
        const folder = lines.filter(line => line.startsWith("$dir="));
        const check = lines.filter(line => line.endsWith(`throw '${outsideRoot}' }`));
        expect([folder.length, check.length]).toEqual([1, 1]);
        const result = scenario(`${folder[0]}
$canonical=Join-Path $dir 'wiresock-discord.conf'
$variants=[ordered]@{
  igual=$canonical
  maiusculas=$canonical.ToUpperInvariant()
  hifenizacao=$canonical.Replace('GoLiveBypass',"GoLive$([char]0xAD)Bypass")
  invisivel=$canonical.Replace('GoLiveBypass',"GoLive$([char]0x200D)Bypass")
}
$result.checks=[ordered]@{}
foreach($name in @($variants.Keys)){
  $target=$variants[$name]
  try { ${check[0]}; $result.checks[$name]=$true } catch { $result.checks[$name]=$_.Exception.Message }
}`);
        expect(result.error).toBeUndefined();
        expect(result.checks).toEqual({ igual: true, maiusculas: outsideRoot, hifenizacao: outsideRoot, invisivel: outsideRoot });
    }, 60_000);

    // Get-CimInstance e Set-Service são funções do teste aqui: nada consulta nem muda o serviço de
    // verdade. Com elevação, a função nem é chamada.
    it("a desativação só mexe no serviço que lê a cópia", context => {
        const result = scenario(`if(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){ $result.elevated=$true } else {
$target=Join-Path $dir 'wiresock-discord.conf'
$exe='"C:\\sdk\\wiresock-client.exe" service -config "'
$global:queries=@()
function Get-CimInstance { $global:queries+=,(@($args) -join ' '); $global:service }
function Set-Service([string]$Name,[string]$StartupType){ $global:changes+=,"$Name|$StartupType" }
$cases=[ordered]@{
  ausente=$null
  plugin=[pscustomobject]@{ Name='wiresock-client-service'; PathName=($exe + $target + '" -log-level info -network-lock disabled') }
  maiusculas=[pscustomobject]@{ Name='wiresock-client-service'; PathName=($exe + $target.ToUpperInvariant() + '"') }
  outro=[pscustomobject]@{ Name='wiresock-client-service'; PathName=($exe + 'C:\\Users\\fixture\\AppData\\Local\\GoLiveBypass\\wiresock-discord.conf"') }
  vazio=[pscustomobject]@{ Name='wiresock-client-service'; PathName=$null }
}
$result.cases=[ordered]@{}
foreach($name in @($cases.Keys)){
  $global:service=$cases[$name]
  $global:changes=@()
  Disable-ServiceProfileService $target
  $result.cases[$name]=@($global:changes)
}
$result.queries=@($global:queries | Select-Object -Unique)
}`);
        if (result.elevated) context.skip();
        expect(result.error).toBeUndefined();
        expect(result.cases).toEqual({
            ausente: [],
            plugin: ["wiresock-client-service|Disabled"],
            maiusculas: ["wiresock-client-service|Disabled"],
            outro: [],
            vazio: [],
        });
        expect(result.queries).toEqual(["Win32_Service -Filter Name='wiresock-client-service'"]);
    }, 60_000);

    it("a remoção sem a cópia devolve 0, com ou sem elevação, sem conferir a pasta", () => {
        const result = scenario(`$result.code=Remove-ServiceProfile $dir @($me.Value) $false
$result.elevated=Remove-ServiceProfile $dir @($me.Value) $true`);
        expect(result.error).toBeUndefined();
        expect(result.code).toBe(0);
        expect(result.elevated).toBe(0);
    }, 60_000);

    it("a remoção sem elevação devolve a saída que leva ao UAC e não apaga a cópia", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
$file=Join-Path $dir 'wiresock-discord.conf'
Write-ServiceProfile $file ([byte[]](1,2,3)) $me
$result.code=Remove-ServiceProfile $dir @($me.Value) $false
$result.exists=[IO.File]::Exists($file)`);
        expect(result.error).toBeUndefined();
        expect(result.code).toBe(SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT);
        expect(result.exists).toBe(true);
    }, 60_000);

    it("a remoção com elevação apaga só a cópia, na pasta no estado da publicação", () => {
        const result = scenario(`Initialize-ServiceFolder $dir $me @($me.Value)
Write-ServiceProfile (Join-Path $dir 'wiresock-discord.conf') ([byte[]](1,2,3)) $me
[IO.File]::WriteAllText((Join-Path $dir 'marca.txt'),'x')
$result.code=Remove-ServiceProfile $dir @($me.Value) $true
$result.inside=@(Get-Names $dir)
$result.state=Get-State $dir`);
        expect(result.error).toBeUndefined();
        expect(result.code).toBe(0);
        expect(result.inside).toEqual(["marca.txt"]);
        expectPublishedFolder(result.state, result.me);
    }, 60_000);

    it("a remoção com elevação recusa a pasta fora do estado da publicação e não apaga a cópia", () => {
        const result = scenario(`$null=[IO.Directory]::CreateDirectory($dir)
[IO.File]::WriteAllText((Join-Path $dir 'wiresock-discord.conf'),'herdada')
try { $result.code=Remove-ServiceProfile $dir @($me.Value) $true } catch { $result.refused=$_.Exception.Message }
$result.content=[IO.File]::ReadAllText((Join-Path $dir 'wiresock-discord.conf'))
$other=Join-Path $root 'outra'
Initialize-ServiceFolder $other $me @($me.Value)
Write-ServiceProfile (Join-Path $other 'wiresock-discord.conf') ([Text.Encoding]::UTF8.GetBytes('outro dono')) $me
try { $result.otherCode=Remove-ServiceProfile $other @('S-1-5-18','S-1-5-32-544') $true } catch { $result.otherRefused=$_.Exception.Message }
$result.otherContent=[IO.File]::ReadAllText((Join-Path $other 'wiresock-discord.conf'))`);
        expect(result.error).toBeUndefined();
        expect(result.code).toBeUndefined();
        expect(result.refused).toBe(notPublished);
        expect(result.content).toBe("herdada");
        expect(result.otherCode).toBeUndefined();
        expect(result.otherRefused).toBe(notPublished);
        expect(result.otherContent).toBe("outro dono");
    }, 60_000);

    // Sem elevação, o usuário só tem a travessia e a leitura de atributos na pasta e a leitura de
    // atributos no perfil. OWNER RIGHTS faz o mesmo com o dono, que guarda só a leitura e a troca das
    // regras para a limpeza.
    it("a remoção sem elevação acha a cópia que o usuário não consegue listar nem ler", () => {
        const result = scenario(`$null=[IO.Directory]::CreateDirectory($dir)
$file=Join-Path $dir 'wiresock-discord.conf'
[IO.File]::WriteAllText($file,'perfil')
$ownerRights=[Security.Principal.SecurityIdentifier]::new('S-1-3-4')
$fileOnly=[Security.AccessControl.FileSecurity]::new()
$fileOnly.SetAccessRuleProtection($true,$false)
$fileOnly.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($ownerRights,'ReadAttributes,ReadPermissions,ChangePermissions','Allow'))
[IO.File]::SetAccessControl($file,$fileOnly)
$folderOnly=[Security.AccessControl.DirectorySecurity]::new()
$folderOnly.SetAccessRuleProtection($true,$false)
$folderOnly.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($ownerRights,'Traverse,ReadAttributes,ReadPermissions,ChangePermissions','Allow'))
[IO.Directory]::SetAccessControl($dir,$folderOnly)
try {
  try { $null=[IO.Directory]::GetFileSystemEntries($dir); $result.listed=$true } catch { $result.listed=$false }
  try { $null=[IO.File]::ReadAllText($file); $result.read=$true } catch { $result.read=$false }
  $result.code=Remove-ServiceProfile $dir @($me.Value) $false
} finally {
  $full=[Security.AccessControl.DirectorySecurity]::new()
  $full.SetAccessRuleProtection($true,$false)
  $full.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  [IO.Directory]::SetAccessControl($dir,$full)
  $fileFull=[Security.AccessControl.FileSecurity]::new()
  $fileFull.SetAccessRuleProtection($true,$false)
  $fileFull.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','Allow'))
  [IO.File]::SetAccessControl($file,$fileFull)
}
$result.content=[IO.File]::ReadAllText($file)`);
        expect(result.error).toBeUndefined();
        expect(result.listed).toBe(false);
        expect(result.read).toBe(false);
        expect(result.code).toBe(SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT);
        expect(result.content).toBe("perfil");
    }, 60_000);

    it("a remoção com elevação recusa o caminho que não é uma pasta comum e não apaga nada", () => {
        const result = scenario(`$target=Join-Path $root 'destino'
Initialize-ServiceFolder $target $me @($me.Value)
Write-ServiceProfile (Join-Path $target 'wiresock-discord.conf') ([Text.Encoding]::UTF8.GetBytes('destino')) $me
$null=New-Item -ItemType Junction -Path $dir -Target $target
$own=[Security.AccessControl.DirectorySecurity]::new()
$own.SetOwner($me)
$own.SetAccessRuleProtection($true,$false)
$own.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','Allow'))
[IO.Directory]::SetAccessControl($dir,$own)
try { $result.code=Remove-ServiceProfile $dir @($me.Value) $true } catch { $result.refused=$_.Exception.Message }
$result.targetContent=[IO.File]::ReadAllText((Join-Path $target 'wiresock-discord.conf'))`);
        expect(result.error).toBeUndefined();
        expect(result.code).toBeUndefined();
        expect(result.refused).toBe(notPublished);
        expect(result.targetContent).toBe("destino");
    }, 60_000);

    // Com elevação, uma falha na conferência do caminho desativaria o serviço e apagaria a cópia de
    // verdade antes de o teste falhar, e o teste não roda.
    it("o logout recusa um caminho que não é o do perfil no ProgramData do sistema, escrito igual", context => {
        const probe = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from("[Console]::Out.Write(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))", "utf16le").toString("base64")], {
            encoding: "utf8", windowsHide: true, timeout: 30_000,
        });
        expect(probe.status, probe.stderr).toBe(0);
        if (String(probe.stdout).trim() !== "False") context.skip();
        const variants = [
            String.raw`C:\fixture\GoLiveBypass\wiresock-discord.conf`,
            serviceConfig.toUpperCase(),
            serviceConfig.replace("GoLiveBypass", "GoLive\u00ADBypass"),
        ];
        for (const outside of variants) {
            const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(plugin.serviceProfileRemovalScript(outside), "utf16le").toString("base64")], {
                encoding: "utf8", windowsHide: true, timeout: 30_000,
            });
            expect(run.error).toBeUndefined();
            expect(run.status, outside).toBe(1);
            expect(String(run.stderr), outside).toContain("ProgramData do sistema");
        }
    }, 120_000);

    // Só leitura: sem elevação, o script volta antes de mexer no serviço ou na cópia. Com elevação, ele
    // desativaria o serviço e apagaria a cópia, e o teste não roda.
    it("o logout, sem elevação e no caminho que o plugin passa, só pede o UAC quando a cópia existe", context => {
        const target = streamTunnelServiceConfigPath();
        const probe = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(`$elevated=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
[Console]::Out.Write((@{ elevated=$elevated; exists=[IO.File]::Exists('${target.replace(/'/g, "''")}') } | ConvertTo-Json -Compress))`, "utf16le").toString("base64")], {
            encoding: "utf8", windowsHide: true, timeout: 30_000,
        });
        expect(probe.status, probe.stderr).toBe(0);
        const state = JSON.parse(String(probe.stdout)) as { elevated: boolean; exists: boolean };
        if (state.elevated) context.skip();
        const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(plugin.serviceProfileRemovalScript(target), "utf16le").toString("base64")], {
            encoding: "utf8", windowsHide: true, timeout: 30_000,
        });
        expect(run.error).toBeUndefined();
        expect(run.status, run.stderr).toBe(state.exists ? SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT : 0);
    }, 60_000);
});
