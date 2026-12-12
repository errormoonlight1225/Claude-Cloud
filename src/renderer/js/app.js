// Renderer entry point.
import { h, html, esc } from './dom.js';
import { icon } from './icons.js';
import { t, setLanguage } from './i18n.js';
import { store, invoke, onEvent, initStoreEvents } from './store.js';
import { registerPage, navigate, renderNav } from './router.js';
import { toast, progressBar, setProgress } from './ui.js';
import { applyTheme, applyUi, activateThemeCss } from './theme.js';
import { avatar } from './skin.js';
import { loadPlugins } from './plugin-host.js';
import { renderHome } from './pages/home.js';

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

function renderAccountChip() {
  const chip = document.getElementById('account-chip');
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
  chip.onclick = () => navigate('accounts');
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
  await store.refreshConfig();
  setLanguage(store.config.language, store.info.locale);
  applyTheme(store.config.theme);
  applyUi(store.config.ui);
  await Promise.all([store.refreshInstances(), store.refreshAccounts(), store.refreshLoaders(), store.refreshRunning()]);
  for (const tk of await invoke('tasks:list')) store.tasks.set(tk.id, tk);

  registerPage({ id: 'home', title: () => t('nav.home'), icon: 'home', section: 'core', order: 0, render: renderHome });
  registerPage({ id: 'instances', title: () => t('nav.instances'), icon: 'cube', section: 'core', order: 10, render: renderInstances });
  registerPage({ id: 'instance', title: () => t('nav.instances'), icon: 'cube', section: 'hidden', navParent: 'instances', render: renderInstance });
  registerPage({ id: 'download', title: () => t('nav.download'), icon: 'download', section: 'core', order: 15, render: renderDownload });
  registerPage({ id: 'optimize', title: () => t('nav.optimize'), icon: 'rocket', section: 'core', order: 17, render: renderOptimize });
  registerPage({ id: 'network', title: () => t('nav.network'), icon: 'network', section: 'core', order: 18, render: renderNetwork, badge: () => (store.network && store.network.unread ? String(store.network.unread) : '') });
  registerPage({ id: 'plugins', title: () => t('nav.plugins'), icon: 'puzzle', section: 'core', order: 20, render: renderPlugins });
  registerPage({ id: 'accounts', title: () => t('nav.accounts'), icon: 'users', section: 'core', order: 30, render: renderAccounts });
  registerPage({
    id: 'logs',
    title: () => t('nav.logs'),
    icon: 'terminal',
    section: 'core',
    order: 40,
    render: renderLogs,
    badge: () => (store.running.size ? String(store.running.size) : ''),
  });
  registerPage({ id: 'settings', title: () => t('nav.settings'), icon: 'settings', section: 'core', order: 50, render: renderSettings });

  renderAccountChip();
  renderTasks();
  store.on('accounts', renderAccountChip);
  store.on('tasks', renderTasks);
  store.on('running', renderNav);
  store.on('network', renderNav);
  store.on('config', (c) => {
    applyTheme(c.theme);
    applyUi(c.ui);
    activateThemeCss(c.theme.preset);
  });
  store.on('exit', (e) => {
    if (e.crashed) {
      const inst = store.instances.find((i) => i.id === e.instanceId);
      toast(`${inst ? inst.name : e.instanceId}: exit code ${e.code}`, 'error');
    }
  });
  onEvent('toast', (m) => toast(m.key ? t(m.key, m.vars) : m.message, m.type));

  await loadPlugins();
  activateThemeCss(store.config.theme.preset);
  applyUi(store.config.ui);
  const last = sessionStorage.getItem('ocl:page');
  navigate(last || 'home');
  window.addEventListener('beforeunload', () => {
    const cur = document.querySelector('.nav-item.active');
    const page = document.querySelector('.page');
    if (page) sessionStorage.setItem('ocl:page', page.className.replace(/.*page-(\S+).*/, '$1'));
  });
}

main().catch((err) => {
  console.error(err);
  document.getElementById('page-host').innerHTML = `<div class="plugin-error">${esc(err && err.stack ? err.stack : err)}</div>`;
});
