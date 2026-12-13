// BakaXL-style (Metro) chrome: no persistent navigation, the start screen
// tiles lead everywhere and pages have a round back button (router.js).
// The wallpaper pans a little on every navigation, like a Metro panorama.
import { setLayoutNav, onNavigate, listPages } from '../router.js';

function pan(pageId) {
  const ids = listPages().map((p) => p.id);
  const i = Math.max(0, ids.indexOf(pageId));
  const x = pageId === 'home' ? 0 : -(1 + (i % 5) * 0.8);
  document.documentElement.style.setProperty('--metro-pan', `${x}%`);
}

export function installBakaLayout() {
  setLayoutNav('bakaxl', () => {});
  onNavigate(pan);
}
