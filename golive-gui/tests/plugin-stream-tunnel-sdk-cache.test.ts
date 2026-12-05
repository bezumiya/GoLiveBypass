import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

function fixture() {
    const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const functions = source.statements.filter(node => ts.isFunctionDeclaration(node)
        && ["wireSockCandidateStamp", "ensureWireSockInstalledOnce"].includes(node.name?.text ?? ""));
    const javascript = ts.transpileModule(functions.map(node => node.getText(source)).join("\n"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const files = { executable: 1, booster: 1 };
    const candidate = { executable: "client.exe", booster: "booster.exe", executableVersion: "3.8.2.1", boosterVersion: "3.8.2.1" };
    const scan = vi.fn(async () => [candidate]);
    const sandbox = {
        // O código transpilado roda em modo estrito: o slot precisa existir para a
        // atribuição abaixo funcionar (`ensure = …`).
        ensure: null as unknown,
        isWindows: () => true,
        process: { arch: "x64" },
        validatedSdk: null,
        lastWireSockSelection: null,
        scanWireSockCandidatesAsync: scan,
        candidatePairs: () => [candidate],
        selectWireSockCandidate: (candidates: typeof candidate[]) => candidates[0],
        fs: { statSync: (file: string) => {
            const stamp = file === candidate.executable ? files.executable : files.booster;
            return { isFile: () => stamp > 0, size: 10, mtimeMs: stamp, ctimeMs: 1 };
        } },
    };
    vm.runInNewContext(`${javascript}; ensure = ensureWireSockInstalledOnce;`, sandbox);
    return { ...sandbox, scan, files, ensure: (sandbox as typeof sandbox & { ensure: (log: () => void) => Promise<string> }).ensure };
}

describe("reutilização da validação do SDK no AST", () => {
    it("consulta as versões uma vez enquanto o par de executáveis não muda", async () => {
        const app = fixture();
        expect(await app.ensure(vi.fn())).toBe("client.exe");
        expect(await app.ensure(vi.fn())).toBe("client.exe");
        expect(app.scan).toHaveBeenCalledOnce();
    });

    it.each(["executable", "booster"] as const)("revalida se o arquivo %s for atualizado", async file => {
        const app = fixture();
        await app.ensure(vi.fn());
        app.files[file]++;
        await app.ensure(vi.fn());
        expect(app.scan).toHaveBeenCalledTimes(2);
    });

    it("não guarda a validação se o SDK mudar durante a consulta de versão", async () => {
        const app = fixture();
        app.scan.mockImplementationOnce(async () => {
            app.files.executable++;
            return [{ executable: "client.exe", booster: "booster.exe", executableVersion: "3.8.2.1", boosterVersion: "3.8.2.1" }];
        });
        await app.ensure(vi.fn());
        await app.ensure(vi.fn());
        expect(app.scan).toHaveBeenCalledTimes(2);
    });

    it("não reutiliza o caminho se um dos executáveis desaparecer", async () => {
        const app = fixture();
        await app.ensure(vi.fn());
        app.files.booster = 0;
        app.scan.mockRejectedValueOnce(new Error("SDK removido"));
        await expect(app.ensure(vi.fn())).rejects.toThrow("SDK removido");
        expect(app.scan).toHaveBeenCalledTimes(2);
    });
});

/**
 * scanWireSockCandidatesAsync compilada da fonte, com um par de executáveis por resposta e a consulta
 * de versões de cada par trocada pela resposta dele, na ordem.
 */
function scanFixture(...answers: Array<() => Promise<string>>) {
    const file = path.resolve(__dirname, "../../goLiveBypass/vpn-windows.ts");
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "scanWireSockCandidatesAsync")!;
    const javascript = ts.transpileModule(declaration.getText(source), {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const pairs = answers.map((_, index) => ({
        executable: `C:\\Program Files\\WireSock ${index}\\wiresock-client.exe`,
        booster: `C:\\Program Files\\WireSock ${index}\\wgbooster.dll`,
    }));
    let call = 0;
    const runWindowsCommand = vi.fn<(file: string, args: string[], timeoutMs: number, options?: { readOnly?: boolean }) => Promise<string>>(() => answers[call++]());
    const sandbox = {
        scan: null as unknown as (log: (...args: unknown[]) => void) => Promise<unknown[]>,
        candidatePairs: () => pairs,
        quotePowerShell: (value: string) => `'${value}'`,
        runWindowsCommand,
        logError: (error: Error) => error.message,
    };
    vm.runInNewContext(`${javascript}; scan = scanWireSockCandidatesAsync;`, sandbox);
    return { scan: sandbox.scan, runWindowsCommand, pairs };
}

const noAnswer = (code: string) => async (): Promise<string> => {
    throw Object.assign(new Error("fixture: sem resposta"), { code });
};

describe("varredura do SDK sem resposta do PowerShell", () => {
    it("consulta as versões como leitura, com prazo para um PowerShell frio", async () => {
        const app = scanFixture(async () => JSON.stringify(["3.8.2.1", "3.8.2.1"]));
        expect(await app.scan(vi.fn())).toEqual([{ ...app.pairs[0], executableVersion: "3.8.2.1", boosterVersion: "3.8.2.1" }]);
        // Os argumentos vêm de outro contexto do vm: comparados campo a campo, sem instanceof.
        expect(app.runWindowsCommand.mock.calls.map(([command, , timeoutMs, options]) => [command, timeoutMs, options]))
            .toEqual([["powershell.exe", 15_000, { readOnly: true }]]);
    });

    it.each([
        ["EWORKERINTERRUPTED", "Não consegui conferir o WireSock instalado. Nada foi reinstalado. Tente de novo."],
        ["ETIMEDOUT", "Não consegui conferir o WireSock instalado porque o Windows demorou a responder. Nada foi reinstalado. Tente de novo."],
        ["ENOENT", "Não consegui conferir o WireSock instalado. Nada foi reinstalado. Tente de novo."],
    ])("sem resposta (%s), falha em vez de dar o SDK como ausente, com o código só no log", async (code, message) => {
        const app = scanFixture(noAnswer(code));
        const log = vi.fn();
        // Uma lista vazia levaria ensureWireSockInstalledOnce a baixar o instalador e reinstalar o WireSock.
        const error = await app.scan(log).then(() => null, (failure: unknown) => failure as Error);
        expect(error?.message).toBe(message);
        expect(log).toHaveBeenCalledWith("warn", "não consegui conferir a versão do WireSock instalado", { codigo: code, erro: "fixture: sem resposta" });
    });

    it("uma resposta do PowerShell só descarta o par, e a falta de resposta interrompe a varredura", async () => {
        const app = scanFixture(
            async () => { throw Object.assign(new Error("Command failed: powershell.exe"), { code: 1 }); },
            async () => "não é JSON",
            async () => JSON.stringify(["3.8.2.1"]),
            noAnswer("ETIMEDOUT"),
        );
        const log = vi.fn();
        await expect(app.scan(log)).rejects.toThrow("o Windows demorou a responder");
        // Os três primeiros pares responderam e foram descartados sem erro; só o último interrompeu.
        expect(app.runWindowsCommand).toHaveBeenCalledTimes(4);
        expect(log).toHaveBeenCalledOnce();
    });
});
