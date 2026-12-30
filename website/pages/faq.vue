<script setup lang="ts">
useSeoMeta({
  title: 'Perguntas frequentes',
  description: 'Respostas rápidas sobre a GUI v2, Sunbird (Discord Phoenix), WireGuard por aplicativo e solução de problemas.',
  ogTitle: 'FAQ — GoLiveBypass',
  ogDescription: 'Respostas diretas em poucos segundos antes ou depois de instalar o GoLiveBypass.',
  ogUrl: 'https://golivebypass.dev/faq',
})

type FaqTopic = 'all' | 'instalacao' | 'compatibilidade' | 'scope' | 'diagnostics'

const activeTopic = ref<FaqTopic>('all')

const topics: Array<{ id: FaqTopic; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'instalacao', label: 'Instalação' },
  { id: 'compatibilidade', label: 'Phoenix e Mods' },
  { id: 'scope', label: 'Rede e Túnel' },
  { id: 'diagnostics', label: 'Problemas comuns' },
]

const showGroup = (id: Exclude<FaqTopic, 'all'>) =>
  activeTopic.value === 'all' || activeTopic.value === id
</script>

<template>
  <div class="page-wrap site-container">
    <PageIntro
      eyebrow="RESPOSTAS RÁPIDAS"
      title="Sem enrolação: o que você precisa saber."
      description="Escolha um tópico abaixo ou veja as 3 respostas mais procuradas antes de instalar."
    />

    <!-- 3 respostas em 5 segundos (Don't Make Me Think) -->
    <section class="faq-quick-grid reveal reveal--first" aria-label="Respostas mais procuradas">
      <article class="faq-quick-card">
        <span class="faq-quick-card__kicker">QUAL BAIXAR?</span>
        <strong>GUI v2 para quase todo mundo</strong>
        <p>Use a <NuxtLink to="/downloads#gui">GUI v2</NuxtLink> no Discord oficial, Vencord, Equicord ou Vesktop. Só quem usa Discord Phoenix (nativo Rust) precisa do <NuxtLink to="/downloads#sunbird">Sunbird</NuxtLink>.</p>
      </article>
      <article class="faq-quick-card">
        <span class="faq-quick-card__kicker">DÁ LAG NOS JOGOS?</span>
        <strong>Não. Só o Discord usa o túnel</strong>
        <p>Usamos WireGuard por aplicativo: jogos, navegador e downloads continuam na sua internet normal.</p>
      </article>
      <article class="faq-quick-card">
        <span class="faq-quick-card__kicker">TELA PRETA OU TRAVANDO?</span>
        <strong>Troque a rota e reabra o Discord</strong>
        <p>Clique em <em>Otimizar rota</em> na GUI para sair de um servidor gratuito lotado ou use um arquivo <code>.conf</code> próprio.</p>
      </article>
    </section>

    <!-- Filtro rápido por tópico -->
    <div class="faq-filter-bar reveal reveal--second" role="tablist" aria-label="Filtrar dúvidas por tópico">
      <button
        v-for="topic in topics"
        :key="topic.id"
        type="button"
        role="tab"
        class="faq-filter-pill"
        :class="{ 'faq-filter-pill--active': activeTopic === topic.id }"
        :aria-selected="activeTopic === topic.id"
        @click="activeTopic = topic.id"
      >
        {{ topic.label }}
      </button>
    </div>

    <div class="faq-groups faq-groups--krug">
      <section v-show="showGroup('instalacao')" id="instalacao" class="faq-group faq-group--glass" aria-labelledby="faq-install-title">
        <div class="faq-group__heading">
          <span class="eyebrow">01 · INSTALAÇÃO</span>
          <h2 id="faq-install-title">Começar sem erro</h2>
        </div>
        <div class="faq-list">
          <FaqAccordion id="which-path" question="Qual opção devo instalar?">
            <p>Baixe a <NuxtLink to="/downloads#gui">GUI v2</NuxtLink> para Windows, macOS ou Linux. Ela cobre o Discord oficial (Electron) e mods como Vencord, Equicord e Vesktop. Se você já usa o novo <strong>Discord Phoenix (nativo Rust)</strong>, instale o <NuxtLink to="/downloads#sunbird">Sunbird</NuxtLink>.</p>
          </FaqAccordion>
          <FaqAccordion id="requirements" question="Preciso instalar Node, Git ou fazer conta paga?">
            <p><strong>Não.</strong> A GUI v2 vem pronta para abrir e funciona com uma conta <strong>gratuita</strong> da Proton VPN (ou com um arquivo <code>.conf</code> próprio).</p>
          </FaqAccordion>
          <FaqAccordion id="linux-appimage" question="Como abro o AppImage no Linux?">
            <p>Dê permissão de execução com <code>chmod +x GoLiveBypass-*.AppImage</code> e execute. O helper Linux pede a senha sudo apenas 1 vez por operação.</p>
          </FaqAccordion>
          <FaqAccordion id="macos-permission" question="O Windows ou macOS exibiu aviso de segurança. É normal?">
            <p>Sim, na primeira abertura o SmartScreen (Windows) ou Gatekeeper (macOS) pode pedir confirmação. Você pode conferir os hashes SHA-256 na página da release no GitHub.</p>
          </FaqAccordion>
        </div>
      </section>

      <section v-show="showGroup('compatibilidade')" id="compatibilidade" class="faq-group faq-group--glass" aria-labelledby="faq-compat-title">
        <div class="faq-group__heading">
          <span class="eyebrow">02 · PHOENIX E MODS</span>
          <h2 id="faq-compat-title">Discord nativo, mods e descontinuados</h2>
        </div>
        <div class="faq-list">
          <FaqAccordion id="phoenix-sunbird" question="O que é o Discord Phoenix e o Sunbird?">
            <p><strong>Discord Phoenix</strong> é o novo cliente nativo do Discord escrito em Rust. Para ele, mantemos o plugin <NuxtLink to="/downloads#sunbird">GoLiveBypass para Sunbird</NuxtLink>, com motor nativo em Rust e instalação em 1 comando.</p>
          </FaqAccordion>
          <FaqAccordion id="deprecated-plugins" question="O que aconteceu com o Plugin Vencord / Equicord e o Standalone?">
            <p>Os dois foram <strong>descontinuados</strong>. Se você usa Vencord, Equicord, Vesktop ou Equibop, basta abrir a <NuxtLink to="/downloads#gui">GUI v2</NuxtLink> — ela roteia o cliente sem precisar instalar plugin.</p>
          </FaqAccordion>
          <FaqAccordion id="update" question="O que acontece quando o Discord atualiza?">
            <p>Nada quebra porque o <code>app.asar permanece vanilla</code>. Se a atualização trocar a pasta do executável, feche e abra a GUI novamente.</p>
          </FaqAccordion>
          <FaqAccordion id="beta" question="Onde encontro versões beta?">
            <p>O site distribui somente versões <strong>stable</strong>. Para testar novidades antes, ligue a opção <strong>Canal beta</strong> dentro de Configurações na própria GUI.</p>
          </FaqAccordion>
        </div>
      </section>

      <section v-show="showGroup('scope')" id="scope" class="faq-group faq-group--glass" aria-labelledby="faq-scope-title">
        <div class="faq-group__heading">
          <span class="eyebrow">03 · REDE E TÚNEL</span>
          <h2 id="faq-scope-title">O que entra no túnel?</h2>
        </div>
        <div class="faq-list">
          <FaqAccordion id="scope-discord" question="A GUI muda a rede inteira do computador?">
            <p><strong>Não.</strong> A arquitetura é <strong>WireGuard por aplicativo</strong>: somente o Discord usa o túnel, enquanto jogos, navegador e sistema seguem pela sua internet normal.</p>
          </FaqAccordion>
          <FaqAccordion id="route" question="Proton Otimizado ou arquivo .conf: qual escolher?">
            <p><strong>Proton Otimizado</strong> é o caminho mais rápido (conta grátis já serve e a GUI escolhe o melhor servidor). Use <strong>Arquivo .conf</strong> apenas se você já tiver um perfil WireGuard próprio.</p>
          </FaqAccordion>
          <FaqAccordion id="vanilla" question="O GoLiveBypass modifica arquivos do Discord?">
            <p><strong>Não.</strong> O app.asar permanece vanilla. O isolamento é feito só na rede do processo (WireSock no Windows e helper dedicado no Linux).</p>
          </FaqAccordion>
        </div>
      </section>

      <section v-show="showGroup('diagnostics')" id="diagnostics" class="faq-group faq-group--glass" aria-labelledby="faq-diagnostics-title">
        <div class="faq-group__heading">
          <span class="eyebrow">04 · PROBLEMAS COMUNS</span>
          <h2 id="faq-diagnostics-title">Quando algo não funciona</h2>
        </div>
        <div class="faq-list">
          <FaqAccordion id="black-screen" question="O Go Live ficou com tela preta ou travando. O que faço?">
            <p>Servidores gratuitos lotados costumam causar isso. Clique em <strong>Otimizar rota</strong> na GUI e reabra o Discord. Se persistir, teste um arquivo <code>.conf</code> próprio.</p>
          </FaqAccordion>
          <FaqAccordion id="probe" question="Os diagnósticos (probes) podem travar a ativação?">
            <p><strong>Não.</strong> Probes de IP, HTTP e telemetria servem apenas para os logs — mesmo que falhem, não bloqueiam a ativação nem derrubam o Discord.</p>
          </FaqAccordion>
          <FaqAccordion id="gui-status" question="O que significa o status “Ativo”?">
            <p>Indica que o túnel foi iniciado e vinculado ao processo do Discord. Ao clicar em <strong>Desativar</strong> e fechar o Discord, tudo volta à internet normal.</p>
          </FaqAccordion>
        </div>
      </section>

      <section id="suporte" class="faq-group" aria-labelledby="faq-support-title">
        <div class="support-note">
          <div class="support-note__icon"><BaseIcon name="discord" :size="23" /></div>
          <div>
            <h3 id="faq-support-title">Ainda travou? Fale com a comunidade.</h3>
            <p>Envie no Discord qual sistema você usa, a versão da GUI e o trecho do log (sem senhas ou tokens).</p>
            <a class="button button--discord button--small" href="https://discord.gg/7cWbtr82rG" target="_blank" rel="noopener noreferrer">
              Entrar no Discord
              <BaseIcon name="external" :size="15" />
            </a>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
