'use strict';
/**
 * IPC registry. All renderer → main calls go through the single
 * "oc:invoke" channel and are dispatched here, which lets plugins add (and
 * remove) handlers at runtime.
 */
const { ipcMain } = require('electron');
const log = require('./logger').scope('ipc');

const handlers = new Map(); // channel -> { fn, owner }

function handle(channel, fn, owner = null) {
  if (handlers.has(channel) && handlers.get(channel).owner !== owner) {
    throw new Error(`IPC channel "${channel}" is already registered`);
  }
  handlers.set(channel, { fn, owner });
  return () => handlers.delete(channel);
}

function removeOwner(owner) {
  for (const [ch, h] of handlers) if (h.owner === owner) handlers.delete(ch);
}

function serializeError(err) {
  return { __ocError: true, message: err && err.message ? err.message : String(err), code: err && err.code };
}

function init() {
  ipcMain.handle('oc:invoke', async (event, channel, ...args) => {
    const h = handlers.get(channel);
    if (!h) return serializeError(new Error(`No IPC handler for "${channel}"`));
    try {
      const res = await h.fn(...args, event);
      return res === undefined ? null : res;
    } catch (err) {
      log.warn(`handler ${channel} failed:`, err && err.message);
      return serializeError(err);
    }
  });
}

function channels() {
  return [...handlers.keys()];
}

module.exports = { init, handle, removeOwner, channels };
