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


const index = {
  name: 'Open Craft 示例源',
  description: 'Official example plugins for Open Craft Launcher',
  icon: 'plugins/source.svg',
  featured: [],
  plugins: [],
};
fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'assets', 'logo.svg'), path.join(OUT_PLUGINS, 'source.svg'));

const dirs = SRCS.flatMap((src) => fs.readdirSync(src).map((name) => path.join(src, name))).sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
for (const dir of dirs) {
  if (!fs.statSync(dir).isDirectory()) continue;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
  // store.json and store/ hold the store listing (subtitle, colour, long
  // description, changelog, screenshots); they are not part of the package.
  const storeFile = path.join(dir, 'store.json');
  const listing = fs.existsSync(storeFile) ? JSON.parse(fs.readFileSync(storeFile, 'utf8')) : {};
  const zip = new AdmZip();
  for (const rel of walk(dir)) {
    if (rel === 'store.json' || rel.startsWith('store/')) continue;
    zip.addFile(rel, fs.readFileSync(path.join(dir, rel)));
    zip.getEntry(rel).header.time = FIXED_TIME;
  }
  const file = `${manifest.id}-${manifest.version}.ocplugin`;
  const buf = zip.toBuffer();
  fs.writeFileSync(path.join(OUT_PLUGINS, file), buf);
  if (manifest.icon) fs.copyFileSync(path.join(dir, manifest.icon), path.join(OUT_PLUGINS, `${manifest.id}${path.extname(manifest.icon)}`));
  const shotDir = path.join(dir, 'store');
  const screenshots = [];
  if (fs.existsSync(shotDir)) {
    fs.mkdirSync(path.join(OUT_PLUGINS, manifest.id), { recursive: true });
    for (const f of fs.readdirSync(shotDir).sort()) {
      if (!/\.(png|jpe?g|webp)$/i.test(f)) continue;
      fs.copyFileSync(path.join(shotDir, f), path.join(OUT_PLUGINS, manifest.id, f));
      screenshots.push(`plugins/${manifest.id}/${f}`);
    }
  }
  const { featured, ...store } = listing;
  if (featured) index.featured.push(manifest.id);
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
    ...store,
    updated: (store.changelog && store.changelog[0] && store.changelog[0].date) || undefined,
    screenshots,
  });
  console.log(`packed ${file} (${buf.length} bytes)`);
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log(`wrote plugin-source/index.json with ${index.plugins.length} plugins`);
