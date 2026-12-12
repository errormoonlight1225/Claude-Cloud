// OpenCraft network: rooms (P2P + relay multiplayer) and chat.
import { h, html, esc, timeAgo } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { modal, toast, toggle, errorMessage, emptyState, promptDialog, confirmDialog } from '../ui.js';

/** Tiny markdown → HTML (headings, lists, bold, paragraphs) for the terms text. */
function md(src) {
  const out = [];
  let list = false;
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  for (const line of src.split(/\r?\n/)) {
    const m = line.match(/^(#{1,3})\s+(.*)/);
    const li = line.match(/^\s*[-*]\s+(.*)/);
    if (!li && list) {
      out.push('</ul>');
      list = false;
    }
    if (m) out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`);
    else if (li) {
      if (!list) out.push('<ul>');
      list = true;
      out.push(`<li>${inline(li[1])}</li>`);
    } else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}

export async function openTermsDialog() {
  const terms = await invoke('net:terms');
  return new Promise((resolve) => {
    const agree = h('input', { type: 'checkbox' });
    const ok = h('button', { class: 'btn primary', disabled: true }, t('net.agreeEnable'));
    agree.addEventListener('change', () => (ok.disabled = !agree.checked));
    const { close } = modal({
      title: t('net.termsTitle', { v: terms.version }),
      wide: true,
      body: h('div', {},
        h('div', { class: 'terms-box', html: md(terms.text) }),
        h('label', { class: 'row', style: { marginTop: '12px', gap: '8px', cursor: 'pointer' } }, agree, h('span', {}, t('net.agreeCheck')))
      ),
      footer: (close) => [h('button', { class: 'btn ghost', onclick: () => close() }, t('net.decline')), ok],
      onClose: () => resolve(false),
    });
    ok.addEventListener('click', async () => {
      try {
        await invoke('net:setEnabled', true, true);
        resolve(true);
        close();
      } catch (err) {
        toast(errorMessage(err), 'error');
      }
    });
  });
}

export function renderNetwork(el) {
  store.networkPageOpen = true;
  if (store.network) {
    store.network.unread = 0;
    store.emit('network', store.network);
  }
  const offs = [];
  let chatTab = 'lobby';
  let rooms = [];

  const root = h('div', { class: 'net-page' });
  el.append(root);

  const st = () => store.network || {};
  const cfg = () => store.config.network || {};

  function draw() {
    root.innerHTML = '';
    if (!cfg().enabled || (cfg().acceptedTerms || 0) < (st().termsVersion || 1)) return drawIntro();
    root.append(statusBar(), h('div', { class: 'net-grid' }, h('div', { class: 'stack' }, roomPanel()), chatPanel()));
    if (st().status === 'online' && !st().room) refreshRooms();
  }

  /* ---------- intro (service off) ---------- */
  function drawIntro() {
    const server = h('input', { class: 'input', placeholder: 'wss://your-server.example/ws', value: cfg().server || '' });
    root.append(
      h('div', { class: 'card net-intro' },
        h('div', { class: 'net-intro-art', html: icon('network') }),
        h('h2', {}, t('net.introTitle')),
        h('p', { class: 'faint' }, t('net.introDesc')),
        h('div', { class: 'net-features' },
          ...[['zap', 'net.featP2P'], ['server', 'net.featRelay'], ['chat', 'net.featChat'], ['shield', 'net.featPrivacy']].map(([ic, k]) =>
            h('div', { class: 'net-feature' }, html(icon(ic)), h('div', {}, h('b', {}, t(`${k}`)), h('div', { class: 'small faint' }, t(`${k}Desc`))))
          )
        ),
        h('div', { class: 'row', style: { marginTop: '18px', maxWidth: '560px', marginInline: 'auto' } },
          h('div', { class: 'grow' }, server),
          h('button', {
            class: 'btn primary',
            onclick: async () => {
              const url = server.value.trim();
              if (!/^wss?:\/\//.test(url)) return toast(t('net.needServer'), 'warn');
              await invoke('config:patch', { network: { server: url } });
              if ((cfg().acceptedTerms || 0) >= (st().termsVersion || 1)) await invoke('net:setEnabled', true, false);
              else if (!(await openTermsDialog())) return;
              draw();
            },
          }, html(icon('power')), t('net.enable'))
        ),
        h('div', { class: 'small faint', style: { marginTop: '10px' } }, t('net.offNote'))
      )
    );
  }

  /* ---------- status ---------- */
  function statusBar() {
    const s = st();
    const dot = { online: 'ok', connecting: 'warn', error: 'err' }[s.status] || 'off';
    return h('div', { class: 'card net-status' },
      h('span', { class: `status-dot ${dot}` }),
      h('div', { class: 'grow' },
        h('b', {}, s.status === 'online' ? s.server || 'OpenCraft' : t(`net.status.${s.status || 'off'}`)),
        h('div', { class: 'small faint' },
          s.status === 'online'
            ? t('net.onlineAs', { nick: s.nick, n: s.online || 1, addr: s.addr || '?' })
            : s.error
              ? errorMessage({ message: s.error })
              : cfg().server
        )
      ),
      s.status !== 'online' ? h('button', { class: 'btn', onclick: () => invoke('net:connect').catch((err) => toast(errorMessage(err), 'error')) }, html(icon('refresh')), t('net.reconnect')) : null,
      h('label', { class: 'row small', style: { gap: '8px' } }, t('net.service'), toggle(true, (v) => !v && invoke('net:setEnabled', false).then(draw)))
    );
  }

  /* ---------- rooms ---------- */
  function roomPanel() {
    const s = st();
    if (s.status !== 'online') return h('div', { class: 'card' }, emptyState('wifiOff', t('net.notOnline'), t('net.notOnlineDesc')));
    if (s.room) return s.role === 'host' ? hostPanel(s) : guestPanel(s);

    const list = h('div', { class: 'net-rooms' });
    const code = h('input', { class: 'input', placeholder: t('net.codePh'), maxlength: 6, style: { textTransform: 'uppercase', letterSpacing: '2px' } });
    const drawList = () => {
      list.innerHTML = '';
      if (!rooms.length) return list.append(h('div', { class: 'small faint', style: { padding: '18px', textAlign: 'center' } }, t('net.noRooms')));
      for (const r of rooms) {
        list.append(
          h('div', { class: 'net-room', onclick: () => join(r.code, r.locked) },
            h('div', { class: 'net-room-icon', html: icon(r.locked ? 'key' : 'globe') }),
            h('div', { class: 'grow' },
              h('div', { class: 'ellipsis', style: { fontWeight: 700 } }, r.name),
              h('div', { class: 'small faint' }, `${r.host ? r.host.nick : '?'} · ${t('net.players', { n: r.players })}${r.motd ? ' · ' + r.motd : ''}`)
            ),
            r.mc ? html(`<span class="badge">${esc(r.mc)}</span>`) : null
          )
        );
      }
    };
    drawList();
    offs.push(() => (drawList.dead = true));
    roomPanel.drawList = drawList;
    return [
      h('div', { class: 'card' },
        h('div', { class: 'section-title' }, html(icon('play')), t('net.hostTitle')),
        h('p', { class: 'small faint' }, t('net.hostDesc')),
        h('button', { class: 'btn primary', onclick: openHostDialog }, html(icon('plus')), t('net.createRoom'))
      ),
      h('div', { class: 'card' },
        h('div', { class: 'section-title' }, html(icon('users')), t('net.joinTitle')),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, code), h('button', { class: 'btn primary', onclick: () => code.value.trim() && join(code.value.trim().toUpperCase()) }, t('net.join'))),
        h('div', { class: 'row', style: { margin: '14px 0 6px' } }, h('b', { class: 'grow small' }, t('net.publicRooms')), h('button', { class: 'btn sm', onclick: refreshRooms }, html(icon('refresh')))),
        list
      ),
    ];
  }

  async function refreshRooms() {
    try {
      rooms = await invoke('net:rooms');
      if (roomPanel.drawList && !roomPanel.drawList.dead) roomPanel.drawList();
    } catch (_) {
      /* offline */
    }
  }

  async function join(code, locked) {
    let password;
    if (locked) {
      password = await promptDialog({ title: t('net.password'), label: t('net.passwordFor', { code }), placeholder: '••••' });
      if (password == null) return;
    }
    try {
      await invoke('net:join', code, password);
      chatTab = 'room';
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  function openHostDialog() {
    invoke('net:lanWatch', true);
    const inst = store.selectedInstance();
    const name = h('input', { class: 'input', value: t('net.defaultRoomName', { nick: st().nick || '' }) });
    const port = h('input', { class: 'input', type: 'number', placeholder: '25565', style: { width: '120px' } });
    const pwd = h('input', { class: 'input', type: 'password', placeholder: t('net.passwordOptional') });
    let isPublic = true;
    const detected = h('div', { class: 'net-detected' });
    const drawDetected = () => {
      const worlds = st().lanWorlds || [];
      detected.innerHTML = '';
      if (!worlds.length) detected.append(h('div', { class: 'small faint row', style: { gap: '8px' } }, h('span', { class: 'spinner sm' }), t('net.waitingLan')));
      for (const w of worlds) {
        if (!port.value) port.value = w.port;
        detected.append(h('button', { class: `chip ${String(w.port) === port.value ? 'active' : ''}`, onclick: () => ((port.value = w.port), drawDetected()) }, html(icon('globe')), `${w.motd || 'LAN'} · ${w.port}`));
      }
    };
    drawDetected();
    const off = store.on('network', drawDetected);
    const { close } = modal({
      title: t('net.createRoom'),
      body: h('div', { class: 'form' },
        h('label', {}, t('net.roomName')), name,
        h('label', {}, t('net.lanPort')),
        h('div', { class: 'small faint', style: { marginBottom: '6px' } }, t('net.lanHint')),
        detected,
        h('div', { class: 'row', style: { marginTop: '6px' } }, port),
        h('label', {}, t('net.password')), pwd,
        h('div', { class: 'row', style: { marginTop: '12px', justifyContent: 'space-between' } }, h('span', {}, t('net.publicRoom')), toggle(true, (v) => (isPublic = v)))
      ),
      footer: (close) => [
        h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel')),
        h('button', {
          class: 'btn primary',
          onclick: async () => {
            if (!Number(port.value)) return toast(t('net.needPort'), 'warn');
            try {
              await invoke('net:host', { name: name.value, port: Number(port.value), mc: inst ? inst.mcVersion : '', isPublic, password: pwd.value || undefined });
              chatTab = 'room';
              close();
            } catch (err) {
              toast(errorMessage(err), 'error');
            }
          },
        }, t('net.create')),
      ],
      onClose: () => {
        off();
        invoke('net:lanWatch', false);
      },
    });
  }

  function members(s) {
    return h('div', { class: 'net-members' },
      ...((s.room.members || []).map((m) =>
        h('div', { class: 'net-member' }, h('span', { class: 'avatar-letter' }, (m.nick || '?')[0].toUpperCase()), h('span', { class: 'ellipsis' }, m.nick), s.room.host && s.room.host.id === m.id ? html(`<span class="badge accent">${esc(t('net.host'))}</span>`) : null)
      ))
    );
  }

  function codeBox(code) {
    return h('div', { class: 'net-code', title: t('net.copy'), onclick: () => (navigator.clipboard.writeText(code), toast(t('net.copied'), 'success')) }, code, html(icon('copy')));
  }

  function hostPanel(s) {
    return h('div', { class: 'card net-room-panel' },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'small faint' }, t('net.hosting')), h('div', { style: { fontSize: '18px', fontWeight: 800 } }, s.room.name)), codeBox(s.room.code)),
      h('p', { class: 'small faint' }, t('net.shareCode')),
      members(s),
      h('div', { class: 'row', style: { marginTop: '12px' } },
        h('div', { class: 'grow small faint' }, s.room.public ? t('net.publicRoom') : t('net.privateRoom')),
        h('button', { class: 'btn danger', onclick: async () => (await confirmDialog({ title: t('net.closeRoom'), message: t('net.closeRoomMsg'), danger: true })) && invoke('net:leave') }, t('net.closeRoom'))
      )
    );
  }

  function guestPanel(s) {
    const link = s.link || { mode: 'connecting' };
    const inst = store.selectedInstance();
    const addr = link.localPort ? `127.0.0.1:${link.localPort}` : '';
    const modeText = link.mode === 'direct' ? t('net.modeDirect', { ms: link.latency != null ? link.latency : '?' }) : link.mode === 'relay' ? t('net.modeRelay') : t('net.modeConnecting');
    return h('div', { class: 'card net-room-panel' },
      h('div', { class: 'row' },
        h('div', { class: 'grow' }, h('div', { class: 'small faint' }, t('net.joined', { host: s.room.host ? s.room.host.nick : '?' })), h('div', { style: { fontSize: '18px', fontWeight: 800 } }, s.room.name)),
        s.room.mc ? html(`<span class="badge">${esc(s.room.mc)}</span>`) : null
      ),
      h('div', { class: `net-link ${link.mode}` }, html(icon(link.mode === 'direct' ? 'zap' : link.mode === 'relay' ? 'server' : 'refresh')), h('div', { class: 'grow' }, h('b', {}, modeText), addr ? h('div', { class: 'small faint' }, t('net.lanVisible')) : null), addr ? codeBox(addr) : null),
      members(s),
      h('div', { class: 'row', style: { marginTop: '12px' } },
        h('button', {
          class: 'btn primary',
          disabled: !addr || !inst,
          onclick: async () => {
            if (inst && s.room.mc && inst.mcVersion !== s.room.mc && !(await confirmDialog({ title: t('net.versionMismatch'), message: t('net.versionMismatchMsg', { a: inst.mcVersion, b: s.room.mc }) }))) return;
            invoke('game:launch', inst.id, { server: addr }).catch((err) => toast(errorMessage(err), 'error'));
          },
        }, html(icon('play')), inst ? t('net.launchJoin', { name: inst.name }) : t('instances.new')),
        h('div', { class: 'grow' }),
        h('button', { class: 'btn', onclick: () => invoke('net:leave') }, t('net.leave'))
      )
    );
  }

  /* ---------- chat ---------- */
  let chatList;
  function chatPanel() {
    const s = st();
    const input = h('input', { class: 'input grow', placeholder: t('net.chatPh'), maxlength: 500, disabled: s.status !== 'online' || (chatTab === 'room' && !s.room) });
    const sendMsg = () => {
      const v = input.value.trim();
      if (!v) return;
      invoke('net:chat', v, chatTab === 'room').catch((err) => toast(errorMessage(err), 'error'));
      input.value = '';
    };
    input.addEventListener('keydown', (e) => e.key === 'Enter' && sendMsg());
    chatList = h('div', { class: 'chat-list' });
    const tabs = h('div', { class: 'tabs sm' },
      h('button', { class: chatTab === 'lobby' ? 'active' : '', onclick: () => ((chatTab = 'lobby'), draw()) }, t('net.lobby')),
      h('button', { class: chatTab === 'room' ? 'active' : '', disabled: !s.room, onclick: () => ((chatTab = 'room'), draw()) }, t('net.roomChat'))
    );
    invoke('net:chatHistory').then((hist) => {
      for (const m of hist[chatTab] || []) addMsg(m);
      if (!(hist[chatTab] || []).length) chatList.append(h('div', { class: 'small faint chat-empty' }, t('net.chatEmpty')));
    });
    return h('div', { class: 'card chat-card' }, h('div', { class: 'row' }, h('div', { class: 'section-title grow', style: { margin: 0 } }, html(icon('chat')), t('net.chat')), tabs), chatList, h('div', { class: 'row' }, input, h('button', { class: 'btn primary icon-only', html: icon('send'), onclick: sendMsg })));
  }

  function addMsg(m) {
    if (!chatList) return;
    const empty = chatList.querySelector('.chat-empty');
    if (empty) empty.remove();
    const mine = m.from && st().id === m.from.id;
    const atBottom = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 40;
    chatList.append(
      h('div', { class: `chat-msg ${mine ? 'mine' : ''}` },
        h('div', { class: 'chat-meta' }, h('b', {}, m.from ? m.from.nick : '?'), h('span', { class: 'faint' }, new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))),
        h('div', { class: 'chat-text' }, m.text)
      )
    );
    if (atBottom || mine) chatList.scrollTop = chatList.scrollHeight;
  }

  offs.push(
    store.on('net:chat', (m) => {
      if ((chatTab === 'room') === !!m.room) addMsg(m);
      else toast(`${m.from.nick}: ${m.text}`, 'info', 2500);
    })
  );
  // Redraw on meaningful state changes only (keeps the chat input focused otherwise).
  let lastKey = '';
  const keyOf = () => {
    const s = st();
    return JSON.stringify([s.status, s.error, s.room && s.room.code, s.room && (s.room.members || []).length, s.role, s.link, s.online, cfg().enabled, cfg().acceptedTerms]);
  };
  offs.push(
    store.on('network', () => {
      if (store.network) store.network.unread = 0;
      const k = keyOf();
      if (k !== lastKey) {
        lastKey = k;
        draw();
      }
    })
  );
  offs.push(store.on('config', () => {
    const k = keyOf();
    if (k !== lastKey) {
      lastKey = k;
      draw();
    }
  }));
  lastKey = keyOf();
  draw();
  return () => {
    store.networkPageOpen = false;
    offs.forEach((f) => f());
  };
}
