import { h, html, esc } from '../dom.js';
import { icon } from '../icons.js';
import { t, setLanguage, LANGUAGES, getLanguage } from '../i18n.js';
import { store, invoke } from '../store.js';
import { toggle, segmented, select, settingRow, toast, errorMessage } from '../ui.js';
import { ACCENTS, LAYOUTS, THEMES, presetPatch, previewHtml } from '../theme.js';
import { settingsSections } from '../plugin-host.js';
import { rerender } from '../router.js';
import { dontClickButton } from '../fun.js';

export function renderSettings(el, params = {}) {
  const sections = [
    { id: 'general', icon: 'settings', title: t('settings.general'), render: general },
    { id: 'appearance', icon: 'palette', title: t('settings.appearance'), render: appearance },
    { id: 'game', icon: 'cube', title: t('settings.game'), render: game },
    { id: 'java', icon: 'coffee', title: 'Java', render: java },
    { id: 'download', icon: 'download', title: t('settings.download'), render: download },
    { id: 'account', icon: 'user', title: t('settings.account'), render: account },
    { id: 'network', icon: 'network', title: t('settings.network'), render: network },
    ...settingsSections().map((s) => ({ id: `plugin-${s.id}`, icon: 'puzzle', title: s.title, render: (c) => s.render(c), plugin: true })),
    { id: 'about', icon: 'info', title: t('settings.about'), render: about },
  ];
  const nav = h('div', { class: 'settings-nav' });
  const content = h('div');
  el.append(h('div', { class: 'settings-layout' }, nav, content));

  const blocks = {};
  for (const s of sections) {
    const card = h('div', { class: 'card settings-section', id: `set-${s.id}` }, h('h3', {}, s.title));
    try {
      s.render(card);
    } catch (err) {
      card.append(h('div', { class: 'plugin-error' }, String(err)));
    }
    blocks[s.id] = card;
    content.append(card);
    nav.append(
      h(
        'button',
        {
          'data-id': s.id,
          onclick: () => {
            card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          },
        },
        html(icon(s.icon)),
        s.title
      )
    );
  }
  const host = document.getElementById('page-host');
  const onScroll = () => {
    let active = sections[0].id;
    for (const s of sections) if (blocks[s.id].offsetTop - host.scrollTop < 120) active = s.id;
    nav.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.id === active));
  };
  host.addEventListener('scroll', onScroll);
  setTimeout(() => {
    if (params.section && blocks[params.section]) blocks[params.section].scrollIntoView({ block: 'start' });
    onScroll();
  }, 30);
  return () => host.removeEventListener('scroll', onScroll);
}

const cfg = () => store.config;
const patch = (p) => store.patchConfig(p);

function general(c) {
  c.append(
    settingRow({
      title: t('settings.language'),
      desc: t('settings.languageDesc'),
      control: select(
        [{ value: 'auto', label: t('settings.followSystem') }, ...LANGUAGES.map((l) => ({ value: l.id, label: l.name }))],
        cfg().language,
        async (v) => {
          await patch({ language: v });
          setLanguage(v, store.info.locale);
          rerender();
        }
      ),
    }),
    settingRow({
      title: t('settings.afterLaunch'),
      desc: t('settings.afterLaunchDesc'),
      control: select(
        [
          { value: 'keep', label: t('settings.keepOpen') },
          { value: 'hide', label: t('settings.hide') },
          { value: 'close', label: t('settings.closeLauncher') },
        ],
        cfg().afterLaunch,
        (v) => patch({ afterLaunch: v })
      ),
    })
  );
}

function appearance(c) {
  const en = getLanguage() !== 'zh-CN';
  const presets = h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '8px', padding: '4px 0 14px' } });
  for (const th of THEMES.values()) {
    presets.append(
      h(
        'button',
        {
          class: `btn sm ${cfg().theme.preset === th.id ? 'primary' : ''}`,
          onclick: async () => {
            await patch(presetPatch(th.id));
            rerender();
          },
        },
        h('span', { style: { width: '10px', height: '10px', borderRadius: '50%', background: th.accent, display: 'inline-block', boxShadow: '0 0 0 2px rgba(255,255,255,.6)' } }),
        th.name
      )
    );
  }
  c.append(h('div', { class: 'small faint' }, t('settings.presetsDesc')), presets);

  const picker = h('div', { class: 'layout-picker' });
  for (const l of LAYOUTS.values()) {
    picker.append(
      h(
        'div',
        {
          class: `layout-option ${(cfg().ui || {}).layout === l.id ? 'active' : ''}`,
          onclick: async () => {
            await patch({ ui: { layout: l.id } });
            rerender();
          },
        },
        h('div', { class: 'pv', html: previewHtml(l) }),
        h('div', { class: 'nm' }, en ? l.nameEn || l.name : l.name),
        h('div', { class: 'ds' }, en ? l.descEn || l.desc || '' : l.desc || '')
      )
    );
  }
  c.append(h('div', { class: 'setting-row', style: { paddingBottom: 0 } }, h('div', { class: 'label' }, h('div', { class: 't' }, t('settings.layout')), h('div', { class: 'd' }, t('settings.layoutDesc')))), picker);

  c.append(
    settingRow({
      title: t('settings.theme'),
      control: segmented(
        [
          { value: 'dark', label: t('settings.dark'), icon: 'moon' },
          { value: 'light', label: t('settings.light'), icon: 'sun' },
          { value: 'system', label: t('settings.system'), icon: 'monitor' },
        ],
        cfg().theme.mode,
        (v) => patch({ theme: { mode: v } })
      ),
    })
  );
  const sw = h('div', { class: 'swatches' });
  const drawSw = () => {
    sw.innerHTML = '';
    for (const a of ACCENTS) {
      sw.append(
        h('button', {
          class: `swatch ${cfg().theme.accent === a ? 'active' : ''}`,
          style: { background: a },
          onclick: async () => {
            await patch({ theme: { accent: a } });
            drawSw();
          },
        })
      );
    }
    const custom = h('input', { type: 'color', value: cfg().theme.accent });
    custom.addEventListener('change', async () => {
      await patch({ theme: { accent: custom.value } });
      drawSw();
    });
    sw.append(h('label', { class: `swatch custom ${ACCENTS.includes(cfg().theme.accent) ? '' : 'active'}`, title: t('settings.customColor') }, custom));
  };
  drawSw();
  c.append(settingRow({ title: t('settings.accent'), desc: t('settings.accentDesc'), control: sw }));

  const bg = (cfg().ui && cfg().ui.background) || { type: 'none' };
  const dim = h('input', { class: 'range', type: 'range', min: 0, max: 0.9, step: 0.05, value: bg.dim != null ? bg.dim : 0.55 });
  dim.addEventListener('change', () => patch({ ui: { background: { dim: parseFloat(dim.value) } } }));
  c.append(
    settingRow({
      title: t('settings.background'),
      desc: t('settings.backgroundDesc'),
      control: segmented(
        [
          { value: 'none', label: t('settings.bgNone') },
          { value: 'scene', label: t('settings.bgScene') },
          { value: 'image', label: t('settings.bgImage') },
        ],
        bg.type || 'none',
        async (v) => {
          if (v === 'image') {
            const p = await invoke('dialog:openFile', { filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
            if (!p) return rerender();
            return patch({ ui: { background: { type: 'image', path: p } } });
          }
          return patch({ ui: { background: { type: v } } });
        }
      ),
    }),
    settingRow({ title: t('settings.bgDim'), control: dim })
  );
}

function game(c) {
  const dirInput = h('input', { class: 'input', value: cfg().gameDir || '', placeholder: store.info.paths.game, readOnly: true });
  c.append(
    settingRow({
      title: t('settings.gameDir'),
      desc: t('settings.gameDirDesc'),
      control: h(
        'div',
        { class: 'row' },
        dirInput,
        h('button', {
          class: 'btn',
          onclick: async () => {
            const d = await invoke('dialog:openDirectory');
            if (d) {
              await patch({ gameDir: d });
              dirInput.value = d;
            }
          },
        }, t('common.browse')),
        h('button', {
          class: 'btn ghost icon-only',
          html: icon('refresh'),
          title: t('settings.reset'),
          onclick: async () => {
            await patch({ gameDir: '' });
            dirInput.value = '';
          },
        })
      ),
    })
  );

  const total = store.info.totalMemory;
  const memLabel = h('span', { class: 'mono', style: { minWidth: '76px', textAlign: 'right' } }, `${cfg().memory.max} MB`);
  const range = h('input', { class: 'range', type: 'range', min: 512, max: Math.max(1024, total - 512), step: 256, value: cfg().memory.max });
  range.addEventListener('input', () => (memLabel.textContent = `${range.value} MB`));
  range.addEventListener('change', () => patch({ memory: { max: parseInt(range.value, 10) } }));
  c.append(settingRow({ title: t('settings.memory'), desc: t('settings.memoryDesc', { total }), control: h('div', { class: 'row' }, range, memLabel) }));

  const w = h('input', { class: 'input', type: 'number', value: cfg().resolution.width, style: { width: '90px' } });
  const hh = h('input', { class: 'input', type: 'number', value: cfg().resolution.height, style: { width: '90px' } });
  const saveRes = () => patch({ resolution: { width: parseInt(w.value, 10) || 854, height: parseInt(hh.value, 10) || 480 } });
  w.addEventListener('change', saveRes);
  hh.addEventListener('change', saveRes);
  c.append(
    settingRow({ title: t('settings.resolution'), control: h('div', { class: 'row' }, w, h('span', { class: 'faint' }, '×'), hh) }),
    settingRow({ title: t('settings.fullscreen'), control: toggle(cfg().resolution.fullscreen, (v) => patch({ resolution: { fullscreen: v } })) })
  );
  const jvm = h('textarea', { class: 'textarea', placeholder: '-XX:+UseG1GC -XX:MaxGCPauseMillis=50' });
  jvm.value = cfg().jvmArgs || '';
  jvm.addEventListener('change', () => patch({ jvmArgs: jvm.value.trim() }));
  c.append(settingRow({ title: t('settings.jvmArgs'), desc: t('settings.jvmArgsDesc'), control: jvm, stack: true }));
}

function java(c) {
  const listBox = h('div', { class: 'grid', style: { gap: '8px' } });
  const pathInput = h('input', { class: 'input', value: cfg().java.path || '', placeholder: t('settings.javaAuto') });
  pathInput.addEventListener('change', () => patch({ java: { path: pathInput.value.trim() } }));
  c.append(
    settingRow({ title: t('settings.javaAutoDownload'), desc: t('settings.javaAutoDownloadDesc'), control: toggle(cfg().java.autoDownload, (v) => patch({ java: { autoDownload: v } })) }),
    settingRow({
      title: t('settings.javaPath'),
      desc: t('settings.javaPathDesc'),
      stack: true,
      control: h(
        'div',
        { class: 'row', style: { width: '100%' } },
        pathInput,
        h('button', {
          class: 'btn',
          onclick: async () => {
            const p = await invoke('dialog:openFile', {});
            if (p) {
              pathInput.value = p;
              patch({ java: { path: p } });
            }
          },
        }, t('common.browse')),
        h('button', { class: 'btn', onclick: () => detect() }, html(icon('search')), t('settings.detect'))
      ),
    }),
    listBox
  );
  async function detect() {
    listBox.innerHTML = '';
    listBox.append(h('div', { class: 'row muted small' }, h('div', { class: 'spinner' }), t('settings.detecting')));
    try {
      const list = await invoke('java:detect');
      listBox.innerHTML = '';
      if (!list.length) listBox.append(h('div', { class: 'small faint' }, t('settings.noJava')));
      for (const j of list) {
        listBox.append(
          h(
            'div',
            { class: 'recent-item', style: { background: 'var(--bg)' }, onclick: () => ((pathInput.value = j.path), patch({ java: { path: j.path } }), toast(t('common.saved'), 'success')) },
            html(`<span class="badge accent">Java ${j.major}</span>`),
            h('div', { class: 'grow' }, h('div', { class: 'small mono ellipsis' }, j.path), h('div', { class: 'small faint' }, `${j.version} · ${j.arch} · ${j.vendor || ''}`)),
            html(icon(cfg().java.path === j.path ? 'checkCircle' : 'plus'))
          )
        );
      }
    } catch (err) {
      listBox.innerHTML = '';
      listBox.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    }
  }
}

function download(c) {
  c.append(
    settingRow({
      title: t('settings.source'),
      desc: t('settings.sourceDesc'),
      control: segmented(
        [
          { value: 'official', label: t('settings.official') },
          { value: 'bmclapi', label: 'BMCLAPI' },
        ],
        cfg().downloadSource,
        (v) => patch({ downloadSource: v })
      ),
    }),
    settingRow({
      title: t('settings.concurrency'),
      control: select(
        [4, 8, 16, 32, 64].map((n) => ({ value: n, label: String(n) })),
        cfg().concurrency,
        (v) => patch({ concurrency: parseInt(v, 10) })
      ),
    }),
    settingRow({ title: t('settings.verify'), desc: t('settings.verifyDesc'), control: toggle(cfg().verifyFiles, (v) => patch({ verifyFiles: v })) })
  );
}

function account(c) {
  const input = h('input', { class: 'input mono', value: cfg().msClientId || '', placeholder: '00000000-0000-0000-0000-000000000000' });
  input.addEventListener('change', () => patch({ msClientId: input.value.trim() }));
  c.append(settingRow({ title: t('settings.msClientId'), desc: t('settings.msClientIdDesc'), control: input, stack: true }));
}

function network(c) {
  const n = () => cfg().network || {};
  const accepted = (n().acceptedTerms || 0) >= ((store.network && store.network.termsVersion) || 1);
  const server = h('input', { class: 'input mono', value: n().server || '', placeholder: 'wss://example.com/ws' });
  server.addEventListener('change', () => patch({ network: { server: server.value.trim() } }));
  const nick = h('input', { class: 'input', value: n().nickname || '', maxlength: 24, placeholder: (store.currentAccount() || {}).name || 'Player' });
  nick.addEventListener('change', () => patch({ network: { nickname: nick.value.trim() } }));
  c.append(
    h('div', { class: 'small faint', style: { marginBottom: '8px' } }, t('net.settingsDesc')),
    settingRow({
      title: t('net.service'),
      desc: accepted ? '' : t('errors.NET_TERMS'),
      control: toggle(!!n().enabled && accepted, async (v) => {
        if (!v) return invoke('net:setEnabled', false);
        if (accepted) return invoke('net:setEnabled', true, false).catch((err) => toast(errorMessage(err), 'error'));
        const { openTermsDialog } = await import('./network.js');
        if (!(await openTermsDialog())) rerender();
      }),
    }),
    settingRow({ title: t('net.serverUrl'), desc: t('net.serverUrlDesc'), control: server, stack: true }),
    settingRow({ title: t('net.nickname'), desc: t('net.nicknameDesc'), control: nick }),
    settingRow({ title: t('net.forceRelay'), desc: t('net.forceRelayDesc'), control: toggle(!!n().forceRelay, (v) => patch({ network: { forceRelay: v } })) }),
    settingRow({
      title: t('net.revoke'),
      desc: t('net.revokeDesc'),
      control: h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => import('./network.js').then((m) => m.openTermsDialog()).then(() => rerender()) }, t('net.viewTerms')),
        accepted ? h('button', { class: 'btn danger', onclick: () => invoke('net:revokeTerms').then(() => (toast(t('net.revoked'), 'success'), rerender())) }, t('net.revoke')) : null
      ),
    })
  );
}

function about(c) {
  const i = store.info;
  c.append(
    h(
      'div',
      { class: 'row', style: { gap: '16px', margin: '10px 0 18px' } },
      h('img', { src: 'assets/logo.svg', style: { width: '64px', height: '64px' } }),
      h('div', {}, h('div', { style: { fontWeight: 800, fontSize: '20px' } }, 'Open Craft Launcher'), h('div', { class: 'muted' }, `v${i.version}${i.legacyBuild ? ' · ' + t('settings.legacyBuild') : ''}`))
    ),
    h(
      'div',
      { class: 'kv', style: { marginBottom: '16px' } },
      ...[
        [t('settings.platform'), `${i.platform} / ${i.arch} (${i.osRelease})`],
        ['Electron', i.electron],
        ['Chromium', i.chrome],
        ['Node.js', i.node],
        [t('settings.dataDir'), i.paths.root],
        [t('settings.gameDir'), i.paths.game],
      ].flatMap(([k, v]) => [h('div', { class: 'k' }, k), h('div', { class: 'v mono' }, v)])
    ),
    h(
      'div',
      { class: 'row', style: { paddingBottom: '16px', flexWrap: 'wrap' } },
      h('button', { class: 'btn', onclick: () => invoke('shell:openPath', i.paths.root) }, html(icon('folder')), t('settings.openDataDir')),
      h('button', { class: 'btn', onclick: () => invoke('window:devtools') }, html(icon('terminal')), t('settings.devtools')),
      h('button', { class: 'btn', onclick: () => invoke('shell:openExternal', 'https://github.com/errormoonlight1225/claude-cloud') }, html(icon('github')), 'GitHub')
    ),
    h('div', { class: 'small faint', style: { paddingBottom: '16px', lineHeight: 1.6 } }, t('settings.disclaimer')),
    h('div', { style: { paddingBottom: '12px' } }, dontClickButton('btn'))
  );
}
