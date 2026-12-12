import { h, html } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { setActions } from '../router.js';
import { select, toast, emptyState } from '../ui.js';

export function renderLogs(el, params = {}) {
  const ids = () => {
    const set = new Set([...store.logs.keys(), ...store.running.keys()]);
    return [...set];
  };
  let current = params.instanceId && ids().includes(params.instanceId) ? params.instanceId : ids()[0] || null;
  let filter = '';
  let follow = true;
  const consoleEl = h('div', { class: 'console' });
  const pickerWrap = h('div');
  const search = h('input', { class: 'input', placeholder: t('logs.filter'), style: { width: '220px' } });
  search.addEventListener('input', () => {
    filter = search.value.toLowerCase();
    drawAll();
  });
  consoleEl.addEventListener('scroll', () => {
    follow = consoleEl.scrollTop + consoleEl.clientHeight >= consoleEl.scrollHeight - 30;
  });

  setActions(
    h('button', {
      class: 'btn',
      onclick: () => {
        const lines = (store.logs.get(current) || []).map((l) => l.line).join('\n');
        navigator.clipboard.writeText(lines).then(() => toast(t('common.copied'), 'success'));
      },
    }, html(icon('copy2')), t('common.copy')),
    h('button', { class: 'btn', onclick: () => (store.logs.set(current, []), drawAll()) }, html(icon('trash')), t('logs.clear')),
    h('button', { class: 'btn danger', onclick: () => current && invoke('game:kill', current) }, html(icon('power')), t('logs.kill'))
  );

  el.append(h('div', { class: 'toolbar' }, pickerWrap, h('div', { class: 'input-icon' }, html(icon('search')), search)), consoleEl);

  const nameOf = (id) => (store.instances.find((i) => i.id === id) || { name: id }).name;
  function drawPicker() {
    pickerWrap.innerHTML = '';
    const list = ids();
    if (!list.length) return;
    pickerWrap.append(
      select(
        list.map((id) => ({ value: id, label: `${nameOf(id)}${store.running.has(id) ? ' ●' : ''}` })),
        current,
        (v) => {
          current = v;
          drawAll();
        }
      )
    );
  }

  function lineEl(l) {
    const oc = l.line.startsWith('[Open Craft]');
    return h('div', { class: `ln ${oc ? 'oc' : l.level}` }, l.line);
  }

  function drawAll() {
    consoleEl.innerHTML = '';
    if (!current) {
      consoleEl.append(emptyState('terminal', t('logs.empty'), t('logs.emptyDesc')));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const l of (store.logs.get(current) || []).slice(-3000)) if (!filter || l.line.toLowerCase().includes(filter)) frag.append(lineEl(l));
    consoleEl.append(frag);
    consoleEl.scrollTop = consoleEl.scrollHeight;
  }

  drawPicker();
  drawAll();
  const offs = [
    store.on('log', (e) => {
      if (!current) {
        current = e.instanceId;
        drawPicker();
        drawAll();
        return;
      }
      if (e.instanceId !== current) return;
      if (filter && !e.line.toLowerCase().includes(filter)) return;
      if (consoleEl.querySelector('.empty')) consoleEl.innerHTML = '';
      consoleEl.append(lineEl(e));
      while (consoleEl.childElementCount > 3000) consoleEl.firstChild.remove();
      if (follow) consoleEl.scrollTop = consoleEl.scrollHeight;
    }),
    store.on('running', drawPicker),
  ];
  return () => offs.forEach((f) => f());
}
