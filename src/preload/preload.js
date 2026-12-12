'use strict';
/**
 * The preload bridge. Exposes a tiny, generic API: `invoke` for request /
 * response calls and `on` for events. Everything else is built on top in the
 * renderer (src/renderer/js/api.js).
 */
const electron = require('electron');
const { contextBridge, ipcRenderer } = electron;

const listeners = new Map(); // channel -> Set<fn>

ipcRenderer.on('oc:event', (_e, channel, payload) => {
  const set = listeners.get(channel);
  if (set) for (const fn of set) {
    try {
      fn(payload);
    } catch (err) {
      console.error(err);
    }
  }
  const all = listeners.get('*');
  if (all) for (const fn of all) {
    try {
      fn(channel, payload);
    } catch (err) {
      console.error(err);
    }
  }
});

contextBridge.exposeInMainWorld('oc', {
  platform: process.platform,
  arch: process.arch,
  async invoke(channel, ...args) {
    const res = await ipcRenderer.invoke('oc:invoke', channel, ...args);
    if (res && res.__ocError) {
      const err = new Error(res.message);
      err.code = res.code;
      throw err;
    }
    return res;
  },
  /** Absolute path of a dropped File (webUtils on Electron 29+, File.path before). */
  pathForFile(file) {
    try {
      if (electron.webUtils && electron.webUtils.getPathForFile) return electron.webUtils.getPathForFile(file);
    } catch (_) {
      /* fall through */
    }
    return file && file.path ? file.path : null;
  },
  on(channel, fn) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(fn);
    return () => listeners.get(channel).delete(fn);
  },
});
