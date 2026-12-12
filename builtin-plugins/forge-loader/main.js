'use strict';
/**
 * Forge loader provider. Versions come from the Forge maven metadata; the
 * installation itself is delegated to ctx.core.forgeInstaller.
 */
const META = 'https://files.minecraftforge.net/net/minecraftforge/forge';
const MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';

module.exports = {
  activate(ctx) {
    let promoCache = null;
    const promos = async () => {
      if (!promoCache) promoCache = ctx.net.getJSON(`${META}/promotions_slim.json`).then((j) => j.promos || {}).catch(() => ({}));
      return promoCache;
    };

    ctx.loaders.register({
      id: 'forge',
      name: 'Forge',
      description: 'The original mod loader with the largest mod library',
      async getVersions(mcVersion) {
        const [meta, promo] = await Promise.all([ctx.net.getJSON(`${MAVEN}/maven-metadata.json`).catch(() => ctx.net.getJSON(`${META}/maven-metadata.json`)), promos()]);
        const list = (meta[mcVersion] || []).slice().reverse();
        const recommended = promo[`${mcVersion}-recommended`];
        const latest = promo[`${mcVersion}-latest`];
        return list.map((full) => {
          const version = full.startsWith(`${mcVersion}-`) ? full.slice(mcVersion.length + 1) : full;
          const base = version.split('-')[0];
          return { version, stable: base === recommended || (!recommended && base === latest), full };
        });
      },
      async install(mcVersion, loaderVersion, { task }) {
        const full = loaderVersion.startsWith(`${mcVersion}-`) ? loaderVersion : `${mcVersion}-${loaderVersion}`;
        return ctx.core.forgeInstaller.installFromInstaller(ctx.core, {
          url: `${MAVEN}/${full}/forge-${full}-installer.jar`,
          mcVersion,
          label: `Forge ${loaderVersion}`,
          task,
        });
      },
    });
  },
};
