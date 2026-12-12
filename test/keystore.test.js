'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { KeyStore } = require('../src/keystore');
const { Store } = require('../src/settings');

// Stand-in for Electron's safeStorage (DPAPI on Windows).
const fakeSafe = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decryptStringAsync: async (b) => ({ result: Buffer.from([...b].map((x) => x ^ 0x5a)).toString(), shouldReEncrypt: false }),
};

test('keys are stored encrypted and never in settings.json', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiw-'));
  const ks = new KeyStore(dir, fakeSafe);
  await ks.init();
  await ks.set('openai', '  sk-admin-SECRET  ');
  const raw = fs.readFileSync(path.join(dir, 'keys.json'), 'utf8');
  assert.doesNotMatch(raw, /SECRET/);
  const again = new KeyStore(dir, fakeSafe);
  await again.init();
  assert.equal(await again.get('openai'), 'sk-admin-SECRET');
  const st = new Store(dir);
  st.patch({ refreshMinutes: 30 });
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), /SECRET/);
  ks.remove('openai');
  assert.equal(ks.has('openai'), false);
});

test('refuses to save when secure storage is unavailable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiw-'));
  const ks = new KeyStore(dir, { ...fakeSafe, isAsyncEncryptionAvailable: async () => false });
  await ks.init();
  await assert.rejects(ks.set('x', 'k'), /Secure storage/);
});

test('settings keep defaults and demo mode writes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiw-'));
  const st = new Store(dir, { readOnly: true });
  st.patch({ refreshMinutes: 5 });
  assert.equal(fs.existsSync(path.join(dir, 'settings.json')), false);
  assert.equal(st.get().platforms.length, 0);
  assert.equal(st.get().alerts.expiryDays, 7);
});
