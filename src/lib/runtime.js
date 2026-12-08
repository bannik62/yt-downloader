/**
 * Détection du mode « empaqueté » (exécutable unique) :
 *  - Node SEA : `node:sea`.isSea()
 *  - @yao-pkg/pkg : process.pkg
 *  - Electron empaqueté (electron-builder) : process.versions.electron présent et pas process.defaultApp
 *    (process.defaultApp vaut true quand Electron est lancé en dev avec « electron . »)
 * `proc` et `getSea` sont injectables pour les tests.
 */
function defaultGetSea() {
  return typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('node:sea') : null;
}

export function isPackaged({ proc = process, getSea = defaultGetSea } = {}) {
  if (proc.pkg) return true;
  if (proc.versions?.electron && !proc.defaultApp) return true;
  try {
    return Boolean(getSea()?.isSea?.());
  } catch {
    return false;
  }
}
