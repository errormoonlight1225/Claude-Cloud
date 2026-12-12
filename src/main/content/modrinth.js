'use strict';
/**
 * Modrinth integration: search, version lookup, installing mods / resource
 * packs / shader packs (with required dependencies) and importing .mrpack
 * modpacks as new instances.
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const API = 'https://api.modrinth.com/v2';
const TYPE_DIR = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks' };
const LOADER_MAP = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' };

function createModrinth(core) {
  const { net, instances, paths } = core;
  const q = (obj) => Object.entries(obj)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))}`)
    .join('&');

  async function search({ query = '', type = 'mod', gameVersion, loader, offset = 0, limit = 20, sort = 'relevance' } = {}) {
    const facets = [[`project_type:${type}`]];
    if (gameVersion) facets.push([`versions:${gameVersion}`]);
    if (loader && loader !== 'vanilla' && (type === 'mod' || type === 'modpack')) facets.push([`categories:${loader}`]);
    const res = await net.getJSON(`${API}/search?${q({ query, facets, offset, limit, index: sort })}`);
    return {
      total: res.total_hits,
      offset: res.offset,
      hits: res.hits.map((h) => ({
        id: h.project_id,
        slug: h.slug,
        type: h.project_type,
        title: h.title,
        description: h.description,
        author: h.author,
        icon: h.icon_url || null,
        downloads: h.downloads,
        follows: h.follows,
        categories: h.display_categories || h.categories || [],
        versions: h.versions || [],
        updated: h.date_modified,
      })),
    };
  }

  async function project(id) {
    return net.getJSON(`${API}/project/${encodeURIComponent(id)}`);
  }

  async function versions(projectId, { gameVersion, loader, type } = {}) {
    const params = {};
    if (gameVersion) params.game_versions = [gameVersion];
    if (loader && loader !== 'vanilla' && (!type || type === 'mod' || type === 'modpack')) params.loaders = [loader];
    const list = await net.getJSON(`${API}/project/${encodeURIComponent(projectId)}/version?${q(params)}`);
    return list.map((v) => ({
      id: v.id,
      projectId: v.project_id,
      name: v.name,
      number: v.version_number,
      type: v.version_type,
      gameVersions: v.game_versions,
      loaders: v.loaders,
      date: v.date_published,
      downloads: v.downloads,
      dependencies: v.dependencies || [],
      files: v.files.map((f) => ({ url: f.url, filename: f.filename, sha1: f.hashes && f.hashes.sha1, size: f.size, primary: f.primary })),
    }));
  }

  async function getVersion(id) {
    const v = await net.getJSON(`${API}/version/${encodeURIComponent(id)}`);
    return (await versions(v.project_id)).find((x) => x.id === id) || null;
  }

  function primaryFile(v) {
    return v.files.find((f) => f.primary) || v.files[0];
  }

  /**
   * Install a project version into an instance.
   * @returns {Array<string>} installed filenames
   */
  async function install(instanceId, version, { type = 'mod', withDeps = true, task, seen = new Set() } = {}) {
    const inst = instances.get(instanceId);
    if (!inst) throw new Error('Instance not found');
    if (seen.has(version.projectId)) return [];
    seen.add(version.projectId);
    const dir = path.join(instances.dirOf(instanceId), TYPE_DIR[type] || 'mods');
    const file = primaryFile(version);
    if (!file) throw new Error('This version has no files');
    if (task) task.update({ stage: 'download', detail: file.filename });
    const target = path.join(dir, path.basename(file.filename));
    await net.downloadFile(file.url, target, { sha1: file.sha1, size: file.size });
    const installed = [file.filename];

    if (withDeps && type === 'mod') {
      for (const dep of version.dependencies.filter((d) => d.dependency_type === 'required')) {
        try {
          let dv = null;
          if (dep.version_id) dv = await getVersion(dep.version_id);
          else if (dep.project_id) {
            const list = await versions(dep.project_id, { gameVersion: inst.mcVersion, loader: inst.loader && inst.loader.type });
            dv = list.find((v) => v.type === 'release') || list[0];
          }
          if (dv && !seen.has(dv.projectId)) installed.push(...(await install(instanceId, dv, { type, withDeps, task, seen })));
        } catch (err) {
          core.logger.scope('modrinth').warn('dependency failed', dep, err.message);
        }
      }
    }
    return installed;
  }

  /**
   * Import a .mrpack (local path or URL) as a new instance.
   */
  async function importMrpack(source, { name, task } = {}) {
    let file = source;
    if (/^https?:\/\//.test(source)) {
      file = path.join(paths.tmp(), `pack-${Date.now()}.mrpack`);
      task && task.update({ stage: 'download', detail: 'modpack' });
      await net.downloadFile(source, file);
    }
    const zip = new AdmZip(file);
    const indexEntry = zip.getEntry('modrinth.index.json');
    if (!indexEntry) throw new Error('Not a Modrinth modpack (modrinth.index.json missing)');
    const index = JSON.parse(indexEntry.getData().toString('utf8'));
    const deps = index.dependencies || {};
    if (!deps.minecraft) throw new Error('Modpack does not specify a Minecraft version');
    let loader = null;
    for (const [k, v] of Object.entries(deps)) if (LOADER_MAP[k]) loader = { type: LOADER_MAP[k], version: v };

    const inst = await instances.create({ name: name || index.name || 'Modpack', mcVersion: deps.minecraft, loader, icon: 'emerald', extra: { modpack: { name: index.name, version: index.versionId } } });
    const dir = instances.dirOf(inst.id);
    const items = [];
    for (const f of index.files || []) {
      if (f.env && f.env.client === 'unsupported') continue;
      const target = path.resolve(dir, f.path);
      if (!target.startsWith(path.resolve(dir) + path.sep)) continue; // path traversal guard
      items.push({ url: f.downloads[0], path: target, sha1: f.hashes && f.hashes.sha1, size: f.fileSize });
    }
    await net.downloadAll(items, {
      concurrency: core.config.get('concurrency') || 16,
      signal: task && task.signal,
      onProgress: ({ done, total }) => task && task.update({ stage: 'download', progress: total ? done / total : 1, detail: `${done} / ${total}` }),
    });
    for (const entry of zip.getEntries()) {
      for (const prefix of ['overrides/', 'client-overrides/']) {
        if (!entry.entryName.startsWith(prefix) || entry.isDirectory) continue;
        const rel = entry.entryName.slice(prefix.length);
        const target = path.resolve(dir, rel);
        if (!target.startsWith(path.resolve(dir) + path.sep)) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, entry.getData());
      }
    }
    if (file !== source) fs.rmSync(file, { force: true });
    return inst;
  }

  return { search, project, versions, getVersion, install, importMrpack, TYPE_DIR };
}

module.exports = { createModrinth, LOADER_MAP };
