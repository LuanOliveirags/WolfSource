import { state, getFamilyId } from '../../../../../packages/core/state/store.js';
import { calculatePortfolioSummary, normalizeInvestmentPosition } from '../../../../../packages/services/investments/investments.service.js';
import { fetchInvestmentAnalysis, fetchInvestmentQuotes, fetchMarketOverview } from '../../../../../packages/services/investments/investments.api.js';
import { saveDataToStorage, saveToFirebase, deleteFromFirebase } from '../../../../../packages/services/firebase/firebase.service.js';
import { esc, formatCurrency, generateId, showAlert } from '../../../../../packages/utils/helpers.js';

let quotesByTicker = {};
let quoteUpdatedAt = null;
let loadingQuotes = false;
let loadingMarket = false;

const formatMarketPercent = value => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
const marketVolumeFormatter = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

export function openInvestments() {
  renderInvestments();
  refreshMarketOverview();
  if (state.investments.length) refreshInvestmentQuotes();
}

export function refreshInvestmentsIfOpen() {
  if (!document.getElementById('investments')?.classList.contains('active')) return;
  renderInvestments();
}

export function setupInvestmentListeners() {
  document.getElementById('investmentAddBtn')?.addEventListener('click', () => openInvestmentModal());
  document.getElementById('investmentRefreshBtn')?.addEventListener('click', () => refreshInvestmentQuotes());
  document.getElementById('marketRefreshBtn')?.addEventListener('click', () => refreshMarketOverview(true));
  document.getElementById('investmentForm')?.addEventListener('submit', saveInvestmentPosition);
  document.getElementById('investmentAnalysisForm')?.addEventListener('submit', handleInvestmentAnalysis);
  document.getElementById('investmentTicker')?.addEventListener('input', event => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });
  document.getElementById('investmentPositions')?.addEventListener('click', handlePositionAction);
}

async function refreshMarketOverview(force = false) {
  if (loadingMarket) return;

  const refreshButton = document.getElementById('marketRefreshBtn');
  const status = document.getElementById('marketUpdatedAt');
  loadingMarket = true;
  if (refreshButton) {
    refreshButton.disabled = true;
    refreshButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Buscando mercado</span>';
  }
  if (status) {
    status.classList.remove('is-error');
    status.textContent = 'Consultando cotações da B3…';
  }

  try {
    const overview = await fetchMarketOverview({ force });
    renderMarketOverview(overview);
  } catch (error) {
    console.error('Erro ao carregar visão geral do mercado:', error);
    if (status) {
      status.classList.add('is-error');
      status.textContent = error.message || 'Não foi possível carregar o mercado.';
    }
    renderMarketUnavailable(error.message || 'Tente atualizar novamente em instantes.');
  } finally {
    loadingMarket = false;
    if (refreshButton) {
      refreshButton.disabled = false;
      refreshButton.innerHTML = '<i class="fa-solid fa-rotate"></i><span>Atualizar mercado</span>';
    }
  }
}

function renderMarketOverview(overview) {
  const status = document.getElementById('marketUpdatedAt');
  if (status) {
    status.classList.toggle('is-error', Boolean(overview.warning));
    const timestamp = new Date(overview.requestedAt || overview.fetchedAt);
    const timeLabel = Number.isNaN(timestamp.getTime())
      ? 'horário indisponível'
      : timestamp.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    const prefix = overview.stale ? 'Dados em cache · ' : '';
    status.textContent = `${prefix}${overview.warning ? `${overview.warning} · ` : ''}Consulta ${timeLabel}`;
  }

  const indexCard = document.getElementById('marketIndexCard');
  if (overview.benchmark) {
    const benchmark = overview.benchmark;
    const changeClass = getMarketChangeClass(benchmark.changePercent);
    indexCard.innerHTML = `
      <span class="market-card-kicker"><i class="fa-solid fa-chart-line"></i> TERMÔMETRO DO IBOVESPA</span>
      <div class="market-index-content">
        <div>
          <strong class="market-index-symbol">${esc(benchmark.symbol)}</strong>
          <span class="market-index-description">ETF usado como proxy do índice</span>
        </div>
        <div class="market-index-quote">
          <strong>${formatCurrency(benchmark.price)}</strong>
          <span class="market-change ${changeClass}">${formatMarketPercent(benchmark.changePercent)} hoje</span>
        </div>
      </div>`;
  } else {
    indexCard.innerHTML = `
      <span class="market-card-kicker"><i class="fa-solid fa-chart-line"></i> TERMÔMETRO DO IBOVESPA</span>
      <strong class="market-index-symbol">BOVA11</strong>
      <span class="market-index-description">Indicador temporariamente indisponível.</span>`;
  }

  const breadth = overview.breadth;
  document.getElementById('marketBreadth').innerHTML = `
    <div><strong class="market-positive">${breadth.positive}</strong><span>Em alta</span></div>
    <div><strong class="market-negative">${breadth.negative}</strong><span>Em queda</span></div>
    <div><strong>${breadth.unchanged}</strong><span>Estáveis</span></div>`;
  document.getElementById('marketBreadthCaption').textContent = breadth.total
    ? `Variação de ${breadth.total} ações com volume diário acima de 100 mil.`
    : 'Sem ações líquidas disponíveis nesta consulta.';
  document.getElementById('marketGainers').innerHTML = renderMarketAssetList(overview.gainers, 'positive');
  document.getElementById('marketLosers').innerHTML = renderMarketAssetList(overview.losers, 'negative');
  document.getElementById('marketMostTraded').innerHTML = renderMostTraded(overview.mostTraded);
}

function renderMarketUnavailable(message) {
  const status = document.getElementById('marketUpdatedAt');
  const messageHtml = `<p class="market-empty">${esc(message)}</p>`;
  if (status) status.classList.add('is-error');
  document.getElementById('marketIndexCard').innerHTML = `
    <span class="market-card-kicker"><i class="fa-solid fa-chart-line"></i> TERMÔMETRO DO IBOVESPA</span>
    <span class="market-index-description">${esc(message)}</span>`;
  document.getElementById('marketBreadth').innerHTML = `
    <div><strong>—</strong><span>Em alta</span></div>
    <div><strong>—</strong><span>Em queda</span></div>
    <div><strong>—</strong><span>Estáveis</span></div>`;
  document.getElementById('marketBreadthCaption').textContent = 'Os indicadores serão exibidos quando a consulta voltar a funcionar.';
  document.getElementById('marketGainers').innerHTML = messageHtml;
  document.getElementById('marketLosers').innerHTML = messageHtml;
  document.getElementById('marketMostTraded').innerHTML = messageHtml;
}

function getInvestmentAnalysisHoldings() {
  const positions = state.investments || [];
  if (!positions.length) return [];
  const quotedPositions = positions.flatMap(position => {
    const ticker = String(position.ticker || '').toUpperCase();
    const quantity = Number(position.quantity);
    const price = Number(quotesByTicker[ticker]?.price);
    const value = quantity * price;
    return Number.isFinite(value) && value > 0 ? [{ ticker, value }] : [];
  });
  if (quotedPositions.length !== positions.length) return [];
  const portfolioValue = quotedPositions.reduce((sum, position) => sum + position.value, 0);
  if (!portfolioValue) return [];

  return quotedPositions.map(position => ({
    ticker: position.ticker,
    weight: Math.round(position.value / portfolioValue * 1_000_000) / 10_000
  }));
}

async function handleInvestmentAnalysis(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;

  const submitButton = document.getElementById('investmentAnalysisSubmit');
  const resultElement = document.getElementById('investmentAnalysisResult');
  submitButton.disabled = true;
  submitButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Gerando simulação…';
  resultElement.hidden = false;
  resultElement.innerHTML = '<p class="market-loading">A IA está preparando uma simulação. Isso pode levar alguns segundos…</p>';

  try {
    const result = await fetchInvestmentAnalysis({
      amount: document.getElementById('investmentAnalysisAmount').value,
      horizon: document.getElementById('investmentAnalysisHorizon').value,
      profile: document.getElementById('investmentAnalysisProfile').value,
      reserveConfirmed: document.getElementById('investmentAnalysisReserve').checked,
      consent: document.getElementById('investmentAnalysisConsent').checked,
      holdings: getInvestmentAnalysisHoldings()
    });
    resultElement.innerHTML = renderInvestmentAnalysis(result);
  } catch (error) {
    resultElement.innerHTML = `<p class="market-empty" role="alert">${esc(error.message || 'Não foi possível gerar a simulação.')}</p>`;
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Gerar simulação';
  }
}

function renderInvestmentAnalysis(result) {
  const allocations = Array.isArray(result.allocations) ? result.allocations : [];
  const cautions = Array.isArray(result.cautions) ? result.cautions : [];
  return `
    <h4>Uma possibilidade para refletir</h4>
    <p class="investment-analysis-summary">${esc(result.summary || '')}</p>
    <div class="investment-analysis-allocations">
      ${allocations.map(allocation => `
        <article class="investment-analysis-allocation">
          <div class="investment-analysis-allocation-heading">
            <strong>${esc(allocation.category)}</strong>
            <span>${Number(allocation.percentage)}% · ${formatCurrency(Number(allocation.amount))}</span>
          </div>
          <p>${esc(allocation.rationale || '')}</p>
        </article>`).join('')}
    </div>
    ${cautions.length ? `
      <div class="investment-analysis-cautions">
        <strong>Pontos de atenção</strong>
        <ul>${cautions.map(caution => `<li>${esc(caution)}</li>`).join('')}</ul>
      </div>` : ''}
    <p class="investment-analysis-disclaimer">${esc(result.disclaimer || 'Simulação educacional gerada por IA; não é recomendação de investimento nem garantia de retorno.')}</p>`;
}

function renderMarketAssetList(assets, direction) {
  if (!assets.length) return '<p class="market-empty">Nenhum ativo neste grupo agora.</p>';
  return assets.map(asset => `
    <article class="market-asset-row">
      <div class="market-asset-identity">
        <strong>${esc(asset.symbol)}</strong>
        <span>${esc(asset.name)}</span>
      </div>
      <div class="market-asset-quote">
        <span>${formatCurrency(asset.price)}</span>
        <strong class="market-change ${direction}">${formatMarketPercent(asset.changePercent)}</strong>
      </div>
    </article>`).join('');
}

function renderMostTraded(assets) {
  if (!assets.length) return '<p class="market-empty">Nenhum ativo disponível agora.</p>';
  return assets.map(asset => `
    <article class="market-most-traded-row">
      <div class="market-asset-identity">
        <strong>${esc(asset.symbol)}</strong>
        <span>${esc(asset.name)}</span>
      </div>
      <span class="market-most-traded-volume">${marketVolumeFormatter.format(asset.volume)} ações</span>
      <span>${formatCurrency(asset.price)}</span>
      <strong class="market-change ${getMarketChangeClass(asset.changePercent)}">${formatMarketPercent(asset.changePercent)}</strong>
    </article>`).join('');
}

function getMarketChangeClass(value) {
  return value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral';
}

function openInvestmentModal(position = null) {
  const form = document.getElementById('investmentForm');
  form.reset();
  document.getElementById('investmentEditId').value = position?.id || '';
  document.getElementById('investmentTicker').readOnly = Boolean(position);
  document.getElementById('investmentTicker').value = position?.ticker || '';
  document.getElementById('investmentQuantity').value = position?.quantity ?? '';
  document.getElementById('investmentAveragePrice').value = position?.averagePrice ?? '';
  document.getElementById('investmentModalTitle').innerHTML = position
    ? '<i class="fa-solid fa-pen"></i> Editar posição'
    : '<i class="fa-solid fa-chart-pie"></i> Adicionar ativo';
  document.getElementById('investmentModal').classList.add('active');
  document.getElementById('investmentTicker').focus();
}

async function saveInvestmentPosition(event) {
  event.preventDefault();
  const familyId = getFamilyId();
  if (!familyId) {
    showAlert('Não foi possível identificar a família. Entre novamente.', 'danger');
    return;
  }

  const saveButton = document.getElementById('investmentSaveBtn');
  const editId = document.getElementById('investmentEditId').value;
  try {
    const values = normalizeInvestmentPosition({
      ticker: document.getElementById('investmentTicker').value,
      quantity: document.getElementById('investmentQuantity').value,
      averagePrice: document.getElementById('investmentAveragePrice').value
    });
    const duplicate = state.investments.some(position =>
      String(position.ticker || '').toUpperCase() === values.ticker && position.id !== editId
    );
    if (duplicate) {
      showAlert('Esse ticker já está na carteira. Edite a posição existente.', 'warning');
      return;
    }

    saveButton.disabled = true;
    const previous = state.investments.find(position => position.id === editId);
    const position = {
      ...previous,
      ...values,
      id: previous?.id || generateId(),
      createdAt: previous?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    state.investments = previous
      ? state.investments.map(item => item.id === editId ? position : item)
      : [position, ...state.investments];

    saveDataToStorage();
    await saveToFirebase('investments', position);
    document.getElementById('investmentModal').classList.remove('active');
    renderInvestments();
    showAlert('Posição salva na carteira.', 'success');
    if (!quotesByTicker[position.ticker]) refreshInvestmentQuotes();
  } catch (error) {
    showAlert(error.message || 'Não foi possível salvar esta posição.', 'danger');
  } finally {
    saveButton.disabled = false;
  }
}

async function handlePositionAction(event) {
  const button = event.target.closest('[data-investment-action]');
  if (!button) return;
  const position = state.investments.find(item => item.id === button.dataset.id);
  if (!position) return;

  if (button.dataset.investmentAction === 'edit') {
    openInvestmentModal(position);
    return;
  }
  if (button.dataset.investmentAction === 'delete') {
    if (!confirm(`Remover ${position.ticker} da carteira?`)) return;
    state.investments = state.investments.filter(item => item.id !== position.id);
    saveDataToStorage();
    await deleteFromFirebase('investments', position.id);
    renderInvestments();
    showAlert('Ativo removido da carteira.', 'success');
  }
}

async function refreshInvestmentQuotes() {
  if (loadingQuotes) return;
  const positions = state.investments || [];
  if (!positions.length) {
    renderInvestments();
    return;
  }

  const refreshButton = document.getElementById('investmentRefreshBtn');
  loadingQuotes = true;
  if (refreshButton) {
    refreshButton.disabled = true;
    refreshButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Buscando...</span>';
  }
  setQuoteStatus('Consultando a brapi…');

  try {
    const quotes = await fetchInvestmentQuotes(positions.map(position => position.ticker));
    const refreshedTickers = new Set(positions.map(position => String(position.ticker).toUpperCase()));
    quotesByTicker = Object.fromEntries(
      Object.entries(quotesByTicker).filter(([ticker]) => !refreshedTickers.has(ticker))
    );
    quotesByTicker = { ...quotesByTicker, ...quotes };
    quoteUpdatedAt = new Date();
    renderInvestments();
    const pricedCount = positions.filter(position => quotesByTicker[position.ticker]).length;
    setQuoteStatus(`${pricedCount} de ${positions.length} ativos com cotação · atualizado às ${quoteUpdatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
  } catch (error) {
    console.error('Erro ao atualizar cotações da carteira:', error);
    setQuoteStatus(error.message || 'Não foi possível atualizar as cotações.');
  } finally {
    loadingQuotes = false;
    if (refreshButton) {
      refreshButton.disabled = false;
      refreshButton.innerHTML = '<i class="fa-solid fa-rotate"></i><span>Atualizar cotações</span>';
    }
  }
}

function setQuoteStatus(message) {
  const status = document.getElementById('investmentQuoteStatus');
  if (status) status.textContent = message;
}

function renderInvestments() {
  const positions = Array.isArray(state.investments) ? state.investments : [];
  const summary = calculatePortfolioSummary(positions, quotesByTicker);
  const marketValue = document.getElementById('investmentMarketValue');
  const investedValue = document.getElementById('investmentInvestedValue');
  const resultValue = document.getElementById('investmentResult');
  const count = document.getElementById('investmentPositionCount');
  const container = document.getElementById('investmentPositions');

  if (!container) return;
  marketValue.textContent = summary.marketValue === null ? '—' : formatCurrency(summary.marketValue);
  investedValue.textContent = formatCurrency(summary.investedValue);
  resultValue.textContent = summary.result === null ? '—' : formatCurrency(summary.result);
  resultValue.classList.toggle('positive', summary.result > 0);
  resultValue.classList.toggle('negative', summary.result < 0);
  count.textContent = `${positions.length} ${positions.length === 1 ? 'ativo' : 'ativos'}`;

  if (!positions.length) {
    container.innerHTML = `
      <div class="investment-empty">
        <div class="investment-empty-icon"><i class="fa-solid fa-seedling"></i></div>
        <h4>Seu patrimônio começa com um passo</h4>
        <p>Adicione uma posição para acompanhar valor investido e cotações em um só lugar.</p>
        <button type="button" class="btn-primary" data-investment-empty-add><i class="fa-solid fa-plus"></i> Adicionar primeiro ativo</button>
      </div>`;
    container.querySelector('[data-investment-empty-add]')?.addEventListener('click', () => openInvestmentModal());
    setQuoteStatus('Adicione um ativo para acompanhar sua carteira.');
    return;
  }

  const missingCount = positions.length - summary.pricedCount;
  if (summary.pricedCount === 0 && !loadingQuotes && !quoteUpdatedAt) {
    setQuoteStatus('Atualize as cotações para ver o valor de mercado.');
  } else if (missingCount > 0 && quoteUpdatedAt) {
    setQuoteStatus(`${summary.pricedCount} de ${positions.length} ativos com cotação · ${missingCount} sem cotação disponível`);
  } else if (quoteUpdatedAt) {
    setQuoteStatus(`Cotações consultadas às ${quoteUpdatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
  }

  container.innerHTML = positions.map(position => renderPosition(position)).join('');
}

function renderPosition(position) {
  const ticker = String(position.ticker || 'ATIVO').toUpperCase();
  const rawQuantity = Number(position.quantity);
  const rawAveragePrice = Number(position.averagePrice);
  const quantity = Number.isFinite(rawQuantity) && rawQuantity > 0 ? rawQuantity : 0;
  const averagePrice = Number.isFinite(rawAveragePrice) && rawAveragePrice > 0 ? rawAveragePrice : 0;
  const quote = quotesByTicker[ticker];
  const marketValue = quote ? quantity * quote.price : null;
  const investedValue = quantity * averagePrice;
  const result = marketValue === null ? null : marketValue - investedValue;
  const resultClass = result === null ? '' : result > 0 ? 'positive' : result < 0 ? 'negative' : '';
  const change = Number.isFinite(quote?.changePercent)
    ? `${quote.changePercent > 0 ? '+' : ''}${quote.changePercent.toFixed(2)}% hoje`
    : 'Cotação do dia indisponível';
  const name = quote?.name || 'Ativo B3';

  return `
    <article class="investment-position">
      <div class="investment-position-identity">
        <div class="investment-ticker-mark">${esc(ticker.slice(0, 4))}</div>
        <div><strong>${esc(ticker)}</strong><span>${esc(name)}</span></div>
      </div>
      <div class="investment-position-metric">
        <strong>${marketValue === null ? '<span class="investment-unavailable">Cotação indisponível</span>' : formatCurrency(marketValue)}</strong>
        <span>${marketValue === null ? `${quantity} cotas/ações` : `${quantity} × ${formatCurrency(quote.price)}`}</span>
      </div>
      <div class="investment-position-metric">
        <strong class="${resultClass}">${result === null ? '—' : formatCurrency(result)}</strong>
        <span>${result === null ? change : `${change} · custo ${formatCurrency(investedValue)}`}</span>
      </div>
      <div class="investment-position-actions">
        <button type="button" class="investment-icon-btn" data-investment-action="edit" data-id="${esc(position.id)}" aria-label="Editar ${esc(ticker)}" title="Editar posição"><i class="fa-solid fa-pen"></i></button>
        <button type="button" class="investment-icon-btn danger" data-investment-action="delete" data-id="${esc(position.id)}" aria-label="Remover ${esc(ticker)}" title="Remover posição"><i class="fa-solid fa-trash"></i></button>
      </div>
    </article>`;
}
