// Builds the two colour scales (50-950) from the icon's colours and writes them
// into src/renderer/styles.css between the "palette:start" and "palette:end" markers.
//   node docs/brand/source/make_palette.js          rewrite the block
//   node docs/brand/source/make_palette.js --print  print it only
// Same idea as uicolors.app: the icon colour sits exactly on the step nearest its
// lightness, the other steps keep its hue and get lighter or darker in OKLCH.
'use strict';
const fs = require('fs');
const path = require('path');

// Keep in step with make_svgs.py (FRAME and LEVEL).
const ICON = { magenta: '#FF2BD6', cyan: '#19F3FF' };
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
// Target OKLCH lightness per step, close to Tailwind's scales.
const L_TARGET = [0.977, 0.948, 0.9, 0.83, 0.75, 0.67, 0.58, 0.5, 0.43, 0.37, 0.27];
// Share of the icon colour's chroma each step tries to keep (gamut permitting).
const C_SHARE = [0.12, 0.26, 0.5, 0.78, 0.95, 1, 1, 0.92, 0.8, 0.68, 0.55];

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLin = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklch(rgb) {
  const [r, g, b] = rgb.map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}
function oklchToLinRgb([L, C, H]) {
  const A = C * Math.cos(H), B = C * Math.sin(H);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
const inGamut = (lin) => lin.every((c) => c >= -1e-4 && c <= 1 + 1e-4);
function oklchToHex(lch) {
  // Lower chroma until the colour fits in sRGB, keeping hue and lightness.
  let [L, C, H] = lch;
  let lin = oklchToLinRgb([L, C, H]);
  for (let i = 0; i < 40 && !inGamut(lin); i++) { C *= 0.95; lin = oklchToLinRgb([L, C, H]); }
  return '#' + lin.map((c) => Math.round(Math.min(1, Math.max(0, fromLin(c))) * 255).toString(16).padStart(2, '0')).join('');
}

function scale(hex) {
  const [L0, C0, H0] = rgbToOklch(hexToRgb(hex));
  let anchor = 0;
  L_TARGET.forEach((l, i) => { if (Math.abs(l - L0) < Math.abs(L_TARGET[anchor] - L0)) anchor = i; });
  // Stretch the targets on each side so the anchor step lands on the icon's lightness.
  const lightAt = (i) => {
    if (i === anchor) return L0;
    const [end, endL] = i < anchor ? [0, L_TARGET[0]] : [STEPS.length - 1, L_TARGET[STEPS.length - 1]];
    const t = (L_TARGET[i] - L_TARGET[anchor]) / (endL - L_TARGET[anchor]);
    return L0 + t * (L_TARGET[end] - L0);
  };
  const out = {};
  STEPS.forEach((step, i) => {
    out[step] = i === anchor ? hex.toLowerCase() : oklchToHex([lightAt(i), C0 * C_SHARE[i] / C_SHARE[anchor], H0]);
  });
  return { steps: out, anchor: STEPS[anchor] };
}

function block() {
  const lines = ['/* palette:start (made by docs/brand/source/make_palette.js; edit there) */', ':root {'];
  for (const [name, hex] of Object.entries(ICON)) {
    const { steps, anchor } = scale(hex);
    lines.push(`  /* ${name}: the icon's ${hex} is ${name}-${anchor} */`);
    lines.push('  ' + STEPS.map((s) => `--${name}-${s}: ${steps[s]};`).join(' '));
  }
  lines.push('}', '/* palette:end */');
  return lines.join('\n');
}

if (require.main === module) {
  const css = block();
  if (process.argv.includes('--print')) { console.log(css); process.exit(0); }
  const file = path.join(__dirname, '../../../src/renderer/styles.css');
  const src = fs.readFileSync(file, 'utf8');
  const re = /\/\* palette:start[\s\S]*?\/\* palette:end \*\//;
  if (!re.test(src)) throw new Error('No palette:start / palette:end block in styles.css');
  fs.writeFileSync(file, src.replace(re, css));
  console.log('Updated the palette in styles.css');
}

module.exports = { ICON, STEPS, scale, block, rgbToOklch, hexToRgb };
