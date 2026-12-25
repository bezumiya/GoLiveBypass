# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

Usuários de desktop (Windows x64 e Linux x64) usando o cliente nativo **Discord Phoenix** com Sunbird/QuickJS que desejam assistir ou transmitir lives com estabilidade de mídia e rota de rede isolada por aplicativo via Proton VPN / WireGuard.

## Product Purpose

Fornecer um túnel WireGuard/WireSock autônomo e isolado exclusivamente para o Discord Phoenix — sem afetar o restante da máquina e sem depender da GUI principal — com seleção automática de rota em duas etapas (ping + velocidade) ou seleção manual com medição de latência, feedback contínuo na interface do cliente e janelas nativas diretas e responsivas.

## Positioning

Diferente de plugins que dependem de IPC com um app Electron externo ou proxy legado no `app.asar`, o `goLiveBypass-sunbird` embute seu próprio motor nativo em Rust (`golive-sunbird-native`) carregado via FFI pelo runtime QuickJS do Sunbird, com isolamento por aplicativo (`WireSock` no Windows, namespace dedicado `golivebypass-sunbird` no Linux) e recusa explícita de assumir ou parar instâncias externas.

## Operating Context

- Ambiente alvo: Discord Phoenix (Windows x64 e Linux x64) sem acesso direto a DOM/WebView tradicional para formulários complexos em popups internos.
- Diálogos que exigem entrada de texto rica, streaming de progresso ou interação nativa rápida usam janelas nativas leves (GTK3 + Cairo no Linux, WinForms no Windows) coordenadas pela DLL/SO Rust.
- Logs sanitizados são persistidos estaticamente no diretório de dados (`golivebypass-sunbird.log`) e usados em relatos de bug enviados à API de produção (`bezumiya/GoLiveBypass`), sempre com redação de credenciais e chaves.

## Capabilities and Constraints

- Seleção automática em 2 etapas (`-auto-ping` + `-speed-test` via `proton-confgen -progress-json`, priorizando velocidade) com visualização em tempo real de etapas e rotas testadas.
- Seleção manual com ping prévio (`-route-catalog -auto-ping`), filtro por país/busca e ativação direta sem `-manual-probe` redundante.
- Automatic Stream Tunnel (`automaticStreamTunnel` ativo por padrão): retoma gateway antes de liberar `STREAM_CREATE`/`STREAM_WATCH`.
- No Linux, escalação de privilégio pede senha sudo uma vez por operação (preferindo `sudo -A` direto quando não há agente polkit gráfico rodando).
- Nunca vazar senhas Proton, tokens da API ou chaves privadas WireGuard em logs, stdout ou issues.
- Testes automatizados de regressão (Vitest, Rust unit tests e compilação/render de scripts embutidos) são obrigatórios para toda mudança.

## Brand Commitments

- Nome exibido: **GoLiveBypass by PDL**.
- Linguagem visual orientada ao tema escuro nativo do Discord Phoenix, com comunicação visual direta por ícones/cards vetoriais SVG, mínimo de texto em telas operacionais e ZERO emojis na UI.

## Evidence on Hand

- Cliente TS/QuickJS: `goLiveBypass-sunbird/src/index.ts`, `contracts.ts`, `bug-report.ts`, `stability.ts`.
- Motor nativo Rust + janelas nativas: `goLiveBypass-sunbird/native/src/lib.rs`, `prompt.rs`, `linux.rs`, `windows.rs`, `proton.rs`.
- Suíte de regressão existente: `goLiveBypass-sunbird/tests/sunbird-spike.test.ts` (12 testes) e 28 testes unitários Rust em `goLiveBypass-sunbird/native/`.

## Product Principles

1. **Intuitivo e direto:** cada fluxo (login, escolha manual, triagem automática, relato de bug) minimiza cliques e mostra estado vivo claro.
2. **Visual antes de prosa:** janelas de progresso e seleção comunicam etapas, métricas (`ms`, `Mbps`), bandeiras e status via vetores SVG e animações suaves em vez de blocos de texto.
3. **Isolamento seguro:** nunca alterar rede global do host, nunca vazar segredos e nunca assumir túneis externos.
4. **Agilidade sem sleeps ociosos:** eliminar esperas artificiais e sondagens redundantes entre escolha de rota, autorização e subida do túnel.
5. **Regressão coberta:** todo script embutido e contrato possui teste automatizado antes de chegar ao usuário.
