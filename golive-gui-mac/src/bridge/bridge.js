// Recria o window.golive do preload do Electron sobre o Tauri, com os mesmos canais.
(() => {
  const T = () => window.__TAURI__;
  // O Tauri rejeita com o texto puro; a tela espera um Error, como no Electron
  const call = (channel, payload) => T().core.invoke('golive', { channel, payload: payload ?? null })
    .catch(e => { throw e instanceof Error ? e : new Error(String(e)); });
  const on = event => cb => { void T().event.listen(event, e => cb(e.payload)); };
  window.golive = {
    pickConf: () => call('config:pick'),
    importConfig: rawText => call('config:import', { rawText }),
    activate: () => call('tunnel:activate'),
    deactivate: (now = false) => call('tunnel:deactivate', { now }),
    restart: () => call('tunnel:restart'),
    restoreNetwork: () => call('tunnel:restoreNetwork'),
    phoneStatus: () => call('phone:status'),
    phoneGenerate: delivery => call('phone:generate', { delivery }),
    phoneSave: () => call('phone:save'),
    phoneDeleteSaved: () => call('phone:deleteSaved'),
    phoneClear: () => call('phone:clear'),
    status: () => call('tunnel:status'),
    fetchProton: (username, password, mode, server) => call('proton:fetch', { username, password, mode, server }),
    protonRoutes: () => call('proton:routes'),
    protonPlan: (force = false) => call('proton:plan', { force }),
    exitInfo: () => call('tunnel:exit'),
    vencordPermission: () => call('vencord:permission'),
    vencordOpenSettings: () => call('vencord:openSettings'),
    vencordRetry: () => call('vencord:retry'),
    vencordGetOptIn: () => call('vencord:getOptIn'),
    vencordSetOptIn: enabled => call('vencord:setOptIn', { enabled }),
    protonAccount: () => call('proton:account'),
    protonLogout: () => call('proton:logout'),
    checkUpdate: () => call('app:checkUpdate'),
    downloadUpdate: version => call('app:downloadUpdate', { version }),
    appInfo: () => call('app:info'),
    reportBug: p => call('report:send', p),
    getSettings: () => call('settings:get'),
    setSettings: patch => call('settings:set', patch),
    onVencordPermission: on('vencord:permission'),
    onTunnelState: on('tunnel:state'),
    onTraffic: on('tunnel:traffic'),
    onRoute: on('proton:route'),
    onLog: on('log'),
    onProtonProgress: on('proton:progress'),
    onUpdateAvailable: on('update:available'),
    onUpdateProgress: on('update:progress'),
  };
  // O WKWebView não conhece -webkit-app-region: a barra do topo arrasta pelo atributo do Tauri
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelector('.topbar')?.setAttribute('data-tauri-drag-region', '');
  });
})();
