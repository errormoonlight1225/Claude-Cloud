'use strict';
/**
 * Game experience + per-OS system optimisation.
 *
 * Everything here is applied through the regular hook system (priority 50, so
 * plugins running at the default priority can still override the result):
 *
 *   all       auto memory sizing, tuned GC flags, first-run options.txt
 *   Windows   high-performance GPU preference, process priority, power plan
 *   macOS     keep the Mac awake while playing (caffeinate), priority
 *   Linux     Feral GameMode, Mesa glthread, NVIDIA threaded optimisations,
 *             PRIME render offload on hybrid laptops, priority
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const PRIORITY = { low: 10, normal: 0, above: -5, high: -10 };

function which(cmd) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of exts) {
      const p = path.join(dir, cmd + ext);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch (_) {
        /* keep looking */
      }
    }
  }
  return null;
}

const run = (file, args) =>
  new Promise((resolve) => execFile(file, args, { windowsHide: true, timeout: 8000 }, (err, stdout) => resolve(err ? null : String(stdout))));

function createOptimizer(core) {
  const log = core.logger.scope('optimize');
  const cfg = () => core.config.get('optimize') || {};
  const perOs = () => {
    const c = cfg();
    return process.platform === 'win32' ? c.win || {} : process.platform === 'darwin' ? c.mac || {} : c.linux || {};
  };
  const sessions = new Map(); // instanceId -> { caffeinate, powerPlan }

  /** Recommended max heap in MB for an instance. */
  function autoMemory(inst) {
    const total = Math.floor(os.totalmem() / 1048576);
    const free = Math.floor(os.freemem() / 1048576);
    let mods = 0;
    try {
      mods = fs.readdirSync(path.join(core.instances.dirOf(inst.id), 'mods')).filter((f) => f.endsWith('.jar')).length;
    } catch (_) {
      /* no mods folder */
    }
    // Vanilla is happy with ~2 GB; each mod adds roughly 35 MB, big packs need 6–10 GB.
    let want = 2048 + mods * 36;
    if (mods > 150) want += 1024;
    const ceiling = Math.max(1024, Math.min(total - 2048, Math.floor(total * 0.7), 16384));
    // Prefer not to push the system into swap: allow free memory + 1 GB of headroom.
    const soft = Math.max(1536, free + 1024);
    const max = Math.max(1024, Math.min(want, ceiling, Math.max(soft, 2048)));
    return { min: Math.min(1024, max), max: Math.round(max / 256) * 256, mods, total, free };
  }

  async function detect() {
    const info = { platform: process.platform, arch: process.arch, cpus: os.cpus().length, cpuModel: (os.cpus()[0] || {}).model, totalMemory: Math.floor(os.totalmem() / 1048576), freeMemory: Math.floor(os.freemem() / 1048576) };
    try {
      const { app } = require('electron');
      const gpu = await app.getGPUInfo('basic');
      info.gpus = (gpu.gpuDevice || []).map((d) => ({ vendor: d.vendorId, device: d.deviceId, active: d.active, name: d.deviceString || '' }));
    } catch (_) {
      info.gpus = [];
    }
    if (process.platform === 'linux') {
      info.gamemode = !!which('gamemoderun');
      info.nvidia = fs.existsSync('/proc/driver/nvidia/version');
      try {
        info.drmCards = fs.readdirSync('/sys/class/drm').filter((n) => /^card\d+$/.test(n)).length;
      } catch (_) {
        info.drmCards = 0;
      }
      info.hybrid = info.drmCards > 1;
      info.wayland = !!process.env.WAYLAND_DISPLAY;
    }
    if (process.platform === 'darwin') info.caffeinate = fs.existsSync('/usr/bin/caffeinate');
    if (process.platform === 'win32') info.powercfg = true;
    return info;
  }

  /* ---------------- options.txt ---------------- */
  function firstRunOptions(inst) {
    if (cfg().firstRunOptions === false) return;
    const file = path.join(core.instances.dirOf(inst.id), 'options.txt');
    if (fs.existsSync(file)) return;
    const lang = String(core.config.get('language') || 'auto');
    const zh = lang === 'zh-CN' || (lang === 'auto' && /^zh/i.test(Intl.DateTimeFormat().resolvedOptions().locale || ''));
    const lines = [
      `lang:${zh ? 'zh_cn' : 'en_us'}`,
      'onboardAccessibility:false', // skip the 1.19+ accessibility onboarding screen
      'skipMultiplayerWarning:true',
      'joinedFirstServer:true',
      'tutorialStep:none',
      'narrator:0',
      'renderDistance:10',
      'maxFps:260',
      'autoJump:false',
    ];
    if (inst.extra && inst.extra.options) for (const [k, v] of Object.entries(inst.extra.options)) lines.push(`${k}:${v}`);
    fs.writeFileSync(file, lines.join('\n') + '\n');
    log.info('wrote first-run options.txt for', inst.id);
  }

  /* ---------------- hooks ---------------- */
  async function beforeLaunch(ctx) {
    const c = cfg();
    const o = perOs();
    ctx.wrapper = ctx.wrapper || [];
    firstRunOptions(ctx.instance);

    if (c.jvmFlags !== false && !ctx.jvmArgs.some((a) => /^-XX:\+Use\w+GC$/.test(a))) {
      const flags = ['-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200', '-XX:+UnlockExperimentalVMOptions', '-XX:+DisableExplicitGC', '-XX:G1NewSizePercent=30', '-XX:G1MaxNewSizePercent=40', '-XX:G1HeapRegionSize=8M', '-XX:G1ReservePercent=20', '-XX:InitiatingHeapOccupancyPercent=15'];
      // Put them first so user / plugin arguments added later win; expose them so a
      // plugin choosing another collector can strip them (see jvm-optimizer).
      ctx.jvmArgs.unshift(...flags);
      ctx.coreGcFlags = flags;
    }

    if (process.platform === 'win32' && o.highPerfGpu !== false && !ctx.dryRun) {
      // Same registry key Windows' "Graphics settings" page writes: 2 = high performance GPU.
      for (const exe of new Set([ctx.java, ctx.java.replace(/java\.exe$/i, 'javaw.exe')])) {
        await run('reg', ['add', 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences', '/v', exe, '/t', 'REG_SZ', '/d', 'GpuPreference=2;', '/f']);
      }
    }

    if (process.platform === 'linux') {
      if (o.mesaGlthread !== false) ctx.env.mesa_glthread = ctx.env.mesa_glthread || 'true';
      if (o.nvThreaded !== false) ctx.env.__GL_THREADED_OPTIMIZATIONS = ctx.env.__GL_THREADED_OPTIMIZATIONS || '1';
      if (o.primeOffload) {
        if (fs.existsSync('/proc/driver/nvidia/version')) {
          ctx.env.__NV_PRIME_RENDER_OFFLOAD = '1';
          ctx.env.__GLX_VENDOR_LIBRARY_NAME = 'nvidia';
          ctx.env.__VK_LAYER_NV_optimus = 'NVIDIA_only';
        } else ctx.env.DRI_PRIME = '1';
      }
      if (o.gamemode !== false) {
        const gm = which('gamemoderun');
        if (gm && !ctx.wrapper.includes(gm)) ctx.wrapper.unshift(gm);
      }
    }
    return ctx;
  }

  async function afterLaunch({ instance, process: proc }) {
    if (!proc || !proc.pid) return;
    const o = perOs();
    const s = {};
    const prio = PRIORITY[o.priority || 'normal'];
    if (prio) {
      try {
        os.setPriority(proc.pid, prio);
      } catch (err) {
        log.warn('setPriority failed (needs privileges for high):', err.message);
      }
    }
    if (process.platform === 'darwin' && o.caffeinate !== false && fs.existsSync('/usr/bin/caffeinate')) {
      // -d display, -i idle sleep, -w exits with the game
      s.caffeinate = spawn('/usr/bin/caffeinate', ['-di', '-w', String(proc.pid)], { stdio: 'ignore', detached: false });
      s.caffeinate.on('error', () => {});
    }
    if (process.platform === 'win32' && o.powerPlan) {
      const out = await run('powercfg', ['/getactivescheme']);
      const m = out && out.match(/([0-9a-f]{8}-[0-9a-f-]{27})/i);
      if (m) {
        s.powerPlan = m[1];
        await run('powercfg', ['/setactive', 'SCHEME_MIN']); // "High performance"
      }
    }
    sessions.set(instance.id, s);
  }

  async function onExit({ instance }) {
    const s = sessions.get(instance.id);
    if (!s) return;
    sessions.delete(instance.id);
    if (s.caffeinate) s.caffeinate.kill();
    if (s.powerPlan && ![...sessions.values()].some((x) => x.powerPlan)) await run('powercfg', ['/setactive', s.powerPlan]);
  }

  /* ---------------- one-click performance mods ---------------- */
  const PERF_MODS = {
    fabric: ['sodium', 'lithium', 'ferrite-core', 'modernfix', 'entityculling', 'immediatelyfast', 'krypton'],
    quilt: ['sodium', 'lithium', 'ferrite-core', 'modernfix', 'entityculling', 'immediatelyfast'],
    forge: ['embeddium', 'ferrite-core', 'modernfix', 'entityculling'],
    neoforge: ['embeddium', 'ferrite-core', 'modernfix', 'entityculling', 'immediatelyfast'],
  };

  async function installPerformanceMods(instanceId, { task } = {}) {
    const inst = core.instances.get(instanceId);
    const loader = inst && inst.loader && inst.loader.type;
    const list = PERF_MODS[loader];
    if (!list) throw new Error('NEEDS_MOD_LOADER');
    const installed = [];
    const skipped = [];
    for (let i = 0; i < list.length; i++) {
      task && task.update({ stage: 'download', progress: i / list.length, detail: list[i] });
      try {
        const vers = await core.modrinth.versions(list[i], { loader, gameVersion: inst.mcVersion, type: 'mod' });
        if (!vers.length) {
          skipped.push(list[i]);
          continue;
        }
        const files = await core.modrinth.install(instanceId, vers[0], { type: 'mod', withDeps: true });
        installed.push(...files);
      } catch (err) {
        log.warn('perf mod', list[i], err.message);
        skipped.push(list[i]);
      }
    }
    core.send('local:changed', { instanceId });
    return { installed, skipped };
  }

  /* ---------------- cleanup ---------------- */
  function dirSize(p) {
    let n = 0;
    try {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        const f = path.join(p, e.name);
        n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size;
      }
    } catch (_) {
      /* ignore */
    }
    return n;
  }

  function cleanTargets() {
    const p = core.paths;
    return [
      { id: 'tmp', path: p.tmp() },
      { id: 'cache', path: p.cache() },
      { id: 'natives', path: path.join(p.game(), 'natives') },
      { id: 'logs', path: p.logs(), keep: ['launcher.log'] },
    ];
  }

  function cleanInfo() {
    return cleanTargets().map((t) => ({ id: t.id, path: t.path, size: dirSize(t.path) }));
  }

  function clean(ids) {
    let freed = 0;
    for (const t of cleanTargets()) {
      if (ids && !ids.includes(t.id)) continue;
      if (!fs.existsSync(t.path)) continue;
      if (t.id === 'natives' && core.launcher.listRunning().length) continue;
      for (const name of fs.readdirSync(t.path)) {
        if (t.keep && t.keep.includes(name)) continue;
        const f = path.join(t.path, name);
        freed += dirSize(f) || (fs.statSync(f).isFile() ? fs.statSync(f).size : 0);
        fs.rmSync(f, { recursive: true, force: true });
      }
    }
    return freed;
  }

  function install() {
    core.hooks.on('launch:before', beforeLaunch, { priority: 50, owner: 'core:optimize' });
    core.hooks.on('launch:after', afterLaunch, { priority: 50, owner: 'core:optimize' });
    core.hooks.on('game:exit', onExit, { priority: 50, owner: 'core:optimize' });
  }

  return { install, autoMemory, detect, installPerformanceMods, cleanInfo, clean, PERF_MODS, which };
}

module.exports = { createOptimizer };
