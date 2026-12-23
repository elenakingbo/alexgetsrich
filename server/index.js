import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  initDb,
  getAccount,
  getPublicSettings,
  computePortfolioEquity,
  createMilestoneReportsIfNeeded,
  formatReportRow,
  seedInstruments
} from './db.js';
import { hashPin, verifyPin, generateSessionToken, parseCookies } from './auth.js';
import { syncLiveQuotes, advanceSimulatedDay } from './quotes.js';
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

export function createApp({ dbPath = process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'tradeup.sqlite') } = {}) {
  const db = initDb(dbPath);
  const app = express();
  const SESSION_COOKIE = 'tradeup_parent_session';
  const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
  const AUTH_COOKIE = 'tradeup_session';
  const AUTH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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

  function getCurrentUser(req) {
    const token = getAuthToken(req);
    if (!token) return null;
    const row = db.prepare(`
      SELECT s.token, s.expires_at, u.id, u.username, u.role, u.display_name AS displayName
      FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `).get(token);
    if (!row) return null;
    if (Date.now() > row.expires_at) {
      db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(token);
      return null;
    }
    return { id: row.id, username: row.username, role: row.role, displayName: row.displayName };
  }

  function requireAuth(req, res, next) {
    const user = getCurrentUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.user = user;
    return next();
  }

  function getSessionToken(req) {
    const headerToken = req.headers['x-parent-token'];
    if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
    const cookies = parseCookies(req.headers.cookie || '');
    return cookies[SESSION_COOKIE] || '';
  }

  function isParentAuthed(req) {
    const user = req.user || getCurrentUser(req);
    if (user && user.role === 'parent') return true;
    const token = getSessionToken(req);
    if (!token) return false;
    const row = db.prepare('SELECT token, expires_at FROM parent_sessions WHERE token = ?').get(token);
    if (!row) return false;
    if (Date.now() > row.expires_at) {
      db.prepare('DELETE FROM parent_sessions WHERE token = ?').run(token);
      return false;
    }
    return true;
  }

  function requireParent(req, res, next) {
    if (!isParentAuthed(req)) {
      return res.status(401).json({ error: "Mom's account or PIN unlock required." });
    }
    return next();
  }

  function buildPublicState(req) {
    const account = getAccount(db);
    const portfolio = computePortfolioEquity(db, account);
    const instruments = db.prepare('SELECT * FROM instruments ORDER BY market DESC, symbol ASC').all().map((i) => ({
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
    const trades = db.prepare('SELECT * FROM trades ORDER BY created_at DESC LIMIT 300').all().map((t) => ({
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
    const feesRow = db.prepare('SELECT COALESCE(SUM(fee), 0) AS totalFees FROM trades').get();
    const equityCurve = db.prepare('SELECT day_number AS day, snapshot_date AS date, equity, cash FROM equity_snapshots ORDER BY id ASC').all();
    const pendingRow = db.prepare(`
      SELECT COUNT(*) AS count, COALESCE(SUM(cash_payout), 0) AS totalCash
      FROM payout_reports
      WHERE status = 'Pending Review'
    `).get();
    const progressProfit = Number((account.realized_profit - account.last_reported_profit).toFixed(2));
    const threshold = Math.max(1, Number(account.milestone_profit || 300));
    let studiedTopics = [];
    try { studiedTopics = JSON.parse(account.studied_topics_json || '[]'); } catch {}

    return {
      day: account.day_number,
      currentDate: account.current_date,
      cash: Number(account.cash.toFixed(2)),
      realizedProfit: Number(account.realized_profit.toFixed(2)),
      totalFeesPaid: Number((feesRow?.totalFees || 0).toFixed(2)),
      lastReportedProfit: Number(account.last_reported_profit.toFixed(2)),
      dayStartEquity: Number(account.day_start_equity.toFixed(2)),
      progressProfit,
      milestoneThreshold: threshold,
      progressPct: Number(Math.max(0, Math.min(100, (progressProfit / threshold) * 100)).toFixed(1)),
      pendingReportCount: pendingRow.count,
      pendingCashTotal: Number(pendingRow.totalCash.toFixed(2)),
      studiedTopics,
      onboardingDone: Boolean(account.onboarding_done),
      user: req.user || getCurrentUser(req),
      portfolio,
      instruments,
      trades,
      equityCurve,
      settings: getPublicSettings(account),
      parentAuthed: isParentAuthed(req),
      emailConfigured: isEmailConfigured()
    };
  }

  async function dispatchMilestoneEmails(reports) {
    if (!reports.length || !isEmailConfigured()) return reports;
    const account = getAccount(db);
    for (const r of reports) {
      const result = await sendMilestoneEmail({
        to: account.parent_email,
        report: r,
        currency: account.currency,
        parentName: account.parent_name
      });
      if (result.sent) {
        db.prepare('UPDATE payout_reports SET email_sent = 1 WHERE id = ?').run(r.id);
        r.emailSent = true;
      }
    }
    return reports;
  }

  function buildCsv() {
    const trades = db.prepare('SELECT * FROM trades ORDER BY created_at DESC').all();
    const reports = db.prepare('SELECT * FROM payout_reports ORDER BY created_at DESC').all();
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
    res.json({ ok: true, service: 'tradeup-paper-trading', emailConfigured: isEmailConfigured() });
  });

  app.get('/api/auth/me', (req, res) => {
    const user = getCurrentUser(req);
    const acct = getAccount(db);
    res.json({
      authenticated: Boolean(user),
      user,
      teenName: acct?.teen_name || 'Alex'
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password) {
      return res.status(400).json({ error: 'Enter your username and password.' });
    }
    const userRow = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!userRow || !verifyPin(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Incorrect username or password.' });
    }
    const token = generateSessionToken();
    const now = new Date().toISOString();
    const expiresAt = Date.now() + AUTH_TTL_MS;
    db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO auth_sessions (token, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(token, userRow.id, userRow.role, now, expiresAt);
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${AUTH_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=${Math.floor(AUTH_TTL_MS / 1000)}`);
    res.json({
      ok: true,
      token,
      user: { id: userRow.id, username: userRow.username, role: userRow.role, displayName: userRow.display_name }
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = getAuthToken(req);
    if (token) db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(token);
    const pToken = getSessionToken(req);
    if (pToken) db.prepare('DELETE FROM parent_sessions WHERE token = ?').run(pToken);
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `${AUTH_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=0`,
      `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=0`
    ]);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters.' });
    }
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!row || !verifyPin(currentPassword, row.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPin(newPassword), req.user.id);
    res.json({ ok: true });
  });

  // ---- Authenticated App Endpoints ----
  app.get('/api/state', requireAuth, (req, res) => {
    res.json(buildPublicState(req));
  });

  app.post('/api/progress/learn', requireAuth, (req, res) => {
    const topicId = String(req.body?.topicId || '').trim().slice(0, 60);
    if (!topicId) return res.status(400).json({ error: 'Missing topicId.' });
    const account = getAccount(db);
    let arr = [];
    try { arr = JSON.parse(account.studied_topics_json || '[]'); } catch {}
    if (!arr.includes(topicId)) {
      arr.push(topicId);
      db.prepare('UPDATE account_state SET studied_topics_json = ? WHERE id = 1').run(JSON.stringify(arr));
    }
    res.json({ studiedTopics: arr });
  });

  app.post('/api/progress/onboarding', requireAuth, (req, res) => {
    const done = req.body?.done === undefined ? true : Boolean(req.body.done);
    db.prepare('UPDATE account_state SET onboarding_done = ? WHERE id = 1').run(done ? 1 : 0);
    res.json({ onboardingDone: done });
  });

  app.post('/api/quotes/sync', requireAuth, async (req, res) => {
    const result = await syncLiveQuotes(db, { force: true });
    res.json({ sync: result, state: buildPublicState(req) });
  });

  app.post('/api/market/advance', requireAuth, (req, res) => {
    const steps = Math.max(1, Math.min(10, Number(req.body?.steps || 1)));
    advanceSimulatedDay(db, steps);
    res.json({ state: buildPublicState(req) });
  });

  app.post('/api/market/regime', requireAuth, (req, res) => {
    const allowed = new Set(['normal', 'bullish', 'volatile', 'pullback']);
    const regime = String(req.body?.regime || 'normal');
    if (!allowed.has(regime)) return res.status(400).json({ error: 'Invalid market regime.' });
    db.prepare('UPDATE account_state SET market_regime = ? WHERE id = 1').run(regime);
    res.json({ state: buildPublicState(req) });
  });

  app.post('/api/trades', requireAuth, async (req, res) => {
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

    const account = getAccount(db);
    if (account.require_note && !note) {
      return res.status(400).json({ error: "Mom's rule requires a short trade note explaining your thesis." });
    }

    const inst = db.prepare('SELECT * FROM instruments WHERE symbol = ?').get(symbol);
    if (!inst) return res.status(404).json({ error: `Unknown ticker: ${symbol}` });

    const portfolio = computePortfolioEquity(db, account);
    const existingPos = db.prepare('SELECT * FROM positions WHERE symbol = ?').get(symbol);
    const nowIso = new Date().toISOString();
    const tradeId = `TRD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const gross = Number((shares * inst.price).toFixed(2));
    const commission = Math.max(0, Number(account.commission_fee ?? 0));
    const fxRatePct = (inst.market === 'US' && account.currency === 'CAD') ? Math.max(0, Number(account.us_fx_fee_pct ?? 1.5)) : 0;
    const fxFee = Number((gross * (fxRatePct / 100)).toFixed(2));
    const fee = Number((commission + fxFee).toFixed(2));
    let realizedPL = null;
    let total = 0;

    if (side === 'BUY') {
      total = Number((gross + fee).toFixed(2));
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

      db.prepare('BEGIN').run();
      try {
        db.prepare(`
          INSERT INTO positions (symbol, shares, avg_cost, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(symbol) DO UPDATE SET shares = excluded.shares, avg_cost = excluded.avg_cost, updated_at = excluded.updated_at
        `).run(symbol, newShares, newAvg, nowIso);
        db.prepare('UPDATE account_state SET cash = ? WHERE id = 1').run(Number(Math.max(0, account.cash - total).toFixed(2)));
        db.prepare(`
          INSERT INTO trades (id, day_number, trade_date, created_at, side, symbol, shares, price, total, fee, realized_pl, note)
          VALUES (?, ?, ?, ?, 'BUY', ?, ?, ?, ?, ?, NULL, ?)
        `).run(tradeId, account.day_number, account.current_date, nowIso, symbol, Number(shares.toFixed(4)), inst.price, total, fee, note);
        db.prepare('COMMIT').run();
      } catch (err) {
        db.prepare('ROLLBACK').run();
        throw err;
      }
    } else {
      if (!existingPos || existingPos.shares + 0.00001 < shares) {
        return res.status(400).json({ error: `You only own ${existingPos ? existingPos.shares : 0} shares of ${symbol}.` });
      }
      const sellShares = Number(Math.min(shares, existingPos.shares).toFixed(4));
      const sellGross = Number((sellShares * inst.price).toFixed(2));
      const sellFxFee = Number((sellGross * (fxRatePct / 100)).toFixed(2));
      const sellFee = Number((commission + sellFxFee).toFixed(2));
      total = Number(Math.max(0, sellGross - sellFee).toFixed(2));
      const costBasis = sellShares * existingPos.avg_cost;
      realizedPL = Number((total - costBasis).toFixed(2));
      const remaining = Number((existingPos.shares - sellShares).toFixed(4));

      db.prepare('BEGIN').run();
      try {
        if (remaining <= 0.00001) {
          db.prepare('DELETE FROM positions WHERE symbol = ?').run(symbol);
        } else {
          db.prepare('UPDATE positions SET shares = ?, updated_at = ? WHERE symbol = ?').run(remaining, nowIso, symbol);
        }
        db.prepare('UPDATE account_state SET cash = ?, realized_profit = ? WHERE id = 1').run(
          Number((account.cash + total).toFixed(2)),
          Number((account.realized_profit + realizedPL).toFixed(2))
        );
        db.prepare(`
          INSERT INTO trades (id, day_number, trade_date, created_at, side, symbol, shares, price, total, fee, realized_pl, note)
          VALUES (?, ?, ?, ?, 'SELL', ?, ?, ?, ?, ?, ?, ?)
        `).run(tradeId, account.day_number, account.current_date, nowIso, symbol, sellShares, inst.price, total, sellFee, realizedPL, note);
        db.prepare('COMMIT').run();
      } catch (err) {
        db.prepare('ROLLBACK').run();
        throw err;
      }
    }

    const newReports = side === 'SELL' ? createMilestoneReportsIfNeeded(db, 'auto') : [];
    await dispatchMilestoneEmails(newReports);
    const chargedFee = side === 'BUY' ? fee : Number((commission + Number((Math.min(shares, existingPos.shares) * inst.price * (fxRatePct / 100)).toFixed(2))).toFixed(2));

    res.status(201).json({
      tradeId,
      fee: chargedFee,
      realizedPL,
      triggeredReports: newReports,
      state: buildPublicState(req)
    });
  });

  app.get('/api/export/trades.csv', requireAuth, (_req, res) => {
    const account = getAccount(db);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tradeup-ledger-${account.current_date}.csv"`);
    res.send(buildCsv());
  });

  // ---- Parent Portal Auth & Endpoints ----
  app.post('/api/parent/login', requireAuth, (req, res) => {
    const pin = String(req.body?.pin || '').trim();
    const account = getAccount(db);
    if (!verifyPin(pin, account.pin_hash)) {
      return res.status(401).json({ error: "Incorrect Mom's PIN." });
    }
    const token = generateSessionToken();
    const now = new Date().toISOString();
    const expiresAt = Date.now() + SESSION_TTL_MS;
    db.prepare('DELETE FROM parent_sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO parent_sessions (token, created_at, expires_at) VALUES (?, ?, ?)').run(token, now, expiresAt);
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
    res.json({ ok: true, token });
  });

  app.post('/api/parent/users/password', requireParent, (req, res) => {
    const role = req.body?.role === 'parent' ? 'parent' : 'teen';
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters.' });
    }
    const target = db.prepare('SELECT id, username FROM users WHERE role = ? ORDER BY id ASC LIMIT 1').get(role);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPin(newPassword), target.id);
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token != ?').run(target.id, getAuthToken(req));
    res.json({ ok: true, username: target.username, role });
  });

  app.post('/api/parent/logout', (req, res) => {
    const token = getSessionToken(req);
    if (token) db.prepare('DELETE FROM parent_sessions WHERE token = ?').run(token);
    const secureAttr = isSecureReq(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureAttr}; Max-Age=0`);
    res.json({ ok: true });
  });

  app.get('/api/parent/dashboard', requireParent, (_req, res) => {
    const account = getAccount(db);
    const reports = db.prepare('SELECT * FROM payout_reports ORDER BY created_at DESC').all().map(formatReportRow);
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
  });

  app.post('/api/parent/reports/:id/status', requireParent, (req, res) => {
    const status = String(req.body?.status || '');
    if (status !== 'Paid' && status !== 'Dismissed') {
      return res.status(400).json({ error: 'Status must be Paid or Dismissed.' });
    }
    const existing = db.prepare('SELECT * FROM payout_reports WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Report not found.' });
    db.prepare('UPDATE payout_reports SET status = ?, resolved_at = ? WHERE id = ?').run(status, new Date().toISOString(), req.params.id);
    const updated = db.prepare('SELECT * FROM payout_reports WHERE id = ?').get(req.params.id);
    res.json({ report: formatReportRow(updated) });
  });

  app.post('/api/parent/reports/demo', requireParent, async (req, res) => {
    const account = getAccount(db);
    const threshold = Math.max(1, Number(account.milestone_profit || 500));
    const needed = Math.max(50, Number((threshold - (account.realized_profit - account.last_reported_profit) + 25).toFixed(2)));
    const nowIso = new Date().toISOString();
    const nvda = db.prepare('SELECT price FROM instruments WHERE symbol = ?').get('NVDA') || { price: 140 };
    db.prepare('UPDATE account_state SET cash = ?, realized_profit = ? WHERE id = 1').run(
      Number((account.cash + needed).toFixed(2)),
      Number((account.realized_profit + needed).toFixed(2))
    );
    db.prepare(`
      INSERT INTO trades (id, day_number, trade_date, created_at, side, symbol, shares, price, total, realized_pl, note)
      VALUES (?, ?, ?, ?, 'SELL', 'NVDA', 10, ?, ?, ?, 'Demo trade to preview payout report')
    `).run(`DEMO-${Date.now()}`, account.day_number, account.current_date, nowIso, nvda.price, Number((10 * nvda.price).toFixed(2)), needed);

    const newReports = createMilestoneReportsIfNeeded(db, 'demo');
    await dispatchMilestoneEmails(newReports);
    res.status(201).json({ triggeredReports: newReports, state: buildPublicState(req) });
  });

  app.put('/api/parent/settings', requireParent, (req, res) => {
    const account = getAccount(db);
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

    db.prepare(`
      UPDATE account_state SET
        teen_name = ?, parent_name = ?, parent_email = ?, currency = ?, quote_mode = ?,
        milestone_profit = ?, payout_percent = ?, monthly_cap = ?, max_position_pct = ?,
        daily_loss_limit = ?, require_note = ?, commission_fee = ?, us_fx_fee_pct = ?, pin_hash = ?
      WHERE id = 1
    `).run(teenName, parentName, parentEmail, currency, quoteMode, milestoneProfit, payoutPercent, monthlyCap, maxPositionPct, dailyLossLimit, requireNote, commissionFee, usFxFeePct, pinHash);

    res.json({ settings: getPublicSettings(getAccount(db)), state: buildPublicState(req) });
  });

  app.post('/api/parent/reset', requireParent, (req, res) => {
    const account = getAccount(db);
    const startingCash = Math.max(100, Number(req.body?.startingCash ?? account.starting_cash));
    const today = new Date().toISOString().slice(0, 10);
    db.prepare('DELETE FROM positions').run();
    db.prepare('DELETE FROM trades').run();
    db.prepare('DELETE FROM payout_reports').run();
    db.prepare('DELETE FROM equity_snapshots').run();
    seedInstruments(db);
    db.prepare(`
      UPDATE account_state SET
        starting_cash = ?, cash = ?, realized_profit = 0, last_reported_profit = 0,
        day_number = 1, current_date = ?, day_start_equity = ?
      WHERE id = 1
    `).run(startingCash, startingCash, today, startingCash);
    db.prepare('INSERT INTO equity_snapshots (day_number, snapshot_date, equity, cash, created_at) VALUES (1, ?, ?, ?, ?)')
      .run(today, startingCash, startingCash, new Date().toISOString());
    res.json({ ok: true, state: buildPublicState(req) });
  });

  app.get('/api/parent/export.csv', requireParent, (_req, res) => {
    const account = getAccount(db);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tradeup-parent-ledger-${account.current_date}.csv"`);
    res.send(buildCsv());
  });

  app.use(express.static(path.join(ROOT_DIR, 'public')));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(ROOT_DIR, 'public', 'index.html'));
  });

  app.use((err, _req, res, _next) => {
    console.error('[server] Error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Optional background equity snapshot timer + live quote refresh every 5 min
  const snapMinutes = Number(process.env.SNAPSHOT_INTERVAL_MINUTES || 0);
  let snapTimer = null;
  if (snapMinutes > 0) {
    snapTimer = setInterval(() => {
      try {
        const acct = getAccount(db);
        const { equity } = computePortfolioEquity(db, acct);
        db.prepare('INSERT INTO equity_snapshots (day_number, snapshot_date, equity, cash, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(acct.day_number, acct.current_date, equity, acct.cash, new Date().toISOString());
      } catch (err) {
        console.warn('[snapshot] Failed:', err.message);
      }
    }, snapMinutes * 60_000);
    snapTimer.unref?.();
  }

  let quoteTimer = null;
  if (process.argv[1] === fileURLToPath(import.meta.url)) {
    syncLiveQuotes(db, { force: true })
      .then((res) => console.log(`[quotes] Startup sync: ${res.updated || 0} LIVE, ${res.fallback || 0} SIM`))
      .catch((err) => console.warn('[quotes] Startup sync failed:', err.message));
    quoteTimer = setInterval(() => {
      syncLiveQuotes(db, { force: true }).catch((err) => console.warn('[quotes] Refresh failed:', err.message));
    }, 5 * 60_000);
    quoteTimer.unref?.();
  }

  return {
    app,
    db,
    stopTimer: () => {
      if (snapTimer) clearInterval(snapTimer);
      if (quoteTimer) clearInterval(quoteTimer);
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const PORT = Number(process.env.PORT || 3000);
  const { app, db, stopTimer } = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`TradeUp server running on http://0.0.0.0:${PORT} (SMTP emails: ${isEmailConfigured() ? 'enabled' : 'disabled'})`);
  });
  const shutdown = () => {
    stopTimer();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
