'use strict';
// Settings and history live in plain JSON in the app's own folder
// (%APPDATA%\Tokentank on Windows). No keys are ever written here.
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  version: 2,
  refreshMinutes: 15,
  alwaysOnTop: true,
  launchAtLogin: true,
  autoUpdate: true,
  firstRunDone: false,
  hideTipShown: false,
  language: 'auto', // auto (the computer's language) | en | ja
  detail: 'standard', // minimal | standard | detailed (applies to new platforms)
  currency: { code: 'USD', rate: 1 },
  opacity: 0.94,
  collapsed: false,
  alerts: { limits: true, spikes: true, expiry: true, expiryDays: 7, spikeFactor: 3, spikeMinPerHour: 1, waste: true, budgets: true },
  platforms: [], // added from the setup screen
  subscriptions: [], // flat monthly plans counted in the total: { name, amount, currency }
  window: null,
};

// kind comes from the platform type: 'balance' types read money left from the
// vendor, 'quota' types read an allowance; both start with a draining gauge.
function platform(id, type, name, options = {}, kind = 'spend') {
  const gauge =
    kind === 'balance'
      ? { mode: 'credits', limit: null, source: 'api', apiStartAmount: null, grants: [] }
      : { mode: kind === 'quota' ? 'quota' : 'spend', limit: null, source: 'manual', apiStartAmount: null, grants: [] };
  return {
    id,
    type,
    name,
    enabled: false,
    expanded: false,
    options: { breakdown: 'model', ...options },
    gauge,
    budgets: [], // { by, label, amount, period }
    show: { gauge: true, forecast: true, burn: false, breakdown: true, chart: true, daysLeft: true },
  };
}

const PRESETS = {
  minimal: { gauge: true, forecast: false, burn: false, breakdown: false, chart: false, daysLeft: false },
  standard: { gauge: true, forecast: true, burn: false, breakdown: true, chart: true, daysLeft: true },
  detailed: { gauge: true, forecast: true, burn: true, breakdown: true, chart: true, daysLeft: true },
};

function merge(base, over) {
  if (Array.isArray(base) || Array.isArray(over)) return over ?? base;
  if (base && typeof base === 'object' && over && typeof over === 'object') {
    const out = { ...base };
    for (const k of Object.keys(over)) out[k] = merge(base[k], over[k]);
    return out;
  }
  return over === undefined ? base : over;
}

// Bring settings from older versions forward. Runs on every start; each step
// only touches data written before it existed.
function migrate(data, from) {
  if (from < 2) {
    // 0.3.6: credits can cover only some products. A free credit on Claude
    // (one with a "received" date) is almost always the plan's monthly API
    // credit, which Claude Code can't use; bought credits cover everything.
    const { PRODUCTS } = require('./core/credits');
    for (const p of data.platforms) {
      if (p.type !== 'anthropic') continue;
      for (const g of p.gauge?.grants || []) {
        if (g.received && !g.repeat && !Array.isArray(g.covers)) g.covers = [...PRODUCTS.anthropic.api];
      }
    }
  }
  data.version = DEFAULTS.version;
  return data;
}

class Store {
  constructor(dir, { readOnly = false } = {}) {
    this.readOnly = readOnly; // demo mode: never touch your real files
    this.file = path.join(dir, 'settings.json');
    this.historyFile = path.join(dir, 'history.json');
    this.cacheFile = path.join(dir, 'cache.json');
    this.data = this.read(this.file, {});
    this.data = merge(DEFAULTS, this.data);
    this.data.platforms = this.data.platforms.map((p) => merge(platform(p.id, p.type, p.name), p));
    migrate(this.data, this.read(this.file, {}).version || 1);
    this.history = this.read(this.historyFile, {});
  }
  read(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  }
  write(file, obj) {
    if (this.readOnly) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, file);
  }
  get() {
    return this.data;
  }
  set(next) {
    this.data = merge(DEFAULTS, next);
    this.write(this.file, this.data);
    return this.data;
  }
  patch(partial) {
    return this.set(merge(this.data, partial));
  }
  // Spend snapshots for burn-rate, kept for 2 days per platform+range.
  addSample(id, rangeKey, spend, t = Date.now()) {
    const h = this.history[id] && this.history[id].range === rangeKey ? this.history[id] : { range: rangeKey, samples: [], sent: {} };
    h.samples.push({ t, spend });
    h.samples = h.samples.filter((s) => s.t > t - 2 * 24 * 3600 * 1000).slice(-500);
    this.history[id] = h;
    this.write(this.historyFile, this.history);
    return h.samples;
  }
  // Last numbers shown, so the widget isn't empty for a few seconds at launch.
  // Holds only amounts and labels, never keys.
  readCache() {
    const c = this.read(this.cacheFile, {});
    for (const v of Object.values(c)) if (v) v.error = null;
    return c;
  }
  writeCache(latest) {
    this.write(this.cacheFile, latest);
  }
  sent(id) {
    return (this.history[id] && this.history[id].sent) || {};
  }
  markSent(id, key, day) {
    if (!this.history[id]) return;
    this.history[id].sent = { ...(this.history[id].sent || {}), [key]: day };
    this.write(this.historyFile, this.history);
  }
}

module.exports = { migrate, Store, DEFAULTS, PRESETS, platform, merge };
