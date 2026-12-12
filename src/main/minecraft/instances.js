'use strict';
/**
 * Instances: isolated game directories (saves, mods, resource packs…) bound
 * to a version and optional mod loader.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('../paths');
const config = require('../config');
const hooks = require('../hooks');

const ICONS = ['grass', 'dirt', 'stone', 'oak', 'diamond', 'gold', 'redstone', 'emerald', 'tnt', 'netherrack', 'end', 'ice'];

function dirOf(id) {
  return path.join(paths.instances(), id);
}

function fileOf(id) {
  return path.join(dirOf(id), 'instance.json');
}

function slug(name) {
  const s = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s || 'instance';
}

function normalise(data) {
  return {
    ...data, // keep fields added by plugins / newer versions
    id: data.id,
    name: data.name || data.id,
    mcVersion: data.mcVersion || data.versionId,
    versionId: data.versionId || (data.loader && data.loader.type && data.loader.type !== 'vanilla' ? null : data.mcVersion || null),
    loader: data.loader || null, // { type, version }
    icon: ICONS.includes(data.icon) ? data.icon : 'grass',
    memory: data.memory || null, // { min, max } or null to use global
    javaPath: data.javaPath || '',
    jvmArgs: data.jvmArgs || '',
    gameArgs: data.gameArgs || '',
    resolution: data.resolution || null,
    server: data.server || '', // auto-join server host[:port]
    createdAt: data.createdAt || Date.now(),
    lastPlayed: data.lastPlayed || null,
    playTime: data.playTime || 0,
    sync: data.sync || null, // { url, auto, required, lastSync, name }
    extra: data.extra || {},
  };
}

function list() {
  let entries = [];
  try {
    entries = fs.readdirSync(paths.instances(), { withFileTypes: true });
  } catch (_) {
    return [];
  }
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try {
      const data = JSON.parse(fs.readFileSync(fileOf(e.name), 'utf8'));
      out.push(normalise({ ...data, id: e.name }));
    } catch (_) {
      /* not an instance */
    }
  }
  return out.sort((a, b) => (b.lastPlayed || b.createdAt) - (a.lastPlayed || a.createdAt));
}

function get(id) {
  try {
    return normalise({ ...JSON.parse(fs.readFileSync(fileOf(id), 'utf8')), id });
  } catch (_) {
    return null;
  }
}

function write(inst) {
  fs.mkdirSync(dirOf(inst.id), { recursive: true });
  fs.writeFileSync(fileOf(inst.id), JSON.stringify(inst, null, 2));
  return inst;
}

async function create(data) {
  if (!data.mcVersion) throw new Error('mcVersion is required');
  let id = slug(data.name || data.mcVersion);
  if (fs.existsSync(dirOf(id))) id = `${id}-${crypto.randomBytes(2).toString('hex')}`;
  let inst = normalise({ ...data, id, createdAt: Date.now() });
  inst = (await hooks.emit('instance:create', inst)) || inst;
  write(inst);
  for (const sub of ['mods', 'resourcepacks', 'saves', 'shaderpacks']) fs.mkdirSync(path.join(dirOf(id), sub), { recursive: true });
  if (!config.get('selectedInstance')) config.set('selectedInstance', id);
  return inst;
}

function update(id, patch) {
  const cur = get(id);
  if (!cur) throw new Error(`Instance ${id} not found`);
  const next = normalise({ ...cur, ...patch, id });
  return write(next);
}

async function remove(id) {
  const inst = get(id);
  if (!inst) return;
  await hooks.emit('instance:remove', inst);
  fs.rmSync(dirOf(id), { recursive: true, force: true });
  if (config.get('selectedInstance') === id) {
    const rest = list();
    config.set('selectedInstance', rest[0] ? rest[0].id : null);
  }
}

module.exports = { ICONS, list, get, create, update, remove, dirOf };
