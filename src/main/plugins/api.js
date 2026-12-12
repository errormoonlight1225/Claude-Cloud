'use strict';
/**
 * Builds the context object handed to a plugin's `activate(ctx)`.
 *
 * Plugins run inside the main process with full Node.js and Electron access.
 * The context adds convenient, auto-cleaned registration helpers on top.
 */
const fs = require('fs');
const path = require('path');

function createContext(core, plugin) {
  const id = plugin.manifest.id;
  const owner = `plugin:${id}`;
  const disposers = plugin.disposers;
  const dataDir = core.paths.pluginData(id);
  fs.mkdirSync(dataDir, { recursive: true });
  const storageFile = path.join(dataDir, 'storage.json');
  const log = core.logger.scope(id);

  const track = (dispose) => {
    if (typeof dispose === 'function') disposers.push(dispose);
    return dispose;
  };

  const readStorage = () => {
    try {
      return JSON.parse(fs.readFileSync(storageFile, 'utf8'));
    } catch (_) {
      return {};
    }
  };

  let electron = null;
  try {
    electron = require('electron');
  } catch (_) {
    /* tests */
  }

  return {
    id,
    manifest: plugin.manifest,
    dir: plugin.dir,
    dataDir,
    core,
    electron,
    log,
    version: core.version,

    storage: {
      get(key, def) {
        const s = readStorage();
        return key in s ? s[key] : def;
      },
      set(key, value) {
        const s = readStorage();
        s[key] = value;
        fs.writeFileSync(storageFile, JSON.stringify(s, null, 2));
      },
      all: readStorage,
    },

    settings: {
      get(key, def) {
        const all = core.config.get(`pluginSettings`) || {};
        const mine = all[id] || {};
        if (key === undefined) return mine;
        return key in mine ? mine[key] : def;
      },
      set(key, value) {
        const all = { ...(core.config.get('pluginSettings') || {}) };
        all[id] = { ...(all[id] || {}), [key]: value };
        core.config.patch({ pluginSettings: all });
      },
    },

    hooks: {
      on: (name, fn, opts = {}) => track(core.hooks.on(name, fn, { ...opts, owner })),
      emit: (name, value, extra, opts) => core.hooks.emit(name, value, extra, opts),
    },

    ipc: {
      /** Renderer side: OpenCraft.invoke('<channel>') inside this plugin's renderer script. */
      handle: (channel, fn) => track(core.ipc.handle(`plugin:${id}:${channel}`, fn, owner)),
      /** Register a raw, un-namespaced channel (full power, use with care). */
      handleRaw: (channel, fn) => track(core.ipc.handle(channel, fn, owner)),
    },

    send: (event, payload) => core.send(`plugin:${id}:${event}`, payload),

    ui: {
      toast: (message, type) => core.toast(message, type),
      send: (event, payload) => core.send(`plugin:${id}:${event}`, payload),
      getMainWindow: () => core.mainWindow,
    },

    loaders: {
      register: (provider) => track(core.loaders.register(provider, owner)),
    },

    accounts: {
      registerProvider: (type, provider) => track(core.accounts.registerProvider(type, provider)),
    },

    net: {
      ...core.net,
      addUrlRewriter: (fn) => track(core.net.addRewriter(fn, owner)),
    },

    getMainWindow: () => core.mainWindow,
    onDispose: (fn) => track(fn),
  };
}

module.exports = { createContext };
