# Guia de Desenvolvimento

## Rodar localmente

```bash
npm install
npm run dev        # monta www/ e serve em http://localhost:3000
```

> **Sempre use `http://localhost:3000`**, nunca o IP da máquina (ex: `192.168.x.x`).
> O login usa `crypto.subtle` para hash de senha — essa API só funciona em HTTPS ou `localhost`.
> Acessar via IP desabilita a API e o login quebra.

## API

A aplicação web usa o Cloudflare Worker definido por `BACKEND_URL` em
`packages/services/firebase/firebase.config.js` para login, notificações e cotações individuais
da carteira. O painel geral da bolsa consulta a lista pública de cotações da brapi.dev diretamente
do navegador, sem chave. `npm run dev` inicia apenas o servidor web; as chamadas ao Worker
continuam usando essa URL configurada.
O código do Worker fica em `workers/api/`.

O diretório `backend/` contém a API Flask legada e não é usado pelo frontend atual. Não é
necessário iniciar o Flask nem criar `backend/.env` para rodar a aplicação web.
Imagens novas do chat e fotos de perfil são armazenadas no bucket privado do Supabase Storage
por URLs temporárias emitidas pelo Worker; Firestore segue como banco de dados. Áudios do chat
continuam no Firebase Storage. Para testar upload real, o Worker precisa das variáveis secretas
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_PUBLISHABLE_KEY`, além do bucket criado.
Para habilitar cotações individuais de tickers que exigem autenticação na brapi, cadastre
`BRAPI_API_KEY` como segredo no Worker (`npx wrangler secret put BRAPI_API_KEY`, em `workers/api/`).
O token não deve ser colocado no código frontend. O painel usa BOVA11 como proxy do Ibovespa,
não como se fosse a cotação oficial do índice.

## Visualizar o fonte diretamente

Não abra `apps/web/public/index.html` pelo servidor do VS Code (porta 5503).
Os paths de CSS/JS são relativos à raiz do `www/` e não resolvem corretamente dessa forma.
Use sempre `npm run dev`.

## Estrutura dos arquivos editáveis

| O que editar | Onde |
|---|---|
| HTML principal | `apps/web/public/index.html` |
| Manifest PWA | `apps/web/public/manifest.json` |
| Service Worker | `apps/web/public/service-worker.js` |
| Imagens / ícones | `apps/web/public/assets/images/` |
| Telas (features) | `apps/web/src/features/<nome>/` |
| Estilos globais | `apps/web/src/styles/` |
| Navegação / header | `packages/ui/navigation/` |
| Firebase config | `packages/services/firebase/firebase.config.js` |
| Estado global | `packages/core/state/store.js` |
| API atual (Cloudflare Worker) | `workers/api/src/` |
| API Flask legada (não usada pelo frontend) | `backend/` |

## Deploy

```bash
npm run deploy     # monta www/ e publica no Firebase Hosting (produção)
```

O GitHub Actions roda automaticamente a cada push no `main` — o deploy acontece sem precisar rodar o comando manualmente.

## Regras do Firestore

As rules **não** fazem parte do CI — deploy manual:

```bash
firebase deploy --only firestore:rules
```

## Build Android (APK)

```bash
npm run sync       # monta www/ e sincroniza com o projeto Android
npm run open:android   # abre no Android Studio para gerar APK de release
```

APK de debug via terminal:
```bash
JAVA_HOME="C:/Program Files/Android/Android Studio/jbr" \
  ./apps/mobile/android/gradlew -p apps/mobile/android assembleDebug
```

APK gerado em: `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`

## Paths de assets

Todos os paths de imagens e ícones dentro do código usam `assets/images/` (sem prefixo).
Nunca usar `frontend/assets/images/` — esse era o path antigo e não existe mais.

## Observações

- O `www/` é gerado automaticamente — não editar arquivos dentro dele diretamente
- A publicação é feita exclusivamente pelo Firebase Hosting (`firebase.json` → `hosting.public: "www"`)
- Após qualquer alteração nos fontes, rodar `node infra/scripts/copy-web.js` ou `npm run dev` para refletir em `www/`
