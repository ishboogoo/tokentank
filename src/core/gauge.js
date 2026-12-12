'use strict';
// Works out what the bar under each platform shows.
//
// Two kinds of people use this:
//  - "spend" (open-ended billing): the bar FILLS UP as you spend, toward an
//    optional monthly limit you choose.
//  - "credits" (prepaid or free credits): the bar DRAINS DOWN.
//    You add each credit you have: amount left, the date that amount was true
//    ("as of"), and when it expires. The widget takes spend after the "as of"
//    date off your credits, soonest-expiring first, day by day. Spend on days
//    when no credit covered it shows as "not covered by the credits you've entered".
//    For xAI you can instead read the prepaid balance from its API.

const { activeGrants, ymd } = require('./periods');
const { T } = require('../i18n');

const DAY = 24 * 60 * 60 * 1000;

function level(fraction, kind) {
  if (fraction == null) return 'ok';
  if (kind === 'spend') return fraction >= 0.9 ? 'high' : fraction >= 0.75 ? 'warn' : 'ok';
  return fraction <= 0.1 ? 'high' : fraction <= 0.25 ? 'warn' : 'ok';
}

function positive(n) {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function daysLeft(expires, now) {
  if (!expires) return null;
  const end = new Date(expires + 'T23:59:59Z').getTime();
  return Math.max(0, (end - now.getTime()) / DAY);
}

/**
 * Take daily spend off the credits, soonest expiry first (Anthropic spends
 * monthly credits before bought ones, which is the same order).
 * When a day's spend is split by product (`by`), each credit only pays for
 * the products it covers; the rest goes to the next credit, or counts as
 * not covered by any credit (g.overage).
 */
function drainGrants(grants, result, now) {
  const pool = grants
    .map((g, i) => ({
      i,
      label: g.label || T('Credit'),
      amount: Number(g.amount),
      total: Number(g.total ?? g.amount) || Number(g.amount),
      left: Number(g.amount),
      asOf: g.asOf || '0000-00-00',
      expires: g.expires || null,
      covers: Array.isArray(g.covers) ? g.covers : null,
      monthly: !!g.monthly,
      renews: g.renews || null,
    }))
    .sort((a, b) => (a.expires || '9999-12-31').localeCompare(b.expires || '9999-12-31'));
  let overage = 0;
  const since = {}; // spend per product after the earliest "as of" day
  const earliest = pool.reduce((m, g) => (g.asOf < m ? g.asOf : m), '9999-12-31');
  let days = (result && result.daily) || [];
  // A source with no daily detail (e.g. typed by hand): treat it as one lump today.
  if (!days.length && result && result.spend) days = [{ date: ymd(now), usd: Number(result.spend) }];
  for (const d of days) {
    const parts = d.by && Object.keys(d.by).length
      ? Object.entries(d.by).map(([product, usd]) => ({ product: product === 'null' ? null : product, owed: Number(usd) || 0 }))
      : [{ product: null, owed: Number(d.usd) || 0 }];
    if (d.date > earliest) for (const p of parts) if (p.product) since[p.product] = (since[p.product] || 0) + p.owed;
    for (const part of parts) {
      for (const g of pool) {
        if (part.owed <= 0) break;
        // Spend on the "as of" day itself is assumed to be already counted in the amount.
        if (d.date <= g.asOf) continue;
        if (g.expires && d.date > g.expires) continue;
        if (g.covers && part.product != null && !g.covers.includes(part.product)) continue;
        const take = Math.min(g.left, part.owed);
        g.left -= take;
        part.owed -= take;
      }
      // Only count overage for days after the earliest "as of" date.
      if (part.owed > 0 && pool.some((g) => d.date > g.asOf)) overage += part.owed;
    }
  }
  return { pool, overage, since };
}

function computeGauge(gauge = {}, result, now = new Date()) {
  const spend = result ? Number(result.spend) || 0 : 0;
  // Plan allowance with a reset date (e.g. ElevenLabs credits).
  if (result && result.quota && result.quota.limit > 0) {
    const q = result.quota;
    const remaining = Math.max(0, q.limit - q.used);
    const fraction = Math.max(0, Math.min(1, remaining / q.limit));
    const resetDays = q.resetsAt ? Math.max(0, (new Date(q.resetsAt).getTime() - now.getTime()) / DAY) : null;
    return { kind: 'quota', spend, remaining, total: q.limit, used: q.used, unit: q.unit || 'credits', fraction, level: level(fraction, 'credits'), resetDays, needsSetup: false };
  }
  if (gauge.mode === 'credits') {
    if (gauge.source === 'api' && result && result.balance != null) {
      const remaining = Number(result.balance);
      const total = positive(gauge.apiStartAmount) ?? remaining + spend;
      const fraction = total ? Math.max(0, Math.min(1, remaining / total)) : null;
      return { kind: 'credits', spend, remaining, total, fraction, level: level(fraction, 'credits'), grants: [], nextExpiry: null, overage: 0, fromApi: true, needsSetup: false };
    }
    const grants = activeGrants(gauge, now);
    if (!grants.length) {
      return { kind: 'credits', spend, remaining: null, total: null, fraction: null, level: 'ok', grants: [], nextExpiry: null, overage: 0, needsSetup: true };
    }
    const { pool, overage, since } = drainGrants(grants, result, now);
    const total = pool.reduce((a, g) => a + g.total, 0);
    const remaining = pool.reduce((a, g) => a + g.left, 0);
    const fraction = total ? Math.max(0, Math.min(1, remaining / total)) : null;
    const withLeft = pool
      .filter((g) => g.left > 0.005 && g.expires)
      .map((g) => ({ label: g.label, left: g.left, expires: g.expires, daysLeft: daysLeft(g.expires, now), monthly: g.monthly, covers: g.covers }));
    return {
      kind: 'credits',
      spend,
      remaining,
      total,
      fraction,
      level: level(fraction, 'credits'),
      grants: pool.map((g) => ({ label: g.label, amount: g.total, left: g.left, expires: g.expires, daysLeft: daysLeft(g.expires, now), covers: g.covers, monthly: g.monthly, renews: g.renews, asOf: g.asOf })),
      nextExpiry: withLeft[0] || null,
      overage,
      productsSince: Object.keys(since).length ? since : null,
      needsSetup: false,
    };
  }
  const limit = positive(gauge.limit);
  const fraction = limit ? Math.max(0, Math.min(1, spend / limit)) : null;
  return { kind: 'spend', spend, limit, fraction, level: level(fraction, 'spend'), needsSetup: false };
}

module.exports = { computeGauge, drainGrants };
