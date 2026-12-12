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
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../i18n'));
  else root.Questionnaire = factory(root.I18n);
})(typeof self !== 'undefined' ? self : this, function (I18n) {
  const T = (s, v) => I18n.T(s, v);
  const N = (s) => s;
  const DAY = 864e5;
  const ymd = (d) => d.toISOString().slice(0, 10);
  const dayBefore = (s) => ymd(new Date(new Date(s + 'T12:00:00Z').getTime() - DAY));
  const positive = (n) => {
    const v = Number(n);
    return Number.isFinite(v) && v > 0 ? v : null;
  };

  const LABELS = { free: N('Free credits'), bought: N('Bought credits') };

  // Number the second and later credits of a kind, so each name is different.
  function labelFor(c, used) {
    const base = (c.label && String(c.label).trim()) || (LABELS[c.kind] ? T(LABELS[c.kind]) : T('Credits'));
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} ${n}`;
    used.add(name);
    return name;
  }

  /**
   * One credit answer → one stored credit.
   * Free credits are asked as what's left today (what the billing page shows),
   * so the count starts exactly where the vendor's does. A monthly one also
   * has its monthly amount and the next refill date. Older answers with an
   * amount and the day it was received still work.
   * Bought credits: what's left today, so no purchase history is needed.
   * Credits that were already set up pass through unchanged (only renamed).
   * `covers` lists the products a credit pays for (missing = everything).
   */
  function toGrant(c, today, used) {
    if (c.grant) return { ...c.grant, label: labelFor(c, used) };
    const covers = Array.isArray(c.covers) ? [...c.covers] : undefined;
    const withCovers = (g) => (covers ? { ...g, covers } : g);
    const left = c.left === '' || c.left == null ? null : Number(c.left);
    if (c.kind === 'free' && c.monthly) {
      const total = positive(c.total) || positive(left);
      if (!total || !c.renewOn) return null;
      const g = { label: labelFor(c, used), repeat: 'monthly', total, renewOn: c.renewOn };
      // What's left today anchors this month; without it the count starts at the last refill.
      if (left != null && Number.isFinite(left) && left >= 0) Object.assign(g, { amount: left, asOf: today });
      return withCovers(g);
    }
    const expires = c.expires || null;
    if (c.kind === 'free' && left != null) {
      if (!(left > 0)) return null;
      const total = positive(c.total) && positive(c.total) > left ? positive(c.total) : left;
      return withCovers({ label: labelFor(c, used), amount: left, total, asOf: today, expires });
    }
    const amount = positive(c.amount);
    if (!amount) return null;
    const label = labelFor(c, used);
    if (c.kind === 'free') {
      const received = c.received && c.received <= today ? c.received : today;
      return withCovers({ label, amount, received, asOf: dayBefore(received), expires });
    }
    // A credit that was already set up keeps its date, so spend isn't counted twice.
    const asOf = c.keepAsOf && c.asOf ? c.asOf : today;
    return withCovers({ label, amount, asOf, expires });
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
      .filter((g) => positive(g.amount) || (g.repeat === 'monthly' && positive(g.total)))
      .map((g) => ({
        kind: g.received || g.repeat || g.covers ? 'free' : 'bought',
        label: g.label,
        amount: g.amount ?? g.total,
        monthly: g.repeat === 'monthly',
        renewOn: g.renewOn,
        expires: g.expires || '',
        grant: g,
      }));
  }

  /** The names the credits will be saved under, in order (for showing the list). */
  function names(credits = []) {
    const used = new Set();
    return credits.map((c) => labelFor(c, used));
  }

  return { apply, fromGrants, toGrant, names, LABELS, SHOW };
});
