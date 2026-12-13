// Renderer entry point.
import { h, html, esc } from './dom.js';
import { icon } from './icons.js';
import { t, setLanguage } from './i18n.js';
import { store, invoke, onEvent, initStoreEvents } from './store.js';
import { registerPage, navigate, renderNav, rerender, setInstanceEntry, goBack } from './router.js';
import { blockSvg } from './blocks.js';
import { loaderName } from './actions.js';
import { toast, progressBar, setProgress } from './ui.js';
import { applyTheme, applyUi, activateThemeCss, currentLayout } from './theme.js';
import { avatar } from './skin.js';
import { loadPlugins } from './plugin-host.js';
import { renderHome } from './pages/home.js';
import { installPrismLayout, prismAccountMenu } from './layouts/prism.js';
import { installBakaLayout } from './layouts/bakaxl.js';

// Pages other than home are loaded on first visit to keep start-up fast.
const lazy = (path, fn) => (el, params) => {
  let cleanup = null;
  let disposed = false;
  import(path)
    .then((m) => {
      if (disposed) return;
      const r = m[fn](el, params);
      if (typeof r === 'function') cleanup = r;
    })
    .catch((err) => el.append(h('div', { class: 'plugin-error' }, String(err && err.stack ? err.stack : err))));
  return () => {
    disposed = true;
    if (cleanup) cleanup();
  };
};
const renderInstances = lazy('./pages/instances.js', 'renderInstances');
const renderInstance = lazy('./pages/instance.js', 'renderInstance');
const renderDownload = lazy('./pages/download.js', 'renderDownload');
const renderOptimize = lazy('./pages/optimize.js', 'renderOptimize');
const renderNetwork = lazy('./pages/network.js', 'renderNetwork');
const renderPlugins = lazy('./pages/plugins.js', 'renderPlugins');
const renderAccounts = lazy('./pages/accounts.js', 'renderAccounts');
const renderSettings = lazy('./pages/settings.js', 'renderSettings');
const renderLogs = lazy('./pages/logs.js', 'renderLogs');

function windowControls() {
  const host = document.getElementById('window-controls');
  if (window.oc.platform === 'darwin') return;
  const btn = (name, cls, onClick) => h('button', { class: cls, html: icon(name), onclick: onClick });
  host.append(
    btn('minus', '', () => invoke('window:minimize')),
    btn('square', '', () => invoke('window:maximize')),
    btn('x', 'close', () => invoke('window:close'))
  );
}

/** Back / close-page buttons in the title bar (shown by HMCL on sub pages). */
function titleNav() {
  const host = document.getElementById('tb-nav');
  host.append(
    h('button', { title: t('common.back'), html: icon('arrowLeft'), onclick: () => goBack() }),
    h('button', { title: t('common.close'), html: icon('x'), onclick: () => navigate('home') })
  );
}

function renderAccountChip() {
  const chip = document.getElementById('account-chip');
  document.getElementById('account-title').textContent = t('nav.groupAccount');
  const acc = store.currentAccount();
  chip.innerHTML = '';
  const img = h('img', { class: 'avatar' });
  img.src = avatar(acc, img);
  chip.append(
    img,
    h(
      'div',
      { class: 'meta' },
      h('div', { class: 'name' }, acc ? acc.name : t('common.noAccount')),
      h('div', { class: 'sub' }, acc ? (acc.type === 'offline' ? t('accounts.offline') : acc.providerName) : t('common.clickToAdd'))
    ),
    html(icon('more'))
  );
  chip.onclick = () => (document.documentElement.dataset.layout === 'prism' ? prismAccountMenu(chip) : navigate('accounts'));
}

function renderTasks() {
  const host = document.getElementById('tasks-mini');
  host.innerHTML = '';
  const list = [...store.tasks.values()].slice(-3);
  for (const tk of list) {
    const el = h(
      'div',
      { class: `task-mini ${tk.status}` },
      h(
        'div',
        { class: 'tt' },
        tk.status === 'running' ? h('div', { class: 'spinner' }) : html(icon(tk.status === 'done' ? 'checkCircle' : 'xCircle')),
        h('span', { class: 'ellipsis grow' }, tk.title),
        tk.status === 'running' && tk.meta && tk.meta.kind !== 'launch'
          ? h('button', { class: 'btn ghost sm icon-only', style: { width: '20px', height: '20px' }, html: icon('x'), onclick: () => invoke('tasks:cancel', tk.id) })
          : null
      ),
      tk.status === 'running' ? progressBar(tk.progress) : null,
      h('div', { class: 'td ellipsis', title: tk.error || '' }, tk.status === 'error' ? tk.error : `${t(`stage.${tk.stage}`)}${tk.detail ? ' · ' + tk.detail : ''}`)
    );
    host.append(el);
  }
}

async function main() {
  document.body.classList.add(`platform-${window.oc.platform}`);
  document.documentElement.classList.add(`platform-${window.oc.platform}`);
  windowControls();
  initStoreEvents();

  store.info = await invoke('app:info');
  document.getElementById('wintitle-text').textContent = `Open Craft Launcher ${store.info.version}`;
  installPrismLayout();
  installBakaLayout();
  await store.refreshConfig();
  setLanguage(store.config.language, store.info.locale);
  applyTheme(store.config.theme);
  applyUi(store.config.ui);
  await Promise.all([store.refreshInstances(), store.refreshAccounts(), store.refreshLoaders(), store.refreshRunning()]);
  for (const tk of await invoke('tasks:list')) store.tasks.set(tk.id, tk);

  const runBadge = () => (store.running.size ? String(store.running.size) : '');
  const netBadge = () => (store.network && store.network.unread ? String(store.network.unread) : '');
  registerPage({ id: 'home', title: () => t('nav.home'), icon: 'play', group: 'main', order: 0, framed: true, render: renderHome });
  registerPage({ id: 'instances', title: () => t('nav.instances'), icon: 'cube', group: 'game', order: 5, render: renderInstances });
  registerPage({ id: 'instance', title: () => t('nav.instances'), icon: 'cube', group: 'hidden', navParent: 'instances', framed: true, render: renderInstance });
  registerPage({ id: 'download', title: () => t('nav.download'), icon: 'download', group: 'main', order: 10, framed: true, render: renderDownload });
  registerPage({ id: 'network', title: () => t('nav.network'), icon: 'network', group: 'main', order: 20, render: renderNetwork, badge: netBadge });
  registerPage({ id: 'settings', title: () => t('nav.settings'), icon: 'settings', group: 'main', order: 30, framed: true, render: renderSettings });
  registerPage({ id: 'accounts', title: () => t('nav.accounts'), icon: 'user', group: 'more', order: 10, render: renderAccounts });
  registerPage({ id: 'plugins', title: () => t('nav.plugins'), icon: 'puzzle', group: 'more', order: 20, render: renderPlugins });
  registerPage({ id: 'optimize', title: () => t('nav.optimize'), icon: 'zap', group: 'more', order: 30, render: renderOptimize });
  registerPage({ id: 'logs', title: () => t('nav.logs'), icon: 'terminal', group: 'more', order: 40, render: renderLogs, badge: runBadge });

  titleNav();
  renderAccountChip();
  renderTasks();
  store.on('accounts', renderAccountChip);
  store.on('tasks', renderTasks);
  store.on('running', renderNav);
  store.on('instances', renderNav);
  setInstanceEntry((active) => {
    const inst = store.selectedInstance();
    return h(
      'button',
      { class: `nav-item nav-instance ${active ? 'active' : ''}`, title: inst ? inst.name : '', onclick: () => navigate('home') },
      html(blockSvg(inst ? inst.icon : 'grass')),
      h(
        'div',
        { class: 'meta' },
        h('div', { class: 'name ellipsis' }, inst ? inst.name : t('home.noInstanceTitle')),
        h('div', { class: 'sub ellipsis' }, inst ? `${inst.mcVersion}${loaderName(inst.loader) ? ' · ' + loaderName(inst.loader) : ''}` : t('common.clickToAdd'))
      )
    );
  });
  store.on('network', renderNav);
  let layoutNow = currentLayout();
  let selectedNow = store.config.selectedInstance;
  store.on('config', (c) => {
    applyTheme(c.theme);
    applyUi(c.ui);
    activateThemeCss(c.theme.preset);
    if (currentLayout() !== layoutNow) {
      layoutNow = currentLayout();
      renderNav();
      rerender();
    }
    if (c.selectedInstance !== selectedNow) {
      selectedNow = c.selectedInstance;
      renderNav();
    }
  });
  onEvent('game:crash', (e) => import('./crash-dialog.js').then((m) => m.showCrash(e)));
  onEvent('toast', (m) => toast(m.key ? t(m.key, m.vars) : m.message, m.type));

  await loadPlugins();
  activateThemeCss(store.config.theme.preset);
  applyUi(store.config.ui);
  const last = sessionStorage.getItem('ocl:page');
  navigate(last || 'home');
}

main().catch((err) => {
  console.error(err);
  document.getElementById('page-host').innerHTML = `<div class="plugin-error">${esc(err && err.stack ? err.stack : err)}</div>`;
});
