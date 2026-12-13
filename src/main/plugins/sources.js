'use strict';
/**
 * Plugin sources ("repositories"). A source is a JSON index reachable over
 * http(s) or file://:
 *
 * {
 *   "name": "My Source",
 *   "plugins": [
 *     { "id": "x", "name": "X", "version": "1.0.0", "description": "…",
 *       "author": "…", "download": "plugins/x-1.0.0.ocplugin",
 *       "sha256": "…", "icon": "…", "homepage": "…", "tags": ["ui"],
 *       // optional store listing
 *       "subtitle": "…", "color": "#4b5bd8", "banner": "…", "screenshots": ["…"],
 *       "longDescription": "…", "changelog": [{ "version", "date", "notes": [] }],
 *       "featureLabel": "…", "featureTitle": "…", "updated": "2026-12-01" }
 *   ],
 *   "featured": ["x"],          // ids shown in the store's top carousel
 *   "icon": "…"                 // source icon
 * }
 *
 * Relative `download` / `icon` URLs are resolved against the index URL.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL, pathToFileURL } = require('url');

class SourceManager {
  constructor(core) {
    this.core = core;
    this.cache = new Map(); // url -> { at, data }
  }

  builtinDir() {
    const candidates = [];
    if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'plugin-source'));
    candidates.push(path.join(__dirname, '..', '..', '..', 'plugin-source'));
    return candidates.find((c) => fs.existsSync(path.join(c, 'index.json'))) || candidates[candidates.length - 1];
  }

  resolveUrl(url) {
    if (url === 'builtin://examples') return pathToFileURL(path.join(this.builtinDir(), 'index.json')).toString();
    return url;
  }

  /** The renderer may not load file:// URLs, so inline local icons. */
  iconUrl(url) {
    if (!url.startsWith('file://')) return url;
    try {
      const { fileURLToPath } = require('url');
      const file = fileURLToPath(url);
      const mime = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' }[path.extname(file).toLowerCase()] || 'image/png';
      return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
    } catch (_) {
      return null;
    }
  }

  list() {
    return this.core.config.get('pluginSources') || [];
  }

  async fetchSource(url, force = false) {
    const cached = this.cache.get(url);
    if (!force && cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.data;
    const real = this.resolveUrl(url);
    const data = await this.core.net.getJSON(real, { noRewrite: true, timeout: 15000 });
    if (!data || !Array.isArray(data.plugins)) throw new Error('Not a valid plugin source (missing "plugins" array)');
    const plugins = data.plugins
      .filter((p) => p && p.id && p.download)
      .map((p) => ({
        ...p,
        download: new URL(p.download, real).toString(),
        icon: p.icon ? this.iconUrl(new URL(p.icon, real).toString()) : null,
        banner: p.banner ? this.iconUrl(new URL(p.banner, real).toString()) : null,
        screenshots: (Array.isArray(p.screenshots) ? p.screenshots : [])
          .slice(0, 8)
          .map((u) => this.iconUrl(new URL(u, real).toString()))
          .filter(Boolean),
      }));
    const out = {
      name: data.name || url,
      description: data.description || '',
      icon: data.icon ? this.iconUrl(new URL(data.icon, real).toString()) : null,
      featured: Array.isArray(data.featured) ? data.featured.map(String) : [],
      plugins,
    };
    this.cache.set(url, { at: Date.now(), data: out });
    return out;
  }

  async add(url) {
    url = String(url || '').trim();
    if (!/^(https?|file):\/\//.test(url)) throw new Error('INVALID_SOURCE_URL');
    const list = this.list();
    if (list.some((s) => s.url === url)) throw new Error('SOURCE_EXISTS');
    const data = await this.fetchSource(url, true);
    this.core.config.set('pluginSources', [...list, { url, name: data.name }]);
    return { url, name: data.name };
  }

  remove(url) {
    this.core.config.set(
      'pluginSources',
      this.list().filter((s) => s.url !== url)
    );
    this.cache.delete(url);
  }

  /** Fetch all sources and merge with installed plugin state. */
  async market(force = false) {
    const installed = new Map(this.core.plugins.list().map((p) => [p.id, p]));
    const sources = await Promise.all(
      this.list().map(async (s) => {
        try {
          const data = await this.fetchSource(s.url, force);
          return { url: s.url, name: data.name || s.name, description: data.description, icon: data.icon, featured: data.featured, ok: true, count: data.plugins.length, plugins: data.plugins };
        } catch (err) {
          return { url: s.url, name: s.name, ok: false, error: err.message, count: 0, plugins: [] };
        }
      })
    );
    const byId = new Map();
    for (const src of sources) {
      for (const p of src.plugins) {
        const prev = byId.get(p.id);
        if (prev && this.core.platform.compareVersions(prev.version, p.version) >= 0) continue;
        const inst = installed.get(p.id);
        let state = 'available';
        if (inst) state = this.core.platform.compareVersions(p.version, inst.version) > 0 ? 'update' : 'installed';
        byId.set(p.id, { ...p, sourceUrl: src.url, sourceName: src.name, state, installedVersion: inst ? inst.version : null });
      }
    }
    const featured = [...new Set(sources.flatMap((s) => s.featured || []))].filter((id) => byId.has(id));
    return {
      featured,
      sources: sources.map(({ plugins, featured: _f, ...rest }) => rest),
      plugins: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async install(entry, task) {
    const tmp = path.join(this.core.paths.tmp(), `dl-${crypto.randomBytes(4).toString('hex')}.ocplugin`);
    try {
      task && task.update({ stage: 'download', progress: null, detail: entry.name });
      await this.core.net.downloadFile(entry.download, tmp, { sha256: entry.sha256 || undefined, retries: 2 });
      task && task.update({ stage: 'install' });
      return await this.core.plugins.install(tmp, { source: 'market', sourceUrl: entry.sourceUrl });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
}

module.exports = { SourceManager };
