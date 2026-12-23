import nodemailer from 'nodemailer';

function getTransportConfig() {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true';
  const auth = process.env.SMTP_USER
    ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
    : undefined;
  return { host, port, secure, auth };
}

export function isEmailConfigured() {
  return Boolean(getTransportConfig());
}

function money(val, currency = 'CAD') {
  const sym = currency === 'USD' ? 'US$' : '$';
  const n = Number(val || 0);
  const f = Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `-${sym}${f}` : `${sym}${f}`;
}

export async function sendMilestoneEmail({ to, report, currency, parentName }) {
  const cfg = getTransportConfig();
  if (!cfg || !to) {
    return { sent: false, reason: 'SMTP not configured or missing recipient email' };
  }

  try {
    const transporter = nodemailer.createTransport(cfg);
    const trades = Array.isArray(report.trades) ? report.trades : [];
    const tradesText = trades.length
      ? trades.map((t) => `  - ${t.symbol}: ${t.shares} sh | ${money(t.realizedPL, currency)} (Day ${t.day})`).join('\n')
      : '  - No closed trades listed.';

    const text = [
      `Hi ${parentName || 'Parent'},`,
      '',
      `${report.teenName} just reached a paper-trading profit milestone in TradeUp!`,
      '',
      `Report ID: ${report.id}`,
      `Date: ${report.date} (Day ${report.day})`,
      `Profit Window: ${money(report.startProfit, currency)} -> ${money(report.endProfit, currency)}`,
      `Milestone Profit Earned: ${money(report.profitEarned, currency)}`,
      `Payout Rate: ${report.payoutPercent}%`,
      `Suggested Cash Reward: ${money(report.cashPayout, currency)} ${currency}`,
      report.capNote ? `Cap Note: ${report.capNote}` : '',
      '',
      'Recent Contributing Closed Trades:',
      tradesText,
      '',
      'Open the TradeUp Parent Portal to review, approve, print a receipt, or export the CSV ledger.'
    ].filter(Boolean).join('\n');

    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'TradeUp Alerts <noreply@example.com>',
      to,
      subject: `TradeUp Payout Report ${report.id}: ${report.teenName} earned ${money(report.cashPayout, currency)}`,
      text
    });

    return { sent: true };
  } catch (err) {
    console.warn('[mailer] Failed to send milestone email:', err.message);
    return { sent: false, reason: err.message };
  }
}
