/**
 * Selecao deterministica de qual cliente Discord abrir com o tunel.
 *
 * Evita abrir multiplos clientes simultaneamente quando o usuario tem mais de um
 * instalado (por exemplo, Discord oficial + RustCord + Discord Phoenix).
 */

export const CLIENT_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  Discord: "Discord",
  DiscordPTB: "Discord PTB",
  DiscordCanary: "Discord Canary",
  Vesktop: "Vesktop",
  Equibop: "Equibop",
  Legcord: "Legcord",
  Serein: "Serein",
  RustCord: "RustCord",
  DiscordPhoenix: "Discord Phoenix",
  Sunbird: "Sunbird",
};

export function clientDisplayLabel(flavour: string): string {
  return CLIENT_DISPLAY_LABELS[flavour] ?? flavour;
}

export function normalizePreferredDiscordClient(
  value: unknown,
  allowedFlavours: readonly string[],
): string {
  if (typeof value !== "string") return "auto";
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "auto") return "auto";
  const match = allowedFlavours.find((f) => f.toLowerCase() === trimmed.toLowerCase());
  return match ?? "auto";
}

export function selectLaunchInstalls<T extends { flavour: string }>(
  installs: readonly T[],
  preferredClient: string,
  runningFlavours: readonly string[] = [],
): T[] {
  if (installs.length === 0) return [];
  if (preferredClient && preferredClient !== "auto") {
    const preferred = installs.find(
      (item) => item.flavour.toLowerCase() === preferredClient.toLowerCase(),
    );
    if (preferred) return [preferred];
  }
  if (runningFlavours.length > 0) {
    const runningSet = new Set(runningFlavours.map((f) => f.toLowerCase()));
    const runningInstall = installs.find((item) => runningSet.has(item.flavour.toLowerCase()));
    if (runningInstall) return [runningInstall];
  }
  return [installs[0]];
}
