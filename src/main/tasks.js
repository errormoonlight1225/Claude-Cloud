'use strict';
/**
 * Long running task tracking (downloads, installs, launches). Every update is
 * broadcast to the renderer so the UI can show progress.
 */
const EventEmitter = require('events');

let seq = 0;

class Task {
  constructor(manager, title, meta = {}) {
    this.manager = manager;
    this.id = `task-${Date.now().toString(36)}-${++seq}`;
    this.title = title;
    this.meta = meta;
    this.stage = '';
    this.progress = null; // 0..1 or null (indeterminate)
    this.detail = '';
    this.status = 'running';
    this.error = null;
    this.startedAt = Date.now();
    this.controller = new AbortController();
    this._last = 0;
    this._pending = null;
  }

  get signal() {
    return this.controller.signal;
  }

  update(patch = {}, force = false) {
    Object.assign(this, patch);
    const now = Date.now();
    if (force || now - this._last > 100) {
      this._last = now;
      clearTimeout(this._pending);
      this._pending = null;
      this.manager._emit(this);
    } else if (!this._pending) {
      this._pending = setTimeout(() => {
        this._pending = null;
        this._last = Date.now();
        this.manager._emit(this);
      }, 100);
    }
    return this;
  }

  done(detail) {
    this.update({ status: 'done', progress: 1, detail: detail || this.detail }, true);
    this.manager._finish(this);
  }

  fail(err) {
    this.update({ status: 'error', error: err ? err.message || String(err) : 'Unknown error' }, true);
    this.manager._finish(this);
  }

  cancel() {
    this.controller.abort();
  }

  toJSON() {
    return {
      id: this.id,
      title: this.title,
      meta: this.meta,
      stage: this.stage,
      progress: this.progress,
      detail: this.detail,
      status: this.status,
      error: this.error,
      startedAt: this.startedAt,
    };
  }
}

class Tasks extends EventEmitter {
  constructor() {
    super();
    this.tasks = new Map();
  }

  create(title, meta) {
    const t = new Task(this, title, meta);
    this.tasks.set(t.id, t);
    this._emit(t);
    return t;
  }

  get(id) {
    return this.tasks.get(id);
  }

  list() {
    return [...this.tasks.values()].map((t) => t.toJSON());
  }

  cancel(id) {
    const t = this.tasks.get(id);
    if (t) t.cancel();
  }

  _emit(t) {
    this.emit('update', t.toJSON());
  }

  _finish(t) {
    clearTimeout(t._pending);
    setTimeout(() => {
      this.tasks.delete(t.id);
      this.emit('remove', t.id);
    }, 8000);
  }
}

module.exports = new Tasks();
