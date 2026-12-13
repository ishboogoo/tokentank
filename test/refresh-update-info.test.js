'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { applyFreshHashes, sha512Base64, main } = require('../scripts/refresh-update-info');

const original = {
  version: '0.4.0',
  files: [{ url: 'Tokentank-Setup-0.4.0.exe', sha512: 'OLD', size: 10 }],
  path: 'Tokentank-Setup-0.4.0.exe',
  sha512: 'OLD',
  releaseDate: '2026-12-13T00:00:00.000Z',
};

test('signed installer hash and size replace the unsigned ones in latest.yml', () => {
  const out = applyFreshHashes(original, { 'Tokentank-Setup-0.4.0.exe': { sha512: 'NEW', size: 12 } });
  assert.deepEqual(out.files, [{ url: 'Tokentank-Setup-0.4.0.exe', sha512: 'NEW', size: 12 }]);
  assert.equal(out.sha512, 'NEW');
  assert.equal(out.version, '0.4.0');
  assert.equal(out.releaseDate, original.releaseDate);
  assert.equal(original.sha512, 'OLD', 'input is left alone');
});

test('files that were not re-hashed keep their entries', () => {
  const out = applyFreshHashes(original, {});
  assert.deepEqual(out, original);
});

test('rewrites latest.yml on disk to match the files next to it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-update-'));
  const exe = path.join(dir, 'Tokentank-Setup-0.4.0.exe');
  fs.writeFileSync(exe, 'signed bytes');
  fs.writeFileSync(path.join(dir, 'latest.yml'), yaml.dump(original));
  await main(dir);
  const written = yaml.load(fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8'));
  assert.equal(written.sha512, sha512Base64(exe));
  assert.equal(written.files[0].size, Buffer.byteLength('signed bytes'));
  fs.rmSync(dir, { recursive: true });
});
