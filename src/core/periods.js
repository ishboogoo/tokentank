'use strict';
// Date helpers. Vendors bill by UTC calendar month, so all ranges are in UTC.

const DAY = 24 * 60 * 60 * 1000;

function startOfMonthUTC(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function parseDateOnly(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  return isNaN(d) ? null : d;
}

/**
 * Credit grants that have not expired yet (no expiry date = never expires),
 * with monthly credits turned into this cycle's credit.
 */
function activeGrants(gauge, now = new Date()) {
  const { expand } = require('./credits');
  const today = ymd(now);
  return ((gauge && gauge.grants) || [])
    .map((g) => expand(g, now))
    .filter((g) => Number(g.amount) > 0 && (!g.expires || g.expires >= today));
}

/**
 * The window a platform's numbers cover.
 * - Spending gauge: this calendar month (UTC).
 * - Credits gauge: from the earliest "as of" date of your active credits
 *   (at most a year back), so spend since then can be taken off them.
 */
function rangeFor(gauge, now = new Date()) {
  let start = startOfMonthUTC(now);
  if (gauge && gauge.mode === 'credits') {
    const yearAgo = new Date(now.getTime() - 365 * DAY);
    for (const g of activeGrants(gauge, now)) {
      const d = parseDateOnly(g.asOf);
      if (d && d < start && d >= yearAgo) start = d;
    }
  }
  return { start, end: now };
}

/** Split [start, end) into windows of at most maxDays. */
function chunks(start, end, maxDays = 31) {
  const out = [];
  let s = new Date(start);
  while (s < end) {
    const e = new Date(Math.min(s.getTime() + maxDays * DAY, end.getTime()));
    out.push({ start: s, end: e });
    s = e;
  }
  return out;
}

function ymd(d) {
  return new Date(d).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD HH:MM:SS" in UTC (format the xAI usage API expects). */
function sqlUTC(d) {
  return new Date(d).toISOString().slice(0, 19).replace('T', ' ');
}

module.exports = { DAY, startOfMonthUTC, parseDateOnly, rangeFor, activeGrants, chunks, ymd, sqlUTC };
