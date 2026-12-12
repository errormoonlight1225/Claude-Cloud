/* global OpenCraft */
OpenCraft.definePlugin('jvm-optimizer', (api, oc) => {
  const { h, t } = oc;
  oc.i18n.add('zh-CN', {
    'jvmopt.title': 'JVM 性能优化',
    'jvmopt.enabled': '启用优化参数',
    'jvmopt.enabledDesc': '在每次启动游戏时自动注入 GC 调优参数',
    'jvmopt.preset': 'GC 预设',
    'jvmopt.presetDesc': 'ZGC 需要 Java 21+，不满足时自动回退到 G1',
    'jvmopt.widget': '已为 {n} 次启动注入优化参数 · 当前预设 {p}',
  });
  oc.i18n.add('en-US', {
    'jvmopt.title': 'JVM optimizer',
    'jvmopt.enabled': 'Enable optimized flags',
    'jvmopt.enabledDesc': 'Inject tuned GC flags on every launch',
    'jvmopt.preset': 'GC preset',
    'jvmopt.presetDesc': 'ZGC needs Java 21+, falls back to G1 otherwise',
    'jvmopt.widget': 'Optimized {n} launches · preset {p}',
  });

  const settings = () => (oc.store.config.pluginSettings || {})['jvm-optimizer'] || {};
  const save = (key, value) => {
    const all = { ...(oc.store.config.pluginSettings || {}) };
    all['jvm-optimizer'] = { ...settings(), [key]: value };
    return oc.store.patchConfig({ pluginSettings: all });
  };

  api.ui.addSettingsSection({
    id: 'main',
    title: t('jvmopt.title'),
    render(el) {
      const s = settings();
      el.append(
        oc.ui.settingRow({
          title: t('jvmopt.enabled'),
          desc: t('jvmopt.enabledDesc'),
          control: oc.ui.toggle(s.enabled !== false, (v) => save('enabled', v)),
        }),
        oc.ui.settingRow({
          title: t('jvmopt.preset'),
          desc: t('jvmopt.presetDesc'),
          control: oc.ui.segmented(
            [
              { value: 'g1', label: 'G1GC' },
              { value: 'zgc', label: 'ZGC' },
            ],
            s.preset || 'g1',
            (v) => save('preset', v)
          ),
        })
      );
    },
  });

  api.ui.addHomeWidget({
    id: 'stats',
    title: t('jvmopt.title'),
    render(el) {
      const line = h('div', { class: 'row muted' }, oc.html(`<span class="badge accent">${oc.icon('zap')}GC</span>`), h('span', {}, '…'));
      el.append(line);
      const draw = (s) => (line.lastChild.textContent = t('jvmopt.widget', { n: s.launches, p: (s.preset || 'g1').toUpperCase() }));
      api.invoke('stats').then(draw);
      api.on('stats', draw);
    },
  });
});
