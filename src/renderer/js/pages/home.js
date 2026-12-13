// Launch page. Each layout has its own home, modelled on the launcher it
// takes its layout from:
//   pcl     launch column on the left, content on the right
//   hmcl    artwork with a launch button in the bottom-right corner
//   prism   instance icon grid, action panel on the right, status bar
//   bakaxl  Metro start screen: tiles for every page, live launch / tip tiles
import { h, html, esc, timeAgo, formatDuration } from '../dom.js';
import { icon } from '../icons.js';
import { blockSvg } from '../blocks.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { navigate, listPages } from '../router.js';
import { progressBar, setProgress, menu, emptyState, confirmDialog, promptDialog, toast, errorMessage } from '../ui.js';
import { launchInstance, loaderName } from '../actions.js';
import { openCreateInstance, openEditInstance } from './instances.js';
import { homeWidgets } from '../plugin-host.js';
import { currentLayout } from '../theme.js';
import { avatar } from '../skin.js';
import { tipCard, dontClickButton, randomTip } from '../fun.js';
import { openExportDialog, duplicateInstance } from '../instance-tools.js';

const select = (id) => invoke('config:set', 'selectedInstance', id);
const versionText = (i) => `${i.mcVersion}${loaderName(i.loader) ? ' · ' + loaderName(i.loader) : ''}`;

function pickInstance(anchor, extra = []) {
  const cur = (store.selectedInstance() || {}).id;
  menu(
    anchor,
    store.instances
      .map((i) => ({ label: `${i.name}  ·  ${i.mcVersion}`, icon: i.id === cur ? 'check' : 'cube', onClick: () => select(i.id) }))
      .concat(['-', ...extra, { label: t('home.newInstance'), icon: 'plus', onClick: () => openCreateInstance() }, { label: t('nav.instances'), icon: 'layers', onClick: () => navigate('instances') }])
  );
}

/** Progress bar + stage text bound to the running task of an instance. */
function taskProgress(inst, onDone) {
  const task = inst && store.taskFor(inst.id);
  if (!task) return null;
  const bar = progressBar(task.progress);
  const stage = h('div', { class: 'stage home-stage ellipsis' }, `${t(`stage.${task.stage}`)}${task.detail ? ' · ' + task.detail : ''}`);
  const off = store.on('task', (tk) => {
    if (tk.id !== task.id) return;
    setProgress(bar, tk.progress);
    stage.textContent = tk.status === 'error' ? tk.error : `${t(`stage.${tk.stage}`)}${tk.detail ? ' · ' + tk.detail : ''}`;
    if (tk.status !== 'running') {
      off();
      setTimeout(onDone, 600);
    }
  });
  return { bar, stage, off };
}

function launchLabel(inst) {
  if (!inst) return t('home.createFirst');
  if (store.running.has(inst.id)) return t('home.stop');
  if (store.taskFor(inst.id)) return t('home.preparing');
  return t('home.play');
}

function launchOrCreate(inst) {
  if (!inst) return openCreateInstance();
  launchInstance(inst.id);
}

function accountLine(acc) {
  return acc ? (acc.type === 'offline' ? t('accounts.offline') : acc.providerName || t('accounts.microsoft')) : t('common.clickToAdd');
}

function bindRefresh(draw) {
  const offs = ['instances', 'config', 'running', 'accounts'].map((e) => store.on(e, draw));
  offs.push(
    store.on('tasks', () => {
      const inst = store.selectedInstance();
      if (inst && store.taskFor(inst.id) && !document.querySelector('.page-home .progress')) draw();
    })
  );
  return () => offs.forEach((f) => f());
}

export function renderHome(el) {
  const layout = currentLayout();
  if (layout === 'hmcl') return hmclHome(el);
  if (layout === 'prism') return prismHome(el);
  if (layout === 'bakaxl') return bakaHome(el);
  return pclHome(el);
}

/* ------------------------------------------------------------------ */
/* PCL CE                                                               */
/* ------------------------------------------------------------------ */
function pclHome(el) {
  const side = h('aside', { class: 'pcl-side' });
  const main = h('section', { class: 'pcl-main' });
  el.append(h('div', { class: 'pcl-home' }, side, main));
  let prog = null;

  function drawSide() {
    if (prog) prog.off();
    side.innerHTML = '';
    const acc = store.currentAccount();
    const inst = store.selectedInstance();
    const img = h('img', { class: 'avatar-lg', title: t('nav.accounts'), onclick: () => navigate('accounts') });
    img.src = avatar(acc, img);
    // 正版 / 离线 (/ 外置) switch, then the accounts of that kind
    const kindOf = (a) => (!a ? null : a.type === 'offline' ? 'offline' : a.type === 'microsoft' ? 'ms' : 'ext');
    const cur = kindOf(acc);
    const kinds = [
      ['ms', 'shield', t('pcl.online')],
      ['offline', 'link', t('pcl.offline')],
    ];
    if (store.accounts.some((a) => kindOf(a) === 'ext')) kinds.push(['ext', 'globe', t('pcl.external')]);
    const useKind = (k) => {
      const first = store.accounts.find((a) => kindOf(a) === k);
      if (first) invoke('accounts:select', first.id).catch((err) => toast(errorMessage(err), 'error'));
      else navigate('accounts');
    };
    const pills = h('div', { class: 'pcl-pills' });
    for (const [k, ic, label] of kinds) pills.append(h('button', { class: `pcl-pill ${cur === k ? 'active' : ''}`, onclick: () => useKind(k) }, html(icon(ic)), label));
    const same = store.accounts.filter((a) => kindOf(a) === cur);
    let picker;
    if (same.length > 1) {
      picker = h('select', { class: 'select pcl-acc', onchange: (e) => invoke('accounts:select', e.target.value) });
      for (const a of same) picker.append(h('option', { value: a.id, selected: a.id === store.selectedAccount }, a.name));
    } else picker = h('div', { class: 'who' }, acc ? acc.name : t('common.noAccount'));
    side.append(
      pills,
      h('div', { class: 'spacer' }),
      img,
      picker,
      h('div', { class: 'who-sub', onclick: () => navigate('accounts') }, acc ? accountLine(acc) : t('common.clickToAdd')),
      h('div', { class: 'spacer' })
    );
    const running = inst && store.running.has(inst.id);
    side.append(
      h(
        'button',
        { class: `pcl-launch-btn ${running ? 'running' : ''}`, disabled: !!(inst && store.taskFor(inst.id)), onclick: () => launchOrCreate(inst) },
        h('span', {}, launchLabel(inst)),
        inst ? h('small', {}, inst.name) : null
      ),
      h(
        'div',
        { class: 'pcl-side-row' },
        h('button', { class: 'btn', onclick: (e) => pickInstance(e.currentTarget) }, t('home.versionSelect')),
        h('button', { class: 'btn', disabled: !inst, onclick: () => inst && navigate('instance', { id: inst.id }) }, t('home.versionSettings'))
      )
    );
    prog = taskProgress(inst, drawSide);
    if (prog) side.append(prog.bar, prog.stage);
  }

  function drawMain() {
    main.innerHTML = '';
    main.append(tipCard());
    const recent = store.instances.filter((i) => i.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 5);
    const card = h('div', { class: 'card' }, h('div', { class: 'section-title' }, t('home.recent')));
    if (!recent.length) card.append(h('div', { class: 'small faint' }, t('home.noRecentDesc')));
    const list = h('div', { class: 'recent-list' });
    for (const i of recent) {
      list.append(
        h(
          'div',
          { class: 'recent-row', onclick: () => select(i.id), ondblclick: () => launchInstance(i.id) },
          html(blockSvg(i.icon)),
          h('div', { class: 'grow' }, h('div', { class: 'nm ellipsis' }, i.name), h('div', { class: 'sub' }, `${versionText(i)}  ·  ${timeAgo(i.lastPlayed, t)}`))
        )
      );
    }
    card.append(list);
    main.append(card);
    for (const w of homeWidgets()) {
      const c = h('div', { class: 'card' });
      if (w.title) c.append(h('div', { class: 'section-title' }, w.title));
      const body = h('div');
      c.append(body);
      main.append(c);
      try {
        w.render(body);
      } catch (err) {
        body.append(h('div', { class: 'plugin-error' }, String(err)));
      }
    }
    main.append(h('div', { style: { marginTop: 'auto', textAlign: 'right' } }, dontClickButton('link-btn')));
  }

  const draw = () => {
    drawSide();
    drawMain();
  };
  draw();
  const off = bindRefresh(draw);
  return () => {
    off();
    if (prog) prog.off();
  };
}

/* ------------------------------------------------------------------ */
/* HMCL                                                                 */
/* ------------------------------------------------------------------ */
function hmclHome(el) {
  const root = h('div', { class: 'hmcl-home' });
  el.append(root);
  let prog = null;
  function draw() {
    if (prog) prog.off();
    root.innerHTML = '';
    const inst = store.selectedInstance();
    const running = inst && store.running.has(inst.id);
    root.append(
      h(
        'div',
        { class: 'hmcl-launch' },
        h(
          'button',
          { class: `hl-go ${running ? 'running' : ''}`, disabled: !!(inst && store.taskFor(inst.id)), onclick: () => launchOrCreate(inst) },
          h('span', {}, launchLabel(inst)),
          inst ? h('small', {}, inst.name) : null
        ),
        h('button', {
          class: `hl-more ${running ? 'running' : ''}`,
          title: t('home.versionSelect'),
          html: icon('chevronDown'),
          onclick: () =>
            pickInstance(root.querySelector('.hmcl-launch'), inst ? [{ label: t('home.versionSettings'), icon: 'settings', onClick: () => navigate('instance', { id: inst.id }) }] : []),
        })
      )
    );
    prog = taskProgress(inst, draw);
    if (prog) root.append(h('div', { class: 'hmcl-progress' }, prog.stage, prog.bar));
  }
  draw();
  const off = bindRefresh(draw);
  return () => {
    off();
    if (prog) prog.off();
  };
}

/* ------------------------------------------------------------------ */
/* Prism                                                                */
/* ------------------------------------------------------------------ */
function prismHome(el) {
  const view = h('div', { class: 'prism-view', tabindex: '0' });
  const bar = h('aside', { class: 'prism-bar' });
  const newsText = h('span', { class: 'news-text ellipsis' }, randomTip());
  const news = h(
    'div',
    { class: 'prism-news' },
    html(icon('lightbulb')),
    h('span', { class: 'news-label' }, t('prism.didYouKnow')),
    newsText,
    h('button', { class: 'nav-item qt-tool', onclick: () => (newsText.textContent = randomTip(newsText.textContent)) }, t('prism.moreNews'))
  );
  const status = h('div', { class: 'prism-status' });
  el.append(h('div', { class: 'prism-home' }, h('div', { class: 'prism-body' }, view, bar), news, status));

  const KEY = 'ocl:prism:collapsed';
  let collapsed;
  try {
    collapsed = new Set(JSON.parse(localStorage.getItem(KEY) || '[]'));
  } catch (_) {
    collapsed = new Set();
  }
  const toggleGroup = (g) => {
    if (collapsed.has(g)) collapsed.delete(g);
    else collapsed.add(g);
    try {
      localStorage.setItem(KEY, JSON.stringify([...collapsed]));
    } catch (_) {
      /* ignore */
    }
    drawView();
  };

  function groups() {
    const map = new Map();
    for (const i of store.instances) {
      const g = String(i.group || '').trim();
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(i);
    }
    return [...map.entries()].sort((x, y) => (x[0] === '' ? -1 : y[0] === '' ? 1 : x[0].localeCompare(y[0])));
  }

  function drawView() {
    view.innerHTML = '';
    const cur = (store.selectedInstance() || {}).id;
    for (const [g, list] of groups()) {
      const closed = collapsed.has(g);
      view.append(
        h(
          'div',
          { class: `prism-group ${closed ? 'closed' : ''}`, onclick: () => toggleGroup(g) },
          html(icon(closed ? 'chevronRight' : 'chevronDown')),
          h('span', { class: 'name' }, g || t('home.ungrouped')),
          h('span', { class: 'line' })
        )
      );
      if (closed) continue;
      const grid = h('div', { class: 'prism-grid' });
      for (const i of list) {
        grid.append(
          h(
            'div',
            {
              class: `prism-tile ${i.id === cur ? 'selected' : ''} ${store.running.has(i.id) ? 'running' : ''}`,
              title: `${i.name}\n${versionText(i)}`,
              onclick: () => select(i.id),
              ondblclick: () => launchInstance(i.id),
              oncontextmenu: (e) => {
                e.preventDefault();
                select(i.id);
                instanceMenu(e.currentTarget, i);
              },
            },
            h('div', { class: 'ic' }, html(blockSvg(i.icon))),
            h('div', { class: 'nm' }, i.name)
          )
        );
      }
      view.append(grid);
    }
    if (!store.instances.length) view.append(h('div', { class: 'prism-empty' }, t('home.noInstanceDesc')));
  }

  function instanceMenu(anchor, i) {
    const running = store.running.has(i.id);
    menu(
      anchor,
      [
        { label: t('home.play'), icon: 'play', onClick: () => !running && launchInstance(i.id) },
        ...(running ? [{ label: t('prism.kill'), icon: 'stop', onClick: () => launchInstance(i.id) }] : []),
        '-',
        { label: t('prism.edit'), icon: 'edit', onClick: () => navigate('instance', { id: i.id }) },
        { label: t('prism.changeGroup'), icon: 'layers', onClick: () => changeGroup(i) },
        { label: t('prism.folder'), icon: 'folder', onClick: () => invoke('instances:openFolder', i.id) },
        { label: t('prism.export'), icon: 'upload', onClick: () => openExportDialog(i) },
        { label: t('prism.copy'), icon: 'copy', onClick: () => duplicateInstance(i) },
        '-',
        { label: t('instances.delete'), icon: 'trash', danger: true, onClick: () => removeInst(i) },
      ],
      { align: 'left', gap: -anchor.offsetHeight / 2 }
    );
  }

  async function changeGroup(i) {
    const existing = [...new Set(store.instances.map((x) => String(x.group || '').trim()).filter(Boolean))];
    const v = await promptDialog({
      title: t('prism.changeGroupTitle'),
      label: t('prism.groupName'),
      value: i.group || '',
      placeholder: t('home.ungrouped'),
      hint: existing.length ? t('prism.groupHint', { list: existing.join('、') }) : t('prism.groupHintEmpty'),
    });
    if (v == null) return;
    try {
      await invoke('instances:update', i.id, { group: String(v).trim() });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function removeInst(i) {
    if (!(await confirmDialog({ title: t('instances.deleteTitle'), message: t('instances.deleteMsg', { name: i.name }), danger: true, okText: t('instances.delete') }))) return;
    try {
      await invoke('instances:remove', i.id);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  let prog = null;
  function drawBar() {
    if (prog) prog.off();
    bar.innerHTML = '';
    const i = store.selectedInstance();
    const tb = (ic, label, fn, { disabled = false, cls = '' } = {}) =>
      h('button', { class: `nav-item qt-tool ${cls}`, 'data-ic': ic, disabled, onclick: fn }, html(icon(ic)), h('span', { class: 'nav-label' }, label));
    const line = () => h('div', { class: 'qt-hsep' });
    if (!i) {
      bar.append(tb('plus', t('prism.addInstance'), () => openCreateInstance()));
      return;
    }
    const running = store.running.has(i.id);
    const busy = !!store.taskFor(i.id);
    bar.append(
      h('button', { class: 'pb-icon', title: t('prism.changeIcon'), onclick: () => openEditInstance(i) }, html(blockSvg(i.icon))),
      h('button', { class: 'pb-name', title: t('prism.rename'), onclick: () => openEditInstance(i) }, i.name),
      tb('play', busy ? t('home.preparing') : t('home.play'), () => launchInstance(i.id), { disabled: running || busy, cls: 'launch' }),
      tb('stop', t('prism.kill'), () => launchInstance(i.id), { disabled: !running }),
      line(),
      tb('edit', t('prism.edit'), () => navigate('instance', { id: i.id })),
      tb('layers', t('prism.changeGroup'), () => changeGroup(i)),
      line(),
      tb('folder', t('prism.folder'), () => invoke('instances:openFolder', i.id)),
      tb('upload', t('prism.export'), () => openExportDialog(i)),
      tb('copy', t('prism.copy'), () => duplicateInstance(i)),
      tb('trash', t('instances.delete'), () => removeInst(i)),
      line(),
      tb('refresh', t('instance.sync'), () => navigate('instance', { id: i.id, tab: 'sync' })),
      tb('terminal', t('nav.logs'), () => navigate('logs', { instanceId: i.id }))
    );
    prog = taskProgress(i, drawAll);
    if (prog) bar.append(h('div', { class: 'pb-progress' }, prog.stage, prog.bar));
  }

  function drawStatus() {
    const i = store.selectedInstance();
    const total = store.instances.reduce((a, x) => a + (x.playTime || 0), 0);
    status.innerHTML = '';
    let left = '';
    if (i) {
      left = `Minecraft ${versionText(i).replace(' · ', ', ')}`;
      if (store.running.has(i.id)) left += `, ${t('prism.running')}`;
      else if (i.lastPlayed) left += `, ${t('prism.lastPlayed', { when: timeAgo(i.lastPlayed, t) })}, ${formatDuration(i.playTime || 0, t)}`;
    }
    status.append(
      h('span', { class: 'grow ellipsis' }, left),
      h('span', {}, t('prism.totalPlay', { h: (total / 3600000).toFixed(1) })),
      h('span', { class: 'grip' })
    );
  }

  const drawAll = () => {
    drawView();
    drawBar();
    drawStatus();
  };
  drawAll();
  const off = bindRefresh(drawAll);
  return () => {
    off();
    if (prog) prog.off();
  };
}

/* ------------------------------------------------------------------ */
/* BakaXL                                                               */
/* ------------------------------------------------------------------ */
function bakaHome(el) {
  // Metro start screen: a "开始" heading, the user tile in the corner and
  // groups of flat tiles. Every page (plugin pages too) gets a tile.
  const root = h('div', { class: 'metro-start' });
  el.append(root);
  let prog = null;
  let tipTimer = null;
  const COLORS = ['#2d89ef', '#00a300', '#e3a21a', '#9f00a7', '#00aba9', '#da532c', '#7e3878', '#2b5797', '#1e7145', '#b91d47'];
  let n = 0;
  const tile = (size, color, ic, label, onClick, extra = {}) =>
    h(
      'button',
      { class: `metro-tile ${size} ${extra.cls || ''}`, style: { background: color, '--i': String(n++) }, onclick: onClick, disabled: !!extra.disabled, title: label },
      extra.body || html(ic.trim().startsWith('<svg') ? ic : icon(ic)),
      h('span', { class: 'metro-label ellipsis' }, label),
      extra.badge ? h('span', { class: 'metro-badge' }, extra.badge) : null
    );

  function draw() {
    if (prog) prog.off();
    clearInterval(tipTimer);
    n = 0;
    root.innerHTML = '';
    const acc = store.currentAccount();
    const inst = store.selectedInstance();
    const running = inst && store.running.has(inst.id);
    const img = h('img', { class: 'metro-avatar' });
    img.src = avatar(acc, img);

    const userTile = h(
      'button',
      { class: 'metro-user', onclick: () => navigate('accounts') },
      h('div', { class: 'metro-user-meta' }, h('div', { class: 'nm' }, acc ? acc.name : t('common.noAccount')), h('div', { class: 'sub' }, accountLine(acc))),
      img
    );

    // live tile: launch
    const launchBody = h(
      'div',
      { class: 'metro-live' },
      inst ? html(blockSvg(inst.icon)) : html(icon('plus')),
      h('div', { class: 'metro-live-text' }, h('div', { class: 'nm ellipsis' }, inst ? inst.name : t('home.createFirst')), h('div', { class: 'sub ellipsis' }, inst ? versionText(inst) : ''))
    );
    const launch = tile('wide', running ? '#b91d47' : 'var(--accent)', 'play', launchLabel(inst), () => launchOrCreate(inst), {
      body: launchBody,
      disabled: !!(inst && store.taskFor(inst.id)),
      cls: 'launch',
    });
    const pick = tile('medium', COLORS[7], 'layers', t('home.versionSelect'), (e) => pickInstance(e.currentTarget, inst ? [{ label: t('home.versionSettings'), icon: 'settings', onClick: () => navigate('instance', { id: inst.id }) }] : []));

    // live tile: tips, flipping like a Windows 8 live tile
    const tipFace = () => h('div', { class: 'metro-tip-face' }, randomTip());
    const tipBox = h('div', { class: 'metro-tip' }, tipFace());
    const tipTile = tile('wide', COLORS[4], 'lightbulb', t('prism.didYouKnow'), () => flip(), { body: tipBox, cls: 'tip' });
    function flip() {
      const old = tipBox.firstChild;
      const next = tipFace();
      next.classList.add('enter');
      tipBox.append(next);
      old.classList.add('leave');
      setTimeout(() => old.remove(), 500);
    }
    tipTimer = setInterval(flip, 8000);

    const page = (id) => listPages().find((p) => p.id === id);
    const game = [launch, pick];
    if (page('instances')) game.push(tile('medium', COLORS[0], 'cube', page('instances').title, () => navigate('instances')));
    if (page('download')) game.push(tile('medium', COLORS[1], 'download', page('download').title, () => navigate('download')));
    game.push(tipTile);

    const skip = new Set(['home', 'instances', 'instance', 'download']);
    const tools = [];
    let c = 2;
    for (const p of listPages()) {
      if (p.group === 'hidden' || skip.has(p.id)) continue;
      tools.push(tile('medium', COLORS[c++ % COLORS.length], p.icon, p.title, () => navigate(p.id), { badge: p.badge }));
    }
    const dont = dontClickButton(`metro-tile small dont`);
    dont.style.setProperty('--i', String(n++));
    tools.push(dont);

    root.append(
      h('div', { class: 'metro-top' }, h('h1', { class: 'metro-hello' }, t('metro.start')), userTile),
      h(
        'div',
        { class: 'metro-groups' },
        h('section', { class: 'metro-group' }, h('h2', {}, t('metro.groupGame')), h('div', { class: 'metro-grid' }, ...game)),
        h('section', { class: 'metro-group' }, h('h2', {}, t('metro.groupTools')), h('div', { class: 'metro-grid' }, ...tools))
      )
    );
    prog = taskProgress(inst, draw);
    if (prog) launch.append(h('div', { class: 'metro-progress' }, prog.bar));
  }
  draw();
  const off = bindRefresh(draw);
  return () => {
    off();
    clearInterval(tipTimer);
    if (prog) prog.off();
  };
}
