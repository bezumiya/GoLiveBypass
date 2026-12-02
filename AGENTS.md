# GoLiveBypass — instruções para Codex

## Forma de trabalhar

- Responda em português, de forma direta. Conclua o trabalho solicitado e informe mudanças, validação e limitações reais.
- Prossiga com inspeções, edições reversíveis e verificações necessárias ao pedido. Resolva escolhas rotineiras pelo contexto; pergunte quando faltar uma decisão que altere materialmente o resultado ou autorização para uma ação externa.
- **O mantenedor (`pdl-clay`) é colaborador com permissão de push no repositório de produção (`bezumiya/GoLiveBypass`).** Merge de PR revisado, criação/movimentação de tag da versão pedida, disparo do workflow de release e publicação da release **já estão autorizados** quando o pedido aparece na conversa: não peça confirmação adicional nem pare no rascunho esperando um aval que já foi dado. Merge de PR de terceiro: confira o diff e os checks, comente o que achou e mergeie. Só operações destrutivas fora do pedido (apagar ou sobrescrever release/tag alheia, force-push, reescrever histórico compartilhado, apagar branch remota) pedem autorização explícita.
- **Todo merge — próprio, de terceiro ou de agente — exige revisão de segurança proporcional ao diff (`git diff BASE..HEAD`) antes do merge.** Registre achados e mitigações no PR. Cubra no mínimo: execução de comandos/scripts e interpolação de caminhos (shell/PowerShell), elevação e escopo de privilégio (UAC, sudo, DACL de serviço), download e verificação de integridade, segredos em logs/artefatos/relatos, validação de entrada vinda do Discord/rede/IPC, TOCTOU em arquivos e configuração, e regressões nos caminhos Linux/legados. Risco alto/crítico sem mitigação bloqueia o merge; risco aceito fica documentado na conversa e no PR. A revisão não substitui os testes da mudança.
- Instruções explícitas do usuário prevalecem sobre orientações de skills, respeitando as regras do ambiente. Planejamento, brainstorming, documentos de design e revisões formais devem ser proporcionais à tarefa; não exigir aprovação de plano para toda correção ou edição documental.
- Use skills quando sua finalidade corresponder à tarefa, não por mera coincidência de palavras. Leia referências somente quando necessárias. Se uma skill impedir o avanço, cite o arquivo e a regra exata que causou o bloqueio.
- Preserve alterações existentes do usuário. Um pedido de correção não implica publicação, deploy ou envio de mensagens; siga a autorização já dada sem pedi-la novamente.
- Comece pelo sintoma e pela distribuição afetada. Use `rg` para localizar o caminho executado e leia apenas os arquivos e referências pertinentes. Reutilize validações já concluídas do mesmo código; amplie os testes quando houver mudanças, falhas ou dúvidas concretas.

## Arquitetura e arquivos

A arquitetura atual da GUI Windows/Linux é **WireGuard por aplicativo**: todo o tráfego do Discord usa o túnel, o restante do computador mantém sua rede normal e o `app.asar` permanece vanilla. Proxy/PAC, Tor e injeção são caminhos legados ainda presentes no repositório. Não aplicar as premissas de mídia direta do legado ao WireGuard; não presumir paridade de macOS, plugin e standalone com a GUI.

No plugin Windows, `automaticStreamTunnel` vem ligado por padrão e respeita a escolha explícita de desligá-lo: inicia o túnel próprio antes de transmitir (`STREAM_CREATE`) ou assistir (`STREAM_WATCH`), inclusive após reabrir o Discord, usando a configuração salva sem ativação manual no painel. Pausa após todas as conexões de live solicitadas ficarem prontas, sem relançar o Discord. Essa troca é uma exceção ao transporte contínuo; não é split-tunnel exclusivo de vídeo e não se aplica à GUI ou ao Linux.

Quando a preparação inicia o túnel, o renderer retoma o gateway preservando a sessão e aguarda `CONNECTION_RESUMED`/`CONNECTION_OPEN` antes de enviar a solicitação da live. Serviço WireSock em execução e esperas fixas não substituem essa confirmação; probes continuam apenas diagnósticos.

| Área | Onde começar |
| --- | --- |
| GUI Electron/TypeScript/Vite | `golive-gui/package.json`, `golive-gui/electron/main.ts` |
| WireSock Windows e prova de rota | `golive-gui/electron/wiresock.ts`, `route-proof.ts`, `discord-scope-proof.ts` no mesmo diretório |
| Linux e standalone | `golive-gui/electron/linux-helper.ts`, `standalone/golivebypass-standalone.sh` |
| Proton e geração de perfil | `golive-gui/electron/proton.ts`, `tools/proton-confgen/` |
| Plugin Vencord/Equicord WireGuard | `goLiveBypass/vpn-controller.ts`, `vpn-windows.ts`, `vpn-linux.ts`, `vpn-proton.ts`, `native.ts`; instaladores em `installer/` |
| Cliente macOS standalone | `golive-gui-mac/package.json`, `golive-gui-mac/src/main/main.ts`; helper root em `src/main/privileged/` |
| Proxy legado e standalone | `standalone/golivebypass.js`, `standalone/golivebypass-standalone.sh` |
| API de suporte | `api/README.md`, `api/` |
| Releases e atualizações | `.github/workflows/build-gui.yml`, `golive-gui/electron/updater*.ts`, `CHANGELOG.md`; macOS em `.github/workflows/release-macos.yml` e `golive-gui-mac/scripts/release-*.mjs` |

## Invariantes

- Preserve o isolamento por aplicativo e a restauração da rede. No Windows/Linux, probes de IP, HTTP e telemetria são apenas diagnóstico nos logs: não bloqueiam ativação, não exibem aviso nem derrubam o Discord. Estado ativo indica túnel/processo iniciados, não prova geográfica de saída. Não ampliar o filtro para todo PowerShell ou para a máquina inteira.
- No Linux, a senha do sudo é pedida **uma vez por operação**: nas operações que a GUI conduz quem responde é a janela (`GOLIVE_SUDO_UI=1`), com o arquivo 0600 aproveitado pelos spawns e apagado no fim; a validação nunca pode usar `sudo -k` — ele descarta o ticket e a escalação deixa de ser lembrada (sudo 1.9; sem tty o ticket é por processo pai e não cruza spawns). Checagens que não exigem root vêm antes de pedir a senha e probes/watchdogs seguem sem prompt.
- No Linux, o device WireGuard tem dois modos: módulo do kernel quando disponível e `wireguard-go` (usuário, empacotado no AppImage por `npm run build:wireguard-go`) quando o kernel em execução está sem a árvore de módulos. O modo de usuário exige `/dev/net/tun` com o driver `tun` e mantém o mesmo namespace, `wg`/socket UAPI e ciclo de vida (pidfile + log); nada é carregado no kernel do host. O plugin Vencord/Equicord não compartilha esse motor.
- O plugin Vencord/Equicord tem transporte WireGuard/WireSock autônomo, Windows x64 e Linux x64, com estado em `GoLiveBypass/plugin-vpn`; não depende da GUI, não compartilha estado do standalone e recusa assumir ou parar um WireSock externo. A migração do plugin não autoriza alterações no standalone.
- Os instaladores do plugin (`installer/*`) entregam o **zip da release**, com SHA-256 publicado conferido antes de extrair — não as fontes soltas da `main`, que pode estar atrás da tag da linha beta. `--plugin-source` e um checkout ao lado do script continuam vindo do disco. A linha é **beta**: os dois instaladores avisam isso e convidam a reportar bug. O standalone segue pausado por bloqueio próprio em `standalone/`.
- `golive-gui/electron/bypass.ts` é gerado de `standalone/golivebypass.js`: nunca editar à mão. Após alterar a fonte, execute `npm run sync-bypass` em `golive-gui/`.
- Em mudanças de estabilidade, timeouts, probes ou troca de saída, avalie GUI, standalone e plugin. Porte o comportamento onde aplicável; documente lacunas no `CHANGELOG.md`, sem copiar mecanicamente arquiteturas distintas.
- Toda versão com sufixo de prerelease deve ser publicada como **prerelease**, nunca como latest. Canal estável não recebe beta nem downgrade. Consulte a skill de release antes de preparar/publicar versões.
- O cliente macOS (`golive-gui-mac/`) é um app Electron **standalone** com helper root e split-tunnel por IP — no macOS não há filtro por processo sem Network Extension; não presumir paridade com a GUI Windows/Linux. As releases macOS usam a tag `macos-v<versão>`, assets `GoLiveBypass-macos-<versão>-universal.dmg` + `.sha256` e **só** saem pelo workflow `release-macos.yml` (`golive-gui-mac/scripts/release-mac.mjs`), que publica com `make_latest: false` e falha se `/releases/latest` mudar: nenhuma release macOS pode virar a latest do repositório, da qual dependem o updater estável do Linux e o catálogo do site/API. O `proton-confgen` do macOS é compilado de `tools/proton-confgen` com manifesto; não commitar o binário.
- Toda tag/release beta da produção deve partir de uma árvore que contenha o código do plugin compatível com a versão anterior suportada — **nunca de uma tag GUI-only**. Antes de subir `goLiveBypass-vencord.zip`, execute a regressão de archive/required files (`tests/test-plugin-update-archive.mjs`) e, **enquanto beta16 for suportada**, confirme `bug-report.ts` e `vpn-snapshot-worker.ts` no zip; valide também o SHA-256 publicado, `prerelease=true` e `latest=false`. Arquivo ausente **bloqueia** a publicação: corrija a árvore/artefato, nunca contorne relaxando o updater.
- Diferencie fatos observados de hipóteses. Histórico de issues não substitui código atual ou reprodução; não atribua upload travado ao endpoint gratuito sem investigar.
- **A fila de issues é o repositório de produção `bezumiya/GoLiveBypass`**, destino dos relatos da API (`GITHUB_REPO`). `pdl-clay/GoLiveBypass` é o fork de trabalho/teste: não tratar suas issues como fila de produto nem abrir, comentar ou fechar relatos lá. Investigação, comentário de causa/solução e fechamento acontecem na issue de `bezumiya/GoLiveBypass`; confira antes se o mesmo sintoma já tem issue aberta lá e referencie-a em vez de duplicar.

## Skills do projeto

Escolha a skill pela operação solicitada. Leia seu `SKILL.md` antes de agir e carregue referências adicionais apenas quando o procedimento exigir. Não carregue todas as skills em toda tarefa.

| Tarefa | Skill e escopo |
| --- | --- |
| Ativação, tráfego, upload, login/plano Proton ou isolamento | [golive-network](.agents/skills/golive-network/SKILL.md): WireGuard/WireSock, Linux, Proton e diagnóstico por sintoma |
| Proxy/PAC/Tor, injeção ou recuperação gateway/RTC | [golive-legacy](.agents/skills/golive-legacy/SKILL.md): fonte standalone, sincronização da cópia gerada e plugin independente |
| Versão, build de distribuição, beta/estável ou updater | [golive-release](.agents/skills/golive-release/SKILL.md): preparação/publicação, conferência de artefatos e canais, roteiro E2E e avisos Discord |
| Operar ou testar na VM Windows | `windows-vm-control`: transporte SSH/FAT, GUI e coleta de evidências; combine com a skill do subsistema testado |

As três skills `golive-*` são versionadas em `.agents/skills/`. A skill `windows-vm-control` é local à máquina: nesta instalação fica em `/home/pdl/.codex/skills/windows-vm-control/SKILL.md`. Em outra sessão/máquina, resolva sua localização pelo catálogo disponível; não presuma que esteja no Git. Use o `scripts/vmctl.sh` relativo à pasta da skill, por caminho absoluto.

Para avisos de release, a skill `golive-release` inclui `scripts/discord-announcement.mjs`: gera prévia por padrão, `--copy` prepara envio manual e `--send` usa webhook configurado. Preparar um aviso não equivale a enviá-lo; conta, canal e autorização de anúncio devem estar definidos na conversa. Não armazene credenciais nem IDs de destino não confirmados neste arquivo.

Em tarefas longas de release/VM, mantenha um registro curto de commit/versão, artefatos e hashes, run/tag, transporte/share, evidências concluídas e próxima ação. Ao retomar, confira o estado atual antes de repetir builds, publicações ou operações na VM. Procedimentos detalhados e armadilhas ficam nas skills.

## Validação

Execute a menor verificação que cubra o comportamento alterado. Confira os scripts atuais antes de usá-los:

| Mudança | Comando e diretório |
| --- | --- |
| GUI/lógica TypeScript | `npm test -- tests/<arquivo>.test.ts` em `golive-gui/`; `npm test` para mudanças transversais |
| Compilação da GUI | `npm run compile` em `golive-gui/` (inclui sync, helper Go, TypeScript e Vite) |
| Tipos do processo principal (`electron/`) | `npm run typecheck:electron` em `golive-gui/` (o `tsc` padrão só cobre `src/`) |
| Fonte do bypass legado | `npm run check-bypass` em `golive-gui/`, após sync, e regressões pertinentes de `tests/` |
| Shell standalone | `bash -n standalone/golivebypass-standalone.sh` na raiz, além do teste comportamental pertinente |
| API Go | `go test ./...` em `api/` |
| Helper Proton Go | `go test ./...` em `tools/proton-confgen/` |
| Cliente macOS | `npm test` em `golive-gui-mac/` |
| Documentação/skills | Verificar links, frontmatter e `git diff --check`; dispensar build do app |

Leia scripts de teste antes de executar os que operam Discord, VM, rede ou serviços. Testes unitários não comprovam roteamento real; quando não houver validação na plataforma afetada, diga isso. Não publique para testar build: use os scripts `build:*`, que têm `--publish never`.

## Manutenção destas instruções

Mantenha aqui apenas acordos permanentes, invariantes e pontos de entrada. Procedimentos condicionais pertencem às skills; relatos extensos pertencem às referências e ao changelog. Ao mudar a arquitetura, atualize a orientação atual e identifique o histórico como histórico, sem acumular regras contraditórias.
