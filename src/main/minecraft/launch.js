'use strict';
/**
 * Builds the Java command line and launches the game.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const EventEmitter = require('events');
const paths = require('../paths');
const config = require('../config');
const hooks = require('../hooks');
const tasks = require('../tasks');
const platform = require('../platform');
const versions = require('./versions');
const installer = require('./install');
const java = require('./java');
const accounts = require('./accounts');
const crash = require('./crash');
const instances = require('./instances');
const loaders = require('./loaders');
const log = require('../logger').scope('launch');

const LAUNCHER_NAME = 'OpenCraftLauncher';
const LAUNCHER_VERSION = '1.0.0';

const events = new EventEmitter();
const running = new Map(); // instanceId -> { proc, startedAt, logs: [] }
const lastCrash = new Map(); // instanceId -> { analysis, logs, gameDir }

function splitArgs(str) {
  if (!str) return [];
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(str))) out.push(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3]);
  return out;
}

function substitute(str, vars) {
  return str.replace(/\$\{([^}]+)\}/g, (all, key) => (vars[key] != null ? String(vars[key]) : all));
}

function collectArgs(list, features, env) {
  const out = [];
  for (const a of list || []) {
    if (typeof a === 'string') out.push(a);
    else if (a && platform.rulesAllow(a.rules, features, env)) {
      if (Array.isArray(a.value)) out.push(...a.value);
      else if (a.value != null) out.push(a.value);
    }
  }
  return out;
}

/**
 * Pure function: compute the full argument list.
 * @returns {{ jvmArgs: string[], gameArgs: string[], mainClass: string, classpath: string[], vars: object }}
 */
function buildArguments(opts) {
  const { version, auth, gameDir, nativesDir, assetsDir, gameAssets, librariesDir, classpath, memory, resolution } = opts;
  const env = opts.env || {};
  const sep = env.os === 'windows' || (!env.os && process.platform === 'win32') ? ';' : ':';
  const features = {
    is_demo_user: false,
    has_custom_resolution: !!(resolution && resolution.width && resolution.height && !resolution.fullscreen),
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    is_quick_play_multiplayer: false,
    is_quick_play_realms: false,
  };
  // 1.20+ dropped --server/--port in favour of Quick Play.
  const quickPlay = !!(opts.server && version.arguments && JSON.stringify(version.arguments.game || []).includes('quickPlayMultiplayer'));
  if (quickPlay) features.is_quick_play_multiplayer = true;

  const vars = {
    auth_player_name: auth.name,
    version_name: version.id,
    game_directory: gameDir,
    assets_root: assetsDir,
    game_assets: gameAssets || assetsDir,
    assets_index_name: (version.assetIndex && version.assetIndex.id) || version.assets || 'legacy',
    auth_uuid: auth.uuid,
    auth_access_token: auth.accessToken,
    auth_session: `token:${auth.accessToken}:${auth.uuid}`,
    auth_xuid: auth.xuid || '',
    clientid: '',
    user_type: auth.userType,
    user_properties: '{}',
    version_type: opts.versionType || version.type || 'release',
    natives_directory: nativesDir,
    launcher_name: LAUNCHER_NAME,
    launcher_version: LAUNCHER_VERSION,
    classpath: classpath.join(sep),
    classpath_separator: sep,
    library_directory: librariesDir,
    primary_jar: classpath[classpath.length - 1] || '',
    resolution_width: resolution ? resolution.width : 854,
    resolution_height: resolution ? resolution.height : 480,
    quick_play_multiplayer: opts.server || '',
    quick_play_path: 'quickPlay/log.json',
  };

  let jvm;
  let game;
  if (version.arguments) {
    jvm = collectArgs(version.arguments.jvm, features, env);
    game = collectArgs(version.arguments.game, features, env);
  } else {
    jvm = [];
    const osName = env.os || platform.osName();
    if (osName === 'osx') jvm.push('-XstartOnFirstThread');
    if (osName === 'windows') jvm.push('-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance_javaw.exe_minecraft.exe.heapdump');
    if ((env.arch || process.arch) === 'ia32') jvm.push('-Xss1M');
    jvm.push('-Djava.library.path=${natives_directory}', '-cp', '${classpath}');
    game = splitArgs(version.minecraftArguments || '');
    if (features.has_custom_resolution) game.push('--width', '${resolution_width}', '--height', '${resolution_height}');
  }
  if (resolution && resolution.fullscreen) game.push('--fullscreen');

  const pre = [];
  if (memory) {
    if (memory.min) pre.push(`-Xms${memory.min}M`);
    if (memory.max) pre.push(`-Xmx${memory.max}M`);
  }
  if (opts.logConfig && version.logging && version.logging.client) {
    pre.push(version.logging.client.argument.replace('${path}', opts.logConfig));
  }
  pre.push('-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8');
  pre.push(...splitArgs(opts.extraJvmArgs));
  // Some old versions do not pass natives through version json args
  if (!jvm.some((a) => a.includes('java.library.path'))) pre.push('-Djava.library.path=${natives_directory}');

  const extraGame = splitArgs(opts.extraGameArgs);
  if (opts.server && !quickPlay) {
    const [host, port] = opts.server.split(':');
    extraGame.push('--server', host, '--port', port || '25565');
  }

  return {
    jvmArgs: [...pre, ...jvm].map((a) => substitute(a, vars)),
    gameArgs: [...game, ...extraGame].map((a) => substitute(a, vars)),
    mainClass: version.mainClass,
    classpath,
    vars,
  };
}

function pushLog(instanceId, line, stream) {
  const r = running.get(instanceId);
  let level = 'info';
  if (/\b(ERROR|FATAL|SEVERE)\b|Exception|^\s+at /.test(line)) level = 'error';
  else if (/\bWARN(ING)?\b/.test(line)) level = 'warn';
  else if (stream === 'stderr') level = 'warn';
  const entry = { t: Date.now(), line, level };
  if (r) {
    r.logs.push(entry);
    if (r.logs.length > 5000) r.logs.splice(0, r.logs.length - 5000);
  }
  events.emit('log', { instanceId, ...entry });
}

/** Make sure the instance's version (incl. loader) exists locally. */
async function ensureVersion(inst, task) {
  if (inst.versionId && fs.existsSync(paths.versionJson(inst.versionId))) return inst;
  if (inst.loader && inst.loader.type && inst.loader.type !== 'vanilla') {
    const provider = loaders.get(inst.loader.type);
    if (!provider) throw new Error(`LOADER_MISSING:${inst.loader.type}`);
    task.update({ stage: 'loader', progress: null });
    await versions.getVersionJson(inst.mcVersion);
    const versionId = await provider.install(inst.mcVersion, inst.loader.version, { task, core: require('../core') });
    return instances.update(inst.id, { versionId });
  }
  if (!inst.versionId) return instances.update(inst.id, { versionId: inst.mcVersion });
  return inst;
}

/**
 * Install everything, resolve Java/auth and build the final command line.
 * Runs the `launch:before` hooks (plugins may veto or rewrite the context).
 */
async function prepare(inst, task, { dryRun = false, server } = {}) {
  const accountId = config.get('selectedAccount');
  inst = await ensureVersion(inst, task);
  if (inst.sync && inst.sync.url && inst.sync.auto !== false) {
    try {
      const res = await require('../core').sync.syncInstance(inst.id, { task });
      if (res.downloaded || res.removed.length) require('../core').toast({ key: 'sync.done', vars: { name: res.name, a: res.downloaded, r: res.removed.length, d: res.disabled.length } }, 'success');
      inst = instances.get(inst.id);
    } catch (err) {
      if (err.message === 'Cancelled' || inst.sync.required) throw err;
      require('../core').toast({ key: 'sync.failed', vars: { error: err.message } }, 'warn');
    }
  }
  const version = await installer.installVersion(inst.versionId, { task });

  task.update({ stage: 'java', progress: null, detail: '' }, true);
  const arch = installer.effectiveArch(version);
  const javaInfo = await java.resolveJava(version, { javaPath: inst.javaPath, arch, task });

  task.update({ stage: 'auth', progress: null }, true);
  const auth = await accounts.getLaunchAuth(accountId);

  task.update({ stage: 'prepare', progress: null }, true);
  const gameDir = instances.dirOf(inst.id);
  fs.mkdirSync(gameDir, { recursive: true });
  const nativesDir = paths.nativesDir(version.id);
  installer.extractNatives(version, nativesDir, { arch });
  const gameAssets = installer.prepareLegacyAssets(version, gameDir);

  const libs = installer.resolveLibraries(version, { arch });
  const classpath = libs.classpath.map((l) => l.path).filter((p) => fs.existsSync(p));
  classpath.push(paths.versionJar(version.jar || version.id));

  const logConfig =
    version.logging && version.logging.client && version.logging.client.file
      ? path.join(paths.assets(), 'log_configs', version.logging.client.file.id)
      : null;

  const core = require('../core');
  const autoMem = !inst.memory && config.get('optimize.autoMemory') !== false && core.optimizer;
  const memory = inst.memory || (autoMem ? core.optimizer.autoMemory(inst) : config.get('memory'));
  const resolution = inst.resolution || config.get('resolution');
  const built = buildArguments({
    version,
    auth,
    gameDir,
    nativesDir,
    assetsDir: paths.assets(),
    gameAssets,
    librariesDir: paths.libraries(),
    classpath,
    memory,
    resolution,
    logConfig,
    extraJvmArgs: [config.get('jvmArgs'), inst.jvmArgs].filter(Boolean).join(' '),
    extraGameArgs: [config.get('gameArgs'), inst.gameArgs].filter(Boolean).join(' '),
    server: server || inst.server,
  });

  let ctx = {
    instance: inst,
    version,
    auth: { ...auth },
    java: javaInfo.path,
    javaInfo,
    arch,
    jvmArgs: built.jvmArgs,
    mainClass: built.mainClass,
    gameArgs: built.gameArgs,
    cwd: gameDir,
    env: { ...process.env },
    dryRun: !!dryRun,
  };
  task.update({ stage: 'hooks' }, true);
  ctx = await hooks.emit('launch:before', ctx, [], { strict: true });
  return ctx;
}

async function launch(instanceId, opts = {}) {
  if (running.has(instanceId)) throw new Error('ALREADY_RUNNING');
  let inst = instances.get(instanceId);
  if (!inst) throw new Error('Instance not found');
  const accountId = config.get('selectedAccount');
  if (!accountId || !accounts.get(accountId)) throw new Error('NO_ACCOUNT');

  const task = tasks.create(inst.name, { kind: 'launch', instanceId });
  try {
    const ctx = await prepare(inst, task, { server: opts.server });
    inst = ctx.instance;
    const auth = ctx.auth;
    const args = [...ctx.jvmArgs, ctx.mainClass, ...ctx.gameArgs];
    const masked = args.map((a) => (auth.accessToken && auth.accessToken.length > 4 && a.includes(auth.accessToken) ? a.split(auth.accessToken).join('********') : a));
    log.info('launching', ctx.java, masked.join(' '));

    task.update({ stage: 'start' }, true);
    const afterLaunch = config.get('afterLaunch');
    const detached = afterLaunch === 'close';
    const wrapper = (ctx.wrapper || []).filter(Boolean);
    const proc = spawn(wrapper.length ? wrapper[0] : ctx.java, wrapper.length ? [...wrapper.slice(1), ctx.java, ...args] : args, {
      cwd: ctx.cwd,
      env: ctx.env,
      windowsHide: true,
      detached,
      stdio: detached ? 'ignore' : 'pipe',
    });

    const rec = { proc, startedAt: Date.now(), logs: [], instanceId: inst.id };
    running.set(inst.id, rec);
    pushLog(inst.id, `[Open Craft] ${[...(ctx.wrapper || []), ctx.java].join(' ')}`, 'stdout');
    pushLog(inst.id, `[Open Craft] ${masked.join(' ')}`, 'stdout');

    const lineReader = (stream, name) => {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (d) => {
        buf += d;
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          pushLog(inst.id, buf.slice(0, idx).replace(/\r$/, ''), name);
          buf = buf.slice(idx + 1);
        }
      });
      stream.on('end', () => buf && pushLog(inst.id, buf, name));
    };
    if (proc.stdout) lineReader(proc.stdout, 'stdout');
    if (proc.stderr) lineReader(proc.stderr, 'stderr');

    proc.on('error', (err) => {
      pushLog(inst.id, `[Open Craft] Failed to start Java: ${err.message}`, 'stderr');
    });
    proc.on('exit', (code, signal) => {
      const played = Date.now() - rec.startedAt;
      running.delete(inst.id);
      try {
        const cur = instances.get(inst.id);
        if (cur) instances.update(inst.id, { playTime: (cur.playTime || 0) + played });
      } catch (_) {
        /* ignore */
      }
      pushLog(inst.id, `[Open Craft] Game exited with code ${code}${signal ? ' (' + signal + ')' : ''}`, code ? 'stderr' : 'stdout');
      const crashed = code !== 0 && code !== null && !signal && !rec.killed;
      events.emit('exit', { instanceId: inst.id, code, signal, crashed });
      if (crashed) {
        try {
          const analysis = crash.analyze({ gameDir: ctx.cwd, startedAt: rec.startedAt, logs: rec.logs, code });
          lastCrash.set(inst.id, { analysis, logs: rec.logs.slice(-3000), gameDir: ctx.cwd });
          events.emit('crash', { instanceId: inst.id, name: inst.name, ...analysis });
        } catch (err) {
          log.warn('crash analysis failed', err);
        }
      }
      hooks.emit('game:exit', { instance: inst, code, signal, logs: rec.logs });
    });

    instances.update(inst.id, { lastPlayed: Date.now() });
    events.emit('start', { instanceId: inst.id, pid: proc.pid });
    await hooks.emit('launch:after', { instance: inst, process: proc, ctx });
    if (detached) proc.unref();
    task.done();
    return { pid: proc.pid };
  } catch (err) {
    log.error('launch failed', err);
    task.fail(err);
    throw err;
  }
}

/** Quote an argument for a POSIX shell / Windows batch file. */
function quoteArg(a, win) {
  if (win) return /[\s"&|<>^%]/.test(a) ? `"${a.replace(/"/g, '""').replace(/%/g, '%%')}"` : a;
  return /^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`;
}

/**
 * Build a stand-alone launch script (.bat on Windows, .sh / .command elsewhere).
 * The script embeds the current session token, which expires for Microsoft accounts.
 */
async function exportScript(instanceId, dest) {
  const inst = instances.get(instanceId);
  if (!inst) throw new Error('Instance not found');
  const task = tasks.create(inst.name, { kind: 'export', instanceId });
  try {
    const ctx = await prepare(inst, task, { dryRun: true });
    const win = process.platform === 'win32' || /\.bat$|\.cmd$/i.test(dest || '');
    const envDiff = Object.entries(ctx.env).filter(([k, v]) => process.env[k] !== v);
    const cmd = [...(ctx.wrapper || []), ctx.java, ...ctx.jvmArgs, ctx.mainClass, ...ctx.gameArgs].map((a) => quoteArg(String(a), win)).join(' ');
    const lines = win
      ? ['@echo off', 'chcp 65001 > nul', `rem Open Craft Launcher - ${inst.name}`, `cd /d ${quoteArg(ctx.cwd, true)}`, ...envDiff.map(([k, v]) => `set "${k}=${v}"`), cmd, 'pause']
      : ['#!/bin/sh', `# Open Craft Launcher - ${inst.name}`, `cd ${quoteArg(ctx.cwd, false)} || exit 1`, ...envDiff.map(([k, v]) => `export ${k}=${quoteArg(v, false)}`), `exec ${cmd}`];
    const out = dest || path.join(paths.instances(), `${inst.id}-launch.${win ? 'bat' : 'sh'}`);
    fs.writeFileSync(out, lines.join(win ? '\r\n' : '\n') + (win ? '\r\n' : '\n'), { mode: 0o755 });
    task.done();
    return out;
  } catch (err) {
    task.fail(err);
    throw err;
  }
}

function kill(instanceId) {
  const r = running.get(instanceId);
  if (r) {
    r.killed = true;
    r.proc.kill();
  }
}

/** Write a zip with the crash report, logs and system info of the last crash. */
function exportCrash(instanceId, dest) {
  const c = lastCrash.get(instanceId);
  const inst = instances.get(instanceId);
  if (!c || !inst) throw new Error('NO_CRASH');
  return crash.exportBundle({ instance: inst, gameDir: c.gameDir, analysis: c.analysis, logs: c.logs, launcherLog: path.join(paths.logs(), 'launcher.log') }, dest);
}

function listRunning() {
  return [...running.values()].map((r) => ({ instanceId: r.instanceId, pid: r.proc.pid, startedAt: r.startedAt }));
}

function getLogs(instanceId) {
  const r = running.get(instanceId);
  return r ? r.logs : [];
}

/** Install a version + optional loader without launching (used on instance creation). */
async function installInstance(instanceId) {
  let inst = instances.get(instanceId);
  const task = tasks.create(inst.name, { kind: 'install', instanceId });
  try {
    inst = await ensureVersion(inst, task);
    await installer.installVersion(inst.versionId, { task });
    task.done();
    return inst;
  } catch (err) {
    task.fail(err);
    throw err;
  }
}

module.exports = { events, buildArguments, splitArgs, substitute, prepare, exportScript, quoteArg, launch, kill, exportCrash, listRunning, getLogs, installInstance };
