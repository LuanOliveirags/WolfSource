// ============================================================
// WolfSource API — Cloudflare Workers (plano gratuito)
//   POST /api/auth/token   userId + familyId -> custom token do Firebase Auth
//   POST /api/auth/google  ID token do login Google -> custom token do usuário com aquele e-mail
//   POST /api/fcm/send     push do chat (exige ID token do Firebase)
//   GET  /api/market/quote cotações B3 (exige ID token do Firebase)
//   POST /api/storage/*   uploads/leitura privada de imagens (Firebase Auth + Supabase Storage)
//   GET  /api/health
// Segredos: FIREBASE_SERVICE_ACCOUNT, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// SUPABASE_PUBLISHABLE_KEY e BRAPI_API_KEY (opcional).
// ============================================================

import { getAccessToken, createCustomToken, verifyIdToken } from './google.js';
import { buildInvestmentAnalysisResult, normalizeInvestmentAnalysisInput } from './investment-analysis.js';
import { normalizeImageUploadRequest, normalizePrivateImagePath } from './storage.js';

const quoteCache = new Map();
const QUOTE_CACHE_TTL_MS = 60_000;
const storagePermissionCache = new Map();
const STORAGE_PERMISSION_CACHE_TTL_MS = 30_000;

// Site, canais de preview, APK (Capacitor) e desenvolvimento local
const ALLOWED_ORIGIN = /^(https:\/\/financeiro-lopes(--[\w-]+)?\.(web\.app|firebaseapp\.com)|https?:\/\/localhost(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?|capacitor:\/\/localhost)$/;

function corsHeaders(origin) {
  if (!origin || !ALLOWED_ORIGIN.test(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '3600',
    Vary: 'Origin'
  };
}

const json = (status, body, headers) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

async function requireUser(request, env) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return [null, [401, { error: 'Faça login para usar este recurso.' }]];
  try {
    const claims = await verifyIdToken(header.slice(7), env.FIREBASE_PROJECT_ID);
    if (!claims.familyId) return [null, [403, { error: 'Usuário sem família vinculada.' }]];
    return [claims, null];
  } catch {
    return [null, [401, { error: 'Sessão inválida ou expirada. Entre novamente.' }]];
  }
}

// ───────────── Rotas ─────────────

async function authToken(request, env) {
  const { userId, familyId } = await readJson(request);
  if (!userId || !familyId) return [400, { error: 'userId e familyId são obrigatórios' }];

  const project = env.FIREBASE_PROJECT_ID;
  const access = await getAccessToken(env);
  const auth = { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' };

  // Usuário no Firestore (mesma checagem do backend antigo)
  const docRes = await fetch(
    `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${encodeURIComponent(userId)}`,
    { headers: auth });
  if (docRes.status === 404) return [404, { error: 'Usuário não encontrado' }];
  if (!docRes.ok) throw new Error(`Firestore ${docRes.status}`);
  const fields = (await docRes.json()).fields || {};
  if (fields.familyId?.stringValue !== familyId) return [403, { error: 'familyId não corresponde ao usuário' }];
  const role = fields.role?.stringValue || 'user';

  return [200, { token: await issueSessionToken(env, auth, userId, familyId, role) }];
}

// Login com Google: o app entra no Firebase Auth pelo popup do Google e manda o ID token.
// O e-mail (verificado pelo Google) precisa ser o e-mail de um usuário cadastrado no WolfSource;
// a sessão devolvida é a mesma do login por senha (uid = id do usuário, claims familyId/role).
async function authGoogle(request, env) {
  const { idToken } = await readJson(request);
  if (!idToken) return [400, { error: 'idToken é obrigatório' }];

  const project = env.FIREBASE_PROJECT_ID;
  let claims;
  try {
    claims = await verifyIdToken(idToken, project);
  } catch {
    return [401, { error: 'Login do Google inválido ou expirado. Tente de novo.' }];
  }
  if (claims.firebase?.sign_in_provider !== 'google.com') return [401, { error: 'Use o botão "Entrar com Google".' }];
  if (!claims.email || claims.email_verified !== true) return [403, { error: 'O e-mail dessa conta Google não está verificado.' }];

  const access = await getAccessToken(env);
  const auth = { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' };

  // E-mails podem ter sido cadastrados com maiúsculas: procura o original e o minúsculo
  const email = String(claims.email);
  const candidates = [...new Set([email, email.toLowerCase()])];
  const queryRes = await fetch(
    `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'users' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'email' },
              op: 'IN',
              value: { arrayValue: { values: candidates.map(stringValue => ({ stringValue })) } }
            }
          },
          limit: 2
        }
      })
    });
  if (!queryRes.ok) throw new Error(`Firestore query ${queryRes.status}`);
  const docs = (await queryRes.json()).filter(r => r.document).map(r => r.document);
  if (docs.length === 0) {
    return [404, { error: `Nenhum usuário do WolfSource usa o e-mail ${email.toLowerCase()}. Peça ao administrador para cadastrar esse e-mail no seu usuário.` }];
  }
  if (docs.length > 1) return [409, { error: 'Mais de um usuário usa esse e-mail. Peça ao administrador para corrigir o cadastro.' }];

  const fields = docs[0].fields || {};
  const userId = fields.id?.stringValue || docs[0].name.split('/').pop();
  const familyId = fields.familyId?.stringValue;
  if (!familyId) return [403, { error: 'Usuário sem família vinculada.' }];
  const role = fields.role?.stringValue || 'user';

  return [200, { token: await issueSessionToken(env, auth, userId, familyId, role), userId }];
}

// Garante o usuário no Firebase Auth, grava as claims persistentes (Firestore Rules usam familyId/role)
// e devolve o custom token da sessão.
async function issueSessionToken(env, auth, userId, familyId, role) {
  const base = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts`;
  const created = await fetch(base, { method: 'POST', headers: auth, body: JSON.stringify({ localId: userId }) });
  if (!created.ok) {
    const err = await created.json().catch(() => ({}));
    if (!String(err.error?.message || '').includes('DUPLICATE_LOCAL_ID')) throw new Error(`Auth create ${created.status}`);
  }
  const updated = await fetch(`${base}:update`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ localId: userId, customAttributes: JSON.stringify({ familyId, role }) })
  });
  if (!updated.ok) throw new Error(`Auth update ${updated.status}`);

  return createCustomToken(env, userId, { familyId, role });
}

async function fcmSend(request, env) {
  const [, error] = await requireUser(request, env);
  if (error) return error;
  const data = await readJson(request);
  if (!data.token) return [400, { error: 'token é obrigatório' }];

  const access = await getAccessToken(env);
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token: data.token,
        notification: { title: String(data.title || ''), body: String(data.body || '') },
        data: Object.fromEntries(Object.entries(data.data || {}).map(([k, v]) => [String(k), String(v)])),
        android: {
          priority: 'HIGH',
          notification: {
            channel_id: 'chat_messages',
            notification_priority: 'PRIORITY_HIGH',
            default_sound: true,
            default_vibrate_timings: true,
            icon: 'ic_launcher',
            tag: 'chat-incoming'
          }
        }
      }
    })
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.log('[FCM] falha', res.status, JSON.stringify(out.error || out));
    return [502, { error: 'Falha ao enviar a notificação.' }];
  }
  return [200, { success: true, messageId: out.name }];
}

async function marketQuote(request, env) {
  const [, error] = await requireUser(request, env);
  if (error) return error;

  const requested = new URL(request.url).searchParams.get('symbols') || '';
  const symbols = [...new Set(requested.split(',').map(symbol => symbol.trim().toUpperCase()).filter(Boolean))];
  if (!symbols.length || symbols.some(symbol => !/^[A-Z0-9]{4,6}$/.test(symbol))) {
    return [400, { error: 'Informe tickers válidos separados por vírgula.' }];
  }
  if (symbols.length > 20) return [400, { error: 'Consulte no máximo 20 ativos por atualização.' }];

  const cacheKey = symbols.slice().sort().join(',');
  const cached = quoteCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return [200, cached.payload];

  const url = new URL('https://brapi.dev/api/v2/stocks/quote');
  url.searchParams.set('symbols', symbols.join(','));
  const headers = {};
  if (env.BRAPI_API_KEY) headers.Authorization = `Bearer ${env.BRAPI_API_KEY}`;

  const response = await fetch(url, { headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      return [502, {
        error: env.BRAPI_API_KEY
          ? 'A brapi recusou a chave ou o plano não inclui estes dados. Verifique o token e o plano contratado.'
          : 'Um ou mais ativos exigem token ou plano da brapi. Configure BRAPI_API_KEY como segredo do Worker.'
      }];
    }
    if (response.status === 429) return [429, { error: 'Limite de consultas da brapi atingido. Aguarde um pouco e tente novamente.' }];
    return [502, { error: 'A brapi não conseguiu fornecer as cotações solicitadas.' }];
  }

  for (const [key, value] of quoteCache) {
    if (value.expiresAt <= Date.now()) quoteCache.delete(key);
  }
  if (quoteCache.size >= 100) quoteCache.delete(quoteCache.keys().next().value);
  quoteCache.set(cacheKey, { payload, expiresAt: Date.now() + QUOTE_CACHE_TTL_MS });
  return [200, payload];
}

function getSupabaseStorageConfig(env) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) ||
      !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_PUBLISHABLE_KEY) {
    return null;
  }
  return {
    url,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    bucket: env.SUPABASE_IMAGES_BUCKET || 'wolfsource-images'
  };
}

function encodeStoragePath(path) {
  return path.split('/').map(part => encodeURIComponent(part)).join('/');
}

async function getFirestoreDocument(env, collection, documentId) {
  const accessToken = await getAccessToken(env);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${collection}/${encodeURIComponent(documentId)}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firestore document lookup failed: ${response.status}`);
  return response.json();
}

async function getConversationParticipantIds(env, conversationId) {
  const cacheKey = conversationId;
  const cached = storagePermissionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.participantIds;

  const document = await getFirestoreDocument(env, 'conversations', conversationId);
  const participantIds = document?.fields?.participantIds?.arrayValue?.values || [];
  const ids = participantIds.map(value => value.stringValue).filter(Boolean);
  storagePermissionCache.set(cacheKey, {
    participantIds: ids,
    expiresAt: Date.now() + STORAGE_PERMISSION_CACHE_TTL_MS
  });
  return ids;
}

async function requireConversationParticipant(env, conversationId, uid) {
  return (await getConversationParticipantIds(env, conversationId)).includes(uid);
}

async function requireAvatarAccess(env, ownerId, familyId, requesterId) {
  if (ownerId === undefined || !ownerId) return false;
  const document = await getFirestoreDocument(env, 'users', ownerId);
  if (document?.fields?.familyId?.stringValue === familyId) return true;
  const conversationId = [ownerId, requesterId].sort().join('__');
  const participants = await getConversationParticipantIds(env, conversationId);
  return participants.includes(ownerId) && participants.includes(requesterId);
}

async function canAccessPrivateImage(env, claims, imagePath) {
  const image = normalizePrivateImagePath(imagePath);
  if (image.kind === 'avatar') {
    return await requireAvatarAccess(env, image.ownerId, claims.familyId, claims.uid);
  }
  const participants = await getConversationParticipantIds(env, image.conversationId);
  return participants.includes(claims.uid) && participants.includes(image.ownerId);
}

async function signSupabaseUpload(env, config, image) {
  const endpoint = `${config.url}/storage/v1/object/upload/sign/${encodeURIComponent(config.bucket)}/${encodeStoragePath(image.path)}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.serviceKey}`,
      apikey: config.serviceKey,
      'Content-Type': 'application/json',
      ...(image.upsert ? { 'x-upsert': 'true' } : {})
    },
    body: JSON.stringify({})
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.log('[Storage] Supabase signed upload failed:', response.status);
    throw new Error('Não foi possível preparar o upload da imagem.');
  }
  const signedPath = payload.url || payload.signedURL || payload.signedUrl;
  const parsedSignedUrl = signedPath && /^https:\/\//i.test(signedPath) ? new URL(signedPath) : null;
  const resolvedPath = parsedSignedUrl
    ? parsedSignedUrl.pathname + parsedSignedUrl.search
    : String(signedPath || '');
  const token = payload.token || (resolvedPath ? new URL(resolvedPath, `${config.url}/storage/v1`).searchParams.get('token') : null);
  if (!token) throw new Error('Supabase não retornou um token de upload válido.');

  let uploadUrl;
  if (signedPath && /^https:\/\//i.test(signedPath)) {
    const url = new URL(signedPath);
    url.searchParams.set('token', token);
    uploadUrl = url.toString();
  } else {
    const path = String(signedPath || `/object/upload/sign/${encodeURIComponent(config.bucket)}/${encodeStoragePath(image.path)}`).split('?')[0];
    const storagePath = path.startsWith('/storage/v1/')
      ? path.slice('/storage/v1'.length)
      : path.startsWith('/')
        ? path
        : `/${path}`;
    uploadUrl = `${config.url}/storage/v1${storagePath}?token=${encodeURIComponent(token)}`;
  }

  return { uploadUrl, publishableKey: config.publishableKey };
}

async function signSupabaseRead(env, config, imagePath) {
  const endpoint = `${config.url}/storage/v1/object/sign/${encodeURIComponent(config.bucket)}/${encodeStoragePath(imagePath)}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.serviceKey}`,
      apikey: config.serviceKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ expiresIn: 3600 })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.signedURL) {
    console.log('[Storage] Supabase signed read failed:', response.status);
    throw new Error('Não foi possível gerar um link temporário para a imagem.');
  }
  if (/^https:\/\//i.test(payload.signedURL)) return payload.signedURL;
  const signedPath = String(payload.signedURL);
  const storagePath = signedPath.startsWith('/storage/v1/')
    ? signedPath
    : `/storage/v1${signedPath.startsWith('/') ? signedPath : `/${signedPath}`}`;
  return `${config.url}${storagePath}`;
}

async function storageUploadUrl(request, env) {
  const [claims, error] = await requireUser(request, env);
  if (error) return error;
  const config = getSupabaseStorageConfig(env);
  if (!config) return [503, { error: 'Armazenamento de imagens indisponível. Configure o Supabase no Worker.' }];

  let image;
  try {
    image = normalizeImageUploadRequest(await readJson(request), claims.uid);
  } catch (validationError) {
    return [400, { error: validationError.message }];
  }
  if (image.path.startsWith('chat-images/') &&
      !(await requireConversationParticipant(env, image.path.split('/')[1], claims.uid))) {
    return [403, { error: 'Você não participa desta conversa.' }];
  }

  const signed = await signSupabaseUpload(env, config, image);
  return [200, { ...signed, path: image.path, contentType: image.contentType, upsert: image.upsert }];
}

async function storageReadUrls(request, env) {
  const [claims, error] = await requireUser(request, env);
  if (error) return error;
  const config = getSupabaseStorageConfig(env);
  if (!config) return [503, { error: 'Armazenamento de imagens indisponível. Configure o Supabase no Worker.' }];

  const body = await readJson(request);
  const paths = body?.objectPaths;
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > 50 ||
      paths.some(path => typeof path !== 'string')) {
    return [400, { error: 'Informe de 1 a 50 imagens válidas.' }];
  }
  const uniquePaths = [...new Set(paths)];
  try {
    for (const path of uniquePaths) {
      if (!(await canAccessPrivateImage(env, claims, path))) {
        return [403, { error: 'Você não tem acesso a uma ou mais imagens solicitadas.' }];
      }
    }
    const entries = await Promise.all(uniquePaths.map(async path => [
      path,
      await signSupabaseRead(env, config, path)
    ]));
    return [200, { urls: Object.fromEntries(entries) }];
  } catch (storageError) {
    if (storageError.message === 'Caminho de imagem inválido.') {
      return [400, { error: storageError.message }];
    }
    throw storageError;
  }
}

async function investmentAnalysis(request, env) {
  const [, error] = await requireUser(request, env);
  if (error) return error;
  if (!env.GEMINI_API_KEY) {
    return [503, { error: 'Assistente de investimentos indisponível. Configure a chave da IA no Worker.' }];
  }

  let input;
  try {
    input = normalizeInvestmentAnalysisInput(await readJson(request));
  } catch (validationError) {
    return [400, { error: validationError.message }];
  }

  const model = env.GEMINI_MODEL || 'gemini-3.8-flash';
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(model)) {
    return [503, { error: 'O modelo do assistente não está configurado corretamente.' }];
  }
  const responseSchema = {
    type: 'OBJECT',
    properties: {
      summary: { type: 'STRING' },
      allocations: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            category: {
              type: 'STRING',
              enum: ['Renda fixa', 'ETFs amplos', 'Renda variável diversificada', 'Liquidez']
            },
            percentage: { type: 'INTEGER' },
            rationale: { type: 'STRING' }
          },
          required: ['category', 'percentage', 'rationale']
        }
      },
      cautions: { type: 'ARRAY', items: { type: 'STRING' } }
    },
    required: ['summary', 'allocations', 'cautions']
  };
  const prompt = [
    'Produza uma simulação educacional em português do Brasil, não uma recomendação de investimento.',
    'Não indique tickers, ativos específicos, compras, vendas ou retornos esperados.',
    'Use apenas as categorias permitidas no schema. As porcentagens devem ser inteiras, positivas e somar exatamente 100.',
    'Considere perfil, prazo e composição da carteira apenas para explicar diversificação e riscos; não presuma dados ausentes.',
    'Não afirme que analisou preços em tempo real. Seja conciso, equilibrado e evite promessas.',
    `Dados informados: ${JSON.stringify({
      aporteEmReais: input.amount,
      horizonte: { short: 'até 2 anos', medium: 'de 3 a 5 anos', long: 'mais de 5 anos' }[input.horizon],
      perfil: { conservative: 'conservador', balanced: 'moderado', growth: 'arrojado' }[input.profile],
      carteiraPorTickerEPesoPercentual: input.holdings
    })}`
  ].join('\n');

  let response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: 'Você é um assistente educacional de finanças pessoais. Não substitua um profissional habilitado. Nunca recomende títulos, tickers ou operações específicas.'
            }]
          },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 900,
            responseMimeType: 'application/json',
            responseSchema
          }
        })
      }
    );
  } catch {
    return [502, { error: 'Não foi possível conectar ao assistente agora. Tente novamente mais tarde.' }];
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.log('[AI] Gemini respondeu', response.status);
    return response.status === 429
      ? [429, { error: 'Limite de consultas do assistente atingido. Aguarde e tente novamente.' }]
      : [502, { error: 'O assistente não conseguiu gerar a simulação agora.' }];
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map(part => part.text || '')
    .join('')
    .trim();
  if (!text) return [502, { error: 'O assistente retornou uma resposta vazia. Tente novamente.' }];

  try {
    return [200, buildInvestmentAnalysisResult(text, input.amount)];
  } catch (responseError) {
    console.log('[AI] resposta inválida:', responseError.message);
    return [502, { error: 'Não foi possível validar a simulação gerada. Tente novamente.' }];
  }
}

const ROUTES = {
  'POST /auth/token': authToken,
  'POST /auth/google': authGoogle,
  'POST /fcm/send': fcmSend,
  'GET /market/quote': marketQuote,
  'POST /storage/upload-url': storageUploadUrl,
  'POST /storage/read-urls': storageReadUrls,
  'POST /market/analysis': investmentAnalysis,
  'GET /health': async () => [200, { status: 'healthy' }]
};

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request.headers.get('Origin'));
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const path = new URL(request.url).pathname.replace(/\/+$/, '').replace(/^\/api(?=\/)/, '') || '/';
    const handler = ROUTES[`${request.method} ${path}`];
    if (!handler) return json(404, { error: 'Rota não encontrada' }, cors);
    try {
      const [status, body] = await handler(request, env);
      return json(status, body, cors);
    } catch (err) {
      console.log(`[API] ${request.method} ${path}:`, err.message);
      return json(500, { error: 'Erro interno do servidor' }, cors);
    }
  }
};
