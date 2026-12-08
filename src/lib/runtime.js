/**
 * Détection du mode « empaqueté » (exécutable unique) :
 *  - Node SEA : `node:sea`.isSea()
 *  - @yao-pkg/pkg : process.pkg
 * `proc` et `getSea` sont injectables pour les tests.
 */
function defaultGetSea() {
  return typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('node:sea') : null;
}

export function isPackaged({ proc = process, getSea = defaultGetSea } = {}) {
  if (proc.pkg) return true;
  try {
    return Boolean(getSea()?.isSea?.());
  } catch {
    return false;
  }
}
