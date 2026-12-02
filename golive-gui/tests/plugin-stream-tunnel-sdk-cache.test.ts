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
