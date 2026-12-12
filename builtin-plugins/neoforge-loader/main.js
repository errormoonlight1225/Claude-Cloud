'use strict';
/**
 * NeoForge loader provider.
 *   1.20.1        net.neoforged:forge     1.20.1-47.1.x
 *   1.20.2+       net.neoforged:neoforge  <mcMinor>.<mcPatch>.<build>  (20.4.237 → 1.20.4, 21.0.x → 1.21)
 */
const MAVEN = 'https://maven.neoforged.net/releases';
const API = 'https://maven.neoforged.net/api/maven/versions/releases';

/** Minecraft version a neoforge version belongs to. */
function mcOf(v) {
  const [a, b] = v.split(/[.-]/).map(Number);
  if (!a) return null;
  if (a >= 25) return `${a}.${b}`; // year-based Minecraft versions (e.g. 26.1)
  return b ? `1.${a}.${b}` : `1.${a}`;
}

module.exports = {
  activate(ctx) {
    const cache = {};
    const versionsOf = (artifact) =>
      (cache[artifact] =
        cache[artifact] ||
        ctx.net
          .getJSON(`${API}/net/neoforged/${artifact}`)
          .then((j) => j.versions || [])
          .catch((err) => {
            delete cache[artifact];
            throw err;
          }));

    ctx.loaders.register({
      id: 'neoforge',
      name: 'NeoForge',
      description: 'Community-driven continuation of Forge',
      async getVersions(mcVersion) {
        if (mcVersion === '1.20.1') {
          const list = await versionsOf('forge');
          return list.filter((v) => v.startsWith('1.20.1-')).reverse().map((v) => ({ version: v.slice(7), stable: true, artifact: 'forge' }));
        }
        const list = await versionsOf('neoforge');
        return list
          .filter((v) => mcOf(v) === mcVersion)
          .reverse()
          .map((v) => ({ version: v, stable: !/beta|alpha/i.test(v) }));
      },
      async install(mcVersion, loaderVersion, { task }) {
        const legacy = mcVersion === '1.20.1';
        const artifact = legacy ? 'forge' : 'neoforge';
        const full = legacy ? `1.20.1-${loaderVersion}` : loaderVersion;
        return ctx.core.forgeInstaller.installFromInstaller(ctx.core, {
          url: `${MAVEN}/net/neoforged/${artifact}/${full}/${artifact}-${full}-installer.jar`,
          mcVersion,
          label: `NeoForge ${loaderVersion}`,
          task,
        });
      },
    });
  },
};
