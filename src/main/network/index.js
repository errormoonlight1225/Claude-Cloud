'use strict';
/**
 * OpenCraft network service (client side).
 *
 * Opt-in: nothing connects until the user enables the service AND accepts the
 * terms (config.network.acceptedTerms >= TERMS_VERSION).
 *
 * Multiplayer works like this:
 *   host   opens a world to LAN (port auto-detected from Minecraft's LAN
 *          broadcast), creates a room. A small tunnel server accepts
 *          authenticated TCP connections and forwards them to that port.
 *   guest  joins with the room code. The host sends its direct candidates
 *          (LAN IPv4, global IPv6, the public address the server observed).
 *          The guest probes them in parallel; if none answer it falls back to
 *          the relay server. A local proxy on 127.0.0.1 is announced on the
 *          Minecraft LAN multicast group, so the world simply shows up in the
 *          multiplayer list ("LAN world").
 */
const os = require('os');
const net = require('net');
const dgram = require('dgram');
const crypto = require('crypto');
const EventEmitter = require('events');
const WebSocket = require('ws');

const TERMS_VERSION = 1;
const LAN_GROUP = '224.0.2.60';
const LAN_PORT = 4445;
const HANDSHAKE = 'OCL1';

function createNetwork(core) {
  const log = core.logger.scope('network');
  const cfg = () => core.config.get('network') || {};
  const events = new EventEmitter();

  const state = {
    status: 'off', // off | connecting | online | error
    id: null,
    nick: null,
    addr: null,
    server: null,
    motd: '',
    online: 0,
    error: null,
    room: null, // room info from the server
    role: null, // host | guest
    lanWorlds: [], // detected local LAN worlds (host side)
    link: null, // guest: { mode: direct|relay|connecting, latency, localPort, candidate }
    chat: { lobby: [], room: [] },
    unread: 0,
  };

  let ws = null;
  let reconnectTimer = null;
  let backoff = 1000;
  let manualClose = false;
  let pingTimer = null;

  const emitState = () => core.send('net:state', publicState());
  const publicState = () => ({ ...state, chat: undefined, lanWorlds: state.lanWorlds.map((w) => ({ ...w })) });

  function serverUrl() {
    const u = String(cfg().server || '').trim();
    if (!u) throw new Error('NET_NO_SERVER');
    if (!/^wss?:\/\//.test(u)) throw new Error('NET_BAD_SERVER');
    return /\/ws\/?$/.test(u) ? u : u.replace(/\/?$/, '/ws');
  }
  const relayUrl = (sid, key) => serverUrl().replace(/\/ws\/?$/, `/relay/${sid}?k=${encodeURIComponent(key)}`);

  function defaultNick() {
    const n = cfg().nickname;
    if (n) return n;
    const acc = core.accounts.get(core.config.get('selectedAccount'));
    return (acc && acc.name) || os.userInfo().username || 'Player';
  }

  function send(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else throw new Error('NET_OFFLINE');
  }

  /* ---------------- control connection ---------------- */
  function connect() {
    if (!cfg().enabled) return Promise.reject(new Error('NET_DISABLED'));
    if ((cfg().acceptedTerms || 0) < TERMS_VERSION) return Promise.reject(new Error('NET_TERMS'));
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return Promise.resolve(publicState());
    manualClose = false;
    clearTimeout(reconnectTimer);
    let url;
    try {
      url = serverUrl();
    } catch (err) {
      state.status = 'error';
      state.error = err.message;
      emitState();
      return Promise.reject(err);
    }
    state.status = 'connecting';
    state.error = null;
    emitState();
    return new Promise((resolve, reject) => {
      const sock = new WebSocket(url, { handshakeTimeout: 10000, headers: { 'user-agent': `OpenCraftLauncher/${core.version}` } });
      ws = sock;
      let settled = false;
      sock.on('open', () => sock.send(JSON.stringify({ t: 'hello', v: 1, nick: defaultNick(), client: `ocl/${core.version}` })));
      sock.on('message', (raw) => {
        let m;
        try {
          m = JSON.parse(raw);
        } catch (_) {
          return;
        }
        if (m.t === 'welcome' && !settled) {
          settled = true;
          backoff = 1000;
          resolve(publicState());
        }
        onMessage(m);
      });
      sock.on('close', (code, reason) => {
        if (ws === sock) ws = null;
        clearInterval(pingTimer);
        const wasOnline = state.status === 'online';
        state.status = manualClose || !cfg().enabled ? 'off' : 'error';
        state.error = manualClose ? null : state.error || String(reason || '') || 'NET_DISCONNECTED';
        state.room = null;
        state.role = null;
        teardownRoom();
        emitState();
        if (!settled) {
          settled = true;
          reject(new Error(state.error || 'NET_DISCONNECTED'));
        }
        if (!manualClose && cfg().enabled && (cfg().acceptedTerms || 0) >= TERMS_VERSION) {
          reconnectTimer = setTimeout(() => connect().catch(() => {}), wasOnline ? 1000 : backoff);
          backoff = Math.min(backoff * 2, 60000);
        }
      });
      sock.on('error', (err) => {
        state.error = err.message;
        log.warn('socket error', err.message);
      });
    });
  }

  function disconnect() {
    manualClose = true;
    clearTimeout(reconnectTimer);
    teardownRoom();
    if (ws) ws.close();
    ws = null;
    state.status = 'off';
    state.room = null;
    state.role = null;
    emitState();
  }

  function onMessage(m) {
    switch (m.t) {
      case 'welcome':
        Object.assign(state, { status: 'online', id: m.id, nick: m.nick, addr: m.addr, server: m.server, motd: m.motd, online: m.online, error: null });
        state.chat.lobby = m.history || [];
        clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          try {
            send({ t: 'ping' });
          } catch (_) {
            /* closed */
          }
        }, 25000);
        emitState();
        core.send('net:chat-history', state.chat.lobby);
        break;
      case 'chat': {
        const list = m.room ? state.chat.room : state.chat.lobby;
        list.push(m);
        if (list.length > 200) list.shift();
        core.send('net:chat', m);
        break;
      }
      case 'room:created':
        state.room = m.room;
        state.role = 'host';
        state.chat.room = [];
        emitState();
        break;
      case 'room:joined':
        state.room = m.room;
        state.role = 'guest';
        state.chat.room = [];
        state.link = { mode: 'connecting' };
        emitState();
        events.emit('joined', m.room);
        break;
      case 'room:updated':
        state.room = m.room;
        emitState();
        break;
      case 'room:peer':
        state.room = m.room;
        emitState();
        core.toast({ key: 'net.peerJoined', vars: { nick: m.peer.nick } }, 'info');
        if (state.role === 'host') offerTo(m.peer.id);
        break;
      case 'room:peer-left':
        if (state.room && state.room.members) state.room.members = state.room.members.filter((p) => p.id !== m.peer.id);
        emitState();
        break;
      case 'room:closed':
      case 'room:left':
        if (m.t === 'room:closed' && state.role === 'guest') core.toast({ key: 'net.hostClosed' }, 'warn');
        teardownRoom();
        state.room = null;
        state.role = null;
        emitState();
        break;
      case 'room:list':
        events.emit('rooms', m.rooms);
        break;
      case 'signal':
        onSignal(m.from, m.data);
        break;
      case 'relay:incoming':
        if (state.role === 'host') acceptRelay(m.sid, m.key);
        break;
      case 'relay:ready':
        events.emit(`relay:${m.req}`, m);
        break;
      case 'error':
        if (m.ref === 'relay:request') events.emit(`relay:${m.req}`, m);
        events.emit('server-error', m);
        core.send('net:error', m);
        break;
      default:
    }
  }

  /* ---------------- LAN world detection (host) ---------------- */
  let lanSocket = null;
  function startLanWatch() {
    if (lanSocket) return;
    lanSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    lanSocket.on('message', (buf, rinfo) => {
      const s = buf.toString('utf8');
      const motd = (s.match(/\[MOTD\](.*?)\[\/MOTD\]/) || [])[1];
      const port = Number((s.match(/\[AD\](\d+)\[\/AD\]/) || [])[1]);
      if (!port || /\[OpenCraft\]/.test(motd || '')) return; // ignore our own guest announcements
      const local =
        Object.values(os.networkInterfaces())
          .flat()
          .some((i) => i && i.address === rinfo.address) || rinfo.address === '127.0.0.1';
      if (!local) return;
      const existing = state.lanWorlds.find((w) => w.port === port);
      if (existing) existing.seen = Date.now();
      else {
        state.lanWorlds.push({ port, motd: (motd || '').replace(/§./g, ''), seen: Date.now() });
        emitState();
      }
    });
    lanSocket.on('error', (err) => log.warn('LAN watch failed', err.message));
    lanSocket.bind(LAN_PORT, () => {
      try {
        lanSocket.addMembership(LAN_GROUP);
      } catch (err) {
        log.warn('addMembership failed', err.message);
      }
    });
    // Expire worlds that stopped broadcasting.
    lanSocket.expire = setInterval(() => {
      const before = state.lanWorlds.length;
      state.lanWorlds = state.lanWorlds.filter((w) => Date.now() - w.seen < 6000);
      if (state.lanWorlds.length !== before) emitState();
    }, 3000);
  }
  function stopLanWatch() {
    if (!lanSocket) return;
    clearInterval(lanSocket.expire);
    try {
      lanSocket.close();
    } catch (_) {
      /* ignore */
    }
    lanSocket = null;
    state.lanWorlds = [];
  }

  /* ---------------- host ---------------- */
  let host = null; // { port, secret, tunnel, tunnelPort, sockets }

  function candidates(port) {
    const list = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.internal) continue;
        if (/^(docker|veth|br-|vmnet|utun|awdl|llw)/.test(name)) continue;
        if (a.family === 'IPv4' || a.family === 4) list.push({ host: a.address, port, type: 'lan' });
        else if ((a.family === 'IPv6' || a.family === 6) && !/^fe80|^fd|^fc/i.test(a.address)) list.push({ host: a.address, port, type: 'ipv6' });
      }
    }
    if (state.addr && !list.some((c) => c.host === state.addr)) list.push({ host: state.addr, port, type: 'public' });
    return list;
  }

  function startTunnel() {
    const onConnection = (sock) => {
      sock.setNoDelay(true);
      let buf = Buffer.alloc(0);
      const timer = setTimeout(() => sock.destroy(), 5000);
      const onData = (d) => {
        buf = Buffer.concat([buf, d]);
        const nl = buf.indexOf(10);
        if (nl < 0) {
          if (buf.length > 256) sock.destroy();
          return;
        }
        clearTimeout(timer);
        sock.off('data', onData);
        const [magic, secret] = buf.slice(0, nl).toString().trim().split(' ');
        const rest = buf.slice(nl + 1);
        const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
        if ((magic !== HANDSHAKE && magic !== `${HANDSHAKE}P`) || !host || !crypto.timingSafeEqual(digest(secret), digest(host.secret))) {
          sock.destroy();
          return;
        }
        if (magic === `${HANDSHAKE}P`) {
          // reachability probe: answer and close
          sock.end('OK\n');
          return;
        }
        const mc = net.connect(host.port, '127.0.0.1', () => {
          sock.write('OK\n');
          if (rest.length) mc.write(rest);
          sock.pipe(mc);
          mc.pipe(sock);
        });
        mc.setNoDelay(true);
        const kill = () => (sock.destroy(), mc.destroy());
        mc.on('error', kill);
        sock.on('error', kill);
        sock.on('close', () => mc.destroy());
        mc.on('close', () => sock.destroy());
      };
      sock.on('data', onData);
      sock.on('error', () => {});
    };
    const listen = (opts) =>
      new Promise((resolve, reject) => {
        const srv = net.createServer(onConnection);
        srv.once('error', reject);
        srv.listen(opts, () => resolve(srv));
      });
    // Dual-stack where available so IPv6 candidates work too; IPv4 otherwise.
    return listen({ port: 0, host: '::', ipv6Only: false }).catch(() => listen({ port: 0, host: '0.0.0.0' }));
  }

  async function hostRoom({ name, port, mc, isPublic = true, password, motd }) {
    port = Number(port);
    if (!port) throw new Error('NET_NO_PORT');
    teardownRoom();
    const tunnel = await startTunnel();
    host = { port, secret: crypto.randomBytes(24).toString('hex'), tunnel, tunnelPort: tunnel.address().port, sockets: new Set() };
    send({ t: 'room:create', name, mc, public: isPublic, password, motd });
    log.info(`hosting world on :${port}, tunnel :${host.tunnelPort}`);
  }

  function offerTo(peerId) {
    if (!host) return;
    send({ t: 'signal', to: peerId, data: { kind: 'offer', secret: host.secret, candidates: candidates(host.tunnelPort) } });
  }

  function acceptRelay(sid, key) {
    if (!host) return;
    const rws = new WebSocket(relayUrl(sid, key));
    let mc = null;
    const pending = [];
    const onMsg = (data, isBinary) => {
      if (isBinary) return pending.push(data); // data that raced the "paired" notice
      if (String(data).includes('"paired"') && !mc) {
        rws.off('message', onMsg);
        mc = net.connect(host.port, '127.0.0.1');
        mc.setNoDelay(true);
        mc.on('error', () => rws.close());
        pipeTcpWs(mc, rws);
        for (const p of pending) mc.write(p);
      }
    };
    rws.on('message', onMsg);
    rws.on('error', (err) => log.warn('relay (host) error', err.message));
  }

  /* ---------------- guest ---------------- */
  let guest = null; // { hostId, secret, candidates, direct, proxy, announcer }

  function onSignal(from, data) {
    if (!data || state.role !== 'guest') return;
    if (data.kind === 'offer') startGuest(from.id, data).catch((err) => log.warn('guest setup failed', err.message));
  }

  function probe(c, secret, timeout = 2500) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const sock = net.connect({ host: c.host, port: c.port });
      const timer = setTimeout(() => (sock.destroy(), reject(new Error('timeout'))), timeout);
      sock.on('connect', () => sock.write(`${HANDSHAKE}P ${secret}\n`));
      let buf = '';
      sock.on('data', (d) => {
        buf += d;
        if (buf.startsWith('OK')) {
          clearTimeout(timer);
          sock.destroy();
          resolve({ ...c, latency: Date.now() - t0 });
        }
      });
      sock.on('error', (err) => (clearTimeout(timer), reject(err)));
      sock.on('close', () => (clearTimeout(timer), reject(new Error('closed'))));
    });
  }

  function firstOf(promises) {
    return new Promise((resolve) => {
      let left = promises.length;
      if (!left) resolve(null);
      for (const p of promises)
        p.then(resolve, () => {
          if (--left === 0) resolve(null);
        });
    });
  }

  async function startGuest(hostId, offer) {
    teardownGuest();
    guest = { hostId, secret: offer.secret, direct: null, reqSeq: 0 };
    state.link = { mode: 'connecting' };
    emitState();
    guest.direct = cfg().forceRelay ? null : await firstOf((offer.candidates || []).map((c) => probe(c, offer.secret)));
    if (!guest) return;
    // Local proxy Minecraft connects to.
    guest.proxy = net.createServer((client) => {
      client.setNoDelay(true);
      client.pause();
      openUpstream(client).catch((err) => {
        log.warn('upstream failed', err.message);
        client.destroy();
      });
    });
    await new Promise((resolve) => guest.proxy.listen(0, '127.0.0.1', resolve));
    const localPort = guest.proxy.address().port;
    state.link = guest.direct ? { mode: 'direct', latency: guest.direct.latency, type: guest.direct.type, localPort } : { mode: 'relay', localPort };
    emitState();
    startAnnouncer(localPort, state.room ? state.room.name : 'OpenCraft');
    log.info(`joined room via ${state.link.mode}, local proxy 127.0.0.1:${localPort}`);
  }

  function directUpstream(client) {
    return new Promise((resolve, reject) => {
      const c = guest.direct;
      const up = net.connect({ host: c.host, port: c.port });
      up.setNoDelay(true);
      const timer = setTimeout(() => (up.destroy(), reject(new Error('timeout'))), 4000);
      up.on('connect', () => up.write(`${HANDSHAKE} ${guest.secret}\n`));
      let buf = Buffer.alloc(0);
      const onData = (d) => {
        buf = Buffer.concat([buf, d]);
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        clearTimeout(timer);
        up.off('data', onData);
        if (buf.slice(0, nl).toString() !== 'OK') return reject(new Error('rejected'));
        const rest = buf.slice(nl + 1);
        if (rest.length) client.write(rest);
        client.pipe(up);
        up.pipe(client);
        client.resume();
        const kill = () => (client.destroy(), up.destroy());
        up.on('error', kill);
        client.on('error', kill);
        up.on('close', () => client.destroy());
        client.on('close', () => up.destroy());
        resolve();
      };
      up.on('data', onData);
      up.on('error', (err) => (clearTimeout(timer), reject(err)));
    });
  }

  function relayUpstream(client) {
    return new Promise((resolve, reject) => {
      const req = ++guest.reqSeq;
      const timer = setTimeout(() => reject(new Error('relay timeout')), 10000);
      events.once(`relay:${req}`, (m) => {
        if (m.t === 'error') {
          clearTimeout(timer);
          return reject(new Error(m.code));
        }
        const rws = new WebSocket(relayUrl(m.sid, m.key));
        const pending = [];
        const onMsg = (data, isBinary) => {
          if (isBinary) return pending.push(data);
          if (String(data).includes('"paired"')) {
            clearTimeout(timer);
            rws.off('message', onMsg);
            for (const p of pending) client.write(p);
            pipeTcpWs(client, rws);
            client.resume();
            resolve();
          }
        };
        rws.on('message', onMsg);
        rws.on('error', (err) => (clearTimeout(timer), reject(err)));
      });
      send({ t: 'relay:request', to: guest.hostId, req });
    });
  }

  async function openUpstream(client) {
    if (!guest) throw new Error('not in a room');
    if (guest.direct) {
      try {
        await directUpstream(client);
        return;
      } catch (err) {
        log.warn('direct connection failed, falling back to relay', err.message);
        guest.direct = null;
        state.link = { ...state.link, mode: 'relay', latency: undefined };
        emitState();
      }
    }
    await relayUpstream(client);
  }

  /** Make the remote world appear as a LAN world in Minecraft's server list. */
  function startAnnouncer(port, name) {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => {});
    const payload = () => Buffer.from(`[MOTD]§b[OpenCraft]§r ${String(name).replace(/[[\]]/g, '')}[/MOTD][AD]${port}[/AD]`);
    sock.bind(() => {
      try {
        sock.setMulticastTTL(1);
        sock.setMulticastLoopback(true);
      } catch (_) {
        /* ignore */
      }
      const tick = () => sock.send(payload(), LAN_PORT, LAN_GROUP, () => {});
      tick();
      sock.timer = setInterval(tick, 1500);
    });
    guest.announcer = sock;
  }

  function teardownGuest() {
    if (!guest) return;
    if (guest.proxy) guest.proxy.close();
    if (guest.announcer) {
      clearInterval(guest.announcer.timer);
      try {
        guest.announcer.close();
      } catch (_) {
        /* ignore */
      }
    }
    guest = null;
    state.link = null;
  }

  function teardownRoom() {
    teardownGuest();
    if (host) {
      try {
        host.tunnel.close();
      } catch (_) {
        /* ignore */
      }
      host = null;
    }
  }

  /** Pipe a TCP socket and a relay WebSocket with backpressure. */
  function pipeTcpWs(sock, rws) {
    sock.on('data', (d) => {
      if (rws.readyState !== WebSocket.OPEN) return;
      rws.send(d, { binary: true });
      if (rws.bufferedAmount > 2 * 1024 * 1024) {
        sock.pause();
        const resume = () => (rws.bufferedAmount < 512 * 1024 ? sock.resume() : setTimeout(resume, 15));
        setTimeout(resume, 15);
      }
    });
    rws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      if (!sock.write(data) && rws._socket) {
        rws._socket.pause();
        sock.once('drain', () => rws._socket && rws._socket.resume());
      }
    });
    const kill = () => {
      sock.destroy();
      if (rws.readyState <= 1) rws.close();
    };
    sock.on('close', kill);
    sock.on('error', kill);
    rws.on('close', kill);
    rws.on('error', kill);
  }

  /* ---------------- public API ---------------- */
  function listRooms() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('NET_TIMEOUT')), 8000);
      events.once('rooms', (rooms) => (clearTimeout(timer), resolve(rooms)));
      send({ t: 'room:list' });
    });
  }

  function joinRoom(code, password) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => cleanup(reject, new Error('NET_TIMEOUT')), 8000);
      const onJoined = (room) => cleanup(resolve, room);
      const onErr = (m) => m.ref === 'room:join' && cleanup(reject, Object.assign(new Error(m.code), { code: m.code }));
      function cleanup(fn, v) {
        clearTimeout(timer);
        events.off('joined', onJoined);
        events.off('server-error', onErr);
        fn(v);
      }
      events.on('joined', onJoined);
      events.on('server-error', onErr);
      send({ t: 'room:join', code, password });
    });
  }

  function leaveRoom() {
    teardownRoom();
    try {
      send({ t: 'room:leave' });
    } catch (_) {
      /* offline */
    }
    state.room = null;
    state.role = null;
    emitState();
  }

  // React to the user toggling the service / changing the server.
  let lastKey = '';
  core.config.on('change', () => {
    const c = cfg();
    const key = `${c.enabled}|${c.acceptedTerms}|${c.server}|${c.nickname}`;
    if (key === lastKey) return;
    lastKey = key;
    if (!c.enabled || (c.acceptedTerms || 0) < TERMS_VERSION) {
      if (ws || state.status !== 'off') disconnect();
    } else {
      if (ws) {
        manualClose = true;
        ws.close();
      }
      setTimeout(() => connect().catch(() => {}), 50);
    }
  });

  return {
    TERMS_VERSION,
    state: publicState,
    chatHistory: () => state.chat,
    connect,
    disconnect,
    sendChat: (text, room) => send({ t: 'chat', text, room: room ? state.room && state.room.code : undefined }),
    listRooms,
    hostRoom,
    updateRoom: (patch) => send({ t: 'room:update', ...patch }),
    joinRoom,
    leaveRoom,
    startLanWatch,
    stopLanWatch,
    candidates,
    events,
  };
}

module.exports = { createNetwork, TERMS_VERSION };
