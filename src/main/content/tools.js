'use strict';
/**
 * Instance tools that HMCL users expect:
 *  - export an instance as a Modrinth modpack (.mrpack)
 *  - check Modrinth for newer versions of installed mods / packs and update them
 *  - back up a world to a zip
 *  - duplicate an instance
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

const API = 'https://api.modrinth.com/v2';
const LOADER_DEP = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' };
const HASHED_DIRS = ['mods', 'resourcepacks', 'shaderpacks'];
/** Folders / files offered for export, in display order. */
const EXPORTABLE = ['mods', 'config', 'resourcepacks', 'shaderpacks', 'options.txt', 'servers.dat', 'defaultconfigs', 'kubejs', 'scripts', 'saves', 'screenshots'];
const NEVER_EXPORT = new Set(['instance.json', '.ocl-sync.json', 'logs', 'crash-reports', 'natives', 'backups', 'usercache.json', 'usernamecache.json']);

function hashes(file) {
  const buf = fs.readFileSync(file);
  return {
    sha1: crypto.createHash('sha1').update(buf).digest('hex'),
    sha512: crypto.createHash('sha512').update(buf).digest('hex'),
    size: buf.length,
  };
}

function walk(dir, base = dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function stamp() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
}

function createTools(core) {
  const { net, instances } = core;

  /** sha1 -> Modrinth version (or nothing). */
  async function lookup(sha1s) {
    if (!sha1s.length) return {};
    const out = {};
    for (let i = 0; i < sha1s.length; i += 500) {
      const res = await net.post(`${API}/version_files`, { hashes: sha1s.slice(i, i + 500), algorithm: 'sha1' });
      if (res.status !== 200) throw new Error(`HTTP ${res.status} from Modrinth`);
      Object.assign(out, res.data || {});
    }
    return out;
  }

  /** What the export dialog can offer for an instance. */
  function exportOptions(instanceId) {
    const dir = instances.dirOf(instanceId);
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch (_) {
      /* empty */
    }
    const present = names.filter((n) => !n.startsWith('.') && !NEVER_EXPORT.has(n));
    const ordered = [...EXPORTABLE.filter((n) => present.includes(n)), ...present.filter((n) => !EXPORTABLE.includes(n)).sort()];
    return ordered.map((n) => ({ name: n, dir: fs.statSync(path.join(dir, n)).isDirectory(), checked: ['mods', 'config', 'resourcepacks', 'shaderpacks', 'options.txt', 'defaultconfigs', 'kubejs', 'scripts'].includes(n) }));
  }

  /**
   * Write a .mrpack. Files Modrinth knows about are referenced by URL, the rest go to overrides/.
   * opts: { name, version, summary, include: string[] }
   */
  async function exportMrpack(instanceId, opts, dest, task) {
    const inst = instances.get(instanceId);
    if (!inst) throw new Error('Instance not found');
    const dir = instances.dirOf(instanceId);
    const include = (opts.include || []).filter((n) => !NEVER_EXPORT.has(n) && !n.includes('..') && !path.isAbsolute(n));
    const all = [];
    for (const top of include) {
      const full = path.join(dir, top);
      if (!fs.existsSync(full)) continue;
      if (fs.statSync(full).isDirectory()) for (const rel of walk(full)) all.push(`${top}/${rel}`);
      else all.push(top);
    }
    const files = all.filter((p) => !p.endsWith('.disabled'));
    if (task) task.update({ stage: 'hash', progress: 0, detail: '' }, true);
    const hashable = files.filter((p) => HASHED_DIRS.includes(p.split('/')[0]) && p.split('/').length === 2);
    const info = {};
    hashable.forEach((p, i) => {
      info[p] = hashes(path.join(dir, p));
      if (task) task.update({ progress: (i + 1) / Math.max(1, hashable.length) });
    });
    if (task) task.update({ stage: 'lookup', progress: null }, true);
    let found = {};
    try {
      found = await lookup(hashable.map((p) => info[p].sha1));
    } catch (err) {
      core.log && core.log.warn && core.log.warn('modrinth lookup failed, packing everything as overrides', err.message);
    }
    const index = {
      formatVersion: 1,
      game: 'minecraft',
      versionId: String(opts.version || '1.0.0'),
      name: String(opts.name || inst.name),
      summary: opts.summary ? String(opts.summary) : undefined,
      files: [],
      dependencies: { minecraft: inst.mcVersion },
    };
    if (inst.loader && LOADER_DEP[inst.loader.type]) index.dependencies[LOADER_DEP[inst.loader.type]] = inst.loader.version;
    const zip = new AdmZip();
    let remote = 0;
    for (const p of files) {
      const h = info[p];
      const v = h && found[h.sha1];
      const file = v && (v.files || []).find((f) => f.hashes && f.hashes.sha1 === h.sha1);
      if (file) {
        index.files.push({ path: p, hashes: { sha1: h.sha1, sha512: h.sha512 }, downloads: [file.url], fileSize: h.size });
        remote++;
      } else {
        zip.addFile(`overrides/${p}`, fs.readFileSync(path.join(dir, p)));
      }
    }
    zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify(index, null, 2)));
    if (task) task.update({ stage: 'write', progress: null }, true);
    zip.writeZip(dest);
    return { file: dest, remote, overrides: files.length - remote };
  }

  /** Newer Modrinth versions for the files of one content folder. */
  async function checkUpdates(instanceId, kind = 'mods') {
    if (!HASHED_DIRS.includes(kind)) throw new Error(`Cannot update ${kind}`);
    const inst = instances.get(instanceId);
    const dir = path.join(instances.dirOf(instanceId), kind);
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => fs.statSync(path.join(dir, n)).isFile());
    } catch (_) {
      return [];
    }
    const bySha = {};
    for (const n of names) bySha[hashes(path.join(dir, n)).sha1] = n;
    const shas = Object.keys(bySha);
    if (!shas.length) return [];
    const body = { hashes: shas, algorithm: 'sha1', game_versions: [inst.mcVersion] };
    if (kind === 'mods') body.loaders = [inst.loader ? inst.loader.type : 'minecraft'];
    const [latest, current] = await Promise.all([net.post(`${API}/version_files/update`, body), lookup(shas)]);
    if (latest.status !== 200) throw new Error(`HTTP ${latest.status} from Modrinth`);
    const out = [];
    for (const [sha, v] of Object.entries(latest.data || {})) {
      const file = (v.files || []).find((f) => f.primary) || (v.files || [])[0];
      if (!file || (file.hashes && file.hashes.sha1 === sha)) continue;
      const cur = current[sha];
      if (cur && cur.id === v.id) continue;
      if (cur && new Date(cur.date_published) >= new Date(v.date_published)) continue;
      out.push({
        file: bySha[sha],
        projectId: v.project_id,
        from: cur ? cur.version_number : null,
        to: v.version_number,
        name: v.name,
        download: { url: file.url, filename: file.filename, sha1: file.hashes && file.hashes.sha1, size: file.size },
      });
    }
    return out.sort((a, b) => a.file.localeCompare(b.file));
  }

  /** Replace old files with their updates. Disabled files stay disabled. */
  async function applyUpdates(instanceId, kind, updates, task) {
    if (!HASHED_DIRS.includes(kind)) throw new Error(`Cannot update ${kind}`);
    const dir = path.join(instances.dirOf(instanceId), kind);
    let done = 0;
    for (const u of updates) {
      const oldName = path.basename(u.file);
      const disabled = oldName.endsWith('.disabled');
      const newName = path.basename(u.download.filename) + (disabled ? '.disabled' : '');
      if (task) task.update({ detail: u.download.filename, progress: done / updates.length });
      const tmp = path.join(dir, `.${newName}.part`);
      await net.downloadFile(u.download.url, tmp, { sha1: u.download.sha1, size: u.download.size });
      if (oldName !== newName) fs.rmSync(path.join(dir, oldName), { force: true });
      fs.renameSync(tmp, path.join(dir, newName));
      done++;
    }
    return done;
  }

  /** Zip a world into <instance>/backups and return the file. */
  function backupSave(instanceId, save) {
    const dir = instances.dirOf(instanceId);
    const name = path.basename(save);
    const src = path.join(dir, 'saves', name);
    if (!fs.existsSync(src)) throw new Error('World not found');
    const outDir = path.join(dir, 'backups');
    fs.mkdirSync(outDir, { recursive: true });
    const dest = path.join(outDir, `${name}-${stamp()}.zip`);
    const zip = new AdmZip();
    zip.addLocalFolder(src, name, (p) => !/session\.lock$/.test(p));
    zip.writeZip(dest);
    return dest;
  }

  /** Copy an instance (content, settings and worlds) under a new name. */
  async function duplicate(instanceId, name) {
    const inst = instances.get(instanceId);
    if (!inst) throw new Error('Instance not found');
    const { id: _id, createdAt: _c, lastPlayed: _l, playTime: _p, sync: _s, ...rest } = inst;
    const copy = await instances.create({ ...rest, name: name || `${inst.name} (2)` });
    const from = instances.dirOf(instanceId);
    const to = instances.dirOf(copy.id);
    for (const e of fs.readdirSync(from)) {
      if (['instance.json', '.ocl-sync.json', 'logs', 'crash-reports', 'natives', 'backups'].includes(e)) continue;
      fs.cpSync(path.join(from, e), path.join(to, e), { recursive: true });
    }
    return copy;
  }

  return { lookup, exportOptions, exportMrpack, checkUpdates, applyUpdates, backupSave, duplicate };
}

module.exports = { createTools };
