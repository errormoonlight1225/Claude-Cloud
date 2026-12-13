// Minimal DOM helpers.

export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Create an element from an HTML string (first element). */
export function html(str) {
  const t = document.createElement('template');
  t.innerHTML = str.trim();
  return t.content.firstElementChild;
}

/** Create a fragment from an HTML string (all nodes). */
export function frag(str) {
  const t = document.createElement('template');
  t.innerHTML = str.trim();
  return t.content;
}

/**
 * Hyperscript-ish element builder.
 * h('button', { class: 'btn', onclick: fn }, 'Text', childEl)
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function timeAgo(ts, t) {
  if (!ts) return t('common.never');
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return t('time.justNow');
  if (s < 3600) return t('time.minutes', { n: Math.floor(s / 60) });
  if (s < 86400) return t('time.hours', { n: Math.floor(s / 3600) });
  if (s < 86400 * 30) return t('time.days', { n: Math.floor(s / 86400) });
  return fmtDate(ts);
}

/** Date (or date + time) in the UI language. */
export function fmtDate(ts, withTime = false) {
  const d = new Date(ts);
  const lang = document.documentElement.lang || undefined;
  return withTime ? d.toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) : d.toLocaleDateString(lang, { dateStyle: 'medium' });
}

export function formatDuration(ms, t) {
  const m = Math.floor(ms / 60000);
  if (m < 60) return t('time.durMinutes', { n: m });
  return t('time.durHours', { n: (m / 60).toFixed(1) });
}
