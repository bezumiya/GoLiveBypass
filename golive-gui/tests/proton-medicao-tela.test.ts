import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import {
  isManualRouteSelectable, PROTON_ROUTE_PING_FALLBACK_FEEDBACK, shouldShowProtonRoutePingFallbackFeedback,
  type ManualRouteCandidate,
} from "../src/proton-manual-selection";
import { protonMeasurementText, protonSpeedSkippedText } from "../src/proton-measurement";

// O src/main.ts monta a janela inteira ao ser importado. Aqui rodam só as funções reais
// que mostram o resultado da medição, com a tela e o processo principal falsos.
const rendererPath = path.resolve(process.cwd(), "src/main.ts");
const renderer = ts.createSourceFile(rendererPath, fs.readFileSync(rendererPath, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function functionSource(name: string): string {
  const node = renderer.statements.find((item): item is ts.FunctionDeclaration => ts.isFunctionDeclaration(item) && item.name?.text === name);
  if (!node) throw new Error(`função ${name} não encontrada em src/main.ts`);
  return node.getText(renderer);
}

// Um nome que a função usa e o teste não preparou vira undefined, como um elemento que não está na tela.
function runInScreen<T>(names: string[], screen: Record<PropertyKey, unknown>): T {
  const compiled = ts.transpileModule(names.map(functionSource).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const scope = new Proxy(screen, { has: () => true, get: (target, key) => target[key], set: (target, key, value) => { target[key] = value; return true; } });
  return new Function("scope", `with (scope) { ${compiled}; return ${names.at(-1)}; }`)(scope) as T;
}

const refusedCandidate: ManualRouteCandidate = {
  server: "US#1", pingMs: 150, pingStatus: "success", preflightStatus: "failed", speedStatus: "not-tested",
};
const measuredCandidate: ManualRouteCandidate = {
  server: "US#2", pingMs: 150, pingStatus: "success", preflightStatus: "success", speedStatus: "success",
};

async function showResult(result: Record<string, unknown>, options: { active?: boolean; candidates?: ManualRouteCandidate[] } = {}) {
  const feedback: Array<{ text: string; type?: string }> = [];
  const pingRecovery: boolean[] = [];
  const title = { textContent: "" };
  const count = { textContent: "" };
  // Como se a medição anterior tivesse deixado o botão escondido.
  const continueButton = { hidden: true };
  let dialogOpen = false;
  const screen: Record<PropertyKey, unknown> = {
    window: { api: { optimizeProtonRoute: async () => result } },
    isProtonAuthenticated: true,
    currentState: options.active ? "ACTIVE" : "INACTIVE",
    protonRoutePreference: "auto",
    protonManualCandidates: new Map((options.candidates ?? [measuredCandidate]).map((item) => [item.server, item])),
    protonMeasurementRows: new Map(),
    protonMeasurementTitle: title,
    protonMeasurementCount: count,
    protonContinueMeasurementBtn: continueButton,
    toggleBtn: {},
    openProtonMeasurementDialog: () => { dialogOpen = true; },
    closeProtonMeasurementDialog: () => { dialogOpen = false; },
    setProtonFeedback: (text: string, type?: string) => { feedback.push({ text, type }); },
    queueProtonRouteDiscoveryAfterOptimization: (measurePing: boolean) => { pingRecovery.push(measurePing); },
    isManualRouteSelectable, protonMeasurementText, protonSpeedSkippedText,
    crypto, Number, String, Error, Date, Math, Promise,
  };
  for (const name of [
    "startProtonOptimizeAnimation", "stopProtonOptimizeAnimation", "clearProtonManualMeasurement", "clearProtonMeasuredRoutes",
    "syncProtonRoutePreferenceUi", "renderProtonMeasuredRouteOptions", "refreshProtonState", "atualizarStatusWgConf", "updateStatus",
  ]) screen[name] = () => {};
  await runInScreen<() => Promise<void>>(["formatProtonServerName", "optimizeProtonRoute"], screen)();
  return {
    last: feedback.at(-1), pingRecovery, title: title.textContent, count: count.textContent, dialogOpen,
    canContinue: !continueButton.hidden, selected: screen.protonSelectedRoute,
  };
}

describe("resultado da medição na tela", () => {
  it("site recusou com o bypass ligado: diz que a rota voltou e fecha a janela da medição", async () => {
    const result = { success: true, resumed: true, speedSkipped: "kept" as const, server: "NL-FREE#7", pingMs: 200 };
    const screen = await showResult(result, { active: true, candidates: [refusedCandidate] });
    expect(screen.last).toEqual({ text: protonSpeedSkippedText(result, "NL#7"), type: "ok" });
    expect(screen.dialogOpen).toBe(false);
    expect(screen.selected).toEqual({ server: "NL-FREE#7", pingMs: 200 });
    // O novo ping não refaz a lista de rotas recusadas, e o aviso dele apagaria esta frase.
    expect(screen.pingRecovery).toEqual([false]);
  });

  it("site recusou sem rota salva: diz que a escolha foi sem medição", async () => {
    const result = { success: true, speedSkipped: "quick" as const, server: "US#9", pingMs: 150 };
    const screen = await showResult(result, { candidates: [refusedCandidate] });
    expect(screen.last).toEqual({ text: protonSpeedSkippedText(result, "US#9"), type: "ok" });
  });

  it("falhou e a rota anterior voltou: a janela avisa e não oferece outra troca sem medição", async () => {
    const error = "sem resposta. A rota anterior voltou e o Discord foi reaberto.";
    const screen = await showResult({ success: false, resumed: true, error }, { active: true });
    expect(screen.dialogOpen).toBe(true);
    expect(screen.title).toBe("Não foi possível concluir a medição");
    expect(screen.count).toBe("A rota anterior voltou e o Discord foi reaberto.");
    expect(screen.last).toEqual({ text: error, type: "err" });
    expect(screen.canContinue).toBe(false);
  });

  it("medição normal e falha comum continuam com os textos de antes", async () => {
    const measured = await showResult({ success: true, server: "US#2", pingMs: 150, downloadMbps: 50, uploadMbps: 10 }, { active: true });
    expect(measured.last).toEqual({ text: "Rota US#2 aplicada! (↓ 50.0 / ↑ 10.0 Mbps medidos · 150 ms)", type: "ok" });
    expect(measured.pingRecovery).toEqual([false]);
    const failed = await showResult({ success: false, error: "sem resposta" });
    expect(failed.count).toBe("As rotas não puderam ser medidas.");
    expect(failed.last).toEqual({ text: "sem resposta", type: "err" });
    expect(failed.canContinue).toBe(true);
    const cancelled = await showResult({ success: false, cancelled: true, error: "Teste cancelado." });
    expect([cancelled.title, cancelled.count, cancelled.canContinue]).toEqual(["Medição cancelada", "O teste foi interrompido.", true]);
  });

  it("enquanto a rota anterior volta, a janela diz isso e não oferece um cancelar que não funciona", () => {
    const title = { textContent: "Validando as rotas com menor ping" };
    const count = { textContent: "12 de 12 túneis verificados · faltam 0" };
    const cancelButton = { hidden: false };
    const update = runInScreen<(event: Record<string, unknown>) => void>(["updateMeasurementProgress"], {
      protonMeasurement: {}, protonOptimizationRequestId: "teste",
      protonMeasurementTitle: title, protonMeasurementCount: count, protonCancelMeasurementBtn: cancelButton,
    });
    update({ requestId: "teste", phase: "resuming", total: 12, tested: 12, succeeded: 0, server: "US#1", status: "failed" });
    expect([title.textContent, count.textContent, cancelButton.hidden]).toEqual(["Voltando para a rota anterior", "Reabrindo o Discord…", true]);
  });

  it.each([
    ["as rotas responderam e só a medição falhou", 150, []],
    ["nenhuma rota respondeu", undefined, [PROTON_ROUTE_PING_FALLBACK_FEEDBACK]],
  ])("o aviso de ping olha só a busca que acabou: %s", async (_nome, pingMs, warnings) => {
    const feedback: string[] = [];
    const screen: Record<PropertyKey, unknown> = {
      window: { api: { discoverProtonRoutes: async () => ({ success: true, measurementId: "busca", routes: [{ server: "US#1", pingMs }] }) } },
      isProtonAuthenticated: true,
      protonManualCandidates: new Map([["US#1", refusedCandidate]]),
      renderProtonMeasuredRouteOptions: () => {},
      setProtonFeedback: (text: string) => { feedback.push(text); },
      isManualRouteSelectable, shouldShowProtonRoutePingFallbackFeedback, PROTON_ROUTE_PING_FALLBACK_FEEDBACK,
      crypto, Map, Number, String,
    };
    const names = ["mergedProtonManualCandidates", "clearProtonRoutePingFallbackFeedback", "applyProtonDiscoveredRoutes", "discoverProtonRoutesInBackground"];
    await runInScreen<(measurePing: boolean) => Promise<void>>(names, screen)(true);
    expect(feedback).toEqual(warnings);
  });
});
