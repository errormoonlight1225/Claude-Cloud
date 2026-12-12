'use strict';
const fs = require('fs');
const path = require('path');

let stream = null;
const listeners = new Set();

function open(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    stream = fs.createWriteStream(path.join(dir, 'launcher.log'), { flags: 'w' });
  } catch (_) {
    stream = null;
  }
}

function fmt(args) {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'object') {
        try {
          return JSON.stringify(a);
        } catch (_) {
          return String(a);
        }
      }
      return String(a);
    })
    .join(' ');
}

function write(level, scope, args) {
  const line = `[${new Date().toISOString()}] [${level}] [${scope}] ${fmt(args)}`;
  if (level === 'ERROR') console.error(line);
  else if (process.env.OCL_DEBUG || level !== 'DEBUG') console.log(line);
  if (stream) stream.write(line + '\n');
  for (const l of listeners) {
    try {
      l({ level, scope, line });
    } catch (_) {
      /* ignore */
    }
  }
}

function scope(name) {
  return {
    debug: (...a) => write('DEBUG', name, a),
    info: (...a) => write('INFO', name, a),
    warn: (...a) => write('WARN', name, a),
    error: (...a) => write('ERROR', name, a),
  };
}

module.exports = { open, scope, onLine: (fn) => (listeners.add(fn), () => listeners.delete(fn)) };
