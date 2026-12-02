const RISK_PROFILES = new Set(['conservative', 'balanced', 'growth']);
const HORIZONS = new Set(['short', 'medium', 'long']);
const CATEGORIES = new Set([
  'Renda fixa',
  'ETFs amplos',
  'Renda variável diversificada',
  'Liquidez'
]);

export function normalizeInvestmentAnalysisInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Informe os dados da simulação.');
  }

  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
    throw new Error('Informe um aporte entre R$ 0,01 e R$ 10.000.000,00.');
  }
  if (Math.round(amount * 100) < 1) {
    throw new Error('O aporte mínimo para a simulação é R$ 0,01.');
  }
  if (body.consent !== true || body.reserveConfirmed !== true) {
    throw new Error('Confirme o consentimento e a disponibilidade do valor para continuar.');
  }
  if (!HORIZONS.has(body.horizon)) {
    throw new Error('Selecione um prazo válido.');
  }
  if (!RISK_PROFILES.has(body.profile)) {
    throw new Error('Selecione um perfil de risco válido.');
  }

  const rawHoldings = body.holdings === undefined ? [] : body.holdings;
  if (!Array.isArray(rawHoldings) || rawHoldings.length > 30) {
    throw new Error('A carteira informada não é válida.');
  }

  const holdings = rawHoldings.map(holding => {
    const ticker = String(holding?.ticker || '').trim().toUpperCase();
    const weight = Number(holding?.weight);
    if (!/^[A-Z0-9]{4,6}$/.test(ticker) || !Number.isFinite(weight) || weight <= 0 || weight > 100) {
      throw new Error('A composição da carteira informada não é válida.');
    }
    return { ticker, weight };
  });
  const totalWeight = holdings.reduce((sum, holding) => sum + holding.weight, 0);
  if (totalWeight > 100.1) {
    throw new Error('A composição da carteira não pode ultrapassar 100%.');
  }

  return {
    amount: Math.round(amount * 100) / 100,
    horizon: body.horizon,
    profile: body.profile,
    reserveConfirmed: true,
    holdings
  };
}

export function buildInvestmentAnalysisResult(text, amount) {
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error('A resposta da IA não está em um formato válido.');
  }

  const summary = String(result?.summary || '').trim();
  const rawAllocations = result?.allocations;
  const rawCautions = result?.cautions;
  if (!summary || summary.length > 500 ||
      !Array.isArray(rawAllocations) || rawAllocations.length < 1 || rawAllocations.length > 4 ||
      !Array.isArray(rawCautions) || rawCautions.length < 1 || rawCautions.length > 4) {
    throw new Error('A resposta da IA está incompleta.');
  }

  const seenCategories = new Set();
  const allocations = rawAllocations.map(allocation => {
    const category = String(allocation?.category || '');
    const percentage = Number(allocation?.percentage);
    const rationale = String(allocation?.rationale || '').trim();
    if (!CATEGORIES.has(category) || seenCategories.has(category) ||
        !Number.isInteger(percentage) || percentage <= 0 || percentage > 100 ||
        !rationale || rationale.length > 240) {
      throw new Error('A resposta da IA contém uma alocação inválida.');
    }
    seenCategories.add(category);
    return { category, percentage, rationale };
  });
  if (allocations.reduce((sum, allocation) => sum + allocation.percentage, 0) !== 100) {
    throw new Error('A distribuição proposta pela IA não totaliza 100%.');
  }

  const cautions = rawCautions.map(caution => {
    const textValue = String(caution || '').trim();
    if (!textValue || textValue.length > 240) {
      throw new Error('A resposta da IA contém um alerta inválido.');
    }
    return textValue;
  });

  let remainingCents = Math.round(amount * 100);
  const normalizedAllocations = allocations.map((allocation, index) => {
    const cents = index === allocations.length - 1
      ? remainingCents
      : Math.round(amount * allocation.percentage);
    remainingCents -= cents;
    return { ...allocation, amount: cents / 100 };
  });

  return {
    summary,
    allocations: normalizedAllocations,
    cautions,
    disclaimer: 'Simulação educacional gerada por IA; não é recomendação de investimento nem garantia de retorno.'
  };
}
