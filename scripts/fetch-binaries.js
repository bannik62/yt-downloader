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
import {
  ChecksumError,
  downloadFile,
  fetchText,
  formatSize,
  parseChecksums,
  parseSingleChecksum,
  sha256File
} from './lib/download.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const YTDLP_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
export const FFMPEG_SOURCES = [
  {
    name: 'gyan.dev (release essentials)',
    zipUrl: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
    // fichier .sha256 : une somme seule
    async expectedSha(fetchText_, opts) {
      const sha = parseSingleChecksum(await fetchText_(`${this.zipUrl}.sha256`, opts));
      if (!sha) throw new Error('fichier .sha256 de gyan.dev illisible');
      return sha;
    }
  },
  {
    name: 'BtbN (win64 gpl)',
    zipUrl: 'https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip',
    async expectedSha(fetchText_, opts) {
      const sums = parseChecksums(
        await fetchText_('https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/checksums.sha256', opts)
      );
      const sha = sums.get('ffmpeg-master-latest-win64-gpl.zip');
      if (!sha) throw new Error('checksums.sha256 de BtbN : somme du zip introuvable');
      return sha;
    }
  }
];

async function exists(file) {
  try {
    return (await fsp.stat(file)).isFile();
  } catch {
    return false;
  }
}

async function fetchYtdlp({ outDir, fetchImpl, force, log }) {
  const dest = path.join(outDir, 'yt-dlp.exe');
  const sums = parseChecksums(await fetchText(`${YTDLP_BASE}/SHA2-256SUMS`, { fetchImpl }));
  const expected = sums.get('yt-dlp.exe');
  if (!expected) throw new Error('SHA2-256SUMS : somme de yt-dlp.exe introuvable');
  if (!force && (await exists(dest)) && (await sha256File(dest)) === expected) {
    log('yt-dlp.exe : déjà à jour (SHA-256 vérifié)');
    return dest;
  }
  log('yt-dlp.exe : téléchargement…');
  const { size } = await downloadFile(`${YTDLP_BASE}/yt-dlp.exe`, dest, {
    expectedSha256: expected,
    fetchImpl,
    label: 'yt-dlp.exe'
  });
  log(`yt-dlp.exe : OK (${formatSize(size)}, SHA-256 vérifié)`);
  return dest;
}

async function extractFfmpeg({ zipPath, dest }) {
  const { default: AdmZip } = await import('adm-zip');
  const zip = new AdmZip(zipPath);
  const entry = zip.getEntries().find((e) => !e.isDirectory && /(^|\/)bin\/ffmpeg\.exe$/i.test(e.entryName));
  if (!entry) throw new Error('ffmpeg.exe introuvable dans le zip');
  const part = `${dest}.part`;
  await fsp.writeFile(part, entry.getData());
  await fsp.rename(part, dest);
}

async function fetchFfmpeg({ outDir, cacheDir, fetchImpl, force, log }) {
  const dest = path.join(outDir, 'ffmpeg.exe');
  const errors = [];
  for (const source of FFMPEG_SOURCES) {
    let expected;
    try {
      expected = await source.expectedSha(fetchText, { fetchImpl });
    } catch (e) {
      errors.push(`${source.name} : ${e.message}`);
      continue;
    }
    const marker = path.join(cacheDir, 'ffmpeg.zip.sha256');
    if (!force && (await exists(dest)) && (await exists(marker)) && (await fsp.readFile(marker, 'utf8')).trim() === expected) {
      log(`ffmpeg.exe : déjà à jour (${source.name})`);
      return dest;
    }
    const zipPath = path.join(cacheDir, 'ffmpeg.zip');
    log(`ffmpeg : téléchargement depuis ${source.name} (~100 Mo)…`);
    try {
      await downloadFile(source.zipUrl, zipPath, { expectedSha256: expected, fetchImpl, label: `ffmpeg (${source.name})` });
    } catch (e) {
      if (e instanceof ChecksumError) throw e; // somme fausse : jamais de repli silencieux
      errors.push(`${source.name} : ${e.message}`);
      continue;
    }
    try {
      await extractFfmpeg({ zipPath, dest });
      await fsp.writeFile(marker, `${expected}\n`);
    } finally {
      await fsp.rm(zipPath, { force: true });
    }
    log(`ffmpeg.exe : OK (${formatSize((await fsp.stat(dest)).size)}, zip vérifié par SHA-256)`);
    return dest;
  }
  throw new Error(`ffmpeg : aucune source n'a répondu — ${errors.join(' ; ')}`);
}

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
