/**
 * Options de la fenêtre Electron et choix de l'URL. Fonctions pures, sans dépendance à Electron
 * (testables avec node:test).
 */

/** Fenêtre principale : environ 1100x800, barre de menu masquée. */
export function windowOptions() {
  return {
    width: 1100,
    height: 800,
    autoHideMenuBar: true,
    title: 'yt-downloader',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  };
}

/** URL du serveur local chargé dans la fenêtre. */
export function appUrl(port) {
  return `http://127.0.0.1:${port}`;
}

/** Vrai si `target` est une page du serveur local (même origine) ; sinon c'est un lien externe. */
export function isInternalUrl(target, localUrl) {
  try {
    return new URL(target).origin === new URL(localUrl).origin;
  } catch {
    return false;
  }
}

/** Vrai si le lien externe peut être ouvert dans le navigateur système (http/https uniquement). */
export function isSafeExternalUrl(target) {
  try {
    return ['http:', 'https:'].includes(new URL(target).protocol);
  } catch {
    return false;
  }
}
