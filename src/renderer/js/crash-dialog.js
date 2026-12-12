// Shown when the game exits abnormally: likely causes and ways to get help.
import { h } from './dom.js';
import { t } from './i18n.js';
import { invoke } from './store.js';
import { navigate } from './router.js';
import { modal, toast, errorMessage } from './ui.js';

export function showCrash(e) {
  const reasons = h(
    'ol',
    { class: 'crash-reasons' },
    ...e.reasons.map((r) => {
      const vars = { ...(r.vars || {}) };
      for (const k of ['mod', 'dep']) if (k in vars && !vars[k]) vars[k] = t('crash.someMod');
      return h('li', {}, t(`crash.reason.${r.id}`, vars));
    })
  );
  const body = h(
    'div',
    {},
    h('p', { class: 'muted', style: { marginTop: 0 } }, t('crash.intro', { name: e.name, code: e.code })),
    h('div', { class: 'section-title' }, t('crash.causes')),
    reasons,
    e.detail ? h('div', { class: 'crash-detail mono small' }, e.detail) : null
  );
  modal({
    title: t('crash.title'),
    wide: true,
    body,
    footer: (close) => [
      e.crashReport ? h('button', { class: 'btn ghost', onclick: () => invoke('shell:openPath', e.crashReport) }, t('crash.openReport')) : null,
      h('button', { class: 'btn ghost', onclick: () => (close(), navigate('logs', { instanceId: e.instanceId })) }, t('crash.viewLogs')),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async () => {
            try {
              const file = await invoke('game:exportCrash', e.instanceId);
              if (file) toast(t('crash.exported', { file }), 'success');
            } catch (err) {
              toast(errorMessage(err), 'error');
            }
          },
        },
        t('crash.export')
      ),
    ].filter(Boolean),
  });
}
