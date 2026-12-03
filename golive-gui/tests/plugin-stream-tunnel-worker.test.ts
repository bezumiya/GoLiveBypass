import { type ChildProcess, execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { disposeWireSockSnapshotWorker, runWireSockCommandOutsideMainThread, runWireSockSnapshotOutsideMainThread } from "../../goLiveBypass/vpn-snapshot-worker";
import { WINDOWS_COMMAND_INTERRUPTED } from "../../goLiveBypass/vpn-windows";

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

type CommandFailure = Error & { code?: unknown; stderr?: unknown };

/**
 * runWindowsCommand e a reserva dentro do processo não são exportadas: o teste as compila da fonte,
 * com o execFile de verdade e a worker trocada por uma que não atende pelo motivo dado.
 */
function commandRunner(reason: "unavailable" | "interrupted") {
    const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const names = ["withoutCommandEcho", "unwrapPowerShellErrorStream", "windowsCommandError", "runWindowsCommandInProcess", "runWindowsCommand"];
    const javascript = ts.transpileModule(source.statements
        .filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
        .map(node => node.getText(source))
        .join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    const children: ChildProcess[] = [];
    const spawn = vi.fn((...args: unknown[]) => {
        const child = (execFile as (...values: unknown[]) => ChildProcess)(...args);
        children.push(child);
        return child;
    });
    const sandbox = {
        path,
        setTimeout,
        clearTimeout,
        execFile: spawn,
        WINDOWS_COMMAND_INTERRUPTED,
        runWireSockCommandOutsideMainThread: async () => ({ ran: false, reason }),
        run: null as unknown as (file: string, args: string[], timeoutMs: number, options?: { readOnly?: boolean }) => Promise<string>,
    };
    vm.runInNewContext(`${javascript}\nrun = runWindowsCommand;`, sandbox);
    const failure = (file: string, args: string[], timeoutMs: number, options?: { readOnly?: boolean }) =>
        sandbox.run(file, args, timeoutMs, options).then(() => null, (error: unknown) => error as CommandFailure);
    return { run: sandbox.run, failure, execFile: spawn, children };
}

/**
 * A leitura do status dentro do processo, compilada da fonte como o runWindowsCommand acima. O
 * execFile roda o comando dado no lugar do powershell.exe e guarda o que recebeu.
 */
function inProcessReader(file: string, args: string[]) {
    const source = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
    const tree = ts.createSourceFile(source, fs.readFileSync(source, "utf8"), ts.ScriptTarget.Latest, true);
    const names = ["runWindowsCommandInProcess", "readWireSockSnapshotInProcessAsync"];
    const javascript = ts.transpileModule(tree.statements
        .filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""))
        .map(node => node.getText(tree))
        .join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    const calls: Array<{ file: string; args: string[] }> = [];
    const children: ChildProcess[] = [];
    const sandbox = {
        setTimeout,
        clearTimeout,
        execFile: (requested: string, requestedArgs: string[], options: object, callback: (...values: unknown[]) => void) => {
            calls.push({ file: requested, args: [...requestedArgs] });
            const child = execFile(file, args, options, callback);
            children.push(child);
            return child;
        },
        parseWireSockSnapshot: (output: string, snapshotNames: readonly string[]) => ({ output, names: [...snapshotNames] }),
        read: null as unknown as (script: string, names: readonly string[], timeoutMs?: number) => Promise<unknown>,
    };
    vm.runInNewContext(`${javascript}\nread = readWireSockSnapshotInProcessAsync;`, sandbox);
    return { read: sandbox.read, calls, children };
}

describe("comandos do AST quando a worker não atende", () => {
    it("sem worker, o comando roda no processo com execFile e os timers do Discord seguem atendidos", async () => {
        const runner = commandRunner("unavailable");
        let ticks = 0;
        const heartbeat = setInterval(() => { ticks++; }, 20);
        try {
            expect(await runner.run(process.execPath, ["-e", "setTimeout(() => console.log('pronto'), 300)"], 5_000)).toBe("pronto");
        } finally {
            clearInterval(heartbeat);
        }
        // Os 300 ms de espera passaram com o timer de 20 ms rodando: a thread não ficou presa ao comando.
        expect(ticks).toBeGreaterThanOrEqual(5);
        expect(runner.execFile).toHaveBeenCalledOnce();
    });

    it("sem worker, a falha chega com o código de saída e o motivo do stderr, sem o comando", async () => {
        const runner = commandRunner("unavailable");
        const script = "process.stderr.write('aviso\\n');\nprocess.stderr.write('motivo da falha\\n');\nprocess.exitCode = 3;";
        const error = await runner.failure(process.execPath, ["-e", script], 5_000);
        expect(error?.message).toBe(`Command failed: ${process.execPath}`);
        expect(error?.code).toBe(3);
        expect(error?.stderr).toBe(`[${path.win32.basename(process.execPath)} exit=3] aviso motivo da falha`);
    });

    it("sem worker, o comando que passa do timeout é encerrado e vira ETIMEDOUT", async () => {
        const runner = commandRunner("unavailable");
        const started = Date.now();
        const error = await runner.failure(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], 200);
        expect(error?.code).toBe("ETIMEDOUT");
        expect(error?.message).toBe(`execFile ${process.execPath} ETIMEDOUT`);
        // Quem respondeu foi o encerramento do processo, não o prazo de reserva.
        expect(Date.now() - started).toBeLessThan(2_000);
    });

    it.skipIf(process.platform === "win32")("processo que nem o timeout encerra vira ETIMEDOUT no prazo mais 2 s e fica para trás", async () => {
        const runner = commandRunner("unavailable");
        const started = Date.now();
        try {
            // O shell ignora o SIGTERM do timeout e passa isso ao sleep, que toma o lugar dele.
            const error = await runner.failure("/bin/sh", ["-c", "trap '' TERM; exec sleep 30"], 300);
            expect(error?.code).toBe("ETIMEDOUT");
            expect(error?.message).toBe("execFile /bin/sh ETIMEDOUT (o processo não saiu depois do timeout)");
            expect(Date.now() - started).toBeGreaterThanOrEqual(2_000);
            // O processo ainda roda: o comando foi resolvido pelo prazo de reserva, sem esperar a saída.
            expect(runner.children[0].exitCode).toBeNull();
            expect(runner.children[0].signalCode).toBeNull();
        } finally {
            for (const child of runner.children) child.kill("SIGKILL");
        }
    }, 10_000);

    it("sem worker, o comando roda com a entrada fechada, como na worker", async () => {
        const runner = commandRunner("unavailable");
        const started = Date.now();
        // Com a entrada aberta, o processo esperaria o fim dela até o timeout.
        const script = "process.stdin.resume(); process.stdin.on('end', () => console.log('fim'))";
        expect(await runner.run(process.execPath, ["-e", script], 3_000)).toBe("fim");
        expect(Date.now() - started).toBeLessThan(2_000);
    });

    it.skipIf(process.platform === "win32")("leitura do status no processo volta desconhecida no prazo mais 2 s quando nem o timeout encerra o PowerShell", async () => {
        const answered = inProcessReader(process.execPath, ["-e", "console.log('{\"services\":[]}')"]);
        expect(await answered.read("leitura", ["wiresock"], 300)).toEqual({ output: "{\"services\":[]}", names: ["wiresock"] });
        expect(answered.calls).toEqual([{ file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Command", "leitura"] }]);

        const stuck = inProcessReader("/bin/sh", ["-c", "trap '' TERM; exec sleep 30"]);
        const started = Date.now();
        try {
            expect(await stuck.read("leitura", ["wiresock"], 300)).toBeNull();
            expect(Date.now() - started).toBeGreaterThanOrEqual(2_000);
            // A leitura foi resolvida pelo prazo de reserva, com o processo ainda rodando.
            expect(stuck.children[0].exitCode).toBeNull();
        } finally {
            for (const child of stuck.children) child.kill("SIGKILL");
        }
    }, 10_000);

    it("comando que a worker recebeu e não respondeu não se repete e sobe com EWORKERINTERRUPTED", async () => {
        const runner = commandRunner("interrupted");
        const error = await runner.failure(process.execPath, ["-e", "console.log('não pode rodar de novo')"], 5_000);
        expect(error?.code).toBe("EWORKERINTERRUPTED");
        expect(error?.message).toContain("EWORKERINTERRUPTED");
        expect(runner.execFile).not.toHaveBeenCalled();
    });

    it("leitura que a worker recebeu e não respondeu roda de novo no processo, uma vez", async () => {
        const runner = commandRunner("interrupted");
        expect(await runner.run(process.execPath, ["-e", "console.log('S-1-5-21-1-2-3-4')"], 5_000, { readOnly: true })).toBe("S-1-5-21-1-2-3-4");
        expect(runner.execFile).toHaveBeenCalledOnce();
    });
});
