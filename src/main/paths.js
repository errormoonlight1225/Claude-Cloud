'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');

let electronApp = null;
try {
  const electron = require('electron');
  if (electron && typeof electron === 'object' && electron.app) electronApp = electron.app;
} catch (_) {
  /* running outside electron (tests) */
}

let rootOverride = process.env.OCL_HOME || null;
let gameDirGetter = () => '';

function root() {
  if (rootOverride) return rootOverride;
  if (electronApp) return electronApp.getPath('userData');
  return path.join(os.homedir(), '.open-craft-launcher');
}

const paths = {
  setRoot(p) {
    rootOverride = p;
  },
  /** Called by config once loaded so a custom game directory is honoured. */
  setGameDirGetter(fn) {
    gameDirGetter = fn;
  },
  root,
  config: () => path.join(root(), 'config.json'),
  accounts: () => path.join(root(), 'accounts.json'),
  plugins: () => path.join(root(), 'plugins'),
  pluginData: (id) => path.join(root(), 'plugin-data', id),
  cache: () => path.join(root(), 'cache'),
  tmp: () => path.join(root(), 'tmp'),
  logs: () => path.join(root(), 'logs'),
  instances: () => path.join(root(), 'instances'),

  game: () => gameDirGetter() || path.join(root(), 'minecraft'),
  versions: () => path.join(paths.game(), 'versions'),
  libraries: () => path.join(paths.game(), 'libraries'),
  assets: () => path.join(paths.game(), 'assets'),
  runtimes: () => path.join(paths.game(), 'runtimes'),

  versionDir: (id) => path.join(paths.versions(), id),
  versionJson: (id) => path.join(paths.versions(), id, `${id}.json`),
  versionJar: (id) => path.join(paths.versions(), id, `${id}.jar`),
  nativesDir: (id) => path.join(paths.versions(), id, `natives-${process.platform}-${process.arch}`),

  ensure(dir) {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  },
};

module.exports = paths;
