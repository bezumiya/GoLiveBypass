# Site GoLiveBypass

Frontend Nuxt 3 do GoLiveBypass. O site apresenta a GUI v2, explica a arquitetura
WireGuard por aplicativo e distribui sempre a release estável mais recente.

## Desenvolvimento local

```sh
npm install
npm run dev
```

Abra `http://localhost:3000`.

## Validação estática

```sh
npm run typecheck
npm run generate
npm run preview
```

A saída estática fica em `.output/public`.

## Downloads dinâmicos

O site resolve o catálogo no SSR (`useAsyncData`) em
`GET https://bugs.golivebypass.dev/bugs/v1/releases/latest`, então o HTML
servido já traz a stable atual. O catálogo Go consulta o GitHub, rejeita
prereleases e mantém cache por cinco minutos. Os botões usam os aliases
`/v1/releases/latest/download/windows`, `linux`, `mac-dmg`, `plugin` e
`standalone`, então nem o HTML em cache nem uma nova release exigem edição ou
rebuild do site.

O cliente macOS é a exceção: ele tem release própria (`macos-vX.Y.Z`,
`make_latest=false`) e o catálogo expõe o ponto em `macos`. O alias `mac-dmg`
aponta para o DMG universal dessa release — o `GoLiveBypass.dmg` que a GUI
publicava na estável era build sem assinatura e com auto-update desligado no
código, então não é mais oferecido.

`data/release.ts` contém somente o contrato e o fallback de emergência. O
fallback não carrega versão nem links diretos do GitHub: os botões continuam
apontando para os aliases da API, que resolvem a stable no clique. Para
desenvolvimento local, sobrescreva a API com:

```sh
NUXT_PUBLIC_RELEASE_API_BASE_URL=http://localhost:8080 npm run dev
```

A CORS da API deve conter o domínio publicado em `WEBSITE_ORIGINS`.

## Deploy

O site roda como Nuxt SSR (`node .output/server/index.mjs`) sob pm2
(`golivebypass-website`, porta 3224) atrás do OpenLiteSpeed. No servidor, cada
build fica em `/home/golivebypass.dev/releases/<release>` e o symlink
`/home/golivebypass.dev/extraido` aponta para a release ativa.

```sh
npm ci
npm run build
# envie .output/ para /home/golivebypass.dev/releases/<release>/
ln -sfn /home/golivebypass.dev/releases/<release> /home/golivebypass.dev/extraido.new
mv -Tf /home/golivebypass.dev/extraido.new /home/golivebypass.dev/extraido
pm2 delete golivebypass-website
pm2 start /home/golivebypass.dev/ecosystem.config.cjs
pm2 save
curl -fsS https://golivebypass.dev/downloads | grep -o 'v[0-9.]*' | head
```

Como os botões usam aliases da API e o catálogo é resolvido no SSR, publicar uma
release estável no GitHub não exige rebuild nem redeploy do site.
