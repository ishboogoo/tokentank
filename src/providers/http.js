'use strict';
// Small fetch wrapper: timeout, JSON parsing, and friendly errors.
// It never puts the key into an error message or a log.

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function friendly(status, body) {
  const detail =
    (body && (body.error?.message || body.message || body.error || body.code)) || '';
  const tail = typeof detail === 'string' && detail ? ` (${detail.slice(0, 160)})` : '';
  if (status === 401) return 'Key was rejected. Check it is an admin / management key.' + tail;
  if (status === 403) return 'Key has no permission to read billing.' + tail;
  if (status === 404) return 'Endpoint not found for this key.' + tail;
  if (status === 429) return 'Rate limited by the vendor. Will retry on next refresh.';
  if (status >= 500) return 'Vendor API is having trouble right now.';
  return require('../i18n').T('Request failed ({status})', { status }) + tail;
}

async function requestJSON(fetchImpl, url, { method = 'GET', headers = {}, body, timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers,
      body: body == null ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ApiError(e.name === 'AbortError' ? 'Timed out reaching the vendor.' : 'Could not reach the vendor (offline?).', 0);
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) throw new ApiError(friendly(res.status, data), res.status);
  return data;
}

function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null) continue;
    if (Array.isArray(v)) v.forEach((x) => p.append(k, x));
    else p.append(k, String(v));
  }
  return p.toString();
}

module.exports = { ApiError, requestJSON, qs };
