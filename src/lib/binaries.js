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
 *  - exécutable empaqueté : 1. à côté de l'exécutable (yt-dlp.exe, ffmpeg.exe sous Windows)
 *    2. <dossier de l'exécutable>/bin
 *  - en dev : <racine du projet>/bin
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
    packaged = isPackaged()
  } = {}
) {
  const pth = pathFor(platform);
  const file = platform === 'win32' ? `${name}.exe` : name;
  const execDir = pth.dirname(execPath);
  const dirs = packaged ? [execDir, pth.join(execDir, 'bin')] : [pth.join(projectRoot, 'bin')];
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
