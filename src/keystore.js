'use strict';
// API keys are encrypted with Electron's safeStorage, which on Windows uses
// DPAPI (tied to your Windows user account) and on macOS the Keychain.
// The encrypted blobs live in keys.json next to settings. Keys are only
// decrypted inside the main process, right before calling the vendor's API,
// and are never sent to the widget's UI, logged, or sent anywhere else.
const fs = require('fs');
const path = require('path');

class KeyStore {
  constructor(dir, safeStorage) {
    this.file = path.join(dir, 'keys.json');
    this.safe = safeStorage;
    this.ok = false;
    try {
      this.blobs = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.blobs = {};
    }
  }
  /** Call once after the app is ready. */
  async init() {
    try {
      this.ok = await this.safe.isAsyncEncryptionAvailable();
    } catch {
      this.ok = false;
    }
    return this.ok;
  }
  available() {
    return this.ok;
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.blobs), { mode: 0o600 });
  }
  async set(id, key) {
    if (!this.ok) throw new Error('Secure storage is not available on this computer, so the key was not saved.');
    const clean = String(key || '').trim();
    if (!clean) throw new Error('The key is empty.');
    this.blobs[id] = (await this.safe.encryptStringAsync(clean)).toString('base64');
    this.save();
  }
  async get(id) {
    const b = this.blobs[id];
    if (!b || !this.ok) return null;
    try {
      const { result, shouldReEncrypt } = await this.safe.decryptStringAsync(Buffer.from(b, 'base64'));
      if (shouldReEncrypt) await this.set(id, result);
      return result;
    } catch {
      return null;
    }
  }
  has(id) {
    return Boolean(this.blobs[id]);
  }
  remove(id) {
    delete this.blobs[id];
    this.save();
  }
}

module.exports = { KeyStore };
