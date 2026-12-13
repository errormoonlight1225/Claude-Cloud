// Launch page. Each layout has its own home, modelled on the launcher it
// takes its layout from:
//   pcl     launch column on the left, content on the right
//   hmcl    artwork with a launch button in the bottom-right corner
//   prism   instance icon grid, action panel on the right, status bar
//   bakaxl  full artwork, greeting, frosted launch card
import { h, html, esc, timeAgo, formatDuration } from '../dom.js';
import { icon } from '../icons.js';
import { blockSvg } from '../blocks.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { navigate } from '../router.js';
import { progressBar, setProgress, menu, emptyState, confirmDialog, toast, errorMessage } from '../ui.js';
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
    side.append(
      img,
      h('div', { class: 'who' }, acc ? acc.name : t('common.noAccount')),
      h('div', { class: 'who-sub', onclick: () => navigate('accounts') }, accountLine(acc)),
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
  const grid = h('div', { class: 'prism-grid' });
  const panel = h('aside', { class: 'prism-panel' });
  const status = h('div', { class: 'prism-status' });
  const groupHead = h('div', { class: 'prism-group' });
  el.append(
    h('div', { class: 'prism-home' }, h('div', { class: 'prism-body' }, h('div', { class: 'prism-grid-wrap' }, groupHead, grid), panel), status)
  );

  function drawGrid() {
    grid.innerHTML = '';
    const cur = (store.selectedInstance() || {}).id;
    for (const i of store.instances) {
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
          html(blockSvg(i.icon)),
          h('div', { class: 'nm' }, i.name)
        )
      );
    }
    if (!store.instances.length) grid.append(h('div', { class: 'small faint', style: { gridColumn: '1/-1', padding: '20px 4px' } }, t('home.noInstanceDesc')));
  }

  function instanceMenu(anchor, i) {
    menu(anchor, [
      { label: store.running.has(i.id) ? t('home.stop') : t('home.play'), icon: store.running.has(i.id) ? 'stop' : 'play', onClick: () => launchInstance(i.id) },
      { label: t('instances.edit'), icon: 'edit', onClick: () => openEditInstance(i) },
      { label: t('instances.details'), icon: 'layers', onClick: () => navigate('instance', { id: i.id }) },
      { label: t('instances.openFolder'), icon: 'folder', onClick: () => invoke('instances:openFolder', i.id) },
      '-',
      { label: t('instances.delete'), icon: 'trash', danger: true, onClick: () => removeInst(i) },
    ]);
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
  function drawPanel() {
    if (prog) prog.off();
    panel.innerHTML = '';
    const i = store.selectedInstance();
    const b = (ic, label, fn, cls = 'btn', disabled = false) => h('button', { class: cls, disabled, onclick: fn }, html(icon(ic)), label);
    if (!i) {
      panel.append(b('plus', t('home.newInstance'), () => openCreateInstance(), 'btn primary'));
      return;
    }
    const running = store.running.has(i.id);
    panel.append(
      h(
        'div',
        { class: 'pi' },
        html(blockSvg(i.icon)),
        h('div', { class: 'nm' }, i.name),
        h('div', { class: 'sub' }, versionText(i)),
        h('div', { class: 'meta' }, i.lastPlayed ? `${timeAgo(i.lastPlayed, t)} · ${formatDuration(i.playTime || 0, t)}` : t('common.never'))
      ),
      b(running ? 'stop' : 'play', running ? t('home.stop') : t('home.play'), () => launchInstance(i.id), `btn primary ${running ? 'running' : ''}`, !!store.taskFor(i.id)),
      b('edit', t('instances.edit'), () => openEditInstance(i)),
      b('box', t('instance.mods'), () => navigate('instance', { id: i.id, tab: 'mods' })),
      b('globe', t('instance.saves'), () => navigate('instance', { id: i.id, tab: 'saves' })),
      b('refresh', t('instance.sync'), () => navigate('instance', { id: i.id, tab: 'sync' })),
      h('hr'),
      b('folder', t('instances.openFolder'), () => invoke('instances:openFolder', i.id)),
      b('upload', t('tools.exportTitle'), () => openExportDialog(i)),
      b('copy', t('tools.duplicate'), () => duplicateInstance(i)),
      b('terminal', t('nav.logs'), () => navigate('logs', { instanceId: i.id })),
      h('hr'),
      b('trash', t('instances.delete'), () => removeInst(i), 'btn danger')
    );
    prog = taskProgress(i, drawAll);
    if (prog) panel.append(prog.bar, prog.stage);
  }

  function drawStatus() {
    const total = store.instances.reduce((a, i) => a + (i.playTime || 0), 0);
    const acc = store.currentAccount();
    status.innerHTML = '';
    const nRun = store.running.size;
    if (nRun) status.append(h('span', {}, h('span', { class: 'dot' }), t('home.runningCount', { n: nRun })));
    status.append(
      h('span', {}, t('home.instanceCount', { n: store.instances.length })),
      h('span', {}, t('home.totalPlay', { time: formatDuration(total, t) })),
      h('span', { class: 'grow' }),
      h('span', {}, acc ? `${acc.name} · ${accountLine(acc)}` : t('common.noAccount'))
    );
  }

  const drawAll = () => {
    groupHead.innerHTML = '';
    groupHead.append(html(icon('chevronDown')), h('span', {}, t('home.ungrouped')), h('span', { class: 'count' }, `(${store.instances.length})`));
    drawGrid();
    drawPanel();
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
  const root = h('div', { class: 'baka-home' });
  el.append(root);
  let prog = null;
  const tip = randomTip();
  function greeting() {
    const hr = new Date().getHours();
    return t(hr < 6 ? 'home.greetNight' : hr < 11 ? 'home.greetMorning' : hr < 14 ? 'home.greetNoon' : hr < 18 ? 'home.greetAfternoon' : 'home.greetEvening');
  }
  function draw() {
    if (prog) prog.off();
    root.innerHTML = '';
    const acc = store.currentAccount();
    const inst = store.selectedInstance();
    const running = inst && store.running.has(inst.id);
    root.append(
      h('div', { class: 'baka-greet' }, h('div', { class: 't1' }, `${greeting()}${acc ? '，' + acc.name : ''}`), h('div', { class: 't2' }, tip)),
      h(
        'div',
        { class: 'baka-launch' },
        inst
          ? h(
              'div',
              { class: 'baka-inst', onclick: (e) => pickInstance(e.currentTarget) },
              html(blockSvg(inst.icon)),
              h('div', { class: 'grow' }, h('div', { class: 'nm ellipsis' }, inst.name), h('div', { class: 'sub ellipsis' }, versionText(inst))),
              html(icon('more'))
            )
          : null,
        h('button', { class: `baka-go ${running ? 'running' : ''}`, disabled: !!(inst && store.taskFor(inst.id)), onclick: () => launchOrCreate(inst) }, launchLabel(inst))
      )
    );
    prog = taskProgress(inst, draw);
    if (prog) root.querySelector('.baka-launch').append(prog.bar, prog.stage);
  }
  draw();
  const off = bindRefresh(draw);
  return () => {
    off();
    if (prog) prog.off();
  };
}
