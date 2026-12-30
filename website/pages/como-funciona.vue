<script setup lang="ts">
import { githubRepositoryUrl } from '~/data/release'

useSeoMeta({
  title: 'Como funciona',
  description: 'Entenda em 10 segundos como o WireGuard por aplicativo libera o Go Live só no Discord sem mexer no resto do PC.',
  ogTitle: 'Como funciona — GoLiveBypass',
  ogDescription: 'Só o Discord entra no túnel; jogos, navegador e outros apps continuam na internet normal.',
  ogUrl: 'https://golivebypass.dev/como-funciona',
})
</script>

<template>
  <div class="page-wrap site-container">
    <PageIntro
      eyebrow="SEM TERMOS DIFÍCEIS"
      title="Só o Discord entra no túnel. O resto do PC não muda."
      description="O Discord bloqueia o Go Live pelo IP brasileiro. O GoLiveBypass cria um túnel WireGuard por aplicativo exclusivo para o Discord — seus jogos e navegador ficam intactos."
    />

    <!-- Visual interativo animado primeiro: o usuário vê e testa em 5 segundos -->
    <section id="rota" class="reveal reveal--first" aria-labelledby="route-title">
      <h2 id="route-title" class="sr-only">Diagrama interativo de roteamento por aplicativo</h2>
      <TunnelFlowVisualizer />
    </section>

    <!-- 3 respostas rápidas (omit needless words) -->
    <section class="section section--page-section reveal reveal--second" aria-labelledby="tldr-title">
      <div class="section-heading">
        <div>
          <span class="eyebrow">EM RESUMO</span>
          <h2 id="tldr-title">3 coisas que importam saber.</h2>
        </div>
        <a class="text-link text-link--standalone" :href="`${githubRepositoryUrl}#arquitetura`" target="_blank" rel="noopener noreferrer">
          Detalhes técnicos no GitHub
          <BaseIcon name="external" :size="15" />
        </a>
      </div>

      <div class="krug-steps">
        <article class="krug-step">
          <span class="krug-step__num">01</span>
          <h3>Só o Discord usa o túnel</h3>
          <p>Usamos <strong>WireGuard por aplicativo</strong> (WireSock no Windows, namespace no Linux e motor Rust no Sunbird). Nenhum outro programa passa pela VPN.</p>
        </article>
        <article class="krug-step">
          <span class="krug-step__num">02</span>
          <h3>Não modifica o Discord</h3>
          <p>O <code>app.asar permanece vanilla</code>. Nada é injetado nos arquivos internos do Discord — o ajuste acontece só no caminho de rede.</p>
        </article>
        <article class="krug-step">
          <span class="krug-step__num">03</span>
          <h3>Desligou, voltou ao normal</h3>
          <p>Ao clicar em <strong>Desativar</strong> e fechar o Discord, o túnel encerra e tudo volta para sua conexão padrão.</p>
        </article>
      </div>
    </section>

    <!-- O que muda vs O que não muda -->
    <section class="section section--page-section reveal reveal--third" aria-labelledby="what-title">
      <div class="section-heading">
        <div>
          <span class="eyebrow">SEM SURPRESAS</span>
          <h2 id="what-title">O que muda e o que fica igual.</h2>
        </div>
      </div>
      <div class="comparison-grid">
        <article class="comparison-card comparison-card--yes">
          <div class="comparison-card__title">
            <span class="icon-frame icon-frame--success"><BaseIcon name="check" :size="18" /></span>
            <h3>Entra no túnel</h3>
          </div>
          <ul class="feature-list">
            <li>Discord oficial (Electron ou Phoenix) e clientes compatíveis</li>
            <li>Rota escolhida na aba Proton Otimizado ou no arquivo .conf</li>
            <li>Troca automática de rota se o servidor gratuito cair</li>
          </ul>
        </article>
        <article class="comparison-card comparison-card--no">
          <div class="comparison-card__title">
            <span class="icon-frame icon-frame--muted"><BaseIcon name="signal" :size="18" /></span>
            <h3>Fica na sua rede normal</h3>
          </div>
          <ul class="feature-list">
            <li>Jogos, navegador, downloads e chamadas fora do Discord</li>
            <li>Serviços do Windows, macOS ou Linux</li>
            <li>Arquivos originais do Discord (zero modificação)</li>
          </ul>
        </article>
      </div>
    </section>

    <!-- Transparência curta -->
    <section class="section section--page-section reveal reveal--third" aria-labelledby="limits-title">
      <div class="section-heading section-heading--compact">
        <div>
          <span class="eyebrow">TRANSPARÊNCIA</span>
          <h2 id="limits-title">Sem promessas mágicas.</h2>
        </div>
        <NuxtLink class="text-link text-link--standalone" to="/faq#diagnostics">
          Ver dúvidas comuns
          <BaseIcon name="arrow-right" :size="16" />
        </NuxtLink>
      </div>
      <div class="limits-grid">
        <article>
          <BaseIcon name="alert" :size="19" />
          <h3>Qualidade depende da rota</h3>
          <p>Servidores gratuitos lotados podem oscilar. Use <em>Otimizar rota</em> ou um <code>.conf</code> próprio para estabilidade máxima.</p>
        </article>
        <article>
          <BaseIcon name="refresh" :size="19" />
          <h3>Diagnósticos não travam o app</h3>
          <p>Probes de IP e rede servem só para log — se falharem, não bloqueiam a ativação nem derrubam o Discord.</p>
        </article>
        <article>
          <BaseIcon name="download" :size="19" />
          <h3>Pronto para testar?</h3>
          <p>Baixe a versão estável da GUI v2 ou o comando do Sunbird em menos de um minuto.</p>
          <NuxtLink class="text-link krug-limit-cta" to="/downloads">
            Ir para Downloads
            <BaseIcon name="arrow-right" :size="15" />
          </NuxtLink>
        </article>
      </div>
    </section>

    <div class="section section--last">
      <DiscordCta />
    </div>
  </div>
</template>
