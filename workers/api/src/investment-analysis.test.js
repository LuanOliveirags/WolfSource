import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvestmentAnalysisResult,
  normalizeInvestmentAnalysisInput
} from './investment-analysis.js';
import worker from './index.js';

test('validates and minimizes the investment analysis input', () => {
  assert.deepEqual(normalizeInvestmentAnalysisInput({
    amount: '1000.25',
    horizon: 'medium',
    profile: 'balanced',
    reserveConfirmed: true,
    consent: true,
    holdings: [{ ticker: 'petr4', weight: 25.1234 }]
  }), {
    amount: 1000.25,
    horizon: 'medium',
    profile: 'balanced',
    reserveConfirmed: true,
    holdings: [{ ticker: 'PETR4', weight: 25.1234 }]
  });

  assert.throws(() => normalizeInvestmentAnalysisInput({
    amount: 1000,
    horizon: 'medium',
    profile: 'balanced',
    reserveConfirmed: true,
    consent: true,
    holdings: [{ ticker: 'PETR4', weight: 101 }]
  }), /composição/i);
  assert.throws(() => normalizeInvestmentAnalysisInput({
    amount: 1000,
    horizon: 'medium',
    profile: 'balanced'
  }), /consentimento/i);
});

test('validates allocation totals and calculates amounts that add up to the requested contribution', () => {
  const result = buildInvestmentAnalysisResult(JSON.stringify({
    summary: 'Exemplo educacional.',
    allocations: [
      { category: 'Renda fixa', percentage: 60, rationale: 'Maior estabilidade.' },
      { category: 'ETFs amplos', percentage: 40, rationale: 'Diversificação ampla.' }
    ],
    cautions: ['Considere o prazo e os riscos.']
  }), 1000.01);

  assert.deepEqual(result.allocations.map(item => item.amount), [600.01, 400]);
  assert.equal(result.allocations.reduce((sum, item) => sum + item.amount, 0), 1000.01);
  assert.throws(() => buildInvestmentAnalysisResult(JSON.stringify({
    summary: 'Exemplo.',
    allocations: [
      { category: 'Renda fixa', percentage: 50, rationale: 'Estabilidade.' },
      { category: 'ETFs amplos', percentage: 40, rationale: 'Diversificação.' }
    ],
    cautions: ['Pode haver perdas.']
  }), 1000), /100%/);
});

test('requires a Firebase session before handling investment analysis requests', async () => {
  const response = await worker.fetch(new Request('https://worker.test/api/market/analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 1000 })
  }), {});

  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /login/i);
});
