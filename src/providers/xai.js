'use strict';
// xAI (Grok) — needs a Management key (console: Settings > Management Keys)
// and your Team ID. Base URL: https://management-api.x.ai
//   POST /v1/billing/teams/{team}/usage           spend in USD, grouped by description
//   GET  /v1/billing/teams/{team}/prepaid/balance prepaid credit, USD cents
//   GET  /auth/management-keys/validation         finds the Team ID if you leave it blank
// Docs: https://docs.x.ai/developers/rest-api-reference/management/billing

const { requestJSON, ApiError } = require('./http');
const { sqlUTC } = require('../core/periods');
const { aggregate } = require('../core/aggregate');

const BASE = 'https://management-api.x.ai';

// GET /auth/management-keys/validation returns the key's scope; for a team key
// scopeId is the Team ID, so people don't have to look it up.
async function findTeamId(fetchImpl, key) {
  const data = await requestJSON(fetchImpl, `${BASE}/auth/management-keys/validation`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  return (data?.scope === 'SCOPE_TEAM' && data?.scopeId) || data?.teamId || null;
}

function parseUsage(data) {
  const rows = [];
  for (const s of data?.timeSeries || []) {
    const label = (s.groupLabels && s.groupLabels[0]) || (s.group && s.group[0]) || 'Other';
    for (const p of s.dataPoints || []) {
      const v = Array.isArray(p.values) ? p.values[0] : p.value;
      const date = p.timestamp ? String(p.timestamp).slice(0, 10) : null;
      rows.push({ label: String(label), usd: Number(v || 0), date });
    }
  }
  return rows;
}

function parseBalance(data) {
  const val = data?.total?.val;
  if (val == null) return null;
  // xAI's docs: purchases are negative and spending positive, so credit left
  // shows as a negative number of cents ("-1000" = $10 of credit left).
  return Math.max(0, -Number(val)) / 100;
}

async function fetchUsage({ key, options = {}, gauge = {}, start, end, fetchImpl = fetch }) {
  if (!key) throw new ApiError('Add your xAI Management key in Settings.', 0);
  let teamId = (options.teamId || '').trim();
  if (!teamId) {
    try {
      teamId = await findTeamId(fetchImpl, key);
    } catch {
      teamId = null;
    }
    if (!teamId) throw new ApiError('Add your xAI Team ID in Settings (console > Team settings).', 0);
  }
  const team = encodeURIComponent(teamId);
  const usage = await requestJSON(fetchImpl, `${BASE}/v1/billing/teams/${team}/usage`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: {
      analyticsRequest: {
        timeRange: { startTime: sqlUTC(start), endTime: sqlUTC(end), timezone: 'Etc/GMT' },
        timeUnit: 'TIME_UNIT_DAY',
        values: [{ name: 'usd', aggregation: 'AGGREGATION_SUM' }],
        groupBy: [options.breakdown === 'key' ? 'api_key_id' : 'description'],
        filters: [],
      },
    },
  });
  let balance = null;
  let note = options.breakdown === 'project' ? 'xAI has no projects; showing by model.' : null;
  if (gauge.mode === 'credits' && gauge.source === 'api') {
    try {
      balance = parseBalance(
        await requestJSON(fetchImpl, `${BASE}/v1/billing/teams/${team}/prepaid/balance`, {
          headers: { Authorization: `Bearer ${key}` },
        })
      );
    } catch (e) {
      note = 'Could not read prepaid balance: ' + e.message;
    }
  }
  return aggregate(parseUsage(usage), { balance, note });
}

module.exports = { fetchUsage, parseUsage, parseBalance, findTeamId };
