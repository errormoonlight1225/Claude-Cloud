// Page registry and navigation. Plugins register pages through OpenCraft.ui.
//
// Pages belong to a group:
//   main    primary destinations (启动 / 下载 / 联机 / 设置)
//   game    instance management – reached from the launch page in tab layouts
//   more    secondary pages (账户 / 插件 / 优化 / 日志 / plugin pages)
//   hidden  never listed (e.g. the instance detail page)
//
// How the groups are shown depends on the layout's navigation mode:
//   top / toolbar   main pages + a "更多" entry; "more" pages open inside a
//                   frame with a vertical tab list (like PCL's sub pages)
//   side / rail     everything listed in the sidebar, grouped
import { h, html, esc } from './dom.js';
import { icon, hasIcon } from './icons.js';
import { t } from './i18n.js';
import { navMode } from './theme.js';

const pages = new Map();
let current = null;
let currentParams = {};
let cleanup = null;
let lastMore = null;
let actionsEl = null;
let pageEl = null;
let instanceEntry = null;

/** HMCL layout: the app supplies the "current version" entry of the sidebar. */
export function setInstanceEntry(fn) {
  instanceEntry = fn;
}
const listeners = new Set();
const layoutNavs = new Map();

/** Let a layout build its own navigation bar: fn(navEl, { active, current, pages, navigate }). */
export function setLayoutNav(layoutId, fn) {
  layoutNavs.set(layoutId, fn);
  renderNav();
}

/** Layouts with desktop-dialog page chrome (Prism): pages get a header and a Close button. */
const dialogChrome = () => document.documentElement.dataset.chrome === 'qt';
/** Metro layouts (BakaXL): pages get a round back button and a large title. */
const metroChrome = () => document.documentElement.dataset.chrome === 'metro';

// Pages visited before the current one, for back buttons.
const history = [];
let goingBack = false;

/** Go to the previous page (or home). */
export function goBack() {
  let prev = history.pop();
  while (prev && (!pages.has(prev.id) || (current && prev.id === current.id))) prev = history.pop();
  goingBack = true;
  try {
    navigate(prev ? prev.id : 'home', prev ? prev.params : {});
  } finally {
    goingBack = false;
  }
}

/**
 * @param {{id, title: string|()=>string, icon?: string, render(el, params)=>(void|fn),
 *          group?: 'main'|'game'|'more'|'hidden', section?: string, order?, badge?:()=>string, navParent?: string}} page
 */
export function registerPage(page) {
  if (!page || !page.id || typeof page.render !== 'function') throw new Error('Invalid page');
  // Back-compat with the older `section` field used by plugins.
  const group = page.group || (page.section === 'hidden' ? 'hidden' : page.section === 'core' ? 'main' : 'more');
  pages.set(page.id, { order: 100, ...page, group });
  renderNav();
  return () => {
    pages.delete(page.id);
    renderNav();
    if (current && current.id === page.id) navigate('home');
  };
}

export function titleOf(page) {
  return typeof page.title === 'function' ? page.title() : page.title;
}

function iconOf(p) {
  if (!p.icon) return 'puzzle';
  if (p.icon.trim().startsWith('<svg')) return p.icon;
  return hasIcon(p.icon) ? p.icon : 'puzzle';
}
const iconHtml = (p) => {
  const i = iconOf(p);
  return i.startsWith('<svg') ? i : icon(i);
};

const sorted = (group) => [...pages.values()].filter((p) => p.group === group).sort((a, b) => a.order - b.order);
const isTabMode = () => ['top', 'toolbar'].includes(navMode());

/** Which nav entry is highlighted for the current page. */
function activeId() {
  if (!current) return null;
  if (isTabMode()) {
    if (current.group === 'more') return 'more';
    if (current.group === 'game' || current.navParent === 'instances') return 'home';
  }
  return current.navParent || current.id;
}

function navButton(p, active, onClick) {
  const btn = h('button', { class: `nav-item ${active ? 'active' : ''}`, title: titleOf(p), onclick: onClick || (() => navigate(p.id)) });
  btn.innerHTML = `${iconHtml(p)}<span class="nav-label ellipsis">${esc(titleOf(p))}</span>`;
  const badge = p.badge && p.badge();
  if (badge) btn.append(html(`<span class="nav-badge">${esc(badge)}</span>`));
  return btn;
}

export function renderNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  nav.innerHTML = '';
  const act = activeId();
  const custom = layoutNavs.get(document.documentElement.dataset.layout);
  if (custom) {
    return custom(nav, {
      active: act,
      current: current ? current.id : null,
      pages: (group) => sorted(group),
      page: (id) => pages.get(id),
      navButton,
    });
  }
  if (isTabMode()) {
    for (const p of sorted('main')) nav.append(navButton(p, act === p.id));
    const more = sorted('more');
    if (more.length) {
      const dot = more.some((p) => p.badge && p.badge());
      const entry = { id: 'more', title: () => t('nav.more'), icon: 'more', badge: () => (dot ? '•' : '') };
      nav.append(navButton(entry, act === 'more', () => navigate(lastMore && pages.has(lastMore) ? lastMore : more[0].id)));
    }
    return;
  }
  if (document.documentElement.dataset.layout === 'hmcl') return hmclNav(nav, act);
  // side / rail: full list, grouped
  const main = sorted('main');
  for (const p of main.filter((x) => x.id !== 'settings')) {
    nav.append(navButton(p, act === p.id));
    if (p.id === 'home') for (const g of sorted('game')) nav.append(navButton(g, act === g.id));
  }
  const more = sorted('more');
  if (more.length) {
    nav.append(h('div', { class: 'nav-section-title' }, t('nav.more')));
    for (const p of more) nav.append(navButton(p, act === p.id));
  }
  for (const p of main.filter((x) => x.id === 'settings')) nav.append(navButton(p, act === p.id));
}

/** HMCL sidebar: 游戏 (current version, version list, download) and 通用. */
function hmclNav(nav, act) {
  nav.append(h('div', { class: 'nav-section-title' }, t('nav.groupGame')));
  if (instanceEntry) nav.append(instanceEntry(act === 'home'));
  for (const id of ['instances', 'download']) if (pages.has(id)) nav.append(navButton(pages.get(id), act === id));
  nav.append(h('div', { class: 'nav-section-title' }, t('nav.groupGeneral')));
  const skip = new Set(['home', 'instances', 'download', 'accounts', 'settings']);
  for (const p of [...sorted('main'), ...sorted('game'), ...sorted('more')]) if (!skip.has(p.id)) nav.append(navButton(p, act === p.id));
  if (pages.has('settings')) nav.append(navButton(pages.get('settings'), act === 'settings'));
}

/** Vertical tab list (PCL-style sub navigation). items: [{ id, label, icon, badge? } | { section }] */
export function sideTabs(items, active, onSelect, title) {
  const el = h('div', { class: 'side-tabs' });
  if (title) el.append(h('div', { class: 'side-tabs-title' }, title));
  for (const it of items) {
    if (it.section) {
      el.append(h('div', { class: 'side-tabs-section' }, it.section));
      continue;
    }
    const b = h('button', { class: `side-tab ${it.id === active ? 'active' : ''}`, 'data-id': it.id, onclick: () => onSelect(it.id) });
    b.innerHTML = `${it.icon ? (it.icon.startsWith('<svg') ? it.icon : icon(it.icon)) : ''}<span class="ellipsis">${esc(it.label)}</span>`;
    if (it.badge) b.append(html(`<span class="nav-badge">${esc(it.badge)}</span>`));
    el.append(b);
  }
  el.select = (id) => {
    for (const b of el.querySelectorAll('.side-tab')) b.classList.toggle('active', b.dataset.id === id);
  };
  return el;
}

/** A page with a vertical tab list on the left and content on the right. */
export function subFrame(tabs) {
  const content = h('div', { class: 'sub-content' });
  // Page header (title + icon of the active tab); only shown by layouts that want it.
  const head = h('div', { class: 'sub-head' });
  const frame = h('div', { class: 'sub-frame' }, tabs, head, content);
  const update = () => {
    const a = tabs.querySelector('.side-tab.active');
    head.innerHTML = '';
    if (!a) return;
    const svg = a.querySelector('svg');
    head.append(h('span', { class: 'sub-head-title' }, a.textContent));
    if (svg) head.append(svg.cloneNode(true));
  };
  update();
  new MutationObserver(update).observe(tabs, { subtree: true, attributes: true, attributeFilter: ['class'] });
  return { frame, content };
}

function dialogHead(page) {
  const i = iconOf(page);
  return h('div', { class: 'sub-head dlg-head' }, h('span', { class: 'sub-head-title' }, titleOf(page)), html(i.startsWith('<svg') ? i : icon(i)));
}

function dialogFoot() {
  return h(
    'div',
    { class: 'dlg-foot' },
    h('span', { class: 'grow' }),
    h('button', { class: 'btn', onclick: () => navigate('home') }, t('common.close'))
  );
}

function metroHead(page) {
  const back = h('button', { class: 'metro-back', title: t('common.back'), onclick: () => goBack(), html: icon('chevronLeft') });
  return h('div', { class: 'metro-head' }, back, h('h1', { class: 'metro-title' }, titleOf(page)));
}

export function navigate(id, params = {}) {
  const page = pages.get(id) || pages.get('home');
  if (!goingBack && current && current.id !== page.id) {
    if (page.id === 'home') history.length = 0;
    else history.push({ id: current.id, params: currentParams });
    if (history.length > 30) history.shift();
  }
  if (cleanup) {
    try {
      cleanup();
    } catch (err) {
      console.error(err);
    }
    cleanup = null;
  }
  current = page;
  currentParams = params;
  if (page.group === 'more') lastMore = page.id;
  const host = document.getElementById('page-host');
  host.innerHTML = '';
  host.scrollTop = 0;
  host.dataset.page = page.id;
  document.getElementById('page-title').textContent = titleOf(page);
  const el = h('div', { class: `page page-${page.id}` });
  // In top / toolbar layouts there is no title bar, so page actions sit at the top of the page.
  actionsEl = isTabMode() && !page.framed ? h('div', { class: 'page-actions' }) : null;
  pageEl = el;
  if (actionsEl) el.append(actionsEl);
  setActions();

  const framed = page.group === 'more' && isTabMode();
  host.classList.toggle('framed', framed || !!page.framed);
  if (framed) {
    const items = sorted('more').map((p) => ({ id: p.id, label: titleOf(p), icon: iconOf(p), badge: p.badge && p.badge() }));
    const { frame, content } = subFrame(sideTabs(items, page.id, (pid) => navigate(pid)));
    content.append(el);
    host.append(frame);
  } else {
    if (dialogChrome() && page.id !== 'home' && !page.framed) host.append(dialogHead(page));
    host.append(el);
  }
  host.classList.toggle('dialog', dialogChrome() && page.id !== 'home');
  if (dialogChrome() && page.id !== 'home') host.append(dialogFoot());
  host.classList.toggle('metro', metroChrome() && page.id !== 'home');
  if (metroChrome() && page.id !== 'home') host.prepend(metroHead(page));
  document.documentElement.classList.toggle('on-home', page.id === 'home');

  try {
    const r = page.render(el, params);
    if (typeof r === 'function') cleanup = r;
  } catch (err) {
    console.error(err);
    el.append(h('div', { class: 'plugin-error' }, String(err && err.stack ? err.stack : err)));
  }
  renderNav();
  try {
    sessionStorage.setItem('ocl:page', page.id);
  } catch (_) {
    /* ignore */
  }
  for (const fn of listeners) fn(page.id);
}

export function rerender() {
  if (current) navigate(current.id, currentParams);
}

export function currentPage() {
  return current ? current.id : null;
}

export function onNavigate(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Put buttons in the page's action bar. */
export function setActions(...nodes) {
  const bar = document.getElementById('titlebar-actions');
  bar.innerHTML = '';
  if (actionsEl) actionsEl.innerHTML = '';
  if (actionsEl && !actionsEl.isConnected && pageEl) pageEl.prepend(actionsEl);
  const host = actionsEl || bar;
  host.append(...nodes.filter(Boolean));
  document.getElementById('titlebar').classList.toggle('has-actions', bar.children.length > 0);
}

export function listPages() {
  const rank = { main: 0, game: 1, more: 2, hidden: 3 };
  return [...pages.values()]
    .sort((a, b) => (rank[a.group] ?? 2) - (rank[b.group] ?? 2) || a.order - b.order)
    .map((p) => ({ id: p.id, title: titleOf(p), group: p.group, icon: iconOf(p), badge: p.badge ? p.badge() : '' }));
}
