'use strict';
/**
 * Accounts: offline accounts, Microsoft accounts (device code flow) and
 * additional account providers registered by plugins.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('../paths');
const net = require('../net');
const config = require('../config');
const platform = require('../platform');
const log = require('../logger').scope('accounts');

let safeStorage = null;
try {
  const electron = require('electron');
  if (electron && typeof electron === 'object') safeStorage = electron.safeStorage || null;
} catch (_) {
  /* not electron */
}

const providers = new Map(); // type -> { name, login(opts), refresh(account) }
let accounts = [];
let loginCancel = null;

/* ---------------- persistence ---------------- */
function seal(value) {
  if (!value) return value;
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(value).toString('base64');
  } catch (_) {
    /* fall through */
  }
  return 'b64:' + Buffer.from(value, 'utf8').toString('base64');
}

function unseal(value) {
  if (!value || typeof value !== 'string') return value;
  try {
    if (value.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
    if (value.startsWith('b64:')) return Buffer.from(value.slice(4), 'base64').toString('utf8');
  } catch (err) {
    log.warn('failed to decrypt token', err.message);
    return null;
  }
  return value;
}

const SECRET_KEYS = ['accessToken', 'refreshToken', 'msRefreshToken'];

function load() {
  try {
    accounts = JSON.parse(fs.readFileSync(paths.accounts(), 'utf8')).map((a) => {
      const out = { ...a };
      for (const k of SECRET_KEYS) if (out[k]) out[k] = unseal(out[k]);
      return out;
    });
  } catch (_) {
    accounts = [];
  }
  return accounts;
}

function save() {
  const data = accounts.map((a) => {
    const out = { ...a };
    for (const k of SECRET_KEYS) if (out[k]) out[k] = seal(out[k]);
    return out;
  });
  fs.mkdirSync(path.dirname(paths.accounts()), { recursive: true });
  fs.writeFileSync(paths.accounts(), JSON.stringify(data, null, 2));
}

/** Public, token-free representation for the UI. */
function publicView(a) {
  return {
    id: a.id,
    type: a.type,
    name: a.name,
    uuid: a.uuid,
    skinUrl: a.skinUrl || null,
    expiresAt: a.expiresAt || null,
    providerName: a.type === 'offline' ? 'Offline' : a.type === 'msa' ? 'Microsoft' : (providers.get(a.type) || {}).name || a.type,
  };
}

function list() {
  return accounts.map(publicView);
}

function get(id) {
  return accounts.find((a) => a.id === id) || null;
}

function upsert(account) {
  const i = accounts.findIndex((a) => a.type === account.type && a.uuid === account.uuid);
  if (i !== -1) {
    account.id = accounts[i].id;
    accounts[i] = { ...accounts[i], ...account };
  } else {
    account.id = account.id || crypto.randomUUID();
    accounts.push(account);
  }
  save();
  if (!config.get('selectedAccount') || !get(config.get('selectedAccount'))) config.set('selectedAccount', account.id);
  return publicView(get(account.id));
}

function remove(id) {
  accounts = accounts.filter((a) => a.id !== id);
  save();
  if (config.get('selectedAccount') === id) config.set('selectedAccount', accounts[0] ? accounts[0].id : null);
}

/* ---------------- offline ---------------- */
function addOffline(name) {
  name = String(name || '').trim();
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw new Error('INVALID_NAME');
  return upsert({ type: 'offline', name, uuid: platform.offlineUUID(name).replace(/-/g, ''), accessToken: '0' });
}

/* ---------------- Microsoft ---------------- */
const MS_SCOPE = 'XboxLive.signin offline_access';

function clientId() {
  const id = config.get('msClientId');
  if (!id) throw new Error('MS_CLIENT_ID_MISSING');
  return id;
}

async function msXboxChain(msAccessToken) {
  const xbl = await net.post('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: 'd=' + msAccessToken },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT',
  });
  if (xbl.status !== 200) throw new Error(`Xbox Live authentication failed (${xbl.status})`);
  const xsts = await net.post('https://xsts.auth.xboxlive.com/xsts/authorize', {
    Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.data.Token] },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT',
  });
  if (xsts.status !== 200) {
    const codes = { 2148916233: 'XSTS_NO_XBOX_ACCOUNT', 2148916235: 'XSTS_REGION', 2148916238: 'XSTS_CHILD' };
    throw new Error(codes[xsts.data && xsts.data.XErr] || `XSTS authorization failed (${xsts.status})`);
  }
  const uhs = xsts.data.DisplayClaims.xui[0].uhs;
  const mc = await net.post('https://api.minecraftservices.com/authentication/login_with_xbox', {
    identityToken: `XBL3.0 x=${uhs};${xsts.data.Token}`,
  });
  if (mc.status !== 200) throw new Error(`Minecraft authentication failed (${mc.status}). Is the Azure app approved for Minecraft?`);
  const profileRes = await net.request('https://api.minecraftservices.com/minecraft/profile', {
    headers: { Authorization: `Bearer ${mc.data.access_token}` },
    noRewrite: true,
  });
  if (profileRes.status === 404) throw new Error('NO_MINECRAFT_LICENSE');
  if (profileRes.status !== 200) throw new Error(`Failed to fetch Minecraft profile (${profileRes.status})`);
  const profile = JSON.parse(profileRes.body.toString('utf8'));
  const skin = (profile.skins || []).find((s) => s.state === 'ACTIVE') || (profile.skins || [])[0];
  return {
    type: 'msa',
    name: profile.name,
    uuid: profile.id,
    accessToken: mc.data.access_token,
    expiresAt: Date.now() + (mc.data.expires_in || 86400) * 1000,
    xuid: (xsts.data.DisplayClaims.xui[0] || {}).xid || '',
    skinUrl: skin ? skin.url : null,
  };
}

/**
 * Microsoft device-code login.
 * @param {(info:{userCode,verificationUri,expiresIn,message})=>void} onCode
 */
async function loginMicrosoft(onCode) {
  const cid = clientId();
  const dc = await net.post(
    'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode',
    { client_id: cid, scope: MS_SCOPE },
    { form: true }
  );
  if (dc.status !== 200) throw new Error(`Device code request failed: ${(dc.data && dc.data.error_description) || dc.status}`);
  onCode({ userCode: dc.data.user_code, verificationUri: dc.data.verification_uri, expiresIn: dc.data.expires_in, message: dc.data.message });

  let cancelled = false;
  loginCancel = () => {
    cancelled = true;
  };
  const deadline = Date.now() + dc.data.expires_in * 1000;
  let interval = (dc.data.interval || 5) * 1000;
  let token = null;
  while (!token) {
    await new Promise((r) => setTimeout(r, interval));
    if (cancelled) throw new Error('CANCELLED');
    if (Date.now() > deadline) throw new Error('DEVICE_CODE_EXPIRED');
    const res = await net.post(
      'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
      { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: cid, device_code: dc.data.device_code },
      { form: true }
    );
    if (res.status === 200) token = res.data;
    else if (res.data && res.data.error === 'slow_down') interval += 5000;
    else if (!(res.data && res.data.error === 'authorization_pending')) {
      throw new Error((res.data && res.data.error_description) || 'Microsoft login failed');
    }
  }
  loginCancel = null;
  const account = await msXboxChain(token.access_token);
  account.msRefreshToken = token.refresh_token;
  return upsert(account);
}

function cancelLogin() {
  if (loginCancel) loginCancel();
}

async function refreshMicrosoft(account) {
  const res = await net.post(
    'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
    { grant_type: 'refresh_token', client_id: clientId(), refresh_token: account.msRefreshToken, scope: MS_SCOPE },
    { form: true }
  );
  if (res.status !== 200) throw new Error('MS_REFRESH_FAILED');
  const fresh = await msXboxChain(res.data.access_token);
  fresh.msRefreshToken = res.data.refresh_token || account.msRefreshToken;
  Object.assign(account, fresh);
  save();
}

/* ---------------- plugin providers ---------------- */
function registerProvider(type, provider) {
  if (['offline', 'msa'].includes(type)) throw new Error(`Account type "${type}" is reserved`);
  providers.set(type, provider);
  return () => providers.delete(type);
}

function listProviders() {
  return [...providers.entries()].map(([type, p]) => ({ type, name: p.name, description: p.description || '', fields: Array.isArray(p.fields) ? p.fields : [] }));
}

async function loginWithProvider(type, opts) {
  const p = providers.get(type);
  if (!p) throw new Error(`Unknown account provider ${type}`);
  const account = await p.login(opts || {});
  return upsert({ ...account, type });
}

/**
 * Returns the auth data required for launching, refreshing tokens if needed.
 */
async function getLaunchAuth(id) {
  const a = get(id);
  if (!a) throw new Error('NO_ACCOUNT');
  if (a.type === 'msa' && (!a.expiresAt || a.expiresAt - Date.now() < 5 * 60 * 1000)) {
    await refreshMicrosoft(a);
  } else if (providers.has(a.type) && providers.get(a.type).refresh) {
    const patch = await providers.get(a.type).refresh({ ...a });
    if (patch) {
      Object.assign(a, patch);
      save();
    }
  }
  const prov = providers.get(a.type);
  return {
    name: a.name,
    uuid: a.uuid,
    accessToken: a.accessToken || '0',
    userType: a.type === 'msa' ? 'msa' : a.type === 'offline' ? 'legacy' : (prov && prov.userType) || 'mojang',
    xuid: a.xuid || '',
    type: a.type,
    extra: a.extra || {},
  };
}

module.exports = {
  load,
  list,
  get,
  remove,
  addOffline,
  loginMicrosoft,
  cancelLogin,
  registerProvider,
  listProviders,
  loginWithProvider,
  getLaunchAuth,
  upsert,
};
