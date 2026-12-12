// Dialogs for instance tools: modpack export, content updates, duplicate.
import { h } from './dom.js';
import { t } from './i18n.js';
import { invoke } from './store.js';
import { modal, toast, errorMessage } from './ui.js';

const field = (label, input) => h('div', { class: 'field' }, h('label', {}, label), input);

export async function openExportDialog(inst) {
  const name = h('input', { class: 'input', value: inst.name });
  const version = h('input', { class: 'input', value: '1.0.0' });
  const summary = h('input', { class: 'input', placeholder: t('tools.summaryHint') });
  const list = h('div', { class: 'check-list' }, h('div', { class: 'spinner' }));
  const boxes = [];
  modal({
    title: t('tools.exportTitle'),
    wide: true,
    body: h(
      'div',
      {},
      h('p', { class: 'muted', style: { marginTop: 0 } }, t('tools.exportDesc')),
      h('div', { class: 'grid', style: { gridTemplateColumns: '2fr 1fr', gap: '12px' } }, field(t('tools.packName'), name), field(t('tools.packVersion'), version)),
      field(t('tools.packSummary'), summary),
      field(t('tools.include'), list)
    ),
    footer: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel')),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              const res = await invoke('tools:exportMrpack', inst.id, {
                name: name.value.trim() || inst.name,
                version: version.value.trim() || '1.0.0',
                summary: summary.value.trim(),
                include: boxes.filter((b) => b.input.checked).map((b) => b.name),
              });
              if (res) {
                toast(t('tools.exported', { file: res.file, r: res.remote, o: res.overrides }), 'success');
                close();
              } else btn.disabled = false;
            } catch (err) {
              toast(errorMessage(err), 'error');
              btn.disabled = false;
            }
          },
        },
        t('tools.export')
      ),
    ],
  });
  try {
    const opts = await invoke('tools:exportOptions', inst.id);
    list.innerHTML = '';
    for (const o of opts) {
      const input = h('input', { type: 'checkbox' });
      input.checked = o.checked;
      boxes.push({ name: o.name, input });
      list.append(h('label', { class: 'check-item' }, input, h('span', {}, o.dir ? `${o.name}/` : o.name)));
    }
    if (!opts.length) list.append(h('div', { class: 'small faint' }, t('instance.empty')));
  } catch (err) {
    list.innerHTML = '';
    list.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
  }
}

/** Check Modrinth for updates of one content folder and offer to apply them. */
export async function checkUpdates(inst, kind, onDone) {
  const body = h('div', {}, h('div', { class: 'row muted' }, h('div', { class: 'spinner' }), t('tools.checking')));
  const m = modal({ title: t('tools.updatesTitle'), wide: true, body });
  let ups;
  try {
    ups = await invoke('tools:checkUpdates', inst.id, kind);
  } catch (err) {
    body.innerHTML = '';
    body.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    return;
  }
  body.innerHTML = '';
  if (!ups.length) {
    body.append(h('p', { class: 'muted' }, t('tools.upToDate')));
    return;
  }
  const rows = ups.map((u) => {
    const input = h('input', { type: 'checkbox' });
    input.checked = true;
    return { u, input };
  });
  body.append(
    h('p', { class: 'muted', style: { marginTop: 0 } }, t('tools.updatesFound', { n: ups.length })),
    h(
      'div',
      { class: 'check-list rows' },
      ...rows.map(({ u, input }) => h('label', { class: 'check-item' }, input, h('span', { class: 'grow ellipsis' }, u.file), h('span', { class: 'small faint' }, `${u.from || '?'} → ${u.to}`)))
    ),
    h(
      'div',
      { class: 'row', style: { justifyContent: 'flex-end', marginTop: '14px' } },
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async (e) => {
            const chosen = rows.filter((r) => r.input.checked).map((r) => r.u);
            if (!chosen.length) return;
            e.currentTarget.disabled = true;
            try {
              const n = await invoke('tools:applyUpdates', inst.id, kind, chosen);
              toast(t('tools.updated', { n }), 'success');
              m.close();
              if (onDone) onDone();
            } catch (err) {
              toast(errorMessage(err), 'error');
              e.currentTarget.disabled = false;
            }
          },
        },
        t('tools.updateSelected')
      )
    )
  );
}

export async function duplicateInstance(inst) {
  const name = h('input', { class: 'input', value: `${inst.name} (2)` });
  modal({
    title: t('tools.duplicate'),
    body: field(t('instances.name'), name),
    footer: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel')),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const copy = await invoke('tools:duplicate', inst.id, name.value.trim() || `${inst.name} (2)`);
              toast(t('tools.duplicated', { name: copy.name }), 'success');
              close();
            } catch (err) {
              toast(errorMessage(err), 'error');
              e.currentTarget.disabled = false;
            }
          },
        },
        t('tools.duplicate')
      ),
    ],
  });
}

export async function backupSave(inst, save) {
  try {
    const file = await invoke('tools:backupSave', inst.id, save);
    toast(t('tools.backedUp', { file }), 'success');
  } catch (err) {
    toast(errorMessage(err), 'error');
  }
}
