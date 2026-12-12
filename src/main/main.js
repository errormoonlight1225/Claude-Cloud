'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, protocol, nativeTheme, Menu } = require('electron');
const { pathToFileURL } = require('url');

const paths = require('./paths');
const logger = require('./logger');
const config = require('./config');
const core = require('./core');
const ipc = require('./ipc');
const handlers = require('./handlers');
const { PluginManager } = require('./plugins/manager');
const { SourceManager } = require('./plugins/sources');

const log = logger.scope('main');
const isDev = process.argv.includes('--dev');
const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const ELECTRON_MAJOR = parseInt(process.versions.electron, 10);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'oc', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/** Map oc://app/... and oc://plugin/<id>/... to files on disk. */
function resolveOcUrl(url) {
  const u = new URL(url);
  const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
  if (u.host === 'app') {
    const file = path.resolve(RENDERER_DIR, rel || 'index.html');
    return file.startsWith(path.resolve(RENDERER_DIR)) ? file : null;
  }
  if (u.host === 'bg') {
    const p = config.get('ui.background.path');
    return p && fs.existsSync(p) ? p : null;
  }
  if (u.host === 'instfile') {
    // oc://instfile/<instanceId>/<kind>/<file>
    const [id, kind, ...rest] = rel.split('/');
    try {
      return core.local.resolve(id, kind, rest.join('/'));
    } catch (_) {
      return null;
    }
  }
  if (u.host === 'plugin') {
    const [id, ...rest] = rel.split('/');
    return core.plugins ? core.plugins.resolveFile(id, rest.join('/')) : null;
  }
  return null;
}

function registerProtocol() {
  if (typeof protocol.handle === 'function') {
    // Electron 25+
    const { net } = require('electron');
    protocol.handle('oc', (request) => {
      const file = resolveOcUrl(request.url);
      if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
  } else {
    // Electron 19 (macOS 10.12 compatible build)
    protocol.registerFileProtocol('oc', (request, callback) => {
      const file = resolveOcUrl(request.url);
      if (!file || !fs.existsSync(file)) return callback({ error: -6 });
      callback({ path: file, mimeType: MIME[path.extname(file).toLowerCase()] });
    });
  }
}

function createWindow() {
  const isMac = process.platform === 'darwin';
  const theme = config.get('theme.mode');
  const dark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors);
  const win = new BrowserWindow({
    width: 1180,
    height: 740,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'Open Craft Launcher',
    backgroundColor: dark ? '#0d0f14' : '#f3f5f9',
    frame: isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 18, y: 20 } : undefined,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  core.mainWindow = win;
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => core.send('window:state', { maximized: true }));
  win.on('unmaximize', () => core.send('window:state', { maximized: false }));
  win.on('closed', () => {
    core.mainWindow = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) require('electron').shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadURL('oc://app/index.html');
  if (isDev) win.webContents.openDevTools({ mode: 'detach' });
  return win;
}

function wireEvents() {
  core.bus.on('send', (channel, payload) => {
    const w = core.mainWindow;
    if (w && !w.isDestroyed()) w.webContents.send('oc:event', channel, payload);
  });
  core.tasks.on('update', (t) => core.send('task:update', t));
  core.tasks.on('remove', (id) => core.send('task:remove', id));
  core.launcher.events.on('log', (e) => core.send('game:log', e));
  core.launcher.events.on('start', (e) => core.send('game:start', e));
  core.launcher.events.on('crash', (e) => {
    core.send('game:crash', e);
    if (core.mainWindow && !core.mainWindow.isVisible()) core.mainWindow.show();
  });
  core.launcher.events.on('exit', (e) => {
    core.send('game:exit', e);
    if (config.get('afterLaunch') === 'hide' && core.mainWindow) core.mainWindow.show();
  });
  config.on('change', () => core.send('config:changed', config.get()));

  // Built-in mirror support
  core.net.addRewriter((url) => (config.get('downloadSource') === 'bmclapi' ? core.net.bmclapiRewriter(url) : url), 'core');
}

async function bootstrap() {
  paths.ensure(paths.root());
  logger.open(paths.logs());
  config.load();
  log.info(`Open Craft Launcher ${core.version} – electron ${process.versions.electron} – ${process.platform}/${process.arch}`);

  core.ipc = ipc;
  ipc.init();
  core.accounts.load();
  core.plugins = new PluginManager(core);
  core.sources = new SourceManager(core);
  handlers.register(core);
  wireEvents();
  registerProtocol();

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'editMenu' },
        { role: 'windowMenu' },
      ])
    );
  } else {
    Menu.setApplicationMenu(null);
  }

  core.optimizer.install();

  // Fast start-up: open the window right away and load plugins in parallel.
  // Anything that depends on plugins (renderer entries, launching) awaits
  // core.pluginsReady, so nothing observes a half-loaded plugin set.
  createWindow();
  core.pluginsReady = core.plugins.loadAll().catch((err) => log.error('plugin loading failed', err));
  await core.pluginsReady;
  core.send('accounts:changed'); // plugin account providers are now registered
  if (config.get('network.enabled') && config.get('network.acceptedTerms') >= core.network.TERMS_VERSION) core.network.connect().catch(() => {});
  await core.hooks.emit('app:ready', core);
}

app.on('second-instance', () => {
  const w = core.mainWindow;
  if (w) {
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  }
});

app.whenReady().then(bootstrap).catch((err) => {
  log.error('fatal startup error', err);
  app.quit();
});

app.on('activate', () => {
  if (!core.mainWindow && app.isReady()) createWindow();
});

app.on('window-all-closed', () => app.quit());

let quitting = false;
app.on('before-quit', (e) => {
  if (quitting || !core.plugins) return;
  e.preventDefault();
  quitting = true;
  config.save();
  try {
    core.network.disconnect();
  } catch (_) {
    /* ignore */
  }
  Promise.race([core.hooks.emit('app:quit', core).then(() => core.plugins.disposeAll()), new Promise((r) => setTimeout(r, 3000))]).finally(() =>
    app.quit()
  );
});

module.exports = { ELECTRON_MAJOR };
