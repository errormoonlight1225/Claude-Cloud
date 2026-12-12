'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const paths = require('./paths');

function defaultMaxMemory() {
  const totalMb = Math.floor(os.totalmem() / 1024 / 1024);
  // Half of the system RAM, clamped to [1024, 4096]
  return Math.max(1024, Math.min(4096, Math.floor(totalMb / 2 / 256) * 256));
}

const OFFICIAL_SOURCE = 'https://raw.githubusercontent.com/errormoonlight1225/claude-cloud/main/plugin-source/index.json';

function defaults() {
  return {
    language: 'auto',
    theme: { mode: 'light', accent: '#1370f3', preset: 'pcl' },
    ui: { layout: 'pcl', background: { type: 'none', path: '', dim: 0.55 } },
    downloadSource: 'official',
    concurrency: 16,
    verifyFiles: false,
    gameDir: '',
    java: { path: '', autoDownload: true },
    memory: { min: 512, max: defaultMaxMemory() },
    jvmArgs: '',
    gameArgs: '',
    resolution: { width: 1280, height: 720, fullscreen: false },
    afterLaunch: 'keep', // keep | hide | close
    showSnapshots: false,
    msClientId: '',
    selectedInstance: null,
    selectedAccount: null,
    plugins: { disabled: [] },
    pluginSources: [
      { url: 'builtin://examples', name: 'Open Craft 示例源', builtin: true },
      { url: OFFICIAL_SOURCE, name: 'Open Craft 官方源' },
    ],
    pluginSettings: {},
    optimize: {
      autoMemory: true, // size -Xmx from free RAM + mod count when an instance has no custom memory
      jvmFlags: true, // tuned G1 flags (skipped when the user/plugins already set a GC)
      firstRunOptions: true, // options.txt defaults for new instances (language, skip onboarding…)
      win: { highPerfGpu: true, priority: 'above', powerPlan: false },
      mac: { caffeinate: true, priority: 'normal' },
      linux: { gamemode: true, mesaGlthread: true, nvThreaded: true, primeOffload: false, priority: 'normal' },
    },
    network: {
      enabled: false, // OpenCraft network service is opt-in
      acceptedTerms: 0, // version of the terms the user agreed to (0 = never)
      server: '', // ws(s):// URL of an OpenCraft network server (see server/README.md)
      nickname: '',
      token: '',
    },
    tips: true,
  };
}

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(target, patch) {
  const out = Array.isArray(target) ? target.slice() : { ...target };
  for (const [k, v] of Object.entries(patch || {})) {
    if (isPlainObject(v) && isPlainObject(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out;
}

class Config extends EventEmitter {
  constructor() {
    super();
    this.data = defaults();
    this._timer = null;
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(paths.config(), 'utf8'));
      this.data = deepMerge(defaults(), raw);
    } catch (_) {
      this.data = defaults();
    }
    paths.setGameDirGetter(() => this.data.gameDir);
    return this.data;
  }

  get(key) {
    if (!key) return this.data;
    return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), this.data);
  }

  /** Set a dotted key, e.g. set('theme.accent', '#fff') */
  set(key, value) {
    const parts = key.split('.');
    let obj = this.data;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!isPlainObject(obj[parts[i]])) obj[parts[i]] = {};
      obj = obj[parts[i]];
    }
    obj[parts[parts.length - 1]] = value;
    this._changed();
  }

  /** Deep merge a partial object. Arrays are replaced. */
  patch(partial) {
    this.data = deepMerge(this.data, partial);
    this._changed();
    return this.data;
  }

  _changed() {
    this.emit('change', this.data);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.save(), 150);
  }

  save() {
    clearTimeout(this._timer);
    const file = paths.config();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, file);
  }
}

module.exports = new Config();
module.exports.Config = Config;
module.exports.deepMerge = deepMerge;
module.exports.defaults = defaults;
