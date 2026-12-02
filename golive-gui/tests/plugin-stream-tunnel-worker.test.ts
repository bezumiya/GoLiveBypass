import { afterEach, describe, expect, it, vi } from "vitest";

import { disposeWireSockSnapshotWorker, runWireSockCommandOutsideMainThread } from "../../goLiveBypass/vpn-snapshot-worker";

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
});
