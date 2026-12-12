import { h, html, esc } from '../dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { store, invoke, onEvent } from '../store.js';
import { navigate } from '../router.js';
import { modal, toast, confirmDialog, errorMessage, emptyState } from '../ui.js';
import { avatar } from '../skin.js';

export function renderAccounts(el) {
  const list = h('div', { class: 'grid cols-2' });
  const adders = h('div', { class: 'grid cols-3' });
  el.append(h('div', { class: 'section-title', style: { marginTop: '4px' } }, t('accounts.mine')), list, h('div', { class: 'section-title' }, t('accounts.add')), adders);

  const adder = (ic, color, title, desc, onClick) =>
    h(
      'div',
      { class: 'card add-account', onclick: onClick },
      html(`<div class="qi" style="background:${color}22;color:${color}">${icon(ic)}</div>`),
      h('div', {}, h('div', { style: { fontWeight: 700 } }, title), h('div', { class: 'small faint', style: { marginTop: '3px' } }, desc))
    );

  function draw() {
    list.innerHTML = '';
    if (!store.accounts.length) list.append(h('div', { style: { gridColumn: '1 / -1' } }, emptyState('users', t('accounts.none'), t('accounts.noneDesc'))));
    for (const a of store.accounts) {
      const img = h('img', { class: 'avatar lg' });
      img.src = avatar(a, img);
      const selected = a.id === store.selectedAccount;
      list.append(
        h(
          'div',
          { class: `card account-card ${selected ? 'selected' : ''}`, onclick: () => invoke('accounts:select', a.id) },
          img,
          h(
            'div',
            { class: 'grow' },
            h('div', { style: { fontWeight: 700, fontSize: '16px' } }, a.name),
            h(
              'div',
              { class: 'row', style: { marginTop: '6px', gap: '6px' } },
              html(`<span class="badge ${a.type === 'msa' ? 'info' : a.type === 'offline' ? '' : 'accent'}">${icon(a.type === 'msa' ? 'microsoft' : a.type === 'offline' ? 'wifiOff' : 'puzzle')}${esc(a.type === 'offline' ? t('accounts.offline') : a.providerName)}</span>`),
              h('span', { class: 'small faint mono ellipsis' }, a.uuid)
            )
          ),
          h('button', {
            class: 'btn sm ghost icon-only',
            html: icon('trash'),
            title: t('common.remove'),
            onclick: async (e) => {
              e.stopPropagation();
              const ok = await confirmDialog({ title: t('accounts.removeTitle'), message: t('accounts.removeMsg', { name: a.name }), danger: true, okText: t('common.remove') });
              if (ok) invoke('accounts:remove', a.id);
            },
          }),
          html(`<div class="check">${icon('check')}</div>`)
        )
      );
    }
    adders.innerHTML = '';
    adders.append(
      adder('microsoft', '#5cb8ff', t('accounts.microsoft'), t('accounts.microsoftDesc'), loginMicrosoft),
      adder('wifiOff', '#a3aabb', t('accounts.offline'), t('accounts.offlineDesc'), addOffline)
    );
    for (const p of store.providers) {
      adders.append(
        adder('puzzle', '#3ddc84', p.name, p.description || t('accounts.pluginProvider'), async () => {
          if (p.fields && p.fields.length) return providerForm(p);
          try {
            await invoke('accounts:loginProvider', p.type, {});
            toast(t('accounts.added'), 'success');
          } catch (err) {
            toast(errorMessage(err), 'error');
          }
        })
      );
    }
  }
  draw();
  return store.on('accounts', draw);
}

function addOffline() {
  const input = h('input', { class: 'input', placeholder: 'Player', maxlength: 16 });
  const preview = h('img', { class: 'avatar lg' });
  const update = () => {
    preview.src = avatar({ uuid: input.value || 'player', name: input.value });
  };
  input.addEventListener('input', update);
  update();
  const submit = async (close) => {
    try {
      await invoke('accounts:addOffline', input.value);
      toast(t('accounts.added'), 'success');
      close();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };
  let m;
  input.addEventListener('keydown', (e) => e.key === 'Enter' && submit(m.close));
  m = modal({
    title: t('accounts.addOffline'),
    body: h(
      'div',
      {},
      h('div', { class: 'row', style: { gap: '16px', alignItems: 'flex-start' } }, preview, h('div', { class: 'field grow' }, h('label', {}, t('accounts.playerName')), input, h('div', { class: 'hint' }, t('accounts.nameRule'))))
    ),
    footer: (close) => [h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel')), h('button', { class: 'btn primary', onclick: () => submit(close) }, t('common.add'))],
  });
}

async function loginMicrosoft() {
  if (!store.config.msClientId) {
    const ok = await confirmDialog({ title: t('accounts.clientIdTitle'), message: t('accounts.clientIdMsg'), okText: t('accounts.goSettings') });
    if (ok) navigate('settings', { section: 'account' });
    return;
  }
  const codeBox = h('div', { class: 'device-code' }, h('div', { class: 'spinner', style: { margin: '0 auto' } }));
  const hint = h('div', { class: 'muted', style: { textAlign: 'center', lineHeight: '1.6' } }, t('accounts.msWaiting'));
  const linkRow = h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '8px' } });
  let done = false;
  const m = modal({
    title: t('accounts.microsoft'),
    body: h('div', {}, hint, codeBox, linkRow),
    onClose: () => {
      if (!done) invoke('accounts:cancelLogin');
    },
    footer: (close) => [h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel'))],
  });
  const off = onEvent('auth:deviceCode', (info) => {
    codeBox.textContent = info.userCode;
    hint.textContent = t('accounts.msInstructions');
    linkRow.innerHTML = '';
    linkRow.append(
      h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(info.userCode).then(() => toast(t('common.copied'), 'success')) }, html(icon('copy2')), t('common.copy')),
      h('button', { class: 'btn primary', onclick: () => invoke('shell:openExternal', info.verificationUri) }, html(icon('external')), info.verificationUri)
    );
  });
  try {
    const acc = await invoke('accounts:loginMicrosoft');
    done = true;
    toast(t('accounts.welcome', { name: acc.name }), 'success');
    m.close();
  } catch (err) {
    done = true;
    if (err.message !== 'CANCELLED') toast(errorMessage(err), 'error');
    m.close();
  } finally {
    off();
  }
}

/** Login form for plugin providers that declare `fields`. */
function providerForm(p) {
  const lang = getLanguage();
  const label = (f) => (typeof f.label === 'string' ? f.label : (f.label && (f.label[lang] || f.label['en-US'] || Object.values(f.label)[0])) || f.key);
  const inputs = {};
  const body = h('div', {});
  for (const f of p.fields) {
    const input = h('input', { class: 'input', type: f.type === 'password' ? 'password' : 'text', placeholder: f.placeholder || '', autocomplete: 'off', spellcheck: false });
    inputs[f.key] = input;
    body.append(h('div', { class: 'field' }, h('label', {}, label(f)), input));
  }
  const err = h('div', { class: 'plugin-error', style: { display: 'none' } });
  body.append(err);
  modal({
    title: p.name,
    body,
    footer: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close() }, t('common.cancel')),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async (e) => {
            const opts = {};
            for (const f of p.fields) {
              opts[f.key] = inputs[f.key].value;
              if (!f.optional && !opts[f.key].trim()) return inputs[f.key].focus();
            }
            const btn = e.currentTarget;
            btn.disabled = true;
            err.style.display = 'none';
            try {
              await invoke('accounts:loginProvider', p.type, opts);
              toast(t('accounts.added'), 'success');
              close();
            } catch (ex) {
              err.textContent = errorMessage(ex);
              err.style.display = '';
              btn.disabled = false;
            }
          },
        },
        t('accounts.login')
      ),
    ],
  });
  setTimeout(() => inputs[p.fields[0].key] && inputs[p.fields[0].key].focus(), 50);
}
