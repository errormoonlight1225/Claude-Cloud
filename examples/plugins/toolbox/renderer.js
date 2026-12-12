/* global OpenCraft */
OpenCraft.definePlugin('toolbox', (api, oc) => {
  const { h, html, icon, esc } = oc;
  const zh = /^zh/.test(oc.i18n.language());
  const L = (a, b) => (zh ? a : b);
  const fmt = (n) => (n > 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : `${(n / 1048576).toFixed(1)} MB`);

  api.ui.registerPage({
    id: 'toolbox',
    title: L('工具箱', 'Toolbox'),
    icon: 'cpu',
    order: 200,
    async render(el) {
      const sys = h('div', { class: 'card' });
      const usage = h('div', { class: 'card' });
      const term = h('div', { class: 'card' });
      el.append(
        h('div', { class: 'grid cols-2' }, h('div', {}, h('div', { class: 'section-title', style: { marginTop: '4px' } }, L('系统信息', 'System')), sys), h('div', {}, h('div', { class: 'section-title', style: { marginTop: '4px' } }, L('磁盘占用', 'Disk usage')), usage)),
        h('div', { class: 'section-title' }, html(icon('terminal')), L('在实例目录中执行命令', 'Run a command in an instance folder')),
        term
      );

      const info = await api.invoke('sysinfo');
      sys.append(
        h(
          'div',
          { class: 'kv' },
          ...[
            [L('主机名', 'Hostname'), info.hostname],
            [L('系统', 'OS'), info.platform],
            ['CPU', `${info.cpu} × ${info.cores}`],
            [L('架构', 'Arch'), info.arch],
            [L('内存', 'Memory'), `${fmt(info.totalMem - info.freeMem)} / ${fmt(info.totalMem)}`],
            ['Electron / Node', `${info.electron} / ${info.node}`],
          ].flatMap(([k, v]) => [h('div', { class: 'k' }, k), h('div', { class: 'v' }, v)])
        )
      );

      const drawUsage = async () => {
        usage.innerHTML = '';
        usage.append(h('div', { class: 'row muted small' }, h('div', { class: 'spinner' }), L('统计中…', 'Calculating…')));
        const u = await api.invoke('usage');
        usage.innerHTML = '';
        const total = Object.values(u).reduce((a, b) => a + b, 0) || 1;
        for (const [k, v] of Object.entries(u)) {
          usage.append(
            h(
              'div',
              { style: { marginBottom: '10px' } },
              h('div', { class: 'row small' }, h('span', { class: 'grow' }, k), h('span', { class: 'faint mono' }, fmt(v))),
              oc.ui.progressBar(v / total)
            )
          );
        }
        usage.append(
          h('button', {
            class: 'btn sm',
            onclick: async () => {
              await api.invoke('clearCache');
              oc.ui.toast(L('缓存已清理', 'Cache cleared'), 'success');
              drawUsage();
            },
          }, html(icon('trash')), L('清理缓存', 'Clear cache'))
        );
      };
      drawUsage();

      const instSel = oc.ui.select(
        [{ value: '', label: L('启动器数据目录', 'Launcher data dir') }, ...oc.store.instances.map((i) => ({ value: i.id, label: i.name }))],
        '',
        () => {}
      );
      instSel.style.width = '220px';
      const cmd = h('input', { class: 'input mono', placeholder: oc.store.info.platform === 'win32' ? 'dir' : 'ls -la' });
      const out = h('div', { class: 'console', style: { height: '260px', minHeight: '0', marginTop: '12px' } });
      const run = async () => {
        if (!cmd.value.trim()) return;
        out.append(h('div', { class: 'ln oc' }, `$ ${cmd.value}`));
        const r = await api.invoke('run', cmd.value, instSel.value || null);
        if (r.stdout) out.append(h('div', { class: 'ln' }, r.stdout));
        if (r.stderr) out.append(h('div', { class: 'ln error' }, r.stderr));
        out.append(h('div', { class: `ln ${r.code ? 'warn' : 'oc'}` }, `exit ${r.code}`));
        out.scrollTop = out.scrollHeight;
      };
      cmd.addEventListener('keydown', (e) => e.key === 'Enter' && run());
      term.append(h('div', { class: 'row' }, instSel, cmd, h('button', { class: 'btn primary', onclick: run }, html(icon('play')), L('执行', 'Run'))), out);
    },
  });
});
