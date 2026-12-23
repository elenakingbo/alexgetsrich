import { getAccount, computePortfolioEquity } from './db.js';

const CACHE_TTL_MS = 60_000;
let lastLiveSyncAt = 0;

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

export async function syncLiveQuotes(db, { force = false } = {}) {
  const account = getAccount(db);
  if (account.quote_mode !== 'live_fallback') {
    return { updated: 0, fallback: 0, mode: account.quote_mode, skipped: true };
  }
  const nowMs = Date.now();
  if (!force && nowMs - lastLiveSyncAt < CACHE_TTL_MS) {
    return { updated: 0, fallback: 0, mode: account.quote_mode, cached: true };
  }
  lastLiveSyncAt = nowMs;

  const instruments = db.prepare('SELECT symbol, history_json FROM instruments').all();
  const finnhubKey = process.env.FINNHUB_API_KEY?.trim();
  const nowIso = new Date().toISOString();
  const updateStmt = db.prepare(`
    UPDATE instruments
    SET price = ?, prev_close = ?, open_price = ?, day_high = ?, day_low = ?, source = ?, updated_at = ?, history_json = ?
    WHERE symbol = ?
  `);

  let updated = 0;
  let fallback = 0;
  await Promise.all(instruments.map(async (inst) => {
    let quote = finnhubKey ? await fetchFinnhubQuote(inst.symbol, finnhubKey) : null;
    if (!quote) quote = await fetchYahooQuote(inst.symbol);
    if (quote) {
      const existingHist = JSON.parse(inst.history_json || '[]');
      const nextHist = quote.history || [...existingHist.slice(-89), quote.price];
      updateStmt.run(quote.price, quote.prevClose, quote.open, quote.dayHigh, quote.dayLow, 'LIVE', nowIso, JSON.stringify(nextHist), inst.symbol);
      updated += 1;
    } else {
      db.prepare('UPDATE instruments SET source = ?, updated_at = ? WHERE symbol = ?').run('SIM', nowIso, inst.symbol);
      fallback += 1;
    }
  }));

  return { updated, fallback, mode: account.quote_mode, syncedAt: nowIso };
}

export function advanceSimulatedDay(db, steps = 1) {
  const regimeMap = {
    normal: { drift: 0.0016, mult: 1.0 },
    bullish: { drift: 0.0085, mult: 1.05 },
    volatile: { drift: 0.0020, mult: 2.1 },
    pullback: { drift: -0.0075, mult: 1.35 }
  };

  const count = Math.max(1, Math.min(30, Number(steps) || 1));
  for (let step = 0; step < count; step++) {
    const account = getAccount(db);
    const { equity: startEquity } = computePortfolioEquity(db, account);
    const reg = regimeMap[account.market_regime] || regimeMap.normal;

    const d = new Date(account.current_date + 'T12:00:00');
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 6) d.setDate(d.getDate() + 2);
    if (d.getDay() === 0) d.setDate(d.getDate() + 1);
    const nextDate = d.toISOString().slice(0, 10);
    const nextDay = account.day_number + 1;

    const marketFactor = (Math.random() - 0.5) * 0.016 * reg.mult;
    const instruments = db.prepare('SELECT * FROM instruments').all();
    const nowIso = new Date().toISOString();
    const updateInst = db.prepare(`
      UPDATE instruments
      SET price = ?, prev_close = ?, open_price = ?, day_high = ?, day_low = ?, source = 'SIM', updated_at = ?, history_json = ?
      WHERE symbol = ?
    `);

    for (const inst of instruments) {
      const idio = (Math.random() - 0.5) * 2 * inst.volatility * reg.mult;
      const move = reg.drift + marketFactor + idio;
      const nextPrice = Number(Math.max(2, inst.price * (1 + move)).toFixed(2));
      const open = Number((inst.price * (1 + (Math.random() - 0.5) * inst.volatility * 0.5)).toFixed(2));
      const hi = Number((Math.max(open, nextPrice) * (1 + Math.random() * 0.009)).toFixed(2));
      const lo = Number((Math.min(open, nextPrice) * (1 - Math.random() * 0.009)).toFixed(2));
      const hist = JSON.parse(inst.history_json || '[]');
      hist.push(nextPrice);
      while (hist.length > 180) hist.shift();
      updateInst.run(nextPrice, inst.price, open, hi, lo, nowIso, JSON.stringify(hist), inst.symbol);
    }

    db.prepare('UPDATE account_state SET day_number = ?, current_date = ?, day_start_equity = ? WHERE id = 1')
      .run(nextDay, nextDate, startEquity);

    const updatedAccount = getAccount(db);
    const { equity: afterEquity } = computePortfolioEquity(db, updatedAccount);
    db.prepare('INSERT INTO equity_snapshots (day_number, snapshot_date, equity, cash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(nextDay, nextDate, afterEquity, updatedAccount.cash, nowIso);
  }

  return getAccount(db);
}
