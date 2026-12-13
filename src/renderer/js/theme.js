// Theme + layout handling. Layouts restyle the whole window (see
// css/layouts.css); themes are presets of layout + colours. Plugins can
// register both through OpenCraft.ui.registerLayout / registerTheme.
import { sceneSvg } from './scene.js';

export const ACCENTS = ['#1370f3', '#5c6bc0', '#7aa2f7', '#f472b6', '#16a34a', '#e6772e', '#d9434f', '#0f9d9a'];

/**
 * Layouts. `nav` decides how pages are listed (see router.js):
 *   top      accent title bar with a few tabs (PCL CE)
 *   side     app bar + navigation drawer (HMCL)
 *   toolbar  desktop toolbar, instance grid, status bar (Prism Launcher)
 *   rail     no persistent navigation: Metro start screen tiles (BakaXL)
 * preview: [left, top, width, height, colour] rectangles in % for the picker.
 */
export const LAYOUTS = new Map([
  [
    'pcl',
    {
      id: 'pcl',
      nav: 'top',
      name: 'PCL CE 风格',
      nameEn: 'PCL CE style',
      desc: '顶部标签栏，左侧启动面板',
      descEn: 'Top tabs, launch panel on the left',
      preview: [[0, 0, 100, 16, 'var(--accent)'], [38, 4, 7, 8, '#fff'], [47, 4, 7, 8, 'rgba(255,255,255,.45)'], [56, 4, 7, 8, 'rgba(255,255,255,.45)'], [0, 16, 30, 84, 'rgba(255,255,255,.75)'], [34, 22, 62, 22, '#fff'], [34, 48, 62, 22, '#fff']],
    },
  ],
  [
    'hmcl',
    {
      id: 'hmcl',
      nav: 'side',
      name: 'HMCL 风格',
      nameEn: 'HMCL style',
      desc: '应用栏 + 左侧抽屉，右下角启动按钮',
      descEn: 'App bar, drawer, launch button bottom-right',
      preview: [[0, 0, 100, 14, 'var(--accent)'], [0, 14, 26, 86, '#fff'], [26, 14, 74, 86, '#7fb069'], [70, 76, 26, 16, 'var(--accent)']],
    },
  ],
  [
    'prism',
    {
      id: 'prism',
      nav: 'toolbar',
      chrome: 'qt',
      name: 'Prism 风格',
      nameEn: 'Prism style',
      desc: 'Qt 桌面窗口：工具栏、分组实例视图、右侧实例工具栏、状态栏',
      descEn: 'Qt desktop window: tool bar, grouped instances, instance tool bar, status bar',
      preview: [[0, 0, 100, 8, '#2a2e32'], [0, 8, 100, 10, '#31363b'], [0, 18, 78, 70, '#232629'], [5, 25, 9, 12, '#6b7178'], [18, 25, 9, 12, '#6b7178'], [31, 25, 9, 12, '#2a82da'], [78, 18, 22, 70, '#31363b'], [82, 24, 14, 12, '#6b7178'], [0, 88, 100, 12, '#31363b']],
    },
  ],
  [
    'bakaxl',
    {
      id: 'bakaxl',
      nav: 'rail',
      chrome: 'metro',
      name: 'BakaXL 风格',
      nameEn: 'BakaXL style',
      desc: 'Metro 磁贴开始屏幕，随页面平移的全屏背景',
      descEn: 'Metro tile start screen, panning full-window wallpaper',
      preview: [[0, 0, 100, 100, '#3b6ea5'], [0, 0, 100, 8, 'rgba(0,0,0,.3)'], [8, 28, 26, 22, '#1ba1e2'], [36, 28, 12, 22, '#2b5797'], [8, 53, 12, 22, '#00a300'], [22, 53, 26, 22, '#00aba9'], [56, 28, 12, 22, '#e3a21a'], [70, 28, 12, 22, '#9f00a7'], [56, 53, 12, 22, '#da532c'], [70, 53, 12, 22, '#7e3878']],
    },
  ],
]);

/** Old layout ids (earlier builds) → current ids. */
const LAYOUT_ALIASES = { ocl: 'hmcl', material: 'hmcl', compact: 'prism', glass: 'bakaxl' };
export const layoutId = (id) => (LAYOUTS.has(id) ? id : LAYOUTS.has(LAYOUT_ALIASES[id]) ? LAYOUT_ALIASES[id] : 'pcl');

export const THEMES = new Map([
  ['pcl', { id: 'pcl', name: 'PCL CE', layout: 'pcl', mode: 'light', accent: '#1370f3' }],
  ['hmcl', { id: 'hmcl', name: 'HMCL', layout: 'hmcl', mode: 'light', accent: '#5c6bc0' }],
  ['prism', { id: 'prism', name: 'Prism', layout: 'prism', mode: 'dark', accent: '#7aa2f7' }],
  ['bakaxl', { id: 'bakaxl', name: 'BakaXL', layout: 'bakaxl', mode: 'dark', accent: '#1ba1e2', background: { type: 'scene' } }],
]);

const layoutStyles = new Map();
let mql = null;
let current = { mode: 'light', accent: '#1370f3' };
let currentUi = { layout: 'pcl', background: { type: 'none' } };
const listeners = new Set();

function hexToRgb(hex) {
  let x = String(hex || '').replace('#', '');
  if (x.length === 3) x = x.split('').map((c) => c + c).join('');
  const n = parseInt(x, 16);
  if (Number.isNaN(n)) return [61, 220, 132];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (rgb) => '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function luminance([r, g, b]) {
  const f = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function applyTheme(theme = {}) {
  current = { ...current, ...theme };
  const root = document.documentElement;
  const rgb = hexToRgb(current.accent);
  root.style.setProperty('--accent', current.accent);
  root.style.setProperty('--accent-rgb', rgb.join(', '));
  root.style.setProperty('--accent-2', toHex(mix(rgb, [122, 92, 255], 0.35)));
  root.style.setProperty('--accent-dark', toHex(mix(rgb, [0, 0, 0], 0.18)));
  root.style.setProperty('--accent-contrast', luminance(rgb) > 0.45 ? '#06210f' : '#ffffff');
  if (!mql) {
    mql = window.matchMedia('(prefers-color-scheme: dark)');
    mql.addEventListener('change', () => applyTheme({}));
  }
  const dark = current.mode === 'dark' || (current.mode === 'system' && mql.matches);
  root.classList.toggle('light', !dark);
}

/** Apply layout + background. */
export function applyUi(ui = {}) {
  currentUi = { ...currentUi, ...ui, background: { ...(currentUi.background || {}), ...((ui && ui.background) || {}) } };
  const root = document.documentElement;
  const layout = LAYOUTS.get(layoutId(currentUi.layout));
  for (const c of [...root.classList]) if (c.startsWith('layout-') && c !== `layout-${layout.id}`) root.classList.remove(c);
  root.classList.add(`layout-${layout.id}`);
  root.dataset.nav = layout.nav || 'side';
  root.dataset.layout = layout.id;
  if (layout.chrome) root.dataset.chrome = layout.chrome;
  else delete root.dataset.chrome;

  // Window controls live in the top bar for top-navigation layouts.
  const wc = document.getElementById('window-controls');
  if (wc) {
    // Desktop-style layouts (Prism) get a window title bar of their own.
    const target = layout.chrome ? document.getElementById('wintitle') : ['top', 'toolbar'].includes(layout.nav) ? document.querySelector('.sidebar') : document.getElementById('titlebar');
    if (target && wc.parentElement !== target) target.append(wc);
  }

  // Background
  let bg = document.querySelector('.app-bg');
  let type = currentUi.background.type || 'none';
  if (type === 'none' && (layout.id === 'bakaxl' || layout.id === 'hmcl')) type = 'scene';
  if (type === 'none') {
    if (bg) bg.remove();
    root.classList.remove('has-bg');
  } else {
    if (!bg) {
      bg = document.createElement('div');
      bg.className = 'app-bg';
      document.body.prepend(bg);
    }
    root.classList.add('has-bg');
    bg.style.setProperty('--bg-dim', String(currentUi.background.dim != null ? currentUi.background.dim : 0.55));
    if (type === 'image' && currentUi.background.path) {
      bg.innerHTML = '';
      bg.style.backgroundImage = `url("oc://bg/image?v=${encodeURIComponent(currentUi.background.path)}")`;
    } else {
      bg.style.backgroundImage = '';
      bg.innerHTML = sceneSvg(23);
      const svg = bg.firstElementChild;
      if (svg) {
        svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
        Object.assign(svg.style, { width: '100%', height: '100%', display: 'block' });
      }
    }
  }
  for (const fn of listeners) fn(layout.id);
}

export function currentLayout() {
  return layoutId(currentUi.layout);
}

export function navMode() {
  return (LAYOUTS.get(currentLayout()) || {}).nav || 'side';
}

export function onLayoutChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function registerLayout(layout) {
  if (!layout || !layout.id) throw new Error('layout.id is required');
  LAYOUTS.set(layout.id, { preview: [], nav: 'side', ...layout });
  if (layout.css) {
    const style = document.createElement('style');
    style.textContent = layout.css;
    document.head.append(style);
    layoutStyles.set(layout.id, style);
  }
  return () => {
    LAYOUTS.delete(layout.id);
    const s = layoutStyles.get(layout.id);
    if (s) s.remove();
  };
}

export function registerTheme(theme) {
  if (!theme || !theme.id) throw new Error('theme.id is required');
  THEMES.set(theme.id, theme);
  let style = null;
  if (theme.css) {
    style = document.createElement('style');
    style.dataset.theme = theme.id;
    style.media = 'not all'; // enabled only while the theme is active
    style.textContent = theme.css;
    document.head.append(style);
    theme._style = style;
  }
  return () => {
    THEMES.delete(theme.id);
    if (style) style.remove();
  };
}

/** Enable the CSS of the active preset (if it has any). */
export function activateThemeCss(id) {
  for (const t of THEMES.values()) if (t._style) t._style.media = t.id === id ? 'all' : 'not all';
}

/** Returns the config patch for a preset. */
export function presetPatch(id) {
  const t = THEMES.get(id);
  if (!t) return null;
  return {
    theme: { mode: t.mode || 'light', accent: t.accent || '#1370f3', preset: id },
    ui: { layout: t.layout || 'pcl', background: t.background || { type: 'none' } },
  };
}

export function previewHtml(layout) {
  return (layout.preview || []).map(([l, tp, w, h, c]) => `<i style="left:${l}%;top:${tp}%;width:${w}%;height:${h}%;background:${c}"></i>`).join('');
}
