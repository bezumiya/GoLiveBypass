import type { ScriptResult } from "./linux-helper";

const RETRY_AFTER_REFUSAL_MS = 30 * 60_000;

/**
 * Consultas da GUI ao tunel no Linux, sempre sem pedir senha. O script le o tunel com `sudo -n`, que
 * nunca abre janela, mas cada recusa vira um erro no journal: com o bypass ativo eram cerca de 800
 * por hora (#532). Depois de uma recusa as consultas seguem sem tentar o sudo por meia hora, ou ate
 * uma operacao com senha terminar bem.
 */
export function createLinuxReadAccess(runScript: (args: string[]) => Promise<ScriptResult>) {
  let pausedUntil = 0;
  let passwordOperations = 0;
  return {
    async read(mode: "--status" | "--probe"): Promise<ScriptResult> {
      const startedAt = passwordOperations;
      const paused = Date.now() < pausedUntil;
      const args = [mode, "--json", "--non-interactive"];
      const result = await runScript(paused ? [...args, "--no-sudo"] : args);
      // Uma consulta que comecou antes da senha nao desfaz a autorizacao que veio depois.
      if (!paused && startedAt === passwordOperations && result.stdout.includes('"permissionDenied":true')) {
        pausedUntil = Date.now() + RETRY_AFTER_REFUSAL_MS;
      }
      return result;
    },
    retryAfterPassword(): void {
      passwordOperations += 1;
      pausedUntil = 0;
    },
  };
}
