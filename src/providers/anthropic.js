'use strict';
// Claude (Anthropic) — needs an Admin API key (sk-ant-admin...).
// Primary:  GET /v1/organizations/analytics/cost   (beta, amounts in fractional cents)
// Fallback: GET /v1/organizations/cost_report      (legacy, amounts in cents)
// Docs: https://platform.claude.com/docs/en/api/admin/cost_report
// No credit-balance endpoint is documented, so "credits" mode is manual here.

const { requestJSON, qs, ApiError } = require('./http');
const { chunks, ymd } = require('../core/periods');
const { aggregate } = require('../core/aggregate');

const BASE = 'https://api.anthropic.com';
const VERSION = '2026-10-21';
const ANALYTICS_BETA = 'analytics-usage-cost-2026-08-24';
const EARLIEST = new Date('2026-01-01T00:00:00Z'); // analytics data starts here

function headerSets(key) {
  // Current docs show a Bearer token; older docs used x-api-key. Try both.
  return [
    { Authorization: `Bearer ${key}` },
    { 'x-api-key': key },
  ];
}

async function getWithAuth(fetchImpl, url, key, extraHeaders, state) {
  const sets = headerSets(key);
  const order = state.auth != null ? [state.auth] : [0, 1];
  let lastErr;
  for (const i of order) {
    try {
      const data = await requestJSON(fetchImpl, url, {
        headers: { 'anthropic-version': VERSION, ...extraHeaders, ...sets[i] },
      });
      state.auth = i;
      return data;
    } catch (e) {
      lastErr = e;
      if (e.status !== 401) throw e;
    }
  }
  throw lastErr;
}

const ANALYTICS_GROUP = { model: 'model', project: 'workspace_id', key: 'api_key_id' };

async function workspaceNames(fetchImpl, key, state) {
  // Best effort: turn workspace IDs into names. Falls back to IDs on any error.
  const names = new Map();
  try {
    let after = null;
    do {
      const url = `${BASE}/v1/organizations/workspaces?` + qs({ limit: 100, after_id: after, include_archived: true });
      const data = await getWithAuth(fetchImpl, url, key, {}, state);
      for (const w of data?.data || []) if (w.id) names.set(w.id, w.name || w.id);
      after = data?.has_more ? data.last_id : null;
    } while (after);
  } catch {
    /* names stay as IDs */
  }
  return names;
}

function groupLabel(breakdown, value, names) {
  if (breakdown === 'project') return value ? names.get(value) || value : 'Default workspace';
  if (breakdown === 'key') return value || 'Console / no key';
  return value || 'Other (tools, search…)';
}

async function viaAnalytics(fetchImpl, key, start, end, state, breakdown) {
  const field = ANALYTICS_GROUP[breakdown] || 'model';
  const names = breakdown === 'project' ? await workspaceNames(fetchImpl, key, state) : new Map();
  const rows = [];
  const from = start < EARLIEST ? EARLIEST : start;
  for (const c of chunks(from, end, 31)) {
    let page = null;
    do {
      const url =
        `${BASE}/v1/organizations/analytics/cost?` +
        qs({
          starting_at: c.start.toISOString(),
          ending_at: c.end.toISOString(),
          time_bucket_width: '1d',
          'group_by[]': [field],
          limit: 1000,
          page,
        });
      const data = await getWithAuth(fetchImpl, url, key, { 'anthropic-beta': ANALYTICS_BETA }, state);
      for (const r of data?.data || []) {
        rows.push({
          label: groupLabel(breakdown, r.group?.[field], names),
          usd: Number(r.cost?.amount || 0) / 100,
          date: r.starting_at ? ymd(r.starting_at) : null,
        });
      }
      page = data?.has_more ? data.next_page : null;
    } while (page);
  }
  return rows;
}

function labelFromDescription(d) {
  if (!d) return 'Other';
  // e.g. "Claude Opus 5.5 Usage - Input Tokens" -> "Claude Opus 5.5"
  return d.replace(/\s+Usage\b.*$/i, '').trim() || d;
}

async function viaLegacy(fetchImpl, key, start, end, state, breakdown) {
  const byWorkspace = breakdown === 'project';
  const names = byWorkspace ? await workspaceNames(fetchImpl, key, state) : new Map();
  const rows = [];
  let page = null;
  do {
    const url =
      `${BASE}/v1/organizations/cost_report?` +
      qs({
        starting_at: start.toISOString(),
        ending_at: end.toISOString(),
        bucket_width: '1d',
        'group_by[]': [byWorkspace ? 'workspace_id' : 'description'],
        limit: 31,
        page,
      });
    const data = await getWithAuth(fetchImpl, url, key, {}, state);
    for (const b of data?.data || []) {
      for (const r of b.results || []) {
        rows.push({
          label: byWorkspace
            ? groupLabel('project', r.workspace_id, names)
            : r.model || labelFromDescription(r.description),
          usd: Number(r.amount || 0) / 100,
          date: b.starting_at ? ymd(b.starting_at) : null,
        });
      }
    }
    page = data?.has_more ? data.next_page : null;
  } while (page);
  return rows;
}

// Daily cost per product (API, Batch, Claude Code, Playground, Managed Agents),
// so each credit only pays for what it covers. Returns null when unavailable.
async function productDays(fetchImpl, key, start, end, state) {
  const out = new Map(); // date -> { product: usd }
  const from = start < EARLIEST ? EARLIEST : start;
  try {
    for (const c of chunks(from, end, 31)) {
      let page = null;
      do {
        const url =
          `${BASE}/v1/organizations/analytics/cost?` +
          qs({ starting_at: c.start.toISOString(), ending_at: c.end.toISOString(), time_bucket_width: '1d', 'group_by[]': ['product'], limit: 1000, page });
        const data = await getWithAuth(fetchImpl, url, key, { 'anthropic-beta': ANALYTICS_BETA }, state);
        for (const r of data?.data || []) {
          const usd = Number(r.cost?.amount || 0) / 100;
          if (!r.starting_at || !usd) continue;
          const date = ymd(r.starting_at);
          const product = r.group?.product ?? 'null';
          const day = out.get(date) || {};
          day[product] = (day[product] || 0) + usd;
          out.set(date, day);
        }
        page = data?.has_more ? data.next_page : null;
      } while (page);
    }
  } catch {
    return null;
  }
  return out;
}

async function fetchUsage({ key, options = {}, start, end, gauge, fetchImpl = fetch }) {
  const breakdown = options.breakdown || 'model';
  if (!key) throw new ApiError('Add your Claude Admin API key in Settings.', 0);
  const state = { auth: null };
  let rows;
  let note = null;
  try {
    rows = await viaAnalytics(fetchImpl, key, start, end, state, breakdown);
  } catch (e) {
    // 400/404: analytics not enabled for this org (e.g. HIPAA) -> legacy report.
    if (e.status === 400 || e.status === 404) {
      rows = await viaLegacy(fetchImpl, key, start, end, state, breakdown);
      rows.legacy = true;
      if (breakdown === 'key') note = 'Split by key is not available for this organization; showing by model.';
    } else throw e;
  }
  const result = aggregate(rows, { note });
  // Only credits need the product split; skip the extra calls otherwise.
  if (gauge && gauge.mode === 'credits' && !analyticsUnavailable(rows)) {
    const days = await productDays(fetchImpl, key, start, end, state);
    if (days) {
      for (const d of result.daily) {
        if (!days.has(d.date)) continue;
        const by = { ...days.get(d.date) };
        // Anything the product split misses still has to be paid by some credit.
        const rest = d.usd - Object.values(by).reduce((a, b) => a + b, 0);
        if (rest > 0.005) by.null = (by.null || 0) + rest;
        d.by = by;
      }
    }
  }
  return result;
}
// The legacy report is used when analytics isn't on for the organization.
function analyticsUnavailable(rows) {
  return rows && rows.legacy === true;
}

module.exports = { fetchUsage, labelFromDescription };
