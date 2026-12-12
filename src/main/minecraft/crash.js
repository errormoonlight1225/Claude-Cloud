'use strict';
/**
 * Crash analysis: looks at the crash report, the JVM error log and the game
 * output after a non-zero exit, and names the likely causes.
 * Reasons are returned as { id, vars } and translated in the renderer
 * (i18n key `crash.reason.<id>`).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Newest file in `dir` matching `re` that was written after `since`. */
function newest(dir, re, since) {
  let best = null;
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch (_) {
    return null;
  }
  for (const n of names) {
    if (!re.test(n)) continue;
    const p = path.join(dir, n);
    let st;
    try {
      st = fs.statSync(p);
    } catch (_) {
      continue;
    }
    if (st.mtimeMs + 2000 < since) continue;
    if (!best || st.mtimeMs > best.mtime) best = { path: p, mtime: st.mtimeMs };
  }
  return best && best.path;
}

function readTail(file, max = 400 * 1024) {
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    const len = Math.min(st.size, max);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch (_) {
    return '';
  }
}

const javaForClass = (v) => Math.max(8, Number(v) - 44);

/**
 * Each rule: id, test regex, optional vars(match, text) → object.
 * Order matters: more specific causes first.
 */
const RULES = [
  { id: 'oom', re: /java\.lang\.OutOfMemoryError|Could not reserve enough space for|There is insufficient memory for the Java Runtime|Native memory allocation \(m?malloc\) failed/ },
  {
    id: 'javaTooOld',
    re: /has been compiled by a more recent version of the Java Runtime \(class file version (\d+)(?:\.\d+)?\)|UnsupportedClassVersionError.*?class file version (\d+)/,
    vars: (m) => ({ java: javaForClass(m[1] || m[2]) }),
  },
  {
    id: 'javaTooNew',
    re: /Unsupported class file major version (\d+)|class jdk\.internal\.loader\.ClassLoaders\$AppClassLoader cannot be cast to class java\.net\.URLClassLoader|The requested compatibility level JAVA_\d+ could not be set/,
  },
  { id: 'jvmArgs', re: /Could not create the Java Virtual Machine|Invalid maximum heap size|Unrecognized VM option '([^']+)'|Error: Could not find or load main class/, vars: (m) => ({ detail: m[1] || '' }) },
  { id: 'arch', re: /UnsatisfiedLinkError[^\n]*(?:wrong ELF class|but wrong architecture|incompatible architecture|Can't load [^\n]* on a [^\n]* platform)/ },
  { id: 'glDriver', re: /Pixel format not accelerated|GLFW error 65542|WGL: The driver does not appear to support OpenGL|Couldn't set pixel format|No OpenGL context found|EXCEPTION_ACCESS_VIOLATION[\s\S]{0,400}(?:ig\d+icd|atio6axx|nvoglv|amdxx)/ },
  { id: 'duplicateMod', re: /Found a duplicate mod[^\n]*?(\S+)?$|DuplicateModsFoundException|Mod ID '([\w-]+)' from mod files|duplicate mods? (?:found|detected)[^\n]*?([\w-]+)?/im, vars: (m) => ({ mod: m[1] || m[2] || m[3] || '' }) },
  {
    id: 'missingDep',
    re: /Mod '?([^'\n]+?)'? \(([\w-]+)\) [\d.\w+-]* requires (?:version [^\n]+? of |any version of |any [^\n]+? version of )?'?([^'\n]+?)'?(?:,| \(|$)|MissingModsException|Missing or unsupported mandatory dependencies:\s*\n?\s*Mod ID: '([\w-]+)'/m,
    vars: (m) => ({ mod: m[1] || '', dep: m[3] || m[4] || '' }),
  },
  { id: 'incompatibleMods', re: /Incompatible mods? found!|Incompatible mod set!/ },
  {
    id: 'mixin',
    re: /Mixin apply for mod ([\w-]+) failed|MixinApplyError|MixinTransformerError/,
    vars: (m, text) => {
      const x = text.match(/Mixin apply for mod ([\w-]+) failed/) || text.match(/MixinTransformerError[\s\S]{0,600}?from mod ([\w-]+)/) || text.match(/in config \[([\w-]+)\.mixins\.json\]/);
      return { mod: (x && x[1]) || '' };
    },
  },
  { id: 'optifine', re: /optifine[^\n]*(?:incompatible|not compatible)|TRANSFORMER\/net\.optifine|ClassNotFoundException: net\.optifine/i },
  { id: 'corrupt', re: /java\.util\.zip\.ZipException|Invalid or corrupt jarfile|error in opening zip file|zip END header not found/ },
  { id: 'world', re: /Exception reading [^\n]*level\.dat|Failed to load level|Couldn't load chunk|Exception ticking world/ },
  { id: 'entity', re: /Exception ticking entity|Ticking entity/ },
  { id: 'block', re: /Exception ticking block entity|Ticking block entity/ },
  { id: 'shader', re: /Failed to (?:compile|link) shader|ShaderCompileException|Iris[^\n]*shader[^\n]*(?:error|failed)/i },
];

/** Pull "Suspected Mods" style hints out of a crash report. */
function suspects(report) {
  const out = new Set();
  const m = report.match(/Suspected Mods?:\s*([^\n]+)/i);
  if (m && !/None|Unknown/i.test(m[1])) for (const part of m[1].split(',')) out.add(part.trim());
  const fab = report.match(/Suspected Mods?:\n((?:\t[^\n]+\n)+)/);
  if (fab) for (const l of fab[1].split('\n')) if (l.trim()) out.add(l.trim().replace(/\s+\(.*$/, ''));
  return [...out].filter(Boolean).slice(0, 5);
}

function firstErrorLine(text) {
  const desc = text.match(/^Description: ([^\n]+)\n+([^\n]+)/m);
  if (desc) return `${desc[1]} — ${desc[2].trim()}`;
  const ex = text.match(/^\s*((?:[\w$]+\.)+[\w$]*(?:Exception|Error)(?::[^\n]*)?)$/m);
  return ex ? ex[1].trim().slice(0, 300) : '';
}

/**
 * @param {{ gameDir: string, startedAt: number, logs: {line:string}[], code: number }} opts
 */
function analyze({ gameDir, startedAt = 0, logs = [], code }) {
  const crashReport = newest(path.join(gameDir, 'crash-reports'), /^crash-.*\.txt$/, startedAt);
  const jvmLog = newest(gameDir, /^hs_err_pid\d+\.log$/, startedAt);
  const latestLog = path.join(gameDir, 'logs', 'latest.log');
  const report = crashReport ? readTail(crashReport) : '';
  const hs = jvmLog ? readTail(jvmLog, 120 * 1024) : '';
  const out = logs
    .slice(-1500)
    .map((l) => l.line)
    .join('\n');
  const text = [report, hs, out].join('\n');

  const reasons = [];
  for (const r of RULES) {
    const m = text.match(r.re);
    if (!m) continue;
    reasons.push({ id: r.id, vars: r.vars ? r.vars(m, text) : {} });
    if (reasons.length >= 3) break;
  }
  const sus = suspects(report);
  if (sus.length && !reasons.some((r) => r.id === 'mixin' || r.id === 'missingDep')) reasons.push({ id: 'suspect', vars: { mods: sus.join(', ') } });
  if (!reasons.length) reasons.push({ id: 'unknown', vars: { code } });

  return {
    code,
    reasons,
    detail: firstErrorLine(report || out),
    crashReport,
    jvmLog,
    latestLog: fs.existsSync(latestLog) ? latestLog : null,
  };
}

/** Zip everything useful for asking for help. */
function exportBundle({ instance, gameDir, analysis, launcherLog, logs }, dest) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip();
  const add = (file, name) => {
    if (file && fs.existsSync(file)) zip.addFile(name || path.basename(file), fs.readFileSync(file));
  };
  add(analysis && analysis.crashReport, `crash-reports/${analysis && analysis.crashReport ? path.basename(analysis.crashReport) : ''}`);
  add(analysis && analysis.jvmLog);
  add(analysis && analysis.latestLog, 'latest.log');
  add(launcherLog, 'launcher.log');
  if (logs && logs.length) zip.addFile('game-output.log', Buffer.from(logs.map((l) => l.line).join('\n')));
  let mods = [];
  try {
    mods = fs.readdirSync(path.join(gameDir, 'mods'));
  } catch (_) {
    /* no mods */
  }
  const info = {
    instance: { ...instance, javaPath: instance.javaPath ? '<custom>' : undefined },
    mods,
    analysis,
    system: { platform: process.platform, arch: process.arch, release: os.release(), totalMemMB: Math.round(os.totalmem() / 1048576), cpus: os.cpus().length },
  };
  zip.addFile('opencraft-info.json', Buffer.from(JSON.stringify(info, null, 2)));
  zip.writeZip(dest);
  return dest;
}

module.exports = { analyze, exportBundle, RULES };
