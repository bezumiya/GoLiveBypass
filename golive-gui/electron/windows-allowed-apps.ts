import path from "path";
import { windowsSquirrelUpdaterPath } from "./windows-discord-discovery";

export interface WindowsAllowedAppInstall {
  flavour: string;
  exePath?: string;
}

// O Phoenix roda a voz e o video num processo filho, o discord_media.exe ("Discord Helper (Media
// Engine)"), com o mesmo nome em todos os canais. Por isso ele entra junto com o executavel de todos
// os canais: sozinho, a voz sairia pelo tunel e o resto do cliente pela conexao normal.
export const PHOENIX_PROCESSES: readonly string[] = [
  "Discord.exe", "DiscordPTB.exe", "DiscordCanary.exe", "DiscordDevelopment.exe", "discord_media.exe",
];
const DISCORD_CHANNELS: readonly string[] = ["Discord", "DiscordPTB", "DiscordCanary"];

function isPhoenixFamilyInstall(install: WindowsAllowedAppInstall): boolean {
  if (install.flavour === "Sunbird" || install.flavour === "DiscordPhoenix") return true;
  return /(?:^|[\\/])(?:sunbird|discord-phoenix(?:-[^\\/]+)?)\.exe$/i.test(install.exePath ?? "");
}

/**
 * Monta a lista de caminhos e nomes de executaveis que entram em `#@ws:AllowedApps` no WireSock.
 *
 * - Usa `path.win32` para manter comportamento identico no Windows e nos testes em Linux.
 * - Nunca emite `"Update.exe"` solto (no WireSock, nome sem barra casa por trecho e pegaria
 *   atualizadores Squirrel de outros programas).
 * - Para Sunbird e Discord Phoenix, garante tambem `"Discord.exe"`, `"discord-phoenix"` (que no
 *   WireSock casa `discord-phoenix.exe` e variantes como `discord-phoenix-canary.exe`) e
 *   `"DiscordPhoenix.exe"`, cobrindo o processo filho mesmo quando so o launcher foi descoberto.
 * - Leva os processos do Phoenix pelo nome, porque a pasta dele pode nao ser achada: o Sunbird abre
 *   Phoenix de qualquer canal e de qualquer pasta. Vale tambem para o Discord comum, porque o Phoenix
 *   oficial se instala dentro da pasta dele.
 */
export function windowsAllowedAppPaths(installs: readonly WindowsAllowedAppInstall[]): string[] {
  const apps = new Set<string>();
  for (const install of installs) {
    if (!install.exePath) continue;
    const resolved = path.win32.resolve(install.exePath);
    apps.add(resolved);
    // WireSock interpreta caminho de diretorio como todos os executaveis
    // contidos nele. A prova co-localizada valida exatamente esta regra.
    apps.add(path.win32.dirname(resolved));
    apps.add(path.win32.basename(resolved));
    // So o Update.exe desta instalacao: nome sem barra o WireSock casa por trecho do nome
    // do processo, e "Update.exe" solto pegava o Squirrel de outros apps e *Update.exe.
    apps.add(windowsSquirrelUpdaterPath(resolved));
    if (isPhoenixFamilyInstall(install)) {
      apps.add("Discord.exe");
      apps.add("discord-phoenix");
      apps.add("DiscordPhoenix.exe");
    }
    if (isPhoenixFamilyInstall(install) || DISCORD_CHANNELS.includes(install.flavour)) {
      for (const name of PHOENIX_PROCESSES) apps.add(name);
    }
  }
  return [...apps];
}
