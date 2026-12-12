import { h, html, esc } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { setActions } from '../router.js';
import { toast, menu, confirmDialog, toggle, errorMessage, emptyState, promptDialog } from '../ui.js';

let needsReload = false;
const PERM_ICON = { fs: 'hardDrive', process: 'terminal', network: 'globe', ui: 'monitor', system: 'cpu', all: 'shield' };

function pluginIcon(p) {
  const el = h('div', { class: 'plugin-icon' });
  if (p.icon) {
    const img = h('img', { src: p.icon, alt: '' });
    img.onerror = () => {
      el.innerHTML = '';
      el.textContent = (p.name || p.id || '?').slice(0, 1).toUpperCase();
    };
    el.append(img);
  } else el.textContent = (p.name || p.id || '?').slice(0, 1).toUpperCase();
  return el;
}

function reloadBanner(container) {
  if (!needsReload) return;
  container.prepend(
    h(
      'div',
      { class: 'banner' },
      html(icon('refresh')),
      h('div', { class: 'grow' }, t('plugins.reloadHint')),
      h('button', { class: 'btn sm primary', onclick: () => invoke('window:reload') }, t('plugins.reloadNow'))
    )
  );
}

/** Confirm installation of a plugin with a clear privilege warning. */
export function confirmInstall(manifest, fromMarket) {
  const perms = manifest.permissions && manifest.permissions.length ? manifest.permissions : ['all'];
  const list = h('div', { class: 'permission-list' });
  for (const p of perms) list.append(h('div', { class: 'perm' }, html(icon(PERM_ICON[p] || 'shield')), t(`perm.${p}`) !== `perm.${p}` ? t(`perm.${p}`) : p));
  const details = h(
    'div',
    {},
    h('div', { class: 'row', style: { marginTop: '16px' } }, pluginIcon(manifest), h('div', {}, h('div', { style: { fontWeight: 700, fontSize: '15px' } }, `${manifest.name} ${manifest.version}`), h('div', { class: 'small faint' }, manifest.author || manifest.id))),
    manifest.description ? h('p', { class: 'muted', style: { lineHeight: '1.6' } }, manifest.description) : null,
    list,
    h('div', { class: 'banner warn', style: { marginBottom: 0 } }, html(icon('alert')), h('div', { class: 'small' }, t('plugins.privilegeWarning')))
  );
  return confirmDialog({
    title: manifest.installed ? t('plugins.updateTitle') : t('plugins.installTitle'),
    message: fromMarket ? t('plugins.installFromMarketMsg') : t('plugins.installLocalMsg'),
    okText: manifest.installed ? t('plugins.update') : t('plugins.install'),
    details,
  });
}

export async function installLocalFile(file) {
  try {
    const manifest = await invoke('plugins:inspect', file);
    if (!(await confirmInstall(manifest, false))) return;
    const info = await invoke('plugins:install', file);
    if (info.hasRenderer) needsReload = true;
    toast(t('plugins.installed', { name: info.name }), 'success');
    store.emit('plugins');
  } catch (err) {
    toast(errorMessage(err), 'error');
  }
}

export function renderPlugins(el, params = {}) {
  let tab = params.tab || 'installed';
  const tabs = h('div', { class: 'tabs' });
  const body = h('div');
  el.append(tabs, body);

  setActions(
    h('button', { class: 'btn', onclick: () => invoke('plugins:openFolder') }, html(icon('folder')), t('plugins.openFolder')),
    h(
      'button',
      {
        class: 'btn primary',
        onclick: async (e) => {
          menu(e.currentTarget, [
            {
              label: t('plugins.fromFile'),
              icon: 'upload',
              onClick: async () => {
                const f = await invoke('plugins:pickFile');
                if (f) installLocalFile(f);
              },
            },
            {
              label: t('plugins.fromFolder'),
              icon: 'folder',
              onClick: async () => {
                const f = await invoke('plugins:pickFolder');
                if (f) installLocalFile(f);
              },
            },
          ]);
        },
      },
      html(icon('plus')),
      t('plugins.installLocal')
    )
  );

  const renderTabs = () => {
    tabs.innerHTML = '';
    for (const [id, ic, label] of [
      ['installed', 'puzzle', t('plugins.tabInstalled')],
      ['market', 'store', t('plugins.tabMarket')],
      ['sources', 'link', t('plugins.tabSources')],
    ]) {
      tabs.append(
        h(
          'button',
          {
            class: tab === id ? 'active' : '',
            onclick: () => {
              tab = id;
              renderTabs();
              renderBody();
            },
          },
          html(icon(ic)),
          label
        )
      );
    }
  };

  const renderBody = () => {
    body.innerHTML = '';
    if (tab === 'installed') renderInstalled(body);
    else if (tab === 'market') renderMarket(body);
    else renderSources(body);
  };

  renderTabs();
  renderBody();
  const off = store.on('plugins', () => tab === 'installed' && renderBody());
  return off;
}

/* ---------------- installed ---------------- */
async function renderInstalled(body) {
  const drop = h(
    'div',
    { class: 'drop-zone' },
    html(`<div class="qi">${icon('upload')}</div>`),
    h('div', { class: 'grow' }, h('div', { style: { fontWeight: 700 } }, t('plugins.dropTitle')), h('div', { class: 'small faint', style: { marginTop: '3px' } }, t('plugins.dropDesc')))
  );
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (!f) return;
    const p = window.oc.pathForFile(f) || f.path;
    if (p) installLocalFile(p);
  });

  const list = h('div', { class: 'grid' });
  body.append(drop, list);
  reloadBanner(body);
  let plugins = [];
  try {
    plugins = await invoke('plugins:list');
  } catch (err) {
    list.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    return;
  }
  if (!plugins.length) {
    list.append(
      emptyState(
        'puzzle',
        t('plugins.none'),
        t('plugins.noneDesc'),
        h('button', { class: 'btn primary', onclick: () => document.querySelector('.tabs button:nth-child(2)').click() }, html(icon('store')), t('plugins.browseMarket'))
      )
    );
    return;
  }
  for (const p of plugins) list.append(installedCard(p));
}

function statusBadge(p) {
  const map = {
    active: ['accent', 'plugins.active'],
    disabled: ['', 'plugins.disabled'],
    error: ['danger', 'plugins.error'],
    incompatible: ['warn', 'plugins.incompatible'],
    inactive: ['', 'plugins.inactive'],
  };
  const [cls, key] = map[p.status] || map.inactive;
  return html(`<span class="badge ${cls}">${esc(t(key))}</span>`);
}

function installedCard(p) {
  const card = h('div', { class: 'card plugin-card' });
  const info = h(
    'div',
    { class: 'grow' },
    h(
      'div',
      { class: 'plugin-title' },
      h('span', { class: 'name' }, p.name),
      h('span', { class: 'ver' }, `v${p.version}`),
      ['error', 'incompatible'].includes(p.status) ? statusBadge(p) : null
    ),
    h('div', { class: 'plugin-desc' }, p.description || t('plugins.noDescription')),
    h(
      'div',
      { class: 'plugin-meta' },
      html(`<span>${icon('user')}${esc(p.author || t('plugins.unknownAuthor'))}</span>`),
      p.builtin
        ? html(`<span>${icon('box')}${esc(t('plugins.builtin'))}</span>`)
        : html(`<span>${icon(p.source === 'market' ? 'store' : 'hardDrive')}${esc(p.source === 'market' ? t('plugins.fromMarket') : t('plugins.fromLocal'))}</span>`),
      html(`<span class="mono">${esc(p.id)}</span>`),
      p.hasMain ? html(`<span class="warn-text" title="${esc(t('plugins.fullAccessTip'))}">${icon('shield')}${esc(t('plugins.fullAccess'))}</span>`) : null
    ),
    p.error ? h('div', { class: 'plugin-error' }, p.error) : null
  );
  const actions = h(
    'div',
    { class: 'plugin-actions' },
    toggle(p.enabled, async (v) => {
      try {
        const r = await invoke('plugins:setEnabled', p.id, v);
        if (p.hasRenderer) needsReload = true;
        toast(v ? t('plugins.enabledToast', { name: p.name }) : t('plugins.disabledToast', { name: p.name }), 'success');
        store.emit('plugins', r);
      } catch (err) {
        toast(errorMessage(err), 'error');
      }
    }),
    h('button', {
      class: 'btn sm ghost icon-only',
      html: icon('more'),
      onclick: (e) =>
        menu(e.currentTarget, [
          {
            label: t('plugins.reload'),
            icon: 'refresh',
            onClick: async () => {
              await invoke('plugins:reload', p.id);
              if (p.hasRenderer) needsReload = true;
              store.emit('plugins');
              toast(t('plugins.reloaded'), 'success');
            },
          },
          { label: t('plugins.openPluginFolder'), icon: 'folder', onClick: () => invoke('plugins:openFolder', p.id) },
          p.homepage ? { label: t('plugins.homepage'), icon: 'external', onClick: () => invoke('shell:openExternal', p.homepage) } : null,
          p.builtin ? null : '-',
          p.builtin ? null : {
            label: t('plugins.uninstall'),
            icon: 'trash',
            danger: true,
            onClick: async () => {
              const ok = await confirmDialog({ title: t('plugins.uninstallTitle'), message: t('plugins.uninstallMsg', { name: p.name }), okText: t('plugins.uninstall'), danger: true });
              if (!ok) return;
              await invoke('plugins:uninstall', p.id);
              if (p.hasRenderer) needsReload = true;
              toast(t('plugins.uninstalled', { name: p.name }), 'success');
              store.emit('plugins');
            },
          },
        ].filter(Boolean)),
    })
  );
  card.append(pluginIcon(p), info, actions);
  return card;
}

/* ---------------- market ---------------- */
async function renderMarket(body) {
  let query = '';
  let data = null;
  const search = h('input', { class: 'input', placeholder: t('plugins.searchMarket') });
  const refreshBtn = h('button', { class: 'btn', onclick: () => load(true) }, html(icon('refresh')), t('common.refresh'));
  const status = h('span', { class: 'small faint' });
  const list = h('div', { class: 'grid' });
  search.addEventListener('input', () => {
    query = search.value.toLowerCase();
    draw();
  });
  body.append(h('div', { class: 'toolbar' }, h('div', { class: 'input-icon' }, html(icon('search')), search), refreshBtn, h('div', { class: 'grow' }), status), list);
  reloadBanner(body);

  function draw() {
    list.innerHTML = '';
    if (!data) return;
    const failed = data.sources.filter((s) => !s.ok);
    if (failed.length) {
      list.append(
        h('div', { class: 'banner warn' }, html(icon('wifiOff')), h('div', { class: 'grow small' }, t('plugins.sourcesFailed', { names: failed.map((s) => s.name).join(', ') })))
      );
    }
    const items = data.plugins.filter(
      (p) => !query || p.name.toLowerCase().includes(query) || (p.description || '').toLowerCase().includes(query) || (p.tags || []).some((tg) => tg.toLowerCase().includes(query))
    );
    if (!items.length) {
      list.append(emptyState('store', t('plugins.marketEmpty'), t('plugins.marketEmptyDesc')));
      return;
    }
    for (const p of items) list.append(marketCard(p, () => load(true)));
  }

  async function load(force) {
    list.innerHTML = '';
    list.append(h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));
    status.textContent = '';
    try {
      data = await invoke('sources:market', !!force);
      status.textContent = t('plugins.marketStatus', { n: data.plugins.length, s: data.sources.filter((s) => s.ok).length });
      draw();
    } catch (err) {
      list.innerHTML = '';
      list.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    }
  }
  load(false);
}

function marketCard(p, reload) {
  const card = h('div', { class: 'card plugin-card' });
  let btn;
  if (p.state === 'installed') btn = h('button', { class: 'btn sm', disabled: true }, html(icon('check')), t('plugins.installedState'));
  else
    btn = h(
      'button',
      {
        class: `btn sm ${p.state === 'update' ? '' : 'primary'}`,
        onclick: async () => {
          const ok = await confirmInstall({ ...p, installed: p.installedVersion }, true);
          if (!ok) return;
          btn.disabled = true;
          btn.innerHTML = `<span class="spinner"></span>${esc(t('plugins.installing'))}`;
          try {
            const info = await invoke('sources:install', p);
            if (info.hasRenderer) needsReload = true;
            toast(t('plugins.installed', { name: info.name }), 'success');
            store.emit('plugins');
            reload();
          } catch (err) {
            toast(errorMessage(err), 'error');
            btn.disabled = false;
            btn.textContent = t('plugins.install');
          }
        },
      },
      html(icon(p.state === 'update' ? 'refresh' : 'download')),
      p.state === 'update' ? t('plugins.updateTo', { v: p.version }) : t('plugins.install')
    );
  card.append(
    pluginIcon(p),
    h(
      'div',
      { class: 'grow' },
      h('div', { class: 'plugin-title' }, h('span', { class: 'name' }, p.name), h('span', { class: 'ver' }, `v${p.version}`), (p.tags || []).length ? h('span', { class: 'ver' }, p.tags.slice(0, 3).join(' · ')) : null),
      h('div', { class: 'plugin-desc' }, p.description || t('plugins.noDescription')),
      h(
        'div',
        { class: 'plugin-meta' },
        html(`<span>${icon('user')}${esc(p.author || t('plugins.unknownAuthor'))}</span>`),
        html(`<span>${icon('link')}${esc(p.sourceName)}</span>`),
        p.sha256 ? html(`<span>${icon('shield')}${esc(t('plugins.verified'))}</span>`) : null
      )
    ),
    h('div', { class: 'plugin-actions' }, p.homepage ? h('button', { class: 'btn sm ghost icon-only', html: icon('external'), onclick: () => invoke('shell:openExternal', p.homepage) }) : null, btn)
  );
  return card;
}

/* ---------------- sources ---------------- */
async function renderSources(body) {
  const listCard = h('div', { class: 'card', style: { padding: 0 } });
  body.append(
    h(
      'div',
      { class: 'banner' },
      html(icon('info')),
      h('div', { class: 'grow small' }, t('plugins.sourcesHint')),
      h(
        'button',
        {
          class: 'btn sm primary',
          onclick: async () => {
            const url = await promptDialog({ title: t('plugins.addSource'), label: t('plugins.sourceUrl'), placeholder: 'https://example.com/opencraft/index.json', hint: t('plugins.sourceUrlHint'), okText: t('common.add') });
            if (!url) return;
            try {
              const r = await invoke('sources:add', url);
              toast(t('plugins.sourceAdded', { name: r.name }), 'success');
              draw();
            } catch (err) {
              toast(errorMessage(err), 'error');
            }
          },
        },
        html(icon('plus')),
        t('plugins.addSource')
      )
    ),
    listCard
  );

  async function draw() {
    listCard.innerHTML = '';
    listCard.append(h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));
    let market;
    try {
      market = await invoke('sources:market', true);
    } catch (err) {
      listCard.innerHTML = '';
      listCard.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
      return;
    }
    listCard.innerHTML = '';
    if (!market.sources.length) listCard.append(emptyState('link', t('plugins.noSources')));
    const cfg = await invoke('sources:list');
    for (const s of market.sources) {
      const builtin = (cfg.find((c) => c.url === s.url) || {}).builtin;
      listCard.append(
        h(
          'div',
          { class: 'source-item' },
          h('span', { class: `source-dot ${s.ok ? '' : 'err'}` }),
          h(
            'div',
            { class: 'grow' },
            h('div', { class: 'row' }, h('span', { style: { fontWeight: 700 } }, s.name), builtin ? html(`<span class="badge">${esc(t('plugins.builtin'))}</span>`) : null),
            h('div', { class: 'small faint mono ellipsis', style: { marginTop: '3px' } }, s.url),
            !s.ok ? h('div', { class: 'small', style: { color: 'var(--danger)', marginTop: '4px' } }, s.error) : null
          ),
          h('span', { class: 'badge' }, t('plugins.pluginCount', { n: s.count })),
          h('button', {
            class: 'btn sm ghost icon-only danger',
            html: icon('trash'),
            title: t('common.remove'),
            onclick: async () => {
              const ok = await confirmDialog({ title: t('plugins.removeSource'), message: t('plugins.removeSourceMsg', { name: s.name }), danger: true, okText: t('common.remove') });
              if (!ok) return;
              await invoke('sources:remove', s.url);
              draw();
            },
          })
        )
      );
    }
  }
  draw();
}
