import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// A logica de senha da GUI vive no main.ts do Electron; aqui ela e extraida e
// exercitada com mocks, como em gui-preflight-integration.test.ts. O contrato:
// a janela responde UMA vez por operacao, o arquivo 0600 e reaproveitado pelos
// spawns seguintes e apagado no dispose() — sem isso cada spawn (preparo +
// ativacao + troca de rota) pediria a senha de novo.
const sourcePath = path.resolve(process.cwd(), "electron/main.ts");
const source = fs.readFileSync(sourcePath, "utf8");
const file = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function functionText(name: string): string {
  let found: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    else ts.forEachChild(node, visit);
  };
  visit(file);
  if (!found?.body) throw new Error(`funcao nao encontrada: ${name}`);
  return found.getText(file);
}

type RunCall = { args: string[]; env: Record<string, string> };

function createFallback(overrides: {
  // `signal`: o que o script sinaliza ao falhar. Sem ele, toda falha e o
  // provider_missing de quem ainda nao tem a senha da janela.
  results: Array<{ code: number; stdout?: string; stderr?: string; signal?: "provider_missing" | "incorrect" | "none" }>;
  password?: string | null;
  errorChunks?: string[];
}) {
  const js = ts.transpileModule(functionText("createLinuxPasswordFallback"), {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.None },
  }).outputText;
  const uiChunks: string[] = [];
  const state = { pending: "", providerMissing: false, guiPasswordRejected: false };
  // Recorte do parser real (consumeLinuxElevationEvents): a GUI so descobre que
  // precisa perguntar pelos eventos que o script emite no stderr.
  const forwardChunk = (chunk: string) => {
    uiChunks.push(chunk);
    if (chunk.includes("prompt.unavailable") && chunk.includes("reason=provider_missing")) {
      state.providerMissing = true;
    }
    if (chunk.includes("sudo.validation") && chunk.includes("reason=incorrect_password")) {
      state.guiPasswordRejected = true;
    }
  };
  const calls: RunCall[] = [];
  const results = [...overrides.results];
  const runScript = async (args: string[], forward?: unknown, env?: Record<string, string>) => {
    calls.push({ args, env: { ...(env ?? {}) } });
    const result = results.shift() ?? { code: 0, stdout: "", stderr: "" };
    const signal = result.signal ?? "provider_missing";
    if (result.code !== 0 && typeof forward === "function" && signal === "provider_missing") {
      (forward as (chunk: string) => void)(
        "[elevation] prompt.unavailable provider=none result=unavailable input=not_applicable reason=provider_missing\n",
      );
      for (const extra of overrides.errorChunks ?? []) (forward as (chunk: string) => void)(extra);
    }
    if (result.code !== 0 && typeof forward === "function" && signal === "incorrect") {
      (forward as (chunk: string) => void)(
        "[elevation] sudo.validation provider=gui result=rejected code=1 phase=password reason=incorrect_password\n",
      );
    }
    return result;
  };
  let prompts = 0;
  let readRetries = 0;
  const promptLinuxSudoPassword = async () => {
    prompts += 1;
    return overrides.password === undefined ? "senha-da-janela" : overrides.password;
  };
  const factory = new Function(
    "runScript",
    "linuxReadAccess",
    "promptLinuxSudoPassword",
    "consumeLinuxElevationEvents",
    "fs",
    "path",
    "tmpdir",
    "LINUX_GUI_PASSWORD_ATTEMPTS",
    `${js}\nreturn createLinuxPasswordFallback;`,
  )(runScript, { retryAfterPassword: () => { readRetries += 1; } }, promptLinuxSudoPassword, (chunk: string, s: { providerMissing: boolean }) => { if (chunk.includes("reason=provider_missing")) s.providerMissing = true; }, fs, path, os.tmpdir, 3) as (
    parserState: { pending: string; providerMissing: boolean; guiPasswordRejected: boolean },
    forward: (chunk: string) => void,
  ) => {
    run: (args: string[], onChunk: (chunk: string) => void) => Promise<{ code: number; stderr?: string }>;
    dispose: () => void;
    declined: () => boolean;
  };
  return { fallback: factory(state, forwardChunk), calls, prompts: () => prompts, uiChunks, readRetries: () => readRetries };
}

describe("fallback de senha da GUI (uma senha por operacao)", () => {
  it("pede uma vez, reusa o arquivo no spawn seguinte da operacao e apaga no dispose", async () => {
    const { fallback, calls, prompts, readRetries } = createFallback({
      results: [{ code: 1 }, { code: 0 }, { code: 0 }],
    });

    const activated = await fallback.run(["--yes", "--cleanup-legacy"], () => {});
    expect(activated.code).toBe(0);
    // A operacao com senha terminou bem: as consultas em segundo plano podem tentar o sudo de novo.
    expect(readRetries()).toBe(1);
    // A janela perguntou uma unica vez e o spawn repetido levou o arquivo 0600.
    expect(prompts()).toBe(1);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.env.GOLIVE_SUDO_UI).toBe("1");
    expect(calls[0]?.env.GOLIVE_SUDO_PASS_FILE).toBeUndefined();
    const credential = calls[1]?.env.GOLIVE_SUDO_PASS_FILE;
    expect(credential).toBeTruthy();
    expect(fs.readFileSync(credential!, "utf8")).toBe("senha-da-janela\n");

    // Spawn seguinte da MESMA operacao (preparo/ativacao): mesmo arquivo.
    const ensured = await fallback.run(["--ensure-dependencies"], () => {});
    expect(ensured.code).toBe(0);
    expect(prompts()).toBe(1);
    expect(calls[2]?.env.GOLIVE_SUDO_PASS_FILE).toBe(credential);
    expect(calls[2]?.env.GOLIVE_SUDO_UI).toBe("1");

    fallback.dispose();
    expect(fs.existsSync(credential!)).toBe(false);
  });

  it("cancelar a janela mantem o erro original e nao deixa arquivo para tras", async () => {
    const { fallback, calls, prompts, readRetries } = createFallback({ password: null, results: [{ code: 1 }, { code: 1 }] });
    const cancelled = await fallback.run(["--yes"], () => {});
    expect(cancelled.code).toBe(1);
    expect(readRetries()).toBe(0);
    expect(prompts()).toBe(1);
    expect(calls).toHaveLength(1);
    // Sem arquivo: o proximo spawn volta a depender da janela, nunca de um dialogo externo.
    expect(calls.every((call) => call.env.GOLIVE_SUDO_PASS_FILE === undefined)).toBe(true);
    expect(calls.every((call) => call.env.GOLIVE_SUDO_UI === "1")).toBe(true);
    fallback.dispose();
  });

  it("não mostra o erro da primeira tentativa enquanto a janela abre (#380)", async () => {
    const erro = "Falha: nao foi possivel autorizar o sudo (resultado unavailable). A ativacao foi cancelada sem alterar o sistema.\n";
    const ok = createFallback({ results: [{ code: 1 }, { code: 0 }], errorChunks: [erro] });
    await ok.fallback.run(["--yes"], () => {});
    expect(ok.prompts()).toBe(1);
    expect(ok.uiChunks.some((chunk) => chunk.includes("resultado unavailable"))).toBe(false);

    const cancel = createFallback({ password: null, results: [{ code: 1 }], errorChunks: [erro] });
    await cancel.fallback.run(["--yes"], () => {});
    expect(cancel.uiChunks.some((chunk) => chunk.includes("resultado unavailable"))).toBe(true);
  });

  // Troca de rota: o mesmo fallback cobre a desativacao e a reativacao. O
  // provider_missing do primeiro spawn nao pode valer para o seguinte: uma falha
  // comum da ativacao, com a senha ja aceita, reabria a janela e repetia o spawn.
  it("falha depois da senha aceita nao reabre a janela no spawn seguinte da operacao", async () => {
    const { fallback, calls, prompts } = createFallback({
      results: [{ code: 1 }, { code: 0 }, { code: 1, signal: "none" }],
    });
    expect((await fallback.run(["--uninstall"], () => {})).code).toBe(0);
    const activated = await fallback.run(["--yes", "--cleanup-legacy"], () => {});
    expect(activated.code).toBe(1);
    expect(prompts()).toBe(1);
    expect(calls.map((call) => call.args.join(" "))).toEqual(["--uninstall", "--uninstall", "--yes --cleanup-legacy"]);
    expect(calls[2]?.env.GOLIVE_SUDO_PASS_FILE).toBe(calls[1]?.env.GOLIVE_SUDO_PASS_FILE);
    expect(fallback.declined()).toBe(false);
    fallback.dispose();
  });

  it("cancelar a janela encerra a operacao: o spawn seguinte nao roda nem reabre a janela", async () => {
    const { fallback, calls, prompts } = createFallback({ password: null, results: [{ code: 1 }] });
    expect((await fallback.run(["--uninstall"], () => {})).code).toBe(1);
    expect(fallback.declined()).toBe(true);
    const next = await fallback.run(["--yes", "--cleanup-legacy"], () => {});
    expect(next.code).not.toBe(0);
    expect(next.stderr).toContain("cancelada ou recusada");
    expect(prompts()).toBe(1);
    expect(calls).toHaveLength(1);
    fallback.dispose();
  });

  it("tres senhas recusadas encerram a operacao e o arquivo da ultima some na hora", async () => {
    const { fallback, calls, prompts } = createFallback({
      password: "senha-errada",
      results: [{ code: 1 }, { code: 1, signal: "incorrect" }, { code: 1, signal: "incorrect" }, { code: 1, signal: "incorrect" }],
    });
    expect((await fallback.run(["--uninstall"], () => {})).code).toBe(1);
    expect(prompts()).toBe(3);
    expect(fallback.declined()).toBe(true);
    const files = calls.map((call) => call.env.GOLIVE_SUDO_PASS_FILE).filter((file): file is string => Boolean(file));
    expect(files).toHaveLength(3);
    // Nem a ultima senha recusada espera o dispose no disco.
    expect(files.some((file) => fs.existsSync(file))).toBe(false);
    await fallback.run(["--yes", "--cleanup-legacy"], () => {});
    expect(prompts()).toBe(3);
    expect(calls).toHaveLength(4);
    fallback.dispose();
  });
});
