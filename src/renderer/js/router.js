// Page registry and navigation. Plugins register pages through OpenCraft.ui.
import { h, html, esc } from './dom.js';
import { icon, hasIcon } from './icons.js';
import { t } from './i18n.js';

const pages = new Map();
let current = null;
let cleanup = null;
const listeners = new Set();

/**
 * @param {{id, title: string|()=>string, icon?: string, render(el, params)=>(void|fn), section?: 'core'|'plugin'|'hidden', order?, badge?:()=>string}} page
 */
export function registerPage(page) {
  if (!page || !page.id || typeof page.render !== 'function') throw new Error('Invalid page');
  pages.set(page.id, { section: 'plugin', order: 100, ...page });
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

function iconHtml(page) {
  if (!page.icon) return icon('puzzle');
  if (page.icon.trim().startsWith('<svg')) return page.icon;
  return hasIcon(page.icon) ? icon(page.icon) : icon('puzzle');
}

export function renderNav() {
  const core = document.getElementById('nav');
  const plug = document.getElementById('plugin-nav');
  const plugTitle = document.getElementById('plugin-nav-title');
  if (!core) return;
  core.innerHTML = '';
  plug.innerHTML = '';
  const list = [...pages.values()].sort((a, b) => a.order - b.order);
  for (const p of list) {
    if (p.section === 'hidden') continue;
    const btn = h('button', { class: `nav-item ${current && (current.id === p.id || current.navParent === p.id) ? 'active' : ''}`, onclick: () => navigate(p.id) });
    btn.innerHTML = `${iconHtml(p)}<span class="ellipsis">${esc(titleOf(p))}</span>`;
    const badge = p.badge && p.badge();
    if (badge) btn.append(html(`<span class="badge accent">${esc(badge)}</span>`));
    (p.section === 'core' ? core : plug).append(btn);
  }
  plugTitle.hidden = plug.children.length === 0;
  plugTitle.textContent = t('nav.pluginPages');
}

export function navigate(id, params = {}) {
  const page = pages.get(id) || pages.get('home');
  if (cleanup) {
    try {
      cleanup();
    } catch (err) {
      console.error(err);
    }
    cleanup = null;
  }
  current = page;
  const host = document.getElementById('page-host');
  host.innerHTML = '';
  host.scrollTop = 0;
  document.getElementById('page-title').textContent = titleOf(page);
  document.getElementById('titlebar-actions').innerHTML = '';
  const el = h('div', { class: `page page-${page.id}` });
  host.append(el);
  try {
    const r = page.render(el, params);
    if (typeof r === 'function') cleanup = r;
  } catch (err) {
    console.error(err);
    el.append(h('div', { class: 'plugin-error' }, String(err && err.stack ? err.stack : err)));
  }
  renderNav();
  for (const fn of listeners) fn(page.id);
}

export function rerender() {
  if (current) navigate(current.id);
}

export function currentPage() {
  return current ? current.id : null;
}

export function onNavigate(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Put buttons in the title bar for the current page. */
export function setActions(...nodes) {
  const host = document.getElementById('titlebar-actions');
  host.innerHTML = '';
  host.append(...nodes.filter(Boolean));
}

export function listPages() {
  return [...pages.values()].map((p) => ({ id: p.id, title: titleOf(p), section: p.section }));
}
