import path from "path";
import { describe, expect, it } from "vitest";
import { windowsAllowedAppPaths } from "../electron/windows-allowed-apps";
import { assembleWindowsDiscoverySnapshotFromRaw, failedWindowsDiscoveryRawFor } from "../electron/windows-discord-discovery";
import { findWindowsDiscordInstall } from "../electron/windows-discord-install";
import { formatAllowedApps, sanitizeWireGuardConfig } from "../electron/wiresock";

const SAMPLE_WG_CONF = [
  "[Interface]",
  "PrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
  "Address = 10.2.0.2/32",
  "DNS = 10.2.0.1",
  "",
  "[Peer]",
  "PublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
  "AllowedIPs = 0.0.0.0/0, ::/0",
  "Endpoint = 1.2.3.4:51820",
].join("\n");

describe("windowsAllowedAppPaths", () => {
  it("inclui variantes do Discord Phoenix quando apenas o Sunbird e descoberto", () => {
    const apps = windowsAllowedAppPaths([
      { flavour: "Sunbird", exePath: "C:\\Users\\Alice\\AppData\\Local\\Sunbird\\sunbird.exe" },
    ]);

    expect(apps).toContain("C:\\Users\\Alice\\AppData\\Local\\Sunbird\\sunbird.exe");
    expect(apps).toContain("C:\\Users\\Alice\\AppData\\Local\\Sunbird");
    expect(apps).toContain("sunbird.exe");
    expect(apps).toContain("C:\\Users\\Alice\\AppData\\Local\\Sunbird\\Update.exe");
    expect(apps).toContain("Discord.exe");
    // Nome sem .exe: no WireSock casa discord-phoenix.exe e variantes como discord-phoenix-canary.exe.
    expect(apps).toContain("discord-phoenix");
    expect(apps).toContain("DiscordPhoenix.exe");
    // Nunca emite Update.exe solto, que casaria atualizadores Squirrel de outros programas.
    expect(apps).not.toContain("Update.exe");
  });

  it("cobre executaveis variantes do DiscordPhoenix (canary/ptb) mesmo com outro flavour", () => {
    const apps = windowsAllowedAppPaths([
      { flavour: "DiscordPhoenix", exePath: "C:\\Apps\\Phoenix\\discord-phoenix-canary.exe" },
    ]);

    expect(apps).toContain("C:\\Apps\\Phoenix\\discord-phoenix-canary.exe");
    expect(apps).toContain("C:\\Apps\\Phoenix");
    expect(apps).toContain("discord-phoenix-canary.exe");
    expect(apps).toContain("Discord.exe");
    expect(apps).toContain("discord-phoenix");
    expect(apps).toContain("DiscordPhoenix.exe");
  });

  it("nao leva os nomes do discord-phoenix nem o Update.exe solto quando so ha Discord Electron", () => {
    const apps = windowsAllowedAppPaths([
      { flavour: "Discord", exePath: "C:\\Users\\Alice\\AppData\\Local\\Discord\\app-1.0.9275\\Discord.exe" },
    ]);

    expect(apps).toContain("C:\\Users\\Alice\\AppData\\Local\\Discord\\app-1.0.9275\\Discord.exe");
    expect(apps).toContain("C:\\Users\\Alice\\AppData\\Local\\Discord\\app-1.0.9275");
    expect(apps).toContain("Discord.exe");
    expect(apps).toContain("C:\\Users\\Alice\\AppData\\Local\\Discord\\Update.exe");
    expect(apps).not.toContain("discord-phoenix");
    expect(apps).not.toContain("DiscordPhoenix.exe");
    expect(apps).not.toContain("Update.exe");
  });

  it("ignora instalacoes sem exePath e integra com formatAllowedApps + sanitizeWireGuardConfig", () => {
    const apps = windowsAllowedAppPaths([
      { flavour: "Discord" },
      { flavour: "Sunbird", exePath: "C:\\Users\\Alice\\AppData\\Local\\Sunbird\\sunbird.exe" },
      { flavour: "DiscordPhoenix", exePath: "C:\\Users\\Alice\\AppData\\Local\\DiscordPhoenix\\app\\Discord.exe" },
    ]);
    const formatted = formatAllowedApps(apps);
    const sanitized = sanitizeWireGuardConfig(SAMPLE_WG_CONF, formatted);

    expect(sanitized).not.toMatch(/^\s*DNS\s*=/im);
    expect(sanitized).toMatch(/\[Peer\][\s\S]*#@ws:AllowedApps = .*\bdiscord-phoenix\b/);
    expect(sanitized).toContain("DiscordPhoenix.exe");
    // Dedup case-insensitive de Discord.exe entre Sunbird e DiscordPhoenix.
    const allowedLine = sanitized.split(/\r?\n/).find((line) => line.startsWith("#@ws:AllowedApps = ")) ?? "";
    const discordExeMatches = allowedLine.split(",").map((s) => s.trim().toLowerCase()).filter((s) => s === "discord.exe");
    expect(discordExeMatches).toHaveLength(1);
  });
});

const LOCAL = "C:\\Users\\Alice\\AppData\\Local";
const SUNBIRD = `${LOCAL}\\Sunbird\\sunbird.exe`;
const COMMON = [`${LOCAL}\\Discord\\app-1.0.9275\\Discord.exe`, `${LOCAL}\\Discord\\Update.exe`];

// O Phoenix vem com o motor de voz e video ao lado do executavel, nos quatro canais.
const phoenix = (folder: string, exe = "Discord.exe") => [`${folder}\\${exe}`, `${folder}\\discord_media.exe`];

/** A lista do tunel de um PC: a busca de clientes de verdade, sobre um disco falso. */
function tunnelList(files: string[], running?: string[]): string[] {
  const disk = new Map(files.map((file) => [file.toLowerCase(), file]));
  const key = (target: string) => path.win32.normalize(target).toLowerCase();
  const list = (target: string) => {
    const inside = files.filter((file) => file.toLowerCase().startsWith(`${key(target)}\\`));
    if (inside.length === 0) throw new Error("ENOENT");
    return [...new Set(inside.map((file) => file.slice(target.length + 1).split("\\")[0]))];
  };
  const exists = (target: string) => disk.has(key(target)) || files.some((file) => file.toLowerCase().startsWith(`${key(target)}\\`));
  // Sem processos: a consulta do PowerShell estourou o prazo, como nos logs do #530 e do #537.
  const raw = running
    ? {
      schema: 1 as const,
      process: { status: "ok" as const, truncated: false, rows: running.map((file, i) => ({ name: path.win32.basename(file), pid: i + 1, path: file })) },
      registry: { status: "empty" as const, truncated: false, rows: [] },
    }
    : failedWindowsDiscoveryRawFor(new Error("timeout"));
  const { installs } = assembleWindowsDiscoverySnapshotFromRaw(raw, { LOCALAPPDATA: LOCAL }, {
    collectPowerShell: () => raw,
    exists,
    isFile: (target) => disk.has(key(target)),
    isDirectory: (target) => !disk.has(key(target)) && exists(target),
    isSymbolicLink: () => false,
    realpath: (target) => disk.get(key(target)) ?? target,
    listDirectory: list,
    readShortcut: () => ({ target: "", args: "" }),
    findInstall: findWindowsDiscordInstall,
  }, 0);
  return formatAllowedApps(windowsAllowedAppPaths(installs)).split(", ");
}

/** A leitura mais estreita da regra do WireSock: com barra, o arquivo ou a pasta dele. Sem barra, o nome inteiro. */
function inTunnel(list: string[], exe: string): boolean {
  const target = exe.toLowerCase();
  return list.map((entry) => entry.toLowerCase()).some((entry) => entry.includes("\\")
    ? entry === target || entry === path.win32.dirname(target)
    : entry === path.win32.basename(target));
}

describe("a voz e o video do Phoenix entram no tunel junto com o Discord.exe dele", () => {
  const own = `${LOCAL}\\DiscordPhoenix\\app`;
  const official = `${LOCAL}\\Discord\\phoenix-2.0.101989`;
  const ptb = `${LOCAL}\\DiscordPTB\\phoenix-2.0.101989`;
  const canary = `${LOCAL}\\DiscordCanary\\phoenix-2.0.101989`;
  const chosen = "D:\\Phoenix";
  const processes = ["Discord.exe", "DiscordPTB.exe", "DiscordCanary.exe", "DiscordDevelopment.exe", "discord_media.exe"];

  it.each<[string, string[], string[], string[]?]>([
    ["Sunbird, com tudo fechado", phoenix(own), [SUNBIRD, ...phoenix(own)], []],
    ["Sunbird, com o Phoenix aberto", phoenix(own), [SUNBIRD, ...phoenix(own)], [phoenix(own)[0]]],
    ["Sunbird que ainda vai baixar o Phoenix", phoenix(own), [SUNBIRD], []],
    ["Sunbird e Discord comum", phoenix(own), [SUNBIRD, ...COMMON, ...phoenix(own)], []],
    ["Sunbird com o Phoenix numa pasta escolhida pela pessoa", phoenix(chosen), [SUNBIRD, ...phoenix(chosen)], []],
    ["Sunbird abrindo o Phoenix do PTB", phoenix(ptb, "DiscordPTB.exe"), [SUNBIRD, `${LOCAL}\\DiscordPTB\\DiscordPTB.exe`, ...phoenix(ptb, "DiscordPTB.exe")], []],
    // O Sunbird deixa escolher o canal e instala todos na mesma pasta.
    ["Sunbird com o Phoenix do PTB instalado por ele", phoenix(own, "DiscordPTB.exe"), [SUNBIRD, ...phoenix(own, "DiscordPTB.exe")], []],
    ["Sunbird com o Phoenix do Canary instalado por ele", phoenix(own, "DiscordCanary.exe"), [SUNBIRD, ...phoenix(own, "DiscordCanary.exe")], [phoenix(own, "DiscordCanary.exe")[0]]],
    ["Sunbird com o Phoenix do Development instalado por ele", phoenix(own, "DiscordDevelopment.exe"), [SUNBIRD, ...phoenix(own, "DiscordDevelopment.exe")], []],
    ["Phoenix do instalador proprio, com o Discord comum e sem o PowerShell", phoenix(own), [...COMMON, ...phoenix(own)]],
    ["Discord comum com o Phoenix dentro da pasta dele", phoenix(official), [...COMMON, ...phoenix(official)], []],
    ["PTB com o Phoenix dentro da pasta dele", phoenix(ptb, "DiscordPTB.exe"), [`${LOCAL}\\DiscordPTB\\app-1.0.1162\\DiscordPTB.exe`, ...phoenix(ptb, "DiscordPTB.exe")], []],
    ["Canary com o Phoenix dentro da pasta dele", phoenix(canary, "DiscordCanary.exe"), [`${LOCAL}\\DiscordCanary\\app-1.0.840\\DiscordCanary.exe`, ...phoenix(canary, "DiscordCanary.exe")], []],
    // O discord_media.exe tem o mesmo nome em todos os canais. O principal precisa entrar junto.
    ["Discord comum, com um Phoenix do Canary que o app nao acha", phoenix(chosen, "DiscordCanary.exe"), [...COMMON, ...phoenix(chosen, "DiscordCanary.exe")], []],
    ["PTB comum, com um Phoenix estavel que o app nao acha", phoenix(chosen), [`${LOCAL}\\DiscordPTB\\app-1.0.1162\\DiscordPTB.exe`, ...phoenix(chosen)], []],
    ["nenhum cliente encontrado", phoenix(chosen), phoenix(chosen)],
    ["nenhum cliente encontrado, com o Phoenix do PTB", phoenix(chosen, "DiscordPTB.exe"), phoenix(chosen, "DiscordPTB.exe")],
  ])("%s", (_name, [client, mediaEngine], files, running) => {
    const list = tunnelList(files, running);
    expect(inTunnel(list, client)).toBe(true);
    expect(inTunnel(list, mediaEngine)).toBe(true);
  });

  it("chega ao perfil que o WireSock le, uma vez so", () => {
    const list = formatAllowedApps(windowsAllowedAppPaths([
      { flavour: "Discord", exePath: COMMON[0] },
      { flavour: "Sunbird", exePath: SUNBIRD },
    ]));
    const entries = sanitizeWireGuardConfig(SAMPLE_WG_CONF, list).split("\r\n").at(-1)!.split(", ");
    for (const name of processes) expect(entries.filter((entry) => entry === name)).toEqual([name]);
  });

  it("quem so tem um cliente que nao abre o Phoenix nao ganha as entradas", () => {
    for (const flavour of ["Vesktop", "Equibop", "Legcord", "Serein", "RustCord"]) {
      const list = windowsAllowedAppPaths([{ flavour, exePath: `${LOCAL}\\${flavour}\\${flavour}.exe` }]);
      expect(list.filter((entry) => processes.includes(entry))).toEqual([]);
    }
  });
});
