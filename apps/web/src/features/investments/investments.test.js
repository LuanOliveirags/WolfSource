import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePortfolioSummary,
  normalizeInvestmentPosition,
  normalizeInvestmentQuotes,
  normalizeMarketOverview
} from '../../../../../packages/services/investments/investments.service.js';

test('normalizes and validates a manual position', () => {
  assert.deepEqual(normalizeInvestmentPosition({
    ticker: ' petr4 ',
    quantity: '2.5',
    averagePrice: '30.40'
  }), {
    ticker: 'PETR4',
    quantity: 2.5,
    averagePrice: 30.4
  });

  assert.throws(() => normalizeInvestmentPosition({
    ticker: 'PETR4;DROP',
    quantity: 1,
    averagePrice: 20
  }), /ticker válido/);
});

test('calculates cost basis and marks portfolio results as partial when quotes are missing', () => {
  const summary = calculatePortfolioSummary([
    { ticker: 'PETR4', quantity: 2, averagePrice: 30 },
    { ticker: 'VALE3', quantity: 1, averagePrice: 60 }
  ], {
    PETR4: { price: 35 }
  });

  assert.deepEqual(summary, {
    investedValue: 120,
    marketValue: 70,
    result: 10,
    pricedCount: 1,
    totalCount: 2
  });
});

test('maps brapi results by requested ticker and ignores entries without a usable price', () => {
  const quotes = normalizeInvestmentQuotes({
    results: [
      { requestedSymbol: 'PETR4', symbol: 'PETR4', data: { regularMarketPrice: 42, shortName: 'Petrobras' } },
      { requestedSymbol: 'VALE3', symbol: 'VALE3', data: { regularMarketPrice: null } }
    ]
  });

  assert.equal(quotes.PETR4.price, 42);
  assert.equal(quotes.PETR4.name, 'Petrobras');
  assert.equal(Object.hasOwn(quotes, 'VALE3'), false);
});

test('builds a liquid-market overview and keeps BOVA11 identified as the benchmark proxy', () => {
  const overview = normalizeMarketOverview({
    tickersPayload: {
      requestedAt: '2026-12-01T12:00:00.000Z',
      results: [
        { symbol: 'PETR4', name: 'Petrobras', quote: { lastPrice: 40, changePercent: 2, volume: 900000 } },
        { symbol: 'VALE3', name: 'Vale', quote: { lastPrice: 60, changePercent: -1.5, volume: 800000 } },
        { symbol: 'ITUB4', name: 'Itaú', quote: { lastPrice: 30, changePercent: 0, volume: 500000 } },
        { symbol: 'BBDC4', name: 'Sem variação disponível', quote: { lastPrice: 12, changePercent: null, volume: 400000 } },
        { symbol: 'SMALL3', name: 'Baixa liquidez', quote: { lastPrice: 1, changePercent: 30, volume: 500 } }
      ]
    },
    benchmarkPayload: {
      results: [
        { symbol: 'BOVA11', name: 'ETF Ibovespa', quote: { lastPrice: 120, changePercent: 0.8 } }
      ]
    }
  });

  assert.equal(overview.benchmark.symbol, 'BOVA11');
  assert.equal(overview.benchmark.price, 120);
  assert.deepEqual(overview.gainers.map(stock => stock.symbol), ['PETR4']);
  assert.deepEqual(overview.losers.map(stock => stock.symbol), ['VALE3']);
  assert.deepEqual(overview.breadth, { positive: 1, negative: 1, unchanged: 1, total: 3 });
  assert.equal(overview.mostTraded.some(stock => stock.symbol === 'SMALL3'), false);
  assert.equal(overview.requestedAt, '2026-12-01T12:00:00.000Z');
});
