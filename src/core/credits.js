'use strict';
// Credits that know what they pay for, and credits that refill every month.
// Shared by the app (required) and the window (loaded as a plain script).
//
// A stored credit can carry, besides { label, amount, asOf, received, expires }:
//   covers:  list of product keys it pays for (null or missing = everything)
//   total:   the face value shown as "of $200" (missing = amount)
//   repeat:  'monthly' → refills to `total` on the day of month of `renewOn`.
//            `amount`/`asOf` are what was left on a day in the current cycle
//            (from "Match billing page"); in a later cycle they're ignored.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Credits = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 864e5;
  const ymd = (d) => d.toISOString().slice(0, 10);
  const parse = (s) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z') : null);
  const dayBefore = (s) => ymd(new Date(parse(s).getTime() - DAY));

  // Product names in Anthropic's usage data (Usage and Cost Analytics API, group_by product).
  const PRODUCTS = {
    anthropic: {
      labels: {
        messages_api: 'API',
        message_batches_api: 'Batch API',
        managed_agents_api: 'Managed Agents',
        claude_console: 'Playground',
        claude_code: 'Claude Code',
      },
      // What the monthly API credit in Max, Ultra and Team plans pays for
      // (the Console lists "Agent SDK, API, Batch API, Playground, Managed Agents";
      // the Agent SDK calls the Messages API).
      api: ['messages_api', 'message_batches_api', 'managed_agents_api', 'claude_console'],
    },
  };
  const productsFor = (type) => PRODUCTS[type] || null;
  const coversAll = (g) => !Array.isArray(g.covers);
  // Spend with no product (other vendors, or older data) is paid by any credit.
  const covers = (g, product) => coversAll(g) || product == null || g.covers.includes(product);

  // The refill on day `day` of the month containing `d` (short months use their last day).
  function onDay(year, month, day) {
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(day, last)));
  }
  /** The monthly cycle containing `now`: [start, next) as UTC dates. */
  function cycle(renewOn, now = new Date()) {
    const r = parse(renewOn);
    if (!r) return null;
    const day = r.getUTCDate();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    let start = onDay(today.getUTCFullYear(), today.getUTCMonth(), day);
    if (start > today) start = onDay(today.getUTCFullYear(), today.getUTCMonth() - 1, day);
    const next = onDay(start.getUTCFullYear(), start.getUTCMonth() + 1, day);
    return { start: ymd(start), next: ymd(next) };
  }

  /**
   * A stored credit as it stands today. Monthly credits become this cycle's
   * credit: full on the refill day, or what you matched from the billing page
   * if you did that during this cycle. Others pass through.
   */
  function expand(g, now = new Date()) {
    if (g.repeat !== 'monthly') return { ...g, total: g.total ?? g.amount };
    const c = cycle(g.renewOn, now);
    const full = Number(g.total) || 0;
    if (!c) return { ...g, repeat: undefined, total: full, amount: g.amount ?? full };
    const expires = dayBefore(c.next);
    // A match made during this cycle still holds; one from an earlier cycle is replaced by the refill.
    if (g.asOf && g.amount != null && g.asOf >= c.start && g.asOf < c.next) {
      return { label: g.label, covers: g.covers, total: full, amount: Number(g.amount), asOf: g.asOf, expires, monthly: true, renews: c.next };
    }
    // Refilled: spend from the refill day on comes off it.
    return { label: g.label, covers: g.covers, total: full, amount: full, received: c.start, asOf: dayBefore(c.start), expires, monthly: true, renews: c.next };
  }

  /** Re-anchor a credit to what the billing page shows left right now. */
  function match(g, left, now = new Date()) {
    const out = { ...g, amount: Number(left), asOf: ymd(now) };
    delete out.received;
    if (out.total == null) out.total = Math.max(Number(g.amount) || 0, Number(left) || 0) || null;
    return out;
  }

  return { PRODUCTS, productsFor, covers, coversAll, cycle, expand, match };
});
