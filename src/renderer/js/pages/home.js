import { h, html, esc, timeAgo } from '../dom.js';
import { icon } from '../icons.js';
import { blockSvg } from '../blocks.js';
import { sceneSvg } from '../scene.js';
import { t } from '../i18n.js';
import { store } from '../store.js';
import { navigate } from '../router.js';
import { progressBar, setProgress, menu, emptyState } from '../ui.js';
import { launchInstance, loaderName } from '../actions.js';
import { openCreateInstance } from './instances.js';
import { homeWidgets } from '../plugin-host.js';
import { currentLayout } from '../theme.js';
import { avatar } from '../skin.js';
import { tipCard, dontClickButton } from '../fun.js';

export function renderHome(el) {
  if (currentLayout() === 'pcl') return renderPclHome(el);
  const hero = h('div', { class: 'hero' });
  hero.append(h('div', { class: 'hero-scene', html: sceneSvg(11) }));
  const content = h('div', { class: 'hero-content' });
  hero.append(content);

  const quick = h('div', { class: 'grid cols-3' });
  const recentCard = h('div', { class: 'card', style: { padding: '8px' } });
  const widgets = h('div', { class: 'home-widgets grid cols-2', style: { marginTop: '14px' } });

  el.append(
    hero,
    h(
      'div',
      { class: 'grid', style: { gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', gap: '18px', marginTop: '6px' } },
      h('div', {}, h('div', { class: 'section-title' }, t('home.quick')), quick, h('div', { style: { marginTop: '14px' } }, tipCard())),
      h('div', {}, h('div', { class: 'section-title' }, t('home.recent')), recentCard)
    ),
    widgets
  );

  const qc = (ic, title, desc, onClick) =>
    h('div', { class: 'card quick-card', onclick: onClick }, html(`<div class="qi">${icon(ic)}</div>`), h('div', {}, h('div', { class: 'qt' }, title), h('div', { class: 'qd' }, desc)));
  quick.append(
    qc('plus', t('home.newInstance'), t('home.newInstanceDesc'), () => openCreateInstance()),
    qc('store', t('home.market'), t('home.marketDesc'), () => navigate('plugins', { tab: 'market' })),
    qc('folder', t('home.openFolder'), t('home.openFolderDesc'), () => {
      const inst = store.selectedInstance();
      if (inst) window.oc.invoke('instances:openFolder', inst.id);
      else window.oc.invoke('shell:openPath', store.info.paths.game);
    })
  );

  function renderHero() {
    const inst = store.selectedInstance();
    content.innerHTML = '';
    if (!inst) {
      content.append(
        html(`<div class="hero-kicker"><span class="dot"></span>${esc(t('home.welcome'))}</div>`),
        h('h1', { class: 'hero-title' }, t('home.noInstanceTitle')),
        h('div', { style: { color: 'rgba(255,255,255,.8)', maxWidth: '520px', lineHeight: '1.6' } }, t('home.noInstanceDesc')),
        h('div', { class: 'hero-actions' }, h('button', { class: 'play-btn', onclick: () => openCreateInstance() }, html(icon('plus')), t('home.createFirst')))
      );
      return;
    }
    const running = store.running.has(inst.id);
    const task = store.taskFor(inst.id);
    const acc = store.currentAccount();
    const ln = loaderName(inst.loader);
    content.append(
      html(`<div class="hero-kicker"><span class="dot"></span>${esc(running ? t('home.running') : t('home.ready'))}</div>`),
      h('h1', { class: 'hero-title' }, inst.name),
      h(
        'div',
        { class: 'hero-meta' },
        html(`<span class="badge">${icon('cube')}${esc(inst.mcVersion)}</span>`),
        ln ? html(`<span class="badge">${icon('layers')}${esc(ln)}</span>`) : null,
        html(`<span class="badge">${icon('clock')}${esc(timeAgo(inst.lastPlayed, t))}</span>`),
        acc ? html(`<span class="badge">${icon('user')}${esc(acc.name)}</span>`) : null
      )
    );
    const actions = h('div', { class: 'hero-actions' });
    const play = h(
      'button',
      { class: `play-btn ${running ? 'running' : ''}`, disabled: !!task, onclick: () => launchInstance(inst.id) },
      html(icon(running ? 'stop' : 'play')),
      running ? t('home.stop') : task ? t('home.preparing') : t('home.play')
    );
    const sel = h('button', { class: 'hero-select', onclick: (e) => pickInstance(e.currentTarget) }, html(blockSvg(inst.icon)), h('span', {}, t('home.switch')), html(icon('more')));
    actions.append(play, sel);
    content.append(actions);
    if (task) {
      const bar = progressBar(task.progress);
      const label = h('div', { class: 'label' }, h('span', {}, t(`stage.${task.stage}`) || task.stage), h('span', {}, task.detail || ''));
      content.append(h('div', { class: 'hero-progress' }, label, bar));
      const off = store.on('task', (tk) => {
        if (tk.id !== task.id) return;
        setProgress(bar, tk.progress);
        label.firstChild.textContent = t(`stage.${tk.stage}`);
        label.lastChild.textContent = tk.status === 'error' ? tk.error : tk.detail || '';
        if (tk.status !== 'running') {
          off();
          setTimeout(renderHero, 600);
        }
      });
    }
  }

  function pickInstance(anchor) {
    menu(
      anchor,
      store.instances
        .map((i) => ({
          label: `${i.name} · ${i.mcVersion}`,
          icon: i.id === (store.selectedInstance() || {}).id ? 'check' : 'cube',
          onClick: () => window.oc.invoke('config:set', 'selectedInstance', i.id),
        }))
        .concat(['-', { label: t('home.newInstance'), icon: 'plus', onClick: () => openCreateInstance() }])
    );
  }

  function renderRecent() {
    recentCard.innerHTML = '';
    const list = store.instances.slice(0, 4);
    if (!list.length) {
      recentCard.append(emptyState('cube', t('home.noRecent'), t('home.noRecentDesc')));
      return;
    }
    for (const i of list) {
      recentCard.append(
        h(
          'div',
          { class: 'recent-item', onclick: () => window.oc.invoke('config:set', 'selectedInstance', i.id) },
          html(blockSvg(i.icon)),
          h('div', { class: 'grow' }, h('div', { class: 'ellipsis', style: { fontWeight: 650 } }, i.name), h('div', { class: 'small faint' }, `${i.mcVersion} · ${timeAgo(i.lastPlayed, t)}`)),
          h('button', { class: 'btn sm ghost icon-only', html: icon(store.running.has(i.id) ? 'stop' : 'play'), onclick: (e) => (e.stopPropagation(), launchInstance(i.id)) })
        )
      );
    }
  }

  function renderWidgets() {
    widgets.innerHTML = '';
    for (const w of homeWidgets()) {
      const card = h('div', { class: 'card' });
      if (w.title) card.append(h('div', { class: 'section-title', style: { marginTop: 0 } }, w.title));
      const body = h('div');
      card.append(body);
      widgets.append(card);
      try {
        w.render(body);
      } catch (err) {
        body.append(h('div', { class: 'plugin-error' }, String(err)));
      }
    }
  }

  const refresh = () => {
    renderHero();
    renderRecent();
  };
  refresh();
  renderWidgets();
  const offs = [
    store.on('instances', refresh),
    store.on('config', refresh),
    store.on('running', refresh),
    store.on('accounts', refresh),
    store.on('tasks', () => {
      const inst = store.selectedInstance();
      const has = inst && store.taskFor(inst.id);
      if (has && !content.querySelector('.hero-progress')) renderHero();
    }),
  ];
  return () => offs.forEach((f) => f());
}


/* ------------------------------------------------------------------ */
/* PCL CE inspired home: launch panel on the left, content on the right */
/* ------------------------------------------------------------------ */
function renderPclHome(el) {
  const panel = h('div', { class: 'card pcl-launch' });
  const right = h('div', { class: 'grid', style: { gap: '16px' } });
  el.append(h('div', { class: 'pcl-home' }, panel, right));

  const quick = h('div', { class: 'grid cols-3' });
  const recentCard = h('div', { class: 'card', style: { padding: '8px' } });
  const widgets = h('div', { class: 'home-widgets grid cols-2' });
  const qc = (ic, title, desc, onClick) =>
    h('div', { class: 'card quick-card', onclick: onClick }, html(`<div class="qi">${icon(ic)}</div>`), h('div', {}, h('div', { class: 'qt' }, title), h('div', { class: 'qd' }, desc)));
  quick.append(
    qc('download', t('nav.download'), t('home.downloadDesc'), () => navigate('download')),
    qc('store', t('home.market'), t('home.marketDesc'), () => navigate('plugins', { tab: 'market' })),
    qc('zap', t('nav.optimize'), t('home.optimizeDesc'), () => navigate('optimize'))
  );
  right.append(tipCard(), quick, h('div', {}, h('div', { class: 'section-title', style: { marginTop: '4px' } }, t('home.recent')), recentCard), widgets);

  function drawPanel() {
    panel.innerHTML = '';
    const acc = store.currentAccount();
    const inst = store.selectedInstance();
    const img = h('img', { class: 'avatar xl' });
    img.src = avatar(acc, img);
    panel.append(
      h('div', { class: 'head-bg' }),
      img,
      h('div', { class: 'pname' }, acc ? acc.name : t('common.noAccount')),
      h('div', { class: 'ptype' }, acc ? (acc.type === 'offline' ? t('accounts.offline') : acc.providerName) : t('common.clickToAdd'))
    );
    if (!acc) img.onclick = () => navigate('accounts');
    if (!inst) {
      panel.append(h('button', { class: 'btn primary launch-main', onclick: () => openCreateInstance() }, t('home.createFirst')));
    } else {
      const running = store.running.has(inst.id);
      const task = store.taskFor(inst.id);
      panel.append(
        h(
          'button',
          { class: `btn ${running ? 'danger solid' : 'primary'} launch-main`, disabled: !!task, onclick: () => launchInstance(inst.id) },
          h('span', {}, running ? t('home.stop') : task ? t('home.preparing') : t('home.play')),
          h('small', {}, `${inst.name} · ${inst.mcVersion}${loaderName(inst.loader) ? ' · ' + loaderName(inst.loader) : ''}`)
        ),
        h(
          'div',
          { class: 'row-btns' },
          h('button', { class: 'btn', onclick: (e) => pickInstance(e.currentTarget) }, html(icon('cube')), t('home.versionSelect')),
          h('button', { class: 'btn', onclick: () => navigate('instances', { open: inst.id }) }, html(icon('settings')), t('home.versionSettings'))
        )
      );
      if (task) {
        const bar = progressBar(task.progress);
        const label = h('div', { class: 'label' }, h('span', {}, t(`stage.${task.stage}`)), h('span', {}, task.detail || ''));
        panel.append(h('div', { class: 'hero-progress' }, label, bar));
        const off = store.on('task', (tk) => {
          if (tk.id !== task.id) return;
          setProgress(bar, tk.progress);
          label.firstChild.textContent = t(`stage.${tk.stage}`);
          label.lastChild.textContent = tk.status === 'error' ? tk.error : tk.detail || '';
          if (tk.status !== 'running') {
            off();
            setTimeout(drawPanel, 600);
          }
        });
      }
    }
    panel.append(h('div', { style: { marginTop: '14px' } }, dontClickButton('btn sm ghost')));
  }

  function pickInstance(anchor) {
    menu(
      anchor,
      store.instances
        .map((i) => ({
          label: `${i.name} · ${i.mcVersion}`,
          icon: i.id === (store.selectedInstance() || {}).id ? 'check' : 'cube',
          onClick: () => window.oc.invoke('config:set', 'selectedInstance', i.id),
        }))
        .concat(['-', { label: t('home.newInstance'), icon: 'plus', onClick: () => openCreateInstance() }])
    );
  }

  function drawRecent() {
    recentCard.innerHTML = '';
    const list = store.instances.slice(0, 4);
    if (!list.length) return recentCard.append(emptyState('cube', t('home.noRecent'), t('home.noRecentDesc')));
    for (const i of list) {
      recentCard.append(
        h(
          'div',
          { class: 'recent-item', onclick: () => window.oc.invoke('config:set', 'selectedInstance', i.id) },
          html(blockSvg(i.icon)),
          h('div', { class: 'grow' }, h('div', { class: 'ellipsis', style: { fontWeight: 650 } }, i.name), h('div', { class: 'small faint' }, `${i.mcVersion} · ${timeAgo(i.lastPlayed, t)}`)),
          h('button', { class: 'btn sm ghost icon-only', html: icon(store.running.has(i.id) ? 'stop' : 'play'), onclick: (e) => (e.stopPropagation(), launchInstance(i.id)) })
        )
      );
    }
  }

  function drawWidgets() {
    widgets.innerHTML = '';
    for (const w of homeWidgets()) {
      const card = h('div', { class: 'card' });
      if (w.title) card.append(h('div', { class: 'section-title', style: { marginTop: 0 } }, w.title));
      const body = h('div');
      card.append(body);
      widgets.append(card);
      try {
        w.render(body);
      } catch (err) {
        body.append(h('div', { class: 'plugin-error' }, String(err)));
      }
    }
  }

  const refresh = () => {
    drawPanel();
    drawRecent();
  };
  refresh();
  drawWidgets();
  const offs = [
    store.on('instances', refresh),
    store.on('config', refresh),
    store.on('running', refresh),
    store.on('accounts', refresh),
    store.on('tasks', () => {
      const inst = store.selectedInstance();
      if (inst && store.taskFor(inst.id) && !panel.querySelector('.hero-progress')) drawPanel();
    }),
  ];
  return () => offs.forEach((f) => f());
}
