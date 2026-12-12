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
