/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Worker } from "worker_threads";

// A consulta do WireSock no Windows é um `powershell.exe`, e é o processo principal do
// Discord (Electron) que paga a criação dele. Medido na VM (win11, 6 vCPU), com o painel
// aberto: ~0,55s de janela parada a cada leitura do painel (5s), e `execFile` não mudou nada
// — a criação (CreateProcessW) é síncrona na thread que chama, só a espera do filho é que
// era assíncrona. Aqui a criação inteira sai do processo principal: uma worker thread
// persistente executa o mesmo PowerShell e devolve o stdout, que o processo principal
// parseia com o mesmo parser (veredito idêntico ao da leitura síncrona).
//
// Só dados serializáveis cruzam a fronteira. Nenhum objeto do Electron entra na worker, e a worker não
// usa API do Electron: ela é um `child_process` + `worker_threads` comuns.
//
// Uma worker só, para leituras e comandos do AST: o handler é síncrono, então watchdog, escada de
// confirmação e status do painel são atendidos em série, na ordem em que chegam — sem fila
// própria, sem worker nova por consulta e sem timer periódico.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("worker_threads");
const { execFileSync } = require("child_process");

// Memória dividida com o processo principal: o token do pedido em execução, gravado antes de
// criar o processo, diz a ele quais leituras da fila ainda não começaram.
const started = workerData && workerData.started ? new Int32Array(workerData.started) : null;

parentPort.on("message", request => {
    if (started) Atomics.store(started, 0, request.token);
    let stdout = null;
    let failure = null;
    try {
        const output = execFileSync(request.file || "powershell.exe", request.args || ["-NoProfile", "-NonInteractive", "-Command", request.script], {
            encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true, timeout: request.timeoutMs,
        });
        stdout = String(output ?? "").trim() || null;
    } catch (error) {
        stdout = null;
        // O Node repete o stderr no fim da mensagem, numa linha depois do comando. Ele vai à parte,
        // só o fim, onde os scripts escrevem o motivo antes de sair. A mensagem fica como era, só com
        // o comando, que o vpn-windows tira inteiro do erro: cortada, ela deixaria linhas do script.
        const stderr = typeof error.stderr === "string" ? error.stderr : "";
        let message = String(error.message);
        if (stderr && message.endsWith("\\n" + stderr)) message = message.slice(0, -(stderr.length + 1));
        const tail = stderr.trim().slice(-16_000);
        failure = { message, code: error.status ?? error.code, ...(tail ? { stderr: tail } : {}) };
    }
    parentPort.postMessage({ token: request.token, stdout, error: failure });
});
`;

/** Falha de um comando na worker: a mensagem do Node sem o stderr, o código e o fim do stderr. */
export interface WireSockCommandFailure {
    message: string;
    code?: string | number;
    stderr?: string;
}

export type WireSockSnapshotRun =
    | { ran: true; stdout: string | null; error?: WireSockCommandFailure }
    // A worker não atendeu. "unavailable": o pedido nem chegou a ela (sem `worker_threads` neste
    // ambiente, ou o envio falhou), e quem chama pode rodá-lo dentro do processo. "interrupted": ela
    // recebeu o pedido e parou sem responder (worker morta, vigia, encerramento do plugin), e um
    // comando pode já ter rodado. As leituras voltam para dentro do processo. Os comandos do AST que
    // mudam o Windows não se repetem: o vpn-windows devolve o erro EWORKERINTERRUPTED.
    | { ran: false; reason: "unavailable" | "interrupted" };

// Prazo do vigia: o timeout do pedido em execução mais esta folga. O timeout de cada processo
// continua sendo aplicado pela worker, e a folga só cobre a worker que parou de responder.
const WORKER_GUARD_MARGIN_MS = 2_000;

interface PendingRun {
    resolve: (run: WireSockSnapshotRun) => void;
    timeoutMs: number;
    // Só nas leituras: uma leitura igual que chega depois pode entrar neste pedido.
    script?: string;
}

const pending = new Map<number, PendingRun>();
let worker: Worker | null = null;
// Token do último pedido que a worker atual começou, gravado por ela na memória compartilhada.
let started: Int32Array | null = null;
let unavailable = false;
let guard: NodeJS.Timeout | null = null;
let nextToken = 1;

function disarmGuard(): void {
    if (guard === null) return;
    clearTimeout(guard);
    guard = null;
}

function failPending(): void {
    const runs = [...pending.values()];
    pending.clear();
    disarmGuard();
    for (const run of runs) run.resolve({ ran: false, reason: "interrupted" });
}

// Um vigia para a worker inteira, armado só enquanto existe consulta em voo. A worker atende em
// série, então o pedido mais antigo da fila é o que está rodando, e o prazo é o dele. Só uma
// resposta, que prova a worker viva, renova o prazo para o pedido seguinte. Pedido novo não mexe
// nele: o painel pede status a cada 5s, e somar a fila a cada pedido adiava sem fim o prazo de
// uma worker travada. Não é timer por consulta nem timer periódico.
function armGuard(): void {
    disarmGuard();
    const [head] = pending;
    if (!head) return;
    const [token, run] = head;
    const armed = setTimeout(() => {
        // Depois de uma pausa da thread principal, o prazo vencido roda antes de uma resposta
        // que a worker já postou. A decisão fica para depois da entrega das mensagens: a
        // resposta que chegou já rearmou ou desarmou o vigia, e o mesmo pedido ainda pendente
        // é a worker travada.
        setImmediate(() => {
            if (guard !== armed) return;
            guard = null;
            if (!pending.has(token)) {
                armGuard();
                return;
            }
            const wedged = worker;
            worker = null;
            failPending();
            if (wedged) void wedged.terminate().catch(() => { });
        });
    }, run.timeoutMs + WORKER_GUARD_MARGIN_MS);
    guard = armed;
}

function dropWorker(instance: Worker): void {
    if (worker !== instance) return;
    worker = null;
    failPending();
}

function ensureWorker(): Worker | null {
    if (worker) return worker;
    if (unavailable) return null;
    try {
        const shared = typeof SharedArrayBuffer === "function" ? new Int32Array(new SharedArrayBuffer(4)) : null;
        const created = new Worker(WORKER_SOURCE, { eval: true, workerData: { started: shared?.buffer ?? null } });
        // A worker não segura o processo do Discord aberto; `unref` cobre o encerramento
        // normal e `disposeWireSockSnapshotWorker` encerra explicitamente na saída.
        created.unref();
        created.on("message", (message: { token?: unknown; stdout?: unknown; error?: WireSockCommandFailure | null } | null) => {
            const token = Number(message?.token);
            const run = pending.get(token);
            if (!run) return;
            pending.delete(token);
            armGuard();
            const stdout = typeof message?.stdout === "string" && message.stdout ? message.stdout : null;
            run.resolve({ ran: true, stdout, ...(message?.error ? { error: message.error } : {}) });
        });
        created.on("error", () => dropWorker(created));
        created.on("exit", () => dropWorker(created));
        worker = created;
        started = shared;
        return created;
    } catch {
        // Sem `worker_threads` (ambiente inesperado): fica registrado para não tentar de novo
        // a cada leitura, e quem chama usa o caminho dentro do processo.
        unavailable = true;
        return null;
    }
}

function runOutsideMainThread(request: { script?: string; file?: string; args?: string[]; timeoutMs: number }): Promise<WireSockSnapshotRun> {
    const instance = ensureWorker();
    if (!instance) return Promise.resolve({ ran: false, reason: "unavailable" });
    const token = nextToken++;
    return new Promise<WireSockSnapshotRun>(resolve => {
        pending.set(token, { resolve, timeoutMs: request.timeoutMs, script: request.script });
        // Com a worker ocupada, o vigia já está armado para o pedido em execução.
        if (guard === null) armGuard();
        try {
            instance.postMessage({ token, ...request });
        } catch {
            pending.delete(token);
            if (pending.size === 0) disarmGuard();
            dropWorker(instance);
            resolve({ ran: false, reason: "unavailable" });
        }
    });
}

// A última leitura da fila, se for igual e a worker ainda não a começou, responde também por
// quem chega agora: ela roda depois deste pedido, no lugar em que ele entraria. Com a worker
// lenta, o status do painel a cada 5s enchia a fila na frente dos comandos do AST. O primeiro da
// fila é o que a worker está rodando e nunca é compartilhado. Uma leitura que ela já começou
// também não, mesmo que o processo principal ainda não tenha visto as respostas anteriores.
function queuedSnapshot(script: string, timeoutMs: number): PendingRun | null {
    if (!started || pending.size < 2) return null;
    const [token, run] = [...pending].at(-1)!;
    if (run.script !== script || run.timeoutMs !== timeoutMs) return null;
    return Atomics.load(started, 0) < token ? run : null;
}

export function runWireSockSnapshotOutsideMainThread(script: string, timeoutMs: number): Promise<WireSockSnapshotRun> {
    const queued = queuedSnapshot(script, timeoutMs);
    if (!queued) return runOutsideMainThread({ script, timeoutMs });
    return new Promise<WireSockSnapshotRun>(resolve => {
        const previous = queued.resolve;
        queued.resolve = run => {
            previous(run);
            resolve(run);
        };
    });
}

export function runWireSockCommandOutsideMainThread(file: string, args: string[], timeoutMs: number): Promise<WireSockSnapshotRun> {
    return runOutsideMainThread({ file, args, timeoutMs });
}

export function disposeWireSockSnapshotWorker(): void {
    const instance = worker;
    worker = null;
    failPending();
    // Encerrar a worker fecha a sessão de leitura: se ela não pôde ser montada neste
    // ambiente, a próxima sessão do plugin tenta de novo (uma vez, não a cada leitura).
    unavailable = false;
    if (instance) void instance.terminate().catch(() => { });
}
