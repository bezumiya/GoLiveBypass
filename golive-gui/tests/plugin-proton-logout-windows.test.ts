import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PluginVpnController } from "../../goLiveBypass/vpn-controller";
import * as linux from "../../goLiveBypass/vpn-linux";
import * as proton from "../../goLiveBypass/vpn-proton";
import * as windows from "../../goLiveBypass/vpn-windows";
import { forcePluginHost } from "./helpers/plugin-host";

/**
 * No Windows, o serviço WireSock do plugin lê uma cópia do perfil no ProgramData, e o logout da Proton
 * apaga essa cópia junto com o perfil do plugin. O WireSock é simulado: nada é consultado nem alterado
 * na máquina.
 */
describe("logout da Proton no Windows e a cópia do perfil no ProgramData", () => {
    let restoreHost: () => void;
    let root: string;
    let mode: "proton" | "custom";
    let inspection: windows.WireSockInspection;
    const log = vi.fn();
    const artifacts = ["wireguard.conf", "wiresock-discord.conf", "wireguard-profile-account.json", windows.PUBLISHED_SERVICE_PROFILE_FILE];

    beforeEach(() => {
        restoreHost = forcePluginHost("win32");
        root = fs.mkdtempSync(path.join(os.tmpdir(), "golive-logout-windows-"));
        mode = "proton";
        inspection = { active: false, owned: false, reliable: true, origin: "unknown", services: [], processIds: [], managedServices: [], managedProcessIds: [], reason: null };
        vi.spyOn(windows, "inspectWireSock").mockImplementation(() => inspection);
        for (const name of artifacts) fs.writeFileSync(path.join(root, name), "fixture");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        log.mockReset();
        restoreHost();
        expect(path.basename(root)).toMatch(/^golive-logout-windows-/);
        fs.rmSync(root, { recursive: true, force: true });
    });

    function controller(): PluginVpnController {
        return new PluginVpnController({
            dataDir: root,
            guiDataDir: path.join(root, "gui"),
            readSettings: () => ({ mode, protonUsername: "conta" }),
            isEnabled: () => true,
            log,
            requestRelaunch: vi.fn(),
        });
    }

    const remaining = () => artifacts.filter(name => fs.existsSync(path.join(root, name)));

    it("apaga a cópia do ProgramData, junto com o perfil do plugin e o registro da publicação", async () => {
        const removal = vi.spyOn(windows, "removeServiceProfileCopy").mockResolvedValue("ok");
        await expect(controller().logoutProton()).resolves.toEqual({ success: true });
        expect(removal).toHaveBeenCalledOnce();
        expect(removal).toHaveBeenCalledWith(log);
        // Sem o registro, a próxima ativação publica de novo em vez de retomar a cópia apagada.
        expect(remaining()).toEqual([]);
    });

    it.each([["com o UAC recusado", "declined"], ["com a remoção que falha", "failed"]] as const)("%s, o logout termina e o aviso diz que a cópia não foi apagada", async (_, result) => {
        vi.spyOn(windows, "removeServiceProfileCopy").mockResolvedValue(result);
        const logout = await controller().logoutProton();
        expect(logout).toEqual({ success: true, warning: "A cópia do perfil no ProgramData não foi apagada." });
        expect(remaining()).toEqual([]);
    });

    it("com o .conf personalizado, o logout não pede a remoção da cópia do ProgramData", async () => {
        mode = "custom";
        const removal = vi.spyOn(windows, "removeServiceProfileCopy").mockResolvedValue("ok");
        await expect(controller().logoutProton()).resolves.toEqual({ success: true });
        expect(removal).not.toHaveBeenCalled();
        expect(remaining()).toEqual(artifacts);
    });

    it("com a rede ativa, recusa antes de mexer na sessão ou em qualquer cópia", async () => {
        inspection = { ...inspection, active: true, owned: true, origin: "plugin", services: ["wiresock-client-service"] };
        const session = vi.spyOn(proton, "removeProtonSession");
        const removal = vi.spyOn(windows, "removeServiceProfileCopy").mockResolvedValue("ok");
        await expect(controller().logoutProton()).resolves.toEqual({ success: false, error: "Restaure a rede antes de sair da conta Proton." });
        expect(session).not.toHaveBeenCalled();
        expect(removal).not.toHaveBeenCalled();
        expect(remaining()).toEqual(artifacts);
    });

    it("sem conseguir apagar a sessão, não pede o UAC da cópia", async () => {
        vi.spyOn(proton, "removeProtonSession").mockReturnValue(false);
        const removal = vi.spyOn(windows, "removeServiceProfileCopy").mockResolvedValue("ok");
        const logout = await controller().logoutProton();
        expect(logout.success).toBe(false);
        expect(removal).not.toHaveBeenCalled();
    });
});

describe("logout da Proton no Linux", () => {
    let restoreHost: () => void;
    let root: string;

    beforeEach(() => {
        restoreHost = forcePluginHost("linux");
        root = fs.mkdtempSync(path.join(os.tmpdir(), "golive-logout-linux-"));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        restoreHost();
        expect(path.basename(root)).toMatch(/^golive-logout-linux-/);
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("não procura cópia do perfil do serviço do Windows", async () => {
        vi.spyOn(linux, "inspectLinuxNetworkSync").mockReturnValue({
            active: false, owned: false, reliable: true, namespace: null, interfaceName: null,
            namespaceExists: false, interfaceExists: false, externalConflict: false, reason: null,
        } as ReturnType<typeof linux.inspectLinuxNetworkSync>);
        const removal = vi.spyOn(windows, "removeServiceProfileCopy").mockResolvedValue("ok");
        const controller = new PluginVpnController({
            dataDir: root,
            guiDataDir: path.join(root, "gui"),
            readSettings: () => ({ mode: "proton", protonUsername: "conta" }),
            isEnabled: () => true,
            log: vi.fn(),
            requestRelaunch: vi.fn(),
        });
        await expect(controller.logoutProton()).resolves.toEqual({ success: true });
        expect(removal).not.toHaveBeenCalled();
    });
});
