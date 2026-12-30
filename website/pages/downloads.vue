<script setup lang="ts">
import type { Platform } from '~/components/PlatformTabs.vue'

import { githubRepositoryUrl } from '~/data/release'

const { catalog, status, versionLabel, downloadUrl, asset } = useRelease()

const sunbirdWindowsCommand =
  'irm https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/install-sunbird.ps1 -OutFile $env:TEMP\\glb-sunbird.ps1; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\\glb-sunbird.ps1"'

const sunbirdLinuxCommand =
  'curl -fsSL https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/install-sunbird.sh -o /tmp/glb-sunbird.sh && sh /tmp/glb-sunbird.sh && rm -f /tmp/glb-sunbird.sh'

const sunbirdGuideUrl = `${githubRepositoryUrl}/blob/main/goLiveBypass-sunbird/COMO-INSTALAR.md`

// Rótulos de emergência: os botões usam o alias da API, não estes nomes.
const macAssetName = 'GoLiveBypass-macos-universal.dmg'
const macDownloadAvailable = computed(() =>
  status.value === 'error' || status.value === 'loading' || Boolean(asset('mac-dmg')),
)

const releaseStateLabel = computed(() => {
  if (status.value === 'stale') return 'cache anterior'
  if (status.value === 'error') return 'fallback local'
  if (status.value === 'loading') return 'consultando API'
  return 'catálogo atualizado'
})

useSeoMeta({
  title: 'Downloads',
  description: 'Baixe a GUI WireGuard do GoLiveBypass pela release estável mais recente para Windows, macOS ou Linux.',
  ogTitle: 'Downloads — GoLiveBypass',
  ogDescription: 'Downloads estáveis sempre apontando para a release atual do GoLiveBypass.',
  ogUrl: 'https://golivebypass.dev/downloads',
})

const selectedPlatform = ref<Platform>('windows')

onMounted(() => {
  const userAgent = navigator.userAgent.toLowerCase()
  if (userAgent.includes('mac')) selectedPlatform.value = 'macos'
  if (userAgent.includes('linux')) selectedPlatform.value = 'linux'
})
</script>

<template>
  <div class="page-wrap site-container">
    <PageIntro
      eyebrow="DOWNLOADS"
      title="Baixe a versão estável em 1 clique."
      description="Para quase todo mundo é a GUI v2 (Discord oficial e mods). Quem já usa o Discord Phoenix (nativo em Rust) vai direto para o Sunbird."
    />

    <section id="gui" class="release-banner reveal reveal--first">
      <div class="release-banner__copy">
        <span class="release-banner__label"><span class="status-dot" aria-hidden="true"></span> Release estável · {{ releaseStateLabel }}</span>
        <h2>GoLiveBypass <code>{{ versionLabel }}</code></h2>
        <p>Sempre atualizado automaticamente com a versão stable mais recente.</p>
      </div>
      <div class="release-banner__actions">
        <a class="button button--small button--secondary" href="#sunbird">
          Discord Phoenix (Sunbird)
        </a>
        <a class="text-link" :href="catalog.pageUrl" target="_blank" rel="noopener noreferrer">
          Notas no GitHub
          <BaseIcon name="external" :size="15" />
        </a>
      </div>
    </section>

    <section class="section section--page-section reveal reveal--second" aria-labelledby="gui-title">
      <div class="section-heading section-heading--compact">
        <div>
          <span class="eyebrow">INTERFACE GRÁFICA · V2</span>
          <h2 id="gui-title">Baixe a GUI WireGuard</h2>
        </div>
        <p>Escolha o instalador do seu sistema. A GUI roteia somente o Discord e mantém o restante do computador na rede normal.</p>
      </div>

      <PlatformTabs v-model="selectedPlatform" />

      <Transition name="panel-fade" mode="out-in">
      <div v-if="selectedPlatform === 'windows'" id="platform-panel-windows" key="windows" class="platform-panel" role="tabpanel" aria-labelledby="platform-tab-windows">
        <DownloadCard
          icon="windows"
          kicker="WINDOWS"
          title="Aplicativo para Windows"
          description="A GUI usa WireSock para criar o túnel por aplicativo e oferece Proton Otimizado ou arquivo .conf."
          :meta="`${asset('windows')?.name ?? 'GoLiveBypass.exe'} · canal ${catalog.channel}`"
          primary-label="Baixar para Windows"
          :primary-href="downloadUrl('windows')"
          secondary-label="Abrir release"
          :secondary-href="catalog.pageUrl"
          tone="success"
        />
        <aside class="platform-note" aria-label="Observação para Windows">
          <span class="platform-note__icon"><BaseIcon name="alert" :size="17" /></span>
          <div class="platform-note__body">
            <strong>Antes de abrir no Windows</strong>
            <p>O Windows pode exibir um aviso do SmartScreen na primeira abertura. Confira a assinatura e o hash na página da release se precisar validar o arquivo.</p>
          </div>
        </aside>
      </div>

      <div v-else-if="selectedPlatform === 'macos'" id="platform-panel-macos" key="macos" class="platform-panel" role="tabpanel" aria-labelledby="platform-tab-macos">
        <DownloadCard
          icon="apple"
          kicker="MACOS"
          title="Aplicativo para macOS"
          description="Aplicativo dedicado ao macOS: só o tráfego do Discord passa pelo túnel, o resto do computador continua na rede normal."
          :meta="`${asset('mac-dmg')?.name ?? macAssetName} · cliente macOS ${catalog.macos?.version ?? 'release própria'}`"
          primary-label="Baixar DMG"
          :primary-href="macDownloadAvailable ? downloadUrl('mac-dmg') : undefined"
          tone="success"
        />
        <aside class="platform-note" aria-label="Observação para macOS">
          <span class="platform-note__icon"><BaseIcon name="lock" :size="17" /></span>
          <div class="platform-note__body">
            <strong>Canal próprio do macOS</strong>
            <p>O cliente macOS tem release própria (<code>macos-vX.Y.Z</code>) e nunca vira a release mais recente do repositório, então o canal da GUI não é afetado. Se o pacote não estiver publicado, a página mostra o botão indisponível em vez de apontar para um arquivo antigo.</p>
          </div>
        </aside>
      </div>

      <div v-else id="platform-panel-linux" key="linux" class="platform-panel" role="tabpanel" aria-labelledby="platform-tab-linux">
        <DownloadCard
          icon="linux"
          kicker="LINUX"
          title="AppImage para Linux"
          description="Um arquivo portátil para distribuições desktop compatíveis com Electron."
          :meta="`${asset('linux')?.name ?? 'GoLiveBypass.AppImage'} · canal ${catalog.channel}`"
          primary-label="Baixar AppImage"
          :primary-href="downloadUrl('linux')"
          secondary-label="Ver instruções"
          secondary-href="/instalacao#gui-linux"
        />
        <aside class="platform-note" aria-label="Observação para Linux">
          <span class="platform-note__icon"><BaseIcon name="terminal" :size="17" /></span>
          <div class="platform-note__body">
            <strong>Permissão do AppImage</strong>
            <p>Depois do download, dê permissão de execução com <code>chmod +x GoLiveBypass-*.AppImage</code>. O helper Linux cuida do isolamento aplicável ao processo.</p>
          </div>
        </aside>
      </div>
      </Transition>
    </section>

    <section id="phoenix" class="phoenix-banner reveal reveal--second" aria-labelledby="phoenix-banner-title">
      <span class="phoenix-banner__icon" aria-hidden="true">
        <BaseIcon name="bolt" :size="20" />
      </span>
      <div class="phoenix-banner__copy">
        <span class="phoenix-banner__kicker">PREPARATIVO · DISCORD PHOENIX (NATIVO RUST)</span>
        <h2 id="phoenix-banner-title">Já estamos preparando o GoLiveBypass para o novo Discord nativo.</h2>
        <p>
          O Discord está migrando para o cliente nativo <strong>Phoenix</strong> (escrito em Rust). Para acompanhar essa transição sem depender de mod Electron, já disponibilizamos o plugin nativo para <strong>Sunbird</strong> com motor WireGuard em Rust e isolamento só para o Discord.
        </p>
      </div>
    </section>

    <section id="sunbird" class="section section--page-section reveal reveal--third" aria-labelledby="sunbird-title">
      <div class="section-heading section-heading--compact">
        <div>
          <span class="eyebrow">DISCORD NATIVO · PHOENIX (RUST)</span>
          <h2 id="sunbird-title">GoLiveBypass para Sunbird</h2>
        </div>
        <p>Plugin nativo (QuickJS + biblioteca Rust) com túnel WireGuard/WireSock isolado para Windows x64 e Linux x64, verificado por SHA-256.</p>
      </div>

      <div class="sunbird-card">
        <div class="sunbird-card__header">
          <div class="download-card__top">
            <span class="icon-frame icon-frame--success"><BaseIcon name="sun" :size="21" /></span>
            <span class="download-card__kicker">SUNBIRD · WINDOWS X64 E LINUX X64</span>
          </div>
          <a class="text-link" :href="sunbirdGuideUrl" target="_blank" rel="noopener noreferrer">
            Ler guia do Sunbird
            <BaseIcon name="external" :size="15" />
          </a>
        </div>

        <h3>Instalação em 1 passo para o Discord Phoenix</h3>
        <p class="sunbird-card__lead">
          Pré-requisito: ter o Discord Phoenix com Sunbird instalado. O script baixa a release verificada com SHA-256, instala o plugin, a biblioteca nativa (<code>.dll</code> / <code>.so</code>) e o helper <code>proton-confgen</code>.
        </p>

        <div class="sunbird-commands">
          <InstallCommand
            label="Windows (PowerShell)"
            platform="Windows x64 · sem precisar de Administrador"
            :command="sunbirdWindowsCommand"
          />
          <InstallCommand
            label="Linux (Terminal)"
            platform="Linux x64 · curl + sh"
            :command="sunbirdLinuxCommand"
          />
        </div>
      </div>
    </section>

    <section id="compatibilidade" class="section section--page-section reveal reveal--third" aria-labelledby="compatibility-title">
      <div class="section-heading">
        <div>
          <span class="eyebrow">ARQUIVO HISTÓRICO · DESCONTINUADOS</span>
          <h2 id="compatibility-title">Plugin Vencord / Equicord e Standalone foram descontinuados.</h2>
        </div>
        <p>Esses caminhos não recebem mais desenvolvimento ativo. Para uso diário, prefira a GUI v2 (Discord Electron e mods) ou o Sunbird (Discord Phoenix nativo).</p>
      </div>

      <div class="download-grid">
        <article class="download-card download-card--deprecated">
          <div class="download-card__top">
            <span class="icon-frame icon-frame--muted"><BaseIcon name="layers" :size="21" /></span>
            <span class="download-card__kicker">MOD ELECTRON</span>
            <span class="deprecated-badge">Descontinuado</span>
          </div>
          <h3>Plugin Vencord / Equicord</h3>
          <p>Descontinuado com a transição para a GUI v2 e para o Discord Phoenix (Sunbird). Se você usa Vencord ou Equicord hoje, a GUI v2 já roteia o cliente sem instalar plugin.</p>
          <div class="download-card__meta">Substituído pela GUI v2 e pelo plugin Sunbird</div>
          <div class="download-card__actions">
            <NuxtLink class="button button--small button--secondary" to="/downloads#gui">
              Usar a GUI v2
            </NuxtLink>
            <a class="button button--small button--secondary" :href="catalog.pageUrl" target="_blank" rel="noopener noreferrer">
              Ver releases antigas
            </a>
          </div>
        </article>

        <article class="download-card download-card--deprecated">
          <div class="download-card__top">
            <span class="icon-frame icon-frame--muted"><BaseIcon name="code" :size="21" /></span>
            <span class="download-card__kicker">FLUXO LEGADO</span>
            <span class="deprecated-badge">Descontinuado</span>
          </div>
          <h3>Standalone</h3>
          <p>Caminho legado oficialmente descontinuado. Não recebe novas correções e não compartilha a arquitetura WireGuard por aplicativo da GUI v2.</p>
          <div class="download-card__meta">Mantido apenas como referência histórica nas notas</div>
          <div class="download-card__actions">
            <NuxtLink class="button button--small button--secondary" to="/downloads#gui">
              Ir para a GUI v2
            </NuxtLink>
            <NuxtLink class="button button--small button--secondary" to="/instalacao#legado">
              Ler nota de compatibilidade
            </NuxtLink>
          </div>
        </article>
      </div>
    </section>

    <section class="info-note reveal reveal--third">
      <span class="icon-frame icon-frame--muted"><BaseIcon name="refresh" :size="18" /></span>
      <div>
        <strong>Sincronização automática</strong>
        <p>A API consulta apenas a última release estável do GitHub, rejeita prereleases e guarda a última resposta válida por cinco minutos. Uma publicação estável invalida o cache pelo webhook.</p>
      </div>
    </section>

    <div class="section section--last">
      <DiscordCta />
    </div>
  </div>
</template>
