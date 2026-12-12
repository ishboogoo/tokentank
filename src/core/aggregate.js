'use strict';
// Turns raw rows into the one shape every platform reports:
// { spend, items: [{label, usd}], daily: [{date, usd}], itemDaily: {label: {date: usd}}, balance, note }

function round(n) {
  return Math.round(n * 1e6) / 1e6;
}

function aggregate(rows, extra = {}) {
  const byItem = new Map();
  const byDay = new Map();
  const itemDaily = {}; // label -> { date: usd }, for budgets and the CSV export
  let spend = 0;
  for (const r of rows) {
    const usd = Number(r.usd);
    if (!Number.isFinite(usd) || usd === 0) continue;
    spend += usd;
    const label = (r.label || 'Other').trim() || 'Other';
    byItem.set(label, (byItem.get(label) || 0) + usd);
    if (r.date) {
      byDay.set(r.date, (byDay.get(r.date) || 0) + usd);
      const day = itemDaily[label] || (itemDaily[label] = {});
      day[r.date] = round((day[r.date] || 0) + usd);
    }
  }
  const items = [...byItem.entries()]
    .map(([label, usd]) => ({ label, usd: round(usd) }))
    .sort((a, b) => b.usd - a.usd);
  const daily = [...byDay.entries()]
    .map(([date, usd]) => ({ date, usd: round(usd) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    spend: round(spend),
    items,
    daily,
    itemDaily,
    balance: extra.balance ?? null,
    note: extra.note ?? null,
  };
}

module.exports = { aggregate };
