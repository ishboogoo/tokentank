'use strict';
// After the Windows files are code-signed, their bytes change, so the SHA-512
// and size that electron-builder wrote into latest.yml (and the .blockmap used
// for small, differential updates) no longer match. Installed copies refuse an
// update whose hash doesn't match, so this script brings them back in line.
//
//   node scripts/refresh-update-info.js dist
//
// It rewrites dist/latest.yml and rebuilds each matching .blockmap in place.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sha512Base64(file) {
  return crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
}

// Pure part, so it can be tested: given the parsed latest.yml and a lookup of
// fresh { sha512, size } per file name, return the updated object.
function applyFreshHashes(info, fresh) {
  const out = { ...info };
  out.files = (info.files || []).map((entry) => {
    const name = path.basename(entry.url);
    const f = fresh[name];
    if (!f) return entry;
    return { ...entry, sha512: f.sha512, size: f.size };
  });
  if (info.path && fresh[path.basename(info.path)]) {
    out.sha512 = fresh[path.basename(info.path)].sha512;
  }
  return out;
}

async function rebuildBlockmap(file) {
  const blockmap = `${file}.blockmap`;
  if (!fs.existsSync(blockmap)) return;
  try {
    const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap');
    await buildBlockMap(file, 'gzip', blockmap);
    console.log(`rebuilt ${path.basename(blockmap)}`);
  } catch (err) {
    // Without a matching block map, installed copies fall back to downloading
    // the whole installer, which still works. A stale one would not.
    fs.rmSync(blockmap);
    console.warn(`could not rebuild ${path.basename(blockmap)} (${err.message}); removed it, updates will download in full`);
  }
}

async function main(dir) {
  const yaml = require('js-yaml');
  const latest = path.join(dir, 'latest.yml');
  const info = yaml.load(fs.readFileSync(latest, 'utf8'));
  const fresh = {};
  for (const entry of info.files || []) {
    const name = path.basename(entry.url);
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) throw new Error(`${name} is listed in latest.yml but missing from ${dir}`);
    await rebuildBlockmap(file);
    fresh[name] = { sha512: sha512Base64(file), size: fs.statSync(file).size };
  }
  const updated = applyFreshHashes(info, fresh);
  fs.writeFileSync(latest, yaml.dump(updated, { lineWidth: -1 }));
  for (const [name, f] of Object.entries(fresh)) console.log(`${name}: ${f.size} bytes, sha512 ${f.sha512.slice(0, 16)}…`);
}

if (require.main === module) {
  main(process.argv[2] || 'dist').catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { applyFreshHashes, sha512Base64, main };
