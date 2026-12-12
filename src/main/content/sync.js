'use strict';
/**
 * Server modpack sync.
 *
 * An instance can point at a sync manifest published by a server owner. Before
 * every launch (or on demand) the launcher makes the instance match it:
 * downloads missing / changed files, removes files the server no longer ships
 * and, in exclusive mode, disables mods the server does not allow.
 *
 * Supported sources:
 *   - Open Craft sync manifest (JSON, see docs/SERVER_SYNC.md)
 *   - Modrinth modpack (.mrpack URL)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

function createSync(core) {
  const { net, instances, paths } = core;
  const log = core.logger.scope('sync');

  const stateFile = (id) => path.join(instances.dirOf(id), '.ocl-sync.json');
  const readState = (id) => {
    try {
      return JSON.parse(fs.readFileSync(stateFile(id), 'utf8'));
    } catch (_) {
      return { managed: [] };
    }
  };

  function safeTarget(dir, rel) {
    const target = path.resolve(dir, rel);
    if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(`Unsafe path in manifest: ${rel}`);
    return target;
  }

  /** Normalise a manifest or an .mrpack into { name, files, remove, overrides, ... } */
  async function fetchManifest(url) {
    if (/\.mrpack(\?|$)/i.test(url)) {
      const tmp = path.join(paths.tmp(), `sync-${crypto.randomBytes(4).toString('hex')}.mrpack`);
      await net.downloadFile(url, tmp);
      try {
        const zip = new AdmZip(tmp);
        const index = JSON.parse(zip.getEntry('modrinth.index.json').getData().toString('utf8'));
        const overrides = [];
        for (const e of zip.getEntries()) {
          for (const prefix of ['overrides/', 'client-overrides/']) {
            if (e.entryName.startsWith(prefix) && !e.isDirectory) overrides.push({ path: e.entryName.slice(prefix.length), data: e.getData() });
          }
        }
        return {
          name: index.name,
          minecraft: index.dependencies && index.dependencies.minecraft,
          files: (index.files || [])
            .filter((f) => !(f.env && f.env.client === 'unsupported'))
            .map((f) => ({ path: f.path, url: f.downloads[0], sha1: f.hashes && f.hashes.sha1, size: f.fileSize })),
          overrides,
          remove: [],
          exclusive: [],
        };
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    const m = await net.getJSON(url, { noRewrite: true });
    if (!m || !Array.isArray(m.files)) throw new Error('Invalid sync manifest (missing "files")');
    const base = new URL(url);
    return {
      name: m.name || base.host,
      minecraft: m.minecraft || null,
      loader: m.loader || null,
      server: m.server || null,
      files: m.files.map((f) => ({ ...f, url: new URL(f.url || f.path, m.baseUrl ? new URL(m.baseUrl, base) : base).toString() })),
      remove: m.remove || [],
      exclusive: m.exclusive === true ? ['mods'] : m.exclusive || [],
      overrides: [],
      message: m.message || null,
    };
  }

  /**
   * Make an instance match its sync source.
   * @returns {{ downloaded, removed, disabled, name }}
   */
  async function syncInstance(instanceId, { task, url } = {}) {
    const inst = instances.get(instanceId);
    if (!inst) throw new Error('Instance not found');
    const src = url || (inst.sync && inst.sync.url);
    if (!src) throw new Error('No sync URL configured');
    const dir = instances.dirOf(instanceId);
    task && task.update({ stage: 'sync', progress: null, detail: '' });
    const manifest = await fetchManifest(src);
    if (manifest.minecraft && manifest.minecraft !== inst.mcVersion) {
      log.warn(`manifest targets ${manifest.minecraft} but instance is ${inst.mcVersion}`);
    }

    const items = manifest.files.map((f) => ({ url: f.url, path: safeTarget(dir, f.path), sha1: f.sha1, size: f.size, rel: f.path.replace(/\\/g, '/') }));
    let downloaded = 0;
    const before = new Set(items.filter((it) => fs.existsSync(it.path)).map((it) => it.path));
    await net.downloadAll(items, {
      concurrency: core.config.get('concurrency') || 16,
      verify: true,
      signal: task && task.signal,
      onProgress: ({ done, total }) => task && task.update({ stage: 'sync', progress: total ? done / total : 1, detail: `${done} / ${total}` }),
    });
    for (const it of items) if (!before.has(it.path)) downloaded++;

    for (const o of manifest.overrides) {
      const target = safeTarget(dir, o.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, o.data);
    }

    // Remove files we previously synced that are gone from the manifest.
    const state = readState(instanceId);
    const now = new Set(items.map((it) => it.rel));
    const removed = [];
    for (const rel of [...(state.managed || []).filter((r) => !now.has(r)), ...manifest.remove]) {
      try {
        const target = safeTarget(dir, rel);
        if (fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true });
          removed.push(rel);
        }
      } catch (err) {
        log.warn(err.message);
      }
    }

    // Exclusive folders: disable everything that the server does not ship.
    const disabled = [];
    for (const folder of manifest.exclusive) {
      const fdir = safeTarget(dir, folder);
      if (!fs.existsSync(fdir)) continue;
      for (const name of fs.readdirSync(fdir)) {
        const rel = `${folder}/${name}`;
        if (now.has(rel) || name.endsWith('.disabled') || name.startsWith('.')) continue;
        if (!fs.statSync(path.join(fdir, name)).isFile()) continue;
        fs.renameSync(path.join(fdir, name), path.join(fdir, `${name}.disabled`));
        disabled.push(rel);
      }
    }

    fs.writeFileSync(stateFile(instanceId), JSON.stringify({ managed: [...now], source: src, at: Date.now(), name: manifest.name }, null, 2));
    const patch = { sync: { ...(inst.sync || {}), url: src, lastSync: Date.now(), name: manifest.name } };
    if (manifest.server && !inst.server) patch.server = manifest.server;
    instances.update(instanceId, patch);
    log.info(`synced ${inst.name}: +${downloaded} -${removed.length} disabled ${disabled.length}`);
    return { name: manifest.name, downloaded, removed, disabled, total: items.length, message: manifest.message };
  }

  /** Build a manifest from a directory (used by scripts/make-sync-manifest.js and the UI). */
  function buildManifest(dir, { baseUrl = '', name = 'Server', folders = ['mods'], exclusive = true, minecraft, server } = {}) {
    const files = [];
    for (const folder of folders) {
      const root = path.join(dir, folder);
      if (!fs.existsSync(root)) continue;
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (!e.name.endsWith('.disabled')) {
            const buf = fs.readFileSync(p);
            const rel = path.relative(dir, p).split(path.sep).join('/');
            files.push({ path: rel, url: rel.split('/').map(encodeURIComponent).join('/'), sha1: crypto.createHash('sha1').update(buf).digest('hex'), size: buf.length });
          }
        }
      };
      walk(root);
    }
    return { format: 'opencraft-sync', version: 1, name, minecraft, server, baseUrl, exclusive: exclusive ? ['mods'] : [], files };
  }

  return { fetchManifest, syncInstance, buildManifest };
}

module.exports = { createSync };
