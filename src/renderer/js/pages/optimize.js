// "Optimize" page: game experience tweaks + per-OS system optimisation.
import { h, html, esc } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { toggle, select, settingRow, toast, errorMessage } from '../ui.js';
import { tipCard } from '../fun.js';

const OS_KEY = { win32: 'win', darwin: 'mac', linux: 'linux' };
const OS_NAME = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
const fmtMB = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);
const fmtBytes = (b) => (b > 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

export function renderOptimize(el) {
  const opt = () => store.config.optimize || {};
  const osKey = OS_KEY[store.info.platform] || 'linux';
  const setOpt = (patch) => invoke('config:patch', { optimize: patch });
  const setOs = (patch) => setOpt({ [osKey]: patch });
  const osOpt = () => opt()[osKey] || {};

  const sys = h('div', { class: 'opt-sys' }, h('div', { class: 'faint small' }, '…'));
  const osCard = h('div', { class: 'card' });
  const perfCard = h('div', { class: 'card' });
  const cleanCard = h('div', { class: 'card' });

  el.append(
    h('div', { class: 'opt-hero card' },
      h('div', { class: 'opt-hero-icon', html: icon('rocket') }),
      h('div', { class: 'grow' },
        h('div', { style: { fontSize: '20px', fontWeight: 800 } }, t('optimize.title')),
        h('div', { class: 'small faint' }, t('optimize.subtitle', { os: OS_NAME[store.info.platform] || store.info.platform }))
      ),
      sys
    ),
    h('div', { class: 'grid cols-2', style: { alignItems: 'start' } },
      h('div', { class: 'stack' }, gameCard(), perfCard),
      h('div', { class: 'stack' }, osCard, cleanCard, tipCard())
    )
  );

  /* ---------- game experience ---------- */
  function gameCard() {
    const memHint = h('span', { class: 'faint' });
    const inst = store.selectedInstance();
    if (inst) invoke('optimize:autoMemory', inst.id).then((m) => (memHint.textContent = t('optimize.autoMemoryNow', { name: inst.name, mem: fmtMB(m.max), mods: m.mods })));
    return h('div', { class: 'card' },
      h('div', { class: 'section-title' }, html(icon('zap')), t('optimize.game')),
      settingRow({ title: t('optimize.autoMemory'), desc: h('span', {}, t('optimize.autoMemoryDesc'), h('br'), memHint), control: toggle(opt().autoMemory !== false, (v) => setOpt({ autoMemory: v })) }),
      settingRow({ title: t('optimize.jvmFlags'), desc: t('optimize.jvmFlagsDesc'), control: toggle(opt().jvmFlags !== false, (v) => setOpt({ jvmFlags: v })) }),
      settingRow({ title: t('optimize.firstRun'), desc: t('optimize.firstRunDesc'), control: toggle(opt().firstRunOptions !== false, (v) => setOpt({ firstRunOptions: v })) })
    );
  }

  /* ---------- performance mods ---------- */
  function drawPerf() {
    const modded = store.instances.filter((i) => i.loader && i.loader.type && i.loader.type !== 'vanilla');
    let target = (store.selectedInstance() && modded.find((i) => i.id === store.selectedInstance().id)) || modded[0];
    perfCard.innerHTML = '';
    perfCard.append(
      h('div', { class: 'section-title' }, html(icon('gauge')), t('optimize.perfMods')),
      h('p', { class: 'small faint' }, t('optimize.perfModsDesc'))
    );
    if (!modded.length) {
      perfCard.append(h('div', { class: 'small faint' }, t('optimize.perfNeedLoader')));
      return;
    }
    const btn = h('button', {
      class: 'btn primary',
      onclick: async () => {
        btn.disabled = true;
        try {
          const r = await invoke('optimize:perfMods', target.id);
          toast(t('optimize.perfDone', { n: r.installed.length, s: r.skipped.length }), 'success');
        } catch (err) {
          toast(errorMessage(err), 'error');
        } finally {
          btn.disabled = false;
        }
      },
    }, html(icon('download')), t('optimize.perfInstall'));
    perfCard.append(
      h('div', { class: 'row', style: { marginTop: '8px' } },
        select(modded.map((i) => ({ value: i.id, label: `${i.name} (${i.mcVersion} · ${i.loader.type})` })), target.id, (v) => (target = modded.find((i) => i.id === v))),
        btn
      ),
      h('div', { class: 'small faint', style: { marginTop: '8px' } }, 'Sodium / Embeddium · Lithium · FerriteCore · ModernFix · EntityCulling · ImmediatelyFast')
    );
  }

  /* ---------- per-OS ---------- */
  const prioritySelect = () =>
    select(['low', 'normal', 'above', 'high'].map((v) => ({ value: v, label: t(`optimize.prio.${v}`) })), osOpt().priority || 'normal', (v) => setOs({ priority: v }));

  function drawOs(info) {
    const o = osOpt();
    osCard.innerHTML = '';
    osCard.append(h('div', { class: 'section-title' }, html(icon('cpu')), t('optimize.system', { os: OS_NAME[store.info.platform] || '' })));
    const rows = [];
    if (store.info.platform === 'win32') {
      rows.push(
        settingRow({ title: t('optimize.win.gpu'), desc: t('optimize.win.gpuDesc'), control: toggle(o.highPerfGpu !== false, (v) => setOs({ highPerfGpu: v })) }),
        settingRow({ title: t('optimize.win.power'), desc: t('optimize.win.powerDesc'), control: toggle(!!o.powerPlan, (v) => setOs({ powerPlan: v })) })
      );
    } else if (store.info.platform === 'darwin') {
      rows.push(settingRow({ title: t('optimize.mac.caffeinate'), desc: t('optimize.mac.caffeinateDesc'), control: toggle(o.caffeinate !== false, (v) => setOs({ caffeinate: v })) }));
      if (store.info.arch === 'arm64') rows.push(h('div', { class: 'small faint' }, t('optimize.mac.rosetta')));
    } else {
      rows.push(
        settingRow({
          title: t('optimize.linux.gamemode'),
          desc: info && !info.gamemode ? t('optimize.linux.gamemodeMissing') : t('optimize.linux.gamemodeDesc'),
          control: toggle(o.gamemode !== false, (v) => setOs({ gamemode: v })),
        }),
        settingRow({ title: t('optimize.linux.glthread'), desc: t('optimize.linux.glthreadDesc'), control: toggle(o.mesaGlthread !== false, (v) => setOs({ mesaGlthread: v })) }),
        settingRow({ title: t('optimize.linux.nv'), desc: t('optimize.linux.nvDesc'), control: toggle(o.nvThreaded !== false, (v) => setOs({ nvThreaded: v })) }),
        settingRow({
          title: t('optimize.linux.prime'),
          desc: info && info.hybrid ? t('optimize.linux.primeDesc') : t('optimize.linux.primeNone'),
          control: toggle(!!o.primeOffload, (v) => setOs({ primeOffload: v })),
        })
      );
    }
    rows.push(settingRow({ title: t('optimize.priority'), desc: t('optimize.priorityDesc'), control: prioritySelect() }));
    osCard.append(...rows);
  }

  /* ---------- cleanup ---------- */
  async function drawClean() {
    cleanCard.innerHTML = '';
    cleanCard.append(h('div', { class: 'section-title' }, html(icon('trash')), t('optimize.clean')));
    const info = await invoke('optimize:cleanInfo');
    const total = info.reduce((a, b) => a + b.size, 0);
    cleanCard.append(
      ...info.map((i) => h('div', { class: 'row small', style: { justifyContent: 'space-between', padding: '4px 0' } }, h('span', {}, t(`optimize.cleanItem.${i.id}`)), h('span', { class: 'faint' }, fmtBytes(i.size)))),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('div', { class: 'grow small' }, t('optimize.cleanTotal', { size: fmtBytes(total) })),
        h('button', {
          class: 'btn',
          onclick: async () => {
            const freed = await invoke('optimize:clean');
            toast(t('optimize.cleaned', { size: fmtBytes(freed) }), 'success');
            drawClean();
          },
        }, html(icon('zap')), t('optimize.cleanNow'))
      )
    );
  }

  let lastInfo = null;
  drawPerf();
  drawOs(null);
  drawClean();
  invoke('optimize:detect').then((info) => {
    lastInfo = info;
    drawOs(info);
    const gpu = (info.gpus || []).find((g) => g.active) || (info.gpus || [])[0];
    sys.innerHTML = '';
    sys.append(
      html(`<div><b>${esc(info.cpuModel || '')}</b></div>`),
      html(`<div class="faint small">${info.cpus} ${esc(t('optimize.threads'))} · ${fmtMB(info.totalMemory)} RAM · ${fmtMB(info.freeMemory)} ${esc(t('optimize.free'))}</div>`),
      gpu && gpu.name ? html(`<div class="faint small">${esc(gpu.name)}</div>`) : ''
    );
  });
  const off = store.on('config', () => drawOs(lastInfo));
  return off;
}
