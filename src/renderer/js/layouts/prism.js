// Prism-style chrome: a desktop toolbar ("添加实例 / 文件夹 / 设置 …" with the
// account button on the right). Pages other than the instance view behave like
// dialogs (header + Close button, see router.js).
import { h, html, esc } from '../dom.js';
import { icon, hasIcon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { menu, toast, errorMessage } from '../ui.js';
import { navigate, setLayoutNav, titleOf } from '../router.js';

function tool(ic, label, onClick, { checked = false, drop = false, badge = '', title } = {}) {
  const b = h('button', { class: `nav-item qt-tool ${checked ? 'active' : ''} ${drop ? 'drop' : ''}`, title: title || label, 'data-ic': ic.length < 24 ? ic : 'svg' });
  b.innerHTML = `${ic.trim().startsWith('<svg') ? ic : icon(hasIcon(ic) ? ic : 'puzzle')}<span class="nav-label">${esc(label)}</span>`;
  if (badge) b.append(html(`<span class="nav-badge">${esc(badge)}</span>`));
  b.onclick = () => onClick(b);
  return b;
}

const sep = () => h('span', { class: 'qt-sep' });

function openPath(p) {
  invoke('shell:openPath', p).catch((err) => toast(errorMessage(err), 'error'));
}

function folderMenu(anchor) {
  const p = (store.info && store.info.paths) || {};
  menu(
    anchor,
    [
      { label: t('prism.folderInstances'), icon: 'folder', onClick: () => openPath(p.instances) },
      { label: t('prism.folderGame'), icon: 'folder', onClick: () => openPath(p.game) },
      { label: t('prism.folderPlugins'), icon: 'folder', onClick: () => openPath(p.plugins) },
      '-',
      { label: t('prism.folderRoot'), icon: 'hardDrive', onClick: () => openPath(p.root) },
    ],
    { align: 'left', gap: 2 }
  );
}

function prismNav(nav, ctx) {
  const cur = ctx.current;
  // Toolbar buttons act like checkable tool buttons: clicking the open page closes it.
  const go = (id) => () => navigate(cur === id ? 'home' : id);
  const badgeOf = (p) => (p && p.badge ? p.badge() : '');

  nav.append(
    tool('plus', t('prism.addInstance'), () => import('../pages/instances.js').then((m) => m.openCreateInstance())),
    tool('folder', t('prism.folders'), folderMenu, { drop: true }),
    tool('settings', t('nav.settings'), go('settings'), { checked: cur === 'settings' }),
    sep()
  );
  const extra = [...ctx.pages('main'), ...ctx.pages('more')].filter((p) => !['home', 'settings', 'accounts'].includes(p.id));
  // The instance list is the main view here, so the separate list page is not shown.
  for (const p of extra) nav.append(tool(p.icon || 'puzzle', titleOf(p), go(p.id), { checked: cur === p.id, badge: badgeOf(p) }));
}

/** Account button menu: switch account or open account management. */
export function prismAccountMenu(anchor) {
  const items = store.accounts.map((a) => ({
    label: a.name,
    icon: a.id === store.selectedAccount ? 'check' : 'user',
    onClick: () => invoke('accounts:select', a.id).catch((err) => toast(errorMessage(err), 'error')),
  }));
  if (items.length) items.push('-');
  items.push({ label: t('prism.manageAccounts'), icon: 'users', onClick: () => navigate('accounts') });
  menu(anchor, items, { gap: 2 });
}

export function installPrismLayout() {
  setLayoutNav('prism', prismNav);
}
