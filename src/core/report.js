'use strict';
// The spend report behind History › Export: one workbook that makes sense on its own,
// for checking AI spend against invoices or for taxes. Sheets:
//   Summary  the period's spend per service, this month so far, credits, subscriptions
//   Daily    one row per day, one column per service, with totals
//   By item  each model, project/workspace or key, per service, over the period
//   Details  one row per day, service and item (the same rows as the CSV)
//   Credits  each credit: amount, used, left, expiry
// Labels follow the interface language. Amounts stay in each service's own currency.
const { T } = require('../i18n');

const round = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const SPLIT = { model: 'Model', project: 'Project', key: 'API key' };

function monthToDate(result, now) {
  if (!result) return null;
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  if (!result.daily || !result.daily.length) return result.spend ?? null;
  return round(result.daily.filter((d) => d.date >= first).reduce((a, d) => a + d.usd, 0));
}
function splitName(p) {
  const by = p?.options?.breakdown || 'model';
  if (by === 'project' && p.type === 'anthropic') return T('Workspace');
  return T(SPLIT[by] || SPLIT.model);
}
function datesBetween(start, end) {
  const out = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
// Detail rows: one per day, service and item (services with no item split get "All").
function detailRows(history) {
  const rows = [];
  for (const svc of history.services || []) {
    if (!svc.daily) continue;
    const items = Object.entries(svc.itemDaily || {});
    if (items.length) {
      for (const [item, days] of items) for (const [date, usd] of Object.entries(days)) if (usd) rows.push({ date, service: svc.name, item, usd: round(usd), currency: svc.currency || 'USD' });
    } else {
      for (const d of svc.daily) if (d.usd) rows.push({ date: d.date, service: svc.name, item: 'All', all: true, usd: round(d.usd), currency: svc.currency || 'USD' });
    }
  }
  rows.sort((a, b) => (a.date === b.date ? (a.service === b.service ? String(a.item).localeCompare(String(b.item)) : a.service.localeCompare(b.service)) : a.date < b.date ? -1 : 1));
  return rows;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
// The plain CSV: the detail rows, with English headers so scripts read every export the same way.
function toCsv(history) {
  const lines = ['date,service,item,amount,currency'];
  for (const r of detailRows(history)) {
    lines.push([r.date, csvCell(r.service), csvCell(r.item), Number(r.usd).toFixed(6).replace(/0+$/, '').replace(/\.$/, ''), r.currency].join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/**
 * history: { start, end, services: [{ id, name, currency, daily, itemDaily, error }] }
 * platforms: the enabled services from settings; latest: id -> { result, gauge };
 * subscriptions: [{ name, amount, currency }]; now: Date.
 * Returns the sheets for xlsx.writeXlsx.
 */
function buildSheets({ history, platforms = [], latest = {}, subscriptions = [], now = new Date(), app = 'Tokentank' }) {
  const dates = datesBetween(history.start, history.end);
  const svcs = (history.services || []).filter((s) => s.daily && s.daily.length);
  const byId = Object.fromEntries(platforms.map((p) => [p.id, p]));
  const H = (s) => ({ v: s, s: 'header' });
  const money = (v, s = 'money') => (v == null ? null : { v: round(v), s });
  const col = (i) => require('./xlsx').colName(i);
  const stamp = `${now.toISOString().slice(0, 10)} ${now.toISOString().slice(11, 16)} UTC`;

  // ---------- Summary ----------
  const sum = [];
  sum.push([{ v: T('{app} spend report', { app }), s: 'title' }]);
  sum.push([{ v: T('Period'), s: 'bold' }, T('{from} – {to} ({n} days)', { from: history.start, to: history.end, n: dates.length })]);
  sum.push([{ v: T('Created'), s: 'bold' }, stamp]);
  sum.push([{ v: T('Amounts are in each service’s own currency. Vendors can still adjust the last few days.'), s: 'note' }]);
  sum.push([]);
  sum.push([{ v: T('Spend in this period'), s: 'bold' }]);
  sum.push([H(T('Service')), H(T('Currency')), H(T('Spend')), H(T('Days with spend')), H(T('Average per day')), H(T('Share')), H(T('Highest day')), H(T('Spend that day'))]);
  const first = sum.length + 1; // first data row, 1-based
  const totalsUsd = svcs.filter((s) => (s.currency || 'USD') === 'USD').reduce((a, s) => a + s.daily.reduce((x, d) => x + d.usd, 0), 0);
  for (const s of svcs) {
    const total = s.daily.reduce((a, d) => a + d.usd, 0);
    const top = s.daily.reduce((a, d) => (d.usd > a.usd ? d : a), { usd: 0, date: '' });
    const r = sum.length + 1;
    const usd = (s.currency || 'USD') === 'USD';
    sum.push([
      s.name, s.currency || 'USD', money(total),
      { v: s.daily.filter((d) => d.usd > 0).length, s: 'int' },
      { f: `C${r}/${dates.length}`, v: round(total / dates.length), s: 'money' },
      usd && totalsUsd > 0 ? { v: total / totalsUsd, s: 'pct' } : null,
      top.date ? { v: top.date, s: 'date' } : null,
      top.date ? money(top.usd) : null,
    ]);
  }
  const last = sum.length;
  if (svcs.length) {
    sum.push([{ v: T('Total (USD)'), s: 'bold' }, 'USD',
      { f: `SUMIF(B${first}:B${last},"USD",C${first}:C${last})`, v: round(totalsUsd), s: 'moneyBold' }, null,
      { f: `C${last + 1}/${dates.length}`, v: round(totalsUsd / dates.length), s: 'money' }]);
  } else {
    sum.push([{ v: T('No service reported daily spend for this period.'), s: 'note' }]);
  }
  const errs = (history.services || []).filter((s) => s.error);
  for (const e of errs) sum.push([{ v: `${e.name}: ${e.error}`, s: 'note' }]);

  // This month so far, for every service on the widget (including balance-only ones).
  sum.push([]);
  sum.push([{ v: T('This month so far (as of {date})', { date: now.toISOString().slice(0, 10) }), s: 'bold' }]);
  sum.push([H(T('Service')), H(T('Currency')), H(T('Spent this month')), H(T('Credits left')), H(T('Not covered by the credits you’ve entered')), H(T('Monthly limit'))]);
  const mf = sum.length + 1;
  let monthUsd = 0;
  for (const p of platforms) {
    const u = latest[p.id];
    if (!u || !u.result) continue;
    const g = u.gauge || {};
    if ((u.result.currency || 'USD') === 'USD') monthUsd += monthToDate(u.result, now) || 0;
    const cur = u.result.currency || 'USD';
    const credits = g.kind === 'credits' && !g.needsSetup;
    sum.push([p.name, cur, money(monthToDate(u.result, now)),
      credits ? money(g.remaining) : null,
      credits && g.overage > 0.005 ? money(g.overage) : null,
      g.kind === 'spend' && g.limit ? money(g.limit) : null]);
  }
  const ml = sum.length;
  const monthRow = sum.length + 1;
  if (ml >= mf) sum.push([{ v: T('Total (USD)'), s: 'bold' }, 'USD', { f: `SUMIF(B${mf}:B${ml},"USD",C${mf}:C${ml})`, v: round(monthUsd), s: 'moneyBold' }]);

  // Subscriptions
  const subs = (subscriptions || []).filter((x) => Number(x.amount) > 0);
  if (subs.length) {
    sum.push([]);
    sum.push([{ v: T('Subscriptions (per month)'), s: 'bold' }]);
    sum.push([H(T('Plan')), H(T('Currency')), H(T('Price'))]);
    const sf = sum.length + 1;
    for (const x of subs) sum.push([x.name || T('Plan'), x.currency || 'USD', money(Number(x.amount))]);
    const sl = sum.length;
    const usdSubs = subs.filter((x) => (x.currency || 'USD') === 'USD').reduce((a, x) => a + Number(x.amount), 0);
    sum.push([{ v: T('Total (USD)'), s: 'bold' }, 'USD', { f: `SUMIF(B${sf}:B${sl},"USD",C${sf}:C${sl})`, v: round(usdSubs), s: 'moneyBold' }]);
    if (ml >= mf) {
      sum.push([]);
      sum.push([{ v: T('This month’s AI bill so far (API + subscriptions)'), s: 'bold' }, 'USD', { f: `C${monthRow}+C${sum.length - 1}`, v: round(monthUsd + usdSubs), s: 'moneyBold' }]);
    }
  }

  // ---------- Daily ----------
  const head = [H(T('Date')), ...svcs.map((s) => H(`${s.name} (${s.currency || 'USD'})`)), H(T('Total (USD)'))];
  const usdCols = svcs.map((s, i) => ((s.currency || 'USD') === 'USD' ? i + 1 : null)).filter((i) => i != null);
  const daily = [head];
  for (const date of dates) {
    const r = daily.length + 1;
    const vals = svcs.map((s) => (s.daily.find((d) => d.date === date) || {}).usd || 0);
    const usdTotal = usdCols.reduce((a, c) => a + vals[c - 1], 0);
    daily.push([{ v: date, s: 'date' }, ...vals.map((v) => money(v)),
      usdCols.length ? { f: usdCols.map((c) => `${col(c)}${r}`).join('+'), v: round(usdTotal), s: 'moneyBold' } : null]);
  }
  const dl = daily.length;
  daily.push([{ v: T('Total'), s: 'bold' }, ...svcs.map((_, i) => ({ f: `SUM(${col(i + 1)}2:${col(i + 1)}${dl})`, v: round(svcs[i].daily.reduce((a, d) => a + d.usd, 0)), s: 'moneyBold' })),
    { f: `SUM(${col(svcs.length + 1)}2:${col(svcs.length + 1)}${dl})`, v: round(totalsUsd), s: 'moneyBold' }]);

  // ---------- By item ----------
  const items = [[H(T('Service')), H(T('Split by')), H(T('Item')), H(T('Currency')), H(T('Spend')), H(T('Share of service'))]];
  for (const s of svcs) {
    const total = s.daily.reduce((a, d) => a + d.usd, 0);
    const per = Object.entries(s.itemDaily || {}).map(([item, days]) => [item, Object.values(days).reduce((a, v) => a + v, 0)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const list = per.length ? per : [[T('All'), total]];
    for (const [item, v] of list) items.push([s.name, splitName(byId[s.id]), item, s.currency || 'USD', money(v), total > 0 ? { v: v / total, s: 'pct' } : null]);
  }

  // ---------- Details ----------
  const det = [[H(T('Date')), H(T('Service')), H(T('Item')), H(T('Currency')), H(T('Amount'))]];
  for (const r of detailRows(history)) det.push([{ v: r.date, s: 'date' }, r.service, r.all ? T('All') : r.item, r.currency, money(r.usd)]);

  // ---------- Credits ----------
  const cr = [[H(T('Service')), H(T('Credit')), H(T('Type')), H(T('Currency')), H(T('Amount')), H(T('Used')), H(T('Left')), H(T('Expires or refills')), H(T('Days left')), H(T('Counting since')), H(T('Usable in Claude Code'))]];
  for (const p of platforms) {
    const u = latest[p.id];
    const g = u && u.gauge;
    if (!g || g.kind !== 'credits' || g.needsSetup) continue;
    const cur = (u.result && u.result.currency) || 'USD';
    if (g.fromApi) {
      cr.push([p.name, T('Balance from {name}', { name: p.name }), T('Balance'), cur, g.total != null ? money(g.total) : null, null, money(g.remaining)]);
      continue;
    }
    for (const gr of g.grants || []) {
      const r = cr.length + 1;
      const amount = Number(gr.amount) || 0;
      cr.push([p.name, gr.label || T('Credit'), gr.monthly ? T('Monthly') : T('One-off'), cur, money(amount),
        { f: `E${r}-G${r}`, v: round(Math.max(0, amount - (gr.left || 0))), s: 'money' }, money(gr.left),
        gr.monthly && gr.renews ? { v: gr.renews, s: 'date' } : gr.expires ? { v: gr.expires, s: 'date' } : T('no expiry'),
        gr.daysLeft != null ? { v: Math.ceil(gr.daysLeft), s: 'int' } : null,
        gr.asOf ? { v: gr.asOf, s: 'date' } : null,
        p.type === 'anthropic' ? (Array.isArray(gr.covers) && !gr.covers.includes('claude_code') ? T('No') : T('Yes')) : null]);
    }
  }
  if (cr.length === 1) cr.push([{ v: T('No credits are set up.'), s: 'note' }]);

  const n = (rows) => rows.length;
  return [
    { name: T('Summary'), cols: [48, 11, 16, 16, 16, 10, 14, 16], rows: sum },
    { name: T('Daily'), cols: [12, ...svcs.map(() => 16), 14], rows: daily, freeze: { rows: 1, cols: 1 } },
    { name: T('By item'), cols: [16, 14, 34, 10, 14, 14], rows: items, freeze: { rows: 1 }, filter: `A1:F${n(items)}` },
    { name: T('Details'), cols: [12, 16, 34, 10, 14], rows: det, freeze: { rows: 1 }, filter: `A1:E${n(det)}` },
    { name: T('Credits'), cols: [16, 28, 10, 10, 12, 12, 12, 18, 10, 14, 20], rows: cr, freeze: { rows: 1 } },
  ];
}

module.exports = { buildSheets, toCsv, detailRows, monthToDate };
