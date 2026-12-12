// Every English string the interface shows has a Japanese translation, with the same
// {placeholders}, and the Japanese table has nothing the code no longer uses.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const I18n = require('../src/i18n');
const ja = require('../src/i18n/ja');

// The English strings: the first argument of every T('…') and N('…') in src.
function englishStrings() {
  const files = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) { if (f.name !== 'i18n') walk(p); } else if (f.name.endsWith('.js')) files.push(p);
    }
  };
  walk(path.join(__dirname, '../src'));
  const keys = new Map();
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\b[TN]\('((?:[^'\\\n]|\\.)*)'/g)) {
      const s = m[1].replace(/\\(.)/g, '$1');
      if (!keys.has(s)) keys.set(s, path.relative(path.join(__dirname, '..'), file));
    }
  }
  return keys;
}
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const en = englishStrings();

test('the code has English strings to translate', () => {
  assert.ok(en.size > 300, `found only ${en.size}`);
});

test('every English string has a Japanese translation', () => {
  const missing = [...en.keys()].filter((k) => !(k in ja));
  assert.deepEqual(missing, [], `missing in ja.js:\n${missing.join('\n')}`);
});

test('translations keep the same {placeholders}', () => {
  const bad = [...en.keys()].filter((k) => k in ja && placeholders(k).join() !== placeholders(ja[k]).join());
  assert.deepEqual(bad, []);
});

test('ja.js has no strings the code no longer uses', () => {
  const unused = Object.keys(ja).filter((k) => !en.has(k));
  assert.deepEqual(unused, []);
});

test('no translation is empty, and product names stay in English', () => {
  for (const [k, v] of Object.entries(ja)) {
    assert.ok(typeof v === 'string' && v.trim(), `empty: ${k}`);
    for (const name of ['Claude', 'OpenAI', 'Grok', 'Tokentank', 'Claude Code', 'ChatGPT']) {
      if (k.includes(name)) assert.ok(v.includes(name), `"${name}" should stay in: ${k} -> ${v}`);
    }
  }
});

test('the language follows the computer unless one is picked', () => {
  assert.equal(I18n.resolve('auto', 'ja-JP'), 'ja');
  assert.equal(I18n.resolve('auto', 'ja'), 'ja');
  assert.equal(I18n.resolve('auto', 'en-GB'), 'en');
  assert.equal(I18n.resolve('auto', 'fr-FR'), 'en');
  assert.equal(I18n.resolve('en', 'ja-JP'), 'en');
  assert.equal(I18n.resolve('ja', 'en-US'), 'ja');
  assert.equal(I18n.resolve(undefined, 'ja-JP'), 'ja');
  assert.equal(I18n.resolve('xx', 'en-US'), 'en');
});

test('T fills placeholders and switches language', () => {
  try {
    I18n.setLanguage('ja', 'en-US');
    assert.equal(I18n.T('{n} days', { n: 3 }), ja['{n} days'].replace('{n}', '3'));
    assert.equal(I18n.locale(), 'ja-JP');
    I18n.setLanguage('en', 'en-GB');
    assert.equal(I18n.T('{n} days', { n: 3 }), '3 days');
    assert.equal(I18n.locale(), 'en-GB');
  } finally {
    I18n.setLanguage('en', 'en-US');
  }
});
