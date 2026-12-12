'use strict';
/**
 * Toolbox – demonstrates the privileges plugins have: full Node.js (os, fs,
 * child_process) inside the main process, exposed to the plugin's own UI via
 * ctx.ipc.handle().
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try {
          total += fs.statSync(p).size;
        } catch (_) {
          /* ignore */
        }
      }
    }
  }
  return total;
}

module.exports = {
  activate(ctx) {
    const { paths } = ctx.core;

    ctx.ipc.handle('sysinfo', () => ({
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      cpu: (os.cpus()[0] || {}).model || 'unknown',
      cores: os.cpus().length,
      totalMem: os.totalmem(),
      freeMem: os.freemem(),
      uptime: os.uptime(),
      node: process.versions.node,
      electron: process.versions.electron,
    }));

    ctx.ipc.handle('usage', async () => {
      const dirs = {
        versions: paths.versions(),
        libraries: paths.libraries(),
        assets: paths.assets(),
        runtimes: paths.runtimes(),
        instances: paths.instances(),
        cache: paths.cache(),
      };
      const out = {};
      for (const [k, d] of Object.entries(dirs)) out[k] = dirSize(d);
      return out;
    });

    ctx.ipc.handle('clearCache', () => {
      for (const d of [paths.cache(), paths.tmp()]) fs.rmSync(d, { recursive: true, force: true });
      return true;
    });

    ctx.ipc.handle('run', (command, instanceId) => {
      const cwd = instanceId ? ctx.core.instances.dirOf(instanceId) : paths.root();
      return new Promise((resolve) => {
        exec(command, { cwd, timeout: 30000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
          resolve({ code: err ? err.code || 1 : 0, stdout: String(stdout), stderr: String(stderr || (err && !stderr ? err.message : '')) });
        });
      });
    });
  },
};
