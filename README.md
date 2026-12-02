# WolfSource — Sistema de Gestão Financeira

Aplicação web e Android para gestão financeira familiar. Desenvolvida como PWA com arquitetura modular vanilla JS, suporte offline, sincronização em tempo real com Firestore e empacotamento Android via Capacitor — web e APK compartilham o mesmo código e backend.

**Produção:** https://financeiro-lopes.web.app

## Características Principais

- **Autenticação Customizada**: Login com hash SHA-256, roles (superadmin / admin / user) e Firebase Auth via custom token
- **Isolamento Multiusuário**: Dados isolados por família via Firestore Security Rules + claim `familyId` no JWT
- **Dashboard Interativo**: KPIs, gráficos Chart.js e análise financeira mensal
- **Controle de Transações**: Registro completo de entradas e saídas com categorias
- **Importação de Extratos**: OFX, CSV, Excel, PDF e fotos lidos no próprio aparelho, sem custo e sem enviar dados — com revisão editável, categoria sugerida, duplicados e transferências entre contas próprias desmarcados antes de gravar
- **Gestão de Dívidas**: Controle de vencimentos, status automático e alertas
- **Gestão de Salários**: Acompanhamento de rendas por membro da família
- **Bolsa e investimentos**: Painel B3 com termômetro do Ibovespa (ETF BOVA11), altas, baixas e ações mais negociadas; carteira pessoal com cotações, resultado estimado e simulação educacional de alocação por IA
- **Lista de Compras**: Colaborativa e sincronizada em tempo real
- **Tarefas Domésticas**: Sistema compartilhado com responsáveis
- **Chat em Tempo Real**: Mensagens com notificações push via FCM
- **PWA + APK Android**: Instalável no browser ou como app nativo via Capacitor
- **Modo Offline**: Cache-first com sincronização automática ao reconectar
- **Notificações Push**: FCM web (Service Worker) + FCM nativo (Android)

## Início Rápido

### Pré-requisitos

- Navegador moderno (Chrome, Firefox, Edge, Safari)
- Node.js 18+

### Rodar no Browser (dev)

```bash
git clone https://github.com/LuanOliveirags/WolfSource.git
cd WolfSource
npm install
npm run dev
```

Acesse `http://localhost:3000` e instale como PWA pelo ícone na barra de endereços.

### Configurar Firebase

1. Crie um projeto no [Firebase Console](https://console.firebase.google.com)
2. Habilite **Cloud Firestore**, **Firebase Storage** (áudios do chat) e **Firebase Authentication**
3. Adicione o domínio de produção em Authentication → Settings → Authorized domains
4. Atualize as credenciais em `packages/services/firebase/firebase.config.js`:

```js
export const firebaseConfig = {
  apiKey:            'sua-api-key',
  authDomain:        'seu-projeto.firebaseapp.com',
  projectId:         'seu-projeto-id',
  storageBucket:     'seu-projeto.appspot.com',
  messagingSenderId: 'seu-messaging-id',
  appId:             'seu-app-id'
};
```

5. Para usar uma instância própria, configure e publique o Cloudflare Worker descrito em [Backend (Cloudflare Workers)](#backend-cloudflare-workers--plano-gratuito) e atualize `BACKEND_URL` em `packages/services/firebase/firebase.config.js`. A chave da service account deve ser cadastrada como segredo `FIREBASE_SERVICE_ACCOUNT` no Worker; não a coloque no frontend.

## Build Android (APK)

O frontend é empacotado com **Capacitor 6** — zero mudança no código, mesma lógica, mesmo Firebase.

### Pré-requisitos

- [Android Studio](https://developer.android.com/studio) (SDK Android 34)
- `google-services.json` do Firebase Console → coloque em `android/app/`

### Gerar APK de Debug

```bash
npm install
npm run sync   # monta www/ + sincroniza com Android (cwd: apps/mobile/)

JAVA_HOME="C:/Program Files/Android/Android Studio/jbr" \
  ./apps/mobile/android/gradlew -p apps/mobile/android assembleDebug
```

APK em: `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`

### APK de Release

```bash
npm run open:android
# Android Studio → Build → Generate Signed App Bundle / APK → APK
```

## Arquitetura

```
WolfSource/
├── apps/
│   ├── web/
│   │   ├── public/                    # Assets estáticos (index.html, SW, manifest)
│   │   └── src/
│   │       ├── app/
│   │       │   ├── bootstrap.js       # Entry point — init Firebase, auth, UI
│   │       │   └── router.js          # Carrega fragmentos HTML dos módulos
│   │       └── features/
│   │           ├── dashboard/         # KPIs, gráficos, resumo mensal
│   │           ├── transactions/      # Controller CRUD de transações
│   │           ├── salaries/          # Controller de salários
│   │           ├── debts/             # Controller de dívidas
│   │           ├── shopping/          # Controller lista de compras
│   │           ├── investments/       # Carteira e acompanhamento de patrimônio
│   │           ├── chores/            # Controller tarefas domésticas
│   │           └── chat/              # Chat realtime
│   └── mobile/
│       ├── capacitor.config.json
│       └── android/
│
├── packages/
│   ├── core/state/
│   │   └── store.js                   # Estado global (isLoggedIn, currentUser, etc.)
│   ├── services/
│   │   ├── firebase/
│   │   │   ├── firebase.config.js     # Config pública + BACKEND_URL + constantes
│   │   │   ├── firebase.init.js       # Live-bindings: db, storage, auth, firebaseReady
│   │   │   ├── firebase.crud.js       # saveToFirebase, deleteFromFirebase, updateInFirebase
│   │   │   ├── firebase.service.js    # Orquestração + sync + re-exports (compat)
│   │   │   └── fcm.service.js         # Firebase Cloud Messaging
│   │   ├── auth/
│   │   │   └── auth.service.js        # Login SHA-256, signInWithFirebase, roles, família
│   │   ├── transactions/
│   │   │   └── transactions.service.js  # buildTransactionObject, filterTransactions, groupByDate
│   │   ├── salaries/
│   │   │   └── salaries.service.js    # buildSalaryObject, computeSalaryStats
│   │   ├── debts/
│   │   │   └── debts.service.js       # buildDebtObject, computeDebtStats, computeAlerts
│   │   ├── shopping/
│   │   │   └── shopping.service.js    # createList, addItem, toggleItem, finalizeList
│   │   ├── investments/
│   │       │   ├── investments.service.js # Validação, resumo e normalização do mercado
│   │       │   └── investments.api.js     # Painel público da brapi e cotações autenticadas
│   │   ├── chores/
│   │   │   └── chores.service.js      # loadChores, saveChores, computeStats
│   │   └── notifications/
│   │       └── notification.service.js
│   ├── ui/navigation/
│   │   └── navigation.js              # Header, bottom nav, login form, FAB
│   └── utils/
│       ├── helpers.js
│       └── capacitor.bridge.js
│
├── workers/api/                       # Cloudflare Worker (auth, push e cotações B3)
├── backend/                           # (desativado) antiga API Flask do Railway
│   ├── app.py                         # Rotas Flask + endpoint /api/auth/token
│   └── requirements.txt
│
├── firestore.rules                    # Regras de segurança do Firestore
├── firestore.indexes.json
└── firebase.json                      # Hosting + Firestore config
```

### Padrão Service / Controller

Toda feature segue separação estrita:

| Camada | Local | Responsabilidade |
|---|---|---|
| **Service** | `packages/services/{mod}/{mod}.service.js` | Lógica pura — sem DOM, sem Firebase |
| **Controller** | `apps/web/src/features/{mod}/{mod}.js` | DOM, eventos, Firebase, orquestração |

## Stack

### Frontend
| Tecnologia | Uso |
|---|---|
| HTML5 / CSS3 / JS ES2022 | Vanilla — sem framework |
| ES Modules nativos | Módulos do browser sem bundler |
| Chart.js 4 | Gráficos do dashboard |
| Firebase SDK 10 (compat) | Firestore, Storage, Auth, FCM |
| Capacitor 6 | Empacotamento Android |
| Service Worker v45 | Cache-first offline PWA |

### Backend
| Tecnologia | Uso |
|---|---|
| Python 3.8+ / Flask | API REST + emissão de custom tokens |
| firebase-admin 6 | Firestore Admin + Firebase Auth Admin |
| Flask-CORS | Suporte a preflight CORS |
| Cloudflare Workers | Backend gratuito (token de login e push) |

### Banco de Dados
- **Cloud Firestore** — dados em tempo real (transações, dívidas, salários, chat, usuários, famílias)
- **Supabase Storage privado** — imagens do chat e fotos de perfil
- **Firebase Storage** — áudios do chat
- **localStorage** — cache offline por família (`familyId`)

## Segurança

### Fluxo de Autenticação

```
Login SHA-256 (browser)
  → POST /api/auth/token (Cloudflare Worker)
      → Valida users/{userId}.familyId no Firestore Admin
      → set_custom_user_claims(uid, { familyId })
      → create_custom_token(uid)
  → signInWithCustomToken(token) (Firebase Auth SDK)
  → request.auth.token.familyId ativo nas Firestore Rules
```

### Firestore Security Rules

```
transactions / debts / salaries / shoppingLists / investments
  → read/write somente se request.auth.token.familyId == doc.familyId

users
  → read: público (necessário para login e select de família)
  → create/update/delete: superadmin (qualquer usuário) ou admin (mesma família)

families
  → read: público
  → write: superadmin ou membro da família

conversations / messages
  → read/write: somente participantes da conversa (participantIds[])

passwordResets
  → read/write: público (fluxo sem auth)
```

### Resumo de Segurança

| Área | Abordagem |
|---|---|
| Autenticação | SHA-256 + Firebase Auth custom token com claim `familyId` |
| Isolamento de dados | Firestore Security Rules — nenhuma família acessa dados de outra |
| Claims JWT | `set_custom_user_claims` — persistentes em todos os refreshes |
| Credenciais Firebase | Config de cliente é pública por design (Firebase SDK) |
| Service Account | Segredo `FIREBASE_SERVICE_ACCOUNT` no Cloudflare Worker |
| Domínios autorizados | Firebase Console → Authentication → Authorized domains |

## Backend (Cloudflare Workers — plano gratuito)

O backend é um Worker em JavaScript, sem dependências, em `workers/api/` (custo zero, sem cartão).
Ele fala com o Firebase pelas APIs REST do Google usando a conta de serviço — o projeto Firebase
continua no plano gratuito (Spark).

```
POST /api/auth/token   userId + familyId → custom token do Firebase Auth (claims familyId e role)
POST /api/fcm/send     push do chat (exige Authorization: Bearer <ID token do Firebase>)
GET  /api/market/quote?symbols=PETR4,MXRF11  cotações B3 via brapi (exige sessão Firebase)
POST /api/storage/upload-url  URL temporária de upload Supabase (exige sessão Firebase)
POST /api/storage/read-urls   URLs temporárias de leitura (exige sessão e acesso à imagem)
POST /api/market/analysis  simulação educacional via Gemini (exige sessão Firebase e consentimento na interface)
GET  /api/health
```

O painel de mercado consulta diretamente a lista pública de cotações da brapi.dev e não
precisa de chave. Usa BOVA11 como proxy aproximado do Ibovespa e calcula altas/baixas
entre ações com maior volume; ele não representa a cotação oficial do índice.

A URL do Worker fica em `BACKEND_URL` (`packages/services/firebase/firebase.config.js`); a mesma
URL serve site, previews, APK e dev local (CORS no próprio Worker).

### Deploy do Worker

Uma única vez:

1. Crie uma conta gratuita em https://dash.cloudflare.com (não pede cartão).
2. Firebase Console → Configurações do projeto → Contas de serviço → **Gerar nova chave privada** (baixa um JSON).
3. No terminal:
   ```bash
   cd workers/api
   npx wrangler login                               # abre o navegador para autorizar
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT # cole o conteúdo do JSON inteiro
   npx wrangler secret put SUPABASE_URL             # URL HTTPS do projeto Supabase
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY # chave secreta; somente no Worker
   npx wrangler secret put SUPABASE_PUBLISHABLE_KEY  # chave publishable/anon do projeto
   npx wrangler secret put BRAPI_API_KEY            # opcional: token da brapi.dev para ampliar cobertura
   npx wrangler secret put GEMINI_API_KEY           # necessário para o assistente de alocação
   npx wrangler deploy                              # mostra a URL *.workers.dev
   ```
4. Coloque essa URL em `BACKEND_URL` e publique o site. O token da brapi fica no Worker e nunca deve ser colocado no código frontend.

Teste rápido: `<URL do Worker>/api/health` deve responder `{"status":"healthy"}`.
A cada mudança em `workers/api/`, rode de novo `npx wrangler deploy`.

### Imagens no Supabase Storage

Crie um projeto Supabase e um bucket privado chamado `wolfsource-images`. Restrinja os tipos
permitidos a `image/jpeg`, `image/png`, `image/webp` e `image/gif`, com limite de 10 MB por
arquivo. Cadastre a URL do projeto, a chave `service_role` e a chave publicável como segredos no
Cloudflare Worker conforme os comandos acima; a chave `service_role` nunca deve ir para o
frontend. O Worker valida a sessão Firebase e o acesso à conversa/família, e emite URLs
temporárias de upload e leitura. Firestore continua no Firebase e guarda os caminhos/metadados;
áudios e demais dados do app também permanecem no Firebase. Novos uploads de imagens do chat e
avatares usam Supabase. Imagens existentes no Firebase não são copiadas nem removidas
automaticamente.

O assistente usa o modelo `gemini-3.8-flash` por padrão; defina a variável `GEMINI_MODEL` no Worker para selecionar outro modelo compatível. A chave da Gemini API deve permanecer como segredo do Worker. Antes de cada consulta, a interface pede consentimento para enviar ao Google Gemini o valor do aporte, horizonte, perfil e apenas tickers/proporções da carteira cotada; dados de identidade, família e transações não são enviados. A saída é uma simulação educacional por classes amplas, não recomenda ativos específicos, não garante retornos e pode conter erros. Consulte os termos e limites de uso do provedor antes de habilitar a chave.

> A pasta `backend/` (Flask no Railway) está **desativada** e não é usada pelo app.

### Importação de extratos (sem backend)

Tudo roda no aparelho (navegador ou APK), em `packages/services/import/`:

| Formato | Como é lido |
|---|---|
| OFX / QFX | Parser próprio (`statement.parser.js`) — o mais preciso, usa o ID do banco contra reimportação |
| CSV / TXT / Excel | Detecta colunas de data, valor, crédito/débito e D/C; Excel via SheetJS (CDN, sob demanda) |
| PDF com texto | pdf.js (CDN, sob demanda) remonta as linhas da tabela; ignora resumos, saldos, comprovantes e poupança |
| PDF escaneado / foto | OCR com Tesseract em português (CDN, sob demanda) + binarização adaptativa; confira na revisão |

## Infra e Deploy

| Ambiente | URL | Trigger |
|---|---|---|
| Produção | https://financeiro-lopes.web.app | Push em `main` via `deploy.yml` (Firebase Hosting, canal `live`) |
| Staging | https://financeiro-lopes--staging-9u9590k6.web.app | Push em `dev` via `deploy-staging.yml` |
| Backend | https://wolfsource-api.luanoliveirags.workers.dev | Manual: `npx wrangler deploy` em `workers/api/` |

### Workflow de Desenvolvimento

```
feature branch → dev → validar staging → PR → merge main → produção automática
```

Nunca commitar direto em `main` — o merge para produção sempre passa pelo staging.

### Deploy das Firestore Rules

As rules **não** fazem parte do CI — deploy manual:

```bash
firebase deploy --only firestore:rules
```

## PWA

| Recurso | Status |
|---|---|
| Instalável (Add to Home Screen) | Sim |
| Offline-first (cache-first SW) | Sim |
| Notificações push background | Sim — FCM Service Worker |
| Ícones maskable | Sim — 48px → 512px |
| Service Worker | v45 |

## Roadmap

### Concluído
- [x] Autenticação customizada com roles e família
- [x] Dashboard com gráficos (Chart.js)
- [x] CRUD de transações, dívidas e salários
- [x] Lista de compras e tarefas domésticas
- [x] Chat em tempo real com FCM
- [x] PWA com modo offline
- [x] APK Android via Capacitor
- [x] Notificações push nativas Android
- [x] Arquitetura service/controller — 6 módulos refatorados
- [x] Firebase split — firebase.init / firebase.crud / firebase.service
- [x] Infra de staging (Firebase Hosting Preview Channel)
- [x] Segurança multiusuário — Firebase Auth custom token + Firestore rules
- [x] Isolamento por família via claim `familyId` no JWT

### Em Desenvolvimento
- [ ] Relatórios PDF exportáveis
- [ ] Metas e orçamentos mensais
- [ ] Alertas personalizados por categoria

### Planejado
- [ ] Integração Open Banking
- [ ] Categorização automática com ML
- [ ] Reconhecimento de recibos via OCR
- [ ] Exportação Excel / CSV
- [ ] Multi-idioma (i18n)

## Autor

Desenvolvido por **Luan Gs**
