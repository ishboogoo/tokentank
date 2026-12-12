'use strict';
// A credit added in setup stores the day it was received; spend from that day on
// comes off it, and earlier spend in the month doesn't.
const test = require('node:test');
const assert = require('node:assert');
const { computeGauge } = require('../src/core/gauge');

test('a $200 credit received today only loses today’s spend', () => {
  const now = new Date('2026-12-12T15:00:00Z');
  const gauge = { mode: 'credits', source: 'manual', grants: [{ label: 'Credits', amount: 200, received: '2026-12-12', asOf: '2026-12-11', expires: '2027-01-12' }] };
  const result = { spend: 186.72, daily: [{ date: '2026-12-10', usd: 150 }, { date: '2026-12-11', usd: 30 }, { date: '2026-12-12', usd: 6.72 }], items: [] };
  const g = computeGauge(gauge, result, now);
  assert.equal(g.kind, 'credits');
  assert.equal(g.total, 200);
  assert.ok(Math.abs(g.remaining - 193.28) < 1e-9);
  assert.ok(g.nextExpiry && Math.round(g.nextExpiry.daysLeft) === 31);
});

test('a credit with only an amount (no expiry) still drains the bar', () => {
  const now = new Date('2026-12-12T15:00:00Z');
  const gauge = { mode: 'credits', source: 'manual', grants: [{ label: '', amount: 200, received: '2026-12-12', asOf: '2026-12-11', expires: null }] };
  const result = { spend: 186.72, daily: [{ date: '2026-12-11', usd: 180 }, { date: '2026-12-12', usd: 6.72 }], items: [] };
  const g = computeGauge(gauge, result, now);
  assert.equal(g.needsSetup, false);
  assert.equal(g.total, 200);
  assert.ok(Math.abs(g.remaining - 193.28) < 1e-9);
  assert.ok(g.fraction > 0.96 && g.fraction < 1);
  assert.equal(g.nextExpiry, null);
});

test('an empty new credit row asks for setup instead of showing a full bar', () => {
  const now = new Date('2026-12-12T15:00:00Z');
  const gauge = { mode: 'credits', source: 'manual', grants: [{ label: 'Credits', amount: null, received: '2026-12-12', asOf: '2026-12-11', expires: null }] };
  const g = computeGauge(gauge, { spend: 5, daily: [], items: [] }, now);
  assert.equal(g.needsSetup, true);
});
