import { initDb, seedInstruments, SEED_INSTRUMENTS, buildSeedInstrumentRows } from './db.js';
import { hashPin } from './auth.js';

function sortByDateDesc(rows, key = 'created_at') {
  return [...rows].sort((a, b) => String(b[key] || '').localeCompare(String(a[key] || '')));
}

function defaultAccountSeed() {
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: 1,
    teen_name: 'Alex',
    parent_name: 'Mom',
    parent_email: process.env.PARENT_EMAIL || 'parent@example.com',
    currency: 'CAD',
    starting_cash: 10000,
    cash: 10000,
    realized_profit: 0,
    last_reported_profit: 0,
    day_number: 1,
    current_date: today,
    day_start_equity: 10000,
    milestone_profit: 300,
    payout_percent: 35,
    monthly_cap: 150,
    max_position_pct: 40,
    daily_loss_limit: 300,
    require_note: 0,
    commission_fee: 0,
    us_fx_fee_pct: 1.5,
    quote_mode: process.env.QUOTE_MODE || 'live_fallback',
    market_regime: 'normal',
    pin_hash: hashPin(process.env.INITIAL_PARENT_PIN || '1234'),
    studied_topics_json: '[]',
    onboarding_done: 0
  };
}

function defaultUsersSeed(account) {
  const nowIso = new Date().toISOString();
  const teenUser = (process.env.TEEN_USERNAME || 'alex').trim().toLowerCase();
  const teenPass = process.env.TEEN_PASSWORD || 'tradeup2026';
  const parentUser = (process.env.PARENT_USERNAME || 'mom').trim().toLowerCase();
  const parentPass = process.env.PARENT_PASSWORD || 'mom2026';
  return [
    { id: 1, username: teenUser, password_hash: hashPin(teenPass), role: 'teen', display_name: account?.teen_name || 'Alex', created_at: nowIso },
    { id: 2, username: parentUser, password_hash: hashPin(parentPass), role: 'parent', display_name: account?.parent_name || 'Mom', created_at: nowIso }
  ];
}

// ---------- SQLite Adapter ----------
export function createSqliteStore(dbPath) {
  const db = initDb(dbPath);

  const store = {
    kind: 'sqlite',
    rawDb: db,

    async getAccount() {
      return db.prepare('SELECT * FROM account_state WHERE id = 1').get();
    },

    async updateAccount(patch) {
      const keys = Object.keys(patch);
      if (!keys.length) return this.getAccount();
      const setSql = keys.map((k) => `${k} = ?`).join(', ');
      const vals = keys.map((k) => patch[k]);
      db.prepare(`UPDATE account_state SET ${setSql} WHERE id = 1`).run(...vals);
      return this.getAccount();
    },

    async listInstruments() {
      return db.prepare('SELECT * FROM instruments ORDER BY market DESC, symbol ASC').all();
    },

    async getInstrument(symbol) {
      return db.prepare('SELECT * FROM instruments WHERE symbol = ?').get(symbol) || null;
    },

    async updateInstrument(symbol, patch) {
      const keys = Object.keys(patch);
      if (!keys.length) return;
      const setSql = keys.map((k) => `${k} = ?`).join(', ');
      const vals = keys.map((k) => patch[k]);
      db.prepare(`UPDATE instruments SET ${setSql} WHERE symbol = ?`).run(...vals, symbol);
    },

    async listPositions() {
      return db.prepare('SELECT * FROM positions WHERE shares > 0.00001').all();
    },

    async getPosition(symbol) {
      return db.prepare('SELECT * FROM positions WHERE symbol = ?').get(symbol) || null;
    },

    async listTrades(limit = 300) {
      if (limit > 0) {
        return db.prepare('SELECT * FROM trades ORDER BY created_at DESC LIMIT ?').all(limit);
      }
      return db.prepare('SELECT * FROM trades ORDER BY created_at DESC').all();
    },

    async listRecentSells(limit = 6) {
      return db.prepare(`
        SELECT symbol, shares, realized_pl AS realizedPL, day_number AS day
        FROM trades
        WHERE side = 'SELL'
        ORDER BY created_at DESC
        LIMIT ?
      `).all(limit);
    },

    async sumFees() {
      return Number(db.prepare('SELECT COALESCE(SUM(fee), 0) AS totalFees FROM trades').get()?.totalFees || 0);
    },

    async insertTrade(trade) {
      db.prepare(`
        INSERT INTO trades (id, day_number, trade_date, created_at, side, symbol, shares, price, total, fee, realized_pl, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        trade.id, trade.day_number, trade.trade_date, trade.created_at, trade.side,
        trade.symbol, trade.shares, trade.price, trade.total, Number(trade.fee || 0),
        trade.realized_pl ?? null, trade.note || ''
      );
    },

    async executeBuyTrade({ symbol, newShares, newAvg, nextCash, trade, nowIso }) {
      db.prepare('BEGIN').run();
      try {
        db.prepare(`
          INSERT INTO positions (symbol, shares, avg_cost, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(symbol) DO UPDATE SET shares = excluded.shares, avg_cost = excluded.avg_cost, updated_at = excluded.updated_at
        `).run(symbol, newShares, newAvg, nowIso);
        db.prepare('UPDATE account_state SET cash = ? WHERE id = 1').run(nextCash);
        db.prepare(`
          INSERT INTO trades (id, day_number, trade_date, created_at, side, symbol, shares, price, total, fee, realized_pl, note)
          VALUES (?, ?, ?, ?, 'BUY', ?, ?, ?, ?, ?, NULL, ?)
        `).run(trade.id, trade.day_number, trade.trade_date, trade.created_at, trade.symbol, trade.shares, trade.price, trade.total, trade.fee, trade.note);
        db.prepare('COMMIT').run();
      } catch (err) {
        db.prepare('ROLLBACK').run();
        throw err;
      }
    },

    async executeSellTrade({ symbol, remainingShares, nextCash, nextRealizedProfit, trade, nowIso }) {
      db.prepare('BEGIN').run();
      try {
        if (remainingShares <= 0.00001) {
          db.prepare('DELETE FROM positions WHERE symbol = ?').run(symbol);
        } else {
          db.prepare('UPDATE positions SET shares = ?, updated_at = ? WHERE symbol = ?').run(remainingShares, nowIso, symbol);
        }
        db.prepare('UPDATE account_state SET cash = ?, realized_profit = ? WHERE id = 1').run(nextCash, nextRealizedProfit);
        db.prepare(`
          INSERT INTO trades (id, day_number, trade_date, created_at, side, symbol, shares, price, total, fee, realized_pl, note)
          VALUES (?, ?, ?, ?, 'SELL', ?, ?, ?, ?, ?, ?, ?)
        `).run(trade.id, trade.day_number, trade.trade_date, trade.created_at, trade.symbol, trade.shares, trade.price, trade.total, trade.fee, trade.realized_pl, trade.note);
        db.prepare('COMMIT').run();
      } catch (err) {
        db.prepare('ROLLBACK').run();
        throw err;
      }
    },

    async listReports() {
      return db.prepare('SELECT * FROM payout_reports ORDER BY created_at DESC').all();
    },

    async getReport(id) {
      return db.prepare('SELECT * FROM payout_reports WHERE id = ?').get(id) || null;
    },

    async insertReport(report) {
      db.prepare(`
        INSERT INTO payout_reports (
          id, day_number, report_date, created_at, teen_name, start_profit, end_profit,
          profit_earned, payout_percent, raw_payout, cash_payout, cap_note, status, source, email_sent, trades_json, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        report.id, report.day_number, report.report_date, report.created_at, report.teen_name,
        report.start_profit, report.end_profit, report.profit_earned, report.payout_percent,
        report.raw_payout, report.cash_payout, report.cap_note || '', report.status,
        report.source, report.email_sent ? 1 : 0, report.trades_json || '[]', report.resolved_at || null
      );
    },

    async updateReport(id, patch) {
      const keys = Object.keys(patch);
      if (!keys.length) return this.getReport(id);
      const setSql = keys.map((k) => `${k} = ?`).join(', ');
      const vals = keys.map((k) => patch[k]);
      db.prepare(`UPDATE payout_reports SET ${setSql} WHERE id = ?`).run(...vals, id);
      return this.getReport(id);
    },

    async listSnapshots() {
      return db.prepare('SELECT day_number AS day, snapshot_date AS date, equity, cash FROM equity_snapshots ORDER BY id ASC').all();
    },

    async insertSnapshot({ day_number, snapshot_date, equity, cash, created_at }) {
      db.prepare('INSERT INTO equity_snapshots (day_number, snapshot_date, equity, cash, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(day_number, snapshot_date, equity, cash, created_at);
    },

    async getUserByUsername(username) {
      return db.prepare('SELECT * FROM users WHERE username = ?').get(username) || null;
    },

    async getUserById(id) {
      return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
    },

    async getUserByRole(role) {
      return db.prepare('SELECT * FROM users WHERE role = ? ORDER BY id ASC LIMIT 1').get(role) || null;
    },

    async updateUserPassword(userId, passwordHash) {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
    },

    async getAuthSession(token) {
      const row = db.prepare(`
        SELECT s.token, s.expires_at, u.id, u.username, u.role, u.display_name AS displayName
        FROM auth_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?
      `).get(token);
      return row || null;
    },

    async insertAuthSession({ token, user_id, role, created_at, expires_at }) {
      db.prepare('INSERT INTO auth_sessions (token, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(token, user_id, role, created_at, expires_at);
    },

    async deleteAuthSession(token) {
      db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(token);
    },

    async deleteUserSessionsExcept(userId, keepToken) {
      db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token != ?').run(userId, keepToken || '');
    },

    async cleanupAuthSessions(nowMs) {
      db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(nowMs);
    },

    async getParentSession(token) {
      return db.prepare('SELECT token, expires_at FROM parent_sessions WHERE token = ?').get(token) || null;
    },

    async insertParentSession({ token, created_at, expires_at }) {
      db.prepare('INSERT INTO parent_sessions (token, created_at, expires_at) VALUES (?, ?, ?)').run(token, created_at, expires_at);
    },

    async deleteParentSession(token) {
      db.prepare('DELETE FROM parent_sessions WHERE token = ?').run(token);
    },

    async cleanupParentSessions(nowMs) {
      db.prepare('DELETE FROM parent_sessions WHERE expires_at < ?').run(nowMs);
    },

    async resetAccount(startingCash) {
      const today = new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();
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
        .run(today, startingCash, startingCash, nowIso);
    },

    close() {
      db.close();
    }
  };

  return store;
}

// ---------- Firestore Adapter ----------
export async function createFirestoreStore({ firestoreInstance = null } = {}) {
  let fsDb = firestoreInstance;
  if (!fsDb) {
    const { Firestore } = await import('@google-cloud/firestore');
    const opts = {
      ignoreUndefinedProperties: true,
      preferRest: true,
      databaseId: process.env.FIRESTORE_DATABASE_ID || '(default)'
    };
    if (process.env.GOOGLE_CLOUD_PROJECT) opts.projectId = process.env.GOOGLE_CLOUD_PROJECT;
    fsDb = new Firestore(opts);
  }

  const metaCol = fsDb.collection('meta');
  const accountRef = metaCol.doc('account');
  const instCol = fsDb.collection('instruments');
  const posCol = fsDb.collection('positions');
  const tradesCol = fsDb.collection('trades');
  const reportsCol = fsDb.collection('payout_reports');
  const snapsCol = fsDb.collection('equity_snapshots');
  const usersCol = fsDb.collection('users');
  const authSessCol = fsDb.collection('auth_sessions');
  const parentSessCol = fsDb.collection('parent_sessions');

  async function deleteAllInCollection(colRef) {
    const snap = await colRef.get();
    if (snap.empty) return;
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = fsDb.batch();
      for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
      await batch.commit();
    }
  }

  async function seedFirestoreInstruments() {
    const rows = buildSeedInstrumentRows();
    const batch = fsDb.batch();
    for (const row of rows) {
      batch.set(instCol.doc(row.symbol), row);
    }
    await batch.commit();
  }

  // First-boot initialization
  const acctSnap = await accountRef.get();
  if (!acctSnap.exists) {
    const seedAcct = defaultAccountSeed();
    await accountRef.set(seedAcct);
    const snapId = `${String(Date.now()).padStart(15, '0')}-0001`;
    await snapsCol.doc(snapId).set({
      id: 1,
      day_number: 1,
      snapshot_date: seedAcct.current_date,
      equity: seedAcct.starting_cash,
      cash: seedAcct.starting_cash,
      created_at: new Date().toISOString()
    });
  }

  const instSnap = await instCol.limit(1).get();
  if (instSnap.empty) {
    await seedFirestoreInstruments();
  }

  const usersSnap = await usersCol.limit(1).get();
  if (usersSnap.empty) {
    const currentAcct = (await accountRef.get()).data();
    const seedUsers = defaultUsersSeed(currentAcct);
    const batch = fsDb.batch();
    for (const u of seedUsers) {
      batch.set(usersCol.doc(u.username), u);
    }
    await batch.commit();
  }

  const store = {
    kind: 'firestore',
    rawDb: fsDb,

    async getAccount() {
      const s = await accountRef.get();
      return s.exists ? s.data() : null;
    },

    async updateAccount(patch) {
      if (Object.keys(patch).length > 0) {
        await accountRef.set(patch, { merge: true });
      }
      return this.getAccount();
    },

    async listInstruments() {
      const snap = await instCol.get();
      return snap.docs
        .map((d) => d.data())
        .sort((a, b) => {
          const marketCmp = String(b.market || '').localeCompare(String(a.market || ''));
          if (marketCmp !== 0) return marketCmp;
          return String(a.symbol || '').localeCompare(String(b.symbol || ''));
        });
    },

    async getInstrument(symbol) {
      const s = await instCol.doc(symbol).get();
      return s.exists ? s.data() : null;
    },

    async updateInstrument(symbol, patch) {
      await instCol.doc(symbol).set(patch, { merge: true });
    },

    async listPositions() {
      const snap = await posCol.get();
      return snap.docs.map((d) => d.data()).filter((p) => Number(p.shares) > 0.00001);
    },

    async getPosition(symbol) {
      const s = await posCol.doc(symbol).get();
      return s.exists ? s.data() : null;
    },

    async listTrades(limit = 300) {
      const snap = await tradesCol.get();
      const sorted = sortByDateDesc(snap.docs.map((d) => d.data()), 'created_at');
      return limit > 0 ? sorted.slice(0, limit) : sorted;
    },

    async listRecentSells(limit = 6) {
      const all = await this.listTrades(0);
      return all
        .filter((t) => t.side === 'SELL')
        .slice(0, limit)
        .map((t) => ({ symbol: t.symbol, shares: t.shares, realizedPL: t.realized_pl, day: t.day_number }));
    },

    async sumFees() {
      const snap = await tradesCol.get();
      return snap.docs.reduce((sum, d) => sum + Number(d.data().fee || 0), 0);
    },

    async insertTrade(trade) {
      await tradesCol.doc(trade.id).set({
        ...trade,
        fee: Number(trade.fee || 0),
        realized_pl: trade.realized_pl ?? null,
        note: trade.note || ''
      });
    },

    async executeBuyTrade({ symbol, newShares, newAvg, nextCash, trade, nowIso }) {
      await fsDb.runTransaction(async (tx) => {
        tx.set(posCol.doc(symbol), { symbol, shares: newShares, avg_cost: newAvg, updated_at: nowIso });
        tx.set(accountRef, { cash: nextCash }, { merge: true });
        tx.set(tradesCol.doc(trade.id), { ...trade, fee: Number(trade.fee || 0), realized_pl: null, note: trade.note || '' });
      });
    },

    async executeSellTrade({ symbol, remainingShares, nextCash, nextRealizedProfit, trade, nowIso }) {
      await fsDb.runTransaction(async (tx) => {
        if (remainingShares <= 0.00001) {
          tx.delete(posCol.doc(symbol));
        } else {
          tx.set(posCol.doc(symbol), { shares: remainingShares, updated_at: nowIso }, { merge: true });
        }
        tx.set(accountRef, { cash: nextCash, realized_profit: nextRealizedProfit }, { merge: true });
        tx.set(tradesCol.doc(trade.id), { ...trade, fee: Number(trade.fee || 0), note: trade.note || '' });
      });
    },

    async listReports() {
      const snap = await reportsCol.get();
      return sortByDateDesc(snap.docs.map((d) => d.data()), 'created_at');
    },

    async getReport(id) {
      const s = await reportsCol.doc(id).get();
      return s.exists ? s.data() : null;
    },

    async insertReport(report) {
      await reportsCol.doc(report.id).set({
        ...report,
        cap_note: report.cap_note || '',
        email_sent: report.email_sent ? 1 : 0,
        trades_json: report.trades_json || '[]',
        resolved_at: report.resolved_at || null
      });
    },

    async updateReport(id, patch) {
      await reportsCol.doc(id).set(patch, { merge: true });
      return this.getReport(id);
    },

    async listSnapshots() {
      const snap = await snapsCol.get();
      return snap.docs
        .map((d) => ({ docId: d.id, ...d.data() }))
        .sort((a, b) => String(a.docId).localeCompare(String(b.docId)))
        .map((r) => ({ day: r.day_number, date: r.snapshot_date, equity: r.equity, cash: r.cash }));
    },

    async insertSnapshot({ day_number, snapshot_date, equity, cash, created_at }) {
      const docId = `${String(Date.now()).padStart(15, '0')}-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}`;
      await snapsCol.doc(docId).set({ day_number, snapshot_date, equity, cash, created_at });
    },

    async getUserByUsername(username) {
      const norm = String(username || '').trim().toLowerCase();
      if (!norm) return null;
      const s = await usersCol.doc(norm).get();
      return s.exists ? s.data() : null;
    },

    async getUserById(id) {
      const snap = await usersCol.where('id', '==', Number(id)).limit(1).get();
      return snap.empty ? null : snap.docs[0].data();
    },

    async getUserByRole(role) {
      const snap = await usersCol.where('role', '==', role).get();
      if (snap.empty) return null;
      return snap.docs.map((d) => d.data()).sort((a, b) => Number(a.id) - Number(b.id))[0];
    },

    async updateUserPassword(userId, passwordHash) {
      const user = await this.getUserById(userId);
      if (!user) return;
      await usersCol.doc(user.username).set({ password_hash: passwordHash }, { merge: true });
    },

    async getAuthSession(token) {
      const s = await authSessCol.doc(token).get();
      if (!s.exists) return null;
      const sess = s.data();
      const user = await this.getUserById(sess.user_id);
      if (!user) return null;
      return {
        token: sess.token,
        expires_at: sess.expires_at,
        id: user.id,
        username: user.username,
        role: user.role,
        displayName: user.display_name
      };
    },

    async insertAuthSession({ token, user_id, role, created_at, expires_at }) {
      await authSessCol.doc(token).set({ token, user_id, role, created_at, expires_at });
    },

    async deleteAuthSession(token) {
      await authSessCol.doc(token).delete();
    },

    async deleteUserSessionsExcept(userId, keepToken) {
      const snap = await authSessCol.where('user_id', '==', Number(userId)).get();
      const batch = fsDb.batch();
      let count = 0;
      for (const d of snap.docs) {
        if (d.id !== keepToken) {
          batch.delete(d.ref);
          count += 1;
        }
      }
      if (count > 0) await batch.commit();
    },

    async cleanupAuthSessions(nowMs) {
      const snap = await authSessCol.where('expires_at', '<', nowMs).get();
      if (snap.empty) return;
      const batch = fsDb.batch();
      for (const d of snap.docs) batch.delete(d.ref);
      await batch.commit();
    },

    async getParentSession(token) {
      const s = await parentSessCol.doc(token).get();
      return s.exists ? s.data() : null;
    },

    async insertParentSession({ token, created_at, expires_at }) {
      await parentSessCol.doc(token).set({ token, created_at, expires_at });
    },

    async deleteParentSession(token) {
      await parentSessCol.doc(token).delete();
    },

    async cleanupParentSessions(nowMs) {
      const snap = await parentSessCol.where('expires_at', '<', nowMs).get();
      if (snap.empty) return;
      const batch = fsDb.batch();
      for (const d of snap.docs) batch.delete(d.ref);
      await batch.commit();
    },

    async resetAccount(startingCash) {
      const today = new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();
      await deleteAllInCollection(posCol);
      await deleteAllInCollection(tradesCol);
      await deleteAllInCollection(reportsCol);
      await deleteAllInCollection(snapsCol);
      await seedFirestoreInstruments();
      await accountRef.set({
        starting_cash: startingCash,
        cash: startingCash,
        realized_profit: 0,
        last_reported_profit: 0,
        day_number: 1,
        current_date: today,
        day_start_equity: startingCash
      }, { merge: true });
      const snapId = `${String(Date.now()).padStart(15, '0')}-0001`;
      await snapsCol.doc(snapId).set({
        id: 1,
        day_number: 1,
        snapshot_date: today,
        equity: startingCash,
        cash: startingCash,
        created_at: nowIso
      });
    },

    close() {}
  };

  return store;
}

export async function createStore({ mode, dbPath, firestoreInstance } = {}) {
  const resolvedMode = (
    mode ||
    process.env.DATA_STORE ||
    (process.env.K_SERVICE ? 'firestore' : 'sqlite')
  ).trim().toLowerCase();

  if (resolvedMode === 'firestore') {
    return createFirestoreStore({ firestoreInstance });
  }
  return createSqliteStore(dbPath || process.env.DB_PATH || './data/tradeup.sqlite');
}

export { SEED_INSTRUMENTS };
