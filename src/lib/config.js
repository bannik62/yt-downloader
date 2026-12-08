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

function expandHome(p, home) {
  if (p === '~') return home;
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(home, p.slice(2));
  return p;
}

/** Dossier de données de l'appli (cookies...). */
export function defaultDataDir(env, platform, home) {
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'yt-downloader');
  }
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'yt-downloader');
}

/**
 * Lit la configuration depuis les variables d'environnement.
 *  PORT                    port HTTP (3939)
 *  YTD_LAN=1               écoute sur 0.0.0.0 au lieu de 127.0.0.1
 *  YTD_DOWNLOAD_DIR        dossier des MP3 (~/Music/yt-downloader)
 *  YTD_DATA_DIR            dossier de données (cookies)
 *  YTD_CONCURRENCY         téléchargements en parallèle (1)
 *  YTD_PLAYLIST_END        nb max de titres par playlist (10)
 */
export function loadConfig(
  env = process.env,
  { platform = process.platform, home = os.homedir() } = {}
) {
  const lan = isTrue(env.YTD_LAN);
  return {
    lan,
    host: lan ? '0.0.0.0' : '127.0.0.1',
    port: intInRange(env.PORT, DEFAULT_PORT, 1, 65535, 'PORT'),
    downloadDir: path.resolve(
      expandHome(env.YTD_DOWNLOAD_DIR || path.join(home, 'Music', 'yt-downloader'), home)
    ),
    dataDir: path.resolve(
      expandHome(env.YTD_DATA_DIR || defaultDataDir(env, platform, home), home)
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
