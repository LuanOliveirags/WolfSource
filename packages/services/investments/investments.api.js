import { BACKEND_URL } from '../firebase/firebase.config.js';
import { auth } from '../firebase/firebase.init.js';
import { normalizeInvestmentQuotes, normalizeMarketOverview } from './investments.service.js';

const BRAPI_TICKERS_URL = 'https://brapi.dev/api/v2/tickers';
const MARKET_CACHE_MS = 60 * 1000;
let marketCache = null;

export async function fetchInvestmentQuotes(tickers) {
  const symbols = [...new Set(tickers.map(ticker => String(ticker).toUpperCase()))];
  if (!symbols.length) return {};

  const idToken = await auth?.currentUser?.getIdToken();
  if (!idToken) throw new Error('Sua sessão expirou. Entre novamente para atualizar as cotações.');

  const quotes = {};
  for (let index = 0; index < symbols.length; index += 20) {
    const batch = symbols.slice(index, index + 20);
    const response = await fetch(
      `${BACKEND_URL}/api/market/quote?symbols=${encodeURIComponent(batch.join(','))}`,
      { headers: { Authorization: `Bearer ${idToken}` } }
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || 'Não foi possível consultar as cotações agora.');
    }
    Object.assign(quotes, normalizeInvestmentQuotes(payload));
  }
  return quotes;
}

export async function fetchInvestmentAnalysis(analysis) {
  const idToken = await auth?.currentUser?.getIdToken();
  if (!idToken) throw new Error('Sua sessão expirou. Entre novamente para usar o assistente.');

  const response = await fetch(`${BACKEND_URL}/api/market/analysis`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(analysis)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || 'Não foi possível gerar a simulação agora.');
  }
  return payload;
}

async function fetchPublicTickers(params) {
  const url = new URL(BRAPI_TICKERS_URL);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  const response = await fetch(url);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || payload.error || 'Não foi possível consultar os dados da B3.');
  }
  return payload;
}

export async function fetchMarketOverview({ force = false } = {}) {
  if (!force && marketCache && Date.now() - marketCache.cachedAt < MARKET_CACHE_MS) {
    return marketCache.data;
  }

  try {
    const [tickersPayload, benchmarkResult] = await Promise.all([
      fetchPublicTickers({ sortBy: 'volume', sortOrder: 'desc', limit: '100', subType: 'stock' }),
      fetchPublicTickers({ search: 'BOVA11', limit: '1' })
        .then(payload => ({ payload }))
        .catch(error => ({ error }))
    ]);
    const overview = normalizeMarketOverview({
      tickersPayload,
      benchmarkPayload: benchmarkResult.payload
    });
    const warning = benchmarkResult.error
      ? 'Não foi possível atualizar o indicador BOVA11.'
      : overview.benchmark
        ? null
        : 'A cotação do BOVA11 não está disponível agora.';
    const data = {
      ...overview,
      fetchedAt: new Date().toISOString(),
      stale: false,
      warning
    };
    marketCache = { data, cachedAt: Date.now() };
    return data;
  } catch (error) {
    if (marketCache) {
      return {
        ...marketCache.data,
        stale: true,
        warning: `${marketCache.data.warning ? `${marketCache.data.warning} ` : ''}Falha na atualização: ${error.message}`
      };
    }
    throw error;
  }
}
