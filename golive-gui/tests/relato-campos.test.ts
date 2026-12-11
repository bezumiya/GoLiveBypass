import { describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

vi.mock("electron", () => ({ app: { getVersion: () => "0.0.0", getLocale: () => "pt-BR", getPath: () => os.tmpdir() } }));

import { metaWg } from "../electron/bugreport";

const ler = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("campos wg_* do relato", () => {
  it("no Windows ficam de fora: sem wg.exe eles sempre saiam indisponiveis com wg_erro enganoso", () => {
    expect(metaWg(undefined, "win32")).toEqual({});
    expect(metaWg({ ok: false, error: "wg.exe indisponivel ou sem interface: spawn wg ENOENT" } as never, "win32")).toEqual({});
  });

  it("no Linux continuam: o wg existe la e o erro ajuda a triagem", () => {
    const falha = metaWg({ ok: false, error: "sem privilegio para ler" } as never, "linux");
    expect(falha).toEqual({
      wg_handshake_ha_s: "indisponivel",
      wg_rx_kb: "indisponivel",
      wg_tx_kb: "indisponivel",
      wg_erro: "sem privilegio para ler",
    });
    const vivo = metaWg({ ok: true, handshakeAgoS: 12, rxBytes: 4096, txBytes: 2048 } as never, "linux");
    expect(vivo).toEqual({ wg_handshake_ha_s: "12", wg_rx_kb: "4", wg_tx_kb: "2", wg_erro: "" });
  });

  it("as duas montagens do relato usam metaWg e nao leem o wg no Windows", () => {
    const main = ler("electron/main.ts");
    const bug = ler("electron/bugreport.ts");
    expect(bug).toContain("...metaWg(wgTunel),");
    expect(main).toContain("...metaWg(wgTunel),");
    expect(main).not.toMatch(/wg_erro:/);
    const leituras = main.match(/const wgTunel = .*wgStatsProvider\(\)/g) ?? [];
    expect(leituras.length).toBe(2);
    for (const linha of leituras) expect(linha).toContain("!IS_WINDOWS");
  });
});

describe("relato exige descricao", () => {
  it("janela principal: sem detalhes (menos de 10 letras) nao envia e aponta o campo", () => {
    const src = ler("src/main.ts");
    const inicio = src.indexOf("bugSubmit?.addEventListener('click'");
    const trecho = src.slice(inicio, src.indexOf("window.api.reportBug(", inicio));
    expect(trecho).toContain("(bugDesc?.value ?? '').trim().length < 10");
    expect(trecho).toContain("bugDesc?.focus();");
    expect(ler("index.html")).toContain("<span>Detalhes *</span>");
  });

  it("janela de diagnostico: sem descricao nao envia o texto de exemplo no lugar do relato", () => {
    const src = ler("src/logs.ts");
    const inicio = src.indexOf("reportBugBtn.addEventListener('click'");
    const trecho = src.slice(inicio, src.indexOf("api.openBugReport(", inicio));
    expect(trecho).toContain("bugNoteInput.value.trim().length < 10");
    expect(trecho.indexOf("return;")).toBeLessThan(trecho.indexOf("reportBugBtn.disabled = true"));
  });
});
