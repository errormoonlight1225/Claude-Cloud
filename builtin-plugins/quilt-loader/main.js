'use strict';
const META = 'https://meta.quiltmc.org/v3';

module.exports = {
  activate(ctx) {
    ctx.loaders.register({
      id: 'quilt',
      name: 'Quilt',
      description: 'The mod-loader that cares',
      async getVersions(mcVersion) {
        const list = await ctx.net.getJSON(`${META}/versions/loader/${encodeURIComponent(mcVersion)}`);
        return list.map((e) => ({ version: e.loader.version, stable: !/beta|pre|rc/.test(e.loader.version) }));
      },
      async install(mcVersion, loaderVersion, { task }) {
        if (task) task.update({ stage: 'loader', detail: `Quilt ${loaderVersion}` });
        const profile = await ctx.net.getJSON(
          `${META}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`
        );
        ctx.core.versions.saveVersionJson(profile);
        return profile.id;
      },
    });
  },
};
