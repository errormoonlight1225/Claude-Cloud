// Theme handling (dark / light / system + accent colour).
export const ACCENTS = ['#3ddc84', '#5cb8ff', '#a77bff', '#ff7ab6', '#ffb547', '#ff5c6c', '#2dd4bf'];

let mql = null;
let current = { mode: 'dark', accent: '#3ddc84' };

function hexToRgb(hex) {
  let x = String(hex || '').replace('#', '');
  if (x.length === 3) x = x.split('').map((c) => c + c).join('');
  const n = parseInt(x, 16);
  if (Number.isNaN(n)) return [61, 220, 132];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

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
  root.style.setProperty('--accent-contrast', luminance(rgb) > 0.45 ? '#06210f' : '#ffffff');
  if (!mql) {
    mql = window.matchMedia('(prefers-color-scheme: dark)');
    mql.addEventListener('change', () => applyTheme({}));
  }
  const dark = current.mode === 'dark' || (current.mode === 'system' && mql.matches);
  root.classList.toggle('light', !dark);
}
