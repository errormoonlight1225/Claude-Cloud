// Plugin store. Laid out like a mobile app store: a featured carousel, category
// chips and shelves of plugin rows on the front page, and a detail page per
// plugin (banner, big icon, info strip, screenshots, description, permissions,
// version history). Everything comes from the plugin sources' index files.
import { h, html, fmtDate } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { store, invoke } from '../store.js';
import { toast, menu, errorMessage, emptyState } from '../ui.js';
import { confirmInstall, markNeedsReload, PERM_ICON } from './plugins.js';

const CATEGORY_ORDER = ['loader', 'performance', 'theme', 'tools', 'account', 'network', 'ui', 'mods'];
const PALETTE = ['#4b5bd8', '#e0613a', '#2f9e6a', '#c0661f', '#8a4bd8', '#d8465b', '#2b87c0', '#5f6b7a'];
const RISKY = new Set(['all', 'system', 'process', 'fs']);

const label = (key, fallback) => {
  const v = t(key);
  return v === key ? fallback : v;
};
const catOf = (p) => (p.tags && p.tags[0]) || 'other';
const catLabel = (c) => label(`store.cat.${c}`, c === 'other' ? t('store.other') : c);

function hash(s) {
  let x = 0;
  for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(x);
}

/** Only plain #rrggbb colours from a source reach the style attribute. */
function colorOf(p) {
  return /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : PALETTE[hash(p.id) % PALETTE.length];
}

function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * (1 - amount)));
  return `rgb(${c.join(',')})`;
}

function artStyle(p) {
  const c = colorOf(p);
  const grad = `linear-gradient(135deg, ${c} 0%, ${shade(c, 0.38)} 100%)`;
  if (p.banner && /^(https?:|data:image\/)/.test(p.banner)) return { backgroundImage: `url("${p.banner.replace(/"/g, '%22')}"), ${grad}`, backgroundSize: 'cover', backgroundPosition: 'center' };
  return { backgroundImage: grad };
}

function fmtSize(n) {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function appIcon(p, cls = '') {
  const el = h('div', { class: `store-icon ${cls}` });
  const letter = () => {
    el.innerHTML = '';
    el.textContent = (p.name || p.id || '?').slice(0, 1).toUpperCase();
    el.style.backgroundImage = `linear-gradient(135deg, ${colorOf(p)}, ${shade(colorOf(p), 0.3)})`;
    el.classList.add('letter');
  };
  if (p.icon) {
    const img = h('img', { src: p.icon, alt: '', draggable: 'false' });
    img.onerror = letter;
    el.append(img);
  } else letter();
  return el;
}

/**
 * Render the store into `body`.
 * opts.source  only show plugins from this source url
 */
export function renderStore(body, opts = {}) {
  let data = null;
  let query = '';
  let category = null;
  let source = opts.source || null;
  let detail = null; // plugin id
  let homeScroll = 0;
  const installing = new Set();

  const root = h('div', { class: 'store' });
  body.append(root);
  const scroller = () => {
    for (let el = root.parentElement; el; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
    }
    return document.getElementById('page-host');
  };

  /* ---------- get button ---------- */
  function getButton(p, variant = '') {
    const busy = installing.has(p.id);
    const state = p.state;
    const cls = `store-get ${variant} ${state === 'installed' ? 'done' : ''}`;
    const text = busy ? '' : state === 'installed' ? t('store.installed') : state === 'update' ? t('store.update') : t('store.get');
    const btn = h('button', { class: cls, disabled: busy || state === 'installed' }, busy ? h('span', { class: 'spinner' }) : text);
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (busy || state === 'installed') return;
      const ok = await confirmInstall({ ...p, installed: p.installedVersion }, true);
      if (!ok) return;
      installing.add(p.id);
      draw();
      try {
        const info = await invoke('sources:install', p);
        if (info.hasRenderer) markNeedsReload();
        toast(t('plugins.installed', { name: info.name }), 'success');
        store.emit('plugins');
        installing.delete(p.id);
        await load(true, true);
      } catch (err) {
        installing.delete(p.id);
        toast(errorMessage(err), 'error');
        draw();
      }
    });
    return btn;
  }

  /* ---------- pieces ---------- */
  function heroCard(p) {
    const card = h(
      'div',
      { class: 'store-hero', style: artStyle(p), onclick: () => openDetail(p.id) },
      p.icon ? h('img', { class: 'hero-art', src: p.icon, alt: '', draggable: 'false' }) : null,
      h(
        'div',
        { class: 'hero-text' },
        h('div', { class: 'hero-label' }, p.featureLabel || catLabel(catOf(p))),
        h('div', { class: 'hero-title' }, p.featureTitle || p.name),
        h('div', { class: 'hero-sub' }, p.subtitle || p.description || '')
      ),
      h(
        'div',
        { class: 'hero-foot' },
        appIcon(p, 'sm'),
        h('div', { class: 'grow' }, h('div', { class: 'hero-name ellipsis' }, p.name), h('div', { class: 'hero-author ellipsis' }, p.author || t('plugins.unknownAuthor'))),
        getButton(p, 'on-art')
      )
    );
    return card;
  }

  function appRow(p) {
    return h(
      'div',
      { class: 'store-row', onclick: () => openDetail(p.id) },
      appIcon(p),
      h(
        'div',
        { class: 'row-main' },
        h('div', { class: 'row-name ellipsis' }, p.name),
        h('div', { class: 'row-sub' }, p.subtitle || p.description || t('plugins.noDescription')),
        h('div', { class: 'row-meta ellipsis' }, `${catLabel(catOf(p))}${p.author ? ' · ' + p.author : ''}`)
      ),
      getButton(p)
    );
  }

  function shelf(title, items, onSeeAll) {
    const max = 6;
    return h(
      'section',
      { class: 'store-shelf' },
      h(
        'div',
        { class: 'shelf-head' },
        h('h2', {}, title),
        onSeeAll && items.length > max ? h('button', { class: 'link-btn', onclick: onSeeAll }, t('store.seeAll')) : null
      ),
      h('div', { class: 'shelf-grid' }, ...items.slice(0, max).map(appRow))
    );
  }

  /* ---------- views ---------- */
  function visible() {
    let list = data.plugins;
    if (source) list = list.filter((p) => p.sourceUrl === source);
    return list;
  }

  function drawHome() {
    const all = visible();
    const cats = [...new Set(all.map(catOf))].sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a);
      const ib = CATEGORY_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const src = source && data.sources.find((s) => s.url === source);

    const search = h('input', { class: 'store-search-input', placeholder: t('store.search'), value: query });
    search.addEventListener('input', () => {
      query = search.value.trim().toLowerCase();
      const pos = search.selectionStart;
      draw();
      const again = root.querySelector('.store-search-input');
      if (again) {
        again.focus();
        again.setSelectionRange(pos, pos);
      }
    });
    root.append(
      h(
        'header',
        { class: 'store-head' },
        h(
          'div',
          { class: 'grow' },
          h('div', { class: 'store-eyebrow' }, src ? t('plugins.pluginCount', { n: all.length }) : t('store.eyebrow', { n: all.length, s: data.sources.filter((s) => s.ok).length })),
          h('h1', { class: 'store-title' }, src ? src.name : t('store.discover'))
        ),
        h('label', { class: 'store-search' }, html(icon('search')), search),
        h('button', { class: 'store-round', title: t('common.refresh'), html: icon('refresh'), onclick: () => load(true) })
      )
    );
    if (src) root.append(h('button', { class: 'store-back', onclick: () => ((source = null), draw()) }, html(icon('chevronLeft')), t('store.allSources')));

    const failed = data.sources.filter((s) => !s.ok);
    if (failed.length) root.append(h('div', { class: 'banner warn' }, html(icon('wifiOff')), h('div', { class: 'grow small' }, t('plugins.sourcesFailed', { names: failed.map((s) => s.name).join(', ') }))));

    if (!all.length) {
      root.append(emptyState('store', t('plugins.marketEmpty'), t('plugins.marketEmptyDesc')));
      return;
    }

    // chips
    const chips = h('div', { class: 'store-chips' });
    for (const c of [null, ...cats]) {
      chips.append(
        h(
          'button',
          {
            class: `store-chip ${category === c ? 'active' : ''}`,
            onclick: () => {
              category = c;
              draw();
            },
          },
          c ? catLabel(c) : t('store.all')
        )
      );
    }

    if (query || category) {
      const items = all.filter(
        (p) =>
          (!category || catOf(p) === category) &&
          (!query || [p.name, p.subtitle, p.description, p.author, ...(p.tags || [])].some((s) => String(s || '').toLowerCase().includes(query)))
      );
      root.append(chips);
      root.append(h('section', { class: 'store-shelf' }, h('div', { class: 'shelf-head' }, h('h2', {}, query ? t('store.results') : catLabel(category)), h('span', { class: 'faint small' }, t('plugins.pluginCount', { n: items.length }))), items.length ? h('div', { class: 'shelf-grid' }, ...items.map(appRow)) : h('div', { class: 'store-none' }, t('store.noResults'))));
      return;
    }

    // featured carousel
    let featured = (data.featured || []).map((id) => all.find((p) => p.id === id)).filter(Boolean);
    if (!featured.length) featured = all.slice(0, 3);
    if (featured.length) {
      const track = h('div', { class: 'store-hero-track' }, ...featured.map(heroCard));
      const dots = h('div', { class: 'store-dots' });
      const go = (i) => track.children[i] && track.scrollTo({ left: track.children[i].offsetLeft - track.offsetLeft, behavior: 'smooth' });
      featured.forEach((_, i) => dots.append(h('button', { class: i === 0 ? 'active' : '', onclick: () => go(i) })));
      track.addEventListener('scroll', () => {
        const w = track.children[0] ? track.children[0].offsetWidth : 1;
        const i = Math.round(track.scrollLeft / (w + 16));
        [...dots.children].forEach((d, k) => d.classList.toggle('active', k === i));
      });
      root.append(h('section', { class: 'store-featured' }, track, featured.length > 1 ? dots : null));
    }
    root.append(chips);

    const updates = all.filter((p) => p.state === 'update');
    if (updates.length) root.append(shelf(t('store.updates'), updates));
    const fresh = all.filter((p) => p.updated).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    if (fresh.length >= 3) root.append(shelf(t('store.recent'), fresh.slice(0, 3)));
    for (const c of cats) {
      root.append(
        shelf(
          catLabel(c),
          all.filter((p) => catOf(p) === c),
          () => {
            category = c;
            draw();
          }
        )
      );
    }
  }

  function drawDetail(p) {
    const perms = p.permissions && p.permissions.length ? p.permissions : ['all'];
    const risky = perms.some((x) => RISKY.has(x));
    const changelog = Array.isArray(p.changelog) ? p.changelog.filter((c) => c && c.version) : [];
    const date = (d) => {
      const ts = Date.parse(d);
      return Number.isNaN(ts) ? String(d || '') : fmtDate(ts);
    };

    root.append(h('button', { class: 'store-back', onclick: closeDetail }, html(icon('chevronLeft')), source ? (data.sources.find((s) => s.url === source) || {}).name || t('store.back') : t('store.back')));

    const moreItems = [
      p.homepage ? { label: t('store.homepage'), icon: 'external', onClick: () => invoke('shell:openExternal', p.homepage) } : null,
      {
        label: t('store.copyId'),
        icon: 'copy',
        onClick: () => navigator.clipboard.writeText(p.id).then(() => toast(t('store.copied'), 'success')),
      },
    ].filter(Boolean);

    root.append(
      h('div', { class: 'detail-art', style: artStyle(p) }, p.icon && !p.banner ? h('img', { class: 'detail-art-icon', src: p.icon, alt: '', draggable: 'false' }) : null),
      h(
        'div',
        { class: 'detail-head' },
        appIcon(p, 'xl'),
        h(
          'div',
          { class: 'detail-titles' },
          h('h1', {}, p.name),
          h('div', { class: 'detail-author' }, p.author || t('plugins.unknownAuthor')),
          p.subtitle ? h('div', { class: 'detail-subtitle' }, p.subtitle) : null
        ),
        h('div', { class: 'detail-actions' }, getButton(p, 'lg'), h('button', { class: 'store-round', html: icon('more'), onclick: (e) => menu(e.currentTarget, moreItems) }))
      )
    );

    const stat = (cap, val, sub) => h('div', { class: 'stat' }, h('div', { class: 'cap' }, cap), h('div', { class: 'val ellipsis' }, val), h('div', { class: 'sub ellipsis' }, sub || ''));
    root.append(
      h(
        'div',
        { class: 'detail-stats' },
        stat(t('store.version'), p.version, p.installedVersion && p.state === 'update' ? t('store.youHave', { v: p.installedVersion }) : p.updated ? date(p.updated) : ''),
        stat(t('store.size'), fmtSize(p.size), p.sha256 ? t('plugins.verified') : ''),
        stat(t('store.perms'), t('store.permCount', { n: perms.length }), risky ? t('store.fullAccessShort') : t('store.limited')),
        stat(t('store.category'), catLabel(catOf(p)), (p.tags || []).slice(1, 3).map(catLabel).join(' · ')),
        stat(t('store.source'), p.sourceName || '—', '')
      )
    );

    let tab = 'details';
    const tabs = h('div', { class: 'detail-tabs' });
    const pane = h('div', { class: 'detail-pane' });
    const drawTabs = () => {
      tabs.innerHTML = '';
      for (const [id, text] of [
        ['details', t('store.details')],
        ['changelog', t('store.changelog')],
      ]) {
        tabs.append(
          h(
            'button',
            {
              class: tab === id ? 'active' : '',
              onclick: () => {
                tab = id;
                drawTabs();
                drawPane();
              },
            },
            text
          )
        );
      }
    };
    const section = (title, ...kids) => h('section', { class: 'detail-section' }, h('h3', {}, title), ...kids);
    const drawPane = () => {
      pane.innerHTML = '';
      if (tab === 'changelog') {
        if (!changelog.length) pane.append(h('div', { class: 'store-none' }, t('store.noChangelog')));
        for (const c of changelog) {
          pane.append(
            h(
              'div',
              { class: 'log-entry' },
              h('div', { class: 'log-head' }, h('span', { class: 'log-ver' }, c.version), h('span', { class: 'faint small' }, date(c.date))),
              h('ul', {}, ...(Array.isArray(c.notes) ? c.notes : [String(c.notes || '')]).map((n) => h('li', {}, String(n))))
            )
          );
        }
        return;
      }
      const shots = (p.screenshots || []).filter((u) => /^(https?:|data:image\/)/.test(u));
      if (shots.length) {
        pane.append(
          h(
            'div',
            { class: 'detail-shots' },
            ...shots.map((u) => h('img', { src: u, alt: '', draggable: 'false', onclick: () => openShot(u) }))
          )
        );
      }
      const text = String(p.longDescription || p.description || t('plugins.noDescription'));
      pane.append(h('div', { class: 'detail-desc' }, ...text.split(/\n{2,}/).map((para) => h('p', {}, para))));
      if (changelog.length) {
        const c = changelog[0];
        pane.append(
          section(
            t('store.whatsNew'),
            h('div', { class: 'log-head' }, h('span', { class: 'faint small' }, t('store.versionN', { v: c.version })), h('span', { class: 'faint small' }, date(c.date))),
            h('ul', { class: 'whats-new' }, ...(Array.isArray(c.notes) ? c.notes : [String(c.notes || '')]).map((n) => h('li', {}, String(n)))),
            changelog.length > 1
              ? h(
                  'button',
                  {
                    class: 'link-btn',
                    onclick: () => {
                      tab = 'changelog';
                      drawTabs();
                      drawPane();
                    },
                  },
                  t('store.changelog')
                )
              : null
          )
        );
      }
      pane.append(
        section(
          t('store.perms'),
          h(
            'div',
            { class: 'detail-perms' },
            ...perms.map((x) => h('div', { class: `perm-row ${RISKY.has(x) ? 'risky' : ''}` }, html(icon(PERM_ICON[x] || 'shield')), label(`perm.${x}`, x)))
          ),
          risky ? h('div', { class: 'perm-note' }, t('store.fullAccess')) : null
        )
      );
      const info = [
        [t('store.developer'), p.author || t('plugins.unknownAuthor')],
        [t('store.version'), p.version],
        [t('store.size'), fmtSize(p.size)],
        [t('store.category'), (p.tags || []).map(catLabel).join('、') || '—'],
        [t('store.source'), p.sourceName || '—'],
        p.updated ? [t('store.updated'), date(p.updated)] : null,
        [t('store.pluginId'), p.id],
      ].filter(Boolean);
      const dl = h('div', { class: 'detail-info' });
      for (const [k, v] of info) dl.append(h('div', { class: 'info-row' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)));
      if (p.homepage) dl.append(h('div', { class: 'info-row link', onclick: () => invoke('shell:openExternal', p.homepage) }, h('span', { class: 'k' }, t('store.homepage')), h('span', { class: 'v' }, html(icon('external')))));
      pane.append(section(t('store.info'), dl));
    };
    drawTabs();
    drawPane();
    root.append(tabs, pane);
  }

  function openShot(url) {
    const layer = h('div', { class: 'shot-viewer', onclick: () => layer.remove() }, h('img', { src: url, alt: '' }));
    document.body.append(layer);
  }

  function openDetail(id) {
    const sc = scroller();
    homeScroll = sc ? sc.scrollTop : 0;
    detail = id;
    draw();
    if (sc) sc.scrollTop = 0;
  }

  function closeDetail() {
    detail = null;
    draw();
    const sc = scroller();
    if (sc) sc.scrollTop = homeScroll;
  }

  function draw() {
    root.innerHTML = '';
    if (!data) return;
    const p = detail && data.plugins.find((x) => x.id === detail);
    root.classList.toggle('is-detail', !!p);
    if (p) drawDetail(p);
    else drawHome();
  }

  async function load(force, quiet) {
    if (!quiet) {
      root.innerHTML = '';
      root.append(h('div', { class: 'empty' }, h('div', { class: 'spinner', style: { margin: '0 auto' } })));
    }
    try {
      data = await invoke('sources:market', !!force);
      draw();
    } catch (err) {
      root.innerHTML = '';
      root.append(h('div', { class: 'plugin-error' }, errorMessage(err)));
    }
  }
  load(false);
  return { open: openDetail };
}

/** Square-ish icon for a plugin source (its own icon, else a letter tile). */
export function sourceIcon(s) {
  return appIcon({ id: s.url, name: s.name, icon: s.icon }, 'src');
}

