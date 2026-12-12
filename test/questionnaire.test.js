'use strict';
// The credits questionnaire: answers become the service's gauge, credits and card options.
const test = require('node:test');
const assert = require('node:assert');
const Q = require('../src/core/questionnaire');
const { computeGauge } = require('../src/core/gauge');

const now = new Date('2026-12-12T15:00:00Z');
const openai = () => ({ id: 'openai', type: 'openai', gauge: { mode: 'spend', limit: 50, grants: [] }, show: { gauge: true, forecast: true, burn: false, breakdown: true, chart: true, daysLeft: true }, options: {} });

test('free credits and bought credits become two named credits, and the bar tracks credits', () => {
  const out = Q.apply(openai(), {
    credits: [
      { kind: 'free', amount: '200', received: '2026-12-01', expires: '2027-01-01' },
      { kind: 'bought', amount: '35.50', expires: '' },
    ],
    focus: 'credits',
  }, now);
  assert.equal(out.gauge.mode, 'credits');
  assert.equal(out.gauge.source, 'manual');
  assert.deepEqual(out.gauge.grants, [
    { label: 'Free credits', amount: 200, received: '2026-12-01', asOf: '2026-11-30', expires: '2027-01-01' },
    { label: 'Bought credits', amount: 35.5, asOf: '2026-12-12', expires: null },
  ]);
  assert.equal(out.show.daysLeft, true);
  assert.equal(out.show.forecast, false);
  assert.equal(out.gauge.limit, 50); // kept, in case they switch back
});

test('spend from the day free credits arrived comes off them; bought credits start from today', () => {
  const { gauge } = Q.apply(openai(), { credits: [{ kind: 'free', amount: 100, received: '2026-12-10' }, { kind: 'bought', amount: 20 }], focus: 'credits' }, now);
  const result = { spend: 40, daily: [{ date: '2026-12-09', usd: 25 }, { date: '2026-12-10', usd: 10 }, { date: '2026-12-12', usd: 5 }], items: [] };
  const g = computeGauge(gauge, result, now);
  assert.equal(g.total, 120);
  assert.ok(Math.abs(g.remaining - 105) < 1e-9); // 10 + 5 off the free credit, nothing off the bought one (no expiry, used last)
});

test('two credits of the same kind get different names', () => {
  const { gauge } = Q.apply(openai(), { credits: [{ kind: 'bought', amount: 10 }, { kind: 'bought', amount: 5 }], focus: 'credits' }, now);
  assert.deepEqual(gauge.grants.map((g) => g.label), ['Bought credits', 'Bought credits 2']);
});

test('staying under a limit sets the limit and a filling bar', () => {
  const out = Q.apply(openai(), { credits: [], focus: 'limit', limit: '120' }, now);
  assert.equal(out.gauge.mode, 'spend');
  assert.equal(out.gauge.limit, 120);
  assert.equal(out.show.forecast, true);
  assert.equal(out.show.daysLeft, false);
});

test('total spend clears the limit; credits answered are still kept', () => {
  const out = Q.apply(openai(), { credits: [{ kind: 'free', amount: 5, received: '2026-12-12' }], focus: 'spend' }, now);
  assert.equal(out.gauge.mode, 'spend');
  assert.equal(out.gauge.limit, null);
  assert.equal(out.gauge.grants.length, 1);
});

test('choosing credits with no credits, or a limit with no number, falls back to spend', () => {
  assert.equal(Q.apply(openai(), { credits: [], focus: 'credits' }, now).gauge.mode, 'spend');
  const out = Q.apply(openai(), { credits: [], focus: 'limit', limit: '' }, now);
  assert.equal(out.focus, 'spend');
  assert.equal(out.gauge.limit, null);
});

test('empty or zero amounts and future received dates are handled', () => {
  const { gauge } = Q.apply(openai(), { credits: [{ kind: 'free', amount: '', received: '2026-12-01' }, { kind: 'free', amount: 0 }, { kind: 'free', amount: 9, received: '2027-02-01' }], focus: 'credits' }, now);
  assert.equal(gauge.grants.length, 1);
  assert.equal(gauge.grants[0].received, '2026-12-12');
});

test('existing credits come back as answers and keep their dates', () => {
  const grants = [
    { label: 'Promo', amount: 50, received: '2026-12-01', asOf: '2026-11-30', expires: '2026-12-31' },
    { label: 'Prepaid', amount: 30, asOf: '2026-12-05', expires: null },
    { label: 'Empty', amount: null, asOf: '2026-12-05' },
  ];
  const answers = Q.fromGrants(grants);
  assert.equal(answers.length, 2);
  const { gauge } = Q.apply(openai(), { credits: answers, focus: 'credits' }, now);
  assert.deepEqual(gauge.grants, [
    { label: 'Promo', amount: 50, received: '2026-12-01', asOf: '2026-11-30', expires: '2026-12-31' },
    { label: 'Prepaid', amount: 30, asOf: '2026-12-05', expires: null },
  ]);
});

test('typed-in services: spend focus stores the number typed, credits focus zeroes it', () => {
  const grok = { id: 'xai', type: 'xai', gauge: { mode: 'spend' }, show: {}, options: { manual: true, manualSpent: 3 } };
  const a = Q.apply(grok, { credits: [], focus: 'spend', spent: '12.5' }, now);
  assert.equal(a.options.manualSpent, 12.5);
  assert.equal(a.options.manualAsOf, '2026-12-12');
  const b = Q.apply(grok, { credits: [{ kind: 'bought', amount: 25 }], focus: 'credits' }, now);
  assert.equal(b.options.manualSpent, 0);
  assert.equal(b.gauge.mode, 'credits');
});

test('the service passed in is not changed', () => {
  const p = openai();
  const before = JSON.stringify(p);
  Q.apply(p, { credits: [{ kind: 'bought', amount: 1 }], focus: 'credits' }, now);
  assert.equal(JSON.stringify(p), before);
});

test('the list shows the same names the credits are saved under', () => {
  const credits = [{ kind: 'free', amount: 1 }, { kind: 'bought', amount: 2 }, { kind: 'free', amount: 3 }, { kind: 'bought', amount: 4, label: 'Prepaid' }];
  assert.deepEqual(Q.names(credits), ['Free credits', 'Bought credits', 'Free credits 2', 'Prepaid']);
  const { gauge } = Q.apply(openai(), { credits, focus: 'credits' }, now);
  assert.deepEqual(gauge.grants.map((g) => g.label), Q.names(credits));
});

const API = require('../src/core/credits').PRODUCTS.anthropic.api;

test('a monthly Claude credit: left today, monthly amount, next refill, not for Claude Code', () => {
  const claude = { id: 'anthropic', type: 'anthropic', gauge: { mode: 'spend', grants: [] }, show: {}, options: {} };
  const out = Q.apply(claude, { credits: [
    { kind: 'free', monthly: true, left: '62.82', total: '200', renewOn: '2026-12-20', covers: API, label: 'Monthly API credit' },
    { kind: 'bought', amount: '8.69' },
  ], focus: 'credits' }, now);
  assert.deepEqual(out.gauge.grants, [
    { label: 'Monthly API credit', repeat: 'monthly', total: 200, renewOn: '2026-12-20', amount: 62.82, asOf: '2026-12-12', covers: API },
    { label: 'Bought credits', amount: 8.69, asOf: '2026-12-12', expires: null },
  ]);
});

test('a monthly credit without today’s number counts from its last refill', () => {
  const out = Q.apply(openai(), { credits: [{ kind: 'free', monthly: true, left: '', total: 100, renewOn: '2026-12-05' }], focus: 'credits' }, now);
  assert.deepEqual(out.gauge.grants, [{ label: 'Free credits', repeat: 'monthly', total: 100, renewOn: '2026-12-05' }]);
});

test('a one-off free credit asked as what’s left today keeps its original amount for the bar', () => {
  const out = Q.apply(openai(), { credits: [{ kind: 'free', left: '35', total: '50', expires: '2026-12-31' }], focus: 'credits' }, now);
  assert.deepEqual(out.gauge.grants, [{ label: 'Free credits', amount: 35, total: 50, asOf: '2026-12-12', expires: '2026-12-31' }]);
});

test('credits already set up pass through unchanged when more are added', () => {
  const grants = [{ label: 'Monthly API credit', repeat: 'monthly', total: 200, renewOn: '2026-12-20', amount: 62.82, asOf: '2026-12-12', covers: API }];
  const answers = [...Q.fromGrants(grants), { kind: 'bought', amount: 5 }];
  const { gauge } = Q.apply(openai(), { credits: answers, focus: 'credits' }, new Date('2026-12-15T00:00:00Z'));
  assert.deepEqual(gauge.grants[0], grants[0]);
  assert.equal(gauge.grants[1].amount, 5);
});
