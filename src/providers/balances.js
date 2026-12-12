'use strict';
// Platforms whose API gives a remaining balance (and sometimes a quota)
// rather than spend over time. Each needs only one key.
//
//  OpenRouter  GET https://openrouter.ai/api/v1/credits          management key
//              -> { data: { total_credits, total_usage } } in USD
//  DeepSeek    GET https://api.deepseek.com/user/balance          normal API key
//              -> { balance_infos: [{ currency, total_balance, granted_balance, topped_up_balance }] }
//  Kimi        GET https://api.moonshot.ai/v1/users/me/balance    normal API key
//              -> { data: { available_balance, voucher_balance, cash_balance } } in USD
//  ElevenLabs  GET https://api.elevenlabs.io/v1/user/subscription  normal API key (xi-api-key header)
//              -> { character_count, character_limit, next_character_count_reset_unix, tier, ... }
// Sources: each vendor's API reference (checked December 2026), see README.

const { requestJSON, ApiError } = require('./http');
const { aggregate } = require('../core/aggregate');

function needKey(key, name) {
  if (!key) throw new ApiError(`Add your ${name} key in Settings.`, 0);
}

const openrouter = {
  async fetchUsage({ key, fetchImpl = fetch }) {
    needKey(key, 'OpenRouter management');
    const data = await requestJSON(fetchImpl, 'https://openrouter.ai/api/v1/credits', {
      headers: { Authorization: `Bearer ${key}` },
    });
    const total = Number(data?.data?.total_credits) || 0;
    const used = Number(data?.data?.total_usage) || 0;
    return aggregate([], { balance: Math.max(0, total - used), note: `${fmt(used)} used of ${fmt(total)} bought, all time.` });
  },
};

const deepseek = {
  async fetchUsage({ key, fetchImpl = fetch }) {
    needKey(key, 'DeepSeek');
    const data = await requestJSON(fetchImpl, 'https://api.deepseek.com/user/balance', {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    });
    const infos = data?.balance_infos || [];
    // Prefer USD if the account has it, otherwise the first currency (often CNY).
    const b = infos.find((x) => x.currency === 'USD') || infos[0];
    if (!b) return aggregate([], { balance: 0, note: 'No balance found.' });
    const granted = Number(b.granted_balance) || 0;
    const r = aggregate([], {
      balance: Number(b.total_balance) || 0,
      note: granted ? `Includes ${b.currency} ${granted.toFixed(2)} of granted (free) balance.` : null,
    });
    r.currency = b.currency || 'USD';
    if (data && data.is_available === false) r.note = 'DeepSeek says the balance is not enough to make calls.';
    return r;
  },
};

const kimi = {
  async fetchUsage({ key, fetchImpl = fetch }) {
    needKey(key, 'Kimi');
    const data = await requestJSON(fetchImpl, 'https://api.moonshot.ai/v1/users/me/balance', {
      headers: { Authorization: `Bearer ${key}` },
    });
    const d = data?.data || {};
    const voucher = Number(d.voucher_balance) || 0;
    return aggregate([], {
      balance: Number(d.available_balance) || 0,
      note: voucher ? `Includes ${fmt(voucher)} of vouchers.` : null,
    });
  },
};

const elevenlabs = {
  async fetchUsage({ key, fetchImpl = fetch }) {
    needKey(key, 'ElevenLabs');
    const d = await requestJSON(fetchImpl, 'https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': key },
    });
    const r = aggregate([], { note: d?.tier ? `Plan: ${d.tier}` : null });
    r.quota = {
      used: Number(d?.character_count) || 0,
      limit: Number(d?.character_limit) || 0,
      unit: 'credits',
      resetsAt: d?.next_character_count_reset_unix ? new Date(d.next_character_count_reset_unix * 1000).toISOString() : null,
    };
    const over = Number(d?.current_overage?.amount);
    if (over > 0) r.spend = over; // money only when you go past the plan
    return r;
  },
};

function fmt(n) {
  return `$${Number(n).toFixed(2)}`;
}

module.exports = { openrouter, deepseek, kimi, elevenlabs };
