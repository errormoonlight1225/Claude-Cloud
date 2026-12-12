// Renderer side of the plugin system: exposes `window.OpenCraft` and loads
// the renderer scripts / stylesheets of active plugins.
import { h, html, esc } from './dom.js';
import { icon, registerIcon } from './icons.js';
import { t, addTranslations, getLanguage } from './i18n.js';
import { store, invoke, onEvent } from './store.js';
import * as router from './router.js';
import * as ui from './ui.js';
import { blockSvg } from './blocks.js';
import { applyTheme, applyUi, registerLayout, registerTheme, presetPatch, LAYOUTS, THEMES } from './theme.js';

const widgets = new Map();
const settings = new Map();
const definitions = new Map();

export const homeWidgets = () => [...widgets.values()].sort((a, b) => (a.order || 0) - (b.order || 0));
export const settingsSections = () => [...settings.values()];

function scopedApi(id) {
  const owned = [];
  const own = (dispose) => {
    owned.push(dispose);
    return dispose;
  };
  return {
    id,
    /** Call a handler registered by this plugin's main process part via ctx.ipc.handle(). */
    invoke: (channel, ...args) => invoke(`plugin:${id}:${channel}`, ...args),
    /** Listen for events sent by ctx.send(event, payload). */
    on: (event, fn) => own(onEvent(`plugin:${id}:${event}`, fn)),
    ui: {
      registerPage: (page) => own(router.registerPage({ ...page, id: page.id || id, owner: id })),
      addHomeWidget: (w) => {
        const key = `${id}:${w.id || widgets.size}`;
        widgets.set(key, { ...w, owner: id });
        return own(() => widgets.delete(key));
      },
      registerTheme: (theme) => own(registerTheme({ ...theme, owner: id })),
      registerLayout: (layout) => own(registerLayout({ ...layout, owner: id })),
      addSettingsSection: (s) => {
        const key = `${id}:${s.id || settings.size}`;
        settings.set(key, { ...s, id: key.replace(/[^a-z0-9-]/gi, '-'), owner: id });
        return own(() => settings.delete(key));
      },
    },
    dispose: () => owned.splice(0).forEach((d) => d && d()),
  };
}

const OpenCraft = {
  version: null,
  h,
  html,
  esc,
  icon,
  blockSvg,
  t,
  /** Core IPC: any channel, including core ones ("instances:list", "game:launch", …). */
  invoke,
  on: onEvent,
  store,
  router: { navigate: router.navigate, current: router.currentPage, onNavigate: router.onNavigate, setActions: router.setActions, list: router.listPages },
  ui: {
    ...ui,
    registerPage: router.registerPage,
    injectCSS(css) {
      const style = h('style', {}, css);
      document.head.append(style);
      return () => style.remove();
    },
    registerIcon,
    applyTheme,
    applyUi,
    registerTheme,
    registerLayout,
    layouts: () => [...LAYOUTS.values()],
    themes: () => [...THEMES.values()],
    /** Switch (and persist) the active theme preset – plugins may change the theme. */
    applyPreset: (presetId) => {
      const patch = presetPatch(presetId);
      if (!patch) throw new Error(`Unknown theme ${presetId}`);
      return store.patchConfig(patch);
    },
    /** Switch (and persist) the layout. */
    setLayout: (layoutId) => store.patchConfig({ ui: { layout: layoutId } }),
  },
  i18n: { add: addTranslations, language: getLanguage },
  /**
   * Preferred entry point for plugin renderer scripts:
   *   OpenCraft.definePlugin('my-plugin', (api) => { … })
   */
  definePlugin(id, setup) {
    const api = scopedApi(id);
    definitions.set(id, api);
    try {
      const r = setup(api, OpenCraft);
      if (r && typeof r.catch === 'function') r.catch((err) => console.error(`[plugin ${id}]`, err));
    } catch (err) {
      console.error(`[plugin ${id}] setup failed`, err);
      ui.toast(`${id}: ${err.message}`, 'error');
    }
    return api;
  },
};

function loadScript(src, id) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src;
    s.dataset.plugin = id;
    s.onload = () => resolve(true);
    s.onerror = () => {
      console.error('failed to load plugin script', src);
      resolve(false);
    };
    document.body.append(s);
  });
}

export async function loadPlugins() {
  window.OpenCraft = OpenCraft;
  OpenCraft.version = store.info && store.info.version;
  let entries = [];
  try {
    entries = await invoke('plugins:rendererEntries');
  } catch (err) {
    console.error(err);
    return;
  }
  for (const e of entries) {
    for (const css of e.styles) {
      document.head.append(h('link', { rel: 'stylesheet', href: css, 'data-plugin': e.id }));
    }
  }
  for (const e of entries) {
    if (e.script) await loadScript(e.script, e.id);
  }
}
