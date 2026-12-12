'use strict';
/**
 * Third-party Yggdrasil login through authlib-injector.
 * Registers an account provider and injects the agent into the JVM at launch.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LATEST = [
  'https://authlib-injector.yushi.moe/artifact/latest.json',
  'https://bmclapi2.bangbang93.com/mirrors/authlib-injector/artifact/latest.json',
];
const TYPE = 'authlib';

function fail(code, detail) {
  const e = new Error(detail ? `${code}: ${detail}` : code);
  e.code = code;
  return e;
}

function normaliseServer(input) {
  let s = String(input || '').trim();
  if (!s) throw fail('YGG_NO_SERVER');
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  return s;
}

module.exports = {
  activate(ctx) {
    const net = ctx.net;

    /** Follow the ALI header to the API root and fetch its metadata. */
    async function resolveApi(server) {
      const url = normaliseServer(server);
      const r = await net.request(url, { noRewrite: true, headers: { Accept: 'application/json' } });
      let api = url;
      const ali = r.headers && (r.headers['x-authlib-injector-api-location'] || r.headers['X-Authlib-Injector-API-Location']);
      let body = r.body;
      if (ali) {
        api = new URL(ali, r.url || url).toString();
        if (api.replace(/\/$/, '') !== url.replace(/\/$/, '')) body = (await net.request(api, { noRewrite: true })).body;
      }
      const parse = (b) => {
        try {
          const m = JSON.parse(b.toString('utf8'));
          return m && typeof m === 'object' && m.meta ? m : null;
        } catch (_) {
          return null;
        }
      };
      let meta = parse(body);
      if (!meta && !api.endsWith('/')) meta = parse((await net.request(`${api}/`, { noRewrite: true })).body);
      if (!api.endsWith('/')) api += '/';
      if (!meta) throw fail('YGG_BAD_SERVER', url);
      return { api, meta, metaB64: Buffer.from(JSON.stringify(meta)).toString('base64') };
    }

    function errorOf(res) {
      const d = res.data || {};
      if (res.status === 403 || d.error === 'ForbiddenOperationException') return fail('YGG_FORBIDDEN', d.errorMessage || '');
      return fail('YGG_HTTP', `${res.status} ${d.errorMessage || d.error || ''}`.trim());
    }

    async function login(opts) {
      const { api, meta, metaB64 } = await resolveApi(opts.server);
      if (!opts.username || !opts.password) throw fail('YGG_NEED_CREDENTIALS');
      const clientToken = crypto.randomBytes(16).toString('hex');
      const res = await net.post(`${api}authserver/authenticate`, {
        agent: { name: 'Minecraft', version: 1 },
        username: opts.username,
        password: opts.password,
        clientToken,
        requestUser: true,
      });
      if (res.status !== 200) throw errorOf(res);
      let { accessToken, selectedProfile, availableProfiles = [] } = res.data;
      if (!selectedProfile) {
        if (!availableProfiles.length) throw fail('YGG_NO_PROFILE');
        const want = String(opts.profile || '').trim().toLowerCase();
        const pick = want ? availableProfiles.find((p) => p.name.toLowerCase() === want) : availableProfiles.length === 1 ? availableProfiles[0] : null;
        if (!pick) throw fail('YGG_CHOOSE_PROFILE', availableProfiles.map((p) => p.name).join(', '));
        const bound = await net.post(`${api}authserver/refresh`, { accessToken, clientToken, selectedProfile: pick, requestUser: true });
        if (bound.status !== 200) throw errorOf(bound);
        accessToken = bound.data.accessToken;
        selectedProfile = bound.data.selectedProfile || pick;
      }
      return {
        name: selectedProfile.name,
        uuid: selectedProfile.id,
        accessToken,
        extra: { api, metaB64, clientToken, serverName: (meta.meta && meta.meta.serverName) || new URL(api).host, username: opts.username },
      };
    }

    async function refresh(account) {
      const x = account.extra || {};
      if (!x.api) throw fail('YGG_RELOGIN');
      const v = await net.post(`${x.api}authserver/validate`, { accessToken: account.accessToken, clientToken: x.clientToken });
      let patch = null;
      if (v.status !== 204) {
        const r = await net.post(`${x.api}authserver/refresh`, { accessToken: account.accessToken, clientToken: x.clientToken, requestUser: true });
        if (r.status !== 200) throw fail('YGG_RELOGIN', (r.data && r.data.errorMessage) || '');
        patch = { accessToken: r.data.accessToken };
        if (r.data.selectedProfile) Object.assign(patch, { name: r.data.selectedProfile.name, uuid: r.data.selectedProfile.id });
      }
      // Keep the prefetched metadata fresh; ignore failures (offline servers keep the old copy).
      try {
        const { metaB64 } = await resolveApi(x.api);
        patch = { ...(patch || {}), extra: { ...x, metaB64 } };
      } catch (_) {
        /* keep stored metadata */
      }
      return patch;
    }

    ctx.accounts.registerProvider(TYPE, {
      name: '外置登录 / authlib-injector',
      description: 'LittleSkin、Blessing Skin 等 Yggdrasil 皮肤站',
      userType: 'mojang',
      fields: [
        { key: 'server', label: { 'zh-CN': '认证服务器地址', 'en-US': 'Auth server URL' }, placeholder: 'littleskin.cn/api/yggdrasil' },
        { key: 'username', label: { 'zh-CN': '邮箱 / 用户名', 'en-US': 'Email / username' } },
        { key: 'password', type: 'password', label: { 'zh-CN': '密码', 'en-US': 'Password' } },
        { key: 'profile', optional: true, label: { 'zh-CN': '角色名（账号下有多个角色时填写）', 'en-US': 'Profile name (if the account has several)' } },
      ],
      login,
      refresh,
    });

    /** Download (or reuse) the newest authlib-injector jar. */
    async function ensureJar() {
      const dir = ctx.dataDir;
      const existing = fs.readdirSync(dir).filter((f) => /^authlib-injector-.*\.jar$/.test(f)).sort();
      let info = null;
      for (const url of LATEST) {
        try {
          info = await net.getJSON(url, { noRewrite: true });
          if (info && info.download_url) break;
        } catch (err) {
          ctx.log.warn(`authlib-injector metadata from ${url} failed: ${err.message}`);
        }
      }
      if (!info || !info.download_url) {
        if (existing.length) return path.join(dir, existing[existing.length - 1]);
        throw fail('YGG_AGENT_DOWNLOAD');
      }
      const file = path.join(dir, `authlib-injector-${info.version}.jar`);
      if (!fs.existsSync(file)) {
        await net.downloadFile(info.download_url, file, { sha256: info.checksums && info.checksums.sha256 });
        if (info.checksums && info.checksums.sha256) {
          const sum = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
          if (sum !== info.checksums.sha256) {
            fs.rmSync(file, { force: true });
            throw fail('YGG_AGENT_DOWNLOAD', 'checksum mismatch');
          }
        }
        for (const old of existing) fs.rmSync(path.join(dir, old), { force: true });
      }
      return file;
    }

    ctx.hooks.on(
      'launch:before',
      async (launch) => {
        if (!launch.auth || launch.auth.type !== TYPE) return launch;
        const x = launch.auth.extra || {};
        if (!x.api) throw fail('YGG_RELOGIN');
        const jar = await ensureJar();
        launch.jvmArgs.unshift(`-javaagent:${jar}=${x.api}`, ...(x.metaB64 ? [`-Dauthlibinjector.yggdrasil.prefetched=${x.metaB64}`] : []));
        return launch;
      },
      { priority: 40 }
    );
  },
};
