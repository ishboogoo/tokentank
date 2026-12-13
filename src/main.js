'use strict';
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, nativeTheme, shell, safeStorage, Notification, screen, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { Store, PRESETS, platform } = require('./settings');
const { KeyStore } = require('./keystore');
const { TYPES, GUIDES, demo } = require('./providers');
const { rangeFor, ymd } = require('./core/periods');
const { computeGauge } = require('./core/gauge');
const { computeInsights, pendingAlerts } = require('./core/insights');
const budgets = require('./core/budgets');
const report = require('./core/report');
const { writeXlsx } = require('./core/xlsx');
const { fitHeight } = require('./core/windowfit');
const { updatePath } = require('./core/updatepath');
const I18n = require('./i18n');
const { T } = I18n;

// The language the computer is set to, for the 'auto' interface language.
function systemLocale() {
  try { return (app.getPreferredSystemLanguages && app.getPreferredSystemLanguages()[0]) || app.getLocale(); } catch { return 'en'; }
}
function applyLanguage() {
  I18n.setLanguage(store.get().language, systemLocale());
}

const DEMO = process.argv.includes('--demo') || process.env.TOKENTANK_DEMO === '1';
// Set when the user leaves the sample-data preview, so setup opens at "pick your services".
const START_STEP = process.argv.includes('--after-preview') ? 'pick' : null;
const APP_ID = 'io.github.ishboogoo.tokentank';
const REPO_URL = 'https://github.com/ishboogoo/tokentank';
const RELEASES_URL = `${REPO_URL}/releases`;
// The portable .exe can't update itself; the installed version can.
const IS_PORTABLE = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
const WIDTH = 300;
// Development only (never in a packaged build): answer key checks with sample data,
// so the setup flow can be tried and screenshotted without real vendor keys.
const FAKE_VENDORS = process.env.TOKENTANK_FAKE_VENDORS === '1' && !app.isPackaged;

// Only these vendor pages may be opened from the widget ("Where do I get this key?").
const SAFE_LINKS = new Set(
  Object.values(TYPES)
    .flatMap((t) => [t.keyUrl, t.teamUrl, t.billingUrl, t.guideUrl, t.usageUrl])
    .concat([REPO_URL, RELEASES_URL, `${RELEASES_URL}/latest`, `${REPO_URL}/issues`])
    .filter(Boolean)
);

let win = null;
let tray = null;
let store = null;
let keys = null;
let timer = null;
let latest = {}; // id -> { result, error, gauge, insights, updatedAt, range }
let refreshing = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showWindow());

function iconImage() {
  return nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png'));
}

// The tray icon has its own dark body and neon frame, so one image works on
// light and dark taskbars. tray@2x.png and tray@1.5x.png cover high-DPI screens.
function trayImage() {
  return nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png'));
}

function createWindow() {
  const s = store.get();
  const area = screen.getPrimaryDisplay().workArea;
  let pos = { x: area.x + area.width - WIDTH - 24, y: area.y + 24 };
  // Reuse the last position only if it is still on a connected screen.
  if (s.window && screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return s.window.x >= a.x - 50 && s.window.x < a.x + a.width - 50 && s.window.y >= a.y - 10 && s.window.y < a.y + a.height - 40;
  })) pos = s.window;
  win = new BrowserWindow({
    width: WIDTH,
    height: 120,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: s.alwaysOnTop,
    show: false,
    backgroundColor: '#00000000',
    hasShadow: process.platform !== 'darwin', // a shadow would outline the see-through window on macOS
    title: 'Tokentank',
    icon: iconImage(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (s.alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
  followSpaces(s.alwaysOnTop);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // First launch: show and focus the window so a newcomer sees it. Later launches
  // appear quietly without stealing focus from what you're doing.
  win.once('ready-to-show', () => (s.firstRunDone ? win.showInactive() : showWindow()));
  win.on('moved', () => {
    const [x, y] = win.getPosition();
    store.patch({ window: { x, y } });
  });
  // Block any navigation or new windows: the UI is local files only.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// Resize the window to the height the page asked for. Requests can arrive in quick
// bursts (opening and closing services), so only the newest one is applied, and the
// result is checked: Windows can ignore a resize of a non-resizable window, so the
// window is made resizable for the moment of the change and the size re-applied
// if it didn't take.
let wantedHeight = null;
let resizeQueued = false;
function applyHeight(h) {
  wantedHeight = h;
  if (resizeQueued || !win || win.isDestroyed()) return;
  resizeQueued = true;
  setImmediate(() => {
    resizeQueued = false;
    const [x, y] = win.getPosition();
    const area = screen.getDisplayNearestPoint({ x, y }).workArea;
    const height = fitHeight(wantedHeight, area, y);
    const now = win.getBounds();
    if (Math.abs(now.height - height) <= 1 && now.width === WIDTH) return;
    const set = () => {
      win.setResizable(true);
      win.setBounds({ x, y, width: WIDTH, height });
      win.setResizable(false);
    };
    set();
    setTimeout(() => {
      if (win.isDestroyed()) return;
      const b = win.getBounds();
      if (Math.abs(b.height - height) > 1 || b.width !== WIDTH) set();
    }, 60);
  });
}

function showWindow() {
  if (!win) return;
  win.show();
  win.focus();
}

function updateMenuItem() {
  const u = updateState;
  if (u.status === 'ready') return { label: T('Restart to update to {version}', { version: u.version }), click: installUpdate };
  if (u.status === 'available') return { label: T('Download version {version}…', { version: u.version }), click: () => shell.openExternal(`${RELEASES_URL}/latest`) };
  if (u.status === 'downloading') return { label: T('Downloading version {version}…', { version: u.version }), enabled: false };
  return { label: T('Check for updates…'), click: () => { showAbout(); checkForUpdates(true); } };
}
function buildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: T('Show Tokentank'), click: showWindow },
    { label: T('Settings…'), click: () => { showWindow(); send('navigate', 'settings'); } },
    { label: T('Refresh now'), click: () => refresh(true) },
    updateMenuItem(),
    {
      label: T('Always on top'),
      type: 'checkbox',
      checked: store.get().alwaysOnTop,
      click: (item) => setOnTop(item.checked),
    },
    { type: 'separator' },
    { label: T('Quit Tokentank'), click: () => app.quit() },
  ]));
}
function showAbout() {
  showWindow();
  send('navigate', 'about');
}
function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip('Tokentank');
  buildTrayMenu();
  tray.on('click', () => (win.isVisible() ? win.hide() : showWindow()));
}

// macOS: while "Always on top" is on, keep the widget on every desktop (Space)
// and above full-screen apps, as it stays above everything on Windows.
function followSpaces(on) {
  if (process.platform !== 'darwin' || !win) return;
  win.setVisibleOnAllWorkspaces(!!on, { visibleOnFullScreen: !!on, skipTransformProcessType: true });
}

function setOnTop(on) {
  store.patch({ alwaysOnTop: on });
  win.setAlwaysOnTop(on, 'floating');
  followSpaces(on);
  send('settings', publicSettings());
}

function publicSettings() {
  const s = store.get();
  return {
    ...s,
    demo: DEMO,
    startStep: START_STEP,
    os: process.platform,
    systemLocale: systemLocale(),
    about: { version: app.getVersion(), repoUrl: REPO_URL, releasesUrl: RELEASES_URL, canAutoUpdate: canAutoUpdate(), update: updateState },
    secureStorage: keys.available(),
    keys: Object.fromEntries(s.platforms.map((p) => [p.id, keys.has(p.id)])),
    types: Object.fromEntries(
      Object.entries(TYPES).map(([k, t]) => [
        k,
        {
          label: T(t.label),
          name: T(t.name),
          kind: t.kind,
          keyLabel: t.keyLabel ? T(t.keyLabel) : t.keyLabel,
          keyHint: t.keyHint ? T(t.keyHint) : t.keyHint,
          keyUrl: t.keyUrl,
          teamUrl: t.teamUrl || null,
          billingUrl: t.billingUrl || null,
          manualFirst: !!t.manualFirst,
          keyLinkLabel: t.keyLinkLabel ? T(t.keyLinkLabel) : null,
          billingLabel: t.billingLabel ? T(t.billingLabel) : null,
          usageUrl: t.usageUrl || null,
          usageLabel: t.usageLabel ? T(t.usageLabel) : null,
          guideUrl: t.guideUrl || null,
          guideLabel: t.guideLabel ? T(t.guideLabel) : null,
          extraField: t.extraField ? { ...t.extraField, label: T(t.extraField.label), placeholder: T(t.extraField.placeholder || '') } : null,
          guide: (GUIDES[k] || []).map((g) => T(g)),
          hasBalanceApi: !!t.hasBalanceApi,
        },
      ])
    ),
  };
}

// Turn a vendor or network error into a sentence that says what to do next.
function humanError(e, p) {
  const t = TYPES[p.type] || {};
  const name = t.name || p.name;
  const key = t.keyLabel ? T(t.keyLabel) : T('key');
  const st = e && e.status;
  if (st === 401) return t.keyLabel === 'API key'
    ? T('{name} didn’t accept this key. Check you copied all of it, then try again.', { name })
    : T('{name} didn’t accept this key. Check you copied all of it, and that it’s the {key}, not a normal API key.', { name, key });
  if (st === 403) return T('This key can’t read billing. Create the {key} from an owner or admin account on {name}.', { name, key });
  if (st === 404) return T('{name} didn’t recognise this account. Check the key, and the Team or Account ID if there is one.', { name });
  if (st === 429) return T('{name} asked us to slow down. Tokentank will try again at the next refresh.', { name });
  if (st >= 500) return T('{name} is having trouble right now. Tokentank will try again at the next refresh.', { name });
  if (st === 0) return /Timed out/.test(e.message) ? T('{name} took too long to answer. Check your internet connection and try again.', { name }) : T('Couldn’t reach {name}. Check your internet connection and try again.', { name });
  return (e && e.message) || T('Something went wrong. Try again in a minute.');
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

async function fetchOne(p, range = null) {
  const { start, end } = range || rangeFor(p.gauge);
  const rangeKey = ymd(start);
  const type = TYPES[p.type];
  if (!type) throw new Error('Unknown platform type');
  const args = { key: null, options: p.options, gauge: p.gauge, start, end, type: p.type };
  // A service whose numbers you type in (for example Grok while xAI hides management keys).
  if (p.options && p.options.manual) return { result: await TYPES.manual.impl.fetchUsage(args), rangeKey, start };
  if ((DEMO || FAKE_VENDORS) && p.type !== 'manual') return { result: await demo.fetchUsage(args), rangeKey, start };
  if (type.keyLabel) args.key = await keys.get(p.id);
  return { result: await type.impl.fetchUsage(args), rangeKey, start };
}

// Fetch one service and work out its gauge. Alerts only go out on a real refresh.
async function updateOne(p, s, { alerts = true } = {}) {
  const today = ymd(new Date());
  try {
    const { result, rangeKey, start } = await fetchOne(p);
    const samples = store.addSample(p.id, rangeKey, result.spend);
    const gauge = computeGauge(p.gauge, result);
    const insights = computeInsights({ gauge: p.gauge, gaugeInfo: gauge, result, samples, alerts: s.alerts });
    latest[p.id] = { result, gauge, insights, error: null, updatedAt: Date.now(), since: ymd(start) };
    if (!alerts) return;
    const due = [
      ...pendingAlerts({ name: p.name, gaugeInfo: gauge, insights, alerts: s.alerts, sent: store.sent(p.id), today }),
      ...budgets.alerts({ name: p.name, budgets: budgets.evaluate(p, result), sent: store.sent(p.id), enabled: s.alerts.budgets !== false }),
    ];
    for (const a of due) {
      if (Notification.isSupported()) new Notification({ title: a.title, body: a.body, icon: iconImage() }).show();
      store.markSent(p.id, a.key, today);
    }
  } catch (e) {
    // Keep the last good numbers on screen and show the error under them.
    latest[p.id] = { ...(latest[p.id] || {}), error: humanError(e, p), updatedAt: Date.now() };
  }
}

async function refresh(force = false) {
  if (refreshing) return;
  refreshing = true;
  send('refreshing', true);
  const s = store.get();
  await Promise.all(s.platforms.filter((p) => p.enabled).map((p) => updateOne(p, s)));
  refreshing = false;
  store.writeCache(latest);
  send('usage', latest);
  send('refreshing', false);
  updateTrayTooltip();
}

// After settings change (for example credits typed in), redraw the gauges now
// instead of waiting for the next refresh. Numbers already fetched are reused;
// a service is fetched again only when its date range moved or its numbers are typed in.
let regaugeRun = Promise.resolve();
function regauge() {
  regaugeRun = regaugeRun.then(async () => {
    const s = store.get();
    const refetch = [];
    for (const p of s.platforms.filter((x) => x.enabled)) {
      const cur = latest[p.id];
      const since = ymd(rangeFor(p.gauge).start);
      // Credits on Claude need the per-product split, which is only fetched in credits mode.
      const needsProducts = p.type === 'anthropic' && p.gauge?.mode === 'credits' && cur?.result?.daily?.length && !cur.result.daily.some((d) => d.by);
      if (p.options?.manual || needsProducts || (cur?.result && cur.since && cur.since !== since)) { refetch.push(p); continue; }
      if (!cur?.result) continue;
      const gauge = computeGauge(p.gauge, cur.result);
      const h = store.history[p.id];
      const samples = h && h.range === cur.since ? h.samples : [];
      latest[p.id] = { ...cur, gauge, insights: computeInsights({ gauge: p.gauge, gaugeInfo: gauge, result: cur.result, samples, alerts: s.alerts }) };
    }
    await Promise.all(refetch.map((p) => updateOne(p, s, { alerts: false })));
    store.writeCache(latest);
    send('usage', latest);
    updateTrayTooltip();
  }).catch(() => {});
  return regaugeRun;
}

function updateTrayTooltip() {
  if (!tray) return;
  const s = store.get();
  const api = s.platforms.filter((p) => p.enabled && latest[p.id]?.result).reduce((a, p) => a + latest[p.id].result.spend, 0);
  const total = api + budgets.subscriptionsUSD(s.subscriptions || [], s.currency).total;
  const amount = new Intl.NumberFormat(I18n.locale(), { style: 'currency', currency: s.currency.code || 'USD' }).format(total * (Number(s.currency.rate) || 1));
  tray.setToolTip(T('Tokentank: {amount} this month', { amount }));
}

// "Start with Windows": only once setup is done, and only for the installed app
// (not while running from source with npm start).
function applyLoginItem() {
  if (DEMO || !app.isPackaged) return;
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  const s = store.get();
  app.setLoginItemSettings({ openAtLogin: !!(s.launchAtLogin && s.firstRunDone) });
}

// ---------- updates ----------
// The installed app updates itself from GitHub Releases (electron-updater).
// The zip and portable copies can't replace themselves, so they only ask GitHub
// whether a newer version exists and send you to its download page.
let updateState = { status: 'idle', message: '' };
function setUpdate(status, message = '', version = null) {
  updateState = { status, message, version };
  send('settings', publicSettings());
  buildTrayMenu();
}
function installUpdate() {
  // Silent (no installer wizard), then start Tokentank again. The installer keeps the
  // folder it was installed to (read from the registry) and the user's shortcuts.
  if (updater && updateState.status === 'ready') updater.quitAndInstall(true, true);
}
function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
async function checkLatestRelease() {
  setUpdate('checking', T('Checking for updates…'));
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch('https://api.github.com/repos/ishboogoo/tokentank/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Tokentank' },
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) throw new Error(String(res.status));
    const tag = String((await res.json()).tag_name || '');
    const latest = tag.replace(/^v/, '');
    if (latest && newer(latest, app.getVersion())) setUpdate('available', T('Version {version} is available.', { version: latest }), latest);
    else setUpdate('current', T('You have the latest version.'));
  } catch {
    setUpdate('error', 'Couldn’t check for updates right now. Check your internet connection.');
  }
}
function canAutoUpdate() {
  // Only the installed build carries app-update.yml; the zip and portable builds don't.
  // A Mac build installs updates itself only when it is Developer ID signed.
  const fs = require('fs');
  const hasFeed = app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  const macSigned = Boolean(require('../package.json').macSigned);
  return updatePath({ platform: process.platform, packaged: app.isPackaged, hasFeed, demo: DEMO, portable: IS_PORTABLE, macSigned }) === 'self';
}
let updater = null;
function getUpdater() {
  if (updater) return updater;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  let pending = null;
  updater.on('checking-for-update', () => setUpdate('checking', T('Checking for updates…')));
  updater.on('update-not-available', () => setUpdate('current', T('You have the latest version.')));
  updater.on('update-available', (i) => { pending = i.version; setUpdate('downloading', T('Downloading version {version}…', { version: i.version }), i.version); });
  updater.on('download-progress', (p) => setUpdate('downloading', T('Downloading version {version}… {pct}%', { version: pending, pct: Math.round(p.percent || 0) }), pending));
  updater.on('update-downloaded', (i) => setUpdate('ready', T('Version {version} is ready to install.', { version: i.version }), i.version));
  updater.on('error', () => setUpdate('error', T('Couldn’t check for updates right now. Check your internet connection.')));
  return updater;
}
async function checkForUpdates(manual = false) {
  if (DEMO || !app.isPackaged) {
    if (manual) setUpdate('error', T('Updates are off while running from source or in demo mode.'));
    return;
  }
  if (!manual && store.get().autoUpdate === false) return;
  if (['downloading', 'ready'].includes(updateState.status)) return;
  if (!canAutoUpdate()) return checkLatestRelease();
  try {
    await getUpdater().checkForUpdates();
  } catch {
    setUpdate('error', 'Couldn’t check for updates right now. Check your internet connection.');
  }
}

function schedule() {
  clearInterval(timer);
  const mins = Math.max(5, Number(store.get().refreshMinutes) || 15);
  timer = setInterval(() => refresh(), mins * 60 * 1000);
}

function validId(id) {
  return typeof id === 'string' && store.get().platforms.some((p) => p.id === id);
}

// The last days of daily spend for each service that reports it (History and its export).
// The export reuses what History just loaded, for 10 minutes, so it doesn't ask the vendors again.
let historyCache = null;
async function loadHistory(days = 30, { reuse = false } = {}) {
  const n = Math.min(Math.max(Number(days) || 30, 1), 90);
  if (reuse && historyCache && historyCache.days === n && Date.now() - historyCache.at < 10 * 60000) return historyCache.data;
  const s = store.get();
  const end = new Date();
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) - (n - 1) * 864e5);
  const out = await Promise.all(s.platforms.filter((p) => p.enabled && !p.options?.manual).map(async (p) => {
    try {
      const { result } = await fetchOne(p, { start, end });
      if (!result.daily || !result.daily.length) return null;
      return { id: p.id, name: p.name, currency: result.currency || 'USD', daily: result.daily.map(({ date, usd }) => ({ date, usd })), itemDaily: result.itemDaily || {} };
    } catch (e) {
      return { id: p.id, name: p.name, error: humanError(e, p) };
    }
  }));
  const data = { start: ymd(start), end: ymd(end), services: out.filter(Boolean) };
  historyCache = { days: n, at: Date.now(), data };
  return data;
}

function registerIpc() {
  ipcMain.handle('settings:get', () => publicSettings());
  ipcMain.handle('settings:save', (_e, next) => {
    const cur = store.get();
    // The UI may only change these fields.
    const allowed = ['refreshMinutes', 'alwaysOnTop', 'launchAtLogin', 'autoUpdate', 'firstRunDone', 'detail', 'currency', 'opacity', 'collapsed', 'alerts', 'platforms', 'subscriptions', 'language'];
    if ('language' in next && !['auto', ...I18n.LANGUAGES.map(([k]) => k)].includes(next.language)) delete next.language;
    const patch = {};
    for (const k of allowed) if (k in next) patch[k] = next[k];
    store.set({ ...cur, ...patch });
    const s = store.get();
    if (s.language !== cur.language) { applyLanguage(); buildTrayMenu(); updateTrayTooltip(); }
    win.setAlwaysOnTop(!!s.alwaysOnTop, 'floating');
    followSpaces(s.alwaysOnTop);
    applyLoginItem();
    schedule();
    // Opening or closing a row is only layout, so it doesn't redraw the gauges.
    const shape = (list) => JSON.stringify((list || []).map(({ expanded, ...rest }) => rest));
    if ('platforms' in patch && shape(cur.platforms) !== shape(s.platforms)) regauge();
    return publicSettings();
  });
  ipcMain.handle('platform:add', (_e, { type, name }) => {
    const t = TYPES[type];
    if (!t) throw new Error('Unknown type');
    const s = store.get();
    const id = `${type}-${Date.now().toString(36)}`;
    const p = platform(id, type, String(name || T(t.name) || t.label).slice(0, 40), {}, t.kind);
    p.enabled = type === 'manual'; // others switch on once their key passes the test
    p.show = { ...(PRESETS[s.detail] || PRESETS.standard) };
    store.set({ ...s, platforms: [...s.platforms, p] });
    return { ...publicSettings(), addedId: id };
  });
  ipcMain.handle('platform:remove', (_e, id) => {
    if (!validId(id)) return publicSettings();
    keys.remove(id);
    delete latest[id];
    const s = store.get();
    store.set({ ...s, platforms: s.platforms.filter((p) => p.id !== id) });
    return publicSettings();
  });
  ipcMain.handle('key:set', async (_e, { id, key }) => {
    if (!validId(id)) throw new Error('Unknown platform');
    await keys.set(id, key);
    return publicSettings();
  });
  // Setup screen: try a pasted key before saving it. Returns { ok, spend } or { ok: false, error }.
  ipcMain.handle('key:test', async (_e, { id, key, extra }) => {
    if (!validId(id)) return { ok: false, error: T('Unknown service') };
    const clean = String(key || '').trim();
    if (!clean) return { ok: false, error: T('Paste a key first.') };
    if (!keys.available()) return { ok: false, error: T('Secure storage is not available on this computer, so the key cannot be saved.') };
    const s = store.get();
    const p = s.platforms.find((x) => x.id === id);
    const type = TYPES[p.type];
    if (!type || !type.keyLabel) return { ok: false, error: T('This service has no key.') };
    try {
      const options = { ...p.options };
      for (const [k, v] of Object.entries(extra || {})) if (['teamId', 'accountId'].includes(k) && v != null) options[k] = String(v).trim();
      const end = new Date();
      const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
      const args = { key: clean, options, gauge: { mode: 'spend' }, start, end, type: p.type };
      if (FAKE_VENDORS && /wrong/.test(clean)) throw Object.assign(new Error('rejected'), { status: 401 });
      const result = FAKE_VENDORS ? await demo.fetchUsage(args) : await type.impl.fetchUsage(args);
      await keys.set(id, clean);
      delete options.manual; // a working key replaces typed-in numbers
      store.set({
        ...s,
        platforms: s.platforms.map((x) => (x.id === id ? { ...x, enabled: true, options } : x)),
      });
      refresh();
      return { ok: true, spend: result.spend };
    } catch (e) {
      return { ok: false, error: humanError(e, p), status: e.status ?? null };
    }
  });
  ipcMain.handle('key:remove', (_e, id) => {
    if (validId(id)) keys.remove(id);
    delete latest[id];
    return publicSettings();
  });
  ipcMain.handle('usage:get', () => latest);
  // The last 30 days of daily spend for each service that reports it, for History.
  ipcMain.handle('history:get', (_e, days = 30) => loadHistory(days));
  // Save the spend report: an Excel workbook (several sheets) or a plain CSV, as the user picks.
  ipcMain.handle('history:export', async (_e, days = 30) => {
    const history = await loadHistory(days, { reuse: true });
    const s = store.get();
    const stamp = ymd(new Date());
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: T('Export spend history'),
      defaultPath: path.join(app.getPath('downloads'), `tokentank-spend-${stamp}.xlsx`),
      filters: [{ name: T('Excel workbook'), extensions: ['xlsx'] }, { name: 'CSV', extensions: ['csv'] }],
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    if (/\.csv$/i.test(filePath)) {
      fs.writeFileSync(filePath, '\ufeff' + report.toCsv(history), 'utf8'); // BOM so Excel reads it as UTF-8
    } else {
      const platforms = s.platforms.filter((p) => p.enabled);
      const sheets = report.buildSheets({ history, platforms, latest, subscriptions: s.subscriptions || [], now: new Date() });
      fs.writeFileSync(/\.xlsx$/i.test(filePath) ? filePath : `${filePath}.xlsx`, writeXlsx(sheets));
    }
    return { ok: true, file: path.basename(filePath) };
  });
  ipcMain.handle('usage:refresh', () => refresh(true).then(() => latest));
  ipcMain.on('window:height', (_e, h) => applyHeight(h));
  ipcMain.on('window:hide', () => {
    win.hide();
    // The first time, say where the widget went: the tray icon is easy to miss.
    if (store.get().hideTipShown || DEMO) return;
    store.patch({ hideTipShown: true });
    const title = T('Tokentank is still running');
    const content = process.platform === 'darwin'
      ? T('Click the Tokentank icon in the menu bar to open it again.')
      : T('Click the Tokentank icon near the clock to open it again. It may be under the ^ arrow.');
    if (process.platform === 'win32' && tray) tray.displayBalloon({ title, content, icon: iconImage() });
    else if (Notification.isSupported()) new Notification({ title, body: content, icon: iconImage() }).show();
  });
  // Sample-data preview: restart in demo mode (read-only), or back to your own setup.
  ipcMain.on('preview:set', (_e, on) => {
    const args = process.argv.slice(1).filter((a) => a !== '--demo' && a !== '--after-preview');
    app.relaunch({ args: on ? [...args, '--demo'] : [...args, '--after-preview'] });
    app.exit(0);
  });
  ipcMain.handle('update:check', async () => {
    await checkForUpdates(true);
    return publicSettings();
  });
  ipcMain.on('update:install', installUpdate);
  ipcMain.on('window:ontop', (_e, on) => setOnTop(!!on));
  ipcMain.on('open:link', (_e, url) => {
    if (SAFE_LINKS.has(url)) shell.openExternal(url);
  });
}

if (process.platform === 'win32') app.setAppUserModelId(APP_ID); // needed for notifications on Windows

app.whenReady().then(async () => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  const dir = app.getPath('userData');
  store = new Store(dir, { readOnly: DEMO });
  applyLanguage();
  keys = new KeyStore(dir, safeStorage);
  await keys.init();
  if (DEMO) {
    // Demo mode shows made-up numbers for a few platforms. Read-only: your real settings stay untouched.
    const now = new Date();
    const first = ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
    const monthEnd = ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)));
    const mk = (type, patch = {}) => {
      const p = platform(type, type, TYPES[type].name, {}, TYPES[type].kind);
      p.enabled = true;
      return { ...p, ...patch, gauge: { ...p.gauge, ...(patch.gauge || {}) } };
    };
    const s = store.get();
    s.platforms = [
      mk('anthropic', { gauge: { mode: 'spend', limit: 100 } }),
      mk('openai', {
        expanded: true,
        gauge: {
          mode: 'credits',
          source: 'manual',
          grants: [
            { label: T('Monthly free credit'), amount: 25, asOf: first, expires: monthEnd },
            { label: T('Prepaid top-up'), amount: 40, asOf: first, expires: null },
          ],
        },
      }),
      mk('xai', { gauge: { mode: 'credits', source: 'api', apiStartAmount: 25 } }),
      mk('openrouter'),
      mk('elevenlabs'),
    ];
    s.firstRunDone = true;
    store.data = s;
  }
  if (!DEMO) latest = store.readCache();
  registerIpc();
  applyLoginItem();
  createWindow();
  createTray();
  schedule();
  win.webContents.once('did-finish-load', () => refresh());
  // Check for a new release shortly after start, then every 6 hours.
  setTimeout(() => checkForUpdates(false), 30 * 1000);
  setInterval(() => checkForUpdates(false), 6 * 60 * 60 * 1000);
});

app.on('window-all-closed', (e) => e.preventDefault());
