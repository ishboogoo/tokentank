'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { updatePath } = require('../src/core/updatepath');

const base = { packaged: true, hasFeed: true, demo: false, portable: false, macSigned: false };

test('installed Windows app updates itself', () => {
  assert.equal(updatePath({ ...base, platform: 'win32' }), 'self');
});
test('portable Windows app only offers a link', () => {
  assert.equal(updatePath({ ...base, platform: 'win32', portable: true }), 'link');
});
test('unsigned Mac app only offers a link, since macOS would reject the update', () => {
  assert.equal(updatePath({ ...base, platform: 'darwin' }), 'link');
});
test('Developer ID signed Mac app updates itself', () => {
  assert.equal(updatePath({ ...base, platform: 'darwin', macSigned: true }), 'self');
});
test('running from source or demo never self-updates', () => {
  assert.equal(updatePath({ ...base, platform: 'win32', packaged: false }), 'link');
  assert.equal(updatePath({ ...base, platform: 'darwin', macSigned: true, demo: true }), 'link');
});
test('Linux only offers a link', () => {
  assert.equal(updatePath({ ...base, platform: 'linux' }), 'link');
});
