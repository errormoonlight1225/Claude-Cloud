'use strict';
/**
 * Mod loader registry. The core only knows "vanilla"; Fabric, Quilt, Forge…
 * are contributed by plugins via `ctx.loaders.register(...)`.
 *
 * A loader provider looks like:
 * {
 *   id: 'fabric',
 *   name: 'Fabric',
 *   icon?: '<svg…>',
 *   async getVersions(mcVersion) -> [{ version, stable }]
 *   async install(mcVersion, loaderVersion, { task, core }) -> versionId
 * }
 */
const registry = new Map();

function register(provider, owner = null) {
  if (!provider || !provider.id || typeof provider.install !== 'function') throw new Error('Invalid loader provider');
  if (provider.id === 'vanilla') throw new Error('"vanilla" is reserved');
  registry.set(provider.id, { ...provider, owner });
  return () => registry.delete(provider.id);
}

function removeOwner(owner) {
  for (const [id, p] of registry) if (p.owner === owner) registry.delete(id);
}

function get(id) {
  return registry.get(id) || null;
}

function list() {
  return [{ id: 'vanilla', name: 'Vanilla', owner: null }].concat(
    [...registry.values()].map((p) => ({ id: p.id, name: p.name, icon: p.icon || null, owner: p.owner, description: p.description || '' }))
  );
}

async function getVersions(id, mcVersion) {
  const p = get(id);
  if (!p) return [];
  return (await p.getVersions(mcVersion)) || [];
}

module.exports = { register, removeOwner, get, list, getVersions };
