'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { fakeFetch } = require('./helpers');
const anthropic = require('../src/providers/anthropic');
const openai = require('../src/providers/openai');
const xai = require('../src/providers/xai');

const start = new Date('2026-12-01T00:00:00Z');
const end = new Date('2026-12-12T09:00:00Z');

test('anthropic: analytics endpoint, cents to dollars, groups by model, pages', async () => {
  const f = fakeFetch((url, init, n) => {
    assert.match(url, /\/v1\/organizations\/analytics\/cost\?/);
    assert.match(url, /group_by%5B%5D=model/);
    assert.match(url, /time_bucket_width=1d/);
    assert.equal(init.headers['anthropic-beta'], 'analytics-usage-cost-2026-08-24');
    assert.equal(init.headers.Authorization, 'Bearer sk-ant-admin-test');
    if (n === 1)
      return { body: { data: [{ starting_at: '2026-12-01T00:00:00Z', cost: { amount: '1234.5' }, group: { model: 'claude-opus-5-5' } }], has_more: true, next_page: 'p2' } };
    assert.match(url, /page=p2/);
    return { body: { data: [{ starting_at: '2026-12-02T00:00:00Z', cost: { amount: '500' }, group: { model: null } }], has_more: false, next_page: null } };
  });
  const r = await anthropic.fetchUsage({ key: 'sk-ant-admin-test', start, end, fetchImpl: f });
  assert.equal(r.spend, 17.345);
  assert.deepEqual(r.items.map((i) => i.label), ['claude-opus-5-5', 'Other (tools, search…)']);
  assert.equal(r.daily.length, 2);
});

test('anthropic: retries with x-api-key after a 401 on Bearer', async () => {
  const f = fakeFetch((url, init) => {
    if (init.headers.Authorization) return { status: 401, body: { error: { message: 'invalid' } } };
    assert.equal(init.headers['x-api-key'], 'k');
    return { body: { data: [], has_more: false } };
  });
  const r = await anthropic.fetchUsage({ key: 'k', start, end, fetchImpl: f });
  assert.equal(r.spend, 0);
});

test('anthropic: falls back to the legacy cost report when analytics is unavailable', async () => {
  const f = fakeFetch((url) => {
    if (url.includes('/analytics/cost')) return { status: 400, body: { error: { message: 'not available' } } };
    assert.match(url, /cost_report\?/);
    return {
      body: {
        data: [{ starting_at: '2026-12-01T00:00:00Z', results: [{ amount: '250', description: 'Claude Sonnet 5.5 Usage - Output Tokens', model: null }] }],
        has_more: false,
      },
    };
  });
  const r = await anthropic.fetchUsage({ key: 'k', start, end, fetchImpl: f });
  assert.equal(r.spend, 2.5);
  assert.equal(r.items[0].label, 'Claude Sonnet 5.5');
});

test('anthropic: split by workspace uses workspace names when available', async () => {
  const f = fakeFetch((url) => {
    if (url.includes('/workspaces')) return { body: { data: [{ id: 'wrkspc_1', name: 'SHIROFES bot' }], has_more: false } };
    assert.match(url, /group_by%5B%5D=workspace_id/);
    return { body: { data: [
      { starting_at: '2026-12-01T00:00:00Z', cost: { amount: '100' }, group: { workspace_id: 'wrkspc_1' } },
      { starting_at: '2026-12-01T00:00:00Z', cost: { amount: '300' }, group: { workspace_id: null } },
    ], has_more: false } };
  });
  const r = await anthropic.fetchUsage({ key: 'k', options: { breakdown: 'project' }, start, end, fetchImpl: f });
  assert.deepEqual(r.items.map((i) => i.label), ['Default workspace', 'SHIROFES bot']);
});

test('anthropic: long credit windows are split into 31-day requests', async () => {
  const f = fakeFetch(() => ({ body: { data: [], has_more: false } }));
  await anthropic.fetchUsage({ key: 'k', start: new Date('2026-09-01T00:00:00Z'), end, fetchImpl: f });
  assert.equal(f.calls.length, 4);
});

test('openai: costs endpoint, USD values, model from line item, paging', async () => {
  const f = fakeFetch((url, init, n) => {
    assert.match(url, /^https:\/\/api\.openai\.com\/v1\/organization\/costs\?/);
    assert.match(url, /start_time=1796083200/);
    assert.match(url, /group_by=line_item/);
    assert.equal(init.headers.Authorization, 'Bearer sk-admin-x');
    if (n === 1)
      return { body: { data: [{ start_time: 1796083200, results: [{ amount: { value: 1.25, currency: 'usd' }, line_item: 'gpt-6.2, input_tokens' }, { amount: { value: 0.75, currency: 'usd' }, line_item: 'gpt-6.2, output_tokens' }] }], has_more: true, next_page: 'n2' } };
    return { body: { data: [{ start_time: 1796169600, results: [{ amount: { value: 0.5 }, line_item: null }] }], has_more: false } };
  });
  const r = await openai.fetchUsage({ key: 'sk-admin-x', start, end, fetchImpl: f });
  assert.equal(r.spend, 2.5);
  assert.deepEqual(r.items, [{ label: 'gpt-6.2', usd: 2 }, { label: 'Other', usd: 0.5 }]);
  assert.deepEqual(r.daily.map((d) => d.date), ['2026-12-01', '2026-12-02']);
});

test('openai: split by project shows project names', async () => {
  const f = fakeFetch((url) => {
    if (url.includes('/organization/projects')) return { body: { data: [{ id: 'proj_a', name: 'kakoGENZAI' }], has_more: false } };
    assert.match(url, /group_by=project_id/);
    return { body: { data: [{ start_time: 1796083200, results: [{ amount: { value: 3 }, project_id: 'proj_a' }] }], has_more: false } };
  });
  const r = await openai.fetchUsage({ key: 'k', options: { breakdown: 'project' }, start, end, fetchImpl: f });
  assert.equal(r.items[0].label, 'kakoGENZAI');
});

test('openai: a rejected key gives a readable message without the key in it', async () => {
  const f = fakeFetch(() => ({ status: 401, body: { error: { message: 'Incorrect API key provided' } } }));
  await assert.rejects(openai.fetchUsage({ key: 'sk-secret-123', start, end, fetchImpl: f }), (e) => {
    assert.match(e.message, /admin/i);
    assert.doesNotMatch(e.message, /sk-secret-123/);
    return true;
  });
});

test('xai: finds the team, reads usage in USD and the prepaid balance', async () => {
  const f = fakeFetch((url, init) => {
    if (url.endsWith('/auth/management-keys/validation')) return { body: { scope: 'SCOPE_TEAM', scopeId: 'team-1' } };
    if (url.endsWith('/v1/billing/teams/team-1/usage')) {
      const body = JSON.parse(init.body);
      assert.equal(init.method, 'POST');
      assert.equal(body.analyticsRequest.values[0].name, 'usd');
      assert.equal(body.analyticsRequest.timeRange.startTime, '2026-12-01 00:00:00');
      return { body: { timeSeries: [{ group: ['grok-5'], groupLabels: ['grok-5'], dataPoints: [{ timestamp: '2026-12-01T00:00:00Z', values: [1.5] }, { timestamp: '2026-12-02T00:00:00Z', values: [2] }] }] } };
    }
    if (url.endsWith('/prepaid/balance')) return { body: { total: { val: '-1842' } } };
    throw new Error('unexpected ' + url);
  });
  const r = await xai.fetchUsage({ key: 'xai-m', gauge: { mode: 'credits', source: 'api' }, start, end, fetchImpl: f });
  assert.equal(r.spend, 3.5);
  assert.equal(r.balance, 18.42);
  assert.equal(r.items[0].label, 'grok-5');
});

test('xai: asks for the team ID when it cannot be found', async () => {
  const f = fakeFetch(() => ({ status: 404, body: {} }));
  await assert.rejects(xai.fetchUsage({ key: 'xai-m', start, end, fetchImpl: f }), /Team ID/);
});

test('missing keys give a setup hint, not a crash', async () => {
  await assert.rejects(anthropic.fetchUsage({ key: null, start, end }), /Settings/);
  await assert.rejects(openai.fetchUsage({ key: '', start, end }), /Settings/);
});

test('anthropic: with credits, also reads each day’s cost per product', async () => {
  const f = fakeFetch((url) => {
    if (/group_by%5B%5D=product/.test(url)) {
      return { body: { data: [
        { starting_at: '2026-12-01T00:00:00Z', cost: { amount: '800' }, group: { product: 'messages_api' } },
        { starting_at: '2026-12-01T00:00:00Z', cost: { amount: '300' }, group: { product: 'claude_code' } },
      ], has_more: false } };
    }
    return { body: { data: [{ starting_at: '2026-12-01T00:00:00Z', cost: { amount: '1200' }, group: { model: 'claude-opus-5-5' } }], has_more: false } };
  });
  const r = await anthropic.fetchUsage({ key: 'k', start, end, gauge: { mode: 'credits' }, fetchImpl: f });
  assert.equal(r.spend, 12);
  const by = r.daily[0].by;
  assert.equal(by.messages_api, 8);
  assert.equal(by.claude_code, 3);
  assert.ok(Math.abs(by.null - 1) < 1e-9); // the part the split missed
});

test('anthropic: no product calls in spend mode, and a failed product call keeps the totals', async () => {
  let productCalls = 0;
  const f = fakeFetch((url) => {
    if (/group_by%5B%5D=product/.test(url)) { productCalls++; return { status: 500, body: { error: { message: 'boom' } } }; }
    return { body: { data: [{ starting_at: '2026-12-01T00:00:00Z', cost: { amount: '1200' }, group: { model: 'm' } }], has_more: false } };
  });
  const a = await anthropic.fetchUsage({ key: 'k', start, end, gauge: { mode: 'spend' }, fetchImpl: f });
  assert.equal(productCalls, 0);
  assert.equal(a.daily[0].by, undefined);
  const b = await anthropic.fetchUsage({ key: 'k', start, end, gauge: { mode: 'credits' }, fetchImpl: f });
  assert.ok(productCalls >= 1);
  assert.equal(b.spend, 12);
  assert.equal(b.daily[0].by, undefined);
});
