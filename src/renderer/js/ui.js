// Shared UI primitives: toasts, modals, menus, form controls.
import { h, html, esc } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

/* ---------------- toasts ---------------- */
const TOAST_ICON = { success: 'checkCircle', error: 'xCircle', warn: 'alert', info: 'info' };

export function toast(message, type = 'info', timeout = 4200) {
  const host = document.getElementById('toasts');
  const el = html(`<div class="toast ${type}">${icon(TOAST_ICON[type] || 'info')}<div>${esc(message)}</div></div>`);
  host.append(el);
  const close = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  };
  el.addEventListener('click', close);
  if (timeout) setTimeout(close, type === 'error' ? timeout * 2 : timeout);
  return close;
}

/* ---------------- modal ---------------- */
/**
 * Open a modal.
 * @param {{title, body: Node|string, footer?: (close)=>Node[], wide?, onClose?, icon?}} opts
 */
export function modal(opts) {
  const root = document.getElementById('modal-root');
  const backdrop = h('div', { class: 'modal-backdrop' });
  const box = h('div', { class: `modal ${opts.wide ? 'wide' : ''}` });
  const close = (value) => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (opts.onClose) opts.onClose(value);
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && opts.dismissable !== false) close();
  };
  document.addEventListener('keydown', onKey);
  const head = h('div', { class: 'modal-head' });
  if (opts.icon) head.append(html(opts.icon));
  head.append(h('h2', {}, opts.title || ''));
  if (opts.dismissable !== false) {
    head.append(h('button', { class: 'btn ghost sm icon-only', html: icon('x'), onclick: () => close() }));
  }
  const body = h('div', { class: 'modal-body' });
  if (typeof opts.body === 'string') body.innerHTML = opts.body;
  else if (opts.body) body.append(opts.body);
  box.append(head, body);
  if (opts.footer) {
    const foot = h('div', { class: 'modal-foot' });
    foot.append(...opts.footer(close));
    box.append(foot);
  }
  backdrop.append(box);
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop && opts.dismissable !== false) close();
  });
  root.append(backdrop);
  const first = box.querySelector('input, select, textarea');
  if (first) setTimeout(() => first.focus(), 50);
  return { close, body, box };
}

export function confirmDialog({ title, message, okText, danger, details }) {
  return new Promise((resolve) => {
    const body = h('div', {}, h('div', { class: 'muted', style: { lineHeight: '1.6' } }, message || ''));
    if (details) body.append(details);
    modal({
      title,
      body,
      onClose: (v) => resolve(!!v),
      footer: (close) => [
        h('button', { class: 'btn ghost', onclick: () => close(false) }, t('common.cancel')),
        h('button', { class: `btn ${danger ? 'danger solid' : 'primary'}`, onclick: () => close(true) }, okText || t('common.ok')),
      ],
    });
  });
}

export function promptDialog({ title, label, placeholder, value = '', okText, hint }) {
  return new Promise((resolve) => {
    const input = h('input', { class: 'input', placeholder: placeholder || '', value });
    const body = h('div', { class: 'field' }, label ? h('label', {}, label) : null, input, hint ? h('div', { class: 'hint' }, hint) : null);
    let m;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') m.close(input.value);
    });
    m = modal({
      title,
      body,
      onClose: (v) => resolve(v == null ? null : String(v)),
      footer: (close) => [
        h('button', { class: 'btn ghost', onclick: () => close(null) }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: () => close(input.value) }, okText || t('common.ok')),
      ],
    });
  });
}

/* ---------------- context menu ---------------- */
let openMenu = null;
export function menu(anchor, items, opts = {}) {
  if (openMenu) openMenu();
  const el = h('div', { class: 'menu' });
  for (const it of items) {
    if (it === '-') {
      el.append(h('div', { class: 'sep' }));
      continue;
    }
    el.append(
      h(
        'button',
        {
          class: it.danger ? 'danger' : '',
          onclick: (e) => {
            e.stopPropagation();
            close();
            it.onClick();
          },
        },
        it.icon ? html(icon(it.icon)) : null,
        it.label
      )
    );
  }
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const mw = el.offsetWidth;
  const mh = el.offsetHeight;
  let left = opts.align === 'left' ? r.left : r.right - mw;
  if (left < 8) left = r.left;
  if (left + mw > window.innerWidth - 8) left = window.innerWidth - 8 - mw;
  let top = r.bottom + (opts.gap == null ? 6 : opts.gap);
  if (top + mh > window.innerHeight - 8) top = r.top - mh - 6;
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(8, top)}px`;
  const onDoc = (e) => {
    if (!el.contains(e.target)) close();
  };
  function close() {
    el.remove();
    document.removeEventListener('mousedown', onDoc, true);
    openMenu = null;
  }
  setTimeout(() => document.addEventListener('mousedown', onDoc, true));
  openMenu = close;
  return close;
}

/* ---------------- controls ---------------- */
export function toggle(checked, onChange) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'switch' }, input, h('span', { class: 'track' }));
}

export function segmented(options, value, onChange) {
  const el = h('div', { class: 'segmented' });
  const render = (val) => {
    el.innerHTML = '';
    for (const o of options) {
      el.append(
        h(
          'button',
          {
            class: o.value === val ? 'active' : '',
            onclick: () => {
              render(o.value);
              onChange(o.value);
            },
          },
          o.icon ? html(icon(o.icon)) : null,
          o.label
        )
      );
    }
  };
  render(value);
  el.setValue = render;
  return el;
}

export function select(options, value, onChange) {
  const el = h('select', { class: 'select' });
  for (const o of options) {
    const opt = h('option', { value: o.value }, o.label);
    if (String(o.value) === String(value)) opt.selected = true;
    el.append(opt);
  }
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

export function progressBar(progress) {
  const el = h('div', { class: 'progress' }, h('div', { class: 'bar' }));
  setProgress(el, progress);
  return el;
}

export function setProgress(el, progress) {
  const bar = el.firstElementChild;
  if (progress == null) {
    el.classList.add('indeterminate');
  } else {
    el.classList.remove('indeterminate');
    bar.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
  }
}

export function settingRow({ title, desc, control, stack }) {
  return h(
    'div',
    { class: `setting-row ${stack ? 'stack' : ''}` },
    h('div', { class: 'label' }, h('div', { class: 't' }, title), desc ? h('div', { class: 'd' }, desc) : null),
    h('div', { class: 'control' }, control)
  );
}

export function emptyState(iconName, title, desc, action) {
  return h('div', { class: 'empty' }, html(icon(iconName)), h('div', { class: 'title' }, title), desc ? h('div', {}, desc) : null, action ? h('div', { style: { marginTop: '16px' } }, action) : null);
}

export function errorMessage(err) {
  const msg = err && err.message ? err.message : String(err);
  const i = msg.indexOf(':');
  const key = `errors.${i > 0 ? msg.slice(0, i) : msg}`;
  const tr = t(key, { detail: i > 0 ? msg.slice(i + 1).trim() : '' });
  return tr !== key ? tr : msg;
}
