import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import ts from "typescript";

// A decisao da guarda vive no main.ts com estado de modulo (ativacaoCorrente /
// assinaturaUltimaAtivacao), entao o que se testa aqui e a logica de decisao,
// espelhada, mais o fato de ela existir e estar ligada no activateBypass.
// A guarda existe por causa da #145: duas ativacoes em 7s (boot + clique com
// status velho) injetaram duas vezes e a segunda derrubou o gateway recem-nascido.

function assinaturaAtivacao(proxy: string, modo: string): string {
  return JSON.stringify({ proxy: proxy.trim(), modo });
}

function devePularReativacao(args: {
  assinatura: string;
  assinaturaAnterior: string;
  status: string;
}): boolean {
  return (
    args.assinatura === args.assinaturaAnterior &&
    args.status === "ACTIVE"
  );
}

describe("guarda de ativacao duplicada", () => {
  const base = {
    assinaturaAnterior: assinaturaAtivacao("", "tor"),
    status: "ACTIVE",
  };

  it("pula quando ja ativo com a mesma configuracao", () => {
    expect(
      devePularReativacao({ ...base, assinatura: assinaturaAtivacao("", "tor") }),
    ).toBe(true);
  });

  it("normaliza espacos da proxy na assinatura (o campo da UI vem com espaco a mais)", () => {
    expect(assinaturaAtivacao("  ", "tor")).toBe(assinaturaAtivacao("", "tor"));
    expect(
      devePularReativacao({
        ...base,
        assinaturaAnterior: assinaturaAtivacao("socks5://x:1080", "tor"),
        assinatura: assinaturaAtivacao(" socks5://x:1080 ", "tor"),
      }),
    ).toBe(true);
  });

  it("nao pula quando a proxy mudou (re-injecao legitima)", () => {
    expect(
      devePularReativacao({ ...base, assinatura: assinaturaAtivacao("socks5://x:1080", "tor") }),
    ).toBe(false);
  });

  it("nao pula quando o modo mudou", () => {
    expect(
      devePularReativacao({ ...base, assinatura: assinaturaAtivacao("", "free") }),
    ).toBe(false);
  });

  it("nao pula com status INACTIVE (o activate precisa re-injetar)", () => {
    expect(
      devePularReativacao({ ...base, status: "INACTIVE", assinatura: assinaturaAtivacao("", "tor") }),
    ).toBe(false);
  });

  it("pula sem consultar o estado de injecao legado", () => {
    expect(devePularReativacao({ ...base, assinatura: assinaturaAtivacao("", "tor") })).toBe(true);
  });

  it("o main.ts realmente serializa ativacoes e compara a assinatura antes de injetar", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    expect(src).toContain("if (ativacaoCorrente !== null)");
    expect(src).toContain("assinaturaUltimaAtivacao = assinatura;");
    expect(src).toContain('getStatusAsync({ forceRefresh: true }) === "ACTIVE"');
  });

  it("o boot migra o estado legado para WireGuard", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    expect(src).toContain("sistema WireGuard ativo; configuracao legada removida");
  });

  it("remove dados de proxy e Tor da configuracao compartilhada", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    expect(src).toContain("delete novo.proxy;");
    expect(src).toContain("delete novo.torAddr;");
  });

  it("desativar WireSock serializa a recuperacao e so relanca o Discord apos validacao", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const fnStart = src.indexOf("async function deactivateAll(");
    const fnBody = src.slice(fnStart, fnStart + 2800);
    expect(fnBody).toContain("const hadWireSock = IS_WINDOWS && (await isWireSockActiveAsync());");
    expect(fnBody).toContain('withWireSockLifecycle("desativacao"');
    expect(fnBody).toMatch(/await killDiscord\(\);[\s\S]{0,300}await recoverWireSockNetwork\(\);[\s\S]{0,500}startDiscordAndConfirm\(installs, "desativacao"\)/);
    expect(fnBody).toContain("if (!recovery.ok)");
  });

  it("desativar pelo usuario mantem o Discord aberto no tunel e so derruba o WireSock quando ele fecha", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const fnStart = src.indexOf("async function deactivateAll(");
    const fnBody = src.slice(fnStart, fnStart + 2800);
    expect(fnBody).toMatch(/options\.manterDiscordAberto && \(await discordIsRunningAsync\(\)\)\) \{[\s\S]{0,200}agendarDesativacaoAdiada\(\);[\s\S]{0,20}return;/);
    expect(src).toContain("cancelarDesativacaoAdiada = whenProcessStops(discordProcessStateAsync,");
    expect(src).toMatch(/async function activateBypass\(event: any\) \{\r?\n  pararDesativacaoAdiada\(\);/);
    // O Sair do app limpa na hora: sem a GUI viva, ninguem derrubaria o tunel depois.
    // Chamado direto, sem embrulhar na fila: o deactivateAll ja se serializa e a fila nao e reentrante.
    expect(src).toContain("? deactivateAll()");
    expect(src).not.toContain('withWireSockLifecycle("encerrar-windows"');
    expect(src.split("deactivateAll({ manterDiscordAberto: true })").length - 1).toBe(2);
  });

  it("desativar desliga tambem a rota que voltou enquanto a desativacao esperava na fila", async () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const fn = src.slice(src.indexOf("async function deactivateAll("), src.indexOf("// O status do Windows e sempre lido"));
    const ligados = new Set<string>();
    const ctx: Record<string, any> = {
      IS_WINDOWS: true, isMac: false, windowsRouteStarted: false, windowsRouteState: "inactive", windowsRouteGeneration: 1,
      pararDesativacaoAdiada: () => {}, stopProtonFailoverMonitor: () => {}, clearSessionMarker: () => {},
      pararWgStatsWatchdog: () => { ligados.delete("trafego"); },
      stopWindowsRouteWatchdog: () => { ligados.delete("rota"); },
      agendarDesativacaoAdiada: () => { ligados.add("espera o Discord fechar"); },
      isWireSockActiveAsync: async () => true, discordIsRunningAsync: async () => true, getDiscordInstallsAsync: async () => [],
      withWireSockLifecycle: async (_operacao: string, tarefa: () => Promise<void>) => {
        // A medicao estava na frente da fila e religou a rota de antes.
        Object.assign(ctx, { windowsRouteStarted: true, windowsRouteState: "active" });
        ligados.add("trafego").add("rota");
        await tarefa();
      },
    };
    const js = ts.transpileModule(fn, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
    await new Function("ctx", `with (ctx) { ${js}; return deactivateAll({ manterDiscordAberto: true }); }`)(ctx);
    expect([ctx.windowsRouteStarted, ctx.windowsRouteState]).toEqual([false, "inactive"]);
    expect([...ligados]).toEqual(["espera o Discord fechar"]);
  });

  it("nao relanca o Discord enquanto a restauracao do WireSock ou da rede falhou", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const fnStart = src.indexOf('ipcMain.handle("restore-internet"');
    const fnBody = src.slice(fnStart, src.indexOf('ipcMain.handle("get-platform"', fnStart));
    expect(fnBody).toContain('withWireSockLifecycle("restaurar-internet"');
    expect(fnBody).toContain("const recovery = await recoverWireSockNetwork({ forceNetworkRestore: networkDown });");
    expect(fnBody).toContain("if (hadWireSock && recovery.ok)");
    expect(fnBody).toContain("const hadWireSock = await isWireSockActiveAsync();");
    // Rede sem saida (instalador do WireSock quebrado, por exemplo) e o pedido
    // explicito do botao: a recuperacao do fornecedor roda mesmo sem tunel.
    expect(fnBody).toContain("const networkDown = !(await verifyWindowsNetwork()).ok;");
  });

  it("inicia o túnel antes do cliente e observa a rota em segundo plano", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    // A troca de rota recarrega pelo script; desde o fallback de senha da GUI o
    // spawn sai pelo runner da operacao (nao fixamos o nome de quem chama).
    expect(src).toMatch(/\.run\(\["--refresh-route"\]/);
    expect(src).not.toContain('runScript(["--deactivate"]);\n        await runScript(["--activate"]);');
    expect(src).toContain('withWireSockLifecycle("troca-rota-proton"');
    expect(src).toContain('await killDiscord();');

    const activation = src.slice(src.indexOf("async function executarAtivacao"), src.indexOf("async function deactivateAll"));
    expect(activation).not.toContain("requireFunctionalWindowsRoute");
    expect(activation).not.toContain("prepareDiscordScopeProbes");
    expect(activation.indexOf("await startWireSockService")).toBeLessThan(activation.indexOf('startDiscordAndConfirm(installs, "ativacao")'));
    expect(activation.indexOf('waitForWindowsRouteSettle(windowsGeneration, "ativacao")')).toBeGreaterThan(activation.indexOf("await startWireSockService"));
    expect(activation.indexOf('waitForWindowsRouteSettle(windowsGeneration, "ativacao")')).toBeLessThan(activation.indexOf('startDiscordAndConfirm(installs, "ativacao")'));
    expect(activation.indexOf('startDiscordAndConfirm(installs, "ativacao")')).toBeLessThan(activation.indexOf("startWindowsRouteWatchdog()"));

    const readinessStart = src.indexOf("async function waitForWindowsWgReady");
    const readiness = src.slice(readinessStart, src.indexOf("function linuxStatus", readinessStart));
    expect(readiness).toContain("hasWireSockAdapterTrafficIncrease");
    expect(readiness).toContain('"rota.confirmada.protun"');
    expect(readiness).not.toContain("verifyWindowsNetworkStable");
    expect(readiness).not.toContain("throw new Error(`WireGuard iniciou");
    expect(readiness).toContain('"disconnected" : "unverified"');

    const ui = fs.readFileSync(path.resolve(process.cwd(), "index.html"), "utf8");
    expect(ui).toMatch(/abre o Discord de\s+novo, já dentro do túnel/);
  });

  it("usa uma fila unica para operacoes concorrentes do WireSock", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    expect(src).toContain("let wireSockLifecycleQueue: Promise<void> = Promise.resolve();");
    expect(src).toContain("wireSockLifecycleQueue = run.then(() => undefined, () => undefined);");
  });

  it("descarta provas atrasadas e nao herda ACTIVE depois de reinicio", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    expect(src).toContain("windowsRouteGeneration += 1;");
    expect(src).toContain("assertWindowsRouteGeneration(generation)");
    expect(src).toContain('if (IS_WINDOWS && sessaoAtiva())');
    expect(src).toContain('await activateBypass({});');
    const statusStart = src.indexOf("async function getStatusAsync(options: WindowsDiscoveryReadOptions");
    const status = src.slice(statusStart, src.indexOf("async function linuxStatus", statusStart));
    expect(status).toContain('return "CONNECTING"');
    expect(status).toContain('return "RECOVERY_REQUIRED"');
    expect(status).toContain("windowsRouteStarted && (await isWireSockActiveAsync()) && (await discordIsRunningAsync())");
  });

  it("aguarda a limpeza WireSock terminar antes de concluir o quit", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const beforeQuit = src.slice(src.indexOf('app.on("before-quit"'), src.indexOf('app.on("window-all-closed"'));
    expect(beforeQuit).toMatch(/const restore = IS_LINUX\s*\?\s*(?:withWireSockLifecycle\("encerrar-linux",\s*\(\) =>\s*)?linuxDeactivate\(\(\) => \{\}\)/);
    expect(beforeQuit).toContain(".finally(() => app.quit());");
    expect(beforeQuit).not.toMatch(/restore\.catch\(\(\) => \{\}\);[\s\S]*app\.quit\(\);/);
  });

  it("serializa a geracao Proton antes de persistir e aplicar a rota", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const fnStart = src.indexOf('ipcMain.handle("optimize-proton-route"');
    const fnBody = src.slice(fnStart, src.indexOf('ipcMain.handle("report-bug"', fnStart));
    expect(fnBody).toMatch(/return withWireSockLifecycle\("troca-rota-proton", async \(\) => \{/);
    expect(fnBody.indexOf("return withWireSockLifecycle")).toBeLessThan(fnBody.indexOf("proton.generateOptimalProtonConfig"));
    expect(fnBody).not.toMatch(/withWireSockLifecycle\("troca-rota-proton"[\s\S]*withWireSockLifecycle\("troca-rota-proton"/);
  });

  it("mantém o IPC automático separado da seleção manual", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const automaticStart = src.indexOf('ipcMain.handle("optimize-proton-route"');
    const automaticEnd = src.indexOf('ipcMain.handle("report-bug"', automaticStart);
    const automatic = src.slice(automaticStart, automaticEnd);
    const manualStart = src.indexOf('ipcMain.handle("select-proton-route"');
    const manual = src.slice(manualStart, src.indexOf('ipcMain.handle("report-bug"', manualStart));

    expect(manualStart).toBeGreaterThan(automaticStart);
    expect(automatic).not.toContain("generateManualProtonConfig");
    expect(automatic).not.toContain("-manual-probe");
    expect(manual).toContain("generateManualProtonConfig");
    expect(manual).toContain('withWireSockLifecycle("selecionar-rota-manual"');
    expect(manual).toContain("measurementId");
    expect(manual).toContain("ownerId");
  });

  it("faz backup antes da promoção manual e restaura em falha", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const start = src.indexOf('ipcMain.handle("select-proton-route"');
    const body = src.slice(start, src.indexOf('ipcMain.handle("report-bug"', start));

    expect(body.indexOf("backupProtonConfig")).toBeLessThan(body.indexOf("promoteStagedProtonConfig"));
    expect(body).toContain("restoreProtonConfigBackup");
    expect(body).toContain("removeStagedProtonConfig");
    expect(body).toContain("manualRouteSelectionsInFlight");
  });

  it("mantem o diagnostico centrado no WireGuard", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    expect(src).toContain('updateSharedSettings({ routeMode: "wireguard" });');
    expect(src).toContain("getWireSockConnectionStatus");
  });

  it("no Windows ativa WireSock sem ler, esperar, restaurar ou remover app.asar", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const activation = src.slice(src.indexOf("async function executarAtivacao"), src.indexOf("async function deactivateAll"));
    expect(activation).toContain("await startWireSockService(settingsDir(), undefined, windowsAllowedAppPaths(installs))");
    expect(src).not.toContain("apps.add(path.basename(probeExe));");
    // Única exceção (#379/#399): desligar a cópia legada comprovadamente nossa gravando
    // enabled:false no settings.json dela (tests/legacy-injection.test.ts). O resto da
    // ativação continua sem tocar no asar.
    expect(activation).toContain("neutralizeLegacyInjection(install.resources, diskFs)");
    expect(activation).not.toContain("app.asar");
    expect(activation).not.toContain("assertResourcesWritable");
    expect(activation).not.toContain("isOurInjection");
  });

  it("nao altera a rota enquanto o Discord anterior ainda esta vivo", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const kill = src.slice(src.indexOf("async function killDiscord"), src.indexOf("function startDiscord"));
    expect(src).toContain('logger.error("discord", "encerramento.timeout"');
    expect(kill).toContain("discordDidNotStop()");
    const activation = src.slice(src.indexOf("async function executarAtivacao"), src.indexOf("async function deactivateAll"));
    expect(activation.indexOf("await killDiscord()")).toBeLessThan(
      activation.indexOf("await startWireSockService(settingsDir(), undefined, windowsAllowedAppPaths(installs))"),
    );
  });

  it("trata falha de tasklist como estado desconhecido, nunca como Discord encerrado", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const probe = src.slice(src.indexOf("function discordProcessState"), src.indexOf("function discordDidNotStop"));
    expect(probe).toContain('return probeFailed ? "unknown" : "stopped"');
    expect(probe).toContain("waitForProcessStopped(() => discordProcessStateAsync()");
  });

  it("confirma que o Update.exe do Discord saiu antes de trocar a rota", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const updaterProbe = src.slice(src.indexOf("const DISCORD_UPDATER_PROBE_SCRIPT"), src.indexOf("function killMacProcesses"));
    expect(updaterProbe).toContain("$_ .CommandLine".replace("$_ .", "$_."));
    expect(updaterProbe).toContain('return "unknown"');
    expect(updaterProbe).toContain("waitUntilDiscordUpdaterGone");

    const kill = src.slice(src.indexOf("async function killDiscord"), src.indexOf("function startDiscord"));
    expect(kill).toMatch(/killDiscordUpdater\(\);[\s\S]{0,500}waitUntilDiscordUpdaterGone/);
    expect(kill).toContain("discordUpdaterDidNotStop()");
  });

  it("nao declara recuperacao concluida se o Discord nao voltar depois da rede", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const restart = src.slice(src.indexOf("async function startDiscordAndConfirm"), src.indexOf("function waitForWindowsRouteSettle"));
    expect(restart).toContain("waitUntilDiscordRunning()");
    expect(restart).toContain('"reinicio.timeout"');

    const deactivation = src.slice(src.indexOf("async function deactivateAll"), src.indexOf("function getStatus"));
    expect(deactivation).toContain('startDiscordAndConfirm(installs, "desativacao")');
    expect(deactivation).toContain("A rede foi restaurada, mas o Discord não iniciou");

    const restore = src.slice(src.indexOf('ipcMain.handle("restore-internet"'), src.indexOf('ipcMain.handle("get-platform"'));
    const discovery = restore.indexOf("getDiscordInstallsAsync({ forceRefresh: true })");
    const kill = restore.indexOf("await killDiscord()");
    expect(discovery).toBeGreaterThanOrEqual(0);
    expect(discovery).toBeLessThan(kill);
    expect(restore).toContain('startDiscordAndConfirm(installs, "restaurar-internet")');
    expect(restore).not.toContain('startDiscordAndConfirm(getDiscordInstalls(), "restaurar-internet")');
    expect(restore).toContain("const installs = hadWireSock");
    expect(restore).toContain("ok: false");
  });

  it("integra discovery bounded sem bloquear LOCALAPPDATA ausente", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const discovery = src.slice(src.indexOf("function getWinDiscordInstalls"), src.indexOf("function getMacDiscordInstalls"));
    expect(discovery).toContain("windowsDiscoveryCache.read(options)");
    expect(discovery).toContain("withNoAsar");
    expect(discovery).not.toContain("if (!localAppData) return []");
    expect(src).toContain("collectWindowsDiscoverySnapshot");
    expect(src).toContain("createWindowsDiscoveryCache");
    expect(src).toContain('import { findWindowsDiscordInstall } from "./windows-discord-install";');
    expect(src).toContain("function withNoAsar<T>(fn: () => T): T");
    expect(src).toContain("interface DiscordInstall");
    expect(src).toContain('app.on("window-all-closed", () => {});');
    expect(src).toContain("diskFs.lstatSync");
  });

  it("valida o tunel antes de iniciar o Discord e desfaz WireSock quando o spawn nao produz processo", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const activation = src.slice(src.indexOf("async function executarAtivacao"), src.indexOf("async function deactivateAll"));
    expect(activation).toContain('startDiscordAndConfirm(installs, "ativacao")');
    const proofCall = 'await startWireSockService';
    expect(activation).toContain(proofCall);
    expect(activation.indexOf(proofCall)).toBeLessThan(
      activation.indexOf('startDiscordAndConfirm(installs, "ativacao")'),
    );
    expect(activation).toContain('withWireSockLifecycle("ativacao.rollback"');
    expect(activation).toContain("await recoverWireSockNetwork()");
    const start = src.slice(src.indexOf("function startDiscord"), src.indexOf("function windowsAllowedAppPaths"));
    expect(start).toContain('child.once("error"');
  });

  it("reverte WireSock parcialmente instalado quando a ativacao falha antes do Discord iniciar", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "electron/main.ts"), "utf8");
    const activation = src.slice(src.indexOf("async function executarAtivacao"), src.indexOf("async function deactivateAll"));
    expect(activation).toContain('withWireSockLifecycle("ativacao.rollback", () => recoverWireSockNetwork())');
    expect(activation).toContain('logger.error("wiresock", "ativacao.falhou_revertida"');
    expect(activation).toContain("clearSessionMarker();");
    expect(activation).toContain("pararWgStatsWatchdog();");
    const rollback = activation.slice(activation.indexOf("} catch (cause)"), activation.indexOf("if (!windowsDiscordStarted)"));
    expect(rollback.indexOf("await killDiscord()")).toBeLessThan(rollback.indexOf("recoverWireSockNetwork()"));
  });
});
