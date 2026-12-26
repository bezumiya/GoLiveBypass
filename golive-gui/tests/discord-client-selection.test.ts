import { describe, expect, it } from "vitest";
import {
  clientDisplayLabel,
  normalizePreferredDiscordClient,
  selectLaunchInstalls,
} from "../electron/discord-client-selection";

const ALL_INSTALLED = [
  { flavour: "Discord", exePath: "C:\\Discord\\Discord.exe" },
  { flavour: "RustCord", exePath: "C:\\RustCord\\rustcord.exe" },
  { flavour: "DiscordPhoenix", exePath: "C:\\DiscordPhoenix\\discord-phoenix.exe" },
  { flavour: "Sunbird", exePath: "C:\\Users\\a\\AppData\\Local\\Sunbird\\sunbird.exe" },
];

describe("discord-client-selection", () => {
  it("nunca abre multiplos clientes simultaneamente quando ha mais de um instalado", () => {
    const chosen = selectLaunchInstalls(ALL_INSTALLED, "auto");
    expect(chosen).toHaveLength(1);
    expect(chosen[0].flavour).toBe("Discord");
  });

  it("abre apenas o cliente escolhido nas opcoes (ex.: RustCord, DiscordPhoenix ou Sunbird)", () => {
    expect(selectLaunchInstalls(ALL_INSTALLED, "RustCord")).toEqual([ALL_INSTALLED[1]]);
    expect(selectLaunchInstalls(ALL_INSTALLED, "DiscordPhoenix")).toEqual([ALL_INSTALLED[2]]);
    expect(selectLaunchInstalls(ALL_INSTALLED, "Sunbird")).toEqual([ALL_INSTALLED[3]]);
  });

  it("em modo auto prioriza o cliente que ja estava aberto antes da ativacao", () => {
    const chosen = selectLaunchInstalls(ALL_INSTALLED, "auto", ["RustCord"]);
    expect(chosen).toEqual([ALL_INSTALLED[1]]);
  });

  it("faz fallback seguro para o primeiro disponivel quando o preferido nao esta instalado", () => {
    const chosen = selectLaunchInstalls(ALL_INSTALLED, "Serein");
    expect(chosen).toEqual([ALL_INSTALLED[0]]);
  });

  it("normaliza valores invalidos de preferencia para auto", () => {
    const allowed = ["Discord", "RustCord", "DiscordPhoenix", "Sunbird"];
    expect(normalizePreferredDiscordClient(undefined, allowed)).toBe("auto");
    expect(normalizePreferredDiscordClient("rustcord", allowed)).toBe("RustCord");
    expect(normalizePreferredDiscordClient("sunbird", allowed)).toBe("Sunbird");
    expect(normalizePreferredDiscordClient("desconhecido", allowed)).toBe("auto");
    expect(clientDisplayLabel("DiscordPhoenix")).toBe("Discord Phoenix");
    expect(clientDisplayLabel("Sunbird")).toBe("Sunbird");
  });
});
