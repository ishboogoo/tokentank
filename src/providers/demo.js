'use strict';
// Made-up numbers so you can try the widget (npm run demo) or take screenshots.
const { aggregate } = require('../core/aggregate');
const { ymd, DAY } = require('../core/periods');

const MODELS = {
  anthropic: [['claude-opus-5-5', 0.55], ['claude-sonnet-5-5', 0.3], ['claude-haiku-5-5', 0.1], ['Web search', 0.05]],
  openai: [['gpt-6.2', 0.6], ['gpt-6.2-mini', 0.25], ['embeddings', 0.15]],
  xai: [['grok-5', 0.7], ['grok-5-mini', 0.3]],
};
const PER_DAY = { anthropic: 3.1, openai: 1.4, xai: 0.6 };

async function fetchUsage({ type, start, end }) {
  if (type === 'openrouter') return aggregate([], { balance: 12.4, note: '$37.60 used of $50.00 bought, all time.' });
  if (type === 'deepseek') return Object.assign(aggregate([], { balance: 86.5 }), { currency: 'CNY' });
  if (type === 'elevenlabs') {
    const r = aggregate([], { note: 'Plan: creator' });
    r.quota = { used: 61200, limit: 100000, unit: 'credits', resetsAt: new Date(Date.now() + 9 * DAY).toISOString() };
    return r;
  }
  const models = MODELS[type];
  if (!models) return aggregate([]);
  const rows = [];
  let seed = type.length * 7;
  for (let t = start.getTime(); t < end.getTime(); t += DAY) {
    seed = (seed * 9301 + 49297) % 233280;
    const day = PER_DAY[type] * (0.4 + (seed / 233280) * 1.2);
    for (const [label, share] of models) rows.push({ label, usd: day * share, date: ymd(t) });
  }
  return aggregate(rows, { balance: type === 'xai' ? 18.42 : null });
}

module.exports = { fetchUsage };
