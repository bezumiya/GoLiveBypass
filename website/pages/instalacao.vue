<script setup lang="ts">
const { catalog, versionLabel } = useRelease()

useSeoMeta({
  title: 'Instalação',
  description: 'Instale o GoLiveBypass em 3 passos: GUI v2 para Discord Electron/mods ou Sunbird para o Discord Phoenix nativo.',
  ogTitle: 'Instalação — GoLiveBypass',
  ogDescription: 'Escolha seu Discord e siga 3 passos diretos para liberar o Go Live.',
  ogUrl: 'https://golivebypass.dev/instalacao',
})
</script>

<template>
  <div class="page-wrap site-container">
    <PageIntro
      eyebrow="INSTALAÇÃO SEM COMPLICAÇÃO"
      title="Escolha seu Discord e siga 3 passos."
      description="Não precisa escolher entre várias versões: para quase todo mundo é a GUI v2. Quem já testa o Discord Phoenix (nativo em Rust) usa o Sunbird."
    />

    <!-- Escolha óbvia em 2 segundos (Don't Make Me Think) -->
    <section class="krug-choice reveal reveal--first" aria-labelledby="choice-title">
      <h2 id="choice-title" class="sr-only">Qual opção você precisa?</h2>
      <div class="krug-choice__grid">
        <article class="krug-choice__card krug-choice__card--primary">
          <div class="krug-choice__top">
            <span class="icon-frame icon-frame--success"><BaseIcon name="layers" :size="20" /></span>
            <span class="krug-badge krug-badge--ok">Recomendado · 95% dos casos</span>
          </div>
          <h3>Uso Discord oficial, Vencord, Equicord ou Vesktop</h3>
          <p>Baixe a <strong>GUI v2</strong>. Ela isola só o Discord no túnel WireGuard sem mexer no restante da sua internet.</p>
          <div class="krug-choice__actions">
            <NuxtLink class="button button--primary" to="/downloads#gui">
              <BaseIcon name="download" :size="16" />
              Baixar GUI {{ versionLabel }}
            </NuxtLink>
            <a class="text-link" href="#gui">Ver os 3 passos <BaseIcon name="arrow-right" :size="15" /></a>
          </div>
        </article>

        <article class="krug-choice__card">
          <div class="krug-choice__top">
            <span class="icon-frame"><BaseIcon name="sun" :size="20" /></span>
            <span class="krug-badge">Discord Phoenix · Nativo Rust</span>
          </div>
          <h3>Uso o Discord Phoenix (cliente nativo)</h3>
          <p>Instale o plugin <strong>Sunbird</strong> com 1 comando no PowerShell ou Terminal. Motor nativo em Rust para Windows e Linux.</p>
          <div class="krug-choice__actions">
            <NuxtLink class="button button--secondary" to="/downloads#sunbird">
              <BaseIcon name="terminal" :size="16" />
              Copiar comando Sunbird
            </NuxtLink>
          </div>
        </article>
      </div>
    </section>

    <!-- Os 3 passos da GUI v2 -->
    <section id="gui" class="section section--page-section reveal reveal--second" aria-labelledby="install-gui-title">
      <div class="section-heading">
        <div>
          <span class="eyebrow">GUI V2 · PASSO A PASSO</span>
          <h2 id="install-gui-title">Do download ao Go Live em 3 passos.</h2>
        </div>
        <p>O app.asar permanece vanilla: nada é injetado no Discord.</p>
      </div>

      <div class="krug-steps">
        <article class="krug-step">
          <span class="krug-step__num">01</span>
          <h3>Baixe e abra a GUI</h3>
          <p>Escolha Windows, macOS ou Linux em <NuxtLink to="/downloads#gui">Downloads</NuxtLink> e abra o app. Ele detecta o Discord automaticamente.</p>
        </article>
        <article class="krug-step">
          <span class="krug-step__num">02</span>
          <h3>Escolha a rota</h3>
          <p>Entre com uma conta <strong>Proton grátis</strong> na aba <em>Proton Otimizado</em> — ou arraste seu arquivo <code>.conf</code> WireGuard.</p>
        </article>
        <article class="krug-step">
          <span class="krug-step__num">03</span>
          <h3>Clique em Ativar Go Live</h3>
          <p>Pronto. <strong>Só o Discord usa o túnel</strong>; jogos, navegador e resto do PC continuam na sua rede normal.</p>
        </article>
      </div>

      <div id="gui-linux" class="krug-os-strip" aria-label="Observações rápidas por sistema">
        <div>
          <strong>Windows</strong>
          <span>Usa WireSock automaticamente. Se o SmartScreen avisar, confirme na primeira abertura.</span>
        </div>
        <div>
          <strong>macOS</strong>
          <span>Abra o DMG universal da release dedicada e aceite a permissão do sistema.</span>
        </div>
        <div>
          <strong>Linux</strong>
          <span>Rode <code>chmod +x GoLiveBypass-*.AppImage</code> e execute. O helper pede sudo só 1 vez.</span>
        </div>
      </div>
    </section>

    <!-- Qual aba escolher dentro da GUI -->
    <section id="rota" class="section section--page-section reveal reveal--third" aria-labelledby="route-install-title">
      <div class="section-heading">
        <div>
          <span class="eyebrow">QUAL ABA ESCOLHER?</span>
          <h2 id="route-install-title">Proton grátis ou arquivo .conf.</h2>
        </div>
        <p>Na dúvida, vá de Proton Otimizado: não custa nada e já escolhe o servidor mais rápido.</p>
      </div>

      <div class="comparison-grid">
        <article class="comparison-card comparison-card--yes">
          <div class="comparison-card__title">
            <span class="icon-frame icon-frame--success"><BaseIcon name="bolt" :size="18" /></span>
            <h3>Proton Otimizado</h3>
            <span class="krug-badge krug-badge--ok">Mais fácil</span>
          </div>
          <ul class="feature-list">
            <li>Funciona com conta <strong>gratuita</strong> da Proton</li>
            <li>Testa ping e velocidade sozinho</li>
            <li>Troca de rota automática se o servidor cair</li>
          </ul>
        </article>
        <article class="comparison-card comparison-card--no">
          <div class="comparison-card__title">
            <span class="icon-frame icon-frame--muted"><BaseIcon name="file" :size="18" /></span>
            <h3>Arquivo .conf</h3>
            <span class="krug-badge">Avançado</span>
          </div>
          <ul class="feature-list">
            <li>Usa seu próprio servidor WireGuard</li>
            <li>Não precisa de conta Proton</li>
            <li>Arraste o arquivo e clique em <em>Testar</em></li>
          </ul>
        </article>
      </div>
    </section>

    <!-- Nota discreta para caminhos descontinuados -->
    <section id="legado" class="info-note krug-legacy-note reveal reveal--third" aria-labelledby="legacy-title">
      <span class="icon-frame icon-frame--muted"><BaseIcon name="alert" :size="18" /></span>
      <div>
        <strong id="legacy-title">Plugin Vencord / Equicord e Standalone foram descontinuados</strong>
        <p>
          Você não precisa mais instalar plugin em Vencord/Equicord nem rodar script standalone — a <strong>GUI v2</strong> já atende todos os clientes Electron, e o <strong>Sunbird</strong> atende o Discord Phoenix nativo.
          <a class="text-link" :href="catalog.pageUrl" target="_blank" rel="noopener noreferrer">
            Ver histórico no GitHub <BaseIcon name="external" :size="14" />
          </a>
        </p>
      </div>
    </section>

    <div class="section section--last">
      <DiscordCta />
    </div>
  </div>
</template>
