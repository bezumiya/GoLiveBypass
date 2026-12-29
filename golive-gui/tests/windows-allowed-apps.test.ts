import { describe, expect, it } from "vitest";
import { windowsAllowedAppPaths } from "../electron/windows-allowed-apps";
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

  it("nao polui AllowedApps com entradas do Phoenix quando so ha Discord Electron", () => {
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
