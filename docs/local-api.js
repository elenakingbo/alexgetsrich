const DB_KEY = 'tradeup_pages_db_v1';

const SEED_INSTRUMENTS = [
  { symbol: 'VFV.TO', name: 'Vanguard S&P 500 CAD', market: 'TSX', type: 'ETF', price: 142.80, vol: 0.011, desc: 'Tracks the S&P 500 index in Canadian dollars.' },
  { symbol: 'XIU.TO', name: 'iShares S&P/TSX 60', market: 'TSX', type: 'ETF', price: 40.35, vol: 0.010, desc: 'Top 60 large-cap Canadian companies.' },
  { symbol: 'SHOP.TO', name: 'Shopify Inc.', market: 'TSX', type: 'Stock', price: 152.40, vol: 0.028, desc: 'Canadian e-commerce platform leader.' },
  { symbol: 'RY.TO', name: 'Royal Bank of Canada', market: 'TSX', type: 'Stock', price: 174.15, vol: 0.012, desc: 'Largest Canadian bank and dividend payer.' },
  { symbol: 'TD.TO', name: 'Toronto-Dominion Bank', market: 'TSX', type: 'Stock', price: 79.60, vol: 0.013, desc: 'Major North American retail bank.' },
  { symbol: 'AAPL', name: 'Apple Inc.', market: 'US', type: 'Stock', price: 248.20, vol: 0.016, desc: 'Consumer devices, software, and services.' },
  { symbol: 'MSFT', name: 'Microsoft Corp.', market: 'US', type: 'Stock', price: 446.50, vol: 0.015, desc: 'Cloud infrastructure, productivity, and AI.' },
  { symbol: 'NVDA', name: 'NVIDIA Corp.', market: 'US', type: 'Stock', price: 138.90, vol: 0.032, desc: 'GPUs and AI accelerated computing.' },
  { symbol: 'AMZN', name: 'Amazon.com Inc.', market: 'US', type: 'Stock', price: 224.30, vol: 0.020, desc: 'E-commerce and AWS cloud computing.' },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', market: 'US', type: 'Stock', price: 193.75, vol: 0.018, desc: 'Search, YouTube, Android, and cloud.' },
  { symbol: 'TSLA', name: 'Tesla Inc.', market: 'US', type: 'Stock', price: 412.60, vol: 0.036, desc: 'Electric vehicles, storage, and autonomy.' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF', market: 'US', type: 'ETF', price: 602.15, vol: 0.011, desc: 'Broad US large-cap market benchmark.' },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust', market: 'US', type: 'ETF', price: 524.80, vol: 0.016, desc: 'Tracks the Nasdaq-100 growth companies.' }
];

const DEFAULT_SETTINGS = {
  teenName: 'Alex',
  parentName: 'Mom',
  parentEmail: 'parent@example.com',
  currency: 'CAD',
  startingCash: 10000,
  milestoneProfit: 300,
  payoutPercent: 25,
  monthlyCap: 150,
  maxPositionPct: 40,
  dailyLossLimit: 300,
  requireNote: false,
  commissionFee: 0,
  usFxFeePct: 1.5,
  quoteMode: 'simulated',
  marketRegime: 'normal'
};

let parentAuthed = false;

function seedHistory(basePrice, vol, days = 90) {
  const prices = [];
  let p = basePrice * (0.88 + Math.random() * 0.10);
  for (let i = 0; i < days - 1; i++) {
    p = Math.max(basePrice * 0.45, p * (1 + 0.001 + (Math.random() - 0.5) * 2 * vol));
    prices.push(Number(p.toFixed(2)));
  }
  prices.push(Number(basePrice.toFixed(2)));
  return prices;
}

function createFreshDb(settingsOverride = {}, pin = '1234') {
  const settings = { ...DEFAULT_SETTINGS, ...settingsOverride };
  const today = new Date().toISOString().slice(0, 10);
  const instruments = SEED_INSTRUMENTS.map((s) => {
    const history = seedHistory(s.price, s.vol, 90);
    const prev = history[history.length - 2];
    const open = Number(((prev + s.price) / 2).toFixed(2));
    return {
      ...s,
      prevClose: prev,
      open,
      dayHigh: Number((Math.max(prev, s.price) * 1.006).toFixed(2)),
      dayLow: Number((Math.min(prev, s.price) * 0.994).toFixed(2)),
      source: 'SIM',
      updatedAt: new Date().toISOString(),
      history
    };
  });
  return {
    day: 1,
    currentDate: today,
    cash: settings.startingCash,
    realizedProfit: 0,
    lastReportedProfit: 0,
    dayStartEquity: settings.startingCash,
    positions: {},
    trades: [],
    reports: [],
    equityCurve: [{ day: 1, date: today, equity: settings.startingCash, cash: settings.startingCash }],
    instruments,
    settings,
    parentPin: pin
  };
}

function loadDb() {
  try {
    const raw = JSON.parse(localStorage.getItem(DB_KEY) || 'null');
    if (raw && Array.isArray(raw.instruments) && raw.settings) {
      let dirty = false;
      if (!raw.settingsVersion && raw.settings.payoutPercent === 10 && raw.settings.milestoneProfit === 500) {
        raw.settings.milestoneProfit = 300;
        raw.settings.payoutPercent = 35;
        raw.settings.monthlyCap = 150;
        raw.settingsVersion = 2;
        dirty = true;
      }
      if (raw.settings.parentName === 'Parent') {
        raw.settings.parentName = 'Mom';
        dirty = true;
      }
      if (raw.settings.commissionFee === undefined) {
        raw.settings.commissionFee = 0;
        dirty = true;
      }
      if (raw.settings.usFxFeePct === undefined) {
        raw.settings.usFxFeePct = 1.5;
        raw.settingsVersion = 3;
        dirty = true;
      }
      if ((raw.settingsVersion || 0) < 4 && raw.settings.payoutPercent === 35) {
        raw.settings.payoutPercent = 25;
        raw.settingsVersion = 4;
        dirty = true;
      }
      if (dirty) saveDb(raw);
      return raw;
    }
  } catch {}
  const fresh = createFreshDb();
  fresh.settingsVersion = 4;
  saveDb(fresh);
  return fresh;
}

function saveDb(db) {
  try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch {}
}

function getInst(db, symbol) {
  return db.instruments.find((i) => i.symbol === symbol);
}

function computePortfolio(db) {
  let invested = 0;
  let unrealized = 0;
  const holdings = [];
  for (const [symbol, pos] of Object.entries(db.positions)) {
    if (!pos || pos.shares <= 0.00001) continue;
    const inst = getInst(db, symbol);
    if (!inst) continue;
    const value = pos.shares * inst.price;
    const cost = pos.shares * pos.avgCost;
    const pl = value - cost;
    invested += value;
    unrealized += pl;
    holdings.push({
      symbol,
      name: inst.name,
      market: inst.market,
      shares: Number(pos.shares.toFixed(4)),
      avgCost: Number(pos.avgCost.toFixed(4)),
      price: Number(inst.price.toFixed(2)),
      value: Number(value.toFixed(2)),
      cost: Number(cost.toFixed(2)),
      pl: Number(pl.toFixed(2)),
      plPct: cost > 0 ? Number(((pl / cost) * 100).toFixed(2)) : 0
    });
  }
  holdings.sort((a, b) => b.value - a.value);
  return {
    equity: Number((db.cash + invested).toFixed(2)),
    invested: Number(invested.toFixed(2)),
    unrealized: Number(unrealized.toFixed(2)),
    holdings
  };
}

function buildPublicState(db) {
  const portfolio = computePortfolio(db);
  const pending = db.reports.filter((r) => r.status === 'Pending Review');
  const progressProfit = Number((db.realizedProfit - db.lastReportedProfit).toFixed(2));
  const threshold = Math.max(1, Number(db.settings.milestoneProfit || 300));
  const totalFeesPaid = Number(db.trades.reduce((s, t) => s + Number(t.fee || 0), 0).toFixed(2));
  return {
    day: db.day,
    currentDate: db.currentDate,
    cash: Number(db.cash.toFixed(2)),
    realizedProfit: Number(db.realizedProfit.toFixed(2)),
    totalFeesPaid,
    lastReportedProfit: Number(db.lastReportedProfit.toFixed(2)),
    dayStartEquity: Number(db.dayStartEquity.toFixed(2)),
    progressProfit,
    milestoneThreshold: threshold,
    progressPct: Number(Math.max(0, Math.min(100, (progressProfit / threshold) * 100)).toFixed(1)),
    pendingReportCount: pending.length,
    pendingCashTotal: Number(pending.reduce((s, r) => s + r.cashPayout, 0).toFixed(2)),
    portfolio,
    instruments: db.instruments,
    trades: db.trades,
    equityCurve: db.equityCurve,
    settings: db.settings,
    parentAuthed,
    emailConfigured: false
  };
}

function createMilestones(db, source = 'auto') {
  const threshold = Math.max(1, Number(db.settings.milestoneProfit || 500));
  const pct = Math.max(0, Number(db.settings.payoutPercent || 10));
  const cap = Math.max(0, Number(db.settings.monthlyCap || 0));
  const created = [];
  while (db.realizedProfit - db.lastReportedProfit >= threshold - 0.0001) {
    const startProfit = Number(db.lastReportedProfit.toFixed(2));
    const endProfit = Number((startProfit + threshold).toFixed(2));
    const rawPayout = Number((threshold * (pct / 100)).toFixed(2));
    const monthPrefix = db.currentDate.slice(0, 7);
    const allocated = db.reports
      .filter((r) => r.status !== 'Dismissed' && r.date.startsWith(monthPrefix))
      .reduce((sum, r) => sum + r.cashPayout, 0);
    let cashPayout = rawPayout;
    let capNote = '';
    if (cap > 0) {
      const rem = Math.max(0, cap - allocated);
      if (rawPayout > rem) {
        cashPayout = Number(rem.toFixed(2));
        capNote = `Adjusted to stay within monthly cap (${cap.toFixed(2)}; raw reward ${rawPayout.toFixed(2)}).`;
      }
    }
    const report = {
      id: `RPT-${String(db.reports.length + 1).padStart(3, '0')}`,
      day: db.day,
      date: db.currentDate,
      createdAt: new Date().toISOString(),
      teenName: db.settings.teenName,
      startProfit,
      endProfit,
      profitEarned: threshold,
      payoutPercent: pct,
      rawPayout,
      cashPayout,
      capNote,
      status: 'Pending Review',
      source,
      emailSent: false,
      trades: db.trades.filter((t) => t.side === 'SELL').slice(0, 6).map((t) => ({ symbol: t.symbol, shares: t.shares, realizedPL: t.realizedPL, day: t.day }))
    };
    db.reports.unshift(report);
    db.lastReportedProfit = endProfit;
    created.push(report);
  }
  return created;
}

export function buildCsvDownload() {
  const db = loadDb();
  const rows = [['Section', 'ID', 'Day', 'Date', 'Side_Status', 'Symbol_Teen', 'Shares', 'Price_Rate', 'Total_Profit', 'Fee', 'RealizedPL_CashPayout', 'Note']];
  for (const t of db.trades) {
    rows.push(['TRADE', t.id, t.day, t.date, t.side, t.symbol, t.shares, t.price, t.total, Number(t.fee || 0), t.realizedPL ?? '', t.note || '']);
  }
  for (const r of db.reports) {
    rows.push(['PAYOUT_REPORT', r.id, r.day, r.date, r.status, r.teenName, '', `${r.payoutPercent}%`, r.profitEarned, 0, r.cashPayout, r.capNote || '']);
  }
  const csv = rows.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tradeup-ledger-${db.currentDate}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function localApi(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : {};
  const db = loadDb();

  if (url === '/api/state' && method === 'GET') return buildPublicState(db);

  if (url === '/api/market/regime' && method === 'POST') {
    db.settings.marketRegime = String(body.regime || 'normal');
    saveDb(db);
    return { state: buildPublicState(db) };
  }

  if (url === '/api/quotes/sync' && method === 'POST') {
    if (db.settings.quoteMode !== 'live_fallback') {
      return { sync: { updated: 0, fallback: 0, skipped: true }, state: buildPublicState(db) };
    }
    return { sync: { updated: 0, fallback: db.instruments.length, skipped: false }, state: buildPublicState(db) };
  }

  if (url === '/api/market/advance' && method === 'POST') {
    const regMap = { normal: { drift: 0.0016, mult: 1.0 }, bullish: { drift: 0.0085, mult: 1.05 }, volatile: { drift: 0.002, mult: 2.1 }, pullback: { drift: -0.0075, mult: 1.35 } };
    const reg = regMap[db.settings.marketRegime] || regMap.normal;
    db.dayStartEquity = computePortfolio(db).equity;
    db.day += 1;
    const d = new Date(db.currentDate + 'T12:00:00');
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 6) d.setDate(d.getDate() + 2);
    if (d.getDay() === 0) d.setDate(d.getDate() + 1);
    db.currentDate = d.toISOString().slice(0, 10);
    const mf = (Math.random() - 0.5) * 0.016 * reg.mult;
    for (const s of db.instruments) {
      const vol = s.vol || 0.015;
      const move = reg.drift + mf + (Math.random() - 0.5) * 2 * vol * reg.mult;
      s.prevClose = s.price;
      s.open = Number((s.price * (1 + (Math.random() - 0.5) * vol * 0.5)).toFixed(2));
      s.price = Number(Math.max(2, s.price * (1 + move)).toFixed(2));
      s.dayHigh = Number((Math.max(s.open, s.price) * 1.006).toFixed(2));
      s.dayLow = Number((Math.min(s.open, s.price) * 0.994).toFixed(2));
      s.source = 'SIM';
      s.history.push(s.price);
      if (s.history.length > 180) s.history.shift();
    }
    const after = computePortfolio(db);
    db.equityCurve.push({ day: db.day, date: db.currentDate, equity: after.equity, cash: Number(db.cash.toFixed(2)) });
    saveDb(db);
    return { state: buildPublicState(db) };
  }

  if (url === '/api/trades' && method === 'POST') {
    const side = String(body.side || '').toUpperCase();
    const symbol = String(body.symbol || '').toUpperCase();
    const shares = Number(body.shares);
    const note = String(body.note || '').trim().slice(0, 300);
    if (side !== 'BUY' && side !== 'SELL') throw new Error('Side must be BUY or SELL.');
    if (!Number.isFinite(shares) || shares <= 0) throw new Error('Enter a share quantity greater than 0.');
    if (db.settings.requireNote && !note) throw new Error("Mom's rule requires a short trade thesis note.");
    const inst = getInst(db, symbol);
    if (!inst) throw new Error(`Unknown ticker: ${symbol}`);
    const portfolio = computePortfolio(db);
    const existing = db.positions[symbol];
    const gross = Number((shares * inst.price).toFixed(2));
    const commission = Math.max(0, Number(db.settings.commissionFee ?? 0));
    const fxRatePct = (inst.market === 'US' && db.settings.currency === 'CAD') ? Math.max(0, Number(db.settings.usFxFeePct ?? 1.5)) : 0;
    const buyFxFee = Number((gross * (fxRatePct / 100)).toFixed(2));
    let chargedFee = Number((commission + buyFxFee).toFixed(2));
    let realizedPL = null;
    let total = 0;

    if (side === 'BUY') {
      total = Number((gross + chargedFee).toFixed(2));
      if (total > db.cash + 0.005) throw new Error(`Insufficient cash (incl. ${chargedFee.toFixed(2)} fee). Available: ${db.cash.toFixed(2)}`);
      const nextVal = ((existing ? existing.shares : 0) * inst.price) + gross;
      const weight = portfolio.equity > 0 ? (nextVal / portfolio.equity) * 100 : 100;
      if (db.settings.maxPositionPct > 0 && weight > db.settings.maxPositionPct + 0.01) {
        throw new Error(`Blocked by max position rule (${db.settings.maxPositionPct}% cap). Order would make ${symbol} ${weight.toFixed(1)}%.`);
      }
      const prevSh = existing ? existing.shares : 0;
      const prevAvg = existing ? existing.avgCost : 0;
      const newSh = Number((prevSh + shares).toFixed(4));
      db.positions[symbol] = { shares: newSh, avgCost: Number((((prevSh * prevAvg) + total) / newSh).toFixed(4)) };
      db.cash = Number(Math.max(0, db.cash - total).toFixed(2));
    } else {
      if (!existing || existing.shares + 0.00001 < shares) throw new Error(`You only own ${existing ? existing.shares : 0} shares of ${symbol}.`);
      const ss = Number(Math.min(shares, existing.shares).toFixed(4));
      const sellGross = Number((ss * inst.price).toFixed(2));
      const sellFxFee = Number((sellGross * (fxRatePct / 100)).toFixed(2));
      chargedFee = Number((commission + sellFxFee).toFixed(2));
      total = Number(Math.max(0, sellGross - chargedFee).toFixed(2));
      realizedPL = Number((total - ss * existing.avgCost).toFixed(2));
      const rem = Number((existing.shares - ss).toFixed(4));
      if (rem <= 0.00001) delete db.positions[symbol];
      else db.positions[symbol] = { ...existing, shares: rem };
      db.cash = Number((db.cash + total).toFixed(2));
      db.realizedProfit = Number((db.realizedProfit + realizedPL).toFixed(2));
    }
    const tradeId = `TRD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    db.trades.unshift({ id: tradeId, day: db.day, date: db.currentDate, createdAt: new Date().toISOString(), side, symbol, shares: Number(shares.toFixed(4)), price: inst.price, total, fee: chargedFee, realizedPL, note });
    const triggeredReports = side === 'SELL' ? createMilestones(db, 'auto') : [];
    saveDb(db);
    return { tradeId, fee: chargedFee, realizedPL, triggeredReports, state: buildPublicState(db) };
  }

  if (url === '/api/parent/login' && method === 'POST') {
    if (String(body.pin || '').trim() !== db.parentPin) {
      const err = new Error('Incorrect PIN.');
      err.status = 401;
      throw err;
    }
    parentAuthed = true;
    return { ok: true };
  }

  if (url === '/api/parent/logout' && method === 'POST') {
    parentAuthed = false;
    return { ok: true };
  }

  if (!parentAuthed && url.startsWith('/api/parent/')) {
    const err = new Error("Mom's PIN unlock required.");
    err.status = 401;
    throw err;
  }

  if (url === '/api/parent/dashboard' && method === 'GET') {
    const monthPrefix = db.currentDate.slice(0, 7);
    return {
      reports: db.reports,
      summary: {
        pendingCount: db.reports.filter((r) => r.status === 'Pending Review').length,
        pendingCash: Number(db.reports.filter((r) => r.status === 'Pending Review').reduce((s, r) => s + r.cashPayout, 0).toFixed(2)),
        totalPaidCash: Number(db.reports.filter((r) => r.status === 'Paid').reduce((s, r) => s + r.cashPayout, 0).toFixed(2)),
        monthlyCapUsed: Number(db.reports.filter((r) => r.status !== 'Dismissed' && r.date.startsWith(monthPrefix)).reduce((s, r) => s + r.cashPayout, 0).toFixed(2)),
        realizedProfit: Number(db.realizedProfit.toFixed(2))
      },
      settings: db.settings,
      emailConfigured: false
    };
  }

  if (url === '/api/parent/reports/demo' && method === 'POST') {
    const threshold = Math.max(1, Number(db.settings.milestoneProfit || 300));
    const needed = Math.max(50, Number((threshold - (db.realizedProfit - db.lastReportedProfit) + 25).toFixed(2)));
    const nvda = getInst(db, 'NVDA') || { price: 140 };
    db.cash = Number((db.cash + needed).toFixed(2));
    db.realizedProfit = Number((db.realizedProfit + needed).toFixed(2));
    db.trades.unshift({ id: `DEMO-${Date.now()}`, day: db.day, date: db.currentDate, createdAt: new Date().toISOString(), side: 'SELL', symbol: 'NVDA', shares: 10, price: nvda.price, total: Number((10 * nvda.price).toFixed(2)), fee: 0, realizedPL: needed, note: 'Demo trade to preview payout report' });
    const triggeredReports = createMilestones(db, 'demo');
    saveDb(db);
    return { triggeredReports, state: buildPublicState(db) };
  }

  const statusMatch = url.match(/^\/api\/parent\/reports\/([^/]+)\/status$/);
  if (statusMatch && method === 'POST') {
    const id = decodeURIComponent(statusMatch[1]);
    const r = db.reports.find((x) => x.id === id);
    if (!r) throw new Error('Report not found.');
    r.status = body.status === 'Dismissed' ? 'Dismissed' : 'Paid';
    r.resolvedAt = new Date().toISOString();
    saveDb(db);
    return { report: r };
  }

  if (url === '/api/parent/settings' && method === 'PUT') {
    if (body.newPin && String(body.newPin).trim().length < 4) throw new Error('New PIN must be at least 4 characters.');
    db.settings = {
      ...db.settings,
      teenName: String(body.teenName ?? db.settings.teenName).trim() || 'Alex',
      parentName: String(body.parentName ?? db.settings.parentName).trim() || 'Mom',
      parentEmail: String(body.parentEmail ?? db.settings.parentEmail).trim(),
      currency: body.currency === 'USD' ? 'USD' : 'CAD',
      quoteMode: body.quoteMode === 'live_fallback' ? 'live_fallback' : 'simulated',
      milestoneProfit: Math.max(25, Number(body.milestoneProfit ?? db.settings.milestoneProfit)),
      payoutPercent: Math.max(1, Math.min(100, Number(body.payoutPercent ?? db.settings.payoutPercent))),
      monthlyCap: Math.max(0, Number(body.monthlyCap ?? db.settings.monthlyCap)),
      maxPositionPct: Math.max(10, Math.min(100, Number(body.maxPositionPct ?? db.settings.maxPositionPct))),
      dailyLossLimit: Math.max(0, Number(body.dailyLossLimit ?? db.settings.dailyLossLimit)),
      commissionFee: Math.max(0, Number(body.commissionFee ?? db.settings.commissionFee ?? 0)),
      usFxFeePct: Math.max(0, Math.min(10, Number(body.usFxFeePct ?? db.settings.usFxFeePct ?? 1.5))),
      requireNote: Boolean(body.requireNote)
    };
    if (body.newPin && String(body.newPin).trim()) db.parentPin = String(body.newPin).trim();
    saveDb(db);
    return { settings: db.settings, state: buildPublicState(db) };
  }

  if (url === '/api/parent/reset' && method === 'POST') {
    const fresh = createFreshDb({ ...db.settings, startingCash: Math.max(100, Number(body.startingCash || db.settings.startingCash)) }, db.parentPin);
    saveDb(fresh);
    return { ok: true, state: buildPublicState(fresh) };
  }

  throw new Error(`Unsupported local route: ${method} ${url}`);
}
