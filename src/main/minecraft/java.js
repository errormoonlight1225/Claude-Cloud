'use strict';
/**
 * Java runtime management:
 *  - detection of Java installations on the system
 *  - automatic download of Mojang's official runtimes
 *  - fallback to Eclipse Temurin (Adoptium) where Mojang has no build
 *    (e.g. Linux arm64)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const AdmZip = require('adm-zip');
const paths = require('../paths');
const net = require('../net');
const config = require('../config');
const log = require('../logger').scope('java');

const RUNTIME_MANIFEST =
  'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';
const EXE = process.platform === 'win32' ? 'java.exe' : 'java';

/** Mojang runtime platform key for a given arch. */
function mojangPlatform(arch = process.arch) {
  if (process.platform === 'win32') return { x64: 'windows-x64', ia32: 'windows-x86', arm64: 'windows-arm64' }[arch] || null;
  if (process.platform === 'darwin') return arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  if (process.platform === 'linux') return { x64: 'linux', ia32: 'linux-i386' }[arch] || null;
  return null;
}

function javaBinIn(home) {
  const candidates = [
    path.join(home, 'bin', EXE),
    path.join(home, 'Contents', 'Home', 'bin', EXE),
    path.join(home, 'jre.bundle', 'Contents', 'Home', 'bin', EXE),
  ];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

/* ------------------------------------------------------------------ */
/* Probing                                                              */
/* ------------------------------------------------------------------ */
const probeCache = new Map();

/** Run `java -XshowSettings:properties -version` and parse the result. */
function probe(javaPath) {
  if (probeCache.has(javaPath)) return probeCache.get(javaPath);
  const p = new Promise((resolve) => {
    execFile(javaPath, ['-XshowSettings:properties', '-version'], { timeout: 8000, windowsHide: true }, (err, stdout, stderr) => {
      const out = `${stdout || ''}\n${stderr || ''}`;
      const ver = (out.match(/java\.version = (.+)/) || out.match(/version "([^"]+)"/) || [])[1];
      if (!ver) return resolve(null);
      const archProp = ((out.match(/os\.arch = (.+)/) || [])[1] || '').trim();
      const vendor = ((out.match(/java\.vendor = (.+)/) || [])[1] || '').trim();
      resolve({
        path: javaPath,
        version: ver.trim(),
        major: parseMajor(ver.trim()),
        arch: normaliseArch(archProp),
        vendor,
      });
    });
  });
  probeCache.set(javaPath, p);
  return p;
}

function parseMajor(v) {
  const m = v.match(/^1\.(\d+)/);
  if (m) return parseInt(m[1], 10);
  return parseInt(v, 10) || 0;
}

function normaliseArch(a) {
  if (['amd64', 'x86_64', 'x64'].includes(a)) return 'x64';
  if (['aarch64', 'arm64'].includes(a)) return 'arm64';
  if (['x86', 'i386', 'i686'].includes(a)) return 'ia32';
  return a || 'unknown';
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir).map((n) => path.join(dir, n));
  } catch (_) {
    return [];
  }
}

/** Find Java installations on this machine. */
async function detect() {
  const candidates = new Set();
  const add = (p) => p && fs.existsSync(p) && candidates.add(path.resolve(p));

  if (process.env.JAVA_HOME) add(javaBinIn(process.env.JAVA_HOME));
  for (const dir of (process.env.PATH || '').split(path.delimiter)) if (dir) add(path.join(dir, EXE));

  const homes = [];
  if (process.platform === 'win32') {
    const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(Boolean);
    for (const base of pf) {
      for (const vendor of ['Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'Zulu', 'Microsoft', 'BellSoft', 'Amazon Corretto', 'AdoptOpenJDK']) {
        homes.push(...safeReaddir(path.join(base, vendor)));
      }
    }
    if (process.env.APPDATA) homes.push(...safeReaddir(path.join(process.env.APPDATA, '.minecraft', 'runtime')));
  } else if (process.platform === 'darwin') {
    homes.push(...safeReaddir('/Library/Java/JavaVirtualMachines'));
    homes.push(...safeReaddir(path.join(os.homedir(), 'Library/Java/JavaVirtualMachines')));
    homes.push('/opt/homebrew/opt/openjdk', '/usr/local/opt/openjdk');
    for (const v of [8, 11, 17, 21]) homes.push(`/opt/homebrew/opt/openjdk@${v}`, `/usr/local/opt/openjdk@${v}`);
  } else {
    homes.push(...safeReaddir('/usr/lib/jvm'), ...safeReaddir('/usr/java'), ...safeReaddir('/opt/java'));
    homes.push(...safeReaddir(path.join(os.homedir(), '.sdkman/candidates/java')));
  }
  for (const h of homes) add(javaBinIn(h));

  // Our own managed runtimes
  for (const comp of safeReaddir(paths.runtimes())) {
    for (const plat of safeReaddir(comp)) add(javaBinIn(plat));
  }

  const results = await Promise.all([...candidates].map((c) => probe(c).catch(() => null)));
  const uniq = new Map();
  for (const r of results) if (r) uniq.set(fs.realpathSync(r.path), r);
  return [...uniq.values()].sort((a, b) => b.major - a.major);
}

/* ------------------------------------------------------------------ */
/* Mojang runtime                                                       */
/* ------------------------------------------------------------------ */
function managedDir(component, platformKey) {
  return path.join(paths.runtimes(), component, platformKey);
}

function findManaged(component, platformKey) {
  const dir = managedDir(component, platformKey);
  if (!fs.existsSync(path.join(dir, '.ocl-complete'))) return null;
  return javaBinIn(dir);
}

async function installMojangRuntime(component, platformKey, task) {
  const all = await net.getJSON(RUNTIME_MANIFEST);
  const list = all[platformKey] && all[platformKey][component];
  if (!list || !list.length) throw new Error(`Mojang provides no ${component} for ${platformKey}`);
  const manifest = await net.getJSON(list[0].manifest.url);
  const dir = managedDir(component, platformKey);
  const files = [];
  const links = [];
  const executables = [];
  for (const [rel, entry] of Object.entries(manifest.files)) {
    const target = path.join(dir, rel);
    if (entry.type === 'directory') fs.mkdirSync(target, { recursive: true });
    else if (entry.type === 'link') links.push({ target, link: entry.target });
    else if (entry.type === 'file') {
      const raw = entry.downloads.raw;
      files.push({ url: raw.url, path: target, sha1: raw.sha1, size: raw.size });
      if (entry.executable) executables.push(target);
    }
  }
  await net.downloadAll(files, {
    concurrency: config.get('concurrency') || 16,
    signal: task && task.signal,
    onProgress: ({ done, total }) => task && task.update({ stage: 'java', progress: done / total, detail: `${done} / ${total}` }),
  });
  if (process.platform !== 'win32') {
    for (const f of executables) fs.chmodSync(f, 0o755);
    for (const l of links) {
      try {
        fs.mkdirSync(path.dirname(l.target), { recursive: true });
        fs.rmSync(l.target, { force: true });
        fs.symlinkSync(l.link, l.target);
      } catch (err) {
        log.warn('symlink failed', l.target, err.message);
      }
    }
  }
  fs.writeFileSync(path.join(dir, '.ocl-complete'), new Date().toISOString());
  return javaBinIn(dir);
}

/* ------------------------------------------------------------------ */
/* Adoptium (Temurin) fallback                                          */
/* ------------------------------------------------------------------ */
function adoptiumParams(arch) {
  const osKey = { win32: 'windows', darwin: 'mac', linux: 'linux' }[process.platform];
  const archKey = { x64: 'x64', arm64: 'aarch64', ia32: 'x86', arm: 'arm' }[arch];
  return { osKey, archKey };
}

function findAdoptium(major, arch) {
  const dir = path.join(paths.runtimes(), `temurin-${major}`, `${process.platform}-${arch}`);
  if (!fs.existsSync(path.join(dir, '.ocl-complete'))) return null;
  return findJavaRecursive(dir, 4);
}

function findJavaRecursive(dir, depth) {
  const direct = javaBinIn(dir);
  if (direct) return direct;
  if (depth <= 0) return null;
  for (const child of safeReaddir(dir)) {
    try {
      if (fs.statSync(child).isDirectory()) {
        const found = findJavaRecursive(child, depth - 1);
        if (found) return found;
      }
    } catch (_) {
      /* ignore */
    }
  }
  return null;
}

async function installAdoptium(major, arch, task) {
  const { osKey, archKey } = adoptiumParams(arch);
  if (!osKey || !archKey) throw new Error(`Temurin not available for ${process.platform}/${arch}`);
  const dir = path.join(paths.runtimes(), `temurin-${major}`, `${process.platform}-${arch}`);
  const ext = process.platform === 'win32' ? 'zip' : 'tar.gz';
  const archive = path.join(paths.tmp(), `temurin-${major}-${archKey}.${ext}`);
  let lastErr;
  for (const image of ['jre', 'jdk']) {
    const url = `https://api.adoptium.net/v3/binary/latest/${major}/ga/${osKey}/${archKey}/${image}/hotspot/normal/eclipse`;
    try {
      let total = 0;
      task && task.update({ stage: 'java', progress: null, detail: `Temurin ${major} ${image}` });
      await net.downloadFile(url, archive, {
        retries: 1,
        onBytes: (n) => {
          total += n;
          task && task.update({ detail: `Temurin ${major} · ${(total / 1048576).toFixed(1)} MB` });
        },
      });
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  task && task.update({ stage: 'extract', progress: null });
  if (ext === 'zip') {
    new AdmZip(archive).extractAllTo(dir, true);
  } else {
    await new Promise((resolve, reject) => {
      const p = spawn('tar', ['-xzf', archive, '-C', dir]);
      p.on('error', reject);
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`))));
    });
  }
  fs.rmSync(archive, { force: true });
  fs.writeFileSync(path.join(dir, '.ocl-complete'), new Date().toISOString());
  const bin = findJavaRecursive(dir, 4);
  if (!bin) throw new Error('Java executable not found in downloaded archive');
  return bin;
}

/* ------------------------------------------------------------------ */
/* Resolution                                                           */
/* ------------------------------------------------------------------ */
/**
 * Pick a Java executable for a version.
 * @param {object} version   resolved version json
 * @param {object} opts      { javaPath, arch, task }
 */
async function resolveJava(version, opts = {}) {
  const arch = opts.arch || process.arch;
  const explicit = opts.javaPath || config.get('java.path');
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`Configured Java not found: ${explicit}`);
    return { path: explicit, source: 'custom' };
  }
  const major = (version.javaVersion && version.javaVersion.majorVersion) || 8;
  const component = (version.javaVersion && version.javaVersion.component) || 'jre-legacy';
  const platformKey = mojangPlatform(arch);

  if (platformKey) {
    const m = findManaged(component, platformKey);
    if (m) return { path: m, source: 'mojang', major };
  }
  const t = findAdoptium(major, arch);
  if (t) return { path: t, source: 'temurin', major };

  if (config.get('java.autoDownload') !== false) {
    if (platformKey) {
      try {
        const p = await installMojangRuntime(component, platformKey, opts.task);
        if (p) return { path: p, source: 'mojang', major };
      } catch (err) {
        log.warn('Mojang runtime unavailable:', err.message);
      }
    }
    try {
      const p = await installAdoptium(major, arch, opts.task);
      return { path: p, source: 'temurin', major };
    } catch (err) {
      log.warn('Temurin download failed:', err.message);
    }
  }

  // System Java: prefer exact major, then the smallest newer one.
  const found = (await detect()).filter((j) => j.arch === arch || j.arch === 'unknown');
  const exact = found.find((j) => j.major === major);
  if (exact) return { path: exact.path, source: 'system', major: exact.major };
  const newer = found.filter((j) => j.major > major).sort((a, b) => a.major - b.major)[0];
  if (newer && major >= 16) return { path: newer.path, source: 'system', major: newer.major };
  throw new Error(`No suitable Java ${major} (${arch}) found. Enable automatic Java download or install Java ${major}.`);
}

module.exports = { detect, probe, resolveJava, mojangPlatform, installMojangRuntime, installAdoptium, parseMajor };
