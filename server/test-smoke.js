import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './index.js';

const tmpDb = path.join(os.tmpdir(), `tradeup-test-${Date.now()}.sqlite`);
const { app, db, stopTimer } = createApp({ dbPath: tmpDb });

const server = await new Promise((resolve) => {
  const s = app.listen(0, () => resolve(s));
});
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

async function req(urlPath, opts = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

try {
  // 1. Health + initial state
  const h = await req('/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.json.ok, true);

  const st = await req('/api/state');
  assert.equal(st.status, 200);
  assert.equal(st.json.cash, 10000);
  assert.ok(st.json.instruments.length >= 10);
  assert.equal(st.json.pendingReportCount, 0);

  // 2. Parent dashboard blocked before PIN login
  const blocked = await req('/api/parent/dashboard');
  assert.equal(blocked.status, 401);

  // 3. Buy trade + position cap enforcement
  const capErr = await req('/api/trades', {
    method: 'POST',
    body: JSON.stringify({ side: 'BUY', symbol: 'NVDA', shares: 40, note: 'Too large test' })
  });
  assert.equal(capErr.status, 400);
  assert.match(capErr.json.error, /max position rule/i);

  const buy = await req('/api/trades', {
    method: 'POST',
    body: JSON.stringify({ side: 'BUY', symbol: 'VFV.TO', shares: 10, note: 'Core index position' })
  });
  assert.equal(buy.status, 201);
  assert.equal(buy.json.fee, 0);
  assert.equal(buy.json.state.portfolio.holdings.length, 1);

  // 3b. US ticker FX conversion fee check (1.5% each way on CAD account)
  const usBuy = await req('/api/trades', {
    method: 'POST',
    body: JSON.stringify({ side: 'BUY', symbol: 'NVDA', shares: 1, note: 'FX fee test' })
  });
  assert.equal(usBuy.status, 201);
  assert.ok(usBuy.json.fee > 0, 'Expected US FX fee on NVDA buy');
  const usSell = await req('/api/trades', {
    method: 'POST',
    body: JSON.stringify({ side: 'SELL', symbol: 'NVDA', shares: 1, note: 'FX round-trip test' })
  });
  assert.equal(usSell.status, 201);
  assert.ok(usSell.json.fee > 0, 'Expected US FX fee on NVDA sell');
  assert.ok(usSell.json.realizedPL < 0, 'Immediate round-trip US trade should lose ~3% to FX fees');
  assert.ok(usSell.json.state.totalFeesPaid > 0);

  // 4. Advance simulated day & verify equity snapshot created
  const adv = await req('/api/market/advance', { method: 'POST', body: JSON.stringify({ steps: 2 }) });
  assert.equal(adv.status, 200);
  assert.equal(adv.json.state.day, 3);
  assert.ok(adv.json.state.equityCurve.length >= 3);

  // 5. Partial sell realized P&L math
  const sell = await req('/api/trades', {
    method: 'POST',
    body: JSON.stringify({ side: 'SELL', symbol: 'VFV.TO', shares: 4, note: 'Trim profits' })
  });
  assert.equal(sell.status, 201);
  assert.equal(typeof sell.json.realizedPL, 'number');

  // 6. Parent login with wrong PIN fails, default PIN succeeds
  const badLogin = await req('/api/parent/login', { method: 'POST', body: JSON.stringify({ pin: '9999' }) });
  assert.equal(badLogin.status, 401);

  const login = await req('/api/parent/login', { method: 'POST', body: JSON.stringify({ pin: '1234' }) });
  assert.equal(login.status, 200);
  const token = login.json.token;
  assert.ok(token);

  // 7. Trigger demo milestone report & verify automatic calculation (35% of $300 = $105)
  const demo = await req('/api/parent/reports/demo', {
    method: 'POST',
    headers: { 'x-parent-token': token }
  });
  assert.equal(demo.status, 201);
  assert.ok(demo.json.triggeredReports.length >= 1);
  const rpt = demo.json.triggeredReports[0];
  assert.equal(rpt.cashPayout, 105);

  // 8. Approve report as Paid
  const pay = await req(`/api/parent/reports/${rpt.id}/status`, {
    method: 'POST',
    headers: { 'x-parent-token': token },
    body: JSON.stringify({ status: 'Paid' })
  });
  assert.equal(pay.status, 200);
  assert.equal(pay.json.report.status, 'Paid');

  // 9. Verify dashboard summary + CSV export
  const dash = await req('/api/parent/dashboard', { headers: { 'x-parent-token': token } });
  assert.equal(dash.status, 200);
  assert.equal(dash.json.summary.totalPaidCash, 105);

  const csv = await req('/api/parent/export.csv', { headers: { 'x-parent-token': token } });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /PAYOUT_REPORT/);
  assert.match(csv.text, /VFV\.TO/);

  // 10. Reset account cleans up trades & reports while keeping settings
  const reset = await req('/api/parent/reset', {
    method: 'POST',
    headers: { 'x-parent-token': token },
    body: JSON.stringify({ startingCash: 10000 })
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.json.state.cash, 10000);
  assert.equal(reset.json.state.trades.length, 0);

  console.log('ALL SMOKE TESTS PASSED (10/10)');
} finally {
  stopTimer();
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(tmpDb, { force: true });
  fs.rmSync(tmpDb + '-wal', { force: true });
  fs.rmSync(tmpDb + '-shm', { force: true });
}
