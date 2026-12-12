'use strict';
/**
 * JVM optimizer – demonstrates the `launch:before` hook.
 * The hook receives the full launch context and may change the java binary,
 * JVM / game arguments, environment, working directory… or abort the launch.
 */
const PRESETS = {
  g1: [
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:+AlwaysPreTouch',
    '-XX:G1NewSizePercent=30',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-XX:G1MixedGCLiveThresholdPercent=90',
    '-XX:G1RSetUpdatingPauseTimePercent=5',
    '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem',
    '-XX:MaxTenuringThreshold=1',
  ],
  zgc: ['-XX:+UseZGC', '-XX:+ZGenerational', '-XX:+DisableExplicitGC', '-XX:+AlwaysPreTouch'],
};

module.exports = {
  activate(ctx) {
    let launches = ctx.storage.get('launches', 0);

    ctx.hooks.on('launch:before', (launch) => {
      if (!ctx.settings.get('enabled', true)) return;
      let preset = ctx.settings.get('preset', 'g1');
      const major = (launch.javaInfo && launch.javaInfo.major) || 8;
      if (preset === 'zgc' && major < 21) preset = 'g1'; // generational ZGC needs Java 21
      // The launcher core may already have added its own G1 set: drop it so the
      // two never fight (two collectors on one command line makes Java exit).
      if (Array.isArray(launch.coreGcFlags)) {
        launch.jvmArgs = launch.jvmArgs.filter((a) => !launch.coreGcFlags.includes(a));
        launch.coreGcFlags = null;
      }
      const flags = PRESETS[preset].filter((f) => !launch.jvmArgs.some((a) => a.split('=')[0] === f.split('=')[0]));
      // Insert right before the main class arguments (i.e. after memory flags)
      launch.jvmArgs.splice(2, 0, ...flags);
      return launch;
      launches += 1;
      ctx.storage.set('launches', launches);
      ctx.send('stats', { launches, preset });
      ctx.log.info(`added ${flags.length} ${preset} flags to ${launch.instance.name}`);
    });

    ctx.ipc.handle('stats', () => ({
      launches,
      enabled: ctx.settings.get('enabled', true),
      preset: ctx.settings.get('preset', 'g1'),
    }));
  },
};
