// Cross-page actions.
import { store, invoke } from './store.js';
import { toast, errorMessage } from './ui.js';
import { navigate } from './router.js';
import { t } from './i18n.js';

export async function launchInstance(id) {
  if (!id) return;
  if (store.running.has(id)) {
    await invoke('game:kill', id);
    return;
  }
  if (!store.currentAccount()) {
    toast(t('errors.NO_ACCOUNT'), 'warn');
    navigate('accounts');
    return;
  }
  try {
    await invoke('config:set', 'selectedInstance', id);
    await invoke('game:launch', id);
    toast(t('home.launched'), 'success');
  } catch (err) {
    toast(errorMessage(err), 'error');
  }
}

export function loaderName(loader) {
  if (!loader || !loader.type || loader.type === 'vanilla') return null;
  const l = store.loaders.find((x) => x.id === loader.type);
  return `${l ? l.name : loader.type} ${loader.version || ''}`.trim();
}
