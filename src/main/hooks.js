'use strict';
/**
 * A small async "waterfall" hook system.
 *
 *   hooks.on('launch:before', async (ctx) => { ctx.jvmArgs.push('-Dfoo=bar') })
 *
 * Every handler receives the current value (and any extra arguments). A
 * handler may mutate the value in place or return a replacement. Handlers
 * run in descending priority order.
 *
 * For "strict" hooks a thrown error aborts the whole operation (e.g. a plugin
 * can veto a launch). For normal hooks errors are logged and skipped.
 */
const log = require('./logger').scope('hooks');

class Hooks {
  constructor() {
    this.map = new Map();
  }

  on(name, fn, opts = {}) {
    if (typeof fn !== 'function') throw new TypeError('hook handler must be a function');
    const entry = { fn, priority: Number(opts.priority) || 0, owner: opts.owner || null };
    const list = this.map.get(name) || [];
    list.push(entry);
    list.sort((a, b) => b.priority - a.priority);
    this.map.set(name, list);
    return () => this.off(name, fn);
  }

  off(name, fn) {
    const list = this.map.get(name);
    if (!list) return;
    this.map.set(
      name,
      list.filter((e) => e.fn !== fn)
    );
  }

  removeOwner(owner) {
    for (const [name, list] of this.map) {
      this.map.set(
        name,
        list.filter((e) => e.owner !== owner)
      );
    }
  }

  has(name) {
    return (this.map.get(name) || []).length > 0;
  }

  async emit(name, value, extra = [], opts = {}) {
    const list = (this.map.get(name) || []).slice();
    let current = value;
    for (const entry of list) {
      try {
        const result = await entry.fn(current, ...extra);
        if (result !== undefined) current = result;
      } catch (err) {
        if (opts.strict) {
          err.hook = name;
          err.owner = entry.owner;
          throw err;
        }
        log.warn(`hook "${name}" handler from ${entry.owner || 'core'} failed:`, err && err.stack ? err.stack : err);
      }
    }
    return current;
  }

  list() {
    const out = {};
    for (const [name, list] of this.map) out[name] = list.map((e) => ({ owner: e.owner, priority: e.priority }));
    return out;
  }
}

module.exports = new Hooks();
module.exports.Hooks = Hooks;
