import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { VPN_SERVICE_NAMES } from "../../goLiveBypass/vpn-types";
import { WIRESOCK_FOLDER_WRITE_RIGHTS, WIRESOCK_SLOT_EXIT } from "../../goLiveBypass/vpn-windows";

// Na 2.0.22-beta-2 a máscara de escrita da checagem da pasta do SDK somava FullControl, que tem
// todos os direitos: o RX que Users herda em Program Files contava como escrita e o script do
// serviço recusava a pasta oficial do WireSock.
const executable = String.raw`C:\Program Files\WireSock Secure Connect\sdk\wiresock-client.exe`;
const serviceConfig = String.raw`C:\ProgramData\GoLiveBypass\wiresock-discord.conf`;
const pluginProfile = String.raw`C:\fixture\plugin-vpn\wiresock-discord.conf`;
const digest = "0123456789abcdef".repeat(4);

// serviceScript não é exportada: o teste a compila a partir da fonte, como os outros testes do AST.
const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const javascript = ts.transpileModule(source.statements
    .filter(node => ts.isFunctionDeclaration(node) && ["quotePowerShell", "otherWireSockGuard", "serviceFolderScript", "serviceScript"].includes(node.name?.text ?? ""))
    .map(node => node.getText(source))
    .join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const sandbox = {
    path,
    VPN_SERVICE_NAMES,
    WIRESOCK_FOLDER_WRITE_RIGHTS,
    WIRESOCK_SLOT_EXIT,
    build: null as unknown as (executable: string, configPath: string, sourcePath: string, sha256: string) => string,
};
vm.runInNewContext(`${javascript}
build = serviceScript;`, sandbox);
const script = sandbox.build(executable, serviceConfig, pluginProfile, digest);

/** A máscara que o script do serviço recebe, como número, conferida contra a constante exportada. */
function scriptWriteMask(): number {
    const match = script.match(/^ {2}\$writeMask=(\d+)$/m);
    expect(match, "o script define $writeMask como número").not.toBeNull();
    expect(Number(match![1])).toBe(WIRESOCK_FOLDER_WRITE_RIGHTS);
    return Number(match![1]);
}

// Máscaras de acesso como o Get-Acl as devolve em FileSystemRights. Com GENERIC_READ (bit 31) o valor
// fica negativo em Int32; o & do JavaScript faz a mesma conta que o -band do PowerShell sobre [int].
const notWritable: Array<[string, number]> = [
    ["RX que Users herda em Program Files (ReadAndExecute, Synchronize)", 0x1200A9],
    ["leitura e execução genéricas da ACE só de herança de Users", 0xA000_0000],
    ["ReadData", 0x1],
    ["ReadExtendedAttributes", 0x8],
    ["ExecuteFile", 0x20],
    ["ReadAttributes", 0x80],
    ["ReadPermissions", 0x2_0000],
    ["Synchronize", 0x10_0000],
    ["GENERIC_EXECUTE", 0x2000_0000],
    ["GENERIC_READ", 0x8000_0000],
];
const writable: Array<[string, number]> = [
    ["FullControl", 0x1F01FF],
    ["Modify", 0x301BF],
    ["Write", 0x116],
    ["WriteData", 0x2],
    ["AppendData", 0x4],
    ["WriteExtendedAttributes", 0x10],
    ["DeleteSubdirectoriesAndFiles", 0x40],
    ["WriteAttributes", 0x100],
    ["Delete", 0x1_0000],
    ["ChangePermissions", 0x4_0000],
    ["TakeOwnership", 0x8_0000],
    ["GENERIC_ALL", 0x1000_0000],
    ["GENERIC_WRITE", 0x4000_0000],
];

// ACL de uma pasta instalada em Program Files, toda herdada da raiz: o RX de Users e a ACE só de
// herança de leitura genérica estão nela.
const trustedInstaller = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
const programFilesInherited = `(A;ID;FA;;;${trustedInstaller})(A;CIIOID;GA;;;${trustedInstaller})`
    + "(A;ID;FA;;;SY)(A;OICIIOID;GA;;;SY)(A;ID;FA;;;BA)(A;OICIIOID;GA;;;BA)"
    + "(A;ID;0x1200a9;;;BU)(A;OICIIOID;GXGR;;;BU)(A;OICIIOID;GA;;;CO)"
    + "(A;ID;0x1200a9;;;S-1-15-2-1)(A;OICIIOID;GXGR;;;S-1-15-2-1)"
    + "(A;ID;0x1200a9;;;S-1-15-2-2)(A;OICIIOID;GXGR;;;S-1-15-2-2)";
const folder = (explicit = "", inherited = "") => `D:AI${explicit}${programFilesInherited}${inherited}`;
const folders: Array<[string, string, boolean]> = [
    ["pasta padrão de Program Files", folder(), true],
    ["modificação só de herança, para subpastas, a Users", folder("(A;CIIO;0x1301bf;;;BU)"), true],
    // Só de herança, mas para os arquivos: o wiresock-client.exe da pasta recebe a ACE.
    ["modificação só de herança, para os arquivos, a Users", folder("(A;OIIO;0x1301bf;;;BU)"), false],
    ["escrita genérica só de herança, para tudo, a Everyone", folder("(A;OICIIO;GW;;;WD)"), false],
    ["modificação herdada para Users", folder("", "(A;ID;0x1301bf;;;BU)"), false],
    ["escrita genérica para Authenticated Users", folder("(A;;GW;;;AU)"), false],
    ["criação de arquivos para Everyone", folder("(A;;0x2;;;WD)"), false],
    ["controle total para o usuário atual", folder("(A;;FA;;;{eu})"), false],
];

/**
 * Roda o script do serviço com o Get-Acl devolvendo a ACL do SDDL ({eu} vira o SID de quem roda o
 * teste). O Test-Path falso encerra o script logo depois da checagem da pasta, antes da pasta do
 * ProgramData e do perfil, e nada é alterado. Os comandos do serviço também viram funções que falham.
 * As saídas são conferidas só em trechos ASCII, que não dependem da página de código do console.
 */
function runFolderCheck(sddl: string) {
    const fixture = `$ErrorActionPreference='Stop'
function Get-Acl { param([string]$LiteralPath); $acl=New-Object System.Security.AccessControl.DirectorySecurity; $acl.SetSecurityDescriptorSddlForm('${sddl}'.Replace('{eu}',[Security.Principal.WindowsIdentity]::GetCurrent().User.Value)); $acl }
function Test-Path { param([string]$LiteralPath,$PathType); [Console]::Out.WriteLine('PASTA_ACEITA'); $false }
${["New-Item", "Set-Acl", "Copy-Item", "Remove-Item", "Get-Service", "Stop-Service", "Start-Service", "Get-CimInstance", "Invoke-CimMethod"]
        .map(name => `function ${name} { throw 'NAO_DEVE_EXECUTAR' }`).join("\n")}
${script}`;
    return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(fixture, "utf16le").toString("base64")], {
        encoding: "utf8", windowsHide: true, timeout: 15_000,
    });
}

describe("checagem da pasta do SDK do WireSock no script do serviço", () => {
    it.each(notWritable)("%s não conta como escrita", (_name, rights) => {
        expect(rights & scriptWriteMask()).toBe(0);
    });

    it.each(writable)("%s conta como escrita", (_name, rights) => {
        expect(rights & scriptWriteMask()).not.toBe(0);
    });

    it("ignora só a ACE de herança para subpastas, compara o número dos direitos e mantém as identidades conferidas", () => {
        const start = script.indexOf("foreach($ace in $exeAcl.Access){");
        const end = script.indexOf("throw 'A pasta do WireSock é gravável pelo usuário");
        expect(start).toBeGreaterThan(0);
        expect(end).toBeGreaterThan(start);
        const loop = script.slice(start, end);
        expect(loop).toContain("if($ace.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow){ continue }");
        expect(loop).toContain("if((($ace.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) -and (($ace.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ObjectInherit) -eq 0)){ continue }");
        expect(loop).toContain("if((([int]$ace.FileSystemRights) -band $writeMask) -eq 0){ continue }");
        expect(loop).toContain("if($aceSid -eq $current -or $aceSid.Value -in @('S-1-1-0','S-1-5-11','S-1-5-32-545')){");
        // A máscara é um número, e não a soma de nomes de direitos. Na 2.0.22-beta-2, com FullControl na
        // soma, o RX de Users contava como escrita. O nome Write só aparece no acesso com que o script abre
        // o perfil novo que ele mesmo cria.
        expect(loop).not.toMatch(/FileSystemRights\]::/);
        expect(script.match(/FileSystemRights\]::\w+/g)).toEqual(["FileSystemRights]::Write"]);
        expect(script).toContain("[IO.FileStream]::new($new,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,");
    });

    // Com o SID como texto, o PowerShell 5.1 o trata como nome de conta e a regra falha (#506). Toda
    // regra recebe um SecurityIdentifier: o SYSTEM e o grupo Usuários criados do SID, e o dono, que a
    // função recebe já como SecurityIdentifier. O teste no Windows das funções roda essas regras.
    it("cria as regras de acesso da pasta e do perfil do serviço com SIDs explícitos", () => {
        const lines = script.split("\n").map(line => line.trim());
        const rule = (identity: string, rest: string) => `$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(${identity},${rest}))`;
        expect(lines.filter(line => line.includes("FileSystemAccessRule"))).toEqual([
            rule("$sid", "'FullControl',$all,'None','Allow'"),
            rule("$users", "'Traverse','None','None','Allow'"),
            rule("$users", "'ReadAttributes',$all,'None','Allow'"),
            rule("$sid", "'FullControl','Allow'"),
            rule("[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')", "'ReadAttributes','Allow'"),
        ]);
        expect(lines.filter(line => line.startsWith("foreach($sid in "))).toEqual([
            "foreach($sid in [Security.Principal.SecurityIdentifier]::new('S-1-5-18'),$owner){",
            "foreach($sid in [Security.Principal.SecurityIdentifier]::new('S-1-5-18'),$owner){",
        ]);
        expect(lines).toContain("$users=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')");
        expect(lines.filter(line => line.startsWith("function ") && line.includes("[Security.Principal.SecurityIdentifier]$owner"))).toEqual([
            "function Initialize-ServiceFolder([string]$dir,[Security.Principal.SecurityIdentifier]$owner,[string[]]$owners){",
            "function Write-ServiceProfile([string]$file,[byte[]]$data,[Security.Principal.SecurityIdentifier]$owner){",
        ]);
        // No serviço, o dono é o grupo dos Administradores, também como SecurityIdentifier.
        expect(lines).toContain("$admins=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')");
    });

    it.runIf(process.platform === "win32")("no PowerShell, aceita a pasta de Program Files e recusa a que dá escrita ao usuário", () => {
        const outcomes = folders.map(([name, sddl]) => {
            const result = runFolderCheck(sddl);
            expect(result.error).toBeUndefined();
            expect(result.status, result.stderr).toBe(1);
            expect(result.stderr).not.toContain("NAO_DEVE_EXECUTAR");
            const accepted = result.stdout.includes("PASTA_ACEITA");
            expect(result.stderr, name).toMatch(accepted ? /O perfil do servi/ : /A pasta do WireSock/);
            return [name, accepted];
        });
        expect(outcomes).toEqual(folders.map(([name, , accepted]) => [name, accepted]));
    }, 120_000);
});
