'use strict';
/**
 * Plugin manager: discovery, (de)activation, installation from local files
 * (.ocplugin / .zip archives or folders) and removal.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { createContext } = require('./api');

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

class PluginManager {
  constructor(core) {
    this.core = core;
    this.plugins = new Map();
    this.log = core.logger.scope('plugins');
  }

  dir() {
    return this.core.paths.plugins();
  }

  /* ---------------- manifest ---------------- */
  static validateManifest(m) {
    if (!m || typeof m !== 'object') throw new Error('plugin.json is missing or invalid');
    if (!ID_RE.test(m.id || '')) throw new Error(`Invalid plugin id "${m.id}" (lowercase letters, digits, . _ - only)`);
    if (!m.name) throw new Error('plugin.json: "name" is required');
    if (!m.version) throw new Error('plugin.json: "version" is required');
    if (!m.main && !m.renderer && !(m.styles && m.styles.length)) throw new Error('plugin.json: needs at least one of "main", "renderer" or "styles"');
    return m;
  }

  readManifest(dir) {
    return PluginManager.validateManifest(JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')));
  }

  isCompatible(m) {
    if (!m.minLauncherVersion) return true;
    return this.core.platform.compareVersions(this.core.version, m.minLauncherVersion) >= 0;
  }

  /* ---------------- discovery & lifecycle ---------------- */
  /** Plugins shipped inside the app (mod loaders). A user-installed copy with the same id wins. */
  builtinDir() {
    const packaged = process.resourcesPath ? path.join(process.resourcesPath, 'builtin-plugins') : null;
    return packaged && fs.existsSync(packaged) ? packaged : path.join(__dirname, '..', '..', '..', 'builtin-plugins');
  }

  async loadAll() {
    fs.mkdirSync(this.dir(), { recursive: true });
    for (const name of fs.readdirSync(this.dir())) {
      const dir = path.join(this.dir(), name);
      if (name.startsWith('.') || !fs.statSync(dir).isDirectory()) continue;
      await this.register(dir);
    }
    const bdir = this.builtinDir();
    if (fs.existsSync(bdir)) {
      for (const name of fs.readdirSync(bdir)) {
        const dir = path.join(bdir, name);
        if (name.startsWith('.') || !fs.statSync(dir).isDirectory()) continue;
        let manifest;
        try {
          manifest = this.readManifest(dir);
        } catch (_) {
          continue;
        }
        const user = this.plugins.get(manifest.id);
        if (user && this.core.platform.compareVersions(user.manifest.version, manifest.version) >= 0) continue;
        if (user) await this.deactivate(manifest.id);
        await this.register(dir, { builtin: true });
      }
    }
  }

  async register(dir, { builtin = false } = {}) {
    let manifest;
    try {
      manifest = this.readManifest(dir);
    } catch (err) {
      this.log.warn(`skipping ${dir}: ${err.message}`);
      return null;
    }
    const plugin = {
      manifest,
      dir,
      builtin,
      status: 'inactive',
      error: null,
      module: null,
      disposers: [],
    };
    this.plugins.set(manifest.id, plugin);
    if (this.isDisabled(manifest.id)) plugin.status = 'disabled';
    else if (!this.isCompatible(manifest)) {
      plugin.status = 'incompatible';
      plugin.error = `Requires Open Craft Launcher ${manifest.minLauncherVersion}+`;
    } else await this.activate(manifest.id);
    return plugin;
  }

  isDisabled(id) {
    return (this.core.config.get('plugins.disabled') || []).includes(id);
  }

  async activate(id) {
    const plugin = this.plugins.get(id);
    if (!plugin || plugin.status === 'active') return;
    plugin.error = null;
    plugin.disposers = [];
    try {
      if (plugin.manifest.main) {
        const entry = path.resolve(plugin.dir, plugin.manifest.main);
        if (!entry.startsWith(path.resolve(plugin.dir))) throw new Error('main must be inside the plugin folder');
        // eslint-disable-next-line import/no-dynamic-require, global-require
        const mod = require(entry);
        plugin.module = mod && mod.default ? mod.default : mod;
        plugin.ctx = createContext(this.core, plugin);
        if (plugin.module && typeof plugin.module.activate === 'function') await plugin.module.activate(plugin.ctx);
      }
      plugin.status = 'active';
      this.log.info(`activated ${id}@${plugin.manifest.version}`);
    } catch (err) {
      plugin.status = 'error';
      plugin.error = err.message;
      this.log.error(`failed to activate ${id}`, err);
      await this.runDisposers(plugin);
    }
    this.changed();
  }

  async deactivate(id) {
    const plugin = this.plugins.get(id);
    if (!plugin) return;
    if (plugin.status === 'active' && plugin.module && typeof plugin.module.deactivate === 'function') {
      try {
        await plugin.module.deactivate(plugin.ctx);
      } catch (err) {
        this.log.warn(`deactivate ${id} failed`, err);
      }
    }
    await this.runDisposers(plugin);
    this.clearRequireCache(plugin.dir);
    plugin.module = null;
    plugin.status = this.isDisabled(id) ? 'disabled' : 'inactive';
    this.changed();
  }

  async runDisposers(plugin) {
    const owner = `plugin:${plugin.manifest.id}`;
    for (const d of plugin.disposers.splice(0).reverse()) {
      try {
        await d();
      } catch (_) {
        /* ignore */
      }
    }
    this.core.hooks.removeOwner(owner);
    this.core.ipc.removeOwner(owner);
    this.core.loaders.removeOwner(owner);
    this.core.net.removeRewritersOf(owner);
  }

  clearRequireCache(dir) {
    const root = path.resolve(dir) + path.sep;
    for (const key of Object.keys(require.cache)) if (key.startsWith(root)) delete require.cache[key];
  }

  async setEnabled(id, enabled) {
    const disabled = new Set(this.core.config.get('plugins.disabled') || []);
    if (enabled) disabled.delete(id);
    else disabled.add(id);
    this.core.config.set('plugins.disabled', [...disabled]);
    const plugin = this.plugins.get(id);
    if (!plugin) return;
    if (enabled) {
      plugin.status = 'inactive';
      if (this.isCompatible(plugin.manifest)) await this.activate(id);
    } else await this.deactivate(id);
    return this.info(id);
  }

  async reload(id) {
    const plugin = this.plugins.get(id);
    if (!plugin) return;
    await this.deactivate(id);
    this.plugins.delete(id);
    await this.register(plugin.dir);
  }

  /* ---------------- installation ---------------- */
  /** Extract or copy a plugin into a staging dir and return its path. */
  stage(source) {
    const staging = path.join(this.core.paths.tmp(), `plugin-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(staging, { recursive: true });
    const st = fs.statSync(source);
    if (st.isDirectory()) {
      copyDir(source, staging);
    } else {
      const zip = new AdmZip(source);
      for (const entry of zip.getEntries()) {
        const target = path.resolve(staging, entry.entryName);
        if (!target.startsWith(path.resolve(staging) + path.sep)) throw new Error('Archive contains unsafe paths');
      }
      zip.extractAllTo(staging, true);
    }
    // Allow archives that wrap everything in a single top-level folder.
    if (!fs.existsSync(path.join(staging, 'plugin.json'))) {
      const entries = fs.readdirSync(staging).filter((n) => !n.startsWith('__MACOSX'));
      if (entries.length === 1 && fs.existsSync(path.join(staging, entries[0], 'plugin.json'))) return path.join(staging, entries[0]);
    }
    return staging;
  }

  /** Read the manifest of a not-yet-installed plugin (for confirmation dialogs). */
  inspect(source) {
    const staged = this.stage(source);
    try {
      const m = this.readManifest(staged);
      return { ...m, installed: this.plugins.has(m.id) ? this.plugins.get(m.id).manifest.version : null };
    } finally {
      fs.rmSync(staged, { recursive: true, force: true });
    }
  }

  async install(source, meta = {}) {
    const staged = this.stage(source);
    let manifest;
    try {
      manifest = this.readManifest(staged);
    } catch (err) {
      fs.rmSync(staged, { recursive: true, force: true });
      throw err;
    }
    if (!this.isCompatible(manifest)) {
      fs.rmSync(staged, { recursive: true, force: true });
      throw new Error(`${manifest.name} requires Open Craft Launcher ${manifest.minLauncherVersion}+`);
    }
    const target = path.join(this.dir(), manifest.id);
    if (this.plugins.has(manifest.id)) await this.deactivate(manifest.id);
    this.plugins.delete(manifest.id);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(this.dir(), { recursive: true });
    try {
      fs.renameSync(staged, target);
    } catch (_) {
      copyDir(staged, target);
      fs.rmSync(staged, { recursive: true, force: true });
    }
    fs.writeFileSync(
      path.join(target, '.ocl-install.json'),
      JSON.stringify({ installedAt: Date.now(), source: meta.source || 'local', sourceUrl: meta.sourceUrl || null }, null, 2)
    );
    await this.register(target);
    this.log.info(`installed ${manifest.id}@${manifest.version}`);
    return this.info(manifest.id);
  }

  async uninstall(id, { keepData = false } = {}) {
    const plugin = this.plugins.get(id);
    if (!plugin) return;
    if (plugin.builtin) throw new Error('PLUGIN_BUILTIN');
    await this.deactivate(id);
    this.plugins.delete(id);
    fs.rmSync(plugin.dir, { recursive: true, force: true });
    if (!keepData) fs.rmSync(this.core.paths.pluginData(id), { recursive: true, force: true });
    const disabled = (this.core.config.get('plugins.disabled') || []).filter((x) => x !== id);
    this.core.config.set('plugins.disabled', disabled);
    this.changed();
  }

  /* ---------------- queries ---------------- */
  info(id) {
    const p = this.plugins.get(id);
    if (!p) return null;
    let install = {};
    try {
      install = JSON.parse(fs.readFileSync(path.join(p.dir, '.ocl-install.json'), 'utf8'));
    } catch (_) {
      /* manually copied */
    }
    const m = p.manifest;
    return {
      id: m.id,
      name: m.name,
      version: m.version,
      description: m.description || '',
      author: m.author || '',
      homepage: m.homepage || '',
      permissions: m.permissions || [],
      icon: m.icon ? `oc://plugin/${m.id}/${m.icon}` : null,
      builtin: !!p.builtin,
      hasMain: !!m.main,
      hasRenderer: !!m.renderer || !!(m.styles && m.styles.length),
      status: p.status,
      enabled: !this.isDisabled(m.id),
      error: p.error,
      dir: p.dir,
      source: install.source || 'local',
      sourceUrl: install.sourceUrl || null,
    };
  }

  list() {
    return [...this.plugins.keys()].sort().map((id) => this.info(id));
  }

  rendererEntries() {
    const out = [];
    for (const p of this.plugins.values()) {
      if (p.status !== 'active') continue;
      const m = p.manifest;
      out.push({
        id: m.id,
        name: m.name,
        script: m.renderer ? `oc://plugin/${m.id}/${m.renderer}` : null,
        styles: (m.styles || []).map((s) => `oc://plugin/${m.id}/${s}`),
      });
    }
    return out;
  }

  /** Resolve a file inside a plugin for the oc://plugin/ protocol. */
  resolveFile(id, rel) {
    const p = this.plugins.get(id);
    if (!p) return null;
    const file = path.resolve(p.dir, rel);
    if (!file.startsWith(path.resolve(p.dir) + path.sep)) return null;
    return file;
  }

  changed() {
    this.core.send('plugins:changed', null);
  }

  async disposeAll() {
    for (const id of [...this.plugins.keys()]) await this.deactivate(id);
  }
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (e.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(s), d);
    else fs.copyFileSync(s, d);
  }
}

module.exports = { PluginManager, copyDir };
