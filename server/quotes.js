import { computePortfolioEquityFromStore } from './db.js';

const CACHE_TTL_MS = 60_000;
const LAZY_SYNC_TTL_MS = 5 * 60_000;
let lastLiveSyncAt = 0;
let inflightSync = null;

async function fetchYahooQuote(symbol) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=3mo`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeUp/1.0)' }
    });
    if (!res.ok) return null;
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number') return null;
    const closes = (result?.indicators?.quote?.[0]?.close || [])
      .filter((v) => typeof v === 'number' && Number.isFinite(v))
      .map((v) => Number(v.toFixed(2)));
    const price = Number(meta.regularMarketPrice.toFixed(2));
    // chartPreviousClose reflects the start of the 3mo window; use yesterday's close for daily change.
    const prevClose = closes.length >= 2
      ? closes[closes.length - 2]
      : Number((meta.previousClose || meta.chartPreviousClose || price).toFixed(2));
    if (closes.length >= 2) closes[closes.length - 1] = price;
    return {
      price,
      prevClose,
      open: Number((meta.regularMarketOpen || price).toFixed(2)),
      dayHigh: Number((meta.regularMarketDayHigh || price).toFixed(2)),
      dayLow: Number((meta.regularMarketDayLow || price).toFixed(2)),
      history: closes.length >= 10 ? closes.slice(-90) : null,
      source: 'LIVE'
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFinnhubQuote(symbol, apiKey) {
  if (!apiKey || symbol.endsWith('.TO')) return null; // Free Finnhub tier focuses on US tickers
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(apiKey)}`, {
      signal: controller.signal
    });
    if (!res.ok) return null;
    const q = await res.json();
    if (!q || !q.c || q.c <= 0) return null;
    return {
      price: Number(q.c.toFixed(2)),
      prevClose: Number((q.pc || q.c).toFixed(2)),
      open: Number((q.o || q.c).toFixed(2)),
      dayHigh: Number((q.h || q.c).toFixed(2)),
      dayLow: Number((q.l || q.c).toFixed(2)),
      history: null,
      source: 'LIVE'
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function syncLiveQuotes(store, { force = false, ttlMs = CACHE_TTL_MS } = {}) {
  const account = await store.getAccount();
  if (account.quote_mode !== 'live_fallback') {
    return { updated: 0, fallback: 0, mode: account.quote_mode, skipped: true };
  }
  const nowMs = Date.now();
  if (!force && nowMs - lastLiveSyncAt < ttlMs) {
    return { updated: 0, fallback: 0, mode: account.quote_mode, cached: true };
  }
  if (inflightSync) return inflightSync;

  inflightSync = (async () => {
    lastLiveSyncAt = Date.now();
    const instruments = await store.listInstruments();
    const finnhubKey = process.env.FINNHUB_API_KEY?.trim();
    const nowIso = new Date().toISOString();

    let updated = 0;
    let fallback = 0;
    await Promise.all(instruments.map(async (inst) => {
      let quote = finnhubKey ? await fetchFinnhubQuote(inst.symbol, finnhubKey) : null;
      if (!quote) quote = await fetchYahooQuote(inst.symbol);
      if (quote) {
        const existingHist = JSON.parse(inst.history_json || '[]');
        const nextHist = quote.history || [...existingHist.slice(-89), quote.price];
        await store.updateInstrument(inst.symbol, {
          price: quote.price,
          prev_close: quote.prevClose,
          open_price: quote.open,
          day_high: quote.dayHigh,
          day_low: quote.dayLow,
          source: 'LIVE',
          updated_at: nowIso,
          history_json: JSON.stringify(nextHist)
        });
        updated += 1;
      } else {
        await store.updateInstrument(inst.symbol, { source: 'SIM', updated_at: nowIso });
        fallback += 1;
      }
    }));

    return { updated, fallback, mode: account.quote_mode, syncedAt: nowIso };
  })();

  try {
    return await inflightSync;
  } finally {
    inflightSync = null;
  }
}

export async function maybeRefreshLiveQuotes(store, preloadedAccount = null) {
  const account = preloadedAccount || await store.getAccount();
  if (account.quote_mode !== 'live_fallback') return { skipped: true };
  if (Date.now() - lastLiveSyncAt < LAZY_SYNC_TTL_MS) return { cached: true };
  return syncLiveQuotes(store, { force: false, ttlMs: LAZY_SYNC_TTL_MS });
}

export async function advanceSimulatedDay(store, steps = 1) {
  const regimeMap = {
    normal: { drift: 0.0016, mult: 1.0 },
    bullish: { drift: 0.0085, mult: 1.05 },
    volatile: { drift: 0.0020, mult: 2.1 },
    pullback: { drift: -0.0075, mult: 1.35 }
  };

  const count = Math.max(1, Math.min(30, Number(steps) || 1));
  for (let step = 0; step < count; step++) {
    const account = await store.getAccount();
    const { equity: startEquity } = await computePortfolioEquityFromStore(store, account);
    const reg = regimeMap[account.market_regime] || regimeMap.normal;

    const d = new Date(account.current_date + 'T12:00:00');
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 6) d.setDate(d.getDate() + 2);
    if (d.getDay() === 0) d.setDate(d.getDate() + 1);
    const nextDate = d.toISOString().slice(0, 10);
    const nextDay = account.day_number + 1;

    const marketFactor = (Math.random() - 0.5) * 0.016 * reg.mult;
    const instruments = await store.listInstruments();
    const nowIso = new Date().toISOString();

    await Promise.all(instruments.map(async (inst) => {
      const idio = (Math.random() - 0.5) * 2 * inst.volatility * reg.mult;
      const move = reg.drift + marketFactor + idio;
      const nextPrice = Number(Math.max(2, inst.price * (1 + move)).toFixed(2));
      const open = Number((inst.price * (1 + (Math.random() - 0.5) * inst.volatility * 0.5)).toFixed(2));
      const hi = Number((Math.max(open, nextPrice) * (1 + Math.random() * 0.009)).toFixed(2));
      const lo = Number((Math.min(open, nextPrice) * (1 - Math.random() * 0.009)).toFixed(2));
      const hist = JSON.parse(inst.history_json || '[]');
      hist.push(nextPrice);
      while (hist.length > 180) hist.shift();
      await store.updateInstrument(inst.symbol, {
        price: nextPrice,
        prev_close: inst.price,
        open_price: open,
        day_high: hi,
        day_low: lo,
        source: 'SIM',
        updated_at: nowIso,
        history_json: JSON.stringify(hist)
      });
    }));

    await store.updateAccount({
      day_number: nextDay,
      current_date: nextDate,
      day_start_equity: startEquity
    });

    const updatedAccount = await store.getAccount();
    const { equity: afterEquity } = await computePortfolioEquityFromStore(store, updatedAccount);
    await store.insertSnapshot({
      day_number: nextDay,
      snapshot_date: nextDate,
      equity: afterEquity,
      cash: updatedAccount.cash,
      created_at: nowIso
    });
  }

  return store.getAccount();
}
