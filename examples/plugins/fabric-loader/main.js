'use strict';
/**
 * Fabric Loader – registers a mod loader provider.
 * Shows how a plugin can extend the core installer with ctx.loaders.register().
 */
const META = 'https://meta.fabricmc.net/v2';

module.exports = {
  activate(ctx) {
    ctx.loaders.register({
      id: 'fabric',
      name: 'Fabric',
      description: 'Lightweight, modular mod loader',
      async getVersions(mcVersion) {
        const list = await ctx.net.getJSON(`${META}/versions/loader/${encodeURIComponent(mcVersion)}`);
        return list.map((e) => ({ version: e.loader.version, stable: !!e.loader.stable }));
      },
      async install(mcVersion, loaderVersion, { task }) {
        if (task) task.update({ stage: 'loader', detail: `Fabric ${loaderVersion}` });
        const url = `${META}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
        const profile = await ctx.net.getJSON(url);
        ctx.core.versions.saveVersionJson(profile);
        ctx.log.info(`installed ${profile.id}`);
        return profile.id;
      },
    });
  },
};
