import { spawn } from 'node:child_process';

/** Commande d'ouverture du navigateur par défaut selon la plateforme. */
export function browserCommand(url, platform = process.platform) {
  if (platform === 'win32') {
    // cmd /c start "" <url> : le "" est le titre de fenêtre (obligatoire quand l'URL est entre guillemets).
    return { command: 'cmd', args: ['/c', 'start', '""', url], options: { windowsVerbatimArguments: true } };
  }
  if (platform === 'darwin') return { command: 'open', args: [url], options: {} };
  return { command: 'xdg-open', args: [url], options: {} };
}

/** Ouverture automatique : mode empaqueté seulement, jamais pendant les tests, désactivable par YTD_NO_BROWSER=1. */
export function shouldOpenBrowser({ packaged, env = process.env }) {
  if (!packaged) return false;
  if (String(env.YTD_NO_BROWSER ?? '').trim() === '1') return false;
  if (env.NODE_TEST_CONTEXT) return false;
  return true;
}

/** Ouvre l'URL dans le navigateur par défaut. N'échoue jamais (erreur ignorée). */
export function openBrowser(url, { platform = process.platform, spawnImpl = spawn } = {}) {
  const { command, args, options } = browserCommand(url, platform);
  try {
    const child = spawnImpl(command, args, { ...options, stdio: 'ignore', detached: true, windowsHide: true });
    child.on?.('error', () => {});
    child.unref?.();
    return true;
  } catch {
    return false;
  }
}
