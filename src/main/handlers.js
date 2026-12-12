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
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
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
  ipc.handle('game:launch', async (...a) => (await core.pluginsReady, launchHandler(...a)));
  const launchHandler = async (id, opts) => {
    const r = await launcher.launch(id, opts || {});
    const mode = config.get('afterLaunch');
    if (mode === 'hide' && win()) win().hide();
    if (mode === 'close') setTimeout(() => app.quit(), 1500);
    return r;
  };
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
  ipc.handle('plugins:rendererEntries', async () => {
    await core.pluginsReady;
    return plugins.rendererEntries();
  });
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

  /* ---------- content (Modrinth) ---------- */
  const { modrinth, local } = core;
  ipc.handle('content:search', (opts) => modrinth.search(opts));
  ipc.handle('content:project', (id) => modrinth.project(id));
  ipc.handle('content:versions', (id, opts) => modrinth.versions(id, opts));
  ipc.handle('content:install', async (instanceId, version, type) => {
    const task = tasks.create(version.name || version.number, { kind: 'content', instanceId: null });
    try {
      const files = await modrinth.install(instanceId, version, { type, task });
      task.done(files.join(', '));
      core.send('local:changed', { instanceId });
      return files;
    } catch (err) {
      task.fail(err);
      throw err;
    }
  });
  ipc.handle('content:importMrpack', async (source, name) => {
    const task = tasks.create(name || path.basename(source), { kind: 'modpack' });
    try {
      const inst = await modrinth.importMrpack(source, { name, task });
      task.done();
      core.send('instances:changed');
      launcher.installInstance(inst.id).then(
        () => core.send('instances:changed'),
        (err) => core.toast(`${inst.name}: ${err.message}`, 'error')
      );
      return inst;
    } catch (err) {
      task.fail(err);
      throw err;
    }
  });
  ipc.handle('content:pickMrpack', async () => {
    const r = await dialog.showOpenDialog(win(), { properties: ['openFile'], filters: [{ name: 'Modrinth Modpack', extensions: ['mrpack', 'zip'] }] });
    return r.canceled ? null : r.filePaths[0];
  });

  /* ---------- instance tools ---------- */
  const tools = core.tools;
  ipc.handle('tools:exportOptions', (id) => tools.exportOptions(id));
  ipc.handle('tools:exportMrpack', async (id, opts) => {
    const inst = instances.get(id);
    const r = await dialog.showSaveDialog(win(), {
      defaultPath: path.join(app.getPath('desktop'), `${(opts && opts.name) || (inst && inst.name) || id}-${(opts && opts.version) || '1.0.0'}.mrpack`),
      filters: [{ name: 'Modrinth Modpack', extensions: ['mrpack'] }],
    });
    if (r.canceled || !r.filePath) return null;
    const task = tasks.create((opts && opts.name) || id, { kind: 'export', instanceId: null });
    try {
      const res = await tools.exportMrpack(id, opts || {}, r.filePath, task);
      task.done();
      return res;
    } catch (err) {
      task.fail(err);
      throw err;
    }
  });
  ipc.handle('tools:checkUpdates', (id, kind) => tools.checkUpdates(id, kind));
  ipc.handle('tools:applyUpdates', async (id, kind, updates) => {
    const task = tasks.create(`${(instances.get(id) || {}).name || id}`, { kind: 'update', instanceId: null });
    try {
      const n = await tools.applyUpdates(id, kind, updates, task);
      task.done();
      core.send('local:changed', { instanceId: id });
      return n;
    } catch (err) {
      task.fail(err);
      core.send('local:changed', { instanceId: id });
      throw err;
    }
  });
  ipc.handle('tools:backupSave', (id, save) => tools.backupSave(id, save));
  ipc.handle('tools:duplicate', async (id, name) => {
    const copy = await tools.duplicate(id, name);
    core.send('instances:changed');
    return copy;
  });

  /* ---------- local instance content ---------- */
  ipc.handle('local:list', (id, kind) => local.list(id, kind));
  ipc.handle('local:toggle', (id, kind, file) => local.toggle(id, kind, file));
  ipc.handle('local:remove', async (id, kind, file) => {
    const p = local.resolve(id, kind, file);
    try {
      await shell.trashItem(p);
    } catch (_) {
      fs.rmSync(p, { recursive: true, force: true });
    }
  });
  ipc.handle('local:reveal', (id, kind, file) => shell.showItemInFolder(local.resolve(id, kind, file)));
  ipc.handle('local:add', (id, kind, files) => local.addFiles(id, kind, files));
  ipc.handle('local:pick', async (kind) => {
    const exts = { mods: ['jar'], resourcepacks: ['zip'], shaderpacks: ['zip'] }[kind] || ['*'];
    const r = await dialog.showOpenDialog(win(), { properties: ['openFile', 'multiSelections'], filters: [{ name: kind, extensions: exts }] });
    return r.canceled ? [] : r.filePaths;
  });

  ipc.handle('game:exportScript', async (id) => {
    const inst = instances.get(id);
    const isWin = process.platform === 'win32';
    const r = await dialog.showSaveDialog(win(), {
      defaultPath: path.join(app.getPath('desktop'), `${(inst && inst.name) || id}.${isWin ? 'bat' : process.platform === 'darwin' ? 'command' : 'sh'}`),
      filters: [isWin ? { name: 'Batch', extensions: ['bat'] } : { name: 'Shell', extensions: ['sh', 'command'] }],
    });
    if (r.canceled || !r.filePath) return null;
    return launcher.exportScript(id, r.filePath);
  });

  ipc.handle('game:exportCrash', async (id) => {
    const inst = instances.get(id);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const r = await dialog.showSaveDialog(win(), {
      defaultPath: path.join(app.getPath('desktop'), `crash-${(inst && inst.name) || id}-${stamp}.zip`),
      filters: [{ name: 'Zip', extensions: ['zip'] }],
    });
    if (r.canceled || !r.filePath) return null;
    return launcher.exportCrash(id, r.filePath);
  });

  /* ---------- optimisation ---------- */
  ipc.handle('optimize:detect', () => core.optimizer.detect());
  ipc.handle('optimize:autoMemory', (id) => core.optimizer.autoMemory(instances.get(id) || { id }));
  ipc.handle('optimize:cleanInfo', () => core.optimizer.cleanInfo());
  ipc.handle('optimize:clean', (ids) => core.optimizer.clean(ids));
  ipc.handle('optimize:perfMods', async (id) => {
    const inst = instances.get(id);
    const task = tasks.create(`${inst.name} · performance mods`, { kind: 'download', instanceId: id });
    try {
      const r = await core.optimizer.installPerformanceMods(id, { task });
      task.done();
      return r;
    } catch (err) {
      task.fail(err);
      throw err;
    }
  });

  /* ---------- OpenCraft network ---------- */
  const netw = core.network;
  ipc.handle('net:state', () => ({ ...netw.state(), termsVersion: netw.TERMS_VERSION }));
  ipc.handle('net:terms', () => {
    const lang = String(config.get('language') || app.getLocale());
    const file = path.join(__dirname, '..', '..', 'docs', /^en/i.test(lang) ? 'OPENCRAFT_NETWORK_TERMS.en.md' : 'OPENCRAFT_NETWORK_TERMS.md');
    return { version: netw.TERMS_VERSION, text: fs.readFileSync(file, 'utf8') };
  });
  /** Enable (accepting the current terms) or disable the service. */
  ipc.handle('net:setEnabled', (enabled, acceptTerms) => {
    const patch = { enabled: !!enabled };
    if (enabled && acceptTerms) patch.acceptedTerms = netw.TERMS_VERSION;
    if (enabled && !acceptTerms && (config.get('network.acceptedTerms') || 0) < netw.TERMS_VERSION) throw new Error('NET_TERMS');
    config.patch({ network: patch });
    return netw.state();
  });
  ipc.handle('net:revokeTerms', () => {
    config.patch({ network: { enabled: false, acceptedTerms: 0, token: '' } });
    return true;
  });
  ipc.handle('net:connect', () => netw.connect());
  ipc.handle('net:disconnect', () => netw.disconnect());
  ipc.handle('net:chat', (text, inRoom) => netw.sendChat(String(text || '').slice(0, 500), inRoom));
  ipc.handle('net:chatHistory', () => netw.chatHistory());
  ipc.handle('net:rooms', () => netw.listRooms());
  ipc.handle('net:host', (opts) => netw.hostRoom(opts));
  ipc.handle('net:updateRoom', (patch) => netw.updateRoom(patch));
  ipc.handle('net:join', (code, password) => netw.joinRoom(code, password));
  ipc.handle('net:leave', () => netw.leaveRoom());
  ipc.handle('net:lanWatch', (on) => (on ? netw.startLanWatch() : netw.stopLanWatch()));

  /* ---------- server modpack sync ---------- */
  ipc.handle('sync:preview', async (url) => {
    const m = await core.sync.fetchManifest(url);
    return { name: m.name, minecraft: m.minecraft, loader: m.loader, server: m.server, files: m.files.length, message: m.message, exclusive: m.exclusive };
  });
  ipc.handle('sync:set', (id, sync) => instances.update(id, { sync: sync ? { ...(instances.get(id).sync || {}), ...sync } : null }));
  ipc.handle('sync:run', async (id) => {
    const inst = instances.get(id);
    const task = tasks.create(`${inst.name} · sync`, { kind: 'sync', instanceId: id });
    try {
      const r = await core.sync.syncInstance(id, { task });
      task.done();
      return r;
    } catch (err) {
      task.fail(err);
      throw err;
    }
  });
  ipc.handle('sync:state', (id) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(instances.dirOf(id), '.ocl-sync.json'), 'utf8'));
    } catch (_) {
      return null;
    }
  });
  /** For server owners: write a manifest describing an instance's (or any folder's) mods. */
  ipc.handle('sync:buildManifest', async (id, opts = {}) => {
    const dir = id ? instances.dirOf(id) : opts.dir;
    const inst = id ? instances.get(id) : null;
    const manifest = core.sync.buildManifest(dir, { name: opts.name || (inst && inst.name), folders: opts.folders, baseUrl: opts.baseUrl || '', minecraft: inst && inst.mcVersion, server: opts.server || (inst && inst.server) || undefined });
    if (inst && inst.loader && inst.loader.type !== 'vanilla') manifest.loader = inst.loader;
    const r = await dialog.showSaveDialog(win(), { defaultPath: path.join(dir, 'opencraft-sync.json'), filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(manifest, null, 2));
    shell.showItemInFolder(r.filePath);
    return { path: r.filePath, files: manifest.files.length };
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
