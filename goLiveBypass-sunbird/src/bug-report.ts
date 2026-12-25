export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 8 * 1024;
export const LOG_MAX_BYTES = 240 * 1024;
export const DEDUP_WINDOW_SECONDS = 48 * 60 * 60;

export interface BugReportState {
  assinatura: string;
  enviado_em: number;
  issue_url: string;
}

export type BugReportDecision =
  | { acao: "enviar" }
  | { acao: "dedup"; issue_url: string };

export type BugReportValidation =
  | { ok: true; titulo: string; descricao: string }
  | { ok: false; erro: string };

export function validarCamposRelato(
  tituloRaw: string,
  descricaoRaw: string,
  origem: "cli" | "gui" = "cli",
): BugReportValidation {
  const titulo = tituloRaw.trim().slice(0, TITLE_MAX);
  if (!titulo) {
    return {
      ok: false,
      erro:
        origem === "gui"
          ? "Informe um título para o relato antes de enviar."
          : "Informe um título para o relato: /golive report <título> | <descrição>",
    };
  }
  const descricao = descricaoRaw.trim().slice(0, DESCRIPTION_MAX);
  if (!descricao) {
    return {
      ok: false,
      erro:
        origem === "gui"
          ? "Informe uma descrição do problema antes de enviar."
          : "Informe uma descrição do problema: /golive report <título> | <descrição>",
    };
  }
  return { ok: true, titulo, descricao };
}

export function l1Padroes(texto: string): string {
  return texto
    .replace(/(PrivateKey|PresharedKey)\s*=\s*[^\r\n]+/gi, "$1 = [REDACTED]")
    .replace(/(Key is not the correct length or format:\s*')[^']*(')/gi, "$1[REDACTED]$2")
    .replace(/"?(password|token|authorization|accesstoken|refreshtoken|captchatoken|sessionid|uid|cookie)"?\s*[:=]\s*"(?:\\.|[^"\r\n])*"/gi, "$1=\"[REDACTED]\"")
    .replace(/"?(password|token|authorization|accesstoken|refreshtoken|captchatoken|sessionid|uid|cookie)"?\s*[:=]\s*[^\s\r\n,}\]]+/gi, "$1=[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/([A-Za-z]:\\Users\\)[^\\\r\n]+/g, "$1<usuario>")
    .replace(/(\/(?:var\/home|home|run\/media)\/)[^/\r\n]+/g, "$1<usuario>");
}

export function l2Segredos(texto: string, segredos: readonly string[]): string {
  let out = texto;
  const ordenados = [...new Set(segredos.map((s) => s.trim()).filter((s) => s.length >= 3))]
    .sort((a, b) => b.length - a.length);
  for (const s of ordenados) {
    out = out.split(s).join("[REDACTED]");
  }
  return out;
}

export function redigir(texto: string, segredos: readonly string[]): string {
  return l2Segredos(l1Padroes(texto), segredos);
}

export function segredosRemanescentes(texto: string, segredos: readonly string[]): string[] {
  // Remove marcadores de redacao antes da checagem para que segredos curtos como "RED"
  // ou "ACT" nao disparem falso positivo contra "[REDACTED]".
  const semMarcadores = texto.split("[REDACTED]").join("");
  return segredos
    .map((s) => s.trim())
    .filter((s) => s.length >= 3 && semMarcadores.includes(s));
}

export function cortarCauda(texto: string, maxChars = LOG_MAX_BYTES): string {
  if (texto.length <= maxChars) return texto;
  let start = texto.length - maxChars;
  // Evita cortar no meio de um par substituto UTF-16 (low surrogate isolado)
  const code = texto.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff && start + 1 < texto.length) {
    start += 1;
  }
  return texto.slice(start);
}

export function assinaturaDoRelato(titulo: string, descricao: string): string {
  const input = `${titulo.trim().toLowerCase()}\n${descricao.trim().toLowerCase()}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function decidirEnvio(
  ultimoEnvio: BugReportState | null,
  assinatura: string,
  agoraSegundos: number,
): BugReportDecision {
  if (
    ultimoEnvio &&
    ultimoEnvio.assinatura === assinatura &&
    agoraSegundos >= ultimoEnvio.enviado_em &&
    agoraSegundos - ultimoEnvio.enviado_em < DEDUP_WINDOW_SECONDS
  ) {
    return { acao: "dedup", issue_url: ultimoEnvio.issue_url };
  }
  return { acao: "enviar" };
}
