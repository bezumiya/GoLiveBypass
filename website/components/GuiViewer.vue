<script setup lang="ts">
const { versionLabel } = useRelease()
const { theme, toggleTheme } = useTheme()

const active = ref(false)
const toggling = ref(false)
const connectionTab = ref<'proton' | 'conf'>('proton')
const accountConnected = ref(false)
const routeOptimized = ref(false)
const routePreference = ref<'auto' | 'manual'>('auto')
const selectedRoute = ref<'auto' | 'nl' | 'us'>('auto')
const confImported = ref(false)
const confTested = ref(false)
const settingsOpen = ref(false)
const guideOpen = ref(false)

const startupEnabled = ref(false)
const compactWindowEnabled = ref(false)
const devModeEnabled = ref(false)
const autoUpdateEnabled = ref(true)
const automaticRouteEnabled = ref(true)
const avoidFreeMexicoEnabled = ref(false)
const betaEnabled = ref(false)

let toggleTimer: ReturnType<typeof setTimeout> | undefined

const statusLabel = computed(() => {
  if (toggling.value) return 'CONECTANDO'
  return active.value ? 'ATIVO' : 'PRONTO'
})

const statusMessage = computed(() => {
  if (toggling.value) return 'Preparando túnel do Discord…'
  return active.value ? 'Túnel do Discord ativo.' : 'Discord pronto para conectar.'
})

const selectedRouteLabel = computed(() => {
  if (routeOptimized.value) return 'Servidor otimizado (42 ms)'
  if (selectedRoute.value === 'nl') return 'Países Baixos · Free #14'
  if (selectedRoute.value === 'us') return 'Estados Unidos · Free #22'
  return 'Automática (menor ping)'
})

function toggleDemo() {
  if (toggling.value) return
  if (active.value) {
    active.value = false
    return
  }
  toggling.value = true
  toggleTimer = setTimeout(() => {
    toggling.value = false
    active.value = true
  }, 420)
}

function connectDemoAccount() {
  accountConnected.value = true
  routeOptimized.value = false
}

function logoutDemoAccount() {
  accountConnected.value = false
  routeOptimized.value = false
}

function optimizeDemoRoute() {
  routeOptimized.value = true
}

function cycleDemoRoute() {
  routeOptimized.value = false
  selectedRoute.value = selectedRoute.value === 'auto' ? 'nl' : selectedRoute.value === 'nl' ? 'us' : 'auto'
}

function importDemoConfig() {
  confImported.value = true
  confTested.value = false
}

function testDemoConfig() {
  if (!confImported.value) return
  confTested.value = true
}

function setDemoTheme(target: 'light' | 'dark') {
  if (theme.value !== target) toggleTheme()
}

onBeforeUnmount(() => {
  if (toggleTimer) clearTimeout(toggleTimer)
})
</script>

<template>
  <section
    class="gui-viewer"
    :class="{ 'gui-viewer--active': active, 'gui-viewer--compact': compactWindowEnabled }"
    aria-label="Demonstração fiel da GUI v2 do GoLiveBypass"
  >
    <!-- Botões de canto idênticos à GUI real (frameless) -->
    <button
      class="gui-viewer__corner-btn gui-viewer__corner--tl"
      type="button"
      aria-label="Abrir configurações"
      title="Configurações"
      @click="settingsOpen = true"
    >
      <BaseIcon name="settings" :size="16" />
    </button>

    <button
      class="gui-viewer__corner-btn gui-viewer__corner--tl2"
      type="button"
      aria-label="Como funciona"
      title="Como funciona"
      @click="guideOpen = true"
    >
      <BaseIcon name="book" :size="16" />
    </button>

    <span class="gui-viewer__demo-pill" aria-hidden="true">Prévia interativa</span>

    <a
      class="gui-viewer__corner-btn gui-viewer__corner--bl"
      href="https://github.com/bezumiya/GoLiveBypass/issues"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Reportar bug"
      title="Reportar bug"
    >
      <BaseIcon name="bug" :size="16" />
    </a>

    <a
      class="gui-viewer__corner-btn gui-viewer__corner--br"
      href="https://discord.gg/ZeNs47vE4R"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Entrar no servidor de suporte"
      title="Suporte"
    >
      <BaseIcon name="discord" :size="16" />
    </a>

    <div class="gui-viewer__surface">
      <header class="gui-viewer__header">
        <div class="gui-viewer__wordmark-group">
          <span class="gui-viewer__wordmark">
            <img src="/logo.png" alt="" aria-hidden="true" draggable="false" />
            GoLiveBypass
          </span>
          <span class="gui-viewer__meta">Go Live · Brasil · {{ versionLabel }}</span>
        </div>
        <p class="gui-viewer__tagline">Devolve o Go Live e a câmera no Discord, no Brasil.</p>
      </header>

      <div class="gui-viewer__columns">
        <!-- Coluna esquerda: Controle do bypass (igual .bypass-column da GUI) -->
        <section class="gui-viewer__action-column" aria-label="Controle do bypass">
          <div class="gui-viewer__section-label">Ação principal</div>

          <div class="gui-viewer__status-card" role="status" aria-live="polite">
            <span
              class="gui-viewer__status-indicator"
              :class="{ 'gui-viewer__status-indicator--active': active }"
              aria-hidden="true"
            ></span>
            <span class="gui-viewer__status-text">{{ statusMessage }}</span>
            <span class="gui-viewer__status-tag" :class="{ 'gui-viewer__status-tag--active': active }">{{ statusLabel }}</span>
          </div>

          <!-- Card de tráfego real (aparece quando o bypass está ativo) -->
          <Transition name="gui-panel">
            <div v-if="active" class="gui-viewer__traffic-card" aria-label="Tráfego do Discord no túnel">
              <div class="gui-viewer__traffic-cell gui-viewer__traffic-cell--wide">
                <span class="gui-viewer__traffic-label">Velocidade atual</span>
                <span class="gui-viewer__traffic-value">
                  <span aria-hidden="true">↑</span> <b><RollingNumber value="14.2" /></b> <small>Mbps</small>
                  <span class="gui-viewer__traffic-sep" aria-hidden="true">·</span>
                  <span aria-hidden="true">↓</span> <b><RollingNumber value="8.6" /></b> <small>Mbps</small>
                </span>
              </div>
              <div class="gui-viewer__traffic-cell">
                <span class="gui-viewer__traffic-label">Upload</span>
                <b class="gui-viewer__traffic-value">48 MB</b>
              </div>
              <div class="gui-viewer__traffic-cell">
                <span class="gui-viewer__traffic-label">Download</span>
                <b class="gui-viewer__traffic-value">124 MB</b>
              </div>
              <div class="gui-viewer__traffic-cell">
                <span class="gui-viewer__traffic-label">Ping</span>
                <b class="gui-viewer__traffic-value gui-viewer__traffic-ping"><RollingNumber value="42" /> ms</b>
              </div>
            </div>
          </Transition>

          <button
            class="gui-viewer__toggle-btn"
            :class="{
              'gui-viewer__toggle-btn--deactivate': active,
              'gui-viewer__toggle-btn--busy': toggling,
            }"
            type="button"
            :aria-pressed="active"
            :aria-busy="toggling"
            :disabled="toggling"
            @click="toggleDemo"
          >
            <span v-if="toggling" class="gui-viewer__spinner" aria-hidden="true"></span>
            <svg
              v-else-if="active"
              class="gui-viewer__stop-icon"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
            <BaseIcon v-else name="play" :size="18" />
            <span>{{ toggling ? 'Conectando…' : (active ? 'Desativar' : 'Ativar Go Live') }}</span>
          </button>

          <p class="gui-viewer__scope-note">
            <BaseIcon name="route" :size="13" />
            Só o Discord usa o túnel.
          </p>
        </section>

        <!-- Coluna direita: Opções de conexão (igual .vpn-config-card da GUI) -->
        <section class="gui-viewer__connection-column" aria-labelledby="gui-viewer-connection-title">
          <div class="gui-viewer__connection-card">
            <div class="gui-viewer__connection-heading">
              <div>
                <div class="gui-viewer__section-label">Conexão segura</div>
                <h2 id="gui-viewer-connection-title">Escolha como rotear o Discord</h2>
              </div>
            </div>

            <div
              class="gui-viewer__tabs"
              role="tablist"
              aria-label="Método de conexão"
              :style="{ '--tab-index': connectionTab === 'proton' ? 0 : 1 }"
            >
              <span class="gui-viewer__tab-indicator" aria-hidden="true"></span>
              <button
                class="gui-viewer__tab"
                :class="{ 'gui-viewer__tab--active': connectionTab === 'proton' }"
                type="button"
                role="tab"
                :aria-selected="connectionTab === 'proton'"
                @click="connectionTab = 'proton'"
              >
                <BaseIcon name="bolt" :size="13" />
                <span>Proton Otimizado</span>
              </button>
              <button
                class="gui-viewer__tab"
                :class="{ 'gui-viewer__tab--active': connectionTab === 'conf' }"
                type="button"
                role="tab"
                :aria-selected="connectionTab === 'conf'"
                @click="connectionTab = 'conf'"
              >
                <BaseIcon name="file" :size="13" />
                <span>Arquivo .conf</span>
              </button>
            </div>

            <Transition name="gui-panel" mode="out-in">
              <div v-if="connectionTab === 'proton'" key="proton" class="gui-viewer__connection-panel" role="tabpanel">
                <template v-if="!accountConnected">
                  <div class="gui-viewer__auto-hint">
                    <span class="gui-viewer__panel-title">Rota automática</span>
                    <span class="gui-viewer__recommended">Recomendado</span>
                  </div>
                  <div class="gui-viewer__proton-preview-box">
                    <span class="gui-viewer__proton-preview-row">
                      <small>Usuário ou e-mail</small>
                      <strong>voce@email.com</strong>
                    </span>
                    <span class="gui-viewer__proton-preview-row">
                      <small>Autenticação</small>
                      <strong>Login local na GUI</strong>
                    </span>
                  </div>
                  <button class="gui-viewer__primary-action" type="button" @click="connectDemoAccount">
                    Conectar conta Proton
                  </button>
                  <p class="gui-viewer__fine-print">
                    A conta grátis já é suficiente. Esta prévia não coleta credenciais.
                  </p>
                </template>

                <template v-else>
                  <div class="gui-viewer__status-bar">
                    <div class="gui-viewer__user-info">
                      <span class="gui-viewer__online-dot"></span>
                      <div>
                        <span class="gui-viewer__status-label">Conta conectada</span>
                        <span class="gui-viewer__private-email">voce@proton.me</span>
                      </div>
                    </div>
                    <button class="gui-viewer__logout-btn" type="button" @click="logoutDemoAccount">Sair</button>
                  </div>

                  <div class="gui-viewer__plan-row">
                    <span class="gui-viewer__plan-status">Plano: gratuito</span>
                    <span class="gui-viewer__plan-chip">Ativo</span>
                  </div>

                  <div class="gui-viewer__step-label">
                    <b>2</b> <span>Escolha sua rota</span>
                  </div>

                  <div class="gui-viewer__controls-row">
                    <button class="gui-viewer__route-select" type="button" @click="cycleDemoRoute">
                      <span>{{ selectedRouteLabel }}</span>
                      <BaseIcon name="chevron-down" :size="14" />
                    </button>
                    <button class="gui-viewer__optimize-btn" type="button" @click="optimizeDemoRoute">
                      <BaseIcon name="refresh" :size="13" />
                      <span>Otimizar rota</span>
                    </button>
                  </div>
                </template>
              </div>

              <div v-else key="conf" class="gui-viewer__connection-panel" role="tabpanel">
                <div
                  class="gui-viewer__drop-zone"
                  :class="{ 'gui-viewer__drop-zone--loaded': confImported }"
                  role="button"
                  tabindex="0"
                  @click="importDemoConfig"
                  @keydown.enter.prevent="importDemoConfig"
                  @keydown.space.prevent="importDemoConfig"
                >
                  <BaseIcon :name="confImported ? 'check' : 'upload'" :size="20" />
                  <strong>{{ confImported ? 'perfil-wireguard.conf importado' : 'Solte seu arquivo .conf aqui' }}</strong>
                  <span>{{ confImported ? 'Pronto para testar a configuração' : 'ou clique para procurar no computador' }}</span>
                </div>

                <div class="gui-viewer__config-row">
                  <span class="gui-viewer__conf-status">
                    {{ confTested ? 'Configuração válida' : (confImported ? 'Arquivo pronto' : 'Nenhum arquivo importado') }}
                  </span>
                  <div class="gui-viewer__conf-actions">
                    <button class="gui-viewer__secondary-action" type="button" @click="importDemoConfig">
                      <BaseIcon name="upload" :size="13" />
                      Importar
                    </button>
                    <button
                      class="gui-viewer__secondary-action"
                      type="button"
                      :disabled="!confImported"
                      @click="testDemoConfig"
                    >
                      <BaseIcon name="check" :size="13" />
                      Testar
                    </button>
                  </div>
                </div>
              </div>
            </Transition>
          </div>
        </section>
      </div>

      <footer class="gui-viewer__footer">
        <span>Projeto open source, feito por muita gente.</span>
        <NuxtLink to="/downloads#gui">
          Baixar GUI {{ versionLabel }}
          <BaseIcon name="arrow-right" :size="13" />
        </NuxtLink>
      </footer>
    </div>

    <!-- Modal de Configurações (espelho do #settingsDialog da GUI real) -->
    <Transition name="gui-modal">
      <div
        v-if="settingsOpen"
        class="gui-viewer__settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gui-viewer-settings-title"
      >
        <button
          class="gui-viewer__settings-backdrop"
          type="button"
          aria-label="Fechar configurações"
          @click="settingsOpen = false"
        ></button>
        <div class="gui-viewer__settings-panel" role="document">
          <div class="gui-viewer__settings-header">
            <div>
              <span class="gui-viewer__section-label">Preferências</span>
              <h2 id="gui-viewer-settings-title">Configurações</h2>
            </div>
            <button
              class="gui-viewer__close-btn"
              type="button"
              aria-label="Fechar configurações"
              @click="settingsOpen = false"
            >
              <BaseIcon name="x" :size="16" />
            </button>
          </div>

          <div class="gui-viewer__settings-group">
            <span class="gui-viewer__settings-label">Aparência</span>
            <div class="gui-viewer__seg-opts" role="radiogroup" aria-label="Aparência">
              <button
                type="button"
                class="gui-viewer__seg-opt"
                :class="{ 'gui-viewer__seg-opt--active': theme === 'light' }"
                role="radio"
                :aria-checked="theme === 'light'"
                @click="setDemoTheme('light')"
              >
                <BaseIcon name="sun" :size="13" />
                <span>Claro</span>
              </button>
              <button
                type="button"
                class="gui-viewer__seg-opt"
                :class="{ 'gui-viewer__seg-opt--active': theme === 'dark' }"
                role="radio"
                :aria-checked="theme === 'dark'"
                @click="setDemoTheme('dark')"
              >
                <BaseIcon name="moon" :size="13" />
                <span>Escuro</span>
              </button>
            </div>
          </div>

          <div class="gui-viewer__settings-group">
            <span class="gui-viewer__settings-label">Otimização de rota</span>
            <div class="gui-viewer__seg-opts" role="radiogroup" aria-label="Otimização de rota">
              <button
                type="button"
                class="gui-viewer__seg-opt"
                :class="{ 'gui-viewer__seg-opt--active': routePreference === 'auto' }"
                role="radio"
                :aria-checked="routePreference === 'auto'"
                @click="routePreference = 'auto'"
              >
                <span>Automática</span>
              </button>
              <button
                type="button"
                class="gui-viewer__seg-opt"
                :class="{ 'gui-viewer__seg-opt--active': routePreference === 'manual' }"
                role="radio"
                :aria-checked="routePreference === 'manual'"
                @click="routePreference = 'manual'"
              >
                <span>Manual</span>
              </button>
            </div>
          </div>

          <div class="gui-viewer__settings-list">
            <label class="gui-viewer__settings-switch">
              <span class="gui-viewer__switch-copy">
                <strong>Iniciar com o Windows</strong>
                <small>Abre só na bandeja, sem janela</small>
              </span>
              <input v-model="startupEnabled" type="checkbox" />
              <span class="gui-viewer__switch-track" aria-hidden="true"><span class="gui-viewer__switch-thumb"></span></span>
            </label>

            <label class="gui-viewer__settings-switch">
              <span class="gui-viewer__switch-copy">
                <strong>Janela compacta</strong>
                <small>Menor tamanho, em coluna, e trava o tamanho</small>
              </span>
              <input v-model="compactWindowEnabled" type="checkbox" />
              <span class="gui-viewer__switch-track" aria-hidden="true"><span class="gui-viewer__switch-thumb"></span></span>
            </label>

            <label class="gui-viewer__settings-switch">
              <span class="gui-viewer__switch-copy">
                <strong>Modo desenvolvedor</strong>
                <small>Janela de logs e tráfego do túnel</small>
              </span>
              <input v-model="devModeEnabled" type="checkbox" />
              <span class="gui-viewer__switch-track" aria-hidden="true"><span class="gui-viewer__switch-thumb"></span></span>
            </label>

            <label class="gui-viewer__settings-switch">
              <span class="gui-viewer__switch-copy">
                <strong>Avisar sobre atualizações</strong>
                <small>Receba novas versões</small>
              </span>
              <input v-model="autoUpdateEnabled" type="checkbox" />
              <span class="gui-viewer__switch-track" aria-hidden="true"><span class="gui-viewer__switch-thumb"></span></span>
            </label>

            <label class="gui-viewer__settings-switch">
              <span class="gui-viewer__switch-copy">
                <strong>Troca automática de rota</strong>
                <small>Recupera rotas Proton Free sem fechar o Discord</small>
              </span>
              <input v-model="automaticRouteEnabled" type="checkbox" />
              <span class="gui-viewer__switch-track" aria-hidden="true"><span class="gui-viewer__switch-thumb"></span></span>
            </label>

            <label class="gui-viewer__settings-switch">
              <span class="gui-viewer__switch-copy">
                <strong>Evitar rotas grátis do México</strong>
                <small>Ligue só se essas rotas derem problema</small>
              </span>
              <input v-model="avoidFreeMexicoEnabled" type="checkbox" />
              <span class="gui-viewer__switch-track" aria-hidden="true"><span class="gui-viewer__switch-thumb"></span></span>
            </label>

            <label class="gui-viewer__settings-switch">
              <span class="gui-viewer__switch-copy">
                <strong>Canal beta</strong>
                <small>Receba versões de teste</small>
              </span>
              <input v-model="betaEnabled" type="checkbox" />
              <span class="gui-viewer__switch-track" aria-hidden="true"><span class="gui-viewer__switch-thumb"></span></span>
            </label>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Modal Como funciona (espelho do #guideDialog da GUI real) -->
    <Transition name="gui-modal">
      <div
        v-if="guideOpen"
        class="gui-viewer__settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gui-viewer-guide-title"
      >
        <button
          class="gui-viewer__settings-backdrop"
          type="button"
          aria-label="Fechar como funciona"
          @click="guideOpen = false"
        ></button>
        <div class="gui-viewer__settings-panel" role="document">
          <div class="gui-viewer__settings-header">
            <div>
              <span class="gui-viewer__section-label">Passo a passo</span>
              <h2 id="gui-viewer-guide-title">Como funciona</h2>
            </div>
            <button
              class="gui-viewer__close-btn"
              type="button"
              aria-label="Fechar como funciona"
              @click="guideOpen = false"
            >
              <BaseIcon name="x" :size="16" />
            </button>
          </div>
          <p class="gui-viewer__guide-copy">
            O Discord bloqueia o Go Live e a câmera pelo IP de quem está no Brasil. O GoLiveBypass faz só o Discord sair por um servidor de outro país, e o resto do seu computador continua na internet normal.
          </p>
          <ol class="gui-viewer__guide-steps">
            <li><strong>Escolha a conexão:</strong> Proton (conta grátis já serve) ou arquivo <code>.conf</code>.</li>
            <li><strong>Clique em Ativar Go Live:</strong> só o Discord entra no túnel WireGuard.</li>
            <li><strong>Clique em Desativar:</strong> ao fechar o Discord, a rede volta ao normal.</li>
          </ol>
          <button class="gui-viewer__settings-close" type="button" @click="guideOpen = false">Fechar</button>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.gui-viewer {
  --gui-canvas: var(--glass-window-bg);
  --gui-surface: var(--glass-panel-bg);
  --gui-surface-muted: var(--glass-muted-bg);
  --gui-ink: var(--ink);
  --gui-ink-strong: var(--ink-strong);
  --gui-muted: var(--muted);
  --gui-faint: var(--faint);
  --gui-line: var(--glass-border);
  --gui-line-strong: var(--glass-border-strong);
  --gui-ok-bg: var(--ok-bg);
  --gui-ok-ink: var(--ok-ink);
  --gui-go-bg: var(--go-bg);
  --gui-go-ink: var(--go-ink);
  --gui-go-hover: var(--go-hover);
  --gui-stop-bg: var(--stop-bg, #f2c9c9);
  --gui-stop-ink: var(--stop-ink, #6e1b1b);
  --gui-stop-hover: #ebbdbd;
  position: relative;
  isolation: isolate;
  width: 100%;
  container-type: inline-size;
  overflow: hidden;
  border: 1px solid var(--glass-border-strong);
  border-radius: 22px;
  background: var(--gui-canvas);
  color: var(--gui-ink);
  box-shadow: var(--glass-window-shadow);
  backdrop-filter: blur(28px) saturate(190%);
  -webkit-backdrop-filter: blur(28px) saturate(190%);
  transition: border-color var(--dur-med) var(--ease-apple), box-shadow var(--dur-med) var(--ease-apple);
}

:global(html[data-theme='light']) .gui-viewer {
  --gui-stop-bg: #f6d3d3;
  --gui-stop-ink: #8c2626;
  --gui-stop-hover: #f0c8c8;
}

.gui-viewer--active {
  border-color: color-mix(in srgb, var(--gui-ok-ink) 55%, var(--glass-border-strong));
  box-shadow: 0 32px 84px color-mix(in srgb, var(--gui-ok-ink) 18%, rgba(0, 0, 0, 0.35)), inset 0 1px 0 var(--glass-specular);
}

.gui-viewer::before {
  position: absolute;
  z-index: 2;
  inset: 0;
  border-radius: inherit;
  background: radial-gradient(520px circle at var(--mx, 50%) var(--my, 0%), var(--glass-sheen), transparent 62%);
  pointer-events: none;
  content: '';
  opacity: 0.72;
}

.gui-viewer,
.gui-viewer * {
  box-sizing: border-box;
}

.gui-viewer :where(button, a) {
  font-family: inherit;
  -webkit-tap-highlight-color: transparent;
}

.gui-viewer button:focus-visible,
.gui-viewer a:focus-visible,
.gui-viewer [tabindex]:focus-visible {
  outline: 2px solid var(--gui-ink-strong);
  outline-offset: 2px;
}

/* Botões circulares nos 4 cantos (igual golive-gui/src/style.css) */
.gui-viewer__corner-btn {
  position: absolute;
  z-index: 4;
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border: 1px solid var(--gui-line-strong);
  border-radius: 999px;
  background: var(--gui-surface);
  color: var(--gui-muted);
  cursor: pointer;
  text-decoration: none;
  box-shadow: inset 0 1px 0 var(--glass-specular);
  backface-visibility: hidden;
  transition: background var(--dur-fast) var(--ease-apple), border-color var(--dur-fast) var(--ease-apple), color var(--dur-fast) var(--ease-apple), transform var(--dur-fast) var(--ease-spring);
}

.gui-viewer__corner-btn:hover {
  border-color: var(--glass-specular);
  background: var(--gui-surface-muted);
  color: var(--gui-ink-strong);
  transform: translateY(-1px);
}

.gui-viewer__corner-btn:active {
  transform: scale(1.04, 0.93);
  transition-duration: var(--dur-press);
}

.gui-viewer__corner--tl { top: 14px; left: 14px; }
.gui-viewer__corner--tl2 { top: 14px; left: 58px; }
.gui-viewer__corner--bl { bottom: 14px; left: 14px; }
.gui-viewer__corner--br { bottom: 14px; right: 14px; color: var(--discord); }

.gui-viewer__demo-pill {
  position: absolute;
  z-index: 4;
  top: 18px;
  right: 16px;
  padding: 4px 10px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 999px;
  background: var(--gui-surface-muted);
  color: var(--gui-faint);
  font-family: var(--mono);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.gui-viewer__surface {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 58px 26px 24px;
}

.gui-viewer__header {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
}

.gui-viewer__wordmark-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.gui-viewer__wordmark {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  color: var(--gui-ink-strong);
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.04em;
}

.gui-viewer__wordmark img {
  width: 24px;
  height: 24px;
  border-radius: 6px;
}

.gui-viewer__meta {
  color: var(--gui-faint);
  font-family: var(--mono);
  font-size: 9px;
  letter-spacing: 0.13em;
  text-transform: uppercase;
}

.gui-viewer__tagline {
  max-width: 38ch;
  color: var(--gui-muted);
  font-size: 13px;
  line-height: 1.5;
}

.gui-viewer__columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: stretch;
}

.gui-viewer--compact .gui-viewer__columns {
  grid-template-columns: minmax(0, 1fr);
}

.gui-viewer__action-column {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 14px;
  background: var(--gui-surface);
}

.gui-viewer__section-label {
  color: var(--gui-faint);
  font-family: var(--mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.13em;
  text-transform: uppercase;
}

.gui-viewer__status-card {
  display: flex;
  min-height: 44px;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--gui-line);
  border-radius: 10px;
  background: var(--gui-surface-muted);
  color: var(--gui-ink);
  font-size: 11px;
}

.gui-viewer__status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gui-viewer__status-indicator {
  width: 8px;
  height: 8px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--gui-faint);
  transition: background var(--dur-fast) var(--ease-apple), box-shadow var(--dur-med) var(--ease-apple);
}

.gui-viewer__status-indicator--active {
  background: var(--gui-ok-ink);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--gui-ok-ink) 18%, transparent);
}

.gui-viewer__status-tag {
  margin-left: auto;
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--gui-surface);
  color: var(--gui-muted);
  font-family: var(--mono);
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.gui-viewer__status-tag--active {
  background: var(--gui-ok-bg);
  color: var(--gui-ok-ink);
}

/* Traffic card idêntico ao #trafficCard da GUI real */
.gui-viewer__traffic-card {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  padding: 11px 12px;
  border: 1px solid var(--gui-line);
  border-radius: 12px;
  background: var(--gui-surface-muted);
}

.gui-viewer__traffic-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.gui-viewer__traffic-cell--wide {
  grid-column: 1 / -1;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--gui-line);
}

.gui-viewer__traffic-label {
  color: var(--gui-faint);
  font-family: var(--mono);
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.11em;
  text-transform: uppercase;
}

.gui-viewer__traffic-value {
  color: var(--gui-ink-strong);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.gui-viewer__traffic-value small,
.gui-viewer__traffic-sep {
  color: var(--gui-muted);
  font-size: 10px;
  font-weight: 500;
}

.gui-viewer__traffic-cell--wide .gui-viewer__traffic-value b {
  font-size: 14px;
}

.gui-viewer__traffic-ping {
  color: var(--gui-ok-ink);
}

/* Botão principal idêntico ao #toggleBtn da GUI (52px, verde leitoso -> vermelho leitoso) */
.gui-viewer__toggle-btn {
  display: flex;
  width: 100%;
  min-height: 52px;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 0 18px;
  border: 0;
  border-radius: 8px;
  background: var(--gui-go-bg);
  color: var(--gui-go-ink);
  cursor: pointer;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
  backface-visibility: hidden;
  transition: background var(--dur-fast) var(--ease-apple), color var(--dur-fast) var(--ease-apple), transform var(--dur-fast) var(--ease-spring);
}

.gui-viewer__toggle-btn:hover:not(:disabled) {
  background: var(--gui-go-hover);
}

.gui-viewer__toggle-btn:active:not(:disabled) {
  transform: scale(1.015, 0.965);
  transition-duration: var(--dur-press);
}

.gui-viewer__toggle-btn--deactivate {
  background: var(--gui-stop-bg);
  color: var(--gui-stop-ink);
}

.gui-viewer__toggle-btn--deactivate:hover:not(:disabled) {
  background: var(--gui-stop-hover);
}

.gui-viewer__toggle-btn--busy {
  cursor: progress;
  opacity: 0.9;
}

.gui-viewer__stop-icon {
  width: 17px;
  height: 17px;
  flex-shrink: 0;
}

.gui-viewer__spinner {
  width: 16px;
  height: 16px;
  border: 2px solid color-mix(in srgb, currentColor 28%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: gui-spin 640ms linear infinite;
}

@keyframes gui-spin {
  to { transform: rotate(360deg); }
}

.gui-viewer__scope-note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--gui-ok-ink);
  font-family: var(--mono);
  font-size: 9.5px;
}

/* Coluna direita (.vpn-config-card) */
.gui-viewer__connection-column {
  min-width: 0;
}

.gui-viewer__connection-card {
  height: 100%;
  padding: 18px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 14px;
  background: var(--gui-surface);
}

.gui-viewer__connection-card h2 {
  margin: 6px 0 0;
  color: var(--gui-ink-strong);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.gui-viewer__tabs {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  margin-top: 14px;
  padding: 3px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 9px;
  background: var(--gui-surface-muted);
}

.gui-viewer__tab-indicator {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 3px;
  width: calc(50% - 5px);
  border-radius: 6px;
  background: var(--gui-ink-strong);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.16);
  pointer-events: none;
  transform: translateX(calc(var(--tab-index, 0) * (100% + 4px)));
  transition: transform var(--dur-med) var(--ease-spring);
}

.gui-viewer__tab {
  position: relative;
  z-index: 1;
  display: flex;
  min-height: 36px;
  min-width: 0;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--gui-muted);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
  transition: color var(--dur-fast) var(--ease-apple), transform var(--dur-fast) var(--ease-spring);
}

.gui-viewer__tab--active {
  color: var(--gui-canvas);
}

:global(html[data-theme='dark']) .gui-viewer__tab--active {
  color: #101014;
}

.gui-viewer__connection-panel {
  padding-top: 14px;
}

.gui-viewer__auto-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.gui-viewer__panel-title {
  color: var(--gui-ink-strong);
  font-size: 12px;
  font-weight: 600;
}

.gui-viewer__recommended {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--gui-ok-bg);
  color: var(--gui-ok-ink);
  font-family: var(--mono);
  font-size: 9px;
  font-weight: 700;
}

.gui-viewer__proton-preview-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid var(--gui-line);
  border-radius: 10px;
  background: var(--gui-surface-muted);
}

.gui-viewer__proton-preview-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
}

.gui-viewer__proton-preview-row small {
  color: var(--gui-faint);
}

.gui-viewer__proton-preview-row strong {
  color: var(--gui-ink);
  font-weight: 500;
}

.gui-viewer__primary-action {
  display: flex;
  width: 100%;
  min-height: 40px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 10px;
  border: 0;
  border-radius: 8px;
  background: var(--gui-go-bg);
  color: var(--gui-go-ink);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  transition: background var(--dur-fast) var(--ease-apple), transform var(--dur-fast) var(--ease-spring);
}

.gui-viewer__primary-action:hover {
  background: var(--gui-go-hover);
}

.gui-viewer__primary-action:active {
  transform: scale(1.015, 0.965);
  transition-duration: var(--dur-press);
}

.gui-viewer__fine-print {
  margin-top: 8px;
  color: var(--gui-faint);
  font-size: 10px;
  line-height: 1.45;
  text-align: center;
}

/* Proton conectado (espelho #protonConnectedView) */
.gui-viewer__status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--gui-line);
}

.gui-viewer__user-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.gui-viewer__online-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--gui-ok-ink);
}

.gui-viewer__status-label {
  display: block;
  color: var(--gui-ink-strong);
  font-size: 11px;
  font-weight: 600;
}

.gui-viewer__private-email {
  display: block;
  color: var(--gui-muted);
  font-family: var(--mono);
  font-size: 9.5px;
}

.gui-viewer__logout-btn {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 6px;
  background: var(--gui-surface-muted);
  color: var(--gui-muted);
  cursor: pointer;
  font-size: 10px;
  font-weight: 600;
}

.gui-viewer__logout-btn:hover {
  color: var(--gui-ink-strong);
}

.gui-viewer__plan-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 9px;
  font-size: 10.5px;
}

.gui-viewer__plan-status {
  color: var(--gui-muted);
}

.gui-viewer__plan-chip {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--gui-ok-bg);
  color: var(--gui-ok-ink);
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 700;
}

.gui-viewer__step-label {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
  color: var(--gui-ink-strong);
  font-size: 11px;
  font-weight: 600;
}

.gui-viewer__step-label b {
  display: inline-grid;
  width: 18px;
  height: 18px;
  place-items: center;
  border-radius: 50%;
  background: var(--gui-surface-muted);
  color: var(--gui-ink-strong);
  font-family: var(--mono);
  font-size: 10px;
}

.gui-viewer__controls-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}

.gui-viewer__route-select,
.gui-viewer__optimize-btn {
  display: flex;
  width: 100%;
  min-height: 36px;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 11px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 8px;
  background: var(--gui-surface-muted);
  color: var(--gui-ink);
  cursor: pointer;
  font-size: 11px;
  font-weight: 500;
  transition: background var(--dur-fast) var(--ease-apple), border-color var(--dur-fast) var(--ease-apple), transform var(--dur-fast) var(--ease-spring);
}

.gui-viewer__optimize-btn {
  justify-content: center;
  background: var(--gui-surface);
  font-weight: 600;
}

.gui-viewer__route-select:hover,
.gui-viewer__optimize-btn:hover {
  border-color: var(--glass-specular);
}

.gui-viewer__optimize-btn:active {
  transform: scale(1.015, 0.96);
  transition-duration: var(--dur-press);
}

/* Aba .conf */
.gui-viewer__drop-zone {
  display: flex;
  min-height: 98px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 12px;
  border: 1px dashed var(--gui-line-strong);
  border-radius: 10px;
  background: var(--gui-surface-muted);
  color: var(--gui-muted);
  cursor: pointer;
  text-align: center;
  transition: border-color var(--dur-fast) var(--ease-apple), color var(--dur-fast) var(--ease-apple);
}

.gui-viewer__drop-zone:hover,
.gui-viewer__drop-zone--loaded {
  border-color: var(--gui-ok-ink);
  color: var(--gui-ok-ink);
}

.gui-viewer__drop-zone strong {
  font-size: 11px;
}

.gui-viewer__drop-zone span {
  color: var(--gui-faint);
  font-size: 9.5px;
}

.gui-viewer__config-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
}

.gui-viewer__conf-status {
  color: var(--gui-muted);
  font-size: 10px;
}

.gui-viewer__conf-actions {
  display: flex;
  gap: 8px;
}

.gui-viewer__secondary-action {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 10px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 7px;
  background: var(--gui-surface-muted);
  color: var(--gui-ink);
  cursor: pointer;
  font-size: 10.5px;
  font-weight: 600;
  transition: background var(--dur-fast) var(--ease-apple), transform var(--dur-fast) var(--ease-spring);
}

.gui-viewer__secondary-action:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

/* Rodapé real da GUI */
.gui-viewer__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 44px 0;
  color: var(--gui-faint);
  font-size: 10.5px;
}

.gui-viewer__footer a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--gui-ok-ink);
  font-weight: 600;
  text-decoration: none;
}

/* Modais Configurações e Como funciona */
.gui-viewer__settings-dialog {
  position: absolute;
  z-index: 10;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
}

.gui-viewer__settings-backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.56);
  backdrop-filter: blur(6px);
  cursor: pointer;
}

.gui-viewer__settings-panel {
  position: relative;
  width: min(100%, 340px);
  max-height: 92%;
  overflow-y: auto;
  padding: 18px;
  border: 1px solid var(--glass-border-strong);
  border-radius: 16px;
  background: var(--gui-surface);
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.38);
}

.gui-viewer__settings-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.gui-viewer__settings-header h2 {
  margin: 4px 0 0;
  color: var(--gui-ink-strong);
  font-size: 16px;
}

.gui-viewer__close-btn {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid var(--gui-line-strong);
  border-radius: 999px;
  background: var(--gui-surface-muted);
  color: var(--gui-muted);
  cursor: pointer;
}

.gui-viewer__settings-group {
  margin-top: 14px;
}

.gui-viewer__settings-label {
  display: block;
  margin-bottom: 6px;
  color: var(--gui-faint);
  font-family: var(--mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.gui-viewer__seg-opts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.gui-viewer__seg-opt {
  display: inline-flex;
  min-height: 34px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 8px;
  background: var(--gui-surface-muted);
  color: var(--gui-muted);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
}

.gui-viewer__seg-opt--active {
  border-color: var(--gui-ink-strong);
  background: var(--gui-ink-strong);
  color: var(--gui-canvas);
}

:global(html[data-theme='dark']) .gui-viewer__seg-opt--active {
  color: #101014;
}

.gui-viewer__settings-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 14px;
}

.gui-viewer__settings-switch {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
  user-select: none;
}

.gui-viewer__switch-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.gui-viewer__switch-copy strong {
  color: var(--gui-ink-strong);
  font-size: 11px;
  font-weight: 600;
}

.gui-viewer__switch-copy small {
  color: var(--gui-faint);
  font-size: 9.5px;
}

.gui-viewer__settings-switch input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.gui-viewer__switch-track {
  position: relative;
  width: 32px;
  height: 18px;
  flex: 0 0 auto;
  border: 1px solid var(--gui-line-strong);
  border-radius: 99px;
  background: var(--gui-surface-muted);
  transition: border-color var(--dur-fast) var(--ease-apple), background var(--dur-fast) var(--ease-apple);
}

.gui-viewer__switch-thumb {
  position: absolute;
  top: 1px;
  left: 1px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--gui-surface);
  transition: transform 240ms var(--ease-spring), width var(--dur-press) var(--ease-apple), background var(--dur-fast) var(--ease-apple);
}

.gui-viewer__settings-switch input:checked + .gui-viewer__switch-track {
  border-color: var(--gui-ink-strong);
  background: var(--gui-ink-strong);
}

.gui-viewer__settings-switch input:checked + .gui-viewer__switch-track .gui-viewer__switch-thumb {
  transform: translateX(14px);
  background: var(--gui-canvas);
}

.gui-viewer__guide-copy {
  margin-top: 12px;
  color: var(--gui-muted);
  font-size: 11.5px;
  line-height: 1.55;
}

.gui-viewer__guide-steps {
  margin: 12px 0 0;
  padding-left: 18px;
  color: var(--gui-muted);
  font-size: 11px;
  line-height: 1.55;
}

.gui-viewer__guide-steps li + li {
  margin-top: 7px;
}

.gui-viewer__guide-steps strong {
  color: var(--gui-ink-strong);
}

.gui-viewer__settings-close {
  width: 100%;
  min-height: 36px;
  margin-top: 14px;
  border: 1px solid var(--gui-line-strong);
  border-radius: 8px;
  background: var(--gui-surface-muted);
  color: var(--gui-ink-strong);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
}

/* Transições */
.gui-panel-enter-active,
.gui-panel-leave-active {
  transition: opacity var(--dur-fast) var(--ease-apple), transform var(--dur-med) var(--ease-apple);
}

.gui-panel-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.gui-panel-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.gui-modal-enter-active,
.gui-modal-leave-active {
  transition: opacity var(--dur-fast) var(--ease-apple);
}

.gui-modal-enter-active .gui-viewer__settings-panel,
.gui-modal-leave-active .gui-viewer__settings-panel {
  transition: opacity var(--dur-fast) var(--ease-apple), transform var(--dur-med) var(--ease-apple);
}

.gui-modal-enter-from,
.gui-modal-leave-to {
  opacity: 0;
}

.gui-modal-enter-from .gui-viewer__settings-panel,
.gui-modal-leave-to .gui-viewer__settings-panel {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}

@container (max-width: 620px) {
  .gui-viewer__surface {
    padding: 58px 16px 56px;
    gap: 20px;
  }

  .gui-viewer__columns {
    grid-template-columns: minmax(0, 1fr);
  }

  .gui-viewer__footer {
    padding: 0;
    flex-direction: column;
    text-align: center;
  }
}
</style>
