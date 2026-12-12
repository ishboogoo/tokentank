'use strict';
// Platforms whose API gives spend over a period, with a breakdown.
//
//  Together AI  GET https://api.together.ai/v1/org/billing/usage?month=YYYY-MM&granularity=day
//               organization API key (project keys get 403). Costs are USD decimal strings.
//  Fireworks    GET https://api.fireworks.ai/v1/accounts/{account_id}/billing/summary
//               ?startTime=…&endTime=…&granularity=DAILY   API key + account ID.
//               totalCost = { currencyCode, units, nanos }.
// Sources: docs.together.ai/reference/billing-usage, docs.fireworks.ai/api-reference/get-billing-summary

const { requestJSON, qs, ApiError } = require('./http');
const { aggregate } = require('../core/aggregate');
const { ymd } = require('../core/periods');

function months(start, end) {
  const out = [];
  const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (d < end) {
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

const together = {
  async fetchUsage({ key, start, end, fetchImpl = fetch }) {
    if (!key) throw new ApiError('Add your Together AI organization key in Settings.', 0);
    const rows = [];
    for (const month of months(start, end)) {
      const data = await requestJSON(fetchImpl, 'https://api.together.ai/v1/org/billing/usage?' + qs({ month, granularity: 'day' }), {
        headers: { Authorization: `Bearer ${key}` },
      });
      for (const w of data?.data || []) {
        const date = w.start_time || w.window_start || w.date || w.start;
        const day = date ? ymd(typeof date === 'number' ? date * 1000 : date) : null;
        if (day && (day < ymd(start) || day > ymd(end))) continue;
        for (const li of w.line_items || []) {
          rows.push({ label: li.product_name || 'Other', usd: Number(li.cost) || 0, date: day });
        }
      }
    }
    return aggregate(rows);
  },
};

function money(c) {
  if (!c) return 0;
  return (Number(c.units) || 0) + (Number(c.nanos) || 0) / 1e9;
}

const fireworks = {
  async fetchUsage({ key, options = {}, start, end, fetchImpl = fetch }) {
    if (!key) throw new ApiError('Add your Fireworks API key in Settings.', 0);
    const account = (options.accountId || '').trim();
    if (!account) throw new ApiError('Add your Fireworks account ID in Settings.', 0);
    const url =
      `https://api.fireworks.ai/v1/accounts/${encodeURIComponent(account)}/billing/summary?` +
      qs({ startTime: start.toISOString(), endTime: end.toISOString(), granularity: 'DAILY' });
    const data = await requestJSON(fetchImpl, url, { headers: { Authorization: `Bearer ${key}` } });
    const rows = [];
    for (const li of data?.lineItems || []) {
      rows.push({ label: li.groupingValue || li.category || li.series || 'Other', usd: money(li.totalCost) });
    }
    // Daily totals, when the response includes buckets with costs.
    const daily = [];
    for (const b of data?.usageBuckets || []) {
      const cost = money(b.totalCost || b.cost);
      const t = b.startTime || b.start_time;
      if (cost && t) daily.push({ date: ymd(t), usd: cost });
    }
    const r = aggregate(rows);
    if (daily.length) r.daily = aggregate(daily.map((d) => ({ ...d, label: 'x' }))).daily;
    return r;
  },
};

module.exports = { together, fireworks, months };
