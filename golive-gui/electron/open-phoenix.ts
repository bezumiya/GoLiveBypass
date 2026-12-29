import { promises as fs } from "fs";
import path from "path";

// O Phoenix oficial usa o mesmo nome do Discord comum (Discord.exe). So a pasta separa os dois:
// Discord\phoenix-<versao>\ ou, pelo instalador proprio, DiscordPhoenix\app\ (#513). O Sunbird e um mod
// do Phoenix, e so entra nele quando quem abre e o sunbird.exe.
export function opensPhoenix(exePath: string): boolean {
  return /\\(?:phoenix-\d[^\\]*|DiscordPhoenix(?:\\app)?|Sunbird)\\[^\\]+\.exe$/i.test(exePath);
}

// O Windows nega abrir para escrita o exe ou a DLL de um processo vivo, e o Node devolve EBUSY. Nada e gravado.
async function isInUse(target: string): Promise<boolean> {
  try {
    await (await fs.open(target, "r+")).close();
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EBUSY";
  }
}

const realDisk = { listDirectory: (target: string): Promise<string[]> => fs.readdir(target), isInUse };

/**
 * Quais clientes (Discord, DiscordPTB, DiscordCanary) estao abertos agora. Quando so o Phoenix esta,
 * vem junto o executavel que o traz de volta. O tasklist so da o nome, e a varredura que da o caminho
 * usa o PowerShell, que estourou o prazo nos logs (#530, #537). Com o Discord comum tambem aberto vale
 * o iniciador, como antes.
 */
export async function findOpenDiscords(
  localAppData: string | undefined,
  flavours: readonly string[],
  disk: typeof realDisk = realDisk,
): Promise<{ flavour: string; phoenix?: string }[]> {
  if (!localAppData) return [];
  const sunbird = path.win32.join(localAppData, "Sunbird");
  // Quando o Sunbird se atualiza com o Phoenix aberto, a DLL em uso vira .old e a nova entra no lugar.
  const sunbirdInUse = await disk.isInUse(path.win32.join(sunbird, "phoenix.dll")) || await disk.isInUse(path.win32.join(sunbird, "phoenix.dll.old"));
  const open: { flavour: string; phoenix?: string }[] = [];
  for (const flavour of flavours) {
    const root = path.win32.join(localAppData, flavour);
    const versions = (await disk.listDirectory(root).catch(() => [])).filter((name) => /^(?:app|phoenix)-\d/i.test(name));
    const folders = [...versions.map((name) => path.win32.join(root, name)), path.win32.join(localAppData, "DiscordPhoenix", "app")];
    const running: string[] = [];
    for (const folder of folders) {
      const exePath = path.win32.join(folder, `${flavour}.exe`);
      if (await disk.isInUse(exePath)) running.push(exePath);
    }
    if (running.length === 0) continue;
    if (!running.every(opensPhoenix)) open.push({ flavour });
    else open.push({ flavour, phoenix: sunbirdInUse ? path.win32.join(sunbird, "sunbird.exe") : running[0] });
  }
  const phoenixOwnCandidates = [
    path.win32.join(localAppData, "DiscordPhoenix", "app", "discord-phoenix.exe"),
    path.win32.join(localAppData, "DiscordPhoenix", "discord-phoenix.exe"),
  ];
  for (const exePath of phoenixOwnCandidates) {
    if (await disk.isInUse(exePath)) {
      open.push({ flavour: "DiscordPhoenix", phoenix: sunbirdInUse ? path.win32.join(sunbird, "sunbird.exe") : exePath });
      break;
    }
  }
  return open;
}
