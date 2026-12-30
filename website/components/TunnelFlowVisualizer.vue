<script setup lang="ts">
type FlowMode = 'active' | 'blocked'
type FlowStage = 'all' | 'detect' | 'tunnel' | 'live'

const mode = ref<FlowMode>('active')
const stage = ref<FlowStage>('all')

const stages: Array<{ id: FlowStage; num: string; label: string; hint: string }> = [
  { id: 'all', num: '•', label: 'Visão completa', hint: 'Discord no túnel WireGuard; resto do PC direto na sua internet.' },
  { id: 'detect', num: '01', label: 'Isola só o Discord', hint: 'Identifica apenas o processo do Discord (Electron ou Phoenix Rust).' },
  { id: 'tunnel', num: '02', label: 'Liga o túnel WireGuard', hint: 'WireSock (Windows), namespace (Linux) ou motor Rust (Sunbird).' },
  { id: 'live', num: '03', label: 'Libera Go Live e câmera', hint: 'Saída fora do bloqueio BR enquanto jogos e navegador ficam com 0 ms extra.' },
]

const currentHint = computed(() => {
  if (mode.value === 'blocked') {
    return 'Sem o GoLiveBypass, o IP brasileiro faz o Discord bloquear Go Live e câmera — enquanto o resto da internet funciona normal.'
  }
  return stages.find((item) => item.id === stage.value)?.hint ?? stages[0].hint
})

const setMode = (nextMode: FlowMode) => {
  mode.value = nextMode
  if (nextMode === 'blocked') stage.value = 'all'
}
</script>

<template>
  <div
    class="tunnel-viz"
    :class="[
      `tunnel-viz--${mode}`,
      `tunnel-viz--stage-${stage}`,
    ]"
    aria-label="Animação interativa mostrando como o GoLiveBypass roteia só o Discord pelo túnel WireGuard"
  >
    <!-- Barra superior com toggle interativo (Motion sliding pill + Animate UI) -->
    <div class="tunnel-viz__toolbar">
      <div class="tunnel-viz__status">
        <span class="tunnel-viz__dot" aria-hidden="true"></span>
        <span>{{ mode === 'active' ? 'WireGuard por aplicativo ativo' : 'Sem GoLiveBypass (IP Brasil)' }}</span>
      </div>

      <div
        class="tunnel-viz__mode-switch"
        role="tablist"
        aria-label="Simular estado do bypass"
        :style="{ '--mode-index': mode === 'active' ? 0 : 1 }"
      >
        <span class="tunnel-viz__mode-pill" aria-hidden="true"></span>
        <button
          type="button"
          role="tab"
          class="tunnel-viz__mode-btn"
          :class="{ 'tunnel-viz__mode-btn--active': mode === 'active' }"
          :aria-selected="mode === 'active'"
          @click="setMode('active')"
        >
          Com GoLiveBypass
        </button>
        <button
          type="button"
          role="tab"
          class="tunnel-viz__mode-btn"
          :class="{ 'tunnel-viz__mode-btn--active': mode === 'blocked' }"
          :aria-selected="mode === 'blocked'"
          @click="setMode('blocked')"
        >
          Sem bypass
        </button>
      </div>
    </div>

    <!-- Diagrama SVG animado com feixes curvos e pacotes fluindo -->
    <div class="tunnel-viz__stage">
      <svg
        class="tunnel-viz__svg"
        viewBox="0 0 920 310"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-labelledby="tunnel-viz-svg-title"
      >
        <title id="tunnel-viz-svg-title">
          Discord conectado ao túnel WireGuard para liberar Go Live; jogos e navegador seguindo direto pela internet normal.
        </title>

        <defs>
          <linearGradient id="beam-ok" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="var(--ok-ink)" stop-opacity="0.15" />
            <stop offset="50%" stop-color="var(--ok-ink)" stop-opacity="0.95" />
            <stop offset="100%" stop-color="var(--ok-ink)" stop-opacity="0.25" />
          </linearGradient>
          <linearGradient id="beam-blocked" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#e56b6f" stop-opacity="0.25" />
            <stop offset="100%" stop-color="#e56b6f" stop-opacity="0.95" />
          </linearGradient>
          <linearGradient id="beam-direct" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="var(--muted)" stop-opacity="0.15" />
            <stop offset="50%" stop-color="var(--muted)" stop-opacity="0.6" />
            <stop offset="100%" stop-color="var(--muted)" stop-opacity="0.2" />
          </linearGradient>
          <filter id="beam-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <!-- Trilho superior: Discord -> Hub WireGuard -> Go Live Liberado -->
        <g class="tv-lane tv-lane--discord">
          <!-- Linha base curva esquerda -->
          <path
            id="path-discord-in"
            d="M 220 92 C 295 92, 315 92, 382 92"
            class="tv-track tv-track--primary"
          />
          <!-- Linha base curva direita -->
          <path
            id="path-discord-out"
            d="M 538 92 C 605 92, 625 92, 698 92"
            class="tv-track tv-track--primary"
          />

          <!-- Feixe luminoso animado (Magic UI Animated Beam) -->
          <template v-if="mode === 'active'">
            <path d="M 220 92 C 295 92, 315 92, 382 92" class="tv-beam tv-beam--ok" filter="url(#beam-glow)" />
            <path d="M 538 92 C 605 92, 625 92, 698 92" class="tv-beam tv-beam--ok tv-beam--delayed" filter="url(#beam-glow)" />
            <circle r="4.5" class="tv-packet tv-packet--ok" filter="url(#beam-glow)">
              <animateMotion dur="2s" repeatCount="indefinite" path="M 220 92 C 295 92, 315 92, 382 92" />
            </circle>
            <circle r="4.5" class="tv-packet tv-packet--ok" filter="url(#beam-glow)">
              <animateMotion dur="2s" begin="0.85s" repeatCount="indefinite" path="M 538 92 C 605 92, 625 92, 698 92" />
            </circle>
          </template>

          <template v-else>
            <path d="M 220 92 L 430 92" class="tv-beam tv-beam--blocked" />
            <circle r="4" class="tv-packet tv-packet--blocked">
              <animateMotion dur="1.8s" repeatCount="indefinite" path="M 220 92 L 424 92" />
            </circle>
          </template>
        </g>

        <!-- Trilho inferior: Jogos e Navegador -> Direto -> Internet Normal -->
        <g class="tv-lane tv-lane--direct">
          <path
            id="path-direct-full"
            d="M 220 226 C 360 226, 560 226, 698 226"
            class="tv-track tv-track--direct"
          />
          <path
            d="M 220 226 C 360 226, 560 226, 698 226"
            class="tv-beam tv-beam--direct"
          />
          <circle r="3.5" class="tv-packet tv-packet--direct">
            <animateMotion dur="2.8s" repeatCount="indefinite" path="M 220 226 C 360 226, 560 226, 698 226" />
          </circle>
          <circle r="3.5" class="tv-packet tv-packet--direct">
            <animateMotion dur="2.8s" begin="1.4s" repeatCount="indefinite" path="M 220 226 C 360 226, 560 226, 698 226" />
          </circle>
        </g>

        <!-- Rótulos dos trilhos -->
        <text x="460" y="210" text-anchor="middle" class="tv-lane-label">
          DIRETO PELA SUA INTERNET · ZERO IMPACTO NO PING
        </text>
        <text x="460" y="34" text-anchor="middle" class="tv-lane-label tv-lane-label--top">
          {{ mode === 'active' ? 'TÚNEL WIREGUARD ISOLADO SÓ PARA O DISCORD' : 'ROTA DIRETA BRASILEIRA · BLOQUEIO DE GO LIVE' }}
        </text>

        <!-- Nó 1: Discord (esquerda cima) -->
        <g class="tv-node tv-node--detect" transform="translate(26, 52)">
          <rect width="194" height="80" rx="16" class="tv-card tv-card--discord" />
          <circle cx="34" cy="40" r="16" class="tv-icon-bg tv-icon-bg--discord" />
          <text x="34" y="45" text-anchor="middle" class="tv-icon-glyph">D</text>
          <text x="62" y="36" class="tv-node-title">Discord</text>
          <text x="62" y="54" class="tv-node-sub">Electron · Phoenix</text>
        </g>

        <!-- Nó 2: Jogos e Navegador (esquerda baixo) -->
        <g class="tv-node tv-node--direct-node" transform="translate(26, 186)">
          <rect width="194" height="80" rx="16" class="tv-card" />
          <circle cx="34" cy="40" r="16" class="tv-icon-bg" />
          <text x="34" y="44" text-anchor="middle" class="tv-icon-glyph tv-icon-glyph--muted">PC</text>
          <text x="62" y="36" class="tv-node-title">Jogos e apps</text>
          <text x="62" y="54" class="tv-node-sub">Resto do sistema</text>
        </g>

        <!-- Hub Central: Túnel WireGuard ou Bloqueio BR -->
        <g class="tv-node tv-node--tunnel" transform="translate(382, 48)">
          <rect v-if="mode === 'active'" x="-6" y="-6" width="168" height="100" rx="22" class="tv-hub-pulse" />
          <rect width="156" height="88" rx="18" class="tv-card" :class="mode === 'active' ? 'tv-card--hub' : 'tv-card--blocked'" />
          <text x="78" y="38" text-anchor="middle" class="tv-node-title" :class="mode === 'active' ? 'tv-text--ok' : 'tv-text--err'">
            {{ mode === 'active' ? 'WireGuard' : 'Bloqueio IP BR' }}
          </text>
          <text x="78" y="58" text-anchor="middle" class="tv-node-sub">
            {{ mode === 'active' ? 'WireSock / Helper' : 'Restrição regional' }}
          </text>
        </g>

        <!-- Nó 3: Saída Discord (direita cima) -->
        <g class="tv-node tv-node--live" transform="translate(698, 52)">
          <rect width="196" height="80" rx="16" class="tv-card" :class="mode === 'active' ? 'tv-card--ok' : 'tv-card--blocked'" />
          <circle cx="34" cy="40" r="16" class="tv-icon-bg" :class="mode === 'active' ? 'tv-icon-bg--ok' : 'tv-icon-bg--err'" />
          <text x="34" y="45" text-anchor="middle" class="tv-icon-glyph" :class="mode === 'active' ? 'tv-text--ok' : 'tv-text--err'">
            {{ mode === 'active' ? '✓' : '✕' }}
          </text>
          <text x="62" y="36" class="tv-node-title">{{ mode === 'active' ? 'Go Live ativo' : 'Go Live travado' }}</text>
          <text x="62" y="54" class="tv-node-sub">{{ mode === 'active' ? 'Câmera e stream OK' : 'Tela preta / erro' }}</text>
        </g>

        <!-- Nó 4: Saída Internet Normal (direita baixo) -->
        <g class="tv-node tv-node--direct-node" transform="translate(698, 186)">
          <rect width="196" height="80" rx="16" class="tv-card" />
          <circle cx="34" cy="40" r="16" class="tv-icon-bg" />
          <path d="M 35 32 L 29 41 H 34 L 33 48 L 39 39 H 34 Z" fill="none" stroke="var(--muted)" stroke-width="1.6" stroke-linejoin="round" />
          <text x="62" y="36" class="tv-node-title">Internet normal</text>
          <text x="62" y="54" class="tv-node-sub">Velocidade original</text>
        </g>
      </svg>
    </div>

    <!-- Métricas rolantes (NumberFlow) + legenda interativa por etapa -->
    <div class="tunnel-viz__footer">
      <div class="tunnel-viz__stages" role="tablist" aria-label="Destacar etapa da arquitetura">
        <button
          v-for="item in stages"
          :key="item.id"
          type="button"
          role="tab"
          class="tunnel-viz__stage-pill"
          :class="{ 'tunnel-viz__stage-pill--active': stage === item.id && mode === 'active' }"
          :aria-selected="stage === item.id && mode === 'active'"
          :disabled="mode === 'blocked'"
          @click="stage = item.id"
        >
          <span class="tunnel-viz__stage-num">{{ item.num }}</span>
          <span>{{ item.label }}</span>
        </button>
      </div>

      <p class="tunnel-viz__caption" aria-live="polite">{{ currentHint }}</p>

      <div class="tunnel-viz__metrics" aria-label="Resumo de impacto na rede">
        <div>
          <span class="tunnel-viz__metric-label">Apps no túnel</span>
          <strong class="tunnel-viz__metric-val">
            <RollingNumber :value="mode === 'active' ? '01' : '00'" />
          </strong>
        </div>
        <div>
          <span class="tunnel-viz__metric-label">Impacto nos jogos</span>
          <strong class="tunnel-viz__metric-val">
            <RollingNumber value="0" /> ms
          </strong>
        </div>
        <div>
          <span class="tunnel-viz__metric-label">app.asar do Discord</span>
          <strong class="tunnel-viz__metric-val">100% vanilla</strong>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tunnel-viz {
  position: relative;
  overflow: hidden;
  margin-bottom: clamp(48px, 6.5vw, 72px);
  padding: clamp(20px, 3.2vw, 30px);
  border: 1px solid var(--glass-border-strong);
  border-radius: 24px;
  background: var(--glass-bg);
  box-shadow: var(--glass-window-shadow);
  backdrop-filter: blur(26px) saturate(190%);
  -webkit-backdrop-filter: blur(26px) saturate(190%);
  transition: border-color var(--dur-med) var(--ease-apple);
}

.tunnel-viz--active {
  border-color: color-mix(in srgb, var(--ok-ink) 36%, var(--glass-border-strong));
}

.tunnel-viz__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--glass-border);
}

.tunnel-viz__status {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  color: var(--ink-strong);
  font-size: 13px;
  font-weight: 600;
}

.tunnel-viz__dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--ok-ink);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--ok-ink) 18%, transparent);
  transition: background var(--dur-fast) var(--ease-apple), box-shadow var(--dur-fast) var(--ease-apple);
}

.tunnel-viz--blocked .tunnel-viz__dot {
  background: #e56b6f;
  box-shadow: 0 0 0 4px rgba(229, 107, 111, 0.2);
}

.tunnel-viz__mode-switch {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--glass-border-strong);
  border-radius: 999px;
  background: var(--glass-muted-bg);
}

.tunnel-viz__mode-pill {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc(50% - 6px);
  border-radius: 999px;
  background: var(--ink-strong);
  pointer-events: none;
  transform: translateX(calc(var(--mode-index, 0) * (100% + 4px)));
  transition: transform var(--dur-med) var(--ease-spring);
}

.tunnel-viz__mode-btn {
  position: relative;
  z-index: 1;
  min-height: 34px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--dur-fast) var(--ease-apple);
}

.tunnel-viz__mode-btn--active {
  color: var(--canvas);
}

:global(html[data-theme='dark']) .tunnel-viz__mode-btn--active {
  color: #101014;
}

.tunnel-viz__stage {
  margin-top: 18px;
  overflow-x: auto;
}

.tunnel-viz__svg {
  display: block;
  width: 100%;
  min-width: 640px;
  height: auto;
}

.tv-track {
  stroke-width: 2.5;
  stroke-linecap: round;
}

.tv-track--primary {
  stroke: color-mix(in srgb, var(--ok-ink) 28%, var(--line-strong));
}

.tunnel-viz--blocked .tv-track--primary {
  stroke: rgba(229, 107, 111, 0.28);
  stroke-dasharray: 5 5;
}

.tv-track--direct {
  stroke: var(--line-strong);
  stroke-dasharray: 6 6;
}

.tv-beam {
  stroke-width: 3;
  stroke-linecap: round;
  stroke-dasharray: 44 160;
  animation: beam-flow 2s linear infinite;
}

.tv-beam--ok {
  stroke: url(#beam-ok);
}

.tv-beam--delayed {
  animation-delay: -0.9s;
}

.tv-beam--blocked {
  stroke: url(#beam-blocked);
  animation: beam-flow 1.8s linear infinite;
}

.tv-beam--direct {
  stroke: url(#beam-direct);
  stroke-width: 2;
  stroke-dasharray: 36 220;
  animation: beam-flow 2.8s linear infinite;
}

@keyframes beam-flow {
  from { stroke-dashoffset: 204; }
  to { stroke-dashoffset: 0; }
}

.tv-packet--ok { fill: var(--ok-ink); }
.tv-packet--blocked { fill: #e56b6f; }
.tv-packet--direct { fill: var(--muted); opacity: 0.78; }

.tv-lane-label {
  fill: var(--faint);
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.tv-lane-label--top {
  fill: var(--ok-ink);
}

.tunnel-viz--blocked .tv-lane-label--top {
  fill: #e56b6f;
}

.tv-node {
  transition: opacity var(--dur-med) var(--ease-apple), transform var(--dur-med) var(--ease-spring);
}

.tv-card {
  fill: var(--surface);
  stroke: var(--line-strong);
  stroke-width: 1.2;
  transition: stroke var(--dur-med) var(--ease-apple), fill var(--dur-med) var(--ease-apple);
}

.tv-card--discord {
  stroke: color-mix(in srgb, var(--discord) 45%, var(--line-strong));
}

.tv-card--hub,
.tv-card--ok {
  stroke: color-mix(in srgb, var(--ok-ink) 55%, var(--line-strong));
}

.tv-card--blocked {
  stroke: rgba(229, 107, 111, 0.55);
}

.tv-hub-pulse {
  fill: none;
  stroke: var(--ok-ink);
  stroke-width: 1.5;
  opacity: 0.45;
  animation: hub-breathe 2.4s var(--ease-apple) infinite;
}

@keyframes hub-breathe {
  0%, 100% { opacity: 0.18; stroke-width: 1.2; }
  50% { opacity: 0.55; stroke-width: 2.2; }
}

.tv-icon-bg {
  fill: var(--surface-muted);
}

.tv-icon-bg--discord {
  fill: color-mix(in srgb, var(--discord) 18%, var(--surface));
}

.tv-icon-bg--ok {
  fill: var(--ok-bg);
}

.tv-icon-bg--err {
  fill: rgba(229, 107, 111, 0.16);
}

.tv-icon-glyph {
  fill: var(--discord);
  font-family: var(--sans);
  font-size: 13px;
  font-weight: 700;
}

.tv-icon-glyph--muted {
  fill: var(--muted);
  font-size: 11px;
}

.tv-node-title {
  fill: var(--ink-strong);
  font-family: var(--sans);
  font-size: 14px;
  font-weight: 700;
}

.tv-node-sub {
  fill: var(--muted);
  font-family: var(--mono);
  font-size: 10px;
}

.tv-text--ok { fill: var(--ok-ink); }
.tv-text--err { fill: #e56b6f; }

/* Destaque por etapa selecionada */
.tunnel-viz--stage-detect .tv-node:not(.tv-node--detect),
.tunnel-viz--stage-tunnel .tv-node:not(.tv-node--tunnel),
.tunnel-viz--stage-live .tv-node:not(.tv-node--live) {
  opacity: 0.36;
}

.tunnel-viz__footer {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 16px;
  padding-top: 18px;
  border-top: 1px solid var(--glass-border);
}

.tunnel-viz__stages {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tunnel-viz__stage-pill {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 7px;
  padding: 0 13px;
  border: 1px solid var(--glass-border-strong);
  border-radius: 999px;
  background: var(--glass-muted-bg);
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-apple), color var(--dur-fast) var(--ease-apple), border-color var(--dur-fast) var(--ease-apple), transform var(--dur-fast) var(--ease-spring);
}

.tunnel-viz__stage-pill:hover:not(:disabled) {
  border-color: var(--glass-specular);
  color: var(--ink-strong);
}

.tunnel-viz__stage-pill:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tunnel-viz__stage-pill--active {
  border-color: color-mix(in srgb, var(--ok-ink) 48%, transparent);
  background: var(--ok-bg);
  color: var(--ok-ink);
}

.tunnel-viz__stage-num {
  font-family: var(--mono);
  font-size: 10px;
  opacity: 0.8;
}

.tunnel-viz__caption {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.55;
}

.tunnel-viz__metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding-top: 14px;
  border-top: 1px solid var(--glass-border);
}

.tunnel-viz__metric-label {
  display: block;
  color: var(--faint);
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.tunnel-viz__metric-val {
  display: block;
  margin-top: 4px;
  color: var(--ink-strong);
  font-family: var(--mono);
  font-size: 16px;
  font-weight: 600;
}

@media (max-width: 680px) {
  .tunnel-viz__metrics {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tv-beam,
  .tv-hub-pulse {
    animation: none !important;
  }
}
</style>
