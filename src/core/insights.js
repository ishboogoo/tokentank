'use strict';
// Extra numbers you can switch on per platform:
//  - forecast:   where this month will end at today's pace
//  - burn rate:  spend per hour lately, and a spike warning
//  - days left:  for credits that expire, how long you have and what to spend per day
//
// Honest limits: vendors publish cost data with a delay (Anthropic says its
// analytics refresh about every 4 hours; OpenAI and xAI are also not real time).
// So the burn rate reflects "the last few hours as the vendor reports them",
// not the last minute.

const { T, locale } = require('../i18n');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function daysInMonthUTC(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

/** Month-end projection from month-to-date spend. */
function forecastMonth(spend, now = new Date()) {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const elapsedDays = Math.max((now.getTime() - start) / DAY, 0.25); // avoid wild day-1 numbers
  return (spend / elapsedDays) * daysInMonthUTC(now);
}

/** Average spend per hour over the last 7 full days, from daily totals. */
function baselinePerHour(daily, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const past = (daily || []).filter((d) => d.date < today).slice(-7);
  if (!past.length) return null;
  return past.reduce((a, d) => a + d.usd, 0) / past.length / 24;
}

/**
 * Burn rate from snapshots the widget saves at each refresh:
 * samples = [{ t: epochMs, spend: number }] for the same range, oldest first.
 * Looks back about `windowHours` (default 3).
 */
function burnPerHour(samples, now = Date.now(), windowHours = 3) {
  if (!samples || samples.length < 2) return null;
  const latest = samples[samples.length - 1];
  const cutoff = now - windowHours * HOUR;
  let ref = samples[0];
  for (const s of samples) {
    if (s.t <= cutoff) ref = s;
    else break;
  }
  const hours = (latest.t - ref.t) / HOUR;
  if (hours < 0.25) return null; // too little time to say anything
  return Math.max(0, (latest.spend - ref.spend) / hours);
}

/**
 * Average daily spend over the last 7 full days. With `covers` (the products a
 * credit pays for) and a per-product split, only that spend counts.
 */
function dailyPace(daily, now = new Date(), covers = null) {
  const today = now.toISOString().slice(0, 10);
  const past = (daily || []).filter((d) => d.date < today).slice(-7);
  if (!past.length) return null;
  const counted = (d) => {
    if (!Array.isArray(covers) || !d.by) return Number(d.usd) || 0;
    let sum = 0;
    for (const [product, usd] of Object.entries(d.by)) if (product === 'null' || covers.includes(product)) sum += Number(usd) || 0;
    return sum;
  };
  return past.reduce((a, d) => a + counted(d), 0) / past.length;
}

function daysUntil(dateStr, now = new Date()) { // kept for callers outside the gauge
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  // Credits are treated as usable through the end of that day (UTC).
  const end = new Date(dateStr + 'T23:59:59Z').getTime();
  return Math.max(0, (end - now.getTime()) / DAY);
}

function computeInsights({ gauge = {}, gaugeInfo, result, samples, alerts = {}, now = new Date() }) {
  const out = {};
  if (!result) return out;
  const spend = Number(result.spend) || 0;

  if (gaugeInfo && gaugeInfo.kind === 'spend') {
    out.forecast = forecastMonth(spend, now);
    if (gaugeInfo.limit) out.forecastOverLimit = out.forecast > gaugeInfo.limit;
  }

  const burn = burnPerHour(samples, now.getTime());
  const base = baselinePerHour(result.daily, now);
  out.burnPerHour = burn;
  out.baselinePerHour = base;
  const minRate = Number(alerts.spikeMinPerHour) > 0 ? Number(alerts.spikeMinPerHour) : 1;
  const factor = Number(alerts.spikeFactor) > 1 ? Number(alerts.spikeFactor) : 3;
  out.spike = burn != null && burn >= minRate && (base == null || burn >= base * factor);

  if (gaugeInfo && gaugeInfo.kind === 'credits') {
    const pace = base != null ? base * 24 : null; // usual spend per day
    const next = gaugeInfo.nextExpiry;
    if (next) {
      out.daysLeft = next.daysLeft;
      out.expiringAmount = next.left;
      out.expiringLabel = next.label;
      out.expiringOn = next.expires;
      out.expiringMonthly = !!next.monthly;
      if (next.daysLeft > 0) out.perDayToUseUp = next.left / next.daysLeft;
      // At your usual pace of spend this credit can pay for, how much would go unused?
      const eligible = dailyPace(result.daily, now, next.covers);
      const usePace = eligible != null ? eligible : pace;
      if (usePace != null) out.wouldWaste = Math.max(0, next.left - usePace * next.daysLeft);
    }
    if (pace && gaugeInfo.remaining != null) out.runsOutInDays = Math.max(0, gaugeInfo.remaining) / pace;
  }
  return out;
}

/**
 * Which notifications to show. `sent` remembers what was already sent
 * (key -> day string) so each warning fires at most once a day.
 */
function pendingAlerts({ name, gaugeInfo, insights, alerts = {}, sent = {}, today }) {
  const out = [];
  const once = (key, title, body) => {
    if (sent[key] === today) return;
    out.push({ key, title, body });
  };
  if (alerts.limits !== false && gaugeInfo && gaugeInfo.fraction != null) {
    if (gaugeInfo.kind === 'spend' && gaugeInfo.fraction >= 0.9) once('limit90', T('{name}: 90% of your limit', { name }), T('Spending is close to the monthly limit you set.'));
    else if (gaugeInfo.kind === 'spend' && gaugeInfo.fraction >= 0.75) once('limit75', T('{name}: 75% of your limit', { name }), T('Spending has passed three quarters of your monthly limit.'));
    const draining = gaugeInfo.kind === 'credits' || gaugeInfo.kind === 'quota';
    if (draining && gaugeInfo.fraction <= 0.1) once('credit10', T('{name}: credits almost gone', { name }), T('Less than 10% of your credits are left.'));
    else if (draining && gaugeInfo.fraction <= 0.25) once('credit25', T('{name}: credits running low', { name }), T('A quarter of your credits are left.'));
  }
  if (alerts.spikes !== false && insights && insights.spike) {
    once('spike', T('{name}: spending spike', { name }), T('Spend per hour is well above your usual pace. Check for a runaway script or agent.'));
  }
  const warnDays = Number(alerts.expiryDays) > 0 ? Number(alerts.expiryDays) : 7;
  if (alerts.expiry !== false && insights && insights.daysLeft != null && insights.daysLeft <= warnDays && insights.expiringAmount > 0) {
    const d = Math.ceil(insights.daysLeft);
    once('expiry', d === 1 ? T('{name}: credits expire in 1 day', { name }) : T('{name}: credits expire in {n} days', { name, n: d }), T('"{credit}" still has credit left. Use it before it expires.', { credit: insights.expiringLabel }));
  }
  // Use it or lose it: at the current pace, part of a credit expires unused.
  // Only within two weeks of the date, for at least $1 or 5% of what's left,
  // and at most every 3 days.
  const waste = insights && insights.wouldWaste;
  if (alerts.waste !== false && waste != null && insights.daysLeft != null && insights.daysLeft <= 14 && waste >= Math.max(1, 0.05 * (insights.expiringAmount || 0))) {
    const last = sent.waste;
    const quiet = last && today && (Date.parse(today) - Date.parse(last)) / 864e5 < 3;
    if (!quiet) {
      const when = insights.expiringOn ? formatDay(insights.expiringMonthly ? nextDay(insights.expiringOn) : insights.expiringOn) : null;
      out.push({
        key: 'waste',
        title: T('{name}: {amount} of credit may go unused', { name, amount: `$${waste.toFixed(2)}` }),
        body: (insights.expiringMonthly
          ? (when ? T('At your current pace, {amount} of "{credit}" is lost when it refills on {date}.', { amount: `$${waste.toFixed(2)}`, credit: insights.expiringLabel, date: when }) : T('At your current pace, {amount} of "{credit}" is lost when it refills.', { amount: `$${waste.toFixed(2)}`, credit: insights.expiringLabel }))
          : (when ? T('At your current pace, {amount} of "{credit}" expires unused on {date}.', { amount: `$${waste.toFixed(2)}`, credit: insights.expiringLabel, date: when }) : T('At your current pace, {amount} of "{credit}" expires unused.', { amount: `$${waste.toFixed(2)}`, credit: insights.expiringLabel }))),
      });
    }
  }
  return out;
}
function nextDay(s) {
  return new Date(Date.parse(s + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
}
function formatDay(s) {
  const d = new Date(s + 'T12:00:00Z');
  return d.toLocaleDateString(locale(), { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

module.exports = { forecastMonth, baselinePerHour, burnPerHour, dailyPace, daysUntil, computeInsights, pendingAlerts, daysInMonthUTC };
