import { describe, expect, it } from "vitest";
import {
  GATEWAY_OP_STREAM_CREATE,
  GATEWAY_OP_STREAM_DELETE,
  GATEWAY_OP_STREAM_WATCH,
  normalizeProtonUsername,
  parseNativeResponse,
  shouldHoldStreamFrame,
} from "../src/contracts";
import {
  evaluateStreamClaim,
  initialStreamClaimState,
  STREAM_NATIVE_GRACE_MS,
} from "../src/stability";
import {
  assinaturaDoRelato,
  decidirEnvio,
  redigir,
  segredosRemanescentes,
} from "../src/bug-report";

describe("goLiveBypass-sunbird contratos e estabilidade", () => {
  it("normaliza username Proton removendo dominios", () => {
    expect(normalizeProtonUsername("  alice@proton.me ")).toBe("alice");
    expect(normalizeProtonUsername("bob@protonmail.com")).toBe("bob");
    expect(normalizeProtonUsername("carol@pm.me")).toBe("carol");
  });

  it("valida respostas JSON da ABI nativa de forma fail-closed", () => {
    expect(parseNativeResponse(undefined)).toEqual({
      ok: false,
      schema: 1,
      error: "empty_native_reply",
    });
    expect(parseNativeResponse("{broken")).toEqual({
      ok: false,
      schema: 1,
      error: "invalid_native_json",
    });
    expect(parseNativeResponse('{"ok":true,"schema":1,"state":"inactive","pid":123}')).toEqual({
      ok: true,
      schema: 1,
      state: "inactive",
      pid: 123,
    });
  });

  it("AST segura STREAM_CREATE e STREAM_WATCH apenas quando ativo e tunel desligado", () => {
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_CREATE, automaticStreamTunnel: true, vpnActive: false }),
    ).toBe(true);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_WATCH, automaticStreamTunnel: true, vpnActive: false }),
    ).toBe(true);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_CREATE, automaticStreamTunnel: false, vpnActive: false }),
    ).toBe(false);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_CREATE, automaticStreamTunnel: true, vpnActive: true }),
    ).toBe(false);
    expect(
      shouldHoldStreamFrame({ op: GATEWAY_OP_STREAM_DELETE, automaticStreamTunnel: true, vpnActive: false }),
    ).toBe(false);
  });

  it("stability: so acusa falha 2001 apos 30s com sinal nativo conhecido zerado", () => {
    const t0 = 1_000_000;
    const s1 = evaluateStreamClaim(
      { now: t0, senderClaimed: true, nativeStreamCount: 0 },
      initialStreamClaimState(),
    );
    expect(s1.status).toBe("warming");
    expect(s1.warn).toBe(false);

    const s2 = evaluateStreamClaim(
      { now: t0 + STREAM_NATIVE_GRACE_MS, senderClaimed: true, nativeStreamCount: 0 },
      s1.state,
    );
    expect(s2.status).toBe("failed");
    expect(s2.warn).toBe(true);
  });

  it("bug-report: redige segredos L1/L2 e deduplica por 48h", () => {
    const raw = "PrivateKey = abc12345\nuser=/home/alice/x\nsenha=MinhaSenhaSecreta";
    const segredos = ["MinhaSenhaSecreta"];
    const limpo = redigir(raw, segredos);
    expect(limpo).not.toContain("abc12345");
    expect(limpo).not.toContain("MinhaSenhaSecreta");
    expect(limpo).not.toContain("/home/alice");
    expect(segredosRemanescentes(limpo, segredos)).toEqual([]);

    const sig = assinaturaDoRelato("Erro stream", "Nao abre");
    expect(decidirEnvio({ assinatura: sig, enviado_em: 1000, issue_url: "https://x/1" }, sig, 2000)).toEqual({
      acao: "dedup",
      issue_url: "https://x/1",
    });
  });

  it("stability: sinal unknown reinicia janela de 30s e failed-known nao repete alerta", () => {
    const t0 = 5_000_000;
    const s1 = evaluateStreamClaim(
      { now: t0, senderClaimed: true, nativeStreamCount: 0 },
      initialStreamClaimState(),
    );
    const sUnknown = evaluateStreamClaim(
      { now: t0 + 25_000, senderClaimed: true, nativeStreamCount: null },
      s1.state,
    );
    expect(sUnknown.status).toBe("unknown");
    expect(sUnknown.state.claimSince).toBe(0);

    const sRestart = evaluateStreamClaim(
      { now: t0 + 26_000, senderClaimed: true, nativeStreamCount: 0 },
      sUnknown.state,
    );
    expect(sRestart.status).toBe("warming");

    const sFail = evaluateStreamClaim(
      { now: t0 + 26_000 + STREAM_NATIVE_GRACE_MS, senderClaimed: true, nativeStreamCount: 0 },
      sRestart.state,
    );
    expect(sFail.status).toBe("failed");
    expect(sFail.warn).toBe(true);

    const sRepeat = evaluateStreamClaim(
      { now: t0 + 26_000 + STREAM_NATIVE_GRACE_MS + 1000, senderClaimed: true, nativeStreamCount: 0 },
      sFail.state,
    );
    expect(sRepeat.status).toBe("failed-known");
    expect(sRepeat.warn).toBe(false);
  });

  it("bug-report: lida com caracteres especiais regex nos segredos e borda de 48h", () => {
    const seg = "P@ss$w0rd.*[123]+?";
    const texto = `erro ao logar com ${seg} em C:\\Users\\joao\\app`;
    const red = redigir(texto, [seg]);
    expect(red).not.toContain(seg);
    expect(red).not.toContain("joao");
    expect(segredosRemanescentes(red, [seg])).toEqual([]);

    const sig = assinaturaDoRelato("Titulo", "Desc");
    const last = { assinatura: sig, enviado_em: 1000, issue_url: "https://x/2" };
    expect(decidirEnvio(last, sig, 1000 + 48 * 3600 - 1).acao).toBe("dedup");
    expect(decidirEnvio(last, sig, 1000 + 48 * 3600).acao).toBe("enviar");
    expect(decidirEnvio(last, sig, 900).acao).toBe("enviar");
  });

  it("bug-report: segredos curtos contidos em [REDACTED] nao disparam falso positivo", () => {
    const seg = "RED";
    const red = redigir("erro RED aqui", [seg]);
    expect(red).toBe("erro [REDACTED] aqui");
    expect(segredosRemanescentes(red, [seg])).toEqual([]);
  });

  it("AST segura frame enquanto astPreparing=true ou gatewayConfirmed=false", () => {
    expect(
      shouldHoldStreamFrame({
        op: GATEWAY_OP_STREAM_CREATE,
        automaticStreamTunnel: true,
        vpnActive: true,
        astPreparing: true,
      }),
    ).toBe(true);
    expect(
      shouldHoldStreamFrame({
        op: GATEWAY_OP_STREAM_WATCH,
        automaticStreamTunnel: true,
        vpnActive: true,
        gatewayConfirmed: false,
      }),
    ).toBe(true);
  });
});
