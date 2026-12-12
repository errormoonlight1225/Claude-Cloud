// Theme + layout handling. Layouts restyle the whole window (see
// css/layouts.css); themes are presets of layout + colours. Plugins can
// register both through OpenCraft.ui.registerLayout / registerTheme.
import { sceneSvg } from './scene.js';

export const ACCENTS = ['#2b7fff', '#3ddc84', '#a77bff', '#ff7ab6', '#ffb547', '#ff5c6c', '#2dd4bf', '#5c6bc0'];

/** preview: array of [left, top, width, height, colour] rectangles in % (drawn in the picker) */
export const LAYOUTS = new Map([
  [
    'pcl',
    {
      id: 'pcl',
      name: '经典标签',
      nameEn: 'Classic tabs',
      desc: '参考 PCL CE：顶部导航 + 启动面板',
      descEn: 'Inspired by PCL CE',
      topNav: true,
      preview: [[0, 0, 100, 18, 'var(--accent)'], [36, 5, 10, 8, '#fff'], [50, 5, 10, 8, 'rgba(255,255,255,.5)'], [5, 26, 28, 68, '#fff'], [37, 26, 58, 30, '#fff'], [37, 62, 58, 32, '#fff']],
    },
  ],
  [
    'ocl',
    {
      id: 'ocl',
      name: 'Open Craft',
      nameEn: 'Open Craft',
      desc: '默认侧边栏 + 风景大图',
      descEn: 'Sidebar with a landscape hero',
      preview: [[0, 0, 24, 100, '#0a0c10'], [3, 10, 18, 8, 'var(--accent)'], [28, 8, 68, 48, '#3b7d34'], [28, 62, 32, 30, '#1a1e29'], [64, 62, 32, 30, '#1a1e29']],
    },
  ],
  [
    'material',
    {
      id: 'material',
      name: 'Material',
      nameEn: 'Material',
      desc: '参考 HMCL：Material 应用栏与抽屉',
      descEn: 'Inspired by HMCL',
      preview: [[0, 0, 26, 100, '#fff'], [0, 0, 26, 18, 'var(--accent-dark)'], [26, 0, 74, 18, 'var(--accent)'], [31, 26, 64, 30, '#fff'], [31, 62, 30, 30, '#fff'], [65, 62, 30, 30, '#fff']],
    },
  ],
  [
    'compact',
    {
      id: 'compact',
      name: '紧凑',
      nameEn: 'Compact',
      desc: '参考 Prism：工具栏 + 高密度列表',
      descEn: 'Inspired by Prism Launcher',
      topNav: true,
      preview: [[0, 0, 100, 13, '#2a2f3a'], [4, 3, 8, 7, '#fff'], [14, 3, 8, 7, 'rgba(255,255,255,.4)'], [4, 20, 20, 34, '#3a4050'], [27, 20, 20, 34, '#3a4050'], [50, 20, 20, 34, '#3a4050'], [73, 20, 20, 34, '#3a4050']],
    },
  ],
  [
    'glass',
    {
      id: 'glass',
      name: '毛玻璃',
      nameEn: 'Glass',
      desc: '参考 BakaXL：全屏背景 + 毛玻璃面板',
      descEn: 'Inspired by BakaXL',
      preview: [[0, 0, 100, 100, 'linear-gradient(160deg,#5aa9f0,#4f9a4a)'], [0, 0, 24, 100, 'rgba(255,255,255,.35)'], [30, 30, 64, 30, 'rgba(255,255,255,.4)'], [30, 66, 64, 26, 'rgba(255,255,255,.4)']],
    },
  ],
]);

export const THEMES = new Map([
  ['pcl', { id: 'pcl', name: '晴空蓝 (PCL 风格)', layout: 'pcl', mode: 'light', accent: '#2b7fff' }],
  ['ocl', { id: 'ocl', name: '苔原绿 (Open Craft)', layout: 'ocl', mode: 'dark', accent: '#3ddc84' }],
  ['hmcl', { id: 'hmcl', name: '靛青 (HMCL 风格)', layout: 'material', mode: 'light', accent: '#5c6bc0' }],
  ['prism', { id: 'prism', name: '暗夜紫 (Prism 风格)', layout: 'compact', mode: 'dark', accent: '#8b7cf6' }],
  ['bakaxl', { id: 'bakaxl', name: '樱色玻璃 (BakaXL 风格)', layout: 'glass', mode: 'dark', accent: '#ff7ab6', background: { type: 'scene' } }],
]);

const layoutStyles = new Map();
let mql = null;
let current = { mode: 'light', accent: '#2b7fff' };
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
  const layout = LAYOUTS.get(currentUi.layout) || LAYOUTS.get('pcl');
  for (const l of LAYOUTS.keys()) root.classList.toggle(`layout-${l}`, l === layout.id);
  root.dataset.layout = layout.id;

  // Window controls live in the top bar for top-navigation layouts.
  const wc = document.getElementById('window-controls');
  if (wc) {
    const target = layout.topNav ? document.querySelector('.sidebar') : document.getElementById('titlebar');
    if (target && wc.parentElement !== target) target.append(wc);
  }

  // Background
  let bg = document.querySelector('.app-bg');
  let type = currentUi.background.type || 'none';
  if (type === 'none' && layout.id === 'glass') type = 'scene';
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
  return (LAYOUTS.get(currentUi.layout) || LAYOUTS.get('pcl')).id;
}

export function onLayoutChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function registerLayout(layout) {
  if (!layout || !layout.id) throw new Error('layout.id is required');
  LAYOUTS.set(layout.id, { preview: [], ...layout });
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
    theme: { mode: t.mode || 'dark', accent: t.accent || '#3ddc84', preset: id },
    ui: { layout: t.layout || 'ocl', background: t.background || { type: 'none' } },
  };
}

export function previewHtml(layout) {
  return (layout.preview || []).map(([l, tp, w, h, c]) => `<i style="left:${l}%;top:${tp}%;width:${w}%;height:${h}%;background:${c}"></i>`).join('');
}
