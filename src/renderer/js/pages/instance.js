// Instance detail page: content management (mods, packs, saves, screenshots),
// server sync and quick actions.
import { h, html, esc, timeAgo, formatDuration, fmtDate } from '../dom.js';
import { icon } from '../icons.js';
import { blockSvg } from '../blocks.js';
import { t } from '../i18n.js';
import { store, invoke, onEvent } from '../store.js';
import { navigate, sideTabs, subFrame } from '../router.js';
import { toast, menu, confirmDialog, toggle, errorMessage, emptyState, modal } from '../ui.js';
import { launchInstance, loaderName } from '../actions.js';
import { openEditInstance, removeInstance } from './instances.js';
import { renderSyncTab } from './sync.js';
import { openExportDialog, checkUpdates, duplicateInstance, backupSave } from '../instance-tools.js';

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
  let tab = params.tab || sessionStorage.getItem('ocl:instTab') || 'overview';
  if (tab !== 'overview' && !KIND_TABS.some((k) => k[0] === tab)) tab = 'overview';
  document.getElementById('page-title').textContent = inst.name;

  const tabs = sideTabs(
    [
      { id: 'overview', icon: 'info', label: t('instance.overview') },
      { section: t('instance.content') },
      ...KIND_TABS.map(([id, ic, key]) => ({ id, icon: ic, label: t(key) })),
      { section: '' },
      { id: 'back', icon: 'chevronLeft', label: t('instance.back') },
    ],
    tab,
    (id) => {
      if (id === 'back') return navigate('instances');
      tab = id;
      sessionStorage.setItem('ocl:instTab', id);
      tabs.select(id);
      drawBody();
    },
    inst.name
  );
  const { frame, content: body } = subFrame(tabs);
  el.append(frame);

  function overview() {
    const running = store.running.has(inst.id);
    const ln = loaderName(inst.loader);
    body.append(
      h(
        'div',
        { class: 'card inst-overview' },
        html(blockSvg(inst.icon)),
        h(
          'div',
          { class: 'grow' },
          h('div', { class: 'inst-overview-name' }, inst.name),
          h('div', { class: 'small faint' }, [inst.mcVersion, ln || t('instances.vanilla'), `${t('instances.lastPlayed')} ${timeAgo(inst.lastPlayed, t)}`, formatDuration(inst.playTime || 0, t)].join(' · '))
        ),
        h('button', { class: `btn ${running ? 'danger solid' : 'primary'}`, onclick: () => launchInstance(inst.id) }, html(icon(running ? 'stop' : 'play')), running ? t('home.stop') : t('home.play'))
      )
    );
    const act = (ic, label, fn, cls = '') => h('button', { class: `btn ${cls}`, onclick: fn }, html(icon(ic)), label);
    body.append(
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'section-title' }, t('instance.quick')),
        h(
        'div',
        { class: 'inst-actions' },
        act('edit', t('instances.edit'), () => openEditInstance(inst)),
        act('folder', t('instances.openFolder'), () => invoke('instances:openFolder', inst.id)),
        act('download', t('instance.getContent'), () => navigate('download', { instanceId: inst.id, type: 'mod' })),
        act('upload', t('tools.exportTitle'), () => openExportDialog(inst)),
        act('copy', t('tools.duplicate'), () => duplicateInstance(inst)),
        act('terminal', t('instance.exportScript'), () => exportScript(inst)),
        act('refresh', t('instances.repair'), () => invoke('instances:install', inst.id).catch((err) => toast(errorMessage(err), 'error'))),
        act('alert', t('instance.crashReports'), () => invoke('instances:openFolder', inst.id, 'crash-reports')),
        act('trash', t('instances.delete'), async () => (await removeInstance(inst)) && navigate('instances'), 'danger')
        )
      )
    );
  }

  async function drawBody() {
    body.innerHTML = '';
    body.scrollTop = 0;
    if (tab === 'overview') return overview();
    if (tab === 'sync') return renderSyncTab(body, inst);
    const toolbar = h('div', { class: 'toolbar' });
    const listEl = h('div');
    body.append(toolbar, listEl);
    let items = [];
    let query = '';
    const search = h('input', { class: 'input', placeholder: t('instance.filter') });
    search.addEventListener('input', () => ((query = search.value.toLowerCase()), draw()));
    toolbar.append(h('div', { class: 'input-icon grow', style: { maxWidth: '300px' } }, html(icon('search')), search), h('div', { class: 'grow' }));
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
        h('button', { class: 'btn', onclick: () => checkUpdates(inst, tab, reload) }, t('tools.checkUpdates')),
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
              h('div', { class: 'small faint', style: { padding: '6px 4px 2px' } }, fmtDate(it.mtime, true))
            )
          );
        }
        listEl.append(grid);
        return;
      }
      if (tab === 'mods') listEl.append(h('div', { class: 'small faint', style: { margin: '-4px 0 10px' } }, t('instance.modCount', { n: items.length, e: items.filter((i) => i.enabled).length })));
      const box = h('div', { class: 'dl-list' });
      listEl.append(box);
      for (const it of filtered) {
        const m = it.meta || {};
        const ic = h('div', { class: 'dl-icon sm' });
        if (m.icon || it.icon) ic.append(h('img', { src: m.icon || it.icon, style: { imageRendering: 'pixelated' } }));
        else ic.innerHTML = icon(KIND_TABS.find((k) => k[0] === tab)[1]);
        const row = h(
          'div',
          { class: `dl-item file-row ${it.enabled ? '' : 'disabled'}` },
          ic,
          h(
            'div',
            { class: 'dl-body' },
            h('div', { class: 'dl-title' }, h('span', { class: 'name' }, m.name || it.name), h('span', { class: 'dl-tags' }, [m.version, m.loader].filter(Boolean).join(' · '))),
            h('div', { class: 'dl-desc' }, m.description ? m.description.split('\n')[0] : `${it.file}${it.size ? ' · ' + fmtSize(it.size) : ''}`)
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
                ...(tab === 'saves' ? [{ label: t('tools.backup'), icon: 'archive', onClick: () => backupSave(inst, it.file) }, { label: t('tools.openBackups'), icon: 'folder', onClick: () => invoke('instances:openFolder', inst.id, 'backups') }] : []),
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
        box.append(row);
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
