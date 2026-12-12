'use strict';
// Credits that only pay for some products, monthly credits that refill, and
// matching a credit to the billing page.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core/credits');
const { computeGauge } = require('../src/core/gauge');
const { rangeFor } = require('../src/core/periods');

const API = C.PRODUCTS.anthropic.api;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const left = (g, label) => g.grants.find((x) => x.label === label).left;

test('Claude Code spend skips the monthly API credit and comes off bought credits', () => {
  const now = new Date('2026-12-12T15:00:00Z');
  const gauge = { mode: 'credits', source: 'manual', grants: [
    { label: 'Monthly API credit', amount: 200, received: '2026-11-17', asOf: '2026-11-16', expires: '2026-12-19', covers: API },
    { label: 'Bought credits', amount: 50, asOf: '2026-11-16', expires: null },
  ] };
  const result = { spend: 40, daily: [
    { date: '2026-12-01', usd: 25, by: { messages_api: 20, claude_code: 5 } },
    { date: '2026-12-02', usd: 15, by: { message_batches_api: 3, claude_console: 2, claude_code: 10 } },
  ], items: [] };
  const g = computeGauge(gauge, result, now);
  near(left(g, 'Monthly API credit'), 175);
  near(left(g, 'Bought credits'), 35);
  near(g.remaining, 210);
  assert.equal(g.overage, 0);
  assert.deepEqual(g.productsSince, { messages_api: 20, claude_code: 15, message_batches_api: 3, claude_console: 2 });
});

test('Claude Code spend with no bought credit left counts as not covered by the credits', () => {
  const now = new Date('2026-12-12T15:00:00Z');
  const gauge = { mode: 'credits', grants: [{ label: 'Monthly API credit', amount: 100, asOf: '2026-12-01', expires: '2026-12-19', covers: API }] };
  const g = computeGauge(gauge, { spend: 30, daily: [{ date: '2026-12-05', usd: 30, by: { messages_api: 18, claude_code: 12 } }], items: [] }, now);
  near(g.remaining, 82);
  near(g.overage, 12);
});

test('days without a product split are paid by any credit, as before', () => {
  const now = new Date('2026-12-12T15:00:00Z');
  const gauge = { mode: 'credits', grants: [{ label: 'Monthly API credit', amount: 100, asOf: '2026-12-01', covers: API }] };
  const g = computeGauge(gauge, { spend: 30, daily: [{ date: '2026-12-05', usd: 30 }], items: [] }, now);
  near(g.remaining, 70);
  assert.equal(g.productsSince, null);
});

test('a monthly credit matched to the billing page keeps counting from there', () => {
  // Alex's case: $62.82 left of $200 on Dec 12, refills on the 20th; $8.69 bought.
  const now = new Date('2026-12-14T03:00:00Z');
  const gauge = { mode: 'credits', grants: [
    { label: 'Monthly API credit', repeat: 'monthly', total: 200, renewOn: '2026-12-20', amount: 62.82, asOf: '2026-12-12', covers: API },
    { label: 'Bought credits', amount: 8.69, asOf: '2026-12-12', expires: null },
  ] };
  const result = { spend: 20, daily: [
    { date: '2026-12-12', usd: 9, by: { messages_api: 9 } }, // already in the matched number
    { date: '2026-12-13', usd: 8, by: { messages_api: 5, claude_code: 3 } },
  ], items: [] };
  const g = computeGauge(gauge, result, now);
  near(left(g, 'Monthly API credit'), 57.82);
  near(left(g, 'Bought credits'), 5.69);
  assert.equal(g.total, 208.69);
  const m = g.grants.find((x) => x.monthly);
  assert.equal(m.expires, '2026-12-19');
  assert.equal(m.renews, '2026-12-20');
});

test('a monthly credit refills on its day; a match from the last cycle no longer counts', () => {
  const g0 = { label: 'Monthly API credit', repeat: 'monthly', total: 200, renewOn: '2026-12-20', amount: 62.82, asOf: '2026-12-12', covers: API };
  const e = C.expand(g0, new Date('2026-12-21T05:00:00Z'));
  assert.equal(e.amount, 200);
  assert.equal(e.received, '2026-12-20');
  assert.equal(e.asOf, '2026-12-19');
  assert.equal(e.expires, '2027-01-19');
  // Spend before the refill day doesn't touch the new month's credit.
  const g = computeGauge({ mode: 'credits', grants: [g0] }, { spend: 15, daily: [{ date: '2026-12-19', usd: 10, by: { messages_api: 10 } }, { date: '2026-12-20', usd: 5, by: { messages_api: 5 } }], items: [] }, new Date('2026-12-21T05:00:00Z'));
  near(g.remaining, 195);
  // The data range starts at the refill.
  assert.equal(rangeFor({ mode: 'credits', grants: [g0] }, new Date('2026-12-21T05:00:00Z')).start.toISOString().slice(0, 10), '2026-12-01');
});

test('refill days near the end of the month use the month’s last day', () => {
  assert.deepEqual(C.cycle('2026-01-31', new Date('2026-02-15T00:00:00Z')), { start: '2026-01-31', next: '2026-02-28' });
  assert.deepEqual(C.cycle('2026-01-31', new Date('2026-03-01T00:00:00Z')), { start: '2026-02-28', next: '2026-03-31' });
  assert.deepEqual(C.cycle('2026-12-20', new Date('2026-12-20T00:00:00Z')), { start: '2026-12-20', next: '2027-01-20' });
});

test('matching a one-off credit restarts it from today and keeps its face value', () => {
  const g = { label: 'Free credits', amount: 200, received: '2026-11-17', asOf: '2026-11-16', expires: '2026-12-19' };
  const m = C.match(g, 62.82, new Date('2026-12-12T15:00:00Z'));
  assert.deepEqual(m, { label: 'Free credits', amount: 62.82, asOf: '2026-12-12', expires: '2026-12-19', total: 200 });
  const out = computeGauge({ mode: 'credits', grants: [m] }, { spend: 3, daily: [{ date: '2026-12-13', usd: 3 }], items: [] }, new Date('2026-12-13T15:00:00Z'));
  near(out.remaining, 59.82);
  assert.equal(out.total, 200);
});

test('older settings: a free Claude credit learns it doesn’t cover Claude Code; others are left alone', () => {
  const { migrate } = require('../src/settings');
  const data = { platforms: [
    { type: 'anthropic', gauge: { grants: [{ label: 'Free credits', amount: 200, received: '2026-11-17', asOf: '2026-11-16' }, { label: 'Bought credits', amount: 8.69, asOf: '2026-12-12' }] } },
    { type: 'openai', gauge: { grants: [{ label: 'Free credits', amount: 100, received: '2026-12-01', asOf: '2026-11-30' }] } },
  ] };
  migrate(data, 1);
  assert.deepEqual(data.platforms[0].gauge.grants[0].covers, API);
  assert.equal(data.platforms[0].gauge.grants[1].covers, undefined);
  assert.equal(data.platforms[1].gauge.grants[0].covers, undefined);
  assert.equal(data.version, 2);
  migrate(data, 2); // nothing more happens on later starts
  assert.deepEqual(data.platforms[0].gauge.grants[0].covers, API);
});
