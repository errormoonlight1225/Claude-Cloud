import { h, html, esc } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { setActions } from '../router.js';
import { modal, toast, select, segmented, errorMessage, emptyState } from '../ui.js';
import { openCreateInstance } from './instances.js';

const TYPES = [
  { value: 'mod', icon: 'box', key: 'download.mods' },
  { value: 'modpack', icon: 'layers', key: 'download.modpacks' },
  { value: 'resourcepack', icon: 'palette', key: 'download.resourcepacks' },
  { value: 'shader', icon: 'sun', key: 'download.shaders' },
];

const fmtNum = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));

export function renderDownload(el, params = {}) {
  const state = {
    type: params.type || 'mod',
    query: '',
    instanceId: params.instanceId || (store.selectedInstance() || {}).id || null,
    offset: 0,
    sort: 'relevance',
  };
  const inst = () => store.instances.find((i) => i.id === state.instanceId) || null;

  setActions(
    h('button', { class: 'btn', onclick: () => openCreateInstance() }, html(icon('cube')), t('download.gameVersion')),
    h(
      'button',
      {
        class: 'btn primary',
        onclick: async () => {
          const f = await invoke('content:pickMrpack');
          if (f) importPack(f);
        },
      },
      html(icon('upload')),
      t('download.importPack')
    )
  );

  const typeSeg = h('div');
  const search = h('input', { class: 'input', placeholder: t('download.search') });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.query = search.value.trim();
      state.offset = 0;
      load();
    }, 350);
  });
  const instWrap = h('div');
  const sortSel = select(
    [
      { value: 'relevance', label: t('download.sortRelevance') },
      { value: 'downloads', label: t('download.sortDownloads') },
      { value: 'updated', label: t('download.sortUpdated') },
      { value: 'newest', label: t('download.sortNewest') },
    ],
    state.sort,
    (v) => {
      state.sort = v;
      state.offset = 0;
      load();
    }
  );
  sortSel.style.width = '150px';
  const info = h('div', { class: 'small faint', style: { margin: '-6px 0 12px' } });
  const list = h('div', { class: 'grid' });
  const pager = h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '16px' } });

  const drop = h('div', { class: 'drop-zone', style: { display: 'none' } }, html(`<div class="qi">${icon('upload')}</div>`), h('div', {}, h('div', { style: { fontWeight: 700 } }, t('download.dropPack')), h('div', { class: 'small faint' }, '.mrpack')));
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.style.display = '';
    drop.classList.add('over');
  });
  el.addEventListener('dragleave', (e) => {
    if (!el.contains(e.relatedTarget)) drop.style.display = 'none';
  });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.style.display = 'none';
    const f = e.dataTransfer.files[0];
    const p = f && (window.oc.pathForFile(f) || f.path);
    if (p) importPack(p);
  });

  el.append(drop, h('div', { class: 'toolbar' }, typeSeg), h('div', { class: 'toolbar' }, h('div', { class: 'input-icon grow', style: { minWidth: '220px' } }, html(icon('search')), search), instWrap, sortSel), info, list, pager);

  function drawType() {
    typeSeg.innerHTML = '';
    typeSeg.append(
      segmented(
        TYPES.map((x) => ({ value: x.value, label: t(x.key), icon: x.icon })),
        state.type,
        (v) => {
          state.type = v;
          state.offset = 0;
          drawInst();
          load();
        }
      )
    );
  }

  function drawInst() {
    instWrap.innerHTML = '';
    if (state.type === 'modpack') return;
    if (!store.instances.length) return;
    const s = select(
      store.instances.map((i) => ({ value: i.id, label: `${t('download.installTo')} ${i.name} (${i.mcVersion}${i.loader ? ' ' + i.loader.type : ''})` })),
      state.instanceId,
      (v) => {
        state.instanceId = v;
        state.offset = 0;
        load();
      }
    );
    s.style.width = '280px';
    instWrap.append(s);
  }

  async function load() {
    list.innerHTML = '';
    pager.innerHTML = '';
    list.append(h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));
    const i = inst();
    const filterByInstance = state.type !== 'modpack' && i;
    try {
      const r = await invoke('content:search', {
        query: state.query,
        type: state.type,
        gameVersion: filterByInstance ? i.mcVersion : null,
        loader: filterByInstance && i.loader ? i.loader.type : null,
        offset: state.offset,
        limit: 20,
        sort: state.sort,
      });
      list.innerHTML = '';
      info.textContent = t('download.results', { n: r.total }) + (filterByInstance ? ` · ${t('download.filtered', { v: i.mcVersion, l: i.loader ? i.loader.type : t('instances.vanilla') })}` : '');
      if (!r.hits.length) list.append(emptyState('search', t('download.noResults')));
      for (const hit of r.hits) list.append(card(hit));
      if (r.total > 20) {
        const page = Math.floor(state.offset / 20) + 1;
        const pages = Math.ceil(Math.min(r.total, 10000) / 20);
        pager.append(
          h('button', { class: 'btn sm', disabled: page <= 1, onclick: () => ((state.offset -= 20), load(), document.getElementById('page-host').scrollTo({ top: 0 })) }, '‹'),
          h('span', { class: 'small muted' }, `${page} / ${pages}`),
          h('button', { class: 'btn sm', disabled: page >= pages, onclick: () => ((state.offset += 20), load(), document.getElementById('page-host').scrollTo({ top: 0 })) }, '›')
        );
      }
    } catch (err) {
      list.innerHTML = '';
      list.append(emptyState('wifiOff', t('download.failed'), errorMessage(err)));
    }
  }

  function card(hit) {
    const iconEl = h('div', { class: 'plugin-icon' });
    if (hit.icon) iconEl.append(h('img', { src: hit.icon, alt: '', loading: 'lazy' }));
    else iconEl.textContent = hit.title.slice(0, 1);
    return h(
      'div',
      { class: 'card plugin-card', style: { cursor: 'pointer' }, onclick: () => openVersions(hit) },
      iconEl,
      h(
        'div',
        { class: 'grow' },
        h('div', { class: 'plugin-title' }, h('span', { class: 'name' }, hit.title), ...hit.categories.slice(0, 4).map((c) => html(`<span class="badge">${esc(c)}</span>`))),
        h('div', { class: 'plugin-desc' }, hit.description),
        h(
          'div',
          { class: 'plugin-meta' },
          html(`<span>${icon('user')}${esc(hit.author)}</span>`),
          html(`<span>${icon('download')}${fmtNum(hit.downloads)}</span>`),
          html(`<span>${icon('clock')}${new Date(hit.updated).toLocaleDateString()}</span>`)
        )
      ),
      h('div', { class: 'plugin-actions' }, h('button', { class: 'btn sm primary', onclick: (e) => (e.stopPropagation(), openVersions(hit)) }, html(icon('download')), t('download.install')))
    );
  }

  async function openVersions(hit) {
    const i = inst();
    const box = h('div', { class: 'grid', style: { gap: '8px' } }, h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));
    const onlyCompat = state.type !== 'modpack' && i;
    const m = modal({ title: hit.title, wide: true, body: h('div', {}, h('p', { class: 'muted', style: { marginTop: 0, lineHeight: 1.6 } }, hit.description), box) });
    try {
      const vers = await invoke('content:versions', hit.id, {
        gameVersion: onlyCompat ? i.mcVersion : null,
        loader: onlyCompat && i.loader ? i.loader.type : null,
        type: state.type,
      });
      box.innerHTML = '';
      if (!vers.length) box.append(emptyState('alert', t('download.noCompatible'), onlyCompat ? t('download.filtered', { v: i.mcVersion, l: i.loader ? i.loader.type : t('instances.vanilla') }) : ''));
      for (const v of vers.slice(0, 60)) {
        const btn = h(
          'button',
          {
            class: 'btn sm primary',
            onclick: async () => {
              btn.disabled = true;
              btn.innerHTML = `<span class="spinner"></span>`;
              try {
                if (state.type === 'modpack') {
                  const file = v.files.find((f) => f.primary) || v.files[0];
                  await importPack(file.url, hit.title);
                } else {
                  if (!i) throw new Error(t('download.needInstance'));
                  const files = await invoke('content:install', i.id, v, state.type);
                  toast(t('download.installedTo', { n: files.length, name: i.name }), 'success');
                }
                m.close();
              } catch (err) {
                toast(errorMessage(err), 'error');
                btn.disabled = false;
                btn.textContent = t('download.install');
              }
            },
          },
          t('download.install')
        );
        box.append(
          h(
            'div',
            { class: 'recent-item', style: { background: 'var(--bg)' } },
            html(`<span class="badge ${v.type === 'release' ? 'accent' : v.type === 'beta' ? 'warn' : 'danger'}">${esc(v.type)}</span>`),
            h('div', { class: 'grow' }, h('div', { style: { fontWeight: 650 } }, v.name || v.number), h('div', { class: 'small faint ellipsis' }, `${v.gameVersions.slice(-4).join(', ')} · ${v.loaders.join(', ')} · ${new Date(v.date).toLocaleDateString()}`)),
            btn
          )
        );
      }
    } catch (err) {
      box.innerHTML = '';
      box.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    }
  }

  drawType();
  drawInst();
  load();
  return store.on('instances', drawInst);
}

export async function importPack(source, name) {
  try {
    toast(t('download.importing'), 'info');
    const inst = await invoke('content:importMrpack', source, name || null);
    await invoke('config:set', 'selectedInstance', inst.id);
    toast(t('download.imported', { name: inst.name }), 'success');
  } catch (err) {
    toast(errorMessage(err), 'error');
  }
}
