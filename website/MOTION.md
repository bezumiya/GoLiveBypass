# Guia de Animações e Superfície — Site GoLiveBypass

Guia reutilizável inspirado no processo de decomposição em três etapas: **1) um verbo por controle**, **2) sensação transformada em números**, **3) verificação por quadros-chave antes de concluir**.

Use este documento ao adicionar ou alterar qualquer controle em `website/` para manter consistência visual limpa (sem grades técnicas, miras, luzes neon ou leituras decorativas).

---

## 1. Decomposição dos movimentos (um verbo por controle)

| Controle | Verbo | Origem do movimento | O que permanece imóvel |
| --- | --- | --- | --- |
| Botão principal / vidro (`.button`, `.theme-toggle`, `.header-discord`) | **Pressionar** | Centro do próprio botão, com compressão vertical e leve expansão horizontal no clique | Texto adjacente, grade externa e alinhamento dos botões vizinhos |
| Botão `Ativar Go Live` (`.gui-viewer__toggle-btn`) | **Assentar** | Centro do botão ao alternar entre `Pronto` e `Ativo`; cor faz crossfade limpo | Coluna de ação, descrição e nota de escopo |
| Abas (`Proton Otimizado` / `Arquivo .conf` e `PlatformTabs`) | **Deslizar** | Contorno e contraste do botão ativo dentro do trilho | Dimensões do trilho, rótulos das demais abas e largura da coluna |
| Switch (`.gui-viewer__switch`) | **Comutar** | Pino circular sai da borda esquerda e desliza até a borda direita do trilho | Rótulo textual e altura da linha |
| Painel de status (`.gui-viewer__status-card`) | **Revelar** | Ponto indicador expande um halo suave ao ficar ativo | Bordas do cartão e posição da tag de status |
| Painel de aba (`gui-viewer__connection-panel`) | **Revelar** | Conteúdo entra a partir de `translateY(6px)` e `opacity: 0` | Cabeçalho do cartão e barra de abas |
| Modal de configurações (`.gui-viewer__settings-dialog`) | **Emergir** | Painel cresce a partir de `scale(0.96)` e `translateY(8px)` enquanto o fundo escurece | Janela da prévia e barra superior atrás do modal |
| FAQ Accordion (`FaqAccordion.vue`) | **Recolher** | Altura do corpo transiciona por `grid-template-rows: 0fr ↔ 1fr`; ícone gira suavemente | Pergunta, largura do item e divisória inferior |

---

## 2. A sensação em números

### Escala de altura e espaçamento de controles

Todos os botões e controles interativos seguem três alturas canônicas e espaçamento mínimo de **8px** entre controles adjacentes para evitar bordas grudadas ou imagens duplas:

| Token | Valor | Uso típico | Status |
| --- | --- | --- | --- |
| `--control-sm` | `32px` | Ações secundárias compactas dentro da prévia (`Importar`, `Testar`, ícones de chrome) | Confirmado |
| `--control-md` | `40px` | Botões pequenos (`.button--small`), switches e abas compactas | Confirmado |
| `--control-lg` | `48px` | Botões principais (`.button`), CTA do hero e gatilhos primários | Confirmado |
| `--control-gap` | `8px` | Espaçamento mínimo entre botões de vidro/superfície adjacentes | Confirmado |

### Superfícies e cores (sem ruído neon)

- **Tema claro (`html[data-theme='light']`)**: alternância limpa entre `#f7f6f3` (`--canvas`), `#ffffff` (`--surface`) e `#f1f0ee` (`--surface-muted`).
- **Tema escuro (`:root`)**: alternância neutra entre `#0f0f12` (`--canvas`), `#1a1a1f` (`--surface`) e `#232329` (`--surface-muted`).
- **Destaque semântico único**: verde suave `--go-bg` / `--ok-ink` para estado ativo e botão principal; sem brilho neon, sem linhas de grade de calibração e sem halos decorativos competindo com a interface.
- **Cabeçalho translúcido**: `backdrop-filter: saturate(180%) blur(20px)` sobre `--canvas` com alta opacidade para preservar contraste em rolagem.

### Curvas e durações

| Token | Valor | Aplicação | Status |
| --- | --- | --- | --- |
| `--ease-apple` | `cubic-bezier(0.22, 1, 0.36, 1)` | Entradas, trocas de aba, acordeões e modal | Sugerido |
| `--ease-spring` | `cubic-bezier(0.34, 1.36, 0.64, 1)` | Retorno tátil de botões e pino do switch | Sugerido |
| `--dur-press` | `120ms` | Compressão de toque/clique (`:active`) | Sugerido |
| `--dur-fast` | `180ms` | Hover, foco, transição de cor e pino do switch | Sugerido |
| `--dur-med` | `260ms` | Abertura/fechamento de acordeão, troca de painel e modal | Sugerido |
| `--dur-slow` | `420ms` | Entrada suave das seções principais (`.reveal`) | Sugerido |

### Física assimétrica de retorno ("gota d'água" sutil)

Para evitar sensação rígida sem parecer caricato, botões principais e de superfície aplicam leve diferença entre os eixos horizontal e vertical durante a pressão:

- **Em `:active`**: `transform: scale(1.015, 0.965)` *(sugerido)* com duração `--dur-press`.
- **Ao soltar**: retorna a `scale(1, 1)` com `--ease-spring` (`180ms`), dando resposta orgânica sem deslocar vizinhos.
- **Em `GuiViewer` (`gui-viewer__switch-thumb`)**: pino desliza com `--ease-spring` (`240ms`), simulando resposta mecânica limpa.

### Acessibilidade

- Todo movimento respeita `@media (prefers-reduced-motion: reduce)` removendo deslocamentos e reduzindo durações a `0.01ms`.
- Nenhuma animação bloqueia clique, foco por teclado ou leitura por leitor de tela.

---

## 2.1 Referências adotadas e descartadas

O site (`website/`) usa **Nuxt 3 / Vue 3** sem dependências pesadas de UI em runtime. Por isso, não instalamos pacotes React diretamente — adotamos apenas os padrões que elevam o produto e mantêm o visual sóbrio:

| Referência | Decisão | Onde vive no site |
| --- | --- | --- |
| **NumberFlow** | Adotado (nativo Vue/CSS) | `components/RollingNumber.vue` no `product-strip` da home (`tabular-nums`, rolagem vertical suave) |
| **Magic UI** | Adotado (nativo Vue/CSS) | `components/InstallCommand.vue` (morph `copy` ↔ `check` com `<Transition name="icon-pop">`, estado `.copy-button--copied`) |
| **Motion (layout)** | Adotado (nativo Vue/CSS) | Pill deslizante com `transform: translateX` em `components/PlatformTabs.vue` e abas de `components/GuiViewer.vue` |
| **Animate UI** | Adotado (nativo Vue/CSS) | Switch com leve *stretch* no `:active` e estado transitório `Conectando…` com spinner em `components/GuiViewer.vue` |
| **Bézier Easing** | Adotado | Tokens `--ease-apple`, `--ease-spring` e `--ease-exit` em `assets/css/main.css` |
| **Liquid Glass React** | Adotado com contenção | Apenas `backdrop-filter: saturate(180%) blur(20px)` e hairline especular sutil no `.site-header` e `.platform-tabs` (sem distorção/refração pesada) |
| **Affect UI** | Descartado | Biblioteca React genérica; quebraria a identidade enxuta do site |
| **dnd kit** | Descartado | Não há listas reordenáveis nem caso real de arrastar e soltar |
| **React Bits** | Descartado | Tipografia/fundos chamativos conflitam com a regra de zero ruído visual |

---

## 3. Verificação por quadros-chave

Antes de encerrar mudanças visuais em `website/`, inspecione pelo menos 6 estados reais no navegador (desktop e mobile):

1. **Hero em repouso** (claro e escuro): contraste limpo, sem brilho excessivo ao fundo.
2. **Cabeçalho e botões adjacentes**: verificar gap mínimo de `8px` entre `theme-toggle` e `header-discord`, sem bordas duplicadas.
3. **Prévia `GuiViewer` — estado `Pronto`**: alinhamento das duas colunas e botão `Ativar Go Live` com `>= 44–48px`.
4. **Prévia `GuiViewer` — estado `Ativo`**: badge e ponto de status atualizados sem deslocamento de layout.
5. **Prévia `GuiViewer` — troca de aba e modal `Configurações`**: entrada fluida sem tremor nas bordas (`backface-visibility`/transform estável).
6. **FAQ Accordion expandido e recolhido**: transição suave de altura sem corte de texto nem salto na página.
