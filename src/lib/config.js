import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PORT = 3939;
export const DEFAULT_PLAYLIST_END = 10;
export const MAX_PLAYLIST_END = 50;

/** Racine du projet (dossier qui contient src/, public/ et bin/ en dev). */
export const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);

function isTrue(v) {
  return ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
}

function intInRange(raw, def, min, max, name) {
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} invalide (entier ${min}..${max} attendu)`);
  }
  return n;
}

/** Module `path` de la plateforme visée (permet de tester les chemins Windows depuis Linux). */
export function pathFor(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function expandHome(p, home, pth) {
  if (p === '~') return home;
  if (p.startsWith('~/') || p.startsWith('~\\')) return pth.join(home, p.slice(2));
  return p;
}

/** Dossier des MP3 par défaut : ~/Music/yt-downloader (Windows : %USERPROFILE%\Music\yt-downloader). */
export function defaultDownloadDir(env, platform, home) {
  const pth = pathFor(platform);
  const base = platform === 'win32' ? env.USERPROFILE || home : home;
  return pth.join(base, 'Music', 'yt-downloader');
}

/** Dossier de données de l'appli (cookies...) : Windows %LOCALAPPDATA%\yt-downloader, sinon XDG. */
export function defaultDataDir(env, platform, home) {
  const pth = pathFor(platform);
  if (platform === 'win32') {
    return pth.join(env.LOCALAPPDATA || pth.join(home, 'AppData', 'Local'), 'yt-downloader');
  }
  return pth.join(env.XDG_DATA_HOME || pth.join(home, '.local', 'share'), 'yt-downloader');
}

/**
 * Lit la configuration depuis les variables d'environnement.
 *  PORT                    port HTTP (3939)
 *  YTD_LAN=1               écoute sur 0.0.0.0 au lieu de 127.0.0.1
 *  YTD_DOWNLOAD_DIR        dossier des MP3 (~/Music/yt-downloader ; Windows : %USERPROFILE%\Music\yt-downloader)
 *  YTD_DATA_DIR            dossier de données, cookies (Windows : %LOCALAPPDATA%\yt-downloader)
 *  YTD_NO_BROWSER=1        n'ouvre pas le navigateur au lancement de l'exécutable
 *  YTD_CONCURRENCY         téléchargements en parallèle (1)
 *  YTD_PLAYLIST_END        nb max de titres par playlist (10)
 */
export function loadConfig(
  env = process.env,
  { platform = process.platform, home = os.homedir() } = {}
) {
  const lan = isTrue(env.YTD_LAN);
  const pth = pathFor(platform);
  return {
    lan,
    host: lan ? '0.0.0.0' : '127.0.0.1',
    port: intInRange(env.PORT, DEFAULT_PORT, 1, 65535, 'PORT'),
    downloadDir: pth.resolve(
      expandHome(env.YTD_DOWNLOAD_DIR || defaultDownloadDir(env, platform, home), home, pth)
    ),
    dataDir: pth.resolve(
      expandHome(env.YTD_DATA_DIR || defaultDataDir(env, platform, home), home, pth)
    ),
    concurrency: intInRange(env.YTD_CONCURRENCY, 1, 1, 4, 'YTD_CONCURRENCY'),
    playlistEnd: intInRange(
      env.YTD_PLAYLIST_END,
      DEFAULT_PLAYLIST_END,
      1,
      MAX_PLAYLIST_END,
      'YTD_PLAYLIST_END'
    ),
    publicDir: path.join(PROJECT_ROOT, 'public'),
    logLevel: env.LOG_LEVEL || 'info'
  };
}
