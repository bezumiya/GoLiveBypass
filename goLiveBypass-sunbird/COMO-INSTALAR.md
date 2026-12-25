# Como instalar o GoLiveBypass no Discord Phoenix (Sunbird)

Pré-requisito: ter o **Discord Phoenix** com **Sunbird** instalado (`https://sunbird.tools`).

---

## Instalação em 1 passo (recomendado)

O instalador baixa a release verificada com **SHA-256**, instala o plugin (`goLiveBypass-sunbird.js`), a biblioteca nativa (`.dll` / `.so`) e o helper `proton-confgen`.

### Windows (PowerShell)

Abra o **PowerShell** (sem precisar de Administrador), cole e aperte **Enter**:

```powershell
irm https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/install-sunbird.ps1 -OutFile $env:TEMP\glb-sunbird.ps1; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\glb-sunbird.ps1"
```

*(No Windows, se o **WireSock** ainda não estiver instalado, o próprio script oferece instalar via `winget`.)*

### Linux

Abra o terminal, cole e aperte **Enter**:

```sh
curl -fsSL https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/install-sunbird.sh -o /tmp/glb-sunbird.sh && sh /tmp/glb-sunbird.sh && rm -f /tmp/glb-sunbird.sh
```

*(Se faltarem ferramentas do WireGuard no Linux, o instalador mostra o comando exato da sua distribuição.)*

---

## Ao abrir o Discord Phoenix pela primeira vez

1. Se aparecer o pedido de permissão **`Native code`**, clique em **Aceitar** (ou **Reload**).
2. A janela de login da **Proton VPN** abre automaticamente — entre com sua conta Proton gratuita ou paga.
3. Escolha o modo **Automático** (mede ping + velocidade e evita servidores bloqueados `40333`) ou **Manual** (escolha por país e ping), ou apenas abra/assista uma live que o túnel conecta sozinho.

## Comandos úteis no chat

- `/golive setup` — abre o assistente inicial
- `/golive on` / `/golive off` — liga ou desliga o túnel manualmente
- `/golive routes` — abre seleção rápida de rotas Proton
- `/golive update` — verifica atualização (canais **Estável** e **Beta** nas configurações do plugin)
- `/golive report <título>` — envia diagnóstico sem expor senhas ou chaves WireGuard
