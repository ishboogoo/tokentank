'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { fakeFetch } = require('./helpers');
const { openrouter, deepseek, kimi, elevenlabs } = require('../src/providers/balances');
const { together, fireworks, months } = require('../src/providers/spendapis');
const { computeGauge } = require('../src/core/gauge');
const xai = require('../src/providers/xai');

const start = new Date('2026-12-01T00:00:00Z');
const end = new Date('2026-12-12T09:00:00Z');

test('openrouter: balance is credits bought minus usage', async () => {
  const f = fakeFetch((url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/credits');
    assert.equal(init.headers.Authorization, 'Bearer or-mgmt');
    return { body: { data: { total_credits: 100.5, total_usage: 25.75 } } };
  });
  const r = await openrouter.fetchUsage({ key: 'or-mgmt', fetchImpl: f });
  assert.equal(r.balance, 74.75);
  const g = computeGauge({ mode: 'credits', source: 'api' }, r);
  assert.equal(g.remaining, 74.75);
});

test('openrouter: a normal key gives a clear error', async () => {
  const f = fakeFetch(() => ({ status: 403, body: { error: { message: 'Only management keys can perform this operation.' } } }));
  await assert.rejects(openrouter.fetchUsage({ key: 'sk-or-normal', fetchImpl: f }), /management keys/);
});

test('deepseek: balance in its own currency', async () => {
  const f = fakeFetch(() => ({ body: { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] } }));
  const r = await deepseek.fetchUsage({ key: 'sk-x', fetchImpl: f });
  assert.equal(r.balance, 110);
  assert.equal(r.currency, 'CNY');
  assert.match(r.note, /granted/);
});

test('kimi: available balance in USD', async () => {
  const f = fakeFetch((url) => {
    assert.equal(url, 'https://api.moonshot.ai/v1/users/me/balance');
    return { body: { code: 0, data: { available_balance: 49.58894, voucher_balance: 46.58893, cash_balance: 3.00001 }, status: true } };
  });
  const r = await kimi.fetchUsage({ key: 'sk-k', fetchImpl: f });
  assert.equal(r.balance, 49.58894);
});

test('elevenlabs: quota with reset date drains the bar', async () => {
  const reset = Math.floor(new Date('2026-12-20T00:00:00Z').getTime() / 1000);
  const f = fakeFetch((url, init) => {
    assert.equal(init.headers['xi-api-key'], 'el-key');
    return { body: { character_count: 25000, character_limit: 100000, next_character_count_reset_unix: reset, tier: 'creator' } };
  });
  const r = await elevenlabs.fetchUsage({ key: 'el-key', fetchImpl: f });
  const g = computeGauge({ mode: 'quota' }, r, new Date('2026-12-12T00:00:00Z'));
  assert.equal(g.kind, 'quota');
  assert.equal(g.remaining, 75000);
  assert.equal(g.fraction, 0.75);
  assert.equal(Math.round(g.resetDays), 8);
});

test('together: month usage with per-product costs', async () => {
  const f = fakeFetch((url, init) => {
    assert.match(url, /\/v1\/org\/billing\/usage\?month=2026-12&granularity=day/);
    assert.equal(init.headers.Authorization, 'Bearer tg-org');
    return { body: { currency: 'USD', data: [
      { start_time: '2026-12-02T00:00:00Z', line_items: [{ product_name: 'Llama 4', cost: '1.25' }, { product_name: 'FLUX', cost: '0.75' }] },
      { start_time: '2026-12-03T00:00:00Z', line_items: [{ product_name: 'Llama 4', cost: '2.00' }] },
    ] } };
  });
  const r = await together.fetchUsage({ key: 'tg-org', start, end, fetchImpl: f });
  assert.equal(r.spend, 4);
  assert.deepEqual(r.items[0], { label: 'Llama 4', usd: 3.25 });
  assert.equal(r.daily.length, 2);
  assert.deepEqual(months(new Date('2026-11-15T00:00:00Z'), end), ['2026-11', '2026-12']);
});

test('fireworks: needs an account ID, sums units and nanos', async () => {
  await assert.rejects(fireworks.fetchUsage({ key: 'fw', options: {}, start, end, fetchImpl: fakeFetch(() => ({ body: {} })) }), /account ID/);
  const f = fakeFetch((url) => {
    assert.match(url, /\/v1\/accounts\/acme\/billing\/summary\?startTime=/);
    return { body: { lineItems: [{ category: 'SERVERLESS', groupingValue: 'llama-v4', totalCost: { currencyCode: 'USD', units: '3', nanos: 500000000 } }] } };
  });
  const r = await fireworks.fetchUsage({ key: 'fw', options: { accountId: 'acme' }, start, end, fetchImpl: f });
  assert.equal(r.spend, 3.5);
  assert.equal(r.items[0].label, 'llama-v4');
});

test('xai: a positive balance value (money owed) shows no credit', () => {
  assert.equal(xai.parseBalance({ total: { val: '-2500' } }), 25);
  assert.equal(xai.parseBalance({ total: { val: '300' } }), 0);
});
