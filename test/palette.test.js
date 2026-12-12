// The colour scales come from the icon, and the accent and level stay readable in both themes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const palette = require('../docs/brand/source/make_palette.js');

// Windows checkouts can turn line endings into CRLF; compare with plain LF.
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const css = read('../src/renderer/styles.css');
const svgSource = read('../docs/brand/source/make_svgs.py');

function vars(block) {
  const out = {};
  for (const m of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
const firstRoot = css.slice(css.indexOf(':root {', css.indexOf('palette:end')));
const dark = vars(firstRoot.slice(0, firstRoot.indexOf('\n}')));
const lightStart = css.indexOf('@media (prefers-color-scheme: light)');
const light = { ...dark, ...vars(css.slice(lightStart, css.indexOf('\n  }\n}', lightStart))) };
const scales = vars(css.slice(css.indexOf('palette:start'), css.indexOf('palette:end')));

function resolve(theme, name) {
  let v = theme[name];
  for (let i = 0; i < 5 && v && v.startsWith('var('); i++) {
    const ref = v.slice(6, -1);
    v = theme[ref] ?? scales[ref];
  }
  return v;
}
const lum = (hex) => {
  const [r, g, b] = palette.hexToRgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// The material and a grouped list on top of it, flattened to solid colours.
const BG = { dark: ['#1e1e20', '#2a2a2c'], light: ['#f6f6f8', '#ffffff'] };

test('the palette block in styles.css is what make_palette.js makes', () => {
  assert.ok(css.includes(palette.block()), 'run: node docs/brand/source/make_palette.js');
});

test('the scales use the same magenta and cyan as the icon', () => {
  assert.ok(svgSource.includes(`'${palette.ICON.magenta}', '${palette.ICON.cyan}'`), 'make_svgs.py FRAME and LEVEL match make_palette.js ICON');
  assert.equal(scales['magenta-500'], palette.ICON.magenta.toLowerCase());
  assert.equal(scales['cyan-200'], palette.ICON.cyan.toLowerCase());
  for (const name of ['magenta', 'cyan']) {
    const L = palette.STEPS.map((s) => lum(scales[`${name}-${s}`]));
    for (let i = 1; i < L.length; i++) assert.ok(L[i] < L[i - 1], `${name} gets darker step by step`);
  }
});

for (const [themeName, theme] of [['dark', dark], ['light', light]]) {
  test(`${themeName}: accent text meets 4.5:1, accent fills and the level meet 3:1`, () => {
    for (const bg of BG[themeName]) {
      assert.ok(contrast(resolve(theme, 'accent-text'), bg) >= 4.5, `accent-text on ${bg}`);
      assert.ok(contrast(resolve(theme, 'accent'), bg) >= 3, `accent on ${bg}`);
      assert.ok(contrast(resolve(theme, 'level'), bg) >= 3, `level on ${bg}`);
    }
    assert.ok(contrast(resolve(theme, 'on-accent'), resolve(theme, 'accent')) >= 4.5, 'text on the primary button');
  });
}

test('the light theme really overrides the accent and level', () => {
  assert.notEqual(resolve(light, 'accent'), resolve(dark, 'accent'));
  assert.notEqual(resolve(light, 'level'), resolve(dark, 'level'));
});
