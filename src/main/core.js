'use strict';
/**
 * The launcher "core" – a single object gathering every service. Plugins get
 * full access to it through `ctx.core`, which is what gives them their
 * (intentionally) very high level of privilege.
 */
const EventEmitter = require('events');

const core = {
  version: require('../../package.json').version,
  bus: new EventEmitter(), // renderer broadcast bus: bus.emit('send', channel, payload)
  paths: require('./paths'),
  config: require('./config'),
  hooks: require('./hooks'),
  net: require('./net'),
  tasks: require('./tasks'),
  platform: require('./platform'),
  logger: require('./logger'),
  versions: require('./minecraft/versions'),
  installer: require('./minecraft/install'),
  java: require('./minecraft/java'),
  accounts: require('./minecraft/accounts'),
  instances: require('./minecraft/instances'),
  loaders: require('./minecraft/loaders'),
  launcher: require('./minecraft/launch'),
  forgeInstaller: require('./minecraft/forge-installer'),
  modrinth: null, // set below
  local: null,
  sync: null,
  tools: null,
  optimizer: null,
  network: null,
  plugins: null, // set in main.js (avoid circular require)
  ipc: null, // set in ipc.js
  mainWindow: null,

  /** Send an event to the renderer. */
  send(channel, payload) {
    core.bus.emit('send', channel, payload);
  },
  /** Show a toast. `message` may be a string or { key, vars } for a renderer i18n key. */
  toast(message, type = 'info') {
    core.send('toast', typeof message === 'object' && message ? { ...message, type } : { message, type });
  },
};

core.modrinth = require('./content/modrinth').createModrinth(core);
core.local = require('./content/local').createLocal(core);
core.sync = require('./content/sync').createSync(core);
core.tools = require('./content/tools').createTools(core);
core.optimizer = require('./optimize').createOptimizer(core);
core.network = require('./network').createNetwork(core);

module.exports = core;
