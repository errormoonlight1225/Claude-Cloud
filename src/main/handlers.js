'use strict';
/**
 * Core IPC handlers exposed to the renderer.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog, shell, BrowserWindow } = require('electron');

function register(core) {
  const { ipc, config, versions, instances, accounts, java, launcher, loaders, tasks, plugins, sources } = core;
  const win = () => core.mainWindow || BrowserWindow.getFocusedWindow();

  /* ---------- app / window ---------- */
  ipc.handle('app:info', () => ({
    name: app.getName(),
    version: core.version,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    legacyBuild: parseInt(process.versions.electron, 10) < 20,
    locale: app.getLocale(),
    paths: { root: core.paths.root(), game: core.paths.game(), plugins: core.paths.plugins(), instances: core.paths.instances() },
    totalMemory: Math.floor(os.totalmem() / 1048576),
  }));
  ipc.handle('window:minimize', () => win() && win().minimize());
  ipc.handle('window:maximize', () => {
    const w = win();
    if (!w) return false;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
    return w.isMaximized();
  });
  ipc.handle('window:close', () => win() && win().close());
  ipc.handle('window:reload', () => win() && win().webContents.reload());
  ipc.handle('window:devtools', () => win() && win().webContents.openDevTools({ mode: 'detach' }));

  ipc.handle('shell:openExternal', (url) => {
    if (!/^https?:\/\//.test(url)) throw new Error('Only http(s) links can be opened');
    return shell.openExternal(url);
  });
  ipc.handle('shell:openPath', (p) => {
    fs.mkdirSync(p, { recursive: true });
    return shell.openPath(p);
  });
  ipc.handle('dialog:openFile', async (opts = {}) => {
    const r = await dialog.showOpenDialog(win(), { properties: ['openFile'], ...opts });
    return r.canceled ? null : r.filePaths[0];
  });
  ipc.handle('dialog:openDirectory', async (opts = {}) => {
    const r = await dialog.showOpenDialog(win(), { properties: ['openDirectory', 'createDirectory'], ...opts });
    return r.canceled ? null : r.filePaths[0];
  });

  /* ---------- config ---------- */
  ipc.handle('config:get', () => config.get());
  ipc.handle('config:patch', (patch) => config.patch(patch));
  ipc.handle('config:set', (key, value) => {
    config.set(key, value);
    return config.get();
  });

  /* ---------- versions ---------- */
  ipc.handle('versions:manifest', async (force) => {
    const m = await versions.getManifest(!!force);
    return { latest: m.latest, versions: m.versions.map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime })) };
  });
  ipc.handle('versions:installed', () => versions.listInstalled());

  /* ---------- loaders ---------- */
  ipc.handle('loaders:list', () => loaders.list());
  ipc.handle('loaders:versions', (id, mc) => loaders.getVersions(id, mc));

  /* ---------- instances ---------- */
  ipc.handle('instances:list', () => instances.list());
  ipc.handle('instances:get', (id) => instances.get(id));
  ipc.handle('instances:create', async (data) => {
    const inst = await instances.create(data);
    core.send('instances:changed');
    // Install in the background; progress is reported through tasks.
    launcher.installInstance(inst.id).then(
      () => core.send('instances:changed'),
      (err) => core.toast(`${inst.name}: ${err.message}`, 'error')
    );
    return inst;
  });
  ipc.handle('instances:update', (id, patch) => {
    const r = instances.update(id, patch);
    core.send('instances:changed');
    return r;
  });
  ipc.handle('instances:remove', async (id) => {
    await instances.remove(id);
    core.send('instances:changed');
  });
  ipc.handle('instances:openFolder', (id, sub) => {
    const dir = path.join(instances.dirOf(id), sub || '');
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });
  ipc.handle('instances:install', (id) => launcher.installInstance(id));

  /* ---------- game ---------- */
  ipc.handle('game:launch', async (id) => {
    const r = await launcher.launch(id);
    const mode = config.get('afterLaunch');
    if (mode === 'hide' && win()) win().hide();
    if (mode === 'close') setTimeout(() => app.quit(), 1500);
    return r;
  });
  ipc.handle('game:kill', (id) => launcher.kill(id));
  ipc.handle('game:running', () => launcher.listRunning());
  ipc.handle('game:logs', (id) => launcher.getLogs(id));

  /* ---------- tasks ---------- */
  ipc.handle('tasks:list', () => tasks.list());
  ipc.handle('tasks:cancel', (id) => tasks.cancel(id));

  /* ---------- accounts ---------- */
  ipc.handle('accounts:list', () => ({ accounts: accounts.list(), selected: config.get('selectedAccount'), providers: accounts.listProviders() }));
  ipc.handle('accounts:addOffline', (name) => {
    const a = accounts.addOffline(name);
    core.send('accounts:changed');
    return a;
  });
  ipc.handle('accounts:loginMicrosoft', async () => {
    const a = await accounts.loginMicrosoft((info) => {
      core.send('auth:deviceCode', info);
      shell.openExternal(info.verificationUri).catch(() => {});
    });
    core.send('accounts:changed');
    return a;
  });
  ipc.handle('accounts:cancelLogin', () => accounts.cancelLogin());
  ipc.handle('accounts:loginProvider', async (type, opts) => {
    const a = await accounts.loginWithProvider(type, opts);
    core.send('accounts:changed');
    return a;
  });
  ipc.handle('accounts:remove', (id) => {
    accounts.remove(id);
    core.send('accounts:changed');
  });
  ipc.handle('accounts:select', (id) => {
    config.set('selectedAccount', id);
    core.send('accounts:changed');
  });

  /* ---------- java ---------- */
  ipc.handle('java:detect', () => java.detect());
  ipc.handle('java:probe', (p) => java.probe(p));

  /* ---------- plugins ---------- */
  ipc.handle('plugins:list', () => plugins.list());
  ipc.handle('plugins:rendererEntries', () => plugins.rendererEntries());
  ipc.handle('plugins:inspect', (file) => plugins.inspect(file));
  ipc.handle('plugins:pickFile', async () => {
    const r = await dialog.showOpenDialog(win(), {
      title: 'Open Craft Plugin',
      properties: ['openFile'],
      filters: [{ name: 'Open Craft Plugin', extensions: ['ocplugin', 'zip'] }],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  ipc.handle('plugins:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win(), { properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipc.handle('plugins:install', (file) => plugins.install(file, { source: 'local' }));
  ipc.handle('plugins:uninstall', (id, opts) => plugins.uninstall(id, opts));
  ipc.handle('plugins:setEnabled', (id, enabled) => plugins.setEnabled(id, enabled));
  ipc.handle('plugins:reload', (id) => plugins.reload(id));
  ipc.handle('plugins:openFolder', (id) => {
    const dir = id ? plugins.info(id).dir : core.paths.plugins();
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });

  /* ---------- plugin sources ---------- */
  ipc.handle('sources:list', () => sources.list());
  ipc.handle('sources:add', (url) => sources.add(url));
  ipc.handle('sources:remove', (url) => sources.remove(url));
  ipc.handle('sources:market', (force) => sources.market(!!force));
  ipc.handle('sources:install', async (entry) => {
    const task = tasks.create(entry.name, { kind: 'plugin' });
    try {
      const r = await sources.install(entry, task);
      task.done();
      return r;
    } catch (err) {
      task.fail(err);
      throw err;
    }
  });
}

module.exports = { register };
