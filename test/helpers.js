'use strict';
// A fake fetch that records requests and answers from a list of handlers.
function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const out = await handler(String(url), init, calls.length);
    const status = out.status || 200;
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(out.body ?? {}) };
  };
  fn.calls = calls;
  return fn;
}
module.exports = { fakeFetch };
