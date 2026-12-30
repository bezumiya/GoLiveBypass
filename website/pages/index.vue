<script setup lang="ts">
import { githubRepositoryUrl } from '~/data/release'

const { versionLabel } = useRelease()

useSeoMeta({
  title: 'Go Live de volta ao Discord',
  description:
    'GoLiveBypass usa WireGuard por aplicativo: só o Discord entra no túnel, sem dar lag nos jogos ou alterar o resto do computador.',
  ogTitle: 'GoLiveBypass — Go Live de volta ao Discord',
  ogDescription:
    'Libere o Go Live e a câmera no Discord em 1 clique sem mexer na internet do restante do computador.',
  ogUrl: 'https://golivebypass.dev/',
})
</script>

<template>
  <div>
    <!-- Hero direto: o usuário entende o que é e o que clicar em 2 segundos -->
    <section class="hero site-container">
      <div class="hero__copy reveal reveal--first">
        <span class="eyebrow eyebrow--glass"><span class="status-dot" aria-hidden="true"></span>GO LIVE · BRASIL</span>
        <h1><BlurText text="Go Live de volta ao Discord." /></h1>
        <p class="hero__lead">
          Libere o Go Live e a câmera em 1 clique com WireGuard por aplicativo. <strong>Só o Discord usa o túnel</strong> — seus jogos e navegador ficam na internet normal.
        </p>
        <div class="hero__actions">
          <NuxtLink class="button button--primary" to="/downloads#gui">
            <BaseIcon name="download" :size="17" />
            Baixar agora · {{ versionLabel }}
            <BaseIcon name="arrow-right" :size="16" />
          </NuxtLink>
          <NuxtLink class="button button--secondary" to="/como-funciona">
            <BaseIcon name="route" :size="17" />
            Ver como funciona
          </NuxtLink>
          <a
            class="button button--secondary"
            :href="githubRepositoryUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            <BaseIcon name="github" :size="17" />
            GitHub
          </a>
        </div>
        <div class="hero__meta">
          <span>Grátis · Open source</span>
          <span>Windows · macOS · Linux</span>
          <span>Zero lag nos jogos</span>
        </div>
      </div>

      <div class="hero__visual reveal reveal--second">
        <GuiViewer />
        <div class="hero__note">
          <span class="status-dot" aria-hidden="true"></span>
          <span>Prévia real da GUI v2 · Release estável <strong>{{ versionLabel }}</strong></span>
        </div>
      </div>
    </section>

    <div class="site-container product-strip reveal reveal--third" aria-label="Resumo da arquitetura">
      <div>
        <span class="product-strip__value"><RollingNumber value="01" :delay-ms="160" /></span>
        <span class="product-strip__label">túnel só para o Discord</span>
      </div>
      <div>
        <span class="product-strip__value"><RollingNumber value="03" :delay-ms="230" /></span>
        <span class="product-strip__label">sistemas desktop</span>
      </div>
      <div>
        <span class="product-strip__value"><RollingNumber value="00" :delay-ms="300" /></span>
        <span class="product-strip__label">ms extra nos seus jogos</span>
      </div>
    </div>

    <!-- Logos oficiais dos clientes e mods suportados -->
    <SupportedDiscords />

    <!-- Escolha óbvia em 2 cards (Don't Make Me Think) -->
    <section id="paths" class="section site-container">
      <div class="section-heading">
        <div>
          <span class="eyebrow">POR ONDE COMEÇAR</span>
          <h2>Só 2 opções. Escolha o seu Discord.</h2>
        </div>
        <p>Sem versão confusa: para quase todo mundo é a GUI v2. Quem testa o Discord Phoenix nativo usa o Sunbird.</p>
      </div>

      <div class="krug-choice__grid">
        <article class="krug-choice__card krug-choice__card--primary">
          <div class="krug-choice__top">
            <span class="icon-frame icon-frame--success"><BaseIcon name="layers" :size="20" /></span>
            <span class="krug-badge krug-badge--ok">Recomendado · 95% dos casos</span>
          </div>
          <h3>GUI v2 (Discord oficial e mods)</h3>
          <p>Funciona com Discord Electron, Vencord, Equicord, Vesktop e Equibop. Abra, clique em <strong>Ativar Go Live</strong> e pronto.</p>
          <div class="krug-choice__actions">
            <NuxtLink class="button button--primary" to="/downloads#gui">
              <BaseIcon name="download" :size="16" />
              Baixar GUI v2
            </NuxtLink>
            <NuxtLink class="text-link" to="/instalacao">
              Ver 3 passos
              <BaseIcon name="arrow-right" :size="15" />
            </NuxtLink>
          </div>
        </article>

        <article class="krug-choice__card">
          <div class="krug-choice__top">
            <span class="icon-frame"><BaseIcon name="sun" :size="20" /></span>
            <span class="krug-badge">Discord Phoenix · Nativo Rust</span>
          </div>
          <h3>Sunbird (Discord nativo)</h3>
          <p>Já está usando o novo cliente nativo <strong>Discord Phoenix</strong>? Instale o plugin em 1 comando com motor nativo em Rust.</p>
          <div class="krug-choice__actions">
            <NuxtLink class="button button--secondary" to="/downloads#sunbird">
              <BaseIcon name="terminal" :size="16" />
              Instalar Sunbird
            </NuxtLink>
          </div>
        </article>
      </div>
    </section>

    <!-- Ideia central visual em 1 relance -->
    <section class="section section--route">
      <div class="site-container route-section">
        <div class="section-heading section-heading--compact">
          <div>
            <span class="eyebrow">POR QUE NÃO DÁ LAG</span>
            <h2>Só o Discord vai pro túnel.</h2>
          </div>
          <NuxtLink class="text-link text-link--standalone" to="/como-funciona">
            Ver animação interativa
            <BaseIcon name="arrow-right" :size="16" />
          </NuxtLink>
        </div>

        <div class="route-card">
          <div class="route-card__intro">
            <span class="icon-frame icon-frame--success"><BaseIcon name="route" :size="21" /></span>
            <div>
              <h3>WireGuard por aplicativo.</h3>
              <p>O Discord sai pelo túnel para liberar o Go Live; jogos, navegador e resto do PC continuam direto na sua internet.</p>
            </div>
          </div>
          <div class="route-schematic" aria-label="Discord dentro do túnel WireGuard por aplicativo">
            <div class="route-node">
              <span class="route-node__icon"><BaseIcon name="discord" :size="18" /></span>
              <strong>Discord</strong>
              <small>só ele no túnel</small>
            </div>
            <div class="route-path route-path--routed">
              <span class="route-path__line"></span>
              <span class="route-path__label">túnel · Go Live ativo</span>
            </div>
            <div class="route-node route-node--active">
              <span class="route-node__icon"><BaseIcon name="route" :size="18" /></span>
              <strong>WireGuard</strong>
              <small>WireSock / helper</small>
            </div>
            <div class="route-path route-path--direct">
              <span class="route-path__line"></span>
              <span class="route-path__label">resto do PC · direto</span>
            </div>
            <div class="route-node">
              <span class="route-node__icon"><BaseIcon name="signal" :size="18" /></span>
              <strong>Jogos e apps</strong>
              <small>0 ms extra</small>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 3 passos na ordem certa -->
    <section class="section site-container">
      <div class="section-heading">
        <div>
          <span class="eyebrow">EM MENOS DE 1 MINUTO</span>
          <h2>3 passos para liberar o Go Live.</h2>
        </div>
        <p>Sem configuração complexa e sem mexer nos arquivos do Discord.</p>
      </div>
      <div class="krug-steps">
        <article class="krug-step">
          <span class="krug-step__num">01</span>
          <h3>Baixe e abra</h3>
          <p>Pegue a <NuxtLink to="/downloads#gui">GUI v2</NuxtLink> para Windows, macOS ou Linux.</p>
        </article>
        <article class="krug-step">
          <span class="krug-step__num">02</span>
          <h3>Conecte Proton grátis ou .conf</h3>
          <p>A conta gratuita da Proton já resolve; ou arraste seu próprio <code>.conf</code>.</p>
        </article>
        <article class="krug-step">
          <span class="krug-step__num">03</span>
          <h3>Clique em Ativar Go Live</h3>
          <p>Abra a transmissão normalmente. Quando terminar, clique em Desativar.</p>
        </article>
      </div>
    </section>

    <!-- 3 dúvidas reais antes de baixar -->
    <section class="section section--faq-preview site-container">
      <div class="section-heading section-heading--compact">
        <div>
          <span class="eyebrow">DÚVIDAS RÁPIDAS</span>
          <h2>O que todo mundo pergunta antes de baixar.</h2>
        </div>
        <NuxtLink class="text-link text-link--standalone" to="/faq">
          Abrir FAQ completa
          <BaseIcon name="arrow-right" :size="16" />
        </NuxtLink>
      </div>
      <div class="faq-preview-grid">
        <NuxtLink class="faq-preview-card" to="/faq#scope">
          <span class="faq-preview-card__number">01</span>
          <h3>Dá lag nos meus jogos?</h3>
          <p>Não. Só o Discord usa o túnel WireGuard; jogos, navegador e downloads ficam na internet normal.</p>
          <BaseIcon name="arrow-right" :size="17" />
        </NuxtLink>
        <NuxtLink class="faq-preview-card" to="/faq#route">
          <span class="faq-preview-card__number">02</span>
          <h3>Preciso pagar VPN?</h3>
          <p>Não. A aba Proton Otimizado funciona com conta gratuita e escolhe a rota mais rápida sozinha.</p>
          <BaseIcon name="arrow-right" :size="17" />
        </NuxtLink>
        <NuxtLink class="faq-preview-card" to="/faq#compatibilidade">
          <span class="faq-preview-card__number">03</span>
          <h3>Funciona no Discord Phoenix?</h3>
          <p>Sim. Já disponibilizamos o plugin nativo para Sunbird com motor em Rust para o novo Discord.</p>
          <BaseIcon name="arrow-right" :size="17" />
        </NuxtLink>
      </div>
    </section>

    <div class="site-container section section--last">
      <DiscordCta />
    </div>
  </div>
</template>
