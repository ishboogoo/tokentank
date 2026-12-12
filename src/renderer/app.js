'use strict';
/* global widget */
// The widget's UI. It never sees an API key: keys go straight to the main
// process to be encrypted, and only "saved / not saved" comes back.

const $ = (sel) => document.querySelector(sel);
const CURRENCIES = ['USD', 'JPY', 'EUR', 'GBP', 'AUD', 'CAD', 'KRW', 'CNY', 'SGD'];
const PRESETS = {
  minimal: { gauge: true, forecast: false, burn: false, breakdown: false, chart: false, daysLeft: false },
  standard: { gauge: true, forecast: true, burn: false, breakdown: true, chart: true, daysLeft: true },
  detailed: { gauge: true, forecast: true, burn: true, breakdown: true, chart: true, daysLeft: true },
};
const OSKIND = /Windows/.test(navigator.userAgent) ? 'win' : /Mac/.test(navigator.userAgent) ? 'mac' : 'other';
// Interface language (see src/i18n). T() translates; N() only marks a string for translation where it's defined.
const { T } = window.I18n;
const N = (s) => s;
const LOCALE = () => window.I18n.locale();
const startsWithOs = () => (OSKIND === 'win' ? T('Open when Windows starts') : OSKIND === 'mac' ? T('Open when your Mac starts') : T('Open when your computer starts'));
// "Claude and OpenAI" / "Claude、OpenAI"
const listOf = (names) => new Intl.ListFormat(LOCALE(), { type: 'conjunction' }).format(names);
// Units a vendor reports (ElevenLabs: credits).
const UNITS = { credits: N('credits'), characters: N('characters') };
const unit = (u) => (UNITS[u] ? T(UNITS[u]) : u);

let S = null; // settings (public copy, no keys)
let U = {}; // latest usage per platform id
let view = 'list'; // list | settings | setup
let tab = 'widget';
const openCards = new Set();
let refreshing = false;
const setupState = {}; // id -> { busy, ok, msg }
const setupDraft = {}; // id -> pasted key, kept only until it is saved, so an error doesn't wipe it
let detailId = null; // platform shown in Settings › Platforms detail

// ---------- tiny DOM helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

const ICONS = {
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  pin: 'M9 4h6l-1 6 4 3H6l4-3-1-6zM12 13v7',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M15 18l-6-6 6-6',
  chev: 'M9 6l6 6-6 6',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  spike: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}
function iconBtn(name, title, onclick, extraClass = '', attrs = {}) {
  return h('button', { class: `icon-btn ${extraClass}`, title, 'aria-label': title, onclick, ...attrs }, icon(name));
}

// ---------- money and time ----------
// Amounts are USD unless a platform reports another currency (e.g. DeepSeek in CNY),
// which is then shown as-is, without the exchange rate.
// short: for headline numbers in a narrow space. Big amounts become $123.5K / ¥12.3M,
// and the full amount goes in the element's tooltip (see fullMoney).
function money(usd, currency, short = false) {
  if (usd == null || !Number.isFinite(usd)) return '—';
  const native = currency && currency !== 'USD';
  const code = native ? currency : S?.currency?.code || 'USD';
  const v = native ? usd : usd * (Number(S?.currency?.rate) || 1);
  const zeroDec = code === 'JPY' || code === 'KRW';
  const limit = zeroDec ? 10000000 : 100000;
  if (short && Math.abs(v) >= limit) {
    try {
      return new Intl.NumberFormat(LOCALE(), { style: 'currency', currency: code, notation: 'compact', maximumFractionDigits: 1 }).format(v);
    } catch { /* fall through to the full amount */ }
  }
  const digits = zeroDec ? 0 : Math.abs(v) >= 1000 ? 0 : 2;
  try {
    return new Intl.NumberFormat(LOCALE(), { style: 'currency', currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  } catch {
    return `${v.toFixed(digits)} ${code}`;
  }
}
function ago(t) {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return T('just now');
  if (m < 60) return T('{n} min ago', { n: m });
  const hrs = Math.round(m / 60);
  return hrs < 48 ? T('{n} h ago', { n: hrs }) : T('{n} days ago', { n: Math.round(hrs / 24) });
}
function days(n) {
  if (n == null) return '';
  if (n < 1) return T('today');
  const d = Math.ceil(n);
  return d === 1 ? T('1 day') : T('{n} days', { n: d });
}
function monthToDate(result) {
  if (!result) return 0;
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  if (!result.daily || !result.daily.length) return result.spend || 0;
  return result.daily.filter((d) => d.date >= first).reduce((a, d) => a + d.usd, 0);
}
function compact(n) {
  return new Intl.NumberFormat(LOCALE(), { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}
const usdOnly = (r) => !r?.currency || r.currency === 'USD';
const KINDS = () => S.types || {};
function isStale(u) {
  return u?.updatedAt && Date.now() - u.updatedAt > 2 * (S.refreshMinutes || 15) * 60000;
}

// ---------- persistence ----------
let saveTimer = null;
function save(now = false) {
  clearTimeout(saveTimer);
  saveTimer = null;
  applyLook();
  // A change made in Settings gets a brief "Saved" once it's stored.
  const fromSettings = view === 'settings';
  const run = async () => {
    saveTimer = null;
    mergeFromApp(await widget.saveSettings(S));
    renderHeader();
    if (fromSettings && view === 'settings') showSaved();
  };
  if (now) return run();
  saveTimer = setTimeout(run, 350);
  return null;
}
// Store whatever is being typed right now (used when leaving Settings).
function flushSave() {
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'SELECT') && a.closest('#settings')) a.blur();
  return saveTimer ? save(true) : Promise.resolve();
}
let savedTimer = null;
function showSaved(text = T('Saved')) {
  let t = document.getElementById('toast');
  if (!t) {
    t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.getElementById('app').append(t);
  }
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => t.classList.remove('show'), 1200);
}
// The app's reply to a save carries fields only it knows (which keys are stored,
// update status). Copy those in, but keep our own objects, so a click handler made
// before the save still changes the live settings and not a stale copy.
const APP_FIELDS = ['keys', 'about', 'secureStorage', 'types', 'demo', 'startStep', 'os', 'systemLocale'];
function mergeFromApp(fresh) {
  if (!fresh) return;
  for (const k of APP_FIELDS) if (k in fresh) S[k] = fresh[k];
  S.alwaysOnTop = fresh.alwaysOnTop;
}
// Pick the interface language (the computer's unless one is chosen in Settings).
// lang on <html> also makes Windows draw kanji with Japanese fonts, not Chinese ones.
function applyLanguage() {
  window.I18n.setLanguage(S.language, S.systemLocale || navigator.language);
  document.documentElement.lang = window.I18n.language();
}
function plat(id) {
  return S.platforms.find((p) => p.id === id);
}
function applyLook() {
  // Only the card's background becomes see-through; text stays fully solid.
  const a = Math.min(1, Math.max(0.75, Number(S.opacity) || 0.94));
  document.documentElement.style.setProperty('--alpha', String(a));
}

// ---------- header ----------
function renderHeader() {
  const enabled = S.platforms.filter((p) => p.enabled);
  const anyData = enabled.some((p) => U[p.id]?.result);
  const title = $('.title');
  const actions = $('#actions');
  if (view === 'history') {
    title.replaceChildren(h('div', { class: 'page' }, iconBtn('back', T('Back (Esc)'), () => setView('list')), h('span', { class: 'page-title' }, T('History'))));
  } else if (view === 'settings') {
    title.replaceChildren(h('div', { class: 'page' }, iconBtn('back', T('Back (Esc)'), () => (detailId ? openDetail(null) : setView('list'))), h('span', { class: 'page-title' }, detailId ? plat(detailId)?.name || T('Settings') : T('Settings'))));
  } else if (view === 'setup') {
    const back = wizBack();
    // The step's own title is the loudest thing on a setup screen, so the bar holds only Back.
    title.replaceChildren(h('div', { class: 'page' }, back ? iconBtn('back', T('Back'), back) : null));
  } else {
    const api = enabled.filter((p) => usdOnly(U[p.id]?.result)).reduce((a, p) => a + monthToDate(U[p.id]?.result), 0);
    const subs = window.Budgets.subscriptionsUSD(S.subscriptions || [], S.currency).total;
    const total = api + subs;
    const hasAny = anyData || subs > 0;
    title.replaceChildren(
      h('span', { class: 'eyebrow' }, subs > 0 ? T('Month + plans') : T('This month')),
      h('span', { class: 'total', 'aria-live': 'polite', title: hasAny ? (subs > 0 ? T('{api} API spend this month plus {subs} in subscriptions', { api: money(api), subs: money(subs) }) : T('{amount} spent this month across all services', { amount: money(total) })) : T('Spent this month across all services') }, hasAny ? money(total, null, true) : '—')
    );
  }
  const btns = [
    view === 'list' && !S.collapsed ? iconBtn('refresh', T('Refresh now'), doRefresh, refreshing ? 'spin' : '') : null,
    view === 'list' && !S.collapsed ? iconBtn('pin', S.alwaysOnTop ? T('Keep on top: on') : T('Keep on top: off'), () => {
      S.alwaysOnTop = !S.alwaysOnTop;
      widget.setOnTop(S.alwaysOnTop);
      renderHeader();
    }, S.alwaysOnTop ? 'on' : '', { 'aria-pressed': String(!!S.alwaysOnTop) }) : null,
    view === 'list' && !S.collapsed ? iconBtn('gear', T('Settings'), () => { detailId = null; setView('settings'); }) : null,
    view === 'list'
      ? iconBtn(S.collapsed ? 'down' : 'up', S.collapsed ? T('Show details') : T('Collapse to one line'), () => {
          S.collapsed = !S.collapsed;
          save();
          render();
        }, '', { 'aria-expanded': String(!S.collapsed) })
      : null,
    iconBtn('close', S.os === 'darwin' ? T('Hide (open it again from the menu bar)') : T('Hide (open it again from the tray, near the clock)'), () => widget.hide()),
  ];
  actions.replaceChildren(...btns.filter(Boolean));
  actions.classList.toggle('keep', view !== 'list' || refreshing);
  document.getElementById('app').classList.toggle('collapsed', !!S.collapsed && view === 'list');
}

async function doRefresh() {
  refreshing = true;
  renderHeader();
  U = await widget.refresh();
  refreshing = false;
  render();
}

function setView(v) {
  if (view === 'settings' && v !== 'settings') flushSave();
  view = v;
  if (v !== 'list') S.collapsed = false;
  render();
}

// ---------- platform rows ----------
function chart(p, daily) {
  const ns = 'http://www.w3.org/2000/svg';
  const last = (daily || []).slice(-14);
  const max = Math.max(...last.map((d) => d.usd), 0.0001);
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'chart');
  svg.setAttribute('viewBox', '0 0 140 32');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', T('Daily spend for the last {n} days, peak {amount}', { n: last.length, amount: money(max) }));
  const w = 140 / 14;
  const today = new Date().toISOString().slice(0, 10);
  last.forEach((d, i) => {
    const r = document.createElementNS(ns, 'rect');
    const hgt = Math.max(1, (d.usd / max) * 30);
    r.setAttribute('x', String((i + 14 - last.length) * w + 1));
    r.setAttribute('y', String(31 - hgt));
    r.setAttribute('width', String(w - 2));
    r.setAttribute('height', String(hgt));
    r.setAttribute('rx', '1.5');
    if (d.date === today) r.setAttribute('class', 'today');
    const t = document.createElementNS(ns, 'title');
    t.textContent = `${d.date}: ${money(d.usd)}`;
    r.append(t);
    svg.append(r);
  });
  const base = document.createElementNS(ns, 'line');
  base.setAttribute('stroke', 'var(--separator)');
  base.setAttribute('x1', '0');
  base.setAttribute('x2', '140');
  base.setAttribute('y1', '31.5');
  base.setAttribute('y2', '31.5');
  svg.append(base);
  return h('div', { class: 'chart-wrap' }, svg, h('div', { class: 'caption' }, h('span', {}, T('{n} days', { n: last.length })), h('span', { class: 'num' }, T('peak {amount}', { amount: money(max) }))));
}

function gaugeBar(p, g, ins) {
  if (!p.show.gauge || !g || g.fraction == null) return null;
  const fill = h('div', { class: 'fill' });
  fill.style.width = `${Math.round(g.fraction * 100)}%`;
  const parts = [];
  if (g.kind === 'spend' && g.limit && p.show.forecast && ins.forecast != null && ins.forecast > g.spend) {
    const ghost = h('div', { class: 'ghost' });
    ghost.style.width = `${Math.min(100, Math.round((ins.forecast / g.limit) * 100))}%`;
    parts.push(ghost);
  }
  parts.push(fill);
  const label =
    g.kind === 'spend'
      ? T('{pct}% of your monthly limit used', { pct: Math.round(g.fraction * 100) })
      : T('{pct}% left', { pct: Math.round(g.fraction * 100) });
  return h('div', { class: 'gauge', role: 'progressbar', 'aria-label': label, 'aria-valuenow': String(Math.round(g.fraction * 100)), 'aria-valuemin': '0', 'aria-valuemax': '100' }, parts);
}

function metaLine(p, u) {
  const g = u?.gauge;
  const ins = u?.insights || {};
  const left = [];
  const right = [];
  if (!g) return null;
  if (p.options?.manual) {
    const d = p.options.manualAsOf ? new Date(p.options.manualAsOf + 'T12:00:00').toLocaleDateString(LOCALE(), { month: 'short', day: 'numeric' }) : null;
    return h('div', { class: 'meta' }, h('span', {}, d ? T('Typed in on {date}', { date: d }) : T('Typed in by you')),
      h('span', { class: 'right' }, h('button', { class: 'link', onclick: () => { tab = 'platforms'; detailId = p.id; setView('settings'); } }, T('Update'))));
  }
  const cur = u.result?.currency;
  if (g.kind === 'quota') {
    left.push(T('{used} of {total} {unit} used', { used: compact(g.used), total: compact(g.total), unit: unit(g.unit) }));
    if (g.resetDays != null) right.push(T('resets in {days}', { days: days(g.resetDays) }));
    return h('div', { class: 'meta' }, h('span', {}, left), h('span', { class: 'right' }, right));
  }
  if (g.kind === 'credits' && g.fromApi && KINDS()[p.type]?.kind === 'balance') {
    left.push(T('balance from {name}', { name: KINDS()[p.type]?.name || T('the vendor') }));
    if (g.total && g.remaining != null && g.total > g.remaining) right.push(T('of {amount}', { amount: money(g.total, cur) }));
    return h('div', { class: 'meta' }, h('span', {}, left), h('span', { class: 'right' }, right));
  }
  if (g.kind === 'spend') {
    left.push(g.limit ? T('of {amount} limit', { amount: money(g.limit) }) : T('this month'));
    if (p.show.forecast && ins.forecast != null)
      right.push(h('span', { class: ins.forecastOverLimit ? 'warn-text' : '' }, T('on pace for {amount}', { amount: money(ins.forecast) })));
  } else if (g.needsSetup) {
    left.push(h('button', { class: 'link', onclick: () => { tab = 'platforms'; detailId = p.id; setView('settings'); } }, T('Add your credits')));
  } else {
    // Credits: lead with what's left of what, and when it runs out; spend comes second.
    if (g.total) left.push(T('of {amount}', { amount: money(g.total, cur, true) }));
    const exp = g.nextExpiry;
    if (exp && exp.daysLeft != null)
      right.push(exp.monthly
        ? T('refills in {days}', { days: days(exp.daysLeft + 1) })
        : h('span', { class: exp.daysLeft <= (S.alerts.expiryDays || 7) ? 'warn-text' : '' }, T('expires in {days}', { days: days(exp.daysLeft) })));
    const second = [T('{amount} spent this month', { amount: money(monthToDate(u.result), cur, true) })];
    // Spend no credit pays for gets a line of its own, so the longer words fit at the default width (issue #15).
    const uncovered = g.overage > 0.005
      ? h('div', { class: 'meta meta-2' }, h('span', { class: 'warn-text', title: T('Billed as usual, because none of the credits you’ve entered pays for it.') },
        T('{amount} not covered by the credits you’ve entered', { amount: money(g.overage, cur, true) })))
      : null;
    if (!uncovered && ins.wouldWaste >= Math.max(1, 0.05 * (ins.expiringAmount || 0)) && ins.daysLeft != null && ins.daysLeft <= 14)
      second.push(h('span', { class: 'warn-text', title: (ins.expiringMonthly ? T('At your current pace, {amount} of “{credit}” is lost when it refills.', { amount: money(ins.wouldWaste, cur), credit: ins.expiringLabel }) : T('At your current pace, {amount} of “{credit}” expires unused.', { amount: money(ins.wouldWaste, cur), credit: ins.expiringLabel })) }, T(' · {amount} may go unused', { amount: money(ins.wouldWaste, cur, true) })));
    return h('div', {}, h('div', { class: 'meta' }, h('span', {}, left), h('span', { class: 'right' }, right)),
      h('div', { class: 'meta meta-2' }, h('span', {}, second)), uncovered);
  }
  return h('div', { class: 'meta' }, h('span', {}, left), h('span', { class: 'right' }, right));
}

function detail(p, u) {
  const out = [];
  const g = u?.gauge;
  const ins = u?.insights || {};
  const r = u?.result;
  const facts = [];
  const fact = (k, v, cls) => facts.push(h('span', { class: 'k' }, k), h('span', { class: `v ${cls || ''}` }, v));
  if (r && g && g.kind === 'quota') {
    fact(T('Used this period'), `${compact(g.used)} ${unit(g.unit)}`);
    fact(T('Plan allowance'), `${compact(g.total)} ${unit(g.unit)}`);
    if (g.resetDays != null) fact(T('Resets in'), days(g.resetDays));
    if (r.spend > 0) fact(T('Charged beyond the plan'), money(r.spend), 'warn-text');
  } else if (r && g) {
    if (g.kind === 'credits' && !g.needsSetup) {
      if (!g.fromApi && g.total != null && g.remaining != null) fact(T('Used from credits'), money(Math.max(0, g.total - g.remaining)));
      if (g.overage > 0.005) fact(T('Not covered by the credits you’ve entered'), money(g.overage), 'warn-text');
      if (p.show.daysLeft && ins.perDayToUseUp != null) fact(T('Daily pace to use them up'), money(ins.perDayToUseUp));
      if (p.show.daysLeft && ins.wouldWaste > 0.005) fact(T('Would go unused at your pace'), money(ins.wouldWaste), 'warn-text');
      if (ins.runsOutInDays != null && Number.isFinite(ins.runsOutInDays)) fact(T('Runs out at your pace in'), days(ins.runsOutInDays));
      if (g.fromApi) fact(T('Balance'), T('from the vendor'));
    } else if (g.kind === 'spend' && p.show.forecast && ins.forecast != null) {
      fact(T('Month-end forecast'), money(ins.forecast), ins.forecastOverLimit ? 'warn-text' : '');
      if (g.limit) fact(T('Monthly limit'), money(g.limit));
    }
    if (p.show.burn) {
      fact(T('Per hour, last 3 h'), ins.burnPerHour != null ? money(ins.burnPerHour) : T('after a few refreshes'), ins.spike ? 'high-text' : '');
      if (ins.baselinePerHour != null) fact(T('Usual per hour'), money(ins.baselinePerHour));
    }
  }
  if (facts.length) out.push(h('div', { class: 'facts' }, facts));
  // With more than one credit, show how each is doing so the split is clear.
  const prods = window.Credits.productsFor(p.type);
  if (g && g.kind === 'credits' && !g.fromApi && ((g.grants || []).length > 1 || (g.grants || []).some((x) => x.monthly || x.covers))) {
    const when = (gr) => (gr.monthly && gr.renews ? T('refills {date}', { date: shortDate(gr.renews) })
      : gr.expires ? (gr.daysLeft < 1 ? T('expires today') : T('expires in {days}', { days: days(gr.daysLeft) })) : T('no expiry'));
    const what = (gr) => (prods && gr.covers ? (gr.covers.includes('claude_code') ? '' : T(' · no Claude Code')) : '');
    out.push(h('div', { class: 'facts grants-list', 'aria-label': T('Credits') },
      g.grants.map((gr) => [
        h('span', { class: 'k' }, gr.label || T('Credit'), h('span', { class: 'sub' }, when(gr) + what(gr))),
        h('span', { class: 'v' }, T('{left} of {total}', { left: money(gr.left, r?.currency), total: money(gr.amount, r?.currency, true) })),
      ]).flat()));
  }
  // Claude Code spend in the period shown, so it's clear which credit paid for it.
  if (prods && g && g.kind === 'credits' && r?.daily?.some((d) => d.by)) {
    const code = r.daily.reduce((a, d) => a + (Number(d.by?.claude_code) || 0), 0);
    if (code > 0.005 && (g.grants || []).some((x) => x.covers && !x.covers.includes('claude_code'))) {
      out.push(h('div', { class: 'facts' },
        h('span', { class: 'k' }, T('Claude Code since {date}', { date: shortDate(u.since || todayYmd()) }),
          h('span', { class: 'sub' }, T('not paid from {credit}', { credit: (g.grants.find((x) => x.covers && !x.covers.includes('claude_code')) || {}).label || T('plan credits') }))),
        h('span', { class: 'v' }, money(code, r?.currency))));
    }
  }
  // Budgets for one key, project or model.
  const bl = r ? window.Budgets.evaluate(p, r).filter((b) => b.active) : [];
  if (bl.length) {
    out.push(h('div', { class: 'facts grants-list', 'aria-label': T('Budgets') },
      bl.map((b) => [
        h('span', { class: 'k' }, b.label, h('span', { class: 'sub' }, b.period === 'week' ? T('budget this week') : T('budget this month'))),
        h('span', { class: `v ${b.level === 'high' ? 'high-text' : b.level === 'warn' ? 'warn-text' : ''}` }, T('{left} of {total}', { left: money(b.spent, r.currency), total: money(Number(b.amount), r.currency, true) })),
      ]).flat()));
  }
  const t = KINDS()[p.type];
  if ((t?.kind === 'spend' || p.options?.manual) && !(g && g.fromApi)) {
    const hasCredits = (p.gauge.grants || []).some((x) => Number(x.amount) > 0 || (x.repeat === 'monthly' && Number(x.total) > 0));
    out.push(h('div', { class: 'card-links' },
      h('button', { class: 'link', onclick: () => startCredits(p, { another: hasCredits }) }, hasCredits ? T('Add another credit') : T('Add credits')),
      g && g.kind === 'credits' && hasCredits ? h('button', { class: 'link', onclick: () => startCredits(p, { match: true }) }, T('Match billing page')) : null,
      g && g.kind === 'credits' ? h('button', { class: 'link', onclick: () => { tab = 'platforms'; detailId = p.id; setView('settings'); } }, T('Edit credits')) : null,
      t.usageUrl ? h('button', { class: 'link', onclick: () => widget.openLink(t.usageUrl) }, `${t.usageLabel || T('Open usage')} ↗`) : null));
  }
  if (p.show.breakdown && r && r.items.length) {
    const top = r.items.slice(0, 5);
    const max = top[0].usd || 1;
    out.push(
      h('div', { class: 'items', role: 'list', 'aria-label': T('Top items') },
        top.map((it) => {
          const bar = h('span');
          bar.style.width = `${Math.max(2, (it.usd / max) * 100)}%`;
          return h('div', { class: 'item', role: 'listitem', title: it.label }, h('span', { class: 'il' }, it.label), h('span', { class: 'iv' }, money(it.usd)), h('div', { class: 'track' }, bar));
        }))
    );
  }
  if (p.show.chart && r && r.daily.length) out.push(chart(p, r.daily));
  if (r?.note) out.push(h('div', { class: 'note' }, r.note));
  return out.length ? h('div', { class: 'detail', id: `detail-${p.id}` }, out) : null;
}

function row(p) {
  const u = U[p.id];
  const g = u?.gauge;
  const ins = u?.insights || {};
  let lvl = g?.level || 'ok';
  if (g?.kind === 'spend' && ins.forecastOverLimit && lvl === 'ok') lvl = 'warn';
  const stale = isStale(u);
  const credits = g?.kind === 'credits' && !g.needsSetup;
  const amount = g?.kind === 'quota'
    ? [compact(g.remaining), h('span', { class: 'unit' }, T('{unit} left', { unit: unit(g.unit) }))]
    : credits
    ? [money(g.remaining, u.result?.currency, true), h('span', { class: 'unit' }, T('left'))]
    : u?.result
    ? money(monthToDate(u.result), u.result?.currency, true)
    : '';
  const fullAmount = g?.kind === 'quota' ? T('{amount} {unit} left', { amount: Math.round(g.remaining).toLocaleString(LOCALE()), unit: unit(g.unit) })
    : credits ? T('{amount} left', { amount: money(g.remaining, u.result?.currency) }) : u?.result ? money(monthToDate(u.result), u.result?.currency) : null;
  const loading = !u?.result && !u?.error;
  const head = h(
    'button',
    {
      class: 'row-head',
      'aria-expanded': String(!!p.expanded),
      'aria-controls': `detail-${p.id}`,
      onclick: () => {
        const live = plat(p.id);
        if (!live) return;
        live.expanded = !live.expanded;
        save();
        renderList();
      },
    },
    h('span', { class: 'name', title: p.name }, p.name),
    ins.spike ? h('span', { class: 'flag', title: T('Spending spike'), 'aria-label': T('Spending spike') }, icon('spike')) : null,
    loading ? h('span', { class: 'skeleton short', style: null }) : h('span', { class: `amt ${stale || u?.error ? 'dim' : ''}`, title: fullAmount }, amount),
    h('span', { class: 'chev' }, icon('chev'))
  );
  const el = h('div', { class: `row level-${lvl} ${p.expanded ? 'open' : ''}`, 'data-id': p.id }, head);
  if (loading) el.append(h('div', { class: 'skeleton' }));
  else {
    const bar = gaugeBar(p, g, ins);
    if (bar) el.append(bar);
    const meta = metaLine(p, u);
    if (meta) el.append(meta);
  }
  if (u?.error) {
    el.append(
      h('div', { class: 'alert', role: 'alert' }, icon('alert'), h('span', { class: 'msg' }, u.error),
        h('button', { class: 'link', onclick: doRefresh }, T('Retry')))
    );
  } else if (stale) {
    el.append(h('div', { class: 'stale' }, T('Not updated since {ago}', { ago: ago(u.updatedAt) })));
  }
  if (p.expanded) {
    const d = detail(p, u);
    if (d) el.append(d);
  }
  return el;
}

function renderList() {
  const list = $('#list');
  const enabled = S.platforms.filter((p) => p.enabled);
  // Services that were added but skipped during setup stay visible here, with a way to finish.
  const waiting = S.platforms.filter(needsKey);
  const connectWaiting = () => startWizard('connect', { queue: waiting.map((p) => p.id), from: { view: 'list' } });
  if (!enabled.length) {
    list.replaceChildren(
      h('div', { class: 'empty' },
        h('span', {}, waiting.length ? (waiting.length > 1 ? T('{names} need a key before numbers can show here.', { names: listOf(waiting.map((p) => p.name)) }) : T('{name} needs a key before numbers can show here.', { name: waiting[0].name })) : T('No AI services connected yet.')),
        h('button', { class: 'btn primary', onclick: waiting.length ? connectWaiting : () => startWizard('pick') }, waiting.length ? T('Connect {name}', { name: waiting[0].name }) : T('Connect a service')))
    );
  } else {
    list.replaceChildren(...enabled.map(row));
    const subsRow = subscriptionsRow();
    if (subsRow) list.append(subsRow);
    const up = S.about?.update || {};
    if (up.status === 'ready' || up.status === 'available') {
      list.append(h('div', { class: 'row pending' },
        h('span', {}, up.status === 'ready' ? T('Version {version} is ready', { version: up.version }) : T('Version {version} is available', { version: up.version })),
        up.status === 'ready'
          ? h('button', { class: 'link', onclick: () => widget.installUpdate() }, T('Restart to update'))
          : h('button', { class: 'link', onclick: () => widget.openLink(`${S.about.releasesUrl}/latest`) }, T('Download'))));
    }
    if (waiting.length) list.append(h('div', { class: 'row pending' },
      h('span', {}, waiting.length > 1 ? T('{n} services aren’t connected yet', { n: waiting.length }) : T('{name} isn’t connected yet', { name: waiting[0].name })),
      h('button', { class: 'link', onclick: connectWaiting }, T('Connect'))));
  }
  const newest = Math.max(0, ...enabled.map((p) => U[p.id]?.updatedAt || 0));
  $('#foot').replaceChildren(
    h('span', {}, refreshing ? T('Updating…') : newest ? T('Updated {ago}', { ago: ago(newest) }) : '',
      enabled.length ? h('span', {}, ' · ', h('button', { class: 'link', onclick: () => setView('history') }, T('History'))) : null),
    S.demo
      ? h('button', { class: 'link', title: T('Leave the sample data and connect your own services'), onclick: () => widget.setPreview(false) }, T('Sample data · Set up mine'))
      : h('span', {}, T('Every {n} min', { n: S.refreshMinutes }))
  );
  fit();
}

// ---------- settings building blocks (inset grouped lists) ----------
let uid = 0;
function sw(checked, onchange, label) {
  return h('label', { class: 'switch' },
    h('input', { type: 'checkbox', role: 'switch', 'aria-label': label || null, checked, onchange: (e) => onchange(e.target.checked) }),
    h('span', { 'aria-hidden': 'true' }));
}
function seg(options, value, onpick, label, inline = true) {
  return h('div', { class: `segmented ${inline ? 'seg-inline' : ''}`, role: 'group', 'aria-label': label || null },
    options.map(([v, text]) => h('button', { 'aria-pressed': String(v === value), onclick: () => onpick(v) }, text)));
}
// Number field that stores as you type (the save itself waits for a short pause).
function num(value, onchange, attrs = {}) {
  const read = (e) => onchange(e.target.value === '' ? null : Number(e.target.value));
  return h('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: value ?? '', ...attrs,
    oninput: (e) => { if (!e.target.validity.badInput) read(e); }, onchange: read });
}
// The one clear way out of a credits page: store everything and show the widget
// with this service open, so the new gauge is right there.
function creditsDone(p) {
  return h('div', { class: 'done-row' }, h('button', { class: 'btn primary', onclick: async () => {
    const live = plat(p.id) || p;
    live.expanded = true;
    flushSave();
    await save(true);
    detailId = null;
    setView('list');
    showSaved();
  } }, T('Done')));
}
// One row: label on the left, control on the right.
function cell(label, control) {
  const id = `f${++uid}`;
  const target = control && (control.matches?.('input,select') ? control : control.querySelector?.('input,select'));
  let lbl;
  if (target) {
    target.id = target.id || id;
    if (!target.getAttribute('aria-label')) target.setAttribute('aria-label', label);
    lbl = h('label', { for: target.id, class: 'lbl' }, label);
  } else lbl = h('span', { class: 'lbl' }, label);
  return h('div', { class: 'cell' }, lbl, control);
}
// A titled group of rows with an optional footnote.
function section(title, rows, footer) {
  return h('div', { class: 'section' },
    title ? h('h3', {}, title) : null,
    h('div', { class: 'list' }, rows.filter(Boolean)),
    footer ? h('p', { class: 'footer' }, footer) : null);
}
function statusText(p) {
  const t = S.types[p.type] || {};
  if (p.options?.manual) return T('Typed in');
  if (t.keyLabel && !S.keys[p.id] && !S.demo) return T('Not connected');
  if (!p.enabled) return T('Off');
  return T('On');
}

// ---------- settings tabs ----------
function widgetTab() {
  return [
    section(T('Detail'), [h('div', { class: 'cell' },
      seg([['minimal', T('Minimal')], ['standard', T('Standard')], ['detailed', T('Detailed')]], S.detail, (v) => {
        S.detail = v;
        S.platforms.forEach((p) => (p.show = { ...PRESETS[v] }));
        save();
        renderSettings();
      }, T('How much to show')))], T('Applies to every service. Fine-tune each one under Services.')),
    section(T('Window'), [
      cell(T('Keep on top of other windows'), sw(S.alwaysOnTop, (v) => { S.alwaysOnTop = v; widget.setOnTop(v); save(); })),
      cell(startsWithOs(), sw(S.launchAtLogin, (v) => { S.launchAtLogin = v; save(); })),
      cell(T('Background opacity'), h('input', { type: 'range', min: '0.75', max: '1', step: '0.01', value: S.opacity, 'aria-label': T('Background see-through'), oninput: (e) => { S.opacity = Number(e.target.value); save(); } })),
    ]),
    section(T('Data'), [
      cell(T('Refresh every'), h('select', { onchange: (e) => { S.refreshMinutes = Number(e.target.value); save(); } },
        [5, 15, 30, 60].map((m) => h('option', { value: m, selected: S.refreshMinutes === m ? 'selected' : null }, T('{n} minutes', { n: m }))))),
      cell(T('Currency'), h('select', { onchange: (e) => { S.currency.code = e.target.value; if (e.target.value === 'USD') S.currency.rate = 1; save(); renderSettings(); } },
        CURRENCIES.map((c) => h('option', { value: c, selected: S.currency.code === c ? 'selected' : null }, c)))),
      S.currency.code !== 'USD' ? cell('1 USD =', num(S.currency.rate, (v) => { S.currency.rate = v || 1; save(); })) : null,
    ], S.currency.code !== 'USD' ? T('Vendors bill in US dollars. Type today’s rate to show {code}; it isn’t fetched automatically.', { code: S.currency.code }) : null),
    section(T('Language'), [cell(T('Language'), h('select', { onchange: (e) => { S.language = e.target.value; applyLanguage(); save(true).then(() => render()); } },
      [['auto', T('System default')], ...window.I18n.LANGUAGES].map(([v, l]) => h('option', { value: v, selected: (S.language || 'auto') === v ? 'selected' : null }, l))))]),
    section(null, [h('button', { class: 'cell tap', onclick: () => startWizard('pick') }, h('span', { class: 'name' }, T('Run setup again')), h('span', { class: 'chev' }, icon('chev')))]),
  ];
}

function servicesTab() {
  if (detailId && plat(detailId)) return platformDetail(plat(detailId));
  detailId = null;
  const rows = S.platforms.map((p) =>
    h('button', { class: 'cell tap', onclick: () => openDetail(p.id) },
      h('span', { class: 'name', title: p.name }, p.name), h('span', { class: 'status' }, statusText(p)), h('span', { class: 'chev' }, icon('chev'))));
  return [
    rows.length
      ? section(T('Your services'), rows)
      : section(T('Your services'), [h('div', { class: 'cell' }, h('span', { class: 'hint' }, T('None yet.')))]),
    section(null, [h('button', { class: 'cell tap', onclick: () => startWizard('pick', { from: { view: 'settings' } }) }, h('span', { class: 'name' }, T('Add a service…')), h('span', { class: 'chev' }, icon('chev')))],
      T('Gemini, Groq, Perplexity, Mistral, Cohere and Muse don’t offer a usage API for a simple key yet. Add them as “Other” and type the numbers in.')),
    subscriptionsSection(),
  ];
}

function openDetail(id) {
  flushSave();
  detailId = id;
  renderSettings();
  $('#settings').scrollTop = 0;
}

function connectionRows(p, t) {
  if (p.options?.manual) {
    const credits = p.gauge.mode === 'credits';
    const today = new Date().toISOString().slice(0, 10);
    return [
      // One "left today" box per credit; typing a new number restarts that credit from today.
      ...(credits
        ? (p.gauge.grants?.length ? p.gauge.grants : [{ label: T('Prepaid credits'), amount: null, asOf: today, expires: null }]).map((gr, i, all) =>
            cell(all.length > 1 ? T('{credit} left (USD)', { credit: gr.label || T('Credit {n}', { n: i + 1 }) }) : T('Credit left (USD)'), num(gr.amount, (v) => {
              const list = p.gauge.grants?.length ? p.gauge.grants : [gr];
              list[i] = { ...list[i], amount: v, asOf: today };
              delete list[i].received;
              p.gauge.grants = list;
              p.options.manualAsOf = today; save();
            })))
        : [cell(T('Spent this month (USD)'), num(p.options.manualSpent, (v) => { p.options.manualSpent = v; p.options.manualAsOf = today; save(); }))]),
      t.billingUrl ? h('button', { class: 'cell tap', onclick: () => widget.openLink(t.billingUrl) }, h('span', { class: 'name' }, `${t.billingLabel || T('Open {name} billing', { name: t.name })} ↗`)) : null,
      t.keyLabel ? h('button', { class: 'cell tap', onclick: () => { setupState[p.id] = { useKey: true }; startWizard('connect', { queue: [p.id], from: { view: 'settings', detailId: p.id } }); } }, h('span', { class: 'name' }, T('Use a management key instead'))) : null,
    ];
  }
  if (!t.keyLabel) {
    return [cell(T('Spent so far (USD)'), num(p.options.manualSpent, (v) => { p.options.manualSpent = v; save(); }))];
  }
  const has = S.keys[p.id];
  return [
    h('div', { class: 'cell' }, h('span', { class: 'lbl' }, t.keyLabel),
      has ? h('span', { class: 'status ok' }, T('Connected')) : h('button', { class: 'link', onclick: () => startWizard('connect', { queue: [p.id], from: { view: 'settings', detailId: p.id } }) }, T('Connect…'))),
    t.teamUrl ? cell(T('Team ID'), h('input', { type: 'text', value: p.options.teamId || '', placeholder: T('Automatic'), onchange: (e) => { p.options.teamId = e.target.value.trim(); save(); } })) : null,
    t.extraField ? cell(t.extraField.label, h('input', { type: 'text', value: p.options[t.extraField.key] || '', placeholder: t.extraField.placeholder || '', onchange: (e) => { p.options[t.extraField.key] = e.target.value.trim(); save(); } })) : null,
    has ? h('button', { class: 'cell tap', onclick: async () => { S = await widget.removeKey(p.id); renderSettings(); } }, h('span', { class: 'name high-text' }, T('Remove key'))) : null,
  ];
}

function gaugeSections(p, t) {
  const g = p.gauge;
  if (t.kind === 'balance') {
    return [section(T('Gauge'), [cell(T('Full tank (account currency)'), num(g.apiStartAmount, (v) => { g.apiStartAmount = v; save(); }, { placeholder: T('Auto') }))],
      T('The balance comes from {name}. The bar drains as you use it.', { name: t.name }))];
  }
  if (t.kind === 'quota') return [section(T('Gauge'), [h('div', { class: 'cell' }, h('span', { class: 'hint' }, T('Your plan allowance and reset date come from {name}.', { name: t.name })))])];
  // Same words as the setup wizard's question.
  const rows = [h('div', { class: 'cell stack' }, h('span', { class: 'lbl' }, T('How do you pay {name}?', { name: t.name })),
    seg([['spend', T('Monthly bill')], ['credits', T('Prepaid credits')]], g.mode, (v) => { g.mode = v; save(); renderSettings(); }, T('How you pay'), false))];
  // Typed-in numbers: the amount lives under Connection, so there's nothing else to set here.
  if (p.options?.manual) {
    return [section(T('Gauge'), [h('div', { class: 'cell stack' }, h('span', { class: 'lbl' }, T('How do you pay {name}?', { name: t.name })),
      seg([['spend', T('Monthly bill')], ['credits', T('Prepaid credits')]], g.mode, (v) => {
        g.mode = v;
        if (v === 'credits') { g.source = 'manual'; g.grants = g.grants?.length ? g.grants : [creditGrant(null, todayYmd(), null, T('Prepaid credits'))]; }
        save(); renderSettings();
      }, T('How you pay'), false))]), g.mode === 'credits' ? creditsDone(p) : null].filter(Boolean);
  }
  const out = [];
  if (g.mode === 'spend') {
    rows.push(cell(T('Monthly limit (USD)'), num(g.limit, (v) => { g.limit = v; save(); }, { placeholder: T('None') })));
    out.push(section(T('Gauge'), rows, T('The bar fills toward your limit and warns at 75% and 90%.')));
    out.push(section(null, [h('button', { class: 'cell tap', onclick: () => startCredits(p) }, h('span', { class: 'name' }, h('span', { class: 'link' }, T('Add credits…'))))],
      T('Got free or prepaid credits? Add them and the bar drains as you use them.')));
  } else {
    if (t.hasBalanceApi) rows.push(cell(T('Balance from {name}', { name: t.name }), sw(g.source === 'api', (v) => { g.source = v ? 'api' : 'manual'; save(); renderSettings(); })));
    out.push(section(T('Gauge'), rows));
    if (!(g.source === 'api' && t.hasBalanceApi)) {
      g.grants = g.grants || [];
      const prods = window.Credits.productsFor(p.type);
      const grants = g.grants.map((gr, i) => {
        const set = (k) => (e) => { gr[k] = e.target.value || null; save(); };
        const setReceived = (e) => { gr.received = e.target.value || todayYmd(); gr.asOf = dayBefore(gr.received); save(); };
        const name = gr.label || T('Credit {n}', { n: i + 1 });
        const lbl = (text) => h('span', { class: 'lbl' }, text);
        const date = (key, label) => h('input', { type: 'date', value: gr[key] || '', 'aria-label': label, oninput: set(key), onchange: set(key) });
        const monthly = gr.repeat === 'monthly';
        const rows = monthly
          ? [lbl(T('Each month (USD)')), num(gr.total, (v) => { gr.total = v; save(); }, { 'aria-label': T('Monthly amount in US dollars') }),
             lbl(T('Refills on')), date('renewOn', T('Next refill date')),
             lbl(T('Left (USD)')), num(gr.amount, (v) => { gr.amount = v; if (v != null) gr.asOf = gr.asOf || todayYmd(); save(); }, { 'aria-label': T('Amount left in US dollars'), placeholder: T('Full') }),
             lbl(T('As of')), date('asOf', T('As of date'))]
          : [...(gr.received
              ? [lbl(T('Amount (USD)')), num(gr.amount, (v) => { gr.amount = v; save(); }, { 'aria-label': T('Credit amount in US dollars') }),
                 lbl(T('Received')), h('input', { type: 'date', value: gr.received, 'aria-label': T('Date received'), oninput: setReceived, onchange: setReceived })]
              : [lbl(T('Amount left (USD)')), num(gr.amount, (v) => { gr.amount = v; save(); }, { 'aria-label': T('Amount left in US dollars') }),
                 lbl(T('As of')), date('asOf', T('As of date'))]),
             lbl(T('Expires')), date('expires', T('Expiry date'))];
        return h('div', { class: 'grant', role: 'group', 'aria-label': name },
          h('div', { class: 'gl' },
            h('input', { type: 'text', value: gr.label || '', placeholder: T('Name, e.g. Monthly API credit'), 'aria-label': T('Credit name'), oninput: set('label'), onchange: set('label') }),
            iconBtn('close', T('Remove {name}', { name }), () => { g.grants.splice(i, 1); save(); renderSettings(); })),
          ...rows,
          lbl(T('Refills every month')), sw(monthly, (v) => {
            if (v) {
              gr.repeat = 'monthly';
              gr.total = gr.total ?? gr.amount;
              gr.renewOn = gr.renewOn || (gr.expires ? new Date(new Date(gr.expires + 'T00:00:00Z').getTime() + 864e5).toISOString().slice(0, 10) : todayYmd());
              delete gr.received;
            } else {
              delete gr.repeat;
              gr.expires = gr.expires || null;
            }
            save(); renderSettings();
          }, T('Refills every month')),
          prods ? lbl(T('Usable in Claude Code')) : null,
          prods ? sw(!Array.isArray(gr.covers) || gr.covers.includes('claude_code'), (v) => { if (v) delete gr.covers; else gr.covers = [...prods.api]; save(); }, T('Usable in Claude Code')) : null);
      });
      if (g.grants.length) grants.push(h('button', { class: 'cell tap', onclick: () => startCredits(p, { match: true }) }, h('span', { class: 'name' }, h('span', { class: 'link' }, T('Match billing page…')))));
      if (t.billingUrl) grants.push(h('button', { class: 'cell tap', onclick: () => widget.openLink(t.billingUrl) }, h('span', { class: 'name' }, `${t.billingLabel || T('Open {name} billing', { name: t.name })} ↗`)));
      if (t.usageUrl) grants.push(h('button', { class: 'cell tap', onclick: () => widget.openLink(t.usageUrl) }, h('span', { class: 'name' }, `${t.usageLabel} ↗`)));
      grants.push(h('button', { class: 'cell tap', onclick: () => { g.grants.push(creditGrant(null, todayYmd(), null, '')); save(); renderSettings(); } },
        h('span', { class: 'name', style: null }, h('span', { class: 'link' }, T('Add credit')))));
      out.push(section(T('Credits'), grants, prods
        ? T('Enter each credit from the billing page. Spend comes off the credit that expires first, and only credits usable in Claude Code pay for Claude Code. Changes save as you type.')
        : T('Enter each credit from the vendor’s billing page. Spend from the day it was received comes off the credit that expires first. Changes save as you type.')));
      out.push(creditsDone(p));
    }
  }
  return out;
}

function showSection(p) {
  const opt = (k, label) => h('label', {}, h('input', { type: 'checkbox', checked: p.show[k], onchange: (e) => { p.show[k] = e.target.checked; save(); } }), label);
  const rows = [h('div', { class: 'checks' }, opt('gauge', T('Bar')), opt('forecast', T('Forecast')), opt('daysLeft', T('Days left')), opt('burn', T('Hourly pace')), opt('breakdown', T('Top items')), opt('chart', T('14-day chart')))];
  if (p.type !== 'manual') {
    rows.push(cell(T('Split by'), h('select', { onchange: (e) => { p.options.breakdown = e.target.value; save(); } },
      [['model', T('Model')], ['project', p.type === 'anthropic' ? T('Workspace') : T('Project')], ['key', T('API key')]]
        .filter(([v]) => !(p.type === 'xai' && v === 'project'))
        .map(([v, l]) => h('option', { value: v, selected: (p.options.breakdown || 'model') === v ? 'selected' : null }, l)))));
  }
  return section(T('Show'), rows);
}

function platformDetail(p) {
  const t = S.types[p.type] || {};
  return [
    section(null, [
      cell(T('Show in widget'), sw(p.enabled, (v) => { p.enabled = v; save(); })),
      cell(T('Name'), h('input', { type: 'text', value: p.name, onchange: (e) => { p.name = e.target.value.slice(0, 40) || p.name; save(); renderHeader(); } })),
    ], t.label),
    section(T('Connection'), connectionRows(p, t)),
    ...gaugeSections(p, t),
    showSection(p),
    budgetSection(p),
    section(null, [h('button', { class: 'cell tap', onclick: async () => { S = await widget.removePlatform(p.id); detailId = null; renderSettings(); } }, h('span', { class: 'name high-text' }, T('Remove service')))]),
  ];
}

function alertsTab() {
  const a = S.alerts;
  return [
    section(T('Limits and credits'), [cell(T('Near a limit or low on credit'), sw(a.limits, (v) => { a.limits = v; save(); }))], T('At 75% and 90% of a limit, and when 25% and 10% of credit is left.')),
    section(T('Expiring credits'), [
      cell(T('Before credits expire'), sw(a.expiry, (v) => { a.expiry = v; save(); })),
      cell(T('Days before'), num(a.expiryDays, (v) => { a.expiryDays = v || 7; save(); })),
      cell(T('Credit that would go unused'), sw(a.waste !== false, (v) => { a.waste = v; save(); })),
    ], T('Unused credit: when, at your current pace, some of a credit would expire or be lost at its monthly refill. Within two weeks of the date, every few days at most.')),
    section(T('Budgets'), [cell(T('At 80% and 100% of a budget'), sw(a.budgets !== false, (v) => { a.budgets = v; save(); }))],
      T('Set budgets for a key, project or model in Settings › Services.')),
    section(T('Spending spikes'), [
      cell(T('When spend per hour jumps'), sw(a.spikes, (v) => { a.spikes = v; save(); })),
      cell(T('Times your usual rate'), num(a.spikeFactor, (v) => { a.spikeFactor = v || 3; save(); })),
      cell(T('At least (USD per hour)'), num(a.spikeMinPerHour, (v) => { a.spikeMinPerHour = v || 1; save(); })),
    ], T('Shown as notifications, once a day at most. Vendors report costs a few hours late, so keep a spend limit in each vendor’s console too.')),
  ];
}

function updateRows() {
  const a = S.about || {};
  const up = a.update || {};
  const busy = up.status === 'checking' || up.status === 'downloading';
  const check = h('button', { class: 'btn', disabled: busy ? true : null, onclick: async () => { mergeFromApp(await widget.checkForUpdates()); renderSettings(); } }, busy ? (up.status === 'downloading' ? T('Downloading…') : T('Checking…')) : T('Check for updates'));
  const action = up.status === 'ready'
    ? h('button', { class: 'btn primary', onclick: () => widget.installUpdate() }, T('Restart to update'))
    : up.status === 'available'
    ? h('button', { class: 'btn primary', onclick: () => widget.openLink(`${a.releasesUrl}/latest`) }, T('Download'))
    : check;
  const status = up.message || (a.canAutoUpdate ? T('Updates download in the background.') : '');
  const rows = [h('div', { class: 'cell stack update-cell' }, h('span', { class: up.status === 'error' ? 'high-text' : '' }, status || T('You have version {version}.', { version: a.version || '?' })), action)];
  rows.push(cell(a.canAutoUpdate ? T('Update automatically') : T('Check automatically'), sw(S.autoUpdate !== false, (v) => { S.autoUpdate = v; save(); })));
  const foot = a.canAutoUpdate
    ? T('New versions install themselves when you restart Tokentank.')
    : T('This copy (zip or portable) can’t update itself. Download the new version when one is out, or install Tokentank once with the installer and later updates install themselves.');
  return section(T('Updates'), rows, foot);
}
function aboutTab() {
  const a = S.about || {};
  return [
    section(null, [h('div', { class: 'about-head' }, h('img', { src: '../../assets/icon.png', alt: '' }),
      h('div', {}, h('div', { class: 'about-name' }, 'Tokentank'), h('div', { class: 'hint' }, T('Version {version}', { version: a.version || '?' }) + (S.demo ? T(' · Demo') : ''))))],
      T('AI spend and credits, always on top. Free and open source under the MIT licence.')),
    updateRows(),
    section(T('Privacy'), [h('div', { class: 'cell' }, h('span', { class: 'hint' }, T('Keys are encrypted on this computer and only sent to each vendor’s own API. No accounts, no tracking, no servers of ours.')))]),
    section(null, [
      h('button', { class: 'cell tap', onclick: () => widget.openLink(a.repoUrl) }, h('span', { class: 'name' }, T('Source code on GitHub')), h('span', { class: 'chev' }, icon('chev'))),
      h('button', { class: 'cell tap', onclick: () => widget.openLink(`${a.repoUrl}/issues`) }, h('span', { class: 'name' }, T('Report a problem')), h('span', { class: 'chev' }, icon('chev'))),
    ]),
  ];
}

function renderSettings() {
  const el = $('#settings');
  const TABS = [['widget', T('General')], ['platforms', T('Services')], ['alerts', T('Alerts')], ['about', T('About')]];
  const tabs = detailId
    ? null
    : h('div', {
        class: 'segmented', role: 'tablist', 'aria-label': T('Settings sections'),
        onkeydown: (e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const i = TABS.findIndex(([k]) => k === tab);
          tab = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
          renderSettings();
          el.querySelector('[aria-selected="true"]').focus();
        },
      }, TABS.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), tabindex: tab === k ? '0' : '-1', onclick: () => { tab = k; detailId = null; renderSettings(); } }, l)));
  const body = tab === 'widget' ? widgetTab() : tab === 'platforms' ? servicesTab() : tab === 'alerts' ? alertsTab() : aboutTab();
  const scroll = el.scrollTop;
  el.replaceChildren(...[tabs, h('div', { role: 'tabpanel' }, body)].filter(Boolean));
  el.scrollTop = scroll;
  renderHeader();
  fit();
}

// ---------- subscriptions ----------
// Flat monthly plans (Claude Max, ChatGPT Plus and so on), counted in the total.
function subCurrencies() {
  return [...new Set(['USD', S.currency.code || 'USD'])];
}
function subscriptionsRow() {
  const subs = (S.subscriptions || []).filter((x) => Number(x.amount) > 0);
  if (!subs.length) return null;
  const { total, skipped } = window.Budgets.subscriptionsUSD(subs, S.currency);
  return h('button', { class: 'row subs', onclick: () => { tab = 'platforms'; detailId = null; setView('settings'); requestAnimationFrame(() => document.getElementById('subs-section')?.scrollIntoView({ block: 'start' })); } },
    h('span', { class: 'subs-text' },
      h('span', { class: 'name' }, T('Subscriptions')),
      h('span', { class: 'sub' }, subs.map((x) => x.name || T('Plan')).join(T(', ')) + (skipped ? T(' · {n} not counted (other currency)', { n: skipped }) : ''))),
    h('span', { class: 'amount' }, money(total, null, true), h('span', { class: 'unit' }, T(' a month'))));
}
function subscriptionsSection() {
  S.subscriptions = S.subscriptions || [];
  const rows = S.subscriptions.map((x, i) => h('div', { class: 'grant', role: 'group', 'aria-label': x.name || T('Subscription {n}', { n: i + 1 }) },
    h('div', { class: 'gl' },
      h('input', { type: 'text', value: x.name || '', placeholder: T('e.g. {example}', { example: 'Claude Max' }), 'aria-label': T('Subscription name'), oninput: (e) => { x.name = e.target.value.slice(0, 40); save(); }, onchange: () => renderHeader() }),
      iconBtn('close', x.name ? T('Remove {name}', { name: x.name }) : T('Remove subscription'), () => { S.subscriptions.splice(i, 1); save(); renderSettings(); })),
    h('span', { class: 'lbl' }, T('Each month')),
    h('div', { class: 'money-in' },
      num(x.amount, (v) => { x.amount = v; save(); }, { 'aria-label': T('Monthly price') }),
      h('select', { 'aria-label': T('Currency'), onchange: (e) => { x.currency = e.target.value; save(); } },
        subCurrencies().map((c) => h('option', { value: c, selected: (x.currency || 'USD') === c ? 'selected' : null }, c))))));
  rows.push(h('button', { class: 'cell tap', onclick: () => { S.subscriptions.push({ name: '', amount: null, currency: S.currency.code || 'USD' }); save(); renderSettings(); requestAnimationFrame(() => { const all = $('#settings').querySelectorAll('#subs-section .grant input[type="text"]'); all[all.length - 1]?.focus(); }); } },
    h('span', { class: 'name' }, h('span', { class: 'link' }, T('Add subscription')))));
  const sec = section(T('Subscriptions'), rows, T('Flat monthly plans, such as Claude Max, ChatGPT Plus or SuperGrok. Type what you pay; the full amount counts in this month’s total.') + (S.currency.code !== 'USD' ? T(' Amounts in {code} use the rate in General.', { code: S.currency.code }) : ''));
  sec.id = 'subs-section';
  return sec;
}

// ---------- budgets ----------
const SPLIT_NAMES = { model: N('model'), project: N('project'), key: N('API key') };
const splitName = (by) => T(SPLIT_NAMES[by] || SPLIT_NAMES.model);
function budgetSection(p) {
  const t = S.types[p.type] || {};
  if (t.kind !== 'spend' || p.options?.manual) return null;
  p.budgets = p.budgets || [];
  const by = p.options.breakdown || 'model';
  const labels = (U[p.id]?.result?.items || []).map((x) => x.label);
  const rows = p.budgets.map((b, i) => {
    const mine = (b.by || 'model') === by;
    const choices = [...new Set([...(b.label ? [b.label] : []), ...labels])];
    return h('div', { class: 'grant', role: 'group', 'aria-label': b.label ? T('Budget for {name}', { name: b.label }) : T('Budget for an item') },
      h('div', { class: 'gl' },
        mine
          ? h('select', { 'aria-label': T('Which {thing}', { thing: splitName(by) }), onchange: (e) => { b.label = e.target.value; save(); } },
              [h('option', { value: '', disabled: 'disabled', selected: b.label ? null : 'selected' }, T('Choose a {thing}', { thing: splitName(by) })),
               ...choices.map((l) => h('option', { value: l, selected: b.label === l ? 'selected' : null }, l))])
          : h('span', { class: 'name' }, b.label || T('Budget')),
        iconBtn('close', b.label ? T('Remove budget for {name}', { name: b.label }) : T('Remove budget for this item'), () => { p.budgets.splice(i, 1); save(); renderSettings(); })),
      ...(mine
        ? [h('span', { class: 'lbl' }, T('Budget (USD)')), num(b.amount, (v) => { b.amount = v; save(); }, { 'aria-label': T('Budget in US dollars') }),
           h('div', { class: 'span-all' }, seg([['week', T('Per week')], ['month', T('Per month')]], b.period || 'week', (v) => { b.period = v; save(); renderSettings(); }, T('Budget period'), false))]
        : [h('span', { class: 'hint span-all' }, T('Works when Split by is set to {thing}.', { thing: splitName(b.by || 'model') }))]));
  });
  rows.push(h('button', { class: 'cell tap', disabled: labels.length ? null : true, onclick: () => { p.budgets.push({ by, label: labels[0] || '', amount: null, period: 'week' }); save(); renderSettings(); } },
    h('span', { class: 'name' }, h('span', { class: 'link' }, T('Add a budget for a {thing}', { thing: splitName(by) })))));
  return section(T('Budgets'), rows, labels.length
    ? T('A weekly or monthly budget for one {thing}, with an alert at 80% and 100%. Change Split by above to budget a different kind of item.', { thing: splitName(by) }) + (p.type === 'anthropic' ? T(' Claude Code has its own workspace, under Workspace.') : '') + T(' Weeks start on Monday (UTC).')
    : T('Budgets can be set once Tokentank has numbers for this service.'));
}

// ---------- history ----------
let hist = { at: 0, data: null, loading: false, error: null, days: 30 };
async function loadHistory(force = false) {
  if (hist.loading || (!force && hist.data && Date.now() - hist.at < 10 * 60000)) return;
  hist.loading = true;
  hist.error = null;
  if (view === 'history') renderHistory();
  try {
    hist.data = await widget.getHistory(hist.days);
    hist.at = Date.now();
  } catch (e) {
    hist.error = T('Couldn’t load the history. Try again in a minute.');
  }
  hist.loading = false;
  if (view === 'history') renderHistory();
}
function historyDays(data) {
  const days = [];
  const start = new Date(data.start + 'T00:00:00Z').getTime();
  const end = new Date(data.end + 'T00:00:00Z').getTime();
  for (let t = start; t <= end; t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
  const usd = (svc) => (!svc.currency || svc.currency === 'USD');
  return days.map((date) => {
    const parts = data.services.filter((x) => x.daily && usd(x)).map((x) => ({ id: x.id, usd: (x.daily.find((d) => d.date === date) || {}).usd || 0 }));
    return { date, parts, usd: parts.reduce((a, b) => a + b.usd, 0) };
  });
}
function historyChart(rows, colorOf) {
  const ns = 'http://www.w3.org/2000/svg';
  const W = 268, H = 96, n = rows.length;
  const max = Math.max(...rows.map((d) => d.usd), 0.0001);
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'hist-chart');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', T('Daily spend for the last {n} days, peak {amount}', { n, amount: money(max) }));
  const w = W / n;
  rows.forEach((d, i) => {
    let y = H - 1;
    for (const part of d.parts) {
      if (!part.usd) continue;
      const hgt = Math.max(0.5, (part.usd / max) * (H - 4));
      const r = document.createElementNS(ns, 'rect');
      r.setAttribute('x', String(i * w + 1));
      r.setAttribute('y', String(y - hgt));
      r.setAttribute('width', String(Math.max(1, w - 2)));
      r.setAttribute('height', String(hgt));
      r.style.fill = colorOf(part.id);
      y -= hgt;
      svg.append(r);
    }
    const hit = document.createElementNS(ns, 'rect');
    hit.setAttribute('x', String(i * w)); hit.setAttribute('y', '0'); hit.setAttribute('width', String(w)); hit.setAttribute('height', String(H));
    hit.setAttribute('fill', 'transparent');
    const tt = document.createElementNS(ns, 'title');
    tt.textContent = `${d.date}: ${money(d.usd)}`;
    hit.append(tt);
    svg.append(hit);
  });
  const base = document.createElementNS(ns, 'line');
  base.setAttribute('stroke', 'var(--separator)');
  base.setAttribute('x1', '0'); base.setAttribute('x2', String(W)); base.setAttribute('y1', String(H - 0.5)); base.setAttribute('y2', String(H - 0.5));
  svg.append(base);
  return svg;
}
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function historyCsv(data) {
  const lines = [['date', 'service', 'item', 'amount', 'currency'].join(',')];
  const rows = [];
  for (const svc of data.services) {
    if (!svc.daily) continue;
    const items = Object.entries(svc.itemDaily || {});
    if (items.length) {
      for (const [item, days] of items) for (const [date, usd] of Object.entries(days)) rows.push([date, svc.name, item, usd, svc.currency || 'USD']);
    } else {
      for (const d of svc.daily) rows.push([d.date, svc.name, 'All', d.usd, svc.currency || 'USD']);
    }
  }
  rows.sort((a, b) => (a[0] === b[0] ? (a[1] === b[1] ? String(a[2]).localeCompare(String(b[2])) : a[1].localeCompare(b[1])) : a[0] < b[0] ? -1 : 1));
  for (const r of rows) lines.push(r.map((v, i) => (i === 3 ? Number(v).toFixed(6).replace(/0+$/, '').replace(/\.$/, '') : csvCell(v))).join(','));
  return lines.join('\r\n') + '\r\n';
}
function renderHistory() {
  const el = $('#history');
  loadHistory();
  const d = hist.data;
  const body = [];
  if (!d) {
    body.push(h('div', { class: 'empty' }, h('span', {}, hist.error || T('Loading the last 30 days…'))));
  } else {
    const rows = historyDays(d);
    const total = rows.reduce((a, r) => a + r.usd, 0);
    const per = d.services.filter((x) => x.daily && (!x.currency || x.currency === 'USD'))
      .map((x) => ({ id: x.id, name: x.name, usd: x.daily.reduce((a, r) => a + r.usd, 0) }))
      .sort((a, b) => b.usd - a.usd);
    const fmt = (s) => new Date(s + 'T12:00:00').toLocaleDateString(LOCALE(), { month: 'short', day: 'numeric' });
    const colorOf = (id) => `var(--s${(Math.max(0, per.findIndex((x) => x.id === id)) % 5) + 1})`;
    body.push(
      h('div', { class: 'hist-head' },
        h('span', { class: 'eyebrow' }, T('{from} – {to}', { from: fmt(d.start), to: fmt(d.end) })),
        h('span', { class: 'hist-total' }, money(total, null, true)),
        h('span', { class: 'hint' }, T('API spend over {n} days · {amount} a day on average', { n: rows.length, amount: money(total / rows.length) }))),
      historyChart(rows, colorOf),
      h('div', { class: 'facts hist-list' }, per.map((x) => [
        h('span', { class: 'k' }, h('span', { class: 'dot', style: null }), x.name),
        h('span', { class: 'v' }, money(x.usd)),
      ]).flat()),
      ...d.services.filter((x) => x.error).map((x) => h('p', { class: 'hint warn-text' }, `${x.name}: ${x.error}`)),
      h('div', { class: 'setup-actions' },
        h('button', { class: 'btn primary', onclick: async (e) => {
          const r = await widget.exportCsv(historyCsv(d));
          if (r && r.ok) showSaved(T('Saved {file}', { file: r.file }));
        } }, T('Export CSV')),
        h('button', { class: 'link center', disabled: hist.loading ? true : null, onclick: () => loadHistory(true) }, hist.loading ? T('Updating…') : T('Refresh'))),
      h('p', { class: 'hint' }, T('One row per day, service and item, in each service’s own currency. Services you type numbers into, and balance-only services, don’t report daily spend, so they aren’t included. Recent days can still change as vendors finish their numbers.')));
    // Colour dots match the chart.
    requestAnimationFrame(() => el.querySelectorAll('.hist-list .dot').forEach((dot, i) => { dot.style.background = colorOf(per[i].id); }));
  }
  el.replaceChildren(...body);
  renderHeader();
  fit();
}

// ---------- setup wizard ----------
// Welcome -> Choose services -> Connect each one -> Done. One main action per screen.
const PICK_ORDER = ['anthropic', 'openai', 'xai', 'openrouter', 'deepseek', 'kimi', 'elevenlabs', 'together', 'fireworks', 'manual'];
const PICK_SUB = {
  anthropic: N('Anthropic API, not a Claude Pro or Max plan'),
  openai: N('OpenAI API, not ChatGPT Plus'),
  xai: 'xAI API',
  openrouter: N('Your OpenRouter credit balance'),
  deepseek: N('DeepSeek API balance'),
  kimi: N('Moonshot AI API, international site'),
  elevenlabs: N('Your voice credits'),
  together: 'Together AI API',
  fireworks: 'Fireworks AI API',
  manual: N('Anything else. You type the amounts in.'),
};
// Catch the most common mistake (pasting a normal API key) before asking the vendor.
const KEY_CHECKS = {
  anthropic: (k) => (k.startsWith('sk-ant-admin') ? null : k.startsWith('sk-ant-')
    ? T('This looks like a normal Claude API key. You need an Admin key, which starts with sk-ant-admin.')
    : T('Claude Admin keys start with sk-ant-admin. Check you copied the right key.')),
  openai: (k) => (k.startsWith('sk-admin-') ? null : k.startsWith('sk-')
    ? T('This looks like a normal OpenAI API key. You need an Admin key, which starts with sk-admin-.')
    : T('OpenAI Admin keys start with sk-admin-. Check you copied the right key.')),
  deepseek: (k) => (k.startsWith('sk-') ? null : T('DeepSeek keys start with sk-. Check you copied the right key.')),
  together: (k) => (k.startsWith('tgp_') ? T('This is a project key. You need an organization key, which starts with tgo_v1_.') : null),
};
function keyWarning(type, key) {
  const k = key.trim();
  if (!k) return null;
  if (/\s/.test(k)) return T('The key has a space in it. Copy it again on its own.');
  return KEY_CHECKS[type] ? KEY_CHECKS[type](k) : null;
}
function cleanKey(v) {
  return String(v || '').trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
}

let wiz = null; // { step, picks:Set, queue:[id], i, from }

function startWizard(step = 'pick', opts = {}) {
  const have = new Set(S.platforms.map((p) => p.type));
  wiz = { step, picks: new Set(), queue: opts.queue || [], i: 0, from: opts.from || null, have };
  view = 'setup';
  S.collapsed = false;
  render();
}
function leaveWizard() {
  const from = wiz?.from;
  wiz = null;
  if (from?.view === 'settings') {
    tab = 'platforms';
    detailId = from.detailId || null;
    setView('settings');
  } else setView('list');
}
function needsKey(p) {
  if (S.demo || p.options?.manual) return false;
  return !!(S.types[p.type] || {}).keyLabel && !S.keys[p.id];
}
function go(step, i = 0) {
  wiz.step = step;
  wiz.i = i;
  $('#setup').scrollTop = 0;
  renderSetup();
  // Move focus to the new screen's title, so keyboard and screen-reader users start at the top.
  const t = $('#setup .setup-title');
  if (t && !$('#setup input.key')) { t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); }
}

function progress(n) {
  const labels = [T('Choose'), T('Connect'), T('Finish')];
  return h('div', { class: 'wiz-progress', 'aria-label': T('Step {n} of 3: {name}', { n, name: labels[n - 1] }) },
    labels.map((l, k) => h('span', { class: `dot ${k + 1 < n ? 'done' : k + 1 === n ? 'now' : ''}` },
      h('span', { class: 'pip', 'aria-hidden': 'true' }), l)));
}
function wizHead(title, sub) {
  return h('div', { class: 'setup-intro' }, h('h2', { class: 'setup-title' }, title), sub ? h('p', { class: 'setup-sub' }, sub) : null);
}

function welcomeStep() {
  const point = (text) => h('li', {}, icon('check'), h('span', {}, text));
  return [
    h('div', { class: 'welcome' },
      h('img', { class: 'welcome-icon', src: '../../assets/icon.png', alt: '' }),
      h('h2', { class: 'setup-title' }, T('Welcome to Tokentank')),
      h('p', { class: 'setup-sub' }, T('See what you’ve spent on AI services this month, and how much credit is left, in a small window that stays on screen.'))),
    h('ul', { class: 'points' },
      point(T('Works with Claude, OpenAI, Grok and 7 more')),
      point(T('Takes about 2 minutes per service')),
      point(T('Your keys stay encrypted on this computer, and Tokentank only reads usage with them'))),
    h('div', { class: 'setup-actions' },
      h('button', { class: 'btn primary large', onclick: () => go('pick') }, T('Get started')),
      S.demo ? null : h('button', { class: 'btn large', onclick: () => widget.setPreview(true) }, T('Try it with sample data first')),
      S.demo ? null : h('p', { class: 'hint' }, T('Sample data shows how it looks. Nothing is saved.'))),
  ];
}

function pickStep() {
  const types = PICK_ORDER.filter((k) => S.types[k]);
  const rows = types.map((k) => {
    const added = wiz.have.has(k) && k !== 'manual';
    const on = added || wiz.picks.has(k);
    return h('button', {
      class: `pick ${on ? 'on' : ''}`, role: 'checkbox', 'aria-checked': String(on), 'aria-disabled': added ? 'true' : null,
      onclick: () => {
        if (added) return;
        if (wiz.picks.has(k)) wiz.picks.delete(k); else wiz.picks.add(k);
        renderSetup();
      },
    },
    h('span', { class: 'pick-text' },
      h('span', { class: 'name' }, k === 'manual' ? T('Other') : S.types[k].name),
      h('span', { class: 'sub' }, added ? T('Already added') : PICK_SUB[k] ? T(PICK_SUB[k]) : '')),
    h('span', { class: 'tick', 'aria-hidden': 'true' }, on ? icon('check') : null));
  });
  const n = wiz.picks.size;
  const pending = S.platforms.filter(needsKey).length;
  const canGo = n > 0 || pending > 0;
  return [
    progress(1),
    wizHead(T('Which services do you pay for?'), T('Tick each one you use. You can add more later.')),
    section(null, rows, T('Tokentank tracks API use billed by each developer platform. It doesn’t track app subscriptions like ChatGPT Plus or Claude Pro.')),
    h('div', { class: 'setup-actions sticky' },
      h('button', { class: 'btn primary large', disabled: canGo ? null : true, onclick: pickNext },
        n ? (n > 1 ? T('Continue with {n} services', { n }) : T('Continue with 1 service')) : pending ? T('Continue') : T('Tick a service to add')),
      S.firstRunDone || S.platforms.length ? null : h('button', { class: 'link center', onclick: () => go('done') }, T('Skip setup for now'))),
  ];
}

async function pickNext() {
  for (const k of PICK_ORDER) {
    if (!wiz.picks.has(k)) continue;
    S = await widget.addPlatform(k);
    wiz.have.add(k);
  }
  wiz.picks.clear();
  wiz.queue = PICK_ORDER.flatMap((k) => S.platforms.filter((p) => p.type === k && needsKey(p)).map((p) => p.id));
  if (wiz.queue.length) go('connect', 0);
  else go('done');
}

function connectStep() {
  const p = plat(wiz.queue[wiz.i]);
  if (!p) return go('done');
  const t = S.types[p.type] || {};
  const st = setupState[p.id] || {};
  const last = wiz.i === wiz.queue.length - 1;
  const next = () => (last ? (wiz.from ? leaveWizard() : go('done')) : go('connect', wiz.i + 1));
  const count = wiz.queue.length > 1 ? T('{name} · {i} of {n}', { name: t.name, i: wiz.i + 1, n: wiz.queue.length }) : null;

  if (p.options.manual && !st.useKey) {
    return [
      wiz.from ? null : progress(2),
      h('div', { class: 'success', role: 'status' },
        h('span', { class: 'badge' }, icon('check')),
        h('h2', { class: 'setup-title' }, T('{name} is set up', { name: t.name })),
        h('p', { class: 'setup-sub' }, T('Update the number in Settings whenever you check the console.'))),
      h('div', { class: 'setup-actions' },
        h('button', { class: 'btn primary large', onclick: next }, last ? (wiz.from ? T('Done') : T('Next')) : T('Next: {name}', { name: plat(wiz.queue[wiz.i + 1])?.name || T('next service') }))),
    ];
  }
  if (t.manualFirst && !S.keys[p.id] && !st.useKey) return manualStep(p, t, st, next, count);

  if (S.keys[p.id] && !st.replace) {
    // Success: say so, show the first number, and ask the one question that shapes the gauge.
    return [
      wiz.from ? null : progress(2),
      h('div', { class: 'success', role: 'status' },
        h('span', { class: 'badge' }, icon('check')),
        h('h2', { class: 'setup-title' }, T('{name} is connected', { name: t.name })),
        h('p', { class: 'setup-sub' }, connectedLine(p, U[p.id]))),
      h('div', { class: 'setup-actions' },
        creditsEligible(p)
          ? h('button', { class: 'btn primary large', onclick: () => {
              // A few questions about credits, then on to the next service.
              const i = wiz.i;
              wiz.quiz = newQuiz(p, { onDone: next, onSkip: next, onBack: () => go('connect', i) });
              go('credits', i);
            } }, T('Continue'))
          : h('button', { class: 'btn primary large', onclick: next }, last ? (wiz.from ? T('Done') : T('Next')) : T('Next: {name}', { name: plat(wiz.queue[wiz.i + 1])?.name || T('next service') }))),
    ];
  }

  const keyIn = h('input', {
    type: 'password', class: 'w-full key', id: `key-${p.id}`, placeholder: T('Paste the key here'),
    autocomplete: 'off', spellcheck: 'false', 'aria-describedby': `keywarn-${p.id}`,
  });
  keyIn.value = setupDraft[p.id] || '';
  const warn = h('p', { class: 'inline-warn', id: `keywarn-${p.id}`, 'aria-live': 'polite' });
  const reveal = h('button', { class: 'link', type: 'button', onclick: () => {
    keyIn.type = keyIn.type === 'password' ? 'text' : 'password';
    reveal.textContent = keyIn.type === 'password' ? T('Show') : T('Hide');
  } }, T('Show'));
  const extras = {};
  const extraFields = [];
  if (t.extraField) {
    const i = h('input', { type: 'text', class: 'w-full', id: `x-${p.id}`, placeholder: t.extraField.placeholder || '', value: p.options[t.extraField.key] || '' });
    extras[t.extraField.key] = i;
    extraFields.push(h('label', { class: 'field-label', for: i.id }, t.extraField.label), i);
  }
  if (t.teamUrl && (st.needTeam || p.options.teamId)) {
    const i = h('input', { type: 'text', class: 'w-full', id: `team-${p.id}`, placeholder: T('Team ID'), value: p.options.teamId || '' });
    extras.teamId = i;
    extraFields.push(h('label', { class: 'field-label', for: i.id }, T('Team ID')), i,
      h('button', { class: 'link', onclick: () => widget.openLink(t.teamUrl) }, T('Find it in your Team settings ↗')));
  }
  const connectBtn = h('button', { class: 'btn primary large', disabled: st.busy || !keyIn.value.trim() ? true : null }, st.busy ? T('Checking with {name}…', { name: t.name }) : T('Connect'));
  const check = () => {
    const w = keyWarning(p.type, keyIn.value);
    warn.textContent = w || '';
    warn.hidden = !w;
    fit(); // the window grows or shrinks with the warning
  };
  keyIn.addEventListener('input', () => {
    setupDraft[p.id] = keyIn.value;
    connectBtn.disabled = !keyIn.value.trim();
    check();
  });
  keyIn.addEventListener('paste', () => setTimeout(() => { keyIn.value = cleanKey(keyIn.value); setupDraft[p.id] = keyIn.value; check(); }, 0));
  keyIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && keyIn.value.trim()) connectBtn.click(); });
  connectBtn.addEventListener('click', async () => {
    setupState[p.id] = { busy: true, useKey: st.useKey };
    renderSetup();
    const extra = Object.fromEntries(Object.entries(extras).map(([k, el]) => [k, el.value]));
    const r = await widget.testKey(p.id, cleanKey(setupDraft[p.id]), extra);
    if (r.ok) {
      delete setupDraft[p.id];
      setupState[p.id] = { ok: true, spend: r.spend };
      S = await widget.getSettings();
    } else setupState[p.id] = { ok: false, useKey: st.useKey, msg: r.error, needTeam: r.status === 404 && !!t.teamUrl };
    renderSetup();
  });
  check();
  if (!warn.textContent) warn.hidden = true;

  return [
    wiz.from ? null : progress(2),
    count ? h('p', { class: 'eyebrow-step' }, count) : null,
    wizHead(T('Connect {name}', { name: t.name }), T('Tokentank reads your usage with a key of this kind: {key}. It’s a different key from the one your apps use.', { key: t.keyLabel })),
    h('div', { class: 'card-step' },
      h('ol', { class: 'steps' }, (t.guide || []).map((g) => h('li', {}, g))),
      h('button', { class: 'btn w-full', onclick: () => widget.openLink(t.keyUrl) }, `${t.keyLinkLabel || T('Open {name}’s key page', { name: t.name })} ↗`),
      t.guideUrl ? h('button', { class: 'link', onclick: () => widget.openLink(t.guideUrl) }, `${t.guideLabel || T('Read the guide')} ↗`) : null),
    h('div', { class: 'field' },
      h('div', { class: 'field-row' }, h('label', { class: 'field-label', for: keyIn.id }, t.keyLabel), reveal),
      keyIn, warn, ...extraFields,
      st.ok === false && st.msg ? h('div', { class: 'form-error', role: 'alert' }, icon('alert'), h('span', {}, st.msg)) : null),
    h('div', { class: 'setup-actions' },
      connectBtn,
      t.manualFirst && !st.replace
        ? h('button', { class: 'link center', onclick: () => { setupState[p.id] = {}; renderSetup(); } }, T('Type the numbers in instead'))
        : h('button', { class: 'link center', onclick: () => { delete setupState[p.id]; next(); } }, st.replace ? T('Keep the current key') : T('Skip this one for now'))),
    h('p', { class: 'hint' }, T('The key is encrypted and stored only on this computer.')),
  ];
}

// For a service whose usage can't be read with a key you can get today (Grok in
// December 2026): open its billing page and type in one number.
function manualStep(p, t, st, next, count) {
  const credits = p.gauge.mode === 'credits';
  const amount = h('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', class: 'w-full', id: `amt-${p.id}`, placeholder: '0.00', value: st.amount ?? '' });
  const saveBtn = h('button', { class: 'btn primary large', disabled: amount.value === '' ? true : null }, T('Save'));
  amount.addEventListener('input', () => { setupState[p.id] = { ...st, amount: amount.value }; saveBtn.disabled = amount.value === ''; });
  amount.addEventListener('keydown', (e) => { if (e.key === 'Enter' && amount.value !== '') saveBtn.click(); });
  saveBtn.addEventListener('click', async () => {
    const v = Number(amount.value);
    if (!Number.isFinite(v) || v < 0) return;
    const today = new Date().toISOString().slice(0, 10);
    p.options = { ...p.options, manual: true, manualAsOf: today };
    if (credits) {
      p.gauge = { ...p.gauge, mode: 'credits', source: 'manual', grants: [{ label: T('Prepaid credits'), amount: v, asOf: today, expires: null }] };
      p.options.manualSpent = 0;
    } else {
      p.gauge = { ...p.gauge, mode: 'spend' };
      p.options.manualSpent = v;
    }
    p.enabled = true;
    delete setupState[p.id];
    await save(true);
    widget.refresh().then((u) => { U = u; if (view === 'setup') renderSetup(); });
    renderSetup();
  });
  return [
    wiz.from ? null : progress(2),
    count ? h('p', { class: 'eyebrow-step' }, count) : null,
    wizHead(T('Connect {name}', { name: t.name }), T('xAI doesn’t currently let most accounts create the management key Tokentank needs to read usage. Until it does, type in what the console shows. It takes a few seconds.')),
    section(T('How do you pay {name}?', { name: t.name }), [
      payOption(p, 'spend', T('Monthly bill'), T('You’re billed after you use it.')),
      payOption(p, 'credits', T('Prepaid credits'), T('You buy credits first, then use them up.')),
    ]),
    h('div', { class: 'card-step' },
      billingButton(t)),
    h('div', { class: 'field' },
      h('label', { class: 'field-label', for: amount.id }, credits ? T('Credit left (USD)') : T('Spent this month (USD)')),
      amount),
    h('div', { class: 'setup-actions' },
      saveBtn,
      h('button', { class: 'link center', onclick: () => { setupState[p.id] = { useKey: true }; renderSetup(); } }, T('I have a management key'))),
    h('p', { class: 'hint' }, T('Tokentank can’t check typed-in numbers, so update them when you look at the console.')),
  ];
}

// Most vendors' APIs don't report credit balances, so credits are asked about
// (see the questionnaire below) and stored with the day they start counting.
const todayYmd = () => new Date().toISOString().slice(0, 10);
const dayBefore = (ymdStr) => new Date(new Date(ymdStr + 'T12:00:00Z').getTime() - 864e5).toISOString().slice(0, 10);
function creditGrant(amount, received, expires, label = T('Credits')) {
  // Spend from the day it was received onward comes off the credit.
  return { label, amount, received, asOf: dayBefore(received), expires: expires || null };
}
// Opens the vendor's own page with the credit balance, so the amount and dates can be checked.
function billingButton(t) {
  if (!t.billingUrl) return null;
  return h('button', { class: 'btn w-full', onclick: () => widget.openLink(t.billingUrl) }, `${t.billingLabel || T('Open {name} billing', { name: t.name })} ↗`);
}
function payOption(p, mode, title, sub, onpick, selected) {
  if (onpick) {
    return h('button', { class: `pick ${selected ? 'on' : ''}`, role: 'radio', 'aria-checked': String(!!selected), onclick: onpick },
      h('span', { class: 'pick-text' }, h('span', { class: 'name' }, title), h('span', { class: 'sub' }, sub)),
      h('span', { class: 'tick', 'aria-hidden': 'true' }, selected ? icon('check') : null));
  }
  const on = p.gauge.mode === mode;
  return h('button', {
    class: `pick ${on ? 'on' : ''}`, role: 'radio', 'aria-checked': String(on),
    onclick: () => { p.gauge.mode = mode; save(); renderSetup(); },
  }, h('span', { class: 'pick-text' }, h('span', { class: 'name' }, title), h('span', { class: 'sub' }, sub)),
  h('span', { class: 'tick', 'aria-hidden': 'true' }, on ? icon('check') : null));
}

// ---------- credits questionnaire ----------
// One question per screen, so people only answer about credits they actually have.
// The answers set the service's credits, its bar and what its card shows.
const Q = window.Questionnaire;
function creditsEligible(p) {
  const t = KINDS()[p.type] || {};
  return !!p && (p.options?.manual || (t.kind === 'spend' && !(t.hasBalanceApi && p.gauge.source === 'api')));
}
function newQuiz(p, opts = {}) {
  const credits = Q.fromGrants(p.gauge.grants || []);
  const focus = p.gauge.mode === 'credits' && credits.length ? 'credits' : p.gauge.limit ? 'limit' : 'spend';
  const q = { pid: p.id, step: credits.length ? 'more' : 'free', hist: [], credits, draft: null, focus, limit: p.gauge.limit ?? '', spent: p.options?.manualSpent ?? '', ans: {}, onDone: opts.onDone || null, onSkip: opts.onSkip || null, onBack: opts.onBack || null };
  if (opts.another && credits.length) { q.hist.push(snap(q)); q.step = 'kind'; }
  if (opts.match) q.step = 'match';
  return q;
}
// Open the questionnaire from the widget or Settings.
function startCredits(p, opts = {}) {
  const live = plat(p.id) || p;
  flushSave();
  wiz = { step: 'credits', picks: new Set(), queue: [], i: 0, from: opts.from || { view: view === 'settings' ? 'settings' : 'list', detailId: view === 'settings' ? live.id : null }, have: new Set(S.platforms.map((x) => x.type)), quiz: newQuiz(live, opts) };
  view = 'setup';
  S.collapsed = false;
  render();
}
const snap = (q) => JSON.parse(JSON.stringify({ step: q.step, credits: q.credits, draft: q.draft, focus: q.focus, focusPicked: !!q.focusPicked, limit: q.limit, spent: q.spent, ans: q.ans }));
function qGo(step, patch = {}) {
  const q = wiz.quiz;
  q.hist.push(snap(q));
  Object.assign(q, patch, { step });
  delete q.ans[step]; // arriving fresh: nothing picked yet (Back restores the earlier pick)
  go('credits', wiz.i);
}
function qBack() {
  const q = wiz.quiz;
  if (q.hist.length) { Object.assign(q, q.hist.pop()); go('credits', wiz.i); return; }
  if (q.onBack) q.onBack(); else leaveWizard();
}
function qSkip() {
  const q = wiz.quiz;
  if (q.onSkip) q.onSkip(); else leaveWizard();
}
async function qFinish() {
  const q = wiz.quiz;
  const p = plat(q.pid);
  const out = Q.apply(p, { credits: q.credits, focus: q.focus, limit: q.limit, spent: q.spent });
  p.gauge = out.gauge;
  p.show = out.show;
  p.options = out.options;
  p.expanded = true;
  await save(true);
  if (q.onDone) return q.onDone();
  leaveWizard();
  showSaved();
}
// A Yes/No (or one-of) answer that moves on as soon as it's picked.
function answer(key, value, title, sub, onpick) {
  const q = wiz.quiz;
  const on = q.ans[key] === value;
  return h('button', { class: `pick ${on ? 'on' : ''}`, role: 'radio', 'aria-checked': String(on), onclick: () => { q.ans[key] = value; onpick(); } },
    h('span', { class: 'pick-text' }, h('span', { class: 'name' }, title), sub ? h('span', { class: 'sub' }, sub) : null),
    h('span', { class: 'tick', 'aria-hidden': 'true' }, on ? icon('check') : null));
}
function laterLink() {
  return h('button', { class: 'link center', onclick: qSkip }, T('I’ll set this up later'));
}
function shortDate(ymdStr) {
  return new Date(ymdStr + 'T12:00:00').toLocaleDateString(LOCALE(), { month: 'short', day: 'numeric', year: ymdStr.slice(0, 4) === todayYmd().slice(0, 4) ? undefined : 'numeric' });
}
function creditLine(c) {
  const amt = Number(c.left ?? c.amount ?? c.total);
  if (c.monthly) return T('{amount} a month · refills on day {day}', { amount: money(Number(c.total ?? amt), null, true), day: Number((c.renewOn || '').slice(8, 10)) || '?' });
  return T('{amount} left · {expiry}', { amount: money(amt, null, true), expiry: c.expires ? T('expires {date}', { date: shortDate(c.expires) }) : T('no expiry') });
}
// The Claude products a credit can be limited to (only Claude reports spend per product).
const PRODUCT_INFO = (type) => window.Credits.productsFor(type);
function creditForm(p, t, kind) {
  const q = wiz.quiz;
  const prods = PRODUCT_INFO(p.type);
  const free = kind === 'free';
  const d = q.draft || (free
    ? { kind, left: '', monthly: !!prods, total: prods ? '200' : '', renewOn: '', expires: '', codeToo: false }
    : { kind, amount: '', expires: '' });
  q.draft = d;
  const go_ = h('button', { class: 'btn primary large' }, T('Continue'));
  const valid = () => (free
    ? (d.monthly ? Number(d.total) > 0 && !!d.renewOn && (d.left === '' || Number(d.left) >= 0) : Number(d.left) > 0)
    : Number(d.amount) > 0);
  const check = () => { go_.disabled = valid() ? null : true; };
  check();
  const numIn = (id, key, placeholder) => h('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', class: 'w-full', id, placeholder, value: d[key] ?? '',
    oninput: (e) => { d[key] = e.target.value; check(); },
    onkeydown: (e) => { if (e.key === 'Enter' && valid()) go_.click(); } });
  const dateIn = (id, key, attrs = {}) => h('input', { type: 'date', id, class: 'w-full', value: d[key] || '', ...attrs, oninput: (e) => { d[key] = e.target.value; check(); } });
  const label = (id, text) => h('label', { class: 'field-label', for: id }, text);
  go_.addEventListener('click', () => {
    if (!valid()) return;
    const c = free
      ? { kind, left: d.left, monthly: d.monthly, total: d.total, renewOn: d.renewOn, expires: d.monthly ? '' : d.expires,
          covers: prods && !d.codeToo ? [...prods.api] : undefined, label: d.monthly ? (prods ? T('Monthly API credit') : T('Monthly credit')) : undefined }
      : { kind, amount: Number(d.amount), expires: d.expires };
    qGo(free && !q.loop ? 'bought' : 'more', { credits: [...q.credits, c], draft: null });
  });
  const redraw = () => go('credits', wiz.i);
  let first;
  const fields = [];
  if (free) {
    fields.push(h('div', { class: 'field-label' }, T('Does it refill every month?')),
      seg([['yes', T('Yes, monthly')], ['no', T('No, one-off')]], d.monthly ? 'yes' : 'no', (v) => { d.monthly = v === 'yes'; redraw(); }, T('Does it refill every month?'), false));
    first = numIn('q-left', 'left', T('e.g. {example}', { example: '62.82' }));
    fields.push(label('q-left', d.monthly ? T('Left today (USD, optional)') : T('Left today (USD)')), first);
    if (d.monthly) {
      fields.push(h('div', { class: 'two' },
        h('div', {}, label('q-total', T('Each month (USD)')), numIn('q-total', 'total', T('e.g. {example}', { example: '200' }))),
        h('div', {}, label('q-renew', T('Next refill')), dateIn('q-renew', 'renewOn', { min: todayYmd() }))));
    } else {
      fields.push(h('div', { class: 'two' },
        h('div', {}, label('q-total', T('Started with (optional)')), numIn('q-total', 'total', T('e.g. {example}', { example: '200' }))),
        h('div', {}, label('q-exp', T('Expires')), dateIn('q-exp', 'expires', { min: todayYmd() }))));
    }
    if (prods) {
      fields.push(h('div', { class: 'field-label' }, T('Can you use it in Claude Code?')),
        seg([['no', T('No')], ['yes', T('Yes')]], d.codeToo ? 'yes' : 'no', (v) => { d.codeToo = v === 'yes'; redraw(); }, T('Can you use it in Claude Code?'), false));
    }
    fields.push(h('p', { class: 'hint' }, d.monthly
      ? T('The billing page shows what’s left and when it expires; it refills on that day.') + (prods ? T(' Plan credits from Max, Ultra and Team can’t be used in Claude Code.') : '')
      : T('Leave the expiry empty if it doesn’t expire.')));
  } else {
    first = numIn('q-amt', 'amount', T('e.g. {example}', { example: '35.50' }));
    fields.push(label('q-amt', T('Left today (USD)')), first,
      label('q-exp', T('When does it expire?')), dateIn('q-exp', 'expires', { min: todayYmd() }),
      h('p', { class: 'hint' }, T('{name}’s billing page shows what’s left. Leave the expiry empty if it doesn’t expire.', { name: t.name })));
  }
  setTimeout(() => { if (first.isConnected && !first.value) first.focus({ preventScroll: true }); }, 0);
  return [
    wizHead(free ? T('How much of it is left today?') : T('How much is left today?'), T('Open the billing page and copy what it shows.')),
    h('div', { class: 'card-step' }, billingButton(t)),
    h('div', { class: 'credit-form q-form' }, fields),
    h('div', { class: 'setup-actions' }, go_, laterLink()),
  ];
}
// "Match billing page": type what the vendor shows left now, and counting starts again from there.
function matchStep(p, t) {
  const q = wiz.quiz;
  const now = (U[p.id]?.gauge?.grants) || [];
  const list = (p.gauge.grants || []).filter((g) => Number(g.amount) > 0 || (g.repeat === 'monthly' && Number(g.total) > 0));
  q.matchVals = q.matchVals || {};
  const save_ = h('button', { class: 'btn primary large' }, T('Save'));
  const any = () => Object.values(q.matchVals).some((v) => v !== '' && Number(v) >= 0);
  const check = () => { save_.disabled = any() ? null : true; };
  check();
  const rows = list.map((g, i) => {
    const shown = now.find((x) => x.label === g.label);
    const id = `m-${i}`;
    return h('div', { class: 'cell stack' },
      h('label', { class: 'lbl', for: id }, g.label || T('Credit {n}', { n: i + 1 }),
        shown ? h('span', { class: 'sub' }, T(' · Tokentank has {amount}', { amount: money(shown.left, null) })) : null),
      h('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', id, class: 'w-full match-in', placeholder: T('Left now (USD)'), value: q.matchVals[i] ?? '',
        oninput: (e) => { q.matchVals[i] = e.target.value; check(); },
        onkeydown: (e) => { if (e.key === 'Enter' && any()) save_.click(); } }));
  });
  save_.addEventListener('click', async () => {
    if (!any()) return;
    let k = 0;
    p.gauge.grants = (p.gauge.grants || []).map((g) => {
      if (!list.includes(g)) return g;
      const v = q.matchVals[k++];
      return v === '' || v == null || !(Number(v) >= 0) ? g : window.Credits.match(g, Number(v));
    });
    p.expanded = true;
    await save(true);
    leaveWizard();
    showSaved(T('Matched'));
  });
  setTimeout(() => { const f = $('#setup input[type=number]'); if (f && !f.value) f.focus({ preventScroll: true }); }, 0);
  return [
    wizHead(T('Match the billing page'), T('Type what the billing page shows left for each credit now. Tokentank counts on from there.')),
    h('div', { class: 'card-step' }, billingButton(t)),
    section(null, rows, T('Leave a box empty to keep that credit as it is.')),
    h('div', { class: 'setup-actions' }, save_, h('button', { class: 'link center', onclick: qSkip }, T('Cancel'))),
  ];
}
function creditsStep() {
  const q = wiz.quiz;
  const p = plat(q.pid);
  if (!p) { leaveWizard(); return null; }
  const t = KINDS()[p.type] || {};
  const inSetup = !!q.onDone;
  const top = [inSetup && !wiz.from ? progress(2) : null, h('p', { class: 'eyebrow-step' }, T('{name} · Credits', { name: t.name }))];
  if (q.step === 'free') {
    return [...top,
      wizHead(T('Is {name} giving you any free credits?', { name: t.name }), T('For example monthly credits from your plan, a promotion or a startup program.')),
      section(null, [
        answer('free', 'yes', T('Yes'), T('I’ll tell you how much and when.'), () => qGo('free-form', { draft: null, loop: false })),
        answer('free', 'no', T('No'), null, () => qGo('bought', { loop: false })),
      ]),
      h('div', { class: 'setup-actions' }, laterLink())];
  }
  if (q.step === 'bought') {
    return [...top,
      wizHead(T('Have you bought {name} credits that aren’t used up?', { name: t.name }), T('Prepaid credits you paid for in advance.')),
      section(null, [
        answer('bought', 'yes', T('Yes'), T('I’ll copy what’s left from the billing page.'), () => qGo('bought-form', { draft: null, loop: false })),
        answer('bought', 'no', T('No'), null, () => qGo(q.credits.length ? 'more' : 'focus')),
      ]),
      h('div', { class: 'setup-actions' }, laterLink())];
  }
  if (q.step === 'free-form') return [...top, ...creditForm(p, t, 'free')];
  if (q.step === 'match') return [...top, ...matchStep(p, t)];
  if (q.step === 'bought-form') return [...top, ...creditForm(p, t, 'bought')];
  if (q.step === 'more') {
    const names = Q.names(q.credits);
    const list = q.credits.map((c, i) => h('div', { class: 'cell' },
      h('span', { class: 'q-credit' }, h('span', { class: 'name' }, names[i]), h('span', { class: 'sub' }, creditLine(c))),
      iconBtn('close', T('Remove {name}', { name: names[i] }), () => { const credits = q.credits.filter((_, k) => k !== i); qGo(credits.length ? 'more' : 'free', { credits }); })));
    return [...top,
      wizHead(T('Any other credits?'), q.credits.length === 1 ? T('Here’s the credit you’ve added so far.') : T('Here are the {n} credits you’ve added so far.', { n: q.credits.length })),
      section(null, list),
      section(null, [
        answer('more', 'yes', T('Yes, add another'), null, () => qGo('kind', { loop: true })),
        answer('more', 'no', T('No, that’s all'), null, () => qGo('focus')),
      ]),
      h('div', { class: 'setup-actions' }, laterLink())];
  }
  if (q.step === 'kind') {
    return [...top,
      wizHead(T('What kind of credit is it?')),
      section(null, [
        answer('kind', 'free', T('Free credits'), T('Given to you, for example each month or in a promotion.'), () => qGo('free-form', { draft: null, loop: true })),
        answer('kind', 'bought', T('Bought credits'), T('Paid for in advance.'), () => qGo('bought-form', { draft: null, loop: true })),
      ]),
      h('div', { class: 'setup-actions' }, laterLink())];
  }
  // focus: what the bar and card are for
  const has = q.credits.length > 0;
  if (!has && q.focus === 'credits') q.focus = 'spend';
  // Someone who just told us about credits most likely wants to watch them.
  if (has && !q.focusPicked) q.focus = 'credits';
  const pickFocus = (f) => () => { q.focus = f; q.focusPicked = true; go('credits', wiz.i); };
  const opt = (f, title, sub) => h('button', { class: `pick ${q.focus === f ? 'on' : ''}`, role: 'radio', 'aria-checked': String(q.focus === f), onclick: pickFocus(f) },
    h('span', { class: 'pick-text' }, h('span', { class: 'name' }, title), h('span', { class: 'sub' }, sub)),
    h('span', { class: 'tick', 'aria-hidden': 'true' }, q.focus === f ? icon('check') : null));
  const finish = h('button', { class: 'btn primary large', onclick: qFinish }, inSetup ? T('Continue') : T('Show my widget'));
  const valid = () => (q.focus !== 'limit' || Number(q.limit) > 0);
  finish.disabled = valid() ? null : true;
  const extra = [];
  if (q.focus === 'limit') {
    extra.push(h('label', { class: 'field-label', for: 'q-limit' }, T('Monthly limit (USD)')),
      h('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', id: 'q-limit', class: 'w-full', placeholder: T('e.g. {example}', { example: '100' }), value: q.limit,
        oninput: (e) => { q.limit = e.target.value; finish.disabled = valid() ? null : true; } }));
  }
  if (p.options?.manual && q.focus !== 'credits') {
    extra.push(h('label', { class: 'field-label', for: 'q-spent' }, T('Spent this month so far (USD)')),
      h('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', id: 'q-spent', class: 'w-full', placeholder: '0.00', value: q.spent, oninput: (e) => { q.spent = e.target.value; } }),
      h('p', { class: 'hint' }, T('{name} doesn’t share this with Tokentank, so copy it from the console.', { name: t.name })));
  }
  return [...top,
    wizHead(T('What matters most to you for {name}?', { name: t.name }), T('This sets the bar and what the card shows. You can change it later.')),
    section(null, [
      has ? opt('credits', T('What’s left of my credits'), T('The bar drains as you use them, and shows when they expire.')) : null,
      opt('spend', T('My total spend this month'), T('The bar shows this month’s spend, with a month-end forecast.')),
      opt('limit', T('Staying under a monthly limit'), T('The bar fills toward your limit and warns at 75% and 90%.')),
    ]),
    extra.length ? h('div', { class: 'credit-form q-form' }, extra) : null,
    h('div', { class: 'setup-actions' }, finish, laterLink())];
}

function placeDiagram() {
  const mac = S.os === 'darwin';
  return h('div', { class: `diagram ${mac ? 'mac' : 'win'}`, role: 'img', 'aria-label': mac
    ? T('The widget sits at the top right of your screen. Its icon is in the menu bar.')
    : T('The widget sits at the top right of your screen. Its icon is in the taskbar, near the clock.') },
    h('span', { class: 'd-widget' }, h('span', {}), h('span', {}), h('span', {})),
    h('span', { class: 'd-label d-label-w' }, T('Your widget')),
    h('span', { class: 'd-bar' }, h('span', { class: 'd-tray' }, h('img', { src: '../../assets/tray@2x.png', alt: '' })), h('span', { class: 'd-clock' }, mac ? '' : '12:00')),
    h('span', { class: 'd-label d-label-t' }, mac ? T('Menu bar icon') : T('Tray icon, near the clock')));
}

function doneStep() {
  const connected = S.platforms.filter((p) => S.keys[p.id] || !(S.types[p.type] || {}).keyLabel);
  const skipped = S.platforms.filter(needsKey);
  const tip = (b, text) => h('li', {}, h('b', {}, b), ' ', text);
  const finish = async () => {
    S.firstRunDone = true;
    await save(true);
    wiz = null;
    setView('list');
    doRefresh();
  };
  return [
    progress(3),
    wizHead(connected.length ? T('You’re all set') : T('Almost there'), connected.length
      ? (connected.length > 1 ? T('{names} are connected.', { names: listOf(connected.map((p) => p.name)) }) : T('{name} is connected.', { name: connected[0].name }))
        + (skipped.length ? T(' You can connect {names} from the widget later.', { names: listOf(skipped.map((p) => p.name)) }) : '') + T(' Here’s where to find Tokentank.')
      : T('Nothing is connected yet. Connect a service any time from Settings. Here’s where to find Tokentank.')),
    placeDiagram(),
    h('ul', { class: 'tips' },
      tip(T('Click a service'), T('to see the details.')),
      tip(T('Buttons at the top'), T('refresh, keep on top, open settings, collapse and hide.')),
      tip(S.os === 'darwin' ? T('Hid it?') : T('Closed it?'), S.os === 'darwin' ? T('Click the icon in the menu bar.') : T('Click the icon near the clock. It may be under the ^ arrow.')),
      tip(T('Right-click the icon'), T('to quit.'))),
    section(null, [
      cell(startsWithOs(), sw(S.launchAtLogin, (v) => { S.launchAtLogin = v; save(); })),
      cell(T('Keep on top of other windows'), sw(S.alwaysOnTop, (v) => { S.alwaysOnTop = v; widget.setOnTop(v); save(); })),
    ]),
    h('div', { class: 'setup-actions' }, h('button', { class: 'btn primary large', onclick: finish }, T('Open my widget'))),
  ];
}

function wizBack() {
  if (!wiz) return null;
  if (wiz.step === 'pick') return wiz.from || S.firstRunDone ? leaveWizard : S.demo ? null : () => go('welcome');
  if (wiz.step === 'connect') return wiz.i > 0 ? () => go('connect', wiz.i - 1) : wiz.from?.detailId ? leaveWizard : () => go('pick');
  if (wiz.step === 'credits') return qBack;
  if (wiz.step === 'done') return wiz.queue.length ? () => go('connect', wiz.queue.length - 1) : () => go('pick');
  return null;
}

function connectedLine(p, u) {
  const g = u?.gauge;
  if (g?.kind === 'quota') return T('{amount} {unit} left on your plan.', { amount: compact(g.remaining), unit: unit(g.unit) });
  if (g?.kind === 'credits' && g.remaining != null) return T('{amount} left.', { amount: money(g.remaining, u.result?.currency) });
  if (u?.result) return T('{amount} spent so far this month.', { amount: money(monthToDate(u.result)) });
  const st = setupState[p.id];
  if (st?.spend != null) return T('{amount} spent so far this month.', { amount: money(st.spend) });
  return T('Your first numbers will appear in a moment.');
}

function renderSetup() {
  const el = $('#setup');
  if (!wiz) wiz = { step: S.startStep || 'welcome', picks: new Set(), queue: [], i: 0, from: null, have: new Set(S.platforms.map((p) => p.type)) };
  const body = wiz.step === 'welcome' ? welcomeStep()
    : wiz.step === 'pick' ? pickStep()
    : wiz.step === 'connect' ? connectStep()
    : wiz.step === 'credits' ? creditsStep()
    : doneStep();
  if (!body) return;
  el.replaceChildren(...[body].flat().filter(Boolean));
  el.dataset.step = wiz.step;
  renderHeader();
  fit();
  const first = el.querySelector('input.key');
  if (first && !first.value && document.activeElement === document.body) first.focus();
}

// ---------- layout ----------
// Ask for the height the content wants. The app caps it at the space left on the
// screen; the card then scrolls inside instead of being cut off.
// The height the content wants: the card's own height, plus whatever the visible
// panel is scrolling (the card is capped at the window, so a window that's too
// short shows up as scroll, not as a smaller card), plus the card's margin.
function naturalHeight() {
  const app = document.getElementById('app');
  const panel = [$('#list'), $('#settings'), $('#setup'), $('#history')].find((el) => el && !el.hidden);
  const extra = panel ? Math.max(0, panel.scrollHeight - panel.clientHeight) : 0;
  return Math.ceil(app.getBoundingClientRect().height + extra + 12);
}
// Measure now and again on the next frames: the first measure fixes the size at
// once, the later ones catch anything that settles a moment later (fonts, the
// row's opening animation, a scrollbar appearing or going). Fast repeated calls
// share the same follow-ups.
let fitTimers = [];
function fit() {
  widget.setHeight(naturalHeight());
  fitTimers.forEach(clearTimeout);
  requestAnimationFrame(() => widget.setHeight(naturalHeight()));
  fitTimers = [120, 350].map((ms) => setTimeout(() => widget.setHeight(naturalHeight()), ms));
}
// Re-fit whenever anything inside the card changes size, not only the card itself
// (the card stops growing at the window's height, so its own size can stay put).
const sizeWatch = new ResizeObserver(() => fit());
sizeWatch.observe(document.getElementById('app'));
for (const id of ['list', 'settings', 'setup', 'history']) {
  const panel = document.getElementById(id);
  const watchKids = () => { for (const el of panel.children) sizeWatch.observe(el); };
  watchKids();
  new MutationObserver(watchKids).observe(panel, { childList: true });
}

function render() {
  applyLook();
  renderHeader();
  const settingsOn = view === 'settings';
  const setupOn = view === 'setup';
  const historyOn = view === 'history';
  $('#settings').hidden = !settingsOn;
  $('#setup').hidden = !setupOn;
  $('#history').hidden = !historyOn;
  $('#list').hidden = settingsOn || setupOn || historyOn;
  $('#foot').hidden = settingsOn || setupOn || historyOn;
  if (settingsOn) renderSettings();
  else if (setupOn) renderSetup();
  else if (historyOn) renderHistory();
  else renderList();
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (view === 'setup') { const back = wizBack(); if (back) back(); return; }
  if (view === 'settings' && detailId) openDetail(null);
  else if (view === 'settings' || view === 'history') setView('list');
});

// ---------- start ----------
(async function start() {
  S = await widget.getSettings();
  applyLanguage();
  U = await widget.getUsage();
  if (!S.firstRunDone && !S.demo) view = 'setup';
  widget.on('usage', (u) => {
    if (window.__stress) return; // layout stress test (scripts) holds its own data
    U = u;
    if (view === 'list') renderList();
    if (view === 'setup') renderSetup();
    renderHeader();
  });
  widget.on('refreshing', (r) => {
    refreshing = r;
    renderHeader();
    if (view === 'list') renderList();
  });
  widget.on('navigate', (where) => {
    if (where === 'settings' && view !== 'setup') { detailId = null; setView('settings'); }
    if (where === 'about' && view !== 'setup') { detailId = null; tab = 'about'; setView('settings'); }
  });
  widget.on('settings', (s) => {
    mergeFromApp(s);
    renderHeader();
    if (view === 'settings' && tab === 'about' && !detailId) renderSettings();
    if (view === 'list') renderList();
  });
  render();
  setInterval(() => view === 'list' && renderList(), 60 * 1000);
})();
