'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computeGauge } = require('../src/core/gauge');
const { rangeFor, chunks } = require('../src/core/periods');
const { forecastMonth, burnPerHour, computeInsights, pendingAlerts } = require('../src/core/insights');
const { aggregate } = require('../src/core/aggregate');

const now = new Date('2026-12-12T12:00:00Z');

test('spending gauge fills up toward the limit and warns near it', () => {
  const g = computeGauge({ mode: 'spend', limit: 100 }, { spend: 80 }, now);
  assert.equal(g.kind, 'spend');
  assert.equal(g.fraction, 0.8);
  assert.equal(g.level, 'warn');
  assert.equal(computeGauge({ mode: 'spend', limit: 100 }, { spend: 95 }, now).level, 'high');
  assert.equal(computeGauge({ mode: 'spend' }, { spend: 95 }, now).fraction, null);
});

test('credits gauge drains, soonest-expiring credit first', () => {
  const gauge = {
    mode: 'credits',
    grants: [
      { label: 'Prepaid', amount: 40, asOf: '2026-12-01', expires: null },
      { label: 'Free monthly', amount: 25, asOf: '2026-12-01', expires: '2026-12-31' },
    ],
  };
  const result = aggregate([
    { label: 'm', usd: 5, date: '2026-12-01' }, // on the "as of" day: already counted
    { label: 'm', usd: 10, date: '2026-12-02' },
    { label: 'm', usd: 20, date: '2026-12-05' },
  ]);
  const g = computeGauge(gauge, result, now);
  assert.equal(g.total, 65);
  assert.equal(g.remaining, 35);
  const free = g.grants.find((x) => x.label === 'Free monthly');
  const pre = g.grants.find((x) => x.label === 'Prepaid');
  assert.equal(free.left, 0);
  assert.equal(pre.left, 35);
  assert.equal(g.nextExpiry, null); // the expiring one is used up
});

test('credits past their expiry are ignored, and uncovered spend counts as paid', () => {
  const gauge = { mode: 'credits', grants: [{ label: 'Old', amount: 10, asOf: '2026-11-01', expires: '2026-11-30' }, { label: 'New', amount: 5, asOf: '2026-12-01', expires: '2026-12-20' }] };
  const result = aggregate([{ label: 'm', usd: 8, date: '2026-12-03' }]);
  const g = computeGauge(gauge, result, now);
  assert.equal(g.total, 5);
  assert.equal(g.remaining, 0);
  assert.equal(g.overage, 3);
});

test('expiry countdown, use-per-day and unused warning', () => {
  const gauge = { mode: 'credits', grants: [{ label: 'Free monthly', amount: 30, asOf: '2026-12-01', expires: '2026-12-15' }] };
  const daily = [];
  for (let d = 2; d <= 11; d++) daily.push({ label: 'm', usd: 1, date: `2026-12-${String(d).padStart(2, '0')}` });
  const result = aggregate(daily);
  const g = computeGauge(gauge, result, now);
  assert.equal(g.remaining, 20);
  const ins = computeInsights({ gauge, gaugeInfo: g, result, samples: [], now });
  assert.ok(ins.daysLeft > 3 && ins.daysLeft < 4);
  assert.ok(ins.perDayToUseUp > 5);
  assert.ok(ins.wouldWaste > 15); // pace is $1/day
  const alerts = pendingAlerts({ name: 'OpenAI', gaugeInfo: g, insights: ins, alerts: { expiryDays: 7 }, sent: {}, today: '2026-12-12' });
  assert.ok(alerts.some((a) => a.key === 'expiry'));
  const again = pendingAlerts({ name: 'OpenAI', gaugeInfo: g, insights: ins, alerts: { expiryDays: 7 }, sent: { expiry: '2026-12-12' }, today: '2026-12-12' });
  assert.ok(!again.some((a) => a.key === 'expiry'));
});

test('credit window starts at the earliest "as of" date', () => {
  const r = rangeFor({ mode: 'credits', grants: [{ amount: 5, asOf: '2026-10-15', expires: '2027-01-01' }] }, now);
  assert.equal(r.start.toISOString().slice(0, 10), '2026-10-15');
  assert.equal(rangeFor({ mode: 'spend' }, now).start.toISOString().slice(0, 10), '2026-12-01');
});

test('chunks split long ranges', () => {
  const c = chunks(new Date('2026-01-01T00:00:00Z'), new Date('2026-03-15T00:00:00Z'), 31);
  assert.equal(c.length, 3);
  assert.equal(c[2].end.toISOString(), '2026-03-15T00:00:00.000Z');
});

test('forecast projects month-to-date to month end', () => {
  // 11.5 days in, $23 spent -> $2/day -> $62 for December
  assert.equal(Math.round(forecastMonth(23, now)), 62);
});

test('burn rate and spike detection', () => {
  const h = 3600 * 1000;
  const t = now.getTime();
  const samples = [{ t: t - 4 * h, spend: 10 }, { t: t - 3 * h, spend: 10 }, { t, spend: 25 }];
  assert.equal(burnPerHour(samples, t), 5);
  const result = aggregate([{ label: 'm', usd: 24, date: '2026-12-10' }, { label: 'm', usd: 24, date: '2026-12-11' }]); // $1/h usual
  const ins = computeInsights({ gauge: { mode: 'spend' }, gaugeInfo: { kind: 'spend' }, result, samples, alerts: { spikeFactor: 3, spikeMinPerHour: 1 }, now });
  assert.equal(ins.spike, true);
  const calm = computeInsights({ gauge: { mode: 'spend' }, gaugeInfo: { kind: 'spend' }, result, samples: [{ t: t - 3 * h, spend: 10 }, { t, spend: 12 }], alerts: {}, now });
  assert.equal(calm.spike, false);
});
