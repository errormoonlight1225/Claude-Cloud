'use strict';
/**
 * Networking: JSON requests, streaming downloads with hash verification,
 * concurrent download queue, mirror URL rewriting.
 *
 * Inside Electron we use `electron.net`, which honours the system proxy.
 * Outside Electron (unit tests, scripts) we fall back to Node's http/https.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const log = require('./logger').scope('net');

const USER_AGENT = 'OpenCraftLauncher/' + (process.env.npm_package_version || '1.0.0');

let electronNet = null;
let electronApp = null;
try {
  const electron = require('electron');
  if (electron && typeof electron === 'object' && electron.net) {
    electronNet = electron.net;
    electronApp = electron.app;
  }
} catch (_) {
  /* not electron */
}

/* ------------------------------------------------------------------ */
/* URL rewriting (mirrors). Plugins can add their own rewriters.        */
/* ------------------------------------------------------------------ */
const rewriters = [];

function addRewriter(fn, owner = null) {
  const entry = { fn, owner };
  rewriters.push(entry);
  return () => {
    const i = rewriters.indexOf(entry);
    if (i !== -1) rewriters.splice(i, 1);
  };
}

function removeRewritersOf(owner) {
  for (let i = rewriters.length - 1; i >= 0; i--) if (rewriters[i].owner === owner) rewriters.splice(i, 1);
}

function rewrite(url) {
  let out = url;
  for (const r of rewriters) {
    try {
      const res = r.fn(out);
      if (typeof res === 'string' && res) out = res;
    } catch (err) {
      log.warn('url rewriter failed', err);
    }
  }
  return out;
}

/** Built-in BMCLAPI mirror (great for users in mainland China). */
const BMCLAPI_RULES = [
  ['https://piston-meta.mojang.com', 'https://bmclapi2.bangbang93.com'],
  ['https://piston-data.mojang.com', 'https://bmclapi2.bangbang93.com'],
  ['https://launchermeta.mojang.com', 'https://bmclapi2.bangbang93.com'],
  ['https://launcher.mojang.com', 'https://bmclapi2.bangbang93.com'],
  ['https://libraries.minecraft.net', 'https://bmclapi2.bangbang93.com/maven'],
  ['https://resources.download.minecraft.net', 'https://bmclapi2.bangbang93.com/assets'],
  ['https://maven.fabricmc.net', 'https://bmclapi2.bangbang93.com/maven'],
  ['https://meta.fabricmc.net', 'https://bmclapi2.bangbang93.com/fabric-meta'],
  ['https://maven.minecraftforge.net', 'https://bmclapi2.bangbang93.com/maven'],
  ['https://files.minecraftforge.net/maven', 'https://bmclapi2.bangbang93.com/maven'],
  ['https://maven.neoforged.net/releases', 'https://bmclapi2.bangbang93.com/maven'],
  ['https://api.modrinth.com', 'https://mod.mcimirror.top/modrinth'],
  ['https://cdn.modrinth.com', 'https://mod.mcimirror.top'],
];

function bmclapiRewriter(url) {
  for (const [from, to] of BMCLAPI_RULES) if (url.startsWith(from)) return to + url.slice(from.length);
  return url;
}

/* ------------------------------------------------------------------ */
/* Low level request                                                    */
/* ------------------------------------------------------------------ */
function useElectron() {
  return !!(electronNet && electronApp && electronApp.isReady && electronApp.isReady());
}

/**
 * Open a request and resolve once response headers arrive.
 * Resolves with { status, headers, res } where `res` emits data/end/error.
 */
function openRequest(url, opts = {}) {
  const method = opts.method || 'GET';
  const headers = { 'User-Agent': USER_AGENT, ...(opts.headers || {}) };
  const timeout = opts.timeout || 30000;

  if (url.startsWith('file://')) {
    return new Promise((resolve, reject) => {
      const file = decodeURIComponent(new URL(url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
      fs.stat(file, (err, st) => {
        if (err) return reject(err);
        resolve({ status: 200, headers: { 'content-length': String(st.size) }, res: fs.createReadStream(file), abort() {} });
      });
    });
  }

  if (useElectron()) {
    return new Promise((resolve, reject) => {
      let req;
      try {
        req = electronNet.request({ method, url, redirect: 'follow' });
      } catch (e) {
        return reject(e);
      }
      for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
      const timer = setTimeout(() => {
        req.abort();
        reject(new Error(`Request timed out: ${url}`));
      }, timeout);
      req.on('response', (res) => {
        clearTimeout(timer);
        const hdrs = {};
        for (const [k, v] of Object.entries(res.headers || {})) hdrs[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
        resolve({ status: res.statusCode, headers: hdrs, res, abort: () => req.abort() });
      });
      req.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      if (opts.body) req.write(opts.body);
      req.end();
    });
  }

  return new Promise((resolve, reject) => {
    const doReq = async (target, redirects) => {
      const u = new URL(target);
      const lib = u.protocol === 'http:' ? http : https;
      const reqOpts = { method, headers: opts.body ? { ...headers, 'Content-Length': Buffer.byteLength(opts.body) } : headers };
      const proxy = proxyFor(u);
      if (proxy) {
        let sock;
        try {
          sock = await tunnel(proxy, u, timeout);
        } catch (e) {
          return reject(e);
        }
        reqOpts.createConnection = () => sock;
      }
      const req = lib.request(
        u,
        reqOpts,
        (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            if (redirects > 10) return reject(new Error('Too many redirects'));
            return doReq(new URL(res.headers.location, target).toString(), redirects + 1);
          }
          resolve({ status: res.statusCode, headers: res.headers, res, abort: () => req.destroy() });
        }
      );
      req.setTimeout(timeout, () => req.destroy(new Error(`Request timed out: ${target}`)));
      req.on('error', reject);
      if (opts.body) req.write(opts.body);
      req.end();
    };
    doReq(url, 0);
  });
}

/* ------------------------------------------------------------------ */
/* HTTPS_PROXY support for the plain Node fallback (CONNECT tunnel)     */
/* ------------------------------------------------------------------ */
function proxyFor(u) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy;
  if (!proxy || u.protocol !== 'https:') return null;
  const noProxy = (process.env.NO_PROXY || process.env.no_proxy || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const host = u.hostname.toLowerCase();
  for (const np of noProxy) {
    if (np === '*' || host === np.replace(/^\*?\./, '') || (np.startsWith('.') || np.startsWith('*.') ? host.endsWith(np.replace(/^\*/, '')) : false)) return null;
  }
  try {
    return new URL(proxy);
  } catch (_) {
    return null;
  }
}

function tunnel(proxy, u, timeout) {
  return new Promise((resolve, reject) => {
    const tls = require('tls');
    const headers = { Host: `${u.hostname}:${u.port || 443}` };
    if (proxy.username) headers['Proxy-Authorization'] = 'Basic ' + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64');
    const req = http.request({ host: proxy.hostname, port: proxy.port || 80, method: 'CONNECT', path: `${u.hostname}:${u.port || 443}`, headers });
    req.setTimeout(timeout, () => req.destroy(new Error('Proxy CONNECT timed out')));
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new Error(`Proxy refused CONNECT to ${u.hostname} (${res.statusCode})`));
      }
      resolve(tls.connect({ socket, servername: u.hostname }));
    });
    req.on('error', reject);
    req.end();
  });
}

function readAll(res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(Buffer.from(c)));
    res.on('end', () => resolve(Buffer.concat(chunks)));
    res.on('error', reject);
  });
}

/** Perform a request and buffer the body. */
async function request(url, opts = {}) {
  const target = opts.noRewrite ? url : rewrite(url);
  try {
    const { status, headers, res } = await openRequest(target, opts);
    const body = await readAll(res);
    if (target !== url && status >= 500) throw new HttpError(status, target);
    return { status, headers, body, url: target };
  } catch (err) {
    // Mirror failed – fall back to the original URL once.
    if (target === url) throw err;
    log.warn(`mirror failed (${err.message}), falling back to ${url}`);
    const { status, headers, res } = await openRequest(url, opts);
    return { status, headers, body: await readAll(res), url };
  }
}

async function getJSON(url, opts = {}) {
  const r = await request(url, opts);
  if (r.status < 200 || r.status >= 300) throw new HttpError(r.status, url, r.body.toString('utf8').slice(0, 300));
  return JSON.parse(r.body.toString('utf8'));
}

async function getText(url, opts = {}) {
  const r = await request(url, opts);
  if (r.status < 200 || r.status >= 300) throw new HttpError(r.status, url);
  return r.body.toString('utf8');
}

/** POST json or form data. Returns { status, data } without throwing on 4xx. */
async function post(url, data, opts = {}) {
  let body;
  const headers = { Accept: 'application/json', ...(opts.headers || {}) };
  if (opts.form) {
    body = new URLSearchParams(data).toString();
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  } else {
    body = JSON.stringify(data);
    headers['Content-Type'] = 'application/json';
  }
  const r = await request(url, { ...opts, method: 'POST', body, headers, noRewrite: true });
  let parsed = null;
  try {
    parsed = JSON.parse(r.body.toString('utf8'));
  } catch (_) {
    parsed = r.body.toString('utf8');
  }
  return { status: r.status, data: parsed };
}

class HttpError extends Error {
  constructor(status, url, body) {
    // Keep messages readable: drop HTML error pages, cap JSON / text bodies.
    const text = body && !/^\s*</.test(body) ? String(body).replace(/\s+/g, ' ').slice(0, 160) : '';
    super(`HTTP ${status} for ${url}${text ? ': ' + text : ''}`);
    this.body = body;
    this.status = status;
    this.url = url;
  }
}

/* ------------------------------------------------------------------ */
/* File downloads                                                       */
/* ------------------------------------------------------------------ */
function hashFile(file, algo = 'sha1') {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    fs.createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

async function fileIsValid(file, { sha1, size, verify }) {
  let st;
  try {
    st = await fs.promises.stat(file);
  } catch (_) {
    return false;
  }
  if (!st.isFile()) return false;
  if (size && st.size !== size) return false;
  if (verify && sha1) return (await hashFile(file)) === sha1.toLowerCase();
  if (!size && st.size === 0) return false;
  return true;
}

function downloadOnce(url, dest, { sha1, sha256, size, onBytes, signal, timeout }) {
  return new Promise((resolve, reject) => {
    openRequest(url, { timeout: timeout || 30000 })
      .then(({ status, res, abort }) => {
        if (status < 200 || status >= 300) {
          res.on('data', () => {});
          return reject(new HttpError(status, url));
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const part = dest + '.part';
        const out = fs.createWriteStream(part);
        const h1 = crypto.createHash('sha1');
        const h256 = sha256 ? crypto.createHash('sha256') : null;
        let received = 0;
        let idle = null;
        const resetIdle = () => {
          clearTimeout(idle);
          idle = setTimeout(() => fail(new Error(`Download stalled: ${url}`)), 60000);
        };
        const fail = (err) => {
          clearTimeout(idle);
          try {
            abort();
          } catch (_) {
            /* ignore */
          }
          out.destroy();
          fs.promises.rm(part, { force: true }).catch(() => {});
          reject(err);
        };
        if (signal) {
          if (signal.aborted) return fail(new Error('Cancelled'));
          signal.addEventListener('abort', () => fail(new Error('Cancelled')), { once: true });
        }
        resetIdle();
        res.on('data', (chunk) => {
          const buf = Buffer.from(chunk);
          received += buf.length;
          h1.update(buf);
          if (h256) h256.update(buf);
          out.write(buf);
          if (onBytes) onBytes(buf.length);
          resetIdle();
        });
        res.on('error', fail);
        res.on('end', () => {
          clearTimeout(idle);
          out.end(() => {
            if (size && received !== size) return fail(new Error(`Size mismatch for ${url}: ${received} != ${size}`));
            if (sha1 && h1.digest('hex') !== sha1.toLowerCase()) return fail(new Error(`SHA1 mismatch for ${url}`));
            if (h256 && h256.digest('hex') !== sha256.toLowerCase()) return fail(new Error(`SHA256 mismatch for ${url}`));
            fs.rename(part, dest, (err) => (err ? fail(err) : resolve(received)));
          });
        });
      })
      .catch(reject);
  });
}

/**
 * Download a single file with retries and mirror fallback.
 * @param {string} url
 * @param {string} dest
 * @param {object} opts { sha1, sha256, size, retries, onBytes, signal }
 */
async function downloadFile(url, dest, opts = {}) {
  const retries = opts.retries == null ? 3 : opts.retries;
  const primary = rewrite(url);
  const candidates = primary !== url ? [primary, url] : [url];
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const target = candidates[Math.min(attempt, candidates.length - 1)];
    try {
      return await downloadOnce(target, dest, opts);
    } catch (err) {
      lastErr = err;
      if (err.message === 'Cancelled') throw err;
      if (err.status === 404 && candidates.length === 1) break;
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/**
 * Download many files concurrently.
 * @param {Array<{url, path, sha1?, size?}>} items
 * @param {object} opts { concurrency, verify, onProgress({done,total,bytes,file}), signal }
 */
async function downloadAll(items, opts = {}) {
  const concurrency = Math.max(1, opts.concurrency || 16);
  const total = items.length;
  let done = 0;
  let bytes = 0;
  let index = 0;
  const errors = [];
  const report = (file) => {
    if (opts.onProgress) opts.onProgress({ done, total, bytes, file });
  };
  const worker = async () => {
    while (index < items.length) {
      if (opts.signal && opts.signal.aborted) throw new Error('Cancelled');
      const item = items[index++];
      try {
        const ok = await fileIsValid(item.path, { sha1: item.sha1, size: item.size, verify: opts.verify });
        if (!ok) {
          if (!item.url) throw new Error(`No download URL for ${item.path}`);
          await downloadFile(item.url, item.path, {
            sha1: item.sha1,
            size: item.size,
            signal: opts.signal,
            onBytes: (n) => {
              bytes += n;
            },
          });
        }
      } catch (err) {
        if (err.message === 'Cancelled') throw err;
        errors.push({ item, error: err });
        log.warn('download failed', item.url, err.message);
      }
      done++;
      report(item.path);
    }
  };
  const ticker = setInterval(() => report(null), 250);
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length || 1) }, worker));
  } finally {
    clearInterval(ticker);
  }
  report(null);
  if (errors.length) {
    const err = new Error(`${errors.length} file(s) failed to download. First: ${errors[0].item.url} – ${errors[0].error.message}`);
    err.failures = errors;
    throw err;
  }
  return { total, bytes };
}

module.exports = {
  USER_AGENT,
  request,
  getJSON,
  getText,
  post,
  downloadFile,
  downloadAll,
  fileIsValid,
  hashFile,
  rewrite,
  addRewriter,
  removeRewritersOf,
  bmclapiRewriter,
  HttpError,
};
