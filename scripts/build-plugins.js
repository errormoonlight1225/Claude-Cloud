#!/usr/bin/env node
'use strict';
/**
 * Packs every folder in builtin-plugins/ and examples/plugins/ into an .ocplugin archive and
 * regenerates plugin-source/index.json (a ready-to-host plugin source).
 *
 *   node scripts/build-plugins.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

const ROOT = path.join(__dirname, '..');
const SRCS = [path.join(ROOT, 'builtin-plugins'), path.join(ROOT, 'examples', 'plugins')];
const OUT = path.join(ROOT, 'plugin-source');
const OUT_PLUGINS = path.join(OUT, 'plugins');
const FIXED_TIME = new Date('2026-01-01T00:00:00Z');

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

fs.mkdirSync(OUT_PLUGINS, { recursive: true });
for (const f of fs.readdirSync(OUT_PLUGINS)) if (f.endsWith('.ocplugin')) fs.rmSync(path.join(OUT_PLUGINS, f));

const index = {
  name: 'Open Craft 示例源',
  description: 'Official example plugins for Open Craft Launcher',
  plugins: [],
};

const dirs = SRCS.flatMap((src) => fs.readdirSync(src).map((name) => path.join(src, name))).sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
for (const dir of dirs) {
  if (!fs.statSync(dir).isDirectory()) continue;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
  const zip = new AdmZip();
  for (const rel of walk(dir)) {
    zip.addFile(rel, fs.readFileSync(path.join(dir, rel)));
    zip.getEntry(rel).header.time = FIXED_TIME;
  }
  const file = `${manifest.id}-${manifest.version}.ocplugin`;
  const buf = zip.toBuffer();
  fs.writeFileSync(path.join(OUT_PLUGINS, file), buf);
  if (manifest.icon) fs.copyFileSync(path.join(dir, manifest.icon), path.join(OUT_PLUGINS, `${manifest.id}${path.extname(manifest.icon)}`));
  index.plugins.push({
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description || '',
    author: manifest.author || '',
    homepage: manifest.homepage || '',
    tags: manifest.tags || [],
    permissions: manifest.permissions || [],
    icon: manifest.icon ? `plugins/${manifest.id}${path.extname(manifest.icon)}` : null,
    download: `plugins/${file}`,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    size: buf.length,
  });
  console.log(`packed ${file} (${buf.length} bytes)`);
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log(`wrote plugin-source/index.json with ${index.plugins.length} plugins`);
