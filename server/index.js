import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createStore } from './store.js';
import {
  getPublicSettings,
  computePortfolioEquityFromStore,
  createMilestoneReportsIfNeededFromStore,
  formatReportRow
} from './db.js';
import { hashPin, verifyPin, generateSessionToken, parseCookies } from './auth.js';
import { syncLiveQuotes, maybeRefreshLiveQuotes, advanceSimulatedDay } from './quotes.js';
import { sendMilestoneEmail, isEmailConfigured } from './mailer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Minimal zero-dependency .env loader
function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv();

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export async function createApp({
  storeMode,
  dbPath = process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'tradeup.sqlite'),
  firestoreInstance = null,
  enableLazyQuoteSync = true
} = {}) {
  const store = await createStore({ mode: storeMode, dbPath, firestoreInstance });
  const app = express();
  const SESSION_COOKIE = 'tradeup_parent_session';
  const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
  const AUTH_COOKIE = 'tradeup_session';
  const AUTH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const isCloudRun = Boolean(process.env.K_SERVICE) || process.env.DISABLE_BACKGROUND_TIMERS === '1';

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  function isSecureReq(req) {
    return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
  }

  function getAuthToken(req) {
    const h = req.headers['x-auth-token'];
    if (typeof h === 'string' && h.trim()) return h.trim();
    const cookies = parseCookies(req.headers.cookie || '');
    return cookies[AUTH_COOKIE] || '';
  }

  async function getCurrentUser(req) {
    const token = getAuthToken(req);
    if (!token) return null;
    const row = await store.getAuthSession(token);
    if (!row) return null;
    if (Date.now() > row.expires_at) {
      await store.deleteAuthSession(token);
      return null;
    }
    return { id: row.id, username: row.username, role: row.role, displayName: row.displayName };
  }

  const requireAuth = asyncHandler(async (req, res, next) => {
    const user = await getCurrentUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.user = user;
    return next();
  });

  function getSessionToken(req) {
    const headerToken = req.headers['x-parent-token'];
    if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
    const cookies = parseCookies(req.headers.cookie || '');
    return cookies[SESSION_COOKIE] || '';
  }

  async function isParentAuthed(req) {
    const user = req.user || await getCurrentUser(req);
    if (user && user.role === 'parent') return true;
    const token = getSessionToken(req);
    if (!token) return false;
    const row = await store.getParentSession(token);
    if (!row) return false;
    if (Date.now() > row.expires_at) {
      await store.deleteParentSession(token);
      return false;
    }
    return true;
  }

  const requireParent = asyncHandler(async (req, res, next) => {
    if (!(await isParentAuthed(req))) {
      return res.status(401).json({ error: "Mom's account or PIN unlock required." });
    }
    return next();
  });

  async function buildPublicState(req) {
    const [account, rawInstruments, rawPositions, rawTrades, rawReports, equityCurve] = await Promise.all([
      store.getAccount(),
      store.listInstruments(),
      store.listPositions(),
      store.listTrades(300),
      store.listReports(),
      store.listSnapshots()
    ]);

    const portfolio = await computePortfolioEquityFromStore(store, account, {
      positions: rawPositions,
      instruments: rawInstruments
    });

    const instruments = rawInstruments.map((i) => ({
      symbol: i.symbol,
      name: i.name,
      market: i.market,
      type: i.type,
      desc: i.description,
      price: i.price,
      prevClose: i.prev_close,
      open: i.open_price,
      dayHigh: i.day_high,
      dayLow: i.day_low,
      source: i.source,
      updatedAt: i.updated_at,
      history: JSON.parse(i.history_json || '[]')
    }));

    const trades = rawTrades.map((t) => ({
      id: t.id,
      day: t.day_number,
      date: t.trade_date,
      createdAt: t.created_at,
      side: t.side,
      symbol: t.symbol,
      shares: t.shares,
      price: t.price,
      total: t.total,
      fee: Number(t.fee || 0),
      realizedPL: t.realized_pl,
      note: t.note || ''
    }));

    const totalFeesPaid = rawTrades.length < 300
      ? rawTrades.reduce((sum, t) => sum + Number(t.fee || 0), 0)
      : await store.sumFees();

    const pendingReports = rawReports.filter((r) => r.status === 'Pending Review');
    const pendingCashTotal = pendingReports.reduce((sum, r) => sum + Number(r.cash_payout || 0), 0);
    const progressProfit = Number((account.realized_profit - account.last_reported_profit).toFixed(2));
    const threshold = Math.max(1, Number(account.milestone_profit || 300));
    let studiedTopics = [];
    try { studiedTopics = JSON.parse(account.studied_topics_json || '[]'); } catch {}

    return {
      day: account.day_number,
      currentDate: account.current_date,
      cash: Number(account.cash.toFixed(2)),
      realizedProfit: Number(account.realized_profit.toFixed(2)),
      totalFeesPaid: Number(totalFeesPaid.toFixed(2)),
      lastReportedProfit: Number(account.last_reported_profit.toFixed(2)),
      dayStartEquity: Number(account.day_start_equity.toFixed(2)),
      progressProfit,
      milestoneThreshold: threshold,
      progressPct: Number(Math.max(0, Math.min(100, (progressProfit / threshold) * 100)).toFixed(1)),
      pendingReportCount: pendingReports.length,
      pendingCashTotal: Number(pendingCashTotal.toFixed(2)),
      studiedTopics,
      onboardingDone: Boolean(account.onboarding_done),
      user: req.user || await getCurrentUser(req),
      portfolio,
      instruments,
      trades,
      equityCurve,
      settings: getPublicSettings(account),
      parentAuthed: await isParentAuthed(req),
      emailConfigured: isEmailConfigured()
    };
  }

  async function dispatchMilestoneEmails(reports) {
    if (!reports.length || !isEmailConfigured()) return reports;
    const account = await store.getAccount();
    for (const r of reports) {
      const result = await sendMilestoneEmail({
        to: account.parent_email,
        report: r,
        currency: account.currency,
        parentName: account.parent_name
      });
      if (result.sent) {
        await store.updateReport(r.id, { email_sent: 1 });
        r.emailSent = true;
      }
    }
    return reports;
  }

  async function buildCsv() {
    const [trades, reports] = await Promise.all([store.listTrades(0), store.listReports()]);
    const rows = [['Section', 'ID', 'Day', 'Date', 'Side_Status', 'Symbol_Teen', 'Shares', 'Price_Rate', 'Total_Profit', 'Fee', 'RealizedPL_CashPayout', 'EmailSent', 'Note']];
    for (const t of trades) {
      rows.push(['TRADE', t.id, t.day_number, t.trade_date, t.side, t.symbol, t.shares, t.price, t.total, Number(t.fee || 0), t.realized_pl ?? '', '', t.note || '']);
    }
    for (const r of reports) {
      rows.push(['PAYOUT_REPORT', r.id, r.day_number, r.report_date, r.status, r.teen_name, '', `${r.payout_percent}%`, r.profit_earned, 0, r.cash_payout, r.email_sent ? 'YES' : 'NO', r.cap_note || '']);
    }
    return rows.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  }

  // ---- Public Health & Auth Endpoints ----
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'tradeup-paper-trading', store: store.kind, emailConfigured: isEmailConfigured() });
  });

  app.get('/api/auth/me', asyncHandler(async (req, res) => {
    const [user, acct] = await Promise.all([getCurrentUser(req), store.getAccount()]);
    res.json({
      authenticated: Boolean(user),
      user,
      teenName: acct?.teen_name || 'Alex'
    });
  }));

  app.post('/api/auth/login', asyncHandler(async (req, res) => {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password) {
      return res.status(400).json({ error: 'Enter your username and password.' });
    }
    const userRow = await store.getUserByUsername(username);
    if (!userRow || !verifyPin(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Incorrect username or password.' });
    }
    const token = generateSessionToken();
    const now = new Date().toISOString();
    const expiresAt = Date.now() + AUTH_TTL_MS;
    await store.cleanupAuthSessions(Date.now());
    await store.insertAuthSession({ token, user_id: userRow.id, role: userRow.role, created_at: now, expires_at: expiresAt });
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${AUTH_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=${Math.floor(AUTH_TTL_MS / 1000)}`);
    res.json({
      ok: true,
      token,
      user: { id: userRow.id, username: userRow.username, role: userRow.role, displayName: userRow.display_name }
    });
  }));

  app.post('/api/auth/logout', asyncHandler(async (req, res) => {
    const token = getAuthToken(req);
    if (token) await store.deleteAuthSession(token);
    const pToken = getSessionToken(req);
    if (pToken) await store.deleteParentSession(pToken);
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `${AUTH_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=0`,
      `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=0`
    ]);
    res.json({ ok: true });
  }));

  app.post('/api/auth/change-password', requireAuth, asyncHandler(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters.' });
    }
    const row = await store.getUserById(req.user.id);
    if (!row || !verifyPin(currentPassword, row.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    await store.updateUserPassword(req.user.id, hashPin(newPassword));
    res.json({ ok: true });
  }));

  // ---- Authenticated App Endpoints ----
  app.get('/api/state', requireAuth, asyncHandler(async (req, res) => {
    if (enableLazyQuoteSync) {
      await maybeRefreshLiveQuotes(store).catch((err) => console.warn('[quotes] Lazy refresh failed:', err.message));
    }
    res.json(await buildPublicState(req));
  }));

  app.post('/api/progress/learn', requireAuth, asyncHandler(async (req, res) => {
    const topicId = String(req.body?.topicId || '').trim().slice(0, 60);
    if (!topicId) return res.status(400).json({ error: 'Missing topicId.' });
    const account = await store.getAccount();
    let arr = [];
    try { arr = JSON.parse(account.studied_topics_json || '[]'); } catch {}
    if (!arr.includes(topicId)) {
      arr.push(topicId);
      await store.updateAccount({ studied_topics_json: JSON.stringify(arr) });
    }
    res.json({ studiedTopics: arr });
  }));

  app.post('/api/progress/onboarding', requireAuth, asyncHandler(async (req, res) => {
    const done = req.body?.done === undefined ? true : Boolean(req.body.done);
    await store.updateAccount({ onboarding_done: done ? 1 : 0 });
    res.json({ onboardingDone: done });
  }));

  app.post('/api/quotes/sync', requireAuth, asyncHandler(async (req, res) => {
    const result = await syncLiveQuotes(store, { force: true });
    res.json({ sync: result, state: await buildPublicState(req) });
  }));

  app.post('/api/market/mode', requireAuth, asyncHandler(async (req, res) => {
    const mode = req.body?.mode === 'simulated' ? 'simulated' : 'live_fallback';
    await store.updateAccount({ quote_mode: mode });
    let sync = null;
    if (mode === 'live_fallback') {
      sync = await syncLiveQuotes(store, { force: true });
    }
    res.json({ mode, sync, state: await buildPublicState(req) });
  }));

  app.post('/api/market/advance', requireAuth, asyncHandler(async (req, res) => {
    const account = await store.getAccount();
    if (account.quote_mode !== 'simulated') {
      return res.status(400).json({ error: 'Switch to Simulated Market to fast-forward days.' });
    }
    const steps = Math.max(1, Math.min(10, Number(req.body?.steps || 1)));
    await advanceSimulatedDay(store, steps);
    res.json({ state: await buildPublicState(req) });
  }));

  app.post('/api/market/regime', requireAuth, asyncHandler(async (req, res) => {
    const allowed = new Set(['normal', 'bullish', 'volatile', 'pullback']);
    const regime = String(req.body?.regime || 'normal');
    if (!allowed.has(regime)) return res.status(400).json({ error: 'Invalid market regime.' });
    await store.updateAccount({ market_regime: regime });
    res.json({ state: await buildPublicState(req) });
  }));

  app.post('/api/trades', requireAuth, asyncHandler(async (req, res) => {
    const side = String(req.body?.side || '').toUpperCase();
    const symbol = String(req.body?.symbol || '').toUpperCase().trim();
    const shares = Number(req.body?.shares);
    const note = String(req.body?.note || '').trim().slice(0, 300);

    if (side !== 'BUY' && side !== 'SELL') {
      return res.status(400).json({ error: 'Side must be BUY or SELL.' });
    }
    if (!symbol || !Number.isFinite(shares) || shares <= 0) {
      return res.status(400).json({ error: 'Enter a valid ticker and share quantity greater than 0.' });
    }

    const account = await store.getAccount();
    if (account.require_note && !note) {
      return res.status(400).json({ error: "Mom's rule requires a short trade note explaining your thesis." });
    }

    const inst = await store.getInstrument(symbol);
    if (!inst) return res.status(404).json({ error: `Unknown ticker: ${symbol}` });

    const portfolio = await computePortfolioEquityFromStore(store, account);
    const existingPos = await store.getPosition(symbol);
    const nowIso = new Date().toISOString();
    const tradeId = `TRD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const gross = Number((shares * inst.price).toFixed(2));
    const commission = Math.max(0, Number(account.commission_fee ?? 0));
    const fxRatePct = (inst.market === 'US' && account.currency === 'CAD') ? Math.max(0, Number(account.us_fx_fee_pct ?? 1.5)) : 0;
    const fxFee = Number((gross * (fxRatePct / 100)).toFixed(2));
    const fee = Number((commission + fxFee).toFixed(2));
    let realizedPL = null;
    let chargedFee = fee;

    if (side === 'BUY') {
      const total = Number((gross + fee).toFixed(2));
      if (total > account.cash + 0.005) {
        return res.status(400).json({ error: `Insufficient cash (incl. ${fee.toFixed(2)} fee). Available: ${account.cash.toFixed(2)}` });
      }
      const nextVal = ((existingPos ? existingPos.shares : 0) * inst.price) + gross;
      const nextWeightPct = portfolio.equity > 0 ? (nextVal / portfolio.equity) * 100 : 100;
      if (account.max_position_pct > 0 && nextWeightPct > account.max_position_pct + 0.01) {
        return res.status(400).json({
          error: `Blocked by max position rule (${account.max_position_pct}% cap). Order would make ${symbol} ${nextWeightPct.toFixed(1)}% of portfolio.`
        });
      }

      const prevShares = existingPos ? existingPos.shares : 0;
      const prevAvg = existingPos ? existingPos.avg_cost : 0;
      const newShares = Number((prevShares + shares).toFixed(4));
      const newAvg = Number((((prevShares * prevAvg) + total) / newShares).toFixed(4));

      await store.executeBuyTrade({
        symbol,
        newShares,
        newAvg,
        nextCash: Number(Math.max(0, account.cash - total).toFixed(2)),
        nowIso,
        trade: {
          id: tradeId,
          day_number: account.day_number,
          trade_date: account.current_date,
          created_at: nowIso,
          side: 'BUY',
          symbol,
          shares: Number(shares.toFixed(4)),
          price: inst.price,
          total,
          fee,
          realized_pl: null,
          note
        }
      });
    } else {
      if (!existingPos || existingPos.shares + 0.00001 < shares) {
        return res.status(400).json({ error: `You only own ${existingPos ? existingPos.shares : 0} shares of ${symbol}.` });
      }
      const sellShares = Number(Math.min(shares, existingPos.shares).toFixed(4));
      const sellGross = Number((sellShares * inst.price).toFixed(2));
      const sellFxFee = Number((sellGross * (fxRatePct / 100)).toFixed(2));
      const sellFee = Number((commission + sellFxFee).toFixed(2));
      const total = Number(Math.max(0, sellGross - sellFee).toFixed(2));
      const costBasis = sellShares * existingPos.avg_cost;
      realizedPL = Number((total - costBasis).toFixed(2));
      chargedFee = sellFee;
      const remainingShares = Number((existingPos.shares - sellShares).toFixed(4));

      await store.executeSellTrade({
        symbol,
        remainingShares,
        nextCash: Number((account.cash + total).toFixed(2)),
        nextRealizedProfit: Number((account.realized_profit + realizedPL).toFixed(2)),
        nowIso,
        trade: {
          id: tradeId,
          day_number: account.day_number,
          trade_date: account.current_date,
          created_at: nowIso,
          side: 'SELL',
          symbol,
          shares: sellShares,
          price: inst.price,
          total,
          fee: sellFee,
          realized_pl: realizedPL,
          note
        }
      });
    }

    const reportSource = account.quote_mode === 'simulated' ? 'simulated' : 'auto';
    const newReports = side === 'SELL' ? await createMilestoneReportsIfNeededFromStore(store, reportSource) : [];
    await dispatchMilestoneEmails(newReports);

    res.status(201).json({
      tradeId,
      fee: chargedFee,
      realizedPL,
      triggeredReports: newReports,
      state: await buildPublicState(req)
    });
  }));

  app.get('/api/export/trades.csv', requireAuth, asyncHandler(async (_req, res) => {
    const account = await store.getAccount();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tradeup-ledger-${account.current_date}.csv"`);
    res.send(await buildCsv());
  }));

  // ---- Parent Portal Auth & Endpoints ----
  app.post('/api/parent/login', requireAuth, asyncHandler(async (req, res) => {
    const pin = String(req.body?.pin || '').trim();
    const account = await store.getAccount();
    if (!verifyPin(pin, account.pin_hash)) {
      return res.status(401).json({ error: "Incorrect Mom's PIN." });
    }
    const token = generateSessionToken();
    const now = new Date().toISOString();
    const expiresAt = Date.now() + SESSION_TTL_MS;
    await store.cleanupParentSessions(Date.now());
    await store.insertParentSession({ token, created_at: now, expires_at: expiresAt });
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
    res.json({ ok: true, token });
  }));

  app.post('/api/parent/users/password', requireParent, asyncHandler(async (req, res) => {
    const role = req.body?.role === 'parent' ? 'parent' : 'teen';
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters.' });
    }
    const target = await store.getUserByRole(role);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    await store.updateUserPassword(target.id, hashPin(newPassword));
    await store.deleteUserSessionsExcept(target.id, getAuthToken(req));
    res.json({ ok: true, username: target.username, role });
  }));

  app.post('/api/parent/logout', asyncHandler(async (req, res) => {
    const token = getSessionToken(req);
    if (token) await store.deleteParentSession(token);
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=0`);
    res.json({ ok: true });
  }));

  app.get('/api/parent/dashboard', requireParent, asyncHandler(async (_req, res) => {
    const [account, rawReports] = await Promise.all([store.getAccount(), store.listReports()]);
    const reports = rawReports.map(formatReportRow);
    const monthPrefix = account.current_date.slice(0, 7);
    const monthlyCapUsed = reports
      .filter((r) => r.status !== 'Dismissed' && r.date.startsWith(monthPrefix))
      .reduce((sum, r) => sum + r.cashPayout, 0);
    const totalPaidCash = reports.filter((r) => r.status === 'Paid').reduce((sum, r) => sum + r.cashPayout, 0);
    const pendingCash = reports.filter((r) => r.status === 'Pending Review').reduce((sum, r) => sum + r.cashPayout, 0);

    res.json({
      reports,
      summary: {
        pendingCount: reports.filter((r) => r.status === 'Pending Review').length,
        pendingCash: Number(pendingCash.toFixed(2)),
        totalPaidCash: Number(totalPaidCash.toFixed(2)),
        monthlyCapUsed: Number(monthlyCapUsed.toFixed(2)),
        realizedProfit: Number(account.realized_profit.toFixed(2))
      },
      settings: getPublicSettings(account),
      emailConfigured: isEmailConfigured()
    });
  }));

  app.post('/api/parent/reports/:id/status', requireParent, asyncHandler(async (req, res) => {
    const status = String(req.body?.status || '');
    if (status !== 'Paid' && status !== 'Dismissed') {
      return res.status(400).json({ error: 'Status must be Paid or Dismissed.' });
    }
    const existing = await store.getReport(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Report not found.' });
    const updated = await store.updateReport(req.params.id, { status, resolved_at: new Date().toISOString() });
    res.json({ report: formatReportRow(updated) });
  }));

  app.post('/api/parent/reports/demo', requireParent, asyncHandler(async (req, res) => {
    const account = await store.getAccount();
    const threshold = Math.max(1, Number(account.milestone_profit || 500));
    const needed = Math.max(50, Number((threshold - (account.realized_profit - account.last_reported_profit) + 25).toFixed(2)));
    const nowIso = new Date().toISOString();
    const nvda = await store.getInstrument('NVDA') || { price: 140 };
    await store.updateAccount({
      cash: Number((account.cash + needed).toFixed(2)),
      realized_profit: Number((account.realized_profit + needed).toFixed(2))
    });
    await store.insertTrade({
      id: `DEMO-${Date.now()}`,
      day_number: account.day_number,
      trade_date: account.current_date,
      created_at: nowIso,
      side: 'SELL',
      symbol: 'NVDA',
      shares: 10,
      price: nvda.price,
      total: Number((10 * nvda.price).toFixed(2)),
      fee: 0,
      realized_pl: needed,
      note: 'Demo trade to preview payout report'
    });

    const newReports = await createMilestoneReportsIfNeededFromStore(store, 'demo');
    await dispatchMilestoneEmails(newReports);
    res.status(201).json({ triggeredReports: newReports, state: await buildPublicState(req) });
  }));

  app.put('/api/parent/settings', requireParent, asyncHandler(async (req, res) => {
    const account = await store.getAccount();
    const b = req.body || {};
    const teenName = String(b.teenName ?? account.teen_name).trim() || 'Alex';
    const parentName = String(b.parentName ?? account.parent_name).trim() || 'Parent';
    const parentEmail = String(b.parentEmail ?? account.parent_email).trim();
    const currency = b.currency === 'USD' ? 'USD' : 'CAD';
    const quoteMode = b.quoteMode === 'simulated' ? 'simulated' : 'live_fallback';
    const milestoneProfit = Math.max(25, Number(b.milestoneProfit ?? account.milestone_profit));
    const payoutPercent = Math.max(1, Math.min(100, Number(b.payoutPercent ?? account.payout_percent)));
    const monthlyCap = Math.max(0, Number(b.monthlyCap ?? account.monthly_cap));
    const maxPositionPct = Math.max(10, Math.min(100, Number(b.maxPositionPct ?? account.max_position_pct)));
    const dailyLossLimit = Math.max(0, Number(b.dailyLossLimit ?? account.daily_loss_limit));
    const requireNote = b.requireNote === undefined ? account.require_note : (b.requireNote ? 1 : 0);
    const commissionFee = Math.max(0, Number(b.commissionFee ?? account.commission_fee ?? 0));
    const usFxFeePct = Math.max(0, Math.min(10, Number(b.usFxFeePct ?? account.us_fx_fee_pct ?? 1.5)));

    let pinHash = account.pin_hash;
    if (b.newPin !== undefined && String(b.newPin).trim() !== '') {
      const nextPin = String(b.newPin).trim();
      if (nextPin.length < 4) return res.status(400).json({ error: 'New PIN must be at least 4 characters.' });
      pinHash = hashPin(nextPin);
    }

    const updated = await store.updateAccount({
      teen_name: teenName,
      parent_name: parentName,
      parent_email: parentEmail,
      currency,
      quote_mode: quoteMode,
      milestone_profit: milestoneProfit,
      payout_percent: payoutPercent,
      monthly_cap: monthlyCap,
      max_position_pct: maxPositionPct,
      daily_loss_limit: dailyLossLimit,
      require_note: requireNote,
      commission_fee: commissionFee,
      us_fx_fee_pct: usFxFeePct,
      pin_hash: pinHash
    });

    res.json({ settings: getPublicSettings(updated), state: await buildPublicState(req) });
  }));

  app.post('/api/parent/reset', requireParent, asyncHandler(async (req, res) => {
    const account = await store.getAccount();
    const startingCash = Math.max(100, Number(req.body?.startingCash ?? account.starting_cash));
    await store.resetAccount(startingCash);
    res.json({ ok: true, state: await buildPublicState(req) });
  }));

  app.get('/api/parent/export.csv', requireParent, asyncHandler(async (_req, res) => {
    const account = await store.getAccount();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tradeup-parent-ledger-${account.current_date}.csv"`);
    res.send(await buildCsv());
  }));

  app.use(express.static(path.join(ROOT_DIR, 'public')));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(ROOT_DIR, 'public', 'index.html'));
  });

  app.use((err, _req, res, _next) => {
    console.error('[server] Error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Optional background timers (disabled automatically on Cloud Run so it scales to zero cleanly)
  const snapMinutes = isCloudRun ? 0 : Number(process.env.SNAPSHOT_INTERVAL_MINUTES || 0);
  let snapTimer = null;
  if (snapMinutes > 0) {
    snapTimer = setInterval(async () => {
      try {
        const acct = await store.getAccount();
        const { equity } = await computePortfolioEquityFromStore(store, acct);
        await store.insertSnapshot({
          day_number: acct.day_number,
          snapshot_date: acct.current_date,
          equity,
          cash: acct.cash,
          created_at: new Date().toISOString()
        });
      } catch (err) {
        console.warn('[snapshot] Failed:', err.message);
      }
    }, snapMinutes * 60_000);
    snapTimer.unref?.();
  }

  let quoteTimer = null;
  if (!isCloudRun && process.argv[1] === fileURLToPath(import.meta.url)) {
    syncLiveQuotes(store, { force: true })
      .then((res) => console.log(`[quotes] Startup sync: ${res.updated || 0} LIVE, ${res.fallback || 0} SIM`))
      .catch((err) => console.warn('[quotes] Startup sync failed:', err.message));
    quoteTimer = setInterval(() => {
      syncLiveQuotes(store, { force: true }).catch((err) => console.warn('[quotes] Refresh failed:', err.message));
    }, 5 * 60_000);
    quoteTimer.unref?.();
  }

  return {
    app,
    store,
    db: store,
    stopTimer: () => {
      if (snapTimer) clearInterval(snapTimer);
      if (quoteTimer) clearInterval(quoteTimer);
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const PORT = Number(process.env.PORT || 3000);
  const bootApp = express();
  let innerApp = null;
  let innerStore = null;
  let innerStop = () => {};
  let bootError = null;

  const initPromise = createApp()
    .then(({ app, store, stopTimer }) => {
      innerApp = app;
      innerStore = store;
      innerStop = stopTimer;
      console.log(`TradeUp initialized (store: ${store.kind}, SMTP emails: ${isEmailConfigured() ? 'enabled' : 'disabled'})`);
    })
    .catch((err) => {
      bootError = err;
      console.error('[startup] Failed to initialize TradeUp store:', err);
    });

  bootApp.use(async (req, res, next) => {
    if (innerApp) return innerApp(req, res, next);
    if (req.path === '/api/health') {
      if (bootError) {
        return res.status(503).json({
          ok: false,
          service: 'tradeup-paper-trading',
          status: 'store_error',
          error: bootError.message || String(bootError)
        });
      }
      return res.json({ ok: true, service: 'tradeup-paper-trading', status: 'initializing' });
    }
    try {
      await initPromise;
    } catch {}
    if (innerApp) return innerApp(req, res, next);
    return res.status(503).json({
      error: bootError ? `Database startup error: ${bootError.message || String(bootError)}` : 'Server is still starting up. Try again in a moment.'
    });
  });

  const server = bootApp.listen(PORT, '0.0.0.0', () => {
    console.log(`TradeUp server listening on http://0.0.0.0:${PORT}`);
  });
  const shutdown = () => {
    innerStop();
    server.close(() => {
      if (innerStore) innerStore.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
