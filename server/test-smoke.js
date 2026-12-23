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
  // 1. Health check is public; app state is blocked behind login
  const h = await req('/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.json.ok, true);

  const unauthState = await req('/api/state');
  assert.equal(unauthState.status, 401);

  const badAuth = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'alex', password: 'wrong' })
  });
  assert.equal(badAuth.status, 401);

  // 2. Teen signs in & gets state
  const teenLogin = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'alex', password: 'tradeup2026' })
  });
  assert.equal(teenLogin.status, 200);
  assert.equal(teenLogin.json.user.role, 'teen');
  const teenHeaders = { 'x-auth-token': teenLogin.json.token };

  const st = await req('/api/state', { headers: teenHeaders });
  assert.equal(st.status, 200);
  assert.equal(st.json.cash, 10000);
  assert.ok(st.json.instruments.length >= 10);
  assert.equal(st.json.pendingReportCount, 0);

  // 3. Teen is blocked from Mom's Portal without PIN/Mom account
  const blocked = await req('/api/parent/dashboard', { headers: teenHeaders });
  assert.equal(blocked.status, 401);

  // 4. Progress syncs across devices (Learn topic + Onboarding dismissal)
  const learnRes = await req('/api/progress/learn', {
    method: 'POST',
    headers: teenHeaders,
    body: JSON.stringify({ topicId: 'etf' })
  });
  assert.equal(learnRes.status, 200);
  assert.ok(learnRes.json.studiedTopics.includes('etf'));

  const onbRes = await req('/api/progress/onboarding', {
    method: 'POST',
    headers: teenHeaders,
    body: JSON.stringify({ done: true })
  });
  assert.equal(onbRes.status, 200);
  assert.equal(onbRes.json.onboardingDone, true);

  // 5. Buy trade + position cap + $0 TSX fee check
  const capErr = await req('/api/trades', {
    method: 'POST',
    headers: teenHeaders,
    body: JSON.stringify({ side: 'BUY', symbol: 'NVDA', shares: 40, note: 'Too large test' })
  });
  assert.equal(capErr.status, 400);
  assert.match(capErr.json.error, /max position rule/i);

  const buy = await req('/api/trades', {
    method: 'POST',
    headers: teenHeaders,
    body: JSON.stringify({ side: 'BUY', symbol: 'VFV.TO', shares: 10, note: 'Core index position' })
  });
  assert.equal(buy.status, 201);
  assert.equal(buy.json.fee, 0);
  assert.equal(buy.json.state.portfolio.holdings.length, 1);

  // 6. US ticker FX fee round-trip check (1.5% each way on CAD account)
  const usBuy = await req('/api/trades', {
    method: 'POST',
    headers: teenHeaders,
    body: JSON.stringify({ side: 'BUY', symbol: 'NVDA', shares: 1, note: 'FX fee test' })
  });
  assert.equal(usBuy.status, 201);
  assert.ok(usBuy.json.fee > 0);
  const usSell = await req('/api/trades', {
    method: 'POST',
    headers: teenHeaders,
    body: JSON.stringify({ side: 'SELL', symbol: 'NVDA', shares: 1, note: 'FX round-trip test' })
  });
  assert.equal(usSell.status, 201);
  assert.ok(usSell.json.realizedPL < 0);

  // 7. Advance simulated day & verify equity snapshot created
  const adv = await req('/api/market/advance', {
    method: 'POST',
    headers: teenHeaders,
    body: JSON.stringify({ steps: 2 })
  });
  assert.equal(adv.status, 200);
  assert.equal(adv.json.state.day, 3);
  assert.ok(adv.json.state.equityCurve.length >= 3);

  // 8. Mom signs in from another device -> sees Alex's synced progress & accesses Mom's Portal directly!
  const momLogin = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'mom', password: 'mom2026' })
  });
  assert.equal(momLogin.status, 200);
  assert.equal(momLogin.json.user.role, 'parent');
  const momHeaders = { 'x-auth-token': momLogin.json.token };

  const momState = await req('/api/state', { headers: momHeaders });
  assert.equal(momState.status, 200);
  assert.ok(momState.json.studiedTopics.includes('etf'));
  assert.equal(momState.json.onboardingDone, true);
  assert.equal(momState.json.parentAuthed, true);

  // 9. Demo milestone ticket -> 35% of $300 = $105
  const demo = await req('/api/parent/reports/demo', { method: 'POST', headers: momHeaders });
  assert.equal(demo.status, 201);
  const rpt = demo.json.triggeredReports[0];
  assert.equal(rpt.cashPayout, 105);

  const pay = await req(`/api/parent/reports/${rpt.id}/status`, {
    method: 'POST',
    headers: momHeaders,
    body: JSON.stringify({ status: 'Paid' })
  });
  assert.equal(pay.status, 200);
  assert.equal(pay.json.report.status, 'Paid');

  // 10. Mom resets teen password -> old teen session is revoked!
  const pwReset = await req('/api/parent/users/password', {
    method: 'POST',
    headers: momHeaders,
    body: JSON.stringify({ role: 'teen', newPassword: 'newpassword99' })
  });
  assert.equal(pwReset.status, 200);
  const kickedTeen = await req('/api/state', { headers: teenHeaders });
  assert.equal(kickedTeen.status, 401);

  // 11. CSV export & reset account
  const csv = await req('/api/parent/export.csv', { headers: momHeaders });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /PAYOUT_REPORT/);
  assert.match(csv.text, /VFV\.TO/);

  const reset = await req('/api/parent/reset', {
    method: 'POST',
    headers: momHeaders,
    body: JSON.stringify({ startingCash: 10000 })
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.json.state.cash, 10000);
  assert.equal(reset.json.state.trades.length, 0);

  console.log('ALL SMOKE TESTS PASSED (11/11)');
} finally {
  stopTimer();
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(tmpDb, { force: true });
  fs.rmSync(tmpDb + '-wal', { force: true });
  fs.rmSync(tmpDb + '-shm', { force: true });
}
