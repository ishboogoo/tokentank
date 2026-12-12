'use strict';
// OpenAI — needs an Admin key (sk-admin-...).
// GET https://api.openai.com/v1/organization/costs  (amount.value in USD)
// Docs: https://developers.openai.com/api/reference/resources/organization/subresources/audit_logs/methods/get_costs
// OpenAI documents no credit-balance endpoint for admin keys, so "credits" mode is manual here.

const { requestJSON, qs, ApiError } = require('./http');
const { ymd } = require('../core/periods');
const { aggregate } = require('../core/aggregate');

function labelFromLineItem(li) {
  if (!li) return 'Other';
  // e.g. "gpt-6.2-astra, input_tokens" -> "gpt-6.2-astra"
  return li.split(',')[0].trim() || li;
}

const GROUP = { model: 'line_item', project: 'project_id', key: 'api_key_id' };

async function projectNames(fetchImpl, key) {
  // Best effort: turn project IDs into names. Falls back to IDs on any error.
  const names = new Map();
  try {
    let after = null;
    do {
      const url = 'https://api.openai.com/v1/organization/projects?' + qs({ limit: 100, after, include_archived: true });
      const data = await requestJSON(fetchImpl, url, { headers: { Authorization: `Bearer ${key}` } });
      for (const p of data?.data || []) if (p.id) names.set(p.id, p.name || p.id);
      after = data?.has_more ? data.last_id : null;
    } while (after);
  } catch {
    /* names stay as IDs */
  }
  return names;
}

async function fetchUsage({ key, options = {}, start, end, fetchImpl = fetch }) {
  if (!key) throw new ApiError('Add your OpenAI Admin key in Settings.', 0);
  const breakdown = options.breakdown || 'model';
  const field = GROUP[breakdown] || 'line_item';
  const names = breakdown === 'project' ? await projectNames(fetchImpl, key) : new Map();
  const label = (r) => {
    if (field === 'line_item') return labelFromLineItem(r.line_item);
    if (field === 'project_id') return r.project_id ? names.get(r.project_id) || r.project_id : 'Default project';
    return r.api_key_id || 'No key (other)';
  };
  const rows = [];
  let page = null;
  do {
    const url =
      'https://api.openai.com/v1/organization/costs?' +
      qs({
        start_time: Math.floor(start.getTime() / 1000),
        end_time: Math.ceil(end.getTime() / 1000),
        bucket_width: '1d',
        group_by: [field],
        limit: 180,
        page,
      });
    const data = await requestJSON(fetchImpl, url, {
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    });
    for (const b of data?.data || []) {
      const date = b.start_time ? ymd(b.start_time * 1000) : null;
      for (const r of b.results || []) {
        rows.push({ label: label(r), usd: Number(r.amount?.value || 0), date });
      }
    }
    page = data?.has_more ? data.next_page : null;
  } while (page);
  return aggregate(rows);
}

module.exports = { fetchUsage, labelFromLineItem };
