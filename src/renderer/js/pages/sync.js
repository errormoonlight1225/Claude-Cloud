// "Server sync" tab of the instance page: subscribe an instance to a server's
// mod list so it is kept identical before every launch.
import { h, html, esc, timeAgo } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { toast, toggle, settingRow, errorMessage, confirmDialog } from '../ui.js';

export function renderSyncTab(body, inst) {
  const sync = inst.sync || {};
  const url = h('input', { class: 'input grow', placeholder: 'https://example.com/opencraft-sync.json  /  *.mrpack', value: sync.url || '' });
  const info = h('div', { class: 'small faint' });
  const save = (patch) =>
    invoke('sync:set', inst.id, patch).then((next) => {
      Object.assign(inst, next);
      const i = store.instances.findIndex((x) => x.id === inst.id);
      if (i >= 0) store.instances[i] = next;
    });

  const preview = async () => {
    if (!url.value.trim()) return;
    info.textContent = t('sync.checking');
    try {
      const p = await invoke('sync:preview', url.value.trim());
      info.innerHTML = '';
      info.append(
        html(
          `<b>${esc(p.name)}</b> · ${t('sync.fileCount', { n: p.files })}` +
            (p.minecraft ? ` · <span class="badge">${esc(p.minecraft)}</span>` : '') +
            (p.minecraft && p.minecraft !== inst.mcVersion ? ` <span class="badge warn">${esc(t('sync.versionMismatch', { v: inst.mcVersion }))}</span>` : '') +
            (p.server ? ` · ${icon('globe')} ${esc(p.server)}` : '') +
            (p.message ? `<div style="margin-top:6px">${esc(p.message)}</div>` : '')
        )
      );
    } catch (err) {
      info.textContent = errorMessage(err);
    }
  };

  const runBtn = h('button', {
    class: 'btn primary',
    onclick: async () => {
      if (!url.value.trim()) return toast(t('sync.needUrl'), 'warn');
      runBtn.disabled = true;
      try {
        await save({ url: url.value.trim() });
        const r = await invoke('sync:run', inst.id);
        toast(t('sync.done', { name: r.name, a: r.downloaded, r: r.removed.length, d: r.disabled.length }), 'success');
        renderSyncTab(body, inst);
      } catch (err) {
        toast(errorMessage(err), 'error');
      } finally {
        runBtn.disabled = false;
      }
    },
  }, html(icon('refresh')), t('sync.now'));

  body.innerHTML = '';
  const wrap = h('div', { class: 'stack' });
  body.append(wrap);
  wrap.append(
    h('div', { class: 'card' },
      h('div', { class: 'section-title' }, html(icon('refresh')), t('sync.title')),
      h('p', { class: 'small faint' }, t('sync.desc')),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        url,
        h('button', { class: 'btn', onclick: preview }, t('sync.check')),
        runBtn
      ),
      info,
      sync.lastSync ? h('div', { class: 'small faint', style: { marginTop: '8px' } }, t('sync.last', { name: sync.name || '', time: timeAgo(sync.lastSync, t) })) : null
    ),
    h('div', { class: 'card' },
      settingRow({ title: t('sync.auto'), desc: t('sync.autoDesc'), control: toggle(sync.auto !== false, (v) => save({ auto: v })) }),
      settingRow({ title: t('sync.required'), desc: t('sync.requiredDesc'), control: toggle(!!sync.required, (v) => save({ required: v })) }),
      sync.url
        ? settingRow({
            title: t('sync.unlink'),
            desc: t('sync.unlinkDesc'),
            control: h('button', {
              class: 'btn danger',
              onclick: async () => {
                if (!(await confirmDialog({ title: t('sync.unlink'), message: t('sync.unlinkDesc'), danger: true }))) return;
                await save(null);
                renderSyncTab(body, inst);
              },
            }, t('sync.unlink')),
          })
        : null
    ),
    h('div', { class: 'card' },
      h('div', { class: 'section-title' }, html(icon('server')), t('sync.ownerTitle')),
      h('p', { class: 'small faint' }, t('sync.ownerDesc')),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', {
          class: 'btn',
          onclick: async () => {
            try {
              const r = await invoke('sync:buildManifest', inst.id, { folders: ['mods', 'config', 'resourcepacks'].filter(Boolean) });
              if (r) toast(t('sync.manifestSaved', { n: r.files }), 'success');
            } catch (err) {
              toast(errorMessage(err), 'error');
            }
          },
        }, html(icon('file')), t('sync.buildManifest')),
        h('code', { class: 'small faint' }, 'node scripts/make-sync-manifest.js <server-dir> --base-url https://…')
      )
    )
  );
  if (sync.url) preview();
}
