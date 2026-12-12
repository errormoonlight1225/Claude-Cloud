#!/usr/bin/env node
'use strict';
/**
 * Generate an Open Craft server sync manifest from a folder (e.g. your server
 * or a reference client). Upload the folder + opencraft-sync.json to any static
 * host, then give players the URL of the json.
 *
 *   node scripts/make-sync-manifest.js <dir> [--base-url URL] [--name NAME]
 *        [--folders mods,config] [--minecraft 1.20.1] [--server host:port]
 *        [--no-exclusive] [--out file]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const dir = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--') || args[i - 1] === '--no-exclusive'));
if (!dir || !fs.existsSync(dir)) {
  console.error('usage: make-sync-manifest <dir> [--base-url URL] [--name NAME] [--folders mods,config] [--minecraft VER] [--server HOST] [--no-exclusive] [--out FILE]');
  process.exit(1);
}
const folders = opt('folders', 'mods').split(',').map((s) => s.trim()).filter(Boolean);
const files = [];
for (const folder of folders) {
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (!e.name.endsWith('.disabled') && !e.name.startsWith('.')) {
        const buf = fs.readFileSync(p);
        const rel = path.relative(dir, p).split(path.sep).join('/');
        files.push({ path: rel, url: rel.split('/').map(encodeURIComponent).join('/'), sha1: crypto.createHash('sha1').update(buf).digest('hex'), size: buf.length });
      }
    }
  };
  walk(path.join(dir, folder));
}
const manifest = {
  format: 'opencraft-sync',
  version: 1,
  name: opt('name', path.basename(path.resolve(dir))),
  minecraft: opt('minecraft'),
  server: opt('server'),
  baseUrl: opt('base-url', ''),
  exclusive: args.includes('--no-exclusive') ? [] : ['mods'],
  files,
};
const out = opt('out', path.join(dir, 'opencraft-sync.json'));
fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
console.log(`wrote ${out} (${files.length} files)`);
