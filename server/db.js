import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPin } from './auth.js';

export const SEED_INSTRUMENTS = [
  { symbol: 'VFV.TO', name: 'Vanguard S&P 500 CAD', market: 'TSX', type: 'ETF', price: 142.80, vol: 0.011, description: 'Tracks the S&P 500 index in Canadian dollars.' },
  { symbol: 'XIU.TO', name: 'iShares S&P/TSX 60', market: 'TSX', type: 'ETF', price: 40.35, vol: 0.010, description: 'Top 60 large-cap Canadian companies.' },
  { symbol: 'SHOP.TO', name: 'Shopify Inc.', market: 'TSX', type: 'Stock', price: 152.40, vol: 0.028, description: 'Canadian e-commerce platform leader.' },
  { symbol: 'RY.TO', name: 'Royal Bank of Canada', market: 'TSX', type: 'Stock', price: 174.15, vol: 0.012, description: 'Largest Canadian bank and dividend payer.' },
  { symbol: 'TD.TO', name: 'Toronto-Dominion Bank', market: 'TSX', type: 'Stock', price: 79.60, vol: 0.013, description: 'Major North American retail bank.' },
  { symbol: 'AAPL', name: 'Apple Inc.', market: 'US', type: 'Stock', price: 248.20, vol: 0.016, description: 'Consumer devices, software, and services.' },
  { symbol: 'MSFT', name: 'Microsoft Corp.', market: 'US', type: 'Stock', price: 446.50, vol: 0.015, description: 'Cloud infrastructure, productivity, and AI.' },
  { symbol: 'NVDA', name: 'NVIDIA Corp.', market: 'US', type: 'Stock', price: 138.90, vol: 0.032, description: 'GPUs and AI accelerated computing.' },
  { symbol: 'AMZN', name: 'Amazon.com Inc.', market: 'US', type: 'Stock', price: 224.30, vol: 0.020, description: 'E-commerce and AWS cloud computing.' },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', market: 'US', type: 'Stock', price: 193.75, vol: 0.018, description: 'Search, YouTube, Android, and cloud.' },
  { symbol: 'TSLA', name: 'Tesla Inc.', market: 'US', type: 'Stock', price: 412.60, vol: 0.036, description: 'Electric vehicles, storage, and autonomy.' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF', market: 'US', type: 'ETF', price: 602.15, vol: 0.011, description: 'Broad US large-cap market benchmark.' },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust', market: 'US', type: 'ETF', price: 524.80, vol: 0.016, description: 'Tracks the Nasdaq-100 growth companies.' }
];

function seedHistory(basePrice, vol, days = 90) {
  const prices = [];
  let p = basePrice * (0.88 + Math.random() * 0.10);
  for (let i = 0; i < days - 1; i++) {
    const shock = (Math.random() - 0.5) * 2 * vol;
    p = Math.max(basePrice * 0.45, p * (1 + 0.001 + shock));
    prices.push(Number(p.toFixed(2)));
  }
  prices.push(Number(basePrice.toFixed(2)));
  return prices;
}

export function initDb(dbPath = process.env.DB_PATH || './data/tradeup.sqlite') {
  const dir = path.dirname(path.resolve(dbPath));
  fs.mkdirSync(dir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS account_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      teen_name TEXT NOT NULL DEFAULT 'Alex',
      parent_name TEXT NOT NULL DEFAULT 'Mom',
      parent_email TEXT NOT NULL DEFAULT 'parent@example.com',
      currency TEXT NOT NULL DEFAULT 'CAD',
      starting_cash REAL NOT NULL DEFAULT 10000,
      cash REAL NOT NULL DEFAULT 10000,
      realized_profit REAL NOT NULL DEFAULT 0,
      last_reported_profit REAL NOT NULL DEFAULT 0,
      day_number INTEGER NOT NULL DEFAULT 1,
      current_date TEXT NOT NULL,
      day_start_equity REAL NOT NULL DEFAULT 10000,
      milestone_profit REAL NOT NULL DEFAULT 300,
      payout_percent REAL NOT NULL DEFAULT 25,
      monthly_cap REAL NOT NULL DEFAULT 150,
      max_position_pct REAL NOT NULL DEFAULT 40,
      daily_loss_limit REAL NOT NULL DEFAULT 300,
      require_note INTEGER NOT NULL DEFAULT 0,
      commission_fee REAL NOT NULL DEFAULT 0,
      us_fx_fee_pct REAL NOT NULL DEFAULT 1.5,
      quote_mode TEXT NOT NULL DEFAULT 'live_fallback',
      market_regime TEXT NOT NULL DEFAULT 'normal',
      pin_hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS instruments (
      symbol TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      market TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      price REAL NOT NULL,
      prev_close REAL NOT NULL,
      open_price REAL NOT NULL,
      day_high REAL NOT NULL,
      day_low REAL NOT NULL,
      volatility REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'SIM',
      updated_at TEXT NOT NULL,
      history_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS positions (
      symbol TEXT PRIMARY KEY,
      shares REAL NOT NULL,
      avg_cost REAL NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY,
      day_number INTEGER NOT NULL,
      trade_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
      symbol TEXT NOT NULL,
      shares REAL NOT NULL,
      price REAL NOT NULL,
      total REAL NOT NULL,
      fee REAL NOT NULL DEFAULT 0,
      realized_pl REAL,
      note TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS payout_reports (
      id TEXT PRIMARY KEY,
      day_number INTEGER NOT NULL,
      report_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      teen_name TEXT NOT NULL,
      start_profit REAL NOT NULL,
      end_profit REAL NOT NULL,
      profit_earned REAL NOT NULL,
      payout_percent REAL NOT NULL,
      raw_payout REAL NOT NULL,
      cash_payout REAL NOT NULL,
      cap_note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending Review',
      source TEXT NOT NULL DEFAULT 'auto',
      email_sent INTEGER NOT NULL DEFAULT 0,
      trades_json TEXT NOT NULL DEFAULT '[]',
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS equity_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day_number INTEGER NOT NULL,
      snapshot_date TEXT NOT NULL,
      equity REAL NOT NULL,
      cash REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parent_sessions (
      token TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('teen', 'parent')),
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  const today = new Date().toISOString().slice(0, 10);
  const existingAccount = db.prepare('SELECT id FROM account_state WHERE id = 1').get();
  if (!existingAccount) {
    const initialPin = process.env.INITIAL_PARENT_PIN || '1234';
    const initialEmail = process.env.PARENT_EMAIL || 'parent@example.com';
    const initialMode = process.env.QUOTE_MODE || 'live_fallback';
    db.prepare(`
      INSERT INTO account_state (id, parent_email, current_date, quote_mode, pin_hash)
      VALUES (1, ?, ?, ?, ?)
    `).run(initialEmail, today, initialMode, hashPin(initialPin));
    db.prepare(`
      INSERT INTO equity_snapshots (day_number, snapshot_date, equity, cash, created_at)
      VALUES (1, ?, 10000, 10000, ?)
    `).run(today, new Date().toISOString());
  }

  const instCount = db.prepare('SELECT COUNT(*) AS cnt FROM instruments').get().cnt;
  if (instCount === 0) {
    seedInstruments(db);
  }

  // Safe migrations for existing SQLite databases
  for (const ddl of [
    'ALTER TABLE account_state ADD COLUMN commission_fee REAL NOT NULL DEFAULT 0',
    'ALTER TABLE account_state ADD COLUMN us_fx_fee_pct REAL NOT NULL DEFAULT 1.5',
    'ALTER TABLE trades ADD COLUMN fee REAL NOT NULL DEFAULT 0',
    "ALTER TABLE account_state ADD COLUMN studied_topics_json TEXT NOT NULL DEFAULT '[]'",
    'ALTER TABLE account_state ADD COLUMN onboarding_done INTEGER NOT NULL DEFAULT 0'
  ]) {
    try { db.exec(ddl); } catch {}
  }

  // Seed default Teen & Mom login accounts on first boot
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount === 0) {
    const nowIso = new Date().toISOString();
    const teenUser = (process.env.TEEN_USERNAME || 'alex').trim().toLowerCase();
    const teenPass = process.env.TEEN_PASSWORD || 'tradeup2026';
    const parentUser = (process.env.PARENT_USERNAME || 'mom').trim().toLowerCase();
    const parentPass = process.env.PARENT_PASSWORD || 'mom2026';
    const acct = db.prepare('SELECT teen_name, parent_name FROM account_state WHERE id = 1').get();
    const insertUser = db.prepare(`
      INSERT INTO users (username, password_hash, role, display_name, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertUser.run(teenUser, hashPin(teenPass), 'teen', acct?.teen_name || 'Alex', nowIso);
    insertUser.run(parentUser, hashPin(parentPass), 'parent', acct?.parent_name || 'Mom', nowIso);
  }

  return db;
}

export function buildSeedInstrumentRows() {
  const now = new Date().toISOString();
  return SEED_INSTRUMENTS.map((s) => {
    const history = seedHistory(s.price, s.vol, 90);
    const prev = history[history.length - 2];
    const open = Number(((prev + s.price) / 2).toFixed(2));
    const hi = Number((Math.max(prev, s.price) * 1.006).toFixed(2));
    const lo = Number((Math.min(prev, s.price) * 0.994).toFixed(2));
    return {
      symbol: s.symbol,
      name: s.name,
      market: s.market,
      type: s.type,
      description: s.description,
      price: s.price,
      prev_close: prev,
      open_price: open,
      day_high: hi,
      day_low: lo,
      volatility: s.vol,
      source: 'SIM',
      updated_at: now,
      history_json: JSON.stringify(history)
    };
  });
}

export function seedInstruments(db) {
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO instruments (
      symbol, name, market, type, description, price, prev_close, open_price,
      day_high, day_low, volatility, source, updated_at, history_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const r of buildSeedInstrumentRows()) {
    stmt.run(r.symbol, r.name, r.market, r.type, r.description, r.price, r.prev_close, r.open_price, r.day_high, r.day_low, r.volatility, r.source, r.updated_at, r.history_json);
  }
}

export function getAccount(db) {
  return db.prepare('SELECT * FROM account_state WHERE id = 1').get();
}

export function getPublicSettings(account) {
  return {
    teenName: account.teen_name,
    parentName: account.parent_name,
    parentEmail: account.parent_email,
    currency: account.currency,
    startingCash: account.starting_cash,
    milestoneProfit: account.milestone_profit,
    payoutPercent: account.payout_percent,
    monthlyCap: account.monthly_cap,
    maxPositionPct: account.max_position_pct,
    dailyLossLimit: account.daily_loss_limit,
    requireNote: Boolean(account.require_note),
    commissionFee: Number(account.commission_fee ?? 0),
    usFxFeePct: Number(account.us_fx_fee_pct ?? 1.5),
    quoteMode: account.quote_mode,
    marketRegime: account.market_regime
  };
}

export function computePortfolioEquity(db, account) {
  const positions = db.prepare(`
    SELECT p.symbol, p.shares, p.avg_cost, i.price, i.name, i.market
    FROM positions p
    JOIN instruments i ON i.symbol = p.symbol
    WHERE p.shares > 0.00001
  `).all();
  let invested = 0;
  let unrealized = 0;
  const holdings = positions.map((p) => {
    const value = p.shares * p.price;
    const cost = p.shares * p.avg_cost;
    const pl = value - cost;
    const plPct = cost > 0 ? (pl / cost) * 100 : 0;
    invested += value;
    unrealized += pl;
    return {
      symbol: p.symbol,
      name: p.name,
      market: p.market,
      shares: Number(p.shares.toFixed(4)),
      avgCost: Number(p.avg_cost.toFixed(4)),
      price: Number(p.price.toFixed(2)),
      value: Number(value.toFixed(2)),
      cost: Number(cost.toFixed(2)),
      pl: Number(pl.toFixed(2)),
      plPct: Number(plPct.toFixed(2))
    };
  }).sort((a, b) => b.value - a.value);

  const equity = Number((account.cash + invested).toFixed(2));
  return { equity, invested: Number(invested.toFixed(2)), unrealized: Number(unrealized.toFixed(2)), holdings };
}

export function createMilestoneReportsIfNeeded(db, source = 'auto') {
  const account = getAccount(db);
  const threshold = Math.max(1, Number(account.milestone_profit || 500));
  const pct = Math.max(0, Number(account.payout_percent || 10));
  const cap = Math.max(0, Number(account.monthly_cap || 0));
  const created = [];

  let lastReported = Number(account.last_reported_profit);
  const realized = Number(account.realized_profit);

  while (realized - lastReported >= threshold - 0.0001) {
    const startProfit = Number(lastReported.toFixed(2));
    const endProfit = Number((startProfit + threshold).toFixed(2));
    const rawPayout = Number((threshold * (pct / 100)).toFixed(2));

    const monthPrefix = account.current_date.slice(0, 7);
    const monthAllocated = db.prepare(`
      SELECT COALESCE(SUM(cash_payout), 0) AS total
      FROM payout_reports
      WHERE status != 'Dismissed' AND report_date LIKE ?
    `).get(`${monthPrefix}%`).total;

    let cashPayout = rawPayout;
    let capNote = '';
    if (cap > 0) {
      const remainingCap = Math.max(0, cap - monthAllocated);
      if (rawPayout > remainingCap) {
        cashPayout = Number(remainingCap.toFixed(2));
        capNote = `Adjusted to stay within monthly cap (${cap.toFixed(2)}; raw reward ${rawPayout.toFixed(2)}).`;
      }
    }

    const totalReports = db.prepare('SELECT COUNT(*) AS cnt FROM payout_reports').get().cnt;
    const reportId = `RPT-${String(totalReports + 1).padStart(3, '0')}`;
    const recentSells = db.prepare(`
      SELECT symbol, shares, realized_pl AS realizedPL, day_number AS day
      FROM trades
      WHERE side = 'SELL'
      ORDER BY created_at DESC
      LIMIT 6
    `).all();

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO payout_reports (
        id, day_number, report_date, created_at, teen_name, start_profit, end_profit,
        profit_earned, payout_percent, raw_payout, cash_payout, cap_note, status, source, email_sent, trades_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Review', ?, 0, ?)
    `).run(
      reportId,
      account.day_number,
      account.current_date,
      now,
      account.teen_name,
      startProfit,
      endProfit,
      Number(threshold.toFixed(2)),
      pct,
      rawPayout,
      cashPayout,
      capNote,
      source,
      JSON.stringify(recentSells)
    );

    lastReported = endProfit;
    created.push({
      id: reportId,
      day: account.day_number,
      date: account.current_date,
      createdAt: now,
      teenName: account.teen_name,
      startProfit,
      endProfit,
      profitEarned: Number(threshold.toFixed(2)),
      payoutPercent: pct,
      rawPayout,
      cashPayout,
      capNote,
      status: 'Pending Review',
      source,
      emailSent: false,
      trades: recentSells
    });
  }

  if (created.length > 0) {
    db.prepare('UPDATE account_state SET last_reported_profit = ? WHERE id = 1').run(lastReported);
  }
  return created;
}

export async function computePortfolioEquityFromStore(store, account, preloaded = {}) {
  const positions = preloaded.positions || await store.listPositions();
  const instruments = preloaded.instruments || await store.listInstruments();
  const instMap = new Map(instruments.map((i) => [i.symbol, i]));
  let invested = 0;
  let unrealized = 0;
  const holdings = [];
  for (const p of positions) {
    if (Number(p.shares) <= 0.00001) continue;
    const inst = instMap.get(p.symbol);
    if (!inst) continue;
    const value = p.shares * inst.price;
    const cost = p.shares * p.avg_cost;
    const pl = value - cost;
    const plPct = cost > 0 ? (pl / cost) * 100 : 0;
    invested += value;
    unrealized += pl;
    holdings.push({
      symbol: p.symbol,
      name: inst.name,
      market: inst.market,
      shares: Number(p.shares.toFixed(4)),
      avgCost: Number(p.avg_cost.toFixed(4)),
      price: Number(inst.price.toFixed(2)),
      value: Number(value.toFixed(2)),
      cost: Number(cost.toFixed(2)),
      pl: Number(pl.toFixed(2)),
      plPct: Number(plPct.toFixed(2))
    });
  }
  holdings.sort((a, b) => b.value - a.value);
  const equity = Number((account.cash + invested).toFixed(2));
  return { equity, invested: Number(invested.toFixed(2)), unrealized: Number(unrealized.toFixed(2)), holdings };
}

export async function createMilestoneReportsIfNeededFromStore(store, source = 'auto') {
  const account = await store.getAccount();
  const threshold = Math.max(1, Number(account.milestone_profit || 500));
  const pct = Math.max(0, Number(account.payout_percent || 10));
  const cap = Math.max(0, Number(account.monthly_cap || 0));
  const created = [];

  let lastReported = Number(account.last_reported_profit);
  const realized = Number(account.realized_profit);

  while (realized - lastReported >= threshold - 0.0001) {
    const allReports = await store.listReports();
    const startProfit = Number(lastReported.toFixed(2));
    const endProfit = Number((startProfit + threshold).toFixed(2));
    const rawPayout = Number((threshold * (pct / 100)).toFixed(2));

    const monthPrefix = account.current_date.slice(0, 7);
    const monthAllocated = allReports
      .filter((r) => r.status !== 'Dismissed' && String(r.report_date || '').startsWith(monthPrefix))
      .reduce((sum, r) => sum + Number(r.cash_payout || 0), 0);

    let cashPayout = rawPayout;
    let capNote = '';
    if (cap > 0) {
      const remainingCap = Math.max(0, cap - monthAllocated);
      if (rawPayout > remainingCap) {
        cashPayout = Number(remainingCap.toFixed(2));
        capNote = `Adjusted to stay within monthly cap (${cap.toFixed(2)}; raw reward ${rawPayout.toFixed(2)}).`;
      }
    }

    const reportId = `RPT-${String(allReports.length + 1).padStart(3, '0')}`;
    const recentSells = await store.listRecentSells(6);
    const now = new Date().toISOString();

    await store.insertReport({
      id: reportId,
      day_number: account.day_number,
      report_date: account.current_date,
      created_at: now,
      teen_name: account.teen_name,
      start_profit: startProfit,
      end_profit: endProfit,
      profit_earned: Number(threshold.toFixed(2)),
      payout_percent: pct,
      raw_payout: rawPayout,
      cash_payout: cashPayout,
      cap_note: capNote,
      status: 'Pending Review',
      source,
      email_sent: 0,
      trades_json: JSON.stringify(recentSells),
      resolved_at: null
    });

    lastReported = endProfit;
    created.push({
      id: reportId,
      day: account.day_number,
      date: account.current_date,
      createdAt: now,
      teenName: account.teen_name,
      startProfit,
      endProfit,
      profitEarned: Number(threshold.toFixed(2)),
      payoutPercent: pct,
      rawPayout,
      cashPayout,
      capNote,
      status: 'Pending Review',
      source,
      emailSent: false,
      trades: recentSells
    });
  }

  if (created.length > 0) {
    await store.updateAccount({ last_reported_profit: lastReported });
  }
  return created;
}

export function formatReportRow(row) {
  return {
    id: row.id,
    day: row.day_number,
    date: row.report_date,
    createdAt: row.created_at,
    teenName: row.teen_name,
    startProfit: row.start_profit,
    endProfit: row.end_profit,
    profitEarned: row.profit_earned,
    payoutPercent: row.payout_percent,
    rawPayout: row.raw_payout,
    cashPayout: row.cash_payout,
    capNote: row.cap_note || '',
    status: row.status,
    source: row.source,
    emailSent: Boolean(row.email_sent),
    trades: JSON.parse(row.trades_json || '[]'),
    resolvedAt: row.resolved_at || null
  };
}
