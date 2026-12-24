import { LEARN_TOPICS, LEARN_LIST, LEARN_CATEGORIES } from './learn-data.js';

const THEME_KEY = 'tradeup_theme';
const STUDIED_KEY = 'tradeup_studied_topics_v1';
const ONBOARDING_KEY = 'tradeup_onboarding_done_v1';
const CHART_COLORS = ['#0d9468', '#0284c7', '#f59e0b', '#0891b2', '#e11d48', '#64748b'];

const TICKER_COLORS = {
  'VFV.TO': '#0284c7',
  'XIU.TO': '#0f766e',
  'SHOP.TO': '#65a30d',
  'RY.TO': '#1d4ed8',
  'TD.TO': '#15803d',
  AAPL: '#334155',
  MSFT: '#0369a1',
  NVDA: '#16a34a',
  AMZN: '#d97706',
  GOOGL: '#2563eb',
  TSLA: '#dc2626',
  SPY: '#4338ca',
  QQQ: '#0e7490'
};

const LEVELS = [
  { level: 1, title: 'Rookie Scout', min: 0 },
  { level: 2, title: 'Chart Reader', min: 60 },
  { level: 3, title: 'Swing Apprentice', min: 160 },
  { level: 4, title: 'Risk Tactician', min: 320 },
  { level: 5, title: 'Market Maker', min: 550 },
  { level: 6, title: 'Alpha Strategist', min: 900 },
  { level: 7, title: 'Trading Legend', min: 1400 }
];

const REGIME_LABELS = {
  normal: '☀️ Calm Day',
  bullish: '🚀 Bullish Rally',
  volatile: '⚡ Wild Week',
  pullback: '🌧️ Pullback'
};

const studiedTopics = new Set();
function saveStudied(topicId) {
  if (topicId) {
    api('/api/progress/learn', { method: 'POST', body: JSON.stringify({ topicId }) }).catch(() => {});
  }
}

let state = null;
let parentData = null;
let prevLevel = null;

const ui = {
  tab: 'trade',
  selectedSymbol: 'VFV.TO',
  marketFilter: 'ALL',
  searchQuery: '',
  chartRange: 30,
  orderSide: 'BUY',
  orderShares: '',
  orderNote: '',
  historyFilter: 'ALL',
  historySearch: '',
  learnCategory: 'All',
  learnSearch: '',
  pinError: '',
  loginError: '',
  authChecked: false,
  authenticated: false,
  teenNameHint: 'Alex',
  theme: localStorage.getItem(THEME_KEY) || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
};

document.documentElement.setAttribute('data-theme', ui.theme);

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function currencySymbol() {
  return state?.settings?.currency === 'USD' ? 'US$' : '$';
}

function fmtMoney(val, showSign = false) {
  const n = Number(val || 0);
  const abs = Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sym = currencySymbol();
  if (n < 0) return `-${sym}${abs}`;
  if (showSign && n > 0) return `+${sym}${abs}`;
  return `${sym}${abs}`;
}

function fmtPct(val, showSign = true) {
  const n = Number(val || 0);
  const s = Math.abs(n).toFixed(2) + '%';
  if (n < 0) return `-${s}`;
  if (showSign && n > 0) return `+${s}`;
  return s;
}

function tipBtn(topicId, label = '') {
  const topic = LEARN_TOPICS[topicId];
  if (!topic) return '';
  return `<button type="button" class="tip-btn" data-learn-id="${esc(topicId)}" title="Learn: ${esc(topic.title)}" aria-label="Explain ${esc(label || topic.title)}">?</button>`;
}

function tickerShort(symbol) {
  return symbol.replace('.TO', '').slice(0, 3);
}

function tickerAvatar(symbol, large = false) {
  const bg = TICKER_COLORS[symbol] || '#0284c7';
  return `<span class="ticker-avatar ${large ? 'ticker-avatar-lg' : ''}" style="background:${bg}">${esc(tickerShort(symbol))}</span>`;
}

function launchConfetti(intensity = 1) {
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const colors = ['#10b981', '#0ea5e9', '#f59e0b', '#fb7185', '#fde047', '#38bdf8'];
  const count = Math.round(70 * intensity);
  const pieces = Array.from({ length: count }, () => ({
    x: window.innerWidth * (0.3 + Math.random() * 0.4),
    y: window.innerHeight * 0.28,
    vx: (Math.random() - 0.5) * 14,
    vy: -6 - Math.random() * 9,
    size: 5 + Math.random() * 6,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.28,
    color: colors[Math.floor(Math.random() * colors.length)],
    life: 0,
    maxLife: 70 + Math.random() * 45
  }));

  let raf;
  function tick() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    let alive = false;
    for (const p of pieces) {
      p.life += 1;
      if (p.life > p.maxLife) continue;
      alive = true;
      p.vy += 0.28;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
      ctx.restore();
    }
    if (alive) raf = requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
  cancelAnimationFrame(raf);
  tick();
}

function getGameStats() {
  const trades = state.trades || [];
  const sells = trades.filter((t) => t.side === 'SELL' && typeof t.realizedPL === 'number');
  const wins = sells.filter((t) => t.realizedPL > 0);
  const noted = trades.filter((t) => t.note && t.note.trim()).length;
  const milestonesHit = state.pendingReportCount + (state.lastReportedProfit >= state.milestoneThreshold ? Math.floor(state.lastReportedProfit / state.milestoneThreshold) : 0);

  let winStreak = 0;
  for (const s of sells) {
    if (s.realizedPL > 0) winStreak += 1;
    else break;
  }

  const xp = trades.length * 15
    + noted * 10
    + wins.length * 30
    + Math.max(0, state.day - 1) * 5
    + studiedTopics.size * 10
    + milestonesHit * 100;

  let current = LEVELS[0];
  let next = LEVELS[1];
  for (let i = 0; i < LEVELS.length; i++) {
    if (xp >= LEVELS[i].min) {
      current = LEVELS[i];
      next = LEVELS[i + 1] || null;
    }
  }
  const xpPct = next ? Math.min(100, Math.round(((xp - current.min) / (next.min - current.min)) * 100)) : 100;

  const badges = [
    { icon: '🎯', title: 'First Move', desc: 'Place your first trade', unlocked: trades.length >= 1 },
    { icon: '📚', title: 'Curious Mind', desc: 'Learn 3 financial topics', unlocked: studiedTopics.size >= 3 },
    { icon: '📝', title: 'Note Taker', desc: 'Journal 3 trade theses', unlocked: noted >= 3 },
    { icon: '🧺', title: 'Diversified', desc: 'Hold 3+ tickers at once', unlocked: state.portfolio.holdings.length >= 3 },
    { icon: '💚', title: 'Green Close', desc: 'Book a winning sell', unlocked: wins.length >= 1 },
    { icon: '🏆', title: 'Cash Ticket', desc: 'Hit a payout milestone', unlocked: milestonesHit >= 1 || state.pendingReportCount >= 1 }
  ];

  const remainingToReward = Math.max(0, state.milestoneThreshold - state.progressProfit);
  const nextReward = state.milestoneThreshold * (state.settings.payoutPercent / 100);
  let coachTip = '💡 Tap any ? badge to learn a term (+10 XP)!';
  if (state.pendingReportCount > 0) {
    coachTip = `🎉 Reward unlocked! ${fmtMoney(state.pendingCashTotal)} ticket awaits Mom's review.`;
  } else if (winStreak >= 2) {
    coachTip = `🔥 ${winStreak}-win streak! Protect gains & stay disciplined.`;
  } else if (remainingToReward <= state.milestoneThreshold * 0.4 && remainingToReward > 0) {
    coachTip = `🏁 Only ${fmtMoney(remainingToReward)} more profit to unlock ${fmtMoney(nextReward)} cash!`;
  } else if (trades.length === 0) {
    coachTip = '🚀 New here? Tap ? Guide or buy your first ETF (+15 XP)!';
  }

  return { xp, current, next, xpPct, winStreak, badges, unlockedCount: badges.filter((b) => b.unlocked).length, coachTip };
}

function toast(msg, kind = 'info') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<span class="toast-dot"></span><span>${esc(msg)}</span>`;
  root.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 180ms'; setTimeout(() => el.remove(), 200); }, 3800);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function getStock(symbol) {
  return state.instruments.find((i) => i.symbol === symbol) || state.instruments[0];
}

function getHolding(symbol) {
  return state.portfolio.holdings.find((h) => h.symbol === symbol) || null;
}

function checkLevelUp() {
  const g = getGameStats();
  if (prevLevel !== null && g.current.level > prevLevel) {
    launchConfetti(1.2);
    toast(`⬆️ Level Up! You're now Lv.${g.current.level} ${g.current.title}!`, 'gold');
  }
  prevLevel = g.current.level;
}

// ---- Educational Popover Modal ----
function openLearnModal(topicId) {
  const t = LEARN_TOPICS[topicId];
  if (!t) return;
  const already = studiedTopics.has(t.id);
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" data-close="1">
      <div class="modal" style="max-width:500px" onclick="event.stopPropagation()">
        <div class="modal-body">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:30px;line-height:1">${t.icon}</span>
              <div>
                <h2 style="margin:0;font-size:19px">${esc(t.title)}</h2>
                <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap">
                  <span class="chip">${esc(t.category)}</span>
                  <span class="chip ${t.riskClass}">${esc(t.risk)}</span>
                  ${already ? '<span class="chip chip-live">✓ Learned</span>' : ''}
                </div>
              </div>
            </div>
            <button type="button" class="btn btn-sm" id="learn-x-btn" aria-label="Close">✕</button>
          </div>
          <p style="margin:0;font-size:14px;line-height:1.55">${esc(t.summary)}</p>
          <div class="learn-example"><strong>Real example:</strong> ${esc(t.example)}</div>
          <div class="learn-tip"><strong>Smart tip:</strong> ${esc(t.tip)}</div>
          <a href="${esc(t.investopedia)}" target="_blank" rel="noopener noreferrer" class="investopedia-link">
            Read deeper on Investopedia ↗
          </a>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" id="open-learn-tab-btn">Browse All Topics</button>
          <button type="button" class="btn ${already ? 'btn-primary' : 'btn-gain'}" id="mark-learned-btn">
            ${already ? 'Got it!' : 'I Learned This! (+10 XP)'}
          </button>
        </div>
      </div>
    </div>
  `;
  const close = () => { root.innerHTML = ''; };
  root.querySelector('[data-close="1"]').addEventListener('click', close);
  document.getElementById('learn-x-btn').addEventListener('click', close);
  document.getElementById('open-learn-tab-btn').addEventListener('click', () => {
    close();
    ui.tab = 'learn';
    render();
  });
  document.getElementById('mark-learned-btn').addEventListener('click', () => {
    if (!studiedTopics.has(t.id)) {
      studiedTopics.add(t.id);
      saveStudied(t.id);
      toast(`📚 Learned "${t.title}" (+10 XP)!`, 'success');
      checkLevelUp();
      render();
    }
    close();
  });
}

// ---- Dismissible First-Time Onboarding Tour ----
function openOnboardingModal(startStep = 0) {
  let step = startStep;
  const ticketAmt = fmtMoney((state.settings.milestoneProfit * state.settings.payoutPercent) / 100);
  const capText = state.settings.monthlyCap > 0 ? `, up to ${fmtMoney(state.settings.monthlyCap)}/mo` : '';
  const steps = [
    {
      emoji: '🎄',
      title: `Merry Christmas, ${state.settings.teenName}!`,
      text: `As your Christmas gift this year, your Mom gave you ${fmtMoney(state.settings.startingCash)} in practice money—zero real risk! Learn how real-world stocks and ETFs work and earn real cash payouts from Mom when you lock in wins.`,
      extra: `
        <div class="chip chip-warn" style="font-size:12px;padding:4px 12px">🎁 A Christmas Gift from Mom</div>
        <div class="onboard-box" style="width:100%;border-color:var(--gold-border);background:var(--gold-soft);text-align:center">
          <div style="font-size:13px;font-weight:800">🎟️ Real Cash Payout Gift from Mom</div>
          <div style="margin-top:4px;font-size:12.5px">Every <strong>${fmtMoney(state.settings.milestoneProfit)}</strong> in Realized Profit unlocks a <strong>${ticketAmt} real cash ticket</strong> (<strong>${state.settings.payoutPercent}%</strong> payout${capText}) reviewed by your Mom!</div>
        </div>
        <div class="onboard-flow">
          <span class="onboard-step-chip">🎄 Merry Christmas!</span>
          <span class="onboard-step-chip">🛡️ Safe Practice Cash</span>
          <span class="onboard-step-chip">📈 US &amp; Canadian Tickers</span>
        </div>`
    },
    {
      emoji: '🧺',
      title: 'Stocks vs. ETFs (The Quick Secret)',
      text: 'Not sure what to buy first? Knowing the difference between a single Stock and an ETF helps you avoid huge surprises.',
      extra: `
        <div class="onboard-compare">
          <div class="onboard-box">
            <strong>🏢 Stock (e.g. AAPL, NVDA)</strong>
            <p class="text-muted" style="margin:5px 0 6px;font-size:12px">One tiny slice of 1 company. Bigger swings up or down.</p>
            <a class="investopedia-link" href="${LEARN_TOPICS.stock.investopedia}" target="_blank" rel="noopener noreferrer">Investopedia: Stock ↗</a>
          </div>
          <div class="onboard-box">
            <strong>🧺 ETF (e.g. VFV.TO, SPY)</strong>
            <p class="text-muted" style="margin:5px 0 6px;font-size:12px">One basket holding 60–500 companies. Smoother ride for beginners!</p>
            <a class="investopedia-link" href="${LEARN_TOPICS.etf.investopedia}" target="_blank" rel="noopener noreferrer">Investopedia: ETF ↗</a>
          </div>
        </div>`
    },
    {
      emoji: '🎟️',
      title: 'How You Earn Real Cash Rewards',
      text: `Every time you lock in ${fmtMoney(state.settings.milestoneProfit)} in Realized Profit (by selling winners), TradeUp sends a Payout Ticket to your Mom for ${state.settings.payoutPercent}% in real cash (${fmtMoney(state.settings.milestoneProfit * state.settings.payoutPercent / 100)}).`,
      extra: `
        <div class="onboard-flow">
          <span class="onboard-step-chip">1. Buy</span>
          <span class="text-muted" style="align-self:center">→</span>
          <span class="onboard-step-chip">2. Advance Day</span>
          <span class="text-muted" style="align-self:center">→</span>
          <span class="onboard-step-chip">3. Sell Winner</span>
          <span class="text-muted" style="align-self:center">→</span>
          <span class="onboard-step-chip" style="border-color:var(--gold-border);background:var(--gold-soft)">4. Cash Ticket!</span>
        </div>`
    },
    {
      emoji: '🎓',
      title: 'Tap ? Anytime You Are Curious',
      text: 'See a little ? button or a Stock/ETF badge? Click it for a plain-English explanation and Investopedia link. Plus, check the 📚 Learn tab to collect +10 XP per topic!',
      extra: `
        <div class="onboard-compare">
          <div class="onboard-box"><strong>🛡️ ${state.settings.maxPositionPct}% Risk Cap</strong><p class="text-muted" style="margin:4px 0 0;font-size:12px">Stops you from putting all eggs in one basket.</p></div>
          <div class="onboard-box"><strong>📝 +10 XP Notes</strong><p class="text-muted" style="margin:4px 0 0;font-size:12px">Write why you buy before clicking—just like pros!</p></div>
        </div>`
    }
  ];

  const root = document.getElementById('modal-root');

  function dismiss(celebrate = false) {
    state.onboardingDone = true;
    api('/api/progress/onboarding', { method: 'POST', body: JSON.stringify({ done: true }) }).catch(() => {});
    root.innerHTML = '';
    if (celebrate) {
      launchConfetti(0.95);
      toast('🚀 You are all set! Tap any ? button if you want an explanation.', 'success');
    }
  }

  function renderStep() {
    const s = steps[step];
    const isLast = step === steps.length - 1;
    root.innerHTML = `
      <div class="modal-backdrop" data-skip="1">
        <div class="modal" style="max-width:560px" onclick="event.stopPropagation()">
          <div class="modal-body" style="padding-bottom:14px">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <div class="dot-row">${steps.map((_, i) => `<span class="step-dot ${i === step ? 'active' : ''}"></span>`).join('')}</div>
              <button type="button" class="btn btn-sm" id="onboard-skip-top">Skip tour ✕</button>
            </div>
            <div class="onboard-hero">
              <div class="onboard-emoji">${s.emoji}</div>
              <h2 class="onboard-title">${esc(s.title)}</h2>
              <p class="onboard-text">${esc(s.text)}</p>
              ${s.extra}
            </div>
          </div>
          <div class="modal-foot" style="justify-content:space-between;align-items:center">
            <button type="button" class="btn" id="onboard-prev" ${step === 0 ? 'disabled' : ''}>← Back</button>
            <div style="display:flex;gap:8px;align-items:center">
              ${!isLast ? '<button type="button" class="btn" id="onboard-skip-btn">Don\'t show again</button>' : ''}
              <button type="button" class="btn ${isLast ? 'btn-gain' : 'btn-primary'}" id="onboard-next">${isLast ? 'Start Trading! 🚀' : 'Next →'}</button>
            </div>
          </div>
        </div>
      </div>
    `;
    root.querySelector('[data-skip="1"]').addEventListener('click', () => dismiss(false));
    document.getElementById('onboard-skip-top').addEventListener('click', () => dismiss(false));
    document.getElementById('onboard-skip-btn')?.addEventListener('click', () => dismiss(false));
    document.getElementById('onboard-prev').addEventListener('click', () => { if (step > 0) { step -= 1; renderStep(); } });
    document.getElementById('onboard-next').addEventListener('click', () => {
      if (isLast) dismiss(true);
      else { step += 1; renderStep(); }
    });
  }

  renderStep();
}

async function loadState() {
  const me = await api('/api/auth/me');
  ui.authChecked = true;
  ui.authenticated = Boolean(me.authenticated);
  ui.teenNameHint = me.teenName || 'Alex';
  if (!ui.authenticated) {
    state = null;
    parentData = null;
    renderLoginScreen();
    return;
  }
  state = await api('/api/state');
  studiedTopics.clear();
  for (const id of (state.studiedTopics || [])) studiedTopics.add(id);
  if (!state.instruments.some((i) => i.symbol === ui.selectedSymbol)) {
    ui.selectedSymbol = state.instruments[0].symbol;
  }
  prevLevel = getGameStats().current.level;
  if (state.parentAuthed) {
    await loadParentDashboard().catch(() => { parentData = null; });
  }
  render();
  if (!state.onboardingDone) {
    openOnboardingModal(0);
  }
}

function renderLoginScreen() {
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="login-shell pop-in">
      <div class="card login-card">
        <div class="login-brand">
          <div class="login-logo" aria-hidden="true">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>
          </div>
          <div>
            <h1 style="margin:0;font-size:24px;font-weight:800;letter-spacing:-0.025em">TradeUp</h1>
            <p class="text-muted" style="margin:4px 0 0;font-size:13px">🎄 ${esc(ui.teenNameHint)}'s Paper Trading &amp; Reward App</p>
          </div>
        </div>
        <form id="app-login-form" class="login-form">
          <div class="field">
            <label for="login-username">Username</label>
            <input id="login-username" name="username" class="input" type="text" autocomplete="username" placeholder="alex or mom" required autofocus />
          </div>
          <div class="field">
            <label for="login-password">Password</label>
            <input id="login-password" name="password" class="input" type="password" autocomplete="current-password" placeholder="Enter password" required />
          </div>
          ${ui.loginError ? `<div class="text-loss" style="font-size:12.5px;font-weight:600;text-align:center">${esc(ui.loginError)}</div>` : ''}
          <button type="submit" class="btn btn-primary" style="width:100%;padding:11px;font-size:13.5px;margin-top:4px">Sign In →</button>
        </form>
        <div class="login-hint">
          Works across phone, tablet &amp; laptop — every trade, badge &amp; reward stays synced automatically.<br />
          <span style="display:inline-block;margin-top:4px">Tip: On iPhone/Android, tap <strong>Share → Add to Home Screen</strong> to install like a real app!</span>
        </div>
      </div>
    </div>
  `;
  document.getElementById('app-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: String(fd.get('username') || '').trim(), password: String(fd.get('password') || '') })
      });
      ui.loginError = '';
      toast('Welcome back! Syncing your portfolio…', 'success');
      await loadState();
    } catch (err) {
      ui.loginError = err.message;
      renderLoginScreen();
    }
  });
}

async function loadParentDashboard() {
  try {
    parentData = await api('/api/parent/dashboard');
  } catch (err) {
    if (err.status === 401) {
      state.parentAuthed = false;
      parentData = null;
    } else throw err;
  }
}

function sparklineSvg(history, isUp) {
  const pts = history.slice(-16);
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const w = 50, h = 22;
  const d = pts.map((v, i) => `${((i / Math.max(1, pts.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`).join(' ');
  const stroke = isUp ? 'var(--accent)' : 'var(--danger)';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${d}" /></svg>`;
}

function priceChartSvg(stock, holding) {
  const slice = stock.history.slice(-ui.chartRange);
  const w = 680, h = 178, padL = 54, padR = 14, padT = 16, padB = 24;
  const minV = Math.min(...slice, holding ? holding.avgCost : Infinity);
  const maxV = Math.max(...slice, holding ? holding.avgCost : -Infinity);
  const pad = (maxV - minV) * 0.1 || 1;
  const lo = minV - pad, hi = maxV + pad;
  const xFor = (i) => padL + (i / Math.max(1, slice.length - 1)) * (w - padL - padR);
  const yFor = (v) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
  const line = slice.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(v).toFixed(1)}`).join(' ');
  const area = `${line} L ${xFor(slice.length - 1).toFixed(1)} ${h - padB} L ${xFor(0).toFixed(1)} ${h - padB} Z`;
  const isUp = slice[slice.length - 1] >= slice[0];
  const color = isUp ? 'var(--accent)' : 'var(--danger)';
  const change = slice[slice.length - 1] - slice[0];
  const pct = slice[0] ? (change / slice[0]) * 100 : 0;

  const grid = Array.from({ length: 5 }, (_, i) => {
    const val = lo + ((hi - lo) * i) / 4;
    const y = yFor(val).toFixed(1);
    return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3 3" /><text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="var(--text-muted)" font-size="11.5" class="tabular">${val.toFixed(0)}</text>`;
  }).join('');

  const avgLine = holding ? `<line x1="${padL}" y1="${yFor(holding.avgCost).toFixed(1)}" x2="${w - padR}" y2="${yFor(holding.avgCost).toFixed(1)}" stroke="var(--primary)" stroke-width="1.4" stroke-dasharray="5 4" /><text x="${w - padR}" y="${(yFor(holding.avgCost) - 5).toFixed(1)}" text-anchor="end" fill="var(--primary)" font-size="11.5" font-weight="700">Avg ${fmtMoney(holding.avgCost)}</text>` : '';

  return `
    <div class="chart-toolbar">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="font-bold tabular ${isUp ? 'text-gain' : 'text-loss'}">${fmtMoney(change, true)} (${fmtPct(pct)})</span>
        <span class="text-muted">over ${ui.chartRange === 7 ? '1W' : ui.chartRange === 30 ? '1M' : '3M'}</span>
        <span id="chart-readout" class="chip chip-blue mono tabular">Last: ${fmtMoney(slice[slice.length - 1])}</span>
      </div>
      <div class="segmented">
        ${[7, 30, 90].map((r) => `<button data-range="${r}" class="${ui.chartRange === r ? 'active' : ''}">${r === 7 ? '1W' : r === 30 ? '1M' : '3M'}</button>`).join('')}
      </div>
    </div>
    <div style="overflow-x:auto">
      <svg id="price-chart" viewBox="0 0 ${w} ${h}" style="width:100%;min-width:320px;height:auto;display:block;cursor:crosshair" data-lo="${lo}" data-hi="${hi}">
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.24" />
            <stop offset="100%" stop-color="${color}" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${grid}
        <path d="${area}" fill="url(#areaGrad)" />
        <path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        ${avgLine}
        <line id="hover-line" x1="${xFor(slice.length - 1).toFixed(1)}" y1="${padT}" x2="${xFor(slice.length - 1).toFixed(1)}" y2="${h - padB}" stroke="var(--text-muted)" stroke-width="1" stroke-dasharray="3 3" opacity="0.45" />
        <circle id="hover-dot" cx="${xFor(slice.length - 1).toFixed(1)}" cy="${yFor(slice[slice.length - 1]).toFixed(1)}" r="5" fill="${color}" stroke="var(--surface)" stroke-width="2.2" />
        <text x="${padL}" y="${h - 6}" fill="var(--text-muted)" font-size="11.5">Older</text>
        <text x="${w - padR}" y="${h - 6}" text-anchor="end" fill="var(--text-muted)" font-size="11.5">Day ${state.day}</text>
      </svg>
    </div>
  `;
}

function equityCurveSvg() {
  const pts = state.equityCurve.slice(-60);
  if (pts.length < 2) return `<div class="empty-state">Advance a couple trading days to plot your equity curve! 📈</div>`;
  const w = 640, h = 190, padL = 62, padR = 14, padT = 16, padB = 26;
  const base = state.settings.startingCash;
  const vals = pts.map((p) => p.equity);
  const lo = Math.min(...vals, base) * 0.992;
  const hi = Math.max(...vals, base) * 1.008;
  const xFor = (i) => padL + (i / (pts.length - 1)) * (w - padL - padR);
  const yFor = (v) => padT + (1 - (v - lo) / (hi - lo || 1)) * (h - padT - padB);
  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.equity).toFixed(1)}`).join(' ');
  const color = vals[vals.length - 1] >= base ? 'var(--accent)' : 'var(--danger)';
  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;min-width:300px;height:auto;display:block">
      <line x1="${padL}" y1="${yFor(base).toFixed(1)}" x2="${w - padR}" y2="${yFor(base).toFixed(1)}" stroke="var(--text-muted)" stroke-dasharray="4 4" opacity="0.6" />
      <text x="${padL - 8}" y="${(yFor(base) + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="11.5" class="tabular">${Math.round(base).toLocaleString()}</text>
      <text x="${padL - 8}" y="${padT + 8}" text-anchor="end" fill="var(--text-muted)" font-size="11.5" class="tabular">${Math.round(hi).toLocaleString()}</text>
      <text x="${padL - 8}" y="${h - padB}" text-anchor="end" fill="var(--text-muted)" font-size="11.5" class="tabular">${Math.round(lo).toLocaleString()}</text>
      <path d="${path}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      <text x="${padL}" y="${h - 6}" fill="var(--text-muted)" font-size="11.5">Day ${pts[0].day}</text>
      <text x="${w - padR}" y="${h - 6}" text-anchor="end" fill="var(--text-muted)" font-size="11.5">Day ${pts[pts.length - 1].day}</text>
    </svg>
  `;
}

function buildSummaryText(r) {
  return [
    `TradeUp Payout Report — ${r.id}`,
    `Teen: ${r.teenName}`,
    `Date: ${r.date} (Day ${r.day})`,
    `Milestone Window: ${fmtMoney(r.startProfit)} -> ${fmtMoney(r.endProfit)}`,
    `Profit Earned: ${fmtMoney(r.profitEarned)}`,
    `Payout Rate: ${r.payoutPercent}%`,
    `Cash Reward Owed: ${fmtMoney(r.cashPayout)} ${state.settings.currency}`,
    r.capNote ? `Note: ${r.capNote}` : null,
    `Status: ${r.status}`,
    '',
    'Recent Closed Trades:',
    ...(r.trades.length ? r.trades.map((t) => `- ${t.symbol}: ${t.shares} sh | ${fmtMoney(t.realizedPL, true)} (Day ${t.day})`) : ['- None recorded'])
  ].filter((x) => x !== null).join('\n');
}

function openReceiptModal(report) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" data-close="1">
      <div class="modal" onclick="event.stopPropagation()">
        <div id="receipt-printable" class="modal-body">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;border-bottom:1px solid var(--border-subtle);padding-bottom:14px">
            <div>
              <div class="text-muted" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em">🎟️ TradeUp Payout Certificate</div>
              <h2 style="margin:4px 0 2px;font-size:21px">${esc(report.id)}</h2>
              <div class="text-muted" style="font-size:12px">Issued ${esc(report.date)} · Day ${report.day}</div>
            </div>
            <div class="text-right">
              <span class="chip ${report.status === 'Paid' ? 'chip-live' : 'chip-warn'}">${esc(report.status)}</span>
              <div class="tabular font-extrabold text-gain" style="font-size:28px;margin-top:6px">${fmtMoney(report.cashPayout)}</div>
              <div class="text-muted" style="font-size:12px">${esc(state.settings.currency)} cash reward</div>
            </div>
          </div>
          <div class="form-2col">
            <div class="stat-box"><span>Trader (Teen)</span><strong>${esc(report.teenName)}</strong></div>
            <div class="stat-box"><span>Reviewed by</span><strong>${esc(state.settings.parentName)}</strong><span style="margin-top:2px">${esc(state.settings.parentEmail)}</span></div>
          </div>
          <div style="border:1.5px solid var(--gold-border);background:var(--gold-soft);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px;font-size:13px">
            <div class="kv"><span class="text-muted">Milestone profit window</span><span class="tabular font-semibold">${fmtMoney(report.startProfit)} → ${fmtMoney(report.endProfit)}</span></div>
            <div class="kv"><span class="text-muted">Realized profit earned</span><span class="tabular font-semibold">${fmtMoney(report.profitEarned)}</span></div>
            <div class="kv"><span class="text-muted">Payout rate</span><span class="tabular">${report.payoutPercent}%</span></div>
            <div class="kv" style="border-top:1px solid var(--gold-border);padding-top:8px;font-weight:800"><span>Real cash payout</span><span class="tabular text-gain">${fmtMoney(report.cashPayout)}</span></div>
            ${report.capNote ? `<div class="text-warn" style="font-size:12px">${esc(report.capNote)}</div>` : ''}
          </div>
          ${report.trades.length ? `
            <div>
              <div class="text-muted" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px">Contributing Recent Closed Trades</div>
              <div style="border:1px solid var(--border-subtle);border-radius:10px;overflow:hidden">
                ${report.trades.map((t) => `<div class="kv" style="padding:8px 12px;border-bottom:1px solid var(--border-subtle);font-size:12px"><span><strong>${esc(t.symbol)}</strong> · ${t.shares} sh · Day ${t.day}</span><span class="tabular font-bold ${t.realizedPL >= 0 ? 'text-gain' : 'text-loss'}">${fmtMoney(t.realizedPL, true)}</span></div>`).join('')}
              </div>
            </div>
          ` : ''}
          <div class="sig-grid">
            <div class="sig-line">Mom's Signature &amp; Date</div>
            <div class="sig-line">Trader Acknowledgement</div>
          </div>
        </div>
        <div class="modal-foot no-print">
          <button class="btn" id="copy-rpt-btn">Copy Summary</button>
          <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
          <button class="btn" id="close-modal-btn">Close</button>
        </div>
      </div>
    </div>
  `;
  root.querySelector('[data-close="1"]').addEventListener('click', () => { root.innerHTML = ''; });
  document.getElementById('close-modal-btn').addEventListener('click', () => { root.innerHTML = ''; });
  document.getElementById('copy-rpt-btn').addEventListener('click', () => {
    navigator.clipboard?.writeText(buildSummaryText(report)).then(
      () => toast('Summary copied to clipboard!', 'success'),
      () => toast('Copy unavailable in this browser context.', 'warning')
    );
  });
}

function renderHeader(g) {
  const s = state.settings;
  const tabs = [
    { id: 'trade', label: '📈 Trade Floor' },
    { id: 'portfolio', label: `🏆 Portfolio (${state.portfolio.holdings.length})` },
    { id: 'learn', label: `📚 Learn (${studiedTopics.size}/${LEARN_LIST.length})` },
    { id: 'history', label: `🧾 History (${state.trades.length})` },
    { id: 'parent', label: "🔒 Mom's Portal", badge: state.pendingReportCount }
  ];
  return `
    <header class="card topbar">
      <div class="topbar-row">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>
          </div>
          <div>
            <h1>TradeUp <span class="chip chip-blue">👋 ${esc(s.teenName)}</span></h1>
            <p>Day ${state.day} (${esc(state.currentDate)}) · Signed in as <strong>${esc(state.user?.username || 'user')}</strong></p>
          </div>
        </div>
        <button id="signout-btn" class="btn btn-sm" style="margin-left:auto;white-space:nowrap" title="Sign out of ${esc(state.user?.username || 'account')}">🚪 Sign Out (${esc(state.user?.username || 'account')})</button>
      </div>
      <div class="controls">
        <div class="mode-toggle" role="group" aria-label="Market data mode">
          <button type="button" data-market-mode="live_fallback" class="${s.quoteMode !== 'simulated' ? 'active-live' : ''}">📡 Real Market</button>
          <button type="button" data-market-mode="simulated" class="${s.quoteMode === 'simulated' ? 'active-sim' : ''}">🎮 Sim Market</button>
        </div>
        ${s.quoteMode === 'simulated' ? `
          <span class="chip chip-warn">Practice Prices</span>
          <select id="regime-select" class="select select-inline" aria-label="Market mood">
            <option value="normal" ${s.marketRegime === 'normal' ? 'selected' : ''}>☀️ Calm Day</option>
            <option value="bullish" ${s.marketRegime === 'bullish' ? 'selected' : ''}>🚀 Bullish Rally</option>
            <option value="volatile" ${s.marketRegime === 'volatile' ? 'selected' : ''}>⚡ Wild Week</option>
            <option value="pullback" ${s.marketRegime === 'pullback' ? 'selected' : ''}>🌧️ Pullback</option>
          </select>
          <button id="next-day-btn" class="btn btn-primary">Next Day →</button>
        ` : `
          <button id="sync-quotes-btn" class="btn">↻ Refresh Quotes</button>
        `}
        <button id="guide-btn" class="btn" title="Open beginner tour">🎓 Guide</button>
        <button id="theme-toggle-btn" class="btn" title="Toggle theme">${ui.theme === 'dark' ? '☀️' : '🌙'}</button>
      </div>

      <div class="xp-strip">
        <div class="xp-left">
          <span class="level-pill">⭐ Lv.${g.current.level} · ${esc(g.current.title)}</span>
          <div class="xp-bar-wrap">
            <div class="xp-track"><div class="xp-fill" style="width:${g.xpPct}%"></div></div>
            <span class="xp-caption tabular">${g.xp} XP ${g.next ? `· ${g.next.min - g.xp} XP to Lv.${g.next.level}` : '· Max Level!'}</span>
          </div>
          ${g.winStreak >= 1 ? `<span class="streak-pill">🔥 ${g.winStreak} win${g.winStreak > 1 ? 's' : ''}</span>` : ''}
          <span class="chip">🏅 ${g.unlockedCount}/${g.badges.length}</span>
        </div>
        <div class="coach-tip">${esc(g.coachTip)}</div>
      </div>

      <nav class="nav-tabs" aria-label="Primary navigation">
        ${tabs.map((t) => `
          <button data-tab="${t.id}" class="tab-btn ${ui.tab === t.id ? 'active' : ''}">
            <span>${esc(t.label)}</span>
            ${t.badge ? `<span class="badge-count tabular">${t.badge}</span>` : ''}
          </button>
        `).join('')}
      </nav>
    </header>
  `;
}

function renderSummaryStrip() {
  const totalReturn = state.portfolio.equity - state.settings.startingCash;
  const totalReturnPct = state.settings.startingCash > 0 ? (totalReturn / state.settings.startingCash) * 100 : 0;
  const dayPL = state.portfolio.equity - state.dayStartEquity;
  const nextReward = state.milestoneThreshold * (state.settings.payoutPercent / 100);
  const dailyLossHit = state.settings.dailyLossLimit > 0 && dayPL <= -state.settings.dailyLossLimit;

  return `
    ${state.pendingReportCount > 0 ? `
      <div class="banner pop-in">
        <div><strong>🎉 Cash Reward Unlocked!</strong> ${state.pendingReportCount} ticket${state.pendingReportCount > 1 ? 's' : ''} worth <strong class="tabular">${fmtMoney(state.pendingCashTotal)}</strong> waiting in Mom's Portal.</div>
        <div class="actions-row">
          <button id="celebrate-btn" class="btn btn-sm">🎊 Celebrate</button>
          <button data-tab="parent" class="btn btn-gold btn-sm">Review Payouts</button>
        </div>
      </div>
    ` : ''}
    ${dailyLossHit ? `
      <div class="banner banner-warn">
        <div><strong class="text-warn">🛡️ Risk Shield:</strong> Today's paper P&amp;L is <strong class="tabular">${fmtMoney(dayPL)}</strong> (past your ${fmtMoney(state.settings.dailyLossLimit)} caution line). Take a breather and review your thesis!</div>
      </div>
    ` : ''}
    <section class="kpi-grid">
      <div class="card card-hover kpi-card">
        <div class="kpi-label"><span>💼 Total Equity (${esc(state.settings.currency)})</span>${tipBtn('equity', 'Total Equity')}</div>
        <div class="kpi-value tabular">${fmtMoney(state.portfolio.equity)}</div>
        <div class="kpi-sub tabular ${totalReturn >= 0 ? 'text-gain' : 'text-loss'}">${fmtMoney(totalReturn, true)} (${fmtPct(totalReturnPct)})</div>
      </div>
      <div class="card card-hover kpi-card">
        <div class="kpi-label"><span>💵 Buying Power</span>${tipBtn('buyingpower', 'Buying Power')}</div>
        <div class="kpi-value tabular">${fmtMoney(state.cash)}</div>
        <div class="kpi-sub tabular">Invested: ${fmtMoney(state.portfolio.invested)}</div>
      </div>
      <div class="card card-hover kpi-card">
        <div class="kpi-label"><span>✨ Realized Profit</span>${tipBtn('realized', 'Realized Profit')}</div>
        <div class="kpi-value tabular ${state.realizedProfit >= 0 ? 'text-gain' : 'text-loss'}">${fmtMoney(state.realizedProfit, true)}</div>
        <div class="kpi-sub tabular">Day: <span class="${dayPL >= 0 ? 'text-gain' : 'text-loss'}">${fmtMoney(dayPL, true)}</span></div>
      </div>
      <div class="card card-hover kpi-card kpi-reward">
        <div class="kpi-label"><span>🎟️ Next Cash Ticket ${tipBtn('milestone', 'Reward Milestone')}</span><span class="font-extrabold text-gold tabular">${fmtMoney(nextReward)}</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${state.progressPct}%"></div></div>
        <div class="kpi-sub tabular" style="margin-top:6px">${fmtMoney(state.progressProfit)} / ${fmtMoney(state.milestoneThreshold)} · ${state.settings.payoutPercent}% payout</div>
      </div>
    </section>
  `;
}

function renderTradeTab() {
  const filtered = state.instruments.filter((s) => {
    const marketOk = ui.marketFilter === 'ALL' || (ui.marketFilter === 'ETF' ? s.type === 'ETF' : s.market === ui.marketFilter);
    const q = ui.searchQuery.trim().toLowerCase();
    const queryOk = !q || s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q);
    return marketOk && queryOk;
  });
  const stock = getStock(ui.selectedSymbol);
  const typeTopicId = stock.type === 'ETF' ? 'etf' : 'stock';
  const holding = getHolding(stock.symbol);
  const ch = stock.price - stock.prevClose;
  const chPct = stock.prevClose ? (ch / stock.prevClose) * 100 : 0;
  const qty = Number(ui.orderShares) || 0;
  const estTotal = qty * stock.price;
  const nextVal = (holding ? holding.shares * stock.price : 0) + (ui.orderSide === 'BUY' ? estTotal : -estTotal);
  const weight = state.portfolio.equity > 0 ? Math.max(0, (nextVal / state.portfolio.equity) * 100) : 0;

  return `
    <div class="trade-grid">
      <aside class="card" style="overflow:hidden">
        <div class="watchlist-head">
          <input id="watchlist-search" class="input" value="${esc(ui.searchQuery)}" placeholder="🔍 Search US or TSX ticker…" />
          <div class="pill-row">
            ${['ALL', 'TSX', 'US', 'ETF'].map((m) => `<button data-market="${m}" class="pill ${ui.marketFilter === m ? 'active' : ''}">${m === 'ALL' ? 'All' : m}</button>`).join('')}
          </div>
        </div>
        <div class="watchlist-list">
          ${filtered.map((s) => {
            const d = s.price - s.prevClose;
            const p = s.prevClose ? (d / s.prevClose) * 100 : 0;
            const up = d >= 0;
            const h = getHolding(s.symbol);
            return `
              <button data-select-symbol="${esc(s.symbol)}" class="watch-item ${s.symbol === stock.symbol ? 'selected' : ''}">
                <div style="display:flex;align-items:center;gap:9px;min-width:0">
                  ${tickerAvatar(s.symbol)}
                  <div style="min-width:0">
                    <div style="display:flex;align-items:center;gap:5px">
                      <strong style="font-size:12.5px">${esc(s.symbol)}</strong>
                      ${h ? `<span class="chip chip-live tabular" style="padding:1px 6px;font-size:10px">${h.shares}sh</span>` : ''}
                    </div>
                    <div class="watch-name">${esc(s.name)}</div>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                  ${sparklineSvg(s.history, up)}
                  <div class="text-right tabular">
                    <div style="font-size:12.5px;font-weight:700">${fmtMoney(s.price)}</div>
                    <div class="${up ? 'text-gain' : 'text-loss'}" style="font-size:11.5px;font-weight:600">${fmtPct(p)}</div>
                  </div>
                </div>
              </button>
            `;
          }).join('') || `<div class="empty-state">No tickers match.</div>`}
        </div>
      </aside>

      <div class="stack">
        <div class="card card-pad">
          <div class="ticker-head">
            <div style="display:flex;align-items:center;gap:12px">
              ${tickerAvatar(stock.symbol, true)}
              <div>
                <h2 class="ticker-title">
                  ${esc(stock.symbol)}
                  <button type="button" class="chip chip-blue chip-btn" data-learn-id="${typeTopicId}" title="What is a ${esc(stock.type)}?">${esc(stock.market)} · ${esc(stock.type)} ?</button>
                  <span class="chip ${stock.source === 'LIVE' ? 'chip-live' : ''}">${esc(stock.source)}</span>
                </h2>
                <p class="text-muted" style="margin:2px 0 0;font-size:12.5px">${esc(stock.name)} — ${esc(stock.desc)}</p>
              </div>
            </div>
            <div class="text-right tabular">
              <div class="ticker-price">${fmtMoney(stock.price)}</div>
              <div class="font-bold ${ch >= 0 ? 'text-gain' : 'text-loss'}" style="font-size:12.5px">${ch >= 0 ? '▲' : '▼'} ${fmtMoney(ch, true)} (${fmtPct(chPct)})</div>
            </div>
          </div>
          ${priceChartSvg(stock, holding)}
          <div class="stat-strip tabular" style="margin-top:12px">
            <div class="stat-box"><span>Open ${tipBtn('ohlc', 'Daily Prices')}</span><strong>${fmtMoney(stock.open)}</strong></div>
            <div class="stat-box"><span>Day High</span><strong>${fmtMoney(stock.dayHigh)}</strong></div>
            <div class="stat-box"><span>Day Low</span><strong>${fmtMoney(stock.dayLow)}</strong></div>
            <div class="stat-box"><span>Prev Close</span><strong>${fmtMoney(stock.prevClose)}</strong></div>
          </div>
        </div>

        <div class="card card-pad">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap">
            <h3 class="card-title">⚡ Quick Order — ${esc(stock.symbol)}</h3>
            <span class="text-muted tabular" style="font-size:12px;display:inline-flex;align-items:center;gap:6px">
              ${holding ? `You own <strong style="color:var(--text)">${holding.shares} sh</strong> (Avg ${fmtMoney(holding.avgCost)}) ${tipBtn('avgcost', 'Avg Cost')}` : 'Not in your portfolio yet'}
            </span>
          </div>
          <div class="order-grid">
            <div class="stack" style="gap:12px">
              <div class="side-toggle">
                <button data-side="BUY" class="${ui.orderSide === 'BUY' ? 'active-buy' : ''}">BUY</button>
                <button data-side="SELL" class="${ui.orderSide === 'SELL' ? 'active-sell' : ''}">SELL</button>
              </div>
              <div class="field">
                <label for="order-shares">
                  <span>Shares</span>
                  <span class="frac-row">
                    ${[0.25, 0.5, 0.75, 1].map((f) => `<button type="button" data-frac="${f}" class="frac-btn">${f === 1 ? 'Max' : Math.round(f * 100) + '%'}</button>`).join('')}
                  </span>
                </label>
                <input id="order-shares" class="input tabular" type="number" min="0" step="any" value="${esc(ui.orderShares)}" placeholder="0.00" style="font-weight:800;font-size:16px" />
              </div>
              <div class="field">
                <label for="order-note"><span style="display:inline-flex;align-items:center;gap:5px">Trade Note / Thesis ${tipBtn('thesis', 'Trade Thesis')} ${state.settings.requireNote ? '<strong class="text-warn">(Required)</strong>' : '<strong class="text-gain">(+10 bonus XP!)</strong>'}</span></label>
                <input id="order-note" class="input" type="text" value="${esc(ui.orderNote)}" placeholder="Why this trade? e.g. Strong uptrend above support" />
              </div>
            </div>
            <div class="order-summary tabular">
              ${(() => {
                const comm = Math.max(0, Number(state.settings.commissionFee ?? 0));
                const fxPct = (stock.market === 'US' && state.settings.currency === 'CAD') ? Math.max(0, Number(state.settings.usFxFeePct ?? 1.5)) : 0;
                const fxFee = Number((estTotal * (fxPct / 100)).toFixed(2));
                const totalFee = qty > 0 ? Number((comm + fxFee).toFixed(2)) : 0;
                const netBuy = estTotal + totalFee;
                const estSellPL = holding ? (estTotal - totalFee) - (qty * holding.avgCost) : 0;
                return `
                  <div class="stack" style="gap:7px">
                    <div class="kv"><span class="text-muted">Subtotal (${qty || 0} × ${fmtMoney(stock.price)})</span><strong id="order-subtotal">${fmtMoney(estTotal)}</strong></div>
                    <div class="kv"><span class="text-muted" style="display:inline-flex;align-items:center;gap:4px">Commission ${tipBtn('fees', 'Trading Fees')}</span><span id="order-comm" class="${comm > 0 ? 'text-warn font-semibold' : 'text-gain font-semibold'}">${fmtMoney(qty > 0 ? comm : 0)}</span></div>
                    <div class="kv"><span class="text-muted">${fxPct > 0 ? `US FX Fee (${fxPct}%)` : 'FX Fee (CAD ticker)'}</span><span id="order-fx" class="${fxPct > 0 ? 'text-warn font-semibold' : 'text-gain font-semibold'}">${fxPct > 0 ? fmtMoney(fxFee) : '$0.00'}</span></div>
                    <div class="kv" style="border-top:1px solid var(--border-subtle);padding-top:6px"><span class="text-muted">${ui.orderSide === 'BUY' ? 'Total Cost (incl. fee)' : 'Net Proceeds'}</span><strong id="order-total">${fmtMoney(ui.orderSide === 'BUY' ? netBuy : Math.max(0, estTotal - totalFee))}</strong></div>
                    <div class="kv"><span class="text-muted">${ui.orderSide === 'BUY' ? 'Cash Remaining' : 'Est. Realized P&amp;L'}</span><span id="order-after">${ui.orderSide === 'BUY' ? fmtMoney(Math.max(0, state.cash - netBuy)) : holding ? fmtMoney(estSellPL, true) : '$0.00'}</span></div>
                    <div class="kv"><span class="text-muted" style="display:inline-flex;align-items:center;gap:5px">Position Weight ${tipBtn('diversification', 'Position Cap')}</span><span id="order-weight">${weight.toFixed(1)}% / ${state.settings.maxPositionPct}% cap</span></div>
                  </div>
                `;
              })()}
              <button id="submit-order-btn" class="btn ${ui.orderSide === 'BUY' ? 'btn-gain' : 'btn-loss'}" style="width:100%;padding:11px;font-size:13.5px">${ui.orderSide === 'BUY' ? '🚀 Place Buy Order' : '💸 Place Sell Order'}</button>
            </div>
          </div>
          ${(() => {
            const comm = Math.max(0, Number(state.settings.commissionFee ?? 0));
            const fxPct = (stock.market === 'US' && state.settings.currency === 'CAD') ? Math.max(0, Number(state.settings.usFxFeePct ?? 1.5)) : 0;
            const rtPct = (fxPct * 2).toFixed(1);
            if (fxPct > 0) {
              const estFx = estTotal * (fxPct / 100);
              return `<div class="fee-callout" id="order-fee-banner">
                <span><strong>⚠️ US FX Fee (${fxPct}% each way):</strong> Buying this U.S. ticker from a CAD account charges ${qty > 0 ? `<strong>${fmtMoney(estFx)}</strong> now ` : ''}~<strong>${fxPct}%</strong> on Buy <em>and</em> another <strong>${fxPct}%</strong> on Sell (~<strong>${rtPct}% round-trip</strong>)${comm > 0 ? ` plus <strong>${fmtMoney(comm)}</strong> commission` : ''}. Canadian tickers like <strong>VFV.TO</strong> or <strong>XIU.TO</strong> are <strong>$0 FX fee</strong>!</span>
                <button type="button" class="btn btn-sm" data-learn-id="fees">Learn why →</button>
              </div>`;
            }
            if (comm > 0) {
              const pctNote = estTotal > 0 ? ` (${((comm / estTotal) * 100).toFixed(1)}% of this order)` : '';
              return `<div class="fee-callout" id="order-fee-banner">
                <span><strong>⚠️ Commission Fee:</strong> Mom enabled a <strong>${fmtMoney(comm)}</strong> flat fee per trade${pctNote}. Frequent trading eats into profits—think before you click!</span>
                <button type="button" class="btn btn-sm" data-learn-id="fees">Learn why →</button>
              </div>`;
            }
            return `<div class="fee-callout fee-free" id="order-fee-banner">
              <span><strong>✅ $0 Fee Trade:</strong> Canadian-listed tickers traded in CAD have <strong>$0 commission</strong> and <strong>$0 FX fee</strong>—just like Wealthsimple!</span>
              <button type="button" class="btn btn-sm" data-learn-id="fees">Compare fees →</button>
            </div>`;
          })()}
        </div>
      </div>
    </div>
  `;
}

function renderLearnTab() {
  const q = ui.learnSearch.trim().toLowerCase();
  const filtered = LEARN_LIST.filter((t) => {
    const catOk = ui.learnCategory === 'All' || t.category === ui.learnCategory;
    const qOk = !q || t.title.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q) || t.keywords.some((k) => k.toLowerCase().includes(q));
    return catOk && qOk;
  });
  const pct = Math.round((studiedTopics.size / LEARN_LIST.length) * 100);

  return `
    <div class="stack">
      <div class="card card-pad" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px">
        <div style="max-width:560px">
          <h2 class="card-title" style="font-size:17px">📚 Investor Starter Encyclopedia</h2>
          <p class="text-muted" style="margin:3px 0 0;font-size:13px">Ask about any financial product or term in plain English—with links to Investopedia for deeper reading. Every new topic you learn earns <strong>+10 XP</strong>!</p>
        </div>
        <div style="min-width:210px;flex:1;max-width:280px">
          <div class="kv" style="font-size:12px;font-weight:700"><span>Progress</span><span class="tabular text-gain">${studiedTopics.size}/${LEARN_LIST.length} learned (${pct}%)</span></div>
          <div class="xp-track" style="margin-top:6px"><div class="xp-fill" style="width:${pct}%"></div></div>
        </div>
      </div>

      <div class="card card-pad" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">
        <input id="learn-search" class="input" value="${esc(ui.learnSearch)}" placeholder="Ask a question… e.g. ETF, bond, dividend, crypto, TFSA" style="max-width:340px" />
        <div class="pill-row">
          ${LEARN_CATEGORIES.map((c) => `<button data-lcat="${esc(c)}" class="pill ${ui.learnCategory === c ? 'active' : ''}">${esc(c)}</button>`).join('')}
        </div>
      </div>

      ${filtered.length ? `
        <div class="learn-grid">
          ${filtered.map((t) => {
            const studied = studiedTopics.has(t.id);
            return `
              <article class="learn-card ${studied ? 'studied' : ''}">
                <div class="stack" style="gap:9px">
                  <div class="learn-head">
                    <h3 class="learn-title"><span>${t.icon}</span><span>${esc(t.title)}</span></h3>
                    <span class="chip ${t.riskClass}">${esc(t.risk)}</span>
                  </div>
                  <p style="margin:0;font-size:12.5px;line-height:1.5">${esc(t.summary)}</p>
                  <div class="learn-example"><strong>Example:</strong> ${esc(t.example)}</div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:6px;border-top:1px solid var(--border-subtle);flex-wrap:wrap">
                  <a href="${esc(t.investopedia)}" target="_blank" rel="noopener noreferrer" class="investopedia-link">Investopedia ↗</a>
                  <button type="button" data-learn-mark="${esc(t.id)}" class="btn btn-sm ${studied ? '' : 'btn-gain'}">${studied ? '✓ Learned' : '+10 XP'}</button>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      ` : `<div class="card empty-state">No topics match "${esc(ui.learnSearch)}". Try searching "ETF", "bond", "risk", or "TFSA".</div>`}
    </div>
  `;
}

function renderPortfolioTab(g) {
  const sells = state.trades.filter((t) => t.side === 'SELL' && typeof t.realizedPL === 'number');
  const wins = sells.filter((t) => t.realizedPL > 0);
  const winRate = sells.length ? (wins.length / sells.length) * 100 : 0;
  const best = sells.length ? Math.max(...sells.map((t) => t.realizedPL)) : 0;
  const worst = sells.length ? Math.min(...sells.map((t) => t.realizedPL)) : 0;
  const notedPct = state.trades.length ? (state.trades.filter((t) => t.note.trim()).length / state.trades.length) * 100 : 0;

  return `
    <div class="stack">
      <div class="card card-pad">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
          <h2 class="card-title">🏅 Achievement Badges</h2>
          <span class="chip chip-warn">${g.unlockedCount} of ${g.badges.length} unlocked</span>
        </div>
        <div class="badges-grid">
          ${g.badges.map((b) => `
            <div class="badge-card ${b.unlocked ? 'unlocked' : ''}">
              <span class="badge-emoji">${b.icon}</span>
              <div>
                <div class="badge-title">${esc(b.title)}</div>
                <div class="badge-desc">${esc(b.desc)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="portfolio-grid">
        <div class="card card-pad">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <h2 class="card-title">📈 Portfolio Equity Curve</h2>
            <span class="text-muted tabular" style="font-size:12px">Start: ${fmtMoney(state.settings.startingCash)}</span>
          </div>
          ${equityCurveSvg()}
        </div>
        <div class="card card-pad">
          <h2 class="card-title" style="margin-bottom:12px">🧠 Trading Discipline Stats</h2>
          <div class="form-2col tabular">
            <div class="stat-box"><span style="display:flex;align-items:center;gap:5px">Win Rate ${tipBtn('winrate', 'Win Rate')}</span><strong style="font-size:21px">${winRate.toFixed(0)}%</strong><span style="margin-top:2px">${wins.length}W / ${sells.length - wins.length}L closed</span></div>
            <div class="stat-box"><span style="display:flex;align-items:center;gap:5px">Journaled ${tipBtn('thesis', 'Thesis Note')}</span><strong style="font-size:21px">${notedPct.toFixed(0)}%</strong><span style="margin-top:2px">with thesis note</span></div>
            <div class="stat-box"><span>Best Trade</span><strong class="text-gain" style="font-size:16px">${fmtMoney(best, true)}</strong></div>
            <div class="stat-box"><span>Worst Trade</span><strong class="text-loss" style="font-size:16px">${fmtMoney(worst, true)}</strong></div>
            <div class="stat-box" style="grid-column:1 / -1;display:flex;justify-content:space-between;align-items:center"><span style="display:flex;align-items:center;gap:5px">💸 Total Fees Paid ${tipBtn('fees', 'Trading & FX Fees')}</span><strong class="${Number(state.totalFeesPaid || 0) > 0 ? 'text-warn' : 'text-gain'}" style="font-size:16px">${fmtMoney(state.totalFeesPaid || 0)}</strong></div>
          </div>
        </div>
      </div>

      <div class="card card-pad">
        <h2 class="card-title" style="margin-bottom:10px;display:flex;align-items:center;gap:6px">🥧 Portfolio Mix ${tipBtn('diversification', 'Diversification')}</h2>
        <div class="alloc-bar">
          ${state.portfolio.holdings.map((h, i) => `<div style="width:${(h.value / state.portfolio.equity) * 100}%;background:${CHART_COLORS[i % CHART_COLORS.length]}" title="${esc(h.symbol)}"></div>`).join('')}
          <div style="width:${(state.cash / state.portfolio.equity) * 100}%;background:var(--text-muted);opacity:0.3"></div>
        </div>
        <div class="alloc-legend tabular">
          ${state.portfolio.holdings.map((h, i) => `<span class="legend-item"><span class="legend-swatch" style="background:${CHART_COLORS[i % CHART_COLORS.length]}"></span>${esc(h.symbol)} ${((h.value / state.portfolio.equity) * 100).toFixed(1)}%</span>`).join('')}
          <span class="legend-item"><span class="legend-swatch" style="background:var(--text-muted);opacity:0.35"></span>Cash ${((state.cash / state.portfolio.equity) * 100).toFixed(1)}%</span>
        </div>
      </div>

      <div class="card" style="overflow:hidden">
        <div class="card-header">
          <h2 class="card-title">📦 Open Positions</h2>
          <span class="text-muted tabular" style="font-size:12px;display:inline-flex;align-items:center;gap:6px">Unrealized P&amp;L ${tipBtn('realized', 'Unrealized P&L')}: <strong class="${state.portfolio.unrealized >= 0 ? 'text-gain' : 'text-loss'}">${fmtMoney(state.portfolio.unrealized, true)}</strong></span>
        </div>
        ${state.portfolio.holdings.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Ticker</th><th class="text-right">Shares</th><th class="text-right">Avg Cost</th><th class="text-right">Price</th><th class="text-right">Value</th><th class="text-right">Unrealized P&amp;L</th><th class="text-right">Action</th></tr></thead>
              <tbody class="tabular">
                ${state.portfolio.holdings.map((h) => `
                  <tr>
                    <td><div style="display:flex;align-items:center;gap:9px">${tickerAvatar(h.symbol)}<div><strong>${esc(h.symbol)}</strong><div class="text-muted" style="font-size:11.5px">${esc(h.name)}</div></div></div></td>
                    <td class="text-right">${h.shares}</td>
                    <td class="text-right">${fmtMoney(h.avgCost)}</td>
                    <td class="text-right">${fmtMoney(h.price)}</td>
                    <td class="text-right font-semibold">${fmtMoney(h.value)}</td>
                    <td class="text-right font-bold ${h.pl >= 0 ? 'text-gain' : 'text-loss'}">${fmtMoney(h.pl, true)} (${fmtPct(h.plPct)})</td>
                    <td class="text-right"><button data-sell-all="${esc(h.symbol)}" class="btn btn-sm">Sell All</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state">No open positions yet — head to the Trade Floor to pick your first stock! 🎯</div>`}
      </div>
    </div>
  `;
}

function renderHistoryTab() {
  const rows = state.trades.filter((t) => {
    if (ui.historyFilter === 'BUY' && t.side !== 'BUY') return false;
    if (ui.historyFilter === 'SELL' && t.side !== 'SELL') return false;
    if (ui.historyFilter === 'WIN' && !(t.side === 'SELL' && t.realizedPL > 0)) return false;
    if (ui.historyFilter === 'LOSS' && !(t.side === 'SELL' && t.realizedPL < 0)) return false;
    const q = ui.historySearch.trim().toLowerCase();
    if (q && !t.symbol.toLowerCase().includes(q) && !t.note.toLowerCase().includes(q)) return false;
    return true;
  });

  return `
    <div class="card" style="overflow:hidden">
      <div class="card-header" style="flex-wrap:wrap">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
          <input id="history-search" class="input" value="${esc(ui.historySearch)}" placeholder="Filter ticker or note…" style="width:190px;padding:6px 10px" />
          <div class="pill-row">
            ${['ALL', 'BUY', 'SELL', 'WIN', 'LOSS'].map((f) => `<button data-hfilter="${f}" class="pill ${ui.historyFilter === f ? 'active' : ''}">${f === 'ALL' ? 'All' : f[0] + f.slice(1).toLowerCase()}</button>`).join('')}
          </div>
        </div>
        <a href="/api/export/trades.csv" class="btn btn-sm" style="text-decoration:none">⬇️ Export CSV</a>
      </div>
      ${rows.length ? `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Day</th><th>Side</th><th>Ticker</th><th class="text-right">Shares</th><th class="text-right">Price</th><th class="text-right">Fee</th><th class="text-right">Total</th><th class="text-right">Realized P&amp;L</th><th>Note</th></tr></thead>
            <tbody class="tabular">
              ${rows.map((t) => `
                <tr>
                  <td style="white-space:nowrap">Day ${t.day} <span class="text-muted">· ${esc(t.date)}</span></td>
                  <td><span class="chip ${t.side === 'BUY' ? 'chip-live' : 'chip-loss'}">${t.side}</span></td>
                  <td class="font-bold">${esc(t.symbol)}</td>
                  <td class="text-right">${t.shares}</td>
                  <td class="text-right">${fmtMoney(t.price)}</td>
                  <td class="text-right ${Number(t.fee || 0) > 0 ? 'text-warn font-semibold' : 'text-muted'}">${fmtMoney(t.fee || 0)}</td>
                  <td class="text-right">${fmtMoney(t.total)}</td>
                  <td class="text-right font-bold ${t.realizedPL === null ? 'text-muted' : t.realizedPL >= 0 ? 'text-gain' : 'text-loss'}">${t.realizedPL === null ? '—' : fmtMoney(t.realizedPL, true)}</td>
                  <td class="text-muted" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.note || '—')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : `<div class="empty-state">No trades match this filter yet.</div>`}
    </div>
  `;
}

function renderParentTab() {
  if (!state.parentAuthed || !parentData) {
    return `
      <div class="card lock-card pop-in">
        <div class="lock-icon">🔐</div>
        <div>
          <h2 style="margin:0;font-size:19px">Mom's Portal</h2>
          <p class="text-muted" style="margin:6px 0 0;font-size:12.5px">Enter Mom's PIN to approve cash reward tickets, print certificates, export ledgers, or customize rules.</p>
          <p class="text-muted" style="margin:6px 0 0;font-size:12px">Currently signed in as <strong>${esc(state.user?.username || 'user')}</strong>.</p>
        </div>
        <form id="pin-form" style="display:flex;flex-direction:column;gap:10px;align-items:center">
          <input id="pin-input" class="input pin-input" type="password" inputmode="numeric" maxlength="8" placeholder="PIN" autofocus />
          ${ui.pinError ? `<div class="text-loss" style="font-size:12px;font-weight:600">${esc(ui.pinError)}</div>` : ''}
          <button type="submit" class="btn btn-primary">Unlock Portal</button>
        </form>
        <button id="portal-signout-btn" type="button" class="btn btn-sm" style="margin-top:4px">🚪 Sign Out &amp; Switch to Mom's Account</button>
      </div>
    `;
  }

  const s = parentData.settings;
  const sum = parentData.summary;

  return `
    <div class="stack pop-in">
      <div class="card card-pad" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px">
        <div>
          <h2 class="card-title" style="font-size:16px">🛡️ Mom's Reward Desk</h2>
          <p class="text-muted" style="margin:2px 0 0;font-size:12.5px">
            SMTP email alerts: <strong class="${parentData.emailConfigured ? 'text-gain' : ''}">${parentData.emailConfigured ? 'Enabled' : 'Not configured (.env)'}</strong> · In-app queue &amp; printable certificates always ready.
          </p>
        </div>
        <div class="actions-row">
          <button id="demo-rpt-btn" class="btn btn-gold">🎉 Preview Reward Ticket</button>
          <a href="/api/parent/export.csv" class="btn" style="text-decoration:none">⬇️ Full CSV</a>
          <button id="logout-btn" class="btn">Lock</button>
        </div>
      </div>

      <section class="kpi-grid">
        <div class="card kpi-card kpi-reward"><div class="kpi-label">⏳ Pending Review</div><div class="kpi-value tabular text-warn">${fmtMoney(sum.pendingCash)}</div><div class="kpi-sub">${sum.pendingCount} ticket(s) waiting</div></div>
        <div class="card kpi-card"><div class="kpi-label">✅ Cash Paid Out</div><div class="kpi-value tabular text-gain">${fmtMoney(sum.totalPaidCash)}</div><div class="kpi-sub">Approved certificates</div></div>
        <div class="card kpi-card"><div class="kpi-label">📅 Monthly Cap Used</div><div class="kpi-value tabular">${fmtMoney(sum.monthlyCapUsed)}</div><div class="kpi-sub">${s.monthlyCap > 0 ? `of ${fmtMoney(s.monthlyCap)} cap` : 'No cap'}</div></div>
        <div class="card kpi-card"><div class="kpi-label">🎯 Reward Rate</div><div class="kpi-value tabular">${s.payoutPercent}%</div><div class="kpi-sub">per ${fmtMoney(s.milestoneProfit)} realized</div></div>
      </section>

      <div class="parent-grid">
        <div class="card" style="overflow:hidden">
          <div class="card-header"><h3 class="card-title">🎟️ Triggered Payout Tickets</h3><span class="text-muted" style="font-size:12px">${parentData.reports.length} total</span></div>
          ${parentData.reports.length ? parentData.reports.map((r) => `
            <div class="report-item">
              <div class="report-top">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong>${esc(r.id)}</strong>
                    <span class="chip ${r.status === 'Paid' ? 'chip-live' : r.status === 'Pending Review' ? 'chip-warn' : ''}">${esc(r.status)}</span>
                    ${r.emailSent ? '<span class="chip chip-live">Email Sent</span>' : ''}
                    ${r.source === 'demo' ? '<span class="chip">Demo</span>' : r.source === 'simulated' ? '<span class="chip chip-warn">🎮 Sim Mode</span>' : '<span class="chip chip-live">📡 Real Market</span>'}
                  </div>
                  <div class="text-muted" style="font-size:12px;margin-top:2px">${esc(r.date)} · Day ${r.day} · Window ${fmtMoney(r.startProfit)} → ${fmtMoney(r.endProfit)}</div>
                </div>
                <div class="text-right tabular">
                  <div class="font-extrabold text-gain" style="font-size:19px">${fmtMoney(r.cashPayout)}</div>
                  <div class="text-muted" style="font-size:11.5px">${r.payoutPercent}% of ${fmtMoney(r.profitEarned)}</div>
                </div>
              </div>
              ${r.capNote ? `<div class="text-warn" style="font-size:12px">${esc(r.capNote)}</div>` : ''}
              <div class="actions-row">
                ${r.status === 'Pending Review' ? `
                  <button data-rpt-action="Paid" data-rpt-id="${esc(r.id)}" class="btn btn-gain btn-sm">Approve &amp; Mark Paid</button>
                  <button data-rpt-action="Dismissed" data-rpt-id="${esc(r.id)}" class="btn btn-sm">Dismiss</button>
                ` : ''}
                <button data-rpt-receipt="${esc(r.id)}" class="btn btn-sm">🖨️ Receipt / Print</button>
                <button data-rpt-copy="${esc(r.id)}" class="btn btn-sm">Copy</button>
              </div>
            </div>
          `).join('') : `<div class="empty-state">No payout tickets yet. One appears automatically every time ${esc(s.teenName)} realizes <strong>${fmtMoney(s.milestoneProfit)}</strong> profit.</div>`}
        </div>

        <form id="settings-form" class="card card-pad stack" style="gap:11px">
          <h3 class="card-title" style="border-bottom:1px solid var(--border-subtle);padding-bottom:8px">⚙️ Reward &amp; Safety Rules</h3>
          <div class="form-2col">
            <div class="field"><label>Teen Name</label><input class="input" name="teenName" value="${esc(s.teenName)}" /></div>
            <div class="field"><label>Mom's Name</label><input class="input" name="parentName" value="${esc(s.parentName)}" /></div>
          </div>
          <div class="field"><label>Mom's Report Email</label><input class="input" name="parentEmail" type="email" value="${esc(s.parentEmail)}" /></div>
          <div class="form-2col">
            <div class="field"><label>Currency</label><select class="select" name="currency"><option value="CAD" ${s.currency === 'CAD' ? 'selected' : ''}>CAD ($)</option><option value="USD" ${s.currency === 'USD' ? 'selected' : ''}>USD (US$)</option></select></div>
            <div class="field"><label>Quote Source</label><select class="select" name="quoteMode"><option value="live_fallback" ${s.quoteMode === 'live_fallback' ? 'selected' : ''}>Live API + Sim Fallback</option><option value="simulated" ${s.quoteMode === 'simulated' ? 'selected' : ''}>Simulated Only</option></select></div>
          </div>
          <div class="form-2col">
            <div class="field"><label>Milestone Profit ($)</label><input class="input tabular" name="milestoneProfit" type="number" min="25" step="25" value="${s.milestoneProfit}" /></div>
            <div class="field"><label>Payout Rate (%)</label><input class="input tabular" name="payoutPercent" type="number" min="1" max="100" value="${s.payoutPercent}" /></div>
          </div>
          <div class="form-2col">
            <div class="field"><label>Monthly Cash Cap ($)</label><input class="input tabular" name="monthlyCap" type="number" min="0" step="10" value="${s.monthlyCap}" /></div>
            <div class="field"><label>Max Position (%)</label><input class="input tabular" name="maxPositionPct" type="number" min="10" max="100" step="5" value="${s.maxPositionPct}" /></div>
          </div>
          <div class="form-2col">
            <div class="field"><label>Daily Loss Caution ($)</label><input class="input tabular" name="dailyLossLimit" type="number" min="0" step="50" value="${s.dailyLossLimit}" /></div>
            <div class="field"><label>New PIN (optional)</label><input class="input mono" name="newPin" type="password" placeholder="Keep current" /></div>
          </div>
          <div class="form-2col">
            <div class="field"><label>Commission / Trade ($)</label><input class="input tabular" name="commissionFee" type="number" min="0" step="0.05" value="${Number(s.commissionFee ?? 0)}" /></div>
            <div class="field"><label>US FX Fee (% CAD→USD)</label><input class="input tabular" name="usFxFeePct" type="number" min="0" max="10" step="0.1" value="${Number(s.usFxFeePct ?? 1.5)}" /></div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;font-weight:500">
            <input type="checkbox" name="requireNote" ${s.requireNote ? 'checked' : ''} />
            <span>Require thesis note before placing trades</span>
          </label>
          <div style="display:flex;gap:8px;border-top:1px solid var(--border-subtle);padding-top:12px">
            <button type="submit" class="btn btn-primary" style="flex:1">Save Rules</button>
            <button type="button" id="reset-btn" class="btn btn-danger-outline">Reset</button>
          </div>
        </form>
      </div>
      <form id="passwords-form" class="card card-pad stack" style="gap:10px">
        <h3 class="card-title">🔑 Manage App Login Passwords</h3>
        <p class="text-muted" style="margin:0;font-size:12px">Updating a password signs out other devices for that account automatically.</p>
        <div class="form-2col">
          <div class="field"><label>New Password for Alex (optional)</label><input class="input" name="teenPassword" type="password" placeholder="Min 4 characters" /></div>
          <div class="field"><label>New Password for Mom (optional)</label><input class="input" name="parentPassword" type="password" placeholder="Min 4 characters" /></div>
        </div>
        <div><button type="submit" class="btn btn-sm btn-primary">Update Passwords</button></div>
      </form>
    </div>
  `;
}

function bindEvents() {
  document.querySelectorAll('[data-tab]').forEach((el) => {
    el.addEventListener('click', async () => {
      ui.tab = el.getAttribute('data-tab');
      if (ui.tab === 'parent' && state.parentAuthed) await loadParentDashboard();
      render();
    });
  });

  document.querySelectorAll('[data-learn-id]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openLearnModal(el.getAttribute('data-learn-id'));
    });
  });

  document.querySelectorAll('[data-learn-mark]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.getAttribute('data-learn-mark');
      if (!studiedTopics.has(id)) {
        studiedTopics.add(id);
        saveStudied(id);
        toast(`📚 Learned "${LEARN_TOPICS[id].title}" (+10 XP)!`, 'success');
        checkLevelUp();
        render();
      } else {
        openLearnModal(id);
      }
    });
  });

  document.querySelectorAll('[data-lcat]').forEach((el) => {
    el.addEventListener('click', () => { ui.learnCategory = el.getAttribute('data-lcat'); render(); });
  });
  const ls = document.getElementById('learn-search');
  if (ls) {
    ls.addEventListener('input', (e) => {
      ui.learnSearch = e.target.value;
      render();
      const r = document.getElementById('learn-search');
      if (r) { r.focus(); r.setSelectionRange(r.value.length, r.value.length); }
    });
  }

  document.getElementById('guide-btn')?.addEventListener('click', () => openOnboardingModal(0));
  document.getElementById('celebrate-btn')?.addEventListener('click', () => launchConfetti(1.4));

  const handleSignOut = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state = null;
    parentData = null;
    ui.authenticated = false;
    ui.pinError = '';
    ui.tab = 'trade';
    toast('Signed out safely.', 'info');
    renderLoginScreen();
  };
  document.getElementById('signout-btn')?.addEventListener('click', handleSignOut);
  document.getElementById('portal-signout-btn')?.addEventListener('click', handleSignOut);

  document.getElementById('passwords-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const tp = String(fd.get('teenPassword') || '').trim();
    const pp = String(fd.get('parentPassword') || '').trim();
    if (!tp && !pp) return toast('Enter at least one new password to update.', 'warning');
    try {
      if (tp) await api('/api/parent/users/password', { method: 'POST', body: JSON.stringify({ role: 'teen', newPassword: tp }) });
      if (pp) await api('/api/parent/users/password', { method: 'POST', body: JSON.stringify({ role: 'parent', newPassword: pp }) });
      e.target.reset();
      toast('Passwords updated! Other devices signed out.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
    ui.theme = ui.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, ui.theme);
    document.documentElement.setAttribute('data-theme', ui.theme);
    render();
  });

  document.querySelectorAll('[data-market-mode]').forEach((el) => {
    el.addEventListener('click', async () => {
      const targetMode = el.getAttribute('data-market-mode');
      if (!targetMode || targetMode === state.settings.quoteMode) return;
      try {
        toast(targetMode === 'live_fallback' ? 'Switching to Real Market & syncing live prices…' : 'Switching to Simulated Market (practice prices)…', 'info');
        const res = await api('/api/market/mode', { method: 'POST', body: JSON.stringify({ mode: targetMode }) });
        state = res.state;
        if (targetMode === 'live_fallback') {
          const sync = res.sync || {};
          toast(`📡 Real Market active (${sync.updated || 0} live quotes synced).`, 'success');
        } else {
          toast('🎮 Sim Market active — use Mood & Next Day to practice!', 'info');
        }
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  document.getElementById('regime-select')?.addEventListener('change', async (e) => {
    const res = await api('/api/market/regime', { method: 'POST', body: JSON.stringify({ regime: e.target.value }) });
    state = res.state;
    toast(`Market mood: ${REGIME_LABELS[e.target.value] || e.target.value}`, 'info');
    render();
  });

  document.getElementById('sync-quotes-btn')?.addEventListener('click', async () => {
    try {
      toast('Refreshing real market quotes…', 'info');
      const res = await api('/api/quotes/sync', { method: 'POST' });
      state = res.state;
      const sync = res.sync;
      if (sync.skipped) toast('Switch to Real Market to refresh live quotes.', 'info');
      else toast(`Synced: ${sync.updated} live, ${sync.fallback} sim fallback.`, sync.updated > 0 ? 'success' : 'warning');
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('next-day-btn')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/market/advance', { method: 'POST', body: JSON.stringify({ steps: 1 }) });
      state = res.state;
      checkLevelUp();
      toast(`🌅 Welcome to Day ${state.day} (+5 XP)!`, 'info');
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  const ws = document.getElementById('watchlist-search');
  if (ws) {
    ws.addEventListener('input', (e) => {
      ui.searchQuery = e.target.value;
      render();
      const r = document.getElementById('watchlist-search');
      if (r) { r.focus(); r.setSelectionRange(r.value.length, r.value.length); }
    });
  }

  document.querySelectorAll('[data-market]').forEach((el) => {
    el.addEventListener('click', () => { ui.marketFilter = el.getAttribute('data-market'); render(); });
  });
  document.querySelectorAll('[data-select-symbol]').forEach((el) => {
    el.addEventListener('click', () => { ui.selectedSymbol = el.getAttribute('data-select-symbol'); render(); });
  });
  document.querySelectorAll('[data-range]').forEach((el) => {
    el.addEventListener('click', () => { ui.chartRange = Number(el.getAttribute('data-range')); render(); });
  });
  document.querySelectorAll('[data-side]').forEach((el) => {
    el.addEventListener('click', () => { ui.orderSide = el.getAttribute('data-side'); render(); });
  });
  document.querySelectorAll('[data-frac]').forEach((el) => {
    el.addEventListener('click', () => {
      const f = Number(el.getAttribute('data-frac'));
      const stock = getStock(ui.selectedSymbol);
      const holding = getHolding(stock.symbol);
      if (ui.orderSide === 'BUY') {
        const capDollars = Math.max(0, state.portfolio.equity * (state.settings.maxPositionPct / 100) - (holding ? holding.shares * stock.price : 0));
        const budget = Math.min(state.cash, capDollars) * f;
        const sh = Math.floor((budget / stock.price) * 100) / 100;
        ui.orderShares = sh > 0 ? String(sh) : '';
      } else if (holding) {
        const sh = f >= 0.999 ? holding.shares : Math.floor(holding.shares * f * 100) / 100;
        ui.orderShares = sh > 0 ? String(sh) : '';
      }
      render();
    });
  });

  document.getElementById('order-shares')?.addEventListener('input', (e) => {
    ui.orderShares = e.target.value;
    const stock = getStock(ui.selectedSymbol);
    const holding = getHolding(stock.symbol);
    const qty = Number(ui.orderShares) || 0;
    const est = qty * stock.price;
    const comm = Math.max(0, Number(state.settings.commissionFee ?? 0));
    const fxPct = (stock.market === 'US' && state.settings.currency === 'CAD') ? Math.max(0, Number(state.settings.usFxFeePct ?? 1.5)) : 0;
    const fxFee = Number((est * (fxPct / 100)).toFixed(2));
    const totalFee = qty > 0 ? Number((comm + fxFee).toFixed(2)) : 0;
    const netBuy = est + totalFee;
    const subEl = document.getElementById('order-subtotal');
    if (subEl) subEl.textContent = fmtMoney(est);
    const commEl = document.getElementById('order-comm');
    if (commEl) commEl.textContent = fmtMoney(qty > 0 ? comm : 0);
    const fxEl = document.getElementById('order-fx');
    if (fxEl) fxEl.textContent = fxPct > 0 ? fmtMoney(fxFee) : '$0.00';
    document.getElementById('order-total').textContent = fmtMoney(ui.orderSide === 'BUY' ? netBuy : Math.max(0, est - totalFee));
    document.getElementById('order-after').textContent = ui.orderSide === 'BUY' ? fmtMoney(Math.max(0, state.cash - netBuy)) : holding ? fmtMoney((est - totalFee) - (qty * holding.avgCost), true) : '$0.00';
    const nextVal = (holding ? holding.shares * stock.price : 0) + (ui.orderSide === 'BUY' ? est : -est);
    const w = state.portfolio.equity > 0 ? Math.max(0, (nextVal / state.portfolio.equity) * 100) : 0;
    document.getElementById('order-weight').textContent = `${w.toFixed(1)}% / ${state.settings.maxPositionPct}% cap`;
    const bannerEl = document.getElementById('order-fee-banner');
    if (bannerEl && fxPct > 0) {
      bannerEl.querySelector('span').innerHTML = `<strong>⚠️ US FX Fee (${fxPct}% each way):</strong> Buying this U.S. ticker from a CAD account charges ${qty > 0 ? `<strong>${fmtMoney(fxFee)}</strong> now ` : ''}~<strong>${fxPct}%</strong> on Buy <em>and</em> another <strong>${fxPct}%</strong> on Sell (~<strong>${(fxPct * 2).toFixed(1)}% round-trip</strong>)${comm > 0 ? ` plus <strong>${fmtMoney(comm)}</strong> commission` : ''}. Canadian tickers like <strong>VFV.TO</strong> or <strong>XIU.TO</strong> are <strong>$0 FX fee</strong>!`;
    } else if (bannerEl && comm > 0) {
      const pctNote = est > 0 ? ` (${((comm / est) * 100).toFixed(1)}% of this order)` : '';
      bannerEl.querySelector('span').innerHTML = `<strong>⚠️ Commission Fee:</strong> Mom enabled a <strong>${fmtMoney(comm)}</strong> flat fee per trade${pctNote}. Frequent trading eats into profits—think before you click!`;
    }
  });
  document.getElementById('order-note')?.addEventListener('input', (e) => { ui.orderNote = e.target.value; });

  document.getElementById('submit-order-btn')?.addEventListener('click', async () => {
    const hadNote = Boolean(ui.orderNote.trim());
    try {
      const res = await api('/api/trades', {
        method: 'POST',
        body: JSON.stringify({ side: ui.orderSide, symbol: ui.selectedSymbol, shares: Number(ui.orderShares), note: ui.orderNote })
      });
      state = res.state;
      ui.orderShares = '';
      ui.orderNote = '';
      const xpBonus = hadNote ? ' (+25 XP incl. note bonus!)' : ' (+15 XP)';
      const feeNote = Number(res.fee || 0) > 0 ? ` · Fee: ${fmtMoney(res.fee)}` : '';
      if (res.triggeredReports?.length) {
        launchConfetti(1.6);
        toast(`🎉 Milestone hit! ${fmtMoney(res.realizedPL, true)} booked${feeNote} — Reward Ticket sent to Mom!`, 'gold');
      } else if (ui.orderSide === 'SELL' && res.realizedPL > 0) {
        launchConfetti(0.9);
        toast(`💚 Nice win! Sold for ${fmtMoney(res.realizedPL, true)}${feeNote}${xpBonus}`, 'success');
      } else {
        toast(`${ui.orderSide === 'BUY' ? 'Bought!' : 'Sold!'} Order filled${feeNote}${xpBonus}`, 'success');
      }
      checkLevelUp();
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  const svg = document.getElementById('price-chart');
  if (svg) {
    const stock = getStock(ui.selectedSymbol);
    const slice = stock.history.slice(-ui.chartRange);
    const lo = Number(svg.dataset.lo);
    const hi = Number(svg.dataset.hi);
    svg.addEventListener('mousemove', (e) => {
      const rect = svg.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width;
      const frac = Math.max(0, Math.min(1, (relX - 54 / 680) / ((680 - 68) / 680)));
      const idx = Math.round(frac * (slice.length - 1));
      const val = slice[idx];
      if (val === undefined) return;
      const x = 54 + (idx / Math.max(1, slice.length - 1)) * (680 - 68);
      const y = 16 + (1 - (val - lo) / (hi - lo || 1)) * (178 - 40);
      document.getElementById('hover-line')?.setAttribute('x1', x.toFixed(1));
      document.getElementById('hover-line')?.setAttribute('x2', x.toFixed(1));
      document.getElementById('hover-dot')?.setAttribute('cx', x.toFixed(1));
      document.getElementById('hover-dot')?.setAttribute('cy', y.toFixed(1));
      const ro = document.getElementById('chart-readout');
      if (ro) ro.textContent = `Day -${slice.length - 1 - idx}: ${fmtMoney(val)}`;
    });
  }

  document.querySelectorAll('[data-sell-all]').forEach((el) => {
    el.addEventListener('click', () => {
      const sym = el.getAttribute('data-sell-all');
      const h = getHolding(sym);
      if (!h) return;
      ui.selectedSymbol = sym;
      ui.orderSide = 'SELL';
      ui.orderShares = String(h.shares);
      ui.orderNote = 'Closed full position';
      ui.tab = 'trade';
      render();
    });
  });

  document.querySelectorAll('[data-hfilter]').forEach((el) => {
    el.addEventListener('click', () => { ui.historyFilter = el.getAttribute('data-hfilter'); render(); });
  });
  const hs = document.getElementById('history-search');
  if (hs) {
    hs.addEventListener('input', (e) => {
      ui.historySearch = e.target.value;
      render();
      const r = document.getElementById('history-search');
      if (r) { r.focus(); r.setSelectionRange(r.value.length, r.value.length); }
    });
  }

  document.getElementById('pin-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = document.getElementById('pin-input').value.trim();
    try {
      await api('/api/parent/login', { method: 'POST', body: JSON.stringify({ pin }) });
      state.parentAuthed = true;
      ui.pinError = '';
      await loadParentDashboard();
      toast("Mom's Portal unlocked.", 'success');
      render();
    } catch (err) {
      ui.pinError = err.message;
      render();
    }
  });

  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    await api('/api/parent/logout', { method: 'POST' });
    state.parentAuthed = false;
    parentData = null;
    render();
  });

  document.getElementById('demo-rpt-btn')?.addEventListener('click', async () => {
    const res = await api('/api/parent/reports/demo', { method: 'POST' });
    state = res.state;
    await loadParentDashboard();
    launchConfetti(1.4);
    toast(`🎉 Preview ticket ${res.triggeredReports[0]?.id || ''} unlocked!`, 'gold');
    render();
  });

  document.querySelectorAll('[data-rpt-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = el.getAttribute('data-rpt-id');
      const status = el.getAttribute('data-rpt-action');
      await api(`/api/parent/reports/${encodeURIComponent(id)}/status`, { method: 'POST', body: JSON.stringify({ status }) });
      state = await api('/api/state');
      await loadParentDashboard();
      if (status === 'Paid') launchConfetti(1.1);
      toast(`${id} marked ${status}!`, status === 'Paid' ? 'gold' : 'info');
      render();
    });
  });

  document.querySelectorAll('[data-rpt-receipt]').forEach((el) => {
    el.addEventListener('click', () => {
      const r = parentData.reports.find((x) => x.id === el.getAttribute('data-rpt-receipt'));
      if (r) openReceiptModal(r);
    });
  });

  document.querySelectorAll('[data-rpt-copy]').forEach((el) => {
    el.addEventListener('click', () => {
      const r = parentData.reports.find((x) => x.id === el.getAttribute('data-rpt-copy'));
      if (r) navigator.clipboard?.writeText(buildSummaryText(r)).then(() => toast('Summary copied!', 'success'));
    });
  });

  document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      teenName: fd.get('teenName'),
      parentName: fd.get('parentName'),
      parentEmail: fd.get('parentEmail'),
      currency: fd.get('currency'),
      quoteMode: fd.get('quoteMode'),
      milestoneProfit: Number(fd.get('milestoneProfit')),
      payoutPercent: Number(fd.get('payoutPercent')),
      monthlyCap: Number(fd.get('monthlyCap')),
      maxPositionPct: Number(fd.get('maxPositionPct')),
      dailyLossLimit: Number(fd.get('dailyLossLimit')),
      commissionFee: Number(fd.get('commissionFee')),
      usFxFeePct: Number(fd.get('usFxFeePct')),
      newPin: String(fd.get('newPin') || '').trim(),
      requireNote: fd.get('requireNote') === 'on'
    };
    try {
      const res = await api('/api/parent/settings', { method: 'PUT', body: JSON.stringify(payload) });
      state = res.state;
      await loadParentDashboard();
      toast("Mom's reward rules saved!", 'success');
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('reset-btn')?.addEventListener('click', () => {
    const root = document.getElementById('modal-root');
    root.innerHTML = `
      <div class="modal-backdrop" data-close="1">
        <div class="modal" style="max-width:400px" onclick="event.stopPropagation()">
          <div class="modal-body">
            <h3 style="margin:0">Reset Paper Account?</h3>
            <p class="text-muted" style="margin:0;font-size:13px">Clears all trades, holdings, and payout reports back to ${fmtMoney(state.settings.startingCash)}. Reward rules and PIN stay intact.</p>
          </div>
          <div class="modal-foot">
            <button class="btn" id="cancel-reset">Cancel</button>
            <button class="btn btn-loss" id="confirm-reset">Yes, Reset</button>
          </div>
        </div>
      </div>
    `;
    root.querySelector('[data-close="1"]').addEventListener('click', () => { root.innerHTML = ''; });
    document.getElementById('cancel-reset').addEventListener('click', () => { root.innerHTML = ''; });
    document.getElementById('confirm-reset').addEventListener('click', async () => {
      root.innerHTML = '';
      const res = await api('/api/parent/reset', { method: 'POST', body: JSON.stringify({ startingCash: state.settings.startingCash }) });
      state = res.state;
      prevLevel = getGameStats().current.level;
      await loadParentDashboard();
      toast('Paper account reset!', 'info');
      render();
    });
  });
}

function render() {
  const app = document.getElementById('app');
  if (!state) return;
  const g = getGameStats();
  let body = '';
  if (ui.tab === 'trade') body = renderTradeTab();
  else if (ui.tab === 'portfolio') body = renderPortfolioTab(g);
  else if (ui.tab === 'learn') body = renderLearnTab();
  else if (ui.tab === 'history') body = renderHistoryTab();
  else body = renderParentTab();

  app.innerHTML = `
    ${renderHeader(g)}
    ${ui.tab !== 'parent' && ui.tab !== 'learn' ? renderSummaryStrip() : ''}
    <main class="pop-in">${body}</main>
    <footer class="footer">TradeUp Paper Trading Studio · Educational simulator only (no real money traded) · Built by Mom for ${esc(state.settings.teenName)}</footer>
  `;
  bindEvents();
}

loadState().catch((err) => {
  document.getElementById('app').innerHTML = `<div class="loading-state">Failed to connect to TradeUp API: ${esc(err.message)}</div>`;
});
