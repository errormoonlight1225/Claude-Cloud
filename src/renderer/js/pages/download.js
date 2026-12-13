import { h, html, esc, fmtDate } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { sideTabs, subFrame } from '../router.js';
import { modal, toast, select, segmented, errorMessage, emptyState } from '../ui.js';
import { openCreateInstance } from './instances.js';
import { blockSvg } from '../blocks.js';

const TYPES = [
  { value: 'mod', icon: 'box', key: 'download.mods' },
  { value: 'modpack', icon: 'layers', key: 'download.modpacks' },
  { value: 'resourcepack', icon: 'palette', key: 'download.resourcepacks' },
  { value: 'shader', icon: 'sun', key: 'download.shaders' },
];

const fmtNum = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));

export function renderDownload(el, params = {}) {
  let active = params.type || sessionStorage.getItem('ocl:download') || 'game';
  const tabs = sideTabs(
    [
      { section: t('download.groupGame') },
      { id: 'game', icon: 'cube', label: 'Minecraft' },
      { section: t('download.groupCommunity') },
      ...TYPES.map((x) => ({ id: x.value, icon: x.icon, label: t(x.key) })),
      { section: '' },
      { id: 'import', icon: 'upload', label: t('download.importPack') },
    ],
    active,
    async (id) => {
      if (id === 'import') {
        const f = await invoke('content:pickMrpack');
        if (f) importPack(f);
        return;
      }
      active = id;
      sessionStorage.setItem('ocl:download', id);
      tabs.select(id);
      draw();
    }
  );
  const { frame, content } = subFrame(tabs);
  el.append(frame);

  const drop = h('div', { class: 'drop-zone', style: { display: 'none' } }, html(`<div class="qi">${icon('upload')}</div>`), h('div', {}, h('div', { style: { fontWeight: 700 } }, t('download.dropPack')), h('div', { class: 'small faint' }, '.mrpack')));
  el.append(drop);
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

  let off = null;
  function draw() {
    if (off) off();
    off = null;
    content.innerHTML = '';
    content.scrollTop = 0;
    if (active === 'game') renderGameVersions(content);
    else off = renderResources(content, active, params);
  }
  draw();
  return () => off && off();
}

function renderGameVersions(root) {
  const state = { filter: 'release', search: '' };
  let manifest = null;
  const search = h('input', { class: 'input', placeholder: t('instances.searchVersion') });
  search.addEventListener('input', () => {
    state.search = search.value.trim();
    drawList();
  });
  const filters = segmented(
    [
      { value: 'release', label: t('instances.release') },
      { value: 'snapshot', label: t('instances.snapshot') },
      { value: 'old', label: t('instances.old') },
    ],
    state.filter,
    (v) => {
      state.filter = v;
      drawList();
    }
  );
  const latest = h('div', { class: 'card dl-latest' });
  const list = h('div', { class: 'card dl-versions' }, h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));
  // PCL lists the versions as collapsible cards per type ("正式版 (n)").
  const folding = document.documentElement.dataset.layout === 'pcl';
  const open = new Set();
  const searchBox = h('div', { class: 'input-icon grow', style: { minWidth: '200px' } }, html(icon('search')), search);
  if (folding) root.append(latest, h('div', { class: 'toolbar' }, searchBox), list);
  else root.append(latest, h('div', { class: 'toolbar' }, filters, searchBox), list);
  if (folding) list.className = 'dl-folds';

  const row = (v, tag) =>
    h(
      'div',
      { class: 'dl-version', onclick: () => openCreateInstance({ version: v.id, filter: v.type === 'snapshot' ? 'snapshot' : v.type === 'release' ? 'release' : 'old' }) },
      html(`<span class="dl-vicon">${blockSvg(v.type === 'release' ? 'grass' : v.type === 'snapshot' ? 'dirt' : 'stone')}</span>`),
      h('div', { class: 'grow' }, h('div', { class: 'dl-vid' }, v.id, tag ? html(` <span class="badge accent">${esc(tag)}</span>`) : null, manifest.installed.has(v.id) ? html(` <span class="badge">${esc(t('instances.installed'))}</span>`) : null), h('div', { class: 'small faint' }, fmtDate(v.releaseTime))),
      html(`<span class="dl-go">${icon('download')}</span>`)
    );

  function drawLatest() {
    latest.innerHTML = '';
    latest.append(h('div', { class: 'section-title' }, t('download.latest')));
    const rel = manifest.versions.find((v) => v.id === manifest.latest.release);
    const snap = manifest.versions.find((v) => v.id === manifest.latest.snapshot);
    if (rel) latest.append(row(rel, t('instances.release')));
    if (snap && snap !== rel) latest.append(row(snap, t('instances.snapshot')));
  }

  function drawFolds() {
    list.innerHTML = '';
    const kinds = [
      ['release', t('instances.release'), (v) => v.type === 'release'],
      ['snapshot', t('instances.snapshot'), (v) => v.type === 'snapshot'],
      ['old', t('instances.old'), (v) => v.type === 'old_beta' || v.type === 'old_alpha'],
    ];
    for (const [k, label, test] of kinds) {
      let vs = manifest.versions.filter(test);
      if (state.search) vs = vs.filter((v) => v.id.includes(state.search));
      if (state.search && !vs.length) continue;
      const isOpen = open.has(k) || (!!state.search && vs.length > 0);
      const card = h('div', { class: `card dl-fold ${isOpen ? 'open' : ''}` });
      card.append(
        h(
          'button',
          {
            class: 'dl-fold-head',
            onclick: () => {
              if (open.has(k)) open.delete(k);
              else open.add(k);
              drawFolds();
            },
          },
          h('span', { class: 'grow' }, `${label} (${vs.length})`),
          html(icon('chevronDown'))
        )
      );
      if (isOpen) {
        const body = h('div', { class: 'dl-fold-body' });
        for (const v of vs.slice(0, 300)) body.append(row(v));
        card.append(body);
      }
      list.append(card);
    }
    if (!list.children.length) list.append(h('div', { class: 'card empty small' }, t('instances.noVersions')));
  }

  function drawList() {
    if (!manifest) return;
    if (folding) return drawFolds();
    list.innerHTML = '';
    let vs = manifest.versions;
    if (state.filter === 'release') vs = vs.filter((v) => v.type === 'release');
    else if (state.filter === 'snapshot') vs = vs.filter((v) => v.type === 'snapshot');
    else vs = vs.filter((v) => v.type === 'old_beta' || v.type === 'old_alpha');
    if (state.search) vs = vs.filter((v) => v.id.includes(state.search));
    if (!vs.length) return list.append(h('div', { class: 'empty small' }, t('instances.noVersions')));
    for (const v of vs.slice(0, 300)) list.append(row(v));
  }

  Promise.all([invoke('versions:manifest'), invoke('versions:installed')])
    .then(([man, installed]) => {
      manifest = { ...man, installed: new Set(installed.map((v) => v.id)) };
      drawLatest();
      drawList();
    })
    .catch((err) => {
      latest.remove();
      list.innerHTML = '';
      list.append(emptyState('wifiOff', t('instances.manifestFailed'), errorMessage(err)));
    });
}

function renderResources(el, type, params) {
  const state = {
    type,
    query: '',
    instanceId: params.instanceId || (store.selectedInstance() || {}).id || null,
    offset: 0,
    sort: 'relevance',
  };
  const inst = () => store.instances.find((i) => i.id === state.instanceId) || null;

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
  sortSel.style.width = '130px';
  const info = h('div', { class: 'small faint', style: { margin: '-4px 0 10px' } });
  const list = h('div', { class: 'dl-list' });
  const pager = h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '14px' } });

  el.append(h('div', { class: 'toolbar' }, h('div', { class: 'input-icon grow', style: { minWidth: '200px' } }, html(icon('search')), search), instWrap, sortSel), info, list, pager);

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
    s.style.width = '260px';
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
    const iconEl = h('div', { class: 'dl-icon' });
    if (hit.icon) iconEl.append(h('img', { src: hit.icon, alt: '', loading: 'lazy' }));
    else iconEl.textContent = hit.title.slice(0, 1);
    return h(
      'div',
      { class: 'dl-item', onclick: () => openVersions(hit) },
      iconEl,
      h(
        'div',
        { class: 'dl-body' },
        h('div', { class: 'dl-title' }, h('span', { class: 'name' }, hit.title), h('span', { class: 'dl-tags' }, hit.categories.slice(0, 3).join(' · '))),
        h('div', { class: 'dl-desc' }, hit.description),
        h(
          'div',
          { class: 'dl-meta' },
          html(`<span>${icon('user')}${esc(hit.author)}</span>`),
          html(`<span>${icon('download')}${fmtNum(hit.downloads)}</span>`),
          html(`<span>${icon('clock')}${fmtDate(hit.updated)}</span>`)
        )
      )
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
            h('div', { class: 'grow' }, h('div', { style: { fontWeight: 650 } }, v.name || v.number), h('div', { class: 'small faint ellipsis' }, `${v.gameVersions.slice(-4).join(', ')} · ${v.loaders.join(', ')} · ${fmtDate(v.date)}`)),
            btn
          )
        );
      }
    } catch (err) {
      box.innerHTML = '';
      box.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    }
  }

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
