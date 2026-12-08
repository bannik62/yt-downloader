// Télécharge yt-dlp.exe et ffmpeg.exe (Windows x64) dans dist/win/, avec vérification SHA-256.
// Node pur, ESM : fonctionne sous Windows (PowerShell/cmd) comme sous Linux, sans curl/unzip/tar/bash.
//
//   node scripts/fetch-binaries.js [--out dist/win] [--force]
//
//  - yt-dlp.exe : dernière version officielle (GitHub yt-dlp/yt-dlp), vérifiée avec SHA2-256SUMS.
//  - ffmpeg.exe : gyan.dev « release essentials » (somme publiée en .sha256) ; repli BtbN win64 gpl
//    (checksums.sha256) si gyan.dev est injoignable. Seul ffmpeg.exe est extrait du zip.
//    ffprobe.exe n'est PAS nécessaire (yt-dlp -x --audio-format mp3 --embed-metadata fonctionne avec ffmpeg seul).
//  - Somme différente = échec dur (fichier supprimé, code de sortie 1). Aucun binaire non vérifié n'est conservé.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchFfmpeg, fetchYtdlp } from '../src/lib/binfetch.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export { FFMPEG_SOURCES, YTDLP_BASE } from '../src/lib/binfetch.js';

/**
 * @param {object} [o]
 * @param {string} [o.outDir]   dossier de sortie (dist/win)
 * @param {string} [o.cacheDir] dossier de travail (dist/cache)
 * @param {typeof fetch} [o.fetchImpl]
 * @param {boolean} [o.force]   retélécharger même si déjà à jour
 * @returns {Promise<{ ytdlp: string, ffmpeg: string }>}
 */
export async function fetchBinaries({
  outDir = path.join(ROOT, 'dist', 'win'),
  cacheDir = path.join(ROOT, 'dist', 'cache'),
  fetchImpl = fetch,
  force = false,
  log = (m) => console.log(m)
} = {}) {
  await fsp.mkdir(outDir, { recursive: true });
  await fsp.mkdir(cacheDir, { recursive: true });
  const ytdlp = await fetchYtdlp({ outDir, fetchImpl, force, log });
  const ffmpeg = await fetchFfmpeg({ outDir, cacheDir, fetchImpl, force, log });
  return { ytdlp, ffmpeg };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outDir = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : undefined;
  try {
    await fetchBinaries({ outDir, force: args.includes('--force') });
  } catch (e) {
    console.error(`fetch-binaries : ${e.message}`);
    process.exit(1);
  }
}
