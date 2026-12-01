export function normalizeInvestmentPosition({ ticker, quantity, averagePrice }) {
  const normalizedTicker = String(ticker || '').trim().toUpperCase();
  const normalizedQuantity = Number(quantity);
  const normalizedAveragePrice = Number(averagePrice);

  if (!/^[A-Z0-9]{4,6}$/.test(normalizedTicker)) {
    throw new Error('Informe um ticker válido, como PETR4 ou MXRF11.');
  }
  if (!Number.isFinite(normalizedQuantity) || normalizedQuantity <= 0) {
    throw new Error('A quantidade deve ser maior que zero.');
  }
  if (!Number.isFinite(normalizedAveragePrice) || normalizedAveragePrice <= 0) {
    throw new Error('O preço médio deve ser maior que zero.');
  }
  if (!Number.isFinite(normalizedQuantity * normalizedAveragePrice)) {
    throw new Error('O valor desta posição é muito alto.');
  }

  return {
    ticker: normalizedTicker,
    quantity: normalizedQuantity,
    averagePrice: normalizedAveragePrice
  };
}

export function calculatePortfolioSummary(positions, quotes) {
  const safePositions = Array.isArray(positions) ? positions : [];
  const entries = safePositions.map(position => {
    const rawQuantity = Number(position.quantity);
    const rawAveragePrice = Number(position.averagePrice);
    const quantity = Number.isFinite(rawQuantity) && rawQuantity > 0 ? rawQuantity : 0;
    const averagePrice = Number.isFinite(rawAveragePrice) && rawAveragePrice > 0 ? rawAveragePrice : 0;
    const quote = quotes?.[String(position.ticker || '').toUpperCase()];
    const price = Number(quote?.price);

    return {
      cost: quantity * averagePrice,
      marketValue: Number.isFinite(price) && price > 0 ? quantity * price : null
    };
  });
  const pricedEntries = entries.filter(entry => entry.marketValue !== null);
  const investedValue = entries.reduce((sum, entry) => sum + entry.cost, 0);
  const pricedInvestedValue = pricedEntries.reduce((sum, entry) => sum + entry.cost, 0);
  const marketValue = pricedEntries.reduce((sum, entry) => sum + entry.marketValue, 0);

  return {
    investedValue,
    marketValue: safePositions.length === 0 || pricedEntries.length > 0 ? marketValue : null,
    result: pricedEntries.length > 0 ? marketValue - pricedInvestedValue : null,
    pricedCount: pricedEntries.length,
    totalCount: safePositions.length
  };
}

export function normalizeInvestmentQuotes(payload) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  return Object.fromEntries(results.flatMap(result => {
    const quote = result.data || {};
    const price = Number(quote.regularMarketPrice);
    const ticker = String(result.requestedSymbol || result.symbol || '').toUpperCase();
    if (!ticker || !Number.isFinite(price) || price <= 0) return [];

    return [[ticker, {
      symbol: result.symbol || ticker,
      name: quote.shortName || quote.longName || ticker,
      price,
      change: Number(quote.regularMarketChange),
      changePercent: Number(quote.regularMarketChangePercent),
      marketTime: quote.regularMarketTime || null
    }]];
  }));
}

export function normalizeMarketOverview({ tickersPayload, benchmarkPayload }) {
  const results = Array.isArray(tickersPayload?.results) ? tickersPayload.results : [];
  const stocks = results.flatMap(result => {
    const symbol = String(result?.symbol || '').trim().toUpperCase();
    const rawChangePercent = result?.quote?.changePercent;
    const price = Number(result?.quote?.lastPrice);
    const changePercent = Number(rawChangePercent);
    const volume = Number(result?.quote?.volume);
    if (!/^[A-Z0-9]{4,6}$/.test(symbol) || !Number.isFinite(price) || price <= 0 ||
        rawChangePercent === null || rawChangePercent === undefined || rawChangePercent === '' ||
        !Number.isFinite(changePercent) || !Number.isFinite(volume) || volume < 100000) {
      return [];
    }

    return [{
      symbol,
      name: String(result.name || result.longName || symbol),
      price,
      changePercent,
      volume
    }];
  }).sort((left, right) => right.volume - left.volume);

  const benchmarkResult = (Array.isArray(benchmarkPayload?.results) ? benchmarkPayload.results : [])
    .find(result => String(result?.symbol || '').toUpperCase() === 'BOVA11');
  const rawBenchmarkChange = benchmarkResult?.quote?.changePercent;
  const benchmarkPrice = Number(benchmarkResult?.quote?.lastPrice);
  const benchmarkChange = Number(rawBenchmarkChange);
  const benchmark = Number.isFinite(benchmarkPrice) && benchmarkPrice > 0 &&
      rawBenchmarkChange !== null && rawBenchmarkChange !== undefined && rawBenchmarkChange !== '' &&
      Number.isFinite(benchmarkChange)
    ? {
        symbol: 'BOVA11',
        name: String(benchmarkResult.name || benchmarkResult.longName || 'ETF Ibovespa'),
        price: benchmarkPrice,
        changePercent: benchmarkChange
      }
    : null;

  const gainers = stocks.filter(stock => stock.changePercent > 0)
    .sort((left, right) => right.changePercent - left.changePercent)
    .slice(0, 5);
  const losers = stocks.filter(stock => stock.changePercent < 0)
    .sort((left, right) => left.changePercent - right.changePercent)
    .slice(0, 5);
  const positiveCount = stocks.filter(stock => stock.changePercent > 0).length;
  const negativeCount = stocks.filter(stock => stock.changePercent < 0).length;

  return {
    benchmark,
    gainers,
    losers,
    mostTraded: stocks.slice(0, 6),
    breadth: {
      positive: positiveCount,
      negative: negativeCount,
      unchanged: stocks.length - positiveCount - negativeCount,
      total: stocks.length
    },
    requestedAt: tickersPayload?.requestedAt || null
  };
}
