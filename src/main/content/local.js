'use strict';
/**
 * Local instance content: mods, resource packs, shader packs, saves and
 * screenshots. Reads mod metadata (Fabric / Quilt / Forge / NeoForge) from jars.
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const KINDS = {
  mods: { dir: 'mods', ext: ['.jar', '.zip'] },
  resourcepacks: { dir: 'resourcepacks', ext: ['.zip'], dirs: true },
  shaderpacks: { dir: 'shaderpacks', ext: ['.zip'], dirs: true },
  saves: { dir: 'saves', dirsOnly: true },
  screenshots: { dir: 'screenshots', ext: ['.png', '.jpg'] },
};

const metaCache = new Map(); // file -> { mtime, meta }

function tomlValue(text, key) {
  const m = text.match(new RegExp(`^\\s*${key}\\s*=\\s*(?:"""([\\s\\S]*?)"""|"([^"]*)"|'([^']*)')`, 'm'));
  return m ? (m[1] || m[2] || m[3] || '').trim() : null;
}

function readModMeta(file) {
  const st = fs.statSync(file);
  const cached = metaCache.get(file);
  if (cached && cached.mtime === st.mtimeMs) return cached.meta;
  let meta = {};
  try {
    const zip = new AdmZip(file);
    const fabric = zip.getEntry('fabric.mod.json');
    const quilt = zip.getEntry('quilt.mod.json');
    const forge = zip.getEntry('META-INF/neoforge.mods.toml') || zip.getEntry('META-INF/mods.toml');
    let iconPath = null;
    if (fabric) {
      const j = JSON.parse(fabric.getData().toString('utf8').replace(/^﻿/, ''));
      meta = { id: j.id, name: j.name || j.id, version: j.version, description: j.description || '', loader: 'fabric', authors: (j.authors || []).map((a) => (typeof a === 'string' ? a : a.name)) };
      iconPath = typeof j.icon === 'string' ? j.icon : j.icon && Object.values(j.icon).pop();
    } else if (quilt) {
      const j = JSON.parse(quilt.getData().toString('utf8')).quilt_loader || {};
      const m = j.metadata || {};
      meta = { id: j.id, name: m.name || j.id, version: j.version, description: m.description || '', loader: 'quilt' };
      iconPath = typeof m.icon === 'string' ? m.icon : null;
    } else if (forge) {
      const t = forge.getData().toString('utf8');
      meta = {
        id: tomlValue(t, 'modId'),
        name: tomlValue(t, 'displayName'),
        version: tomlValue(t, 'version'),
        description: tomlValue(t, 'description') || '',
        loader: forge.entryName.includes('neoforge') ? 'neoforge' : 'forge',
      };
      iconPath = tomlValue(t, 'logoFile');
      if (meta.version === '${file.jarVersion}') meta.version = null;
    }
    if (iconPath) {
      const ie = zip.getEntry(iconPath.replace(/^\//, ''));
      if (ie && ie.header.size < 96 * 1024) meta.icon = `data:image/png;base64,${ie.getData().toString('base64')}`;
    }
  } catch (_) {
    /* not a readable jar */
  }
  metaCache.set(file, { mtime: st.mtimeMs, meta });
  return meta;
}

function createLocal(core) {
  const dirFor = (instanceId, kind) => {
    const k = KINDS[kind];
    if (!k) throw new Error(`Unknown content kind ${kind}`);
    return path.join(core.instances.dirOf(instanceId), k.dir);
  };

  function list(instanceId, kind) {
    const k = KINDS[kind];
    const dir = dirFor(instanceId, kind);
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return [];
    }
    const out = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      const disabled = e.name.endsWith('.disabled');
      const base = disabled ? e.name.slice(0, -'.disabled'.length) : e.name;
      const isDir = e.isDirectory();
      if (k.dirsOnly && !isDir) continue;
      if (!k.dirsOnly && isDir && !k.dirs) continue;
      if (!isDir && k.ext && !k.ext.includes(path.extname(base).toLowerCase())) continue;
      let st;
      try {
        st = fs.statSync(full);
      } catch (_) {
        continue;
      }
      const item = { file: e.name, name: base, enabled: !disabled, size: isDir ? null : st.size, mtime: st.mtimeMs, dir: isDir };
      if (kind === 'mods' && !isDir) Object.assign(item, { meta: readModMeta(full) });
      if (kind === 'saves') {
        const icon = path.join(full, 'icon.png');
        if (fs.existsSync(icon)) item.icon = `data:image/png;base64,${fs.readFileSync(icon).toString('base64')}`;
      }
      if (kind === 'screenshots') item.path = full;
      out.push(item);
    }
    return out.sort((a, b) => (kind === 'screenshots' || kind === 'saves' ? b.mtime - a.mtime : a.name.localeCompare(b.name)));
  }

  function toggle(instanceId, kind, file) {
    const dir = dirFor(instanceId, kind);
    const src = path.join(dir, path.basename(file));
    const dest = file.endsWith('.disabled') ? src.slice(0, -'.disabled'.length) : `${src}.disabled`;
    fs.renameSync(src, dest);
    return path.basename(dest);
  }

  function resolve(instanceId, kind, file) {
    return path.join(dirFor(instanceId, kind), path.basename(file));
  }

  /** Copy files dropped onto the instance into the right folder. */
  function addFiles(instanceId, kind, files) {
    const dir = dirFor(instanceId, kind);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) fs.copyFileSync(f, path.join(dir, path.basename(f)));
  }

  return { KINDS, list, toggle, resolve, addFiles, dirFor };
}

module.exports = { createLocal, readModMeta };
