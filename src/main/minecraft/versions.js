'use strict';
/**
 * Version manifest and version JSON handling (including `inheritsFrom`
 * resolution used by Fabric / Forge / Quilt style versions).
 */
const fs = require('fs');
const path = require('path');
const paths = require('../paths');
const net = require('../net');
const hooks = require('../hooks');
const log = require('../logger').scope('versions');

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

let manifestCache = null;
let manifestTime = 0;

async function getManifest(force = false) {
  const cacheFile = path.join(paths.cache(), 'version_manifest_v2.json');
  if (!force && manifestCache && Date.now() - manifestTime < 10 * 60 * 1000) return manifestCache;
  try {
    const data = await net.getJSON(MANIFEST_URL);
    manifestCache = data;
    manifestTime = Date.now();
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(data));
    return data;
  } catch (err) {
    log.warn('failed to fetch version manifest, using cache', err.message);
    if (manifestCache) return manifestCache;
    try {
      manifestCache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      return manifestCache;
    } catch (_) {
      throw err;
    }
  }
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

/** Versions whose JSON exists locally. */
function listInstalled() {
  const dir = paths.versions();
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const json = readJsonSafe(paths.versionJson(e.name));
    if (!json) continue;
    out.push({
      id: e.name,
      type: json.type || 'release',
      inheritsFrom: json.inheritsFrom || null,
      releaseTime: json.releaseTime || null,
      hasJar: fs.existsSync(paths.versionJar(json.jar || e.name)),
    });
  }
  return out;
}

/** Get (and download if needed) the raw JSON for one version id. */
async function getVersionJson(id) {
  const file = paths.versionJson(id);
  const local = readJsonSafe(file);
  if (local) return local;
  const manifest = await getManifest();
  const entry = manifest.versions.find((v) => v.id === id);
  if (!entry) throw new Error(`Unknown version "${id}" (not installed and not in the Mojang manifest)`);
  await net.downloadFile(entry.url, file, { sha1: entry.sha1 });
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Save a version JSON (used by loader plugins). */
function saveVersionJson(json) {
  const file = paths.versionJson(json.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json, null, 2));
  return file;
}

/** Merge a child version (e.g. fabric-loader-x-1.20.1) onto its parent. */
function mergeVersions(child, parent) {
  const out = { ...parent, ...child };
  out.id = child.id;
  out.libraries = [...(child.libraries || []), ...(parent.libraries || [])];
  if (parent.arguments || child.arguments) {
    out.arguments = {
      game: [...((parent.arguments && parent.arguments.game) || []), ...((child.arguments && child.arguments.game) || [])],
      jvm: [...((parent.arguments && parent.arguments.jvm) || []), ...((child.arguments && child.arguments.jvm) || [])],
    };
  }
  for (const key of ['downloads', 'assetIndex', 'assets', 'javaVersion', 'logging', 'mainClass', 'type', 'releaseTime']) {
    if (out[key] == null && parent[key] != null) out[key] = parent[key];
  }
  out.jar = child.jar || parent.jar || parent.id;
  delete out.inheritsFrom;
  return out;
}

/** Fully resolve a version id into a launchable version object. */
async function resolveVersion(id, seen = new Set(), depth = 0) {
  if (seen.has(id)) throw new Error(`Circular inheritsFrom chain at ${id}`);
  seen.add(id);
  const json = await getVersionJson(id);
  let resolved = json;
  if (json.inheritsFrom) {
    const parent = await resolveVersion(json.inheritsFrom, seen, depth + 1);
    resolved = mergeVersions(json, parent);
  } else {
    resolved = { ...json, jar: json.jar || json.id };
  }
  if (depth === 0) {
    // Only for the outermost call: let plugins patch the final version.
    resolved = await hooks.emit('version:resolved', resolved);
  }
  return resolved;
}

module.exports = { MANIFEST_URL, getManifest, listInstalled, getVersionJson, saveVersionJson, resolveVersion, mergeVersions };
