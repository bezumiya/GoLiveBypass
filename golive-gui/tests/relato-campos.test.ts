import { describe, expect, it, vi } from "vitest";
import os from "os";

vi.mock("electron", () => ({ app: { getVersion: () => "0.0.0", getLocale: () => "pt-BR", getPath: () => os.tmpdir() } }));

import { metaWg, wgParaRelato } from "../electron/bugreport";
import { MIN_DESCRICAO, problemaNaDescricao } from "../src/relato-descricao";

// Os testes conferem o comportamento (o que entra no relato, se o formulario deixa enviar e que mensagem mostra),
// nao o texto de main.ts, bugreport.ts ou index.html: assim uma reformatacao nao quebra nada.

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
});

describe("leitura do tunel para o relato", () => {
  const stats = { ok: true, handshakeAgoS: 5, rxBytes: 1024, txBytes: 1024 } as never;

  it("no Windows e no macOS nem tenta ler o wg", async () => {
    const ler = vi.fn(() => stats);
    expect(await wgParaRelato(true, ler, "win32")).toBeUndefined();
    expect(await wgParaRelato(true, ler, "darwin")).toBeUndefined();
    expect(ler).not.toHaveBeenCalled();
  });

  it("no Linux le so com o bypass ativo", async () => {
    const ler = vi.fn(async () => stats);
    expect(await wgParaRelato(false, ler, "linux")).toBeUndefined();
    expect(ler).not.toHaveBeenCalled();
    expect(await wgParaRelato(true, ler, "linux")).toBe(stats);
    expect(ler).toHaveBeenCalledTimes(1);
  });
});

describe("relato exige descricao", () => {
  it("janela principal: abaixo do minimo nao envia e diz o que escrever", () => {
    const mensagem = "Conte em uma frase o que aconteceu (o que você fez e o que apareceu).";
    expect(problemaNaDescricao(undefined, "principal")).toBe(mensagem);
    expect(problemaNaDescricao("   ", "principal")).toBe(mensagem);
    expect(problemaNaDescricao("travou", "principal")).toBe(mensagem);
  });

  it("janela de diagnostico: abaixo do minimo nao envia o texto de exemplo no lugar do relato", () => {
    expect(problemaNaDescricao("", "diagnostico")).toBe("Conte em uma frase o que aconteceu antes de reportar.");
  });

  it("o minimo conta o texto sem espacos nas pontas", () => {
    const noLimite = "a".repeat(MIN_DESCRICAO);
    expect(problemaNaDescricao(noLimite, "principal")).toBeNull();
    expect(problemaNaDescricao(`  ${noLimite.slice(1)}  `, "diagnostico")).not.toBeNull();
    expect(problemaNaDescricao("O Go Live continua bloqueado com o Tor ativo.", "diagnostico")).toBeNull();
  });
});
