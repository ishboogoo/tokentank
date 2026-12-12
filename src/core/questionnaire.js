'use strict';
// Turns the answers from the credits questionnaire into a service's settings.
// Shared by the window (loaded as a plain script) and the tests (required).
//
// answers = {
//   credits: [{ kind: 'free' | 'bought', amount, received, expires, label }],
//   focus: 'credits' | 'spend' | 'limit',
//   limit,        // only for focus 'limit'
//   spent,        // only for typed-in services that track spend
// }
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Questionnaire = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 864e5;
  const ymd = (d) => d.toISOString().slice(0, 10);
  const dayBefore = (s) => ymd(new Date(new Date(s + 'T12:00:00Z').getTime() - DAY));
  const positive = (n) => {
    const v = Number(n);
    return Number.isFinite(v) && v > 0 ? v : null;
  };

  const LABELS = { free: 'Free credits', bought: 'Bought credits' };

  // Number the second and later credits of a kind, so each name is different.
  function labelFor(c, used) {
    const base = (c.label && String(c.label).trim()) || LABELS[c.kind] || 'Credits';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} ${n}`;
    used.add(name);
    return name;
  }

  /**
   * One credit answer → one stored credit.
   * Free credits: the amount you were given and the day you got it; spend from
   * that day on comes off it.
   * Bought credits: what's left today (from the billing page), so no purchase
   * history is needed; spend after today comes off it.
   */
  function toGrant(c, today, used) {
    const amount = positive(c.amount);
    if (!amount) return null;
    const expires = c.expires || null;
    const label = labelFor(c, used);
    if (c.kind === 'free') {
      const received = c.received && c.received <= today ? c.received : today;
      return { label, amount, received, asOf: dayBefore(received), expires };
    }
    // A credit that was already set up keeps its date, so spend isn't counted twice.
    const asOf = c.keepAsOf && c.asOf ? c.asOf : today;
    return { label, amount, asOf, expires };
  }

  // What the card shows for each answer to "What matters most to you here?"
  const SHOW = {
    credits: { gauge: true, daysLeft: true, forecast: false, burn: false, breakdown: true, chart: true },
    spend: { gauge: true, daysLeft: false, forecast: true, burn: false, breakdown: true, chart: true },
    limit: { gauge: true, daysLeft: false, forecast: true, burn: true, breakdown: true, chart: true },
  };

  /**
   * Apply the answers to a service. Returns new { gauge, show, options };
   * the service passed in is not changed.
   */
  function apply(platform, answers, now = new Date()) {
    const today = ymd(now);
    const used = new Set();
    const grants = (answers.credits || []).map((c) => toGrant(c, today, used)).filter(Boolean);
    let focus = answers.focus || (grants.length ? 'credits' : 'spend');
    if (focus === 'credits' && !grants.length) focus = 'spend';
    const limit = focus === 'limit' ? positive(answers.limit) : null;
    if (focus === 'limit' && !limit) focus = 'spend';
    const prev = platform.gauge || {};
    const gauge = {
      ...prev,
      mode: focus === 'credits' ? 'credits' : 'spend',
      // Credits stay stored even when the bar tracks spend, so switching back keeps them.
      grants,
      limit: focus === 'limit' ? limit : focus === 'spend' ? null : prev.limit ?? null,
    };
    if (gauge.mode === 'credits') gauge.source = 'manual';
    const show = { ...(platform.show || {}), ...SHOW[focus] };
    const options = { ...(platform.options || {}) };
    if (options.manual) {
      options.manualAsOf = today;
      if (gauge.mode === 'spend' && answers.spent != null && answers.spent !== '') options.manualSpent = Number(answers.spent) || 0;
      if (gauge.mode === 'credits') options.manualSpent = 0;
    }
    return { gauge, show, options, focus };
  }

  /** Existing credits → answers, so the questionnaire can add to what's there. */
  function fromGrants(grants = []) {
    return grants
      .filter((g) => positive(g.amount))
      .map((g) => (g.received
        ? { kind: 'free', amount: g.amount, received: g.received, expires: g.expires || '', label: g.label }
        : { kind: 'bought', amount: g.amount, asOf: g.asOf, expires: g.expires || '', label: g.label, keepAsOf: true }));
  }

  /** The names the credits will be saved under, in order (for showing the list). */
  function names(credits = []) {
    const used = new Set();
    return credits.map((c) => labelFor(c, used));
  }

  return { apply, fromGrants, toGrant, names, LABELS, SHOW };
});
