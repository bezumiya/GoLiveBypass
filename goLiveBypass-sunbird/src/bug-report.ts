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

export function l1Padroes(texto: string): string {
  return texto
    .replace(/(PrivateKey|PresharedKey)\s*=\s*[^\r\n]+/gi, "$1 = [REDACTED]")
    .replace(/"?(password|token|authorization|accesstoken|refreshtoken|captchatoken|sessionid)"?\s*[:=]\s*[^\r\n,}\]]+/gi, "$1=[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/([A-Za-z]:\\Users\\)[^\\\r\n]+/g, "$1<usuario>")
    .replace(/(\/home\/)[^/\r\n]+/g, "$1<usuario>");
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
  return texto.slice(texto.length - maxChars);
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
