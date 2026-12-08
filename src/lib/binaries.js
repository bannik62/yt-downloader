import fs from 'node:fs';
import { PROJECT_ROOT, pathFor } from './config.js';
import { isPackaged } from './runtime.js';

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Cherche un binaire (yt-dlp, ffmpeg) :
 *  - exécutable empaqueté : 1. à côté de l'exécutable (yt-dlp.exe, ffmpeg.exe sous Windows ;
 *    version portable Electron : dossier de l'exe donné par PORTABLE_EXECUTABLE_DIR, car process.execPath
 *    pointe alors vers une copie extraite dans un dossier temporaire)
 *    2. <dossier de l'exécutable>/bin
 *  - en dev : <racine du projet>/bin
 *    3. `extraDirs` (ex. %LOCALAPPDATA%\yt-downloader\bin, où l'exécutable télécharge yt-dlp/ffmpeg)
 *  - puis le PATH (le nom nu est résolu au moment du spawn).
 * Plateforme, chemins et détection du mode empaqueté sont injectables pour les tests.
 *
 * @returns {{ path: string, fromBin: boolean }}
 */
export function resolveBinary(
  name,
  {
    execPath = process.execPath,
    projectRoot = PROJECT_ROOT,
    platform = process.platform,
    exists = isFile,
    packaged = isPackaged(),
    extraDirs = [],
    env = process.env
  } = {}
) {
  const pth = pathFor(platform);
  const file = platform === 'win32' ? `${name}.exe` : name;
  const execDir = env.PORTABLE_EXECUTABLE_DIR || pth.dirname(execPath);
  const dirs = packaged ? [execDir, pth.join(execDir, 'bin'), ...extraDirs] : [pth.join(projectRoot, 'bin')];
  for (const dir of dirs) {
    const candidate = pth.join(dir, file);
    if (exists(candidate)) return { path: candidate, fromBin: true };
  }
  return { path: name, fromBin: false };
}

export function resolveTools(opts) {
  return {
    ytdlp: resolveBinary('yt-dlp', opts),
    ffmpeg: resolveBinary('ffmpeg', opts)
  };
}

/** Vrai si `name` (yt-dlp, ffmpeg) existe dans un dossier du PATH. */
export function isOnPath(name, { env = process.env, platform = process.platform, exists = isFile } = {}) {
  const pth = pathFor(platform);
  const file = platform === 'win32' ? `${name}.exe` : name;
  const raw = platform === 'win32' ? env.Path ?? env.PATH ?? '' : env.PATH ?? '';
  return raw
    .split(pth.delimiter)
    .filter(Boolean)
    .some((dir) => exists(pth.join(dir, file)));
}
