'use strict';
// Budgets for one item of a service (an API key, a project/workspace or a
// model), per week or per month, and flat monthly subscriptions.
// Shared by the app (required) and the window (loaded as a plain script).
//
// A budget: { by: 'key' | 'project' | 'model', label, amount, period: 'week' | 'month' }
// It applies while the service is split by the same thing (`options.breakdown`).
// A subscription: { name, amount, currency }
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../i18n'));
  else root.Budgets = factory(root.I18n);
})(typeof self !== 'undefined' ? self : this, function (I18n) {
  const T = (s, v) => I18n.T(s, v);
  const ymd = (d) => d.toISOString().slice(0, 10);

  /** First day of the budget period containing `now` (weeks start on Monday, UTC). */
  function periodStart(period, now = new Date()) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (period === 'week') {
      const back = (d.getUTCDay() + 6) % 7; // Monday = 0
      return ymd(new Date(d.getTime() - back * 864e5));
    }
    return ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
  }

  /** Spend on one item since `from` (inclusive), from the per-item daily rows. */
  function itemSpend(result, label, from) {
    const days = (result && result.itemDaily && result.itemDaily[label]) || {};
    let total = 0;
    for (const [date, usd] of Object.entries(days)) if (date >= from) total += Number(usd) || 0;
    return total;
  }

  function level(fraction) {
    return fraction >= 1 ? 'high' : fraction >= 0.8 ? 'warn' : 'ok';
  }

  /** Each budget, with what's been spent while it applies to the service's current split. */
  function evaluate(platform, result, now = new Date()) {
    const by = (platform.options && platform.options.breakdown) || 'model';
    return (platform.budgets || [])
      .filter((b) => b && b.label && Number(b.amount) > 0)
      .map((b) => {
        const active = (b.by || 'model') === by;
        const from = periodStart(b.period, now);
        const spent = active ? itemSpend(result, b.label, from) : null;
        const fraction = active ? spent / Number(b.amount) : null;
        return { ...b, active, from, spent, fraction, level: active ? level(fraction) : 'ok' };
      });
  }

  /** Notifications at 80% and 100% of a budget, once per period each. */
  function alerts({ name, budgets, sent = {}, enabled = true }) {
    if (!enabled) return [];
    const out = [];
    const dollars = (n) => `$${n.toFixed(2)}`;
    for (const b of budgets) {
      if (!b.active) continue;
      const step = b.fraction >= 1 ? 100 : b.fraction >= 0.8 ? 80 : 0;
      if (!step) continue;
      const key = `budget:${b.by || 'model'}:${b.label}:${b.period}:${b.from}:${step}`;
      if (sent[key]) continue;
      out.push({
        key,
        title: step === 100 ? T('{name}: {item} is over budget', { name, item: b.label }) : T('{name}: {item} at 80% of budget', { name, item: b.label }),
        body: b.period === 'week'
          ? T('{spent} of {budget} this week.', { spent: dollars(b.spent), budget: dollars(Number(b.amount)) })
          : T('{spent} of {budget} this month.', { spent: dollars(b.spent), budget: dollars(Number(b.amount)) }),
      });
    }
    return out;
  }

  /** A subscription in US dollars, or null if its currency can't be converted. */
  function subscriptionUSD(s, display = { code: 'USD', rate: 1 }) {
    const amount = Number(s && s.amount);
    if (!(amount > 0)) return 0;
    const cur = String(s.currency || 'USD').toUpperCase();
    if (cur === 'USD') return amount;
    if (cur === (display.code || 'USD') && Number(display.rate) > 0) return amount / Number(display.rate);
    return null;
  }
  function subscriptionsUSD(subs = [], display) {
    let total = 0;
    let skipped = 0;
    for (const s of subs) {
      const v = subscriptionUSD(s, display);
      if (v == null) skipped++;
      else total += v;
    }
    return { total, skipped };
  }

  return { periodStart, itemSpend, evaluate, alerts, subscriptionUSD, subscriptionsUSD };
});
