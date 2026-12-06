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
            // Como a worker de verdade: o código de saída do processo, ou o do erro do Node.
            const failure = error as { status?: number | null; code?: string | number };
            return { ran: true, stdout: null, error: { message: String(error), code: failure.status ?? failure.code } };
        }
    };
    return {
        runWireSockCommandOutsideMainThread: vi.fn(run),
        runWireSockSnapshotOutsideMainThread: vi.fn((script: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script])),
    };
});

import { parseWireSockSnapshot } from "../../goLiveBypass/vpn-snapshot";
import { runWireSockCommandOutsideMainThread } from "../../goLiveBypass/vpn-snapshot-worker";
import { formatAllowedApps, sanitizeWireGuardConfig, validateWireGuardConfig } from "../../goLiveBypass/vpn-types";
import { ensureStreamTunnelControl, PUBLISHED_SERVICE_PROFILE_FILE, PUBLISHED_SERVICE_PROFILE_VERSION, removeServiceProfileCopy, revokeStreamTunnelControl, SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, STREAM_TUNNEL_REVOKE_DENIED_EXIT, streamTunnelServiceConfigPath, stopOwnedWireSock, WINDOWS_COMMAND_INTERRUPTED, WIRESOCK_SLOT_EXIT, wireSockSearchRoots, type WireSockInspection } from "../../goLiveBypass/vpn-windows";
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
 * gravaria e sai com `sdsetExit`. Nenhum serviço é consultado nem alterado. As saídas são
 * conferidas só em trechos ASCII, que não dependem da página de código do console.
 */
async function runRevokeScript(script: string, dacl: string, sdsetExit = 0) {
    const { spawnSync } = await vi.importActual<typeof import("child_process")>("child_process");
    const command = `"C:\\Program Files\\WireSock Secure Connect\\sdk\\wiresock-client.exe" service -config "${PROTECTED_CONFIG}" -log-level info -network-lock disabled`;
    const fixture = `function Get-CimInstance { [PSCustomObject]@{ PathName='${command}' } }
function sc.exe { $global:LASTEXITCODE=0; if($args[0] -eq 'sdshow'){ ''; '${dacl}' } elseif($args[0] -eq 'sdset'){ [Console]::Out.WriteLine('SDSET ' + $args[2]); $global:LASTEXITCODE=${sdsetExit} } else { $global:LASTEXITCODE=1 } }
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

    describe("retomada só com o perfil que o script elevado publicou por último", () => {
        const config = path.resolve("fixture", "plugin-vpn", "wiresock-discord.conf");
        const record = path.join(path.dirname(config), PUBLISHED_SERVICE_PROFILE_FILE);
        const profile = "[Peer]\r\n#@ws:AllowedApps = Discord.exe";
        const digest = crypto.createHash("sha256").update(profile, "utf8").digest("hex");
        // "outro" é o perfil publicado antes de o Discord atualizar, de a rota mudar ou de um perfil novo.
        // "antigo" é o registro do mesmo perfil sem a versão, como as versões anteriores gravavam.
        const records = {
            mesmo: `${PUBLISHED_SERVICE_PROFILE_VERSION}:${digest}`,
            outro: `${PUBLISHED_SERVICE_PROFILE_VERSION}:${"f".repeat(64)}`,
            antigo: digest,
        };
        type Registro = keyof typeof records | "nenhum";

        interface Caso {
            name: string;
            options: { resumeExisting?: boolean; preferExisting?: boolean };
            record: Registro;
            resumeFails?: boolean;
            // A worker recebeu a retomada e parou sem responder: ela pode ter rodado.
            resumeInterrupted?: boolean;
            // A cópia do serviço no ProgramData não existe mais, apesar do registro.
            copyMissing?: boolean;
            publishFails?: boolean;
            resume: boolean;
            publish: boolean;
            rejects?: boolean;
            after: Registro;
        }

        // O serviço próprio confirmado e uma leitura que o Windows não completou.
        const own = { reliable: true, active: true, owned: true } as WireSockInspection;
        const unknown = { reliable: false, active: false, owned: false, reason: "fixture: estado desconhecido" } as WireSockInspection;

        /**
         * Compila startWireSockService e o registro da publicação com o disco e o PowerShell
         * simulados. O comando "elevated" é a publicação pelo script elevado; o resto, a retomada.
         * A retomada devolve a leitura do estado feita no mesmo script: `resumeRead` "vazia" é a
         * leitura que falhou depois do Start-Service, e "incompleta", a que veio sem estado definido.
         * As inspeções seguintes dão `inspections` na ordem, e a última se repete. A checagem do slot
         * antes da publicação só roda de verdade com `slotCheck`, e então usa a primeira inspeção.
         * `resumeExit` e `publishExit` são o código de saída do script que falha, e `resumeInspection`,
         * a leitura completa que a retomada devolve. Com `copyMissing`, a cópia do serviço no
         * ProgramData não existe.
         */
        function harness(fixture: {
            record: Registro; resumeFails?: boolean; resumeInterrupted?: boolean; publishInterrupted?: boolean; publishFails?: boolean; recordFails?: boolean; copyMissing?: boolean;
            resumeRead?: "vazia" | "incompleta"; inspections?: WireSockInspection[]; slotCheck?: boolean;
            resumeExit?: number; publishExit?: number; resumeInspection?: WireSockInspection;
        }) {
            const files = new Map<string, string>();
            if (fixture.record !== "nenhum") files.set(record, records[fixture.record]);
            const recordDuringPublish: Array<string | undefined> = [];
            const shell = vi.fn(async (_file: string, args: string[]) => {
                const elevated = args[0] === "elevated";
                if (elevated) recordDuringPublish.push(files.get(record));
                if (elevated ? fixture.publishInterrupted : fixture.resumeInterrupted) throw Object.assign(new Error("fixture: a worker parou"), { code: WINDOWS_COMMAND_INTERRUPTED });
                if (elevated ? fixture.publishFails : fixture.resumeFails) throw new Error("fixture: comando falhou");
                const exit = elevated ? fixture.publishExit : fixture.resumeExit;
                if (exit !== undefined) throw Object.assign(new Error("fixture: comando falhou"), { code: exit });
                return elevated || fixture.resumeRead === "vazia" ? "" : "leitura";
            });
            const inspections = fixture.inspections ?? [own];
            let inspected = 0;
            const inspectAsync = vi.fn(async () => inspections[Math.min(inspected++, inspections.length - 1)]);
            const missing = (file: string) => Object.assign(new Error(`fixture: ${path.basename(file)} não existe`), { code: "ENOENT" });
            const disk = {
                mkdirSync: vi.fn(),
                existsSync: vi.fn((file: string) => file === PROTECTED_CONFIG ? !fixture.copyMissing : files.has(file)),
                readFileSync: vi.fn((file: string) => {
                    const data = files.get(file);
                    if (data === undefined) throw missing(file);
                    return data;
                }),
                writeFileSync: vi.fn((file: string, data: string) => { files.set(file, String(data)); }),
                renameSync: vi.fn((from: string, to: string) => {
                    // Como a mensagem do Node, com os dois caminhos.
                    if (fixture.recordFails && to === record) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: "EPERM" });
                    const data = files.get(from);
                    if (data === undefined) throw missing(from);
                    files.delete(from);
                    files.set(to, data);
                }),
                rmSync: vi.fn((file: string) => { files.delete(file); }),
            };
            const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
            const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const names = ["startWireSockService", "serviceProfilePublication", "readPublishedServiceProfile", "writePublishedServiceProfile", "inspectWireSockUntilReliableAsync", "otherWireSockResidualError", "otherWireSockStartError", "ownWireSockBesideOther"];
            if (fixture.slotCheck) names.push("assertPluginServiceSlot");
            const javascript = ts.transpileModule(source.statements
                .filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
                .map(node => node.getText(source))
                .join("\n"), {
                compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
            }).outputText;
            const sandbox = {
                exports: {} as { startWireSockService: typeof import("../../goLiveBypass/vpn-windows").startWireSockService },
                Buffer, crypto, path, Date,
                process: { arch: "x64", pid: 1 },
                PUBLISHED_SERVICE_PROFILE_FILE,
                PUBLISHED_SERVICE_PROFILE_VERSION,
                isWindows: () => true,
                formatAllowedApps: () => "Discord.exe",
                validateWireGuardProfile: () => ({ valid: true }),
                inspectWireSockAsync: inspectAsync,
                wait: async () => {},
                WIRESOCK_INSPECTION_RETRIES: 6,
                ...fixture.slotCheck ? {} : { assertPluginServiceSlot: vi.fn() },
                ensureWireSockInstalled: async () => "fixture.exe",
                streamTunnelServiceConfigPath: () => PROTECTED_CONFIG,
                sanitizeWireGuardConfig: () => profile,
                fs: disk,
                resumeServiceScript: () => "resume",
                // A leitura fica dentro do script da retomada: anexada a ele, o comando deixa de ser "resume".
                wireSockSnapshotScript: () => "snapshot",
                VPN_SERVICE_NAMES: ["wiresock-client-service"],
                parseWireSockSnapshot: (output: string) => output ? { fixture: true } : null,
                inspectWireSock: () => fixture.resumeInspection ?? (fixture.resumeRead === "incompleta" ? unknown : own),
                serviceScript: () => "configure",
                elevatedPowerShellArgs: () => ["elevated"],
                runWindowsCommand: shell,
                WINDOWS_COMMAND_INTERRUPTED,
                WIRESOCK_SLOT_EXIT,
                logError: (error: Error) => error.message,
            };
            vm.runInNewContext(javascript, sandbox);
            const log = vi.fn();
            return {
                files, log, recordDuringPublish, inspectAsync,
                start: (options: Caso["options"]) => sandbox.exports.startWireSockService(config, "fixture", ["Discord.exe"], log, {
                    ...options, confirmedInspection: { reliable: true, active: false, owned: false } as WireSockInspection,
                }),
                resumes: () => shell.mock.calls.filter(([, args]) => args[0] !== "elevated").length,
                resumeScripts: () => shell.mock.calls
                    .filter(([, args]) => args[0] !== "elevated")
                    .map(([, args]) => Buffer.from(args[3], "base64").toString("utf16le")),
                publishes: () => shell.mock.calls.filter(([, args]) => args[0] === "elevated").length,
                staging: () => [...files.keys()].filter(name => name.endsWith(".tmp")),
            };
        }

        const casos: Caso[] = [
            // Mesmo perfil já publicado: retoma sem UAC e, se a retomada falhar, publica.
            { name: "reutiliza sem elevação o perfil já publicado", options: { preferExisting: true }, record: "mesmo", resume: true, publish: false, after: "mesmo" },
            { name: "configura quando o serviço ainda não está preparado", options: { preferExisting: true }, record: "mesmo", resumeFails: true, resume: true, publish: true, after: "mesmo" },
            { name: "retomada estrita retoma o perfil já publicado", options: { resumeExisting: true }, record: "mesmo", resume: true, publish: false, after: "mesmo" },
            { name: "mantém retomada estrita sem reconfiguração", options: { resumeExisting: true }, record: "mesmo", resumeFails: true, resume: true, publish: false, rejects: true, after: "mesmo" },
            // Sem resposta da worker, a retomada pode ter iniciado o serviço: publicar pediria outro UAC.
            { name: "retomada sem resposta da worker não publica de novo", options: { preferExisting: true }, record: "mesmo", resumeInterrupted: true, resume: true, publish: false, rejects: true, after: "mesmo" },
            // Perfil diferente do publicado ou sem registro: publica com elevação, sem tentar retomar.
            { name: "publica de novo um perfil diferente do publicado", options: { preferExisting: true }, record: "outro", resume: false, publish: true, after: "mesmo" },
            { name: "publica e registra o perfil quando não há registro (primeiro uso ou migração)", options: { preferExisting: true }, record: "nenhum", resume: false, publish: true, after: "mesmo" },
            // O registro de uma versão anterior não vale para a retomada, nem com o mesmo perfil: a
            // publicação passa uma vez pela conferência da pasta do ProgramData.
            { name: "publica de novo com o registro de uma versão anterior, ainda que o perfil seja o mesmo", options: { preferExisting: true }, record: "antigo", resume: false, publish: true, after: "mesmo" },
            { name: "retomada estrita recusa o registro de uma versão anterior sem elevar", options: { resumeExisting: true }, record: "antigo", resume: false, publish: false, rejects: true, after: "antigo" },
            { name: "retomada estrita recusa um perfil diferente do publicado sem elevar", options: { resumeExisting: true }, record: "outro", resume: false, publish: false, rejects: true, after: "outro" },
            // Sem a cópia do serviço não há retomada, ainda que o registro seja do perfil atual.
            { name: "publica de novo sem a cópia do serviço, ainda que o registro seja do perfil atual", options: { preferExisting: true }, record: "mesmo", copyMissing: true, resume: false, publish: true, after: "mesmo" },
            { name: "retomada estrita recusa sem a cópia do serviço, sem elevar", options: { resumeExisting: true }, record: "mesmo", copyMissing: true, resume: false, publish: false, rejects: true, after: "mesmo" },
            { name: "ativação pelo painel publica e registra o perfil", options: {}, record: "outro", resume: false, publish: true, after: "mesmo" },
            // A publicação que falha pode já ter trocado a cópia protegida: nenhum registro sobra.
            { name: "publicação que falha descarta o registro anterior", options: { preferExisting: true }, record: "outro", publishFails: true, resume: false, publish: true, rejects: true, after: "nenhum" },
            { name: "publicação que falha não registra o perfil que tentou publicar", options: {}, record: "mesmo", publishFails: true, resume: false, publish: true, rejects: true, after: "nenhum" },
        ];

        it.each(casos.map(caso => [caso.name, caso] as const))("%s", async (_name, { options, record: before, resumeFails, resumeInterrupted, copyMissing, publishFails, resume, publish, rejects, after }) => {
            const run = harness({ record: before, resumeFails, resumeInterrupted, copyMissing, publishFails });
            const operation = run.start(options);
            if (rejects) await expect(operation).rejects.toThrow("Não foi possível configurar/iniciar");
            else await expect(operation).resolves.toMatchObject({ executable: "fixture.exe", serviceReused: !publish });
            expect(run.resumes()).toBe(resume ? 1 : 0);
            // A leitura do estado vem do próprio script da retomada, e não anexada depois dele, onde
            // uma falha dela fazia a retomada que funcionou parecer falha.
            expect(run.resumeScripts()).toEqual(resume ? ["resume"] : []);
            expect(run.publishes()).toBe(publish ? 1 : 0);
            // O registro só entra depois de o script elevado terminar com sucesso.
            expect(run.recordDuringPublish).toEqual(publish ? [undefined] : []);
            expect(run.files.get(record)).toBe(after === "nenhum" ? undefined : records[after]);
            expect(run.staging()).toEqual([]);
            expect(run.inspectAsync).toHaveBeenCalledTimes(publish && !rejects ? 1 : 0);
        });

        it.each([
            ["sem o registro", "nenhum", false, "sem registro de publicação"],
            ["com o registro de uma versão anterior", "antigo", false, "registro inválido ou de outra versão"],
            ["com outro perfil publicado", "outro", false, "perfil mudou"],
            ["sem a cópia do serviço", "mesmo", true, "cópia do serviço ausente"],
        ] as const)("a publicação %s leva o motivo ao log", async (_name, before, copyMissing, motivo) => {
            const run = harness({ record: before, copyMissing });
            await expect(run.start({ preferExisting: true })).resolves.toMatchObject({ serviceReused: false });
            expect(run.log).toHaveBeenCalledWith("info", "perfil do serviço WireSock não é o último publicado; publicando com elevação", { motivo });
        });

        it("falha ao gravar o registro não interrompe a ativação; a próxima retomada só publica de novo", async () => {
            const run = harness({ record: "nenhum", recordFails: true });
            await expect(run.start({})).resolves.toMatchObject({ executable: "fixture.exe", serviceReused: false });
            expect(run.publishes()).toBe(1);
            expect(run.files.has(record)).toBe(false);
            expect(run.staging()).toEqual([]);
            // O log leva só o código: a mensagem do fs traria o caminho da pasta do usuário.
            expect(run.log).toHaveBeenCalledWith("warn", expect.stringContaining("registro do perfil publicado"), { codigo: "EPERM" });
            expect(JSON.stringify(run.log.mock.calls)).not.toContain(PUBLISHED_SERVICE_PROFILE_FILE);
            await expect(run.start({ preferExisting: true })).resolves.toMatchObject({ serviceReused: false });
            expect(run.resumes()).toBe(0);
            expect(run.publishes()).toBe(2);
        });

        // A retomada já iniciou o serviço: uma leitura que falha depois dela não leva à publicação com
        // UAC, que pararia e reiniciaria o serviço, e é refeita antes de virar erro.
        it.each([
            ["sem a leitura do script da retomada", "vazia"],
            ["com a leitura incompleta do script da retomada", "incompleta"],
        ] as const)("confirma a retomada com nova inspeção %s", async (_name, resumeRead) => {
            const run = harness({ record: "mesmo", resumeRead, inspections: [unknown, own] });
            await expect(run.start({ preferExisting: true })).resolves.toMatchObject({ executable: "fixture.exe", serviceReused: true });
            expect(run.resumes()).toBe(1);
            expect(run.publishes()).toBe(0);
            expect(run.inspectAsync).toHaveBeenCalledTimes(2);
            expect(run.log).not.toHaveBeenCalledWith("error", expect.anything(), expect.anything());
        });

        it("retomada que não se confirma falha sem publicar de novo e diz que o serviço foi iniciado", async () => {
            const run = harness({ record: "mesmo", resumeRead: "vazia", inspections: [unknown] });
            const error = await run.start({ preferExisting: true }).then(() => null, (failure: { message?: unknown; serviceStarted?: unknown }) => failure);
            expect(error?.message).toBe("O serviço WireSock não confirmou o perfil do plugin após a ativação.");
            expect(error?.serviceStarted).toBe(true);
            expect(run.resumes()).toBe(1);
            expect(run.publishes()).toBe(0);
            // A inspeção que repete leituras incompletas, até o limite dela.
            expect(run.inspectAsync).toHaveBeenCalledTimes(6);
            expect(run.log).toHaveBeenCalledWith("error", "WireSock não confirmou o perfil próprio após a ativação", { motivo: "fixture: estado desconhecido" });
        });

        // As mensagens da checagem do slot dizem ao usuário o que fazer. Dentro do catch da
        // ativação, elas viravam o aviso genérico de permissão de administrador.
        const occupied = { reliable: true, active: true, owned: false, origin: "external", reason: "fixture: WireSock externo" } as WireSockInspection;
        it.each([
            ["outro perfil no serviço depois de uma retomada que falhou", { preferExisting: true }, "mesmo", true, occupied, "O serviço WireSock já está registrado com outro perfil"],
            ["outro perfil no serviço na ativação pelo painel", {}, "mesmo", false, occupied, "O serviço WireSock já está registrado com outro perfil"],
            ["estado desconhecido antes de publicar um perfil novo", { preferExisting: true }, "outro", false, unknown, "Não foi possível confirmar o estado do serviço WireSock"],
        ] as const)("%s chega ao usuário, sem publicar", async (_name, options, before, resume, slot, message) => {
            const run = harness({ record: before, resumeFails: true, inspections: [slot], slotCheck: true });
            await expect(run.start(options)).rejects.toThrow(message);
            expect(run.resumes()).toBe(resume ? 1 : 0);
            expect(run.publishes()).toBe(0);
            // A checagem vem antes de mexer no registro, e só ela inspeciona.
            expect(run.files.get(record)).toBe(records[before]);
            expect(run.inspectAsync).toHaveBeenCalledTimes(1);
            // O motivo da retomada que falhou fica no log, porque o aviso leva o da checagem.
            if (resume) expect(run.log).toHaveBeenCalledWith("info", "retomada do serviço WireSock falhou; publicando com elevação", { erro: "fixture: comando falhou" });
        });

        it("retomada e publicação que falham levam os dois motivos ao log e a mensagem genérica ao usuário", async () => {
            const run = harness({ record: "mesmo", resumeFails: true, publishFails: true });
            await expect(run.start({ preferExisting: true })).rejects.toThrow("Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs.");
            expect(run.resumes()).toBe(1);
            expect(run.publishes()).toBe(1);
            expect(run.files.has(record)).toBe(false);
            expect(run.log.mock.calls).toEqual([
                ["info", "retomada do serviço WireSock falhou; publicando com elevação", { erro: "fixture: comando falhou" }],
                ["error", "falha ao iniciar o serviço WireSock", { erro: "fixture: comando falhou" }],
            ]);
        });

        type StartError = Error & { serviceStarted?: unknown; residual?: unknown };
        const failureOf = (operation: Promise<unknown>) => operation.then(() => null, (failure: StartError) => failure);
        const otherActive = "Outro WireSock está ativo. Desative-o antes de usar a VPN do plugin.";
        const leftBeside = "Outro WireSock está ativo, e o serviço do plugin ficou ligado ao lado dele. Desative o outro WireSock e use Restaurar rede.";

        // A retomada e o script elevado conferem outro WireSock logo antes e logo depois do início e
        // saem com um código próprio (3, 4 e 5, os de WIRESOCK_SLOT_EXIT). Ele não vira o aviso genérico
        // de permissão de administrador, e a retomada não passa à publicação com UAC, que encontraria o
        // mesmo WireSock ligado.
        const slotExits: Array<[string, number, string, boolean]> = [
            ["recusa antes do início", 3, otherActive, false],
            ["para o serviço de novo depois do início", 4, otherActive, false],
            ["não consegue parar o serviço depois do início", 5, leftBeside, true],
        ];

        it.each(slotExits)("retomada que %s dá o aviso de outro WireSock, sem publicar", async (_name, exit, message, residual) => {
            const run = harness({ record: "mesmo", resumeExit: exit });
            const error = await failureOf(run.start({ preferExisting: true }));
            expect(error?.message).toBe(message);
            // Só a saída que deixou o serviço ligado leva as marcas para quem chama manter o lock.
            expect(error?.residual === true).toBe(residual);
            expect(error?.serviceStarted === true).toBe(residual);
            expect(run.resumes()).toBe(1);
            expect(run.publishes()).toBe(0);
            expect(run.staging()).toEqual([]);
            expect(run.log.mock.calls).toEqual([["warn", "outro WireSock ativo ao iniciar o serviço do plugin", { codigo: exit, erro: "fixture: comando falhou" }]]);
        });

        it.each(slotExits)("publicação que %s dá o aviso de outro WireSock", async (_name, exit, message, residual) => {
            const run = harness({ record: "outro", publishExit: exit });
            const error = await failureOf(run.start({ preferExisting: true }));
            expect(error?.message).toBe(message);
            expect(error?.residual === true).toBe(residual);
            expect(error?.serviceStarted === true).toBe(residual);
            expect(run.resumes()).toBe(0);
            expect(run.publishes()).toBe(1);
            expect(run.files.has(record)).toBe(false);
            expect(run.log).toHaveBeenCalledWith("warn", "outro WireSock ativo ao iniciar o serviço do plugin", { codigo: exit, erro: "fixture: comando falhou" });
            expect(run.log).not.toHaveBeenCalledWith("error", "falha ao iniciar o serviço WireSock", expect.anything());
        });

        it("retomada sem resposta da worker diz que o serviço pode ter sido iniciado", async () => {
            const run = harness({ record: "mesmo", resumeInterrupted: true });
            const error = await failureOf(run.start({ preferExisting: true }));
            expect(error?.message).toBe("Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs.");
            expect(error?.serviceStarted).toBe(true);
            expect(error?.residual).toBeUndefined();
            expect(run.publishes()).toBe(0);
        });

        // A worker parou sem responder à publicação, mas o script elevado segue rodando e pode iniciar
        // o serviço depois disso.
        it("publicação sem resposta da worker diz que o serviço pode ter sido iniciado", async () => {
            const run = harness({ record: "outro", publishInterrupted: true });
            const error = await failureOf(run.start({ preferExisting: true }));
            expect(error?.message).toBe("Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs.");
            expect(error?.serviceStarted).toBe(true);
            expect(error?.residual).toBeUndefined();
            expect(run.resumes()).toBe(0);
            expect(run.publishes()).toBe(1);
            expect(run.files.has(record)).toBe(false);
        });

        it("publicação que não se confirma diz que o serviço pode ter sido iniciado", async () => {
            const run = harness({ record: "outro", inspections: [unknown] });
            const error = await failureOf(run.start({ preferExisting: true }));
            expect(error?.message).toBe("O serviço WireSock não confirmou o perfil do plugin após a ativação.");
            expect(error?.serviceStarted).toBe(true);
            expect(error?.residual).toBeUndefined();
            expect(run.publishes()).toBe(1);
        });

        // A leitura depois do início mostra o serviço do plugin ao lado de outro WireSock: ele ficou
        // ligado, e o erro leva `residual` para quem chama manter o lock.
        const beside = {
            reliable: true, active: true, owned: false, origin: "mixed", reason: "fixture: WireSock próprio e externo",
            services: ["wiresock-client-service"], processIds: [4242, 5151], managedServices: [], managedProcessIds: [],
            ownServices: ["wiresock-client-service"], ownProcessIds: [4242],
        } as WireSockInspection;
        it.each([
            ["na leitura da retomada", "mesmo", true],
            ["na inspeção depois da publicação", "outro", false],
        ] as const)("serviço próprio ao lado de outro WireSock %s falha com residual", async (_name, before, resume) => {
            const run = harness(resume ? { record: before, resumeInspection: beside } : { record: before, inspections: [beside] });
            const error = await failureOf(run.start({ preferExisting: true }));
            expect(error?.message).toBe(leftBeside);
            expect(error?.residual).toBe(true);
            expect(error?.serviceStarted).toBe(true);
            expect(run.resumes()).toBe(resume ? 1 : 0);
            expect(run.publishes()).toBe(resume ? 0 : 1);
            expect(run.log).toHaveBeenCalledWith("error", "serviço WireSock próprio ficou ativo ao lado de outro WireSock", { motivo: "fixture: WireSock próprio e externo" });
        });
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
        expect(await ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", vi.fn())).toBe("ok");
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
        expect(await ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", vi.fn())).toBe("failed");
        expect(vi.mocked(execFileSync).mock.calls).toHaveLength(1);
    });

    it("permissão negada não é apresentada como controle preparado", async () => {
        vi.mocked(execFileSync).mockImplementation(((file: string) => {
            if (file === "whoami.exe") return '"fixture","S-1-5-21-1-2-3-4"';
            throw new Error("fixture: permissão negada");
        }) as never);
        expect(await ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", vi.fn())).toBe("failed");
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

    /** O script de revogação que foi para o PowerShell sem elevação. */
    const revokeScript = () => {
        const [, args] = vi.mocked(execFileSync).mock.calls.find(([file, args]) => file === "powershell.exe" && args?.[2] === "-EncodedCommand")!;
        return Buffer.from(args![3] as string, "base64").toString("utf16le");
    };

    // Sem elevação, o script só sai com o código que leva ao UAC quando o usuário tem a permissão e o
    // Windows nega o sdset (o sc.exe sai com 5, acesso negado). Sem a permissão, sai com 0 antes do sdset.
    it("o script de revogação sai com 0 sem a permissão do usuário e com o código do UAC só no sdset negado", async () => {
        expect(await revokeStreamTunnelControl(vi.fn(), PROTECTED_CONFIG)).toBe(true);
        const script = revokeScript();
        const noGrant = script.indexOf("  if(($granted -band $mask) -eq 0){ exit 0 }\n");
        const sdset = script.indexOf("  & sc.exe sdset $name $updatedSddl\n");
        expect(noGrant).toBeGreaterThan(0);
        expect(sdset).toBeGreaterThan(noGrant);
        expect(script.slice(sdset).split("\n").slice(1, 3)).toEqual([
            `  if($LASTEXITCODE -eq 5){ exit ${STREAM_TUNNEL_REVOKE_DENIED_EXIT} }`,
            "  if($LASTEXITCODE -ne 0){ throw 'Não consegui revogar o controle automático do túnel' }",
        ]);
        // O código do UAC não se confunde com a saída das outras falhas do script.
        expect(STREAM_TUNNEL_REVOKE_DENIED_EXIT).not.toBe(0);
        expect(STREAM_TUNNEL_REVOKE_DENIED_EXIT).not.toBe(1);
    });

    it.runIf(process.platform === "win32")("no PowerShell, a revogação sai com 0 sem a permissão do usuário e com o código do UAC só no sdset negado", async () => {
        expect(await revokeStreamTunnelControl(vi.fn(), PROTECTED_CONFIG)).toBe(true);
        const script = revokeScript();
        const granted = `${SERVICE_DEFAULT_DACL}(A;;CCLCRPWP;;;S-1-5-21-1-2-3-4)`;
        const cases: Array<[string, string, number, number, boolean]> = [
            ["usuário sem a permissão", SERVICE_DEFAULT_DACL, 5, 0, false],
            ["sdset negado", granted, 5, STREAM_TUNNEL_REVOKE_DENIED_EXIT, true],
            ["sdset com outra falha", granted, 87, 1, true],
        ];
        for (const [name, dacl, sdsetExit, expected, sdsetCalled] of cases) {
            const result = await runRevokeScript(script, dacl, sdsetExit);
            expect(result.error, name).toBeUndefined();
            expect(result.status, `${name}: ${result.stderr}`).toBe(expected);
            expect(result.stdout.includes("SDSET "), name).toBe(sdsetCalled);
        }
    }, 120_000);

    it.each([
        ["preparar", (log: () => void) => ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", log), "não consegui preparar o controle automático do túnel", "failed"],
        ["revogar", (log: () => void) => revokeStreamTunnelControl(log, PROTECTED_CONFIG), "não consegui revogar o controle automático do túnel", false],
    ] as const)("ao %s o controle, script sem resposta da worker não abre o UAC", async (_name, operation, message, failed) => {
        const worker = vi.mocked(runWireSockCommandOutsideMainThread);
        const original = worker.getMockImplementation()!;
        // A worker recebe o script sem elevação e para sem responder. O Start-Process -Verb RunAs, se
        // chegasse a ela, daria certo.
        worker.mockClear();
        worker.mockImplementation(async (file, args, timeoutMs) => args.includes("-EncodedCommand")
            ? { ran: false, reason: "interrupted" }
            : original(file, args, timeoutMs));
        try {
            const log = vi.fn();
            expect(await operation(log)).toBe(failed);
            expect(worker.mock.calls.map(([file, args]) => `${file} ${args[0]}`)).toEqual(["whoami.exe /user", "powershell.exe -NoProfile"]);
            expect(worker.mock.calls.some(([, args]) => args.some(arg => arg.includes("-Verb RunAs")))).toBe(false);
            expect(log).toHaveBeenCalledWith("warn", message, { erro: expect.stringContaining("EWORKERINTERRUPTED") });
        } finally {
            worker.mockImplementation(original);
        }
    });

    /**
     * Sem elevação, o script do controle não consegue editar a DACL do serviço e sai com `denied`: 1
     * no da permissão e STREAM_TUNNEL_REVOKE_DENIED_EXIT no da revogação. A tentativa elevada sai
     * com `exit`, o código do powershell.exe, ou dá certo quando é null.
     */
    function elevationExits(exit: number | null, denied = 1) {
        vi.mocked(execFileSync).mockImplementation(((file: string, args: string[]) => {
            if (file === "whoami.exe") return '"fixture","S-1-5-21-1-2-3-4"';
            if (file === "powershell.exe" && args[2] === "-EncodedCommand") throw Object.assign(new Error("fixture: sdset negado"), { status: denied });
            if (file === "powershell.exe" && args[2] === "-Command" && args[3].includes("-Verb RunAs")) {
                if (exit === null) return "";
                throw Object.assign(new Error(`fixture: elevação saiu com ${exit}`), { status: exit });
            }
            throw new Error(`fixture: comando inesperado ${file}`);
        }) as never);
    }

    const elevatedCommands = () => vi.mocked(execFileSync).mock.calls
        .filter(([file, args]) => file === "powershell.exe" && args?.[2] === "-Command" && String(args[3]).includes("-Verb RunAs"))
        .map(([, args]) => String(args![3]));

    /**
     * O UAC recusado é uma falha do Start-Process que só encerra a instrução: fora de um try,
     * `exit $p.ExitCode` com `$p` nulo saía com 0 e a recusa contava como sucesso.
     */
    function expectDeclineHandled(command: string) {
        expect(command.startsWith("try { $p=Start-Process -FilePath ")).toBe(true);
        expect(command).toContain(" -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop; if($null -eq $p){ exit 1223 }; exit [int]$p.ExitCode } catch { ");
        expect(command).toContain("$declined=(New-Object ComponentModel.Win32Exception 1223).Message");
        expect(command).toContain("if($_.Exception.GetBaseException().NativeErrorCode -eq 1223 -or ($declined -and $_.Exception.Message.Contains($declined))){ exit 1223 }");
        expect(command.endsWith("[Console]::Error.WriteLine($_.Exception.Message); exit 1 }")).toBe(true);
        expect(command).not.toMatch(/exit \$p\.ExitCode/);
    }

    const controlOperations = [
        ["preparar", (log: () => void) => ensureStreamTunnelControl("C:\\fixture\\wiresock-discord.conf", log), { ok: "ok", declined: "declined", failed: "failed" }, 1],
        ["revogar", (log: () => void) => revokeStreamTunnelControl(log, PROTECTED_CONFIG), { ok: true, declined: false, failed: false }, STREAM_TUNNEL_REVOKE_DENIED_EXIT],
    ] as const;

    it.each(controlOperations)("ao %s o controle, o UAC recusado não conta como sucesso", async (_name, operation, results, denied) => {
        elevationExits(1223, denied);
        const log = vi.fn();
        expect(await operation(log)).toBe(results.declined);
        expect(log).toHaveBeenCalledWith("warn", "elevação do WireSock recusada no UAC", { codigo: 1223 });
        expect(log).not.toHaveBeenCalledWith("warn", "operação elevada do WireSock falhou", expect.anything());
        const commands = elevatedCommands();
        expect(commands).toHaveLength(1);
        expectDeclineHandled(commands[0]);
    });

    it.each(controlOperations)("ao %s o controle, a elevação que falha por outro motivo continua falha, com o código no log", async (_name, operation, results, denied) => {
        elevationExits(1, denied);
        const log = vi.fn();
        expect(await operation(log)).toBe(results.failed);
        expect(log).toHaveBeenCalledWith("warn", "operação elevada do WireSock falhou", { erro: expect.stringContaining("fixture: elevação saiu com 1"), codigo: 1 });
        expect(log).not.toHaveBeenCalledWith("warn", "elevação do WireSock recusada no UAC", expect.anything());
    });

    it.each(controlOperations)("ao %s o controle, a elevação aceita dá certo com o mesmo script", async (_name, operation, results, denied) => {
        elevationExits(null, denied);
        const worker = vi.mocked(runWireSockCommandOutsideMainThread);
        worker.mockClear();
        const log = vi.fn();
        expect(await operation(log)).toBe(results.ok);
        const commands = elevatedCommands();
        expect(commands).toHaveLength(1);
        expectDeclineHandled(commands[0]);
        const [, unelevated] = vi.mocked(execFileSync).mock.calls.find(([file, args]) => file === "powershell.exe" && args?.[2] === "-EncodedCommand")!;
        expect(commands[0]).toContain(`-FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${String(unelevated![3])}') `);
        expect(log).not.toHaveBeenCalled();
        // O prazo da tentativa elevada, que inclui a resposta ao UAC, continua de 30 s aqui.
        expect(worker.mock.calls.filter(([, args]) => args.includes("-Command")).map(([, , timeoutMs]) => timeoutMs)).toEqual([30_000]);
    });

    // A revogação sem elevação que falha por outro motivo não mostra que a permissão existe: vai para
    // o log, sem UAC, e quem chama mantém a permissão marcada para a próxima ação do usuário.
    it.each([
        ["o script falha antes do sdset", { status: 1 }],
        ["o script passa do prazo", { code: "ETIMEDOUT" }],
    ] as const)("ao revogar o controle, sem UAC quando %s", async (_name, failure) => {
        vi.mocked(execFileSync).mockImplementation(((file: string, args: string[]) => {
            if (file === "whoami.exe") return '"fixture","S-1-5-21-1-2-3-4"';
            if (file === "powershell.exe" && args[2] === "-EncodedCommand") throw Object.assign(new Error("fixture: revogação sem elevação falhou"), failure);
            // A elevação, se viesse, daria certo.
            return "";
        }) as never);
        const log = vi.fn();
        expect(await revokeStreamTunnelControl(log, PROTECTED_CONFIG)).toBe(false);
        expect(elevatedCommands()).toEqual([]);
        expect(log).toHaveBeenCalledWith("warn", "não consegui revogar o controle automático do túnel", { erro: expect.stringContaining("fixture: revogação sem elevação falhou") });
    });

    // A remoção da cópia do ProgramData no logout usa o mesmo pedido de elevação: só a saída de quem
    // achou a cópia leva ao UAC, que roda o mesmo script.
    it.each([
        ["sem a cópia, não pede o UAC", 0, null, "ok", 0],
        ["com uma falha sem elevação, não pede o UAC", 1, null, "failed", 0],
        ["com o UAC recusado, a cópia fica", SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, 1223, "declined", 1],
        ["com a elevação que falha, a cópia fica", SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, 1, "failed", 1],
        ["com a elevação aceita, roda o mesmo script", SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, null, "ok", 1],
    ] as const)("ao apagar a cópia do perfil no logout, %s", async (_name, unelevated, elevated, result, prompts) => {
        vi.mocked(execFileSync).mockImplementation(((file: string, args: string[]) => {
            if (file === "powershell.exe" && args[2] === "-EncodedCommand") {
                if (unelevated === 0) return "";
                throw Object.assign(new Error("fixture: remoção sem elevação"), { status: unelevated });
            }
            if (file === "powershell.exe" && args[2] === "-Command" && args[3].includes("-Verb RunAs")) {
                if (elevated === null) return "";
                throw Object.assign(new Error(`fixture: elevação saiu com ${elevated}`), { status: elevated });
            }
            throw new Error(`fixture: comando inesperado ${file}`);
        }) as never);
        const worker = vi.mocked(runWireSockCommandOutsideMainThread);
        worker.mockClear();
        const log = vi.fn();
        expect(await removeServiceProfileCopy(log, PROTECTED_CONFIG)).toBe(result);
        const commands = elevatedCommands();
        expect(commands).toHaveLength(prompts);
        // A tentativa elevada inclui a resposta ao UAC e tem o mesmo prazo da publicação.
        expect(worker.mock.calls.map(([, args, timeoutMs]) => [args[2], timeoutMs])).toEqual(prompts
            ? [["-EncodedCommand", 30_000], ["-Command", 120_000]]
            : [["-EncodedCommand", 30_000]]);
        const [, unelevatedArgs] = vi.mocked(execFileSync).mock.calls.find(([file, args]) => file === "powershell.exe" && args?.[2] === "-EncodedCommand")!;
        expect(Buffer.from(String(unelevatedArgs![3]), "base64").toString("utf16le")).toContain("function Remove-ServiceProfile(");
        if (prompts) {
            expectDeclineHandled(commands[0]);
            expect(commands[0]).toContain(`-FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${String(unelevatedArgs![3])}') `);
        }
    });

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

    /**
     * Pausa do serviço próprio com o script saindo com `exit`. As leituras do estado depois dele
     * mostram o serviço parado a partir da leitura `stoppedAt` ou, com `foreign`, com outro perfil.
     * Devolve o resultado, as leituras e o tempo esperado até ele, com o relógio simulado.
     */
    async function pauseExiting(exit: number, fixture: { stoppedAt?: number; foreign?: boolean } = {}) {
        const config = "C:\\fixture\\wiresock-discord.conf";
        const command = `"C:\\fixture\\wiresock-client.exe" service -config "${fixture.foreign ? "C:\\fixture\\outro.conf" : config}"`;
        let readings = 0;
        vi.mocked(execFileSync).mockImplementation(((file: string, args: string[]) => {
            const script = String(args?.[3] ?? "");
            if (file === "powershell.exe" && script.includes("sc.exe stop")) throw Object.assign(new Error("fixture: pausa falhou"), { status: exit });
            if (file === "powershell.exe" && script.includes("ConvertTo-Json")) {
                const running = ++readings < (fixture.stoppedAt ?? Infinity);
                return JSON.stringify({
                    services: [
                        { name: "wiresock-client-service", state: running ? "Running" : "Stopped", command, processId: running ? 4242 : 0 },
                        { name: "wiresock-pro-client-service", state: "Missing", command: null, processId: 0 },
                    ],
                    processes: running ? [{ pid: 4242, commandLine: command }] : [],
                });
            }
            throw new Error(`fixture: comando inesperado ${file}`);
        }) as never);
        const own: WireSockInspection = { active: true, owned: true, reliable: true, origin: "plugin", services: ["wiresock-client-service"], processIds: [4242], managedServices: [], managedProcessIds: [], reason: null };
        const log = vi.fn();
        vi.useFakeTimers();
        try {
            const started = Date.now();
            const result = stopOwnedWireSock(config, log, own, { serviceOnly: true }).then(cleanup => ({ cleanup, waited: Date.now() - started }));
            await vi.advanceTimersByTimeAsync(30_000);
            return { ...await result, readings, log };
        } finally {
            vi.useRealTimers();
        }
    }

    it.each([
        ["o sc.exe stop negado", false, "O WireSock próprio ainda permanece ativo.", "limpeza deixou resíduo WireSock próprio"],
        ["o serviço já em outro perfil", true, "WireSock externo já está ativo fora do GoLiveBypass.", "limpeza encontrou WireSock externo na leitura final"],
    ])("pausa que nem pediu a parada, com %s, fica só com a leitura final", async (_name, foreign, error, message) => {
        const { cleanup, waited, readings, log } = await pauseExiting(2, { foreign });
        expect(cleanup.stopped).toBe(false);
        expect(cleanup.error).toBe(error);
        expect(readings).toBe(1);
        expect(waited).toBe(0);
        expect(log).toHaveBeenCalledWith("error", message, expect.anything());
    });

    it("pausa que pediu a parada segue lendo o estado até o serviço parar, e a que não pediu, não", async () => {
        // 1: a parada foi pedida e não se confirmou no prazo do script. O serviço para na 3ª leitura.
        const requested = await pauseExiting(1, { stoppedAt: 3 });
        expect(requested.cleanup.stopped, requested.cleanup.error).toBe(true);
        expect(requested.readings).toBe(3);
        expect(requested.waited).toBe(1_500);
        // 2: nada foi pedido. Um serviço que pararia depois, por outro motivo, não é esperado.
        const refused = await pauseExiting(2, { stoppedAt: 3 });
        expect(refused.cleanup.stopped).toBe(false);
        expect(refused.readings).toBe(1);
        expect(refused.waited).toBe(0);
    });

    it.each([
        ["o motivo", "Falha ao solicitar parada do serviço WireSock\r\n", "[powershell.exe exit=1] Falha ao solicitar parada do serviço WireSock"],
        ["um segredo, oculto,", "PrivateKey = c2VncmVkby1kby10ZXN0ZQ==\r\n", "[powershell.exe exit=1] PrivateKey = <redacted>"],
    ])("pausa que falha leva ao log %s do stderr, sem o comando", async (_name, stderr, erro) => {
        vi.useFakeTimers();
        // O script da pausa leva o perfil, na pasta do usuário: a falha vem com o eco dele, como a do Node.
        const config = "C:\\Users\\fixture-user\\AppData\\Local\\GoLiveBypass\\plugin-vpn\\wiresock-discord.conf";
        vi.mocked(runWireSockCommandOutsideMainThread).mockImplementationOnce(async (file, args) => ({
            ran: true, stdout: null, error: { message: `Command failed: ${[file, ...args].join(" ")}`, code: 1, stderr },
        }));
        const own: WireSockInspection = { active: true, owned: true, reliable: true, origin: "plugin", services: ["wiresock-client-service"], processIds: [4242], managedServices: [], managedProcessIds: [], reason: null };
        const log = vi.fn();
        const result = stopOwnedWireSock(config, log, own, { serviceOnly: true });
        await vi.runAllTimersAsync();
        await result;
        expect(log).toHaveBeenCalledWith("warn", "não consegui pausar o serviço WireSock sem elevação", { erro });
    });
});

describe("conferência da retomada antes da permissão do AST", () => {
    const config = path.resolve("fixture", "plugin-vpn", "wiresock-discord.conf");
    const record = path.join(path.dirname(config), PUBLISHED_SERVICE_PROFILE_FILE);
    const profile = `[Interface]
PrivateKey = EJmruxrw1y1dxNMn/MwWNjqh6RdtbrrajBqlnlxjoFw=
Address = 10.2.0.2/32
[Peer]
PublicKey = VIsNLxZusibbokXCLvUmRHmYhdIEUsWm+vGHoEvWd20=
AllowedIPs = 0.0.0.0/0
Endpoint = test.invalid:51820
`;
    const discord = [String.raw`C:\Users\fixture\AppData\Local\Discord\app-1.0.9000\Discord.exe`];
    const rootSdk = String.raw`C:\Program Files\WireSock Secure Connect\wiresock-client.exe`;
    const sdk = String.raw`C:\Program Files\WireSock Secure Connect\sdk\wiresock-client.exe`;
    const command = (executable = sdk, configPath = PROTECTED_CONFIG, flags = "-log-level info -network-lock disabled") => `"${executable}" service -config "${configPath}" ${flags}`;
    /** O SHA-256 do perfil `raw` para `apps` como o serviço o lê. */
    const digestOf = (raw: string, apps: string[]) => crypto.createHash("sha256").update(sanitizeWireGuardConfig(raw, formatAllowedApps(apps)), "utf8").digest("hex");
    /** O registro que a publicação de `raw` para `apps` grava: a versão da publicação e o SHA-256. */
    const published = (raw: string, apps: string[]) => `${PUBLISHED_SERVICE_PROFILE_VERSION}:${digestOf(raw, apps)}`;
    /** A leitura do serviço do plugin como o script de snapshot a devolve. */
    const snapshot = (service: { state: string; command: string | null }) => JSON.stringify({ services: [{ name: "wiresock-client-service", processId: 0, ...service }], processes: [] });

    /**
     * Compila a conferência com o disco e o PowerShell simulados. O registro tem a publicação de
     * `profile` para `discord`, ou `record`, e null é sem registro. `sdks` são os executáveis do SDK
     * nas pastas aceitas, e `read`, a resposta da leitura do serviço. Com `copyMissing`, a cópia do
     * serviço no ProgramData não existe.
     */
    function harness(fixture: { record?: string | null; sdks?: string[]; read?: () => string; windows?: boolean; copyMissing?: boolean } = {}) {
        const files = new Map<string, string>();
        if (fixture.record !== null) files.set(record, fixture.record ?? published(profile, discord));
        const read = vi.fn(async (_file: string, _args: string[], _timeoutMs: number, _options?: { readOnly?: boolean }) =>
            (fixture.read ?? (() => snapshot({ state: "Stopped", command: command() })))());
        const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
        const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const names = ["streamTunnelServiceResumable", "serviceProfilePublication", "readPublishedServiceProfile", "pluginServiceCommand", "wireSockSnapshotScript", "quotePowerShell"];
        const javascript = ts.transpileModule(source.statements
            .filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
            .map(node => node.getText(source))
            .join("\n"), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText;
        const sandbox = {
            exports: {} as { streamTunnelServiceResumable: typeof import("../../goLiveBypass/vpn-windows").streamTunnelServiceResumable },
            crypto, path,
            process: { arch: "x64" },
            PUBLISHED_SERVICE_PROFILE_FILE,
            PUBLISHED_SERVICE_PROFILE_VERSION,
            isWindows: () => fixture.windows ?? true,
            validateWireGuardProfile: validateWireGuardConfig,
            formatAllowedApps,
            sanitizeWireGuardConfig,
            parseWireSockSnapshot,
            streamTunnelServiceConfigPath: () => PROTECTED_CONFIG,
            candidatePairs: () => (fixture.sdks ?? [rootSdk, sdk]).map(executable => ({ executable, booster: path.win32.join(path.win32.dirname(executable), "wgbooster.dll") })),
            fs: {
                existsSync: (name: string) => name === PROTECTED_CONFIG ? !fixture.copyMissing : files.has(name),
                readFileSync: (name: string) => {
                    const data = files.get(name);
                    if (data === undefined) throw Object.assign(new Error(`fixture: ${path.basename(name)} não existe`), { code: "ENOENT" });
                    return data;
                },
            },
            runWindowsCommand: read,
        };
        vm.runInNewContext(javascript, sandbox);
        return { read, resumable: (raw = profile, apps = discord) => sandbox.exports.streamTunnelServiceResumable(config, raw, apps) };
    }

    it.each([
        ["na pasta do SDK", sdk],
        ["na raiz do WireSock", rootSdk],
    ])("retomaria o serviço parado registrado com o comando da retomada, com o SDK %s, depois de uma leitura sem elevação", async (_name, executable) => {
        const run = harness({ read: () => snapshot({ state: "Stopped", command: command(executable) }) });
        await expect(run.resumable()).resolves.toBe(true);
        expect(run.read).toHaveBeenCalledOnce();
        const [file, args, timeoutMs, options] = run.read.mock.calls[0];
        expect([file, args.slice(0, 3), timeoutMs, options]).toEqual(["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command"], 8000, { readOnly: true }]);
        // Só a leitura do serviço do plugin: nada é iniciado, parado ou alterado.
        expect(args[3]).toContain("Get-CimInstance Win32_Service");
        expect(args[3]).toContain("wiresock-client-service");
        expect(args[3]).not.toContain("wiresock-pro-client-service");
        expect(args[3]).not.toMatch(/RunAs|Start-Service|Stop-Service|sdset|Invoke-CimMethod/);
    });

    const changed = profile.replace("test.invalid", "outro.invalid");
    const otherDiscord = [String.raw`C:\Users\fixture\AppData\Local\DiscordPTB\app-1.0.9000\DiscordPTB.exe`];
    it.each([
        ["sem o registro da publicação", { record: null }, profile, discord],
        ["com o perfil mudado depois da última publicação", {}, changed, discord],
        ["com o AllowedApps mudado depois da última publicação", {}, profile, otherDiscord],
        ["com um registro ilegível", { record: "registro" }, profile, discord],
        ["com o registro de uma versão anterior, só com o SHA-256", { record: digestOf(profile, discord) }, profile, discord],
        ["com o registro de outra versão", { record: `${PUBLISHED_SERVICE_PROFILE_VERSION + 1}:${digestOf(profile, discord)}` }, profile, discord],
        ["sem a cópia do serviço no ProgramData", { copyMissing: true }, profile, discord],
        ["sem o SDK numa das pastas aceitas", { sdks: [] }, profile, discord],
        // O registro é do mesmo texto: só a validação recusa.
        ["com um perfil inválido", { record: published("[Peer]", discord) }, "[Peer]", discord],
        ["fora do Windows", { windows: false }, profile, discord],
    ])("não retomaria %s, e o serviço nem é lido", async (_name, fixture, raw, apps) => {
        const run = harness(fixture);
        await expect(run.resumable(raw, apps)).resolves.toBe(false);
        expect(run.read).not.toHaveBeenCalled();
    });

    it.each([
        ["sem o serviço", () => snapshot({ state: "Missing", command: null })],
        ["com o serviço registrado para outro perfil", () => snapshot({ state: "Stopped", command: command(sdk, String.raw`C:\fixture\outro.conf`) })],
        ["com o serviço registrado para outro executável", () => snapshot({ state: "Stopped", command: command(String.raw`C:\fixture\wiresock-client.exe`) })],
        ["com outras opções no comando do serviço", () => snapshot({ state: "Stopped", command: command(sdk, PROTECTED_CONFIG, "-log-level debug -network-lock disabled") })],
        ["com o comando do serviço em outra caixa", () => snapshot({ state: "Stopped", command: command().replace("-config", "-Config") })],
        ["com a leitura incompleta", () => JSON.stringify({ services: [], processes: [] })],
        ["com uma resposta que não é a leitura", () => "fixture"],
        ["quando a leitura falha", () => { throw Object.assign(new Error("fixture: a leitura falhou"), { code: 1 }); }],
    ])("não retomaria %s", async (_name, read) => {
        const run = harness({ read });
        await expect(run.resumable()).resolves.toBe(false);
        expect(run.read).toHaveBeenCalledOnce();
    });
});
