import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pluginRoot = path.resolve(process.cwd(), "../goLiveBypass");
const read = (file: string) => fs.readFileSync(path.join(pluginRoot, file), "utf8");

describe("fronteira do transporte do plugin", () => {
  it("não leva o transporte legado para o native facade", () => {
    const native = read("native.ts");
    expect(native).not.toMatch(/session\.defaultSession|setProxy|createServer|NativeSettings|TOR_PORTS|pac_script|socks5:\/\//);
    expect(native).toContain("PluginVpnController");
    expect(native).toContain("getVpnStatus");
    expect(native).toContain("before-quit");
  });

  it("não expõe settings nem chamadas de proxy/PAC no renderer", () => {
    const index = read("index.tsx");
    expect(index).not.toMatch(/sessionRouting|excludedCountries|retryWithProxy|sessionOpened|sessionClosed|getActiveProxy|setProxy|pac_script|socks5:\/\//);
    expect(index).toContain("vpnMode");
    expect(index).toContain("Native.enable");
    expect(index).toContain("Native.restoreNetwork");
  });

  it("leva ao toast de sucesso o aviso do logout da Proton", () => {
    const index = read("index.tsx");
    expect(index).toContain('if (successMessage) showToast(result.warning ? `${successMessage} ${result.warning}` : successMessage, "success");');
    // O botão Sair devolve ao call o resultado do logout, com o aviso.
    const start = index.indexOf("const result = await Native.logoutProton();");
    const end = index.indexOf('}, "Sessão Proton removida.")');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(index.slice(start, end).trimEnd().endsWith("return result;")).toBe(true);
    const native = read("native.ts");
    const logoutStart = native.indexOf("export async function logoutProton");
    const logoutEnd = native.indexOf("export", logoutStart + 1);
    expect(logoutStart).toBeGreaterThan(-1);
    expect(logoutEnd).toBeGreaterThan(logoutStart);
    const logout = native.slice(logoutStart, logoutEnd);
    expect(logout).toContain("const result = await controller.logoutProton();");
    expect(logout).toContain("return result;");
  });

  it("mantém a classificação da sessão e não devolve erro bruto pelo IPC", () => {
    const native = read("native.ts");
    const check = native.slice(native.indexOf("export function checkProtonSession"), native.indexOf("export function getProtonPlan"));
    expect(check).toContain('code: "UNKNOWN"');
    expect(check).toContain("Não foi possível verificar a sessão Proton.");
    expect(check).not.toContain("safeDiagnosticDetail(error, 500)");
  });
});
