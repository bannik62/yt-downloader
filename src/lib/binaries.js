import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './config.js';

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Cherche un binaire (yt-dlp, ffmpeg) :
 *  1. <dossier de l'exécutable>/bin/  (futur .exe Node SEA / pkg)
 *  2. <racine du projet>/bin/         (dev)
 *  3. sinon le nom nu, résolu par le PATH au moment du spawn.
 *
 * @returns {{ path: string, fromBin: boolean }}
 */
export function resolveBinary(
  name,
  {
    execPath = process.execPath,
    projectRoot = PROJECT_ROOT,
    platform = process.platform,
    exists = isFile
  } = {}
) {
  const file = platform === 'win32' ? `${name}.exe` : name;
  const dirs = [path.join(path.dirname(execPath), 'bin'), path.join(projectRoot, 'bin')];
  for (const dir of dirs) {
    const candidate = path.join(dir, file);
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
