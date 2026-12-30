# Changelog

Todas as mudanças notáveis deste projeto são documentadas aqui. O formato segue
[Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o versionamento
segue [Semantic Versioning](https://semver.org/lang/pt-BR/).

## [2.0.25] - 2026-12-30

Versão estável que reúne os PRs #545, #546, #547, #549, #550 e #551:
- **Retomada automática da rota em uso** quando a medição falha com o bypass ativo (#550), sem deixar o Discord fechado (Windows) ou sem proteção (Linux).
- **Resiliência contra HTTP 403/429 do `speed.cloudflare.com`** na medição e no preflight via gateway do Discord (#547, #550).
- **Voz e vídeo do Discord Phoenix (`discord_media.exe`) e canais PTB/Canary/Development** sempre incluídos no túnel no Windows, inclusive com Sunbird (#551).
- **Suporte e detecção aprimorados para Sunbird / `discord-phoenix`** no `AllowedApps`, reabertura e instalador Windows (#545, #546, #549).

**Verificado:** `npm run typecheck:electron`, `npx tsc --noEmit`, `npm run check-bypass`, `go test ./...` em `tools/proton-confgen/`, `node --test tests/test-plugin-update-archive.mjs`, e `git diff --check`. **Não verificado:** execução ao vivo de roteamento real no Windows/macOS empacotado.

### Corrigido

- **"Otimizar rota" que falha com o bypass ligado volta para a rota de antes.** Para medir, o app desliga o túnel. Quando a medição falhava, ele continuava desligado até a pessoa ativar de novo. No Windows o Discord ficava fechado, e no Linux ficava aberto sem o bypass. Agora o app religa a rota que estava em uso e reabre o Discord, sem mudar a rota salva nem as preferências. Se ela também não subir, a mensagem conta as duas falhas. No Linux, a senha do `sudo` continua sendo pedida uma vez só. Cancelar o teste continua igual: quem estava com o bypass ligado fica sem ele até ativar de novo. O plugin e o app do Mac não tinham esse problema.
- **A recusa do site de medição não vira mais erro.** No fim de dezembro, o `speed.cloudflare.com` passou a responder HTTP 403 para parte das rotas gratuitas (#542). Quando ele recusava a maioria e nenhuma rota era medida, o teste terminava em erro, mesmo com uma rota boa salva. Agora a rota salva continua valendo e a tela diz que o site recusou o teste, sem mostrar a velocidade antiga como se fosse nova. Com o bypass desligado, quem não tem uma rota salva que sirva recebe uma escolhida sem medição, como em "Continuar sem medição". No plugin e no app do Mac a recusa ainda aparece como erro.
- **A verificação rápida não repete mais a rota recusada.** Ela testava de novo, uma por uma, todas as rotas que falhavam, até as que o site tinha acabado de recusar. Agora a rota que termina em HTTP 4xx fica fora dessa repetição, e as outras falhas continuam tendo a segunda chance. O plugin no Linux só recebe isso quando o helper embutido nele for refeito.
- **Windows: depois da medição, a rota fica e o cliente certo reabre.** A troca automática podia passar por cima da rota que tinha acabado de entrar. Ela contava como queda o Discord aberto à mão durante o teste, e também uma falha percebida logo antes dele. Um cliente que o app só encontra enquanto está aberto, como um portátil, não voltava depois da medição. E desativar pela bandeja logo depois de clicar em "Otimizar rota" podia deixar a janela mostrando o bypass como ativo.
- **O aviso "Nenhuma rota respondeu ao ping" só aparece quando é verdade.** Ele também aparecia quando as rotas respondiam ao ping e só a medição falhava, e tomava o lugar do resultado na tela.
- **Windows: a voz e o vídeo do Discord Phoenix passam pelo túnel também com o Sunbird.** O Phoenix usa um programa separado para a voz e o vídeo, o `discord_media.exe`. A lista do túnel tinha o `Discord.exe` pelo nome, mas o `discord_media.exe` só entrava quando o app achava a pasta do Phoenix. Com o Sunbird essa pasta pode não ser achada, e aí a voz e o vídeo saíam pela conexão normal enquanto o resto do Discord passava pelo túnel. No Phoenix do PTB, do Canary e do Development, que o Sunbird também instala, até o programa principal podia ficar de fora. Agora o `discord_media.exe` e o executável de cada canal entram pelo nome, em qualquer pasta. Vale para o Sunbird, para o Phoenix e para o Discord comum, porque o Phoenix oficial também se instala dentro da pasta dele. O plugin do Vencord e do Equicord não muda, porque roda no Discord comum, que não separa a voz em outro programa. O plugin do Sunbird usa uma lista própria, que ainda não leva o `discord_media.exe`. O standalone do Windows, que está pausado, continua com a lista fixa dele. **Não verificado:** o caminho completo num Windows de verdade, com o Sunbird e o túnel ligado.

## [2.0.24] - 2026-12-26

Versão estável que reúne os PRs #538 e #539 e adiciona suporte nativo ao **Discord Sunbird** na GUI (Windows e Linux): reabertura correta do Discord Phoenix/Sunbird quando ele estava em uso (#530, #537), clientes paralelos (Vesktop, Equibop, Legcord, Serein, RustCord, Sunbird) abertos soltos do app no Windows, fim do spam de recusas do `sudo` no journal do Linux (#532), e detecção/seleção/isolamento do Sunbird diretamente no seletor de cliente Discord.

**Verificado:** suíte `golive-gui` no Linux (`npm test`: 120/120 arquivos, incluindo `tests/proton.test.ts` após `npm run build:proton`), `npx tsc --noEmit`, `npm run typecheck:electron`, `npm run check-bypass`, `bash -n standalone/golivebypass-standalone.sh` e `node --test tests/test-plugin-update-archive.mjs` (2/2). **Não verificado:** execução ao vivo de ativação/roteamento real em Windows empacotado com `sunbird.exe` e macOS.

### Adicionado

- **Suporte ao Discord Sunbird na GUI (Windows e Linux).** O Sunbird passa a ser reconhecido na descoberta de clientes, listado no seletor **Cliente Discord** em Configurações e iniciado solto do app com isolamento no túnel (incluindo `Discord.exe` e `discord-phoenix.exe` no `AllowedApps` do Windows quando só o Sunbird é encontrado, e fallback de PID para `discord-phoenix` no namespace do Linux).

### Corrigido

- **Windows: o Phoenix volta quando era ele que estava aberto (#530, #537).** Ativar, trocar de rota, restaurar a internet ou sair do app reabria o Discord pelo `Discord.exe` da raiz, que abria o Discord comum mesmo com o Phoenix em uso. Agora o app confere qual dos dois está aberto antes de fechar e reabre o Phoenix pelo próprio executável, ou pelo Sunbird quando ele estava em uso, também com "Discord" escolhido na lista de clientes. A conferência não usa o PowerShell, que estourava o prazo nos logs dos dois relatos. O Discord comum continua abrindo pelo iniciador, inclusive com os dois abertos. O log diz qual executável foi aberto.
- **Windows: o Vesktop e os outros clientes não fecham mais junto com o app.** Quando era o GoLiveBypass que reabria o Vesktop, o Equibop, o Legcord, o Serein ou o RustCord, sair do app encerrava o cliente também, e a janela podia nem aparecer. Agora o cliente abre solto do app, sem a opção que podia esconder a janela. "Otimizar rota" também passa a reabrir o cliente que estava aberto, em vez do Discord.
- **Linux: as verificações em segundo plano não enchem mais o journal com recusas do `sudo` (#532).** Com o bypass ativo e o `sudo` pedindo senha, cada consulta automática ao túnel virava um erro no journal, cerca de 800 por hora. Depois de uma recusa, o app espera meia hora para tentar de novo, ou até a próxima operação com senha. Quem usa `sudo` sem senha continua lendo o túnel como antes. A sonda e o log também passam a separar a falta de permissão para consultar de um túnel inativo. Com o `sudo` liberado, o sumiço da interface WireGuard deixava o `--status --json` inválido e a janela dizia que o Discord não foi encontrado. Agora ela mostra o bypass ativo, e a troca automática de rota do Proton Free percebe a queda.

## [2.0.23] - 2026-12-23

Versão estável que consolida a linha `2.0.23-beta-1` a `2.0.23-beta-3` e os PRs #516, #521, #526, #527, #528, #529, #531 e #536: suporte a RustCord e Discord Phoenix (incluindo o reconhecimento por processo do Phoenix oficial no Windows) com seletor determinístico de cliente Discord; recuperação de sessão Proton corrompida (#522) e orientação acionável quando o antivírus bloqueia o helper Proton (#501); `wg setconf` resiliente a AppArmor em modo `enforce` e abertura do Discord nativo no Fedora/openSUSE Tumbleweed sob SELinux (#533); elevação via `pkexec` no plugin Linux sob `NoNewPrivs: 1` (Vesktop 1.7.3 / Electron 45) via `systemd-run --user`; e cobertura de CI para a suíte da GUI e testes do helper Proton.

**Verificado:** suíte `golive-gui` no Linux (`npm test`: 118/118 arquivos, 1706 passaram e 52 blocos exclusivos de Windows `runIf(win32)` pulados), `npx tsc --noEmit`, `npm run typecheck:electron`, `npm run check-bypass`, `npm run compile`, `node --test tests/test-plugin-update-archive.mjs` (2/2), `bash -n standalone/golivebypass-standalone.sh` e `go vet ./... && go test -race ./...` em `tools/proton-confgen/`. **Não verificado:** execução ao vivo de ativação/roteamento real em Windows empacotado (incluindo Phoenix fora da pasta padrão), macOS, Flatpak Linux e fallback de terminal sem agente Polkit.

### Corrigido

- **Plugin Linux: elevação via `pkexec` funciona mesmo quando o cliente Electron roda com `NoNewPrivs: 1`.** Clientes recentes baseados em Electron/Chromium (como Vesktop 1.7.3 / Electron 45) iniciam o processo principal com `NoNewPrivs: 1`, fazendo o kernel ignorar o bit `setuid` do `/usr/bin/pkexec` e falhar imediatamente com `exit 127` (`pkexec must be setuid root`) antes de abrir o diálogo do polkit. Agora `resolveCommandInvocation`, `resolveTerminalAuthorizationSpec` (`goLiveBypass/vpn-linux.ts`) e o relaunch nativo para o namespace (`goLiveBypass/native.ts`) detectam `NoNewPrivs: 1` via `/proc/self/status` (`isProcessNoNewPrivs`) e encaminham o `pkexec` pelo `systemd-run --user --collect --quiet --wait --pipe --` (reaproveitando a mesma ponte de sessão já usada dentro do namespace), além de reportar a dependência de `systemd-run` e orientar o usuário quando `NoNewPrivs` bloqueia a elevação. Lacuna: a GUI Linux e o standalone usam `sudo`/diálogo próprio fora do processo do Discord, não afetados por este fluxo.
- **Linux: `wg setconf` resiliente a perfil AppArmor em modo `enforce`.** Quando o perfil AppArmor do `wg` bloqueava a leitura do arquivo temporário do usuário em `/tmp` (`fopen: Permission denied`), a ativação e a troca de rota falhavam na GUI e no plugin Linux. Agora `wg_setconf_apply` (`standalone/golivebypass-standalone.sh`) e `linuxWireGuardSetconfCommand` (`goLiveBypass/vpn-linux.ts`) aplicam a configuração dentro de uma única execução elevada usando, em ordem: arquivo temporário `0600` criado atomicamente (`set -C`) em `/etc/wireguard/golive-<token>.conf` (recusando symlink e removido imediatamente e via `trap`), pipe anônimo em `/dev/stdin` e, como último recurso, o caminho original — sem alterar políticas AppArmor do sistema nem pedir senha extra. Se todas as tentativas falharem por permissão, o erro redige `PrivateKey`/`PresharedKey` e orienta o ajuste local em `/etc/apparmor.d/local/wg`. Lacuna: a variante local experimental `goLiveBypass-sunbird` não faz parte desta árvore.
- **Windows: o Discord Phoenix oficial aberto passa a ser reconhecido pelo processo.** Ele roda de `%LOCALAPPDATA%\Discord\phoenix-<versão>\Discord.exe`, sem pasta `resources`, e a descoberta por processo só aceitava `app-*` ou `resources`. Na instalação padrão a raiz já era achada pelo iniciador; a diferença aparece quando o Discord está em uma pasta que só o processo revela. O `Update.exe` dessa instalação também passa a ser procurado na raiz.
- **Sessão Proton corrompida não trava mais novos logins (#522).** Quando `proton-session.json` ficava corrompido (por exemplo, preenchido com bytes nulos após queda de energia), o `proton-confgen` falhava ao ler o cache mesmo em um login novo com senha (`-login-only`), impedindo conectar qualquer conta. O `SessionStore` agora faz `Sync()` antes do `Close()` na escrita atômica, classifica erros de desserialização em `CorruptSessionError` (`INVALID_SESSION`) e remove o arquivo regular corrompido antes de autenticar com senha (mantendo a recusa a symlinks).
- **Mensagem acionável quando o antivírus bloqueia o componente Proton (#501).** Erros `spawn UNKNOWN` / `EACCES` / `EPERM` ao iniciar o `proton-confgen` passam a orientar o usuário a extrair o aplicativo fora de `Downloads`/`Temp` e conferir o Histórico de proteção do antivírus, em vez de acusar erro de rede.
- **Linux: o Discord nativo passa a abrir com o bypass no Fedora e no openSUSE Tumbleweed (#533).** Com o SELinux ativo, a ativação falhava com `exec of "/usr/bin/sudo" failed: Permission denied`. O Discord nativo abre num serviço temporário do systemd, e o SELinux não deixa um serviço que começa pelo `ip` executar o `sudo`. Agora o serviço começa pelo `env`, que chama o `ip`. O Discord em Flatpak abre por outro caminho e não tinha o problema.

### Adicionado

- **Suporte a RustCord e Discord Phoenix + seletor determinístico de cliente Discord (#520).** Traz para a `main` as melhorias da `v2.0.23-beta-2`: descoberta e isolamento de clientes nativos (`RustCord` e `Discord Phoenix`) no Windows e no Linux, além do seletor **Cliente Discord** em Configurações e da prioridade automática ao cliente que já estava aberto, evitando abrir dois clientes ao mesmo tempo.

### Infra

- **A suíte da GUI e os testes do helper Proton rodam em todo PR.** Até aqui nenhum workflow rodava os testes do `golive-gui` em PR, e o `build-gui.yml` só testa 4 arquivos, na release. O novo `gui-tests.yml` roda no Linux, em PR e em push na `main` que mexem na GUI, no plugin, no standalone ou no helper: `tsc`, `typecheck:electron`, `check-bypass` e o `vitest` inteiro, com o Go instalado para os testes do `proton.test.ts` não serem pulados. Um segundo job roda `go vet` e `go test -race` em `tools/proton-confgen`, cujos testes não entravam em nenhum CI. Só leitura e sem segredo. Para o workflow nascer verde, os testes que copiavam o `/bin/sleep` como processo falso passam a copiar o `/bin/bash`, porque no Ubuntu 26.04 o `sleep` é o coreutils em Rust e sai na hora quando tem outro nome, e um teste do `routeprobe` deixa de ter corrida no `-race`.

- **Os testes do AST que rodam o PowerShell também rodam em PR, no Windows.** São os testes que só existem no Windows e que o job do Linux pula. Um job no `windows-latest` passa a rodá-los, com prazo padrão de 30 s para os que não têm prazo próprio, porque um deles chegou a 7 s no runner. Por enquanto, uma falha nesse job deixa o check dele vermelho, mas não derruba o run. O runner roda como administrador: os 3 testes que só rodam sem elevação se pulam ali, e dois testes da pasta do perfil do serviço passam a pôr o dono explícito na preparação, porque elevado o Windows dá o que é criado ao grupo Administradores.

## [2.0.22] - 2026-12-11

Versão estável que consolida a linha `2.0.22-beta-1` a `2.0.22-beta-5` e os PRs #512 e #514: o túnel automático para lives no Windows, com o perfil do serviço WireSock protegido em `%ProgramData%` e ACL restrita; a correção da ativação no PowerShell 5.1 e os achados da revisão do AST; o aviso de reinício do Discord quando a janela nova roda sobre o processo principal anterior; e relatos com descrição obrigatória e sem os campos `wg_*` no Windows. O detalhe de cada beta está nas seções abaixo.

**Verificado:** suíte `golive-gui` no Linux (1633 testes no branch do #512 e 1672 no do #514), `typecheck:electron` e checagem de tipos do plugin. **Não verificado:** a execução real no Windows das ACLs do perfil do serviço WireSock, da migração e da troca de perfil, e o toast/painel do aviso de reinício num Discord real.

### Corrigido

- **Relatos de bug com o que precisa para investigar.** Das 10 issues abertas que vieram pela API de relatos (#485 a #511), 3 chegaram sem nenhuma descrição, só com o título (#499 "de novo", #502 "nao onsigo abrir" e #505) e a tabela técnica. O formulário da janela principal passa a exigir os **Detalhes** (pelo menos 10 letras) além do resumo, e a janela de diagnóstico não envia mais o texto de exemplo no lugar do relato.
- **Windows: os campos `wg_*` saem do relato.** Com o WireSock direto não existe `wg.exe`, então `wg_handshake_ha_s`, `wg_rx_kb` e `wg_tx_kb` saíam sempre `indisponivel` e `wg_erro` dizia `spawn wg ENOENT` (no #510, até uma mensagem do Linux, "precisa root ou sudo sem senha"). Os dados reais do túnel no Windows continuam nos campos `wiresock_*`. No Linux nada muda. O app também deixa de tentar ler o `wg` no Windows ao montar o relato.
- **Plugin: aviso para reiniciar o Discord quando a atualização ainda não chegou ao processo principal.** A atualização baixada é aplicada na abertura seguinte do Discord pelo processo principal que já estava carregado, e ele continua na versão anterior até o Discord ser reiniciado por completo. A janela recarregada nesse meio tempo roda a versão nova sobre o processo principal antigo. Num teste da 2.0.22-beta-5 vindo da 2.0.21 pelo updater, a opção do AST apareceu, mas o processo principal ainda era o da 2.0.21, sem a preparação do túnel, e a live saiu direta, sem aviso. Agora o processo principal informa o build que carregou, e o plugin compara com o da janela pelo `BUILD_TIMESTAMP`, que o Vencord e o Equicord gravam igual em todos os arquivos de um mesmo build. A versão não serve para isso, porque as duas constantes `PLUGIN_VERSION` são trocadas à mão e já ficaram diferentes numa mesma release, como na 2.0.17, e o aviso apareceria para sempre. Quando os builds diferem, ou quando o processo principal é de uma versão sem essa informação, um toast pede o reinício com o botão **Reiniciar Discord**, e o mesmo aviso aparece no topo do painel do plugin. No Vencord e no Equicord que só mostram toast de texto, o texto aponta para esse botão. A live com o AST marcado e sem a preparação do túnel no processo principal continua saindo na hora pela conexão atual, agora com um aviso de reiniciar, uma vez por início do plugin. Os avisos só falam do AST quando é o processo principal que o deixa desligado. No modo Proton sem a conta, a live sai sem o AST de qualquer jeito, e o aviso na live não aparece. Nada reinicia o Discord sem o clique.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a comparação dos builds, com o processo principal sem a informação nova, de outro build, do mesmo build, com erro e sem resposta. O aviso do início aparece uma vez por início do plugin, com a consulta do updater pendente ou não, e não aparece com o plugin parado antes da resposta. O texto só fala do AST quando é o processo principal que o deixa desligado, e não sem a conta Proton, com a opção desmarcada ou no Linux. O toast e o aviso do painel são renderizados nos testes com hooks simulados: o reinício só sai do clique, o **Depois** só dispensa, e o toast some com o plugin parado. O aviso na live aparece uma vez por início do plugin, também quando a mesma live é reenviada depois dos 3 s em que um texto igual não se repete, e não aparece no modo Proton sem a conta. Cada uma dessas partes foi tirada ou trocada no código, uma de cada vez, em 22 mudanças, e a cada vez algum desses testes falhou. O `index.tsx` passou por uma checagem manual de tipos com os módulos do Vencord simulados, sem erro novo. **Não verificado:** o aviso e o botão num Discord real, no Vencord e no Equicord, e a passagem real da 2.0.21 para esta versão.

## [2.0.22-beta-5] - 2026-12-06

Beta de correção do plugin no Windows. A pasta do perfil do serviço WireSock no
`%ProgramData%` passa a ser criada já com as regras de acesso, em vez de herdar
as do ProgramData quando a publicação falhava no meio, e o perfil é publicado
como arquivo novo. Sair da conta Proton apaga também a cópia do perfil no
ProgramData e o serviço que lê essa cópia, com aviso no painel quando o UAC é
recusado.

### Alterado

- **Plugin no Windows: sair da conta Proton apaga também a cópia do perfil no ProgramData.** No Windows, o serviço WireSock do plugin lê uma cópia do perfil em `%ProgramData%\GoLiveBypass`, gravada na ativação pelo painel e pelo AST. Agora sair da conta Proton apaga essa cópia junto com o perfil do plugin e o registro da publicação e desativa o serviço que lê essa cópia até a próxima ativação da VPN. Apagar a cópia pede um UAC, só quando ela existe, e o script confere a pasta antes. Para responder a esse UAC, o prazo é o mesmo da publicação. Se o UAC for recusado, o logout termina mesmo assim, com o aviso de que a cópia não foi apagada, e o serviço fica como estava. Com um arquivo WireGuard próprio, o logout continua sem mexer nos perfis, e no Linux nada muda.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para o logout no modo Proton. Ele pede a remoção da cópia e apaga o perfil do plugin e o registro da publicação. Com o UAC recusado ou com falha, o logout termina com o aviso. Com o arquivo WireGuard próprio e no Linux, a remoção não é pedida. Com a rede ativa ou quando a sessão não é apagada, não há UAC. Há testes novos também para o pedido da elevação, com o prazo dela, e para o aviso no toast de sucesso do painel. O UAC só é pedido quando o script sem elevação acha a cópia, e a elevação roda o mesmo script. Os dois comandos do logout ficam abaixo do limite de 32.767 caracteres do Windows. Checagem manual de tipos estrita de `vpn-controller.ts`, e o `index.tsx` passou por uma checagem manual de tipos com os módulos do Vencord simulados, sem erro novo. Fora da suíte, no Windows 11 com o PowerShell 5.1 e sem elevação, a função da remoção numa pasta temporária devolve 0 quando não há cópia e a saída que leva ao UAC quando há, também quando o usuário não pode listar a pasta nem ler a cópia. Com a elevação simulada, ela só apaga a cópia com a pasta no estado da publicação, e uma pasta fora desse estado é recusada sem mexer na cópia. O script inteiro, rodado sem elevação, sai sem pedir o UAC no caminho que o plugin usa quando a cópia não existe, e recusa um caminho fora do ProgramData do sistema. A conferência da elevação e a da pasta foram tiradas da remoção uma de cada vez, e a cada vez algum desses testes falhou. **Não verificado:** o logout real no Windows, com o UAC aceito e recusado, e o aviso no painel. A desativação do serviço de verdade pede elevação.

### Corrigido

- **Plugin no Windows: pasta e perfil do serviço do AST no ProgramData.** O script elevado que publica o perfil do serviço WireSock criava a pasta `%ProgramData%\GoLiveBypass` quando ela não existia e depois aplicava as regras de acesso. Quando ele falhava antes das regras, como no [#506](https://github.com/bezumiya/GoLiveBypass/issues/506), a pasta ficava com as permissões herdadas do ProgramData, e a publicação seguinte reaproveitava essa pasta. Agora a pasta só é reaproveitada no estado em que a publicação a deixa, com o perfil dentro. Fora dele, ela é renomeada, com um nome terminado em `.old`, e a pasta nova é criada com as regras numa operação só, num nome temporário, e só depois recebe o nome `GoLiveBypass`. A pasta renomeada só é apagada se já estiver vazia, e nada dentro dela é apagado. O perfil passa a ser sempre um arquivo novo, gravado com as regras num nome temporário e depois renomeado para o nome do perfil, com o serviço parado. O SHA-256 é conferido nos mesmos bytes que o script grava. Quando o serviço já lê a cópia, ele fica desativado enquanto a pasta e o perfil são trocados e só volta ao início manual depois de o perfil ser gravado. Um serviço registrado com outro perfil não é desativado. O script também passa a usar a pasta ProgramData do sistema, que ele pede ao Windows, e recusa um caminho para o perfil fora dessa pasta. A retomada sem UAC passa a conferir se a cópia do perfil ainda está no ProgramData, e sem ela o perfil é publicado de novo. Depois de atualizar, a primeira live com o AST publica o perfil de novo, com o UAC da publicação, mesmo sem mudança nele, porque o registro da publicação anterior deixa de valer. A ativação pelo painel já pedia esse UAC.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a ordem do script e para a pasta do sistema. O script confere o perfil do plugin, o caminho e a pasta antes de parar o serviço, grava o perfil depois e só então reativa o serviço. O texto das funções da pasta fica fixo num teste que roda no Linux, porque os testes do Windows só rodam à mão. Há testes novos também para o registro da publicação: o de uma versão anterior leva a uma nova publicação, e a falta da cópia do perfil no ProgramData também. Checagem manual de tipos estrita de `vpn-windows.ts`, sem erro novo. O comando da publicação com UAC passa de cerca de 21 mil para 27 mil caracteres, e o do processo elevado, de 20 mil para 25 mil, abaixo do limite de 32.767 do Windows. Fora da suíte, no Windows 11 com o PowerShell 5.1 e sem elevação, os testes que rodam as funções da pasta e do perfil numa pasta temporária passam. A pasta nova sai com o dono e as regras, também numa pasta em que o usuário não pode pôr o dono depois de criar. A que está no estado da publicação, com o perfil, é reaproveitada só com as regras dela, e as outras são trocadas por uma nova. O perfil é um arquivo novo, com as regras dele, e uma falha ao criá-lo deixa o anterior no lugar. O caminho só é aceito quando é o do ProgramData do sistema. A função que desativa o serviço, rodada com a consulta e a mudança do serviço simuladas, só o desativa quando ele lê a cópia. Nesses testes o dono é o próprio usuário, porque sem elevação ele não pode ser o grupo dos Administradores. As conferências da pasta e do perfil, a do serviço antes de desativá-lo, a troca das regras na pasta reaproveitada, a criação da pasta e do perfil já com o dono, a ordem da gravação do perfil, a limpeza do nome temporário do perfil e a comparação do caminho foram tiradas ou trocadas no script, uma mudança de cada vez, e a cada vez algum desses testes falhou. **Não verificado:** a publicação real com UAC, com os Administradores e o SYSTEM como donos, o reaproveitamento da pasta que uma versão anterior deixou e o AST no Equicord. A desativação e a reativação do serviço de verdade pedem elevação.

## [2.0.22-beta-4] - 2026-12-05

Beta de correção da 2.0.22-beta-3. Corrige a ativação da VPN no Windows
PowerShell 5.1, que falhava ao criar as regras de acesso do perfil do serviço, e
os achados da revisão do AST. Com o AST ligado, a live segue pela conexão atual
quando o túnel não fica pronto, o UAC recusado não conta mais como permissão dada
e a pausa do túnel acontece quando a própria live termina. Desativar o plugin nas
configurações deixa de depender do reinício do Discord, e a revogação da
permissão alcança a de uma sessão anterior.

### Corrigido

- **Plugin no Windows: prazo da worker do AST adiado pelo painel.** As leituras do WireSock e os comandos do AST rodam numa worker à parte, que é encerrada se passar do prazo. Desde a 2.0.22-beta-1, cada pedido novo somava os tempos da fila a esse prazo. Com o painel aberto, que pede o status a cada 5 segundos, ele nunca vencia. Se a worker travasse, num `powershell.exe` que não termina por exemplo, o status parava de atualizar, e ativar ou desativar a VPN e preparar a live ficavam esperando sem fim. Agora o prazo é o do pedido em execução mais 2 segundos, e só uma resposta o renova, para o pedido seguinte. A worker travada é encerrada nesse tempo. As leituras que esperavam por ela rodam no processo do Discord, como antes da worker, e as seguintes vão para uma worker nova. Uma resposta que chega enquanto o Discord está ocupado não é mais dada como interrompida. Leituras iguais que esperam no fim da fila passam a ser atendidas juntas, para o status do painel não se acumular na frente dos comandos do AST. A GUI e o Linux não usam essa worker.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para o prazo que leituras novas não adiam, a resposta que renova o prazo só para o pedido seguinte, inclusive um comando de 120 segundos atrás de uma leitura, e as leituras iguais na fila. Com a worker real, também uma resposta que chega durante uma pausa da thread principal e uma leitura já começada pela worker, que não é compartilhada. Checagem de tipos estrita de `vpn-snapshot-worker.ts`. **Não verificado:** uma worker travada de verdade no Windows e se a thread principal do Discord continua livre quando a worker é encerrada nesse estado.

- **Plugin no Windows: motivo dos erros dos comandos do AST no log.** Quando falhava um comando do WireSock que roda na worker do AST, como a pausa do serviço ou a retomada sem UAC, o log não trazia o motivo, só a linha de comando. Desde a 2.0.22-beta-1, a worker descartava o stderr, onde os scripts escrevem o motivo antes de sair. Agora ela guarda o fim do stderr, e o log mostra o motivo com o código de saída, por exemplo "[powershell.exe exit=2] Falha ao solicitar parada do serviço WireSock". Quando o PowerShell manda o stderr em CLIXML, ficam só os registros de erro e o texto do script. O progresso e os avisos que o Start-Service repete a cada 2 segundos enquanto o serviço não sobe ficam de fora, para não empurrar o motivo para fora do log. O detalhe continua com até 500 caracteres e, quando passa disso, fica com o começo e o fim. A linha de comando continua fora do log e do painel, e o painel mostra as mesmas mensagens de antes. O script que roda elevado pelo UAC continua sem trazer o motivo ao log, como antes da worker.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a worker real, que devolve o fim do stderr à parte e a mensagem só com o comando, e para o motivo chegando ao log em texto simples e em CLIXML, sem progresso, avisos, informação, verbose e debug, inclusive na captura real de registros de erro que a GUI fez numa VM, num stderr maior que o corte do log e num timeout. Com a worker real e um script de várias linhas, o motivo chega ao log e o script não. Checagem de tipos estrita de `vpn-snapshot-worker.ts` e `vpn-windows.ts`. **Não verificado:** no Windows real, o stderr do PowerShell 5.1 em cada comando, onde o texto do script cai no meio do CLIXML e os acentos, que o PowerShell escreve na página de código do console.

- **Plugin no Windows: comando do AST sem resposta da worker.** Desde a 2.0.22-beta-1, os comandos do AST e a consulta de versões do SDK do WireSock rodam numa worker à parte. Quando ela não respondia, por não poder ser criada, por parar no meio ou por ser encerrada no prazo, a consulta dava o SDK como ausente, e a ativação baixava o instalador e desinstalava e reinstalava um WireSock que funcionava, com UACs a mais. A permissão do AST e a revogação nem rodavam. Agora, sem a worker, os comandos voltam a rodar no processo do Discord, como antes dela, mas com `execFile` assíncrono, e um prazo de reserva libera um processo que nem o timeout encerra. A leitura do status que volta ao processo ganha o mesmo prazo. As consultas, como a de versões e a do usuário do Windows, rodam de novo no processo, uma vez, quando a worker para no meio. Um comando que muda o Windows não se repete, porque pode já ter rodado, e não leva a outro UAC: a retomada sem UAC que fica sem resposta falha em vez de publicar o perfil de novo, e a permissão do AST e a revogação não pedem elevação por causa dela. A consulta de versões sem resposta interrompe a ativação com "Não consegui conferir o WireSock instalado", sem reinstalar nada, e o prazo dela passa de 5 para 15 segundos, para caber um PowerShell frio. O código do erro vai para o log, e o aviso mostra só o texto.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para o comando sem worker rodando no processo com o `execFile` real: a saída com os timers do Discord atendidos, a entrada fechada, o código de saída com o motivo do stderr, o timeout e um processo que ignora o encerramento, liberado pelo prazo de reserva também na leitura do status. Também para o comando interrompido, que não se repete, a consulta interrompida, que roda de novo uma vez, a permissão do AST sem worker, sem nenhum `execFileSync`, a varredura que falha sem resposta e só descarta o par com uma resposta do PowerShell, e a retomada, a permissão do AST e a revogação, que não pedem UAC quando a worker para. Checagem de tipos estrita de `vpn-windows.ts` e `vpn-snapshot-worker.ts`. **Não verificado:** no Windows real, se a worker pode deixar de ser criada no Discord, o custo de criar o PowerShell na thread principal quando ela falta, o PowerShell 5.1 com a entrada fechada e o timeout do `execFile`, que no Windows sai com código 1.

- **Plugin no Windows: UAC recusado contado como sucesso.** O comando com que o plugin pede o UAC para dar a permissão do AST no serviço WireSock, para revogá-la e para parar o serviço e os processos do WireSock não tratava a falha do Start-Process. Com o UAC recusado, o PowerShell seguia para o fim do comando e saía com 0, então a recusa contava como sucesso. Com o AST, recusar a permissão fazia o plugin seguir como se ela tivesse sido dada, e a pausa do túnel depois da conexão da live falhava. Ao ativar a VPN do plugin pelo painel com o túnel da GUI ligado, recusar o UAC que para o serviço da GUI levava a outros UACs, para encerrar cada processo, até o aviso de que a instância anterior não encerrou. Agora a recusa sai com 1223, o código do Windows para ela, e vai para o log como "elevação do WireSock recusada no UAC". Outras falhas da elevação vão para o log com o código de saída. A permissão do AST recusada deixa de contar como concedida, a revogação recusada deixa de contar como feita e a ativação pelo painel para na hora com "O Windows não autorizou encerrar a instância anterior do GoLiveBypass".

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a permissão do AST e a revogação com o UAC recusado, aceito e com outra falha, para o formato do comando elevado, para a preparação da live com a permissão recusada ou com falha e para a parada do serviço da GUI com o UAC recusado, sem taskkill depois. Checagem de tipos estrita de `vpn-windows.ts` e `vpn-controller.ts`. Fora da suíte, no Windows 11 com o PowerShell 5.1 em português, os testes que rodam o comando com o Start-Process trocado por uma função do teste passam. O UAC recusado sai com 1223, também quando só o código vem numa mensagem em outro idioma, outra falha sai com 1, e o código do programa elevado é repassado. Na forma anterior, sem o try, o UAC recusado sai com 0. **Não verificado:** no Windows real, o UAC recusado de verdade, em inglês e em português, e o código do programa elevado devolvido pelo Start-Process.

- **Plugin no Windows: leitura que falha depois de retomar o serviço.** Ao transmitir ou assistir com o AST depois de uma pausa, o plugin retoma o serviço WireSock sem UAC e lê o estado dele no mesmo comando. A leitura ficava fora do tratamento de erro da retomada, então um erro passageiro do WMI logo depois de o serviço voltar fazia o comando sair com erro, e a retomada que tinha funcionado contava como falha. O plugin então publicava o perfil de novo, com um UAC inesperado ao começar a live, e, se o usuário aceitasse, parava e reiniciava o túnel que já tinha voltado. Se o erro do WMI continuasse, a preparação da live falhava com o aviso genérico de permissão de administrador, com o serviço já ligado. Agora a leitura tem um bloco próprio no comando, e a falha dela só deixa o comando sem a leitura. Sem ela, ou com ela incompleta, o plugin confirma o estado com a inspeção que repete leituras incompletas. Se o serviço ainda não se confirmar, a preparação falha sem UAC, com "O serviço WireSock não confirmou o perfil do plugin após a ativação". Com o estado do WireSock ainda desconhecido, a falha mantém o lock, pede recuperação manual e avisa que a rede não foi restaurada, como descreve a entrada sobre outro WireSock mais abaixo. O gatilho é raro e não foi reproduzido.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para o script da retomada, com a leitura depois do catch dela, num try que não sai do script, para o comando da retomada sem a leitura anexada e para a confirmação depois da retomada. Com a leitura vazia ou incompleta, uma inspeção nova confirma o serviço sem publicar de novo, e sem confirmação a retomada falha também sem publicar. Checagem de tipos estrita de `vpn-windows.ts`. Fora da suíte, no Windows 11 com o PowerShell 5.1, o script da retomada com o Get-CimInstance e o Start-Service trocados por funções do teste sai com 0 e sem a leitura quando o WMI falha depois do Start-Service, e com 1 na retomada recusada, sem iniciar o serviço. Com a leitura anexada como antes, o mesmo caso sai com 1 depois do Start-Service. **Não verificado:** no Windows real, as falhas do WMI logo depois do Start-Service.

- **Plugin no Windows: aviso de perfil WireSock ocupado.** Antes de publicar o perfil no serviço WireSock com UAC, o plugin confere de novo se o serviço não ficou com outro perfil e se o estado dele pode ser lido. Desde a 2.0.22-beta-1, essa conferência ficava dentro do tratamento de erro da ativação, que troca qualquer erro pelo aviso genérico "Não foi possível configurar/iniciar o serviço WireSock. Confira a permissão de administrador e os logs". Se outro WireSock subia com outro perfil durante a ativação, depois da primeira conferência, ou se a leitura do estado não se completava, o painel e o aviso da live mostravam esse texto, que fala de permissão de administrador, e não o motivo. Agora a conferência fica fora desse tratamento, e a ativação volta a falhar com "O serviço WireSock já está registrado com outro perfil", com o pedido para desativar o outro, ou com "Não foi possível confirmar o estado do serviço WireSock". As falhas da retomada sem UAC e da publicação continuam com o aviso genérico, e o motivo de uma retomada que falha passa a ir para o log. A exceção é a falha por outro WireSock ativo, que tem aviso próprio, descrito mais abaixo.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos que rodam a conferência real dentro da ativação. Com outro perfil no serviço, depois de uma retomada que falhou e na ativação pelo painel, e com o estado desconhecido antes de publicar um perfil novo, o usuário recebe a mensagem da conferência, sem publicação nem UAC e sem mexer no registro do perfil publicado. Com a retomada e a publicação falhando, o log leva os dois motivos e o usuário recebe o aviso genérico. Checagem de tipos estrita de `vpn-windows.ts`. **Não verificado:** no Windows real, o aviso no painel com outro WireSock subindo durante a ativação.

- **Plugin no Windows: pausa do AST que falha sem pedir a parada.** Depois que a live conecta, o AST pausa o túnel parando o serviço WireSock sem UAC. Quando a pausa nem chegava a pedir a parada, porque o Windows negou o `sc stop` ou o serviço estava com outro perfil, o plugin ainda esperava o serviço parar, com 20 leituras do estado em 10 segundos ou mais, e só então mostrava o aviso de falha. Nesse tempo, começar outra live ou usar **Restaurar rede** ficava esperando a pausa terminar. Agora o script da pausa diz se pediu a parada. Se não pediu, o plugin não espera o serviço parar e responde na hora. Se pediu e o serviço não parou no prazo, segue esperando como antes, porque uma parada lenta ainda pode terminar. Com outro WireSock no serviço, o aviso continua dizendo que é um WireSock externo.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a pausa que não pediu a parada, com uma leitura só e sem espera, também com outro perfil no serviço, para a que pediu, que segue lendo o estado até o serviço parar, e para o formato do script. Checagem de tipos estrita de `vpn-windows.ts`. Fora da suíte, no Windows 11 com o PowerShell 5.1, o script com o `sc.exe` e o serviço trocados por funções do teste sai com 2 quando o `sc stop` é negado ou o serviço usa outro perfil, e com 1 quando a espera se esgota. Sem a correção, os dois primeiros casos saem com 1. **Não verificado:** no Windows real, o `sc stop` negado e a espera esgotada com um serviço de verdade.

- **Plugin no Windows: pausa do AST que falha com o túnel ainda ativo.** Quando a pausa do túnel depois da conexão da live falhava, por exemplo com o `sc stop` negado ou com o serviço WireSock demorando a parar, o painel passava a dizer que a rede precisava de recuperação manual. O túnel continuava ativo e a call seguia na VPN, mas o watchdog que confere o túnel ficava desligado até a próxima live. A causa é que a pausa usa a mesma parada do **Restaurar rede**, que desliga o watchdog no começo e marca recuperação manual quando a limpeza falha. Agora, quando a pausa falha, o plugin lê o estado do WireSock de novo. Com o túnel próprio ainda ativo e o lock deste Discord, a VPN segue ativa, com o watchdog, e o aviso diz que a call continua na VPN e que **Restaurar rede** volta à conexão direta. Nesse caso o **Restaurar rede** pode pedir o UAC para parar o serviço. A pausa não é tentada de novo nessa live, e a próxima live confere de novo a permissão do AST sem reiniciar o túnel. Se o serviço só para depois, o watchdog percebe, o painel mostra a VPN inativa e a próxima live retoma o túnel. Se a nova leitura já mostra o serviço parado, a pausa conta como feita. Com a leitura desconhecida, outro WireSock ativo ou o lock com outra instância, continua a recuperação manual.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a pausa que falha com o túnel próprio ativo, que segue ativo com o lock e o watchdog, para a live seguinte, que confere a permissão de novo sem reiniciar o túnel, para a parada que termina depois e que o watchdog percebe, para a nova leitura que já mostra o serviço parado e para a leitura desconhecida, outro WireSock e o lock com outra instância, que ficam na recuperação manual. Checagem de tipos estrita de `vpn-controller.ts`. **Não verificado:** no Windows real, a pausa negada pelo Windows, a que esgota o prazo do serviço, o aviso na live e o UAC do **Restaurar rede** depois dela.

- **Plugin no Windows: live cancelada durante o UAC do AST.** **Restaurar rede**, desativar o plugin e ações do painel VPN como Ativar cancelam a live que o AST ainda está preparando. Quando **Restaurar rede** ou uma dessas ações chegava com o UAC da permissão do AST aberto, a resposta do UAC seguia valendo para a live. Aceito o UAC, a live era enviada mesmo assim, com o aviso "AST: conectando a live", e só depois a ação pedida rodava. Recusado, aparecia o aviso para autorizar o controle do serviço WireSock. Com a ativação do túnel acontecia algo parecido: se ela falhava depois do cancelamento, o aviso da live mostrava o erro dela. A preparação usava essas respostas sem conferir se tinha sido cancelada no meio. Agora, depois do UAC da permissão e depois da ativação, mesmo quando ela falha, a preparação confere se foi cancelada ou se o plugin foi desativado. Nesse caso a live é descartada sem aviso, como já acontecia com um cancelamento antes dessas etapas. A permissão aceita nesse meio não fica marcada como pronta, e a live seguinte a confere de novo.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para Restaurar rede, a desativação do plugin e o plugin desligado nas configurações chegando com o UAC da permissão do AST aberto, com o UAC aceito ou recusado depois, e durante uma ativação que falha. Nos nove casos a preparação volta descartada e sem erro, e nos casos do UAC a live seguinte confere a permissão de novo. Sem a correção, esses testes falham. Com o UAC aceito, a preparação voltava como sucesso e, com ele recusado, com o aviso da permissão. Checagem de tipos estrita de `vpn-controller.ts`. **Não verificado:** no Windows real, o cancelamento com o UAC aberto e o que a live mostra nesse caso.

- **Plugin no Windows: serviço do plugin ligado ao lado de outro WireSock.** Ao ativar a VPN, pelo AST ou pelo painel, o plugin decide iniciar o serviço WireSock por uma leitura feita antes, e na publicação com UAC essa leitura pode ter bem mais tempo, porque o UAC pode ficar aberto. Se outro WireSock subia nesse meio, como o serviço WireSock Pro ou outro `wiresock-client.exe`, a retomada sem UAC e o script elevado iniciavam o serviço do plugin mesmo assim. A leitura depois do início via os dois, a ativação falhava com "O serviço WireSock não confirmou o perfil do plugin após a ativação" e o plugin soltava o lock e dava a VPN como inativa, com o serviço dele ainda ligado e sem o watchdog. O **Restaurar rede** também não o parava, porque a leitura tinha um WireSock alheio. Com o túnel da GUI, a nova tentativa da ativação parava o túnel dela e iniciava o serviço do plugin de novo. Agora a retomada e o script elevado conferem outro WireSock logo antes do início e logo depois dele. Com outro WireSock ativo antes do início, o serviço do plugin não é iniciado. Se ele aparece depois, o script para de novo o serviço do plugin, desde que o serviço ainda tenha o comando do plugin. Nos dois casos a ativação falha com "Outro WireSock está ativo. Desative-o antes de usar a VPN do plugin", e não com o aviso genérico de permissão de administrador, e a retomada não passa à publicação com UAC, que encontraria o mesmo WireSock. Se o serviço do plugin não para, ou se a leitura depois do início ainda o mostra ao lado de outro WireSock, a ativação mantém o lock, pede recuperação manual e avisa "Outro WireSock está ativo, e o serviço do plugin ficou ligado ao lado dele. Desative o outro WireSock e use Restaurar rede". Uma ativação que pode ter ligado o serviço sem se confirmar, como a retomada ou a publicação que ficam sem resposta da worker, também soltava o lock quando o estado do WireSock era desconhecido. Agora o plugin tenta parar o serviço e, se o estado continua desconhecido, mantém o lock e pede recuperação manual. O início automático do AST, a reativação depois de otimizar a rota e a volta à rota anterior depois de uma troca que falha também deixam de parar o túnel da GUI quando ele aparece durante a ativação. Só Ativar no painel e aplicar uma rota escolhida, que reiniciam o Discord, ainda fazem isso.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para os códigos de saída da retomada e do script elevado, que dão o aviso de outro WireSock sem publicar de novo, para a leitura depois do início com o serviço do plugin ao lado de outro WireSock, para a retomada e a publicação sem resposta da worker, que avisam que o serviço pode ter subido, para o texto dos dois scripts, com as conferências em volta do único início, a parada de volta só depois de conferir o comando do serviço e o perfil de cada processo comparado como texto, como na leitura do plugin, e para o controlador, que mantém o lock e pede recuperação manual nesses casos e com o estado desconhecido, e que no início automático não para o túnel da GUI. Checagem de tipos estrita de `vpn-windows.ts` e `vpn-controller.ts`. Os testes que rodam o script da retomada no PowerShell, com o serviço, os processos e o `sc.exe` trocados por funções do teste, só rodam no Windows. Fora da suíte, no Windows 11 com o PowerShell 5.1, eles passam e, sem a correção, falham. Neles, o perfil do plugin com nome curto ou escrito com outras barras e maiúsculas continua do plugin. Com as conferências, o comando da publicação com UAC passa de cerca de 15 mil para 21 mil caracteres, e o do processo elevado, de 13 mil para 19 mil, abaixo do limite de 32.767 do Windows. **Não verificado:** no Windows real, outro WireSock subindo durante o UAC ou logo depois do início, a parada de volta com a permissão do AST, os avisos no painel e na live e o **Restaurar rede** depois de desativar o outro WireSock. O script elevado com outro WireSock foi conferido só pelo texto e pelo parser do PowerShell 5.1, sem rodar.

- **Plugin no Windows: permissão do AST que sobrava de outra sessão.** A permissão de consultar, iniciar e parar o serviço WireSock que o AST dá ao usuário só era revogada quando tinha sido dada no mesmo Discord aberto, e Ativar, a troca de rota e outras ações do painel esqueciam esse registro. Uma permissão dada antes de reabrir o Discord, ou antes dessas ações, continuava no serviço depois de desmarcar o AST, desativar o plugin ou usar **Restaurar rede**. Desmarcar o AST com o UAC da permissão aberto também não revogava a permissão aceita nesse UAC. Agora o plugin considera que a permissão pode estar no serviço desde a abertura do Discord e a revoga quando o usuário desmarca o AST, desativa o plugin ou usa **Restaurar rede**, também a que sobrou de uma sessão anterior. A revogação espera o UAC da permissão que estiver aberto. Fechar o Discord não revoga mais a permissão, o que podia pedir um UAC no fechamento, e abrir o Discord com o AST já desmarcado não revoga nada. A revogação só pede o UAC quando o usuário tem a permissão e o Windows não deixa tirá-la sem administrador. Sem a permissão, ela termina sem UAC, e outra falha vai para o log, também sem UAC. A revogação recusada no UAC ou que falha fica no log, e quem tenta de novo é a próxima dessas ações do usuário, nunca o plugin sozinho.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a permissão de uma sessão anterior, revogada uma vez só na primeira ação do usuário, seja desmarcar o AST, desativar o plugin ou usar **Restaurar rede**, para a permissão dada antes de Ativar pelo painel, revogada depois ao desmarcar o AST, para o fechamento do Discord, que não revoga, para a revogação recusada, que fica no log e só volta na ação seguinte do usuário, para um novo pedido da permissão, mesmo recusado, que volta a deixá-la para revogar, e para a revogação que espera o UAC da permissão. No renderer, a opção já desmarcada no início do plugin não revoga, e cada troca de ligada para desligada revoga uma vez. No processo principal, só o stop do plugin pede a revogação ao parar a VPN, e o fechamento do Discord não. No script, a saída com 0 sem a permissão, antes do sdset, a saída própria logo depois do sdset negado e a revogação sem elevação que falha por outro motivo, sem UAC. Checagem de tipos estrita de `vpn-windows.ts` e `vpn-controller.ts`. Fora da suíte, no Windows 11 com o PowerShell 5.1, o script com o `sc.exe` trocado por uma função do teste sai com 0 sem a permissão do usuário, com o código próprio no sdset negado e com 1 em outra falha do sdset. Sem a correção, o sdset negado sai com 1, como as outras falhas. **Não verificado:** no Windows real, o código de saída do `sc.exe sdset` negado sem administrador, a leitura da permissão do serviço sem elevação, o UAC da revogação e a revogação ao desativar o plugin no Discord.

- **Plugin no Windows: lives presas com o plugin desativado sem reiniciar.** O Vencord e o Equicord não param um plugin com patches quando ele é desativado nas configurações. Eles só pedem o reinício do Discord, e até lá os patches do GoLiveBypass seguem passando as lives pelo AST, que não conferia se o plugin estava ativado. Com o AST marcado, transmitir ou assistir mostrava o aviso "AST: preparando a VPN" e o pedido da live nunca saía, porque o processo principal descarta a preparação com o plugin desativado. Agora, com o plugin desativado, transmitir, assistir e encerrar a live seguem como sem o AST, sem aviso. A troca do plugin de ativado para desativado também revoga a permissão do AST, como desmarcar a opção. A revogação vem uma vez a cada troca de ligado para desligado, do AST ou do plugin, também ao desativar o plugin com o AST já desmarcado, o que tenta de novo uma revogação recusada antes. Os dois desligados ao mesmo tempo revogam uma vez só. Desativar o plugin nas configurações revoga a permissão sem desligar a VPN do plugin. Com ela ativa, a parada no reinício do Discord ou em **Restaurar rede** volta a pedir o UAC, como sem o AST. Uma live que o AST já preparava quando o plugin foi desativado continua descartada sem aviso. Como essa preparação pode ter ligado o túnel, a live seguinte reconecta o gateway do Discord antes de sair, como faria com o AST, para não cair no erro 2001.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos no renderer para o plugin desativado sem reiniciar. O pedido da live sai na hora, sem a preparação do AST e sem aviso, e o encerramento sai pela checagem original do Discord, sem esperar o gateway nem a confirmação. A observação da live não pede a pausa, a troca de ativado para desativado revoga uma vez, o plugin já desativado na primeira leitura não revoga, o AST e o plugin desligados um depois do outro revogam uma vez cada, também depois de uma revogação recusada, e os dois desligados ao mesmo tempo revogam uma vez só. A live que o AST já preparava ao desativar o plugin é descartada sem aviso, e o clique seguinte sai sem a preparação do AST, depois de reconectar o gateway uma vez. Com uma espera do gateway em curso, a live sem o AST espera a mesma sessão, e o encerramento nesse meio a descarta. Sem a correção, esses testes falham. No código atual do Vencord e do Equicord, desativar um plugin com patches só troca a marca `enabled` das configurações dele e pede o reinício, sem chamar o stop do plugin. O `index.tsx` passou por uma checagem de tipos com os módulos do Vencord simulados, sem erro novo. **Não verificado:** no Discord real no Windows, desativar o plugin nas configurações com o AST marcado, a live saindo sem o aviso do AST, o UAC da revogação logo depois e o da parada da VPN no reinício.

- **Plugin no Windows: túnel novo durante uma espera do gateway.** Antes de enviar o pedido da live, o AST confere a conexão do gateway do Discord. Quando a preparação acabou de iniciar o túnel, ele fecha e reabre essa conexão e espera a confirmação, para o pedido não sair pela conexão aberta antes do túnel, o cenário do erro 2001. Com o gateway reconectando, ele também espera a confirmação. Essa espera é uma só para todos os pedidos, e um pedido com o túnel novo que encontrava uma espera já em curso só aguardava junto, sem fechar e reabrir a conexão. Isso podia acontecer ao encerrar a live enquanto o gateway ainda reconectava e logo transmitir ou assistir de novo. O encerramento abre uma espera sem reconexão, com o túnel pausado a nova live o inicia de novo, e o pedido dela saía na confirmação da retomada que já estava em curso, que pode ser a da conexão anterior ao túnel. O pedido também herdava o prazo de 30 s dessa espera, que podia acabar logo depois. Agora o túnel novo fecha e reabre a conexão também na espera em curso, os pedidos que já aguardavam saem na confirmação da conexão nova, e o prazo de 30 s recomeça a cada reconexão forçada.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a espera sem túnel novo que recebe um pedido com o túnel novo, que fecha e reabre a conexão uma vez, segue além do prazo da espera original e libera os dois pedidos na confirmação, para o prazo que recomeça na reconexão forçada, para o encerramento seguido de uma nova live, que só envia o pedido depois da reconexão forçada, e para o pedido com o túnel novo que chega logo depois da confirmação de outra espera. Sem a correção, esses testes falham. Checagem de tipos estrita de `stream-tunnel.ts`. **Não verificado:** no Discord real no Windows, o encerramento com o gateway reconectando seguido de uma nova live, se a retomada que já estava em curso quando o túnel inicia leva mesmo ao erro 2001 e se a conexão antiga deixa de confirmar a retomada depois de fechada.

- **Plugin no Windows: encerrar uma live cancelada antes do envio.** Com o AST, o encerramento de uma live espera a sessão do gateway do Discord e a confirmação do encerramento, e reenvia o pedido se a conexão cair. Essa espera valia também para uma live cujo pedido nem tinha saído, encerrada ou cancelada durante a preparação do AST ou com a preparação que falhou. A confirmação vem do servidor do Discord, que nunca recebeu essa live, e sem ela aparecia 30 s depois o aviso de erro "O Discord não confirmou o encerramento da live". Agora o plugin sabe se o pedido da live chegou a sair. Quando não saiu, o encerramento segue pela checagem original do Discord, como sem o AST, sem espera nem aviso. A live com o pedido enviado continua esperando a confirmação.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos no renderer para a própria live encerrada com a preparação do AST em curso, nas duas ordens possíveis entre a checagem do Discord e o `STREAM_STOP` do plugin, e para o encerramento depois de uma preparação que falhou. Nesses casos o encerramento sai na hora, sem prazo de confirmação e sem aviso de erro depois de 31 s. Depois da live cancelada, a seguinte, com o pedido enviado, ainda espera a confirmação e avisa aos 30 s sem ela. Testes novos também para o que a sessão do AST informa ao encerrar: pedido enviado, pedido não enviado, inclusive na segunda chamada e depois de uma preparação que falhou, ou nenhum pedido. Sem a correção, esses testes falham, e com o código anterior o aviso aparecia aos 30 s nas duas ordens. Checagem de tipos estrita de `stream-tunnel.ts`, e o `index.tsx` passou por uma checagem de tipos com os módulos do Vencord simulados, sem erro novo. **Não verificado:** no Discord real no Windows, o aviso falso antes da correção, a ordem entre a checagem do Discord e o `STREAM_STOP` do plugin e se o servidor do Discord responde ao encerramento de uma live que nunca recebeu.

- **Plugin no Windows: túnel do AST ligado depois de cancelar ou perder a própria live.** O AST liga o túnel antes de enviar o pedido da própria live e o pausa depois que ela conecta. Quando a live era cancelada durante a preparação, quando a preparação falhava porque o gateway do Discord não confirmava a reconexão ou quando a live enviada terminava sem conectar, o túnel continuava ligado, e todo o Discord, inclusive a call, seguia na VPN sem live nenhuma. No cancelamento, nenhum aviso dizia isso, e o AST só pausava o túnel depois de outra live. Quando não sobra nenhuma live, o AST pede a pausa com a chave da última live encerrada, mas só guardava essa chave ao deixar de assistir. Para a própria live, a sessão do AST não recebia a chave no encerramento. Agora o encerramento da própria live, pela checagem do Discord, pelo `STREAM_STOP` ou pelo `STREAM_DELETE`, passa a chave real à sessão do AST, e o AST pede a pausa depois de um segundo sem nenhuma live, como já fazia ao deixar de assistir. Com a pausa feita, aparece o aviso de que a call voltou à conexão direta. Quando o gateway não confirma a reconexão, a chave só vem quando a tentativa é encerrada, ao parar a live por exemplo, e até lá o túnel fica ligado. O fim normal da própria live, com o túnel já pausado, também pede essa pausa, que o processo principal descarta sem aviso.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a própria live cancelada durante a preparação, que pede a pausa pela chave real depois de um segundo sem nenhuma live, para a preparação que falha ou é rejeitada, com a pausa pedida só depois do encerramento da tentativa, para a live enviada que termina sem conectar, com a pausa pedida uma vez, e para uma live assistida logo depois do cancelamento, que não leva à pausa enquanto conecta. No renderer, a própria live cancelada durante a preparação ou encerrada depois do gateway sem confirmação, pela checagem do Discord e pelo `STREAM_STOP`, leva ao pedido de pausa com a chave real e ao aviso de volta à conexão direta. Sem a correção, esses testes falham, e o do renderer falha também só com a mudança na sessão do AST, sem a do `index.tsx`. Checagem de tipos estrita de `stream-tunnel.ts`, e o `index.tsx` passou por uma checagem de tipos com os módulos do Vencord simulados, sem erro novo. **Não verificado:** no Discord real no Windows, se o Discord deixa de informar a própria live depois do cancelamento ou da falha, condição para a pausa, se ele encerra sozinho a tentativa depois de uma preparação que falhou e o tempo real da parada do serviço.

- **Plugin no Windows: pedido para assistir à própria live com o AST.** O AST prepara o túnel antes de enviar o pedido para assistir a uma live. Se o Discord pedisse para assistir à própria live, o AST tratava esse pedido como o de uma live de outra pessoa, pela chave real dela, e o encerramento da própria live não o alcançava. Com a própria live ainda em preparação, esse pedido abria uma segunda preparação, com outro aviso de "preparando a VPN", e podia sair antes do pedido da live. Depois do fim da live, ele continuava registrado como uma live assistida, até sair da conta ou reiniciar o Discord. Sem a conexão dessa live, o AST podia deixar de pausar o túnel nas lives seguintes, como ao assistir à live de outra pessoa, e a call seguia na VPN. Agora o pedido para assistir à própria live acompanha o pedido dela, como sem o AST. Ele sai logo depois desse pedido quando o AST ainda o prepara, ou na hora, sem outra preparação nem aviso, e é descartado quando o pedido da live é cancelado ou falha. Se o Discord repete o pedido da live durante a preparação, o pedido de assistir segue com o novo. Com o túnel já pausado, ele sai pela conexão direta, sem retomar o túnel. A falha ao enviar o pedido de assistir que esperava a preparação fica no log e não desfaz a live já enviada.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para o pedido de assistir à própria live. Ele sai na hora sem pedido da live pendente ou com ele já enviado, sai logo depois do pedido da live que ainda espera a preparação e é descartado com a preparação cancelada, com falha, rejeitada ou com o plugin desativado. Ele também segue com o pedido repetido da live, e a falha dele vai para o log sem desfazer a live enviada nem os outros envios. No renderer, durante a preparação da própria live, o pedido de assistir sai depois do pedido da live, com uma preparação só e sem o aviso de assistir. Depois do fim da live, a pausa do túnel é pedida um segundo depois de a live de outra pessoa conectar, e a falha ao enviar o pedido de assistir fica no log, sem aviso de erro. Sem a correção, esses testes falham. Com o pedido de assistir passado ao AST como antes, o teste do renderer mostra a segunda preparação e nenhuma pausa depois da live da outra pessoa. Checagem de tipos estrita de `stream-tunnel.ts`, e o `index.tsx` passou por uma checagem de tipos com os módulos do Vencord simulados, sem erro novo. **Não verificado:** no Discord real no Windows, se o Discord chega a pedir para assistir à própria live, por exemplo ao abrir a própria transmissão, como o servidor responde a esse pedido pela conexão direta e se a pausa do túnel, que só espera a conexão da própria live, interrompe esse pedido ainda conectando.

- **Plugin no Windows: live descartada quando o AST não fica pronto.** Com o AST marcado, o pedido para transmitir ou assistir esperava a preparação do túnel e era descartado, com um aviso de erro, sempre que ela falhava. Isso acontecia sem a VPN do plugin configurada, com outro WireSock ativo, como o da GUI ou um WireSock do usuário, com a leitura do WireSock incompleta, com a ativação que falhava e sem a autorização do Windows para controlar o serviço WireSock, recusada no UAC ou com falha. Nesse último caso o túnel já estava ligado, e cada nova tentativa de transmitir ou assistir abria outro UAC. Agora, quando o AST não fica pronto, a live segue mesmo assim. Sem a conta Proton ou o arquivo WireGuard, ou com outro WireSock ativo sem o serviço do plugin ao lado, a live sai como sem o AST, sem aviso de erro. Sem a conta ou o arquivo, nem o aviso "AST: preparando a VPN" aparece. Com a leitura do WireSock incompleta, a ativação que falha ou o serviço do plugin ligado ao lado de outro WireSock, a live sai pela conexão atual, com um aviso de erro que diz o motivo e termina com "A live seguiu pela conexão atual". Da ativação que falha, fora da recuperação manual, o aviso traz só a primeira frase do erro, que fica inteiro no log. Quando o túnel pode ter iniciado, o gateway do Discord é reconectado antes do pedido. Sem a autorização do Windows depois de o túnel ligar, a live sai pelo túnel já ligado, com o aviso de que a call fica na VPN até usar **Restaurar rede**. A recusa no UAC fica guardada, e as lives seguintes não pedem a autorização de novo até desmarcar o AST, desativar o plugin, usar **Restaurar rede** ou reabrir o Discord. Desmarcar o AST com esse UAC aberto deixa a live sair sem o AST. Com a VPN do plugin configurada, a live pedida durante a otimização, a troca de rota ou o login Proton continua descartada, agora com o aviso "Aguarde a operação VPN atual terminar antes de transmitir ou assistir". No primeiro login Proton, ainda sem a conta, ela sai como sem o AST. O cancelamento continua descartando a live sem aviso, a não ser quando a preparação cancelada deixou o túnel ligado sem a autorização do Windows. Nesse caso aparece só o aviso de que a call fica na VPN até usar **Restaurar rede**. A falha na chamada ao processo principal e o gateway que não confirma a reconexão continuam descartando a live com aviso, porque o estado do túnel fica desconhecido e o pedido pela conexão anterior pode dar o erro 2001.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos no controlador para a VPN do plugin sem a conta Proton ou sem o arquivo WireGuard, que deixa a live sair sem ler o WireSock, para outro WireSock ativo da GUI, do usuário ou dos dois, que deixa a live sair sem aviso, e ao lado do serviço do plugin, com o aviso, sem iniciar nem parar túnel, para a leitura incompleta e a ativação que falha, também na recuperação manual, que deixam a live sair com o aviso e a reconexão do gateway, com só a primeira frase do erro da ativação no aviso fora da recuperação manual, para a autorização recusada, guardada até desmarcar o AST, desativar o plugin ou usar Restaurar rede, e a que falha, que não fica guardada, para o AST desmarcado com o UAC aberto, para o aviso da espera por outra operação e para a VPN do plugin ligada por outra instância do GoLiveBypass, que deixa a live sair com o motivo em vez de descartá-la. Na sessão do AST, o pedido com esse resultado sai, com os envios que esperavam por ele, e conta como enviado, e o pedido parado durante a preparação volta como cancelado, e não como substituído. No renderer, a live sai depois do gateway, com o aviso do motivo, a que segue sem o AST espera o gateway só depois de o túnel iniciar, a cancelada que deixou o túnel ligado sem a autorização mostra só o aviso da call na VPN, e o modo de arquivo WireGuard sem o arquivo e o modo Proton sem a conta no processo principal não chamam a preparação nem mostram o aviso. Sem a correção, esses testes falham. Testes novos também para o cancelamento durante a primeira leitura do WireSock e durante uma ativação que dá certo, também com a recusa guardada, que descarta a live sem pedir a autorização. Sem a conferência depois de cada etapa, eles falham. Checagem de tipos estrita de `vpn-controller.ts`, `stream-tunnel.ts` e `vpn-types.ts`, e o `index.tsx` passou por uma checagem de tipos com os módulos do Vencord simulados, sem erro novo. **Não verificado:** no Discord real no Windows, a live pela conexão atual quando o AST não fica pronto, inclusive numa conta do Brasil, a reconexão do gateway nesses casos, a recusa real do UAC da autorização com as lives seguintes sem pedir de novo e o AST com o túnel da GUI ligado.

- **Plugin no Windows: dois UACs na live depois de revogar a permissão do AST.** Desmarcar o AST, desativar o plugin ou usar **Restaurar rede** tira do usuário a permissão de iniciar e parar o serviço WireSock. Na live seguinte, o Windows negava a retomada sem UAC, e o plugin publicava o perfil de novo, com um UAC, só para iniciar o serviço, e depois pedia a permissão, com outro. Agora, quando o serviço do plugin já está configurado com o comando que a retomada confere e o perfil é o último publicado, o plugin pede a permissão antes de iniciar o túnel, e a retomada sai sem publicar, com um UAC só. Recusado esse UAC, o túnel não liga, e a live sai pela conexão atual com o aviso "AST: A autorização do Windows para ligar e pausar o túnel foi recusada. A live seguiu pela conexão atual." A recusa fica guardada como na entrada acima, e, enquanto o serviço e o perfil continuam os mesmos, as lives seguintes saem do mesmo jeito, sem UAC, até desmarcar o AST, desativar o plugin, usar **Restaurar rede** ou reabrir o Discord. Sem o serviço, com outro comando nele, com um perfil novo ou com a migração do serviço pendente, a ordem continua a de antes, a publicação e depois a permissão. Se o pedido antecipado falha sem ser recusado, a ativação também segue nessa ordem. Para saber se a retomada serviria, o plugin lê o comando do serviço sem elevação, uma leitura a mais quando a permissão ainda não está pronta e o perfil é o último publicado.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos no controlador para a live depois da revogação, com o serviço do plugin parado e o mesmo perfil, que pede a permissão uma vez, antes da ativação, e retoma o serviço sem publicar, com o controle pronto para a pausa, para a permissão recusada nesse ponto, que deixa a live sair pela conexão atual sem ligar o túnel e sem outro UAC também na live seguinte, e que volta a ser pedida depois de desmarcar o AST, para a falha nesse ponto, que volta à ordem de antes, para a conferência que diz não e para a migração, que mantêm a publicação antes da permissão, para o modo Proton, com o perfil salvo e com um perfil que vai ser gerado, e para os cancelamentos com esse UAC aberto e durante a conferência. Testes novos também para a conferência, compilada do código com o PowerShell simulado: ela só lê o serviço do plugin, sem elevação, quando o registro tem o perfil atual, e só aceita o comando exato da retomada com um dos executáveis do SDK aceitos. Sem a correção, esses testes falham. Checagem de tipos estrita de `vpn-windows.ts` e `vpn-controller.ts`. **Não verificado:** no Windows real, o UAC único depois da revogação, a recusa nesse UAC e a leitura do comando do serviço sem elevação.
- **Plugin no Windows:** corrigida uma falha no registro do serviço WireSock que impedia a ativação da VPN no Windows PowerShell 5.1. As regras de acesso do perfil agora usam SIDs explícitos, com as mesmas permissões e herança ([#506](https://github.com/bezumiya/GoLiveBypass/issues/506)).

## [2.0.22-beta-3] - 2026-12-03

Beta de correção da 2.0.22-beta-2. Quem rodou a 2.0.22-beta-1 deve ativar a VPN
uma vez depois de atualizar: a migração do serviço para o perfil protegido em
`%ProgramData%` encerra a permissão de iniciar/parar que aquela beta deixou com o
usuário sobre um perfil ainda gravável.

### Corrigido

- **Plugin no Windows: ativação da VPN travada na 2.0.22-beta-2.** O comando elevado que configura o serviço WireSock levava o script em base64 duas vezes, dentro de um wrapper também em base64. Com o script novo do serviço, a linha de comando passou de 70 mil caracteres, acima do limite de 32.767 do Windows, e o processo nem era criado. Toda ativação que precisava configurar o serviço falhava antes do UAC, com o aviso genérico de permissão de administrador, e com o AST ligado o mesmo acontecia ao transmitir e ao assistir. Agora o script vai uma vez, como texto, e o próprio wrapper o codifica: cerca de 15 mil caracteres no comando e 13 mil no processo elevado, com o mesmo UAC, a mesma janela oculta e os mesmos códigos de saída. A recuperação de rede depois de uma instalação que falha usa o mesmo wrapper. Os erros dos comandos do WireSock deixam de repetir a linha de comando no log e no painel, porque ela traria caminhos da pasta do usuário, inclusive em base64, que o log não consegue ocultar. Quando o instalador do WireSock pede para reiniciar o Windows, o painel passa a dizer isso.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para o tamanho do comando com caminhos longos, o script entregue idêntico aos dois caminhos de elevação, as mensagens de erro sem o comando e o aviso de reinício do instalador. Checagem de tipos estrita de `vpn-windows.ts`. No Windows 11 com o PowerShell 5.1, uma linha de comando do tamanho da beta-2 falha com o erro 206, uma de 32 mil caracteres abre, e o teste que roda o wrapper, com `powershell.exe` e `Start-Process` trocados por funções do teste, passa. **Não verificado:** a ativação real com UAC no Windows, inclusive a recuperação de rede.

- **Plugin no Windows: pasta oficial do SDK do WireSock recusada como gravável pelo usuário.** Antes de configurar o serviço, o script elevado confere se a pasta do `wiresock-client.exe` permite escrita ao usuário. A máscara da 2.0.22-beta-2 somava FullControl, que contém todos os direitos, então o RX que Users herda em `C:\Program Files` contava como escrita e a pasta do SDK oficial era recusada com "A pasta do WireSock é gravável pelo usuário". O comando longo demais da entrada acima escondia esse erro, e com ele corrigido a ativação pararia aqui. Agora só contam direitos de escrita (criar, apagar ou renomear o que está na pasta, mudar atributos, ACL ou dono, e os genéricos de escrita e de controle total), e ficam de fora as ACEs só de herança para subpastas, que não chegam à pasta nem aos arquivos dela.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para cada direito de leitura e de escrita contra a máscara que o script recebe e para o laço da checagem. Checagem de tipos estrita de `vpn-windows.ts`. No Windows 11 com o PowerShell 5.1, o script roda com ACLs montadas por SDDL e com os comandos que alteram algo trocados por funções do teste: aceita a pasta padrão de Program Files e a herança só para subpastas, e recusa as ACLs que dão escrita ao usuário, inclusive por herança para os arquivos. Com a máscara da beta-2, a pasta padrão é recusada. Uma leitura da ACL da pasta do SDK instalada de verdade também passa pela regra nova e é recusada pela da beta-2. **Não verificado:** a checagem dentro do script elevado real.

- **Plugin no Windows: revogação do controle do AST.** Ao desmarcar o AST, desativar o plugin, usar **Restaurar rede** ou fechar o Discord com o túnel ativo, o plugin revoga a permissão de consultar, iniciar e parar o serviço WireSock dada ao usuário. O script de revogação chamava `RemoveAccessSpecific` com três argumentos, chamada que não existe no `powershell.exe`, então ele saía com erro e a permissão continuava com o usuário. Agora usa `RemoveAccess`, que tira só esses direitos da ACE do usuário, também quando ela reúne outros. Ao desativar o plugin, em **Restaurar rede** e ao fechar o Discord, a revogação também vinha antes da parada do serviço. Funcionando, ela tiraria a permissão que o `sc stop` usa sem elevação, e a parada pediria outro UAC. Agora o serviço para primeiro e a revogação vem depois, também quando a parada falha. Como a revogação passa a valer, a próxima live depois dela pede de novo as autorizações do Windows, como no primeiro uso.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a ordem entre parada e revogação ao desativar o plugin e em Restaurar rede, inclusive com a parada lançando erro, e para os cinco argumentos de `RemoveAccess` no script. Checagem de tipos estrita de `vpn-windows.ts` e `vpn-controller.ts`. No Windows 11 com o PowerShell 5.1, o script roda com DACLs montadas por SDDL e com o `sc.exe` trocado por uma função do teste: tira só os direitos do AST, também de uma ACE que reúne outros, e não mexe na DACL de quem não tem a permissão. Com a chamada da beta-2, o PowerShell recusa o `RemoveAccessSpecific` de três argumentos. **Não verificado:** a revogação real, com UAC, na DACL do serviço.

- **Plugin no Windows: retomada do AST com perfil desatualizado.** Na 2.0.22-beta-2, o serviço WireSock passou a ler uma cópia protegida do perfil, que só o script elevado atualiza, mas a retomada sem UAC do AST só iniciava o serviço com a cópia que estivesse lá. Depois de uma atualização do Discord (o AllowedApps leva o caminho da versão instalada), de uma troca de rota, de um perfil Proton novo ou de um `.conf` importado, a live sairia com o perfil anterior e o AST ainda indicaria sucesso. Os erros das entradas acima escondiam isso. Agora o plugin guarda o SHA-256 do último perfil que publicou e só retoma sem UAC quando o perfil a iniciar é o mesmo. Se mudou, publica de novo, com um UAC. Para o perfil não mudar a cada live, o início automático deixa de pôr no AllowedApps o probe de rota, que tem nome novo a cada ativação. A ativação pelo painel continua com ele, por isso o primeiro início automático depois dela também publica de novo.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para retomar só o perfil já publicado, publicar de novo quando ele muda ou não há registro, não deixar registro de uma publicação que falha, não levar caminhos ao log quando o registro não grava e iniciar o AST sem o probe no AllowedApps. Checagem de tipos estrita de `vpn-windows.ts` e `vpn-controller.ts`. **Não verificado:** no Windows real, a retomada e a nova publicação com UAC depois de uma atualização do Discord ou de uma troca de rota.

- **Plugin no Windows: migração do serviço do AST e reconexão do gateway.** Quem atualizou com o serviço WireSock ativo, ainda configurado pela versão anterior, tem o serviço reconfigurado na primeira live, com um UAC. Se a migração falhasse, por exemplo com o UAC recusado ou expirado, o plugin parava o serviço e derrubava a VPN que estava funcionando. Agora o túnel anterior continua ativo, com o watchdog, a live mostra o erro e a próxima tenta a migração de novo. A preparação também só pedia a reconexão do gateway quando o túnel estava desligado no começo da chamada. Depois de uma migração, que reinicia um serviço já ativo, ou de uma tentativa que iniciou o túnel e falhou depois, na permissão do AST por exemplo, o pedido da live saía pela conexão do gateway aberta antes do túnel, o cenário do erro 2001. Agora todo início ou reinício do túnel deixa a reconexão pendente até a próxima preparação bem-sucedida, que a faz antes do pedido da live.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para a migração que dá certo, a migração recusada e a que falha depois de outra instância assumir o lock, e para a preparação que falha na permissão e dá certo na tentativa seguinte. Checagem de tipos estrita de `vpn-controller.ts`. **Não verificado:** no Windows real, a migração com UAC recusado ou expirado e a reconexão do gateway depois dela.

- **Plugin no Windows: caminho com aspa tipográfica.** O PowerShell fecha o texto entre aspas simples também nas aspas tipográficas `‘ ’ ‚ ‛`, mas o plugin só dobrava a aspa comum ao montar os scripts do WireSock. Um caminho com `’` no nome do usuário quebrava esses scripts, e a ativação falhava. Agora as cinco aspas são dobradas, como o próprio PowerShell faz ao gerar código.

  **Verificado:** suíte `golive-gui` no Linux, com testes novos para um caminho com aspas tipográficas chegando inteiro ao script do serviço, ao da recuperação de rede e ao processo elevado. No Windows 11 com o PowerShell 5.1, o teste do wrapper passa com essas aspas no script e falha com o escape antigo. **Não verificado:** a ativação real com um usuário assim.

## [2.0.22-beta-2] - 2026-12-02

### Corrigido

- **Perfil e permissões do serviço WireSock no AST (Windows).** O perfil que o serviço lê ao iniciar deixou de ficar na pasta do usuário: o script elevado copia o perfil sanitizado para `%ProgramData%\GoLiveBypass`, confere o SHA-256 da cópia e aplica ACL restrita a SYSTEM/Administradores, com o usuário só podendo ler atributos. A permissão de iniciar/parar concedida ao AST é revogada ao desmarcar a opção, desativar o plugin ou usar **Restaurar rede**. O SDK do WireSock não é mais aceito de pastas graváveis pelo usuário (inclui WinGet por usuário) e o script elevado recusa a pasta do executável se ela permitir escrita a usuários. Diretivas que executam comandos no serviço (`PostUp`, `PreDown` e equivalentes) são removidas do perfil. Instalações anteriores são reconfiguradas para o perfil protegido no primeiro uso do AST, com uma nova elevação.

  **Verificado:** suíte `golive-gui` no Linux, `typecheck:electron`, build do plugin e testes de script/ownership do AST. **Não verificado:** execução real no Windows das ACLs, `RemoveAccessSpecific` e da migração do serviço — precisa de validação em VM antes de promover a estável.

## [2.0.22-beta-1] - 2026-12-02

### Adicionado

- **Feedback das etapas do AST.** O plugin Windows mostra toasts ao preparar a VPN para transmitir ou assistir, ao enviar o pedido de conexão e depois de pausar o túnel e voltar à rede direta. Mensagens idênticas próximas são agrupadas; reconexões da mesma sessão, cancelamentos e operações suprimidas não geram confirmações novas. Falhas na pausa também aparecem para o usuário.

- **Plugin Windows: túnel automático para iniciar e assistir a lives, ligado por padrão.** Usando a configuração salva, o plugin inicia o túnel antes de `STREAM_CREATE` e `STREAM_WATCH`, espera um segundo com todas as conexões RTC solicitadas prontas e pausa somente o túnel que controla, sem reiniciar o Discord. O Discord inteiro passa à conexão direta e permanece assim entre lives. A primeira preparação pode pedir UAC para conceder somente ao usuário atual consulta/início/parada do serviço WireSock; as trocas seguintes reutilizam o serviço configurado sem elevação. A opção continua disponível e preserva quem a desligou explicitamente. Restaurar a rede ou desativar o plugin cancela preparações em andamento; uma nova solicitação de live inicia outro ciclo. Em teste real no Windows em 28/11/2026, a média do ping da call caiu de 235,4 ms para 4,3 ms e a live continuou enviando mídia com um receptor após a pausa. Não é roteamento exclusivo do vídeo. GUI, standalone, Linux e macOS mantêm o comportamento atual.

### Corrigido

- **Inicialização da live com reconexão lenta do gateway no AST.** A preparação aguarda a confirmação do Discord por até 30 segundos, em vez de desistir aos 15 segundos. Nos logs reais, a sessão retomou após 20,3 segundos, quando o pedido já havia sido descartado. O envio continua imediato após a confirmação; cancelamento ou timeout impedem envio atrasado. Testes cobrem a demora observada, cancelamento durante a espera e confirmação após o limite. Logs de 29/11/2026 confirmam um ciclo real após a correção: live conectada, túnel pausado e heartbeats da live respondidos na rede direta, com reconexão de 1,3 segundo; a demora de 20,3 segundos foi reproduzida nos testes. A mudança cobre o plugin Windows; GUI, standalone, Linux e macOS mantêm seus caminhos atuais.

- **Espera de estabilidade do AST reduzida de cinco para um segundo.** A pausa só é solicitada após todas as conexões de mídia permanecerem prontas continuamente por esse intervalo. Reconexão ou leitura desconhecida reinicia a contagem; o mesmo ciclo continua solicitando uma única pausa. Esse intervalo antecede o tempo de parada do serviço Windows. A mudança foi coberta por testes; a margem menor ainda precisa de validação numa live real.

- **Tempo das transições do AST no Windows.** Uma inspeção recente acompanha a operação serializada, eliminando consultas duplicadas entre as camadas. A retomada valida o comando exato do serviço e coleta o estado final na mesma sessão PowerShell; a pausa verifica o perfil, aguarda o SCM e confirma serviços/processos em uma única execução, mantendo a reconsulta quando há resíduo ou leitura inconclusiva. A validação do SDK é reaproveitada somente enquanto os dois executáveis mantêm seus metadados; alterações durante a consulta não entram no cache. Permissões são reutilizadas em uma retomada do mesmo serviço e refeitas quando ele é recriado ou a parada falha. A pausa do AST preserva o cache DNS do host. A espera de estabilidade com mídia conectada e a confirmação do gateway permanecem. GUI, standalone e Linux não usam esse caminho.

- **Travadas do Discord nas transições do AST no Windows.** Início, pausa, consulta de versões do SDK e preparação das permissões executam os comandos do Windows na worker já usada pelas consultas WireSock, preservando a thread principal enquanto o serviço responde. A pausa também usa inspeções assíncronas. A worker preserva os erros e códigos de saída e respeita o timeout de cada comando, inclusive UAC, sem aplicar o limite curto de uma consulta de status. Ownership, serviço externo e cancelamento continuam protegidos. A mudança cobre o plugin Windows; GUI, standalone e Linux mantêm seus caminhos atuais. Testes verificam que timers continuam sendo atendidos durante um comando, falhas, timeout e encerramento da worker; a melhora percebida ainda precisa ser confirmada no Discord real.

- **Encerramento da live durante a reconexão após pausar o túnel.** O plugin intercepta o pedido antes da guarda do Discord que o descartava sem gateway estabelecido. Aguarda a sessão e mantém o encerramento pendente até `STREAM_DELETE`, reenviando após `CONNECTION_RESUMED` ou `CONNECTION_OPEN` se a confirmação ainda não chegou. Encerrar não ativa a VPN nem força reconexão com mídia ativa. Uma nova solicitação para a mesma live, logout ou desativação cancela reenvios antigos; a espera é limitada a 30 segundos. Coberto por testes e validado em uso real no Discord em 28/11/2026. GUI, standalone, Linux e macOS mantêm o comportamento anterior quando o túnel automático está desativado ou indisponível.

- **Erro 2001 no primeiro clique após iniciar ou retomar o túnel.** Nos logs reais, o pedido da live saía antes de o WebSocket do gateway fechar com código 1006 e retomar a sessão; o servidor não criava a conexão RTC. A preparação agora reconecta o gateway preservando a sessão e aguarda `CONNECTION_RESUMED` ou `CONNECTION_OPEN` antes de enviar `STREAM_CREATE` ou `STREAM_WATCH`. Isso substitui a espera fixa de dois segundos, que não resolveu o caso. Transmitir e assistir compartilham a mesma reconexão pendente; cancelamento e timeout não enviam pedidos atrasados. Não usa probes ou geolocalização como condição de ativação. O fluxo foi coberto por testes e validado em uso real no Discord em 28/11/2026.

- **Iniciar uma live com o túnel desligado, inclusive após reabrir o Discord.** A preparação agora inicia a VPN com a conta/perfil salvos e configura automaticamente o controle de pausa, em vez de exigir "Ative a VPN no painel". Reutiliza o serviço já preparado e só solicita elevação para configurá-lo quando necessário. Vale também para assistir a lives; não reinicia o Discord e preserva recursos externos e o cancelamento de ações pendentes.

- **Entrar na live de outra pessoa depois de o túnel pausar a própria transmissão.** O pedido de assistir agora aguarda a retomada da VPN, mesmo com uma live própria em andamento. A pausa aguarda também as novas conexões assistidas; cancelar uma entrada impede seu envio atrasado e permite voltar à rede direta. Reconexões da mesma sessão não iniciam outro ciclo. A coordenação cobre transmitir e assistir simultaneamente, múltiplas lives assistidas e início da própria live enquanto já assiste a outra. Esses cenários foram validados por testes; a recepção simultânea em um Discord real ainda precisa de confirmação.

## [2.0.21] - 2026-11-30

Versão estável que consolida a `2.0.21-beta-1` e a `2.0.21-beta-2`, sem mudanças adicionais: a seleção manual de rota passa a ter os 15 s que a GUI já esperava (#485, #486) e a medição diz o motivo de cada rota reprovada (#491, #492, #493). O detalhe de cada uma está nas seções das betas abaixo.

## [2.0.21-beta-2] - 2026-11-30

### Adicionado

- **Medição de rota Proton: cada rota reprovada passa a dizer o que falhou (#491, #492, #493; #485, #486).** Os relatos da otimização chegam só com `nenhum servidor concluiu download e upload pelo túnel`, e os da rota manual com `manual route preflight failed: … context deadline exceeded`, sem pista do motivo. O helper publicava só sucesso ou falha de cada candidata, a GUI descartava os outros campos do progresso e o `stderrTail` do log guardava o começo do stderr (o ping), não o fim. Nenhum limite mudou: orçamentos, tentativas, endpoints e o User-Agent da medição são os mesmos. Agora:
  - **Helper:** cada candidata reprovada sai no `GOLIVE_PROGRESS` com `elapsedMs` (que a GUI descartava e a `-manual-probe` não mandava), a classe da falha (`errorClass`) e a requisição que falhou (`errorStep`: `preflight`, `discord`, `aquecimento`, `latencia`, `download` ou `upload`). Vale para a verificação rápida, inclusive a `-manual-probe` e a repetição serial depois da verificação paralela, e para a medição. As classes são `configuracao`, `tunel`, `dns`, `conexao`, `tls`, `sem_primeiro_byte`, `http_<status>`, `leitura_curta`, `resposta_invalida`, `tempo_esgotado` e `outro`, e o README de `tools/proton-confgen` diz como cada uma é detectada. O estágio de cada requisição vem de um `httptrace` que só observa; `tunel` (o handshake WireGuard nunca concluiu) vem do estado do dispositivo, lido depois da falha.
  - **Erro final:** quando nenhuma rota passa, a mensagem de sempre ganha no fim a contagem por classe: `nenhum servidor concluiu download e upload pelo túnel; a rota anterior foi preservada (6 tempo_esgotado, 4 sem_primeiro_byte, 2 http_429)`. O mesmo vale para `nenhum candidato respondeu pelo túnel na verificação rápida` e para o `context deadline exceeded` do limite global de 180 s. Na rota manual, classe e tempo vêm logo depois do prefixo, para sobreviver ao corte de 200 a 500 caracteres dos clientes: `manual route preflight failed (tunel, 15.0 s): …`.
  - **GUI:** o progresso repassa os três campos, e cada rota reprovada vira um `warn` `rota candidata reprovada | fase=… server=… classe=… etapa=… elapsedMs=…`. A linha entra no ring buffer do relato, e a última, com a contagem, no resumo. A seleção manual passa a pedir `-progress-json` só para isso. A mensagem de erro da tela já traz a contagem, porque vem do helper.
  - **`stderrTail`:** o `confgen.complete` de uma chamada que falhou guarda o fim do stderr, com o `logger.clipLogTail` novo. Os outros usos de `clipLogText` querem o começo e não mudaram: os argumentos do helper, o resultado e o stderr do WireSock (o marcador vem na frente) e o teto dos valores do log.

  **Verificado:**
  - `go test ./...` e `go vet ./...` em `tools/proton-confgen`, e `go test -race` nos pacotes alterados (`internal/speedtest` e `cmd/protonvpn-wg`). Os testes novos usam só servidores `httptest` locais e túneis WireGuard em espaço de usuário no loopback: 429, redirecionamento, servidor parado antes do primeiro byte e no meio do corpo (HTTP/1.1 e HTTP/2), conexão derrubada antes da resposta e no meio do corpo, corpo curto e longo, certificado não confiável, TLS sem resposta, conexão recusada, erro de DNS, handshake sem resposta (`tunel`) e conexão recusada com o handshake concluído (`conexao`). Sem o trace, sem a checagem do handshake, sem a repetição publicada ou sem a contagem, algum teste quebra;
  - `golive-gui/tests/logger.test.ts`, `proton-speed-selection.test.ts` e `plugin-proton-helper-logging.test.ts`, com casos novos para o repasse dos campos, o log por rota (inclusive no resumo do relato e na rota manual) e o `stderrTail`; e `npm run typecheck:electron`;
  - compatibilidade: o plugin, sem mudança, ignora os campos novos (teste novo com o `runConfgen` dele), e o `classifyFailure` do macOS, sem mudança, devolve o mesmo código para as mensagens antigas e as novas.

  **Não verificado:** uma medição real contra a Proton e a Cloudflare, e as classes que as redes dos relatos vão mostrar. Isso só aparece quando eles mandarem o log de uma versão com esta mudança.

  **Lacuna conhecida:**
  - o plugin no Linux usa o `proton-confgen` embutido em `goLiveBypass/vpn-proton.ts`, que só ganha a classificação quando for regerado de `tools/proton-confgen` (como no #444). No Windows, o helper do plugin é compilado de `tools/proton-confgen` no workflow da release;
  - o macOS só recebe o helper novo quando o app for recompilado (`golive-gui-mac/scripts/build-proton.mjs`). Mesmo assim, `nenhum servidor…` continua virando `no_servers`, com o texto fixo "Nenhum servidor free disponível agora." e sem a contagem; os outros erros a levam no detalhe;
  - o plugin e o macOS não registram os campos por rota: só a mensagem final chega a eles.

## [2.0.21-beta-1] - 2026-11-29

### Corrigido

- **Seleção manual de rota: a rota escolhida passa a ter os 15 s de teste que a GUI já permitia, em vez de 6 s (#485, #486).** A escolha manual manda o helper validar o servidor com `-manual-probe`, e essa validação estava presa ao mesmo orçamento de 6 s da triagem automática de finalistas (`candidateProbeTimeout`), dentro de um contexto externo de 15 s que nunca chegava a valer. Numa rota grátis distante, o handshake a frio mais DNS e TLS não cabiam nessa janela, e o helper devolvia `manual route preflight failed: … context deadline exceeded` — o erro que aparece nos dois relatos, com a rota anterior mantida e o usuário sem conseguir trocar de rota. Agora:
  - `speedtest.ProbeManualCandidate` usa um orçamento próprio de 15 s, separado do `ProbeCandidate` de 6 s, para que o limite maior não afrouxe a triagem automática;
  - o `main.go` dá 25 s ao contexto externo, para o orçamento interno de 15 s realmente valer.
  O plugin, o macOS e a GUI já esperavam até 60 s (o plugin, 25 s) por esse helper, então nenhum chamador mudou.

  **Verificado:** `go test ./...`, `go vet ./...` e `gofmt -l` em `tools/proton-confgen`.

  **Não verificado:** a troca de rota numa rede real. **Lacuna conhecida:** o `proton-confgen` Linux embutido em `goLiveBypass/vpn-proton.ts` continua com o orçamento de 6 s até ser regerado de `tools/proton-confgen`, como no #444; no plugin Linux a seleção manual segue sujeita ao limite antigo.

## [2.0.20] - 2026-11-28

### Corrigido

- **Linux: trocar de rota com o túnel ativo volta a pedir a senha do sudo uma vez só.** Desde a 2.0.20-beta-1, o `--uninstall` sempre autoriza o sudo antes de fechar o Discord (#473, a correção do #471). Os fluxos que desativam e reativam numa mesma operação passaram a pedir a senha duas vezes, porque o `linuxDeactivate` e o `linuxActivate` criavam cada um o próprio fallback de senha, com arquivo próprio:
  - a seleção manual de rota com o bypass ativo pedia duas vezes, e o rollback dela podia pedir mais duas. Cancelar a primeira janela abria outra no rollback;
  - o teste de velocidade com o bypass ativo pedia uma vez antes da medição e outra para reativar.

  Agora a troca inteira é uma operação só. Um fallback criado por quem conduz a troca cobre a desativação, a reativação e o rollback, e o arquivo 0600 da janela é apagado no `finally`. A autorização do script não mudou: o `--uninstall` continua autorizando sempre que há sudo.
  - **Cancelar a janela, ou errar a senha nas três tentativas, encerra a operação.** Nenhum spawn seguinte reabre a janela. Na seleção manual, o rollback não roda os spawns elevados: o script autoriza antes de mexer no túnel, então a rota anterior continua ativa, o perfil e as preferências voltam ao que eram e os vigias do túnel voltam a rodar. O arquivo com a última senha recusada é apagado na hora.
  - **Cada spawn decide pelos próprios sinais.** O `provider_missing` de um spawn anterior da operação não reabre mais a janela num spawn seguinte que falhou por outro motivo. Isso já acontecia na ativação avulsa que prepara as dependências antes de ativar: uma falha comum depois da senha aceita pedia a senha de novo e repetia a ativação.
  - A bandeja, o Sair e os botões de ativar e desativar continuam com o fallback da própria chamada, uma senha por clique. A troca de rota sem medição (`--refresh-route`) já pedia uma vez e passa a usar o mesmo fallback da operação.

  **Verificado:**
  - um harness que roda o código real da GUI contra o standalone real, em `dash` e em `bash`. O fallback, o parser de elevação, o `linuxDeactivate`/`linuxActivate`, o `applyProtonRouteResult` e o handler `optimize-proton-route` saem do `main.ts`. O `sudo`, o `ip`, o `wg`, o `flatpak` e afins são stubs num PATH só do sandbox, e nada privilegiado roda. Vezes que a senha foi pedida, da `main` para a correção:
    - rota manual: 2 → 1;
    - teste de velocidade: 2 → 1;
    - rota manual cancelando a janela: 2 → 1, ou 3 → 1 quando a pessoa aceita a segunda;
    - rota manual com rollback (preflight reprovado depois de desativar): 3 → 1;
    - ativação falhando depois da senha aceita: 4 → 1 na rota manual e 2 → 1 no teste de velocidade. Sem zerar os sinais por spawn, o fallback compartilhado ainda pediria 3 e 2;
    - nas chamadas avulsas segue 1, e nenhum arquivo de senha sobra no fim.
  - `golive-gui/tests/linux-password-operation.test.ts`, novo, e três casos novos em `linux-password-fallback.test.ts`. Contra o `main.ts` da `main`, 8 deles falham com essas contagens.
  - `npm run typecheck:electron` e `bash -n standalone/golivebypass-standalone.sh`.

  **Não verificado:** a troca de rota numa distro real, com sudo, namespace e Discord de verdade.

  **Lacuna conhecida:** no teste de velocidade com o túnel ativo, o arquivo da janela fica no disco durante a medição, até a reativação terminar.

## [2.0.20-beta-1] - 2026-11-27

### Adicionado

- **API: o relato de uma versão que a Proton recusa (5003) abre a issue com o passo a passo para atualizar.** Desde 19/11, a Proton recusa o helper da GUI e do plugin anteriores à 2.0.17, e o login falha com o código 5003.
  - **Quem fica preso:** no Windows, da 2.0.10 à 2.0.18, um update já baixado também não é aplicado sozinho. A cada abertura o log diz `update pendente recuperado`, e o **Checar updates** não faz nada enquanto ele está pendente. Foi o caso do #474: a 2.0.13 com a 2.0.18 pendente.
  - **Por que no corpo da issue:** esses clientes não mostram texto do servidor, só o link da issue criada. O corpo dela é o único lugar onde quem ficou preso lê como sair.
  - **O aviso:** o `createReport` põe no topo do corpo um aviso curto, separado do relato por uma linha horizontal. Ele começa por "**Esta versão do GoLiveBypass não consegue mais entrar na conta Proton (código 5003).**", e o resto do corpo sai igual.
  - **GUI no Windows, da 2.0.0 à 2.0.17-beta-4:**
    1. **Reiniciar para atualizar**, pelo ícone da bandeja;
    2. se o item não aparecer, ou se ainda faltar versão ao reabrir, **Checar updates**;
    3. por fim, o download manual em `releases/latest`.
  - **GUI no Linux:** com **Avisar sobre atualizações** ligado, o AppImage baixa a versão nova e pergunta **Reiniciar agora**. Sem isso, o caminho é baixar o AppImage novo em `releases/latest`.
  - **Plugin abaixo da 2.0.17:** **Verificar** e **Atualizar**, no cartão de atualizações das configurações, ou o instalador de novo.
  - **Ficam sem aviso:**
    - as versões corrigidas;
    - a 1.x, que era o proxy legado, sem login Proton;
    - o cliente macOS, porque só a 0.9.0, já corrigida, manda relato;
    - o standalone e outros valores de `app`;
    - versão ausente ou fora do formato do updater.
  - **Log grande:** o aviso entra na conta dos 64 KB do GitHub. O corte do meio do log abre espaço para ele, em vez de a issue ser recusada.

  **Conferido nas tags e nos artefatos publicados:**
  - a correção (8ff01e3 e 586cb71) está na `v2.0.17` e não está na `v2.0.17-beta-4`;
  - o `proton-confgen.exe` do zip do plugin manda `linux-vpn@4.17.2` na 2.0.16 e `linux-vpn-gui@6.1.2` na 2.0.17;
  - os botões citados existem nas versões afetadas: o **Reiniciar para atualizar** da 2.0.5 à 2.0.19, o **Checar updates** da 2.0.10 em diante (só no Windows), e o cartão de atualização do plugin.

  **Verificado:** `go test ./...`, `go vet ./...` e `gofmt -l` em `api/`. Os testes cobrem:
  - cada origem, em testes de tabela;
  - o corte do log com o aviso;
  - o caminho pelo handler, com o dublê do GitHub, conferindo o corpo exato e as labels de sempre.

  **Não verificado:** uma issue real criada com o aviso, e alguém preso numa versão antiga seguindo os passos.

  **Precisa de deploy da API** (`api/deploy/`). As labels, as variáveis de ambiente e os clientes não mudam.

### Corrigido

- **Instalador Windows do plugin no Equibop.**
  - O instalador não deixa mais o Equibop sem abrir. Ele copiava o `dist\equibop.asar` do Equicord por cima do `resources\app.asar` do Equibop, mas esse arquivo é só o Equicord que o Equibop carrega por dentro: o Equibop perdia o próprio app. Agora o instalador grava o "Equicord Location" do Equibop (`equicordDir` no `%APPDATA%\Equibop\state.json`), apontando para o `dist` do checkout, e ativa o plugin nas configurações do Equicord do Equibop. Quem ficou com o Equibop quebrado pela versão anterior tem o `app.asar` original devolvido na próxima instalação.
  - O Equibop, o Vesktop e o Legcord abertos são fechados antes da instalação. Antes só o Discord oficial era fechado, e a instalação parava em "Os arquivos do Discord continuam em uso".
  - `-Mode ClientStatus` e `-Mode RestoreClient` passam a enxergar o Equibop, o Vesktop e o Legcord. Antes os dois só listavam o Discord oficial e respondiam "nenhum cliente encontrado".
- **Instalador Windows sem acesso à API do GitHub.** Quando a consulta de releases falha (rate limit, proxy ou bloqueio), o canal stable pega a release pelo redirecionamento de `github.com/.../releases/latest`, com o zip e o `.sha256` da mesma tag e a mesma conferência de SHA-256 e manifest. O beta continua dependendo da API. O motivo da falha vai para o `installer.log`, que antes só registrava a mensagem genérica.
- **Desativar no Linux pede a senha do sudo (#471).** A desativação pela GUI falhava com "Nao consegui remover o namespace 'discord-vpn' (sem privilegio?)" sem abrir a janela de senha. O teardown chamava o sudo com o stderr descartado, e o sinal que faz a GUI pedir a senha sumia junto. Até a 2.0.18 a falha nem aparecia: o uninstall saía com sucesso e o túnel continuava ativo. Agora o script autoriza o sudo antes de fechar o Discord, como na ativação.
- **Lacuna conhecida:** o instalador Linux continua copiando o `equibop.asar` por cima do Equibop e depende só da API do GitHub. No Linux, um Equibop aberto não trava a instalação.

### Segurança

- **O link do relato só aceita issue do GitHub.** Antes, a GUI confiava sem conferir no endereço que a API de relatos devolvia:
  - a janela montava o "Ver issue #N no GitHub" pondo o `issue_url` direto no `innerHTML`;
  - o caminho do `open-bug-report` passava o mesmo campo, ou o `html_url`, para o `shell.openExternal`.

  A janela roda com `nodeIntegration` e sem `contextIsolation`. Uma resposta adulterada viraria código rodando no computador de quem relatou, e o `openExternal` abriria `file:` ou outro protocolo do sistema. O risco prático é baixo, porque o endereço vem do GitHub, pela própria API e por HTTPS, mas a GUI não depende mais disso:
  - o processo principal só repassa `https://github.com/<dono>/<repo>/issues/<número>`, sem query nem fragmento, e só aceita como número de issue um inteiro positivo;
  - se o endereço não passar, o relato continua enviado e fica sem link. No caminho do `openExternal`, a GUI cai no formulário do GitHub, como já fazia quando a API não devolvia o link;
  - a janela monta o link pelo DOM, com `textContent`, e não mais por `innerHTML`.

  **Verificado:**
  - os testes novos em `golive-gui/tests/issue-url.test.ts` cobrem `javascript:`, `file:`, `ms-msdt:`, `http:`, domínio parecido, aspas e tag no endereço, quebra de linha, query, fragmento, PR no lugar de issue e número inválido;
  - com o validador aceitando qualquer texto, 18 desses testes falham;
  - `npm run typecheck:electron` e o `tsc` do renderer passam.

## [2.0.19] - 2026-11-25

### Adicionado

- **Alerta quando a Proton deixar de aceitar a versão de um helper distribuído.** Em 19/11, a Proton passou a recusar a versão que o `proton-confgen` anunciava (código 5003), e todo login quebrou até sair uma release. O projeto só soube pelos relatos (#437 a #442).
  - O novo workflow `proton-app-version.yml` pergunta à API, a cada 6 horas e sem login, se ainda é aceita a versão que cada helper manda. Ele confere três helpers:
    - o da `main`;
    - o da última release estável (Windows e Linux), em `x86-64` e `aarch64`;
    - o da última release macOS, a maior `macos-vX.Y.Z` estável, a mesma que o updater do macOS escolhe. Ela sai com `make_latest=false`, então a checagem a procura na lista de releases. Quando o `api.go` da tag é de antes do `ClientVersion`, a checagem confere o par literal (`x-pm-appversion` e `User-Agent`) que aquele helper manda.
  - A checagem manda os mesmos cabeçalhos explícitos do helper (`internal/api/transport.go`).
  - Quando a Proton responde 5001, 5003 ou 5005, o workflow abre uma issue `[alerta] Proton recusa a versão do helper`, com a label `bug` e atribuída ao mantenedor. A issue traz a resposta da API para cada helper, a versão atual do cliente oficial e o passo a passo da correção.
  - Fica uma issue só para o alerta:
    - se o que a Proton recusa mudar, a checagem comenta na issue aberta e atualiza o título. Um run parcial (release fora, resposta inconclusiva ou erro) só soma recusas novas, sem tirar nenhuma;
    - quando um run completo vê tudo aceito, a checagem troca o prefixo da issue para `[resolvido]` e a fecha;
    - fechar à mão silencia o alerta: enquanto o que a Proton recusa couber no que foi fechado, a checagem não abre outra issue a cada 6 horas. Uma recusa diferente abre issue nova.
  - O run fica vermelho quando o alerta muda (issue aberta ou atualizada) ou quando a própria checagem falha. Enquanto nada muda, a recusa fica como aviso no run, sem um e-mail de falha a cada 6 horas.
  - Rede fora, 5xx ou qualquer outro código só viram aviso, sem issue.
  - 5002, 2064 ou uma saída inesperada do script indicam erro da própria checagem: o run fica vermelho, sem issue. Uma recusa encontrada no mesmo run ainda abre a sua.
  - O workflow só roda em `bezumiya/GoLiveBypass`.
  - A mesma checagem roda à mão com `node scripts/check-proton-app-version.mjs`. Com `PROTON_CLIENT_VERSION=X.Y.Z`, testa outra versão.

  **Verificado:**
  - os 61 testes do script passam;
  - contra a API real, a 6.1.2 da `main` e da `v2.0.18` foi aceita nas duas arquiteturas, o par da `macos-v0.8.0` (`linux-vpn@4.17.2`) recebeu 5003 e a rede fora deu inconclusivo;
  - os passos do workflow rodaram localmente com `bash --noprofile --norc -eo pipefail`, o shell declarado no workflow. O `gh` real foi usado só para leitura (releases, `api.go` das tags, a escolha da release macOS e os filtros `--jq` contra issues fechadas) e um `gh` falso para escrever. Cenários:
    - abrir, atualizar (também em run parcial), silenciar e fechar a issue;
    - a label falhando sem tirar o responsável;
    - script quebrado sem alarme falso;
    - recusa junto com erro da checagem;
    - API do GitHub fora.

  **Não verificado:** um run de verdade no Actions, que só roda depois do merge, na branch padrão. Os `if:` dos passos e o que a Proton responde aos IPs dos runners também só se veem nesse primeiro run.

### Corrigido

- **Plugin no Windows: falha temporária no download do WireSock ganha nova tentativa e mensagem útil (#429, #432).** O plugin baixava o instalador oficial numa tentativa só. Um HTTP 502 passageiro do `wiresock.net` encerrava a ativação com "Download WireSock retornou HTTP 502.", sem sugerir uma nova tentativa. Os relatos #429 e #432 vieram da GUI, mas o plugin tem o mesmo download. Agora o download do plugin (`goLiveBypass/vpn-windows.ts`) faz o que a GUI faz desde a 2.0.19-beta-1 (27637f2):
  - HTTP 429/502/503/504 e timeout ganham até três tentativas, com espera de 1 s e depois de 2 s. Cada tentativa recomeça pelo endpoint oficial, com os redirecionamentos para o CDN do `wiresock.net` valendo como antes, e cada repetição fica no log como `wiresock.download.retry`;
  - se as três falharem, a mensagem diz que o site oficial pode estar indisponível e orienta ativar de novo em instantes;
  - 404, redirecionamento para fora do `wiresock.net` e as outras respostas inválidas falham na hora, sem repetir;
  - o arquivo parcial é apagado antes da tentativa seguinte. O destino é aberto com `wx`, então um timeout no meio do corpo faria a tentativa seguinte falhar com `EEXIST`. A pasta temporária continua sendo removida no fim.

  O hash fixado e a conferência do instalador não mudam, e nenhum mirror foi adicionado. O standalone, pausado, instala o WireSock pelo winget e não tem esse download; Linux e macOS não usam WireSock.

  **Verificado:**
  - 7 testes novos em `golive-gui/tests/plugin-wiresock-install.test.ts`, com o `https.get` respondendo por roteiro e a espera injetada: 502 seguido de 200, três 502, 404 e host não autorizado sem repetição, timeout antes da resposta e no meio do corpo, e redirecionamento com nova tentativa. Cada um destes desvios derruba pelo menos um deles: uma tentativa só (o código anterior), sem a remoção do arquivo parcial (`EEXIST`), todo erro tratado como transitório, sem a mensagem nova e espera fixa;
  - os 30 arquivos de teste da GUI que exercitam o plugin (360 testes) e, no Node 24, as regressões do workflow `plugin-startup-regressions` e as do route probe, que carregam o `vpn-windows.ts` direto;
  - `tsc --strict` no `vpn-windows.ts`, porque nenhum `tsconfig` do repositório cobre `goLiveBypass/`.

  **Não verificado:** um download real no Windows, com o `wiresock.net` respondendo 502 ou travando de verdade.

- **Instalação no Windows: `app.asar` como pasta não é mais tratado como arquivo em uso (#453, #463).** Em clientes com o layout legado (`app.asar` diretório e `_app.asar` arquivo), a sonda de trava abria o diretório com `[IO.File]::Open`, recebia `Access denied` e cancelava a instalação com o Discord fechado. Agora só arquivos são sondados; o `_app.asar` travado continua detectado.
- **Linux: status e desinstalação enxergam o namespace mesmo com `/var/run/netns` 0700 (#449).** A identidade `device:inode` do namespace é gravada na ativação e usada para provar o túnel a partir de `/proc`, sem root e sem prompt. O teardown passa a usar uma checagem elevada e falha explicitamente se o namespace sobrar; o uninstall reabre o Discord no host quando ele estava aberto e não imprime sucesso falso.
- **Windows: falha temporária no download do WireSock agora tem nova tentativa e mensagem útil (#429, #432).** HTTP 429/502/503/504 e timeout são repetidos até três vezes com backoff curto; a mensagem final aponta o site oficial e orienta tentar de novo. O hash fixado e a verificação do instalador continuam os mesmos — nenhum mirror foi adicionado.
- **Linux: o erro da primeira tentativa de sudo não aparece mais antes da janela de senha (#380).** Com `GOLIVE_SUDO_UI=1`, a primeira execução falha de propósito para abrir o modal; o texto "não foi possível autorizar o sudo (resultado unavailable)" era exibido como falha real. Agora ele só aparece se a janela for cancelada ou a autorização falhar de verdade.
- **Plugin: erro na recuperação de update interrompido deixa de virar `erro={}` no relato (#414).** A mensagem do erro passa a ser gravada no log, preservando a única pista da falha.
- **Windows: um update já baixado e conferido é aplicado na abertura do app (#459).** O `update pendente recuperado` era apenas registrado no log e o app seguia na versão antiga, mesmo com o executável novo validado em disco. Com a atualização automática ligada, a abertura agora agenda a troca do portable e reinicia na versão nova; se o helper não puder trocar, o app antigo permanece e a tentativa fica disponível para a próxima abertura. A verificação de identidade, tamanho e SHA-256 continua sendo feita antes da troca.

### Observação

- Relatos sem log, sem versão atual ou com causa dependente de ambiente/reputação de IP (#377, #378, #398, #403, #405, #409, #410, #414, #420, #421, #422, #424, #432, #448, #456, #457) seguem abertos para reteste ou informação do autor. As correções de login Proton 5003 (#437 a #442, #446, #458), injeção legada no Canary (#379) e "checking for updates" (#450) já vieram na 2.0.17 e não foram alteradas aqui.

## [macos-0.10.0-beta-1] - não lançada

Beta do app do Mac reescrito em Rust (Tauri 2), no lugar do Electron. Janela, dados, sessão Proton e helper continuam os mesmos.

### Alterado

- **O app não usa mais Electron.** O DMG universal (Apple Silicon e Intel) cai para cerca de 23 MB. Na primeira ativação o app pede a senha de administrador uma vez, porque os binários do WireGuard mudaram desde a 0.8.1.
- **O Discord só reabre quando o túnel já responde.** A frio, o servidor da Proton derruba as conexões por uns 5 segundos depois de conectar, e o Discord reabria nesse intervalo.
- **Exige macOS 13 ou superior**, como o README já pedia. No macOS 11 e 12 esta versão não abre.
- Se o app cair com o bypass ligado, ao reabrir ele assume o túnel que ficou no ar, sem reiniciar o Discord.
- A troca automática de servidor não dispara quando o Mac está sem internet nenhuma.
- Suspender ou desligar o Mac espera o túnel cair. Sair no meio de uma ativação espera ela terminar e então derruba o túnel.

### Corrigido

- **Escolha manual de rota e conf do celular:** o servidor era recusado ("não passou no teste") quando só o medidor da Cloudflare respondia HTTP 403. Agora o teste confere o próprio Discord nesse caso.
- Desativar no instante em que o app trocava de servidor podia religar o túnel sozinho.
- Ao acordar o Mac, o bypass ficava desligado se a primeira tentativa de religar falhasse. Agora ele tenta até três vezes.
- **Vencord com a instalação nova do Discord**, em que o `Discord.app` é só o iniciador e o app de verdade fica em `~/Library/Application Support/discord` (mesma correção do #543).
- **FakeNitro não ligava em quem já tinha aberto o Vencord antes.** O Vencord grava todo plugin como desligado na primeira abertura, e o app entendia isso como escolha da pessoa. Agora ele liga o FakeNitro uma vez; se você desligar depois, continua desligado.

## [macos-0.9.0] - não lançada

Relato de bug no macOS, igual ao da GUI Windows/Linux.

### Adicionado

- **Reportar bug** (ícone na barra do topo). O relato vai para a mesma API da GUI (`bugs.golivebypass.dev`) e vira issue no GitHub, com o mesmo bloqueio por excesso de envios e a contagem regressiva.
- **Log persistente** em `~/Library/Logs/GoLiveBypass/gui.log`, no formato da GUI (`[DD/MM/AAAA - HH:MM:SS] [nivel][categoria] ...`), com rotação em 2 MB e ring buffer de 1000 linhas. As mensagens do painel de log e o `console` do processo principal passam a ser gravadas.
- **Resumo enxuto no topo do relato** (`relato-resumo.ts` da GUI): ações com resultado e duração, ativação, servidor escolhido, erros mostrados na tela agrupados e avisos (o último de cada tipo). As ações da janela (ativar, desativar, reiniciar, restaurar internet, login Proton, celular...) são registradas pelo router de IPC; leituras ficam fora.
- **Redação em três camadas**, a mesma da GUI: padrões (credenciais, tokens, e-mail, pasta do usuário), ocorrências literais da conta Proton salva e do home, e uma varredura final que bloqueia o envio se algo sobrar. A senha Proton nunca é registrada.
- Metadados do relato: versão, macOS, arquitetura, locale, fuso, estado do bypass, modo de conexão e de rota, troca automática e Vencord. Nada da saída escolhida.

### Corrigido

- **Vencord volta a instalar no Discord novo.** O `Discord.app` em Aplicativos agora pode ser só um launcher, sem `app.asar`, e a instalação falhava com `rename .../app.asar: no such file or directory`. O app passa a localizar o Discord real em `~/Library/Application Support/discord/app-X.Y.Z`, na maior versão completa. Instalações antigas continuam como antes.

## [macos-0.8.1] - 2026-11-24

Login Proton de volta no macOS.

### Corrigido

- **Login Proton voltou a funcionar.** Desde 19/11 a Proton recusa a versão que o `proton-confgen` da 0.8.0 anunciava (`linux-vpn@4.17.2`, código 5003), e entrar no Proton Otimizado falhava como se a senha estivesse errada. A 0.8.1 embute o `proton-confgen` atual de `tools/proton-confgen`, que se identifica como o cliente oficial (`linux-vpn-gui@6.1.2`), a mesma correção da 2.0.17.
- **Versão recusada pela Proton vira mensagem clara.** Se a Proton voltar a recusar a versão, o app diz "A Proton deixou de aceitar esta versão do GoLiveBypass. Atualize o GoLiveBypass para continuar." em vez de "Usuário ou senha incorretos.", e a sessão salva não é apagada. No Usar no celular, essa falha não troca de servidor à toa.
- **Medição de velocidade** do `proton-confgen` não vira mais `+Inf`.

**Verificado:** 144 testes do `golive-gui-mac` e `go test ./...` do `proton-confgen` passam; o DMG universal embute o `proton-confgen` com `linux-vpn-gui@` e `6.1.2`, sem `4.17.2`; login Proton testado com conta real no app instalado do DMG.

## [2.0.18] - 2026-11-20

### Alterado

- **Relato de bug com log enxuto e um resumo no topo que nunca é cortado (GUI Windows/Linux e plugin).** Numa revisão das 327 issues de produção, o log chegava no teto (mediana de 64,5 KB para ~65 KB) e 127 dos 216 relatos com log vieram cortados. Na mediana, 57% dos bytes eram eventos repetitivos. A ativação saía do relato e cada issue virava pergunta (#431: duas buscas de rota encheram o ring do plugin e só sobrou progresso).
  - **Menos ruído:**
    - O plugin registra a busca de rota pela troca de fase e um resumo no fim, com contagem e servidores testados e o resultado de cada um, em vez de uma linha por servidor (`helper.progress_sampled` vira `helper.phase`). A tela continua recebendo todo o progresso.
    - A GUI grava uma linha por chamada do `proton-confgen`, sem o par start/complete e sem a cauda do stderr quando dá certo. No plugin, o servidor escolhido e a medição dele (ping, download, upload) passam para o `helper.completed`, já que antes só existiam nas amostras de progresso.
    - A varredura do Discord registra só as pastas que existem, mais uma linha `scan.raizes testadas=N achadas=M`.
    - As linhas `script.*` do `--status` do Linux só entram de novo quando mudam (falha sempre entra).
    - Na saúde do túnel, o aviso igual ao anterior e a leitura `wg stats` saudável entram no máximo a cada 5 minutos, e a volta ao normal entra na hora. No Linux, o `tunel.diagnostico` (a cada 15 s) entra na primeira falha, na troca de motivo e depois a cada ~5 min com a contagem, mais uma linha quando volta ao normal.
    - Os IDs de operação da GUI passam de 36 para 8 caracteres.
    - Nos relatos reais da 2.0.15 em diante, essas regras reduzem o log em cerca de 41%, já contando a data mais longa.
  - **Estrutura:**
    - As linhas do relato, na GUI e no plugin, passam a trazer data e hora locais no formato `[dd/mm/aaaa - hh:mm:ss]`, porque o relato junta sessões de dias diferentes. No plugin isso substitui o mês/dia em UTC com `Z`, para bater com o horário que a pessoa vê; o `plugin-vpn.log` continua com o horário ISO em UTC.
    - O fim de cada operação serializada traz o resultado (`ok`, `erro` ou `cancelado`, inclusive quando a falha vem no valor devolvido, como `{ success: false }`) e a duração.
    - Os logs do proxy legado só entram no relato da GUI se foram escritos nas últimas 24 h (estado misto, como no #277).
  - **Resumo `=== resumo ===` no topo do log:**
    - o que mostra: as últimas operações com resultado e duração, a ativação e o relaunch, o servidor escolhido, o último aviso ou erro de cada tipo e o horário do envio;
    - o erro que a tela mostrou: na GUI, a falha devolvida à janela nas ações do usuário vira `ui erro.exibido` (a mesma falha repetida aparece uma vez, com a contagem); no plugin, ele já vem no `operation.*.failed`;
    - operações de bastidor que dão certo (`aguardar-selecao-login`, `modo-vpn`, `preferencias-proton`) ficam fora da lista, porque nos relatos reais ocupavam quase todas as linhas;
    - de onde sai: na GUI, de uma cauda maior do `gui.log`; no plugin, de uma fila própria de marcos que o ruído não consegue esvaziar.
  - **Lacunas:**
    - O cliente macOS não tem log nem relato, então não recebe nada disto por enquanto.
    - O standalone segue pausado e não muda.
    - As informações novas (handshake no Linux, erro do Discord no namespace, agente polkit, outras VPNs, versão desatualizada, sintoma obrigatório) ficam para a próxima etapa.

### Corrigido

- **O resumo do relato não perde mais a ativação quando a sessão acumula avisos (plugin).** A fila de marcos era única: numa sessão com muitos `route.probe.failed`, os avisos de rotina empurravam a ativação, o relaunch e as operações para fora do `=== resumo ===`, que é justamente o bloco que deveria preservá-los. Agora a fila de estado (operações, ativação, relaunch, aberturas, servidor escolhido) é separada da fila de avisos.
- **Túnel Linux oscilando não repete aviso e recuperação a cada 15 s.** A leitura saudável zerava o motivo e o instante do `tunel.diagnostico`; com o túnel alternando falha/sucesso, cada falha voltava a parecer nova e o relato gravava o par aviso + `tunel.diagnostico.normal` em toda rodada. O limite agora conta do último aviso registrado e a recuperação só entra se um aviso entrou.
- **Cancelamento não vira `ui erro.exibido` e o código numérico não se perde (GUI).** `{ success: false, cancelled: true, error }` era registrado como falha que a pessoa viu; agora é ignorado. A mensagem devolvida pelo handler também passa pela redação de valor (`token=`, `senha=` etc.) antes de ir para o `gui.log` e para o resumo.
- **A seção "plugin-vpn.log (antes do ring)" volta a existir.** O arquivo é JSONL e o relato comparava a cauda com o texto do ring; a primeira linha nunca era encontrada e a cauda era descartada. A cauda agora é convertida para o mesmo formato do ring.

## [2.0.17] - 2026-11-19

### Corrigido

- **Login da Proton recusado com o código 5003 em todas as versões (#437, #438, #439, #440, #441, #442).** Desde 19/11, a Proton recusa a identificação que o `proton-confgen` manda (`x-pm-appversion: linux-vpn@4.17.2`). A resposta é HTTP 422 com o código 5003, "This version of the app is no longer supported", logo no primeiro passo do login, antes de olhar a senha. Isso afetava a GUI no Windows e no Linux, o plugin e o macOS, na 2.0.16 e na 2.0.17-beta-4. Quem tinha sessão salva também a perdia: com o 5003, a renovação é tratada como sessão recusada e o helper apaga a sessão.

  Agora o helper se identifica como o cliente oficial do Linux faz: `linux-vpn-gui@<versão da python-proton-vpn-api-core>+<arquitetura>` (hoje `linux-vpn-gui@6.1.2+x86-64`) e `ProtonVPN/6.1.2 (Linux; ubuntu/26.04)`. É o mesmo formato que o projeto de origem, `hatemosphere/protonvpn-wg-confgen`, adotou em 18/11. Na API, em `GET /vpn/v2/clientconfig`, `linux-vpn@4.17.2` recebe 422/5003 e `linux-vpn-gui@6.1.2+x86-64` recebe 200/1000. Quando a Proton subir o mínimo de novo, basta trocar `ClientVersion` em `tools/proton-confgen/internal/constants/api.go`, ou passar `-X …/internal/constants.ClientVersion=` no build, pela versão de `python-proton-vpn-api-core/stable/versions.yml`.

  **A correção chega nesta versão hotfix (2.0.17).** O CI recompila o helper da GUI (e refaz o manifesto e os SHA-256) e o do macOS; o helper Linux embutido em `goLiveBypass/vpn-proton.ts` foi regerado nesta árvore com o mesmo build determinístico (`GOOS=linux GOARCH=amd64`, `-buildvcs=false -trimpath -ldflags='-s -w -buildid='`). O helper do Windows do plugin sai do build da release.

- **Quando a Proton recusa a versão do app, o GoLiveBypass diz isso e não perde a sessão salva.** A Proton responde com o código 5003 ("This version of the app is no longer supported") quando sobe a versão mínima aceita. Foi isso que derrubou o login em 19/11 (#437 a #442). Até aqui, o erro aparecia como "Não foi possível concluir o login ProtonVPN" na GUI, como "Não foi possível concluir a operação ProtonVPN" no plugin e, no macOS, como "Usuário ou senha incorretos". Pior: na renovação ou na verificação da sessão salva, o helper tratava a recusa como sessão inválida, apagava a sessão e tentava entrar de novo com a senha, que também era recusada. Agora:
  - o `proton-confgen` reporta 5001, 5003 e 5005 como `APP_VERSION_UNSUPPORTED` e mantém a sessão salva em todos os caminhos, na renovação e na verificação, com qualquer status HTTP;
  - a GUI, o plugin e o macOS, inclusive o painel do celular, mostram "A Proton deixou de aceitar esta versão do GoLiveBypass. Atualize o GoLiveBypass para continuar.", tanto no login quanto nas operações de rota;
  - na verificação da sessão, a GUI e o plugin mantêm a conta conectada.

  **Testado no Windows** com um `.exe` desta branch, cujo helper ainda manda a versão recusada e por isso recebeu um 5003 de verdade da Proton:
  - a conta continuou conectada, com a mensagem nova;
  - a sessão salva ficou intacta, com o mesmo tamanho e o mesmo horário antes e depois de três verificações recusadas;
  - a ativação com a rota já preparada funcionou (`verified=true`).

  Isto não corrige a versão em si, que é o #443. Serve para a próxima vez que a Proton subir o mínimo.

  No plugin no Linux, o helper embutido em `goLiveBypass/vpn-proton.ts` precisa ser regenerado de novo, como no #444, para levar a preservação da sessão. A mensagem já aparece com o helper atual, porque o plugin também reconhece o texto antigo do 5003.

## [2.0.17-beta-4] - 2026-11-18

### Corrigido

- **GUI: as reservas da troca automática não falham mais quando o pacote perdeu o helper Proton embutido.** Quando o `proton-confgen` some do pacote (antivírus, extração incompleta, cópia portátil ruim), a GUI baixa o helper oficial da release e confere o SHA-256. A escolha da rota já usava esse helper consertado, mas a preparação das reservas não: o caminho era calculado e não chegava ao helper, que voltava a procurar só o embutido. A rota ativava, as reservas falhavam com `pool.background.failed … proton-confgen.exe não foi encontrado`, e a troca automática, que desde o #433 funciona no Windows, ficava sem reserva e desistia na sessão. Agora as reservas usam o mesmo helper consertado. Visto no teste do #433, com um `.exe` de teste sem o helper embutido. No build oficial íntegro nada muda. Vale para a GUI no Windows e no Linux; o plugin não tem conjunto de reservas.

## [2.0.17-beta-3] - 2026-11-16

### Corrigido

- **Windows: a troca automática de rota passa a reagir a servidor que não responde (#411).** No #411 o servidor da rota respondeu só 2 de 22 handshakes em 4 minutos, o Discord ficou preso em "checking for updates" e a troca automática não fez nada. Na instalação comum (WireSock em modo direto, sem `wg.exe` nem CLI de status), ela não tinha como ver a rota morta: toda amostra saía "indeterminada", e a troca só acontecia se o processo do WireSock morresse. E mesmo que disparasse, a reserva só era aceita com o handshake "verificado", o que nessa instalação nunca acontecia, então todas seriam recusadas. Agora as duas pontas leem o log do próprio `wiresock-client`, que a GUI já lia para o diagnóstico:
  - **detecção:** 6 tentativas seguidas de handshake sem resposta (cerca de 30 s, já que o WireGuard repete a cada 5 s), com o log vivo, contam como falha da rota. A contagem zera a cada resposta, ao contrário do `sem_resposta` do diagnóstico, que soma 10 minutos e acusaria uma rota que já voltou;
  - **validação:** a reserva vale quando o servidor responde ao handshake depois do início do túnel novo (cada troca abre um log novo, e resposta da sessão anterior não conta). A prontidão da ativação passa a registrar `source=log verified=true` pelo mesmo caminho, só no log;
  - **tela:** depois da troca, o cartão da rota recarrega e mostra a rota em uso, e a mensagem "Rota X selecionada!" da rota anterior some. Antes ele seguia mostrando a rota de antes da troca até a GUI reabrir. Nenhum aviso novo.

  **Testado no Windows, com o WireSock em modo direto:** com o servidor da MX-FREE#10 bloqueado no firewall do Windows, a sexta tentativa sem resposta veio 32 s depois da última resposta, e a troca para a US-FREE#28 (com a reserva validada pelo log) terminou 52 s depois, sem fechar o Discord. Em 10 minutos de uso normal depois disso, nenhuma troca falsa.

  Continuam valendo as travas que já existiam: falha sustentada fora da janela inicial, uma única renovação das reservas por ativação, quarentena de quem falha e desligamento da troca na sessão quando nada responde. **Limites:** se a internet da própria pessoa cair, os handshakes também ficam sem resposta, as reservas falham e a troca se desliga na sessão com o aviso que já existia. Do servidor mudo até a troca leva perto de 1 minuto. O plugin não tem troca automática de rota, então não há o que portar; Linux já usa os dados do `wg`.

## [2.0.17-beta-2] - 2026-11-15

### Alterado

- **Windows (GUI e plugin): as rotas grátis do México voltam à escolha automática.** Elas saíram na 2.0.14 porque o WireSock gravava errado o checksum dos pacotes que chegavam fragmentados por dentro do túnel, e o anexo "carregava e sumia" (#373, #400). A 2.0.16 passou a exigir o WireSock 3.8.2.1, que corrige isso, e os contadores do #408 mostram que a fragmentação não é só do México: num Windows com o 3.8.2.1, a US-FREE#148 recebeu de 100 a 170 fragmentos a cada 5 minutos e a US-FREE#146, escolhida pela seleção automática, 710 em 5 minutos, sem falha de remontagem e com os anexos subindo. Excluir só o México deixou de proteger.
  - **GUI:** "Evitar rotas grátis do México" em Configurações vem desligado. A preferência só é gravada quando a pessoa mexe no botão: quem nunca mexeu passa a ter o México na escolha automática, quem desligou continua desligado e quem religou continua ligado.
  - **Plugin:** a opção passou a se chamar `protonExcludeFreeMexico`, desligada por padrão, e a antiga (`protonAvoidFreeMexico`) deixa de valer. O Vencord grava o valor padrão no `settings.json` quando a opção é lida, então o `true` salvo não dizia se a pessoa tinha escolhido. Quem quiser continuar evitando o México liga a opção nova.

  **Limites:** o Go Live (UDP) nas rotas do México não foi testado de novo depois do WireSock 3.8.2.1. Numa máquina que ficou no WireSock anterior (a reserva quando a troca falha), o defeito dos anexos volta nas rotas que fragmentam, do México ou não; para ela, ligar a opção reduz o risco. Rota paga, Linux e macOS não mudam.

### Corrigido
- **GUI: pipe de console fechado deixa de gerar exceção não tratada no processo principal (#425).** O logger agora trata erros assíncronos de `stdout` e `stderr` (incluindo `EPIPE` e `EIO`), interrompe o espelho apenas na saída afetada e continua registrando em `gui.log` e no buffer do relatório. Antes, o `try/catch` cobria apenas erros síncronos; no AppImage 2.0.16 foi relatada uma janela "A JavaScript error occurred in the main process" com `write EPIPE`. A regressão fecha pipes reais em processos Node no Linux e confere a continuidade dos logs. Escopo: logger da GUI Windows/Linux; standalone, plugin e cliente macOS não usam esse tee e não foram alterados.
- **No Windows traduzido (pt-BR incluído) o app deixa de ficar cego para o WireSock instalado.** As leituras vinham de `sc query` casando os rótulos em inglês (`SERVICE_NAME:`/`STATE :`), que o Windows traduz. Medido na VM Windows 11 pt-BR com o SDK 3.4.8.1: o filtro responde `NOME_DO_SERVIÇO: ndiswgc` / `ESTADO : 4 RUNNING` e aparece no `netcfg -s n` como `nt_ndiswgc`, mas o app respondia "sem driver" e "serviço parado" com o driver `KERNEL_DRIVER` genuinamente carregado. O que o Windows **não** traduz é o código numérico do SCM e o nome do estado (`4 RUNNING`), e é neles que a leitura passou a se apoiar (`scQueryShowsRunning`); a detecção do driver passou a usar o nome do serviço na saída e o código `1060` (inexistente), que também não é traduzido. Efeitos corrigidos:  - `isWireSockPacketFilterDriverInstalled()` voltava `false`, então a classificação de instalação pela metade perdia o último sinal de resíduo (driver carregado sem cliente) e `wireSockResidueNeedsRestore` liberava menos restauração de rede do que devia;  - `isWireSockRunning()`/`isWireSockActiveAsync()` voltavam `false` com o serviço em `RUNNING`;  - `isServiceRunning()` reprovava o modo de compatibilidade de serviço na ativação ("serviço não confirmou o processo próprio").  O plugin Vencord/Equicord tinha o mesmo detalhe no fallback `serviceRunningFromSc` (`goLiveBypass/vpn-windows.ts`) e foi corrigido junto. Nas máquinas do usuário o rótulo depende do idioma do Windows; a correção não muda nenhum resultado em máquina inglesa.- **Leitura do registro do WireSock que falha não conta mais como "não instalado".** `classifyWireSockInstallState` decidia por pasta, registro e driver; se a leitura do registro falhasse (PowerShell lento ou erro) e a pasta do pacote não existisse, o estado saía `none` e o app pulava o `/uninstall`. O setup então caía em manutenção, que em `/quiet` não instala nada e ainda assim devolve 0 — a máquina ficava sem par compatível com o popup "O instalador oficial terminou, mas não deixou um par WireSock SDK compatível" e sem nenhum sinal do porquê. Leitura falha agora entra como resíduo (desinstalar antes custa pouco: 1605/1614 são tolerados quando não havia nada) e o prazo dessa leitura subiu de 8 s para 20 s.  **Verificado:** 86 testes em `golive-gui/tests/wiresock.test.ts` + `wiresock-installation.test.ts` (inclui as saídas reais do `sc query` pt-BR) e 73 testes do plugin na suíte da GUI; e a prova real na VM Windows 11 pt-BR (`WinBoat`, SDK 3.4.8.1 com `ndiswgc` carregado), comparando o módulo antes e depois: `isWireSockPacketFilterDriverInstalled()` passou de `false` para `true` com o mesmo driver carregado, e a leitura nova responde `true` para `ndiswgc`/`Spooler` em `RUNNING` e `false` para serviço inexistente.### Não portado- **Standalone legado** (`standalone/`): pausado, sem caminho próprio de leitura do WireSock para corrigir.- **Linux/macOS**: não usam `sc query`; nada a portar.
- **Windows (GUI e plugin): a troca obrigatória do WireSock não derruba mais quem já funcionava.** Desde a 2.0.16 a ativação exige o SDK 3.8.2.1 e troca a versão anterior. Num Windows em que o Windows Installer não instala nenhum pacote MSI, a troca falhava e a ativação parava, mesmo com a 3.4.8.1 instalada e funcionando. O caso medido foi um Windows "enxugado" sem a pasta `%SystemRoot%\Installer`, com o setup saindo com 1632. Agora, se a troca falhar e a versão anterior continuar instalada, o túnel ativa com ela. O app não repete a tentativa (download e pedido de elevação) a cada ativação da mesma sessão, e registra no log e no relato que ficou na versão anterior. Quando o próprio setup pede reinicialização (3010/1641) ou é morto por sinal, a reserva não entra: a reinicialização pode deixar a instalação nova pela metade, e processo morto não tem código de saída para registrar. O defeito dos anexos nas rotas que fragmentam volta só nessa máquina, e o México segue fora da escolha automática por padrão. Sem versão anterior, a falha continua bloqueando como antes.
- **Windows (GUI e plugin): a falha do instalador do WireSock diz o motivo.** A mensagem trazia só `Command failed: powershell.exe …`. Agora traz:
  - o código de saída do setup e o significado dos códigos conhecidos (1603, 1618, 1625, 1632 e outros);
  - um aviso quando a pasta `%SystemRoot%\Installer` não existe.

  O log também guarda as linhas de erro do próprio setup (`%TEMP%\WireSock_Secure_Connect_SDK_*.log`), sem caminhos. Antes era preciso pedir esses arquivos à pessoa.

  O app não mexe na pasta do sistema. Quando ela falta, o log diz a causa provável e o reparo manual (`causa_provavel` e `acao_manual`) já na abertura, antes de qualquer falha. Os mesmos campos voltam a aparecer na falha da instalação e na ativação com a versão anterior.
- **Plugin: o log não descarta mais campos em silêncio.** O filtro de privacidade só aceitava chaves de uma lista branca e apagava as outras sem deixar marca. Assim se perdiam as contagens do IPv6 pulado (#404), a versão e o canal do updater e o que sobrava da restauração de rede no Windows. Agora esses campos entram. Número e booleano passam com qualquer chave não sensível. Texto fora da lista continua fora, mas o nome da chave fica em `dropped_keys`.
- **Relato (GUI e plugin): a recusa do polkit não perde mais a causa.** A redação de rótulos de identidade (`user: <nome>`) tratava a frase fixa do pkexec, "as another user: Not authorized", como nome de usuário. No relato ficava "another user:<usuario> authorized", sem o "Not".
- **Instaladores do plugin: "pnpm build falhou (exit=1)" sem detalhe num checkout do Equicord atualizado.** O Equicord liga `verifyDepsBeforeRun: prompt` no `pnpm-workspace.yaml`. Quando o checkout muda (git pull, updater do próprio mod) e o `node_modules` fica fora de sincronia com o lockfile, o `pnpm build` tenta perguntar se pode rodar o install. No Windows, com a saída canalizada pelo instalador, ele saía com exit 1 em ~50 ms e só escrevia o aviso de versão do pnpm. No Linux sem terminal (`curl | sh`) dava `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN`. O instalador só rodava `pnpm install` quando faltava o `node_modules`, então cada nova tentativa batia no mesmo erro.
  - Os dois instaladores sincronizam as dependências antes de todo build, inclusive ao recompilar na desinstalação. Primeiro com `pnpm install --frozen-lockfile`, que não reescreve o lockfile do checkout; o install comum fica de reserva para quando o lockfile não bate com o `package.json`. `confirm-modules-purge=false` evita o outro prompt do pnpm.
  - Se o build falhar mesmo assim, o `installer.log` ganha um `installer.build_context` com a versão do pnpm em uso e a que o projeto pede, a do node, se o `node_modules` existia, se a sincronização passou e o código de saída, sem caminho.
  - Quando o pnpm sai sem escrever nada, a mensagem diz isso e manda rodar `pnpm build` na pasta do mod. Antes ela terminava em "falhou (exit=1): " e parecia cortada. Nos dois sistemas, a mensagem leva o fim da saída do pnpm: no Windows extraída do canal, no Linux da própria saída capturada do `pnpm build`.

  Reproduzido no Windows (PowerShell 5.1, pnpm 12.8.1, console de verdade) com o lockfile atualizado e o `node_modules` antigo: antes, exit 1 só com o aviso de versão; depois, o build passa.

- **GUI Linux e standalone: Discord Flatpak fechado segundos depois de abrir no túnel (#416).** No Bazzite, o Discord Flatpak abria dentro do namespace WireGuard e funcionava (dava para entrar em live), mas a ativação esperava 20 s, dizia "uma instancia do com.discordapp.Discord ficou fora do namespace" e fechava o cliente. O `flatpak ps` do reporter mostrava duas instâncias de `com.discordapp.Discord`: a principal no namespace (`ip netns identify` devolvia `discord-vpn`) e outra, mais nova, fora dele e listada primeiro. A confirmação lia só a primeira linha, e a ordem das linhas não é garantida. A instância extra continuou com `ZYPAK_DISABLE_SANDBOX=1`, e o que a cria ainda não foi identificado. Agora a confirmação da ativação e o `inNamespace` do status olham todas as instâncias do ID e aceitam a que está no namespace. Quando nenhuma está, a falha continua igual e o `flatpak ps` da hora vai para o log do Discord. Regressão hermética em `tests/test-linux-flatpak-instancias-netns.sh`, com a ordem do relato (a lógica anterior reproduz o `fora-do-namespace`); a correção ainda não rodou no Bazzite do reporter.

- **GUI Linux e standalone: "não consegui reabrir o Discord automaticamente" com o Discord aberto na tela (#405, #421, #422).** Quando o Discord não sobe dentro do túnel, o rollback remove o namespace e reabre o cliente fora dele. A confirmação dessa reabertura usava `wait_discord_started`, que exige o PID dentro do namespace que o próprio rollback acabou de remover. Então ela falhava sempre: o Discord voltava normal e a janela de erro dizia que não. Pior, as linhas do rollback rodam no trap de saída, depois do `[X]` com a causa, e a GUI mostra só as três últimas linhas do stderr. A causa real sumia da tela e do relato.
  - O rollback confirma a reabertura pelo processo do alvo, sem exigir namespace (`wait_discord_host_started`).
  - A mensagem de erro da GUI põe a linha `[X]` na frente quando ela ficou fora do fim do stderr (`electron/script-stderr.ts`). O stderr completo da ativação que falhou vai para o log (`linux ativacao.falhou`).
  - O Discord nativo abre numa unidade do `systemd-run`, então a saída dele ia para o journal, não para o `discord-vpn-*.log`. Quando ele não sobe no túnel, o trecho do journal da unidade (`_SYSTEMD_UNIT=discord-vpn-<n>.service`) é copiado para o log do launcher, e a última linha do Discord vira a "saída do launcher" citada na falha. No #421 essa linha seria `GPU process isn't usable. Goodbye.`, que só apareceu por acaso no log da reabertura.

  A causa de o Discord nativo não subir no túnel (crash da GPU no Ubuntu 26.04 / NVIDIA; primeira ativação falhando e a segunda funcionando no #405) **não** foi corrigida aqui: a correção entrega a causa no relato para ela poder ser investigada. Regressão hermética em `tests/test-linux-rollback-reabertura.sh` (a versão anterior não tem a confirmação no host) e em `golive-gui/tests/linux-script-error-message.test.ts`. Não rodou em Linux real.
- **Windows (GUI e plugin): WireSock instalado em outra unidade dava falha de instalação sem saída (#402).** A busca só olha `Program Files` das variáveis de ambiente (`C:`). Com o SDK registrado em `D:\Program Files\WireSock Secure Connect`, o setup reinstalava na mesma pasta, a ativação não achava o cliente e repetia a falha. A busca **continua** sem executar de outra unidade: o cliente roda elevado, e numa unidade que não é a do sistema a pasta costuma herdar escrita para usuários comuns. Mas, quando a instalação termina sem par compatível, o app lê `InstallLocation` (ou o `DisplayIcon`) do registro. Se a instalação está fora das raízes aceitas, a mensagem diz a pasta e manda desinstalar o "WireSock Secure Connect", reiniciar e ativar de novo, que foi exatamente o que resolveu para o reporter. A pasta registrada também entra no log de estado da instalação.
- **Relato (GUI e plugin): a sessão atual não some mais do relato quando há log antigo grande (#379, #399).** A issue comporta uns 60 KB de log, e a API corta o meio (cabeça + cauda) para caber. A GUI mandava a sessão primeiro e até ~200 KB de logs do runtime legado (proxy/SOCKS) depois, então o corte levava justamente as linhas recentes da GUI, onde está a falha, e o relato ficava dominado pelo legado. O log agora sai do app dentro de 52 KB: o fim da sessão da GUI tem prioridade, o `gui.log` anterior entra com no máximo 8 KB e cada log legado só pela cauda (4 KB, 8 KB no total). O plugin tinha o mesmo desenho com o `plugin-vpn.log` anterior no fim e segue a mesma regra.
- **GUI Windows: injeção legada de versões antigas seguia roteando o gateway por SOCKS por cima do túnel (#379, #399).** A GUI atual não mexe em `app.asar`/`_app.asar` de propósito, porque restaurar apagava mods de terceiros. Só que a injeção do modo proxy/Tor, deixada por versões antigas, continuava rodando a cada abertura do Discord: o `golivebypass.js` copiado para a pasta `app.asar` lê o `settings.json` da mesma pasta, que nenhuma versão atual atualiza, e escolhia saídas SOCKS gratuitas (`escolhida socks5://…`) com o WireSock já ativo. Agora, na ativação, a GUI grava `enabled: false` nessa cópia, que o runtime legado já respeita ("desligado em settings.json") e ainda carrega o Discord original. Só a pasta comprovadamente nossa é alterada (`_app.asar` presente, pasta `app.asar` com `index.js` que carrega `golivebypass.js`, e o próprio `golivebypass.js`); `app.asar`/`_app.asar` não são restaurados nem removidos, e Vencord/Equicord não são tocados. Vale a partir da reabertura do Discord que a ativação já faz. Linux não precisa: a ativação já roda `--cleanup-legacy`, que remove a injeção nossa. Que isso seja a causa do Canary sem mensagens do #379 ainda é hipótese.
- **Plugin: país vazio com auto-ping desligado mostrava `countries flag is required` (#398).** O helper Proton não tem como escolher a rota sem país e sem auto-ping. Sem país, o plugin passa `-auto-ping` mesmo com a preferência desligada, na geração da rota e no catálogo; com país, a preferência continua valendo.

### Adicionado

- **Retrato do ambiente no log e no relato (GUI e plugin).** Uma linha `env.snapshot` por abertura e os mesmos campos nos metadados do relato. Entram só rótulos técnicos: nada de usuário, máquina, caminho, rede ou endpoint.
  - **No Windows:** build, pasta do Windows Installer, versão do WireSock em uso e se a troca falhou.
  - **No Linux:** distro (`ID` e `VERSION_ID`), kernel, IPv6 no kernel, estado do módulo WireGuard, empacotamento (nativo, Flatpak, Nix, AppImage ou Snap) e sessão gráfica.

  Na #404, cada um desses dados foi perguntado à mão. No plugin Linux, a coleta não roda comando nem pede senha.
- **Horários do log com data e fuso.**
  - **Plugin:** a linha do relato passa de `HH:MM:SS` em UTC para mês/dia + horário com o `Z` do UTC, com a operação e a fase na linha (três `linux.network.phase` seguidos pareciam iguais).
  - **GUI:** a abertura grava a data completa, porque o `gui.log` só tem `HH:MM:SS` e junta dias.
  - **Os dois:** o relato traz o fuso (`-03:00`) para converter o horário que a pessoa conta.
- **Plugin Linux: a falha elevada diz quem negou e onde parou.** A mensagem traz o elevador (`pkexec`/`sudo`), o código de saída e o passo da sequência. "Nenhum passo chegou a rodar" separa o polkit que recusou sem diálogo de um comando que falhou no meio. Esses dados vêm antes do texto do sistema, que o log corta quando é longo.
- **Plugin Linux: o log aponta o cliente relançado que não subiu.** Se o relaunch no namespace foi aceito e o plugin não abriu de novo dentro dele, a próxima abertura registra `relaunch.cliente_nao_subiu`, com o namespace, os segundos desde o relaunch e a dica do `coredumpctl`. Na #404 (SIGILL no NixOS) o log ficava em silêncio entre o relaunch e a reabertura manual.
- **Plugin: o retrato do ambiente usa o nome do app** (`vesktop`, `discord`…). No Nix o executável se chama só `electron`.

## [2.0.16] - 2026-11-05

### Corrigido

- **Windows: anexo "carrega e some" nas rotas que fragmentam (#373, #400).** A causa era do WireSock: quando o pacote do servidor chegava fragmentado em IP por dentro do túnel, o `wiresock-client` gravava o checksum TCP calculado só sobre o primeiro fragmento, e o Windows descartava o pacote remontado (medido na 3.4.8.1 e na 3.8.1.1, relatado em [wiresock/WireSockUI#168](https://github.com/wiresock/WireSockUI/issues/168)). A WireSock corrigiu na 3.8.2. A GUI e o plugin agora instalam o SDK 3.8.2.1 oficial, com o hash fixado, e exigem essa versão: uma instalação anterior é trocada sozinha na próxima ativação, como já acontecia com uma instalação incompleta. A exclusão das rotas grátis do México na escolha automática (`protonAvoidFreeMexico`) continua ligada por padrão até o Go Live ser validado nelas sem o contorno. Validado no Windows 11 com a GUI: a ativação trocou a 3.4.8.1 instalada pela 3.8.2.1 sozinha; na MX-FREE#11, com a rota fragmentando (54 fragmentos IPv4 recebidos, nenhuma falha de remontagem), todos os anexos de 195 KB a 6,6 MB subiram, inclusive depois do primeiro minuto de túnel, quando a 3.4.8.1 travava; na MX-FREE#17 também, e desativar parou o WireSock sem resíduo.
- **Plugin Linux: ativação com o IPv6 desligado no kernel (#404).** Com `ipv6.disable=1` (ou o módulo `ipv6` bloqueado), "Ativar agora" falhava com `RTNETLINK answers: Operation not supported`, porque o perfil Proton sempre traz endereço, rota e DNS IPv6, e o kernel recusa `ip addr add <ipv6>` e `ip -6 route`. O módulo WireGuard carregava normalmente. A mensagem ainda culpava o `modprobe` ou o `ip netns add` (primeiro comando da sequência), o que levava a procurar módulo faltando. Agora, sem `/proc/net/if_inet6`, o plugin aplica só o endereço, a rota e o DNS IPv4 e registra `linux.network.ipv6_unavailable` no log. Sem pilha IPv6 não há tráfego IPv6 para escapar, e o `AllowedIPs = ::/0` continua no peer. Um perfil só IPv6 falha dizendo a causa. Com IPv6 presente nada muda. Reproduzido e validado com `ipv6.disable=1` (kernel 6.18), antes e depois, e com IPv6 ligado como regressão.
- **Plugin Linux: o erro da ativação aponta o comando que falhou.** A sequência elevada marca cada passo, e o plugin lia o primeiro marcador em vez do último: qualquer falha era atribuída ao `modprobe` (ou ao `ip netns add`, com o módulo já carregado). Agora a mensagem traz o comando que falhou com o subcomando, por exemplo `Falha ao executar ip addr add: …`, sem namespace nem caminhos.
- **Plugin Linux: prazo do polkit não vira mais "módulo não carregou".** Quando o diálogo de senha não era respondido dentro dos 60 s, o plugin trocava o timeout por "O módulo WireGuard não carregou", porque o `modprobe` ainda nem tinha rodado (#404, 1ª tentativa: 60.028 ms). Agora essa mensagem só aparece quando o próprio `modprobe` ou a checagem do módulo falham, e o timeout mostra a orientação para responder o diálogo do polkit. O mesmo valia para cancelar a senha ou cancelar pelo painel com o módulo descarregado: os dois voltam a dizer "cancelada", e o cancelamento volta a ser classificado como `AUTHORIZATION_CANCELLED`.
- **GUI Linux: troca de rota com o IPv6 desligado no kernel.** A ativação já usava só o IPv4, mas a troca de rota sem reiniciar (`refresh_wireguard_route`) reaplicava todos os endereços do perfil e falhava em `Nao consegui aplicar o endereco WireGuard 2a07:…` no mesmo cenário. Agora aplica só o IPv4 quando o kernel não tem IPv6.
- **Plugin Linux: o Discord relançado dentro da VPN ficava sem DNS.** O plugin gravava `/etc/netns/<ns>/resolv.conf` com modo `600` (só root), e o netns-launcher monta esse arquivo sobre o `/etc/resolv.conf` do cliente, que roda como o usuário. O Discord não lia o próprio DNS: a rota pelo túnel funcionava (IP direto respondia), mas todo nome falhava com `ERR_NAME_NOT_RESOLVED` e a janela abria em branco. Agora o arquivo é `644`, como qualquer `resolv.conf` (o conteúdo é só a lista de servidores DNS). A GUI/standalone não tinha o problema (grava com `tee`, `644`).
- **Plugin Linux: "Restaurar rede" deixava o Discord sem internet.** O controller apaga o namespace antes de pedir o relaunch, e a checagem "estou no namespace?" compara com `/run/netns/<ns>`, que já não existe: o plugin caía no relaunch comum e o Discord novo herdava o namespace morto (só `lo`, nenhuma rota) até ser fechado e aberto de novo. Agora a saída usa o `systemd-run --user` sempre que o processo foi lançado dentro de um namespace (`GOLIVE_PLUGIN_LINUX_NAMESPACE` no ambiente, que só o relaunch para dentro grava), e o relaunch direto para dentro exige estar no namespace de destino.
- **Plugin Linux (NixOS e lançadores com wrapper): "Reiniciar no namespace" fechava o Vesktop.** O relaunch executa o Electron direto e passava só uma lista fixa de variáveis de ambiente; no NixOS o processo novo morria com SIGILL logo no início (coredump enviado na #404). Fora do plugin, o mesmo Electron abre com o ambiente completo da sessão e não sobe com um ambiente reduzido. No NixOS o `vesktop` ainda é um wrapper que exporta `CHROME_DEVEL_SANDBOX` e as variáveis do GTK/GSettings antes do Electron "unwrapped". Agora o relaunch leva o ambiente do processo atual, que é o que o lançador montou, menos nomes com cara de segredo (token, senha, chave, cookie, credencial), a marca interna do namespace e `ELECTRON_RUN_AS_NODE`.
- **Plugin Linux: restaurar a rede (e fechar o Discord) pede uma senha só.** A limpeza chamava o `pkexec` uma vez por comando: cinco pedidos de senha. Em polkit sem `auth_admin_keep` (NixOS) eles voltavam "Not authorized" ao fechar o Discord, o namespace ficava para trás e a abertura seguinte caía em "relaunch não confirmado". Agora a limpeza roda numa única sequência elevada, como a ativação; o que já não existe continua tolerado, e só falha se o namespace ficar.
- **Plugin: compila no Vencord e no Equicord atuais.** O `Button` saiu de `@webpack/common` (Vencord v1.15.14, commit 2bf2440c, e Equicord), e o `pnpm build` de qualquer checkout atualizado quebrava em `No matching export … "Button"`. O plugin usa o `@components/Button`, presente nos dois desde o fim de 2025.
- **Plugin: avisos (toasts) voltam a aparecer no Vencord/Equicord atuais.** Em 03/10/2026 (Vencord 0c3c962) o `showToast` passou a receber `{ text, variant }`, sem toast de componente; o plugin chamava no formato antigo `(mensagem, tipo, opções)` e nada aparecia (falha ao reiniciar, sucesso, aviso de atualização). Agora o plugin usa `Toasts.create/show` quando o mod ainda os exporta (com o aviso de atualização com botões) e o formato novo quando não; nesse caso os avisos de atualização viram texto que aponta o painel do plugin. Também acerta um erro de tipo (`ProtonProfileSelection` na seleção manual de rota) que quebrava o `testTsc` dos forks, sem mudança de comportamento.
- **Instalador Linux: Vesktop com checkout Vencord.** O patch direto copiava `dist/vesktop.asar`, que o build do Vencord não gera, e parava em "Build nao gerou dist/vesktop.asar". Agora o instalador grava o "Vencord Location" do próprio Vesktop (`vencordDir` no `state.json`, nativo ou `~/.var/app/<id>/config/vesktop` no flatpak), sem `sudo` e sem tocar no pacote instalado, ativa o plugin no `settings.json` do Vencord dentro do Vesktop (antes ia só para `~/.config/Vencord`, que o Vesktop não lê) e, no flatpak, libera a pasta do build e o `--talk-name=org.freedesktop.Flatpak` de que o plugin precisa.
- **Instalador Linux: `--yes` com mais de um cliente configurava só o primeiro.** No modo sem pergunta, `printf 'P|%s\n' "$lista"` só marcava a primeira linha e o leitor descartava as outras (ex.: Vesktop nativo + flatpak). Agora cada alvo recebe o prefixo.
- **Plugin Linux no Flatpak: a VPN funciona.** Validado no Vesktop 1.6.8 flatpak (ativar, relançar no túnel, adotar a sessão, restaurar). Antes ela não passava da primeira etapa:
  - `pkexec` não estava na lista de binários do host: o plugin ficava sempre em "pkexec não encontrado";
  - o caminho no host era presumido em `/usr/bin/<nome>`, e no Debian/Ubuntu o `modprobe` fica em `/usr/sbin`: o painel acusava "kernel sem módulos" com o WireGuard carregado. Agora o caminho é perguntado ao host uma vez por binário;
  - o launcher era copiado para o host com `install … /dev/stdin`, que falha com stdin em socket (`No such device or address`). Agora é lido com `cat`;
  - o relaunch repassava ao `flatpak run` do host o ambiente do sandbox (`XDG_DATA_HOME`, `PATH` e os sockets `/run/flatpak/bus`, `pulse` e `Xauthority`): o cliente perdia os overrides do usuário ou morria sem barramento de sessão. Agora vai o ambiente do host;
  - o `/run/netns` não existe no sandbox: o cliente relançado estava no túnel, mas o plugin não via o próprio namespace e ficava em `recovery_required` ("relaunch não confirmado"). A lista de namespaces agora vem do host (inode do nsfs, global no kernel), em cache curto.

Validação de ponta a ponta no WSL (kernel 6.18, `ipv6.disable=1`, servidor WireGuard local com NAT): Vesktop nativo e flatpak instalados pelo instalador com o Vencord v1.15.16, conta logada, ativar, Discord e gateway conectados pelo túnel, call de voz e Go Live com RTC conectado e mídia só no namespace, "Restaurar rede" de volta à rede normal. Vencord v1.15.16 e Equicord atual compilam o plugin sem erros de tipo. Não testado: distribuição Linux nativa fora do WSL e qualidade do vídeo do Go Live (a captura de tela do WSLg é limitada).

## [2.0.15] - 2026-11-02

### Adicionado

- **GUI Windows: o relatório de bug e o log mostram se a rota estava fragmentando pacotes.** O anexo que "carrega e some" nas rotas grátis do México (2.0.14) vinha de pacotes que chegam fragmentados em IP por dentro do túnel, e o defeito continua no WireSock: outra rota pode fragmentar também, e os relatos de outras rotas (vídeo que não carrega, imagem que não sobe) não diziam se era o caso. Agora o vigia do túnel lê, a cada 45 s, os contadores de remontagem do próprio Windows (`netstat -s -p ip` e `-p ipv6`, pela posição e não pela legenda, que muda com o idioma) e grava no log, a cada 5 minutos, uma linha `fragmentos.ip` com o total do período e a maior leitura. O relatório ganha `fragmentos_v4_15min`, `fragmentos_serie` (uma contagem por leitura), `fragmentos_v4_desde_tunel` e a idade da última leitura, com o estado em `fragmentos_ip` (`ok`, `sem_amostras` ou `indisponivel`). São só contagens: nada é decidido nem mostrado na tela, e a ativação não espera essa leitura.

  **Medido em 02/11, Windows, WireSock 3.4.8.1, com o envio de imagem funcionando nas três rotas:** durante os envios, o contador subiu 28 e 14 em MX-FREE#10 e ficou parado em MX-FREE#14 e US-FREE#38. Sem nenhum envio, ele subiu cerca de 1000 em algumas horas.

  **Limites:** o contador é da máquina inteira (jogo, outro programa e o próprio tráfego de fora do túnel também contam), então um número alto não prova sozinho que a rota fragmenta; o que ajuda é a série na hora do problema. Ele também não diz se o checksum veio errado, o que exige captura com administrador. Só a GUI Windows muda: plugin, Linux e macOS ficam como estão.

## [2.0.14] - 2026-11-02

### Adicionado

- **Experimento (desligado por padrão): abrir o Discord com `--disable-quic` no Windows.** Para separar uma das hipóteses do envio de arquivo que "carrega e some" (#368, #369, #370, #373), que aparece em rotas do México e some ao trocar de rota enquanto o log do WireSock mostra o túnel saudável. Com `"experimentalDesativarQuic": true` no `settings.json` (`%LOCALAPPDATA%\GoLiveBypass\settings.json`), a GUI passa `--disable-quic` ao Discord em toda abertura (ativação, troca de rota, reinício), forçando HTTP/2 sobre TCP em vez de HTTP/3 sobre UDP. Sem a chave, o Discord abre exatamente como antes. A lista de argumentos é fechada: só esse parâmetro, e só com o valor booleano `true` (nem `"true"`, nem `1`); nenhuma outra chave do `settings.json` vira argumento. O relatório ganha `discord_quic` (`padrao` ou `desativado_experimental`) para saber em qual condição cada relato foi gerado. Não é uma correção: é um teste para quem reproduz o travamento. Só vale onde a GUI abre o Discord pelo executável (Windows).

### Corrigido

- **Windows: imagem e arquivo que "carregam e somem" nas rotas gratuitas do México (#369, #370, #373, #400).** Cerca de 1 min depois de o túnel começar a trafegar, o maior pacote que chega por dentro dele cai de 1400 para 1000 bytes. Em US-FREE#54 a resposta já chega em pacotes de até 1000 bytes. Em MX-FREE#17, o pacote de 1400 chega fragmentado em IP (996 + 424), e o WireSock grava o checksum TCP calculado só sobre o primeiro fragmento. O Windows descarta o pacote remontado, o servidor retransmite sem receber confirmação e a conexão nova não termina o TLS. O texto continua saindo pela conexão já aberta, e o anexo, que precisa de uma conexão nova com o armazenamento do Discord, morre em `ERR_TIMED_OUT` no `OPTIONS` do envio. Agora a escolha automática de rota da GUI e do plugin deixa de usar México no plano gratuito do Windows, e a GUI também ignora reservas MX já salvas. Quem está numa rota automática do México sai dela na próxima medição da GUI ou na próxima ativação do plugin. A exclusão é opcional: **Evitar rotas grátis do México** em Configurações na GUI e nas opções do plugin, ligada por padrão.

  **Medido em 30/10, Windows, conta Proton gratuita:** em todos os 51 pacotes fragmentados capturados no WireSock 3.4.8.1 e nos 53 do 3.8.1.1, o checksum gravado é o do primeiro fragmento e não o do pacote inteiro; os 2345 pacotes inteiros da captura do 3.4.8.1 tinham checksum válido. MX-FREE#17, #3, #7 e #11 degradaram aos 73 s na mesma bateria, enquanto US-FREE#54, CA-FREE#29 e NL-FREE#102 ficaram estáveis por 210 s. No Discord real, com o túnel já degradado, a captura de tela travou e sumiu em MX-FREE#17 e foi enviada em ~2 s em US-FREE#54.

  **Por que não `MTU = 1000`:** ele resolve o anexo, porque o MSS cai para 960 e nada mais fragmenta, mas estraga o Go Live. Na mesma rota US-FREE#54, o vídeo ficou bom sem ele e travado com ele (cerca de 2200 kbit/s contra 150 kbit/s enviados), já que o vídeo usa pacotes de cerca de 1140 a 1340 bytes por dentro do túnel. O WireSock não oferece limitar só o TCP. IPv6 no perfil, keepalive, VPN Accelerator e as reservas de rota não mudaram o resultado, e atualizar para o WireSock 3.8.1.1 também não.

  **Limites:** esta é uma forma de evitar o problema, não a correção do defeito, que está no tratamento de fragmentos do WireSock. Não sei o que faz o limite cair para 1000 bytes. Só o MX-FREE#17 e o US-FREE#54 tiveram os cabeçalhos inspecionados. Quem escolhe México à mão, por rota ou por país, continua nele e segue sujeito ao problema. Rota paga, Linux, macOS e o perfil embutido MX-FREE#16 não foram medidos e não mudam. Go Live em rota do México sem `MTU` não foi testado. O standalone não usa esta seleção.

- **`proton-confgen`: a medição de velocidade não dá mais "infinito" no Windows.** A taxa de download e de upload era `bytes / duração`, e no Windows o relógio monotônico do Go tem resolução grossa: uma transferência rápida media 0 s e virava `+Inf` Mbps, que a seleção descarta como capacidade 0, ou seja, servidor inutilizável. Com servidor real isso é raro, mas acontecia sempre no teste local. As durações agora têm o mesmo piso de 1 ms que a latência já usava. Vale para GUI, plugin e macOS, que usam o mesmo helper.

- **GUI Linux: acentos na saída do script não viram mais `�`.** A GUI lê a saída do script elevado (`--status --json`, `--probe`, ativação) convertendo cada pedaço do pipe para texto separadamente. Uma letra acentuada ocupa 2 bytes e, quando o pipe entregava esses bytes em leituras diferentes, cada metade virava `�`: um caminho como `/home/joão/.config` chegava como `/home/jo��o/.config`. O JSON continua válido, mas o caminho fica errado (ele vai, por exemplo, para o marcador de sessão usado na reversão da injeção), e as mensagens de progresso da ativação apareciam corrompidas. A leitura agora junta os bytes de um caractere entre leituras. A divisão depende de como o sistema entrega o pipe e é mais provável com saída grande ou com a GUI ocupada.

- **Relatório de bug da GUI: um erro repetido não expulsa mais o contexto do log.** O buffer em memória (as 1000 linhas mais recentes, que vão no relatório) deveria juntar repetições seguidas numa linha `(xN)`, mas comparava a linha inteira, que começa pela hora: só juntava o que caía no mesmo segundo. Um erro repetido a cada poucos segundos ocupava uma linha por ocorrência e, em alguns minutos, empurrava para fora tudo o que tinha acontecido antes. A comparação agora ignora a hora, e a linha agrupada mostra a primeira e a última ocorrência: `[12:00:00] [error][net] socks.falha (x120, ate 12:01:59)`. O arquivo `gui.log` continua com todas as linhas.

- **Relatório de bug da GUI: a sessão não aparece mais duas vezes no log anexado.** O relatório junta o buffer em memória com o trecho do `gui.log` anterior a ele, procurando no arquivo a primeira linha do buffer. Quando essa linha estava agrupada, o sufixo `(xN)` não existe no arquivo, a busca falhava e o relatório anexava o arquivo inteiro depois da sessão, repetindo tudo. O sufixo agora é ignorado nessa busca.

- **Log da GUI: a taxa do túnel (`rx_taxa_kbps`/`tx_taxa_kbps`) não sai mais dobrada nem negativa.** O diagnóstico lê os contadores do WireGuard a cada 45 s e dividia a diferença sempre por 45 s. Quando uma leitura falha ou é pulada porque a anterior ainda não terminou (comum no Linux, onde a leitura passa pelo script elevado), a diferença cobre 90 s e a taxa saía dobrada; com o túnel reiniciado no meio, os contadores voltam a zero e a taxa saía negativa. Isso enganava a leitura dos relatos ("o upload dobrou", "o upload caiu"). A taxa agora usa o tempo real entre as duas leituras, e uma leitura com contador menor que o anterior sai sem taxa (os totais continuam no log). Só o diagnóstico muda; o túnel não é afetado.

- **API de relatos: título e descrição com acento não são mais recusados perto do limite.** Os formulários da GUI e do plugin limitam o título a 200 e a descrição a 8192 *caracteres*, mas a API conferia os mesmos números em *bytes*. Cada letra acentuada ocupa 2 bytes e um emoji 4, então um título de 200 caracteres em português tinha de 356 a 400 bytes: o relato passava no formulário e voltava com HTTP 400 ("title deve ter no maximo 200 caracteres"), e a pessoa perdia justamente o relato mais detalhado. A API agora conta caracteres, e tudo o que o formulário aceita a API aceita. O limite de 64 KB do corpo da issue continua em bytes.

- **API de relatos: o log anexado não escapa mais do bloco de código da issue.** O log vai dentro de uma cerca de crases e, para não fechá-la, a API trocava toda sequência de 4 crases por 3. Isso não cobria sequências maiores: uma linha com 5 crases virava 4 e fechava a cerca no meio do log, e o resto (links, imagens, títulos) passava a ser renderizado como Markdown na issue pública; 8 crases viravam 6, com o mesmo efeito. A cerca agora tem uma crase a mais que a maior sequência do log (no mínimo 4) e o log é publicado sem alteração.

- **API de relatos: o campo `meta` ganhou teto, e a issue sempre cabe no limite do GitHub.** A validação limitava título, descrição e log, mas não o `meta`, e a rota aceita até 512 KB por requisição. Para caber nos 64 KB do GitHub o corpo só cortava o log, então um `meta` grande deixava a issue acima do limite: com 100 KB de `meta` o corpo saía com 102 KB, o GitHub recusava e a pessoa recebia "falha ao criar a issue no GitHub" (HTTP 502). Agora o `meta` aceita no máximo 64 campos e 8 KB somando chaves e valores; acima disso a API responde 400 com o motivo. Os clientes atuais mandam de 11 (plugin) a cerca de 35 (GUI) campos curtos, de 1 a 2 KB, e não são afetados.

- **Standalone Linux (caminho legado do Tor): baixar o Tor não desliga mais a limpeza na saída do script.** A função que baixa o Tor registrava a própria limpeza de saída (`trap ... EXIT`) para apagar o download, e isso substituía a limpeza geral do script. A partir do primeiro download do Tor, encerrar o script deixava de apagar o arquivo temporário com a senha do sudo e os auxiliares de askpass, e de desfazer uma ativação que falhasse (namespace parcial, Discord fechado). A limpeza do download agora fica isolada na própria função e a geral continua valendo. A GUI, o plugin e o caminho WireGuard não passam por essa função.

- **GUI Windows: o túnel não pega mais atualizadores de outros programas.** O filtro por aplicativo (`AllowedApps`) recebia, além dos caminhos do Discord, a entrada `Update.exe` sem caminho em toda ativação, e o perfil sem instalação descoberta usava `Discord, Discord.exe, Update.exe`. Para o WireSock, uma entrada sem barra é nome de processo e casa por trecho do nome: `Update.exe` pegava o atualizador Squirrel do Slack, Teams e GitHub Desktop e também `MicrosoftEdgeUpdate.exe` e `GoogleUpdate.exe`, que passavam a sair pela VPN. A entrada solta saiu; o `Update.exe` do Discord continua no túnel pelo caminho completo da instalação. Conferido no WireSock 3.4.8.1 (a versão que a GUI instala), num túnel para um endereço que não responde: com a regra antiga, cópias do `curl` chamadas `Slack\Update.exe` e `MicrosoftEdgeUpdate.exe` ficavam sem rede, ou seja, dentro do túnel; com a nova, só o `Update.exe` no caminho do Discord fica dentro. O plugin já usava só o caminho completo. O standalone PowerShell (pausado) ainda grava a lista fixa com `Update.exe`, porque não conhece o caminho da instalação.

- **GUI Windows: o filtro do túnel não aponta mais para um `Update.exe` fora da pasta do Discord.** O `Update.exe` de cada instalação era calculado como "a pasta acima da pasta do executável". Para `Discord\app-<versão>\Discord.exe` isso dá `Discord\Update.exe`, o atualizador certo, mas para o iniciador de primeiro nível, `%LOCALAPPDATA%\Discord\Discord.exe`, que a descoberta também encontra, o resultado era `%LOCALAPPDATA%\Update.exe`: um caminho que não é do Discord e que qualquer programa sem privilégio poderia criar para entrar no túnel. O cálculo agora só sobe um nível quando a pasta é `app-*`.

- **GUI e plugin no Windows: um `.conf` importado não pode mais pôr o computador inteiro na VPN.** O WireSock só lê a regra `#@ws:AllowedApps` dentro da seção `[Peer]`; em `[Interface]` ela é ignorada e o túnel vale para todos os programas. A GUI e o plugin substituíam no mesmo lugar uma regra que já viesse no arquivo e, sem ela, acrescentavam a regra no fim. Um perfil importado com `AllowedApps` em `[Interface]`, ou com `[Peer]` antes de `[Interface]` (ordem que o WireGuard aceita), terminava com a regra em `[Interface]`: o isolamento por aplicativo sumia sem aviso e todo o tráfego do PC passava a sair pela VPN. Agora qualquer `AllowedApps` do arquivo é descartado e a regra é escrita uma vez, no fim da primeira seção `[Peer]`. Conferido no WireSock 3.4.8.1 com um perfil que começa por `[Peer]`: com a configuração gerada pelo código antigo até um `curl` fora da regra entrou no túnel; com a nova, só o executável listado.

- **Plugin: reiniciar o Discord pelo painel não derruba mais o cliente novo com "A JavaScript error occurred in the main process".** O relançamento Linux (netns via `pkexec` e Flatpak) entregava ao processo novo o `stderr` ligado a um pipe do processo atual. Assim que o atual saía (`app.exit`), o pipe quebrava e o primeiro aviso do Discord novo virava `EPIPE` não tratado — relato #367 (Arch/Hyprland). O `stderr` do relançamento agora vai para um arquivo temporário, lido para o diagnóstico de falha e removido depois da confirmação (o cliente mantém o descritor, já sem nome). A GUI já abria o Discord sem pipe (`startDiscord`); o caminho do plugin ficou igual.

## [2.0.13] - 2026-10-19

### Alterado

- **Relatório de bug: a saúde do túnel agora vem do log do próprio WireSock (GUI Windows, modo direto).** Sem o `wg.exe` (o normal nesse modo), todo relatório trazia "handshake: indisponível" e uma queda do túnel passava invisível. O `wiresock-client` já grava no arquivo da ativação (`direct-result.txt.stdout`) cada resposta de handshake (a cada ~2 min) e cada keepalive (a cada 10 s), e a GUI só o lia nos 3 primeiros segundos. Agora o watchdog lê o trecho recente a cada 45 s e registra `tunel.saude` (a cada 5 min) ou um aviso: `wiresock.log_parado` (sem linha nova há mais de 60 s), `handshake.velho` (resposta há mais de 180 s), `handshake.sem_resposta` (dois ou mais handshakes enviados sem resposta, sinal de perda até o servidor), `keepalive.intervalo` (mais de 30 s entre keepalives) e `wiresock.avisos`. O relatório ganha `wiresock_tunel_ativo_ha_s`, `wiresock_handshake_ha_s`, `wiresock_handshakes_10min` (enviados/respondidos), `wiresock_sem_resposta`, `wiresock_keepalive_maior_intervalo_s`, `wiresock_ultima_linha_ha_s` e `wiresock_perfil_ipv6` (o perfil ativo tem endereço IPv6?, só sim/não). Nenhum IP, chave ou caminho sai nesses campos.

  **O que isso mostra e o que não mostra:** separa "túnel vivo" de "túnel morto ou perdendo pacotes". Um servidor que fica lento mas continua respondendo keepalive parece saudável nesses dados, e o "success" do keepalive só diz que o envio local funcionou. Não é prova de que o Discord esteja transferindo bem. Linux, plugin e macOS não ganham esses campos (o Linux já lê o handshake pelo `wg`, e os outros têm motor próprio); só o aviso "indisponível" repetido passa a sair no máximo a cada 10 minutos em qualquer plataforma.
- **Menos ruído no log, para o relatório não ser cortado no meio.** A varredura de pastas do Discord (`scan.inicio`, `scan.raiz`, `scan.candidato`, `scan.install`, `scan.resultado`) e o `running.tasklist` repetiam a mesma foto do disco a cada leitura de status: no relatório #370, 481 das 571 linhas (84%) eram isso, o limite de tamanho cortou o miolo da sessão (a troca de rota) e o aviso de `wg.exe` indisponível aparecia a cada 45 s. Cada linha idêntica agora só é registrada de novo depois de 10 minutos (o que mantém uma varredura recente em todo relatório), e o aviso de estatística indisponível sai no máximo a cada 10 minutos. Se algo muda (um install novo, outro total), a linha nova entra na hora.

## [2.0.12] - 2026-10-18

### Corrigido

- **Instalar o WireSock por cima de uma instalação pela metade não deixa mais a máquina sem internet.** Com um WireSock antigo ou quebrado registrado no Windows (a entrada em Programas e Recursos existe, mas não há `wiresock-client.exe` + `wgbooster.dll` utilizáveis), o setup fixado rodava com `/quiet` e não instalava nada. O sintoma era duplo: o app reclamava "O instalador oficial terminou, mas não deixou um par WireSock SDK compatível" e o Windows ficava sem saída, exatamente o estado que o *Reparo* manual desfez apontando o driver em `C:\Program Files\WireSock Secure Connect\drivers`.

  **Reproduzido e medido na VM Windows 11 (WireSock 3.4.8.1, instalador oficial com SHA-256 fixado):**

  - `/quiet /norestart` sobre a instalação registrada **devolve 0 em 3 s e não escreve um arquivo** — o par continua ausente mesmo 240 s depois. É a origem do erro de popup;
  - `/repair /quiet /norestart` no mesmo estado **restaura o par em 21 s** (3.4.8.1), ou seja, o *Reparo* manual do relato agora roda sozinho;
  - `/uninstall /quiet /norestart` seguido de `/quiet /norestart` **reinstala do zero**;
  - `wiresock-client.exe reset-network-lock` existe e responde 0 ("Network lock has been successfully reset");
  - o serviço de kernel do filtro nesta versão é **`ndiswgc`**, não `ndiswg` — o nome que o código assumia desde sempre, e por isso a checagem de driver nunca via nada em máquina com o SDK atual;
  - o setup pode devolver **antes** da transação do Windows Installer: o `msiexec` continuou rodando depois do `/quiet` e o par só apareceu minutos mais tarde.

  O caminho de instalação (`golive-gui/electron/wiresock.ts`) ficou:

  - **classifica a instalação pela metade antes de instalar** (`classifyWireSockInstallState`: pasta do pacote, registro do Windows ou driver carregado sem par compatível) e, nesse estado, **desinstala primeiro** (`/uninstall`, tolerando 1605/1614) antes de instalar;
  - **espera a instalação assentar** (`waitForCompatibleWireSock`, 90 s) em vez de olhar o par no instante em que o setup devolveu — sem isso a medição acima produzia falso negativo;
  - se ainda assim não houver par, **repara** (`/repair`), o caminho que o usuário precisou fazer na mão;
  - **todo setup tem teto** (5 min instalar, 3 min desinstalar) e a árvore de processos é morta no estouro: um instalador interativo não deixa o app preso em "Iniciando túnel…" nem escrevendo no WireSock depois de o app desistir;
  - **nenhuma falha de instalação sai sem tentar restaurar a rede.** `restoreWireSockNetwork` roda elevada e usa a recuperação oficial do fornecedor (`wiresock-client.exe reset-network-lock`), apaga rota default órfã no adaptador virtual (`0.0.0.0/0` e `::/0` em ProTUN/WireSock) e faz `ipconfig /flushdns`. O script **recusa** quando há `wiresock-client` em execução, para não derrubar o túnel de outro controlador. O popup passa a dizer se a rede voltou — e só afirma isso depois de a sonda confirmar saída.

  **Restaurar internet** também mudou: ele sonda a rede e, sem saída, força a restauração do fornecedor mesmo quando não existe túnel da GUI para parar — antes ele não fazia nada nesse estado. Máquina saudável não paga UAC a mais: uma checagem barata de resíduo (rota default órfã, ou driver sem cliente) decide. Reboot pedido (3010/1641) e cancelamento do usuário continuam saindo limpos, sem tocar na rede.

  **Verificado:** 45 testes em `golive-gui/tests/wiresock-installation.test.ts` (ordem `uninstall` → `install` → `repair` extraída do corpo real de `installOfficialWireSock`, espera de assentamento com prazo, restauração forçada na falha, cancelamento sem mexer na rede, resíduo de rota e `recoverWireSockNetwork`), o guard de ativação, a suíte da GUI (`890` testes) e a execução real na VM Windows 11 do script de recuperação gerado pelo código — que devolveu `{"ok":true,"networkLockReset":true,"dnsFlushed":true,"adapterRoutesCleared":false,"residual":[]}` sem WireSock rodando e `WIRESOCK_RUNNING` (recusa, sem tocar no lock) com um `wiresock-client.exe` vivo.

### Não portado

- **Standalone legado** (`standalone/`): pausado por bloqueio próprio, sem caminho de instalação do WireSock equivalente.

### Plugin Vencord/Equicord: instalar por cima de um WireSock pela metade também sai com a rede restaurada

O plugin tinha o mesmo defeito da GUI (`goLiveBypass/vpn-windows.ts`): instalador concluído sem par compatível, sem remover a instalação anterior e sem restauração. Agora o caminho classifica a instalação pela metade (registro do Windows, pasta do pacote ou driver sem cliente), **desinstala antes de instalar** (`/uninstall /quiet /norestart`), **espera a instalação assentar** antes de desistir, cai no **reparo** (`/repair /quiet /norestart`) se o setup continuar sem instalar, e nenhuma falha sai sem rodar `wiresock-client.exe reset-network-lock` mais rota default órfã e DNS (recusando se houver `wiresock-client` em execução). Todo setup tem teto de 5 min e a árvore de processos é morta no estouro. A mensagem do painel passou a dizer o que aconteceu com a rede. Cancelamento do usuário continua sem tocar na rede.

O **Restaurar rede** do painel não mudou: ali existe uma instância gerenciada em jogo e o plugin segue preservando o lock global que não consegue comprovar como próprio — a regra de dono do plugin continua valendo.

**Verificado:** 16 testes em `golive-gui/tests/plugin-wiresock-install.test.ts` e a suíte completa da GUI. O comportamento dos switches é o medido na VM acima: o plugin reusa a mesma política.

## [2.0.11] - 2026-10-17

### Plugin Vencord/Equicord: a conf WireGuard própria volta a carregar e a ativar (relatos beta)

Três defeitos somados no modo **"Arquivo WireGuard personalizado"**:

- a ativação reimportava a conf pela mesma fila serial que ela própria aguardava — a operação travava em "Preparando perfil e WireGuard" e a fila inteira ficava envenenada (restaurar/provedor nunca mais rodavam);
- a cópia privada do usuário era gravada em `wireguard.conf`, o **mesmo arquivo** que a geração Proton escreve: depois de qualquer perfil Proton, o modo personalizado subia o túnel do servidor Proton apresentando-o como a conf do usuário;
- o logout Proton apagava essa cópia quando o modo selecionado era Proton, e a ativação seguinte morria em "Arquivo WireGuard não encontrado.".

A conf importada passou a ter arquivo próprio (`custom-wireguard.conf`, 0600), a importação interna não reentra na fila e o logout remove só os artefatos do perfil Proton. O layout antigo (conf apontando para o perfil Proton em uso, com o marcador da conta presente) é recusado com "Selecione o arquivo .conf novamente" em vez de subir o servidor errado, e o botão **"Testar .conf"** valida a conf configurada — nunca o perfil ativo do túnel. `AllowedIPs` escrito como as duas metades (`0.0.0.0/1` + `128.0.0.0/1`, usado por alguns provedores) passou a contar como rota padrão, e o erro de rota ausente diz qual rota falta.

**Verificado:** 8 testes em `golive-gui/tests/plugin-custom-config.test.ts` mais a suíte da GUI, o harness real do plugin na VM Windows (`docs/testing/2026-10-17-plugin-conf-propria-e-updater-vm.md`) e o cliente real no Linux (`docs/testing/2026-10-17-plugin-linux-conf-e-updater.md`): conf Proton importada, ativação por polkit, Discord dentro do namespace, handshake confirmado (`wg show`) e saída pelo IP da VPN (205.147.22.22) em vez do IP local do host.

### Plugin: updater sai do journal preso em vez de falhar para sempre

"digest da árvore preparada não confere com a fonte atual" e "update baixado não tem mais a fonte em staging" ficavam no marcador ativo: toda consulta seguinte do painel lançava o mesmo erro antes de baixar e nenhum caminho do updater limpava o journal. Agora esses marcadores vão para quarentena (`plugin-update-pending.json.stale-source-*` / `.missing-staging-*`), o backup órfão do update descartado sai junto e a nova preparação é liberada; a fase `preparing` continua sendo resolvida pela recuperação da abertura.

**Verificado:** 4 testes em `golive-gui/tests/plugin-update-journal.test.ts` e o ciclo real de update no Discord Linux (2.0.10 → 2.0.13 baixado, validado por SHA-256, trocado e recompilado na abertura seguinte, sem journal preso).

### Plugin: o log nasce na primeira escrita (instalação nova)

A poda da cauda do log lia o arquivo **antes** do append; numa instalação nova o `readFileSync` lançava, o `catch` de `persistPluginLogLine` engolia a linha e o `plugin-vpn.log` nunca era criado — o relato de bug de quem nunca teve log saía sem diagnóstico. A poda agora ignora a ausência do arquivo.

**Verificado:** teste novo em `golive-gui/tests/plugin-update-journal.test.ts` (falha sem a correção) e o log real do cliente no Linux.

### Interface: botão "Otimizar rota" vira só ícone em janela estreita

Em janelas com até 640 px de largura o rótulo do botão tomava espaço do seletor de rota, justamente onde a linha é mais apertada (em 641 px o seletor ficava com 145 px). Abaixo desse ponto o botão vira um quadrado de 32 px só com o ícone — que já gira durante a medição — e `title` e `aria-label` continuam descrevendo a ação. O seletor ganha a largura de volta (191 px em 640 px). Na largura de abertura (720 px) nada muda.

**Verificado:** medição em 9 larguras (360–720 px) sobre a folha de estilo do app e `npm test -- tests/proton-ui.test.ts`.

## [macos-0.8.0] - 2026-10-21

### Adicionado

- **Usar no celular (iPhone e Android).** Um ícone novo no topo abre um painel que gera uma conf WireGuard só para o celular, com a sessão Proton já salva, para o app oficial do **WireGuard** (App Store e Play Store). Não há app próprio no celular. Depois de importada, a conf funciona sem o Mac.
  - **Uma conf para iPhone e Android:** só os ranges do Discord vão pela VPN (`162.159.0.0/16`, `104.16.0.0/12`), como no Mac. Os ranges IPv6 da Cloudflare entram nos `AllowedIPs` como buraco negro (a conf Free não tem IPv6), para o Discord cair no IPv4 tunelado. Sem `DNS`: o celular mantém o dele.
  - **Chave própria por geração:** cada geração cria um par de chaves novo e uma conf persistente no Proton (`GoLiveBypass-Celular`), revogável no painel do Proton VPN e válida por 365 dias. Antes de entregar, a chave nova passa pelo `-manual-probe`; se o servidor falhar, o app tenta o próximo por ping, até 3.
  - **Duas entregas:** **QR code**, gerado localmente com `qrcode-generator` (a primeira dependência de runtime do app), e **Arquivo, sem câmera**, mais seguro: a conf nunca aparece na tela, o `.conf` é salvo com `0600` (destino sugerido em Downloads, que o iCloud não sincroniza), o app recusa pastas sincronizadas pelo iCloud (iCloud Drive, e Mesa/Documentos quando "Mesa e Documentos" está ligado, seguindo symlinks) e lembra de todos os arquivos salvos ao fechar o painel, com opção de apagar. Os passos indicam AirDrop para o iPhone e cabo USB para o Android, e desaconselham e-mail, apps de mensagem e nuvem.
  - **A chave privada fica só em memória:** o QR some ao fechar o painel, depois de 5 minutos ou em "Pronto, escaneei". Ela nunca vai para o `golive.conf`, o log, as configurações ou a janela como texto. O Mac não muda: `golive.conf`, modo de conexão, servidor e túnel ficam como estavam.

### Corrigido

- **Uma busca Proton por vez.** A troca automática de servidor não respeitava o bloqueio da busca da janela, e as duas podiam gravar o `golive.conf` ao mesmo tempo. Agora busca da janela, troca automática e geração do celular usam o mesmo bloqueio.

### Verificado neste Mac

- Conf do iPhone gerada por QR (`US-FREE#51`, válida até 21/10/2027). O QR foi decodificado pelo leitor de QR do macOS (CoreImage) com os `AllowedIPs` esperados e sem `DNS`. A página não continha `PrivateKey` em nenhum momento, e fechar o painel limpou o QR.
- Conf gerada por arquivo (`MX-FREE#12`) e salva com `-rw-------` em Downloads. Apagar pelo app removeu o arquivo; fechar o painel com o arquivo salvo mostrou o lembrete.
- **Android real:** conf importada pelo QR no WireGuard, live no Discord com câmera funcionando.
- **iPhone real:** testado por outra pessoa com o DMG universal 0.8.0, funcionando.
- Uma das gerações de teste falhou de verdade no `-manual-probe` (preflight da Cloudflare estourou o prazo), o que levou à nova tentativa com o próximo servidor.
- `golive.conf` com o mesmo SHA-256 antes e depois, e `protonServer` do Mac inalterado.

### Falta validar com os aparelhos

- Mac e celular conectados ao mesmo tempo no Proton Free.
- O nome do dispositivo no painel do Proton.
- A recusa ao iCloud Drive num Mac com iCloud Drive ligado.

### Fora desta versão

- Renovar a conf do celular sem escanear de novo. Exige `serialNumber` no JSON da geração e saída JSON no `-renew-serial` do `proton-confgen`.
- Listar ou revogar as confs do celular pelo app, e a mesma função na GUI Windows/Linux.

## [macos-0.7.1] - 2026-10-17

Ajustes da revisão da 0.7.0.

### Corrigido

- **Restaurar internet também na desativação automática.** Se o túnel não cai depois de o Discord fechar, o erro vai junto no estado do túnel e o botão aparece com um aviso próprio ("Não deu para desligar o túnel. Use Restaurar internet."), que o IP de saída não sobrescreve, como o texto da 0.7.0 prometia.
- **Desativação pendente sobrevive a um encerramento abrupto.** Se o app morrer na espera e o túnel ficar de pé, no boot ele retoma a espera (Discord aberto) ou derruba o túnel (Discord fechado), em vez de deixar o túnel órfão com a preferência "inativo".
- **Mensagens de erro sem "veja o log" escondido.** Com o log desligado por padrão, elas agora mandam ligar o Modo desenvolvedor em Configurações. O Otimizar rota sem velocidades medidas diz "A medição não retornou velocidades válidas de download e upload.", como a GUI.
- **Checar atualizações** responde "Já está procurando, aguarde…" no clique repetido durante a busca.
- **Desligar não exige o helper desta versão.** Se o helper instalado não bate com os binários do app (atualização que trocou o helper, bundle alterado), desativar, Restaurar internet e a limpeza do boot tentam antes o `sudo -n helper down` do helper instalado, que usa os binários da pasta root dele. Só se isso falhar o app reinstala o helper e pede a senha. Antes, cancelar essa senha deixava o túnel de pé e o Restaurar internet sem efeito. Ativar continua exigindo o helper desta versão. Mesma regra da 2.0.12: nenhuma falha sai sem tentar restaurar a rede.
- **Restaurar internet confere a saída.** Depois de limpar o túnel, o app testa se o Discord responde direto e mostra "Internet restaurada." ou, sem resposta, mantém o botão com "o Discord ainda não responde, confira o Wi-Fi".
- **Pergunta de rota:** uma rota salva vazia (`{}`) não conta mais como rota usada, mesma correção da GUI na 2.0.12.

### Interface

- **Otimizar rota vira só ícone quando a linha da rota é estreita** (como a GUI 2.0.11). Por container query, vale tanto na janela de 420 px quanto na coluna da direita do layout em duas colunas. Medido em 420 px: a seleção passou de 220 para 306 px e mostra servidor e cidade inteiros.

### Testes e docs

- Testes com um `proton-confgen` falso cobrem os modos manual (`-manual-probe`) e speed (`-speed-test`, `-exclude-servers`, sem `-require-discord`) e a exigência de download e upload medidos.
- `docs/acceptance-macos.md` ganhou os fluxos da 0.7.0: desativação adiada, rotas Proton, troca automática, tema, ícones e abrir ao iniciar a sessão.

## [macos-0.7.0] - 2026-10-17

Paridade com a GUI Windows 2.0.10 onde a arquitetura do macOS permite (split por IP, helper root).

### Adicionado

- **Topo com Configurações, Como funciona e Checar atualizações.** O painel *Como funciona* explica o passo a passo do macOS, inclusive que a separação é por endereço e não por processo. *Checar atualizações* mostra o resultado no tooltip.
- **Configurações:** tema (Sistema, Claro ou Escuro, pelo `nativeTheme.themeSource`, que troca também o vidro da janela), abrir ao iniciar a sessão (o app sobe só na barra de menu e religa o bypass se ele estava ativo), modo desenvolvedor (log na janela), rota automática ou manual, troca automática de servidor e o opt-in do Vencord, que sai do card Extras.
- **Conexão em abas (Proton Otimizado | Arquivo .conf)** com o plano da conta (`-check-plan`, só pela sessão salva) e *Atualizar plano*.
- **Escolha da rota:** lista do catálogo MX/US com ping. A rota manual valida o servidor com `-manual-probe` e fica mantida; a automática fica com o menor ping. Na primeira abertura no modo Proton, uma pergunta única pergunta qual das duas o usuário quer. A regra é a mesma da GUI (`src/main/proton/route-prompt.ts`).
- **Otimizar rota:** `-speed-test` mede download e upload de verdade num túnel netstack do próprio `proton-confgen`. Por isso, ao contrário do Windows, o Discord **não** fecha durante a medição e as rotas do Mac não mudam. Medido neste Mac: 6 de 8 rotas medidas, ~16 Mbps de download e ~9 Mbps de upload. O `-require-discord` ficou de fora porque, com ele, nenhuma rota passava no macOS.
- **Card de ping** com o bypass ativo: ping até `gateway.discord.gg`, que fica nos ranges tunelados, a cada 10 s. Sem download/upload: com o Discord parado eles ficavam em 0 quase o tempo todo. O helper não muda e não pede a senha de novo.
- **Troca automática de servidor** (rota automática, conta Proton): três falhas seguidas da sonda pelo túnel (~45 s) geram o próximo melhor servidor, sem o atual, e trocam o túnel sem reiniciar o Discord.
- **Reiniciar bypass:** derruba e sobe o túnel numa operação só e reinicia o Discord.
- **Ícones com a rosa da GUI Windows:** no Dock, a rosa branca num quadrado grafite com brilho rosa; na barra de menu, a silhueta da rosa como imagem template, que segue o tema claro ou escuro. Gerados por `scripts/make-icons.swift` a partir de `golive-gui/build/icon.png`.
- **Restaurar internet:** aparece depois de uma falha de ativação ou desativação e roda o `down` idempotente do helper.

### Alterado

- **Desativar não fecha mais o Discord.** Com o Discord aberto, o túnel fica no ar até ele fechar; o app confere a cada 10 s e então desliga o túnel e restaura a rede. Reativar cancela a espera, *Desativar agora* mantém o comportamento antigo e uma suspensão nessa espera não religa ao acordar. Como o split é por IP, enquanto a desativação estiver pendente outros sites nos mesmos ranges da Cloudflare também continuam no túnel.
- **Janela redimensionável:** duas colunas quando larga, uma quando estreita, com o conteúdo rolando por dentro.
- Animações leves (painéis, avisos, ponto de status), desligadas com `prefers-reduced-motion`.

### Corrigido

- **Sair nunca fica preso:** a limpeza tem prazo de 90 s (`QUIT_CLEANUP_TIMEOUT_MS`) e o app encerra mesmo que algum passo trave.

### Verificado ponta a ponta (DMG universal instalado, macOS 26, conta Proton Free)

- Pergunta de rota na primeira abertura, plano "Proton VPN Free" e ativação pela `utun5`.
- **Troca automática com falha real:** o perfil salvo fechava o handshake mas não passava dados ("País indisponível", ping sem resposta). Três sondas depois, o app gerou `US-FREE#135`, trocou o túnel e a saída voltou (US) sem reiniciar o Discord.
- Card de ping: 117 a 199 ms até o gateway do Discord pelo túnel.
- Otimizar rota com o bypass ativo e o Discord aberto: `MX-FREE#16`, ↓ 22,7 / ↑ 8,7 Mbps. A ativação seguinte saiu pelo México.
- Desativar com o Discord aberto: estado pendente, túnel no ar e mesmo PID do Discord. Ao fechar o Discord, o túnel caiu e a saída voltou para BR. Reativar na espera cancelou sem reiniciar o Discord.
- Reiniciar bypass (Discord com PID novo, saída MX), Restaurar internet (zero rotas do túnel e zero rejeições IPv6) e Sair com o túnel ativo (1 s, rotas limpas). Ao reabrir, a reconexão automática voltou pelo México.
## [macos-0.6.0] - 2026-10-08

Primeira release do cliente macOS no repositório oficial (tag `macos-v0.6.0`).

### Alterado

- **Vencord/FakeNitro é opt-in:** a injeção só acontece com a opção **Extras › Instalar o Vencord com o plugin FakeNitro** ligada (desligada por padrão). O FakeNitro só é ligado se o usuário nunca escolheu nada para ele no Vencord, e o app do Discord só é tocado depois de a permissão de Gerenciamento de Apps estar confirmada (com o Vencord já injetado, o único ajuste é o FakeNitro, que fica num arquivo do próprio usuário).
- **Releases não viram latest:** `golive-gui-mac/scripts/release-mac.mjs` (usado pelo workflow `release-macos.yml`) cria a release `macos-v<versão>` com `make_latest: false`, confere antes de publicar o DMG (versão, repositório de atualização e `proton-confgen` contra o manifesto) e, depois, os assets, o digest e que `/releases/latest` não mudou — se algo falhar, volta a release para draft, devolve a latest anterior e falha. Drafts são publicados com `acao=publicar-rascunho`, nunca pelo botão do GitHub (que marca latest por padrão).
- **Atualização conferida:** o updater só oferece release com SHA-256 publicado (digest do GitHub ou sidecar `.sha256`), confere o DMG baixado antes de abrir e baixa só a release que o próprio app encontrou. Tags `macos-vX.Y.Z` são escolhidas pela maior versão, sem depender da ordem da API.
- **`proton-confgen` da fonte:** compilado de `tools/proton-confgen` para darwin x64/arm64 com as flags determinísticas da GUI, juntado em universal e descrito em `proton-confgen-manifest.json` (commit da fonte, versão do Go e SHA-256). O app recusa rodar um binário que não confere com o manifesto; o binário deixou de ser commitado.
- **Conf sem keepalive:** perfis sem `PersistentKeepalive` recebem `25`, para o handshake não depender de o Discord estar aberto.

### Corrigido

- Ícone da barra de menu (antes invisível) e ícone próprio do app e do DMG.
- `ProtonFetcher` não fica mais preso em `busy`: falha ao iniciar o processo resolve na hora e cada etapa tem limite de 3 minutos.
- Rotas IPv6 de rejeição que sobram de um crash são removidas ao abrir o app sem túnel ativo.
- Reiniciar o Discord não deixa promessa pendente quando o `spawn` falha.
- **Abertura não pode mais travar o botão Ativar:** a limpeza de rotas IPv6 do arranque roda dentro da operação do túnel e segura o estado `busy` sem emitir evento; um renderer que carregasse nessa janela ficava com o botão desabilitado até reiniciar o app. A limpeza agora devolve o estado ao terminar.
- **Guarda de release falha fechada:** erro de API ao ler `/releases/latest` interrompe antes de publicar (antes era lido como "repositório sem latest" e deixava passar), digest ausente na resposta é erro em vez de conferência pulada, e a reversão para draft reporta a própria falha em vez de morrer no meio.
- **Atualização a partir de build beta:** a comparação de versões do updater quebrava com sufixo de prerelease e nunca oferecia a versão estável seguinte.

### Removido

- Cópia não usada de `golivebypass.js` em `golive-gui-mac/resources/extra/bypass/`.

### Infra

- Workflow `macos-tests.yml`: typecheck, testes e build do `proton-confgen` em PRs e pushes que tocam o cliente macOS.
## [2.0.10] - 2026-10-15

### Windows: "Iniciar com o Windows" grava a Run key pelo Electron, sem abrir o `reg.exe add`

O Microsoft Defender barrou, numa máquina de teste, o `reg.exe add HKCU...Run /v GoLiveBypass ... --hidden` que o app abria como processo filho, com a detecção `Trojan:Win32/Commando.A!ml` ([#361](https://github.com/bezumiya/GoLiveBypass/issues/361)). O app agora grava o valor com `app.setLoginItemSettings({ openAtLogin, path, args: ["--hidden"], name })`, que o Electron 43 aceita no Windows e executa dentro do próprio processo. O valor gravado é conferido (`"exe" --hidden`, exatamente); se não sair igual, o `reg.exe add` de antes entra como reserva, então o toggle não perde função. Desligar e ler o estado continuam como estavam. O log do app registra qual caminho gravou (`[autostart] run.gravado | via=electron` ou `via=reg.exe`), o que ajuda a diagnosticar numa máquina que acuse.

**Verificado:** testes com o registro simulado (Electron grava certo, não grava e grava errado) e `tsc`. **Não verificado:** que o Defender deixe de acusar. Isso só dá pra saber na máquina que acusou, e uma gravação de persistência pode continuar sendo observada mesmo sem o `reg.exe`. A assinatura do `.exe` segue sendo o que resolve de vez.

### Windows: Sair, Desativar e Restaurar internet sem UAC (o único pedido é o da ativação)

O `wiresock-client` roda elevado e um app comum não consegue encerrá-lo, então parar o túnel exigia um UAC no Sair. Agora o worker elevado da **ativação** (que já pede o UAC) não termina depois de subir o túnel: ele fica vivo como **supervisor** e para o próprio túnel quando o app manda (arquivo de sinal em `wiresock-stop.flag`, na pasta do app) ou quando o app fecha, mesmo que tenha caído, com 3 checagens seguidas sem o PID (cerca de 1,5 s) pra não parar por engano. O app lê o resultado no mesmo formato da limpeza e só o aceita se nenhum WireSock continuar rodando.

- **Mesma proteção:** o supervisor só para o túnel do perfil da GUI, com a mesma checagem de dono do script de limpeza (`WIRESOCK_EXTERNAL` e `WIRESOCK_INSPECTION_FAILED`, sem tocar em WireSock alheio). Se o túnel dele já tinha saído sozinho (por exemplo, uma nova ativação o trocou), o supervisor só encerra, para não derrubar o túnel novo, que usa o mesmo perfil.
- **Reserva com um UAC:** sem supervisor (túnel de uma sessão antiga, ou supervisor que já morreu) ou se ele não responder em 20 s, o app volta a usar a limpeza elevada, que antes abria **dois** PowerShell elevados por operação (um só para inspecionar de quem era o `wiresock-client`, porque um app comum não lê a linha de comando de um processo elevado, e outro para limpar). O script elevado da limpeza já repete a mesma checagem de dono e falha fechada, então a inspeção elevada foi removida: sobra **um** UAC. Se nenhum WireSock estiver rodando, não pede UAC; WireSock externo ou misto que a leitura sem administrador já identifica continua recusado antes de qualquer UAC.
- Se o UAC da limpeza for cancelado, ela continua sem ser confirmada e o processo fica como residual (antes ficava `processResidual: false`, o que escondia que o túnel seguia vivo). O primeiro passo do Reiniciar bypass pedia três UAC e cai para um quando precisa dessa reserva.
- **Sem túnel órfão:** fechar o app à força também para o túnel, porque o supervisor percebe que o app sumiu.
- Vale para Sair, desativação adiada, Restaurar internet e o primeiro passo do Reiniciar bypass.
- **Escopo:** só a GUI no Windows. O plugin Vencord/Equicord e o standalone têm transporte próprio e seguem como estavam (um pedido de administrador por operação elevada); Linux e macOS não são afetados, porque o código novo é só do Windows.

**Segurança, para o mantenedor revisar:** um PowerShell elevado fica vivo enquanto o túnel dura, e o app comum fala com ele por um arquivo de sinal numa pasta do usuário. Esse arquivo só dispara a parada do próprio túnel (não passa comando nem caminho); quem controla a pasta do usuário já pode encerrar o app e o processo de usuário, e a parada continua exigindo o mesmo perfil.

**Verificado:** testes do script gerado (fica vivo, sinal, 3 checagens, dono, formato do resultado, não derruba túnel novo) e da parada no app (sinal e resultado, supervisor morto, resultado que não bate com o sistema, sem resposta no prazo), mais a análise sintática do PowerShell gerado. **Não verificado:** o supervisor com UAC de verdade no Windows de outra pessoa e o caso de PID reaproveitado (o supervisor só não pararia sozinho).

### Windows: varredura do Discord 35x mais rápida, menos processos em segundo plano e melhorias na janela

**Desempenho (medido no Windows 11, WireSock 3.4.8, Electron 43.4.1):**

- **Varredura de instalações do Discord: 35,5 s → 0,98 s** (mediana de 5 execuções; saída idêntica à anterior, mesmos 6 processos e mesmas 2 entradas de registro). O script lia até 384 chaves de `Uninstall` pelo provider do PowerShell (`Get-ItemProperty`/`Get-Item`) e importava o módulo CIM. Agora usa `RegistryKey` (.NET) e `[wmisearcher]`, com o mesmo JSON (`schema = 1`) e os mesmos limites (64 processos, 128 chaves, sentinelas). Como o app desistia em 3 s, **toda varredura falhava** e caía no caminho alternativo (só as raízes), então o Discord de `app-x.y.z` registrado no registro nunca era visto. O runner assíncrono passa de 3 s para 8 s de limite (não trava a janela).
- **"O Discord está aberto?": 7 `tasklist` por checagem (um por variante do Discord) → 1** (`/FO CSV`, parser com casamento exato do nome de imagem, sem casar por substring). ≈610 ms → ≈380 ms por checagem.
- **Leitura de tráfego do `ProTUN`: PowerShell → `netsh`** (≈600 ms → ≈90 ms por leitura). A prontidão do túnel lia a cada 1 s e o monitor de failover a cada 3 s, e a chamada de PowerShell falhava sempre em instalações sem o adaptador. O PowerShell fica só de reserva se o `netsh` não rodar.
- **Sonda periódica de rota (60 s) removida.** Ela copiava um `.exe` com nome aleatório (`.golive-route-probe-*.exe`) para a pasta do Discord a cada minuto, só para gravar log (`mode: log-only`). Com Controle de Aplicativo/Smart App Control ativos o Windows bloqueava a cópia e a Segurança do Windows exibia "Parte deste aplicativo foi bloqueado" repetidamente.
- `reg.exe` (autostart) e `wg show` passam a rodar com `windowsHide`, sem abrir janela de console.
- A janela principal abre **antes** da revalidação de sessão residual do boot (que fecha/reabre o Discord e leva dezenas de segundos).

**Funcionalidades:**

- **Desativar não fecha mais o Discord.** O Discord que já está aberto segue no túnel até ser fechado; nesse momento o app derruba o túnel e restaura a rede sozinho (vigia a cada 5 s, cancelada se o usuário reativar). "Sair" do app continua limpando tudo na hora.
- **Reiniciar bypass** (botão sob a ação principal, só com o bypass ativo): refaz a ativação inteira sem desativar e ativar à mão. **Checar updates** (ícone ao lado de "Como funciona"), com o resultado no tooltip.
- **Card de tráfego** com o bypass ativo: ping até o servidor da VPN (medido com `ping`) e, quando o adaptador `ProTUN` existe, velocidade atual, upload e download. No log do modo desenvolvedor, uma queda brusca de upload vira o aviso `queda.upload`.
- **Modo desenvolvedor** disponível também no app empacotado (Configurações), com a janela de logs. **Iniciar com o Windows** foi para as Configurações.
- **Janela redimensionável**: colunas empilham na vertical em largura estreita e o conteúdo rola por dentro. Depois que o usuário redimensiona, o app para de forçar a altura.
- Painel **"Como funciona"** (ícone ao lado de Configurações) com o passo a passo, e os textos explicativos soltos saíram da tela principal. Travessões removidos dos textos da interface.
- Animações suaves (fundo dos diálogos, troca de painéis, avisos, ponto de status), as de movimento são desligadas com `prefers-reduced-motion` (as transições suaves de cor continuam).

**Limitações conhecidas:** sem o adaptador `ProTUN` (WireSock sem `-lac`) o card mostra só o ping (as células de upload e download ficam escondidas). O contador de bytes do WireSock (`wgb_get_tunnel_state`) só pode ser lido de dentro do processo `wiresock-client.exe`. Testamos `-lac` e revertemos: ele cria uma rota padrão na interface virtual. O tamanho da janela não é lembrado entre aberturas.

**Testado e descartado:** direcionar só o gateway do Discord pelo túnel (`AllowedIPs = 162.159.128.0/20`) para a call e a stream saírem direto. Com a opção ligada, as streams ficaram pretas. Não faz parte desta mudança.

Cobertura: `traffic-log.test.ts`, `qualidade-de-vida.test.ts`, `wait-condition.test.ts` (parser do `tasklist` e vigia do Discord), `windows-discord-discovery.test.ts` (limites e ausência dos cmdlets lentos) e ajustes em `ativacao-guard.test.ts`.

### Windows: "Sair" que não travava mais, correção do CSS, menos processos em segundo plano e sem congelar na ativação

**Correção: "Sair" com o bypass ativo travava para sempre (existe desde o 2.0.9).** O encerramento do app embrulhava o `deactivateAll()` na fila serial de operações (`withWireSockLifecycle("encerrar-windows", ...)`), e o `deactivateAll()` enfileira a si mesmo de novo na mesma fila (`"desativacao"`). A fila não é reentrante: a operação de dentro espera a de fora terminar, e a de fora espera a de dentro. O app nunca chegava a `app.quit()`, não restaurava a rede e deixava o `wiresock-client` rodando, e quem forçava o fechamento ficava com um túnel órfão (o que, na ativação seguinte, exigia a inspeção elevada e podia falhar com `spawn EPERM`). O sintoma no log é `inicio de operacao serializada | operation=encerrar-windows` sem o `fim` correspondente. Agora o "Sair" chama o `deactivateAll()` direto: a parte dele que mexe na rede já roda na fila `"desativacao"` (o preâmbulo corre fora dela, o que basta para o encerramento). A limpeza ganhou um prazo de 90 s (`QUIT_CLEANUP_TIMEOUT_MS`): se algum passo travar, por exemplo um pedido de administrador sem resposta, o app encerra mesmo assim em vez de ficar preso. O prazo vale em todas as plataformas, inclusive no encerramento do Linux. Reproduzido com uma cópia fiel da fila, que trava, e conferido na tag `v2.0.9`, na beta-5 e na beta-7. O teste novo prende o "Sair" sem a fila e com prazo.

**Teste de fumaça do app empacotado** (`golive-gui/scripts/smoke-gui.mjs`): abre o executável gerado pelo `electron-builder --dir` com pastas de dados e de perfil vazias e temporárias, conecta pela porta de depuração do Chromium e confere a janela real (CSS carregado no nível de cima, os três ícones do topo na mesma linha, o painel "Como funciona" abrindo, versão na tela, nenhuma exceção de JavaScript na carga e o "iniciado" no `gui.log`). Não ativa o bypass: túnel, rede e o "Sair" com o bypass ativo continuam no teste manual. Uso: `node scripts/smoke-gui.mjs <executável> [--json <arquivo>]` (no Linux, dentro do `xvfb-run`).

**Correção (regressão do PR anterior):** a fusão de um conflito em `src/style.css` deixou a regra `.manual-target-dialog__feedback` sem o `}` de fechamento. O navegador aninha tudo que vem depois dentro da regra aberta, então **todo o CSS adicionado no PR anterior deixava de valer**: o terceiro ícone do topo (atualizar) caía numa linha abaixo, e o card de tráfego, o painel "Como funciona", as animações e o layout estreito ficavam sem estilo. Corrigido, com um teste que reprova CSS de chaves desbalanceadas ou de regras aninhadas por engano.

**Medição (Windows 11, bypass ativo, janela visível, 40 s):** o 2.0.9 original criava **97 processos filhos** (38 `tasklist`, 25 `cmd`, 19 `sc`, 14 `powershell` e a sonda de rota). Esta versão cria **33** (13 `tasklist`, 13 `netsh`, 4 `ping`, 2 `where`, **nenhum `powershell`**), medidos antes da última otimização do `netsh` do failover, que tira os 13 `netsh` quando não há adaptador `ProTUN`. Na ativação com um túnel órfão de uma sessão anterior foram **observados 3 PowerShell** abrindo. Pelo código, são a inspeção elevada do túnel antigo, a limpeza dele e o início do túnel novo (não conferi cada um); sem túnel órfão o esperado é só o do início, o que ainda não foi medido.

**Menos processos filhos com o bypass ativo** (o app criava processos sem parar: o amostrador de failover roda a cada 3 s, o monitor do card a cada 2 s, e vários caminhos usavam `execSync`, que no Windows passa por um `cmd.exe` e dobra a contagem):

- A **espera do processo do WireSock na ativação** deixa de ser síncrona. `isWireSockProcessPidAlive` rodava `execSync tasklist` até 13 vezes seguidas na thread principal, o que **congelava a janela por alguns segundos a cada ativação**. Agora é assíncrona (`tasklist /FO CSV`, comparando imagem e PID exatos por coluna).
- O **amostrador de failover** faz um único `tasklist` com todos os processos e deriva dali "o Discord está aberto" e "o WireSock está vivo", em vez de um `tasklist` para cada pergunta; e lê o estado do WireSock **uma vez** por amostra, repassando a resposta ao status da CLI (`activeHint`) em vez de perguntar duas vezes em paralelo.
- `isWireSockActiveAsync` consulta o processo (`tasklist`) **antes** dos dois `sc query`. O resultado é o mesmo "serviço rodando OU processo vivo"; com o túnel ativo, o processo responde no lugar de até três consultas.
- A procura da CLI do WireSock (`findWireSockCli`) fica **em cache por 60 s**, inclusive o "não achei" (2 `where` síncronos por chamada).
- O **monitor do card**: o ping passa de a cada 2 s para a cada 10 s, e sem o adaptador `ProTUN` o `netsh` só é revisto de 30 em 30 s (antes devolvia sempre nulo a cada 2 s).
- O **amostrador de failover** também lembra por 30 s que o adaptador `ProTUN` não existe e pula o `netsh` nesse intervalo (a prontidão do túnel não faz isso, para ver na hora um adaptador que apareça depois do início).
- A vigia da **desativação adiada** passa de 5 s para 10 s: o túnel cai até 10 s depois de fechar o Discord, com metade das consultas.
- `execSync` virou `execFileSync` em `wiresock.ts` (`sc.exe`, `tasklist`, `where.exe`): sem a camada de `cmd.exe`, cada chamada cria um processo em vez de dois.

**Interface:**

- **Janela compacta** (Configurações, desligada por padrão): abre na largura mínima (360 px), com o layout em coluna, e **trava o tamanho**. Vale na hora ao ligar ou desligar, a altura continua seguindo o conteúdo, e a preferência fica em `janelaCompacta` no `settings.json`. Desligada, a janela segue redimensionável (mínimo 360 × 420 px).
- O painel "Como funciona" ganhou uma **ilustração animada** (SVG inline): o Discord vai pelo túnel até o servidor VPN e os outros apps seguem direto pela internet. Usa as cores do tema, tem título e descrição para leitor de tela e fica parada com `prefers-reduced-motion`.
- O card de tráfego mostra **só o ping**, sem células vazias, quando não há adaptador `ProTUN`.
- Os textos de apoio das Configurações quebram em até 2 linhas em vez de serem cortados com reticências, e a largura mínima da janela sobe de 340 para 360 px (a 340 o botão "Proton Otimizado" estourava 2 px).
- A leitura do `netsh` ignora diferença de maiúsculas no nome do adaptador.
- "Checar updates" diz **"Já está procurando, aguarde"** quando já há uma verificação em andamento, em vez de responder "você está na versão mais nova" sem ter conferido (`checkWindowsUpdate` volta na hora nesse caso).

**Limpeza:** código morto da sonda de rota removido de `electron/main.ts` (imports, `logRouteProbe` e as variáveis do vigia que só eram escritas). `route-diagnostics.ts` e `discord-scope-proof.ts` continuam no repositório, sem uso no `main.ts`.

**Comportamentos que valem registrar:**

- O modo desenvolvedor, quando ligado, **reabre a janela de logs sozinho ao iniciar o app** (a preferência fica no `localStorage`).
- A desativação adiada pode terminar em `recovery_required` se a restauração da rede falhar quando o Discord fecha.
- "Reiniciar bypass" zera a assinatura da última ativação, então ignora a guarda "já ativo com a mesma configuração".
- A janela só é criada no boot se o app não iniciar oculto no login.

**Fora do escopo (declarado):** o **plugin Vencord/Equicord**, o **standalone**, o **Linux** e o **macOS** não foram portados nem testados. Atenção: o renderer e o `electron/main.ts` são compartilhados, então a **janela redimensionável** e o **modo desenvolvedor no app empacotado** valem também no Linux e no macOS, sem teste nessas plataformas. Lendo o código do plugin: ele não usa a varredura de registro que levava 35 s (tem a própria detecção e já agrupa as consultas CIM em `vpn-windows.ts`), mas a taxa de processos dele não foi medida.

### Plugin Vencord/Equicord: o #344 foi restaurado na linha (lock do updater, captcha e API de notificações)

- O [#344](https://github.com/bezumiya/GoLiveBypass/pull/344) entrou na linha em 12/10 (`release/2.0.10-beta-4`), mas **não é ancestral da beta-10**: a beta-5 saiu de uma base anterior a ele e o conteúdo desapareceu dali em diante. A beta-4 tinha o fix, os dois testes e o workflow; da beta-5 até esta estável, não. Esta seção registra a restauração completa dele.
- **Lock do updater:** `releasePluginUpdateLock` fechava de novo o descritor que a aquisição já havia fechado. Nesse intervalo o número pode pertencer ao SQLite, ao logger ou a um socket do Wayland/Chromium do próprio cliente, e o segundo `closeSync` derrubava recurso alheio. O lock passa a guardar só o token e a liberação apenas remove o arquivo. A linha registrou `Crashing due to FD ownership violation` no Chromium durante a beta-3 sem causa confirmada — esta é uma causa plausível, não uma confirmação.
- **Ambiente do relançamento Linux:** `XAUTHORITY` entra na lista preservada (X11/XWayland); o `--env=CHAVE=valor` do `netns-launcher` já separava nome e valor nesta linha.
- **CAPTCHA do login Proton:** `solveCaptcha` volta a entregar o resultado estruturado (`{ok:true, token}` / `{ok:false, code}`) ao controller, em vez de virar `null` no cancelamento; o cancelamento e o token deixam de se perder no caminho.
- **API de notificações do cliente:** o objeto `Toasts` do Equicord atual só tem `show`/`pop` — `Toasts.Type` e `Toasts.Position` não existem mais, e o `showToast` é `(mensagem, tipo, opções)` com `position` numérico. As 17 chamadas de `Toasts.Type` e as 2 de `Toasts.Position` do renderer foram trocadas por `showToast(mensagem, "success"|"failure"|"custom", { position: 1 /* BOTTOM */ })`; sem isso, cada aviso do plugin (inclusive o de atualização pendente) lançava `TypeError` no cliente atual.
- **Tipos e processo:** `managedConflict` declarado no status usado pelo renderer, `OpenDialogOptions` explícito no diálogo de importação e o `stdio` explícito removido do `execFile` assíncrono do snapshot do WireSock.
- Cobertura: `tests/test-plugin-update-lock.mjs` (descritor reutilizado continua aberto depois da liberação, locks aninhados só removem o arquivo na última, lock de outro dono preservado), `tests/test-plugin-netns-environment.mjs` (parser do launcher com argv gravável, `XAUTHORITY` preservado, filtragem do ambiente e o binário embutido conferido por SHA-256) e `tests/test-plugin-runtime-compatibility.mjs` (executa o `reloadForPreparedPluginUpdate` real com a API atual de notificações e a ponte de CAPTCHA estruturada). O workflow `plugin-startup-regressions.yml` roda os três junto do contrato do archive a cada mudança em `goLiveBypass/`.
- Pinos removidos, não re-apontados: `tests/test-plugin-update-notification.mjs` deixou de fixar `Toasts.Type.CUSTOM`/`Toasts.Position.BOTTOM` (a forma antiga da API); o contrato da chamada ficou no teste de runtime, que executa a função real.
- Escopo: só o plugin Vencord/Equicord (Windows e Linux); a GUI e o standalone têm caminhos de atualização próprios e não usam esse lock nem essa API. Limites: o crash de FD não foi reproduzido ponta a ponta (a prova é comportamental); a fonte C do `netns-launcher` desta linha separa nome/valor no próprio `argv` (equivalente à troca do #341, que não foi copiada, e o binário embutido segue o contrato de SHA-256 da linha); e `tests/test-plugin-proton-audit.mjs`/`-proton-edge.mjs` falham por resolução de módulo antes e depois desta mudança (nenhum workflow os roda).

## [2.0.10-beta-10] - 2026-10-14

### Linux: a autorização do sudo passa a ser lembrada e a senha é pedida uma vez por operação

- Relato (NixOS 26.05, mesmo host da #345): "o processo de fazer sudo está pedindo senha pra cada pequeno processo que exige sudo, ele não lembra da escalação" — a ativação (preparo + ativação) e a troca de rota abriam um diálogo por spawn interativo, e nenhuma operação seguinte reconhecia a autorização recém-concedida.
- Causa 1 — **a validação matava o ticket**: o script validava a senha com `sudo -S -k -v`, e no sudo 1.9.17p2 o `-k` aceita a senha mas **não deixa credencial utilizável** (medido na VM `nixos-26.05`: `-S -k -v` retorna 0 e o `sudo -n` seguinte volta a exigir senha, inclusive no mesmo processo). Sem `-k`, a validação grava o ticket e o `sudo -n` seguinte funciona. O mesmo valia para o reenvio por comando (`-S -k -p ''`) e para o askpass (`-A -k -v`) — todos agora sem `-k`, com o arquivo da senha continuando como reserva quando o ticket não existe/expira. O `tee` (única chamada que recebe dados pelo stdin, usada no `resolv.conf` do namespace) passa a usar `-n` quando o ticket está vivo, porque a linha da senha iria junto para o arquivo de destino; sem ticket, o conteúdo original é anexado depois da senha como antes.
- Causa 2 — **um prompt por spawn**: o sudo do NixOS usa `timestamp_type` por tty e, sem terminal (a GUI não tem), cai no processo pai — então o ticket **não cruza processos** da GUI (medido: mesmo processo reutiliza; subshell/processo separado/setsid não). Cada spawn interativo abria o próprio diálogo: zenity/kdialog no Linux do usuário, polkit via `pkexec` ou o modal da GUI quando não havia provedor. Agora a operação da GUI manda `GOLIVE_SUDO_UI=1`: o script não abre diálogo externo e sinaliza `prompt.unavailable reason=provider_missing`, a janela pergunta **uma vez** e o arquivo 0600 devolvido por ela cobre os demais spawns da mesma operação (preparo + ativação; troca de rota), sendo apagado no fim pelo `dispose()` da GUI.
- Causa 3 — **o script apagava o arquivo da GUI**: adotado como `SUDO_PASS_FILE`, ele caía no `cleanup_sudo_pass` do fim de cada spawn e o próximo spawn da operação pedia a senha de novo. Agora o script distingue o arquivo que ele mesmo criou (mktemp, zenity/kdialog/askpass) do arquivo emprestado da janela (`SUDO_PASS_FILE_FROM_GUI`) e só remove o próprio.
- Causa 4 — **troca de rota fora do fallback e recusa silenciosa**: `--refresh-route` era o único spawn elevado que não passava pelo fallback de senha, e a checagem `elevate ip netns exec … wg show … >/dev/null 2>&1` engolia os eventos de elevação (o `[elevation]` viaja no stderr) — sem provedor ela falhava **em silêncio** e a falha de autorização era reportada como "Interface WireGuard 'wg-discord' nao esta ativa", com a interface viva. Agora a troca de rota autoriza uma vez (eventos visíveis, como a ativação), checa `ip`/`wg`/namespace sem root antes de pedir senha, e o stderr da checagem permanece visível para explicar uma recusa real.
- Evidência na VM `nixos-26.05` (Plasma 6/Wayland, sudo 1.9.17p2, script real + sudo real): com o script publicado, a validação deixava `ticket_apos_validacao=1` (escalação perdida) e ativação + troca de rota somavam 2 prompts (1 por spawn). Com a correção, `ticket_apos_validacao=0` (escalação lembrada), ativação completa com **1 prompt e 0 diálogos externos** (túnel `discord-vpn`/`wg-discord` ativo, peer Proton com handshake e tráfego, cliente rodando dentro do namespace) e troca de rota idempotente no mesmo formato.
- Cobertura: o harness `linux-elevation.test.ts` ganhou um modelo do ticket do sudo (fiel ao medido: `-S -k -v` não deixa ticket; `-S -v` deixa) e casos para o ticket vivo após a validação, para o arquivo da janela sobrevivendo ao spawn, para o `tee` sem vazamento da senha e para a política `GOLIVE_SUDO_UI` (sem zenity/kdialog, `provider_missing` e aceitação pelo arquivo da janela); `linux-password-fallback.test.ts` extrai o fallback real do `main.ts` e prova o reúso por operação com `dispose()`. Os pins de texto do `tests/test-linux-sudo-resolver.sh` (que fixavam `-S -k -v`/`-A -k -v`) foram trocados pela invariante do resolvedor, não re-fixados, e o teste de integração do preflight voltou a apontar para o bloco real (`linuxActivateInner`). Suíte completa: 742 testes em 77 arquivos; `test-linux-sudo-resolver.sh` OK.
- Lacuna anotada: a credencial da janela vale para a operação (não a sessão inteira) — trocar de rota depois de ativar pergunta de novo, como uma operação nova; e em execução da GUI (`GOLIVE_SUDO_UI=1`) o polkit deixa de ser o caminho de prompt (a janela responde; `pkexec`/askpass seguem valendo quando a GUI não controla a operação, caso do standalone e do plugin).

## [2.0.10-beta-9] - 2026-10-12

### Linux: senha do sudo pedida na janela da GUI quando o sistema não tem diálogo nem polkit

- Sem zenity/kdialog e sem agente polkit alcançável (NixOS enxuto, spins mínimos), a ativação morria em "não há agente de autenticação polkit" sem alternativa — provado na VM NixOS com o clique real do usuário. Agora a GUI resolve sozinha: quando o script sinaliza `prompt.unavailable reason=provider_missing`, abre um modal próprio de senha e repete a operação com a credencial (provider `gui`), até 3 tentativas com aviso de "senha recusada" entre elas; cancelar mantém o erro original e o Discord intacto.
- Contrato: `GOLIVE_SUDO_PASS_FILE` aponta um arquivo 0600 com a senha + newline, válido só com `GOLIVE_GUI=1`; vazio/ilegível/ausente cai no fluxo normal (zenity → kdialog → pkexec → askpass, ordem inalterada). A senha nunca entra em log, argv ou variável de ambiente — só no arquivo, apagado pelo trap EXIT do script e pelo `dispose()` da GUI em qualquer caminho (sucesso, erro, cancelamento). Com provider `gui`, senha incorreta falha na primeira tentativa (`reason=incorrect_password`, sem re-prompt interno): quem re-pergunta é a janela, com a mensagem de erro.
- Fiação: `runScript` ganhou `extraEnv` opcional; `createLinuxPasswordFallback` envolve `--ensure-dependencies`, `--yes --cleanup-legacy` (ativação) e `--uninstall` (desativação) com reuso do arquivo dentro da operação; o parser de elevação aceita `provider=gui` e sinaliza `providerMissing`/`guiPasswordRejected` a partir dos eventos. Página `sudo-password.html` (script inline, sem bundle) registrada no `vite.config.ts`; IPC `sudo-password-response` validado por sender, limite de 1024 chars.
- Prova na VM NixOS (sem kdialog/zenity, conta Proton do usuário, rota otimizada Proton): modal aberto, senha digitada, `sudo.validation provider=gui result=accepted`, `authorization result=authorized`, túnel `discord-vpn` com handshake vivo no peer Proton (`84.20.27.51`), Discord relançado no namespace (janela de login renderizando), host BR × netns com IP da rota, nenhum arquivo `/tmp/golive-sudo-*` residual.
- Cobertura: 3 casos no harness `linux-elevation.test.ts` (aceitação sem providers externos, recusa única sem auto-retry, guards de arquivo vazio/ausente) + caso `provider=gui` no `linux-elevation-logger.test.ts` (persistência + flags, sem segredo no log). Suítes Linux: 100 testes em 6 arquivos. Nada muda em Windows, macOS, plugin ou proxy legado.
- Lacunas anotadas, não resolvidas: `--refresh-route-from` (troca de rota com túnel ativo) continua sem fallback — se o timestamp sudo expirou e não há providers, a troca falha em vez de abrir o modal; `modulesInstalled:false` no NixOS segue falso-positivo (não bloqueia).

### Linux: ativação ponta a ponta provada no NixOS real — launcher com `env`/`PATH` e identidade com argv reescrito

- Prova executada numa VM KVM `nixos-26.05` (Plasma 6/Wayland, kernel 6.18.55), com Discord 1.0.159 e vesktop do nixpkgs via `environment.systemPackages` — o cenário exato do relato #345. SSH foi erguido por dentro (sshd + chave, sem `services.openssh`), e a ativação rodou sob PATH de GUI (sem `/run/wrappers/bin`, `sudo` do `systemPackages` sem setuid) com provider de senha e env gráfico da sessão real. Preflight `ok:true` com 2 Discords nix; elevação `result=accepted/authorized` pelo wrapper; túnel `wg-discord` com handshake vivo; host em `200.222.95.75` (BR) e namespace em `146.70.230.147` (US); `--status --json` com `running:"sim" inNamespace:"sim"`; `--uninstall` limpo (netns/interface/resolv removidos, zero resíduos).
- Bug 1 — o Discord não nascia no NixOS: `run_user_systemd_command` chamava `env` relativo, resolvido com o PATH mínimo da unidade systemd, que não contém o coreutils do store — `sudo: env: comando não encontrado` no journal, ativação RC=1 com rollback. `ENV_BINARY` agora é resolvido uma vez no topo (cai para `/usr/bin/env` nas outras distros, sem mudança de comportamento) e todas as chamadas do launcher (systemd, netns direto, host-only, alvo manual) usam o caminho absoluto. O `PATH` do próprio script (onde o scan achou os clientes) passou a acompanhar o ambiente do Discord, sem o que o `sh -c` e alvos relativos (`vesktop`, `flatpak`, `snap`) não resolvem dentro do namespace.
- Bug 2 — paralelos com Electron do sistema nunca eram detectados: o Chromium reescreve o argv na memória (espaços no lugar dos NULs, um NUL só no fim — confirmado por `od` no `/proc` do Discord e do vesktop, Electron 42/43). A igualdade por registro NUL de `parallel_process_belongs_to_resources` nunca casava; o vesktop ficava `running:"nao"`, o stop deixava um órfão no host e o relaunch não o preservava. A distinção agora é estrutural: cmdline normal (um NUL por argumento) mantém arg exato/prefixo `arrpc`; cmdline reescrito (NUL único) aceita o path como substring. Menção incidental dentro de argumento maior continua rejeitada — o teste existente cobre os dois separadores.
- Com os dois fixes, o ciclo vesktop-only passou: vesktop aberto no host → ativação RC=0 → vesktop preservado dentro do `discord-vpn` (main no netns, janela de setup renderizando pelo túnel), provando também o `target_cmd` relativo resolvido pelo `PATH`. Reativação idempotente (RC=0) e segundo `--uninstall` limpo.
- Cobertura: dois casos novos em `linux-launch-target.test.ts` — Electron com argv reescrito (argv0 colado via `spawn(argv0)`, cmdline de 1 NUL verificado em `/proc`, falha sem o fix) e launcher systemd com `env` absoluto + `PATH` (função real com `elevate` mockado, falha sem o fix). O teste de menção incidental continua passando sem alteração. Suítes Linux: 96 testes em 6 arquivos; `test-linux-sudo-resolver.sh` OK. Nada muda em Windows, macOS, plugin ou proxy legado.
- Limites da prova: o peer foi o perfil padrão embutido (EUA), sem sessão Proton; a senha chegou por um `zenity` simulado (a VM não tem zenity/kdialog — o diálogo real não foi exercitado, só o caminho `sudo -S` após o prompt); nenhuma chamada de voz/vídeo foi feita (prova de rede: handshake, RX/TX, IP/loc, gateway HTTPS 404 pelo túnel, janelas renderizando). O `--probe`/`wg_stats` segue `tunnel_down`/`ok:false` sem timestamp sudo (sudo do NixOS usa `timestamp_type=tty`, como a maioria das distros — telemetria degradada por design, não regressão). `modulesInstalled:false` no NixOS é falso-positivo (`/lib/modules/<release>` não existe lá; módulos em `/run/booted-system/kernel-modules/`) — não bloqueia nada e ficou anotado, não corrigido. A GUI Electron/AppImage não foi executada na VM (só o motor `standalone` que ela invoca).

## [2.0.10-beta-8] - 2026-10-12

### Linux: no NixOS a elevação usa o `sudo` setuid em vez do binário do `systemPackages`

- O relato seguinte no NixOS (mesmo host da #345) fechou em "o sudo recusou a autorizacao por um motivo nao identificado": a senha estava certa, o prompt do `zenity` funcionava e a recusa nao era da credencial. No NixOS o pacote entra no `environment.systemPackages` (`modules/security/sudo.nix`: `environment.systemPackages = [ cfg.package ]`) **sem** o bit setuid, e quem eleva de verdade e o wrapper `security.wrappers.sudo`, em `/run/wrappers/bin/sudo`. O `environment.extraInit` poem `/run/wrappers/bin` na frente do PATH apenas para o init do shell — uma GUI aberta por `.desktop`/`appimage-run` nao passa por esse init, resolve `/run/current-system/sw/bin/sudo` (alcancado tambem por `/usr/bin/sudo`) e toda operacao elevada morre com `must be owned by uid 0 and have the setuid bit set`, antes de qualquer senha. Esse texto caia no balde "outro" do classificador: daí a mensagem sem causa.
- `sudo_bin_resolve()` escolhe, uma vez, o binario de elevacao: o `sudo` do PATH quando tem o bit setuid (nenhuma mudanca em outra distro), senao o primeiro com setuid no resto do PATH e por fim `/run/wrappers/bin/sudo`. Todas as chamadas de elevacao passaram a usar `"$SUDO_BIN"`: `-S -k -v` da senha, `-A` do askpass, `-S -k -p ''` do reenvio por comando (inclusive o `tee`), `-n` do `elevate`/`elevate_readonly`, os probes `-n true` (telemetria do `wg` e `--status`), a troca de usuario do Discord (`sudo -u`) e o caminho legado do Tor. Sem setuid em lugar nenhum, o fluxo segue como antes e a mensagem explica.
- O classificador ganhou `suid_missing` ("must be owned by uid 0 and have the setuid bit set" / "setuid") com mensagem propria que nomeia o wrapper e o binario do `systemPackages`, e `account_blocked` passou a reconhecer conta travada ("account validation failure, is your account locked?"). Whitelist de motivos atualizada no script e no parser da GUI.
- Cobertura: dois casos em `linux-elevation.test.ts` — preferencia pelo wrapper setuid (bit `4755` no fixture, PATH com o sudo sem setuid na frente) e classificacao `suid_missing` sem re-perguntar a senha. Os quatro pins de texto-fonte de `linux-sudo.test.ts` que fixavam o comando literal do `sudo` foram removidos, nao repinados; a invariante do `tee` (stdin preservado depois da senha reenviada) virou teste comportamental no harness. `tests/test-linux-sudo-resolver.sh` cobre o resolvedor no shell, como `test-linux-system-binary.sh` faz para o `resolve_binary`.
- Evidencia fora da suíte: com o `sudo` do PATH sem setuid e um wrapper setuid disponivel, o fluxo real `authorize_install_elevation` extraido do script autoriza pelo wrapper (`wrapper-sudo -S -k -v`, `result=authorized`); sem nenhum setuid, sai `reason=suid_missing` com o caminho encontrado e uma unica tentativa. Prova no NixOS real continua pendente — a maquina de build e CachyOS.

## [2.0.10-beta-7] - 2026-10-12

### Linux: fallback de alvo manual quando a varredura não reconhece a instalação

- O usuário que **tem** o Discord instalado continuava vendo "Nenhuma instalação do Discord foi encontrada.": `discord_dirs` é uma lista de raízes e padrões (bootstrap em `~/.config`, nativo, paralelos, snap, Nix, flatpaks conhecidos), e o que escapa dela deixa o preflight `ok:false` — com `linuxPreflightRepairable` exigindo `discord.found`, a ativação ficava barrada mesmo com o WireGuard pronto. Faltava descobrir **o que** lançar dentro do namespace, não o túnel.
- Quando `discord.count === 0`, o cartão de status troca a mensagem por um botão "Escolher programa…". Ele abre um dialog com os **programas abertos** do usuário atual (uma linha por app: os processos auxiliares de um Electron são agrupados pela identidade de lançamento) e a escolha **apenas registra** o alvo em `$INSTALL_DIR/manual-target.conf`. Quem aplica continua sendo o botão de ativação: fecha o app escolhido e o relança dentro do `discord-vpn`, como já faz com os flavours reconhecidos — não existe mover processo vivo para dentro de um namespace, e não foi tentado `ptrace`/`setns`.
- O alvo entra no `$FOUND` como mais uma linha no formato que o script já consome (`resources|manual|manual[|flatpak_id]`), então ativação, boot seguinte, `--status --json`, `stop_discord`, rollback host-only, `--uninstall` e a linha do cartão tratam o app escolhido como um flavour — inclusive a identidade por `/proc` (escopo `app-flatpak-*` no cgroup, `APPIMAGE`/`SNAP_NAME` no ambiente, `readlink /proc/<pid>/exe`). `select_launch_target` passa a preferir a escolha explícita do usuário, e a linha continua no `$FOUND` para o status e a parada a cobrirem.
- **Segurança do lançamento:** o renderer manda só uma `key` opaca; o processo principal a resolve numa varredura nova de `/proc` (payload com `argv`/`resources` forjados é ignorado) e o script **revalida cada argumento** do arquivo antes de virar linha de alvo — formas fechadas por kind (`flatpak run <app-id>`, `snap run <nome>`, caminho absoluto regular e executável) e recusa silenciosa do resto. O ramo manual usa argv posicional (`sh -c 'exec "$@"' sh "$@"`) em vez da string `target_cmd` dividida, o que também corrige caminho com espaço (`.AppImage` em `~/Apps/Minha Pasta/`). O caminho manual não toca em `app.asar` e herda `asar_is_ours`: pasta desconhecida nunca é apagada. Alvo morto é ignorado pelo script (`discord.manual.valid=false`) e a GUI mostra "Escolher programa…" e a remoção juntas.
- O preflight ganha `discord.manual.present/valid` (aditivo; script antigo → ausente = sem alvo) e o `get-linux-preflight` passa a mandar `discordMissing`/`manualTarget`, para o renderer decidir sem casar texto de mensagem. O marcador de sessão passa a exigir caminho não-vazio: flatpak, snap e AppImage não têm `resources` no host, e um marcador vazio apontaria para lugar nenhum no boot seguinte.
- Nada muda em Windows, macOS, plugin Vencord/Equicord ou no caminho legado de proxy/injeção. Sem arquivo de alvo, `$FOUND` e o comportamento observável são exatamente os de antes.
- Cobertura: `linux-running-apps.test.ts` (13), `linux-manual-target.test.ts` (10), `linux-manual-target-ipc.test.ts` (6), `linux-proc-seams.test.ts` (6), `linux-session-marker.test.ts` (3), `manual-target-selection.test.ts` (4) e os dois casos novos em `linux-preflight.test.ts` (28 no arquivo, um deles rodando `--preflight --json` de verdade); shell `tests/test-manual-target.sh` com 33 casos (leitura/validação/linha/dedupe/JSON, identidade por `/proc` real, `discord_running`, `stop_discord`, `select_launch_target` e o ramo manual de `start_discord` com caminho contendo espaço). Suíte completa: 729 testes em 77 arquivos.
- Evidência real no host: com um alvo vivo registrado, `--status --json` devolve a linha `flavour:"manual"`, `detected_by:"manual"`, `running:"sim"` e o `pid` correto **junto** da instalação reconhecida pela varredura, e o `--preflight --json` reporta `manual:{present:true,valid:true}` com `count` incluindo o alvo. A GUI renderizada (build servido, API simulada) mostra o botão no lugar da mensagem, o dialog com os apps abertos, a linha "Túnel aplicado em …" com Trocar/Remover e o estado "alvo indisponível" com as duas ações.
- **Prova de ponta a ponta no host (executada nesta sessão):** com um alvo manual registrado (o binário do próprio Discord em `~/.config/discord/app-1.0.161/Discord`, layout bootstrap), a ativação criou o namespace `discord-vpn` e o `wg-discord`, lançou o alvo pelo ramo manual (`launch=manual kind=exec` no log) e o `--status --json` passou a devolver **duas** linhas com `running:"sim"` e **`inNamespace:"sim"`**, uma da varredura e outra `flavour:"manual"`. `ip netns pids discord-vpn` listou **9 processos** do cliente dentro do namespace, o `wg show` mostrou `latest handshake: 9 seconds ago` com `transfer: 761.10 KiB received / 162.63 KiB sent`, e o `curl` dentro do namespace devolveu `ip=146.70.230.147 loc=US` contra `loc=BR` no host — ou seja, o tráfego do app realmente sai pelo túnel. O `--uninstall` fechou o alvo, removeu o namespace e a interface, e a rede do host voltou ao normal (mesmo IP público).
- Limites da prova: o peer usado foi o **perfil padrão embutido** do script (EUA), porque a máquina não tinha `wireguard.conf` nem sessão Proton — a rota é a do produto, mas não um servidor escolhido pelo usuário. O `wireguard-tools` faltava na máquina e foi instalado pelo próprio `--ensure-dependencies` (caminho do produto, também `openresolv`); o `compile` segue sem fechar por ausência do toolchain Go (`build:proton`), limitação de ambiente anterior a esta mudança. Um alvo que delega para instância já aberta (testado com `dolphin`) é confirmado no namespace e depois pode sair sozinho: a identidade continua válida, mas o app não permanece — caso do app, não do mecanismo. O caso positivo de identidade flatpak por cgroup ficou como `[SKIP]` no teste shell (exige um flatpak rodando de verdade).

### GUI (modo Proton): pergunta única de rota automática ou manual na primeira abertura

- **GUI (modo Proton):** na primeira abertura, quem ainda não escolheu como lidar com a rota vê uma pergunta única — "Automática (recomendado)" ou "Manual" — com "Decidir depois" e Esc como saída. A resposta usa a preferência `protonRoutePreference` que já existia (a mesma de Configurações); responder ou dispensar grava `protonRoutePreferencePrompted` e a pergunta não volta, nem depois de sair da conta ou importar um `.conf`. Não aparece no modo `.conf` personalizado, nem para quem já tem preferência salva ou usou uma rota antes. A regra fica em `electron/route-preference-prompt.ts`.

## [2.0.10-beta-6] - 2026-10-12

### Linux: senha do sudo recusada re-pergunta e explica a causa (#345)

## [2.0.10-beta-5] - 2026-10-11

### Linux: Discord do nixpkgs (NixOS/nix) e dos modos paralelos passam a ser descobertos

- O scan Linux delega a detecção ao `discord_dirs` do standalone, que só conhecia o bootstrap em `~/.config`, caminhos nativos (`/usr/share`, `/opt`, `~/.local/share`), snap e flatpak. O pacote do nixpkgs não copia nada nesses lugares: o app vive no `/nix/store` e só aparece pelos perfis do Nix. Com Discord instalado por `environment.systemPackages`, `nix profile` ou home-manager, a GUI reportava "Discord não encontrado".
- `discord_nix_dirs` varre `~/.nix-profile`, `/etc/profiles`, `/run/current-system/sw` (system profile do NixOS), os perfis do home-manager (`/etc/profiles/per-user/<usuário>` e `${XDG_STATE_HOME:~/.local/state}/nix/profiles/profile`) e o default do nix single-user. Cada `bin/<cliente>` é resolvido elo a elo com `readlink`: o link dentro do perfil não é raiz de pacote (o perfil só reexporta paths e o seu path muda a cada instalação), mas a segunda volta em diante gera as raízes — três pais por volta cobrem o `bin/<cliente>` dos modos e o `opt/<cliente>/<cliente>` do Discord sem FHS.
- O Discord oficial no modo FHS, hoje o padrão, exigiu prova em Nix real: o `out` do pacote aponta `bin/<cliente>` para um wrapper solto em `/nix/store` que executa `bwrap` com um `container-init` e **não menciona o app no texto**. A ponte é o symlink de saída `<out>/share` → `<unwrapped>/share`: dois pais do alvo resolvido alcançam `<unwrapped>/opt/Discord/resources`. Só symlink conta — um `share` mesclado de perfil é diretório comum e não leva a pacote nenhum. Wrapper script ainda tem os caminhos absolutos varridos, o que cobre o `makeWrapper` de vesktop/equibop/legcord.
- Clientes cobertos: oficiais Discord/PTB/Canary (`opt/<Discord|DiscordPTB|DiscordCanary>`) e paralelos Vesktop/Equibop (`opt/<Vesktop|Equibop>`) e Legcord (`share/lib/legcord`). O `/nix/store` somente-leitura não bloqueia a ativação: desde a migração para o WireGuard por aplicativo, o bypass não injeta mais no `app.asar` — o túnel envelopa o processo.
- Perfis que linkam o mesmo pacote por comandos diferentes (`Discord`/`discord`) e paths de store órfãos, fora de qualquer perfil, não geram linhas duplicadas nem instalação fantasma: o dedupe por inode existente e a derivação exclusiva pelos perfis descartam os dois casos.
- Cobertura: `golive-gui/tests/linux-nix-discovery.test.ts` com dez casos — FHS encadeado, FHS por wrapper `bwrap` sem menção ao app (regressão da descoberta real), sem FHS, Canary, três modos paralelos, duplicidade de comandos, pacote sem resources, órfão — passou junto das suítes Linux (85 testes). Container `nixos/nix` com `discord`, `discord-ptb`/`discord-canary` barrados pela licença unfree, `vesktop`, `equibop` e `legcord` reais: o scan achou os quatro e o `--preflight --json` rodou como uid 1000 com `count:4` e `firstPath` do Legcord. Limite: PTB/Canary em Nix real não foram exercitados (barreira unfree) e ficam cobertos sinteticamente; `/run/current-system/sw` e `/etc/profiles` só existem em NixOS completo, validados apenas por caminho.
- Paralelos provados no mesmo container com pacotes reais (`vesktop`, `equibop`, `legcord` do cache, Electron 43 do store): `--status --json` listou os três instalados e, com os três rodando ao mesmo tempo sob Xvfb, reportou `running` e `pid` corretos para cada um, `discord_running` positivo e `select_launch_target` preservando o cliente já em execução. `kill_parallel_by_path` com apenas o vesktop no `FOUND` encerrou o vesktop e deixou equibop e legcord intactos — a identidade pelo path do store não cruza clientes. Cada cliente exigiu FontConfig no container; sem fontes, vesktop e equibop morrem por `SkFontMgr_FontConfigInterface Not implemented`, o que é ambiente, não do produto.
- Requisito de runtime observado no container: a identidade de processo usa `awk` (captura em `/proc` e conferência do cmdline). Container do Nix mínimo sem `gawk` reportava `running:"nao"` com o Discord rodando — a descoberta acertava, o status degradava em silêncio. Em NixOS enxuto, instale `gawk`; o preflight não declara `awk` e por isso a falta não vira mensagem acionável.
- Ciclo completo (netns `discord-vpn`, WireGuard, relançamento do Discord dentro do namespace e encerramento pelo path do store) **não** foi exercitado no container: a elevação `sudo`/`pkexec` e `CAP_SYS_ADMIN` efetiva para uid não-root não se traduzem sem hacks (PAM ausente na imagem; caps ambient não sobrevivem ao `execve`). Evidência recolhida até o alvo de lançamento: `target_can_launch` com o `resources` do nix encontrou o binário em `<pkg>/opt/Discord` e `select_launch_target` preferiu a instalação nix; o subsistema de namespace tem E2E próprio no host.
- **Elevação Linux (GUI):** a senha do sudo recusada voltava a cancelar a ativação sem nova tentativa e sem distinguir a causa. Agora a mensagem do `sudo` é lida apenas para classificar (`sudo_classify_failure`) e nunca é registrada: senha incorreta re-pergunta até 3 vezes; usuário sem sudoers, política `requiretty`, conta expirada/bloqueada e falha de PAM param na primeira recusa com mensagem própria e acionável. O caminho `sudo -A` (askpass, último recurso sem zenity/kdialog/pkexec) classifica o mesmo motivo e informa, sem re-perguntar. `cleanup_sudo_pass` passou a usar `${VAR:-}` porque o askpass faz `unset` dessas variáveis e a limpeza roda no trap de saída sob `set -eu`. O motivo entra no evento `sudo.validation` (`reason=incorrect_password|not_in_sudoers|tty_required|account_blocked|pam_error|other`), campo final opcional na whitelist do parser da GUI. Relacionado à issue #345.

## [2.0.10-beta-4] - 2026-10-11

### Windows: "Iniciar com o Windows" desliga de verdade

- Desligar o toggle apagava só a entrada canônica `GoLiveBypass` da Run key e ainda reportava sucesso sem conferir: entradas legadas do mesmo app sob outros nomes (versões antigas gravavam o nome do app do Electron ou do exe portátil renomeado) sobreviviam e o app continuava subindo no login com o checkbox desligado. Agora o toggle gerencia **todas** as entradas cujo alvo é o exe do GoLiveBypass, apaga todas ao desligar, confere o registro depois e devolve erro honesto (com os nomes das entradas remanescentes) quando o Windows não obedece. Ao ligar, normaliza para uma única entrada canônica. Valores de terceiros e o `GoLiveBypassTor` do standalone não são tocados.
- O checkbox passa a refletir qualquer entrada do app (inclusive legadas), não só a canônica; a limpeza também acontece ao abrir o app com o autostart ativo (sync da entrada).
- Testes: `golive-gui/tests/startup-registry.test.ts` — 5 cenários de registro contra `reg.exe` falso, incluindo o de regressão "desligar reporta falha quando o Windows mantém a entrada".

### Documentação: report de bugs aponta para o endpoint atual

- O README ainda citava o domínio antigo da API em "Reportar um bug"; passa a `https://bugs.golivebypass.dev/bugs/v1/reports` — a migração dos clientes já tinha sido feita na 2.0.10-beta-2 e este é o rescaldo documental (issue #336).

### Windows: UI honesta da rota, restauração manual e órfãos de boot no WireSock

- A UI deixava de exibir "ligado" quando a inspeção não confirmava a sessão: com a rota iniciada e a prontidão refutada o estado vai para `recovery_required`, com o motivo e a ação Restaurar rede (`windowsRouteStatus`). Só apresentação — nenhuma leitura de diagnóstico para ou destrói o túnel (#309). Cobertura: `golive-gui/tests/wiresock-ui-status.test.ts`.
- "Restaurar rede" passou a executar a limpeza mesmo sem ownership comprovado, porque é ação manual explícita do usuário; boot, watchdog, otimização, troca de rota e desativação em segundo plano continuam fail-closed e não interrompem VPN sem prova de ownership (#306). Cobertura: `golive-gui/tests/plugin-vpn-manual-recovery.test.ts`.
- No boot, um serviço WireSock próprio sobrevivente sem `owner.lock` (sintoma de quit forçado/reboot) é reconhecido como órfão e parado usando a configuração própria já comprovada na inspeção; falha nessa parada devolve `recovery_required` em modo diagnóstico-only; com `owner.lock` a sessão é re-adotada e gerida normalmente (#281).
- Leitura vazia transitória logo após a ativação de sessão própria com `owner.lock` passou a ser re-adotada por inspeção fresca, em vez de derrubar o estado do plugin (#331).

### Plugin: onboarding com skip explícito e escolha de modo no assistente

- Fechar o assistente sem concluir grava `onboardingSkipped` de forma explícita e persistente: o onboarding não reabre sozinho, e o painel e o updater continuam acessíveis para configurar depois pela toolbox (#334).
- Trocar de modo (`proton`/`custom`) no meio do assistente re-renderiza a página de conta com o fluxo escolhido, sem fechar nem perder progresso; a ação "Configurar depois" adia sem concluir onboarding nem liberar ativação automática. Cobertura: `tests/test-plugin-onboarding.mjs` (18 casos) e `tests/test-plugin-owner-concurrency.mjs`.

### Plugin: diagnóstico da verificação rápida separa as etapas da falha

- Quando a verificação rápida descartava as doze finalistas, o helper só devolvia o erro agregado ("nenhum candidato respondeu pelo túnel") — igual para falha de handshake, DNS, TLS ou HTTP. Agora a primeira finalista sondada recebe uma sonda estendida e a etapa que falhou é anexada à mensagem, em vez de virar um descarte silencioso de todas as rotas (#331). Cobertura: `golive-gui/tests/plugin-proton-runtime.test.ts` e `plugin-v2-regression.test.ts`.

### Linux: fechamento Flatpak pelo ID antes do kill -9 e falha acionável

- `stop_discord` passou a encerrar primeiro os Flatpaks em execução (`flatpak kill` pelo application ID exato, incluindo clientes de túnel sem asar como o Serein): a sessão fica registrada no `flatpak ps` e `pkill` por nome no host não a derruba — sem isso a reabertura reativava a instância velha fora do namespace (#327).
- A escalada final reenvia o TERM pelo gerenciador de instância antes de qualquer `kill -9`, e a falha definitiva nomeia o ID que sobrou com o comando exato (`flatpak kill $id`) em vez de uma mensagem genérica; o log do launcher da última abertura (`START_DISCORD_LOG`) passa a ser citado pela falha da ativação.
- Cobertura: `tests/test-linux-flatpak-close.sh` (sessão imortal termina em falha acionável, sobrevivente nativo leva `pkill` concreto, nenhum `flatpak kill` quando não há sessão Flatpak) e `golive-gui/tests/linux-preflight.test.ts`. Limite: a escalada sinaliza apenas o PID principal; se processos auxiliares mantiverem a sessão ativa, a confirmação reprova e o rollback segue, sem sinais amplos. Não substitui reprodução nativa em Bazzite/Flatpak.

### Publicação e reconstrução da árvore

- `v2.0.10-beta-4` publicada em `bezumiya/GoLiveBypass` como prerelease (canal beta), 12 assets, canal estável em `v2.0.9`; CI (run 38161289217) verde em windows, linux, release-assets e proton-runtime-assets.
- Os commits locais originais desta branch foram perdidos do object store; a árvore foi reconstruída dos arquivos do worktree de 2026-10-08 e o reflog preservou o histórico. As notas das correções sem changelog foram registradas após a publicação, com base nos diffs da tag.

## [2.0.10-beta-3] - 2026-09-29

### Validação e consistência da beta

- GUI, manifest e os constants internos do plugin usam `2.0.10-beta-3`; a classificação de publicação é prerelease, sem promover o canal estável.
- E2E local exercitou boot/ativação/restauração da GUI Windows em modo WireSock direto, preservando o serviço externo do plugin. No Linux, confirmou Discord no namespace, host direto, otimização, seleção manual US#51, asar vanilla e remoção do namespace na desativação; também abriu Vesktop nativo pelo launcher embutido corrigido e confirmou o processo além do antigo timeout.
- A suíte final passou com 666 testes em 70 arquivos. Fixtures de capacidade Linux foram isoladas do módulo carregado no host; testes que fixavam versão, comentários ou argv internos foram removidos, não repinados. Gate do ZIP protege `bug-report.ts` e `vpn-snapshot-worker.ts` para clientes beta16.
- Limites: a rodada foi explicitamente restrita a cliente/rede/restauração, sem mídia. Probes Windows tiveram resultados mistos por cliente; sessões Proton salvas na VM estavam inválidas. Bazzite/Flatpak, recovery do plugin Windows, force-close/boot e a falha de benchmark da #331 não foram declarados resolvidos.

### Windows: ativação e limpeza da GUI preservam WireSock externo

- A auditoria da #309 reproduziu um risco independente do relato de fechamento forçado: a GUI parava serviços e processos WireSock por nome, sem conferir o perfil. Ativação direta, fallback de serviço e limpeza agora exigem a configuração exata da GUI, consultas CIM completas e revalidação dos PIDs no worker elevado. Configuração externa/mista ou estado desconhecido recusam a operação; um registro externo parado também não é retargetado.
- A identificação interpreta apenas o argumento único de `-config`/`--config`. Caminhos mencionados em logs, flags ambíguas, aspas escapadas e argumento vazio não estabelecem ownership. Processos elevados sem `CommandLine` recebem nova inspeção sob UAC antes da limpeza; não são assumidos pelo nome do executável.
- A parada solicita `sc.exe stop` e verifica estado/PIDs com prazo limitado, evitando a espera sem limite e a parada de serviços dependentes de `Stop-Service -Force`.
- Perfis atuais da GUI e do plugin omitem DNS e usam `network-lock disabled`. Foram retirados resets globais de network-lock e DNS de adaptadores tanto da ativação quanto da limpeza onde eram chamados; o perfil/PID próprio não comprova a origem desses recursos globais. O cache DNS pode ser limpo após a parada própria confirmada. As flags de reset ficam falsas como diagnóstico, sem impedir uma parada confirmada.
- Cobertura: regressões da GUI e do plugin verificam recusa de recursos externos/desconhecidos, mudanças entre inspeções, parsing e ausência de resets globais. Não houve execução do worker PowerShell nem prova de roteamento no Windows. Resíduos de versões antigas exigem investigação específica; force-close nas #281/#309 continua sem garantia de limpeza automática. Linux e standalone não usam estes workers.

### Plugin: catálogo e seleção manual de rotas Proton chegam à ponte nativa

- Causa confirmada da lista ausente da #331: a tela chamava cinco operações de catálogo/seleção, mas `native.ts` não as exportava. A guarda de disponibilidade saía antes de iniciar a descoberta. A ponte agora entrega descoberta, status, cancelamento e seleção ao controller existente, mantendo a validação nativa de sessão e medição.
- O hook troca a lista junto com a identidade da medição, inclusive quando a descoberta termina antes do primeiro polling. Status de outra conta/filtro não é adotado; medição expirada limpa lista e referência; resultado atrasado não ressuscita a geração anterior. O status devolve apenas se o contexto esperado coincide, sem expor a conta da medição.
- Cobertura: regressões executam o hook e os exports nativos reais com dependências controladas; os entrypoints do plugin também foram empacotados com esbuild. A falha das candidatas pelo túnel na #331 permanece sem causa confirmada; o catálogo manual corrigido não prova benchmark nem mídia real. GUI e standalone não usam esta ponte.

### Linux: seleção e status respeitam a instalação do Discord

- No cenário da #330, o bootstrap encontrado antes na lista podia ser selecionado porque `running_flav` aceitava o nome de outro Discord em execução. A identificação nativa agora verifica a instalação exata; para Flatpak, exige o app ID informado e não usa o PID de outro cliente quando esse app está fechado.
- Clientes oficiais e paralelos com Electron compartilhado continuam reconhecidos, monitorados e encerrados pelo argumento exato do próprio `app.asar`/`arrpc`, com fronteiras NUL preservadas e revalidação antes do sinal. Texto que apenas menciona o caminho em outro argumento, inclusive multiline, não estabelece identidade.
- A captura dos executáveis em `/proc` evita um `readlink` por processo alheio, mantendo fallback quando `find -printf` não está disponível e revalidação de cada candidato. O sufixo ` (deleted)` após atualizar um executável é normalizado. Com 457 processos, a consulta medida caiu de 0,766–1,177 s para 0,050–0,058 s.
- Cobertura: `linux-launch-target.test.ts` reproduziu a seleção errada, o PID de outro cliente e os casos de runtime compartilhado. Isso complementa a correção anterior de ELF nativo e de escalada Flatpak, sem afirmar reprodução completa no Bazzite. GUI e standalone compartilham estas funções; o plugin tem launcher próprio.
- Instalações com `app.asar` diretamente na raiz (como `/usr/lib/equibop`) não ampliam mais a identidade para o diretório pai. A varredura e a revalidação antes do sinal usam a mesma resolução: só uma subpasta `resources` sobe um nível. O status real havia atribuído o `flatpak-session-helper` ao Equibop; esse falso positivo também podia atingir processos alheios durante o fechamento.
- Evidência da continuação: o `--status --json` real passou a indicar Equibop parado, preservando Discord e `flatpak-session-helper`. Duas regressões com executáveis descartáveis irmãos verificam descoberta e encerramento restritos, com e sem GNU `find`; a rodada de identidade/encerramento passou com 15 testes. Não comprova relaunch completo, Bazzite/Flatpak ou mídia; o plugin usa identificação própria e não recebe esta alteração.

### Linux GUI/standalone: fechamento e identificação de clientes por app

- #327–330 repetem a falha no fechamento em Bazzite. No caminho Linux compartilhado pela GUI e pelo standalone, `flatpak kill` envia TERM, mas a escalada SIGKILL só consultava processos visíveis no host por nome/cmdline. Agora usa o `child-pid` exposto para o application ID exato, normaliza PID decimal e rejeita zero/zeros isolados, reconsulta o mesmo app ID antes de sinalizar e mantém a confirmação de encerramento. Limite: a escalada Flatpak sinaliza apenas esse PID principal; se processos auxiliares mantiverem a sessão ativa, a confirmação reprova e o rollback segue, sem sinais amplos. Os trechos recebidos não identificam o PID persistente; a falha é compatível com o caminho atual, mas não confirmada individualmente nos quatro ambientes.
- A #330 também informa falha em iniciar o cliente após WireGuard pronto. O rollback permanece fail-closed; sem log de execução do launcher que identifique uma causa adicional, esse sintoma não é atribuído ao fechamento nem mascarado.
- Na #332, Vesktop ELF nativo podia omitir `app.asar`/`arrpc` de cmdline. A descoberta e o encerramento agora enumeram os processos com `/proc/PID/exe` sob a raiz exata da instalação e revalidam a raiz antes de sinalizar; a confirmação/status continuam usando um PID principal dessa mesma instalação. Não há fallback `pgrep -x` genérico.
- Cobertura comportamental: `golive-gui/tests/linux-preflight.test.ts` executa dois processos ELF sintéticos da mesma instalação, preserva um processo alheio, confirma PID Flatpak positivo e que `0`/`000` não geram sinal; também cobre normalização de `00042`. Não substitui reprodução nativa em Bazzite ou CachyOS.

### Plugin Linux: relaunch preserva o ambiente gráfico/áudio

- Causa confirmada do `EINVAL` em `netns-launcher`: o parser validava `--env=CHAVE=valor`, mas passava `CHAVE=valor` inteiro como nome para `setenv()`. POSIX rejeita nomes que contenham `=`, então qualquer ambiente explícito (por exemplo `WAYLAND_DISPLAY`) abortava o relaunch depois de a rede entrar em estado ready.
- Correção no helper do plugin: separar temporariamente nome e valor ao chamar `setenv()`, preservando o ambiente explícito selecionado, o namespace, o escopo do Discord e o ciclo de confirmação/cleanup. Não há fallback para iniciar fora do namespace.
- Cobertura: `tests/test-netns-launcher.sh` exercita `WAYLAND_DISPLAY=wayland-0` na função real do launcher. Não comprova tráfego/rota real nem foi executado dentro do Discord.
- A auditoria da #318 também confirmou o defeito no ELF ainda embutido em `vpn-proton.ts`: corrigir somente a fonte C não trocava o executável entregue. O asset foi regenerado, mantendo o helper Proton intacto. SHA-256 do novo launcher: `df2d1496a59de778e5dda7fbf6be9f2c80ae9fe15cf03cd8e2485466e526e8c3`. `plugin-linux-asset.test.ts` executa o ELF real em processo descartável, simulando apenas as operações privilegiadas, e verifica ambiente explícito/valor vazio/confirmação; o asset antigo falhou com `EINVAL` e o novo passou.

### Linux: ativação deixa de depender do módulo WireGuard do kernel (wireguard-go)

- Causa do relato (2026-09-24, CachyOS): o kernel em execução (7.2.6-1) ficou **sem árvore de módulos** depois de o gerenciador instalar o 7.2.7-1 (`/lib/modules/7.2.6-1-cachyos` é apagado no upgrade, sem reiniciar). Nesse estado `modprobe wireguard` falha, `ip link add type wireguard` responde `Unknown device type` e nenhuma ativação tem saída: a GUI dizia "ambiente pronto", pedia a senha do sudo e só falhava em `ensure_wireguard_module` ("nao foi possivel carregar o modulo WireGuard"), já depois de mexer no namespace.
- Correção: o motor Linux passa a **escolher o device**. Com o módulo carregado, o caminho é o de sempre. Sem módulo, um WireGuard de usuário (`wireguard-go`) cria o mesmo device TUN no namespace, configurado pelo socket UAPI (`wg setconf`/`wg show` seguem iguais, então rota, DNS, telemetria e troca de rota não mudaram). Requisito do modo de usuário: `/dev/net/tun` com o driver `tun` no kernel — nada é carregado no kernel do host.
- O binário viaja no AppImage (`extraResources` → `resources/extra/wireguard-go`), compilado por `npm run build:wireguard-go` (pinned por pseudo-versão em `golive-gui/scripts/build-wireguard-go.mjs`, GOOS=linux, sem CGO). Resolução no script: `--wireguard-go`/`GOLIVE_WIREGUARD_GO` (override explícito e autoritativo) → embutido ao lado do script → `tools/wireguard-go/build` (árvore de dev) → `wireguard-go` no PATH.
- Ciclo de vida: o daemon mantém o socket UDP no uplink original e move somente o device TUN para `discord-vpn`, evitando que o tráfego encapsulado tente sair pelo próprio túnel. PID e log ficam em `wireguard-go.pid` e `logs/wireguard-go.log`; `teardown_wireguard_netns` encerra o processo antes de remover o namespace, sem daemon/socket órfãos.
- Preflight: `kernel.wireguard` agora vem com `running` (`uname -r`), `modulesInstalled` (`/lib/modules/<release>` existe?) e `userspace` (há wireguard-go + tun). O `ok` reprova **somente** quando não há módulo nem modo de usuário; a mensagem pede reiniciar/instalar módulos **ou instalar o wireguard-go**, em vez de deixar a ativação seguir para falhar no sudo. O painel Linux mostra "Pronto (usuário)" quando o túnel será de usuário.
- Compatibilidade: script antigo, sem os campos novos, é lido como `running=""`, `modulesInstalled=true` e `userspace=false` (ausência de campo nunca vira "sem módulos" nem "modo de usuário").
- Evidência (2026-09-24, host do relato, kernel sem módulo): `golive-gui/tests/linux-preflight.test.ts` executa o `--preflight --json` real com `modinfo`/`uname` falsos (reprova sem usuário; aprova com `GOLIVE_WIREGUARD_GO` válido) e roda o ciclo start/stop do daemon com pidfile; `tests/test-linux-wireguard-userspace.sh` executa em `unshare -Urnm` um device de usuário completo — interface TUN criada sem `ip link add type wireguard`, `wg setconf` pelo socket UAPI, handshake de 148 B saindo (`transfer: ... B sent`) e a sequência da ativação dentro de um namespace nomeado (daemon via `ip netns exec`, endereço, default route e telemetria).
- Na validação de 29/09, a regressão real em namespaces descartáveis usou dois peers `wireguard-go`: confirmou handshake, download HTTP, upload de 262.144 bytes, PID vivo no uplink original, TUN isolado e teardown sem pidfile/socket/namespace residual, preservando as rotas do ambiente de saída.
- Lacuna conhecida: o plugin Vencord/Equicord continua só com o módulo do kernel (`formatLinuxWireGuardModuleIssue`) — portar o modo de usuário para lá é trabalho separado, e o plugin não compartilha este motor.

## [2.0.10-beta-2] - 2026-09-21

### Hotfix de endpoint da API

- A GUI, o plugin e o standalone passam a usar `https://bugs.golivebypass.dev/bugs` no lugar do domínio anterior para reports, status e pulso de atualização. O host antigo (`api.golivebypass.dev`) não existe no DNS — os botões de report falhavam em silêncio.
- Servidor: vhost dedicado `bugs.golivebypass.dev` criado no OpenLiteSpeed com `context /bugs` para o `extprocessor golivebugapi` existente e certificado Let's Encrypt emitido via acme.sh (renovação pelo cron do painel). Validado em 2026-09-22: `healthz` 200, sem token 401, rajada autenticada 429+`Retry-After`, catálogo/SSE e o POST de criação de issue no host novo; `api.skyplaceia.com/bugs` (contingência) e o site sem regressão.
- Dependência registrada: o webhook de Release no GitHub ainda aponta para o host morto e sua edição exige admin em `bezumiya/GoLiveBypass` (pdl-clay não tem). Até o dono atualizar, o pulso de atualização fica no fallback de consulta direta ao GitHub (boot + 1 h) — comportamento já existente.

### Linux: trocar de rota não deixa mais o cliente sem internet dentro do namespace

- Causa: `refresh_wireguard_route` (usado pela otimização, pela seleção manual e pelo failover) reaplica o peer com `wg setconf` e, como a reserva pode ter outro endereço interno, faz `ip addr flush` + re-adiciona os endereços. O kernel derruba junto a **rota default do namespace** quando o endereço que a originou sai — e o cliente ficava sem caminho de saída: DNS/TCP/TLS morriam com "Could not connect" mesmo com o handshake WireGuard de pé. É o sintoma de upload/stream que para logo depois de otimizar ou trocar de rota.
- Correção: o refresh restaura `default dev wg-discord` (idempotente, via `route replace`) depois de reaplicar os endereços; sem ela a troca falha em vez de deixar o cliente mudo.
- Evidência (2026-09-22, host CachyOS, rotas free Proton): com a sequência antiga a tabela de rotas do namespace ficou vazia e o `curl` de dentro do namespace falhava em ~50 ms; com a função corrigida (código extraído do script, executado no namespace real) a default voltou e o egress respondeu (`ipify` 205.147.22.29, `gateway.discord.gg` HTTP 404 = TCP/TLS ok).
- Cobertura: `golive-gui/tests/linux-sudo.test.ts` fixa a ordem (`addr flush` antes do `route replace default`) e a presença da restauração.

### Plugin: a seleção manual de rotas permanece visível com a sessão travada

- Causa: `useProtonRouteSelection` zerava catálogo e rota aplicada em toda re-execução do efeito — inclusive quando `active` caía por falha **temporária** da verificação de sessão — e o bloco de trava (`lockedReason`) renderizava só o aviso, escondendo as rotas já medidas. O resultado era o relato "a seleção manual sumiu / só aparecem 3 itens".
- Correção: o catálogo agora só é descartado quando a chave de contexto muda (conta|país|freeOnly|autoPing); sob trava, a lista medida continua renderizada com os controles desabilitados, e a rota em uso/preparada permanece no bloco de estado. Nenhuma seleção é enviada sem sessão válida (recusa também revalidada no lado nativo).
- Cobertura: `tests/test-plugin-onboarding.mjs` (16 asserts, incluindo "efeito não limpa quando `!active`" e "lista renderiza sob `lockedReason`").

### GUI: Serein (cliente Discord nativo) entra no túnel por aplicativo — Windows e Linux

- O Serein (`cz.viceverse.serein`) é nativo em Rust, sem Electron e sem `app.asar`: toda a descoberta antiga exigia asar e não o via. Suporte **túnel-only** (sem injeção de plugin, que ele não hospeda):
  - Linux (motor standalone): novos `FLATPAK_TUNEL_IDS` + bloco `flatpak-nativo` em `discord_dirs()` (dedupe pelo diretório de deploy, sem exigir asar), `flatpak_app_id`/`discord_running`/`flatpak ps` reconhecem `cz.viceverse.*`, `--status --json` expõe `flavour":"serein"` com prova de sessão pelo `child-pid`, e o aviso de "flatpak update desfaz a injeção" agora só vale para registros que têm injeção.
  - Windows (GUI): flavour `Serein` na discovery (raiz `%LOCALAPPDATA%\Programs\Serein`, processo `serein.exe`, registry de desinstalação), `tasklist`/`taskkill`/status/reabertura e `AllowedApps` cobrem o exe; clientes não-Electron são dispensados da exigência da pasta `resources/` ao validar processo. O kill do `Update.exe` (Squirrel) continua restrito ao Discord.
- Cobertura: `tests/test-linux-serein.sh` (3 verificações herméticas com HOME/flatpak fake) e `golive-gui/tests/windows-discord-discovery.test.ts` (+2 casos Serein).
- Lacuna: ativação real do Serein no namespace (Linux) e o E2E Windows na VM estão registrados para a rodada de validação; nada aqui prova upload por rota.

## [2.0.10-beta-1] - 2026-09-21

### v2: correções e limites validados

- O launcher Linux on-disk agora rejeita binários stale/incompatíveis pelo contrato e SHA-256 do asset embutido; quando necessário, o fluxo materializa novamente o `netns-launcher` distribuído.
- O tee de console da GUI protege `log`, `info`, `warn` e `error` contra falhas EIO/EPIPE. O registro no ring/file continua best-effort mesmo quando o destino de arquivo falha.
- A descoberta Windows preserva diagnóstico limitado para timeout (`POWERSHELL_TIMEOUT`), spawn e saída não-zero, mantém candidatos de filesystem quando uma fonte falha e não reemite raízes em cache-hit dentro da janela de dedupe.
- A inspeção WireSock usa retry limitado e recuperação fail-closed: somente `owner.lock`/configuração do plugin comprovados autorizam limpeza própria; recurso externo é preservado. Estado desconhecido permanece em recuperação manual e nunca vira `active` por inferência.
- Regressões executadas: `npm test -- tests/proton-ui.test.ts tests/plugin-update-ui.test.ts` em `golive-gui/` — 2 arquivos, 26 testes aprovados; `node tests/test-plugin-autostart-loop.mjs` na raiz — 4 testes aprovados, 0 falhas.
- A #277 permanece aberta/inconclusiva: não há reprodução causal v2 para mídia, não foi adicionado reload automático e probes de rota/handshake continuam diagnósticos; estes testes não provam geografia de egress nem mídia real.
- A #307 é um relato da arquitetura legada e não tem suporte no v2; não houve portabilidade do caminho legado.

### Plugin Windows: a otimização não bloqueia pela prova HTTP do Discord

- Correção da #325: a otimização automática do plugin colocava `-require-discord` no helper apenas no Windows. Cada candidata que já havia formado o túnel e respondido ao endpoint de medição também precisava alcançar `https://discord.com/api/v9/gateway` em até 6 s; uma falha transitória desse probe descartava a rota e podia reprovar as doze finalistas como “nenhum candidato respondeu pelo túnel”.
- Agora o plugin mantém o preflight genérico de WireGuard + HTTPS e a medição de download/upload como critérios da rota. A prova HTTP específica do Discord permanece diagnóstica, portanto não impede a otimização nem a seleção manual.
- Cobertura: `golive-gui/tests/plugin-proton-runtime.test.ts` executa o runtime como Windows e confirma que a chamada de speed test não envia `-require-discord`. A GUI já usava o preflight genérico; o standalone permanece pausado e não participa deste fluxo.

## [2.0.9] - 2026-09-19

### GUI Windows: a ativação elevada deixa de ser reportada como problema de perfil

- Sintoma (relato da API, 2.0.8, Windows x64): ao ativar, o Discord era fechado, a GUI carregava por ~85 s e terminava em "O perfil WireGuard selecionado não pôde ser aplicado. Selecione ou gere o perfil novamente e tente ativar." — sem abrir o cliente e sem causa nenhuma no log.
- Causa confirmada no `log` do relato: o campo `detalhe` era apenas a linha de comando do wrapper elevado (`Command failed: powershell.exe -NoProfile -NonInteractive -EncodedCommand <base64>`), porque `execFileWithWindow` descartava o `stderr` do PowerShell. Sem o stderr, o próprio `-NoProfile` casava com o token `profile` da classificação e a falha virava `WIRESOCK_PROFILE` — o usuário era mandado regerar o perfil por um erro que ocorreu antes de o script elevado rodar.
- Correção em `golive-gui/electron/wiresock.ts`: `wireSockExecError` anexa `stderr`/`stdout` do PowerShell (com `exit=N` ou `timeout`) ao erro, que é o texto consumido pelo log e pela classificação; `unwrapPowerShellErrorStream` decodifica o CLIXML que o Windows PowerShell 5.1 manda no stderr redirecionado (sem isso o marcador real ficava depois de ~600 caracteres de XML de progresso, fora do corte de 500 do diagnóstico); `classifyWireSockActivationFailure` ganhou `WIRESOCK_ELEVATION_TIMEOUT` (`DIRECT_WORKER_TIMEOUT`) e `WIRESOCK_WORKER_SEM_RESULTADO` (`DIRECT_WORKER_EXITED`) com orientação sobre a solicitação de administrador, e o token de perfil passou a exigir fronteira (`-NoProfile` deixou de contar como evidência).
- `readWireSockResult` passou a ler a saída capturada do próprio cliente (`direct-result.txt.stderr`/`.stdout`) quando o worker elevado morre antes de escrever o resultado — era a última evidência disponível antes do `rmSync` do diretório temporário. O `Complete-WireSock` do modo direto, que dependia de `Move-Item` para publicar o resultado, grava direto no destino se essa troca falhar: o arquivo é o único canal do worker elevado.
- Cobertura: `golive-gui/tests/wiresock.test.ts` (linha de comando do wrapper não vira perfil, cancelamento no `stderr` vira `WIRESOCK_PERMISSION`, decodificação do CLIXML capturado, marcadores de elevação e leitura da saída capturada) e `golive-gui/tests/wiresock-installation.test.ts` (extrai `applyWireSockProfile` real: falha do wrapper elevado chega como `WIRESOCK_PERMISSION` com o `stderr` no log, sem fallback para o serviço). `npm test` em `golive-gui/` verde (594 testes) e `npm run compile` sem erros.
- Evidência Windows (VM `win11`, 19/09): com os scripts reais gerados pelo código, o `Complete-WireSock` publicou o resultado pelo caminho de fallback com `probe3-result.txt.tmp` ocupado por um diretório, e o wrapper elevado saiu com `exit=1` escrevendo `DIRECT_WORKER_EXITED: worker encerrou sem resultado` no `stderr` (em CLIXML) — exatamente o que o 2.0.8 descartava.
- Limite: a causa da falha do relato segue **não confirmada** — o log enviado não continha o `stderr` do wrapper e o meio do arquivo chega truncado pela API. O próximo relato com esta assinatura já traz o motivo real; o plugin Vencord/Equicord não tem o defeito (usa `execFileSync`, cujo erro preserva o `stderr`).

### Plugin: falha da otimização deixa a lista manual pronta, ordenada por ping

- Sintoma (relato beta, Windows x64, conta free; mesma assinatura da issue #314): o assistente terminava em `otimização falhou — nenhum servidor concluiu download e upload pelo túnel; a rota anterior foi preservada` e a etapa 2 ficava sem saída. O aviso dizia "A seleção manual continua disponível na lista abaixo", mas a lista aparecia vazia ("Nenhuma rota Proton foi catalogada") — faltava medir o catálogo, e o caminho dependia de o usuário achar o botão "Buscar rotas novamente".
- Correção: quando a otimização automática falha sem nenhuma rota selecionável medida, o assistente e o painel medem o catálogo Proton de novo (`routeSelection.measureCatalogIfEmpty()`, decidido por `shouldMeasureRouteCatalogOnFailure` em `goLiveBypass/proton-manual-selection.ts`). A lista volta ordenada por ping, com a rota recomendada em destaque, e o aviso passa a dizer que ela é ordenada por ping. Com uma rota já medida e selecionável na lista, nada é remedido: outra rodada de ping não mudaria a decisão nem o rótulo da rota já aplicada. É a mesma regra que a GUI já aplica em `golive-gui/src/main.ts` (`needsManualPingRecovery` + `queueProtonRouteDiscoveryAfterOptimization`).
- Cobertura: `tests/test-plugin-onboarding.mjs` (os dois caminhos de falha do assistente/painel chamam a remedição e o aviso cita a ordem por ping), `golive-gui/tests/plugin-proton-ui.test.ts` (decide remedir só sem rota selecionável: ping 999, ping falho e preflight reprovado contam como sem rota) e `golive-gui/tests/plugin-proton-routing.test.ts` (depois da otimização falhar no critério de velocidade, o catálogo continua medível e o perfil anterior fica intacto). `npm test` em `golive-gui/` segue verde (588 testes).
- Limite: a remedição depende do helper (ping de ~33 rotas, dezenas de segundos) e não foi conferida dentro do Discord nesta sessão. A causa da falha do critério de velocidade no Windows — `-require-discord` exige `discord.com/api/v9/gateway` alcançável por rota dentro dos 6 s do preflight — continua em investigação; o plugin também não registra o motivo por rota descartada.

### Instalador Windows: a injeção não morre mais no stderr do pnpm/Equilotl

- Sintoma (log do instalador na VM): `installer.inject` falhava em menos de um segundo com `reason_code=POSTCONDITION_NOT_CONFIRMED`, `exit_code=-1` e o banner do pnpm como único detalhe — a pós-condição reprovava porque o injetor do mod nunca chegava a rodar.
- Causa confirmada (VM `win11`, 19/09): o ponto de injeção chamava `$saida = @(Invoke-Pnpm run inject --location … 2>&1)`. No Windows PowerShell 5.1 essa junção de stderr transforma a primeira linha que o processo nativo escreve em stderr em erro **terminativo** enquanto `$ErrorActionPreference='Stop'` — e o pnpm escreve nesse stream o próprio banner (`$ node scripts/runInstaller.mjs …`). `Invoke-Pnpm` lançava antes de ler `$LASTEXITCODE`, o injetor do mod nunca rodava e a pós-condição fechava em `POSTCONDITION_NOT_CONFIRMED` com `exit=-1` e o banner como único detalhe.
- Correção: a junção do stderr passou para dentro de `Invoke-Pnpm`, que roda o processo nativo com `ErrorActionPreference='Continue'` (restaurado no `finally`) e segue lendo `$LASTEXITCODE`; o ponto de injeção não usa mais `2>&1`. O código de saída segue diagnóstico e a pós-condição (`Test-TargetInjectedFromCheckout`) segue autoridade.
- Trava de arquivo (relato seguinte, mesmo dia): com o injetor finalmente rodando, o Equilotl abortou em `INFO is already patched. Unpatching first... ERROR Cannot patch because the files are used by a different process` — depois de ter **desfeito** o patch do cliente. Agora o `Update.exe` do Discord (quem reabre o cliente) entra no fechamento, `app.asar`/`_app.asar` são abertos sem compartilhamento **antes** de qualquer unpatch (espera de até 10 s, refechando o que reaparecer) e, se o injetor ainda acusar arquivo em uso, o instalador fecha tudo de novo e repete a injeção **uma vez**. Se a trava persistir, o erro diz qual arquivo está em uso, em vez de deixar o cliente sem o mod.
- Evidência (VM `win11`, 19/09, pnpm 11.24.0, checkout Equicord real, scripts gerados do código): o instalador do `main` reproduz o relato 1:1 (`exit=-1`, `excecao=` o banner do pnpm, injetor sem rodar); o corrigido **completa a injeção** (`Downloading EquilotlCli.exe Finished downloading! Now running Installer... INFO Patching …\Discord`, `exit=0`) e a pós-condição decide. `tests/test-error-handling.ps1` ficou 94/94 no instalador corrigido (inclui as travas de `app.asar` e a repetição única) e 84/85 com o do `main`, que só falha na captura do stderr. O stub da regressão passa `-EncodedCommand`: com `-Command`, o argumento com espaços chega fatiado ao processo nativo no PS 5.1 e o teste media outra coisa.

### Linux: o módulo WireGuard deixa de depender do PATH do app

- Sintoma (relato da API, 2.0.8, AppImage Linux): a ativação pedia a senha, o `sudo` era autorizado e parava em `Falha: o comando modprobe nao esta disponivel para carregar o modulo WireGuard` — o módulo não carregava e o Discord não era fechado.
- Causa confirmada (VM/host Linux): o `have()` do standalone usava só `command -v`, e o PATH de um app iniciado pela interface gráfica (AppImage, sessão do usuário) não inclui `/usr/sbin` em várias distros — é onde `modprobe`, `modinfo` e `ip` ficam no Debian/Ubuntu. O mesmo falso negativo atingia o diagnóstico (acusava `iproute2` ausente) e a checagem do namespace (`ip netns list`).
- Correção: `resolve_binary` tenta o PATH primeiro (respeita instalação do usuário) e depois `/usr/sbin`, `/sbin`, `/usr/bin`, `/bin`, `/usr/local/sbin`, `/usr/local/bin`; `ensure_wireguard_module` passa a usar `"$MODPROBE_BINARY"`/`"$MODINFO_BINARY"` (mensagem cita o pacote `kmod` quando ele realmente não existe) e as checagens de `ip` usam `"$IP_BINARY"`. O plugin Vencord/Equicord já resolvia por caminho absoluto (`DEFAULT_SYSTEM_DIRS`).
- Cobertura: `tests/test-linux-system-binary.sh` — PATH sem `/usr/sbin` continua resolvendo, binário inexistente continua falso e os pontos corrigidos usam o caminho resolvido.

### Plugin Linux: o painel diz qual pacote instalar quando falta dependência

- Sintoma (relato com kernel `6.8.0-139-generic`): o painel travava em "Utilitário 'pkexec' (polkit) não encontrado. Instale o pacote polkit" e "O kernel Linux em execução (…) não possui os módulos instalados" — no Debian/Ubuntu não existe pacote `polkit` (o pacote é `policykit-1`, que entrega polkitd e pkexec), então o usuário ficava sem ação copiável.
- Correção: `goLiveBypass/vpn-linux.ts` lê `/etc/os-release` (ID/ID_LIKE, com cache de sessão, como o do módulo WireGuard) e escreve o comando da família — `sudo apt install policykit-1` (Debian/Ubuntu), `sudo dnf install polkit` (Fedora/RHEL), `sudo pacman -S polkit` (Arch); família desconhecida mantém a frase genérica, sem sugerir gerenciador errado. Kernel sem módulos ganha `sudo apt install linux-modules-<release>` no Debian/Ubuntu; a mesma frase de pkexec vale para o erro de elevação de `resolveCommandInvocation` e para a lista de dependências do painel.
- Cobertura: `golive-gui/tests/plugin-vpn-linux.test.ts` (família por ID/ID_LIKE, comando por família, mensagem do módulo com o pacote certo e nada inventado para família desconhecida).

### Plugin: a atualização deixa de compilar dentro do Discord em uso

- Sintoma (relato beta): "o Discord congela e fecha, só com o plugin ativo". O updater rodava `pnpm build` e `unzip`/`tar` com `execFileSync` **dentro do processo principal do Discord**, no meio da sessão, com teto de 120 s (`USERPLUGIN_BUILD_TIMEOUT_MS`); a thread principal ficava presa e o cliente aparecia como "Não respondendo".
- Correção: a consulta só baixa, valida (HTTPS, manifesto, tamanho e SHA-256 publicado), extrai no mesmo volume do checkout e grava o journal `staged` (com `stagedPath` e o digest da árvore baixada). A troca da árvore e a recompilação ficam para a **abertura seguinte** (`applyStagedPluginUpdate`), chamada apenas pelo boot (`recoverInterruptedPluginUpdate({ allowStaged: true })`); painel, configuração e checagem em sessão ignoram um `staged`. Todas as etapas externas viraram assíncronas (`execFileAsync` com prazo) e o rollback nunca apaga a árvore promovida sem ter o backup em mãos.
- Ensaio no Linux (cliente real, release 2.0.8, 18/09 23:14): a checagem automática registrou `plugin 2.0.8 baixado e validado; a troca e o build ficam para a próxima abertura do Discord` **sem** alterar `Equicord/dist/*` (mtimes intactos) e **sem** nenhum processo de build em ~2,5 min de observação.
- Dois defeitos reais achados nesse ensaio e corrigidos: (1) o poll de status chamava a recuperação e promovia o `staged` na própria sessão, anulando o adiamento; (2) duas execuções concorrentes da recuperação se atropelavam (uma promovia enquanto a outra tratava o mesmo journal como interrompido e apagava o backup), deixando o checkout sem o plugin. Agora a recuperação é serializada por voo único e o rollback só remove a árvore promovida com o backup presente.
- Cobertura: `golive-gui/tests/plugin-update-native.test.ts` (staged só no boot, voo único, rollback seguro, `inspectPendingUpdate` provando o staging, descarte de beta sem mexer na árvore, nenhuma etapa do updater síncrona) e pinos de `tests/test-plugin-update-audit.mjs` atualizados para o novo ponto de commit.
- Comportamento: a atualização passa a ser aplicada **na próxima abertura** do cliente (antes: na mesma sessão); o painel continua indicando atualização pendente e pedindo o reload para executar a versão nova.
- Limite: a promoção no boot não foi observada ponta a ponta — depois do ensaio o cliente Discord deste host passou a abortar na abertura (`Crashing due to FD ownership violation`, Chromium), sem relação com o plugin; o caminho está coberto pelos testes de guarda.

### GUI Windows: ativação e encerramento do Discord fora do thread principal

- Causa: `waitForWindowsWgReady` consultava `wiresock-cli`, `wg.exe` e `powershell.exe` de forma síncrona (timeouts de 4–5 s cada) **a cada segundo**, por até 20 s; `killDiscord` usava `taskkill` síncrono, `execFileSync` do PowerShell do `Update.exe` e um laço que repetia até 20 consultas síncronas do updater.
- Correção: a leitura de prontidão da rota usa as variantes assíncronas em `Promise.all`; `killDiscord`, `killDiscordUpdater`, `discordUpdaterProcessState` e `killMacProcesses` passam por `execFileTextAsync`, e o diagnóstico de WireSock deixou de usar a sonda síncrona.
- Limite: a medição na VM Windows **não** foi executada nesta sessão (o teste foi redirecionado para Linux durante o trabalho). O `copyFileSync` do probe de escopo (watchdog de 60 s) e a varredura de fs do cache de descoberta (TTL 4 s) continuam síncronos — custo local pequeno, fora dos caminhos que bloquearam a janela.

## [2.0.8] - 2026-09-18

### Plugin: a configuração mostra a rota que está ativa

- Sintoma (relato beta): com o túnel ativo e funcionando, o painel dizia "Estado da rota: pronta para otimizar" e "Nenhuma rota Proton foi catalogada" — o rótulo vinha só do fluxo de otimização e a identidade da rota existia apenas enquanto o catálogo Proton da sessão estava carregado.
- Correção: o controlador registra a rota do perfil que ficou ativo (`active-route.json` no estado do plugin: modo, servidor, endpoint, quando e como foi escolhida) e o `VpnStatus` passa a carregar esse `route`, relendo o endpoint do próprio perfil em uso. O painel usa o estado real do túnel no rótulo (`vpnRouteStateLabel`) e mostra "Rota em uso agora: NL#2 · 198.51.100.9:51820" mesmo com a lista vazia; quando ainda não ativou, mostra "Rota preparada no perfil".
- O registro entra no backup de rollback da seleção manual (uma seleção que falha não deixa o servidor antigo no rótulo), desaparece junto com os artefatos Proton e descarta texto fora do formato do catálogo (servidor inválido vira ausência, não vai para a tela).
- Cobertura: `golive-gui/tests/plugin-route-status.test.ts` — leitura do endpoint do perfil, resumo da rota, rótulo por estado do túnel, rota exposta no status e guarda da ligação no painel.
- Limite: contrato verificado por testes; a conferência visual dentro do Discord depende de build do Equicord/Vencord + injeção e não foi executada nesta sessão.

## [2.0.7-beta-4] - 2026-09-18

### GUI Windows: status, bandeja e watchdog param de travar a janela

- Causa medida na VM `win11` (2.0.7-beta-3, túnel ativo, janela visível, 150 s): a janela do GoLiveBypass ficou **"Não respondendo" 9 vezes** — 3 pausas de ~3–4 s, uma a cada 60 s — somando 14,98 s de sobrecarga, enquanto Discord e Equibop não registraram nenhuma pausa ≥300 ms. Ao desativar, o build antigo mostrava o título "GoLiveBypass (Not Responding)" durante a limpeza.
- Origem: trabalho síncrono na thread principal do Electron. A varredura do Discord no Windows (`Get-CimInstance` + registro) rodava com `execFileSync` dentro do cache de 4 s e era repetida pelo IPC `get-status`, pela bandeja e pelo watchdog de rota a cada 60 s; o mesmo caminho fazia `tasklist`/`sc.exe` síncronos. A limpeza do WireSock usava `execSync`, inclusive nas paradas elevadas que abrem UAC — a thread ficava presa até o usuário responder.
- Correção: `collectWindowsDiscoveryPowerShellAsync`/`readAsync` (mesmo script e parser, single-flight por chave) e `getStatusAsync`/`discordProcessStateAsync`/`getDiscordInstallsAsync` passam a alimentar IPC, bandeja, watchdog de rota e handlers; `stopWireSockService()` e os auxiliares elevados (`stopWireSockServiceElevated`, `killWireSockProcessElevated`, `resetWireSockNetworkLock`, limpeza de DNS e `flushdns`) usam `execFile` com `await` (teto de 5 min apenas no caminho com UAC); o watchdog de stats do WireGuard usa a leitura assíncrona; o logger deixou de pagar `existsSync`+`statSync` por linha. No renderer, `fitWindowToContent` coalesce agendamentos, a janela de logs agrupa chunks por frame (e só rola quando o usuário já estava no fim) e `transition: all` virou transição de propriedades explícitas.
- Medição depois (mesma VM, mesmo roteiro, 150 s): **1 pausa ≥300 ms (308 ms), nenhuma ≥1 s, 0,31 s no total** — contra 9 pausas, 3 acima de 1 s e 14,98 s no total. Numa medição intermediária (mesmo código, sem as duas conversões de elevação da ativação) foram 2 pausas de ~300 ms. A ativação e a desativação deixaram de mostrar "(Not Responding)" na janela.
- Cobertura: `windows-discord-discovery.test.ts` (runner assíncrono; TTL, single-flight e stale do `readAsync`), sondagens assíncronas em `wait-condition` e guardas de ativação/desativação atualizadas para o caminho assíncrono.
- Limite: a medição usa `SendMessageTimeout(WM_NULL)` na janela; a fluidez percebida em máquinas com GPU de verdade pode ter outro perfil, e os testes de rota real continuam dependendo de Windows com WireSock.

### GUI: falha passageira na verificação Proton não bloqueia mais o "Ativar Bypass" (#312, #316, #317)

- Causa confirmada: `checkProtonSession` devolvia `valid: false` tanto para "sessão inválida" quanto para "não consegui verificar agora" (rede/API/helper). O painel tratava tudo como logout — escondia a conta conectada, zerava a rota medida — e, como em modo Proton `hasSelectedConf` era `isProtonAuthenticated`, deixava o botão **Ativar Bypass desabilitado** mesmo com a rota recém-otimizada. É o padrão dos três relatos de 18/09: otimização concluída no log, **nenhuma tentativa de ativação** e `installs: 0` no relatório.
- O helper de `-check-session` agora emite `code` (`INVALID_SESSION` | `NETWORK_ERROR`) e `retryable`. O decodificador do lado Electron usa esses campos e reconhece a mensagem "Não foi possível verificar a sessão Proton temporariamente" dos helpers já instalados (presente desde antes da 2.0.6), então a correção não depende de baixar o helper novo.
- O painel passa a decidir por veredito (`decideProtonSession`): `authenticated` | `unverified` | `logged-out`. Em `unverified` mantém conta, rota e painel como estavam, avisa que a ativação segue disponível com a rota preparada e reconsulta em 20 s; a falha do próprio IPC também deixou de deslogar.
- Em modo Proton, `hasSelectedConf` considera o **perfil local** (`username` + `wireguard.conf`, novo campo `profileReady` de `get-proton-settings`), que é o que a ativação realmente consome. A verificação de sessão continua gateando login e otimização — não a aplicação de um perfil já gerado.
- O botão desabilitado agora explica o motivo via `title` (otimização em andamento, aplicando rota, conectar conta, importar .conf), para o próximo relato já trazer a causa.
- Cobertura: `tools/proton-confgen/cmd/protonvpn-wg/main_session_test.go` (contrato de códigos), `golive-gui/tests/proton-session.test.ts` (veredito e guarda contra voltar a deslogar com `valid: false`) e novos casos em `golive-gui/tests/proton.test.ts` (helper novo, helper antigo e resposta inesperada).
- Lacuna: o plugin Vencord/Equicord já separava `NETWORK_ERROR`/`TIMEOUT` na UI e não foi alterado.

## [2.0.7-beta-3] - 2026-09-18

### Plugin Linux: o cliente só fecha depois que o novo processo entra no namespace (#313)

- Causa confirmada: ao ativar, o plugin criava o namespace/WireGuard e relançava o Discord com `pkexec netns-launcher …`, mas **saía do processo atual depois de 200 ms**, contando com o tempo. Com o polkit esperando resposta (ou sem agente de autenticação, que responde "Request dismissed"), o launcher nunca rodava: o Discord fechava assim que o diálogo aparecia e **não voltava** — o sintoma relatado na #313.
- Correção: o launcher (`netns-launcher.c`) escreve um marcador combinado por `--confirm=<arquivo>` **depois de entrar no namespace e abandonar privilégios**, e o plugin espera por esse marcador (até 60 s) antes de encerrar o cliente. Se o pkexec for recusado, cancelado ou o launcher falhar, o Discord **continua aberto** e o erro é reportado.
- O timeout da sequência elevada de ativação deixou de ser o padrão de 15 s e passou a usar `DEFAULT_AUTH_PROMPT_TIMEOUT_MS` (60 s): com prompt de senha ninguém responde em 15 s, e o plugin matava o pedido no meio (log do E2E local: `Comando expirou após 15000ms: /usr/bin/pkexec`).
- Falhas de autorização agora vêm com orientação acionável em vez do texto cru do pkexec ("instale ou inicie um agente do polkit (polkit-gnome, lxqt-policykit, kde-polkit)…" / "o pedido não foi respondido a tempo").
- Cobertura: `tests/test-netns-launcher.sh` (build limpo com `-Wall -Wextra -Werror`, confirmação escrita só depois de largar privilégios, falha de namespace sem marcador, parsing de `--confirm=`/`--env=`) e novos casos em `golive-gui/tests/plugin-vpn-linux.test.ts` (orientação de polkit, espera pelo marcador, launcher confirmando antes de qualquer saída). O binário embutido em `vpn-proton.ts` foi regerado a partir do C, com o hash conferido.
- Limitação: o caminho de **sucesso** do launcher (entrar num namespace real) não pôde ser executado neste host — `/run/netns` é do root e o `pkexec` local está sem agente que responda; o que está provado é o build, a escrita da confirmação e o caminho de falha. A confirmação em cliente real depende de uma máquina com polkit funcional.

## [2.0.7-beta-2] - 2026-09-18

### Plugin Linux: módulo WireGuard verificado e poll sem travar a main thread

- Causa: a ativação empurrava `modprobe wireguard` para a sequência elevada e seguia direto para `ip link add … type wireguard`. Quando o módulo não carregava, o usuário recebia `Falha ao executar ip: Error: Unknown device type.` (log de 17/09 na linha beta), que não diz o que fazer. E o painel consultava o estado do módulo a cada poucos segundos com `modprobe -n -v` **síncrono** — até 2 s de travamento da main thread do Electron por consulta, dentro do cliente.
- Correção: a mesma sequência elevada agora confirma `/sys/module/wireguard` logo depois do `modprobe` e falha com a mensagem do módulo (o rollback do namespace já existente continua rodando, sem fechar o Discord); se a sequência falhar por esse motivo, o erro críptico do `ip` é trocado pela mesma mensagem. O estado do módulo passa a ter cache curto, invalidado quando uma ativação roda `modprobe`, o que remove o spawn repetido do poll.
- Cobertura: `golive-gui/tests/plugin-vpn-linux.test.ts` cobre a checagem (falha no passo certo, com a mensagem certa) e o cache (duas consultas, uma chamada de `modprobe`). Limitação: a carga real do módulo depende do kernel — neste host o `wireguard` não existe no kernel em execução (`7.2.5-1-cachyos`), então a ativação completa do plugin não pôde ser exercitada aqui.
- Achado do teste de ponta a ponta (pós-reboot, kernel 7.2.6 com o módulo carregado): a sequência elevada **expira em 15 s** (`Comando expirou após 15000ms: /usr/bin/pkexec`) e a ativação faz rollback. Em sessão **sem agente polkit** o `pkexec` responde `Request dismissed`; com prompt, o usuário precisa de mais de 15 s para digitar a senha. O timeout do caminho de ativação Linux ainda é o `DEFAULT_COMMAND_TIMEOUT_MS` e não foi alterado nesta beta — quem tiver o polkit sem agente continua vendo a falha com rollback (a GUI já tem o fallback por `sudo askpass`; o plugin, não).

### Instaladores: restaurar um cliente que não abre (Windows e Linux)

- Causa: o patch em cliente paralelo troca o `app.asar` pelo `dist/<cliente>.asar` do checkout e guarda o original em `_app.asar`, mas **nada devolvia esse backup**. Se o checkout, o build ou a versão do mod mudassem depois, o cliente ficava sem abrir e nem `--uninstall`/`-Mode Uninstall` nem `--restore`/`-Mode Restore` resolviam: os dois só removiam o userplugin e recompilavam, deixando o `app.asar` patchado no lugar. É o mecanismo por trás dos relatos de Equibop/Vesktop que deixaram de abrir (#268, #258).
- Correção: `--restore-client`/`-Mode RestoreClient` fecha o cliente, devolve `_app.asar` para `app.asar` (guardando o patch em `app.asar.golive-patched.bak` e o backup em `_app.asar.restaurado.bak`), reabre e **recusa** desfazer um mod Vencord/Equicord que está funcionando ou um patch de outro programa sem `--force`/`-Force`. A restauração só acontece quando o patch é nosso (`golive`) ou quando a injeção aponta para um alvo que não existe mais (`mod-quebrado`).
- `--client-status`/`-Mode ClientStatus` mostra, por cliente, quem é o dono da injeção hoje (`golive`, `mod`, `mod-quebrado`, `outro`, `vanilla`), sem alterar nada — é o que o suporte precisa antes de pedir qualquer coisa ao usuário.
- `--uninstall`/`-Mode Uninstall` deixaram de deixar o plugin rodando em cliente paralelo: o patch é atualizado com o build recém-saído (sem o userplugin), ou o usuário recebe a instrução de rodar `pnpm build` e reinstalar.
- Cobertura: `tests/test-client-restore.sh` roda 29 asserções em `dash` sobre clientes falsos (patch nosso, stub quebrado, mod funcionando, sem backup, refresh no uninstall). O PowerShell foi exercitado nos dois motores: PowerShell 7 (container) e **Windows PowerShell 5.1 na VM `win11`**, onde `tests/test-client-restore.ps1` passou com 0 falhas e o fluxo real `-Mode ClientStatus` → `-Mode RestoreClient -Client Discord` restaurou o cliente fake (devolveu o original, removeu `_app.asar`, preservou o patch) e **recusou** mexer na instalação real do Discord da VM, classificada como `outro`.

## [2.0.7-beta-1] - 2026-09-18

### GUI: botão "Ativar Bypass" volta a funcionar (#312, #316)

- Causa confirmada: o `finally` de `optimizeProtonRoute` no renderer deixou de limpar `protonOptimizationInFlight` (a linha foi trocada por `stopProtonOptimizeAnimation()` em `2.0.6-beta-21`, e a regressão chegou ao estável `2.0.6`). O flag nunca voltava a `false`; como a rota é otimizada automaticamente na abertura para quem já tem a conta Proton conectada, o botão terminava desativado — cursor de proibido, clique sem efeito e nenhum evento de ativação nos logs.
- O mesmo flag ignorava trocar de aba/rota, **Otimizar rota**, **Atualizar plano** e **Sair**, e bloqueava o catálogo de rotas seguinte, que deixava o seletor vazio.
- Correção: o reset voltou ao `finally`, antes do `updateStatus()` que reabilita o botão. Teste de regressão em `tests/proton-ui.test.ts` fixa a ordem.
- Afetadas: GUI Windows e Linux de `2.0.6-beta-21` em diante, incluindo o estável `2.0.6`. Quem está em `2.0.6-beta-20` ou anterior não tem a regressão.
- Limitação: validação por teste de renderer e compilação; a confirmação em Windows real depende deste beta.

## [2.0.6] - 2026-09-18

### Devlog da release estável

- **Login Proton destravado:** a sessão Proton passa a ser migrada para DPAPI com substituição atômica e nova tentativa quando o arquivo está somente-leitura ou bloqueado por outro processo no Windows. Falha persistente de armazenamento deixa de ser exibida como senha incorreta e a sessão anterior é preservada para nova tentativa (#280, #302, #308, #310).
- **Discord encontrado fora de `%LOCALAPPDATA%` (Windows):** a varredura passa a cobrir `%ProgramFiles%`, `%ProgramFiles(x86)%` e `%ProgramW6432%`, o processo em execução (`ExecutablePath`), `App Paths`, handlers de URL, entradas de desinstalação e atalhos conhecidos. Restore, desativação e troca de rota reutilizam o snapshot capturado antes de fechar o Discord (#300).
- **Ativação Linux confiável:** a ativação só conclui depois de confirmar o PID correto dentro de `discord-vpn`; o botão acompanha o watchdog mesmo sem clique, `--status`/`--probe` não travam com stdin herdado e a autorização no Wayland aceita respostas válidas do diálogo, recorrendo ao `sudo askpass` quando não há agente polkit (#278).
- **Rotas Proton:** catálogo manual com ping progressivo e destaque da melhor candidata; cada candidato precisa alcançar o gateway do Discord pelo próprio túnel antes de ser escolhido; opção de otimizar ao abrir ou somente ao clicar em **Otimizar rota**.
- **Instaladores:** canal stable/beta no Windows e Linux (stable é o padrão), injeção verificada por alvo em vez do exit code, preservação do Vencord/Equicord existente, recuperação de locks órfãos e log de instalação local em JSONL com redaction (#289, #293).
- **Updater:** o portable Windows troca o executável por helper externo depois que o processo antigo sai, com identidade, tamanho, SHA-256 e rollback; o canal estável não recebe beta nem downgrade.
- **Observabilidade:** GUI, plugin e instaladores mantêm registro local limitado e redigido; o `/golivebypass` continua sendo um relatório manual, sem telemetria automática.

### Detalhes por área

### Plugin Linux: preflight do módulo e elevação única

- A ativação verifica o módulo WireGuard do kernel antes de abrir o prompt administrativo. Em kernel atualizado sem os módulos correspondentes, o plugin informa o release em execução e orienta reiniciar no kernel instalado, sem pedir senha.
- A criação do namespace, interface, configuração, rotas e DNS agora usa uma única chamada privilegiada com rollback próprio, evitando uma senha por comando e preservando o isolamento por aplicativo.

### Instalador Linux: recuperação de locks órfãos

- Antes de reabrir o Discord nativo, o instalador remove links `Singleton*` deixados por crash ou encerramento forçado somente quando nenhum processo Discord nativo está ativo; uma instância paralela não impede essa recuperação. Locks nativos de uma instância viva são preservados.
- A regressão cobre remoção segura de locks órfãos, preservação durante uma execução ativa e coexistência com cliente paralelo.

### Instalador Linux: identidade do mod e clientes paralelos

- A guarda que preserva o mod existente agora considera somente injeções no Discord oficial. Equibop, Vesktop e Legcord são clientes paralelos e não bloqueiam um checkout compatível escolhido para a instalação; conflitos reais no Discord oficial continuam recusados.
- A regressão cobre Equibop paralelo permitido e mod diferente no Discord oficial bloqueado.

### Instaladores: canais stable/beta do plugin

- Windows (`-Channel stable|beta`) e Linux (`--channel stable|beta`) usam stable por padrão. Em modo interativo, stable é a opção recomendada, com o canal mais previsível e somente releases estáveis; beta é opt-in: um canal de testes em que você ajuda a comunidade ao testar, encontrar e corrigir erros antes da versão estável. Nenhum canal promete estabilidade.
- A preferência é persistida separadamente em `plugins.GoLiveBypass.updateChannel` no `settings.json` do Equicord/Vencord, preservando `autoUpdate` e as demais chaves; as configurações da GUI e do standalone não são tocadas.
- Checagens e instalações escolhem a maior versão SemVer válida do canal, exigem release publicada com ZIP e SHA-256, rejeitam metadata inconsistente e nunca fazem downgrade. `--check-update`/`-Mode CheckUpdate` consultam a API sem baixar o ZIP, mas podem persistir a preferência de canal após uma operação válida.
- Como o canal selecionado exige um ZIP e seu SHA-256 da mesma release, uma release sem esses assets agora falha de forma explícita e não cai silenciosamente em `RepoRaw`; use `--plugin-source`/`-PluginSource` somente quando quiser uma fonte local explícita.
- O menu principal agora oferece `Mudar canal de atualizacoes` com submenu Stable/Beta/Cancelar. A troca salva imediatamente e retorna ao menu sem instalar, atualizar, compilar, injetar ou reiniciar; sem checkout, mostra como preparar um mod primeiro e não grava configuração ambígua. No fallback textual, `uninstall`/`restore` passam de `[4]`/`[5]` para `[5]`/`[6]`.


### Instalador Windows: injeção e fonte ausente

- A injeção oficial verifica o stub de cada alvo selecionado, em vez de confiar no exit code do `pnpm`; a chamada não passa o separador extra e limita detalhes de falha.
- Sem checkout fonte válido, detectar Vencord ou Equicord no Discord não bloqueia mais a escolha/download explícito de um mod. Nenhuma fonte ambígua ou distribuição instalada é aceita como checkout.

### Observabilidade local/manual do plugin e dos instaladores

- O plugin Vencord/Equicord passa a manter eventos JSONL locais com correlação por operação/tentativa, view textual compatível em `getLog()`, redaction recursiva, retenção limitada, dedupe de watchdog/progresso e métricas do helper sem stdout/stderr bruto. O `/golivebypass` continua sendo um relatório manual e limitado.
- Os instaladores Windows/Linux registram `installer.log` local em JSONL, com timestamp UTC em milissegundos, rotação por bytes sem linhas parciais, redaction de credenciais/URLs/caminhos e tolerância a falha de escrita.
- A #293 fica distinguível por evento `MOD_INSTALLED_WITHOUT_CHECKOUT`: o gate preserva `app.asar`/`_app.asar` quando Vencord/Equicord é detectado sem checkout comprovado. A causa específica do checkout ausente continua hipótese sem evidência adicional.
- Não há telemetria nem envio automático de bug report. Downloads normais do GitHub para instalar/atualizar o plugin continuam no fluxo existente; nenhuma decisão de roteamento, WireGuard/WireSock, ownership, relaunch ou rollback foi alterada.
- Cobertura segura: `test-installer-log.sh` valida redaction, timestamp, rotação, falha de escrita, ausência de POST e #293; os testes de logger/helper do plugin cobrem JSONL, correlação, dedupe, restore, limites e dados sintéticos sem credenciais reais.

### Instalador Linux: seleção direta do cliente Discord

- No menu com vários clientes detectados, as setas destacam o destino e **Enter** agora seleciona esse cliente imediatamente quando ainda não há marcações. **Espaço** e `a` continuam disponíveis para instalar em vários clientes; **Esc** continua cancelando.

### Instalador Linux: pergunta de qual cliente vem antes de mexer no checkout

- Relato: com vários clientes e TUI, a pergunta "Quais Discords recebem o plugin?" só aparecia depois de instalar dependências, baixar/compilar o plugin — ou seja, depois de `ensure_toolchain`, `install_plugin_source` e `build_mod`. Quem queria apenas escolher o cliente esperava a build inteira, e um **Esc** no menu chegava tarde demais.
- **Correção:** `do_install` agora chama `selecionar_alvos_inject` logo após `select_target` definir o checkout e **antes** de `ensure_toolchain`, `install_plugin_source` e `build_mod`. A lista escolhida é reaproveitada em `alvos_ja_injetados`/`injetar_alvos`, então o seletor roda uma única vez. Com vários clientes e TTY, a pergunta aparece primeiro e **Esc cancela sem instalar dependências, sem compilar o plugin e sem tocar em nenhum Discord**. Um único alvo e `--yes`/não-interativo continuam idênticos (sem pergunta).
- `tests/test-installer-client-selector-full-flow.sh` ganhou duas verificações de comportamento: a ordem real (`seletor` antes de `ensure_toolchain`/`install_plugin_source`/`build_mod`, chamado exatamente uma vez) e o cancelamento (`Esc` derruba o `do_install` sem executar nenhuma etapa de mutação). O contador de vereditos do teste foi corrigido — o `ok` do próprio instalador sombreava o do teste, então o resumo sempre dizia "0 OK".
- Evidência: `sh tests/test-installer-client-selector-full-flow.sh` → 14 OK, 0 falhas; `tests/test-inject-selector.sh` 18/18 e `tests/test-selector.sh` 19/19 sem regressão; smoke PTY real (TUI de verdade, HOME falso, nenhuma etapa toca Discord) mostrou o menu antes das mutações e o `Esc` cancelando sem efeitos.

### Teste: regressão end-to-end do seletor de clientes do instalador Linux

- `tests/test-installer-client-selector-full-flow.sh` dirige o fluxo completo (`main_menu` → `do_install` → `select_target` → `selecionar_alvos_inject` → `escolher_alvos_inject` → `tui_menu_multi`) com HOME/XDG temporários e clientes falsos (oficial + Vesktop + Legcord + Canary + flatpak), sem PTY e sem tocar Discord real. Garante que o seletor aparece com todos os clientes detectados, que o caminho pós-criação do checkout também oferece o menu, e que `--yes`/`ASSUME_YES` mantém o comportamento não-interativo (sem seletor, oficiais vão direto para injeção).

### GUI Linux: confirmação de processo no namespace (#278)

- Causa confirmada no caminho reportado: `wait_discord_started` aceitava qualquer processo `Discord` encontrado por `pgrep`, sem provar que o PID correto tinha entrado em `discord-vpn`; o watchdog/status também podiam concluir `INACTIVE` porque a inspeção do namespace era feita sem elevação.
- Correção: a ativação só conclui após confirmar, pelo caminho elevado já autorizado na própria ativação, o PID do cliente no namespace. Falha nessa confirmação fecha o processo observado, remove o namespace e propaga uma causa sanitizada; status, probe e watchdog usam apenas consultas readonly não interativas (`sudo -n`) e permanecem log-only.
- A guarda serial existente continua tratando uma ativação concorrente/duplicada como no-op quando o estado confirmado é `ACTIVE`, sem encerrar uma sessão recém-confirmada. `portal=ausente`, updater 404 e falhas de handshake/HTTP/IP continuam diagnósticos, não bloqueios.
- Hipótese restante: um encerramento espontâneo posterior do Electron (por Wayland/Flatpak/portal ou atualização) não pode ser atribuído à confirmação de namespace sem log de crash correspondente. Limitação: não houve ativação real, `sudo`/`pkexec`, encerramento do Discord ou alteração de rede/namespace neste host.

### GUI Windows: descoberta de instalações Discord fora de `%LOCALAPPDATA%` (#300)

- A GUI Windows passa a procurar as raízes conhecidas `%ProgramFiles%`, `%ProgramFiles(x86)%` e `%ProgramW6432%` além de `%LOCALAPPDATA%`, nos layouts `<raiz>\<cliente>` e `<raiz>\Programs\<cliente>`, sem depender só das raízes fixas antigas.
- Instalações em execução são reconhecidas pelo `ExecutablePath` do processo; instalações paradas, por `App Paths`, handlers de URL (`discord`/`discordptb`/`discordcanary`/`vesktop`/`equibop`/`legcord`), entradas `Uninstall` limitadas e atalhos conhecidos (Start Menu do usuário e comum, Desktop do usuário e público). Não há varredura de disco, enumeração recursiva de volume nem inventário irrestrito da máquina.
- Restore, desativação, troca de rota (manual/Proton) e rollback capturam o snapshot de instalações **antes** de encerrar o Discord e reutilizam a mesma lista ao relançar, sem depender de um novo scan depois que o processo terminou.
- Falhas parciais (timeout, CIM/registro indisponível, truncamento de enumeração) ficam restritas ao diagnóstico (`scan.fonte`) e não apagam candidatos de outras fontes nem transformam indisponibilidade em ausência comprovada.
- `windowsAllowedAppPaths()`/`AllowedApps` permanecem sem alteração; Linux, macOS, plugin e standalone não mudam.
- `scan.inicio`, `scan.raiz` e `scan.install` agora sanitizam o caminho antes de registrar: raízes conhecidas viram placeholders (`%LOCALAPPDATA%`, `%PROGRAMFILES%`, `<usuario>`), trechos fora do layout conhecido viram hash curto e o valor passa por clipping — sem expor usuário nem caminhos customizados.
- Limitação: uma instalação portable sem registro, atalho ou processo em execução continua invisível; MSIX/MS Store não tem inventário AppX completo nesta versão (só é detectada quando processo, registro consultado ou atalho fornecem o executável exato).

### GUI Windows: migração segura da sessão Proton (#288, #290)

- O helper fecha a sessão legada antes de migrá-la para DPAPI e mantém a substituição atômica. Em arquivo readonly ou bloqueio transitório de compartilhamento, remove somente o atributo readonly e tenta novamente por janela limitada; em falha persistente preserva o cache anterior e devolve `SESSION_PERSISTENCE`, sem acusar senha incorreta ou aceitar fallback em texto claro.
- A GUI passa a obter apenas a identidade pelo contrato bloqueado `-session-username` do helper, compatível com cache DPAPI, e informa que a senha não foi verificada quando a persistência falha.
- Coberto por sessão sintética no Windows: arquivo readonly, handle sem share-delete, falha persistente que preserva o arquivo e estresse concorrente. Não inclui login Proton nem Discord reais.

### Instalador Windows: injeção verificável por alvo (#289)

- A chamada oficial usa `pnpm run inject --location <raiz>` sem o separador extra; stdout/stderr e exceções são limitados no diagnóstico.
- O exit code deixou de ser a autoridade: cada `resources` oficial só é aprovado quando seu stub aponta para o checkout selecionado. Código não-zero ou exceção com pós-condição confirmada fica como aviso; código zero sem pós-condição falha.
- Testes seguros cobrem argumentos, saída limitada, exceção, código não-zero e dois alvos independentes; não executam Discord real.

### Plugin Windows: retomada segura do WireSock da GUI

- Ao clicar em **Ativar agora**, o plugin reconhece pelo argumento `-config` uma instância WireSock pertencente à GUI GoLiveBypass ou ao pool de rotas dela, encerra somente os serviços e PIDs comprovadamente gerenciados e assume o serviço com a configuração privada `plugin-vpn\wiresock-discord.conf`. A ativação automática do boot e o watchdog continuam sem encerrar processos.
- Perfis WireSock externos, mistos ou com origem desconhecida continuam bloqueados e preservados. A comparação exige o caminho exato do argumento de configuração, aceita caminhos Windows entre aspas e não confunde sufixos como `.bak`.
- Verificado no Equicord da VM Windows x64: o painel inicialmente identificou a configuração da GUI, manteve **Ativar agora** disponível, registrou a retomada, relançou o Discord e confirmou serviço/PID próprios, HTTPS do Discord e isolamento por `AllowedApps`. Linux, standalone e o transporte legado não foram alterados.

## [2.0.6-beta-12] - 2026-09-12

### Plugin Vencord/Equicord

- O plugin sai da linha de testes: tem transporte WireGuard/WireSock próprio (Windows x64 e Linux x64), seleção manual de rota Proton, updater com canal stable/beta, relato de bug pelo Discord e não depende da GUI nem do standalone.
- No Windows, a ativação explícita retoma com segurança uma instância WireSock que pertença à GUI ou ao pool de rotas dela; perfis externos continuam preservados. No Linux, a ativação verifica o módulo WireGuard do kernel, pede elevação uma única vez por ativação e mantém o isolamento por aplicativo.

### Limitação conhecida: macOS

- Esta versão não inclui suporte a macOS: os auxiliares específicos da plataforma não fazem parte da árvore e o updater do app permanece desligado nessa plataforma. Não há validação de release em macOS neste ciclo.

### Agradecimentos

- Obrigado a @bezu, criador do projeto.
- Obrigado a todos os beta testers que rodaram as betas 2.0.6-beta-1 a 2.0.6-beta-22 e relataram problemas com log.

## [2.0.6-beta-22] - 2026-09-17

### GUI: correção do empacotamento da animação Proton

- A dependência GSAP usada pelo carregamento do botão **Otimizar rota** volta a ser declarada no `package.json` e no lockfile, garantindo que a compilação da GUI inclua o módulo usado pelo renderer.


## [2.0.6-beta-21] - 2026-09-17

### GUI Linux: autorização sudo no Wayland

- Respostas válidas do `zenity` e do `kdialog` com aviso benigno no `stderr` agora seguem para a validação real do `sudo`. Quando o `pkexec` falha por falta de agente polkit, a GUI tenta o `sudo askpass` com arquivos temporários protegidos e informa como instalar/iniciar um agente quando essa alternativa também não está disponível.
- O ambiente dos prompts remove `LD_LIBRARY_PATH`/`LD_PRELOAD`, e senha, logs e arquivos temporários continuam sem exposição. Sem `sudo` configurado, prompt disponível ou credencial válida, a ativação continua sendo recusada de forma segura.

### GUI Linux: estado real do botão após a ativação

- A janela agora acompanha as mudanças de estado observadas pelo watchdog de saúde Linux, inclusive quando o namespace é perdido ou o Discord é encerrado sem um clique. Estados repetidos não geram atualizações redundantes.
- A confirmação do processo no namespace tenta primeiro a leitura sem privilégio e só usa a autorização elevada já existente quando a leitura é inconclusiva; probes e status continuam não interativos.

### GUI Linux: `--status`/`--probe` sem bloqueio de stdin

- O spawn da GUI ignora o stdin herdado do Electron, e o modo `--probe` despacha diretamente o diagnóstico JSON. Isso impede que o relatório leia um socket aberto esperando EOF e bloqueie o watchdog.

### Relatórios de erro com orçamento limitado

- O envio por `curl` e `wget` agora tem timeouts explícitos de conexão e execução. A cobertura do cenário de serviço que não responde usa um orçamento curto e limitado, sem aguardar indefinidamente.

### Limitação conhecida: macOS

- Os auxiliares `writeError`, `macPermissionDenied`, `openAppManagementSettings`, `enclosingApp` e o deep-link `x-apple.systempreferences` não estão presentes na árvore desta beta e não são referenciados pelo renderer, IPC ou preload. O canal beta não publica macOS; não há alteração de comportamento a validar nessa plataforma.

## [2.0.6-beta-19] - 2026-09-14

### Instaladores: correção da injeção Windows/Linux

- Corrige o shim Windows do `pnpm`: `Invoke-Pnpm` resolve um executável/entrypoint real, captura o código de saída de forma determinística (incluindo `exit=-1` quando o shim lança exceção) e é usado em `Test-Pnpm`, `Build-Mod` e `Remove-PluginSource`.
- A pós-condição agora é verificada por Discord escolhido, com evento canônico `installer.inject`; `exit=-1` com a injeção confirmada vira apenas warning, enquanto ausência da pós-condição bloqueia o fluxo.
- Os caminhos Linux deixam de passar o separador `--` extra ao `pnpm`; os detalhes da injeção continuam limitados e redigidos.
- Auditoria do beta-19 confirmou que o ZIP público contém `stability.ts`, `vpn-types.ts` e os demais módulos exigidos; a causa provável do relato é o launcher `.bat` ter reutilizado um `GoLiveBypass-Installer.ps1` antigo/cacheado quando já existia no diretório. O launcher agora sempre baixa para arquivo temporário e só substitui atomicamente após sucesso; uma fonte local/checkout parcial também falha explicitamente (sem módulo stale ou fallback vazio) antes de `pnpm build`. Limitação: a reprodução original com `pnpm 11.22.0` e o checkout Windows do usuário não está disponível neste host Linux.

## [2.0.6-beta-18] - 2026-09-14

### Incidente do archive beta-17: correção de distribuição

- Causa confirmada do beta-17: a tag da linhagem GUI omitiu `bug-report.ts` e `vpn-snapshot-worker.ts`; por isso usuários beta-16 encontravam `archive do plugin não contém bug-report.ts` ao atualizar.
- A validação do updater beta-16 permanece **fail-closed**: archive sem qualquer arquivo obrigatório é rejeitado e a instalação existente é preservada; o beta-17 público não foi corrigido por esta mudança.
- O job `release-assets` agora executa a guarda de archive/required files antes do `zip` e do upload, exigindo também os módulos de compatibilidade beta-16 e bloqueando uma árvore incompatível antes da publicação.
- O beta-18 corrige a árvore e os metadados versionados do plugin, incluindo os três arquivos observados (`bug-report.ts`, `vpn-snapshot-worker.ts` e `plugin-log.ts`); a publicação é mantida como prerelease do canal beta, nunca `latest`.

## [2.0.6-beta-15] - 2026-09-13

### Plugin: relato manual de bug pelo Discord

- O painel VPN agora oferece **Reportar bug**, com resumo, detalhes, logs sanitizados e cópia do diagnóstico; o envio só ocorre após o clique do usuário.
- A distribuição inclui `bug-report.ts` nos arquivos obrigatórios e nos dois instaladores.
- Evidência: `node tests/test-plugin-bug-report.mjs` 14/14, `tests/test-redaction-parity.mjs` 2/2 e `tests/test-distribution-parity.cjs` sem regressão.

### Plugin: correção real das engasgadas da interface

- A primeira tentativa com `execFile` foi neutra na VM (8,4 s contra 8,6 s de janela bloqueada); a correção real moveu a criação do PowerShell para uma worker thread persistente, preservando script, parser e vereditos.
- Na mesma VM Windows 11, a janela bloqueada caiu para 2,35 s em 75 s, contra 8,4–8,6 s antes; picos acima de 300 ms caíram de 16–17 para 4.
- Evidência: `golive-gui/tests/plugin-inspection-async.test.ts` cobre delegação, reuso e fallback; a medição de fluidez é específica da VM Windows com o painel aberto.

## [2.0.6-beta-16] - 2026-09-14

### Instaladores: preservação de Vencord e Equicord

- Os instaladores Linux e Windows preservam um Discord já patchado por Vencord/Equicord quando a origem não pode ser resolvida, recusando o alvo em vez de substituir `app.asar` ou `_app.asar`.
- Os modos temporário e **Restaurar tudo** removem e recompilam somente `goLiveBypass`; não executam `pnpm uninject` nem desfazem o patch do mod.
- Evidência: `tests/test-vencord-preserve.sh` e `tests/test-vencord-preserve.ps1`, com validação de BOM/AST no PS1.

## [2.0.6-beta-8] - 2026-09-11

### Plugin: login Proton parava em máquinas sem armazenamento seguro

- Relato: em algumas máquinas o login da conta Proton não funcionava no plugin, mesmo com as credenciais corretas.
- **Causa, reproduzida com Electron real:** o caminho Linux da sessão exigia `safeStorage.isEncryptionAvailable()`. Em uma máquina onde o Electron não consegue abrir o Secret Service/libsecret — keyring ausente, bloqueado, ou backend não selecionado — o plugin **recusava o login antes de tentar autenticar**, com a mensagem "O armazenamento seguro do sistema (Secret Service / libsecret) não está disponível para proteger a sessão Proton". Sonda no host (Electron 43.4.1, gnome-keyring presente, `GET`/auth reais): `isEncryptionAvailable()=false`, `getSelectedStorageBackend()=unknown` e `loginProton` devolvendo `SESSION_PERSISTENCE` sem sequer executar o helper. É a mesma família de máquinas que roda Discord modado sem keyring destravado ou sob Flatpak sem acesso ao serviço `org.freedesktop.secrets`.
- **Segunda ponta do mesmo sintoma:** no assistente, se a checagem da sessão guardada devolvesse qualquer código diferente de `INVALID_SESSION` (armazenamento, helper ausente, rede), o botão "Continuar para rota real" **retornava sem tentar o login** — beco sem saída: o usuário digitava usuário e senha e a tela repetia o erro anterior.
- **Correção:** a sessão passa a poder viver **na memória do processo** quando o armazenamento seguro não está disponível. O login autentica normalmente, nada em texto claro vai para o disco (o helper recebe uma cópia 0600 por operação, removida em `finally`), e a UI avisa que a sessão vale só enquanto o Discord estiver aberto. O contrato do envelope cifrado continua igual quando o armazenamento seguro existe; um envelope que não abre nesta execução é reportado como tal e **substituído pelo próximo login**, nunca mais bloqueia. No assistente, com senha informada o login é sempre tentado — o motivo da sessão guardada não servir entra na mensagem, sem chamá-la de expirada. Falha de escrita no disco também cai na memória, em vez de perder o login que acabou de ser concluído.
- Novos campos: `persisted` no resultado do login e `sessionStorage` (`safe-storage` | `file` | `memory-only`) no status do plugin, ambos consumidos pela UI (aviso no assistente e no painel, toast honesto ao entrar).
- Evidência: sonda com Electron real e o helper Linux embutido — antes `SESSION_PERSISTENCE` sem executar o helper, depois o login chega ao Proton e recebe o desafio de CAPTCHA real; `tests/test-plugin-proton-edge.mjs` 22/22 no Linux, incluindo dois casos novos (sem armazenamento seguro: login ok, `persisted:false`, pasta privada vazia, checagem de sessão pela memória e logout esquecendo; com armazenamento seguro: envelope `electron-safe-storage` no disco sem texto claro e releitura da sessão); `tests/test-plugin-proton-audit.mjs` 8/8 — os dois arquivos **falhavam em qualquer host Linux** antes desta correção, por ambiente, e o harness que importava `vpn-types` por linha literal foi tornado tolerante. `golive-gui` 459/459 e os outros 19 testes de plugin seguem verdes.
- GUI e standalone avaliados: nenhum dos dois usa o armazenamento seguro (`golive-gui/electron/proton.ts` entrega a sessão direto ao helper; o standalone está pausado e não tem o portão), então o defeito era exclusivo do plugin e não há comportamento a portar.
- E2E na VM Windows com o Discord logado e a sessão Proton real (`luannrhiston2003@gmail.com`, expira em 538h): `protonSessionStorageMode()` = `file` (correto no Windows), `savedSessionUsername()` leu o usuário da sessão real, `checkProtonSession()` devolveu `valid: true` contra a API Proton, e `loginProton` com senha errada alcançou a API e classificou `INVALID_CREDENTIALS` em 3,2s — sessão válida intacta (SHA-256 igual antes/depois) e zero temporários `.protonvpn-session-*` deixados na pasta. O assistente abriu direto na etapa 2 (skip da conta pela sessão salva), a otimização concluiu com servidor real e o botão final "Ativar VPN e reiniciar o Discord" subiu o túnel com o filtro por aplicativo e **reiniciou o Discord** (`app.relaunch`): PIDs do cliente trocaram de `8076@15:47` para `9420@15:54`, o serviço ficou `Running`, o owner foi adotado com `restarting:false` e o log registrou `sessão WireSock própria adotada após inicialização | generation=1` → `sessao aberta | VPN active | ativa true | ownership true`.
- Limite: o caminho alterado desta correção (máquina **sem** armazenamento seguro) não existe no Windows — lá o armazenamento sempre esteve disponível, e foi por isso que o defeito só apareceu em Linux. A reprodução do bloqueio e a prova do modo `memory-only` continuam sendo as do host Linux com Electron real; na VM o que se provou foi que a mudança não regride o caminho compartilhado (`save`/`check`/`login` real, ritual de ativação e relaunch).

### Onboarding do plugin ativa a VPN e reinicia o Discord ao concluir

- Relato: instalar o plugin, configurar e concluir não deixava o Discord roteado — a página final dizia que a ativação era "uma ação separada no painel" e o aviso da otimização dizia que "nenhuma reinicialização do Discord foi solicitada". O pedido é sair do assistente com o túnel de pé e o cliente já reiniciado.
- Duas causas, medidas na VM:
  1. **Concluir nunca ativava.** `complete()` só marcava `onboardingCompleted` e fechava o modal.
  2. **E o clique seguinte podia não fazer nada.** `startInternal` tinha um early-return para túnel já ativo e próprio que devolvia sucesso **sem relançar**. O caso é o normal logo após a otimização: ela derruba o túnel para medir e o restaura sem relaunch (`restorePreviousRoute` → `startInternal(false)`; log da VM: `serviço WireSock ativo com filtro por aplicativo` às 17:38:44, antes do clique). O "Ativar agora" achava o túnel de pé, retornava sucesso e nada mudava no cliente — sem toast, sem linha de erro e sem reinício.
- Correções: `complete()` ativa de verdade (`Native.enable()`, que sobe o túnel e reinicia o Discord) e reporta falha em toast; o early-return relança quando o pedido é explícito (`enable()`) e continua sendo adoção pura no caminho automático (`enableAutomatic`, que não pode reiniciar); os textos do assistente e o aviso da otimização agora descrevem o que acontece; e a página de credenciais é pulada quando a sessão Proton salva já é válida — "Voltar" continua reabrindo a conta para trocar de usuário.
- Evidência: `tsc`/build da VM com exit 0; harness com o `PluginVpnController` real e shim do Electron observando `app.relaunch`/`app.exit` — com o túnel parado o relaunch é pedido nas duas versões, e com o túnel ativo o código anterior devolvia `{success:true,state:"active"}` em silêncio enquanto o atual chama `app.relaunch()`; na VM, o botão final aparece como "Ativar VPN e reiniciar o Discord" e o assistente abriu direto na etapa 2 com a sessão salva.
- Limite: o E2E no Discord real deste build não foi reexercitado — a sessão do Discord na VM foi invalidada durante os testes (o túnel trocou o IP de saída) e passou a pedir senha, que não está disponível na sessão de teste. O relaunch ficou verificado no controller, sob o contrato do Electron; a pendência é repetir o fluxo de instalação em um cliente logado.
- Testes: `tests/test-plugin-onboarding.mjs` prende as duas regras novas (concluir ativa; sessão salva pula a conta); em `golive-gui/tests/plugin-v2-regression.test.ts`, duas asserções que fixavam **nomes de função** do refactor de inspeção (PID do serviço e o fallback CIM→`sc.exe`) viraram testes de comportamento sobre `inspectWireSock` com o SO mockado; e `golive-gui/tests/plugin-update-ui.test.ts` deixou de exigir `Native.enable()` no start do renderer (contrato que a correção do ciclo de autostart já tinha mudado).

### Inspeção periódica do WireSock faz uma consulta em vez de sete

- A inspeção que o watchdog roda a cada 15s custava **~1,6s de thread principal do Discord por ciclo** — medido na VM (`recon4`): sete spawns de `powershell.exe`, seis deles `Get-CimInstance`, com ~220ms só para criar cada processo; a sequência completa deu 1441–1907ms. Numa VM de 2 vCPU, a janela do Discord chegou a não responder por ~1s em 2 de 30 amostras. É o mesmo caminho que decide se o túnel é do plugin, então ele roda também em toda ativação, limpeza e restauração.
- Agora `readWireSockSnapshot` responde tudo numa única sessão do PowerShell (estado, `PathName` e `ProcessId` dos serviços + processos do WireSock) e `inspectWireSock` consome esse snapshot. Custo medido na VM: **285ms contra 1596ms** do caminho antigo — mesma leitura, um spawn em vez de sete. O parser saiu para `goLiveBypass/vpn-snapshot.ts` porque é a parte que decide o veredito e é testável sem Windows.
- O parsing aceita o que o `ConvertTo-Json` do PowerShell 5.1 realmente produz: lista de um item podendo virar objeto, `null` em `PathName`, `Missing` para serviço inexistente e estado transicional (`Start Pending`) que **não** pode virar "parado". Resposta que não cobre exatamente os serviços pedidos continua sendo leitura desconhecida — nunca ausência.
- `tests/test-plugin-windows-snapshot.mjs` cobre essas formas e `tests/test-plugin-windows-inspection.mjs` ganhou a regra de uma consulta por ciclo (contra o código anterior ela falha). `assertPluginServiceSlot` e a limpeza seguem com os helpers baratos (`sc.exe`, ~9ms), que não mudaram.

### Plugin Windows: a ativação automática do boot parou de reiniciar o Discord

- Relato: depois de injetar e ativar, fechar o Discord não o encerrava (só pelo gerenciador de tarefas) e a interface não voltava. É o **mesmo** sintoma já descrito acima ("Discord travava aberto e a interface não voltava"), com outra causa — as correções de `before-quit`/ownership não bastaram porque o processo nem chegava a fechar: ele era **relançado** antes.
- **Cadeia medida na VM, com o log do plugin:** 87 boots, um `stop → start → relaunch` a cada ~31s, por horas. Todo boot chamava `Native.enable()` — inclusive o start do renderer (`index.tsx`), que **não** consultava a suspensão de autostart. `enable()` limpa `automaticBootSuppressed` e chama `startInternal(true)`, que relança o Discord; com o túnel inativo no momento do boot (a saída anterior o derruba), o ciclo se refechava sozinho: cada processo novo lançava outro. Efeitos colaterais observados: processos de Discord acumulados (8–10 vivos), instalação `app-1.0.9257` com `app.asar` de 1 byte (update interrompido pelo ciclo) e o X parecendo "não fechar".
- **Ativação automática virou adotar, não ativar.** Novo `controller.enableAutomatic()`: respeita `automaticBootSuppressed`, nunca relança e só adota um túnel que já esteja ativo e próprio. O processo principal (boot) e o start do renderer usam esse caminho; o relaunch continua sendo da ativação **explícita** do painel (`Native.enable`). Se o túnel não está ativo no boot, a VPN fica inativa e o painel ativa — em vez de reiniciar o Discord em silêncio. Bridge antiga sem `enableAutomatic` simplesmente não ativa sozinha.
- **A falha de ativação parou de derrubar o túnel alheio.** O `catch` do `startInternal` chamava `stopOwnedWireSock` para qualquer WireSock ativo — inclusive o de **outra instância viva** cujo lock tinha acabado de recusar a ativação. Matar essa VPN alimentava o ciclo (o boot seguinte via a rede caída e tentava ativar de novo, com relaunch). Agora só derruba o túnel que a própria tentativa criou (`sameOwnership(this.ownershipToken, this.readOwner())`).
- Verificado na VM com o plugin compilado e injetado: **0 boots em 150s** com o Discord aberto (antes: ~5 no mesmo intervalo), `VPN não foi ativada automaticamente porque o túnel não está ativo; ative pelo painel` no log, Discord abre em 3s e reabre em 3s. `tests/test-plugin-autostart-loop.mjs` prende as três regras (sem relaunch, sem limpar a suspensão, só adota túnel ativo) e a regra do túnel alheio; `tests/test-plugin-lifecycle.mjs` e `tests/test-plugin-onboarding.mjs` deixaram de exigir a chamada antiga no renderer.
- Limite: o fechamento pela janela principal não foi reexercitado neste build com o túnel ativo — as duas tentativas desta sessão (com `WM_CLOSE`) acertaram a janela do **Discord Updater**, não a principal (`Amigos - Discord`), então o processo vivo ali não diz nada sobre o `before-quit`. O roteiro que exercita o caminho completo (bandeja desligada + janela principal) é o da correção anterior deste mesmo changelog, que mediu a saída do Discord em 13s. O "Configurações > Aplicativos não abre" não reproduziu: abriu em ~3s em três passagens, duas com o plugin ativo e o túnel de pé.
- GUI e standalone avaliados sem mudança: a ativação da GUI é conduzida pelo usuário (não há `enable()` no boot) e o standalone segue pausado.

### Limpeza do WireSock no plugin não depende mais do reset do network-lock

- **A limpeza exigia o reset do network-lock para se declarar concluída.** `stopped` era `residual.reliable && !residual.active && networkLockReset`, mas o reset exige elevação (UAC) — verificado na VM sem elevação: `reset-network-lock` sai com código 1 e `Failed to reset network lock. Error code: 0x0000001f / Make sure you are running with administrator privileges`. Numa saída em que o UAC não fosse aceito, a limpeza seria dada como falha **com o túnel já derrubado e a rede restaurada**, virando `recovery_required` e mantendo o lock do plugin. O veredito agora é `residual.reliable && !residual.active` — o mesmo da GUI (`!isWireSockActive() && residual.length === 0`) e o que o README promete. `active` cobre serviço e processos próprios, então nada foi enfraquecido: a config instala o serviço com `-network-lock disabled` (o próprio `test-distribution-parity.cjs` garante isso), logo a sessão do plugin nunca engata esse lock. O reset continua sendo tentado e reportado; quando falha agora é `warn`, não erro.
- `tests/test-plugin-windows-inspection.mjs` ganhou a regressão do veredito. O teste que já mirava essa linha usava regex solta (`const stopped = residual.reliable && !residual.active`) e **passava com o bug** — foi endurecido; contra o código anterior a suíte falha (3 passam, 2 falham) e com a correção fica 5/5.

### Plugin Windows: Discord travava aberto e a interface não voltava

- Relato: depois de injetar e ativar, fechar o Discord não o encerrava (só pelo gerenciador de tarefas) e a interface não voltava mais. Reproduzido na VM: 8 processos vivos por 90s com `comJanela=0`, ou seja, processos sem nenhuma janela — o "não fecha e não abre" do relato.
- **O quit era cancelado e depois abandonado.** O `before-quit` do plugin chama `event.preventDefault()` para restaurar a rede, mas quando a restauração não confirmava ele fazia `quitting = false` e desistia: as janelas já tinham sido destruídas, então o app ficava vivo sem interface, não fechava e ainda segurava o lugar da instância. Agora a saída acontece de qualquer forma (`shutdown(false)` → log → `finally app.exit(0)`), espelhando o `before-quit` da GUI. O que não confirmou fica no log e o boot seguinte adota `owner.lock` + WireSock.
- **O lock da VPN era dado como perdido quando outra instância o assumia.** Cadeia exata, do log do plugin na VM:
  ```
  18:24:07 [info]  abrindo plugin VPN              <- a instância nova do relaunch sobe
  18:24:08 [info]  probe ... stage=adoption        <- ela adota o WireSock e grava o próprio pid
  18:24:14 [info]  WireSock próprio, lock e processo verificados como parados
  18:24:14 [error] fechamento aguardou porque a restauração da VPN não foi confirmada
                   erro=A rede foi restaurada, mas o lock da VPN ficou pendente
  18:24:19 [error] Outra instância do GoLiveBypass já controla a VPN   <- a VPN nunca mais ativava
  ```
  O processo que saía tentava liberar um lock que a instância nova já tinha assumido; `releaseOwnership` devolvia falso, o estado virava `recovery_required` e a VPN ficava inutilizável até limpeza manual. Agora `ownershipTakenOver` distingue "não consegui liberar" (falha real, segue reportando) de "o lock passou para outra instância" (nada a liberar — quem manda no túnel agora é ela). Vale nos três caminhos de parada: rede ativa, rede já inativa e o caminho Linux.
- `tests/test-plugin-lifecycle.mjs` ganhou as duas regressões. Contra o código anterior a suíte falha (4 passam, 2 falham); com as correções, 6/6. A asserção de `shutdown` que exigia o literal `shutdown(false)` estava obsoleta desde que o argumento virou `process.platform === "linux"` — falhava sem que o comportamento tivesse mudado.
- Limite: o X do Discord com `minimizeToTray` apenas esconde a janela e o `before-quit` não roda nesse caso (comportamento do próprio Discord, não do plugin). Para o caminho de quit ser exercido, o teste desliga a bandeja. E o log registra `Discord HTTPS inacessivel pela rota` de forma repetida no watchdog — é diagnóstico log-only, fora do escopo desta correção.

### Seletor de alvo do instalador Linux não oferecia escolha

- Relato: quem tem Equibop, Vesktop e Legcord não recebia a opção de escolher em qual instalar o plugin. Eram quatro defeitos somados, e o primeiro sozinho já bastava:
  1. **A escolha vinha depois da decisão de pular.** `do_install` perguntava apenas "este checkout já está injetado em algum lugar?" — e com um único cliente já apontando para ele (o caso de quem tinha o Equibop injetado a partir de `~/Equicord`) pulava a injeção inteira, onde o seletor morava. O `inject_mod` foi dividido em `selecionar_alvos_inject` + `injetar_alvos`, e o `do_install` agora escolhe **antes**: só pula quando todos os alvos escolhidos já estão prontos (`alvos_ja_injetados`). É o espelho do `$oficialPendente`/`Select-InjectionTargets` do instalador PowerShell, que já fazia certo.
  2. **O seletor devolvia o rótulo da tela, não o alvo.** `escolher_alvos_inject` guardava os rótulos em `$@` e os imprimia como resultado: quem escolhia recebia `P|Equibop (flatpak)` em vez do caminho, e a injeção morria em "Cliente paralelo desconhecido". Agora a lista de rótulos (tela) e a de alvos (resultado) são separadas, com `alvos_por_indice` fazendo o mapeamento.
  3. **Nenhum cliente paralelo de flatpak era encontrado.** O glob era `files/*/resources`, e Vesktop/Equibop/Legcord põem o app em `files/bin/<cliente>/resources`. O segundo nível passou a ser listado.
  4. **Vesktop caía como Discord oficial.** `is_parallel_install` casava só o fim do caminho, então `~/.local/share/vesktop/resources` (termina em `/resources`) passava por Discord puro e ia para o `pnpm inject`, que só sabe dizer "Invalid Discord install". O casamento agora é por componente, o que cobre tanto a raiz quanto o deploy de flatpak.
- Junto disso: `/usr/lib/equibop` e `/usr/lib64/equibop` apareciam como duas instalações (lib64 é symlink de lib); `discord_resources` agora deduplica por caminho canônico. Os rótulos ganharam o local curto (`Equibop (flatpak)`, `Equibop (/usr/lib/equibop)`) para distinguir o mesmo cliente em dois lugares, e dizem quando o checkout atual não atende o alvo (`Legcord -- Legcord nao usa build do mod`, `Vesktop -- precisa de um checkout Vencord`) em vez de oferecer uma escolha que só pode falhar.
- O rodapé da TUI prometia `[Enter] confirmar`, mas Enter sem nada marcado não fazia nada e não dizia nada. Agora avisa que é preciso marcar um alvo.
- A caixa da TUI era fixa em 62 colunas e cortava justamente o aviso nas entradas de caminho longo; a largura agora acompanha o terminal (piso de 62, teto de 96) e o rótulo é truncado no limite da caixa.
- `tests/test-inject-selector.sh` cobre o seletor dirigindo a TUI de verdade (troca só o leitor de tecla): alvo devolvido, multi-seleção, cancelamento, rótulos e a ordem escolha→decisão no `do_install`. A condição de entrada do ramo interativo passou a usar `tui_is_interactive` em vez de repetir `[ ! -t 0 ]` — a duplicata deixava o caminho inalcançável por qualquer coisa que não fosse um terminal de verdade, inclusive os testes.

### Modo temporário do instalador Windows voltava a ser permanente

- Escolhendo **Temporário** no instalador PowerShell, a injeção não era desfeita ao fechar o Discord: o instalador avisava "O Discord ja estava injetado antes de eu rodar, entao nao vou desfazer isso" e o mod continuava ativo. `$weInjected` era lido no fim de `Invoke-Install` e **nunca atribuído** — a atribuição (`$weInjected = -not (Test-InjectedFromCheckout $root)`) sumiu quando o bloco de multi-seleção de alvos entrou no lugar dela. Nulo é falso em PowerShell, então o ramo do aviso era sempre o escolhido e `Wait-DiscordExit` nunca rodava. A gravação foi restaurada com a semântica atual (`$oficialPendente -or $paralelos.Count -gt 0`): só quem injetou é que espera para desfazer. Uma varredura do arquivo confirma que era a única variável lida e nunca atribuída.
- No instalador Linux a variável equivalente estava **invertida** (`permanent=1` quando a escolha era temporária). O comportamento sempre esteve certo por dupla negação, mas era a mesma armadilha do defeito acima; a leitura agora é positiva (`permanente`) e o caso temporário continua chamando `wait_discord_exit`.
- `tests/test-installer-persistence.sh` cobre o caminho: exercita `do_install` de verdade com os efeitos colaterais em stubs (temporário desfaz, permanente não) e confere no `.ps1` que `$weInjected` é gravado antes de lido — o CI Linux não tem `pwsh`. Contra o código anterior o teste falha nos dois pontos do Windows; contra o corrigido, passa.

### Seletor de saída removido do instalador do plugin

- Os dois instaladores (`installer/golivebypass-installer.sh` e `installer/GoLiveBypass-Installer.ps1`) param de perguntar "como o bypass vai sair para fora do Brasil". A saída agora é a conta Proton, configurada dentro do plugin na primeira ativação: nenhum arquivo de `goLiveBypass/` lê a chave `proxy` do `settings.json`, e a pergunta só existia para o transporte SOCKS/PAC legado.
- Saiu junto o que só servia a essa escolha: `select_proxy`/`Select-Proxy`, o Tor embutido dos instaladores (`ensure_tor`/`ensure_tor_bundle`/`tor_ready`/`Install-Tor`/`Set-RunKey` e as constantes do bundle), `hide_proxy_secret`/`Hide-ProxySecret`, `tui_input`/`Tui-Input` (sem outro chamador) e os filtros de relatório automático para as mensagens do seletor. A constante `TOR_SERVICE` do instalador Linux ficou: é o que a limpeza usa.
- `set_plugin_settings`/`Set-PluginSettings` não escrevem mais `proxy`. Uma chave legada de instalação anterior — inclusive a que guardava a porta do Tor — é preservada em vez de reescrita vazia pelo instalador; `enabled` e `excludedCountries` continuam sendo gravados.
- O Tor que sobra nos instaladores é limpeza: `remove_tor`/`Remove-Tor` continuam removendo o serviço do usuário e a Run key/`GoLiveBypassTor.vbs` registrados pelas versões anteriores. O binário permanece (a GUI usa o mesmo). O standalone, pausado, mantém o Tor dele sem alteração.
- `tests/test-run-key.ps1` passa a exercitar só o standalone: o instalador não tem mais `Set-RunKey`.

### Instalador do plugin liberado com aviso de beta

- O instalador Linux (`installer/golivebypass-installer.sh`) saía com código 1 antes de qualquer coisa: "Plugin e standalone CLI estao temporariamente fora do ar". A linha beta do plugin já é instalável, então o bloqueio saiu e virou aviso; o **standalone continua pausado**, com o bloqueio próprio em `standalone/golivebypass-standalone.sh` e `GoLiveBypass-Standalone.ps1`, que este instalador não toca.
- Os dois instaladores passam a dizer, no cabeçalho, que a linha é beta, que o sistema ainda não é estável e que ele chega lá com relatos: cada bug vira uma issue e o relatório automático (ou o link das issues) encurta o caminho. No Linux o aviso sai em stderr, para não sujar o contrato de saída de `--check-update`/`--update`.
- A fonte do plugin na instalação passou a ser o **zip da release** (`goLiveBypass-vencord.zip`, o mesmo artefato do updater do plugin), com **SHA-256 publicado** conferido antes de extrair. As fontes uma a uma da branch `main` ficaram como reserva: `main` pode estar atrás da tag da linha beta — foi o caso da `vpn-linux.ts`, que só existia no zip — e a lista fixa de arquivos pedia um arquivo que o `main` não tinha. `--plugin-source` e um checkout do repositório ao lado do script continuam preferidos, para quem testa uma mudança antes de publicar.
- A lista de fontes do instalador Linux (`PLUGIN_FILES`) tinha 4 arquivos: sem `vpn-controller.ts`, `vpn-proton.ts`, `vpn-types.ts`, `vpn-linux.ts` e `update-*.ts`, o `pnpm build` do checkout nem começava — `native.ts` importa todos eles. A lista agora é a completa, e um teste compara com o que `requiredFilesForPlatform` exige em `native.ts`, para não divergir de novo.
- Windows: o helper Proton continua sendo baixado da beta mais recente com validação de SHA-256 contra o manifesto publicado (garantia do #260), inclusive quando o plugin vem do zip.

### Validação da árvore do plugin no Linux

- O plugin recusava a própria árvore em Linux: `requiredFilesForPlatform` exigia `bin/linux-x64/proton-confgen` e `bin/linux-x64/netns-launcher`, arquivos que o zip do release não carrega justamente porque vão comprimidos no `vpn-proton.ts` e são materializados em runtime. A árvore instalada e o update preparado nunca passavam da validação, e o updater do plugin falhava no Linux com "archive do plugin não contém bin/linux-x64/proton-confgen". A exigência desses dois arquivos saiu (o helper do Windows, que não tem equivalente embutido, continua exigido); `validatePluginSourceTree` segue rejeitando fonte ausente, manifest inválido e entrada especial.

### Fila de issues de produção (2026-09-10)

- Linux: o `stripAnsiCodes` da GUI confundia o `[` de um texto comum com o início de uma sequência ANSI. Ele removia `[*]`, `[OK]` e `[X]` das mensagens do script, então o erro mostrado ao usuário chegava truncado (`K] Tunel WireGuard encerrado.`, `] Discord nao iniciou...`) — a impressão digital visível no relato da #263. Agora só remove sequências realmente introduzidas por `ESC`, `U+009B` ou o `U+FFFD` corrompido, preservando os prefixos do script.
- Linux: a mensagem de falha da ativação mostrava as linhas informativas do teardown (`[*] Removendo namespace de rede`, `[OK] Tunel WireGuard encerrado`) no lugar da causa. Elas passam a ser filtradas antes do corte das últimas linhas.
- Linux: a GUI iniciava um alvo de `$FOUND` que não tem executável (a pasta de bootstrap de `~/.config/discord/app-*/resources`), sem considerar o `flatpak_id` que o próprio scanner já havia detectado. Em Bazzite, onde o Discord é Flatpak, a abertura não tinha comando, a espera esgotava e a ativação terminava em "Discord nao iniciou dentro do namespace WireGuard" com o namespace já removido (#263). A escolha do alvo agora é explícita: preserva o cliente que já estava rodando; se nenhum estava, escolhe o primeiro com executável nativo, wrapper paralelo ou Flatpak executável; e mantém a primeira linha como fallback. O `setup_wireguard_netns` deixa de ser repetido para cada Discord detectado.
- Linux: o watchdog de saúde e o de estatísticas do WireGuard continuavam rodando durante o `--uninstall`; o script mata o Discord como parte da desativação e o monitor registrava "Discord não está dentro do namespace WireGuard" como se fosse uma falha real (#258). Eles agora são parados antes do script de desinstalação.
- Proton: quando o helper falhava ao gerar a rota ótima, a GUI registrava apenas `codigo_saida=1 resposta_json=true` — o motivo já existia e era descartado, então o relato chegava sem causa (#261). O log passa a incluir código estruturado, validade da medição e a mensagem do helper, normalizada e limitada.
- Instalador do plugin: o helper Proton só era procurado em `$PluginSource\bin\win32-x64\proton-confgen.exe`. Um pacote de release extraído o coloca em `goLiveBypass\bin\win32-x64\` e um checkout o produz em `tools\proton-confgen\build\`; nenhum dos dois era reconhecido, e o erro resultante (#260) só dizia para usar um pacote de release. O instalador agora resolve esses layouts (além do helper baixado avulso ao lado do próprio script), valida o SHA-256 quando há manifesto ou `.sha256` disponível e cai no download autenticado da release quando não há. A busca não varre `Downloads`: copiar um binário arbitrário de lá para dentro do userplugin seria pior do que falhar com o hash publicado.
- Instalador do plugin: o download da beta passa a preferir `proton-confgen-manifest.json` para obter o nome canônico e o hash do helper, mantendo o padrão de nome e o `.sha256` como fallback; o cabeçalho `Accept` de API não é mais enviado no download direto do asset.
- Release: o job `release-assets` compilava o helper sem `-buildid=`, divergindo do `build-proton.mjs` que gera o manifesto. Na `v2.0.6-beta-7` isso produziu dois binários diferentes para a mesma versão: o helper dentro de `goLiveBypass-vencord.zip` (`ced12d2d…`) e o asset declarado no manifesto (`84c88bbb…`). As flags foram alinhadas; a paridade byte a byte do próximo release ainda precisa ser conferida no artefato publicado.

Investigação, evidência e limites por issue: [triagem das issues de produção](docs/testing/2026-09-10-production-issue-triage.md).

### Ciclo de desativação no Linux não deixava resíduo silencioso

- O `teardown_wireguard_netns` do standalone mascarava falha de elevação com `|| true` e anunciava "Tunel WireGuard encerrado" mesmo quando o `ip netns del` não tinha privilégio para executar; o namespace `discord-vpn` (com o túnel WireGuard vivo e tráfego real do Discord) sobrevivia ao `--uninstall` sem nenhum aviso. Agora o script avisa explicitamente quando não consegue remover o namespace e só declara sucesso quando ele realmente saiu; o retorno continua neutro para não abortar a restauração das injeções do Discord.
- A amostragem do failover automático Proton na GUI Linux podia registrar `Cannot read properties of null (reading 'observe')` quando a desativação zerava o rastreador de saúde enquanto a amostra esperava `linuxStatus`/`linuxWgStats`. A coleta agora captura a referência localmente e o teste de geração impede que uma amostra velha dispare failover após a parada do monitor.

### Recuperação manual após falha de otimização Proton

- Se a otimização falhar, for cancelada ou lançar uma exceção sem deixar nenhuma candidata manual selecionável, o fechamento do diálogo inicia uma nova varredura somente de ping em segundo plano. A operação reutiliza a triagem regional do helper, não gera certificado, chave, túnel nem perfil, e só libera no dropdown as rotas que responderem com ping válido.
- Quando a otimização já deixou uma candidata selecionável, a GUI não repete a sondagem de ping; a descoberta normal de metadados continua podendo abastecer outras alternativas sem inventar latência.
- Remove a seção de fallback, recomendação, contador e retry do diálogo de otimização, restaurando a janela enxuta com progresso, lista e ações originais. A seleção manual permanece exclusivamente no dropdown principal e revalida a rota antes de aplicar.

### Sessão Proton rejeitada por catálogo de servidores grande

- A verificação de sessão do helper Proton (`-check-session`) limitava a leitura da resposta de `/vpn/v1/logicals` a 256 KB; o catálogo de servidores da API cresceu além disso e toda verificação passou a rejeitar uma sessão válida como "expirada ou não encontrada". O login em si funcionava, mas a GUI voltava ao login e novas tentativas recebiam falha embrulhada como erro de autenticação.
- O helper agora decodifica o envelope em streaming e para no campo `Code`, sem baixar o catálogo inteiro nem tratar catálogo grande como erro de protocolo. Corpo vazio, rejeição 401/403, indisponibilidade temporária e JSON truncado preservam a classificação anterior. Vale para GUI, standalone e plugin, que usam builds do mesmo helper.
- A GUI passa a honrar os códigos estruturados do JSON do helper (`INVALID_CREDENTIALS`, `NETWORK_ERROR`, `TWO_FACTOR_REQUIRED`, `TWO_FACTOR_INVALID`) e o texto genérico `authentication failed` não é mais classificado como senha incorreta; sem código estruturado, o erro cai em mensagem genérica acionável em vez de culpar a credencial.

### Correção do login Proton no helper

- Remove o registro duplicado da flag `-progress-json`, que fazia o `proton-confgen` abortar com `flag redefined` antes de autenticar ou verificar a sessão.
- O login e os modos `-check-session`/`-check-plan` voltam a iniciar normalmente; a correção vale para o helper usado pela GUI e pelos demais empacotamentos.

### Filtro de rotas Proton sem ping

- O seletor persistente e o dropdown principal mostram somente rotas com ping válido; servidores sem medição deixam de ocupar espaço com `—`.

### Fallback manual de rotas Proton na GUI

- Mantém a seleção automática e, quando a medição é cancelada ou falha, carrega progressivamente em segundo plano o catálogo completo de rotas elegíveis da conta, respeitando país, plano, status online e exclusão da rota atual.
- Exibe país, cidade, tier e carga no dropdown principal; somente rotas com ping medido aparecem como opções manuais, enquanto a seleção preserva as validações de ping, peer WireGuard e preflight antes de aplicar.
- A seleção manual preserva preflight, geração de perfil, promoção atômica e rollback. O catálogo não gera certificado, chave, túnel ou perfil temporário.
- A troca manual continua isolada por aplicativo no WireGuard; ela não altera o standalone, o plugin nem promete uma prova geográfica de saída.

### Atualizações do plugin Vencord/Equicord

- Mantém o canal estável padrão, com beta opt-in e atualização automática
  controlada pelo usuário.
- Reativa o instalador PowerShell do plugin no canal beta: ele deixa claro que a
  instalação é experimental, distribui todas as fontes WireGuard e valida o
  `proton-confgen.exe` x64 por SHA-256 antes de copiar o helper.
- Usa validação SHA-256, origem e compatibilidade antes de preparar a troca;
  a aplicação exige reload manual e permanece separada da GUI e do standalone.

### Regressão do updater portable e caminhos Windows

- Assets auxiliares Proton deixam o prefixo `GoLiveBypass-`: versões antigas que selecionam o primeiro `GoLiveBypass-*.exe` não podem confundir o confgen com a GUI nas próximas releases. O manifesto continua informando o nome exato do helper.
- O updater Windows valida nome, origem/tag, tamanho, SHA-256 e estrutura PE GUI/NSIS antes de preparar, restaurar ou aplicar um update. Pendências antigas sem identidade completa são descartadas em vez de executadas.
- Preserva o `.old` até a nova GUI iniciar e restaura a ordenação numérica de `beta-10` acima de `beta-9`.
- Scripts de ativação WireSock preservam caminhos Unicode no Windows PowerShell 5.1 usando BOM; a captura não perde letras `s` e falhas SCM preservam seus códigos sem serem mascaradas pela tentativa direta incompatível.
- A confirmação do modo direto não espera o processo persistente encerrar; preserva o handle para obter códigos de saída reais e limita o fallback a incompatibilidade explícita de `run`, não de outra opção/comando.
- Estas mudanças de execução são específicas da GUI Windows. Linux continua com electron-updater; o plugin não recebe automaticamente o updater portable nem os scripts de ativação da GUI. Nomes novos de assets são resolvidos pelo manifesto nas duas plataformas.

## [2.0.6-beta-7] - 2026-09-10

### Seleção manual e recuperação de rotas Proton na GUI

- O dropdown principal passa a oferecer rotas medidas da conta Proton: o catálogo completo é carregado em segundo plano, sem gerar certificado, chave, perfil ou túnel, e só entram opções com ping válido.
- Quando a otimização falha, é cancelada ou termina sem candidata selecionável, uma nova varredura somente de ping abastece o dropdown; o diálogo de otimização volta ao layout enxuto, sem fallback, recomendação, contador ou retry próprios.
- A sessão Proton grande volta a ser aceita: o helper decodifica `/vpn/v1/logicals` em streaming e para no campo `Code`, em vez de tratar catálogo acima de 256 KB como sessão expirada. A GUI passa a honrar os códigos estruturados do helper.

### Backend Linux do plugin Vencord/Equicord

- O plugin ganha transporte WireGuard autônomo no Linux x64 com namespace de rede por instância e relançamento pelo helper C `netns-launcher`; o manifesto passa a declarar `win32` e `linux` e o pacote carrega os dois helpers.
- No Linux a sessão Proton fica no armazenamento seguro do Electron, nunca em JSON plaintext; o helper recebe uma cópia temporária `0600`. A ativação do namespace ainda depende do `pkexec` e não foi concluída em produto real.

### Desativação Linux e sincronização do helper

- O standalone deixa de mascarar falha de elevação na remoção do namespace `discord-vpn` e avisa quando o namespace sobrevive.
- A amostragem de failover Proton da GUI Linux não dispara mais `Cannot read properties of null` ao ser coletada durante a desativação.

## [2.0.6-beta-6] - 2026-09-09

### Correção do updater portable e ativação Windows

- Impede que o updater confunda a GUI com o `proton-confgen` de aproximadamente 14 MB; a identidade do executável agora é validada por nome, origem, tamanho, SHA-256 e estrutura PE/NSIS antes do download e da aplicação.
- Preserva a versão anterior até a nova GUI iniciar e corrige a ordenação numérica das betas, incluindo a transição de `beta-9` para `beta-10`.
- Corrige a ativação WireSock no Windows em caminhos Unicode e evita fallback indevido para o serviço global quando o modo oficial por aplicativo falha por outro motivo.
- Adiciona regressões de updater, empacotamento, WireSock e contratos Windows ao workflow antes da publicação.


### Correção da ativação Linux e diagnóstico de elevação

- Corrige o caso da issue #258 em que o Discord era encerrado antes de o script conseguir obter ou validar a senha do `sudo`; a autorização e o executor do usuário agora são validados antes de qualquer encerramento ou limpeza legada.
- Registra no diagnóstico da GUI, sem senha, tamanho de segredo, token ou stderr bruto, se o provedor gráfico foi solicitado, recebeu entrada, foi validado pelo `sudo` ou falhou; `pkexec` é identificado como delegação ao polkit, sem afirmar que uma janela foi exibida.
- Mantém `--status`, preflight, watchdogs e probes não interativos; prompts gráficos têm fallback seguro entre provedores e o cancelamento/recusa não dispara pedidos repetidos.
- Em falhas após o fechamento, o namespace parcial é removido quando possível e o Discord é reaberto fora do bypass somente após confirmar que não há namespace ativo.

### Correções de ativação Windows e runtime Proton

- O helper Proton agora é validado por SHA-256, copiado atomicamente para a pasta de dados e reparado automaticamente a partir de assets autenticados da mesma release quando a extração da GUI estiver incompleta.
- A ativação WireSock no Windows usa primeiro o modo oficial por aplicativo (`run`), preservando a correção que removeu a dependência do serviço global. O serviço só é considerado para incompatibilidade explícita do comando `run`; `DIRECT_EXITED`, UAC, driver, perfil e timeout não ativam fallback cego.
- A rotina elevada devolve um resultado próprio em arquivo temporário, captura stdout/stderr do processo direto e confirma o PID pertencente à operação; mensagens CLIXML ou um serviço residual não são mais confundidos com uma rota válida.
- Falhas comuns do Windows passaram a orientar o usuário sobre permissão, reinicialização, timeout do serviço ou perfil WireGuard, enquanto o rollback da rota continua obrigatório.
- Logs de ativação, preflight e Proton agora têm `operation_id`/`attempt_id`, fase, duração, PID, códigos do SCM, fingerprint do perfil e fontes de diagnóstico; saídas são limitadas e segredos são redigidos.

### Atualizações do plugin Vencord/Equicord

- O plugin agora documenta o canal estável padrão, o beta opt-in e a atualização automática
  com validação SHA-256; a troca preparada exige reload manual e permanece separada da GUI e
  do standalone.
- O plugin agora inclui um assistente sequencial dentro do Discord para validar a sessão
  Proton e preparar a rota WireGuard, com estados reais de progresso, cancelamento e
  conclusão sem ativação ou reinício automático.
- O status do updater passou a aparecer em um cartão contextual dentro do Discord, com
  estados de download/preparação e reload manual, sem roubar foco nem reiniciar o cliente.

### Restauração do bypass no autostart do Windows

- A GUI agora persiste se o bypass estava ativo. No boot oculto iniciado pelo Windows,
  a rota Proton é otimizada antes de ativar WireSock e iniciar o Discord; se a medição
  falhar, a última rota salva ou a seleção rápida existente é usada como fallback.
- Desativação explícita e “Restaurar internet” desligam a preferência persistida; o
  encerramento normal apenas desmonta o túnel e preserva a intenção para o próximo login.
- A operação roda no processo principal, mantém o isolamento por aplicativo e evita uma
  segunda otimização quando a janela é aberta durante o boot. Standalone e plugin legado
  não participam desse fluxo.

## [2.0.6-beta-5] - 2026-09-08

### Correções de ativação Windows e diagnóstico

- Reforça a ativação WireSock por aplicativo: a GUI confirma o processo direto que recebeu
  o perfil e não transforma uma saída prematura em sucesso nem em fallback para serviço.
- Registra uma trilha detalhada por operação e tentativa, incluindo fase, duração, PID,
  códigos do SCM, fingerprint do perfil e saída limitada dos processos, com redação de
  segredos para facilitar a investigação de novas issues.
- Mantém o reparo autenticado do helper Proton e os assets de runtime da mesma release,
  permitindo recuperar instalações incompletas sem aceitar executáveis não verificados.

## [2.0.6-beta-4] - 2026-09-08

- Corrige o caso da issue #256 no Windows em que o serviço WireSock aparecia como ativo, mas o filtro não capturava o Discord e a rota continuava brasileira. A GUI agora prioriza o modo oficial por aplicativo (`wiresock-client run`), confirma o processo que leu o perfil e mantém o serviço global apenas como fallback.

## [2.0.6-beta-3] - 2026-09-08

- Corrige definitivamente a ativação Windows que terminava em `WIRESOCK_SERVICE`: a GUI preserva um serviço já confirmado e usa o modo `run` oficial por aplicativo quando o serviço global não pode ser reconfigurado.
- Scripts temporários elevados agora usam explicitamente `ExecutionPolicy Bypass`; políticas locais que bloqueavam o `.ps1` antes da primeira linha não impedem mais a ativação. O erro real também é transportado fora do stderr CLIXML, evitando classificação por nomes como `activate-service.ps1` e removendo a orientação incorreta de reinstalar o GoLiveBypass.

## [2.0.6-beta-2] - 2026-09-08

- Beta de correção para usuários Windows com erro de componente Proton ausente ou falha genérica ao iniciar o WireSock, incluindo o caso `spawnSync ENAMETOOLONG` que impedia o Windows de executar a rotina de serviço.
- Inclui manifesto, hashes e assets de reparo dos helpers Proton para Windows/Linux; a release é exclusiva do canal beta e não substitui a estável `v2.0.5`.

## [2.0.6-beta-1] - 2026-09-08

- Beta de produção com o assistente Proton e o cartão de atualização do plugin dentro do Discord.
- A GUI mantém a restauração do bypass no autostart do Windows e o updater portable aguarda o
  encerramento do executável antigo antes da troca.
- A detecção Linux cobre Discord, Vesktop, Equibop e Legcord em instalações nativas e Flatpak,
  deduplicando o mesmo `app.asar` e associando o processo ao caminho exato instalado.

## [2.0.6-beta.2] - 2026-09-07

### Correção do pipeline beta

- A publicação dos assets Windows/Linux ocorre primeiro em draft; a release só é marcada como prerelease depois que os dois jobs terminam.

### Failover automático de rotas Proton Free

- A GUI Windows/Linux mantém um pool local de até duas reservas ping-validadas além da rota ativa. A preparação ocorre depois da abertura do Discord e não cria túneis concorrentes.
- Após falha sustentada do peer WireGuard, a GUI troca a rota sem fechar o processo do Discord: Linux reaplica o peer com `wg setconf` e Windows reinicia somente o serviço WireSock. Cada candidata precisa confirmar handshake antes de ser promovida.
- O recurso fica ativo por padrão e pode ser desligado em Preferências. É exclusivo do Proton Free; há uma única renovação do pool por sessão. Se todas as candidatas falharem, o Discord permanece aberto e a GUI exibe um aviso discreto.
- Perfis Proton gerenciados passaram a usar `PersistentKeepalive = 10` para fornecer um sinal de liveness compatível com a janela de 10–15 segundos. Probes HTTP, IP e geolocalização continuam somente diagnósticos.

### Migração da VPN para o plugin

- O plugin Vencord/Equicord ganhou um controlador WireGuard/WireSock autônomo para Windows x64, com ProtonVPN e `.conf` personalizado, lock de ownership, reinício completo do Discord e restauração verificável da rede.
- O filtro `AllowedApps` fica restrito ao `Discord.exe`, ao `Update.exe` da instalação atual e, quando disponível, ao helper temporário de diagnóstico. Probes de IP, DNS, HTTPS e rota são log-only.
- Sessão Proton, perfil, lock e logs ficam no namespace privado `GoLiveBypass/plugin-vpn`. Uma única migração compatível importa apenas `wireguard.conf` e `proton-session.json` da GUI; settings e estado legado não são compartilhados.
- O `proton-confgen.exe` x64 passa a ser incluído no zip do plugin pelo workflow de release. O standalone, o `app.asar` e a cópia gerada `golive-gui/electron/bypass.ts` não foram alterados por esta migração.

### Inicialização do túnel WireGuard

- Windows e Linux aguardam dois segundos para o túnel se acomodar antes de abrir o Discord, evitando que o updater seja iniciado durante a conexão inicial. A espera é local e limitada; probes de IP, HTTP e handshake continuam apenas diagnósticos.

### Atualização automática do Windows

- O updater portable baixa o executável, confere o SHA-256 e agenda a troca em um helper externo. A substituição agora ocorre somente depois que o processo antigo encerra, evitando `EBUSY` ao renomear o próprio `.exe`; falhas mantêm a versão atual aberta e ficam registradas no log.

### Pulso de atualização

- A API Go recebe o webhook de `release.published` do GitHub, valida o HMAC e distribui um evento SSE para as GUIs conectadas. O cliente reconecta com backoff, faz duas tentativas após o pulso e mantém a consulta direta ao GitHub como fonte de verdade.
- A checagem de segurança passou para uma vez por hora. No Windows, o executável validado por SHA-256 fica pendente até o usuário escolher **Reiniciar para atualizar**; a preferência de updates pode desligar o SSE e as consultas automáticas sem interromper o app.

### Detecção do plano Proton

- A GUI consulta o endpoint autenticado de configurações da Proton (`/vpn/v2`) usando somente a sessão salva e classifica `VPN.MaxTier` como Free, Premium ou desconhecido. A consulta não tenta conectar a um servidor pago, não cria túnel e não interrompe uma rota ativa.
- O plano fica em cache por 15 minutos por conta, com coalescência de chamadas simultâneas e atualização manual. Free e respostas desconhecidas mantêm a seleção segura em tier 0; somente Premium confirmado permite tiers pagos. A sessão, o token, o IP e o endpoint não são exibidos.
- O indicador do painel informa Free, o título do plano Premium ou “não confirmado”. Falhas de sessão/rede não viram falso Free e não impedem o login; o helper oferece `-check-plan -json` sem pedir senha. Standalone e plugin legado não usam essa integração.

### Seleção inicial Proton por velocidade

- O primeiro login e a abertura sem medição compatível passam a medir download e upload em até seis finalistas saudáveis. A triagem mede o ping de todas as rotas da amostra regional, ordena as doze menores latências, valida o túnel e o endpoint HTTPS das doze e começa a medição pelos seis primeiros saudáveis; uma falha de transferência avança para a próxima rota já aprovada. O ranking final escolhe a maior média harmônica de download/upload, usando ping apenas como desempate. A busca continua sendo uma amostra regional, não uma varredura de todos os servidores.
- O painel Proton mostra skeleton, progresso por tentativa, servidores testados/restantes e Mbps medidos, com cancelamento e opções de tentar novamente ou continuar sem uma nova medição. Os resultados permanecem visíveis após reabrir o aplicativo.
- Quando a otimização automática é iniciada na abertura do programa, o diálogo de progresso também fica visível durante toda a triagem e medição; ao terminar, ele é fechado sem deslocar o foco do usuário.
- Em contas Premium no modo automático, rotas da América do Sul recebem preferência quando o ping medido fica até 12 ms acima de uma rota distante; uma diferença maior continua favorecendo o menor ping. A versão do critério foi incrementada para medir novamente perfis anteriores.
- O loop real com uma sessão Premium percorreu três ciclos sul-americanos e nove ciclos globais (370 rotas regionais pingadas por ciclo no escopo global): preflight de 12 rotas e seis medições válidas foram preservados, e o melhor resultado ficou em 94 ms de RTT aquecido com `SV#36` e 54,4 Mbps de download. Depois desse ganho, cinco ciclos consecutivos não reduziram o RTT; a rodada foi encerrada sem alterar a qualidade mínima.
- A lista de medição e o cartão da rota selecionada exibem os servidores no formato compacto `PAÍS#servidor` (por exemplo, `US#189`), mantendo o nome original internamente para seleção e cache.
- Cada rota visível ganhou uma bandeira SVG correspondente ao país, com fallback compacto para novos códigos que a Proton venha a disponibilizar.
- O diálogo de otimização acompanha a paleta da aplicação nos temas claro e escuro, usando superfícies, bordas e estados semânticos existentes no lugar do destaque roxo.
- Medições são reutilizadas quando conta, filtros, versão do critério e perfil salvo correspondem em fluxos que pedem reaproveitamento. A versão do critério foi incrementada para exigir o novo preflight completo de doze rotas; resultados anteriores são medidos novamente uma vez. Não há expiração diária. A abertura/login repetem a otimização quando o bypass está inativo; se ele já estiver ativo, a medição é adiada para não interromper uma chamada. A otimização manual mede novamente.
- Geração temporária e cancelamento aguardando o encerramento do helper preservam o perfil anterior em falhas. O login permanece válido se a medição falhar. A medição continua isolada por WireGuard/netstack, sem alterar a rota do host; diagnósticos de IP/HTTP do Discord continuam somente nos logs.
- Mantidos até 4 MiB de download e 1 MiB de upload por candidato, 12 segundos por candidato, verificação rápida de até 6 segundos por rota (handshake e HTTPS zero-byte, até quatro túneis em paralelo, com retentativa serial das falhas transitórias), 180 segundos para a triagem e os testes e limite externo de 210 segundos. A velocidade começa pelos seis menores pings aprovados e usa as demais rotas já aprovadas como reserva até completar seis medições válidas. O resultado descreve o caminho até o endpoint de medição naquele momento, sem garantir a qualidade de cada transmissão.
- Windows/Linux compartilham a seleção e a interface. O helper CLI oferece `-progress-json` em stderr e `-speed-test-trace` para acompanhar no terminal, sem mudar seu JSON final. Standalones e plugin legado não usam esse seletor Proton; não receberam uma tela nem mudanças de recuperação de rede.

### Correções investigadas na fila de issues

### Loop de estabilidade Linux

- **Bazzite/Flatpak:** a abertura do Discord oficial agora entra diretamente no namespace
  WireGuard com `setsid`, preservando o barramento da sessão Wayland e o portal do usuário;
  o launcher não passa mais por uma unidade `systemd` do sistema, que podia encerrar o
  `bwrap` antes de o cliente aparecer. A confirmação consulta `flatpak ps` e usa o PID do
  sandbox para o status, com espera de até 20 segundos para cold starts. Se a abertura falhar,
  o processo é fechado antes da remoção do namespace para não deixar um cliente órfão. A GUI
  também remove sequências ANSI corrompidas (como `�[36m`) das mensagens de erro. A triagem
  do detector foi validada em CachyOS com Flatpak simulado; a aceitação em uma sessão Bazzite
  real ainda depende do log do usuário, especialmente se o `bwrap` estiver sendo bloqueado por
  política de namespaces do sistema.
- Adicionada a matriz descartável `tests/test-linux-matrix.sh` para Ubuntu 24.04/22.04, Debian 13/12, Fedora 43/42 e Arch atual, com caso histórico fixado em 2025-09-01. O runner valida o preflight JSON, detecta binários presentes mas inutilizáveis, audita bibliotecas antigas/AppImage e executa a prova de namespace sem alterar a rede do host.
- O preflight agora sugere o comando correto por família: `apt-get update`/instalação mínima, `dnf makecache --refresh`, `zypper --non-interactive refresh` ou `pacman -S --needed`. A GUI continua instalando apenas dependências ausentes; não há upgrade global nem `pacman -Sy` parcial. DNF e Zypper atualizam somente os metadados antes da instalação.
- Adicionado `tests/test-linux-vm.sh` para VMs libvirt preparadas, com preflight/reparo por SSH, conferência da rota default do host e hook opt-in para uma sessão Premium sem registrar credenciais. Distrobox fica como reprodução auxiliar, não como prova de isolamento.
- O workflow `.github/workflows/linux-stability.yml` executa a matriz rápida e a auditoria do AppImage sem publicar artefatos. O procedimento, a execução contínua até sinal explícito e as limitações estão em [loop de estabilidade Linux](docs/testing/linux-stability-loop.md).
- A auditoria de bibliotecas do AppImage separa imagens mínimas de instalações desktop: bibliotecas ausentes ficam explícitas como `SKIP`, e `APPIMAGE_STRICT_LIBS=1` permite torná-las falhas em uma imagem com runtime gráfico instalado.
- O controlador `tests/run-linux-stability-loop.sh` mantém as rodadas Linux contínuas, alternando preflight, reparo e auditoria AppImage, comparando assinaturas de falha e encerrando somente por sinal explícito do operador.
- Evidência local desta rodada: os sete containers sem snapshot e a prova de namespace passaram no modo rápido; Debian 12 e Fedora 42 passaram instalação completa com segunda chamada idempotente. A imagem Arch atual foi marcada como infraestrutura bloqueada porque `archlinux:base` não traz bancos Pacman e a política impede upgrade parcial. O AppImage `2.0.5-beta.2` foi extraído em quatro bases e registrou bibliotecas ausentes nas imagens mínimas; isso não equivale a falha em uma instalação desktop completa. O snapshot Arch continua sem cobertura quando o espelho histórico não está disponível.

- CAPTCHA Proton (#239): duas perdas de resposta e uma corrida de fechamento antecipado foram reproduzidas no Electron real. O preload sandbox CommonJS, a captura persistente e o tratamento imediato de preload ausente/erro e `close` corrigem esses caminhos. Linux e Windows passaram as suítes sintéticas, incluindo Full-Repeat e captura/lifecycle 13/13; o relato original com desafio oficial não foi provado. A #230 (`__dirname`, caso histórico distinto do `_dirname` relatado pelo usuário na 2.0.4) permanece separada.
- Preflight de dependências Windows/Linux: a GUI distingue a SDK WireSock legada 1.4.7.1 da compatível 3.4.8.1, exige o par EXE/DLL e prepara `wg`/`ip`/`curl` Linux somente quando o preflight identifica um caso reparável. Linux teve validação de produto real em Debian rootless; Windows usa instalador oficial direto de hash fixado. Na VM, o runtime 1.4.7.1 interferiu no HTTPS fora do Discord em 3/3 ciclos com o formato atual; mudar somente a diretiva para o formato antigo preservou a rede nativa em 9/9 requisições. A GUI corrigida instalou a SDK 3.4.8.1 e passou três ciclos de ativação/desativação com isolamento por processo. A mudança para IP estrangeiro e os cenários de RTC/reboot ainda não foram comprovados. Detalhes: [relatório de preflight](docs/testing/2026-09-06-dependency-preflight.md).
- Elevação Linux no standalone: preserva sudo cacheado, usa pkexec quando a GUI não tem zenity/kdialog para apresentar um prompt sudo e não faz fallback após cancelamento, recusa ou senha incorreta. Probes readonly continuam sem prompt. A suíte completa executada após o ajuste teve 243 testes aprovados em 29 arquivos, incluindo 6 novos casos; o reviewer independente marcou PASS. Build Linux local com `--publish never` regenerado e SHA do shell empacotado conferido contra a fonte. O build Windows terminou com exit 0 sem publicação e SHA `f57f629f0d145a880e206692b0bc269ce85550d48714ee3169190e320e93caf3`; a VM confirmou a instalação automática e os ciclos de isolamento descritos no relatório.
- Linux: reconhece namespaces listados pelo `ip` tanto pelo nome puro quanto com NSID. A checagem anterior exigia um espaço após o nome, podendo tentar criar novamente `discord-vpn` e falhar com `File exists` (#228), além de omitir status e limpeza. GUI e standalone Linux compartilham a fonte corrigida. O outro sintoma da #228, `fopen: Permission denied`, ainda não tem causa confirmada.
- CAPTCHA Proton: o cancelamento usa uma referência à sessão capturada antes da destruição da janela. Evita `Object has been destroyed` no cleanup e operação de login pendente. O defeito foi reproduzido ao fechar a janela; a relação com o relato de erro após CAPTCHA da #239 ainda requer confirmação do cenário específico.
- Standalone Windows: a saída do `winget` vai ao console e não contamina o caminho retornado por `Ensure-WireSock` (#240). O entrypoint continua temporariamente desabilitado; esta correção da função não reativa nem publica o standalone.
- Os caminhos de proxy/PAC, plugin e standalone Windows não usam a detecção de namespace Linux nem a janela CAPTCHA da GUI. Nenhuma alteração de recuperação/rede foi portada mecanicamente ao legado.

Investigação, validação e limites por issue: [relatório da rodada](docs/testing/2026-09-05-global-issue-triage.md).

## [2.0.4] - 2026-09-05

### Perfil efetivo do WireSock

- A ativação atualiza e confere o comando do serviço, inclusive quando ele já foi instalado por outra ferramenta. Corrige a VM que continuava usando `wireproxy/discord-wiresock.conf` em vez da rota selecionada na GUI. Falhas reais de instalação/alteração/início do serviço são propagadas; não se aceita um serviço antigo como sucesso.

- A mesma correção de configuração efetiva foi portada ao standalone PowerShell, com `#@ws:AllowedApps` compatível com o SDK atual. O legado SOCKS/PAC não gerencia esse serviço.

- Autenticação e gerenciamento Proton permanecem na rede do host; somente os probes copiados para o diretório do Discord seguem seu túnel.

### Diagnóstico de rota sem bloqueio (Windows/Linux)

- Probes de IP, geolocalização, HTTP, handshake e tráfego deixam de impedir ativação/troca de rota ou derrubar o Discord. Os resultados, inclusive falhas repetidas, ficam somente nos logs; criação de túnel/serviço e abertura do processo continuam sendo verificadas.
- Windows inicia o Discord após subir WireSock e coleta os probes de escopo em segundo plano. Preparação/limpeza do helper de diagnóstico não bloqueia o cliente. O monitor não faz rollback por reprovação do probe. DNS/HTTPS de recuperação são informativos; resíduos reais de serviço/filtro ainda falham.
- Linux remove a espera obrigatória de readiness antes do lançamento/refresh; diagnóstico pontual vai a `logs/wireguard-diagnostics.log`, sem prompt de elevação. O monitor da GUI registra degradação sem reiniciar a sessão. O script Linux distribuído pela GUI compartilha esse comportamento; standalone Windows e plugin não tinham essa prova funcional.
- A interface não declara saída comprovada nem mostra alertas de probe. Ativo descreve túnel e processo iniciados, sem garantir o país ou a qualidade da saída.

### Rota Proton otimizada com medição real

- A busca regional considera todas as localidades elegíveis (país, região e cidade), com até dois candidatos de baixa carga por localidade. País escolhido e filtros de plano continuam respeitados; a GUI exclui saídas brasileiras, incompatíveis com o objetivo do bypass. Probes de latência têm concorrência limitada, deduplicação de IP e orçamento de 18 segundos; listas muito grandes ou redes lentas podem encerrar antes de medir todos.
- O botão **Otimizar rota** mede download, upload e latência HTTPS dentro de túneis WireGuard temporários de até seis finalistas, priorizando localidades distintas. Medições são sequenciais, evitando disputa de banda entre testes. Não é uma varredura de velocidade de todos os servidores nem garantia de máximo global.
- Ranking final: 70% velocidade medida (média harmônica de download/upload, para penalizar upload ruim) e 30% latência. A interface mostra Mbps medidos e informa duração/consumo antes do resultado. Até 4 MiB de download e 1 MiB de upload por candidato, aproximadamente 30 MiB de payload por busca, além do overhead de rede; orçamento de 12 segundos por candidato, até 75 segundos na etapa de velocidade e timeout externo de 150 segundos.
- O medidor usa WireGuard/netstack em memória: não cria interfaces ou rotas no host e nunca cai para HTTP direto quando o túnel falha. Na GUI, uma cópia temporária com outro nome fica fora das regras WireSock do helper normal; ela é removida ao terminar. VPNs externas que roteiem o sistema inteiro ainda podem influenciar a medição.
- A abertura do aplicativo reaproveita o perfil medido correspondente às preferências, em vez de sobrescrevê-lo pela heurística de carga. Otimização explícita mede novamente. Sem perfil medido, login/arranque continuam usando seleção rápida. Se todos os testes de velocidade falharem, a configuração anterior é preservada.
- Se o bypass estiver ativo, o Discord e o túnel anterior são encerrados antes da medição para evitar concorrência e interferência entre conexões. Em falha da medição, o Discord permanece fechado e a GUI orienta reativar o perfil anterior.
- A medição de velocidade escolhe a rota; o diagnóstico do escopo real do Discord ocorre depois da abertura e fica apenas nos logs.

### Fora do escopo

- Medições curtas usam os endpoints públicos do Cloudflare Speedtest e refletem aquele caminho/momento, não a velocidade garantida de cada destino do Discord. O benchmark transfere IPv4; o diagnóstico de rota observa as famílias disponíveis depois da ativação.
- GUI Windows/Linux compartilham o helper; sua CLI oferece `-speed-test`. Standalones sem seleção Proton e plugin SOCKS/PAC não usam esse seletor. Não foram alterados mecanismos de troca/reload do legado.

## [2.0.3] - 2026-09-05

### Hotfix de autenticação e rota segura

- CAPTCHA oficial da Proton integrado ao aplicativo, sem cópia manual de token.
- Login continua automaticamente após a verificação, com erros separados para
  cancelamento, expiração, CAPTCHA inválido e credenciais incorretas.
- Sessão Proton salva deixa de produzir falso erro de persistência no Windows.
- O WireSock comprova a mesma regra de diretório usada pelo Discord antes de
  liberar o cliente, evitando falso positivo de rota.
- Probes automáticos do Linux não abrem prompts de sudo/pkexec em segundo plano.

## [2.0.3-beta.3] - 2026-09-05

### Login Proton no Windows

- **CAPTCHA integrado:** quando o Proton exige verificação, o desafio oficial
  abre em uma janela isolada do GoLiveBypass. A resposta é capturada e validada
  automaticamente e o login continua sem pedir que o usuário copie token da
  URL ou use o console do navegador.
- **Erros corretos:** cancelamento, expiração e resposta rejeitada permanecem
  erros de CAPTCHA; não são mais apresentados como usuário ou senha incorretos.
- **Sem falso erro de persistência:** o sucesso do `proton-confgen`, que já só
  ocorre depois de salvar a sessão, passa a ser a fonte de verdade. A releitura
  do arquivo pelo Electron agora é uma confirmação diagnóstica assíncrona com
  tentativas limitadas, evitando o caso em que reiniciar o GoLive revelava que
  o login marcado como falho estava válido desde o início.
- **Troca de conta protegida:** confirmações atrasadas de um login anterior não
  sobrescrevem nem publicam estado para a conta autenticada depois.

### Correção Windows — issue #232

- **Prova do mesmo escopo do Discord:** a beta 1 comprovava somente que o
  `proton-confgen.exe` central entrava no túnel. Agora cada diretório `app-*`
  encontrado é incluído no `AllowedApps` e recebe um probe temporário. Esse
  probe só pode usar o WireSock pela mesma regra de diretório que cobrirá o
  `Discord.exe`, eliminando o falso positivo em que o helper aparecia no Canadá
  enquanto o Discord continuava com IP brasileiro.
- **Todas as instalações precisam passar:** Discord Stable, PTB, Canary e
  clientes paralelos detectados são comprovados individualmente antes de serem
  abertos. Um único diretório brasileiro, direto ou inconclusivo faz a ativação
  falhar fechada e restaurar a rede.
- **Sem arquivo residual:** os probes co-localizados são removidos antes de o
  Discord abrir, tanto em sucesso quanto em erro. Falha de limpeza também impede
  a abertura para não deixar um executável temporário abandonado na instalação.
- **Handshake continua auxiliar:** a decisão permanece baseada em HTTPS real,
  consenso entre fontes, comparação com o IP direto e acesso ao Discord, com
  tentativas tolerantes a inicialização lenta do túnel. Handshake recente por si
  só nunca aprova a rota.

### Fora do escopo

- A mudança continua específica da GUI Windows/WireSock. Linux já executa o
  próprio Discord dentro do namespace de rede, e o plugin não controla o filtro
  WFP. O standalone PowerShell ainda não distribui o sidecar necessário para a
  mesma prova co-localizada.

## [2.0.3-beta.1] - 2026-09-05

### Correção Windows — issue #226

- **Prova funcional antes do Discord:** a GUI mede a saída direta, inicia o
  WireSock e usa o `proton-confgen.exe` no mesmo `AllowedApps` para comprovar um
  IP público diferente, fora do Brasil, além de HTTPS até o Discord. O cliente
  só é aberto depois dessa prova; `wg.exe`, CLI e ProTUN ficam como telemetria
  auxiliar e sua ausência não causa falso negativo. Caminho absoluto e nome do
  executável são gravados juntos, usando a extensão `#@ws:AllowedApps` esperada
  pelo SDK 3.x, para compatibilidade entre versões do driver.
- **Falha fechada e status honesto:** serviço WireSock em execução sem prova de
  rota não é mais `ACTIVE`. IP direto/brasileiro ou resultado inconclusivo
  encerra a tentativa e restaura a rede antes de devolver controle.
- **Driver sem falso negativo:** a GUI reconhece tanto o filtro atual `ndiswg`
  quanto o legado `NDISRD`, mas a consulta ao SCM é apenas diagnóstico (ela pode
  ser ocultada a processos não elevados). Encontrar executável, driver ou serviço
  isoladamente nunca libera o Discord; só a prova funcional de rota o faz.
- **Troca sem janela direta:** trocar o servidor fecha Discord e updater, valida
  a nova saída e só então reabre o cliente.
- **IPv4 e IPv6 sem rota dividida:** o helper força as duas famílias de rede e
  recusa a ativação se qualquer fonte continuar vendo a saída direta. Perfis
  Proton novos passam a incluir `::/0` para não deixar o IPv6 fora do túnel.
- **Vigia e reinício seguros:** falhas repetidas do probe funcional retiram o
  estado `ACTIVE`, fecham o Discord e restauram a rede. Uma sessão WireSock que
  sobreviva a crash da GUI é revalidada do zero no próximo boot.

### Fora do escopo

- O probe funcional desta correção é específico da GUI Windows, pois reutiliza
  o sidecar `proton-confgen.exe` empacotado e o inclui no mesmo filtro WFP. O
  standalone PowerShell não distribui esse sidecar e o plugin Vencord/Equicord
  não controla WireSock; portar o comportamento exigirá um helper autenticado
  próprio em cada pacote, sem ampliar `AllowedApps` para todo `powershell.exe`.

## [2.0.2] - 2026-09-05

### Hotfix WireGuard Windows/Linux

- Consolidação das correções de estabilidade, ciclo de vida e recuperação do WireGuard.
- WireSock não bloqueia a ativação quando a telemetria opcional não está disponível.
- Falhas reais continuam acionando rollback e limpeza serializada.
- Linux confirma namespace, processo do Discord, handshake, tráfego e gateway antes de considerar o túnel saudável.
- Incluídas validações E2E e instaláveis oficiais para Windows e Linux.

## [2.0.2-beta.3] - 2026-09-04

### Teste E2E Linux e estabilidade

- Confirmada ativação no Discord real com namespace WireGuard, gateway acessível e tráfego RX/TX crescente.
- Status Linux agora distingue Discord fora do namespace de uma sessão realmente protegida.
- Inclui recuperação limitada para túnel degradado e correções de prontidão WireSock sem bloquear instalações sem telemetria opcional.

## [2.0.2-beta.2] - 2026-09-04

### Correção Windows

- **Prontidão WireSock não bloqueante:** a ativação e a troca de rota não falham
  mais apenas porque `wg.exe`, a CLI opcional, o handshake ou os contadores ProTUN
  não ficaram disponíveis a tempo. O WireSock ativo e o Discord iniciado concluem
  a operação; a confirmação de tráfego continua sendo registrada nos logs para
  diagnóstico. Falhas reais de inicialização e limpeza continuam acionando rollback.

- **Prontidão WireSock em duas fases:** instalações sem `wg.exe` nem CLI de status não entram
  mais no ciclo em que o Discord aguardava tráfego que apenas ele próprio pode gerar. O
  Discord inicia já protegido pelo filtro WireSock; em seguida o aplicativo confirma o túnel
  usando o tráfego real. Caso a confirmação falhe, encerra o cliente e restaura a rede.
- **Prazo de ativação respeitado:** a confirmação pelo ProTUN não executa sondagens HTTPS do
  host dentro do loop do WireSock. Duas amostras RX/TX crescentes, geradas após o Discord
  iniciar, confirmam a rota sem manter a GUI em carregamento por minutos.

### Correção Linux/Arch (issue #219)

- **Preflight acionável:** a GUI verifica `wireguard-tools` (`wg`), `iproute2` (`ip`), `curl`,
  autorização sudo/pkexec, namespaces de rede e a instalação do Discord antes de qualquer
  limpeza ou encerramento do cliente.
- **Sem loop de boot:** dependências ausentes agora deixam a ativação desabilitada e exibem o
  comando `sudo pacman -S --needed ...`; nenhum pacote é instalado automaticamente.
- **Instalações Arch descobertas:** bootstrap oficial, `discord_arch_electron`,
  `discord-electron-openasar`, PTB/Canary, clientes paralelos e Flatpak continuam sendo
  identificados sem tratar Equicord/Vencord como falha.
- **Operações serializadas:** ativação, desativação, restauração e troca de rota não podem
  iniciar duas instâncias WireGuard concorrentes; o status Linux usa single-flight, cache curto
  e limitação de telemetria para não reabrir o loop de varredura.

### Validação Linux

- Preflight verificado em contêiner Arch Linux com bootstrap simulado do Discord, tanto com
  dependências ausentes (erro acionável) quanto com `wireguard-tools`, `iproute2`, `curl` e
  autorização disponíveis (ambiente aprovado).

## [2.0.1] - 2026-09-04

### Correções de confiabilidade

- **Ciclo de vida WireSock serializado:** ativação, desativação, restauração de internet e troca
  de rota agora aguardam a operação anterior terminar antes de iniciar outra instância.
- **Limpeza recuperável:** processos e serviços residuais são encerrados em árvore, o Network
  Lock é resetado e a limpeza elevada pode ser repetida quando o Windows mantém um residual.
- **Validação WireSock sem ciclo:** após confirmar que o filtro WireSock subiu, o aplicativo abre
  o Discord já protegido e confirma o túnel pelo handshake/tráfego real do cliente. Isso funciona
  mesmo sem `wg.exe` ou a CLI opcional; falhas encerram o Discord e restauram a rede.
- **Restauração segura:** DNS só é limpo nos adaptadores WireSock/ProTUN; o DNS do host não é
  alterado permanentemente. O Discord só volta após limpeza e rede saudáveis.
- **Telemetria honesta:** ausência de `wg.exe` é reportada como telemetria indisponível quando o
  túnel está funcionando; falhas reais continuam sendo desconexão explícita ou teste funcional
  reprovado.
- **Encerramento correto:** o app aguarda a desativação antes de sair, evitando deixar WireSock
  ou o Network Lock presos no Windows.

### Correções do loop de recuperação

- **Watchdog sem sobreposição:** callbacks de uma geração anterior não podem agir depois de uma
  parada ou reinício.
- **Gateway sem reload duplicado:** a espera por uma saída reserva mantém seu próprio mutex e
  não permite dois reloads concorrentes.
- **RTC sem callback obsoleto:** respostas de uma sessão antiga são descartadas quando o Discord
  já iniciou outra navegação.
- **Paridade standalone/GUI:** o bundle do bypass é gerado a partir da fonte standalone e o
  build falha se as duas cópias divergirem.

### Proton, sessão e distribuição

- Persistência da conta Proton validada após login e gravação atômica da sessão.
- Fluxo de CAPTCHA permite concluir o login sem reiniciar a GUI e sem registrar credenciais.
- Diagnóstico registra serviço, PID residual, reset de lock, DNS, HTTPS e origem da confirmação
  do túnel sem expor endpoint privado.
- Build Windows portátil preparado para a versão 2.0.1.

### Validação

- 165 testes Vitest aprovados.
- 31 verificações de paridade aprovadas.
- Testes de gateway zumbi, recuperação RTC, corrida do viewer e re-seleção de saída aprovados.
- E2E em Windows 11: ativação aguardou a conexão real antes de abrir o Discord; desativação
  restaurou o cliente sem reiniciar o Windows.

### Agradecimentos

Obrigado aos beta testers e a todos os usuários que reportaram bugs, enviaram diagnósticos
sanitizados e repetiram cenários difíceis até conseguirmos reproduzi-los. Os relatos de queda
de rota, WireSock residual, loop de atualização e Discord preso em chamada foram essenciais para
esta estabilização.

## [2.0.0] - 2026-09-04

### Destaques

- **Mods no Windows:** a descoberta do Discord para WireSock usa somente `Discord.exe`; ela
  não lê, espera, cria ou altera `app.asar`/`resources`, preservando BetterDiscord e outros
  carregadores de mods.

- **WireGuard por aplicativo:** Windows usa WireSock/WFP para encaminhar somente o Discord (`Discord.exe`, `Discord` e `Update.exe`) pelo túnel. O restante do computador permanece na rede normal.
- **Namespace dedicado no Linux:** a GUI inicia o Discord dentro de `discord-vpn`, com a interface WireGuard isolada do restante do sistema.
- **Discord vanilla no Windows/Linux:** a GUI 2.0.0 não substitui nem injeta o `app.asar` do Discord. Ativar e desativar reinicia o cliente para aplicar ou remover o túnel com segurança.
- **ProtonVPN integrado:** login com sessão persistente, geração de configuração WireGuard, seleção automática por menor ping, suporte a 2FA e importação de configurações `.conf` próprias.
- **Persistência da conta Proton reforçada:** o GUI recupera o usuário da sessão salva no Windows/Linux, valida a gravação após o login e o sidecar grava sessões atomicamente, criando a pasta de dados quando necessário.
- **Privacidade na GUI:** endereço de e-mail Proton desfocado por padrão durante compartilhamento de tela e revelado apenas sob interação do usuário.
- **Diagnóstico de túnel:** logs e reports registram estado do handshake e volume de tráfego sem incluir o endpoint privado da VPN.
- **Login Proton com verificação humana:** quando o Proton exige CAPTCHA, a GUI abre o desafio oficial e permite reenviar o resultado sem reiniciar o aplicativo; tokens e senhas não são persistidos nem registrados.

### Compatibilidade e limites conhecidos

- **Plugin Equicord/Vencord e standalone CLI temporariamente fora de serviço:** a versão 2.0.0
  está disponível somente pela GUI. A portabilidade da solução WireGuard por aplicativo para
  essas duas variantes ainda está em andamento e elas voltarão após validação própria.
- O perfil WireGuard gratuito integrado é compartilhado; degradação sob carga pode afetar uploads e anexos. Uma configuração privada é recomendada para uso intenso.
- **macOS temporariamente indisponível:** a GUI não usa mais PAC/injeção e aguarda uma implementação de VPN por aplicativo equivalente.
- Depois de otimizar a rota ProtonVPN, é necessário sair e entrar novamente na chamada para que a nova rota seja usada pelo Discord.


## [1.1.12] - Unreleased

### Adicionado
- **Diagnóstico real do túnel WireGuard nos logs e nos reports (`electron/wgstats.ts`)**: pós
  migração para WireGuard, a causa mais provável de "Discord carregando infinito" deixou de
  ser o gateway zumbi do proxy legado e passou a ser o próprio túnel — o endpoint gratuito
  embutido é compartilhado e pode saturar, ou o handshake pode nunca ter completado. Não havia
  visibilidade nenhuma disso: um report de "travou" não dava pra diferenciar "túnel morto" de
  "túnel lento" de "outra coisa qualquer". Agora `wg show <iface> dump` é lido (handshake mais
  recente, bytes rx/tx) e:
  - Um vigia (45s de intervalo, sem opt-out — mesmo espírito do `torWatchdog`) loga
    `wg.stats`/`wg.handshake.velho` durante toda sessão ativa, incluindo a taxa de
    transferência entre amostras — dá pra ver no ring buffer se o túnel estava degradando
    minutos antes do usuário notar e reportar.
  - Handshake mais velho que 180s (o dobro do dobro do `PersistentKeepalive=25` que o bypass
    configura) com o bypass ativo vira aviso, não só info — sinal direto de túnel morto ou
    endpoint inalcançável.
  - Todo report de bug (os dois caminhos: `report-bug`/`bugreport.ts` e o
    `open-bug-report`/diagnóstico manual) inclui um snapshot fresco na hora do envio:
    `wg_handshake_ha_s`, `wg_rx_kb`, `wg_tx_kb`. O endpoint em si nunca é incluído (seria a
    saída escolhida da pessoa — mesma política de privacidade do resto do relatório).
  - **Linux**: como a GUI normalmente roda sem privilégio pra entrar no namespace de rede
    (`setns` exige `CAP_SYS_ADMIN`), a leitura não tenta o `ip netns exec` direto do processo
    desprivilegiado — o script standalone (que já roda elevado quando precisa) expõe os
    mesmos dados via `--status --json` (`wg_stats_json()`) e no `--status` legível, e a GUI
    consulta por ali. Sem privilégio nenhum disponível, o campo vem `"indisponivel"` de forma
    explícita em vez de simplesmente faltar.
  - **Windows**: lido via `wg.exe` (wireguard-tools) quando presente no PATH; sem ele, o
    report mostra `indisponivel` com o motivo em vez de omitir o campo.
  - **macOS (na série 1.1.12)**: fora do escopo — ainda usava o mecanismo legado de PAC/Tor, sem interface WireGuard
    nenhuma para vigiar.
  - Testado com `tests/wgstats.test.ts` (parsing do dump, handshake nunca, endpoint `(none)`,
    dump incompleto/vazio) e ao vivo nesta máquina via `--status --json` real.

- **Envelopamento de Discord via WireGuard Per-App VPN (Substituição do Proxy Legado)**:
  o mecanismo legado de injeção em `app.asar` e proxy PAC SOCKS5 para `*.discord.gg` foi
  desativado devido a incompatibilidades com sinalizações binárias ETF do Discord e bloqueios
  de IP cruzado em sessões de voz e WebRTC. Em seu lugar:
  - **Linux (`golivebypass-standalone.sh` e GUI)**: implementado isolamento via Network Namespaces
    do kernel Linux (`discord-vpn`). O Discord roda 100% envelopado dentro do túnel WireGuard,
    enquanto todo o restante da máquina continua operando diretamente na rede local/brasileira.
    O Discord permanece vanilla, sem adulteração de arquivos `.asar`.
  - **Windows (`GoLiveBypass-Standalone.ps1` e GUI)**: implementado isolamento via WireSock WFP
    (`wiresock-client-service`), tunelando estritamente os processos `Discord.exe` e `Update.exe`
    através de WireGuard, sem afetar navegadores ou conexões do sistema.
  - **Configurações WireGuard**: perfil padrão livre integrado (EUA/México) com suporte a importação
    de arquivos `.conf` customizados do usuário via flag `--wg-conf` / `-WgConf` ou no diretório local.
  - **Removidos os modos "Tor" e "Proxy gratuita" da GUI/Linux**: eram exclusivos do
    mecanismo legado de proxy/PAC (a saída precisava ser um túnel SOCKS5 apontado no
    `app.asar` injetado). Com Windows (WireSock) e Linux (netns) envelopando o Discord
    inteiro, a única saída de rede é a configuração `.conf` importada pelo usuário — não há
    mais seletor de modo na tela (`vpnConfigCard` substituiu o antigo seletor de `routeMode`).
    **macOS é a exceção**: sem um equivalente de Per-App VPN ainda implementado lá, ele
    continua dependendo do mecanismo antigo (PAC + injeção de `app.asar`, Tor incluso) como
    mecanismo real, não vestigial — não foi tocado nesta rodada.

- **Correção da trava de orçamento RTC no espectador (`standalone/golivebypass.js`)**:
  a função `renovarOrcamentoRtc` atualizava a chave `videoNativoOrcamentoChave` mesmo
  quando havia uma tentativa em voo (`videoNativoPendente !== null`), porém sem limpar
  as tentativas anteriores. Como as checagens subsequentes viam a chave já igual à
  armazenada, as tentativas gastas nunca eram reinicializadas, travando o espectador
  permanentemente em `teto_tentativas` e induzindo ao Erro 2012 na reabertura da Live.
  A atualização de chave agora é adiada até a resolução da tentativa pendente, a chave
  do espectador embute a identidade estrutural da conexão ativa (`stream.id`), e o
  encerramento de conexão (`conn.destroy`) reseta o estado ativo de demanda para
  garantir o avanço determinístico de epoch em nova intenção de assistir. Coberto em
  `tests/test-native-rtc-recovery.cjs`.

- **Fechamento prematuro de janelas PowerShell nos caminhos de status e sucesso (`standalone/GoLiveBypass-Standalone.ps1`)**:
  ao executar o script pelo Windows Explorer ("Executar com o PowerShell"), qualquer
  ação de status (`-Mode Status`), checagem/aplicação de update ou término bem-sucedido
  fechava instantaneamente a janela do console antes de o usuário ler as mensagens
  de confirmação. `Wait-AntesDeFechar` agora é invocado antes de cada `return` precoce
  e no encerramento normal do script. Coberto em `tests/test-error-handling.ps1`.

- **Corrida de ciclo de vida no plugin (`goLiveBypass/native.ts`)**: `shutdown()`
  não cancelava a promessa `enableOnce()` em voo caso o usuário desativasse o plugin
  durante a resolução de proxy ou subida de servidor, ressuscitando o roteador em
  segundo plano após o desligamento. Adicionada esgrima por sequência `enableSeq`,
  anulação do singleton `enabling` e reset da contagem de `retries` no `shutdown()`.
  Coberto em `tests/test-distribution-parity.cjs`.

- **Sincronização de porta Tor nas configurações de instalações injetadas no Windows/macOS (`main.ts`)**:
  `saveTorAddr` atualizava apenas o `settings.json` compartilhado, deixando o arquivo
  local dentro de `resources/app.asar/settings.json` com a porta antiga (9060) caso uma
  outra porta Tor fosse adotada pelo sistema. `saveTorAddr` agora chama
  `reescreverSettingsInjetado({ torAddr: addr })` imediatamente. Coberto em
  `golive-gui/tests/ativacao-guard.test.ts`.

- **Remoção de banner zumbi preso no DOM após recuperação (`standalone/golivebypass.js`)**:
  ao se recuperar de um congelamento de gateway com dispatches voltando a fluir, o código
  registrava a remoção mas não removia `#golivebypass-zumbi` do documento. Implementada
  a função `hideZumbiBanner()`, garantindo que o alerta seja retirado da interface
  após a recuperação. Coberto em `tests/test-gateway-zumbi-revive.cjs`.

- **Paridade de portas de varredura Tor (`standalone/golivebypass.js`)**: a lista
  `TOR_PORTS` no standalone omitia a porta `9060` (onde a GUI do GoLiveBypass sobe o Tor
  embutido), divergindo do plugin (`goLiveBypass/native.ts`). A porta `9060` foi
  adicionada à lista de busca padrão. Coberto em `tests/test-distribution-parity.cjs`.

- **Vazamento de timer de verificação de atualização no plugin (`goLiveBypass/index.tsx`)**:
  o timer de 8 segundos agendado em `start()` para checar novas versões não era salvo
  nem cancelado em `stop()`. O handle agora é retido em `updateCheckTimer` e cancelado
  explicitamente no desmonte do plugin. Coberto em `tests/test-distribution-parity.cjs`.

- **Resiliência do observador de RTC contra falhas transitórias do DOM (`standalone/golivebypass.js`)**:
  em `consultarRtcNativo(win)`, uma exceção durante descarregamento de página principal
  derrubava o `Promise.all` e abortava todo o probe de RTC nativo no mundo isolado.
  Adicionado tratamento com `.catch(() => null)` e guarda de `webContents.isDestroyed()`.
  Coberto em `tests/test-native-rtc-recovery.cjs`.

- **Precedência de versões SemVer beta para estável no instalador Linux (`installer/golivebypass-installer.sh`)**:
  a ordenação direta via `sort -V` considerava sufixos alfanuméricos (`1.1.12-beta.13`)
  superiores à versão estável (`1.1.12`), classificando a release estável final como
  downgrade. A função `compare_version` foi corrigida para separar o núcleo numérico dos
  sufixos de pré-release. Coberto em `tests/test-auto-update.sh`.

- **Precedência de versões SemVer beta para estável no instalador Windows (`installer/GoLiveBypass-Installer.ps1`)**:
  `Compare-Version` removia qualquer caractere após o hífen antes do cast para `[version]`,
  igualando versões beta à versão final estável e bloqueando o update. A função agora
  separa `$localCore` e `$localPre`, priorizando a release estável oficial. Coberto
  em `tests/test-auto-update.ps1`.

- **Eliminação de timeout de 6s em probes TLS fechados limpos (`readOverTls`)**:
  em `standalone/golivebypass.js` e `goLiveBypass/native.ts`, `readOverTls` não escutava
  o evento `close` do socket TLS, fazendo com que desconexões limpas do servidor sem
  erro TLS ficassem presas até o estouro total do timeout (`PROBE_TIMEOUT_MS`, 6s).
  Adicionado `tls.on("close", () => finish(body || null))` em ambas as distribuições.
  Coberto em `tests/test-distribution-parity.cjs`.

- **Guarda de falha de injeção no standalone Linux (`standalone/golivebypass-standalone.sh`)**:
  quando nenhum alvo era injetado com sucesso (`$injected -eq 0`), o script reabria o
  Discord vanilla antes de abortar com mensagem de erro. A verificação foi movida para
  antes de `start_discord`.

- **Extração de segredos da proxy pessoal (`redact.ts`, usado no report de
  bug) cortava a senha no primeiro `@` dela, em vez de tratá-la inteira**:
  a regex `extrairSegredosDaProxy()` usava uma classe que excluía `@` no
  trecho de credenciais (`[^/@]+@`), diferente do parser real da proxy em
  produção (`PROXY_RE`/`parseProxy()` em `standalone/golivebypass.js`), que
  usa `.+` guloso e por isso lida corretamente com uma senha contendo `@`
  não codificado (ex.: `socks5://user:p@ss@host:1080`). Com a regex antiga,
  o "segredo" extraído para a senha virava só o fragmento antes do primeiro
  `@` (`"p"` no exemplo) — descartado pelo filtro de tamanho mínimo (3
  chars) — e a senha real nunca entrava na lista L2 de redação literal do
  report de bug. Mitigado na prática porque `safeProxy()` já mascara a
  senha na origem dos logs (`bypass.log`/`gui.log` nunca a escrevem crua) e
  a URL inteira ainda entrava como segredo próprio (cobre o caso de a URL
  completa aparecer verbatim em algum lugar) — mas qualquer caminho que
  algum dia logasse a senha isolada (fora do formato de URL completa)
  vazaria para um report público no GitHub. Corrigido para espelhar
  `PROXY_RE`: credenciais capturadas de forma gulosa até o ÚLTIMO `@` antes
  do host (`(.+)@([^/@]+)$`), igual ao parser de produção.
  Teste: `golive-gui/tests/redact.test.ts`
  ("extrai a senha inteira mesmo com @ nao codificado dentro dela").
  Achado por revisão de código (sem reprodução ao vivo — o pipeline L1/L3
  do report de bug já bloqueava o cenário de vazamento direto no formato de
  log atual; a correção fecha a lacuna de defesa em profundidade, não uma
  exploração confirmada em produção).

- **`--uninstall` do script standalone Linux tinha o mesmo vazamento de Tor
  do bug do `deactivateAll()` (abaixo), por um caminho diferente**: achado
  puxando o fio deixado pela correção anterior — a GUI no Linux delega TODO
  o `deactivate`/uninstall para `standalone/golivebypass-standalone.sh
  --uninstall`, então aquele fix (que só mexeu em `main.ts`) não cobria
  Linux. No script, a chamada a `remove_tor` (para/desabilita o serviço
  systemd `golivebypass-tor.service`) só rodava dentro de `if [ "$failed"
  -eq 0 ]` — ou seja, só quando TODOS os Discords detectados (pode haver
  vários: estável, PTB, Vesktop...) foram revertidos com sucesso. Um único
  alvo falhando (elevação/polkit recusada, arquivo travado por um processo
  ainda vivo) deixava o serviço systemd do Tor rodando para sempre, sem
  nenhum alvo mais usando aquela saída — inconsistente com o bloco
  `restore` logo abaixo no mesmo arquivo, que já chama `remove_tor`
  incondicionalmente. `remove_tor` movida para fora do `if`, chamada
  sempre logo após o laço de reversão; o `if [ "$failed" -eq 0 ]` continua
  controlando só a reabertura do Discord/`exit 0` vs. `fail`. Coberto em
  `tests/test-distribution-parity.cjs`.
- **`deactivateAll()` deixava o Tor embutido órfão — vazamento de
  processo**: revisitando uma pergunta em aberto anotada durante a
  investigação do Bug 2 ("por que havia um Tor extra para matar
  deliberadamente"). `deactivateAll()` só chamava `torWatchdogParar()`
  (para o timer de vigia), nunca `stopTor()` (mata o processo `tor.exe`
  de verdade). O quit limpo (`before-quit`) já chamava `stopTor()`
  separadamente antes de `deactivateAll()`, por outro motivo documentado —
  mas o botão "Desativar Bypass" (`ipcMain.handle("deactivate", ...)`) e o
  toggle da bandeja do sistema chamam `deactivateAll()` direto, sem passar
  por `stopTor()` antes. Resultado: desativar o bypass pelo botão ou pela
  bandeja (sem fechar o app inteiro) deixava um `tor.exe` **órfão** rodando
  para sempre — ninguém mais usa aquela saída (o Discord acabou de ser
  desinjetado) e ninguém mais vigia se ela morre (o watchdog também parou
  junto). Tor continuava ligado depois da pessoa pedir explicitamente para
  desligar, consumindo recursos à toa. `stopTor()` agora roda no início de
  `deactivateAll()`, antes até do "nada a desfazer, sai" — o Tor pode estar
  de pé desde a abertura da GUI (o boot sobe o daemon cedo, independente de
  já ter ativado), mesmo quando não há injeção nenhuma para reverter, e o
  pedido de desligar vale de qualquer jeito. Chamada duplicada no caminho
  de quit limpo é inofensiva (`stopTor()` já é idempotente). Coberto em
  `golive-gui/tests/torwatchdog.test.ts`.
- **Plugin (renderer): `check()` de verificação de atualização não tratava
  rejeição, diferente da função irmã `update()`**: achado por uma revisão
  dedicada ao lado renderer do plugin (`goLiveBypass/index.tsx`).
  `Native.checkPluginUpdate()` em si nunca rejeita (o lado nativo já
  resolve sempre com `{ok:true|false,...}`), mas a chamada IPC por baixo
  pode rejeitar sozinha — plausível logo após um self-update do plugin, com
  o handler `ipcMain.handle` temporariamente desalinhado durante a
  recompilação. `update()`, a função irmã logo abaixo, já tratava isso
  corretamente com `catch`; `check()` não tinha, deixando uma promise
  rejeitada sem dono no console do renderer (inofensivo no renderer —
  diferente do processo principal, onde uma rejeição sem tratamento
  derruba o processo inteiro — mas inconsistente e sem feedback para a
  pessoa). `finally` já garantia que `busy` nunca ficasse preso, então
  severidade baixa. Adicionado `catch` espelhando o padrão de `update()`.
  Coberto em `tests/test-distribution-parity.cjs`.
- **GUI: diálogo de atualização usava `showMessageBoxSync`, que bloqueia o
  watchdog do Tor enquanto espera resposta**: achado ao investigar a lógica
  de auto-update (`golive-gui/electron/updater.ts`) durante a rodada de
  estabilidade. `dialog.showMessageBoxSync` bloqueia a thread JS do
  processo principal até a pessoa clicar um botão — inclusive o
  `setInterval` do watchdog do Tor (o mesmo mecanismo corrigido nesta
  rodada para o Bug 2), que fica sem checar o daemon durante todo o tempo
  que o aviso de atualização ficar aberto sem resposta (a pessoa pode ficar
  minutos, ou nunca voltar, sem clicar). Se o Tor morrer nessa janela, a
  recuperação automática fica pausada até o diálogo ser respondido. O resto
  do código já usava a versão assíncrona (`main.ts`, com `await`); só
  `updater.ts` (4 ocorrências, Linux e Windows) ficou para trás com a
  síncrona. Trocado para `await dialog.showMessageBox(...)` nos quatro
  pontos — mesmo comportamento visível, sem bloquear o processo principal.
  Coberto em `golive-gui/tests/updater-channel.test.ts`. Não reproduzido ao
  vivo (exigiria forçar uma atualização disponível e deixar o diálogo
  aberto enquanto se mata o Tor) — achado e corrigido por leitura de
  código, `tsc --noEmit` e `npm run compile` limpos.
- **Plugin Vencord/Equicord: `shutdown()` não zerava os mutexes de busca de
  saída (`choosing`/`hunting`)**: achado por uma revisão profunda dedicada
  ao plugin (`goLiveBypass/native.ts`). `choosing`/`hunting` guardam uma
  PROMESSA ("já tem uma busca em voo?"), não um booleano —
  `chooseExit()`/`sharedFreeExit()` só começam uma busca nova quando o
  campo está `null`. Um toggle rápido desligar→ligar no switch do plugin
  (ação normal da UI do Vencord, sem debounce) podia fazer a reativação
  reaproveitar CALADA uma busca de saída ainda em andamento de antes do
  desligamento — a sessão nova ficava dependendo do tempo de conclusão de
  uma busca que não reflete mais a configuração/intenção atual, em vez de
  começar do zero (ex.: Tor local, que resolveria em milissegundos).
  `shutdown()` agora zera os dois campos; a busca órfã ainda termina
  sozinha em segundo plano (suas próprias promessas já se resolvem sem
  quebrar nada), só não é mais reaproveitada por engano. Coberto em
  `tests/test-distribution-parity.cjs`. Não reproduzido ao vivo (fora do
  escopo desta tarefa, sem VM disponível) — achado e corrigido por leitura
  de código, verificado com checagem de sintaxe/transpile TypeScript.
- **Instalador (`installer/GoLiveBypass-Installer.ps1`) e standalone
  (`standalone/GoLiveBypass-Standalone.ps1`) não fecham mais a janela antes
  da pessoa ler o erro**: relato — no Windows 10 sem `winget`, o instalador
  falha e a janela "fecha sozinha", parecendo silencioso. Causa raiz: "Executar
  com o PowerShell" no menu de contexto do Explorer (ou duplo clique num
  `.ps1` associado a essa ação) faz o Windows abrir `powershell.exe -File
  script.ps1` **sem** `-NoExit` — a janela fecha sozinha ao sair do script,
  erro ou não. O `.bat` companheiro já tem `pause` para isso, mas quem baixa
  e roda só o `.ps1` (o link do README salva só esse arquivo) não passa por
  ele. Agora os dois `.ps1` detectam se o processo pai é o `explorer.exe`
  (`Test-JanelaTransitoria`) e, se for (e não estiver em modo `-Yes`,
  automação), pausam com "Pressione Enter para fechar esta janela" antes de
  sair — tanto no caminho de erro quanto no de sucesso. Sem afetar o uso
  normal via terminal (onde o pai não é o Explorer) nem a automação (`-Yes`
  pula a checagem antes mesmo de consultar o processo pai). Coberto em
  `tests/test-error-handling.ps1`.
- **`refreshExit()` (busca de saída em segundo plano, disparada na 2ª
  reconexão da rajada do gateway) podia sobrescrever `chosenExit` calado**:
  achado por uma revisão de código dedicada ao fluxo de reservas/troca de
  saída em modo gratuitas/auto. `refreshExit()` roda sem `await` no
  chamador e pode resolver DEPOIS de uma troca síncrona já ter acontecido
  no meio do caminho — a 3ª reconexão da mesma rajada dispara uma troca
  síncrona via `trocarPara()` (loga `saida.trocada`, limpa
  `missedBeats`/`rttLentoSeguidas` da saída nova, zera a janela de rajada).
  Quando a busca em segundo plano resolvia depois disso, ela chamava
  `settleExit()` sozinho — sem nenhum log estruturado dizendo o que foi
  substituído (só "saída nova encontrada: X", sem a saída anterior) e sem
  limpar os contadores de falha da saída nova, que podiam carregar
  contagem de uma ativação anterior dela. Não trava nem derruba nada
  ativamente (uma saída viva sempre acaba escolhida), mas corrompe
  silenciosamente o log — exatamente a fonte de evidência que este projeto
  depende para diagnosticar "carregamento infinito" depois do fato. Agora
  `refreshExit()` também loga no formato estruturado (`de=`/`para=`/`motivo=`)
  e limpa os contadores da saída nova quando de fato troca uma saída ativa
  por outra; confirmar a MESMA saída que já estava ativa continua sem gerar
  log de troca falso. Coberto em `tests/test-tor-oscillation-test.cjs`.
- **Classificação de socket RTC (issue #186) podia ser rebaixada de `'stream'`
  de volta para `'voice'` por uma mensagem chegando depois do IDENTIFY**:
  achado por uma revisão de código dedicada à lógica de pareamento RTC. O
  `IDENTIFY` (enviado pelo cliente) é a única prova forte — array de
  `streams` para `'stream'`, `server_id`+`channel_id` para `'voice'`. Mas o
  handler de `message` (mensagens do servidor, recebidas repetidas vezes
  durante a vida do socket) escrevia o mesmo campo sem nenhuma trava: um
  `op 5` chegando depois do IDENTIFY sobrescrevia `kind='stream'` de volta
  para `'voice'`, mesmo já provado. `socketMidiaDaStream()` exclui todo
  socket `'voice'` do close direcionado, então o socket certo da stream
  ficava permanentemente inelegível para a recuperação RTC, sem nunca ser
  reavaliado — o mesmo tipo de dano silencioso que a própria #186 já havia
  corrigido uma vez. Agora o handler de mensagem só classifica enquanto
  `kind` ainda está vazio (sem prova do IDENTIFY); uma vez que o IDENTIFY
  estabelece `'stream'` ou `'voice'`, nenhum sinal mais fraco e recorrente
  pode desfazer essa prova. Aplicado nos dois shims (frame e worker).
  Coberto em `tests/test-native-rtc-recovery.cjs` e
  `tests/test-worker-shim.cjs`.
- **`reloadPorRevive()` (escada de revive do gateway zumbi, nível 2) travava
  o mutex de reload só de leitura, nunca de escrita**: achado por uma
  revisão de código dedicada à lógica de recuperação RTC/gateway.
  `maybeReloadAfterDirect()` e `maybeReloadAfterColdHold()` escrevem
  `reloading = true` antes de chamar `win.webContents.reload()` e só
  liberam depois; `reloadPorRevive()` (nível 2 da escada de zumbi) conferia
  `if (reloading) return;` mas nunca setava a flag — as outras duas funções
  sempre viam `reloading === false` e podiam disparar um SEGUNDO
  `reload()` na mesma janela enquanto o reload do revive ainda estava
  navegando. Alcançável de verdade numa sessão com Tor caindo e gateway
  zumbi ao mesmo tempo (a mesma rede ruim motiva os dois gatilhos), não só
  em teoria. Agora `reloadPorRevive()` também trava `reloading = true`
  antes do reload, e `watchReloads()` libera o mutex assim que a navegação
  de verdade começa (`did-start-loading`) — o mesmo sinal que já limpa o
  resto do estado de revive/zumbi. Coberto em
  `tests/test-gateway-zumbi-revive.cjs`.
- **Aviso de arranque frio do Tor escala depois de 3 min parado, em vez de prometer "menos de
  um minuto" para sempre**: reproduzido ao vivo no laboratório (VM viewer, modo tor) — a GUI
  (dona do processo Tor e do watchdog que o ressuscita) havia saído em algum momento anterior
  sem deixar rastro de erro, mas o Discord já injetado continuou de pé, reabrindo sozinho e
  ficando preso em "Problemas de conexão?" com o banner "GoLiveBypass: aguardando o Tor... isso
  costuma levar menos de um minuto" imutável. `bypass.log` confirmou o runtime tentando e
  recusando a conexão do gateway a cada nova tentativa do próprio cliente
  (`modo tor: nenhuma saida entregou gateway.discord.gg, recusando esta conexao`) por mais de 5
  minutos seguidos; `gui.log` mostrava o Tor tendo bootstrapado com sucesso muito antes
  (`Bootstrapped 100% (done)`, `tunel confirmado ate o gateway`) e depois simplesmente parando
  de escrever — o processo da GUI não estava mais rodando (confirmado no Gerenciador de
  Tarefas: nenhum `tor.exe`, nenhum app GoLiveBypass). O runtime injetado nunca tem como subir
  Tor sozinho (só detecta), então sem aviso a pessoa fica lendo uma promessa falsa
  indefinidamente — exatamente o padrão de "carregamento infinito" que o projeto já combate em
  outras issues, só que originado da própria dependência externa em vez de rede. Agora, se o
  modo tor continuar sem saída passados `TOR_BOOT_STALL_MS` (3 min, checado a cada batimento de
  30 s que já tentava `detectTor()` de novo), o mesmo banner troca de texto e ícone
  (⏳ → ⚠️, borda âmbar) para explicar a causa provável e a ação real: reabrir o aplicativo
  GoLiveBypass, já que reiniciar só o Discord não liga o Tor. Escala uma única vez por arranque
  frio e reseta se uma saída real aparecer depois, permitindo escalar de novo num arranque frio
  seguinte. Sem retry indiscriminado nem enfraquecimento do fail-closed do modo tor (a conexão
  continua sendo recusada, nunca cai para IP direto). Coberto em
  `tests/test-cold-tor-boot-test.cjs`. Não se aplica ao plugin Vencord/Equicord: ele não sobe
  nem gerencia um processo Tor próprio (Tor é um proxy manual digitado pelo usuário, tratado
  como estrito) e já usa toasts com número de tentativa em vez de um banner silencioso de
  arranque frio — lacuna documentada aqui por não haver equivalente a portar.
- **Watchdog do Tor não rearmava sozinho ao reabrir a GUI sem o marcador de
  sessão** (mais grave que o item acima — é a causa de por que o Tor morto do
  cenário anterior nunca se recupera sozinho): reproduzido ao vivo — matei o
  `tor.exe` da VM com uma Live saudável em andamento e o watchdog (função pura
  já testada e correta em `torwatchdog.ts`) simplesmente nunca reagiu por 7+
  minutos. Causa raiz em `golive-gui/electron/main.ts`: o boot só chamava
  `torWatchdogIniciar()` quando `sessaoAtiva()` (um marcador efêmero em disco,
  `session.json`, escrito em `activateAll()` e apagado em `deactivateAll()`)
  era verdadeiro. Neste boot específico o marcador estava ausente mas a
  injeção estava genuinamente ativa (`getStatus() === "ACTIVE"`, confirmado
  por `Get-Process` mostrando os processos `GoLiveBypass`/`tor` de pé) — o
  watchdog nunca era armado, e uma morte real do Tor no meio da sessão ficava
  sem qualquer vigia pelo resto da vida do processo da GUI. Agora o boot arma
  o watchdog com `sessaoAtiva() || getStatus() === "ACTIVE"`, usando a mesma
  fonte de verdade (leitura de disco) que já decide se o botão da UI mostra
  "Ativo". Coberto em `golive-gui/tests/torwatchdog.test.ts`. Detalhes e
  passo a passo da reprodução em
  `docs/handoff-2026-09-02-tor-watchdog-gap.md`.
- **Guarda de ativação duplicada (issue #145) volta a valer logo após reabrir
  a GUI**: achado varrendo o código atrás do mesmo padrão do bug do watchdog
  acima. `assinaturaUltimaAtivacao` é um `let` de módulo que nasce vazio a
  cada boot, mesmo quando o bypass já está injetado de verdade
  (`getStatus() === "ACTIVE"`). Sem re-semear essa assinatura no boot, a
  primeira `activateBypass()` pós-reinício com a mesma proxy/modo nunca batia
  com `""`, e a guarda pensada para a #145 (duas ativações em segundos
  derrubando o gateway recém-nascido) ficava cega logo após qualquer
  reinício da GUI — uma reativação idêntica reinjetaria por cima de um
  bypass já correto, derrubando gateway/RTC à toa. Agora o boot reconstrói a
  assinatura a partir do proxy salvo em disco quando encontra a injeção já
  ativa. Coberto em `golive-gui/tests/ativacao-guard.test.ts`.
- **Revisão adversarial do fix do watchdog acima encontrou uma corrida nova
  que ele tornava alcançável**: armar o watchdog em mais situações é correto,
  mas abre uma janela em que o boot falha em subir o Tor (rede ruim), cai
  para a insistência de fundo (`tentarTorEmFundo`) — que roda `garantirTor()`
  FORA do singleton de promessa, porque começa depois dele já ter resolvido
  — e agora o watchdog, também armado, vê a porta fechada e chama
  `garantirTor()` por conta própria 5s depois. Duas chamadas de `spawnTor()`
  concorrentes checam a porta livre ao mesmo tempo e podem subir dois
  `tor.exe` (o "Address already in use" da issue #51, por um caminho novo).
  `torWatchdogRecuperar()` agora sai cedo quando `tentarTorEmFundo` já está
  tentando, antes de chamar `garantirTor()` — a insistência de fundo já
  cobre a recuperação; o watchdog só precisa esperar o próximo tick.
  Coberto em `golive-gui/tests/torwatchdog.test.ts`.
- **Primeira entrada de Live sem vídeo não espera mais 60 s** ([#181](https://github.com/bezumiya/GoLiveBypass/issues/181),
  [#183](https://github.com/bezumiya/GoLiveBypass/issues/183)): o viewer já
  tinha um caminho de 1 s apenas depois de uma Live saudável; um renderer
  recém-aberto ainda podia exibir Error 2012 por até 60 s antes da primeira
  tentativa. Agora, com demanda positiva, amostra inbound atual e socket de
  mídia pareado de forma não ambígua, um segundo sem quadro basta: o poll de 5 s
  fecha somente o RTC daquela stream em até ~6 s. Voz, gateway e renderer ficam
  intactos; falta de qualquer uma dessas provas continua sem ação. O plugin não
  tem observador RTC automático equivalente, lacuna já documentada e não
  aplicável à sua arquitetura.
- **Recuperação do viewer continua armada após `RTCControlSocket.reconnect`**
  ([#186](https://github.com/bezumiya/GoLiveBypass/issues/186)): o Discord pode
  reaproveitar a conexão nativa `discord_voice` de uma Live por minutos ou
  horas, mas recriar o WebSocket `*.discord.media`. O pareamento antigo por
  idade então ultrapassava 15 s e devolvia `socket=?`, desarmando para sempre o
  único close RTC seguro. O shim agora classifica cada socket pelo protocolo:
  `IDENTIFY` com vídeo/streams e mensagens de mídia confirmam `stream`; voz
  explícita é excluída. Entre streams confirmadas, escolhe somente a mais nova;
  a proximidade temporal permanece apenas como fallback fail-closed para mocks
  sem tráfego. A call principal continua fora de qualquer close. A GUI recebe a
  fonte sincronizada e os testes cobrem reconexão longa, eleição da stream mais
  nova e imunidade da voz; o plugin não possui esse observador nativo e a lacuna
  permanece explicitamente fora do escopo da sua arquitetura.
- **Classificação protocolar do RTC mais conservadora — `video:true` sozinho
  nunca é prova de Go Live** ([#186](https://github.com/bezumiya/GoLiveBypass/issues/186)):
  a marcação `stream` por `IDENTIFY` passou a exigir o array `streams` não
  vazio; um socket com `video:true` e apenas `server_id`/`channel_id` é
  classificado como `voice` e fica excluído de qualquer close direcionado (era
  o caminho pelo qual uma câmera ligada depois da stream poderia roubar o
  pareamento e derrubar a própria chamada). Sem servidor/canal e sem streams, a
  classificação fica desconhecida e o pareamento temporal estrito — fail-closed
  — assume. Medido no Discord atual, os dois sockets de mídia chegam com
  `streams` no `IDENTIFY`; a distinção por `kind` é defesa em profundidade, e a
  eleição mais-recente/idade continua sendo o pareamento real. Coberto em
  `tests/test-native-rtc-recovery.cjs` e `tests/test-worker-shim.cjs` (câmera
  vira `voice`, streams vira `stream`, sem prova fica sem `kind`, voz mais nova
  não rouba o close).
- **Contexto do voice shim comprovado no laboratório — o diagnóstico anterior
  lia o mundo errado, não o runtime** ([#186](https://github.com/bezumiya/GoLiveBypass/issues/186)):
  `executeJavaScriptInIsolatedWorld(999)` alcança sim o mesmo contexto isolado
  do preload (`Electron Isolated Context`); a telemetria do processo principal
  (`voice.probe` com `stream`/`socket`/`fonte`) bate exatamente com esse
  contexto. O que enganava era o `gateway-summary` do lab, que avaliava no
  mundo da página — onde a cópia do shim de voz convive com estado vazio
  (`connections: []`). O lab ganhou `linux voice-isolated-summary`, que lê o
  contexto isolado (o que o main consulta) e imprime os dois lados lado a lado.
  Nenhuma mudança de runtime foi necessária para "resolver" o contexto; a
  correção foi no diagnóstico. O plugin não é afetado (não usa o hook
  `discord_voice`).
- **`rtt`/`feedback_ha` no `voice.probe`: distingue "meu encoder está bem" de
  "meu pacote está chegando de verdade"**: bateria de fault injection (queda de
  rede real via `virsh domif-setlink`, firewall/iptables bloqueando só UDP de
  saída) mostrou que `fps_out`/`framesEncoded` continuam subindo normalmente no
  sender mesmo quando o pacote é descartado pelo firewall/NAT antes de sair da
  máquina — são contagem puramente local, o SO não sabe que o pacote não
  chegou. `getFilteredStats` passou de bitmask `6` (outbound+inbound) para `7`
  (+transport), expondo `rtt` e `receiverReports` do addon nativo, que só
  avançam com confirmação real de entrega vinda do outro lado. Um novo
  `feedback_ha` (idade desde a última mudança real de `rtt`/`receiverReports`,
  independente de `packetsSent`/`packetsReceived` — esses dois continuavam
  subindo sozinhos mesmo com a saída bloqueada e mascaravam o sinal numa
  primeira tentativa) fica congelado enquanto o encoder finge normalidade;
  provado ao vivo, subiu 0s → 25s → 60s com `frames` passando de 471 para 1364
  durante um bloqueio real de UDP, e voltou a 0s assim que a rede foi liberada.
  Não guarda `localAddress` nem o id do `receiverReport` — só `rtt` (número) e
  a idade em segundos. Testado nos dois papéis (sender/viewer) com stats
  brutas reais e cobertura nova em `tests/test-native-rtc-recovery.cjs`
  (rtt/idade aparecem, idade cresce parado, zera com feedback novo, nenhum dos
  dois identificadores vaza no resumo).
- **Observador direto do gateway pelo CDP `Network`** (beta 13, fix
  [#169](https://github.com/bezumiya/GoLiveBypass/issues/169)): a hipótese de que
  o websocket do gateway vivia em um dos Dedicated Workers visíveis foi
  refutada no laboratório — eles eram workers de blurhash/busca. O processo
  principal agora habilita `Network` junto de `Target.setAutoAttach`, antes do
  primeiro documento, e observa `webSocketCreated`, frames e fechamento do
  socket real do Chromium. Assim o probe nasce `origem=network` já no cold boot,
  sem wrapper de `Worker`, XHR síncrono, Blob substituto, BroadcastChannel ou
  ponte pelo renderer. Estado e ações são isolados por `webContents`, sessão CDP,
  target e geração; dois gateways abertos ou geração divergente falham fechado.
  O protocolo CDP desta versão do Chromium não oferece `Network.closeWebSocket`,
  portanto a origem `network` é deliberadamente somente observável; quando um
  shim de frame passa a enxergar uma reconexão, a origem acionável mais precisa
  vence.
- **Sniff ETF compatível com o Discord atual**: captura sanitizada ao vivo
  mostrou que os frames são `ETF MAP_EXT` (`#{<<"op">> => inteiro, ...}`), não a
  tupla presumida nas betas anteriores. Os parsers do frame, worker e CDP agora
  aceitam estritamente a chave inicial `op` e reconhecem `4`, `18`–`22` e `37`.
  Em especial, `18` registra criação da Live e `20` registra o pedido real do
  viewer para assistir. Formato, chave ou inteiro fora da whitelist devolvem
  `-1`; payload, URL autenticada e token nunca saem do processo.
- **Stress real do Tor sem punir a saída única**: após três reconexões em 180 s,
  `routeMode=tor` agora registra `gw.rajada_tor` apenas como diagnóstico. Não faz
  refresh proativo, não troca e não coloca `127.0.0.1:9060` em quarentena. O
  watchdog e `detectTor` continuam responsáveis pela morte real do daemon, e a
  política “só Tor, nunca direta” permanece intacta.
- **Paridade de estabilidade no plugin Vencord/Equicord** (beta 13): um Tor
  local escrito explicitamente no campo Proxy agora é uma escolha estrita. Se
  o daemon/circuito cair, o gateway falha fechado e o heartbeat tenta o mesmo
  Tor novamente; o plugin não usa o pote, proxy gratuita ou `DIRECT`. Proxy
  manual comum também deixou de trocar por um único probe ruidoso e só cede à
  reserva após dois batimentos perdidos. No renderer, uma UI que afirma Live
  por 30s sem nenhuma chave nativa em `StreamRTCConnectionStore` é registrada
  e avisada como possível erro 2001; store desconhecida falha fechado e não há
  reload/close automático. As decisões vivem em `stability.ts`, cobertas por
  matriz pura, teste de paridade das distribuições, ZIP E2E e compilação real
  no Equicord. Manifesto e instaladores Linux/Windows agora distribuem os quatro
  arquivos do plugin.
- **Provas ao vivo da beta 13**: cold restart isolado do sender, isolado do viewer
  e simultâneo passaram com Linux codificando a 60 fps e a VM apenas
  decodificando a 60 fps. A bateria normal passou 9 ciclos úteis. No fault
  injection, o `tor.exe` foi morto repetidamente durante a Live: zero saída
  direta, o gateway voltou depois do bootstrap, um único clique de assistir
  recriou o RTC e a ROI voltou viva. O teste também documentou o limite do
  cliente: indisponibilidade total do gateway encerra a visualização atual; o
  Discord recupera a chamada/tile, mas não reassiste a Live automaticamente.
- **Guarda de rota durante mídia**: uma ocorrência real no viewer Linux mostrou
  que a troca gratuita proativa por RTT, embora o gateway ainda estivesse vivo,
  precedeu o fechamento 4014 do RTC e uma renegociação DAVE sem frames de vídeo.
  RTT/rajada agora não trocam nem colocam a saída em quarentena durante os 20
  minutos de mídia recente; a troca por morte confirmada continua disponível.
  O plugin não possui esses caminhos proativos, portanto não há equivalente a
  portar. O replayer offline `tests/test-viewer-dave-race.cjs` reproduz o burst
  pre-DAVE/MLS com áudio/UDP vivo e confirmou 5.000/5.000 variações sem close
  repetido, queda da voz ou reload automático.
- **Reentrada do viewer após parar/voltar a assistir** ([#170](https://github.com/bezumiya/GoLiveBypass/issues/170),
  [#171](https://github.com/bezumiya/GoLiveBypass/issues/171)): os dois relatos
  apontaram o mesmo gatilho — a Live ficava saudável, o viewer parava de
  assistir e, ao voltar, o probe de uma saída gratuita podia perder um único
  batimento. `checkPool` agora aplica à saída ativa o mesmo limiar de dois
  batimentos consecutivos usado para retirar reservas: um miss isolado é
  mantido e só a morte confirmada pode fazer a troca emergencial. O porte foi
  feito também no plugin, em `stability.ts` + `native.ts`, com a arquitetura
  própria dele. O laboratório `tests/live-rtc-issue-170-e2e.mjs` executa
  literalmente `viewer close` → espera → `viewer watch`, comprova pixels móveis
  na VM e FPS do sender/viewer quando a implementação oferece essa telemetria,
  e falha se houver troca proativa, DIRECT, revive ou reload durante a reentrada.
  A lacuna independente de auto-recuperação de gateway/RTC do plugin continua
  documentada abaixo.
- **Recuperação direcional do RTC da transmissão** (próxima beta,
  [#164](https://github.com/bezumiya/GoLiveBypass/issues/164)): a reprodução ao
  vivo no Linux delimitou a falha que o probe da beta 10 não enxergava. O
  Discord desktop mantém a Live no addon nativo `discord_voice`, não em
  `window.RTCPeerConnection`. Durante o loading infinito, a captura do sender
  seguia em ~60 fps, mas `framesEncoded=0` e `targetMediaBitrate=0`. O stress de
  01/09 mostrou que esse target também pode ficar zerado com um viewer real
  esperando: ele é diagnóstico do Discord, não prova de ausência de receiver.
  - os ensaios descartaram duas curas inseguras. `destroy(stream)`/fechar toda a
    mídia derrubou também a voz e perdeu a fonte; `clearDesktopSource()` + replay
    transformou uma stream capturando em `stats=sem-video`. As duas rotas foram
    removidas, assim como a API interna de replay;
  - o preload envolve os factories de `discord_voice`, usa
    `getFilteredStats(6, callback)` (inbound + outbound) e classifica o papel da
    stream pelo uso real de `setDesktopSource*`: sender se configurou a fonte,
    viewer caso contrário. Ele guarda somente o marcador da chamada, nunca
    sourceId, callbacks, endpoints, tokens ou stats brutos;
  - no **sender**, sem demanda remota positiva o encoder zerado continua sendo
    ociosidade normal e nunca provoca ação. Com demanda positiva, captura viva
    e encoder parado por ≥20s confirmam o travamento mesmo que
    `targetMediaBitrate=0`. No **viewer**, demanda positiva + vídeo inbound
    ausente/parado por ≥60s é a assinatura que dispara a recuperação. O viewer
    conserva por até 120s a intenção positiva anterior quando a tela de erro
    zera `pixelCount`; a diferença de 40s deixa o sender agir e concluir sua
    observação antes da outra ponta;
  - cada websocket `*.discord.media` recebe um id local sanitizado. A conexão
    nativa da stream é pareada ao socket que nasceu no mesmo intervalo (≤15s),
    distinguindo-o do socket mais antigo da call; empate, dado incompleto ou
    pareamento distante falham fechado;
  - a única tentativa automática envia `close(4000)` **somente ao socket RTC
    pareado da stream**; o socket da voz principal, o gateway e a janela
    continuam intactos. O teste de fogo `blocked_start` provou que repetir
    `close(4000)` no socket substituto recria o websocket, mas conserva a mesma
    stream nativa congelada em `fps_out=0`; `close(4006)` cria outra stream,
    porém perde fonte/demanda e também não cura. A segunda tentativa foi
    removida. Se o vídeo não progride por 30s após o close seguro, o bypass
    mostra o aviso manual: recarregar o renderer é a única cura confirmada para
    esse estado fechado do Discord. Não há reload automático, destruição de
    voice/stream, close-all de mídia nem replay/clear da fonte;
  - sucesso exige progressão inbound/outbound recente e sustentada por 10s. Se a
    demanda cair durante a renegociação, a escada pausa e encerra sem escalar
    após 60s. Telemetria `voice.probe` agora inclui papel, socket pareado, vídeo
    inbound e target bitrate. O standalone é a fonte e a GUI recebe o mesmo
    código via `sync-bypass`; testes cobrem privacidade, filtro 6, classificação
    direcional, target zero com/sem demanda, pareamento ambíguo e preservação da
    call.
- **Injeção à prova de corrida: o shim vira preload de sessão** (beta 10,
  [#163](https://github.com/bezumiya/GoLiveBypass/issues/163)): a #163 pegou uma
  sessão inteira **cega** — o CDP não anexou, o fallback do `did-finish-load`
  reinjetou DEPOIS do gateway já ter conectado, e o gateway não reconectou mais
  (25+ min de túnel saudável): 17 minutos de probes `estado=nenhum`. Como nós
  controlamos o app.asar injetado, o shim agora é gravado em
  `golive-shim.js` e registrado como **preload de sessão**
  (`registerPreloadScript`, com fallback para `setPreloads`) — preload roda
  antes de qualquer script da página, em toda janela/frame, sem CDP e sem
  corrida. CDP e fallback ficam como reforço (tudo self-guardado: injeção dupla
  é inofensiva).
- **Instrumentação RTC + gatilho "áudio vivo, vídeo parado"**
  (beta 10): o nyxxy revelou o sintoma decisivo — **o áudio da transmissão
  toca, mas o vídeo nunca sai**. Áudio de Go Live vai por RTC/UDP (não pelo
  gateway): a conexão de voz ESTÁ de pé — o que trava é a ativação do vídeo.
  - O shim agora envolve o `RTCPeerConnection`: `__goliveRtcResumo()` agrega
    `getStats()` por PC — bytes inbound de **áudio vs vídeo**, se existe track
    de vídeo esperada e se o usuário é quem transmite.
  - Linha nova no vigia: `rtc.probe | pcs=.. audio_ha=.. video_ha=.. track=..
    enviando=..` — junto do `gw.probe`, o log conta sinalização + mídia.
  - **Gatilho** (`avaliarRtcVideo`, função pura): mídia aberta há ≥ 20s +
    **áudio vivo** (< 60s) + **track de vídeo esperada** (call só de voz nunca
    dispara) + **vídeo parado** (nunca chegou byte ou ≥ 120s) + **não é quem
    transmite** = video-travado.
  - A cura inicial da beta 10 fechava todos os ws `*.discord.media`. O ensaio da
    #164 mostrou que isso também alcança a call principal e não restaura a
    assinatura perdida; `__goliveMidiaFechar()` foi removida. A implementação
    final usa o close direcionado descrito acima e conserva a instrumentação
    `RTCPeerConnection` apenas como diagnóstico complementar.
- **Gatilho de stream travada: sniff do op 4 + fluxo de mídia** (beta 9,
  retorno da beta 8 nas issues [#159](https://github.com/bezumiya/GoLiveBypass/issues/159),
  [#160](https://github.com/bezumiya/GoLiveBypass/issues/160) e
  [#161](https://github.com/bezumiya/GoLiveBypass/issues/161)): a beta 8
  instrumentou o caso real e os logs contaram a história inteira — o shim
  anexou (o fallback da #154 disparou), o burst de atividade funcionou, e o
  `resp_bytes` revelou que **o gateway segue entregando MUITOS dados** (2,6 mil
  a 77 mil bytes por janela) mesmo com a stream travada no carregamento. O
  zumbi da nova geração não é o servidor calado: é o servidor que **empurra
  dados ambiente mas não PROCESSA pedidos novos** — o op 4 (VOICE_STATE_UPDATE,
  o "quero assistir") sai e o dispatch que abriria a conexão de voz
  (`*.discord.media`) nunca vem; a view gira eternamente e só o Ctrl+R cura.
  O gatilho novo é de precisão cirúrgica e independe de decodificar o payload:
  - **Sniff do op no frame binário (etf)**: `131` + tupla + inteiro na cabeça do
    termo — o op 4 é extraído em ~10 linhas defensivas (formato estranho devolve
    -1 e nunca vira falso op 4). No mundo JSON o op 4 já era lido.
  - **Assinatura**: op 4 enviado há 20-90s + **nenhum ws de mídia abriu desde o
    pedido** + sem mídia aberta agora = o fluxo de voz nunca começou → a escada
    dispara (close 4000 → o cliente renasce com RESUME e a stream abre sem
    Ctrl+R; persistindo, reload).
  - **Guarda de SAÍDA**: ws de mídia fechado há menos de 15s + op 4 = usuário
    SAINDO de voz/stream — nesses casos nenhuma mídia nova abre, então não
    dispara. E com mídia aberta (em call), a regra §6 segue bloqueando tudo.
  - `gw.probe` novo: `op4_ha`, `midia_open_ha`, `midia_close_ha` — o próximo
    relato prova sozinho se o sniff pegou o op no binário.
- **Shim v3: reviver do zumbi que funciona de verdade no Discord atual** (beta 8,
  retorno da beta 6 nas issues [#154](https://github.com/bezumiya/GoLiveBypass/issues/154),
  [#156](https://github.com/bezumiya/GoLiveBypass/issues/156) e
  [#158](https://github.com/bezumiya/GoLiveBypass/issues/158)): a beta 6 provou
  com logs que a cura automática do carregamento infinito era **no-op na
  produção** — `revives=0` para sempre. O cliente atual do Discord manda frames
  **binários** (etf): `JSON.parse` falhava em todo send (histograma vazio,
  `ops={}` com `cli_ha=1s`), o intent nunca era registrado, e o inflador zlib
  morria na primeira adversidade (`"sem decompress"` em toda a sessão da #156) —
  sem decode de cliente E de servidor, nenhuma assinatura de zumbi disparava. O
  shim v3 não depende mais de decodificar o payload:
  - **Atividade por burst** (agnóstico de encoding): 3+ envios em 30s = usuário
    pedindo algo — heartbeat vem a cada ~41s, então 2 heartbeats + presença solta
    nunca fecham o burst; funciona com JSON ou binário.
  - **Inflador que resincroniza** em vez de morrer: até 3 resyncs por geração
    (cobre dessincronia de fluxo contínuo E payload por stream), texto direto
    (`encoding=json`) é processado sem inflate, e lixo não acumula eterno.
  - **Detecção por volume**: servidor saudável responde ao pedido com centenas de
    bytes; o zumbi devolve só o baseline de heartbeat — sinal que independe de
    saber o encoding (`dispatch starve` continua valendo no mundo JSON).
- **Probe que nunca mais silencia** (beta 8, [#154](https://github.com/bezumiya/GoLiveBypass/issues/154)):
  a sessão inteira da #154 passou sem NENHUMA linha de probe — o shim do CDP não
  anexou numa das janelas e o resumo ausente era engolido. Agora: o vigia polla
  TODAS as janelas do cliente (escolhe a que tem gateway), loga
  `estado=sem-shim` quando ninguém responde, e o `did-finish-load` reinjeta o
  shim (self-guardado) quando o CDP não anexou.
- **Instalador standalone sobrevive a caminhos 8.3** (beta 8,
  [#155](https://github.com/bezumiya/GoLiveBypass/issues/155)):
  `Remove-Item -LiteralPath` explode com `PSArgumentException` ("Não existe um
  objeto no caminho especificado C:\Users\JOO~1...") em usuário com nome curto
  8.3 no perfil — o provider normaliza o caminho mesmo com `-LiteralPath`, e
  `-ErrorAction SilentlyContinue` não segura essa. As limpezas de arquivo/temp
  (download do Tor, zips de update) agora vão por `Remove-CaminhoSilencioso`
  (.NET direto, sem provider).
- **Canal beta: opt-in de testes na GUI + auto-update que distingue stable/beta**
  (beta 7): betas agora podem ser publicadas no GitHub como **prerelease** — e a
  garantia da regra §9 fica **estrutural**: `/releases/latest` nunca devolve
  prerelease, então o usuário do canal estável nem fica sabendo que a beta existe
  (o acidente da beta.3, que virou "latest" e disparou update em massa, ficou
  impossível de repetir). Quem quiser testar liga **"Participar dos testes (canal
  beta)"** nas configurações (settings `updateChannel`, default `stable`):
  - **Windows** (updater próprio): a checagem de 4h passa a varrer
    `/releases?per_page=20` e escolher a candidata de **maior versão** com exe
    anexado (estáveis + prereleases) via `updater-channel.ts` — semver de verdade
    com regra de prerelease, leitura VIVA do canal a cada checagem (toggle vale
    sem reiniciar), e o diálogo marca "(beta)". A comparação antiga por string
    (`latest !== current`) morreu junto: ela ofereceria **downgrade** de
    `1.1.12-beta.7` para `1.1.12` a quem ficasse no canal estável.
  - **Linux** (AppImage/electron-updater): canal beta nativo —
    `autoUpdater.allowPrerelease` lê o `beta.yml` que o electron-builder publica
    sozinho para versão com prerelease. Lido no boot (o electron-updater checa
    uma vez por sessão; o toggle vale no próximo reinício).
  - **macOS**: fora (updater desabilitado por falta de assinatura; o toggle nem
    aparece lá).
  - **Publicação:** tag (ex.: `v1.1.12-beta.7`) + `workflow_dispatch` do
    `build-gui.yml` com `canal=beta` — jobs de windows/linux publicam com
    `-c.publish.releaseType=prerelease` (linux gera o `beta.yml` sozinho), mac e
    assets do plugin/CLI pulam (um `goLiveBypass-vencord.zip` beta numa
    prerelease poderia ser pego pelo updater do plugin), e o job `beta-marcar`
    reforça `gh release edit --prerelease` e escreve a linha "**Canal: beta**" na
    nota. Desligar o toggle devolve ao estável na próxima release, sem downgrade
    (`1.1.12` stable > `1.1.12-beta.7` pelo semver). Testes:
    `tests/updater-channel.test.ts` (semver, escolha por canal, sem downgrade e
    wiring do updater/workflow).
- **Revive automático do gateway zumbi: detecção de dispatch starve + close 4000**
  ([#153](https://github.com/bezumiya/GoLiveBypass/issues/153), beta 6): o log da
  #153 trouxe o ground truth que faltava — durante o loading infinito o probe da
  beta 4 mostrou `estado=aberta srv_ha=1s cli_ha=0s subs=0`: ws aberta,
  heartbeats respondendo DOS DOIS lados e o usuário travado. O zumbi não é o
  servidor calado (isso o alarme "silente" já pega): é o servidor que **aceita
  heartbeat mas não entrega dispatch** — protocolo vivo, dados mortos. Com o shim
  descomprimindo o fluxo zlib do servidor no renderer (`DecompressionStream`, um
  stream contínuo por geração de ws), dispatch deixou de ser indistinguível de
  heartbeat e o caso virou detectável: **zumbi = o usuário pediu algo (qualquer op
  ≠ 1) e NÃO chegou dispatch nenhum desde o pedido**, com conexão quente dos dois
  lados e aquecimento de 2min para o READY assentar. O histograma de TODAS as ops
  do cliente vai no `gw.probe` (o `subs=0` eterno da #153 sugere que o cliente
  migrou do op 14 — contar tudo decide isso sem chute). A cura sem Ctrl+R existe:
  **fechar o ws com close(4000)** — o mesmo código que o próprio cliente usa ao
  receber op 7 (RECONNECT) — faz ele renascer sozinho com RESUME. A escada é
  automática e conservadora: nível 1 = close 4000; não curou, nível 2 = reload (a
  cura que sempre funciona); o ws não renasceu em 15s = reload direto (auto-cura);
  **nunca com mídia aberta ou recente <3min** (§6: reconexão mata o vídeo da live —
  nesse caso só banner + pill, decisão do usuário); teto de 2 tentativas por 30min
  com cooldown de 3min; estourou, volta a ser ambiental. A reconexão que o PRÓPRIO
  revive provoca é reconhecida (TTL de 60s): não vira "recorrência no meio da
  sessão", não alimenta a rajada e não quarentena a saída sadia. Sucesso só é
  creditado com a conexão sobrevivendo ao aquecimento com dispatch fluindo (o
  READY da conexão nova, que sempre chega, não engana o creditar). Toggle "Reviver
  gateway travado automaticamente" na GUI (settings `autoRevive`, default ligado;
  desligado = detecção e log continuam, a ação fica sendo do usuário). O `gw.probe`
  novo (`dispatch_ha`/`intent_ha`/`aberto_ha`/`geracao`/ops) entrega o veredito
  H1 (servidor envelhecido — close+RESUME cura) vs H2 (store engasgada — só o
  reload cura) no próximo relato. O **report de bug** acompanha: a tabela
  Sistema passou a dizer `autoRevive` na leitura do RUNTIME (mesma lógica do
  `routeModeDisco` — report sem nenhum `gw.revive` com a flag desligada é
  comportamento esperado, não bug) e o `estat.sessao` ganhou `revives=` com a
  contagem de ações da escada na sessão. Testes: `tests/gateway-probe.test.ts` (25
  cenários — shim com zlib REAL comprimido no teste, fechar, gerações, alarme em
  idades, escada) e `tests/test-gateway-zumbi-revive.cjs` (sandbox vm com o script
  real: escada completa, guardas de recorrência, auto-cura, mídia, flag).
- **Pill de recuperação permanente + probe do gateway no renderer** (beta 4,
  [#149](https://github.com/bezumiya/GoLiveBypass/issues/149)): o teste real do
  William na beta 3 provou que o **zumbi de aplicação é indistinguível na rede** —
  durante os vãos (416s e 713s) o túnel seguiu carregando heartbeats (o alarme da
  beta 3 não disparou) — e como a conexão é TLS ponta a ponta com payload
  comprimido, nenhum detector do lado da rede separa heartbeat de dado. Três
  mudanças: (1) um **pill "↻" permanente** dentro do Discord — discreto
  (opacidade 35%, hover 100%) — que recarrega a janela num clique:
  o usuário resolve no primeiro segundo de loading em vez de esperar os 7-25 min
  do reconnect; some sozinho em fullscreen e com websocket de mídia aberto (call/
  transmissão), e o atalho **Ctrl+Alt+R** fica de pé mesmo assim (intenções
  explícitas do usuário executam mesmo em chamada — a decisão é dele, nunca
  nossa). (2) Um **shim no renderer** injetado via CDP
  (`addScriptToEvaluateOnNewDocument`, antes do bundle — única forma sem corrida)
  que envolve o `WebSocket` do gateway e conta frames: cliente em JSON texto (o
  zlib do Discord é só servidor→cliente; op 1 heartbeat, op 14 subscribe =
  intenção de navegar), servidor comprimido em contagem/cadência — o vigia polla
  a cada 60s e loga `gw.probe`, então o próximo relato chega com ground truth em
  vez de dedução. (3) O alarme de rede foi **re-escopado** pelo probe: dispara só
  com o servidor inteiro calado (>3min sem NENHUM frame, nem ACK) — morte de
  rede real; o detector de bytes da beta 3 foi removido (mascarado pelos
  heartbeats, provou inútil para a variante real). Testes:
  `tests/gateway-probe.test.ts` executa o shim e o alarme REAIS extraídos do
  script (8 cenários, incluindo wire-up e remoção do antigo).
- **Alarme de "gateway zumbi"** ([#145](https://github.com/bezumiya/GoLiveBypass/issues/145),
  beta 3): a sessão de gateway pode ficar muda sem morrer de forma visível — o TCP não
  gera `tunel.caiu`, o Discord não reconecta (nada de `gw.visto`), e as telas ficam
  carregando para sempre enquanto isso (o relato: ~14,5 minutos sem nenhum connect novo,
  com o bypass achando que tudo estava bem, porque o batimento só prova o túnel do Tor,
  não a sessão do Discord). O sinal de vida de um gateway saudável são os heartbeats
  (bytes nos dois sentidos a cada ~40s): 5 minutos de silêncio total — nenhum byte no
  túnel e nenhum connect novo — agora dispara um banner manual dentro do Discord
  ("sessão sem resposta — Reiniciar agora"), que some sozinho se o sinal voltar.
  Manual de propósito: reload automático aqui seria o "esperto demais" que encerra
  chamada (mesma regra da janela de mídia recente). Testes: `tests/gateway-zumbi.test.ts`
  executa o bloco real do detector extraído do script (tempo falso, 7 cenários).
- **Guarda contra ativação duplicada** ([#145](https://github.com/bezumiya/GoLiveBypass/issues/145),
  beta 3): duas ativações em segundos (reativação de boot + clique com o status ainda
  velho) injetavam duas vezes — cada injeção fecha as conexões antigas e faz o gateway
  renascer; no relato da #145 a segunda derrubou a sessão recém-nascida da primeira,
  7 segundos depois. Agora a segunda chamada aguarda a primeira terminar, e
  re-ativação idêntica (mesma proxy, mesmo modo) sobre um bypass já injetado é
  ignorada. Mudou proxy ou modo? Re-injeta de verdade. Testes:
  `tests/ativacao-guard.test.ts`.
- **Aviso visível + recarga automática no arranque frio em modo Tor** (beta 2,
  [#116](https://github.com/bezumiya/GoLiveBypass/issues/116)): a GUI é um
  processo Electron à parte do Discord e, no boot do Windows, precisa
  terminar o próprio arranque antes de sequer chamar o Tor — o Discord
  (nativo, mais rápido, e também com "Iniciar com Windows" ligado) costuma
  vencer essa corrida. O bypass já fazia a coisa seguramente (segura o
  gateway, nunca vaza direto pelo IP brasileiro), mas sem aviso a pessoa só
  via "carregando" parado, sem saber se travou. Agora: (1) um banner
  informativo aparece na janela do Discord avisando que o Tor está subindo
  (com retentativa até a janela do cliente existir — o Discord mostra uma
  splash sem URL antes do app de verdade); (2) assim que o Tor responde, a
  janela recarrega sozinha na hora (se o gateway ainda não tiver roteado por
  conta própria), em vez de esperar o backoff do próprio Discord tentar de
  novo. Testado ao vivo (Discord + Tor reais numa VM Windows): o arranque
  frio, a detecção do Tor pelo batimento e a recarga (ou o cancelamento dela
  quando o gateway já roteou sozinho) se comportaram como esperado.
- **Orçamento de espera do Tor no arranque frio aumentado de 45s para 90s**
  (`TOR_HOLD_BUDGET_MS`): com o aviso visível acima, esperar mais não
  confunde mais ninguém, e reduz quantos ciclos de recusa+retentativa o
  Discord precisa até o Tor (que pode legitimamente levar mais de 45s numa
  máquina fria) responder.
- **Botão "Reiniciar agora" no banner de reconexão durante uma
  chamada/transmissão**: o aviso amarelo que já existia (issue #129/#131)
  pedia Ctrl+R por texto; agora tem um botão que faz o mesmo
  (`location.reload()` na própria janela do Discord) com um clique.
- **Janela de "chamada recente" alargada de 5 para 20 minutos**
  (`MIDIA_RECENTE_MS`): essa marca só é atualizada quando um websocket de
  mídia NOVO abre (entrar numa call, ligar a câmera) — uma call já em
  andamento, sem reconectar por dentro, não a renova. Em calls/streams
  longas (comuns, de dezenas de minutos) o valor antigo de 5 min podia
  classificar uma chamada ainda ativa como "sem mídia" e a recarga
  automática (abaixo) reiniciaria a janela **no meio da chamada** — o oposto
  do que a guarda existe para evitar. Vinte minutos reduz bastante essa
  janela de risco (não elimina para calls mais longas: o projeto não
  inspeciona o payload do gateway para saber se a call segue de pé, só os
  hosts do handshake, por design).
- **Mitigação do "RTC connecting" eterno após instabilidade do Tor** (beta:
  [#129](https://github.com/bezumiya/GoLiveBypass/issues/129),
  [#131](https://github.com/bezumiya/GoLiveBypass/issues/131)): quando o
  gateway reconecta **sem chamada/transmissão recente** (ver janela acima),
  a janela do Discord é recarregada proativamente (após provar que a saída
  está entregando) — o motor de vídeo renasce limpo em vez de travar na
  próxima tentativa de Go Live. Com chamada em andamento continua só o
  banner manual (reload encerraria a call). Máximo de 1 reload a cada 3 min.
- **Singleton do `garantirTor`**: chamadas concorrentes (boot + janela)
  spawnavam dois `tor.exe` — um perdia a porta e morria com "Reading config
  failed".

### Investigado (documentado, não corrigido)
- **Upload de imagem no chat trava e some com o bypass ativo**: reproduzido ao vivo em
  2026-09-03 (VM Windows/WireSock) — a barra de progresso do anexo trava e a mensagem some do
  canal, sem completar nem dar erro. Causa provável: o perfil WireGuard gratuito **embutido no
  app** (`Endpoint = 84.20.27.53:51820`, o mesmo `EMBEDDED_WG_CONF` de `wiresock.ts`/
  `golivebypass-standalone.sh`) é compartilhado entre todos os usuários que não importaram uma
  config própria, e satura sob carga real concorrente — um teste isolado de 5MB via `curl` pelo
  mesmo endpoint completou sem problema, descartando MTU/fragmentação como causa estrutural.
  Não é uma correção de código simples (a causa é capacidade de infraestrutura compartilhada de
  terceiros); detalhe completo, evidências e opções de mitigação (aviso de degradação na GUI,
  pool de perfis gratuitos, documentação) em `AGENTS.md` seção 10.1.

### Corrigido
- **Windows: GUI ativava de verdade mas a tela continuava mostrando "Ativar" (relato de beta
  tester)**: `getStatus()` só checava `isWireSockRunning()` (estado do **serviço** Windows,
  `sc query wiresock-client-service`). Mas `startWireSockService()` tem um fallback deliberado
  para quando o serviço não sobe (tipicamente falta de privilégio de administrador): ele
  spawna o `wiresock-client.exe` **direto, sem serviço** (`spawn(wsExe, ["run", ...])`), e a
  própria ativação já confere isso via `tunelConfirmado()`/`esperarTunel()` antes de declarar
  sucesso. `getStatus()` nunca soube desse segundo modo — com o túnel genuinamente de pé (sem
  serviço), ele reportava `INACTIVE` para sempre, e a UI ficava presa mostrando "Ativar" com o
  bypass realmente ativo por trás. Corrigido: nova `isWireSockActive()` (exportada de
  `wiresock.ts`) cobre os dois modos — serviço rodando OU processo `wiresock-client.exe` vivo
  (via `tasklist`) — e `getStatus()` passou a usá-la. Reproduzido e confirmado na VM Windows:
  parei o serviço, subi o `wiresock-client.exe` direto (mesmo estado do fallback), a beta 20
  reportava `INACTIVE` com o processo genuinamente vivo; a build corrigida reporta `ACTIVE` no
  mesmo estado exato, sem reiniciar nada.
- **GUI apagava Vencord/Equicord instalado no mesmo Discord (Linux, Windows)**: em
  `golivebypass-standalone.sh`, o loop de ativação calculava `injection_state()` (que já
  distinguia "nosso" de "outromod") e chegava a avisar/pedir confirmação quando achava outro
  mod, mas a remoção de fato (`remove_injection`, que faz `rm -rf app.asar && mv _app.asar
  app.asar`) rodava **incondicionalmente** sempre que `_app.asar` existisse — ignorando essa
  variável e a resposta do usuário. Como a GUI sempre chama o script com `--yes` (o `confirm()`
  do script vira no-op), todo clique em "Ativar" com Vencord/Equicord instalado restaurava o
  Discord vanilla por cima, apagando o mod sem aviso nenhum na tela. O mesmo padrão existia no
  `--uninstall`/`--restore` (desativar também apagava). Em `golive-gui/electron/main.ts`, o
  caminho Windows/macOS (`executarAtivacao`) tinha o problema ainda mais exposto: restaurava
  `_app.asar → app.asar` sempre que o backup existisse, sem checar se a injeção ali era nossa —
  as funções `detectOtherMod`/`isProtectedMod` existiam no arquivo mas nunca eram chamadas.
  Corrigido: nova função `asar_is_ours()` (ignora se o túnel netns já está de pé, ao contrário
  de `injection_state()`, para não confundir "WireGuard ativo" com "injeção nossa no asar") guarda
  as duas remoções do script; no Windows a restauração só roda quando `isOurInjection()` é
  verdadeiro (Vencord/Equicord/qualquer mod fica intocado — o WireSock envelopa o processo
  independente do que há no `app.asar`); no macOS (que ainda faz injeção real) as funções de
  detecção foram finalmente conectadas, com confirmação explícita do usuário antes de
  sobrescrever um mod protegido (`OUTRO_MOD:<mod>:<path>` tratado no renderer com um diálogo de
  confirmação). Testado nesta máquina com uma instalação real de Vencord
  (`~/.config/Vencord/dist/patcher.js`) simulando o app.asar patcheado: `injection_state`
  classifica corretamente como `outromod` e `asar_is_ours` recusa a remoção; a injeção legada
  do próprio GoLiveBypass continua sendo limpa normalmente (`nosso`/`asar_is_ours=sim`). O teste
  completo fim-a-fim (netns + WireGuard reais) não rodou por exigir elevação interativa não
  disponível nesta sessão.
- **Ativação podia falhar por causa de um Tor sem relação nenhuma com a rota real**: tanto
  `executarAtivacao` (Windows) quanto `linuxActivate` bootstrapavam um Tor embutido sempre que
  `readNetMode()` lia `"tor"` — o valor padrão para qualquer `settings.json` sem `routeMode`
  salvo, ou seja, toda instalação nova. Como não existe mais seletor de modo na tela, isso só
  acontecia por acidente, e uma falha no download/bootstrap do Tor abortava a ativação inteira
  mesmo com uma configuração WireGuard perfeitamente válida já conferida na função. Removido do
  Windows (WireSock não depende disso) e do Linux (o `netMode` passado ao script agora é sempre
  `"auto"`, o único valor que nunca aciona o `ensure_tor` do script); mantido no macOS, que
  ainda depende do Tor de verdade para o proxy manual/PAC.
- **Morte do Tor embutido deixa de esperar ~60 s para iniciar recuperação**:
  o watchdog da GUI tratava porta fechada (processo morto) igual a um circuito
  Tor temporariamente lento e só agia depois de duas verificações de 30 s. A
  porta agora é conferida a cada 5 s; fechada, ela é prova suficiente para um
  único bootstrap imediato do mesmo daemon. O bootstrap é serializado para que
  polls seguintes não criem processos concorrentes. Se a porta ainda atende,
  o probe de túnel mantém as duas amostras espaçadas por 30 s, preservando a
  rotação normal de circuito. Standalone e plugin não têm esse daemon embutido
  sob sua posse; seus caminhos estritos de detecção/falha fechada permanecem
  inalterados. Coberto por testes puros de porta morta, circuito lento e
  intervalo de probe.
- **Auto-update do standalone nunca notificaria quem está na beta, e podia
  instalar script de uma versão com payload de outra**: `Compare-StandaloneVersion`
  tratava o sufixo `-beta.N` como um componente numérico extra do
  `Split('.')` (`1.1.12-beta.13` virava `[1,1,12,13]` contra `[1,1,12,0]` da
  stable, "local mais nova" sempre venceu) — o mesmo bug existia em
  `standalone_compare_version` no `.sh` apesar do `sort -V`, verificado com
  testes diretos da função (`1.1.12-beta.13` contra `1.1.12` também dava
  "mais nova" lá). As duas agora separam base e sufixo antes de comparar: um
  sufixo de pre-release conta sempre como mais antigo que a mesma base sem
  sufixo. Corrigido também `Invoke-StandaloneUpdate`/`standalone_update`:
  buscavam o script sempre de `main` (HEAD mutável) mas o payload da tag da
  release (imutável), podendo instalar um par nunca lançado junto; os dois
  artefatos agora vêm da mesma tag.
- **Recuperação RTC obrigatória e regressão da beta 15**
  ([#183](https://github.com/bezumiya/GoLiveBypass/issues/183), beta 16): o log
  provou que o viewer saudável (geração 2) era substituído por gerações novas
  com `dec=0`/`fps_dec=0`, sem nenhum `gw.revive`. A beta 15 atualizava a
  memória de saúde antes de avaliar a nova geração e aceitava `0` ou um burst
  de bytes como vídeo saudável; por isso voltava ao início frio de 60 s a cada
  renegociação. Agora a leitura atual é pura, só frames/FPS realmente
  decodificados podem creditar saúde, e a memória anterior é usada para fechar
  somente o WebSocket RTC pareado da nova geração no próximo poll (~5 s). O
  gateway não é tocado durante mídia ativa. A recuperação automática deixou de
  ser uma escolha: checkbox, IPC e opt-out de runtime foram removidos, settings
  legados `autoRevive:false` são saneados para `true` e o report informa
  `obrigatorio`. Teto, cooldown, pareamento e as proteções de call/Live
  permanecem. O plugin Vencord/Equicord segue fora deste porte porque não possui
  este vigia RTC/gateway; a lacuna continua explícita.
  Uma auditoria posterior da reprodução real encontrou mais dois casos que os
  contadores nativos, sozinhos, escondiam: o Discord pode reutilizar a mesma
  conexão `discord_voice` enquanto troca o `srcObject` do `DirectVideo`, e os
  seus `getFilteredStats` antigos podem continuar mostrando FPS depois de a UI
  exibir o erro 2012. O shim agora soma uma geração visual local, sem expor
  identificadores da página, à geração nativa do viewer; uma troca visual sem
  frames entra no caminho rápido. A recuperação só é creditada quando a fonte
  visível recebeu um frame novo — anexar uma fonte parada em `currentTime=0`
  nunca vale como sucesso. Isso conserva a única tentativa de `close(4000)`
  direcionado e impede tanto a espera fria errada quanto o falso positivo que
  antes encerrava a escada sem recuperar a imagem.
  O teto também ganhou um fallback defensivo para implementações de
  `discord_voice` que não exponham `setDesktopSource*` ao hook: quando a fonte
  não é observável, usa a transição local de demanda remota como identidade da
  Live. Uma nova Live/reentrada avança esse epoch e ganha uma tentativa limpa;
  o `close(4000)` provocado pelo próprio bypass conserva a demanda e não pode
  reiniciar a escada. O replayer cobre ambos os ramos. A chamada Linux→Windows
  confirmou uma Live encerrada e iniciada de novo com imagem, encoder a 15 fps
  e nenhuma repetição automática de close, reload ou troca de rota. A página
  CDP comum não enxerga o mundo isolado do preload; por isso seus campos de
  fonte não são usados para diagnosticar a presença do callback real.
- **Seletores Tor/Gratuitas respeitam a escolha explícita**: a GUI preserva o
  texto da proxy ao trocar de modo para que ele possa ser reutilizado em
  “Personalizado”, mas o runtime ainda lhe dava precedência. Assim, uma GUI em
  Tor podia rotear por uma proxy manual antiga e aplicar a ela a tolerância de
  circuito do Tor. Agora somente `routeMode:auto` usa a saída/configuração de
  range manual; `tor` usa exclusivamente o Tor e `free` busca exclusivamente a
  lista. O log explica quando uma proxy salva foi ignorada. O plugin não tem
  esse seletor de três modos — nele a proxy explícita continua sendo, por
  desenho, a escolha do usuário — portanto não há porte aplicável.
- **Viewer que já recebia vídeo agora recupera a reentrada travada em até 5 s**
  ([#181](https://github.com/bezumiya/GoLiveBypass/issues/181)): uma nova conexão
  `discord_voice` de viewer sem frames, logo após outra que decodificava vídeo,
  não espera mais 60 s. O vigia fecha somente o WebSocket RTC pareado no próximo
  poll (limiar de 1 s, poll de 5 s), preservando gateway, chamada e janela. A
  primeira negociação da sessão continua com a guarda de 60 s, pois ainda pode
  ser conexão normal; sem socket pareado, demanda ativa e histórico saudável a
  ação falha fechada. O toggle de revive também passa a ser lido ao vivo do
  `settings.json`, para a GUI não mostrar "ligado" enquanto o runtime conserva
  um valor antigo. O plugin Vencord/Equicord não recebe porte: ele não possui o
  vigia nativo de `discord_voice`/recuperação RTC desta GUI.
- **Reconexão do gateway não dá mais Ctrl+R em viewer ativo**
  ([#178](https://github.com/bezumiya/GoLiveBypass/issues/178)): uma Live assistida
  por mais de 20 minutos continuava decodificando vídeo pelo `discord_voice`, mas
  o WebSocket `*.discord.media` tinha deixado de aparecer no shim. A marca de
  mídia expirava, a reconexão do Tor era lida como "sem chamada" e o reload
  preventivo derrubava o viewer. Stream nativa ativa agora renova a guarda de
  mídia mesmo sem esse WebSocket; antes do reload a GUI consulta novamente o
  estado nativo e, com stream/mídia ou telemetria indisponível, cancela a ação e
  mostra somente o aviso manual. A ausência comprovada de stream mantém o reload
  preventivo fora de chamadas. O plugin Vencord/Equicord não recebe porte: ele
  ainda não implementa esse auto-reload/revive de gateway, lacuna já documentada.
- **Instalador Linux morria em silêncio antes do menu** (sem issue): com o último
  install varrido sendo um Discord puro (o caso mais comum), o filtro
  `is_parallel_install "$r" && printf` de `parallel_installs()` fazia o `while`
  sair com status 1, o assignment `parallels="$(parallel_installs)"` falhava e o
  `set -e` encerrava o script inteiro sem mensagem nenhuma — o usuário via
  "Detectado: ... Fonte nao encontrado" e nada mais acontecia. O filtro agora é
  um `if`, que termina em status 0 quando a condição é falsa, e a detecção de
  clientes paralelos (Vesktop/Equibop/Legcord) continua idêntica. Regressão no
  `tests/test-posix.sh` (seção 9), rodando em sh/ash/bash/dash.
- **Banner de zumbi da beta 4 disparava em falso — e ficava preso** (achado no
  ciclo da #153): `avaliarSinalGw()` comparava a IDADE do último frame (`srvHa`,
  em ms desde o evento) como se fosse timestamp (`agora - srvHa`); o gate de
  3min nunca filtrava e qualquer ws aberta devolvia "silente" — o banner de
  sessão muda subia ~60s depois de abrir o Discord e o latch só saía se o ws
  fechasse. O teste antigo passava porque alimentava o resumo com TIMESTAMP —
  codificava o contrato errado. O contrato agora é de IDADES dos dois lados
  (shim e teste codificam o real).
- **Botão ficava em "Ativar" com o bypass já de pé após a reativação de boot**
  ([#149](https://github.com/bezumiya/GoLiveBypass/issues/149), beta 5 —
  confirmado pelo testador na beta 4): a janela costuma carregar NO MEIO da
  reativação automática do boot (o Tor demora segundos para subir) e nada a
  avisava quando ela terminava — o botão ficava em "Ativar", e o clique nesse
  estado era o gatilho exato da duplicação que a guarda da beta 4 neutralizou.
  A reativação de boot agora atualiza a janela e a bandeja ao terminar, no
  sucesso e na falha.
- **Instalador crashava com "Invalid handle. Parameter name: handle" ao perguntar no
  console** ([#146](https://github.com/bezumiya/GoLiveBypass/issues/146)): quando o
  instalador é lançado por um caminho que não abre console de verdade (atalho,
  automação, wrapper), o `Read-Host` do menu explode dentro do `FileStream` com um
  handle de stdin morto — crash cru, sem dizer nada. Todos os prompts (menus de
  escolha, proxy, persistência, update) agora passam por um `Read-Escolha` que
  converte o crash em uma mensagem com o que fazer ("rode de novo com duplo clique
  no .bat ou de uma janela normal do PowerShell"). É ambiente de uso, não bug — o
  aviso não abre issue automática (`Test-ShouldReport`).
- **Instalador: alvo de injeção sem caminho virava `DriveNotFoundException`
  críptico** ([#136](https://github.com/bezumiya/GoLiveBypass/issues/136), "Cannot
  find drive. A drive with the name '@{Flavour=Discord; Resources=C' does not
  exist"): um alvo cujo `Resources` não é string, usado como path, faz o PowerShell
  entender o trecho antes do `:` como nome de drive. Não reproduziu no código atual
  (verificado na VM Windows com pipeline completo e dois alvos falsos), então é
  ciclo velho ou estado de máquina — mas a classe morreu: `Get-PatchTargets` agora
  coerciona para string, descarta caminho vazio e valida todos os alvos antes de
  devolver (parando na causa, longe do sintoma). E o relato automático ganhou
  `ScriptStackTrace` quando o `InvocationInfo` não traz linha — a próxima ocorrência
  chega com a pilha exata em vez de vir sem localização nenhuma.
- **Auto-update do Windows portable não funcionava — nunca** ([#135](https://github.com/bezumiya/GoLiveBypass/issues/135),
  "Auto-update não funciona"): o popup aparecia, o download e a conferência de
  digest passavam, e a instalação morria sempre em "não consegui substituir o
  exe em uso" — dez retentativas de 1s e silêncio. A causa: a troca tentava
  **apagar** o executável em execução (`rmSync`), e o Windows nega delete de
  imagem mapeada em memória com EPERM para sempre, não é questão de esperar.
  A troca agora acontece em dois tempos. Primeiro, ainda dentro do processo e
  com rollback: o exe em uso sai do caminho com um **rename** (o Windows
  permite) para `GoLiveBypass.exe.old` e o baixado entra no lugar — se o novo
  não entrar, o antigo volta, porque é melhor seguir na versão atual que ficar
  com atalho quebrado. Segundo, o relançamento: um helper externo (`.bat`
  disparado por `wscript`, sem janela) espera o processo velho morrer de
  verdade — a sonda é o próprio delete do `.old`, que o Windows recusa enquanto
  a imagem roda — antes de abrir o exe novo, sem corrida contra o lock de
  instância única ("fecha mas não abre"); ao fim limpa a sobra `.old` e a si
  mesmo. O conteúdo do `.bat` é 100% ASCII com os caminhos chegando como
  argumento e o `.vbs` vai em UTF-16 com BOM: o cmd lê `.bat` no codepage OEM e
  o wscript lê `.vbs` como ANSI, então caminho embutido no conteúdo embaralharia
  para qualquer usuário com acento no nome (João, Conceição — público majoritário
  do projeto). Esgotadas as esperas, o helper lança mesmo assim, e a falha de
  instalação passou a mostrar um diálogo dizendo que a versão atual segue
  funcionando e onde baixar manualmente — em vez do silêncio do relato ("clico
  para atualizar, e nada acontece"). No caminho do AppImage, o `close` da janela
  agora respeita a marca de quit-por-update (era a causa latente do mesmo
  "fecha mas não abre" lá), e o Tor embutido fica de propósito rodando durante a
  troca: o processo novo o adota pela porta 9060 e o gateway nunca cai. Testes:
  `tests/updater-replace.test.ts` (troca, sobra de update anterior, rollback,
  limpeza no boot, conteúdo dos helpers sem disparar nada de verdade).

- **"Falha ao injetar" em cliente paralelo (Vesktop/Equibop/Legcord) sem dizer o motivo real**
  ([#123](https://github.com/bezumiya/GoLiveBypass/issues/123),
  [#130](https://github.com/bezumiya/GoLiveBypass/issues/130),
  [#132](https://github.com/bezumiya/GoLiveBypass/issues/132),
  [#133](https://github.com/bezumiya/GoLiveBypass/issues/133)): quatro relatos do mesmo
  padrão — "patch direto falhou (motivo no aviso acima)" — mas o "aviso" só ia para o
  console, nunca para o relato automático de bug (`--- logs ---` sempre vazio), obrigando
  diagnóstico manual toda vez. Causa raiz encontrada: Equicord e Vencord são forks
  **diferentes** — o build do Equicord só empacota `dist/equibop.asar` (o cliente dele), o
  do Vencord só `dist/vesktop.asar` (o dele); nenhum dos dois gera o `.asar` do outro. Quem
  tem o Vesktop instalado (comum: gente que usa só o Vesktop, sem Discord oficial) mas está
  com um checkout Equicord (a escolha mais comum) sempre batia nessa parede — e a mensagem
  antiga ("rode `pnpm build` e tente de novo") era **enganosa**: nenhum `pnpm build` nesse
  checkout jamais geraria `vesktop.asar`. Legcord é um projeto à parte (não é fork de
  nenhum dos dois) e tinha o mesmo problema. Agora o instalador (`.ps1` e `.sh`) detecta o
  mod do checkout (`Get-CheckoutMod`/`checkout_mod`, já existente) e, se o par mod×cliente
  não bate, explica exatamente isso — com o texto chegando de verdade no relato automático
  de bug (o `.ps1` agora devolve o motivo real em vez de "no aviso acima"). Teste de
  regressão novo: `tests/test-parallel-client-mismatch.sh` (dash/debian, 10 asserções) e
  validação funcional ao vivo do `.ps1` numa VM Windows (5 cenários: mismatch detectado,
  sucesso normal, build realmente faltando, cliente desconhecido, e a checagem de mod).

- **Aviso quando a proxy manual configurada está permanentemente quebrada**
  ([#134](https://github.com/bezumiya/GoLiveBypass/issues/134), "loading infinito
  mesmo dando control r"): com uma saída manual (`settings.proxy`) configurada
  mas recusando a conexão em toda tentativa (visto no relato: SOCKS5 recusando
  a autenticação, `etapa=auth`), o app já caía para Tor/gratuitas
  automaticamente — mas sem avisar a pessoa, que ficava dando Ctrl+R e
  reabrindo o Discord tentando "consertar" algo que só uma troca da própria
  proxy resolveria. **Ctrl+R não ajuda nesse caso**: ele só recarrega a
  página (renderer), não o processo principal onde o roteador roda — a
  saída manual quebrada continua sendo a preferida a cada abertura nova.
  Agora, depois de 2 falhas seguidas do probe em segundo plano, um banner
  avisa que a proxy configurada não respondeu, que o app está usando uma
  saída automática por baixo, e que reiniciar não resolve — é preciso
  checar o endereço/usuário/senha em Configurações. Contador por processo
  (uma resposta boa zera), banner uma vez só por sessão.

### Plugin Vencord/Equicord (`goLiveBypass/native.ts`)
O plugin é uma implementação separada do bypass (não gerada a partir de
`standalone/golivebypass.js`, arquitetura própria: patches de webpack +
roteador local + IPC com o renderer). Repetia o padrão da
[#37](https://github.com/bezumiya/GoLiveBypass/issues/37) — nenhuma das
mitigações de estabilidade das versões recentes tinha chegado até ele. Esta
rodada portou as duas mais críticas, adaptadas à arquitetura do plugin (não
uma cópia mecânica do standalone):
- **Rotação de circuito do Tor não derruba mais o gateway** (porte do
  [#122](https://github.com/bezumiya/GoLiveBypass/issues/122)): `isTorProxy()`
  identifica quando a saída ativa é um Tor local (auto-detectado ou digitado
  à mão no campo Proxy) e dá a ela prazo bem mais largo no trafego vivo
  (`TOR_RELAY_TIMEOUT_MS`, 30s) e no batimento (`TOR_HEARTBEAT_TIMEOUT_MS`,
  informativo — nunca troca nem descarta a saída). Antes, qualquer saída
  (Tor incluído) usava os prazos curtos pensados para proxy gratuita, e uma
  falha de probe durante a construção de um circuito novo (a cada ~10min)
  trocava de saída ou reconectava o gateway à toa.
- **Reload de sessão bloqueada não derruba mais uma call/transmissão em
  andamento**: `retryWithProxy` recarregava a janela do Discord **sem
  nenhuma verificação** sempre que o servidor continuava bloqueando o vídeo
  — reconectar o gateway no meio de uma call trava o motor de vídeo até um
  Ctrl+R manual (confirmado ao vivo no standalone, issue #129/#131, mesmo
  motor de vídeo dos dois lados). Agora um hook em
  `session.defaultSession.webRequest` observa quando um websocket de mídia
  (`*.discord.media`) abre — se houver um recente (call/transmissão em
  andamento, janela de 20min), o reload não acontece e a pessoa recebe um
  toast explicando em vez de ter a call encerrada por baixo do pé.
- **Detecção do Tor (auto ou manual) até 10x mais rápida**: achada testando
  ao vivo numa VM — o Tor configurado à mão (ou auto-detectado) usava a
  mesma função de teste da saída gratuita (`measure`, duas requisições HTTP
  completas em série: trace da Cloudflare + checagem do gateway), com prazo
  curto pensado para vencer a corrida do gateway (2,5s). Contra um Tor são
  mas não instantâneo isso reprovava a saída — visto ao vivo: Tor
  respondendo fora do plugin, `measure()` ainda assim estourando o prazo
  dentro dele, e a sessão caindo para uma saída gratuita aleatória com o Tor
  perfeitamente saudável do lado. `torReachable()` novo faz só o handshake
  TLS até o gateway (o único host que decide o bloqueio) com prazo bem mais
  largo; `torCountry()` novo faz a checagem de país à parte, com prazo curto
  e best-effort (não filtra se não responder a tempo — melhor destravar
  agora que ficar preso num geo-check inconclusivo). Confirmado ao vivo: o
  proxy Tor manual, que antes falhava e caía para uma saída gratuita da
  Coreia do Sul, passou a responder em ~1,1s.

Fora do escopo desta rodada (documentado como trabalho futuro): o plugin ainda
não expõe um seletor `routeMode` equivalente ao da GUI. Campo vazio continua
significando automático (Tor detectado → gratuitas → direto), mas um Tor local
digitado explicitamente agora é estrito e nunca vaza para essas alternativas.
Também ficaram de fora o **alarme de "gateway zumbi"** do beta 3 (#145), o **pill de
recuperação + probe** do beta 4 (#149) e o **revive automático** do beta 6
(#153 — detecção de dispatch starve + close 4000 + escada até reload): no
plugin eles sairiam mais precisos (o renderer enxerga o socket do gateway, o
timestamp da última mensagem e o decompress sem CDP) — o pill e o close do ws
são quase diretos lá — mas o porte não entrou neste ciclo; o plugin segue sem
nenhum deles até o próximo. A recuperação nativa de vídeo da #164 também fica
fora do plugin nesta rodada: ela depende do preload de sessão no processo
principal, do world isolado 999, dos stats inbound/outbound de `discord_voice` e
do pareamento temporal com o websocket RTC específico da stream; o plugin tem
IPC/patches próprios e precisa de um porte manual que preserve as mesmas guardas
(sem demanda positiva nunca age; com demanda positiva o target zero é apenas
diagnóstico; a call principal nunca fecha; no máximo um close direcionado antes
do fallback manual), nunca de uma cópia literal do standalone.

O observador CDP `Network`, o parser ETF `MAP_EXT` e o controlador de ações por
target/geração da beta 13 também não foram copiados para o plugin: essa via não
injeta um app principal Electron próprio e já executa patches dentro do renderer,
portanto precisa observar o websocket por sua arquitetura nativa. A regra
`gw.rajada_tor` não tem equivalente direto — o plugin não implementa a janela
de rajadas do standalone, mas seu heartbeat Tor permanece informativo e o Tor
manual estrito agora também bloqueia reservas/DIRECT no tráfego vivo.

**Pendência da regra de sincronização (seção 4 do AGENTS.md):** o aviso de
proxy manual quebrada da issue #134 (ver acima, nesta mesma versão) só foi
implementado no standalone/GUI até agora — o plugin tem o mesmo padrão de
falha silenciosa em `pickExit()` (loga em `history`/arquivo, nunca mostra
`showToast`) e merece o mesmo aviso, adaptado ao mecanismo de toast dele.
Não portado nesta rodada por escopo/tempo; fica para a próxima.

## [1.1.11] - 2026-08-29

Hotfix de estabilidade do ciclo 1.1.10: o bypass agora **sobrevive ao reboot**
de verdade (sem botão verde de novo), o Tor não derruba mais o gateway nas
rotações de circuito, e os instaladores de linha de comando voltam a
funcionar de ponta a ponta.

### Adicionado
- **Re-injeção automática no boot (`autoInject`)**: uma flag gravada nas
  configurações lembra que o bypass estava ativo. No boot, se a injeção não
  estiver no disco (o quit limpo a restaura), a GUI reativa sozinha — sem
  esperar o clique no botão verde. Zerada apenas quando o usuário desativa
  explicitamente. No modo tor, espera o daemon subir antes de injetar.
- **`diagnostico.ps1`**: coletor de boot/autostart para o Windows (somente
  leitura, proxy nunca impressa): Run key com detecção de caminho morto,
  tarefas agendadas, processos/portas, tails de log, eventos de erro, AV de
  terceiros e estado de injeção. Salva um `.txt` no Desktop para o suporte.
- **`COMO-INSTALAR.md` dentro do zip do plugin**: o `goLiveBypass-vencord.zip`
  sai com as instruções junto dos 3 arquivos fonte, e o card de conflito da
  GUI + os avisos dos CLIs apontam para o tutorial completo do README.

### Corrigido
- **O bypass apagava a si mesmo a cada reboot**: o `revertOrphanedInjection`
  revertia a injeção NOSSA e INTACTA sempre que o PC desligava sem quit
  limpo — no Windows ela é autocontida (stub + patcher + settings dentro do
  asar) e funcionava sozinha. Agora só reverte quando os arquivos internos
  quebrarem de verdade; no Linux ela persiste enquanto o patcher existir no
  `INSTALL_DIR`.
- **Trocar de modo no seletor não chegava ao runtime no Windows**
  ([#121](https://github.com/bezumiya/GoLiveBypass/issues/121)): o
  settings.json dentro do asar só era reescrito na ATIVAÇÃO — o bypass
  rodava no modo velho atravessando reinícios do Discord, e com a lista
  gratuita morta o fallback varria só as portas clássicas do Tor e perdia o
  daemon da GUI na 9060 (gateway direto, IP BR). Agora a troca reescreve a
  injeção na hora (com aviso de que vale no próximo start) e o fallback
  começa pelo `torAddr` gravado.
- **Rotação de circuito do Tor derrubava o gateway no modo tor**
  ([#122](https://github.com/bezumiya/GoLiveBypass/issues/122)): o batimento
  de 4s marcava a saída única como morta durante a construção do circuito
  novo (5-30s) e o relay abortava em 2.5s — janelas de minutos (no log do
  relato, 30 e 57 min) sem gateway. Batimento agora é informativo no modo
  tor e o relay usa 30s, atravessando a construção do circuito.
- **EBUSY ao ativar com o Discord recém-fechado**: o retry do
  rename/remove era passivo — handle de processo vivo não some com espera.
  As primeiras tentativas re-executam o kill do Discord; as demais aguardam
  o SO liberar (antivírus/indexador).
- **Autostart do Windows quebrado para usuários do portable**: a Run key era
  gravada com o exe EXTRAÍDO do `%TEMP%` (o portable se auto-extrai a cada
  execução) — limpou o temp, o boot falhava em silêncio com o checkbox
  marcado. Agora grava o exe original (`PORTABLE_EXECUTABLE_FILE`) e se
  auto-cura a cada abertura. O Tor do logon também não abre mais janela de
  terminal (wrapper VBS via wscript).
- **Seletor de Discords com checkboxes vazios e injeção com `Path` nulo** no
  instalador: `Get-PatchTargets` tratava strings como objetos (`.Flavour`
  dava `$null`) — e uma regressão minha stringificou os objetos do
  standalone, que já estavam certos. Ambos restaurados com o formato certo
  de cada `Get-DiscordResources`.
- **Instalação nova pela linha de comando falhava no injector**: o
  `--location` mandava `...\Discord\app-1.0.x` ao instalador do
  Vencord/Equicord, que espera a raiz (`...\Discord`) — o `.sh` do Linux já
  mandava certo. Relato de usuário com o print do
  `EquilotlCli` rejeitando o caminho.
- **Falha de injeção sem detalhe** ([#120](https://github.com/bezumiya/GoLiveBypass/issues/120)):
  o "Falha ao injetar em algum dos Discords escolhidos" agora carrega o
  alvo e o código de saída no relato automático.
- **Bug report mentia o modo no Windows**: `routeModeDisco` lia a
  preferência da GUI, não o que o runtime vai ler (o settings dentro do
  asar injetado) — divergência GUI×runtime agora é visível no relato.

## [1.1.10] - 2026-08-29

### Adicionado
- **Versão visível na UI**: número da versão agora aparece no header
  (`Go Live · Brasil · v1.1.9`), no título da janela (`GoLiveBypass
  v1.1.9`) e no tooltip + label do menu da bandeja do sistema.
  ([#93](https://github.com/bezumiya/GoLiveBypass/pull/93))
- **Toggle "Avisar sobre atualizações"**: switch na UI (mesmo padrão do
  "Iniciar com Windows") + checkbox no menu da bandeja. Quando
  desativado, o app não chama `checkForUpdatesAndNotify` nem exibe o
  diálogo de update-downloaded. Persistido em `settings.json` como
  `autoUpdate: boolean` (default `true`; settings corrompido → `true`
  pelo fallback seguro).
  ([#93](https://github.com/bezumiya/GoLiveBypass/pull/93))
- **Fallback para Tor em modo `gratuitas`**: quando a lista de
  `proxyList.txt` morre toda (`pickFreeExit` retorna null), o bypass
  agora tenta o Tor local como fallback antes de cair para saída
  direta. Antes, lista morta em modo `free` significava "load infinito"
  no Discord (gateway conectava direto pelo IP BR). Fecha
  [#85](https://github.com/bezumiya/GoLiveBypass/issues/85).
  ([#86](https://github.com/bezumiya/GoLiveBypass/pull/86))
- **Startup do Windows portable funcional**: o "Iniciar com Windows"
  agora grava em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
  via `reg.exe`, com aspas para suportar caminhos com espaço (`C:\Program
  Files\`) e arg `--hidden` para subir só na bandeja. Antes o
  `app.setLoginItemSettings` do Electron retornava sucesso silencioso
  mas nada acontecia (delega ao instalador Squirrel/MSI, que não existe
  em portable). Linux `.desktop` e macOS `setLoginItemSettings`
  preservados. Fecha
  [#84](https://github.com/bezumiya/GoLiveBypass/issues/84).
  ([#86](https://github.com/bezumiya/GoLiveBypass/pull/86))
- **Escolha de qual Discord patchear na TUI e no CLI**: com mais de uma
  instalação (Discord oficial, PTB, Canary, Vesktop, Equibop, Legcord), os
  quatro instaladores agora perguntam quais recebem o patch — um, vários ou
  todos — em vez de patchear tudo sem avisar (standalone) ou delegar a
  escolha ao instalador do próprio mod, que só patcheia um e não conhece
  clientes paralelos (plugin). Multi-select estilo checkbox no menu (Espaço
  marca, `a` marca todos) e entrada textual (`1,3`, `2-4`, `t`) em terminal
  pequeno. Com uma instalação só, nada muda; `-Yes`/sem TTY continuam
  agindo em todos (a GUI não é afetada). A detecção de clientes paralelos
  agora existe também no Windows.

### Corrigido
- **Modo de roteamento da GUI era ignorado no Linux** (`routeMode` nunca
  chegava ao runtime): o `readNetMode()` da GUI tem default **virtual**
  `tor` — mostra Tor sem gravar nada — e o `linuxActivate` chamava o
  script standalone só com `--yes`/`--proxy`, nunca passando o modo. O
  `saveTorAddr()` criava o `settings.json` só com `torAddr` e o
  `install_patcher` regravava o arquivo preservando `routeMode` só se já
  existisse. Resultado: o runtime injetado nascia no default `auto` e, no
  `auto`, o probe do Tor contra `discord.com` é recusado pela Cloudflare
  (`tls alert handshake failure` com exit Tor), então `detectTor()`
  falhava com o Tor saudável na 9050 e o bypass caía no pool de
  **proxies gratuitas** — exatamente o log da
  [#108](https://github.com/bezumiya/GoLiveBypass/issues/108) ("22
  candidatas", saída `socks5://193.25.215.182`), com a GUI jurando que
  estava em Tor. Agora, com defesa em profundidade: a GUI materializa
  `routeMode`/`torAddr` no settings.json compartilhado **antes de toda
  ativação** (escrita atômica por merge, `updateSharedSettings`, que
  todas as preferências da GUI usam); o modo também viaja por argv
  (`--net-mode`/`--tor-addr`, novos, com `--tor` retrocompatível) e o
  script grava o que vier na flag por cima do arquivo — imune a escritor
  antigo/terceiro que regrave o settings.json sem a chave. A TUI do
  standalone também grava o modo explícito em toda escolha (a opção
  "gratuitas" não gravava `routeMode: free` e o CLI puro herdava
  `auto`). No runtime, o probe de um endereço Tor passou a provar o
  túnel com handshake TLS até o gateway (`gateway.discord.gg`) em
  qualquer modo — o que o `auto` prometia ("Tor local se houver") volta
  a valer mesmo com a Cloudflare na frente. Observabilidade pra drift
  futuro: a primeira linha do log do bypass agora diz o modo efetivo
  (`modo de roteamento: tor (settings.json)`), o `--status --json`
  reporta o `routeMode` do disco, e o bug report inclui
  `routeModeDisco` (o modo que o runtime vai ler, não só o do seletor).
  O fluxo Windows/macOS não muda (já materializava o modo dentro do
  app.asar injetado). Fecha
  [#108](https://github.com/bezumiya/GoLiveBypass/issues/108).
- **Preferência "Avisar sobre atualizações" zerava a cada ativação no
  Linux**: o `autoUpdate` da GUI vive no mesmo `settings.json`
  compartilhado, e o heredoc do `install_patcher` regravava o arquivo
  com um conjunto fixo de chaves, apagando a preferência. Agora a chave
  é preservada na regravação (e o merge da GUI nunca mais escreve
  subsets parciais).
- **`--uninstall`/`--restore` abortavam no meio com Tor do sistema**: o
  `remove_tor` rodava `systemctl --user disable --now
  golivebypass-tor.service` sem `|| true` — quando a unit não existe
  (o usuário usa o Tor da distro na 9050, não o embutido), o erro de
  "unit does not exist" tripava o `set -eu` e o script saía com código
  ≠ 0 antes do fim. A GUI recebia o erro e mostrava como mensagem as
  últimas linhas do stderr — que eram o ruído inofensivo de
  `LD_PRELOAD` (`ERROR: ld.so: ... cannot be preloaded`) típico de
  distros imutáveis (Bluefin/Bazzite), o famoso `Error occurred in
  handler for 'deactivate'`. Os `systemctl` agora toleram ausência da
  unit, e a GUI filtra o ruído `ld.so` do stderr antes de compor a
  mensagem de erro.
- **`Set-RunKey` apagava todas as entradas de inicialização do usuário**: no
  provider de registro do PowerShell (ao contrário do de arquivos),
  `New-Item -Path <chave> -Force` numa chave que **já existe** apaga a chave e
  recria vazia. Como o `Set-RunKey` do instalador e do standalone chamava isso
  em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` antes de gravar o
  `GoLiveBypassTor`, toda execução limpava o startup da máquina (Spotify,
  Steam, Discord…) e deixava só a nossa entrada. Passava despercebido porque os
  poucos apps que reescrevem a própria entrada a cada abertura (como o Docker
  Desktop) reaparecem sozinhos, e porque a chave `StartupApproved` — que a tela
  "Inicializar" do Windows lê — não é tocada e continua listando tudo, então a
  lista da interface parece intacta. Agora a chave Run só é criada se realmente
  faltar.
- **Refresh do Tor em modo `tor` segurava o gateway por até 12s** quando o
  daemon oscilava: `refreshExit` chamava `detectTor()` com timeout de 6s
  para o probe + 6s para `exitCountryTorCached`. Em modo `tor` o bypass
  recusa saída direta (vazaria IP BR), então o Discord ficava preso em
  "load infinito" até o refresh terminar. Agora o refresh usa probe curto
  (3s) e o `currentExit` espera o refresh terminar em vez de recusar na
  hora. ([#87](https://github.com/bezumiya/GoLiveBypass/issues/87),
  [#89](https://github.com/bezumiya/GoLiveBypass/pull/89))
  - Nota: o fix já estava aplicado em `main` antes desta versão (cherry-pick
    manual, sem o commit formal do PR). Esta entrada apenas documenta a
    equivalência com o upstream.
- **Serviço do Tor embutido quebrava no boot do Linux** com `status=127`
  em distros com libevent recente (Arch, Fedora 40+): o bundle
  `tor-expert-bundle-13.5` foi compilado contra uma libevent 2.1 que ainda
  exporta `evutil_secure_rng_add_bytes` (removido em versões mais novas), e
  o `ld.so` resolvia para a libevent do sistema, fazendo o daemon abortar
  antes de subir. O `golivebypass-installer.sh` e o `golivebypass-standalone.sh`
  agora gravam `Environment=LD_LIBRARY_PATH=$TOR_LIBDIR` na unit do
  systemd (user e system) e exportam a variável nos fallbacks `nohup`, e a
  GUI Electron (que já fazia o mesmo em `main.ts`) continua o
  comportamento. O `tor` da porta 9060 agora sobe limpo no logon.
- **AppImage no Linux: `.desktop` de autostart apontava para o mountpoint
  temporário** (`/tmp/.mount_GoLiveXXX/golive-gui`) que some junto com o
  AppImage desmontado. O helper `realExecPath()` em `startup.ts` agora
  prioriza a env `APPIMAGE` (definida pelo runtime do AppImage) quando
  ela existe, garantindo que o `Exec=` do `.desktop` em
  `~/.config/autostart/golivebypass.desktop` aponte para o `.AppImage`
  real no disco.
- **Standalone Windows falhava ao substituir Vencord/Equicord** com
  `Cannot create a file when that file already exists`: nesses estados o
  `_app.asar` (backup do original feito pelo mod) já existe, e o fluxo só
  chamava `Remove-Injection` para o estado `OutroMod`. O `Rename-Item
  -Force` do `Install-Injection` não sobrescreve destino existente no
  Windows (`-Force` só afeta atributos escondidos). Agora o
  `Install-Injection` restaura o original antes de renomear, cobrindo
  também corrida com o updater entre a checagem de estado e a injeção.
  Fecha [#103](https://github.com/bezumiya/GoLiveBypass/issues/103).
- **Instalador/standalone quebravam com caminho nulo e viravam issue
  falsa no GitHub**: funções utilitárias (`Test-DiscordResourcesReady`,
  `Get-InjectedPath`, `Save-Text`, `Find-Checkout*`, `Install-Patcher`)
  passavam variáveis não inicializadas para `Join-Path`/`Split-Path`/
  `Test-Path`, estourando `Não é possível associar o argumento ao
  parâmetro 'Path' porque ele é nulo` — e o filtro de auto-report só
  reconhecia a mensagem sem acentos, então esse erro de ambiente abria
  issue como se fosse bug. Agora há checagens defensivas de `$null`/
  string vazia nas funções de resolução de caminho, fallback para
  `$USERPROFILE\AppData\Local` e `[IO.Path]::GetTempPath()`, o
  `Install-Patcher` do standalone baixa o `golivebypass.js` do GitHub
  quando rodado via `irm | iex` (sem `$PSScriptRoot`), e o
  `Test-ShouldReport` aceita as variantes acentuadas (PT-BR e EN).
  Fecha [#99](https://github.com/bezumiya/GoLiveBypass/issues/99).
  ([#107](https://github.com/bezumiya/GoLiveBypass/pull/107))
- **Cold start no modo `gratuitas` nascia direto (IP bloqueado)**: com listas
  públicas instáveis, as candidatas não ficavam prontas dentro do prazo de
  12s e a 1ª conexão do gateway saía direta — sessão bloqueada + 2 reloads
  (o "carregando infinitamente" da #98). Agora, estourado o prazo com o
  cache frio (sem saídas validadas em `state.json`), o bypass tenta o
  fallback do Tor local — o mesmo do #85 — antes do direct; sem Tor,
  comporta-se como antes. Cache quente, modo `tor` e saída manual
  inalterados. Mitiga
  [#98](https://github.com/bezumiya/GoLiveBypass/issues/98).
- **Relatórios de bug do instalador/standalone chegavam sem log nem
  metadata**: o payload usava `includeLogs`, campo que a API nem lê — issues
  como a #94 chegavam com log vazio e sem contexto. Agora o payload segue o
  formato da GUI (`log` + `meta`), com o tipo da exceção, o 1º frame do
  stack e a flag `caminho_8_3` (variáveis gravadas na forma 8.3 curta, tipo
  `C:\Users\CSAR~1`, que deixam de resolver quando a geração de nomes curtos
  está desligada no Windows — a causa provável da #94). O caminho base
  (`LOCALAPPDATA`/`TEMP`) agora é validado de verdade: se a variável existir
  mas não resolver, cai para o caminho canônico do Windows. Mitiga
  [#94](https://github.com/bezumiya/GoLiveBypass/issues/94).

## [1.1.9] - 2026-08-26

### Adicionado
- **TUI estilo OpenCode** nos 4 instaladores de terminal (PowerShell + bash):
  menus com caixas, setas, mouse SGR (Linux) e teclado (Windows). Sem
  dependência externa e sem binário extra. Cai automaticamente para os menus
  `[1]/[2]/[3]` quando o terminal não tem TTY ou `-Yes/--yes` foi passado.
  ([#50](https://github.com/bezumiya/GoLiveBypass/pull/50))
- **Auto-detecção de clientes paralelos** (Equibop, Vesktop, Legcord AUR) no
  instalador de plugin: agora varre `/usr/share`, `/usr/lib`, `/usr/lib64`,
  `/opt` e `~/.local/share`. Antes, só o Discord oficial era detectado.
  ([#50](https://github.com/bezumiya/GoLiveBypass/pull/50))
- **Instalação automática do Tor** nos 4 instaladores e no plugin: baixa o
  Expert Bundle 13.5, confere SHA-256, extrai e registra serviço persistente
  (systemd user/system no Linux, Run key no Windows) na porta 9060. Modo
  "Tor automático" nos menus. ([#48](https://github.com/bezumiya/GoLiveBypass/pull/48))
- **Auto-report de bugs** nos instaladores de terminal: ao falhar, monta
  diagnóstico sanitizado (versão, OS, cauda do log) e faz POST na API de
  bugs. Credenciais e tokens são redacted antes do envio. Erros de uso não
  reportam. ([#50](https://github.com/bezumiya/GoLiveBypass/pull/50))
- **Watchdog do Tor** na GUI: detecta quando o daemon da 9060 morre ou trava
  no meio da sessão e ressuscita o mesmo Tor (sem trocar de saída).
  Aciona após 2 falhas seguidas com heartbeat de 30s. ([#60](https://github.com/bezumiya/GoLiveBypass/pull/60))
- **Saída manual volta sozinha depois de cair**: o batimento tenta a saída
  manual a cada ~90s quando ela está fora (medido: até 48 min fora, voltou
  sozinha). Não tenta durante chamada ou Live em andamento. ([#64](https://github.com/bezumiya/GoLiveBypass/pull/64))
- **Botão "Testar" da GUI** aceita range `host:portaInicial-portaFinal` —
  testando uma porta sorteada do range, igual à ativação. ([#64](https://github.com/bezumiya/GoLiveBypass/pull/64))
- **Checagem de país do exit do Tor** no bypass: ~37 relays Tor são
  brasileiros (0.4% do total) e o servidor do Discord bloqueia Go Live com
  IP BR. Cache de país com TTL de 8 min (1 consulta por circuito, não por
  batimento). Recusa exits em BR e segura o gateway em vez de abrir direto
  pelo IP brasileiro. ([#76](https://github.com/bezumiya/GoLiveBypass/issues/76))
- **Job `release-assets` no CI** (Onda 2 do auto-update): publica 4 assets
  extras na release — `goLiveBypass-vencord.zip` (userplugin Vencord com
  `manifest.json` fixo para sempre baixar a versão mais recente),
  `goLiveBypass-vencord.zip.sha256`, `GoLiveBypass-<ver>-bypass.js` e o
  `.sha256` do bypass. Roda em paralelo com os builds da GUI.
  ([#77](https://github.com/bezumiya/GoLiveBypass/pull/77))

### Corrigido
- **TUI quebrava no cmd/conhost** clássico: a interface aparecia cheia de
  `[48;5;235m` com cursor pulando. Agora habilita VT no stdout via
  `SetConsoleMode(ENABLE_VIRTUAL_TERMINAL_PROCESSING)` ou cai para os menus
  textuais. ([#63](https://github.com/bezumiya/GoLiveBypass/pull/63))
- **3 bugs da TUI nos instaladores Windows** (caixa embaralhada, primeiro
  item pulado). 10/10 testes verdes no harness de `tests/tui-windows/`.
  ([#72](https://github.com/bezumiya/GoLiveBypass/pull/72))
- **`Invoke-CheckUpdate` quebrava** com erro `Write-Yellow`/`Write-Dim`/
  `Write-Green` (cmdlets inexistentes). Trocado por `Write-Host -ForegroundColor`.
  ([#75](https://github.com/bezumiya/GoLiveBypass/pull/75))
- **Serviço do Tor no Windows** rodava como `LocalService` e não conseguia
  escrever em `%LOCALAPPDATA%` — ficava parado. Trocado para Run key do
  usuário (mesmo contexto da GUI), com `Start-Process` para subir o daemon
  na hora. ([#48](https://github.com/bezumiya/GoLiveBypass/pull/48))
- **Banner "Ctrl+R" espúrio** após retorno silencioso para saída manual
  (`gatewayConnCount` ficava em 2+ e disparava o aviso sem motivo). Agora
  a troca zera o contador junto com `gatewayReconexoes`.
  ([#71](https://github.com/bezumiya/GoLiveBypass/pull/71))
- **`tryReturnToManual` violava o AGENTS.md** em modo Tor: trocava Tor →
  manual quando a manual voltava, mesmo o modo `tor` sendo exclusivo.
  Adicionada guarda `if (routeMode === "tor") return;` (mesma proteção de
  `trySwapByRtt` e `stockReserves`). ([#71](https://github.com/bezumiya/GoLiveBypass/pull/71))
- **`isManualAddress` inconsistente com `parseProxy`** para range inválido:
  aceitava `socks5://h:100-50` como porta única 100 mas rejeitava a ativa.
  `tryReturnToManual` ficava preso tentando trocar para uma porta que ele
  mesmo já tinha sorteado. Alinhada a convenção e rejeita `portEnd > 65535`.
  ([#71](https://github.com/bezumiya/GoLiveBypass/pull/71))
- **Auto-report abria issue para erros de uso** (5 issues #65-#69
  desnecessárias): "Cancelado.", "O Discord não fechou", "Ctrl+C cancelou",
  dependência faltando, CLI digitada errada, path errado e mensagens
  equivalentes. Adicionada deny-list em `Test-ShouldReport` (ps1) e
  `should_report` (sh) nos 4 scripts. Bugs reais (bypass, patcher,
  instalador) continuam reportando.
  ([#65](https://github.com/bezumiya/GoLiveBypass/issues/65),
  [#79](https://github.com/bezumiya/GoLiveBypass/pull/79))
- **TUI em `[ "$TUI_COLS" -le 20 ]` com `set -e`** abortava o shell: o
  teste falso retornava 1 e o `tui_menu` nunca era desenhado. Trocado por
  `if ...; then ...; fi; return 0`. ([#50](https://github.com/bezumiya/GoLiveBypass/pull/50))
- **Mouse SGR no `tui_is_interactive`** exigia `-t 1` (stdout) além de
  `-t 0` (stdin), quebrando em pty/emuladores onde o stdout não reporta
  tty. Reduzido para só `[ -t 0 ]`.

### Infraestrutura
- **CI**: novo job `release-assets` publica userplugin Vencord + bypass
  standalone + hashes SHA-256 (Onda 2 do auto-update).
  ([#77](https://github.com/bezumiya/GoLiveBypass/pull/77))
- **Testes**: +9 suites de teste novas
  (`tests/tui-windows/`, `tests/test-auto-update.{sh,ps1,edge.sh}`,
  `tests/test-ci-release.sh`, `tests/test-userplugin-e2e.sh`,
  `golive-gui/tests/torwatchdog.test.ts`,
  `golive-gui/tests/pr64-proxy-url.test.ts`,
  `standalone/tests-pr64/test-{is-manual-address,parse-proxy-range,try-return-to-manual}.js`).
  Harness automatizado para TUI Windows (10/10 verde).
- **Docs**: `docs/auto-update-plugin/00-sumario-executivo.md` e
  `02-plano-auto-update.md` documentam as duas ondas do auto-update.

### Estatísticas
- 15 commits, 5.926 inserções, 33 deleções em 28 arquivos.
- PRs: [#50](https://github.com/bezumiya/GoLiveBypass/pull/50),
  [#48](https://github.com/bezumiya/GoLiveBypass/pull/48),
  [#60](https://github.com/bezumiya/GoLiveBypass/pull/60),
  [#63](https://github.com/bezumiya/GoLiveBypass/pull/63),
  [#64](https://github.com/bezumiya/GoLiveBypass/pull/64),
  [#70](https://github.com/bezumiya/GoLiveBypass/pull/70),
  [#71](https://github.com/bezumiya/GoLiveBypass/pull/71),
  [#72](https://github.com/bezumiya/GoLiveBypass/pull/72),
  [#75](https://github.com/bezumiya/GoLiveBypass/pull/75),
  [#77](https://github.com/bezumiya/GoLiveBypass/pull/77),
  [#79](https://github.com/bezumiya/GoLiveBypass/pull/79),
  [#82](https://github.com/bezumiya/GoLiveBypass/pull/82).
- Issues: [#65](https://github.com/bezumiya/GoLiveBypass/issues/65),
  [#76](https://github.com/bezumiya/GoLiveBypass/issues/76).

## [1.1.8] - 2026-08-22

### Adicionado
- Reporte automático de bugs com logs detalhados e rate limit agressivo
  (PR [#42](https://github.com/bezumiya/GoLiveBypass/pull/42)).
- Modo dev com janela de logs, VPS testável e report de bug na GUI
  (PR [#42](https://github.com/bezumiya/GoLiveBypass/pull/42)).
- Sync-bypass: regenerar `bypass.ts` a partir do `golivebypass.js`
  (PR [#38](https://github.com/bezumiya/GoLiveBypass/pull/38)).

### Corrigido
- Proxy manual/privada não troca por RTT/reserva, só por morte real
  (PR [#38](https://github.com/bezumiya/GoLiveBypass/pull/38)).
- Detectar Discord mesmo com pasta `app-*` incompleta durante update.
- Elevação sem TTY, status honesto e modo dev só em `npm run dev`.
- API: fail-fast no boot — conferir labels do repo alvo antes de subir.

## [1.1.7] e anteriores

Veja o histórico de tags e commits para o que veio antes.
