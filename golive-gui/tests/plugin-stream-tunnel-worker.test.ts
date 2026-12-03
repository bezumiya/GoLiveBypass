import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import { disposeWireSockSnapshotWorker, runWireSockCommandOutsideMainThread, runWireSockSnapshotOutsideMainThread } from "../../goLiveBypass/vpn-snapshot-worker";

// Para a thread principal, como um comando síncrono longo no Discord. A worker segue rodando.
function stallMainThread(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

afterEach(() => {
    disposeWireSockSnapshotWorker();
    vi.useRealTimers();
});

describe("comandos do AST fora do processo principal", () => {
    it("mantém os timers do Discord atendidos enquanto um comando está em execução", async () => {
        let responsive = false;
        let finished = false;
        const command = runWireSockCommandOutsideMainThread(process.execPath,
            ["-e", "setTimeout(() => console.log('ready'), 200)"], 5_000);
        const heartbeat = setTimeout(() => { responsive = !finished; }, 0);
        const result = await command;
        finished = true;
        clearTimeout(heartbeat);
        expect(result).toMatchObject({ ran: true, stdout: "ready" });
        expect(responsive).toBe(true);
    });

    it("preserva o código de falha e permite executar o próximo comando", async () => {
        expect(await runWireSockCommandOutsideMainThread(process.execPath, ["-e", "process.exit(7)"], 5_000))
            .toMatchObject({ ran: true, error: { code: 7 } });
        expect(await runWireSockCommandOutsideMainThread(process.execPath, ["-e", "console.log('next')"], 5_000))
            .toMatchObject({ ran: true, stdout: "next" });
    });

    it("devolve o stderr da falha à parte e a mensagem só com o comando", async () => {
        // Script de várias linhas, como os do WireSock: a mensagem é o eco exato do comando, que o
        // vpn-windows tira inteiro do erro, e o stderr não vai junto dela.
        const script = "process.stderr.write('aviso\\n');\nprocess.stderr.write('motivo da falha\\n');\nprocess.exitCode = 3;";
        expect(await runWireSockCommandOutsideMainThread(process.execPath, ["-e", script], 5_000)).toEqual({
            ran: true,
            stdout: null,
            error: { message: `Command failed: ${process.execPath} -e ${script}`, code: 3, stderr: "aviso\nmotivo da falha" },
        });
    });

    it("de um stderr longo, guarda só o fim, onde os scripts escrevem o motivo", async () => {
        const script = "process.stderr.write('x'.repeat(100000) + 'motivo no fim'); process.exitCode = 1;";
        const result = await runWireSockCommandOutsideMainThread(process.execPath, ["-e", script], 5_000);
        if (!result.ran) throw new Error("a worker não respondeu");
        expect(result.error?.stderr).toHaveLength(16_000);
        expect(result.error?.stderr?.endsWith("motivo no fim")).toBe(true);
        expect(result.error?.message).toBe(`Command failed: ${process.execPath} -e ${script}`);
    });

    it("aguarda comandos serializados com seus limites próprios, sem aplicar o limite de uma consulta", async () => {
        vi.useFakeTimers();
        let completed = false;
        const first = runWireSockCommandOutsideMainThread(process.execPath,
            ["-e", "setTimeout(() => console.log('first'), 200)"], 120_000);
        const second = runWireSockCommandOutsideMainThread(process.execPath, ["-e", "console.log('second')"], 5_000);
        void first.then(() => { completed = true; });
        await vi.advanceTimersByTimeAsync(11_000);
        expect(completed).toBe(false);
        expect(await first).toMatchObject({ ran: true, stdout: "first" });
        expect(await second).toMatchObject({ ran: true, stdout: "second" });
    });

    it("encerra um comando que ultrapassa seu timeout sem travar a worker", async () => {
        expect(await runWireSockCommandOutsideMainThread(process.execPath,
            ["-e", "setTimeout(() => {}, 2000)"], 50))
            .toMatchObject({ ran: true, error: { code: "ETIMEDOUT" } });
        expect(await runWireSockCommandOutsideMainThread(process.execPath, ["-e", "console.log('recovered')"], 5_000))
            .toMatchObject({ ran: true, stdout: "recovered" });
    });

    it("encerrar a worker libera os pedidos pendentes sem reenviar comandos", async () => {
        const command = runWireSockCommandOutsideMainThread(process.execPath,
            ["-e", "setTimeout(() => {}, 200)"], 5_000);
        disposeWireSockSnapshotWorker();
        expect(await command).toEqual({ ran: false, reason: "interrupted" });
    });

    it("resposta postada durante uma pausa da thread principal não vira interrupção", async () => {
        // A worker responde logo, mas a thread principal fica parada além do prazo do vigia, o
        // timeout do comando mais 2s. Quando ela volta, o prazo vencido roda antes da resposta
        // que já estava postada.
        const command = runWireSockCommandOutsideMainThread(process.execPath, ["-e", "console.log('pronto')"], 300);
        stallMainThread(3_000);
        expect(await command).toMatchObject({ ran: true });
    }, 10_000);

    it("leitura igual que espera na fila é compartilhada, mas não a que a worker já começou", async () => {
        // O Node recusa um argumento com NUL antes de criar o processo: a leitura falha na hora
        // dentro da worker, sem PowerShell. O que conta aqui é quantos pedidos chegam à worker.
        const script = "leitura\u0000";
        const posted = vi.spyOn(Worker.prototype, "postMessage");
        try {
            const command = runWireSockCommandOutsideMainThread(process.execPath, ["-e", "setTimeout(() => {}, 200)"], 5_000);
            const first = runWireSockSnapshotOutsideMainThread(script, 8_000);
            const joined = runWireSockSnapshotOutsideMainThread(script, 8_000);
            expect(posted).toHaveBeenCalledTimes(2);

            // Com a thread principal parada, a worker termina o comando e começa a leitura da
            // fila sem que o processo principal veja a resposta do comando.
            stallMainThread(2_000);
            const later = runWireSockSnapshotOutsideMainThread(script, 8_000);
            expect(posted).toHaveBeenCalledTimes(3);

            expect(await command).toMatchObject({ ran: true });
            expect(await first).toMatchObject({ ran: true, error: { code: "ERR_INVALID_ARG_VALUE" } });
            expect(await joined).toBe(await first);
            expect(await later).toMatchObject({ ran: true, error: { code: "ERR_INVALID_ARG_VALUE" } });
        } finally {
            posted.mockRestore();
        }
    }, 10_000);
});
