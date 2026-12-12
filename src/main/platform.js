'use strict';
/**
 * Platform helpers: OS / architecture detection, Mojang rule evaluation and
 * Maven coordinate handling. Everything in here is pure and unit-tested.
 */
const os = require('os');

function osName(platform = process.platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'osx';
  return 'linux';
}

/** Normalised CPU architecture: 'x64' | 'arm64' | 'ia32' | other */
function archName(arch = process.arch) {
  return arch;
}

/** Architecture as used in Mojang rule objects ("x86" means 32-bit). */
function mcArch(arch = process.arch) {
  if (arch === 'ia32') return 'x86';
  if (arch === 'x64') return 'x86_64';
  return arch;
}

/**
 * Evaluate a Mojang "rules" array.
 * @param {Array} rules
 * @param {object} features  e.g. { has_custom_resolution: true }
 * @param {object} env       override { os, arch, release } for tests
 */
function rulesAllow(rules, features = {}, env = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  const curOs = env.os || osName();
  const curArch = env.arch || mcArch();
  const release = env.release || os.release();
  let allowed = false;
  for (const rule of rules) {
    let match = true;
    if (rule.os) {
      if (rule.os.name && rule.os.name !== curOs) match = false;
      if (rule.os.arch && rule.os.arch !== curArch) match = false;
      if (rule.os.version) {
        try {
          if (!new RegExp(rule.os.version).test(release)) match = false;
        } catch (_) {
          match = false;
        }
      }
    }
    if (rule.features) {
      for (const [key, val] of Object.entries(rule.features)) {
        if (Boolean(features[key]) !== Boolean(val)) match = false;
      }
    }
    if (match) allowed = rule.action === 'allow';
  }
  return allowed;
}

/**
 * Parse a maven coordinate "group:artifact:version[:classifier][@ext]".
 */
function parseMaven(name) {
  let ext = 'jar';
  let coord = name;
  const at = coord.indexOf('@');
  if (at !== -1) {
    ext = coord.slice(at + 1);
    coord = coord.slice(0, at);
  }
  const [group, artifact, version, classifier] = coord.split(':');
  return { group, artifact, version, classifier: classifier || null, ext };
}

/** Convert a maven coordinate into a relative repository path. */
function mavenPath(name) {
  const m = parseMaven(name);
  const file = `${m.artifact}-${m.version}${m.classifier ? '-' + m.classifier : ''}.${m.ext}`;
  return [...m.group.split('.'), m.artifact, m.version, file].join('/');
}

/**
 * For LWJGL 3 style native artifacts ("natives-macos-arm64") return the CPU
 * architecture the jar is built for, or null if it is not a natives jar.
 */
function nativeClassifierArch(classifier) {
  if (!classifier || !classifier.startsWith('natives-')) return null;
  if (/-(arm64|aarch64)$/.test(classifier)) return 'arm64';
  if (/-(x86|i386)$/.test(classifier)) return 'ia32';
  if (/-arm32$/.test(classifier)) return 'arm';
  return 'x64';
}

/** Which OS a "natives-xxx" classifier belongs to. */
function nativeClassifierOs(classifier) {
  if (!classifier) return null;
  if (classifier.includes('windows')) return 'windows';
  if (classifier.includes('macos') || classifier.includes('osx')) return 'osx';
  if (classifier.includes('linux')) return 'linux';
  return null;
}

/** Java's UUID.nameUUIDFromBytes – used for offline player UUIDs. */
function nameUUID(input) {
  const crypto = require('crypto');
  const hash = crypto.createHash('md5').update(input, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30; // version 3
  hash[8] = (hash[8] & 0x3f) | 0x80; // IETF variant
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function offlineUUID(name) {
  return nameUUID('OfflinePlayer:' + name);
}

/** Compare dotted versions: returns -1, 0, 1 */
function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

module.exports = {
  osName,
  archName,
  mcArch,
  rulesAllow,
  parseMaven,
  mavenPath,
  nativeClassifierArch,
  nativeClassifierOs,
  nameUUID,
  offlineUUID,
  compareVersions,
  classpathSeparator: process.platform === 'win32' ? ';' : ':',
};
