'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { fitHeight } = require('../src/core/windowfit');

const area = { y: 0, height: 1040 }; // 1080p screen minus a 40 px taskbar

test('the window takes the height its content asks for', () => {
  assert.equal(fitHeight(697.4, area, 24), 697);
  assert.equal(fitHeight(212, area, 24), 212);
});

test('expanding then collapsing goes straight back to the small height', () => {
  const heights = [212, 786, 212, 786, 212].map((h) => fitHeight(h, area, 24));
  assert.deepEqual(heights, [212, 786, 212, 786, 212]);
});

test('never taller than the space below the window, or than 900', () => {
  assert.equal(fitHeight(1200, area, 24), 900);
  assert.equal(fitHeight(800, area, 600), 1040 - 600 - 8);
});

test('stays usable near the bottom of the screen and never collapses to nothing', () => {
  assert.equal(fitHeight(600, area, 1000), 200);
  assert.equal(fitHeight(0, area, 24), 48);
  assert.equal(fitHeight(NaN, area, 24), 48);
});
