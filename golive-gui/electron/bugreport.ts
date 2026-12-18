// Cliente do report de bugs: coleta logs (GUI + standalone injetado no Discord),
// redige em camadas e envia para https://bugs.golivebypass.dev/bugs/v1/reports.
//
// Garantias de privacidade (testadas em tests/redact.test.ts):
//   L1 - padroes regex: credenciais em URL, headers de auth, tokens Discord, query do gateway
//   L2 - ocorrencias literais das credenciais Proton salvas pelo usuario
//   L3 - varredura final: segredo sobrevivente = NADA sai da maquina

import { app } from "electron";
import fs from "fs";
import path from "path";
import * as logger from "./logger";
import { descreverQuicDoDiscord } from "./discord-args";
import { metaFragmentos } from "./fragmentos-ip";
import { caminhoLogWireSock, ipv6NoPerfil, metaDoLogWireSock } from "./wiresock-log";
import * as logsDir from "./logsDir";
import { guiEnvironmentSnapshot } from "./env-snapshot";
import { montarResumo } from "./relato-resumo";
import type { WgTunnelStats } from "./wgstats";
import { safeIssueNumber, safeIssueUrl } from "./issue-url";
import {
  cortarDoFim,
  redigir,
  segredosRemanescentes,
  type SegredosConhecidos,
} from "./redact";

const BUG_API_URL = "https://bugs.golivebypass.dev/bugs/v1/reports";
const BUG_BLOCK_STATUS_URL = "https://bugs.golivebypass.dev/bugs/v1/block-status";
// Token compartilhado da API de bugs. Extraivel por design (app distribuido);
// o escopo dele e so criar issue num repo publico, com rate limit por IP.
const BUG_API_TOKEN = "c3d0bff691ecc3ddc6f6ca10037b9ac967c62547e681d3749204e50800504511";

const LOG_TAIL_BYTES = 96 * 1024; // cauda do gui.log / golivebypass.log
// Teto total do bloco de log montado — abaixo dos 256KB que o servidor aceita
// (a API corta em 256KB, mas o JSON com escaping cresce; 240KB deixa folga).
const LOG_TOTAL_MAX = 240 * 1024;
// O que de fato chega na issue: o GitHub recusa body > 64KB e a API corta o log no
// meio (cabeca + cauda) para caber. Com a sessao da GUI no comeco e os logs legados
// no fim, o corte levava justamente as linhas mais recentes da GUI (a falha) e deixava
// o runtime legado ocupando metade do relato (#379/#399). O log ja sai do app dentro
// desse orcamento, com prioridade para o fim da sessao atual.
const LOG_ISSUE_MAX = 52 * 1024;
const LOG_GUI_ANTERIOR_MAX = 8 * 1024; // gui.log de antes do ring buffer
const LOG_RESUMO_FONTE_BYTES = 512 * 1024; // quanto do gui.log o resumo le (o arquivo vai ate 2MB)
const LOG_LEGADO_ARQUIVO_MAX = 4 * 1024; // cauda de cada log do runtime legado
const LOG_LEGADO_TOTAL_MAX = 8 * 1024;
// A GUI so roda WireGuard: um log do runtime legado so interessa se algo ainda escreve nele (estado
// misto, como no #277). Parado ha mais que isto, ele e historico e ja desviou a triagem (#379).
const LOG_LEGADO_RECENTE_MS = 24 * 60 * 60 * 1000;
const DESC_MAX = 8 * 1024;
const TITLE_MAX = 200;

export interface ReportPayload {
  title: string;
  description?: string;
  includeLogs: boolean;
}

export interface ReportResult {
  ok: boolean;
  issueUrl?: string;
  issueNumber?: number;
  error?: string;
  // Bloqueio por rate limit: o usuario mandou reports em excesso e o servidor
  // o bloqueou por `retryAfter` segundos.
  blocked?: boolean;
  retryAfter?: number;
}

function settingsDir(raizHome: string): string {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(raizHome, "AppData", "Local");
    return path.join(localAppData, "GoLiveBypass");
  }
  const base = process.env.XDG_DATA_HOME || path.join(raizHome, ".local", "share");
  return path.join(base, "GoLiveBypass");
}

function lerArquivoSeguro(file: string, maxBytes = LOG_TAIL_BYTES): string {
  try {
    if (!fs.existsSync(file)) return "";
    const buf = fs.readFileSync(file);
    const pedaco = buf.length > maxBytes ? buf.subarray(buf.length - maxBytes) : buf;
    let texto = pedaco.toString("utf8");
    if (pedaco.length < buf.length) texto = texto.slice(texto.indexOf("\n") + 1); // linha partida fora
    return texto;
    } catch {
    return "";
  }
}

// A conta Proton vive no settings.json da pasta compartilhada. Os dados sao usados APENAS para
// a varredura local; nunca entram no payload.
export function coletarSegredos(dadosRaiz: string): SegredosConhecidos {
  const dir = settingsDir(dadosRaiz);
  const segredos: string[] = [dadosRaiz];
  const candidatos = [
    path.join(dir, "settings.json"),
  ];
  for (const file of candidatos) {
    try {
      if (!fs.existsSync(file)) continue;
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (typeof data.protonUsername === "string" && data.protonUsername.trim()) {
        segredos.push(data.protonUsername.trim());
      }
    } catch {
      // arquivo corrompido/asar: segue pro proximo candidato
    }
  }
  return [...new Set(segredos.filter((s) => s.length >= 3))];
}

function installsDaSessao(dir: string): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, "session.json"), "utf8"));
    return Array.isArray(raw?.installs) ? raw.installs.filter((x: unknown) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// Monta o bloco de log completo (ring buffer da GUI + caudas de arquivo), ja redigido.
export function montarLog(
  dadosRaiz: string,
  segredos: SegredosConhecidos,
  tokenApi: string,
): string {
  const recente = logger.getRecent();

  // O gui.log complementa o ring buffer: o ring guarda as 1000 linhas mais
  // recentes; a cauda do arquivo so interessa pelo que VEIO ANTES disso.
  // Sem a dedup, o report repetia a sessao inteira duas vezes.
  const anteriores: string[] = [];
  let complementoGui = "";
  const caminhoGuiLog = path.join(logsDir.logsDir(dadosRaiz, process.platform), "gui.log");
  const guiLog = lerArquivoSeguro(caminhoGuiLog);
  if (guiLog) {
    // Uma linha repetida vem com "(xN...)", que nao existe no arquivo; sem tirar o
    // sufixo o indexOf dava -1 e o report repetia o arquivo inteiro.
    const primeiraDoRing = recente.split("\n").find((l) => l.trim() !== "");
    const inicioDoRing = primeiraDoRing ? guiLog.indexOf(logger.semRepeticao(primeiraDoRing)) : -1;
    const complemento = inicioDoRing >= 0 ? guiLog.slice(0, inicioDoRing) : guiLog;
    complementoGui = complemento;
    if (complemento.trim()) {
      anteriores.push("=== gui.log (antes do ring buffer) ===");
      anteriores.push(cortarDoFim(complemento.trimEnd(), LOG_GUI_ANTERIOR_MAX));
    }
  }

  // Log do bypass legado — 1o o que o standalone realmente escreve no INSTALL_DIR
  // (<settingsDir>/golivebypass.log), depois o espelho estavel logs/bypass.log
  // e o app.asar injetado (fallbacks). So a cauda de cada um, e com teto total:
  // na arquitetura WireGuard isso e historico, nao a sessao que falhou.
  const legado: string[] = [];
  let legadoBytes = 0;
  const addLegado = (titulo: string, arquivo: string) => {
    if (legadoBytes >= LOG_LEGADO_TOTAL_MAX) return;
    const idadeMs = idadeDoArquivoMs(arquivo);
    if (idadeMs === null || idadeMs > LOG_LEGADO_RECENTE_MS) return;
    const cota = Math.min(LOG_LEGADO_ARQUIVO_MAX, LOG_LEGADO_TOTAL_MAX - legadoBytes);
    const conteudo = lerArquivoSeguro(arquivo, cota);
    if (!conteudo) return;
    legado.push(`${titulo} (escrito ha ${Math.max(1, Math.round(idadeMs / 60_000))} min)`, conteudo.trimEnd());
    legadoBytes += Buffer.byteLength(conteudo, "utf8");
  };
  const plataforma = process.platform;
  addLegado("=== golivebypass.log (INSTALL_DIR) ===", path.join(settingsDir(dadosRaiz), "golivebypass.log"));
  for (const p of logsDir.logsBypassDisponiveis(dadosRaiz, plataforma)) {
    addLegado(`=== bypass.log (${path.basename(p)}) ===`, p);
  }
  for (const resources of installsDaSessao(settingsDir(dadosRaiz))) {
    const alvo = fs.existsSync(path.join(resources, "app.asar"))
      ? path.join(resources, "app.asar", "golivebypass.log")
      : path.join(resources, "golivebypass.log");
    addLegado(`=== golivebypass.log (${path.basename(path.dirname(resources))}) ===`, alvo);
  }

  // O resumo abre o relato e nunca e cortado. Ele le uma cauda bem maior do gui.log que a do corpo
  // (que o ruido pode ter empurrado), nao so o trecho que cabe no orcamento; sem arquivo, o ring.
  const fonteResumo = lerArquivoSeguro(caminhoGuiLog, LOG_RESUMO_FONTE_BYTES) || `${complementoGui}\n${recente}`;
  const resumo = montarResumo(fonteResumo, logger.stamp());

  // O ring fica com o que sobra do orcamento, guardando as linhas mais recentes.
  const titulo = "=== sessao GUI (ring buffer) ===";
  const resto = [resumo, ...anteriores, ...legado].join("\n");
  const cotaRing = Math.max(8 * 1024, LOG_ISSUE_MAX - Buffer.byteLength(resto, "utf8") - titulo.length - 2);
  const partes = [resumo, titulo, cortarDoFim(recente, cotaRing), ...anteriores, ...legado];
  return redigir(partes.join("\n"), segredos, tokenApi);
}

function idadeDoArquivoMs(arquivo: string): number | null {
  try {
    return Math.max(0, Date.now() - fs.statSync(arquivo).mtimeMs);
  } catch {
    return null;
  }
}

// O perfil WireSock ativo, lido so para saber se o tunel tem endereco IPv6. O conteudo (que tem a
// chave privada) nunca sai desta funcao: quem chama recebe apenas "sim"/"nao"/"indisponivel".
function lerPerfilWireSock(): string | null {
  try {
    return fs.readFileSync(path.join(settingsDir(app.getPath("home")), "wiresock-discord.conf"), "utf8");
  } catch {
    return null;
  }
}

// Preferencias da GUI (settings.json). Usado so para campos fixos do relatorio; nada do conteudo
// (que pode ter a conta Proton) e copiado.
function lerSettingsDoApp(): Record<string, unknown> {
  try {
    const dados = JSON.parse(fs.readFileSync(path.join(settingsDir(app.getPath("home")), "settings.json"), "utf8"));
    return dados && typeof dados === "object" && !Array.isArray(dados) ? dados : {};
  } catch {
    return {};
  }
}

// Snapshot do tunel WireGuard pelo `wg` NO MOMENTO do report: handshake velho (>180s) com bypass
// ativo = tunel morto ou endpoint inalcancavel; trafego parado indica saturacao ou queda. O
// endpoint NUNCA sai daqui (seria a saida escolhida da pessoa), so numeros. No Windows o tunel e
// o WireSock direto, sem `wg.exe`: esses campos saiam sempre "indisponivel" com
// `wg_erro=spawn wg ENOENT` (ou uma mensagem do Linux), o que confundia a triagem; ficam de fora.
/**
 * Snapshot do tunel WireGuard para o relato. So no Linux e com o bypass ativo: no Windows nao ha `wg.exe` e no macOS
 * nao ha o tunel, entao a leitura so falharia (ver metaWg). Usado pelas duas montagens do relato em main.ts.
 */
export async function wgParaRelato(
  ativo: boolean,
  ler: () => Promise<WgTunnelStats> | WgTunnelStats,
  plataforma: NodeJS.Platform = process.platform,
): Promise<WgTunnelStats | undefined> {
  if (!ativo || plataforma === "win32" || plataforma === "darwin") return undefined;
  return await ler();
}

export function metaWg(wgTunel?: WgTunnelStats, plataforma: NodeJS.Platform = process.platform): Record<string, string> {
  if (plataforma === "win32") return {};
  return {
    wg_handshake_ha_s: wgTunel?.ok ? String(wgTunel.handshakeAgoS ?? "nunca") : "indisponivel",
    wg_rx_kb: wgTunel?.ok && wgTunel.rxBytes !== null ? String(Math.round(wgTunel.rxBytes / 1024)) : "indisponivel",
    wg_tx_kb: wgTunel?.ok && wgTunel.txBytes !== null ? String(Math.round(wgTunel.txBytes / 1024)) : "indisponivel",
    wg_erro: !wgTunel?.ok ? (wgTunel?.error ?? "?") : "",
  };
}

// Metadados tecnicos: diagnostico sem identificar a pessoa nem expor a saida escolhida.
export function montarMeta(
  statusBypass: string,
  wgTunel?: WgTunnelStats,
  wiresock?: { version: string; upgrade: string } | null,
): Record<string, string> {
  return {
    versao: app.getVersion(),
    plataforma: `${process.platform}-${process.arch}`,
    electron: process.versions.electron ?? "?",
    node: process.versions.node ?? "?",
    locale: app.getLocale() || "?",
    modoRoteamento: "wireguard",
    routeModeDisco: "wireguard",
    // Recuperacao e critica e nao possui mais opt-out. Mantemos a chave para
    // distinguir reports de builds anteriores sem induzir leitura de settings.
    autoRevive: "obrigatorio",
    bypass: statusBypass.toLowerCase(),
    ...metaWg(wgTunel),
    // No Windows o tunel e o WireSock direto: os dados vem do log do proprio wiresock-client
    // (tunel vivo, handshake respondido, perda e atraso de keepalive). Servidor lento mas
    // respondendo parece saudavel aqui (ver wiresock-log.ts).
    ...metaDoLogWireSock(caminhoLogWireSock(), process.platform === "win32"),
    ...(process.platform === "win32" ? { wiresock_perfil_ipv6: ipv6NoPerfil(lerPerfilWireSock()) } : {}),
    // Em que condicao o Discord foi aberto: "desativado_experimental" = com --disable-quic.
    ...(process.platform === "win32" ? { discord_quic: descreverQuicDoDiscord(lerSettingsDoApp()) } : {}),
    // A rota estava fragmentando pacotes na hora do problema? Contadores de remontagem IP do
    // Windows lidos pelo vigia do tunel (ver fragmentos-ip.ts): so numeros, sem veredito.
    ...metaFragmentos(Date.now(), process.platform === "win32"),
    uptime_s: String(Math.round(process.uptime())),
    installs: String(installsDaSessao(settingsDir(app.getPath("home"))).length),
    // Diagnostico da deteccao do Discord — sem caminhos completos do usuario.
    localappdata_presente: process.env.LOCALAPPDATA ? "sim" : "nao",
    // SO/build, fuso, pasta do Windows Installer e o WireSock que a ativacao usou (inclusive se a
    // troca do SDK falhou e ficou na versao anterior). Ver env-snapshot.ts.
    ...guiEnvironmentSnapshot({ wiresock }),
  };
}

export async function submitBugReport(
  payload: ReportPayload,
  ctx: {
    statusBypass: string;
    installsFlavours?: string;
    graphics?: string;
    wgTunel?: WgTunnelStats;
    wiresock?: { version: string; upgrade: string } | null;
  },
): Promise<ReportResult> {
  const title = payload.title.trim().slice(0, TITLE_MAX);
  if (!title) return { ok: false, error: "Informe um resumo do problema." };

  const home = app.getPath("home");
  // Titulo e descricao tambem passam pela redacao, mesmo sem anexar logs.
  // Caso contrario uma conta Proton que nao parece e-mail poderia vazar pelo texto livre.
  const segredos = coletarSegredos(home);
  const description = (payload.description ?? "").slice(0, DESC_MAX);

  const corpo: { title: string; description: string; log?: string; meta: Record<string, string> } = {
    title: redigir(title, segredos, BUG_API_TOKEN),
    description: redigir(description, segredos, BUG_API_TOKEN),
    meta: {
      ...montarMeta(ctx.statusBypass, ctx.wgTunel, ctx.wiresock),
      // Flavours vistos na varredura (discord,vesktop,...) — mostra na hora se
      // um cliente paralelo foi achado ou se o report e de "nao achei o Vesktop".
      ...(ctx.installsFlavours ? { installs_flavours: ctx.installsFlavours } : {}),
      ...(ctx.graphics ? { graphics: ctx.graphics } : {}),
    },
  };
  if (payload.includeLogs) corpo.log = cortarDoFim(montarLog(home, segredos, BUG_API_TOKEN), LOG_TOTAL_MAX);

  // L3 — ultima barreira: se algum segredo conhecido sobreviveu, nada sai daqui.
  if (payload.includeLogs) {
    const textoCompleto = JSON.stringify(corpo);
    const remanescentes = segredosRemanescentes(textoCompleto, segredos, BUG_API_TOKEN);
    if (remanescentes.length > 0) {
      logger.error("report", "envio bloqueado: segredo remanescente no payload");
      return {
        ok: false,
        error: "Envio bloqueado por seguranca: um dado sensível apareceu nos logs. O report NAO foi enviado.",
      };
    }
  }

  try {
    // Antes de montar/enviar o report, consulta se este IP esta bloqueado por
    // spam. Se estiver, nem tenta — devolve o bloqueio com o tempo restante
    // para a UI mostrar a mensagem.
    const blockStatus = await consultarBlockStatus();
    if (blockStatus.blocked) {
      logger.warn("report", "bloqueado por rate limit antes do envio", { retry_after: blockStatus.retryAfter });
      return {
        ok: false,
        blocked: true,
        retryAfter: blockStatus.retryAfter,
        error: `Voce esta bloqueado por enviar reports em excesso. Tente de novo em ${blockStatus.retryAfter}s.`,
      };
    }

    const res = await fetch(BUG_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${BUG_API_TOKEN}`,
      },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(15_000),
    });

    if (res.status === 201) {
      const data = (await res.json()) as { issue_url?: unknown; issue_number?: unknown };
      const issueUrl = safeIssueUrl(data.issue_url);
      const issueNumber = safeIssueNumber(data.issue_number);
      logger.info("report", "enviado", { issue: issueNumber });
      // O relato foi criado; só o link fica de fora se a API devolver algo que não seja uma issue do GitHub.
      if (data.issue_url !== undefined && !issueUrl) logger.warn("report", "link da issue recusado: não é uma issue do GitHub");
      return { ok: true, issueUrl, issueNumber };
    }
    if (res.status === 429) {
      // Bloqueado no meio do envio: o servidor devolve o tempo no header Retry-After.
      const retryAfter = Number(res.headers.get("Retry-After") ?? 60);
      logger.warn("report", "bloqueado por rate limit no envio", { retry_after: retryAfter });
      return {
        ok: false,
        blocked: true,
        retryAfter,
        error: `Voce esta bloqueado por enviar reports em excesso. Tente de novo em ${retryAfter}s.`,
      };
    }
    if (res.status === 401) return { ok: false, error: "Autenticacao recusada pelo servidor." };
    if (res.status === 413) return { ok: false, error: "Report grande demais. Tente anexar menos logs." };

    logger.error("report", "servidor recusou", { status: res.status });
    return { ok: false, error: `O servidor recusou o report (HTTP ${res.status}).` };
  } catch (err) {
    const e = err as Error & { name?: string };
    logger.warn("report", "falha de rede no envio", { erro: e.message });
    const offline = e.name === "TimeoutError" || e.name === "AbortError";
    return {
      ok: false,
      error: offline
        ? "Sem resposta do servidor (rede/timeout). Verifique sua conexao."
        : "Nao consegui enviar o report. Verifique sua conexao.",
    };
  }
}

// Consulta GET /v1/block-status. Se a consulta falhar (offline, 5xx), trata como
// nao bloqueado — o POST seguinte dara o veredito real (e o 429 cobre o caso).
async function consultarBlockStatus(): Promise<{ blocked: boolean; retryAfter: number }> {
  try {
    const res = await fetch(BUG_BLOCK_STATUS_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${BUG_API_TOKEN}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.status !== 200) return { blocked: false, retryAfter: 0 };
    const data = (await res.json()) as { blocked?: boolean; retry_after?: number };
    return {
      blocked: data.blocked === true,
      retryAfter: Math.max(1, Math.round(data.retry_after ?? 0)),
    };
  } catch {
    return { blocked: false, retryAfter: 0 };
  }
}
