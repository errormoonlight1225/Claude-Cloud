'use strict';
/**
 * Installs a version: client jar, libraries, natives, assets and logging
 * configuration. Also prepares natives / legacy assets right before launch.
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const paths = require('../paths');
const net = require('../net');
const hooks = require('../hooks');
const config = require('../config');
const platform = require('../platform');
const versions = require('./versions');
const log = require('../logger').scope('install');

const LIBRARIES_BASE = 'https://libraries.minecraft.net/';
const RESOURCES_BASE = 'https://resources.download.minecraft.net/';

/**
 * Turn the version's library list into concrete files for this machine.
 * Returns { classpath: [{path,url,sha1,size,name}], natives: [{path,url,sha1,size,exclude,flatten}] }
 */
function resolveLibraries(version, env = {}) {
  const osName = env.os || platform.osName();
  const arch = env.arch || process.arch;
  const libDir = env.librariesDir || paths.libraries();
  const classpath = [];
  const natives = [];
  const seen = new Set();

  const libs = (version.libraries || []).filter((lib) => platform.rulesAllow(lib.rules, {}, { os: osName, arch: platform.mcArch(arch) }));

  // For LWJGL3 style natives, figure out which architectures are available
  // per OS so that we pick the matching one (and fall back gracefully).
  const availableArchs = new Set();
  for (const lib of libs) {
    const m = platform.parseMaven(lib.name);
    if (platform.nativeClassifierOs(m.classifier) === osName) availableArchs.add(platform.nativeClassifierArch(m.classifier));
  }

  for (const lib of libs) {
    if (!lib.name) continue;
    const m = platform.parseMaven(lib.name);
    const nativeArch = platform.nativeClassifierArch(m.classifier);
    let isModernNative = false;
    if (nativeArch) {
      const nOs = platform.nativeClassifierOs(m.classifier);
      if (nOs && nOs !== osName) continue;
      if (availableArchs.has(arch) ? nativeArch !== arch : nativeArch !== 'x64') continue;
      isModernNative = true;
    }

    const key = `${m.group}:${m.artifact}:${m.classifier || ''}`;

    // Main artifact
    let artifact = null;
    if (lib.downloads && lib.downloads.artifact) {
      const a = lib.downloads.artifact;
      const rel = a.path || platform.mavenPath(lib.name);
      artifact = { name: lib.name, path: path.join(libDir, rel), url: a.url || null, sha1: a.sha1, size: a.size };
    } else if (!lib.downloads && !lib.natives) {
      const rel = platform.mavenPath(lib.name);
      const base = lib.url ? (lib.url.endsWith('/') ? lib.url : lib.url + '/') : LIBRARIES_BASE;
      artifact = { name: lib.name, path: path.join(libDir, rel), url: base + rel, sha1: lib.sha1 || (lib.checksums && lib.checksums[0]), size: lib.size };
    }
    if (artifact && !seen.has(key)) {
      seen.add(key);
      classpath.push(artifact);
      if (isModernNative) natives.push({ ...artifact, exclude: ['META-INF/'], flatten: true });
    }

    // Legacy natives (LWJGL 2 / 3.2 era): lib.natives = { osx: "natives-osx", windows: "natives-windows-${arch}" }
    if (lib.natives && lib.natives[osName]) {
      const classifier = lib.natives[osName].replace('${arch}', arch === 'ia32' ? '32' : '64');
      const c = lib.downloads && lib.downloads.classifiers && lib.downloads.classifiers[classifier];
      let nativeFile;
      if (c) {
        nativeFile = { name: lib.name + ':' + classifier, path: path.join(libDir, c.path), url: c.url, sha1: c.sha1, size: c.size };
      } else {
        const rel = platform.mavenPath(`${lib.name}:${classifier}`);
        const base = lib.url ? (lib.url.endsWith('/') ? lib.url : lib.url + '/') : LIBRARIES_BASE;
        nativeFile = { name: lib.name + ':' + classifier, path: path.join(libDir, rel), url: base + rel };
      }
      natives.push({ ...nativeFile, exclude: (lib.extract && lib.extract.exclude) || ['META-INF/'], flatten: false });
    }
  }
  return { classpath, natives };
}

/**
 * The CPU architecture the game should run as. On Apple Silicon and Windows on
 * ARM, versions that ship no arm64 natives are run as x64 (Rosetta 2 / x64
 * emulation) – exactly what the official launcher does.
 */
function effectiveArch(version, env = {}) {
  const osName = env.os || platform.osName();
  const arch = env.arch || process.arch;
  if (arch !== 'arm64' || osName === 'linux') return arch;
  let hasNatives = false;
  let hasArm = false;
  for (const lib of version.libraries || []) {
    if (!lib.name || !platform.rulesAllow(lib.rules, {}, { os: osName, arch: 'arm64' })) continue;
    const m = platform.parseMaven(lib.name);
    if (platform.nativeClassifierOs(m.classifier) === osName) {
      hasNatives = true;
      if (platform.nativeClassifierArch(m.classifier) === 'arm64') hasArm = true;
    }
    if (lib.natives && lib.natives[osName]) hasNatives = true;
  }
  return hasNatives && !hasArm ? 'x64' : 'arm64';
}

async function readAssetIndex(version) {
  const ai = version.assetIndex;
  if (!ai) return null;
  const file = path.join(paths.assets(), 'indexes', `${ai.id}.json`);
  const ok = await net.fileIsValid(file, { sha1: ai.sha1, size: ai.size, verify: true });
  if (!ok) await net.downloadFile(ai.url, file, { sha1: ai.sha1 });
  return { id: ai.id, file, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

function assetObjectPath(hash) {
  return path.join(paths.assets(), 'objects', hash.slice(0, 2), hash);
}

/**
 * Install (or verify) everything a version needs.
 * @param {string} versionId
 * @param {object} opts { task, signal }
 */
async function installVersion(versionId, opts = {}) {
  const task = opts.task;
  const say = (stage, progress = null, detail = '') => task && task.update({ stage, progress, detail });

  say('resolve');
  const version = await versions.resolveVersion(versionId);
  await hooks.emit('install:before', { versionId, version }, [], { strict: true });

  const items = [];

  // Client jar
  const jarId = version.jar || version.id;
  if (version.downloads && version.downloads.client) {
    const c = version.downloads.client;
    items.push({ url: c.url, path: paths.versionJar(jarId), sha1: c.sha1, size: c.size });
    if (jarId !== version.id && !fs.existsSync(paths.versionJar(jarId))) {
      // ensure parent json present for completeness
      await versions.getVersionJson(jarId).catch(() => {});
    }
  }

  // Libraries
  const libs = resolveLibraries(version, { arch: effectiveArch(version) });
  for (const l of [...libs.classpath, ...libs.natives]) {
    if (!l.url && fs.existsSync(l.path)) continue;
    items.push({ url: l.url, path: l.path, sha1: l.sha1, size: l.size });
  }

  // Logging config
  if (version.logging && version.logging.client && version.logging.client.file) {
    const f = version.logging.client.file;
    items.push({ url: f.url, path: path.join(paths.assets(), 'log_configs', f.id), sha1: f.sha1, size: f.size });
  }

  // Assets
  say('assets-index');
  const index = await readAssetIndex(version);
  if (index) {
    const seenHash = new Set();
    for (const obj of Object.values(index.data.objects || {})) {
      if (seenHash.has(obj.hash)) continue;
      seenHash.add(obj.hash);
      items.push({ url: `${RESOURCES_BASE}${obj.hash.slice(0, 2)}/${obj.hash}`, path: assetObjectPath(obj.hash), sha1: obj.hash, size: obj.size });
    }
  }

  // De-duplicate on destination path
  const unique = [];
  const seenPath = new Set();
  for (const it of items) {
    if (seenPath.has(it.path)) continue;
    seenPath.add(it.path);
    unique.push(it);
  }

  say('download', 0, `0 / ${unique.length}`);
  await net.downloadAll(unique, {
    concurrency: config.get('concurrency') || 16,
    verify: !!config.get('verifyFiles'),
    signal: opts.signal || (task && task.signal),
    onProgress: ({ done, total, bytes }) => say('download', total ? done / total : 1, `${done} / ${total} · ${(bytes / 1048576).toFixed(1)} MB`),
  });

  await hooks.emit('install:after', { versionId, version });
  return version;
}

/** Extract native libraries for a version into its natives directory. */
function extractNatives(version, nativesDir, env = {}) {
  const { natives } = resolveLibraries(version, { arch: env.arch || effectiveArch(version) });
  fs.rmSync(nativesDir, { recursive: true, force: true });
  fs.mkdirSync(nativesDir, { recursive: true });
  const nativeExt = /\.(dll|so|dylib|jnilib)(\.\d+)*$/i;
  for (const n of natives) {
    if (!fs.existsSync(n.path)) {
      log.warn('missing native jar', n.path);
      continue;
    }
    let zip;
    try {
      zip = new AdmZip(n.path);
    } catch (err) {
      log.warn('cannot open native jar', n.path, err.message);
      continue;
    }
    for (const entry of zip.getEntries()) {
      const name = entry.entryName;
      if (entry.isDirectory) continue;
      if ((n.exclude || []).some((ex) => name.startsWith(ex))) continue;
      if (n.flatten && !nativeExt.test(name)) continue;
      const rel = n.flatten ? path.basename(name) : name;
      const target = path.join(nativesDir, rel);
      if (!target.startsWith(nativesDir)) continue; // zip-slip guard
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, entry.getData());
    }
  }
  return nativesDir;
}

/**
 * For very old versions the assets must be copied into a "virtual" layout or
 * into <gameDir>/resources. Returns the directory to use for ${game_assets}.
 */
function prepareLegacyAssets(version, gameDir) {
  const ai = version.assetIndex;
  if (!ai) return paths.assets();
  const file = path.join(paths.assets(), 'indexes', `${ai.id}.json`);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return paths.assets();
  }
  let target = null;
  if (data.map_to_resources) target = path.join(gameDir, 'resources');
  else if (data.virtual) target = path.join(paths.assets(), 'virtual', ai.id);
  if (!target) return paths.assets();
  for (const [name, obj] of Object.entries(data.objects || {})) {
    const dest = path.join(target, name);
    if (fs.existsSync(dest)) continue;
    const src = assetObjectPath(obj.hash);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return target;
}

module.exports = { effectiveArch, resolveLibraries, installVersion, extractNatives, prepareLegacyAssets, readAssetIndex };
