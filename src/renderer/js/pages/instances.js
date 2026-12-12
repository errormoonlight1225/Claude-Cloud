import { h, html, esc, timeAgo, formatDuration } from '../dom.js';
import { icon } from '../icons.js';
import { blockSvg, BLOCK_TYPES } from '../blocks.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { navigate } from '../router.js';
import { modal, toast, menu, confirmDialog, segmented, select, progressBar, setProgress, toggle, errorMessage, emptyState } from '../ui.js';
import { launchInstance, loaderName } from '../actions.js';
import { currentLayout } from '../theme.js';

export function renderInstances(el, params = {}) {
  if (params.open && store.instances.some((i) => i.id === params.open)) {
    navigate('instance', { id: params.open, tab: params.tab });
    return;
  }
  let query = '';
  const search = h('input', { class: 'input', placeholder: t('instances.search') });
  search.addEventListener('input', () => {
    query = search.value.toLowerCase();
    renderGrid();
  });
  const tiles = currentLayout() === 'prism';
  const grid = h('div', { class: tiles ? 'inst-tiles' : 'inst-list' });
  el.append(
    h(
      'div',
      { class: 'toolbar' },
      h('div', { class: 'input-icon grow', style: { maxWidth: '320px' } }, html(icon('search')), search),
      h('div', { class: 'grow' }),
      h('span', { class: 'faint small' }, t('instances.count', { n: store.instances.length })),
      h('button', { class: 'btn', onclick: () => navigate('download', { type: 'modpack' }) }, html(icon('upload')), t('download.importPack')),
      h('button', { class: 'btn primary', onclick: () => openCreateInstance() }, html(icon('plus')), t('instances.new'))
    ),
    grid
  );

  function instMenu(inst, anchor) {
    menu(anchor, [
      { label: t('instances.details'), icon: 'layers', onClick: () => navigate('instance', { id: inst.id }) },
      { label: t('instances.edit'), icon: 'edit', onClick: () => openEditInstance(inst) },
      { label: t('instances.openFolder'), icon: 'folder', onClick: () => invoke('instances:openFolder', inst.id) },
      { label: t('instances.openMods'), icon: 'box', onClick: () => invoke('instances:openFolder', inst.id, 'mods') },
      { label: t('tools.duplicate'), icon: 'copy', onClick: () => import('../instance-tools.js').then((m) => m.duplicateInstance(inst)) },
      { label: t('tools.exportTitle'), icon: 'upload', onClick: () => import('../instance-tools.js').then((m) => m.openExportDialog(inst)) },
      { label: t('instances.repair'), icon: 'refresh', onClick: () => invoke('instances:install', inst.id).catch((err) => toast(errorMessage(err), 'error')) },
      '-',
      { label: t('instances.delete'), icon: 'trash', danger: true, onClick: () => removeInstance(inst) },
    ]);
  }

  function card(inst) {
    const selected = store.selectedInstance() && store.selectedInstance().id === inst.id;
    const running = store.running.has(inst.id);
    const ln = loaderName(inst.loader);
    const sub = [inst.mcVersion, ln || t('instances.vanilla'), inst.lastPlayed ? `${t('instances.lastPlayed')} ${timeAgo(inst.lastPlayed, t)}` : null].filter(Boolean).join(' · ');
    const c = h('div', {
      class: `${tiles ? 'inst-tile' : 'inst-row'} ${selected ? 'selected' : ''} ${running ? 'running' : ''}`,
      title: t('instances.dblHint'),
      onclick: () => invoke('config:set', 'selectedInstance', inst.id),
      ondblclick: () => navigate('instance', { id: inst.id }),
      oncontextmenu: (e) => (e.preventDefault(), instMenu(inst, e.currentTarget)),
    });
    if (tiles) {
      c.append(h('div', { class: 'inst-tile-icon', html: blockSvg(inst.icon) }), h('div', { class: 'inst-tile-name' }, inst.name), h('div', { class: 'inst-tile-sub' }, `${inst.mcVersion}${ln ? ' · ' + ln : ''}`));
    } else {
      c.append(
        h('div', { class: 'inst-row-icon', html: blockSvg(inst.icon) }),
        h('div', { class: 'inst-row-body' }, h('div', { class: 'inst-row-name ellipsis' }, inst.name, running ? html(` <span class="badge accent">${esc(t('home.running'))}</span>`) : null), h('div', { class: 'inst-row-sub ellipsis' }, sub)),
        h(
          'div',
          { class: 'inst-row-actions' },
          h('button', { class: 'btn sm ghost icon-only', title: running ? t('home.stop') : t('home.play'), html: icon(running ? 'stop' : 'play'), onclick: (e) => (e.stopPropagation(), launchInstance(inst.id)) }),
          h('button', { class: 'btn sm ghost icon-only', title: t('instances.details'), html: icon('settings'), onclick: (e) => (e.stopPropagation(), navigate('instance', { id: inst.id })) }),
          h('button', { class: 'btn sm ghost icon-only', html: icon('more'), onclick: (e) => (e.stopPropagation(), instMenu(inst, e.currentTarget)) })
        )
      );
    }
    const task = store.taskFor(inst.id);
    if (task) {
      const bar = progressBar(task.progress);
      bar.classList.add('card-progress');
      c.append(bar);
      c.__bar = bar;
    }
    return c;
  }

  function renderGrid() {
    grid.innerHTML = '';
    const list = store.instances.filter((i) => !query || i.name.toLowerCase().includes(query) || i.mcVersion.includes(query));
    for (const inst of list) {
      const c = card(inst);
      c.dataset.id = inst.id;
      grid.append(c);
    }
    if (!store.instances.length) grid.append(emptyState('cube', t('home.noInstanceTitle'), t('home.noInstanceDesc'), h('button', { class: 'btn primary', onclick: () => openCreateInstance() }, t('instances.new'))));
    else if (!list.length) grid.append(emptyState('search', t('instances.noMatch')));
  }

  renderGrid();
  const offs = [
    store.on('instances', renderGrid),
    store.on('config', renderGrid),
    store.on('running', renderGrid),
    store.on('task', (tk) => {
      if (!tk.meta || !tk.meta.instanceId) return;
      const c = grid.querySelector(`[data-id="${CSS.escape(tk.meta.instanceId)}"]`);
      if (!c) return;
      if (!c.__bar || tk.status !== 'running') return renderGrid();
      setProgress(c.__bar, tk.progress);
    }),
  ];
  return () => offs.forEach((f) => f());
}

export async function removeInstance(inst) {
  const ok = await confirmDialog({
    title: t('instances.deleteTitle'),
    message: t('instances.deleteMsg', { name: inst.name }),
    okText: t('instances.delete'),
    danger: true,
  });
  if (!ok) return;
  await invoke('instances:remove', inst.id);
  toast(t('instances.deleted'), 'success');
  return true;
}

/* ------------------------------------------------------------------ */
/* Create instance                                                      */
/* ------------------------------------------------------------------ */
export async function openCreateInstance(opts = {}) {
  const state = { filter: 'release', search: '', version: opts.version || null, loader: 'vanilla', loaderVersion: null, icon: 'grass', name: opts.version || '', nameTouched: false };
  if (opts.filter) state.filter = opts.filter;
  let manifest = null;

  const nameInput = h('input', { class: 'input', placeholder: t('instances.namePlaceholder'), value: state.name });
  nameInput.addEventListener('input', () => {
    state.name = nameInput.value;
    state.nameTouched = true;
  });

  const iconPicker = h('div', { class: 'icon-picker' });
  const renderIcons = () => {
    iconPicker.innerHTML = '';
    for (const b of BLOCK_TYPES) {
      iconPicker.append(
        h('button', {
          class: state.icon === b ? 'active' : '',
          html: blockSvg(b),
          title: b,
          onclick: () => {
            state.icon = b;
            renderIcons();
          },
        })
      );
    }
  };
  renderIcons();

  const versionSearch = h('input', { class: 'input', placeholder: t('instances.searchVersion') });
  versionSearch.addEventListener('input', () => {
    state.search = versionSearch.value.trim();
    renderVersions();
  });
  const filters = segmented(
    [
      { value: 'release', label: t('instances.release') },
      { value: 'snapshot', label: t('instances.snapshot') },
      { value: 'old', label: t('instances.old') },
      { value: 'installed', label: t('instances.installedOnly') },
    ],
    state.filter,
    (v) => {
      state.filter = v;
      renderVersions();
    }
  );
  const versionList = h('div', { class: 'version-list' }, h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));

  const loaderSeg = h('div');
  const loaderVersionWrap = h('div', { class: 'field', style: { display: 'none' } });

  function renderVersions() {
    versionList.innerHTML = '';
    if (!manifest) return;
    let list = manifest.versions;
    if (state.filter === 'release') list = list.filter((v) => v.type === 'release');
    else if (state.filter === 'snapshot') list = list.filter((v) => v.type === 'snapshot');
    else if (state.filter === 'old') list = list.filter((v) => v.type === 'old_beta' || v.type === 'old_alpha');
    else if (state.filter === 'installed') list = list.filter((v) => manifest.installed.has(v.id));
    if (state.search) list = list.filter((v) => v.id.includes(state.search));
    if (!list.length) {
      versionList.append(h('div', { class: 'empty small' }, t('instances.noVersions')));
      return;
    }
    for (const v of list.slice(0, 400)) {
      const item = h(
        'div',
        {
          class: `version-item ${state.version === v.id ? 'active' : ''}`,
          onclick: () => {
            state.version = v.id;
            if (!state.nameTouched) nameInput.value = state.name = v.id;
            renderVersions();
            loadLoaderVersions();
          },
        },
        html(icon(state.version === v.id ? 'checkCircle' : 'cube')),
        h('span', { class: 'vid' }, v.id),
        v.id === manifest.latest.release ? html(`<span class="badge accent">${esc(t('instances.latest'))}</span>`) : null,
        manifest.installed.has(v.id) ? html(`<span class="badge">${esc(t('instances.installed'))}</span>`) : null,
        h('span', { class: 'vdate' }, new Date(v.releaseTime).toLocaleDateString())
      );
      versionList.append(item);
    }
  }

  function renderLoaders() {
    loaderSeg.innerHTML = '';
    const opts = store.loaders.map((l) => ({ value: l.id, label: l.id === 'vanilla' ? t('instances.vanilla') : l.name }));
    loaderSeg.append(
      segmented(opts, state.loader, (v) => {
        state.loader = v;
        state.loaderVersion = null;
        loadLoaderVersions();
      })
    );
    if (store.loaders.length <= 1) {
      loaderSeg.append(
        h(
          'div',
          { class: 'hint', style: { marginTop: '8px' } },
          t('instances.noLoaders'),
          ' ',
          h('a', { href: '#', onclick: (e) => (e.preventDefault(), m.close(), import('../router.js').then((r) => r.navigate('plugins', { tab: 'market' }))) }, t('instances.getLoaders'))
        )
      );
    }
  }

  async function loadLoaderVersions() {
    loaderVersionWrap.innerHTML = '';
    if (state.loader === 'vanilla' || !state.version) {
      loaderVersionWrap.style.display = 'none';
      return;
    }
    loaderVersionWrap.style.display = '';
    loaderVersionWrap.append(h('label', {}, t('instances.loaderVersion')), h('div', { class: 'row muted small' }, h('div', { class: 'spinner' }), t('common.loading')));
    try {
      const vers = await invoke('loaders:versions', state.loader, state.version);
      loaderVersionWrap.innerHTML = '';
      loaderVersionWrap.append(h('label', {}, t('instances.loaderVersion')));
      if (!vers.length) {
        loaderVersionWrap.append(h('div', { class: 'hint' }, t('instances.loaderUnsupported')));
        state.loaderVersion = null;
        return;
      }
      state.loaderVersion = (vers.find((v) => v.stable) || vers[0]).version;
      loaderVersionWrap.append(
        select(
          vers.map((v) => ({ value: v.version, label: `${v.version}${v.stable ? '' : ' (beta)'}` })),
          state.loaderVersion,
          (val) => (state.loaderVersion = val)
        )
      );
    } catch (err) {
      loaderVersionWrap.innerHTML = '';
      loaderVersionWrap.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    }
  }

  const body = h(
    'div',
    {},
    h('div', { class: 'grid', style: { gridTemplateColumns: '1fr 1fr', gap: '14px' } }, h('div', { class: 'field' }, h('label', {}, t('instances.name')), nameInput), h('div', { class: 'field' }, h('label', {}, t('instances.loader')), loaderSeg)),
    loaderVersionWrap,
    h('div', { class: 'field' }, h('label', {}, t('instances.version')), h('div', { class: 'row', style: { flexWrap: 'wrap' } }, filters, h('div', { class: 'grow', style: { minWidth: '160px' } }, versionSearch)), versionList),
    h('div', { class: 'field' }, h('label', {}, t('instances.icon')), iconPicker)
  );

  const m = modal({
    title: t('instances.createTitle'),
    wide: true,
    body,
    footer: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel')),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async (e) => {
            if (!state.version) return toast(t('instances.pickVersion'), 'warn');
            if (state.loader !== 'vanilla' && !state.loaderVersion) return toast(t('instances.pickLoaderVersion'), 'warn');
            e.currentTarget.disabled = true;
            try {
              const inst = await invoke('instances:create', {
                name: (state.name || state.version).trim(),
                mcVersion: state.version,
                versionId: state.loader === 'vanilla' ? state.version : null,
                loader: state.loader === 'vanilla' ? null : { type: state.loader, version: state.loaderVersion },
                icon: state.icon,
              });
              await invoke('config:set', 'selectedInstance', inst.id);
              toast(t('instances.created', { name: inst.name }), 'success');
              close();
            } catch (err) {
              toast(errorMessage(err), 'error');
              e.currentTarget.disabled = false;
            }
          },
        },
        html(icon('download')),
        t('instances.createAndInstall')
      ),
    ],
  });

  renderLoaders();
  try {
    const [man, installed] = await Promise.all([invoke('versions:manifest'), invoke('versions:installed')]);
    manifest = { ...man, installed: new Set(installed.map((v) => v.id)) };
    renderVersions();
  } catch (err) {
    versionList.innerHTML = '';
    versionList.append(emptyState('wifiOff', t('instances.manifestFailed'), errorMessage(err)));
  }
}

/* ------------------------------------------------------------------ */
/* Edit instance                                                        */
/* ------------------------------------------------------------------ */
export function openEditInstance(inst) {
  const patch = {};
  const nameInput = h('input', { class: 'input', value: inst.name });
  nameInput.addEventListener('input', () => (patch.name = nameInput.value));

  let iconSel = inst.icon;
  const picker = h('div', { class: 'icon-picker' });
  const renderIcons = () => {
    picker.innerHTML = '';
    for (const b of BLOCK_TYPES) {
      picker.append(h('button', { class: iconSel === b ? 'active' : '', html: blockSvg(b), onclick: () => ((iconSel = b), (patch.icon = b), renderIcons()) }));
    }
  };
  renderIcons();

  const useCustomMem = !!inst.memory;
  const memWrap = h('div', { class: 'row', style: { display: useCustomMem ? '' : 'none' } });
  const memMax = h('input', { class: 'input', type: 'number', min: 512, step: 256, value: inst.memory ? inst.memory.max : store.config.memory.max, style: { width: '120px' } });
  memWrap.append(h('span', { class: 'small muted' }, t('settings.memMax')), memMax, h('span', { class: 'small faint' }, 'MB'));
  let customMem = useCustomMem;
  const memToggle = toggle(useCustomMem, (v) => {
    customMem = v;
    memWrap.style.display = v ? '' : 'none';
  });

  const javaInput = h('input', { class: 'input', value: inst.javaPath || '', placeholder: t('instances.javaAuto') });
  const jvmInput = h('textarea', { class: 'textarea', placeholder: '-XX:+UseG1GC' });
  jvmInput.value = inst.jvmArgs || '';
  const gameArgsInput = h('input', { class: 'input', value: inst.gameArgs || '' });
  const serverInput = h('input', { class: 'input', value: inst.server || '', placeholder: 'mc.example.com:25565' });

  const body = h(
    'div',
    {},
    h('div', { class: 'field' }, h('label', {}, t('instances.name')), nameInput),
    h('div', { class: 'field' }, h('label', {}, t('instances.icon')), picker),
    h('div', { class: 'field' }, h('div', { class: 'row' }, h('label', { class: 'grow', style: { fontSize: '12.5px', fontWeight: 650, color: 'var(--text-2)' } }, t('instances.customMemory')), memToggle), memWrap),
    h(
      'div',
      { class: 'field' },
      h('label', {}, t('instances.javaPath')),
      h(
        'div',
        { class: 'row' },
        javaInput,
        h('button', {
          class: 'btn',
          onclick: async () => {
            const p = await invoke('dialog:openFile', {});
            if (p) javaInput.value = p;
          },
        }, t('common.browse'))
      )
    ),
    h('div', { class: 'field' }, h('label', {}, t('instances.jvmArgs')), jvmInput),
    h('div', { class: 'field' }, h('label', {}, t('instances.gameArgs')), gameArgsInput),
    h('div', { class: 'field' }, h('label', {}, t('instances.server')), serverInput, h('div', { class: 'hint' }, t('instances.serverHint'))),
    h('div', { class: 'kv small', style: { marginTop: '6px' } }, h('div', { class: 'k' }, t('instances.version')), h('div', { class: 'v' }, inst.versionId || inst.mcVersion), h('div', { class: 'k' }, 'ID'), h('div', { class: 'v mono' }, inst.id))
  );

  modal({
    title: t('instances.editTitle'),
    body,
    footer: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel')),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async () => {
            patch.memory = customMem ? { min: 512, max: parseInt(memMax.value, 10) || 2048 } : null;
            patch.javaPath = javaInput.value.trim();
            patch.jvmArgs = jvmInput.value.trim();
            patch.gameArgs = gameArgsInput.value.trim();
            patch.server = serverInput.value.trim();
            try {
              await invoke('instances:update', inst.id, patch);
              toast(t('common.saved'), 'success');
              close();
            } catch (err) {
              toast(errorMessage(err), 'error');
            }
          },
        },
        t('common.save')
      ),
    ],
  });
}
