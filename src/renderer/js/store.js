// Shared renderer state + event bus.
export const invoke = (channel, ...args) => window.oc.invoke(channel, ...args);
export const onEvent = (channel, fn) => window.oc.on(channel, fn);

const listeners = new Map();

export const store = {
  info: null,
  config: null,
  instances: [],
  accounts: [],
  selectedAccount: null,
  providers: [],
  loaders: [],
  tasks: new Map(),
  running: new Map(), // instanceId -> { pid, startedAt }
  logs: new Map(), // instanceId -> [{t,line,level}]

  on(evt, fn) {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt).add(fn);
    return () => listeners.get(evt).delete(fn);
  },
  emit(evt, payload) {
    for (const fn of listeners.get(evt) || []) {
      try {
        fn(payload);
      } catch (err) {
        console.error(err);
      }
    }
  },

  async refreshConfig() {
    this.config = await invoke('config:get');
    this.emit('config', this.config);
    return this.config;
  },
  async patchConfig(patch) {
    this.config = await invoke('config:patch', patch);
    this.emit('config', this.config);
    return this.config;
  },
  async refreshInstances() {
    this.instances = await invoke('instances:list');
    this.emit('instances', this.instances);
    return this.instances;
  },
  async refreshAccounts() {
    const r = await invoke('accounts:list');
    this.accounts = r.accounts;
    this.selectedAccount = r.selected;
    this.providers = r.providers;
    this.emit('accounts', this.accounts);
    return r;
  },
  async refreshLoaders() {
    this.loaders = await invoke('loaders:list');
    this.emit('loaders', this.loaders);
    return this.loaders;
  },
  async refreshRunning() {
    const list = await invoke('game:running');
    this.running = new Map(list.map((r) => [r.instanceId, r]));
    this.emit('running', this.running);
  },

  selectedInstance() {
    const id = this.config && this.config.selectedInstance;
    return this.instances.find((i) => i.id === id) || this.instances[0] || null;
  },
  currentAccount() {
    return this.accounts.find((a) => a.id === this.selectedAccount) || null;
  },
  taskFor(instanceId) {
    for (const t of this.tasks.values()) if (t.meta && t.meta.instanceId === instanceId && t.status === 'running') return t;
    return null;
  },
};

export function initStoreEvents() {
  // OpenCraft network: state + chat (unread counter drives the nav badge)
  invoke('net:state').then((st) => {
    store.network = { ...st, unread: 0 };
    store.emit('network', store.network);
  });
  onEvent('net:state', (st) => {
    store.network = { ...(store.network || {}), ...st };
    store.emit('network', store.network);
  });
  onEvent('net:chat', (m) => {
    if (!store.network) store.network = { unread: 0 };
    if (!store.networkPageOpen) {
      store.network.unread = (store.network.unread || 0) + 1;
      store.emit('network', store.network);
    }
    store.emit('net:chat', m);
  });
  onEvent('net:error', (m) => store.emit('net:error', m));
  onEvent('task:update', (t) => {
    store.tasks.set(t.id, t);
    store.emit('tasks', store.tasks);
    store.emit('task', t);
  });
  onEvent('task:remove', (id) => {
    store.tasks.delete(id);
    store.emit('tasks', store.tasks);
  });
  onEvent('config:changed', (c) => {
    store.config = c;
    store.emit('config', c);
  });
  onEvent('instances:changed', () => store.refreshInstances());
  onEvent('accounts:changed', () => store.refreshAccounts());
  onEvent('plugins:changed', () => {
    store.refreshLoaders();
    store.emit('plugins');
  });
  onEvent('game:start', (e) => {
    store.running.set(e.instanceId, e);
    store.logs.set(e.instanceId, store.logs.get(e.instanceId) || []);
    store.emit('running', store.running);
  });
  onEvent('game:exit', (e) => {
    store.running.delete(e.instanceId);
    store.emit('running', store.running);
    store.emit('exit', e);
  });
  onEvent('game:log', (e) => {
    if (!store.logs.has(e.instanceId)) store.logs.set(e.instanceId, []);
    const arr = store.logs.get(e.instanceId);
    arr.push(e);
    if (arr.length > 5000) arr.splice(0, arr.length - 5000);
    store.emit('log', e);
  });
}
