// Instance detail page: content management (mods, packs, saves, screenshots),
// server sync and quick actions.
import { h, html, esc, timeAgo, formatDuration } from '../dom.js';
import { icon } from '../icons.js';
import { blockSvg, BLOCK_TINT } from '../blocks.js';
import { t } from '../i18n.js';
import { store, invoke, onEvent } from '../store.js';
import { navigate, setActions } from '../router.js';
import { toast, menu, confirmDialog, toggle, errorMessage, emptyState, modal } from '../ui.js';
import { launchInstance, loaderName } from '../actions.js';
import { openEditInstance } from './instances.js';
import { renderSyncTab } from './sync.js';

const KIND_TABS = [
  ['mods', 'box', 'instance.mods'],
  ['resourcepacks', 'palette', 'instance.resourcepacks'],
  ['shaderpacks', 'sun', 'instance.shaderpacks'],
  ['saves', 'globe', 'instance.saves'],
  ['screenshots', 'monitor', 'instance.screenshots'],
  ['sync', 'refresh', 'instance.sync'],
];

const fmtSize = (n) => (n == null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function renderInstance(el, params = {}) {
  const inst = store.instances.find((i) => i.id === params.id);
  if (!inst) {
    el.append(emptyState('cube', t('instances.noMatch')));
    return;
  }
  let tab = params.tab || 'mods';
  document.getElementById('page-title').textContent = inst.name;
  setActions(
    h('button', { class: 'btn', onclick: () => navigate('instances') }, '‹ ', t('nav.instances')),
    h('button', { class: 'btn', onclick: () => navigate('download', { instanceId: inst.id }) }, html(icon('download')), t('instance.getContent'))
  );

  const tint = BLOCK_TINT[inst.icon] || BLOCK_TINT.grass;
  const running = store.running.has(inst.id);
  const header = h(
    'div',
    { class: 'card', style: { display: 'flex', gap: '18px', alignItems: 'center', background: `radial-gradient(circle at 60px 50%, ${tint[0]}66, transparent 260px), var(--bg-elev)` } },
    html(blockSvg(inst.icon, 'lg')),
    h(
      'div',
      { class: 'grow' },
      h('div', { style: { fontSize: '22px', fontWeight: 800 } }, inst.name),
      h(
        'div',
        { class: 'inst-tags' },
        html(`<span class="badge">${esc(inst.mcVersion)}</span>`),
        loaderName(inst.loader) ? html(`<span class="badge info">${esc(loaderName(inst.loader))}</span>`) : html(`<span class="badge">${esc(t('instances.vanilla'))}</span>`),
        html(`<span class="badge">${icon('clock')}${esc(timeAgo(inst.lastPlayed, t))}</span>`),
        html(`<span class="badge">${esc(formatDuration(inst.playTime || 0, t))}</span>`)
      )
    ),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => invoke('instances:openFolder', inst.id) }, html(icon('folder')), t('instances.openFolder')),
      h('button', { class: 'btn', onclick: () => openEditInstance(inst) }, html(icon('edit')), t('instances.edit')),
      h('button', {
        class: 'btn icon-only',
        html: icon('more'),
        onclick: (e) =>
          menu(e.currentTarget, [
            { label: t('instance.exportScript'), icon: 'terminal', onClick: () => exportScript(inst) },
            { label: t('instances.repair'), icon: 'refresh', onClick: () => invoke('instances:install', inst.id).catch((err) => toast(errorMessage(err), 'error')) },
            { label: t('instance.crashReports'), icon: 'alert', onClick: () => invoke('instances:openFolder', inst.id, 'crash-reports') },
          ]),
      }),
      h('button', { class: `btn ${running ? 'danger solid' : 'primary'}`, onclick: () => launchInstance(inst.id) }, html(icon(running ? 'stop' : 'play')), running ? t('home.stop') : t('home.play'))
    )
  );

  const tabs = h('div', { class: 'tabs', style: { marginTop: '18px' } });
  const body = h('div');
  el.append(header, tabs, body);

  function drawTabs() {
    tabs.innerHTML = '';
    for (const [id, ic, key] of KIND_TABS) {
      tabs.append(h('button', { class: tab === id ? 'active' : '', onclick: () => ((tab = id), drawTabs(), drawBody()) }, html(icon(ic)), t(key)));
    }
  }

  async function drawBody() {
    body.innerHTML = '';
    if (tab === 'sync') return renderSyncTab(body, inst);
    const toolbar = h('div', { class: 'toolbar' });
    const listEl = h('div', { class: 'grid', style: { gap: '8px' } });
    body.append(toolbar, listEl);
    let items = [];
    let query = '';
    const search = h('input', { class: 'input', placeholder: t('instance.filter') });
    search.addEventListener('input', () => ((query = search.value.toLowerCase()), draw()));
    toolbar.append(h('div', { class: 'input-icon' }, html(icon('search')), search), h('div', { class: 'grow' }));
    if (['mods', 'resourcepacks', 'shaderpacks'].includes(tab)) {
      toolbar.append(
        h('button', {
          class: 'btn',
          onclick: async () => {
            const files = await invoke('local:pick', tab);
            if (files.length) {
              await invoke('local:add', inst.id, tab, files);
              reload();
            }
          },
        }, html(icon('plus')), t('instance.addFiles')),
        h('button', { class: 'btn primary', onclick: () => navigate('download', { instanceId: inst.id, type: { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader' }[tab] }) }, html(icon('download')), t('instance.download'))
      );
    }
    toolbar.append(h('button', { class: 'btn icon-only', html: icon('folder'), title: t('instances.openFolder'), onclick: () => invoke('instances:openFolder', inst.id, tab) }));

    // Drag & drop files into the current folder
    body.addEventListener('dragover', (e) => e.preventDefault());
    body.addEventListener('drop', async (e) => {
      e.preventDefault();
      const files = [...e.dataTransfer.files].map((f) => window.oc.pathForFile(f) || f.path).filter(Boolean);
      if (files.length && tab !== 'saves' && tab !== 'screenshots') {
        await invoke('local:add', inst.id, tab, files);
        reload();
      }
    });

    function draw() {
      listEl.innerHTML = '';
      const filtered = items.filter((it) => !query || it.name.toLowerCase().includes(query) || ((it.meta && it.meta.name) || '').toLowerCase().includes(query));
      if (!filtered.length) {
        listEl.append(emptyState(KIND_TABS.find((k) => k[0] === tab)[1], t('instance.empty'), t('instance.emptyDesc')));
        return;
      }
      if (tab === 'screenshots') {
        const grid = h('div', { class: 'grid cols-3' });
        for (const it of filtered) {
          const src = `oc://instfile/${encodeURIComponent(inst.id)}/screenshots/${encodeURIComponent(it.file)}`;
          grid.append(
            h(
              'div',
              { class: 'card', style: { padding: '6px', cursor: 'zoom-in' }, onclick: () => modal({ title: it.name, wide: true, body: h('img', { src, style: { width: '100%', borderRadius: '10px' } }) }) },
              h('img', { src, loading: 'lazy', style: { width: '100%', aspectRatio: '16/9', objectFit: 'cover', borderRadius: '8px', display: 'block' } }),
              h('div', { class: 'small faint', style: { padding: '6px 4px 2px' } }, new Date(it.mtime).toLocaleString())
            )
          );
        }
        listEl.append(grid);
        return;
      }
      if (tab === 'mods') listEl.append(h('div', { class: 'small faint' }, t('instance.modCount', { n: items.length, e: items.filter((i) => i.enabled).length })));
      for (const it of filtered) {
        const m = it.meta || {};
        const ic = h('div', { class: 'plugin-icon', style: { width: '40px', height: '40px', borderRadius: '10px', fontSize: '16px' } });
        if (m.icon || it.icon) ic.append(h('img', { src: m.icon || it.icon, style: { imageRendering: 'pixelated' } }));
        else ic.innerHTML = icon(KIND_TABS.find((k) => k[0] === tab)[1]);
        const row = h(
          'div',
          { class: 'card plugin-card', style: { padding: '12px 14px', alignItems: 'center', opacity: it.enabled ? 1 : 0.55 } },
          ic,
          h(
            'div',
            { class: 'grow' },
            h('div', { class: 'plugin-title' }, h('span', { class: 'name', style: { fontSize: '14px' } }, m.name || it.name), m.version ? html(`<span class="badge">${esc(m.version)}</span>`) : null, m.loader ? html(`<span class="badge info">${esc(m.loader)}</span>`) : null),
            h('div', { class: 'small faint ellipsis', style: { marginTop: '4px' } }, m.description ? m.description.split('\n')[0] : `${it.file}${it.size ? ' · ' + fmtSize(it.size) : ''}`)
          ),
          tab === 'mods' || tab === 'resourcepacks' || tab === 'shaderpacks'
            ? toggle(it.enabled, async () => {
                await invoke('local:toggle', inst.id, tab, it.file);
                reload();
              })
            : null,
          h('button', {
            class: 'btn sm ghost icon-only',
            html: icon('more'),
            onclick: (e) =>
              menu(e.currentTarget, [
                { label: t('instance.reveal'), icon: 'folder', onClick: () => invoke('local:reveal', inst.id, tab, it.file) },
                '-',
                {
                  label: t('instance.delete'),
                  icon: 'trash',
                  danger: true,
                  onClick: async () => {
                    if (!(await confirmDialog({ title: t('instance.deleteTitle'), message: t('instance.deleteMsg', { name: m.name || it.name }), danger: true, okText: t('instance.delete') }))) return;
                    await invoke('local:remove', inst.id, tab, it.file);
                    reload();
                  },
                },
              ]),
          })
        );
        listEl.append(row);
      }
    }

    async function reload() {
      try {
        items = await invoke('local:list', inst.id, tab);
      } catch (err) {
        items = [];
        toast(errorMessage(err), 'error');
      }
      draw();
    }
    listEl.append(h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));
    reload();
  }

  drawTabs();
  drawBody();
  const off = onEvent('local:changed', (e) => e && e.instanceId === inst.id && tab !== 'sync' && drawBody());
  return off;
}

async function exportScript(inst) {
  try {
    const file = await invoke('game:exportScript', inst.id);
    if (file) toast(t('instance.scriptSaved', { file }), 'success');
  } catch (err) {
    toast(errorMessage(err), 'error');
  }
}
