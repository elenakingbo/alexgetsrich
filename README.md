# TradeUp — Teen Paper Trading & Parent Reward Studio

A deployable full-stack web app that lets your teenager simulate daily US and Canadian (TSX) stock & ETF trading using **real public quotes (with automatic simulated fallback)** and notifies you via a **PIN-protected Parent Portal** (plus optional SMTP email) whenever they cross a realized profit milestone to earn a cash payout percentage.

## Features

- **Teen Trading Floor**:
  - Watchlist of popular US & Canadian (TSX) stocks and ETFs (`VFV.TO`, `XIU.TO`, `SHOP.TO`, `RY.TO`, `TD.TO`, `AAPL`, `MSFT`, `NVDA`, `AMZN`, `GOOGL`, `TSLA`, `SPY`, `QQQ`).
  - Interactive SVG price chart (`1W` / `1M` / `3M`) with hover readout and average-cost line when held.
  - Real quote sync via Yahoo Finance public chart API (or optional Finnhub key) with automatic simulated fallback when markets are closed or unreachable.
  - Instant daily simulation controls (`Next Day →` + `Normal` / `Bullish` / `Volatile` / `Pullback` regimes) so practice works anytime.
  - Order ticket with fractional shares, quick sizing (`25%`, `50%`, `75%`, `Max`), optional/required trade thesis note, max-position cap enforcement, and daily loss guardrail banner.
- **Automatic Milestone Payout Reports**:
  - Tracks realized profit since the last payout report (default: `$10,000` paper cash, alert every `$500` realized profit, pay `10%` = `$50` real cash).
  - Enforces optional monthly cash payout cap so real-world rewards stay predictable.
- **PIN-Protected Parent Portal** (default PIN: `1234`, salted `scrypt` hashed in SQLite):
  - Review triggered payout reports, approve as **Paid** or **Dismiss**.
  - **Print / Save PDF Payout Certificate** with parent/teen signature lines.
  - **Copy Summary** text & **Export Full CSV Ledger**.
  - Configure teen name, currency (`CAD`/`USD`), milestone profit threshold, payout %, monthly cap, max position %, daily loss caution, required trade notes, quote mode, and PIN.
  - Optional automated **SMTP email alerts** via `nodemailer`.

## Quick Start (Local)

Requires **Node.js 22.5+** (uses the built-in `node:sqlite` database — zero native build steps).

```bash
cd tradeup-app
cp .env.example .env   # optional: configure live API key or SMTP email
npm install
npm start
```

Open `http://localhost:3000`.

### Run Smoke Tests

```bash
npm test
```

## Optional: Real Market Quotes & Email Reports

Edit `.env` (copied from `.env.example`):

- **Live Market Quotes**: Works out of the box using Yahoo Finance public chart endpoints (`QUOTE_MODE=live_fallback`). For US ticker reliability, optionally add `FINNHUB_API_KEY=...` (free tier).
- **Automated Email Alerts**: Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, and `PARENT_EMAIL`. Every time a profit milestone triggers, TradeUp emails the full payout report automatically and marks `Email Sent` in the Parent Portal.

## Docker Deployment

```bash
docker build -t tradeup .
docker run -d -p 3000:3000 -v $(pwd)/data:/app/data --env-file .env tradeup
```

Mount `/app/data` to keep trades, settings, and payout certificates across container restarts.
