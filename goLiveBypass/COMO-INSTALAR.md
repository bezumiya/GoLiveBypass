# GoLiveBypass — plugin do Vencord/Equicord

O **Automatic Stream Tunnel (AST)** está disponível no plugin Vencord para Windows x64 e vem
ativado por padrão. Antes de transmitir ou assistir a uma live, inicia a VPN salva; após um
segundo com as conexões de mídia prontas, pausa o túnel sem reiniciar o Discord. Durante a
preparação, todo o tráfego do Discord passa pelo túnel; a live permanece conectada quando a
call volta à rede direta.

O AST foi validado em uso real com Vencord no Windows x64. O Equicord compartilha o código,
mas ainda não foi validado; Vesktop, plugin Linux, GUI e standalone não têm suporte AST
confirmado.
Este zip traz os arquivos fonte do plugin (`index.tsx`, `native.ts`, `stability.ts`,
`vpn-*.ts` e `manifest.json`) e o helper x64 do Windows
(`bin/win32-x64/proton-confgen.exe`), que não tem equivalente embutido. No Linux o pacote
não carrega binário nenhum: o `vpn-proton.ts` já leva os dois helpers comprimidos e o
runtime os materializa quando não há `bin/linux-x64/` (veja **Linha v2 beta**). Ele não é um
instalador: os arquivos entram dentro de um **checkout (código-fonte) do Equicord ou do
Vencord**, que compila o plugin.

A VPN do plugin funciona em Windows x64 e Linux x64. Ela é autônoma: não depende da GUI
Electron, não compartilha o estado de rede do standalone e não altera o `app.asar` vanilla.
O standalone continua sendo um caminho separado — e segue pausado nesta linha — e não é
modificado por esta migração.

O plugin roda **dentro** do Discord via Equicord/Vencord: clientes nativos sem Electron — como
o Serein (`cz.viceverse.serein`) — não hospedam plugin nenhum. Para rotear esses clientes pelo
túnel, use a GUI (Windows e Linux), que aplica o mesmo WireGuard por aplicativo.

## Linha v2 beta

A versão atual do plugin é **2.0.22-beta-5**. Nesta linha, a VPN WireGuard/WireSock é
iniciada e controlada pelo próprio plugin, com estado privado em
`%LOCALAPPDATA%\\GoLiveBypass\\plugin-vpn` no Windows ou
`$XDG_DATA_HOME/GoLiveBypass/plugin-vpn` no Linux (por padrão `~/.local/share/GoLiveBypass/plugin-vpn`).
O watchdog e as probes de rede são diagnósticos: eles registram evidências sem derrubar o
Discord por uma leitura transitória.
Em clientes Linux empacotados, o bundle pode não copiar arquivos arbitrários de
`src/userplugins`. Por isso, o `vpn-proton.ts` contém os helpers Linux comprimidos e os
materializa, após conferir SHA-256, dentro da pasta privada do plugin com modo 0700. Um
checkout fonte continua preferindo os arquivos de `bin/`; nenhuma variável de ambiente é
necessária para o build empacotado.

O beta ainda não é um release estável. O updater ignora prereleases quando consulta o
canal estável; para testar esta linha, instale o código-fonte do plugin e recompile o
checkout do Equicord/Vencord. A release usa `2.0.22-beta-5`; a tag GitHub acrescenta
apenas o prefixo `v`.

## Túnel automático para lives no Windows

**Túnel automático para lives** vem ligado por padrão nas configurações do
GoLiveBypass. Com a conta Proton ou o arquivo WireGuard já configurado, transmita
ou assista a uma live normalmente: o plugin inicia o túnel automaticamente antes
de cada nova transmissão ou entrada em uma live, inclusive após reabrir o Discord.
Quando o túnel é iniciado, retoma a sessão de conexão do Discord e aguarda sua
confirmação antes de solicitar a live. Espera um segundo com todas as conexões
de mídia solicitadas prontas e pausa o túnel
sem reiniciar o Discord. Isso também vale quando você transmite e assiste ao mesmo
tempo. A conexão direta permanece entre lives. A primeira preparação pode pedir
autorização do Windows para controlar o serviço WireSock.

O segundo é a margem de estabilidade antes de solicitar a pausa; o tempo que o
Windows leva para parar o serviço é uma etapa adicional.

Os toasts do AST avisam quando a VPN está sendo preparada para transmitir ou
assistir, quando a conexão da live é solicitada e quando o túnel foi desligado
para retornar à rede direta. Falhas aparecem como avisos de erro.

Quando o AST não fica pronto, a live segue mesmo assim. Sem a conta Proton ou o
arquivo WireGuard, ou com outro WireSock ativo, como o da GUI ou um WireSock seu,
a live sai como sem o AST, sem aviso de erro. Sem a conta Proton ou o arquivo
WireGuard, nem o aviso de preparação aparece. Quando o AST não consegue preparar o
túnel, com uma leitura do WireSock incompleta, uma ativação que falha ou o serviço
do plugin ligado ao lado de outro WireSock, a live sai pela conexão atual, e um
aviso de erro diz o motivo. Se o túnel pode ter iniciado, a sessão de conexão do
Discord é retomada antes do pedido da live. Se o Discord não confirma essa sessão
em 30 segundos, ou se o plugin não responde, a live não sai, e o aviso pede para
conferir o painel VPN. Com a VPN do plugin configurada, durante a otimização, a
troca de rota ou o login Proton, a live não sai, e o aviso pede para aguardar essa
operação. No primeiro login Proton, ainda sem a conta, ela sai como sem o AST.

Quando o serviço WireSock do plugin já está configurado e o perfil não mudou, a
autorização do Windows para controlar o serviço é pedida antes de ligar o túnel.
Recusada no UAC, o túnel não liga, e a live sai pela conexão atual, com o aviso do
motivo. Nos outros casos, ela é pedida depois de ligar o túnel. Sem a autorização
depois de o túnel ligar, recusada no UAC ou com falha, o túnel não pausa depois da
live. A live sai pelo túnel já ligado, e o aviso diz que a call fica na VPN até você
usar **Restaurar rede**. A recusa fica guardada, e as lives seguintes não pedem a
autorização de novo até você desmarcar a opção, desativar o plugin, usar
**Restaurar rede** ou reabrir o Discord.

Ao encerrar uma live, o plugin aguarda o gateway e a confirmação do Discord. Se a
conexão cair durante o pedido, reenvia o encerramento após retomar a sessão, sem
reativar a VPN. Quando o pedido da live nem chegou a sair, encerrada ou cancelada
durante a preparação ou com a preparação que falhou, o encerramento segue como sem
o AST, sem essa espera. Os logs `stream.stop` registram o envio e a confirmação.

Você pode desligar a opção para manter o túnel ativo durante a live. Quem já a
desligou continua com essa preferência preservada. Ao desmarcar a opção, desativar
o plugin ou usar **Restaurar rede**, o plugin revoga a permissão de iniciar/parar o
serviço WireSock que havia sido concedida ao usuário, também numa sessão anterior do
Discord, e a próxima preparação pede de novo a autorização do Windows, com um UAC
quando o serviço do plugin e o perfil continuam os mesmos, e com dois quando o
perfil também precisa ser atualizado. Fechar o Discord não revoga a permissão.
Desativar o plugin nas configurações revoga a permissão sem desligar a VPN do
plugin, e a parada dela, no reinício do Discord ou em **Restaurar rede**, volta a
pedir o UAC.
O perfil que o serviço lê fica em `%ProgramData%\GoLiveBypass`, com
acesso restrito a administradores e SYSTEM, e é reconfigurado no primeiro uso desta
versão. Quando o perfil muda, com o Discord atualizado, outra rota, um perfil novo ou
depois de uma ativação pelo painel, o próximo início do túnel pede a autorização do
Windows de novo para atualizar essa cópia. Esse modo se aplica ao plugin Windows.
GUI, Linux e macOS mantêm o comportamento anterior.

## Atualizações do plugin

O plugin tem um updater próprio, separado do updater da GUI e do standalone. Ele consulta
as releases do repositório do projeto e instala somente o asset
`goLiveBypass-vencord.zip`, acompanhado de `goLiveBypass-vencord.zip.sha256`.

- **Estável** é o canal padrão: recebe somente releases estáveis e nunca instala uma
  prerelease. Quem estiver usando uma beta pode voltar para uma versão estável quando
  houver uma versão estável mais nova, sem downgrade.
- **Beta** é opcional: nas configurações do GoLiveBypass, selecione o canal **Beta** para
  participar dos testes e receber releases estáveis e prereleases. A beta continua marcada
  como prerelease no GitHub e não substitui a release estável do canal padrão.
- **Atualização automática** vem ligada por padrão. Quando ligada, o plugin verifica em
  segundo plano e prepara a atualização; quando desligada, as verificações automáticas são
  interrompidas, mas **Verificar agora** e **Atualizar** continuam disponíveis no painel.
- Antes de aplicar, o updater confere HTTPS, o manifesto do plugin, o tamanho do arquivo e
  o **SHA-256** publicado; o download validado fica em staging dentro do checkout e o
  journal registra o estado `staged`. A troca dos arquivos e a recompilação acontecem
  **na próxima abertura do cliente**, quando você ainda não está usando a janela: a
  compilação nunca roda com o Discord em uso. Se a validação ou a recompilação falhar,
  o backup anterior é restaurado e a VPN, a chamada e o Discord permanecem intactos.
- A atualização nunca reinicia o Discord silenciosamente. Depois de uma atualização
  preparada, o painel informa que é necessário fazer um **reload/recarregar manualmente o
  Discord** para executar a nova versão; faça isso fora de uma chamada quando for possível.
- A abertura que aplica a atualização troca os arquivos com o processo principal do
  Discord já carregado, e ele continua na versão anterior até o Discord reiniciar de novo,
  por completo. A janela passa para a versão nova quando recarrega, mas fechar e abrir a
  janela não muda o processo principal. Quando a janela roda uma versão nova sobre o
  processo principal anterior, o plugin avisa e oferece o botão **Reiniciar Discord**, que
  também fica no topo do painel do plugin. No Windows, sair pela opção **Sair do Discord**
  na bandeja e abrir de novo também resolve. Até lá, o que depende do processo principal
  novo fica desligado, como o AST para quem vem de uma versão sem ele.

As preferências do plugin ficam no próprio checkout do Vencord/Equicord e não são
compartilhadas com a GUI Electron ou com o standalone. Atualizar o plugin não atualiza a
GUI, não altera o `app.asar` e não assume nem controla um WireSock iniciado por outro
componente.

## Assistente dentro do Discord

Na primeira ativação do plugin, o assistente abre dentro do Discord e conduz duas etapas
sequenciais: validar a sessão da conta Proton e preparar/otimizar a rota WireGuard. Uma
sessão salva pode seguir sem redigitar a senha; sessão inválida, erro de rede, timeout,
CAPTCHA e 2FA aparecem como estados distintos, sem colocar senha ou token no diagnóstico.
Trocar o usuário inicia uma nova sessão e o botão para sair remove a sessão privada.

Na etapa da rota, o progresso exibido vem dos eventos reais do controlador: fase atual,
servidores testados/aprovados, servidor escolhido e latência/velocidades quando medidas.
Cancelar interrompe a otimização sem ativar ou reiniciar o Discord. Se a otimização
automática falhar sem nenhuma rota utilizável — o critério exige download e upload
completos pelo túnel —, o próprio assistente mede o catálogo Proton de novo e mostra a
lista manual ordenada por ping (com a rota recomendada em destaque) para a escolha seguir
dali; nenhuma rota já medida é remedida. A conclusão apenas salva a preparação; a ativação
do túnel continua sendo uma ação separada no painel. O assistente pode ser adiado e
reaberto pelo botão **Abrir guia de configuração** ou pela ação do Toolbox do
Vencord/Equicord.

## Instalação resumida

1. Tenha o **Git**, **Node.js 22+** e **pnpm** instalados. No Linux, instale também
   `iproute2`, `wireguard-tools` e o polkit — `policykit-1` no Debian/Ubuntu (`sudo apt
   install policykit-1`), `polkit` no Fedora (`sudo dnf install polkit`) e no Arch (`sudo
   pacman -S polkit`); o cliente precisa de uma sessão `systemd --user`
   quando o relaunch sair da namespace. Se o kernel em execução estiver sem os módulos,
   reinicie no kernel instalado ou instale o pacote de módulos correspondente (no
   Debian/Ubuntu: `sudo apt install linux-modules-$(uname -r)`).
2. Baixe o código do Equicord (ou Vencord):
   `git clone https://github.com/Equicord/Equicord` (ou Vencord/Vencord)
3. Copie **esta pasta** (`goLiveBypass`) para dentro de `src/userplugins/`
   do checkout. Se a pasta `userplugins` não existir dentro de `src/`,
   **crie ela** — ela fica **ao lado** de `src/plugins`, nunca dentro.
   No final o caminho deve ser exatamente:
   `src/userplugins/goLiveBypass/index.tsx`
4. No checkout: `pnpm install`, depois `pnpm build` e `pnpm inject`
   (escolha o seu Discord quando perguntar).
5. Reinicie o Discord por completo e ative **GoLiveBypass** nas
   configurações de plugins. Ao ativar, a VPN WireGuard sobe automaticamente; ao desativar,
   o plugin para somente o WireSock/namespace que ele próprio iniciou e restaura a rede.

No Linux, ao clicar em **Ativar agora**, o plugin verifica as dependências sem alterar a
rede e abre o diálogo nativo do polkit para autorização administrativa. Informe a senha
do sistema nessa janela — nunca a senha da conta Proton. Se não houver agente gráfico
polkit no desktop, o próprio `pkexec` será aberto em um terminal nativo disponível para
fazer a mesma solicitação. Cancelar ou fechar o diálogo não cria namespace/interface nem
encerra o Discord. O plugin não amplia o túnel para os demais aplicativos.

O instalador do plugin existe nos dois sistemas e entrega a linha beta:

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/GoLiveBypass-Installer.ps1 -OutFile $env:TEMP\glb-beta.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\glb-beta.ps1" -Mode Install -Mod Vencord -Yes
```

```sh
# Linux
curl -fsSL https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/golivebypass-installer.sh -o /tmp/glb-beta.sh && chmod +x /tmp/glb-beta.sh && /tmp/glb-beta.sh --install --mod vencord --yes
```

Os dois abrem com o aviso de beta e baixam o pacote da release (`goLiveBypass-vencord.zip`)
conferindo o **SHA-256** publicado antes de extrair; não copiam arquivos soltos da `main`, que
pode estar atrás da tag. O Windows baixa também o helper Proton x64 da beta mais recente, com
validação de SHA-256 contra o manifesto publicado. O standalone não é alterado por esse
caminho — ele segue pausado.

Para usar o modo Proton, informe o usuário e a senha na seção da VPN. O CAPTCHA, quando
solicitado, abre em uma janela isolada; a sessão fica na pasta privada indicada acima e
é protegida pelo armazenamento seguro do Electron. Em máquinas sem esse armazenamento
(sem Secret Service/libsecret no Linux), a sessão não é gravada: ela vale só enquanto o
Discord estiver aberto e o painel avisa disso antes do login. Senhas e códigos não entram em logs.
Para um perfil próprio, escolha **Arquivo WireGuard personalizado** e informe o caminho do
`.conf`; o plugin copia o perfil para sua pasta privada, remove DNS do perfil e isola somente
o executável do Discord e o `Update.exe` da instalação atual (ou o cliente dentro da namespace Linux).

## Cliente que não abre depois de instalar (Windows ou Linux)

O instalador troca o `app.asar` do cliente para carregar o mod e guarda o original em
`_app.asar`. Se o checkout, o build ou a versão do mod mudarem depois, o cliente pode ficar
sem abrir — e até agora não havia caminho de volta pelo instalador. Agora há:

```sh
# Linux — mostra o estado da injeção em cada cliente (não altera nada)
./golivebypass-installer.sh --client-status

# devolve o app.asar original de todos os clientes com patch/backup
./golivebypass-installer.sh --restore-client

# só um cliente, e desfazendo também um mod que está funcionando
./golivebypass-installer.sh --restore-client Equibop --force
```

```powershell
# Windows — equivalente
.\GoLiveBypass-Installer.ps1 -Mode ClientStatus
.\GoLiveBypass-Installer.ps1 -Mode RestoreClient
.\GoLiveBypass-Installer.ps1 -Mode RestoreClient -Client Equibop -Force
```

O comando fecha o Discord, copia `_app.asar` de volta para `app.asar` (guardando o patch
anterior em `app.asar.golive-patched.bak`), reabre o cliente e continua funcionando sem rede.
Ele restaura sozinho quando o patch é nosso ou quando a injeção do mod aponta para um alvo que
não existe mais; **recusa** desfazer um mod Vencord/Equicord que está funcionando (ou um patch
de outro programa) sem `--force`/`-Force`, porque nesse caso o cliente perderia o mod.

Se o cliente ainda não abrir, o caminho manual é o mesmo passo: com o cliente fechado,
`cp _app.asar app.asar` na pasta `resources` dele (no Windows, em
`%LOCALAPPDATA%\<cliente>\app-<versão>\resources`).

## Tutorial completo

O README do projeto tem o passo a passo detalhado (com prints de erro
comuns) na seção **"Instalação: passo a passo completo"**:
https://github.com/bezumiya/GoLiveBypass#instala%C3%A7%C3%A3o-passo-a-passo-completo

## Já tenho o Vencord instalado pelo instalador oficial — e agora?

O plugin **convive** com o seu Vencord/Equicord atual, mas o caminho acima
compila tudo do zero: seus plugins atuais ficam salvos e você os reativa nas
configurações depois do build. Substituir o mod pelo standalone — que era a
alternativa sem compilação — não vale hoje: o **standalone está pausado** nesta
linha e só volta depois da portabilidade para o WireGuard.
