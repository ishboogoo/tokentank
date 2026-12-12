'use strict';
// 0.3.7: credits that would go unused, budgets per item, subscriptions in the total.
const test = require('node:test');
const assert = require('node:assert');
const { computeGauge } = require('../src/core/gauge');
const { computeInsights, pendingAlerts, dailyPace } = require('../src/core/insights');
const B = require('../src/core/budgets');
const { aggregate } = require('../src/core/aggregate');
const API = require('../src/core/credits').PRODUCTS.anthropic.api;

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

// Seven days of $10 a day, of which $4 is Claude Code.
function week(now) {
  const out = [];
  for (let i = 7; i >= 1; i--) {
    const date = new Date(now.getTime() - i * 864e5).toISOString().slice(0, 10);
    out.push({ date, usd: 10, by: { messages_api: 6, claude_code: 4 } });
  }
  return out;
}

test('pace counts only the products a credit pays for', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  near(dailyPace(week(now), now), 10);
  near(dailyPace(week(now), now, API), 6);
});

test('use it or lose it: a monthly Claude credit that won’t be used up before it refills', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const gauge = { mode: 'credits', grants: [{ label: 'Monthly API credit', repeat: 'monthly', total: 200, renewOn: '2026-12-20', amount: 100, asOf: '2026-12-11', covers: API }] };
  const result = { spend: 70, daily: week(now), items: [] };
  const g = computeGauge(gauge, result, now);
  const ins = computeInsights({ gauge, gaugeInfo: g, result, samples: [], now });
  // $100 left (Dec 11 spend is before the match), about 7.5 days at $6 a day of API spend.
  assert.ok(ins.wouldWaste > 50 && ins.wouldWaste < 60, String(ins.wouldWaste));
  const a = pendingAlerts({ name: 'Claude', gaugeInfo: g, insights: ins, alerts: {}, sent: {}, today: '2026-12-12' });
  const w = a.find((x) => x.key === 'waste');
  assert.ok(w, 'waste alert');
  assert.match(w.title, /^Claude: \$5\d\.\d\d of credit may go unused$/);
  assert.match(w.body, /"Monthly API credit" is lost when it refills on Dec 20\./);
});

test('the unused-credit alert waits 3 days between reminders, and can be turned off', () => {
  const ins = { wouldWaste: 40, daysLeft: 5, expiringAmount: 80, expiringLabel: 'Free credits', expiringOn: '2026-12-17' };
  const base = { name: 'OpenAI', gaugeInfo: null, insights: ins, alerts: {}, today: '2026-12-12' };
  assert.ok(pendingAlerts({ ...base, sent: {} }).some((x) => x.key === 'waste'));
  assert.ok(!pendingAlerts({ ...base, sent: { waste: '2026-12-10' } }).some((x) => x.key === 'waste'));
  assert.ok(pendingAlerts({ ...base, sent: { waste: '2026-12-09' } }).some((x) => x.key === 'waste'));
  assert.ok(!pendingAlerts({ ...base, sent: {}, alerts: { waste: false } }).some((x) => x.key === 'waste'));
  assert.ok(!pendingAlerts({ ...base, sent: {}, insights: { ...ins, daysLeft: 20 } }).some((x) => x.key === 'waste'));
  assert.ok(!pendingAlerts({ ...base, sent: {}, insights: { ...ins, wouldWaste: 0.5 } }).some((x) => x.key === 'waste'));
});

test('per-item daily spend is kept for budgets and export', () => {
  const r = aggregate([
    { label: 'Claude Code', usd: 3, date: '2026-12-07' },
    { label: 'Claude Code', usd: 2, date: '2026-12-07' },
    { label: 'Default workspace', usd: 1, date: '2026-12-08' },
  ]);
  assert.deepEqual(r.itemDaily, { 'Claude Code': { '2026-12-07': 5 }, 'Default workspace': { '2026-12-08': 1 } });
});

test('weeks start on Monday and months on the 1st (UTC)', () => {
  assert.equal(B.periodStart('week', new Date('2026-12-12T10:00:00Z')), '2026-12-07'); // Saturday
  assert.equal(B.periodStart('week', new Date('2026-12-07T00:00:00Z')), '2026-12-07'); // Monday
  assert.equal(B.periodStart('week', new Date('2026-12-06T23:00:00Z')), '2026-11-30'); // Sunday
  assert.equal(B.periodStart('month', new Date('2026-12-12T10:00:00Z')), '2026-12-01');
});

test('a weekly budget on the Claude Code workspace, with alerts at 80% and 100% once each', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  const p = { options: { breakdown: 'project' }, budgets: [
    { by: 'project', label: 'Claude Code', amount: 50, period: 'week' },
    { by: 'key', label: 'ci-key', amount: 10, period: 'month' },
  ] };
  const result = { itemDaily: { 'Claude Code': { '2026-12-05': 30, '2026-12-08': 25, '2026-12-11': 17 } } };
  const [code, key] = B.evaluate(p, result, now);
  near(code.spent, 42);
  near(code.fraction, 0.84);
  assert.equal(code.level, 'warn');
  assert.equal(key.active, false); // split by project, so the key budget waits
  const first = B.alerts({ name: 'Claude', budgets: [code, key] });
  assert.equal(first.length, 1);
  assert.equal(first[0].title, 'Claude: Claude Code at 80% of budget');
  assert.equal(first[0].body, '$42.00 of $50.00 this week.');
  assert.equal(B.alerts({ name: 'Claude', budgets: [code], sent: { [first[0].key]: '2026-12-12' } }).length, 0);
  const over = B.evaluate(p, { itemDaily: { 'Claude Code': { '2026-12-08': 60 } } }, now)[0];
  assert.equal(B.alerts({ name: 'Claude', budgets: [over], sent: { [first[0].key]: '2026-12-12' } })[0].title, 'Claude: Claude Code is over budget');
  assert.equal(B.alerts({ name: 'Claude', budgets: [over], enabled: false }).length, 0);
});

test('subscriptions add up in US dollars, converting the display currency', () => {
  const subs = [{ name: 'Claude Max', amount: 100, currency: 'USD' }, { name: 'ChatGPT', amount: 3000, currency: 'JPY' }, { name: 'Other', amount: 5, currency: 'EUR' }, { name: 'Empty', amount: '' }];
  const r = B.subscriptionsUSD(subs, { code: 'JPY', rate: 150 });
  near(r.total, 120);
  assert.equal(r.skipped, 1);
  near(B.subscriptionsUSD(subs.slice(0, 1)).total, 100);
});
