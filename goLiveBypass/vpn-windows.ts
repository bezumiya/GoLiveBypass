/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { execFile, execFileSync } from "child_process";
import crypto from "crypto";
import { promises as dns } from "dns";
import fs from "fs";
import https from "https";
import os from "os";
import path from "path";

import {
    formatAllowedApps,
    safeDiagnosticDetail,
    sanitizeWireGuardConfig,
    validateWireGuardConfig,
    VPN_SERVICE_NAMES,
    type WireGuardConfigValidation,
} from "./vpn-types";
import { parseWireSockSnapshot, type WireSockSnapshot } from "./vpn-snapshot";
import { runWireSockCommandOutsideMainThread, runWireSockSnapshotOutsideMainThread, type WireSockCommandFailure, type WireSockSnapshotRun } from "./vpn-snapshot-worker";

// 3.8.2.1 corrige o checksum TCP de fragmentos IPv4 recebidos (wiresock/WireSockUI#168);
// também é o mínimo aceito, então uma instalação anterior é trocada pelo instalador fixado.
export const WIRESOCK_VERSION = "3.8.2.1";
const WIRESOCK_DOWNLOAD = `https://wiresock.net/_api/download-release.php?product=wiresock-secure-connect-sdk&platform=x64&version=${WIRESOCK_VERSION}&channel=winget`;
const WIRESOCK_INSTALLER_SHA256 = "3fa1ca6e595ff64ee638ccda8c14c8c5c6b65099130c4345f94464bcc3a0469c";
const WIRESOCK_DRIVER_NAMES = ["ndiswgc", "ndiswg", "NDISRD"] as const;
const WIRESOCK_EXECUTABLE = "wiresock-client.exe";
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;

/**
 * Perfil que o serviço WireSock lê ao iniciar. Fica fora do perfil do usuário porque o
 * serviço roda como SYSTEM: quem pode escrever no arquivo pode trocar a rota do computador
 * ou executar PostUp como SYSTEM. A pasta é criada com ACL restrita pelo script elevado.
 */
export function streamTunnelServiceConfigPath(env: NodeJS.ProcessEnv = process.env): string {
    const programData = env.ProgramData || env.PROGRAMDATA || "C:\\ProgramData";
    return path.win32.join(programData, "GoLiveBypass", "wiresock-discord.conf");
}

export type WireSockLogger = (level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) => void;

export interface WireSockCandidate {
    executable: string;
    booster: string;
    executableVersion: string;
    boosterVersion: string;
}

export interface WireSockInspection {
    active: boolean;
    owned: boolean;
    reliable: boolean;
    services: string[];
    processIds: number[];
    reason: string | null;
    /** Origem agregada dos recursos ativos: só faz sentido com `reliable && active`. */
    origin: WireSockOrigin;
    /** Serviços ativos cuja config aponta para o GoLiveBypass (plugin ou GUI). */
    managedServices: string[];
    /** PIDs ativos cuja config aponta para o GoLiveBypass (plugin ou GUI). */
    managedProcessIds: number[];
    /**
     * Serviços e PIDs ativos com o perfil do plugin numa leitura confiável que não é só dele, a
     * `managed` ou a `mixed`: o WireSock do plugin ligado ao lado de outro. Nas outras leituras
     * ficam vazios ou ausentes.
     */
    ownServices?: string[];
    ownProcessIds?: number[];
    /** Perfil do plugin lido do serviço ativo; permite detectar instalações antigas. */
    configPath?: string;
}

/**
 * Origem agregada dos recursos WireSock ativos. `managed` cobre apenas configs
 * comprovadamente do GoLiveBypass (plugin ou GUI); `mixed` mistura gerenciado com
 * externo/desconhecido e nunca autoriza encerrar nada; `unknown` é leitura
 * inconclusiva.
 */
export type WireSockOrigin = "plugin" | "gui" | "managed" | "external" | "mixed" | "unknown";

const UNKNOWN_WIRESOCK_STATE = "Não foi possível confirmar o estado do WireSock; estado desconhecido.";

export interface WireSockCleanupResult {
    stopped: boolean;
    servicesResidual: string[];
    processResidual: number[];
    networkLockReset: boolean;
    dnsCleared: boolean;
    dnsFlushed: boolean;
    error?: string;
}

export interface WireSockStartResult {
    executable: string;
    configPath: string;
    allowedApps: string;
    serviceReused?: boolean;
}

export interface WindowsNetworkDiagnostic {
    ok: boolean;
    dnsOk: boolean;
    httpsOk: boolean;
    detail: string;
}

/**
 * O Node abre a mensagem de um comando que falhou com "Command failed: <arquivo> <argumentos>".
 * Os scripts do WireSock levam caminhos do perfil do usuário (C:\Users\<nome>), inclusive em
 * base64 no -EncodedCommand, onde o log e o relato de bug não conseguem ocultá-los. Fica só o
 * executável; o que vem depois da linha do comando (stderr) continua. Com o comando conhecido, o
 * eco sai inteiro mesmo quando um argumento é um script de várias linhas.
 */
function withoutCommandEcho(message: string, file?: string, args?: readonly string[]): string {
    if (file !== undefined && args !== undefined) {
        const echo = `Command failed: ${[file, ...args].join(" ")}`;
        if (message.startsWith(echo)) return `Command failed: ${file}${message.slice(echo.length)}`;
    }
    return message.replace(/(Command failed: \S+)[^\r\n]*/g, "$1");
}

function logError(error: unknown): string {
    const value = error as { stderr?: unknown; stdout?: unknown; message?: unknown; code?: unknown } | null;
    const detail = value?.stderr || value?.stdout || value?.message || error;
    return safeDiagnosticDetail(withoutCommandEcho(String(detail instanceof Error ? detail.message : detail ?? "")), 500);
}

function isWindows(): boolean {
    return process.platform === "win32";
}

// O PowerShell fecha o texto entre aspas simples também nas aspas tipográficas ‘ ’ ‚ ‛ (U+2018 a
// U+201B) e lê qualquer uma delas dobrada como um caractere só. Dobrar só a ' deixava um caminho
// com ’ no nome do usuário quebrar o script.
function quotePowerShell(value: string): string {
    return `'${value.replace(/['\u2018-\u201B]/g, "$&$&")}'`;
}

function normalizedPath(value: string): string {
    return value.trim().replace(/^"|"$/g, "").replace(/[\\/]+/g, "\\").toLowerCase();
}

function containsConfig(commandLine: string | null, configPath: string): boolean {
    if (!commandLine) return false;
    return normalizedPath(commandLine).includes(normalizedPath(configPath));
}

/**
 * Separa uma linha de comando do Windows preservando argumentos entre aspas. Os caminhos
 * gerados pelo GoLiveBypass não contêm aspas literais; por isso basta tratar `"` como
 * delimitador e espaços fora delas como separadores.
 */
function commandTokens(commandLine: string): string[] {
    const tokens: string[] = [];
    let token = "";
    let quoted = false;
    for (const character of commandLine.trim()) {
        if (character === '"') {
            quoted = !quoted;
            continue;
        }
        if (/\s/.test(character) && !quoted) {
            if (token) {
                tokens.push(token);
                token = "";
            }
            continue;
        }
        token += character;
    }
    if (token) tokens.push(token);
    return tokens;
}

/**
 * Extrai o argumento do flag `-config`/`--config` da linha de comando. Comparar por flag
 * (e não por substring da linha inteira) impede que `-allowed-apps`, caminhos de log ou
 * `wiresock-discord.conf.bak` sejam confundidos com a config aplicada.
 */
function configArgument(commandLine: string | null): string | null {
    if (!commandLine) return null;
    const tokens = commandTokens(commandLine);
    for (let index = 0; index < tokens.length - 1; index++) {
        const flag = tokens[index].toLowerCase();
        if (flag === "-config" || flag === "--config") return normalizedPath(tokens[index + 1]);
    }
    return null;
}

/**
 * Compara o argumento de config normalizado por igualdade, não por substring de
 * diretório: `wiresock-discord.conf.bak` ou um perfil do usuário colocado dentro da
 * pasta GoLiveBypass não podem ser confundidos com a config aplicada.
 */
function configArgumentEquals(commandLine: string | null, configPath: string): boolean {
    const argument = configArgument(commandLine);
    return argument !== null && argument === normalizedPath(configPath);
}

function serviceExists(name: string): boolean {
    if (!isWindows()) return false;
    try {
        execFileSync("sc.exe", ["query", name], { stdio: "ignore", windowsHide: true, timeout: 5000 });
        return true;
    } catch (error) {
        const code = Number((error as { status?: unknown })?.status);
        return code !== 1060;
    }
}

function serviceRunningFromCim(name: string): boolean | null {
    try {
        const script = `$s=Get-CimInstance Win32_Service -Filter "Name='${name.replace(/'/g, "''")}'"; if($s){$s.State}`;
        const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
            encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000,
        });
        const value = output.trim();
        if (!value) return null;
        if (/^Running$/i.test(value)) return true;
        if (/^Stopped$/i.test(value)) return false;
        return null;
    } catch {
        return null;
    }
}

function serviceRunningFromSc(name: string): boolean | null {
    try {
        const output = execFileSync("sc.exe", ["query", name], {
            encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000,
        });
        // O rotulo do `sc query` e traduzido (pt-BR: `ESTADO : 4 RUNNING`), mas o
        // codigo numerico do SCM e o nome do estado nao sao — por isso a leitura
        // casa `: 4 RUNNING` em vez de `STATE :`.
        if (/:\s*4\s+RUNNING\b/i.test(output)) return true;
        if (/:\s*1\s+STOPPED\b/i.test(output)) return false;
        if (/:\s*\d+\s+(?:START_PENDING|STOP_PENDING|PAUSED|PAUSE_PENDING|CONTINUE_PENDING)/i.test(output)) return null;
        return null;
    } catch (error) {
        return Number((error as { status?: unknown })?.status) === 1060 ? false : null;
    }
}

function serviceRunning(name: string): boolean | null {
    if (!isWindows()) return false;
    const cimState = serviceRunningFromCim(name);
    if (cimState !== null) return cimState;
    return serviceRunningFromSc(name);
}

function serviceCommand(name: string): string | null {
    if (!isWindows() || !serviceExists(name)) return null;
    try {
        const script = `$s=Get-CimInstance Win32_Service -Filter "Name='${name.replace(/'/g, "''")}'"; if($s){$s.PathName}`;
        return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
            encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000,
        }).trim() || null;
    } catch {
        return null;
    }
}

// A inspeção completa custava ~1,6s NA THREAD PRINCIPAL do Discord (medido na VM: sete
// spawns de PowerShell, seis deles Get-CimInstance, ~220ms só para criar cada processo), e o
// watchdog repete isso a cada 15s -- e até seis vezes seguidas quando confirma uma leitura
// transitória. Com a janela do Discord chegando a não responder por mais de 1s nas amostras
// de recon4, uma única sessão do PowerShell passou a responder tudo o que a inspeção precisa
// (estado, PathName e ProcessId dos serviços do WireSock + a lista de processos próprios).
// A checagem de slot e a limpeza seguem com os helpers baratos (sc.exe).
function wireSockSnapshotScript(names: readonly string[]): string {
    const list = names.map(name => quotePowerShell(name)).join(",");
    const filter = names.map(name => `Name='${name.replace(/'/g, "''")}'`).join(" OR ");
    return `$names=@(${list})
$rows=@(Get-CimInstance Win32_Service -Filter ${quotePowerShell(filter)} -ErrorAction Stop)
$svc=@()
foreach($n in $names){
  $s=$rows | Where-Object { $_.Name -eq $n } | Select-Object -First 1
  if($s){ $svc += [PSCustomObject]@{ name=$s.Name; state=$s.State; command=$s.PathName; processId=[int]$s.ProcessId } }
  else { $svc += [PSCustomObject]@{ name=$n; state='Missing'; command=$null; processId=0 } }
}
$procs=@(Get-CimInstance Win32_Process -Filter "Name='wiresock-client.exe'" -ErrorAction SilentlyContinue | ForEach-Object { [PSCustomObject]@{ pid=[int]$_.ProcessId; commandLine=$_.CommandLine } })
[PSCustomObject]@{ services=$svc; processes=$procs } | ConvertTo-Json -Compress -Depth 4`;
}

function readWireSockSnapshot(names: readonly string[]): WireSockSnapshot | null {
    const script = wireSockSnapshotScript(names);
    try {
        const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
            encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 8000,
        }).trim();
        if (!output) return null;
        return parseWireSockSnapshot(output, names);
    } catch {
        return null;
    }
}

/**
 * A leitura do status dentro do processo, quando a worker não a roda ou foi encerrada pelo vigia.
 * Vai pelo mesmo caminho dos comandos, com a entrada fechada e o prazo de reserva: um PowerShell que
 * nem o timeout encerra não segura a fila do controlador, e a leitura volta desconhecida.
 */
async function readWireSockSnapshotInProcessAsync(script: string, names: readonly string[], timeoutMs = 8000): Promise<WireSockSnapshot | null> {
    const run = await runWindowsCommandInProcess("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], timeoutMs);
    if (!run.ran || run.error || !run.stdout) return null;
    try {
        return parseWireSockSnapshot(run.stdout, names);
    } catch {
        return null;
    }
}
async function assertPluginServiceSlot(configPath: string): Promise<void> {
    const inspection = await inspectWireSockAsync(configPath);
    if (!inspection.reliable) throw new Error("Não foi possível confirmar o estado do serviço WireSock; operação interrompida por segurança.");
    if (inspection.active && !inspection.owned)
        throw new Error("O serviço WireSock já está registrado com outro perfil (possivelmente pela GUI ou por outro plugin). Desative-o antes de usar a VPN do plugin.");
}

export function inspectWireSock(configPath?: string, guiConfigPath?: string, snapshotOverride?: WireSockSnapshot | null): WireSockInspection {
    if (!isWindows())
        return { active: false, owned: false, reliable: true, services: [], processIds: [], reason: null, origin: "unknown", managedServices: [], managedProcessIds: [] };
    const snapshot = snapshotOverride === undefined ? readWireSockSnapshot(VPN_SERVICE_NAMES) : snapshotOverride;
    if (!snapshot) {
        // Sem o snapshot a leitura já é desconhecida de qualquer forma: os processos não têm
        // fonte barata. O sc.exe (~9ms, sem PowerShell) ainda diz quais serviços estão de pé,
        // o que é tudo o que a mensagem de estado desconhecido reporta.
        return {
            // Uma leitura incompleta não prova nem presença nem ausência. Não
            // a exponha como ativa, pois isso faria o controller classificá-la
            // incorretamente como um WireSock externo.
            active: false,
            owned: false,
            reliable: false,
            services: VPN_SERVICE_NAMES.filter(name => serviceRunningFromSc(name) === true),
            processIds: [],
            reason: UNKNOWN_WIRESOCK_STATE,
            origin: "unknown",
            managedServices: [],
            managedProcessIds: [],
        };
    }
    const serviceStates = snapshot.services.map(service => ({ name: service.name, running: service.running }));
    const services = serviceStates.filter(service => service.running === true).map(service => service.name);
    const processes = snapshot.processes;
    const processIds = processes.map(process => process.pid);
    // A lista de processos veio do mesmo snapshot: se ela não existisse, `readWireSockSnapshot`
    // teria devolvido null. Sobra saber se cada nome de serviço respondeu um estado definitivo.
    const reliable = serviceStates.every(service => service.running !== null);
    if (!reliable) {
        return {
            active: false,
            owned: false,
            reliable: false,
            services,
            processIds,
            reason: UNKNOWN_WIRESOCK_STATE,
            origin: "unknown",
            managedServices: [],
            managedProcessIds: [],
        };
    }
    const active = services.length > 0 || processes.length > 0;
    if (!active)
        return { active: false, owned: false, reliable: true, services: [], processIds: [], reason: null, origin: "unknown", managedServices: [], managedProcessIds: [] };
    if (!configPath)
        return { active, owned: false, reliable: true, services, processIds, reason: "WireSock já está ativo fora do perfil do plugin.", origin: "unknown", managedServices: [], managedProcessIds: [] };

    const commandOf = (name: string) => snapshot.services.find(service => service.name === name)?.command ?? null;
    if (services.some(name => commandOf(name) === null)) {
        return {
            active: false,
            owned: false,
            reliable: false,
            services,
            processIds,
            reason: "Não foi possível confirmar o perfil do serviço WireSock; estado desconhecido.",
            origin: "unknown",
            managedServices: [],
            managedProcessIds: [],
        };
    }
    // Cada recurso ativo recebe uma origem comprovada pelo argumento de config. Um processo
    // sem linha de comando só herda a origem do serviço cujo ProcessId coincide com o PID;
    // fora disso a leitura inteira é desconhecida (nada pode ser encerrado com segurança).
    // O pool de rotas da GUI vive dentro da pasta dela e também é instância gerenciada.
    const guiPoolPrefix = guiConfigPath
        ? `${normalizedPath(path.win32.join(path.win32.dirname(guiConfigPath), "proton-route-pool"))}\\`
        : null;
    const isGuiConfig = (argument: string | null): boolean => {
        if (!argument || !guiConfigPath) return false;
        return argument === normalizedPath(guiConfigPath) || (guiPoolPrefix !== null && argument.startsWith(guiPoolPrefix));
    };
    const pluginConfigPath = normalizedPath(configPath);
    const runtimeConfigPath = normalizedPath(streamTunnelServiceConfigPath());
    const classify = (commandLine: string | null): "plugin" | "gui" | "external" | null => {
        const argument = configArgument(commandLine);
        if (argument !== null && (argument === pluginConfigPath || argument === runtimeConfigPath)) return "plugin";
        if (isGuiConfig(argument)) return "gui";
        if (commandLine && commandLine.trim().length > 0) return "external";
        return null;
    };
    const serviceOrigin = new Map<string, "plugin" | "gui" | "external">();
    for (const name of services) serviceOrigin.set(name, classify(commandOf(name)) ?? "external");
    const servicePidsOf = (origin: "plugin" | "gui") => new Set(snapshot.services
        .filter(service => service.running === true && serviceOrigin.get(service.name) === origin)
        .map(service => service.processId)
        .filter((pid): pid is number => pid !== null));
    const pluginServicePids = servicePidsOf("plugin");
    const guiServicePids = servicePidsOf("gui");
    const processOrigin = processes.map(process => {
        const direct = classify(process.commandLine);
        if (direct) return direct;
        if (pluginServicePids.has(process.pid)) return "plugin" as const;
        if (guiServicePids.has(process.pid)) return "gui" as const;
        return null;
    });
    if (processOrigin.some(origin => origin === null)) {
        return {
            active: false,
            owned: false,
            reliable: false,
            services,
            processIds,
            reason: "Não foi possível confirmar o perfil do processo WireSock; estado desconhecido.",
            origin: "unknown",
            managedServices: [],
            managedProcessIds: [],
        };
    }
    const ownServices = services.filter(name => serviceOrigin.get(name) === "plugin");
    const ownProcesses = processes.filter((_, index) => processOrigin[index] === "plugin");
    const managedServices = services.filter(name => serviceOrigin.get(name) === "gui");
    const managedProcesses = processes.filter((_, index) => processOrigin[index] === "gui");
    const managedProcessIds = managedProcesses.map(process => process.pid);
    const externalCount = (services.length - ownServices.length - managedServices.length)
        + (processes.length - ownProcesses.length - managedProcesses.length);
    const hasManaged = managedServices.length + managedProcessIds.length > 0;
    const hasOwn = ownServices.length + ownProcesses.length > 0;
    if (hasOwn && !hasManaged && externalCount === 0)
        return {
            active, owned: true, reliable: true, services, processIds, reason: null, origin: "plugin",
            managedServices: [], managedProcessIds: [],
            configPath: ownServices.map(name => configArgument(commandOf(name))).find((argument): argument is string => argument !== null) ?? pluginConfigPath,
        };

    let origin: WireSockOrigin;
    let reason: string;
    if (externalCount > 0 && (hasManaged || hasOwn)) {
        origin = "mixed";
        reason = hasOwn && !hasManaged
            ? "WireSock próprio e externo foram detectados ao mesmo tempo; a operação foi bloqueada."
            : "WireSock externo e uma instância GoLiveBypass estão ativos ao mesmo tempo; a operação foi bloqueada.";
    } else if (externalCount > 0) {
        origin = "external";
        reason = "WireSock externo já está ativo fora do GoLiveBypass.";
    } else if (hasOwn) {
        origin = "managed";
        reason = "WireSock próprio e da GUI GoLiveBypass estão ativos ao mesmo tempo.";
    } else {
        origin = "gui";
        reason = "Outra superfície do GoLiveBypass (GUI) está com o WireSock ativo.";
    }
    return {
        active, owned: false, reliable: true, services, processIds, reason, origin, managedServices, managedProcessIds,
        ownServices, ownProcessIds: ownProcesses.map(process => process.pid),
    };
}

/**
 * O WireSock do plugin ativo ao lado de outro, na GUI ou externo. A parada própria recusa essa
 * leitura, porque ela tem WireSock alheio, e quem soltar o lock deixa o serviço do plugin sem dono.
 */
export function ownWireSockBesideOther(inspection: WireSockInspection): boolean {
    return inspection.reliable && inspection.active && !inspection.owned
        && (inspection.ownServices?.length ?? 0) + (inspection.ownProcessIds?.length ?? 0) > 0;
}
export async function inspectWireSockAsync(configPath?: string, guiConfigPath?: string): Promise<WireSockInspection> {
    if (!isWindows()) return inspectWireSock(configPath, guiConfigPath);
    const names = VPN_SERVICE_NAMES;
    const run = await runWireSockSnapshotOutsideMainThread(wireSockSnapshotScript(names), 8000);
    if (run.ran) {
        const snapshot = run.stdout ? parseWireSockSnapshot(run.stdout, names) : null;
        return inspectWireSock(configPath, guiConfigPath, snapshot);
    }
    return inspectWireSock(configPath, guiConfigPath, await readWireSockSnapshotInProcessAsync(wireSockSnapshotScript(names), names));
}
export function wireSockSearchRoots(env: NodeJS.ProcessEnv = process.env): string[] {
    const programFiles = [env.ProgramW6432, env.ProgramFiles, env["ProgramFiles(x86)"], "C:\\Program Files"]
        .filter((value): value is string => Boolean(value));
    const roots = new Set<string>();
    for (const directory of programFiles) roots.add(path.join(directory, "WireSock Secure Connect"));
    // WinGet por usuário fica em %LOCALAPPDATA%\Microsoft\WinGet\Packages, que o próprio
    // usuário reescreve. O serviço WireSock roda como SYSTEM e não pode executar um binário
    // dessa pasta; sem a raiz, o SDK oficial é instalado em Program Files sob elevação.
    return [...roots];
}

function pairIfPresent(executable: string): { executable: string; booster: string } | null {
    const booster = path.join(path.dirname(executable), "wgbooster.dll");
    return fs.existsSync(executable) && fs.existsSync(booster) ? { executable, booster } : null;
}

function isUserWritablePath(file: string, env: NodeJS.ProcessEnv = process.env): boolean {
    const target = normalizedPath(file);
    return [env.LOCALAPPDATA, env.APPDATA, env.USERPROFILE, env.TEMP, env.TMP]
        .filter((root): root is string => Boolean(root))
        .some(root => {
            const base = normalizedPath(root).replace(/\\+$/, "");
            return target === base || target.startsWith(`${base}\\`);
        });
}

function candidatePairs(env: NodeJS.ProcessEnv = process.env): Array<{ executable: string; booster: string }> {
    const pairs: Array<{ executable: string; booster: string }> = [];
    const seen = new Set<string>();
    const add = (executable: string) => {
        if (isUserWritablePath(executable, env)) return;
        const pair = pairIfPresent(executable);
        const key = executable.toLowerCase();
        if (pair && !seen.has(key)) {
            seen.add(key);
            pairs.push(pair);
        }
    };
    for (const root of wireSockSearchRoots(env)) {
        for (const relative of [WIRESOCK_EXECUTABLE, path.join("sdk", WIRESOCK_EXECUTABLE)]) add(path.join(root, relative));
    }
    return pairs;
}

function versionOf(file: string): string | null {
    try {
        const script = `(Get-Item -LiteralPath ${quotePowerShell(file)}).VersionInfo.FileVersion`;
        const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
            encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000,
        }).trim();
        return /^\d+\.\d+\.\d+\.\d+$/.test(output) ? output : null;
    } catch {
        return null;
    }
}

function compareVersions(left: string, right: string): number {
    const a = left.split(".").map(Number);
    const b = right.split(".").map(Number);
    for (let i = 0; i < 4; i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0) ? 1 : -1;
    }
    return 0;
}

export function selectWireSockCandidate(candidates: WireSockCandidate[], minimum: string = WIRESOCK_VERSION): WireSockCandidate | null {
    return candidates
        .filter(candidate => compareVersions(candidate.executableVersion, minimum) >= 0)
        .filter(candidate => compareVersions(candidate.boosterVersion, minimum) >= 0)
        .filter(candidate => candidate.executableVersion === candidate.boosterVersion)
        .sort((a, b) => compareVersions(b.executableVersion, a.executableVersion))[0] ?? null;
}

function scanWireSockCandidates(env: NodeJS.ProcessEnv = process.env): WireSockCandidate[] {
    if (!isWindows()) return [];
    return candidatePairs(env).flatMap(pair => {
        const executableVersion = versionOf(pair.executable);
        const boosterVersion = versionOf(pair.booster);
        return executableVersion && boosterVersion
            ? [{ ...pair, executableVersion, boosterVersion }]
            : [];
    });
}

async function scanWireSockCandidatesAsync(log: WireSockLogger): Promise<WireSockCandidate[]> {
    const candidates: WireSockCandidate[] = [];
    for (const pair of candidatePairs()) {
        try {
            const files = [pair.executable, pair.booster].map(quotePowerShell).join(",");
            const script = `$ErrorActionPreference='Stop'; $files=@(${files}); @($files | ForEach-Object { (Get-Item -LiteralPath $_ -ErrorAction Stop).VersionInfo.FileVersion }) | ConvertTo-Json -Compress`;
            // Só leitura: se a worker parar no meio, a consulta roda de novo no processo. O prazo cobre
            // um PowerShell frio, que pode passar de 5 s, e com o SDK validado a varredura não se repete
            // enquanto os arquivos não mudam.
            const versions = JSON.parse(await runWindowsCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], 15_000, { readOnly: true }));
            if (Array.isArray(versions) && versions.length === 2 && versions.every(version => typeof version === "string" && /^\d+\.\d+\.\d+\.\d+$/.test(version)))
                candidates.push({ ...pair, executableVersion: versions[0], boosterVersion: versions[1] });
        } catch (error) {
            // Só uma resposta do PowerShell descarta o par: um código de saída, como o de arquivo
            // ausente, ou uma versão ilegível. Código em texto é falta de resposta (timeout, PowerShell
            // que nem abriu), e seguir sem o par levaria a baixar o instalador e reinstalar um WireSock
            // que funciona. O código vai para o log, e a mensagem, que chega ao painel e ao aviso da
            // live, fica em texto simples.
            const code = (error as { code?: unknown } | null)?.code;
            if (typeof code !== "string") continue;
            log("warn", "não consegui conferir a versão do WireSock instalado", { codigo: code, erro: logError(error) });
            throw new Error(code === "ETIMEDOUT"
                ? "Não consegui conferir o WireSock instalado porque o Windows demorou a responder. Nada foi reinstalado. Tente de novo."
                : "Não consegui conferir o WireSock instalado. Nada foi reinstalado. Tente de novo.");
        }
    }
    return candidates;
}

export function findWireSockCandidate(env: NodeJS.ProcessEnv = process.env): WireSockCandidate | null {
    return selectWireSockCandidate(scanWireSockCandidates(env));
}

// Último SDK aceito antes da exigência da 3.8.2.1. Só serve de reserva: quando a troca falha numa
// máquina em que o Windows Installer não instala nada (1632 sem %SystemRoot%\Installer, num
// Windows "enxugado"), bloquear a ativação derrubava quem funcionava na versão anterior do app.
export const WIRESOCK_FALLBACK_VERSION = "3.4.8.1";

// Códigos de saída do setup (Burn/Windows Installer) que já apareceram ou que têm ação clara.
// Sem eles o erro chegava como "Command failed: powershell.exe …", e o código se perdia.
const WIRESOCK_INSTALLER_EXIT_MEANINGS: Record<number, string> = {
    1601: "o serviço Windows Installer não está acessível",
    1602: "a instalação foi cancelada",
    1603: "erro fatal durante a instalação",
    1612: "o pacote da versão instalada sumiu e o Windows não consegue removê-la",
    1618: "outra instalação já está em andamento; espere terminar ou reinicie o Windows",
    1619: "o pacote de instalação não pôde ser aberto",
    1620: "o pacote de instalação não pôde ser aberto",
    1625: "uma política do sistema bloqueia a instalação",
    1632: "o Windows Installer não consegue gravar na pasta temporária ou na pasta Installer do Windows",
    1638: "outra versão do WireSock já está instalada",
};

/** Normaliza o código (HRESULT 0x8007xxxx vira o código Win32) e devolve o texto conhecido. */
export function describeWireSockInstallerExit(rawCode: unknown): { code: number | null; meaning: string } {
    let code = typeof rawCode === "number" ? rawCode : Number(rawCode);
    // null/undefined (processo morto por sinal) viraria 0 em Number(): mesma defesa da GUI
    // (wiresock-install-diag.ts), para o log não registrar saída 0 que não aconteceu.
    if (rawCode === null || rawCode === undefined || !Number.isFinite(code)) return { code: null, meaning: "" };
    const unsigned = code < 0 ? code + 0x1_0000_0000 : code;
    if (unsigned >= 0x8007_0000 && unsigned <= 0x8007_FFFF) code = unsigned & 0xFFFF;
    return { code, meaning: WIRESOCK_INSTALLER_EXIT_MEANINGS[code] ?? "" };
}

/**
 * Linhas de erro do log do próprio setup (`%TEMP%\WireSock_Secure_Connect_SDK_*.log`), sem o
 * prefixo de processo/horário do Burn e sem caminhos. Era o único lugar que dizia em qual pacote
 * o 0x80070660 aparecia; antes isso exigia pedir o arquivo à pessoa.
 */
export function extractWireSockInstallerLogErrors(text: string, max = 6): string[] {
    const lines: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
        if (!/\berror\b|\bfailed\b|0x8007[0-9a-f]{4}/i.test(raw)) continue;
        const line = raw
            .replace(/^\[[0-9A-Fa-f]+:[0-9A-Fa-f]+\]\[[^\]]+\]/, "")
            .replace(/[A-Za-z]:\\[^\s"',;]*/g, "<caminho>")
            .replace(/\\\\[^\s"',;]+/g, "<caminho>")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 200);
        if (line && !lines.includes(line)) lines.push(line);
    }
    return lines.slice(-max);
}

function collectWireSockInstallerLogErrors(sinceMs: number): string[] {
    try {
        const dir = os.tmpdir();
        const files = fs.readdirSync(dir)
            .filter(name => /^WireSock_Secure_Connect_SDK_.*\.log$/i.test(name))
            .map(name => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
            .filter(file => file.mtime >= sinceMs - 5_000)
            .sort((a, b) => a.mtime - b.mtime);
        const lines: string[] = [];
        for (const file of files.slice(-4)) {
            const text = fs.readFileSync(path.join(dir, file.name), "utf8").slice(-256 * 1024);
            for (const line of extractWireSockInstallerLogErrors(text)) if (!lines.includes(line)) lines.push(line);
        }
        return lines.slice(-6);
    } catch {
        return [];
    }
}

export function windowsInstallerFolderPresent(env: NodeJS.ProcessEnv = process.env): boolean | null {
    const root = env.SystemRoot || env.windir;
    if (!root) return null;
    try { return fs.statSync(path.join(root, "Installer")).isDirectory(); } catch { return false; }
}

/**
 * Causa provável e o reparo manual, por extenso no log. O plugin NÃO mexe na pasta do sistema: só
 * deixa escrito o que falta e o que fazer como administrador (mesmo texto da GUI).
 */
export function installerFolderDiagnosis(installerFolder: boolean | null): { causa_provavel: string; acao_manual: string } | null {
    if (installerFolder !== false) return null;
    return {
        causa_provavel: "pasta %SystemRoot%\\Installer ausente: o Windows Installer recusa qualquer pacote MSI (codigo 1632)",
        acao_manual: "como administrador, recriar %SystemRoot%\\Installer (SYSTEM e Administradores: controle total; Todos: leitura; oculta e de sistema) e ativar de novo",
    };
}

/** Retrato do que foi escolhido na última ativação, para o relato e o env.snapshot. */
let lastWireSockSelection: { version: string; upgrade: "ok" | "falhou_usando_anterior" | "nao_necessario" } | null = null;
// Uma troca que falhou não é repetida a cada ativação da mesma sessão: cada tentativa baixa o setup
// e pede elevação de novo, e numa máquina que não instala MSI o resultado não muda até reiniciar.
let upgradeFailedThisSession = false;

export function windowsEnvironmentSnapshot(env: NodeJS.ProcessEnv = process.env): Record<string, string | boolean> {
    const snapshot: Record<string, string | boolean> = { so: "windows", so_build: os.release() };
    const installer = windowsInstallerFolderPresent(env);
    if (installer !== null) snapshot.msi_pasta_installer = installer;
    if (lastWireSockSelection) {
        snapshot.wiresock_versao = lastWireSockSelection.version;
        snapshot.wiresock_upgrade = lastWireSockSelection.upgrade;
    }
    return snapshot;
}

// Um 502 do site oficial (#429, #432) derrubava a ativação inteira. Mesmo retry da GUI
// (downloadOfficialWireSock): HTTP 429/502/503/504 e timeout, até três tentativas com espera curta.
// Sem mirror: o hash fixado continua a origem da verdade.
const WIRESOCK_DOWNLOAD_ATTEMPTS = 3;

function wireSockDownloadStatusError(status: number | undefined): Error {
    const transient = status === 429 || status === 502 || status === 503 || status === 504;
    return new Error(`Download WireSock retornou HTTP ${status ?? "desconhecido"}.${transient ? " O site oficial pode estar indisponível neste momento; tente ativar novamente em instantes." : ""}`);
}

function wireSockDownloadRetryable(error: unknown): boolean {
    return error instanceof Error && /HTTP (?:429|502|503|504)\b|Timeout ao baixar/.test(error.message);
}

export async function downloadInstaller(target: string, log: WireSockLogger, sleep = wait): Promise<void> {
    for (let attempt = 1; attempt <= WIRESOCK_DOWNLOAD_ATTEMPTS; attempt++) {
        try {
            await downloadInstallerOnce(target);
            return;
        } catch (error) {
            if (attempt === WIRESOCK_DOWNLOAD_ATTEMPTS || !wireSockDownloadRetryable(error)) throw error;
            log("warn", "wiresock.download.retry", { tentativa: attempt, erro: logError(error) });
            await sleep(1000 * attempt);
            // Um timeout no meio do corpo deixa o arquivo parcial, e a próxima tentativa abre com `wx`.
            await fs.promises.rm(target, { force: true }).catch(() => {});
        }
    }
}

function downloadInstallerOnce(target: string, url = WIRESOCK_DOWNLOAD, redirects = 0): Promise<void> {
    return new Promise((resolve, reject) => {
        try {
            const parsed = new URL(url);
            if (parsed.protocol !== "https:" || !/(^|\.)wiresock\.net$/i.test(parsed.hostname)) {
                reject(new Error("Redirecionamento para host não autorizado do instalador WireSock."));
                return;
            }
        } catch {
            reject(new Error("URL oficial do WireSock inválida."));
            return;
        }
        const request = https.get(url, response => {
            if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
                response.resume();
                if (redirects >= 3) { reject(new Error("Muitos redirecionamentos no instalador WireSock.")); return; }
                // O endpoint oficial pode apontar para o CDN do próprio wiresock.net.
                const next = new URL(response.headers.location, url).toString();
                void downloadInstallerOnce(target, next, redirects + 1).then(resolve, reject);
                return;
            }
            if (response.statusCode !== 200) {
                response.resume();
                reject(wireSockDownloadStatusError(response.statusCode));
                return;
            }
            const output = fs.createWriteStream(target, { flags: "wx" });
            let total = 0;
            let done = false;
            const fail = (error: Error) => {
                if (done) return;
                done = true;
                response.destroy();
                output.destroy();
                reject(error);
            };
            response.on("data", (chunk: Buffer) => {
                total += chunk.length;
                if (total > MAX_DOWNLOAD_BYTES) fail(new Error("O instalador WireSock excede o limite de tamanho."));
            });
            response.once("error", fail);
            output.once("error", fail);
            response.pipe(output);
            output.once("finish", () => output.close(error => {
                if (error) fail(error);
                else if (!done) {
                    done = true;
                    resolve();
                }
            }));
        });
        request.setTimeout(120_000, () => request.destroy(new Error("Timeout ao baixar o instalador WireSock.")));
        request.once("error", reject);
    });
}

function sha256(file: string): string {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// Modos do setup oficial: `uninstall` e `repair` sao os proprios switches de manutencao
// do instalador e sao o que resolve a instalacao que o /quiet sozinho deixa pela metade.
const WIRESOCK_INSTALLER_ARGUMENTS = {
    install: ["/quiet", "/norestart"],
    uninstall: ["/uninstall", "/quiet", "/norestart"],
    repair: ["/repair", "/quiet", "/norestart"],
} as const;
export type WireSockInstallerMode = keyof typeof WIRESOCK_INSTALLER_ARGUMENTS;

export function wireSockInstallerArguments(mode: WireSockInstallerMode): string[] {
    return [...WIRESOCK_INSTALLER_ARGUMENTS[mode]];
}

function runElevatedInstaller(installer: string, mode: WireSockInstallerMode, timeoutMs = WIRESOCK_INSTALLER_TIMEOUT_MS): Promise<void> {
    const argumentsLiteral = wireSockInstallerArguments(mode).map(value => quotePowerShell(value)).join(",");
    const command = `try { $p=Start-Process -FilePath ${quotePowerShell(installer)} -ArgumentList @(${argumentsLiteral}) -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop; if($null -eq $p){ exit 1223 }; exit [int]$p.ExitCode } catch { if($_.Exception.NativeErrorCode -eq 1223){ exit 1223 }; Write-Error $_; exit 1 }`;
    return new Promise((resolve, reject) => {
        const args = ["-NoProfile", "-NonInteractive", "-Command", command];
        const child = execFile("powershell.exe", args, {
            windowsHide: true,
            timeout: timeoutMs,
        }, error => {
            if (!error) { resolve(); return; }
            // No estouro a arvore inteira e morta: um setup vivo continuaria
            // escrevendo no WireSock depois de o plugin desistir.
            if ((error as { killed?: boolean }).killed) {
                try { execFileSync("taskkill.exe", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true }); } catch {}
                reject(new Error(`O instalador WireSock (modo ${mode}) não terminou em ${Math.round(timeoutMs / 1000)} s e foi encerrado.`));
                return;
            }
            // O código de saída continua no erro e a mensagem vai sem o comando, que traz a pasta
            // temporária do usuário. O reinício pendente (3010/1641) ganha mensagem própria em
            // ensureWireSockInstalledOnce.
            reject(Object.assign(new Error(withoutCommandEcho(error.message, "powershell.exe", args)), { code: (error as { code?: unknown }).code }));
        });
        child.once("error", reject);
    });
}

// Tetos medidos no Windows 11 com o setup 3.4.8.1: desinstalar leva segundos e
// instalar/reparar menos de um minuto.
const WIRESOCK_INSTALLER_TIMEOUT_MS = 5 * 60_000;
const WIRESOCK_UNINSTALL_TIMEOUT_MS = 3 * 60_000;
const WIRESOCK_SETTLE_TIMEOUT_MS = 90_000;

/**
 * O setup pode sair antes da transacao do Windows Installer (medido: o `msiexec`
 * continuou rodando depois do `/quiet` devolver). Verificar na hora daria falso
 * negativo e a mensagem de "instalador terminou sem par compativel".
 */
async function waitForCompatibleWireSock(timeoutMs: number): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const found = findWireSockCandidate();
        if (found) return found.executable;
        if (Date.now() >= deadline) return null;
        await wait(2000);
    }
}

// 1605 = produto nao instalado, 1614 = produto desinstalado.
const WIRESOCK_ABSENT_EXIT_CODES = new Set([0, 1605, 1614]);

export type WireSockInstallState = "compatible" | "stale" | "none";

export interface WireSockInstallStateProbe {
    compatiblePair: boolean;
    installDir: boolean;
    registered: boolean;
    driverService: boolean;
}

/**
 * "stale" e o estado perigoso: sobrou registro do Windows (ou driver, ou pasta) sem um par
 * cliente/booster utilizavel. Rodar o setup por cima disso cai em manutencao ("Modify Setup"),
 * que em /quiet nao instala e pode deixar o driver pela metade — foi assim que maquinas
 * ficaram sem internet depois de uma instalacao do plugin.
 */
export function classifyWireSockInstallState(probe: WireSockInstallStateProbe): WireSockInstallState {
    if (probe.compatiblePair) return "compatible";
    if (probe.installDir || probe.registered || probe.driverService) return "stale";
    return "none";
}

export function parseWireSockUninstallEntries(raw: string): string[] {
    try {
        const parsed = JSON.parse(raw) as unknown;
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        return rows.flatMap(row => {
            const name = (row as { name?: unknown })?.name;
            return typeof name === "string" && name.trim() ? [name.trim()] : [];
        });
    } catch {
        return [];
    }
}

/**
 * Pastas onde o registro diz que o WireSock foi instalado. MSI nem sempre grava
 * InstallLocation; o DisplayIcon (exe do app) supre o diretorio nesses casos.
 */
export function parseWireSockUninstallLocations(raw: string): string[] {
    try {
        const parsed = JSON.parse(raw) as unknown;
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        const out = new Set<string>();
        for (const row of rows) {
            const { location, icon } = (row ?? {}) as { location?: unknown; icon?: unknown; };
            let dir = typeof location === "string" ? location.trim().replace(/^"|"$/g, "") : "";
            if (!dir && typeof icon === "string" && icon.trim()) {
                const exe = icon.trim().replace(/,\s*-?\d+$/, "").replace(/^"|"$/g, "");
                if (/\.exe$/i.test(exe)) dir = path.win32.dirname(exe);
            }
            if (dir) out.add(dir.replace(/[\\/]+$/, ""));
        }
        return [...out];
    } catch {
        return [];
    }
}

/**
 * Instalacoes registradas fora das raizes aceitas (#402: SDK em "D:\Program Files").
 * O cliente roda elevado, entao a busca NAO se estende a essas pastas: numa unidade que
 * nao e a do sistema a pasta costuma herdar escrita para usuarios comuns.
 */
export function wireSockForeignInstallLocations(locations: string[], roots: string[]): string[] {
    const norm = (value: string) => path.win32.normalize(value).replace(/[\\/]+$/, "").toLowerCase();
    const accepted = roots.map(norm);
    return locations.filter(location => {
        const current = norm(location);
        return !accepted.some(root => current === root || current.startsWith(`${root}\\`));
    });
}

export function wireSockForeignInstallMessage(location: string): string {
    return `O WireSock está instalado em "${location}", fora da pasta de programas do Windows. `
        + "Por segurança o GoLiveBypass só usa o WireSock instalado em C:\\Program Files. "
        + "Desinstale o \"WireSock Secure Connect\" em Configurações > Aplicativos, reinicie o computador e ative de novo: "
        + "o plugin instala a versão certa no lugar certo.";
}

export interface WireSockNetworkRestoreResult {
    ok: boolean;
    executed: boolean;
    networkLockReset: boolean;
    dnsFlushed: boolean;
    adapterRoutesCleared: boolean;
    residual: string[];
}

/**
 * Recuperacao de rede do fornecedor para a instalacao quebrada: `reset-network-lock` e o
 * comando que a documentacao do WireSock indica quando o lock de driver fica ligado depois
 * de uma saida anormal (enquanto ligado, nada sai). A rota default orfa do adaptador virtual e
 * o DNS sao o resto do mesmo estado. O script recusa se houver `wiresock-client` em execucao:
 * resetar o lock derrubaria a sessao de outro controlador.
 */
export function wireSockNetworkRestoreScript(clients: string[], resultPath: string): string {
    if (!resultPath || /["\r\n\0]/.test(resultPath)) throw new Error("Caminho WireSock inválido");
    const literals = clients.map(value => {
        if (!value || /["\r\n\0]/.test(value)) throw new Error("Caminho WireSock inválido");
        return quotePowerShell(value);
    });
    return `$ErrorActionPreference = 'Continue'
$resultPath = ${quotePowerShell(resultPath)}
$result = [PSCustomObject]@{ ok=$false; networkLockReset=$false; dnsFlushed=$false; adapterRoutesCleared=$false; residual=@() }
try {
  $running = @(Get-CimInstance Win32_Process -Filter "Name='wiresock-client.exe'" -ErrorAction Stop)
  if ($running.Count -gt 0) {
    $result.residual += 'WIRESOCK_RUNNING: ha um WireSock em execucao; o lock de rede nao foi tocado para nao derrubar um tunel ativo'
  } else {
    $client = $null
    foreach ($candidate in @(${literals.join(",")})) {
      if (Test-Path -LiteralPath $candidate) { $client = $candidate; break }
    }
    if ($client) {
      $null = & $client reset-network-lock
      if ($LASTEXITCODE -eq 0) { $result.networkLockReset = $true }
      else { $result.residual += "NETWORK_LOCK_FAILED: codigo=$LASTEXITCODE" }
    } else {
      $result.residual += 'WIRESOCK_CLIENT_MISSING: nenhum wiresock-client.exe conhecido; o lock de driver nao pode ser resetado'
    }
    foreach ($adapter in @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'ProTUN|WireSock|WireGuard' })) {
      $null = & netsh.exe interface ipv4 delete route 0.0.0.0/0 $adapter.Name
      $null = & netsh.exe interface ipv6 delete route ::/0 $adapter.Name
      $result.adapterRoutesCleared = $true
    }
    $null = & ipconfig.exe /flushdns
    $result.dnsFlushed = ($LASTEXITCODE -eq 0)
  }
  $result.ok = ($result.residual.Count -eq 0)
} catch {
  $result.residual += $_.Exception.Message
  $result.ok = $false
}
[IO.File]::WriteAllText($resultPath, ($result | ConvertTo-Json -Compress -Depth 4), [Text.UTF8Encoding]::new($false))`;
}

/** Qualquer `wiresock-client.exe` conhecido, inclusive de versão antiga: só o reset do lock usa. */
export function anyWireSockClientPath(env: NodeJS.ProcessEnv = process.env): string | null {
    for (const root of wireSockSearchRoots(env)) {
        for (const relative of [WIRESOCK_EXECUTABLE, path.join("sdk", WIRESOCK_EXECUTABLE)]) {
            const candidate = path.join(root, relative);
            try { if (fs.existsSync(candidate)) return candidate; } catch { /* raiz inacessível */ }
        }
    }
    return null;
}

export function wireSockResidueNeedsRestore(snapshot: { clientInstalled: boolean; driverService: boolean; adapterDefaultRoute: boolean }): boolean {
    return snapshot.adapterDefaultRoute || (snapshot.driverService && !snapshot.clientInstalled);
}

export function parseWireSockOrphanDefaultRoutes(output: string): boolean {
    return output.split(/\r?\n/).some(line =>
        /0\.0\.0\.0\/0/.test(line) && /(?:^|[\s|])(?:protun|wiresock|wireguard)(?:[\s|]|$)/i.test(line));
}

const EMPTY_NETWORK_RESTORE: WireSockNetworkRestoreResult = {
    ok: true, executed: false, networkLockReset: false, dnsFlushed: false, adapterRoutesCleared: false, residual: [],
};

/**
 * Rede de segurança da instalacao: se o setup falhar, a maquina nao pode ficar sem saida.
 * Roda o comando de recuperacao do fornecedor e limpa rota/DNS do adaptador virtual.
 */
export async function restoreWireSockNetwork(log: WireSockLogger, options: { force?: boolean } = {}): Promise<WireSockNetworkRestoreResult> {
    if (!isWindows()) return EMPTY_NETWORK_RESTORE;
    const client = anyWireSockClientPath();
    let driverService = false;
    let adapterDefaultRoute = false;
    try {
        driverService = isWireSockPacketFilterDriverInstalled();
        adapterDefaultRoute = parseWireSockOrphanDefaultRoutes(execFileSync("netsh", ["interface", "ipv4", "show", "route"], {
            encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 10_000,
        }));
    } catch { /* leitura sem privilégio: segue sem resíduo comprovado */ }
    if (!options.force && !wireSockResidueNeedsRestore({ clientInstalled: Boolean(client), driverService, adapterDefaultRoute })) {
        log("info", "recuperacao de rede nao necessaria", { driverService, adapterDefaultRoute });
        return EMPTY_NETWORK_RESTORE;
    }
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "golive-plugin-restore-"));
    const resultPath = path.join(directory, "restore.json");
    try {
        const script = wireSockNetworkRestoreScript(client ? [client] : [], resultPath);
        await new Promise<void>((resolve, reject) => {
            const child = execFile("powershell.exe", elevatedPowerShellArgs(script), { windowsHide: false, timeout: 120_000 },
                error => error ? reject(error) : resolve());
            child.once("error", reject);
        });
        const parsed = JSON.parse(await fs.promises.readFile(resultPath, "utf8")) as Record<string, unknown>;
        const result: WireSockNetworkRestoreResult = {
            ok: parsed.ok === true,
            executed: true,
            networkLockReset: parsed.networkLockReset === true,
            dnsFlushed: parsed.dnsFlushed === true,
            adapterRoutesCleared: parsed.adapterRoutesCleared === true,
            residual: Array.isArray(parsed.residual) ? parsed.residual.filter((value): value is string => typeof value === "string") : [],
        };
        log(result.ok ? "info" : "warn", "recuperacao de rede apos a instalacao", { ...result });
        return result;
    } catch (error) {
        const residual = [logError(error)];
        log("warn", "recuperacao de rede nao confirmada", { residual });
        return { ...EMPTY_NETWORK_RESTORE, ok: false, executed: true, residual };
    } finally {
        await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
}

/** Mensagem honesta: o script dizer que deu certo nao prova que o Windows navega. */
export function wireSockInstallFailureHint(restore: WireSockNetworkRestoreResult): string {
    if (!restore.executed) return "";
    if (restore.ok && restore.networkLockReset) return "A rede do Windows foi restaurada depois da falha da instalação.";
    if (restore.networkLockReset) return `O bloqueio de rede do driver foi removido, mas a recuperação ficou inconclusiva (${restore.residual.join("; ") || "sem detalhes"}).`;
    return `A instalação falhou e não foi possível confirmar a rede (${restore.residual.join("; ") || "sem detalhes"}). Use "Restaurar rede" do painel do plugin; se persistir, repita Reparo em Programas e Recursos do "WireSock Secure Connect".`;
}

async function hasWireSockUninstallRegistration(): Promise<{ registered: boolean; entries: string[]; locations: string[]; }> {
    const script = "$roots=@('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'); $found=@(); foreach($root in $roots){ try { Get-ItemProperty -Path $root -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and $_.DisplayName -match '(?i)wire\\s?sock|wglaunch' } | ForEach-Object { $found += [PSCustomObject]@{ name=[string]$_.DisplayName; location=[string]$_.InstallLocation; icon=[string]$_.DisplayIcon } } } catch {} }; ConvertTo-Json -Compress $found";
    try {
        const output = await new Promise<string>((resolve, reject) => {
            const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
                encoding: "utf8", windowsHide: true, timeout: 8000,
            }, (error, stdout) => error ? reject(error) : resolve(stdout));
            child.once("error", reject);
        });
        const entries = parseWireSockUninstallEntries(output);
        return { registered: entries.length > 0, entries, locations: parseWireSockUninstallLocations(output) };
    } catch {
        return { registered: false, entries: [], locations: [] };
    }
}

async function detectWireSockInstallState(): Promise<WireSockInstallState> {
    const installDir = wireSockSearchRoots().some(root => {
        try { return fs.existsSync(root) || fs.existsSync(path.join(root, "sdk")); } catch { return false; }
    });
    const registration = await hasWireSockUninstallRegistration();
    return classifyWireSockInstallState({
        compatiblePair: false,
        installDir,
        registered: registration.registered,
        driverService: isWireSockPacketFilterDriverInstalled(),
    });
}

let installInFlight: Promise<string> | null = null;
let validatedSdk: { candidate: WireSockCandidate; stamp: string } | null = null;

function wireSockCandidateStamp(candidate: Pick<WireSockCandidate, "executable" | "booster">): string | null {
    try {
        return [candidate.executable, candidate.booster].map(file => {
            const stat = fs.statSync(file);
            if (!stat.isFile()) throw new Error("SDK ausente");
            return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
        }).join("|");
    } catch {
        return null;
    }
}

export function ensureWireSockInstalled(log: WireSockLogger): Promise<string> {
    installInFlight ??= ensureWireSockInstalledOnce(log).finally(() => { installInFlight = null; });
    return installInFlight;
}

async function ensureWireSockInstalledOnce(log: WireSockLogger): Promise<string> {
    if (!isWindows()) throw new Error("A VPN do plugin nesta versão exige Windows x64.");
    if (process.arch !== "x64") throw new Error("A VPN do plugin nesta versão exige Windows x64.");
    if (validatedSdk && wireSockCandidateStamp(validatedSdk.candidate) === validatedSdk.stamp) {
        log("info", "reutilizando validação do SDK WireSock sem alterações", { version: validatedSdk.candidate.executableVersion });
        return validatedSdk.candidate.executable;
    }
    validatedSdk = null;
    const stamps = new Map(candidatePairs().map(pair => [pair.executable, wireSockCandidateStamp(pair)]));
    const candidates = await scanWireSockCandidatesAsync(log);
    const existing = selectWireSockCandidate(candidates);
    if (existing) {
        const stamp = wireSockCandidateStamp(existing);
        if (stamp !== null && stamps.get(existing.executable) === stamp) validatedSdk = { candidate: existing, stamp };
        lastWireSockSelection = { version: existing.executableVersion, upgrade: "nao_necessario" };
        log("info", "WireSock SDK compatível encontrado", { version: existing.executableVersion });
        return existing.executable;
    }
    const previous = selectWireSockCandidate(candidates, WIRESOCK_FALLBACK_VERSION);
    if (previous && upgradeFailedThisSession) {
        lastWireSockSelection = { version: previous.executableVersion, upgrade: "falhou_usando_anterior" };
        log("warn", "wiresock.upgrade.skipped", { version: previous.executableVersion, motivo: "a troca já falhou nesta sessão; reinicie o Discord para tentar de novo" });
        return previous.executable;
    }

    const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), "golive-plugin-wiresock-"));
    const installer = path.join(temporary, "wiresock-sdk.exe");
    const startedAt = Date.now();
    try {
        log("info", "baixando instalador oficial do WireSock", { version: WIRESOCK_VERSION });
        await downloadInstaller(installer, log);
        if (sha256(installer).toLowerCase() !== WIRESOCK_INSTALLER_SHA256)
            throw new Error("Hash do instalador WireSock não corresponde ao release oficial fixado.");
        const state = await detectWireSockInstallState();
        if (state === "stale") {
            log("warn", "instalacao anterior do WireSock esta pela metade; removendo antes de instalar", { state });
            try {
                await runElevatedInstaller(installer, "uninstall", WIRESOCK_UNINSTALL_TIMEOUT_MS);
            } catch (error) {
                const code = Number((error as { code?: unknown })?.code);
                if (code === 1223) throw new Error("A instalação do WireSock foi cancelada pelo usuário.");
                if (!WIRESOCK_ABSENT_EXIT_CODES.has(code)) log("warn", "desinstalacao anterior nao confirmada", { codigo: code, erro: logError(error) });
            }
        }
        log("info", "instalando WireSock com elevação do Windows");
        await runElevatedInstaller(installer, "install");
        let installed = await waitForCompatibleWireSock(WIRESOCK_SETTLE_TIMEOUT_MS);
        if (!installed) {
            // O setup entrou em manutencao e nao instalou (medido: /quiet devolve 0
            // em 3 s sobre uma instalacao registrada e nao escreve nada). O reparo e
            // o caminho que restaura o driver e o par no lugar.
            log("warn", "instalador terminou sem par compatível; tentando reparo", {});
            try {
                await runElevatedInstaller(installer, "repair");
            } catch (error) {
                const code = Number((error as { code?: unknown })?.code);
                if (code === 1223) throw new Error("A instalação do WireSock foi cancelada pelo usuário.");
                log("warn", "reparo do WireSock nao confirmado", { erro: logError(error) });
            }
            installed = await waitForCompatibleWireSock(WIRESOCK_SETTLE_TIMEOUT_MS);
        }
        if (!installed) {
            // O setup reinstala na pasta ja registrada; fora das raizes aceitas, repetir a
            // ativacao nunca acha o cliente. Dizer onde esta e como sair (#402).
            const registration = await hasWireSockUninstallRegistration();
            const foreign = wireSockForeignInstallLocations(registration.locations, wireSockSearchRoots());
            if (foreign.length > 0) {
                log("warn", "instalacao WireSock fora das raizes aceitas", { pastas: foreign.join(" | ") });
                throw new Error(wireSockForeignInstallMessage(foreign[0]));
            }
            throw new Error("O instalador WireSock terminou, mas não deixou uma instalação SDK compatível.");
        }
        lastWireSockSelection = { version: WIRESOCK_VERSION, upgrade: "ok" };
        return installed;
    } catch (error) {
        const exitCodeFromError = (error: unknown): number | null => {
            if (!error || typeof error !== "object" || !("code" in error)) return null;
            const code = Number(error.code);
            return Number.isFinite(code) ? code : null;
        };
        const exit = describeWireSockInstallerExit(exitCodeFromError(error));
        const cancelled = exit.code === 1223;
        // Reinicialização pedida pelo setup (3010/1641): a instalação nova pode estar pela metade,
        // não dá para confiar na anterior até o Windows reiniciar (mesma defesa da GUI,
        // wireSockInstallerExitKind). A mensagem do erro original é só "Command failed:
        // powershell.exe", sem o comando: o painel recebe o que fazer, e o código continua no erro.
        if (exit.code === 3010 || exit.code === 1641)
            throw Object.assign(new Error(`O instalador do WireSock pediu para reiniciar o Windows (código ${exit.code}). Reinicie o computador e ative a VPN de novo.`), { code: exit.code });
        // O setup ja tocou o driver: a maquina nao pode ficar sem saida por causa disso.
        const restore = cancelled ? null : await restoreWireSockNetwork(log, { force: true });
        const installerFolder = windowsInstallerFolderPresent();
        const setupErrors = collectWireSockInstallerLogErrors(startedAt);
        log(cancelled ? "warn" : "error", "wiresock.install.failed", {
            exit_code: exit.code ?? "desconhecido",
            significado: exit.meaning || undefined,
            msi_pasta_installer: installerFolder ?? undefined,
            setup_erros: setupErrors.length ? setupErrors : undefined,
            ...installerFolderDiagnosis(installerFolder),
            erro: logError(error),
            ...(restore ? { restore: { ...restore } } : {}),
        });
        // A versão anterior continua instalada (a falha do setup é desfeita por ele mesmo) e
        // funcionava até a exigência subir: ativar com ela é melhor que derrubar quem já usava.
        // O problema dos anexos nas rotas que fragmentam volta só nessa máquina, e fica no log.
        const stillThere = selectWireSockCandidate(scanWireSockCandidates(), WIRESOCK_FALLBACK_VERSION);
        if (stillThere) {
            upgradeFailedThisSession = true;
            lastWireSockSelection = { version: stillThere.executableVersion, upgrade: "falhou_usando_anterior" };
            log("warn", "wiresock.upgrade.fallback", {
                version: stillThere.executableVersion,
                esperado: WIRESOCK_VERSION,
                exit_code: exit.code ?? "desconhecido",
                motivo: "a troca do SDK falhou; ativando com a versão já instalada, sem a correção de fragmentos IP",
                ...installerFolderDiagnosis(installerFolder),
            });
            return stillThere.executable;
        }
        if (cancelled) throw new Error("A instalação do WireSock foi cancelada pelo usuário.");
        const exitText = exit.code !== null && exit.code !== 1
            ? ` O instalador saiu com o código ${exit.code}${exit.meaning ? ` (${exit.meaning})` : ""}.`
            : "";
        const folderText = installerFolder === false
            ? " A pasta Installer do Windows (%SystemRoot%\\Installer) não existe; sem ela nenhum pacote MSI instala."
            : "";
        const hint = restore ? wireSockInstallFailureHint(restore) : "";
        throw new Error(`Não foi possível preparar o WireSock: ${logError(error)}${exitText}${folderText}${hint ? ` ${hint}` : ""}`);
    } finally {
        await fs.promises.rm(temporary, { recursive: true, force: true }).catch(() => {});
    }
}

export function validateWireGuardProfile(raw: string): WireGuardConfigValidation {
    return validateWireGuardConfig(raw);
}

/**
 * Direitos que deixam alterar a pasta do SDK do WireSock: criar arquivos e subpastas, apagar ou
 * renomear o que há nela, mudar atributos, a ACL ou o dono, além de GENERIC_WRITE e GENERIC_ALL.
 * Leitura, execução, ReadPermissions e Synchronize ficam de fora, então o RX que Users herda em
 * Program Files (0x1200A9) não conta. FullControl e Modify não servem de máscara: incluem leitura
 * e Synchronize, e qualquer ACE de Users passaria por escrita.
 */
export const WIRESOCK_FOLDER_WRITE_RIGHTS = 0x2 // WriteData: criar arquivos
    | 0x4 // AppendData: criar subpastas
    | 0x10 // WriteExtendedAttributes
    | 0x40 // DeleteSubdirectoriesAndFiles
    | 0x100 // WriteAttributes
    | 0x1_0000 // Delete
    | 0x4_0000 // ChangePermissions
    | 0x8_0000 // TakeOwnership
    | 0x1000_0000 // GENERIC_ALL
    | 0x4000_0000; // GENERIC_WRITE

/**
 * Códigos de saída da retomada e do script elevado quando outro WireSock está ativo. A inspeção que
 * decide iniciar o serviço do plugin pode ter segundos, e o UAC da publicação, bem mais: o próprio
 * script confere de novo logo antes do início e logo depois dele.
 */
export const WIRESOCK_SLOT_EXIT = {
    /** Visto antes do início: o serviço do plugin não foi iniciado. */
    refused: 3,
    /** Visto depois do início: o serviço do plugin foi parado de novo. */
    stopped: 4,
    /** Visto depois do início, e o serviço do plugin não parou. */
    residual: 5,
} as const;

/**
 * Trechos da retomada e do script elevado contra outro WireSock ativo ao lado do serviço do plugin:
 * outro serviço do WireSock fora de Stopped, ou um wiresock-client.exe cujo -config não é um dos
 * perfis do plugin em `allowed`. Sem a linha de comando, que o Windows não mostra a quem não é admin
 * num processo do SYSTEM, o processo só é do plugin quando é o do serviço dele. `define` vai antes do
 * try, `before` logo antes do início e `after` logo depois da espera pelo Running, no mesmo try, com
 * $name e $expected do script. A leitura que falha depois do início só vai ao stderr, e quem chama
 * confirma o estado com a inspeção: a retomada que funcionou não vira falha. A parada de volta só
 * para o serviço do plugin com o comando dele. Na retomada, sem elevação, ela usa o sc.exe stop,
 * como a pausa, que funciona com a permissão do AST. No script elevado, usa o Stop-Service, como o
 * resto dele.
 */
function otherWireSockGuard(allowed: readonly string[], elevated: boolean): { define: string; before: string; after: string } {
    const others = VPN_SERVICE_NAMES.filter(name => name !== "wiresock-client-service");
    const stop = elevated
        ? "Stop-Service -Name $name -Force"
        : `& sc.exe stop $name | Out-Null
      if($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1062){ throw 'Falha ao solicitar parada do serviço WireSock' }`;
    // O perfil de cada wiresock-client.exe é comparado como texto, como no inspectWireSock: sem as aspas,
    // com as barras normalizadas e sem diferença de maiúsculas. O caminho não é resolvido, e um nome
    // curto (8.3), como o %LOCALAPPDATA% pode ter, continua batendo com o caminho que o plugin montou.
    return {
        define: `function Test-OtherWireSock {
  $allowed=@(${allowed.map(file => quotePowerShell(path.win32.resolve(file))).join(",")})
  $own=@(Get-CimInstance Win32_Service -Filter "Name='wiresock-client-service'" -ErrorAction Stop | Where-Object { $_.Name -eq 'wiresock-client-service' })
  $ownPid=if($own.Count -gt 0){ [int]$own[0].ProcessId }else{ 0 }
  foreach($other in @(${others.map(quotePowerShell).join(",")})){
    $found=@(Get-CimInstance Win32_Service -Filter "Name='$other'" -ErrorAction Stop | Where-Object { $_.Name -eq $other })
    if($found.Count -gt 0 -and $found[0].State -ne 'Stopped'){ return $true }
  }
  foreach($client in @(Get-CimInstance Win32_Process -Filter "Name='wiresock-client.exe'" -ErrorAction Stop)){
    $commandLine=[string]$client.CommandLine
    if([string]::IsNullOrWhiteSpace($commandLine)){
      if($ownPid -gt 0 -and [int]$client.ProcessId -eq $ownPid){ continue }
      return $true
    }
    $match=[regex]::Match($commandLine,'(?i)(?:^|\\s)--?config\\s+(?:"([^"]+)"|(\\S+))')
    if(-not $match.Success){ return $true }
    $actual=if($match.Groups[1].Success){$match.Groups[1].Value}else{$match.Groups[2].Value}
    $normalized=($actual.Trim().Trim('"') -replace '[\\\\/]+','\\')
    if($allowed -notcontains $normalized){ return $true }
  }
  return $false
}`,
        before: `if(Test-OtherWireSock){ [Console]::Error.WriteLine('Outro WireSock está ativo. O serviço do plugin não foi iniciado.'); exit ${WIRESOCK_SLOT_EXIT.refused} }`,
        after: `$conflict=$false
  try { $conflict=Test-OtherWireSock } catch { [Console]::Error.WriteLine($_.Exception.Message) }
  if($conflict){
    try {
      $started=Get-CimInstance Win32_Service -Filter "Name='$name'" -ErrorAction Stop
      if(-not $started -or $started.PathName -cne $expected){ throw 'O serviço WireSock mudou e não foi parado' }
      ${stop}
      (Get-Service -Name $name).WaitForStatus('Stopped',[TimeSpan]::FromSeconds(20))
    } catch { [Console]::Error.WriteLine($_.Exception.Message); exit ${WIRESOCK_SLOT_EXIT.residual} }
    [Console]::Error.WriteLine('Outro WireSock subiu durante o início. O serviço do plugin foi parado de novo.')
    exit ${WIRESOCK_SLOT_EXIT.stopped}
  }`,
    };
}

/**
 * Funções do PowerShell para a pasta e o perfil do serviço no ProgramData, usadas pelo script elevado
 * e pelo que apaga a cópia no logout da Proton.
 *
 * A pasta só é reaproveitada no estado em que a publicação a deixa: uma pasta comum, com as regras
 * protegidas e com o SYSTEM ou os Administradores como dono, e com o perfil dentro, como arquivo comum
 * de um desses donos. Fora desse estado, o que estiver no caminho é renomeado, e a pasta nova é criada
 * com o dono e as regras, numa operação só, num nome temporário, e só depois recebe o nome
 * GoLiveBypass. Isso vale, por exemplo, para a pasta vazia que fica depois do logout e para a que tem
 * as permissões herdadas do ProgramData, que ficava quando o script falhava antes de aplicar as
 * regras, como no #506. O nome antigo só é apagado se já estiver vazio, e nada dentro dele é apagado.
 *
 * O perfil é sempre um arquivo novo, criado com o dono e as regras dele num nome temporário e depois
 * renomeado para o nome do perfil. Uma falha antes dessa troca deixa o perfil anterior no lugar.
 *
 * A Disable-ServiceProfileService desativa o serviço só quando ele lê a cópia.
 *
 * `$owner` é o dono do que o script cria e recebe o controle total junto com o SYSTEM. No serviço, são
 * os Administradores. `$owners` são os donos aceitos no que já existe, e a conferência do fim aceita
 * os dois. O teste no Windows usa o próprio usuário como `$owner`, porque sem elevação o dono não pode
 * ser o grupo dos Administradores. `$required` pede o perfil dentro da pasta.
 */
function serviceFolderScript(): string {
    return `function Test-ServiceItem($item,[string[]]$owners,[bool]$protected){
  if(-not $item.Exists -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)){ return $false }
  try { $acl=$item.GetAccessControl() } catch { return $false }
  return ((-not $protected -or $acl.AreAccessRulesProtected) -and ($owners -contains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value))
}
function Test-ServiceFolder([string]$dir,[string[]]$owners,[bool]$required){
  if(-not (Test-ServiceItem ([IO.DirectoryInfo]::new($dir)) $owners $true)){ return $false }
  $file=Join-Path $dir 'wiresock-discord.conf'
  if([IO.Directory]::Exists($file)){ return $false }
  $item=[IO.FileInfo]::new($file)
  if(-not $item.Exists){ return (-not $required) }
  return (Test-ServiceItem $item $owners $false)
}
function Initialize-ServiceFolder([string]$dir,[Security.Principal.SecurityIdentifier]$owner,[string[]]$owners){
  $all=[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
  $users=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
  $acl=[Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($owner)
  $acl.SetAccessRuleProtection($true,$false)
  foreach($sid in [Security.Principal.SecurityIdentifier]::new('S-1-5-18'),$owner){
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl',$all,'None','Allow'))
  }
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($users,'Traverse','None','None','Allow'))
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($users,'ReadAttributes',$all,'None','Allow'))
  if(Test-ServiceFolder $dir $owners $true){ [IO.Directory]::SetAccessControl($dir,$acl) } else {
    if([IO.Directory]::Exists($dir) -or [IO.File]::Exists($dir)){
      $old="$dir.$([guid]::NewGuid().ToString('N')).old"
      [IO.Directory]::Move($dir,$old)
      try { [IO.Directory]::Delete($old,$false) } catch {}
    }
    $new="$dir.$([guid]::NewGuid().ToString('N')).new"
    $null=[IO.Directory]::CreateDirectory($new,$acl)
    try { [IO.Directory]::Move($new,$dir) } catch { try { [IO.Directory]::Delete($new,$false) } catch {}; throw }
  }
  if(-not (Test-ServiceFolder $dir (@($owner.Value)+$owners) $false)){ throw 'A pasta do perfil do serviço não ficou protegida' }
}
function Write-ServiceProfile([string]$file,[byte[]]$data,[Security.Principal.SecurityIdentifier]$owner){
  $acl=[Security.AccessControl.FileSecurity]::new()
  $acl.SetOwner($owner)
  $acl.SetAccessRuleProtection($true,$false)
  foreach($sid in [Security.Principal.SecurityIdentifier]::new('S-1-5-18'),$owner){
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'))
  }
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545'),'ReadAttributes','Allow'))
  $new="$file.$([guid]::NewGuid().ToString('N')).new"
  try {
    $stream=[IO.FileStream]::new($new,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$acl)
    try { $stream.Write($data,0,$data.Length) } finally { $stream.Dispose() }
    if([IO.File]::Exists($file)){ [IO.File]::Delete($file) }
    [IO.File]::Move($new,$file)
  } finally { try { if([IO.File]::Exists($new)){ [IO.File]::Delete($new) } } catch {} }
}
function Disable-ServiceProfileService([string]$target){
  $info=Get-CimInstance Win32_Service -Filter "Name='wiresock-client-service'"
  if($info -and ([string]$info.PathName).IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0){ Set-Service -Name $info.Name -StartupType Disabled }
}`;
}

/**
 * O script elevado da publicação. A pasta e o perfil seguem o serviceFolderScript, na pasta ProgramData
 * do sistema, que o script pede ao Windows, e o perfil que o plugin passa precisa ser o dessa pasta,
 * caractere por caractere. O hash é conferido nos mesmos bytes que o script grava: se o perfil do
 * plugin mudar depois de preparado, nada é publicado e o serviço não inicia com um perfil diferente do
 * que o plugin preparou.
 *
 * O serviço que já lê a cópia fica desativado enquanto a pasta e o perfil são trocados, e um registro
 * com outro perfil não é desativado. O serviço é parado antes da troca do perfil, e só depois de o
 * perfil ser gravado volta ao início manual. Uma publicação que falha no meio deixa desativado o
 * serviço que lê a cópia, e a próxima o reativa.
 */
function serviceScript(executable: string, configPath: string, sourcePath: string, sha256: string): string {
    const expected = `"${executable}" service -config "${configPath}" -log-level info -network-lock disabled`;
    const guard = otherWireSockGuard([configPath, sourcePath], true);
    return `$ErrorActionPreference='Stop'
${guard.define}
${serviceFolderScript()}
try {
  $name='wiresock-client-service'
  $source=${quotePowerShell(sourcePath)}
  $target=${quotePowerShell(configPath)}
  $sha=${quotePowerShell(sha256)}
  # O serviço roda como SYSTEM: o binário escolhido não pode estar numa pasta que o
  # usuário consiga reescrever (WinGet por usuário, TEMP etc.).
  $exeAcl=Get-Acl -LiteralPath (Split-Path -Parent ${quotePowerShell(executable)})
  $current=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $writeMask=${WIRESOCK_FOLDER_WRITE_RIGHTS}
  foreach($ace in $exeAcl.Access){
    if($ace.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow){ continue }
    # ACE só de herança para subpastas não vale para a pasta nem para os arquivos dela.
    if((($ace.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) -and (($ace.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ObjectInherit) -eq 0)){ continue }
    if((([int]$ace.FileSystemRights) -band $writeMask) -eq 0){ continue }
    try { $aceSid=$ace.IdentityReference.Translate([Security.Principal.SecurityIdentifier]) } catch { continue }
    if($aceSid -eq $current -or $aceSid.Value -in @('S-1-1-0','S-1-5-11','S-1-5-32-545')){ throw 'A pasta do WireSock é gravável pelo usuário; instale o SDK em Program Files' }
  }
  if(-not (Test-Path -LiteralPath $source -PathType Leaf)){ throw 'O perfil do serviço não está disponível' }
  $dir=Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'GoLiveBypass'
  if(-not [string]::Equals($target,(Join-Path $dir 'wiresock-discord.conf'),[StringComparison]::Ordinal)){ throw 'O perfil do serviço precisa ficar no ProgramData do sistema' }
  $data=[IO.File]::ReadAllBytes($source)
  if(([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)) -replace '-') -ine $sha){ throw 'O perfil do serviço mudou durante a preparação' }
  $admins=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
  Disable-ServiceProfileService $target
  Initialize-ServiceFolder $dir $admins @('S-1-5-18','S-1-5-32-544')
  $expected=${quotePowerShell(expected)}
  $service=Get-Service -Name $name -ErrorAction SilentlyContinue
  if($service -and $service.Status -ne 'Stopped') { Stop-Service -Name $name -Force; $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(20)) }
  Write-ServiceProfile $target $data $admins
  if(-not $service) {
    & ${quotePowerShell(executable)} install -start-type 3 -config ${quotePowerShell(configPath)} -log-level info -network-lock disabled
    if($LASTEXITCODE -ne 0){ throw 'Falha ao instalar o serviço WireSock' }
  }
  $info=Get-CimInstance Win32_Service -Filter "Name='$name'"
  if(-not $info){ throw 'Serviço WireSock não encontrado após instalação' }
  $change=Invoke-CimMethod -InputObject $info -MethodName Change -Arguments @{PathName=$expected;StartMode='Manual'}
  if($change.ReturnValue -ne 0){ throw "Falha ao atualizar o perfil do serviço: $($change.ReturnValue)" }
  $actual=Get-CimInstance Win32_Service -Filter "Name='$name'"
  if($actual.PathName -cne $expected){ throw 'O serviço WireSock permaneceu com outra configuração' }
  ${guard.before}
  Start-Service -Name $name
  (Get-Service -Name $name).WaitForStatus('Running',[TimeSpan]::FromSeconds(20))
  ${guard.after}
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
}

/**
 * Resultado de um comando do WireSock que pode pedir o UAC. "declined" é o UAC recusado pelo
 * usuário (código 1223 do Windows), que quem chama trata à parte de uma falha.
 */
export type WireSockElevationResult = "ok" | "declined" | "failed";

export async function ensureStreamTunnelControl(configPath: string, log: WireSockLogger): Promise<WireSockElevationResult> {
    if (!isWindows()) return "failed";
    try {
        const identity = await runWindowsCommand("whoami.exe", ["/user", "/fo", "csv", "/nh"], 10_000, { readOnly: true });
        const sid = identity.match(/\bS-1-(?:5-21|12-1)-\d+-\d+-\d+-\d+\b/)?.[0];
        if (!sid) throw new Error("Não consegui identificar o usuário Windows para controlar o túnel.");
        // Consulta, início e parada; não concede alteração de configuração nem de ACL.
        const script = `$ErrorActionPreference='Stop'
try {
  $name='wiresock-client-service'
  $service=Get-CimInstance Win32_Service -Filter "Name='$name'"
  $match=[regex]::Match([string]$service.PathName,'(?i)(?:^|\\s)-config\\s+(?:"([^"]+)"|(\\S+))')
  $actual=if($match.Groups[1].Success){$match.Groups[1].Value}else{$match.Groups[2].Value}
  if(-not $match.Success -or [IO.Path]::GetFullPath($actual) -ine ${quotePowerShell(path.resolve(configPath))}){ throw 'O serviço WireSock não usa o perfil do plugin' }
  $sddl=(& sc.exe sdshow $name | Where-Object { $_.Trim().StartsWith('D:') }) -join ''
  if($LASTEXITCODE -ne 0 -or -not $sddl){ throw 'Não consegui consultar a permissão do serviço WireSock' }
  $security=[Security.AccessControl.CommonSecurityDescriptor]::new($false,$false,$sddl)
  $sid=[Security.Principal.SecurityIdentifier]::new(${quotePowerShell(sid)})
  $mask=0x35
  $granted=0
  foreach($ace in $security.DiscretionaryAcl){
    if($ace.SecurityIdentifier -eq $sid -and $ace.AceQualifier -eq [Security.AccessControl.AceQualifier]::AccessAllowed){ $granted=$granted -bor $ace.AccessMask }
  }
  if(($granted -band $mask) -eq $mask){ exit 0 }
  $security.DiscretionaryAcl.AddAccess([Security.AccessControl.AccessControlType]::Allow,$sid,$mask,[Security.AccessControl.InheritanceFlags]::None,[Security.AccessControl.PropagationFlags]::None)
  $updatedSddl=$security.GetSddlForm([Security.AccessControl.AccessControlSections]::Access)
  & sc.exe sdset $name $updatedSddl
  if($LASTEXITCODE -ne 0){ throw 'Não consegui preparar o controle automático do túnel' }
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
        return await runAsAdministratorAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], log);
    } catch (error) {
        log("warn", "não consegui preparar o controle automático do túnel", { erro: logError(error) });
        return "failed";
    }
}

/**
 * Saída do script de revogação quando o usuário tem a permissão do AST no serviço e o Windows nega o
 * sdset sem elevação (o sc.exe sai com 5, acesso negado). Só ela leva ao UAC: sem a permissão, o
 * script sai com 0, e outra falha vai para o log sem UAC.
 */
export const STREAM_TUNNEL_REVOKE_DENIED_EXIT = 5;

export async function revokeStreamTunnelControl(log: WireSockLogger, configPath = streamTunnelServiceConfigPath()): Promise<boolean> {
    if (!isWindows()) return true;
    try {
        const identity = await runWindowsCommand("whoami.exe", ["/user", "/fo", "csv", "/nh"], 10_000, { readOnly: true });
        const sid = identity.match(/\bS-1-(?:5-21|12-1)-\d+-\d+-\d+-\d+\b/)?.[0];
        if (!sid) throw new Error("Não consegui identificar o usuário Windows para revogar o controle do túnel.");
        // RemoveAccess tira só os bits de consulta, início e parada da ACE do usuário, também
        // quando ela reúne outros direitos. No powershell.exe não há RemoveAccessSpecific de três
        // argumentos (o script saía com erro e nada era revogado), e a versão de cinco só remove
        // uma ACE com exatamente essa máscara.
        const script = `$ErrorActionPreference='Stop'
try {
  $name='wiresock-client-service'
  $service=Get-CimInstance Win32_Service -Filter "Name='$name'"
  if(-not $service){ exit 0 }
  $match=[regex]::Match([string]$service.PathName,'(?i)(?:^|\\s)-config\\s+(?:"([^"]+)"|(\\S+))')
  $actual=if($match.Groups[1].Success){$match.Groups[1].Value}else{$match.Groups[2].Value}
  if(-not $match.Success -or [IO.Path]::GetFullPath($actual) -ine ${quotePowerShell(path.win32.resolve(configPath))}){ exit 0 }
  $sddl=(& sc.exe sdshow $name | Where-Object { $_.Trim().StartsWith('D:') }) -join ''
  if($LASTEXITCODE -ne 0 -or -not $sddl){ throw 'Não consegui consultar a permissão do serviço WireSock' }
  $security=[Security.AccessControl.CommonSecurityDescriptor]::new($false,$false,$sddl)
  $sid=[Security.Principal.SecurityIdentifier]::new(${quotePowerShell(sid)})
  $mask=0x35
  $granted=0
  foreach($ace in $security.DiscretionaryAcl){
    if($ace.SecurityIdentifier -eq $sid -and $ace.AceQualifier -eq [Security.AccessControl.AceQualifier]::AccessAllowed){ $granted=$granted -bor $ace.AccessMask }
  }
  if(($granted -band $mask) -eq 0){ exit 0 }
  $null=$security.DiscretionaryAcl.RemoveAccess([Security.AccessControl.AccessControlType]::Allow,$sid,$mask,[Security.AccessControl.InheritanceFlags]::None,[Security.AccessControl.PropagationFlags]::None)
  $updatedSddl=$security.GetSddlForm([Security.AccessControl.AccessControlSections]::Access)
  & sc.exe sdset $name $updatedSddl
  if($LASTEXITCODE -eq 5){ exit ${STREAM_TUNNEL_REVOKE_DENIED_EXIT} }
  if($LASTEXITCODE -ne 0){ throw 'Não consegui revogar o controle automático do túnel' }
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
        // O UAC só vem quando o script, sem elevação, acha a permissão e não consegue tirá-la. O UAC
        // recusado não conta como revogação feita: a permissão continua no serviço.
        return await runAsAdministratorAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], log, { elevateOnExit: STREAM_TUNNEL_REVOKE_DENIED_EXIT }) === "ok";
    } catch (error) {
        log("warn", "não consegui revogar o controle automático do túnel", { erro: logError(error) });
        return false;
    }
}

/**
 * Saída do script que apaga a cópia do perfil do serviço quando ele acha a cópia e roda sem elevação.
 * Só ela leva ao UAC: sem a cópia, o script sai com 0.
 */
export const SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT = 6;

/**
 * A remoção da cópia do perfil numa pasta, fora do corpo do script para o teste no Windows rodá-la numa
 * pasta temporária. Sem a cópia, devolve 0. Com ela e sem elevação, devolve a saída que leva ao UAC.
 * Com elevação, só apaga com a pasta no estado em que a publicação a deixa, como descrito no
 * serviceFolderScript, e fora dele lança erro sem apagar nada.
 */
function serviceProfileRemovalFunction(): string {
    return `function Remove-ServiceProfile([string]$dir,[string[]]$owners,[bool]$elevated){
  $file=Join-Path $dir 'wiresock-discord.conf'
  if(-not [IO.File]::Exists($file)){ return 0 }
  if(-not $elevated){ return ${SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT} }
  if(-not (Test-ServiceFolder $dir $owners $true)){ throw 'A pasta do perfil do serviço não está no estado da publicação' }
  [IO.File]::Delete($file)
  return 0
}`;
}

/**
 * Apaga a cópia do perfil que o serviço do plugin lê no ProgramData, com a Remove-ServiceProfile. O
 * caminho que o plugin passa precisa ser o da pasta ProgramData do sistema, como na publicação. Com
 * elevação, o serviço que lê a cópia é desativado antes de ela ser apagada.
 */
function serviceProfileRemovalScript(configPath: string): string {
    return `$ErrorActionPreference='Stop'
${serviceFolderScript()}
${serviceProfileRemovalFunction()}
try {
  $target=${quotePowerShell(configPath)}
  $dir=Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'GoLiveBypass'
  if(-not [string]::Equals($target,(Join-Path $dir 'wiresock-discord.conf'),[StringComparison]::Ordinal)){ throw 'O perfil do serviço precisa ficar no ProgramData do sistema' }
  $elevated=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if($elevated){ Disable-ServiceProfileService $target }
  exit (Remove-ServiceProfile $dir @('S-1-5-18','S-1-5-32-544') $elevated)
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
}

/**
 * Apaga, no logout da Proton, a cópia do perfil no ProgramData e, quando o serviço está registrado para
 * ler essa cópia, o desativa até a próxima publicação. Sem a cópia, nada muda e não há UAC. Com ela, o
 * UAC vem uma vez, com o mesmo prazo da publicação para a resposta. Recusado ou com falha, a cópia fica
 * no ProgramData.
 */
export async function removeServiceProfileCopy(log: WireSockLogger, configPath = streamTunnelServiceConfigPath()): Promise<WireSockElevationResult> {
    if (!isWindows()) return "ok";
    try {
        const script = serviceProfileRemovalScript(configPath);
        return await runAsAdministratorAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], log, { elevateOnExit: SERVICE_PROFILE_REMOVAL_ELEVATE_EXIT, elevatedTimeoutMs: 120_000 });
    } catch (error) {
        log("warn", "não consegui apagar a cópia do perfil do serviço WireSock", { erro: logError(error) });
        return "failed";
    }
}

/**
 * O comando do serviço do plugin que a retomada sem elevação confere antes de iniciá-lo, o mesmo que o
 * script elevado grava no serviço.
 */
function pluginServiceCommand(executable: string, configPath: string): string {
    return `"${executable}" service -config "${configPath}" -log-level info -network-lock disabled`;
}

// A leitura do estado vem no mesmo script, depois do catch da retomada, num try só dela e sem exit:
// um erro do WMI logo depois do Start-Service só deixa o script sem a leitura, e quem chama confirma
// o estado com outra inspeção. Fora de um try, esse erro fazia o script sair com erro, e a retomada
// que tinha funcionado caía na publicação com UAC, que para e reinicia o serviço. `configPath` é o
// perfil do serviço e `pluginConfigPath`, o do plugin, que a conferência de outro WireSock também aceita.
function resumeServiceScript(executable: string, configPath: string, pluginConfigPath: string): string {
    const expected = pluginServiceCommand(executable, configPath);
    const guard = otherWireSockGuard([configPath, pluginConfigPath], false);
    return `$ErrorActionPreference='Stop'
${guard.define}
try {
  $name='wiresock-client-service'
  $expected=${quotePowerShell(expected)}
  $service=Get-CimInstance Win32_Service -Filter "Name='$name'"
  if(-not $service -or $service.PathName -cne $expected){ throw 'O serviço WireSock mudou; ative a VPN novamente pelo painel' }
  ${guard.before}
  Start-Service -Name $name
  (Get-Service -Name $name).WaitForStatus('Running',[TimeSpan]::FromSeconds(20))
  ${guard.after}
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
try {
  ${wireSockSnapshotScript(VPN_SERVICE_NAMES)}
} catch { [Console]::Error.WriteLine($_.Exception.Message) }`;
}

// A falha sai com 1 quando a parada foi pedida, ou já estava em curso, e não se confirmou: o serviço
// ainda pode parar, e quem chama segue lendo o estado. Sai com 2 quando nenhuma parada foi pedida,
// porque o serviço está em outro perfil, o sc.exe stop foi negado ou a leitura do serviço falhou
// antes. O serviço segue como estava, e esperar por ele não muda nada.
function pauseServiceScript(configPath: string, services: string[]): string {
    // Mantém sc.exe stop, compatível com as permissões mínimas já concedidas pelo AST.
    const allowed = [path.win32.resolve(configPath), path.win32.resolve(streamTunnelServiceConfigPath())];
    return `$ErrorActionPreference='Stop'
$requested=$false
try {
  $allowed=@(${allowed.map(quotePowerShell).join(",")})
  foreach($name in @(${services.map(quotePowerShell).join(",")})){
    $service=Get-CimInstance Win32_Service -Filter "Name='$name'" -ErrorAction Stop
    if(-not $service){ continue }
    $match=[regex]::Match([string]$service.PathName,'(?i)(?:^|\\s)--?config\\s+(?:"([^"]+)"|(\\S+))')
    $actual=if($match.Groups[1].Success){$match.Groups[1].Value}else{$match.Groups[2].Value}
    if(-not $match.Success -or $allowed -notcontains [IO.Path]::GetFullPath($actual)){ throw 'O serviço WireSock não usa o perfil do plugin' }
    $controller=Get-Service -Name $name
    if($controller.Status -ne 'Stopped'){
      if($controller.Status -ne 'StopPending'){
        & sc.exe stop $name | Out-Null
        if($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1062){ throw 'Falha ao solicitar parada do serviço WireSock' }
      }
      $requested=$true
      $controller.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(20))
    }
  }
  ${wireSockSnapshotScript(VPN_SERVICE_NAMES)}
} catch { [Console]::Error.WriteLine($_.Exception.Message); if($requested){ exit 1 }; exit 2 }`;
}

// O script vai uma vez só, como literal, e o próprio wrapper o codifica para o processo elevado.
// Em base64 duas vezes dentro de um wrapper também em base64, o script do serviço do AST gerava
// uma linha de comando de mais de 70 mil caracteres, acima do limite de 32.767 do Windows: o
// processo nem era criado (erro 206), antes de qualquer UAC.
function elevatedPowerShellArgs(script: string): string[] {
    const wrapper = `$ErrorActionPreference='Stop'
$inner=${quotePowerShell(script)}
$encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($inner))
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=New-Object Security.Principal.WindowsPrincipal($identity)
if($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){ & powershell.exe -NoProfile -NonInteractive -EncodedCommand $encoded; exit $LASTEXITCODE }
$child=Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList ('-NoProfile -NonInteractive -EncodedCommand ' + $encoded)
exit $child.ExitCode`;
    return ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(wrapper, "utf16le").toString("base64")];
}

/**
 * Registro, no estado do próprio plugin, do SHA-256 do perfil que o script elevado publicou por
 * último na cópia protegida do serviço. A retomada sem elevação só confere o comando do serviço e
 * o inicia, sem ver o conteúdo dessa cópia: sem o registro, depois de uma atualização do Discord
 * (o AllowedApps leva o caminho da versão instalada), de uma troca de rota ou de um perfil novo, o
 * AST subia o serviço com o perfil anterior e ainda indicava sucesso.
 *
 * O registro só escolhe entre retomar e publicar de novo. Apagado ou alterado, custa no máximo um
 * UAC a mais ou retoma o perfil que já está na cópia protegida, publicado pelo script elevado; não
 * muda nenhuma permissão nem o comando do serviço.
 */
export const PUBLISHED_SERVICE_PROFILE_FILE = "wiresock-service-published.sha256";

/**
 * Versão do script elevado que publicou o perfil, gravada no registro antes do SHA-256. A 2 é a que
 * confere a pasta do ProgramData e grava o perfil como arquivo novo, como descrito no
 * serviceFolderScript. Um registro de outra versão, ou sem ela, como os das versões anteriores, não
 * vale para a retomada: a próxima ativação publica de novo, com um UAC, e a pasta passa pela
 * conferência.
 */
export const PUBLISHED_SERVICE_PROFILE_VERSION = 2;

function readPublishedServiceProfile(recordPath: string): string | null {
    try {
        const match = /^(\d+):([0-9a-f]{64})$/.exec(fs.readFileSync(recordPath, "utf8").trim());
        return match && Number(match[1]) === PUBLISHED_SERVICE_PROFILE_VERSION ? match[2] : null;
    } catch {
        return null;
    }
}

/**
 * Grava o registro de forma atômica, ou o apaga quando `digest` é nulo. Uma falha só vai para o
 * log e não interrompe a ativação; o efeito é o de um registro apagado ou alterado, descrito acima.
 */
function writePublishedServiceProfile(recordPath: string, digest: string | null, log: WireSockLogger): void {
    const staging = `${recordPath}.${process.pid}.${Date.now()}.tmp`;
    try {
        if (digest === null) {
            fs.rmSync(recordPath, { force: true });
            return;
        }
        fs.writeFileSync(staging, `${PUBLISHED_SERVICE_PROFILE_VERSION}:${digest}`, "utf8");
        fs.renameSync(staging, recordPath);
    } catch (error) {
        try { fs.rmSync(staging, { force: true }); } catch {}
        // Só o código do erro: a mensagem do fs traz o caminho do registro, na pasta do usuário.
        const code = (error as { code?: unknown } | null)?.code;
        log("warn", "não consegui atualizar o registro do perfil publicado no serviço WireSock", { codigo: typeof code === "string" ? code : "desconhecido" });
    }
}

/**
 * O perfil como o serviço do plugin o lê, o SHA-256 dele e o registro da última publicação, ao lado
 * do perfil do plugin. A retomada sem elevação só vale quando o registro tem esse SHA-256.
 */
function serviceProfilePublication(configPath: string, rawConfig: string, allowedApps: string): { sanitized: string; digest: string; record: string } {
    const sanitized = sanitizeWireGuardConfig(rawConfig, allowedApps);
    return {
        sanitized,
        digest: crypto.createHash("sha256").update(sanitized, "utf8").digest("hex"),
        record: path.join(path.dirname(path.resolve(configPath)), PUBLISHED_SERVICE_PROFILE_FILE),
    };
}

/**
 * A ativação automática deste perfil retomaria o serviço do plugin sem elevação, como em
 * startWireSockService: o perfil é o último que o script elevado publicou, e o serviço está
 * registrado com o comando que a retomada confere, para o SDK numa das pastas aceitas. A leitura do
 * serviço, sem elevação, só roda com o registro certo e com a cópia do serviço no ProgramData. Sem o
 * registro, com outro perfil, sem a cópia, sem o serviço, com outro comando ou sem a leitura, a
 * resposta é false, e nada muda no Windows.
 */
export async function streamTunnelServiceResumable(configPath: string, rawConfig: string, allowedAppPaths: string[]): Promise<boolean> {
    if (!isWindows() || process.arch !== "x64") return false;
    try {
        if (!validateWireGuardProfile(rawConfig).valid) return false;
        const { digest, record } = serviceProfilePublication(configPath, rawConfig, formatAllowedApps(allowedAppPaths));
        if (readPublishedServiceProfile(record) !== digest) return false;
        const serviceTarget = streamTunnelServiceConfigPath();
        if (!fs.existsSync(serviceTarget)) return false;
        const expected = candidatePairs().map(pair => pluginServiceCommand(pair.executable, serviceTarget));
        if (expected.length === 0) return false;
        const names = ["wiresock-client-service"];
        const output = await runWindowsCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", wireSockSnapshotScript(names)], 8000, { readOnly: true });
        const command = parseWireSockSnapshot(output, names)?.services[0]?.command;
        return typeof command === "string" && expected.includes(command);
    } catch {
        return false;
    }
}

/**
 * O serviço do plugin ficou ligado ao lado de outro WireSock. Leva `serviceStarted` e `residual`:
 * quem chama não consegue pará-lo por essa leitura e fica com o lock, em recuperação manual.
 */
function otherWireSockResidualError(): Error {
    return Object.assign(
        new Error("Outro WireSock está ativo, e o serviço do plugin ficou ligado ao lado dele. Desative o outro WireSock e use Restaurar rede."),
        { serviceStarted: true, residual: true },
    );
}

/**
 * Erro da retomada ou do script elevado que saiu porque outro WireSock está ativo, pelo código de
 * saída dele (veja WIRESOCK_SLOT_EXIT), ou null para outro erro. Ele não leva à publicação com UAC
 * nem à mensagem genérica de permissão de administrador.
 */
function otherWireSockStartError(error: unknown): Error | null {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === WIRESOCK_SLOT_EXIT.refused || code === WIRESOCK_SLOT_EXIT.stopped)
        return new Error("Outro WireSock está ativo. Desative-o antes de usar a VPN do plugin.");
    if (code === WIRESOCK_SLOT_EXIT.residual) return otherWireSockResidualError();
    return null;
}

export async function startWireSockService(
    configPath: string,
    rawConfig: string,
    allowedAppPaths: string[],
    log: WireSockLogger,
    options: { resumeExisting?: boolean; preferExisting?: boolean; confirmedInspection?: WireSockInspection } = {},
): Promise<WireSockStartResult> {
    if (!isWindows() || process.arch !== "x64") throw new Error("A VPN do plugin nesta versão exige Windows x64.");
    const allowedApps = formatAllowedApps(allowedAppPaths);
    const validation = validateWireGuardProfile(rawConfig);
    if (!validation.valid) throw new Error(validation.error);

    const current = options.confirmedInspection ?? await inspectWireSockAsync(configPath);
    if (!current.reliable) throw new Error(current.reason || UNKNOWN_WIRESOCK_STATE);
    if (current.active && !current.owned) throw new Error(current.reason || "WireSock externo já está ativo.");
    const executable = await ensureWireSockInstalled(log);
    const target = path.resolve(configPath);
    const serviceTarget = streamTunnelServiceConfigPath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const { sanitized, digest, record: publishedRecord } = serviceProfilePublication(target, rawConfig, allowedApps);
    const staging = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(staging, sanitized, "utf8");
    fs.renameSync(staging, target);

    let resumed = false;
    let resumedInspection: WireSockInspection | null = null;
    // A retomada que falha sem passar à publicação e a publicação que falha dão a mensagem
    // genérica, com o motivo no log. Outro WireSock visto pelo próprio script dá a mensagem dele.
    // Sem resposta da worker, a retomada ou o script elevado, que segue rodando, podem já ter
    // iniciado o serviço, e o erro diz isso a quem chama.
    const startFailure = (error: unknown): Error => {
        try { fs.rmSync(staging, { force: true }); } catch {}
        const conflict = otherWireSockStartError(error);
        if (conflict) {
            log("warn", "outro WireSock ativo ao iniciar o serviço do plugin", { codigo: (error as { code?: unknown }).code, erro: logError(error) });
            return conflict;
        }
        log("error", "falha ao iniciar o serviço WireSock", { erro: logError(error) });
        const failure = new Error("Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs.");
        return (error as { code?: unknown } | null)?.code === WINDOWS_COMMAND_INTERRUPTED ? Object.assign(failure, { serviceStarted: true }) : failure;
    };
    try {
        if (options.resumeExisting || options.preferExisting) {
            // A retomada não vê a cópia protegida: só vale para o perfil que o script elevado
            // publicou por último, e com a cópia ainda no ProgramData, que pode ter sido apagada por
            // fora. Fora disso, o perfil é publicado de novo, com elevação, e na retomada estrita é erro.
            const published = readPublishedServiceProfile(publishedRecord);
            const copied = published === digest && fs.existsSync(serviceTarget);
            if (copied) {
                try {
                    const script = resumeServiceScript(executable, serviceTarget, target);
                    const output = await runWindowsCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], 120_000);
                    resumed = true;
                    const snapshot = parseWireSockSnapshot(output, VPN_SERVICE_NAMES);
                    if (snapshot) resumedInspection = inspectWireSock(target, undefined, snapshot);
                } catch (error) {
                    // Sem resposta da worker, a retomada pode já ter iniciado o serviço: publicar de novo
                    // pediria outro UAC e reiniciaria o serviço. Com outro WireSock ativo, a publicação
                    // também não serve: ele continuaria lá.
                    if (options.resumeExisting || (error as { code?: unknown } | null)?.code === WINDOWS_COMMAND_INTERRUPTED || otherWireSockStartError(error)) throw error;
                    log("info", "retomada do serviço WireSock falhou; publicando com elevação", { erro: logError(error) });
                }
            } else {
                if (options.resumeExisting) throw new Error("O perfil do serviço WireSock mudou; ative a VPN novamente pelo painel");
                log("info", "perfil do serviço WireSock não é o último publicado; publicando com elevação", {
                    motivo: published === digest ? "cópia do serviço ausente"
                        : published !== null ? "perfil mudou"
                            : fs.existsSync(publishedRecord) ? "registro inválido ou de outra versão" : "sem registro de publicação",
                });
            }
        }
    } catch (error) {
        throw startFailure(error);
    }
    if (!resumed) {
        // A retomada valida o comando exato do serviço; reconfigurá-lo exige uma inspeção nova. Ela
        // fica fora do catch da publicação: as mensagens dela, de outro perfil no serviço ou de estado
        // desconhecido, já dizem ao usuário o que fazer, e a mensagem genérica as escondia.
        await assertPluginServiceSlot(configPath);
        try {
            // O script pode falhar depois de já ter trocado a cópia protegida: o registro antigo sai
            // antes, e o novo só entra depois de o script terminar com sucesso.
            writePublishedServiceProfile(publishedRecord, null, log);
            await runWindowsCommand("powershell.exe", elevatedPowerShellArgs(serviceScript(executable, serviceTarget, target, digest)), 120_000);
            writePublishedServiceProfile(publishedRecord, digest, log);
        } catch (error) {
            throw startFailure(error);
        }
    }

    // A retomada e a publicação terminam com o serviço iniciado. Depois da retomada, sem a leitura do
    // próprio script, ou com ela incompleta, o estado é confirmado pela inspeção que repete leituras
    // incompletas. Se o serviço não se confirmar, o erro leva `serviceStarted`, porque ele pode ter
    // ficado ligado. Ligado ao lado de outro WireSock, leva também `residual`.
    const inspection = resumedInspection?.reliable
        ? resumedInspection
        : await (resumed ? inspectWireSockUntilReliableAsync(target) : inspectWireSockAsync(target));
    const unconfirmed = () => Object.assign(
        new Error("O serviço WireSock não confirmou o perfil do plugin após a ativação."),
        { serviceStarted: true },
    );
    if (!inspection.reliable) {
        log("error", "WireSock não confirmou o perfil próprio após a ativação", { motivo: inspection.reason || UNKNOWN_WIRESOCK_STATE });
        throw unconfirmed();
    }
    if (ownWireSockBesideOther(inspection)) {
        log("error", "serviço WireSock próprio ficou ativo ao lado de outro WireSock", { motivo: inspection.reason || "outro WireSock ativo" });
        throw otherWireSockResidualError();
    }
    if (!inspection.active || !inspection.owned) {
        log("error", "WireSock não confirmou o perfil próprio após a ativação", { motivo: inspection.reason || "serviço ausente" });
        throw unconfirmed();
    }
    // Sanitized profiles omit DNS; activation cannot reset another adapter's saved DNS.
    log("info", "serviço WireSock ativo com filtro por aplicativo", { config: target, allowedApps, reused: resumed });
    return { executable, configPath: target, allowedApps, serviceReused: resumed };
}

/**
 * Com o stderr em pipe, o powershell.exe chamado com -EncodedCommand manda o stream de erro como
 * CLIXML. O progresso ("Preparing modules for first use.") e os avisos do Start-Service, um a cada
 * 2 s enquanto o serviço não sobe, vêm antes do motivo e o empurrariam para fora do log. Ficam só
 * os registros de erro e o texto escrito direto com [Console]::Error, que é como os scripts do
 * plugin dão o motivo. Objetos, como progresso e informação, e os outros registros, como aviso,
 * verbose e debug, saem inteiros. Sem CLIXML, o texto fica como veio.
 */
function unwrapPowerShellErrorStream(stderr: string): string {
    if (!/#< CLIXML|<\/?Objs\b/.test(stderr)) return stderr.replace(/\s+/g, " ").trim();
    const entities: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" };
    const kept: string[] = [];
    // `objects` conta os <Obj> abertos e `stream` é o fluxo do <S S="..."> aberto fora deles.
    let objects = 0;
    let stream: string | null = null;
    const keep = (text: string) => {
        if (objects > 0 || (stream !== null && stream !== "error")) return;
        kept.push(stream === null ? text : text
            .replace(/&(lt|gt|amp|quot|apos);/g, (_entity, name: string) => entities[name])
            .replace(/_x([0-9A-Fa-f]{4})_/g, (_escape, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))));
    };
    let last = 0;
    for (const tag of stderr.matchAll(/<(\/?)(Objs?|S)\b([^<>]*?)(\/?)>/g)) {
        keep(stderr.slice(last, tag.index));
        last = tag.index + tag[0].length;
        const [, closing, name, attributes, empty] = tag;
        if (name === "Objs" || empty) continue;
        if (name === "Obj") objects = Math.max(0, objects + (closing ? -1 : 1));
        else if (objects === 0) stream = closing ? null : (/\bS="([^"]*)"/.exec(attributes)?.[1] ?? "").toLowerCase();
    }
    keep(stderr.slice(last));
    return kept.join(" ").replace(/#< CLIXML/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Erro de um comando do WireSock que falhou: a mensagem sem o eco do comando e o código, como
 * antes, e em `stderr`, que o logError lê primeiro, o motivo que o comando escreveu.
 */
function windowsCommandError(file: string, args: readonly string[], failure: WireSockCommandFailure): Error {
    const error = Object.assign(new Error(withoutCommandEcho(failure.message, file, args)), { code: failure.code });
    const reason = unwrapPowerShellErrorStream(failure.stderr ?? "");
    if (!reason) return error;
    const label = `[${path.win32.basename(file)} ${typeof failure.code === "number" ? `exit=${failure.code}` : failure.code ?? "sem-exit"}]`;
    // Cabe nos 500 caracteres que o logError guarda. Os scripts do plugin escrevem o motivo no fim e
    // um erro do próprio PowerShell traz a mensagem no começo: um texto maior fica com as duas pontas.
    const room = 500 - label.length - 1;
    const detail = reason.length <= room ? reason : `${reason.slice(0, 120)} ... ${reason.slice(-(room - 125))}`;
    return Object.assign(error, { stderr: `${label} ${detail}` });
}

/**
 * Código do erro de um comando do WireSock que a worker recebeu e não respondeu: ela parou pelo
 * vigia, por erro ou no encerramento do plugin, e o comando pode já ter rodado. Não é resposta do
 * comando, e quem chama não o repete nem pede o UAC por causa dele.
 */
export const WINDOWS_COMMAND_INTERRUPTED = "EWORKERINTERRUPTED";

/**
 * O comando dentro do processo, quando a worker não o roda: o mesmo arquivo e os mesmos argumentos,
 * com execFile assíncrono e nunca execFileSync. Criar o processo volta a custar a thread principal,
 * mas a espera, inclusive por um UAC aberto, não. A resposta tem a forma da que a worker devolve.
 */
function runWindowsCommandInProcess(file: string, args: string[], timeoutMs: number): Promise<WireSockSnapshotRun> {
    const { promise, resolve } = Promise.withResolvers<WireSockSnapshotRun>();
    let settled = false;
    const settle = (run: WireSockSnapshotRun) => {
        if (settled) return;
        settled = true;
        clearTimeout(backstop);
        resolve(run);
    };
    // O callback do execFile só vem quando o processo sai. Um processo que nem o timeout encerra
    // seguraria para sempre a fila do controlador: com a mesma folga do vigia da worker, o comando
    // vira timeout e o processo fica para trás.
    const backstop = setTimeout(() => settle({
        ran: true, stdout: null, error: { message: `execFile ${file} ETIMEDOUT (o processo não saiu depois do timeout)`, code: "ETIMEDOUT" },
    }), timeoutMs + 2_000);
    try {
        const child = execFile(file, args, { encoding: "utf8", windowsHide: true, timeout: timeoutMs }, (error, stdout, stderr) => {
            if (!error) {
                settle({ ran: true, stdout: String(stdout ?? "").trim() || null });
                return;
            }
            // Como na worker: o fim do stderr vai à parte, e a mensagem do Node fica sem ele, só com o
            // comando. O processo encerrado pelo timeout vira ETIMEDOUT, como no execFileSync dela.
            const text = String(stderr ?? "");
            const timedOut = error.killed === true;
            let message = String(error.message);
            if (message.endsWith(`\n${text}`)) message = message.slice(0, -(text.length + 1));
            if (timedOut) message = `execFile ${file} ETIMEDOUT`;
            const tail = text.trim().slice(-16_000);
            settle({ ran: true, stdout: null, error: { message, code: timedOut ? "ETIMEDOUT" : error.code ?? undefined, ...(tail ? { stderr: tail } : {}) } });
        });
        // A worker roda o comando com o stdin fechado: aqui também nada fica esperando entrada.
        child.stdin?.end();
    } catch (error) {
        const failure = error as { message?: unknown; code?: unknown } | null;
        const code = typeof failure?.code === "string" || typeof failure?.code === "number" ? failure.code : undefined;
        settle({ ran: true, stdout: null, error: { message: String(failure?.message ?? error), code } });
    }
    return promise;
}

async function runWindowsCommand(file: string, args: string[], timeoutMs: number, options: { readOnly?: boolean } = {}): Promise<string> {
    let result = await runWireSockCommandOutsideMainThread(file, args, timeoutMs);
    // A worker não recebeu o comando (sem worker_threads neste ambiente, ou o envio falhou): ele roda
    // aqui. Uma leitura, como o whoami e a versão do SDK, também roda aqui, uma vez, quando a worker
    // para sem responder: repetir uma consulta não muda nada no Windows.
    if (!result.ran && (result.reason === "unavailable" || options.readOnly)) result = await runWindowsCommandInProcess(file, args, timeoutMs);
    // Um comando que muda o Windows e ficou sem resposta não se repete: ele pode já ter parado o
    // serviço ou aberto o UAC.
    if (!result.ran) throw Object.assign(new Error(`A worker do AST parou antes de responder ao comando do WireSock (${WINDOWS_COMMAND_INTERRUPTED}).`), { code: WINDOWS_COMMAND_INTERRUPTED });
    if (result.error) throw windowsCommandError(file, args, result.error);
    return result.stdout ?? "";
}

/**
 * Comando do PowerShell que abre `file` elevado, pelo UAC, e sai com o código dele. Sem o try, a
 * falha do Start-Process, como o UAC recusado, só encerrava a instrução: `exit $p.ExitCode` com
 * `$p` nulo saía com 0, e a recusa contava como sucesso. Agora a recusa sai com 1223, o código do
 * Windows para ela, e outra falha sai com 1, com o motivo no stderr. Sem processo, nada rodou
 * elevado, e o comando sai como na recusa, igual ao do instalador. Uma exceção que traz o
 * Win32Exception é reconhecida pelo código, em qualquer idioma. O Start-Process do Windows
 * PowerShell o troca por uma InvalidOperationException só com a mensagem, e aí vale a mensagem do
 * Windows para o 1223, que o mesmo processo gera no mesmo idioma.
 */
function elevatedStartCommand(file: string, args: string[]): string {
    const argumentList = args.map(arg => quotePowerShell(arg)).join(",");
    return `try { $p=Start-Process -FilePath ${quotePowerShell(file)} -ArgumentList @(${argumentList}) -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop; if($null -eq $p){ exit 1223 }; exit [int]$p.ExitCode } catch { $declined=(New-Object ComponentModel.Win32Exception 1223).Message; if($_.Exception.GetBaseException().NativeErrorCode -eq 1223 -or ($declined -and $_.Exception.Message.Contains($declined))){ exit 1223 }; [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
}

/**
 * Registra a tentativa elevada que não deu certo e diz se foi o UAC recusado ou outra falha. O
 * execFileSync dá o código de saída em `status`, e a worker e o execFile, em `code`.
 */
function elevationFailure(error: unknown, log: WireSockLogger): "declined" | "failed" {
    const failure = error as { status?: unknown; code?: unknown } | null;
    const code = failure?.status ?? failure?.code;
    if (code === 1223) {
        log("warn", "elevação do WireSock recusada no UAC", { codigo: 1223 });
        return "declined";
    }
    log("warn", "operação elevada do WireSock falhou", { erro: logError(error), ...(typeof code === "number" || typeof code === "string" ? { codigo: code } : {}) });
    return "failed";
}

/**
 * Roda o comando sem elevação e, quando ele falha, de novo pelo UAC. O prazo da tentativa elevada
 * inclui o tempo que o usuário leva para responder ao UAC: são 30 s, ou `elevatedTimeoutMs`.
 */
async function runAsAdministratorAsync(file: string, args: string[], log: WireSockLogger, options: { elevateOnExit?: number; elevatedTimeoutMs?: number } = {}): Promise<WireSockElevationResult> {
    try {
        await runWindowsCommand(file, args, 30_000);
        return "ok";
    } catch (unelevated) {
        const code = (unelevated as { code?: unknown } | null)?.code;
        // Sem resposta da worker, não se sabe se o comando rodou nem se falharia: o UAC só vem depois de
        // uma resposta dele. Quem chama registra o erro.
        if (code === WINDOWS_COMMAND_INTERRUPTED) throw unelevated;
        // Com `elevateOnExit`, só esse código de saída mostra que falta o administrador. Outra falha
        // volta a quem chama, também sem UAC.
        if (options.elevateOnExit !== undefined && code !== options.elevateOnExit) throw unelevated;
        try {
            await runWindowsCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", elevatedStartCommand(file, args)], options.elevatedTimeoutMs ?? 30_000);
            return "ok";
        } catch (error) {
            return elevationFailure(error, log);
        }
    }
}

function runAsAdministratorSync(file: string, args: string[], log: WireSockLogger): WireSockElevationResult {
    try {
        execFileSync(file, args, { stdio: "ignore", windowsHide: true, timeout: 30_000 });
        return "ok";
    } catch {
        try {
            execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", elevatedStartCommand(file, args)], {
                stdio: "ignore", windowsHide: false, timeout: 30_000,
            });
            return "ok";
        } catch (error) {
            return elevationFailure(error, log);
        }
    }
}

/** Para as paradas síncronas, que só precisam saber se deu certo: a recusa e a falha já vão para o log. */
function runAsAdministrator(file: string, args: string[], log: WireSockLogger): boolean {
    return runAsAdministratorSync(file, args, log) === "ok";
}

function killProcesses(processIds: number[], label: string, log: WireSockLogger): void {
    for (const pid of processIds) {
        if (!runAsAdministrator("taskkill.exe", ["/F", "/T", "/PID", String(pid)], log))
            log("warn", `não consegui encerrar processo WireSock ${label}`, { pid });
    }
}

function killOwnProcesses(processIds: number[], log: WireSockLogger): void {
    killProcesses(processIds, "próprio", log);
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const WIRESOCK_INSPECTION_RETRIES = 6;

async function inspectWireSockUntilReliable(configPath: string, guiConfigPath?: string): Promise<WireSockInspection> {
    let inspection = inspectWireSock(configPath, guiConfigPath);
    for (let attempt = 1; !inspection.reliable && attempt < WIRESOCK_INSPECTION_RETRIES; attempt++) {
        await wait(500);
        inspection = inspectWireSock(configPath, guiConfigPath);
    }
    return inspection;
}

/**
 * Reconsulta uma leitura incompleta com orçamento fixo, reutilizando a worker persistente
 * usada pelas inspeções assíncronas. Uma resposta não confiável nunca vira `active` e, se
 * continuar incompleta, o chamador permanece em recuperação manual.
 */
export async function inspectWireSockUntilReliableAsync(configPath: string, guiConfigPath?: string): Promise<WireSockInspection> {
    let inspection = await inspectWireSockAsync(configPath, guiConfigPath);
    for (let attempt = 1; !inspection.reliable && attempt < WIRESOCK_INSPECTION_RETRIES; attempt++) {
        await wait(500);
        inspection = await inspectWireSockAsync(configPath, guiConfigPath);
    }
    return inspection;
}


export async function stopOwnedWireSock(
    configPath: string,
    log: WireSockLogger,
    confirmedInspection?: WireSockInspection,
    options?: { manual?: boolean; serviceOnly?: boolean },
): Promise<WireSockCleanupResult> {
    if (!isWindows()) return { stopped: true, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false };
    // `manual` marca a Restaurar rede do usuário (#306): é a única ação que segue
    // com a leitura inconclusiva. Sem ele (watchdog, quit, boot, rollback de
    // ativação) uma inspeção desconhecida continua recusando a parada.
    const manual = options?.manual === true;
    const serviceOnly = options?.serviceOnly === true && !manual;
    const initial = confirmedInspection ?? (serviceOnly ? await inspectWireSockAsync(configPath) : inspectWireSock(configPath));
    if (!initial.reliable && !manual) {
        const error = initial.reason || UNKNOWN_WIRESOCK_STATE;
        log("warn", "limpeza adiada porque o estado do WireSock é desconhecido", { motivo: error });
        return { stopped: false, servicesResidual: initial.services, processResidual: initial.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
    }
    // Preservação de recurso comprovadamente alheio vale também na ação manual:
    // o caso que trava o usuário é a leitura desconhecida, não o externo provado.
    if (initial.active && !initial.owned) {
        const error = initial.reason || "WireSock externo detectado";
        log("warn", "limpeza recusada para preservar WireSock externo", { motivo: error });
        return { stopped: false, servicesResidual: initial.services, processResidual: initial.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
    }
    if (!initial.reliable && manual)
        log("warn", "restauração manual segue sem ownership comprovado", { motivo: initial.reason || UNKNOWN_WIRESOCK_STATE, servicos: initial.services, pids: initial.processIds });

    let confirmedStopped: WireSockInspection | null = null;
    // A pausa que sai com 2 nem pediu a parada (veja o pauseServiceScript), e só a leitura final
    // decide. As 20 leituras seguravam a fila do controlador por 10 s ou mais sem mudar o resultado.
    // Com 1, ou sem código de saída, como no timeout, uma parada lenta ainda pode terminar nelas.
    let stopNotRequested = false;
    if (serviceOnly) {
        try {
            const output = await runWindowsCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", pauseServiceScript(configPath, initial.services)], 30_000);
            const snapshot = parseWireSockSnapshot(output, VPN_SERVICE_NAMES);
            const current = inspectWireSock(configPath, undefined, snapshot);
            if (current.reliable && !current.active) confirmedStopped = current;
        } catch (error) {
            stopNotRequested = (error as { code?: unknown } | null)?.code === 2;
            log("warn", "não consegui pausar o serviço WireSock sem elevação", { erro: logError(error) });
        }
    }
    for (const name of serviceOnly ? [] : initial.services) {
        // Serviços listados são os que a leitura confirmou em execução; na ação
        // manual a parada segue mesmo sem o argumento de configuração legível.
        if (manual || containsConfig(serviceCommand(name), configPath) || containsConfig(serviceCommand(name), streamTunnelServiceConfigPath())) {
            if (!runAsAdministrator("sc.exe", ["stop", name], log))
                log("warn", "não consegui solicitar parada do serviço WireSock", { servico: name, modo: manual ? "manual" : "proprio" });
        }
    }
    if (manual && initial.processIds.length) killProcesses(initial.processIds, "da restauração manual", log);
    for (let attempt = 0; !confirmedStopped && attempt < (serviceOnly ? (stopNotRequested ? 0 : 20) : 2); attempt++) {
        await wait(500);
        const current = await (serviceOnly ? inspectWireSockUntilReliableAsync(configPath) : inspectWireSockUntilReliable(configPath));
        if (!current.reliable) {
            if (!manual) {
                const error = current.reason || UNKNOWN_WIRESOCK_STATE;
                log("error", "limpeza interrompida porque o estado do WireSock ficou desconhecido", { motivo: error });
                return { stopped: false, servicesResidual: current.services, processResidual: current.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
            }
            // Leitura ainda inconclusiva na ação manual: encerra os processos e
            // serviços WireSock listados e tenta de novo; o veredito final abaixo
            // só afirma parada com leitura confiável.
            log("warn", "restauração manual com leitura inconclusiva; nova tentativa", { motivo: current.reason || UNKNOWN_WIRESOCK_STATE, servicos: current.services, pids: current.processIds });
            for (const name of current.services) {
                if (!runAsAdministrator("sc.exe", ["stop", name], log))
                    log("warn", "não consegui solicitar parada do serviço WireSock", { servico: name, modo: "manual" });
            }
            if (current.processIds.length) killProcesses(current.processIds, "da restauração manual", log);
            continue;
        }
        if (!current.active) {
            if (serviceOnly) confirmedStopped = current;
            break;
        }
        if (!current.owned) {
            const error = current.reason || "WireSock externo apareceu durante a limpeza";
            log("error", "limpeza interrompida ao detectar WireSock externo", { motivo: error });
            return { stopped: false, servicesResidual: current.services, processResidual: current.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
        }
        if (!serviceOnly) killOwnProcesses(current.processIds, log);
    }

    // Profiles omit DNS and disable network-lock. Config/PID ownership cannot
    // authorize a global lock or DNS reset, including for an external adapter down.
    const networkLockReset = false;
    const dnsCleared = false;
    const residual = confirmedStopped ?? await (serviceOnly ? inspectWireSockUntilReliableAsync(configPath) : inspectWireSockUntilReliable(configPath));
    // Sem as leituras do laço, na pausa que nem pediu a parada, esta é a única depois do script. Um
    // WireSock que não é nosso dá o erro de WireSock externo, como no laço, e não o de resíduo próprio.
    if (residual.reliable && residual.active && !residual.owned) {
        const error = residual.reason || "WireSock externo apareceu durante a limpeza";
        log("error", "limpeza encontrou WireSock externo na leitura final", { motivo: error });
        return { stopped: false, servicesResidual: residual.services, processResidual: residual.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
    }
    const stopped = residual.reliable && !residual.active;
    let dnsFlushed = false;
    if (!serviceOnly && stopped && initial.active && initial.owned) {
        try {
            execFileSync("ipconfig.exe", ["/flushdns"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
            dnsFlushed = true;
        } catch (error) {
            log("warn", "flushdns falhou", { erro: logError(error) });
        }
    }
    if (!stopped && !residual.reliable) log("error", "limpeza não confirmou o estado final do WireSock", { motivo: residual.reason || UNKNOWN_WIRESOCK_STATE });
    else if (!stopped) log("error", "limpeza deixou resíduo WireSock próprio", { services: residual.services, pids: residual.processIds });
    else log("info", "WireSock próprio parado; lock global e DNS de adaptadores foram preservados");
    return {
        stopped,
        servicesResidual: residual.services,
        processResidual: residual.processIds,
        networkLockReset,
        dnsCleared,
        dnsFlushed,
        ...(stopped ? {} : {
            error: !residual.reliable
                ? residual.reason || UNKNOWN_WIRESOCK_STATE
                : "O WireSock próprio ainda permanece ativo.",
        }),
    };
}

/**
 * Retomada gerenciada: encerra somente serviços e processos cuja config foi comprovada
 * como instância do GoLiveBypass (GUI ou pool de rotas dela) e libera o slot para o plugin.
 * Nunca toca em WireSock externo, em leitura desconhecida ou em mistura dos dois. Chamada
 * apenas pela ativação explícita do usuário, depois de o controller reservar o owner.lock.
 */
export async function stopManagedWireSock(configPath: string, guiConfigPath: string, log: WireSockLogger): Promise<WireSockCleanupResult> {
    if (!isWindows()) return { stopped: true, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false };
    const initial = await inspectWireSockUntilReliable(configPath, guiConfigPath);
    if (!initial.reliable) {
        const error = initial.reason || UNKNOWN_WIRESOCK_STATE;
        log("warn", "retomada adiada porque o estado do WireSock é desconhecido", { motivo: error });
        return { stopped: false, servicesResidual: initial.services, processResidual: initial.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
    }
    if (!initial.active) return { stopped: true, servicesResidual: [], processResidual: [], networkLockReset: false, dnsCleared: false, dnsFlushed: false };
    if (initial.origin !== "gui" && initial.origin !== "managed") {
        const error = initial.reason || "WireSock externo detectado";
        log("warn", "retomada recusada para preservar WireSock não gerenciado", { motivo: error, origem: initial.origin });
        return { stopped: false, servicesResidual: initial.services, processResidual: initial.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
    }

    // Somente serviços comprovadamente gerenciados: no veredito "gui"/"managed" não existe
    // recurso externo, então a lista ativa é exatamente o conjunto encerrável.
    for (const name of initial.services) {
        if (!runAsAdministrator("sc.exe", ["stop", name], log)) {
            log("warn", "o Windows não autorizou parar o serviço WireSock gerenciado", { servico: name });
            return { stopped: false, servicesResidual: initial.services, processResidual: initial.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error: "O Windows não autorizou encerrar a instância anterior do GoLiveBypass." };
        }
    }
    let stopped = false;
    for (let attempt = 0; attempt < 2 && !stopped; attempt++) {
        await wait(500);
        const current = await inspectWireSockUntilReliable(configPath, guiConfigPath);
        if (!current.reliable) {
            const error = current.reason || UNKNOWN_WIRESOCK_STATE;
            log("error", "retomada interrompida porque o estado do WireSock ficou desconhecido", { motivo: error });
            return { stopped: false, servicesResidual: current.services, processResidual: current.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
        }
        if (!current.active) { stopped = true; break; }
        if (current.origin !== "gui" && current.origin !== "managed") {
            const error = current.reason || "WireSock externo apareceu durante a retomada";
            log("error", "retomada interrompida ao detectar WireSock não gerenciado", { motivo: error, origem: current.origin });
            return { stopped: false, servicesResidual: current.services, processResidual: current.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
        }
        killProcesses(current.processIds, "gerenciado", log);
    }
    if (!stopped) {
        const residual = await inspectWireSockUntilReliable(configPath, guiConfigPath);
        const error = residual.reliable && residual.active
            ? "A instância anterior do GoLiveBypass não encerrou; tente novamente."
            : residual.reason || UNKNOWN_WIRESOCK_STATE;
        log("error", "retomada não confirmou o encerramento da instância gerenciada", { services: residual.services, pids: residual.processIds });
        return { stopped: false, servicesResidual: residual.services, processResidual: residual.processIds, networkLockReset: false, dnsCleared: false, dnsFlushed: false, error };
    }

    // A managed config/PID does not prove ownership of global lock/DNS state.
    const networkLockReset = false;
    const dnsCleared = false;
    let dnsFlushed = false;
    try {
        execFileSync("ipconfig.exe", ["/flushdns"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
        dnsFlushed = true;
    } catch (error) {
        log("warn", "flushdns falhou", { erro: logError(error) });
    }
    log("info", "WireSock da GUI GoLiveBypass encerrado; plugin assumiu o serviço", { networkLockReset });
    return { stopped: true, servicesResidual: [], processResidual: [], networkLockReset, dnsCleared, dnsFlushed };
}

function httpsCheck(url: string): Promise<boolean> {
    return new Promise(resolve => {
        const request = https.get(url, { timeout: 7000 }, response => {
            response.resume();
            response.once("end", () => resolve(true));
        });
        request.once("timeout", () => { request.destroy(); resolve(false); });
        request.once("error", () => resolve(false));
    });
}

export async function diagnoseWindowsNetwork(log: WireSockLogger): Promise<WindowsNetworkDiagnostic> {
    if (!isWindows()) return { ok: true, dnsOk: true, httpsOk: true, detail: "plataforma fora do escopo Windows" };
    const dnsOk = await Promise.all(["www.microsoft.com", "gateway.discord.gg", "updates.discord.com"].map(host => dns.lookup(host).then(() => true).catch(() => false))).then(results => results.every(Boolean));
    const httpsResults = await Promise.all([
        httpsCheck("https://www.microsoft.com/generate_204"),
        httpsCheck("https://discord.com/api/v9/gateway"),
        httpsCheck("https://updates.discord.com/"),
    ]);
    const httpsOk = httpsResults.some(Boolean);
    const result = { ok: dnsOk && httpsOk, dnsOk, httpsOk, detail: dnsOk && httpsOk ? "diagnóstico concluído" : "DNS/HTTPS apresentou falha" };
    log(result.ok ? "info" : "warn", "diagnóstico assíncrono da rede", { ...result, mode: "log-only" });
    return result;
}

const ROUTE_PROBE_BASENAME = /^\.golive-route-probe-\d+-\d+\.exe$/i;
const ROUTE_PROBE_REMOVE_RETRIES = 3;
const ROUTE_PROBE_REMOVE_RETRY_DELAY_MS = 200;
const ROUTE_PROBE_GRACE_MS = 60_000;

export type RouteProbeRemoval = "removed" | "missing" | "invalid" | "busy";

export interface RouteProbeCleanupResult {
    scanned: number;
    removed: number;
    protected: number;
    recent: number;
    invalid: number;
    busy: number;
}

function probePathKey(value: string): string {
    const resolved = path.resolve(value);
    return isWindows() ? resolved.toLowerCase() : resolved;
}

function probeErrorCode(error: unknown): string | undefined {
    if (!error || typeof error !== "object") return undefined;
    const { code } = (error as { code?: unknown });
    return typeof code === "string" ? code : undefined;
}

export function isManagedRouteProbePath(directory: string, candidate: string): boolean {
    const root = path.resolve(directory);
    const target = path.resolve(candidate);
    const relative = path.relative(root, target);
    if (!relative || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) return false;
    if (path.dirname(relative) !== ".") return false;
    return ROUTE_PROBE_BASENAME.test(path.basename(target));
}

export async function removeRouteProbe(directory: string, target: string): Promise<RouteProbeRemoval> {
    if (!isManagedRouteProbePath(directory, target)) return "invalid";
    try {
        const stat = fs.lstatSync(target);
        if (!stat.isFile() || stat.isSymbolicLink()) return "invalid";
    } catch (error) {
        return probeErrorCode(error) === "ENOENT" ? "missing" : "busy";
    }

    for (let attempt = 0; attempt < ROUTE_PROBE_REMOVE_RETRIES; attempt++) {
        try {
            // maxRetries/retryDelay only apply to recursive removal in Node.
            // Use explicit bounded attempts so an in-use Windows executable is
            // retried without ever enabling recursive deletion.
            fs.rmSync(target, { force: true });
            if (!fs.existsSync(target)) return "removed";
        } catch (error) {
            if (probeErrorCode(error) === "ENOENT") return "missing";
        }
        if (attempt + 1 < ROUTE_PROBE_REMOVE_RETRIES)
            await new Promise<void>(resolve => setTimeout(resolve, ROUTE_PROBE_REMOVE_RETRY_DELAY_MS));
    }
    return "busy";
}

export async function cleanupRouteProbes(
    directory: string,
    protectedPaths: readonly string[] = [],
    now = Date.now(),
    graceMs = ROUTE_PROBE_GRACE_MS,
): Promise<RouteProbeCleanupResult> {
    const result: RouteProbeCleanupResult = { scanned: 0, removed: 0, protected: 0, recent: 0, invalid: 0, busy: 0 };
    const protectedSet = new Set(
        protectedPaths.filter(candidate => isManagedRouteProbePath(directory, candidate)).map(probePathKey),
    );
    let entries: string[];
    try {
        entries = fs.readdirSync(directory);
    } catch {
        return result;
    }

    for (const name of entries) {
        if (!ROUTE_PROBE_BASENAME.test(name)) continue;
        result.scanned++;
        const target = path.join(directory, name);
        if (protectedSet.has(probePathKey(target))) {
            result.protected++;
            continue;
        }

        let stat: fs.Stats;
        try {
            stat = fs.lstatSync(target);
        } catch {
            result.busy++;
            continue;
        }
        if (!stat.isFile() || stat.isSymbolicLink()) {
            result.invalid++;
            continue;
        }
        if (now - stat.mtimeMs < graceMs) {
            result.recent++;
            continue;
        }

        switch (await removeRouteProbe(directory, target)) {
            case "removed": result.removed++; break;
            case "missing": break;
            case "invalid": result.invalid++; break;
            case "busy": result.busy++; break;
        }
    }
    return result;
}

export function routeProbeExecutablePath(directory: string): string {
    return path.join(directory, `.golive-route-probe-${process.pid}-${Date.now()}.exe`);
}

export function copyRouteProbe(source: string, target: string): void {
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error("Helper de diagnóstico Proton não encontrado.");
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}

export function runRouteProbe(executable: string): Promise<Record<string, unknown> | null> {
    try {
        const stat = fs.lstatSync(executable);
        if (!stat.isFile() || stat.isSymbolicLink() || !isManagedRouteProbePath(path.dirname(executable), executable))
            return Promise.resolve(null);
    } catch {
        return Promise.resolve(null);
    }
    return new Promise(resolve => {
        execFile(executable, ["-route-probe"], { windowsHide: true, timeout: 12_000, encoding: "utf8" }, (_error, stdout) => {
            try {
                const parsed = JSON.parse(String(stdout).trim()) as unknown;
                return resolve(parsed !== null && typeof parsed === "object" ? parsed as Record<string, unknown> : null);
            } catch {
                return resolve(null);
            }
        });
    });
}

export function isWireSockPacketFilterDriverInstalled(): boolean {
    if (!isWindows()) return false;
    return WIRESOCK_DRIVER_NAMES.some(name => {
        try {
            const output = execFileSync("sc.exe", ["query", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000 });
            return !/\b1060\b/.test(output);
        } catch {
            return false;
        }
    });
}
