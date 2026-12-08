// Téléchargement vérifié de yt-dlp.exe et ffmpeg.exe (Windows x64).
// Partagé par scripts/fetch-binaries.js (build) et par l'exécutable (premier lancement : src/lib/setup.js).
// Node pur, sans curl/unzip ; adm-zip (dépendance de production) est embarqué dans le bundle.
//
//  - yt-dlp.exe : dernière version officielle (GitHub yt-dlp/yt-dlp), vérifiée avec SHA2-256SUMS.
//  - ffmpeg.exe : gyan.dev « release essentials » (somme publiée en .sha256) ; repli BtbN win64 gpl
//    (checksums.sha256) si gyan.dev est injoignable. Seul ffmpeg.exe est extrait du zip.
//    ffprobe.exe n'est PAS nécessaire (yt-dlp -x --audio-format mp3 --embed-metadata fonctionne avec ffmpeg seul).
//  - Somme différente = échec dur (fichier supprimé). Chaque fichier est écrit en .part puis renommé
//    une fois le SHA-256 vérifié : aucun binaire non vérifié n'est conservé.
import fsp from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  ChecksumError,
  downloadFile,
  fetchText,
  formatSize,
  parseChecksums,
  parseSingleChecksum,
  sha256File
} from './download.js';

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

export async function exists(file) {
  try {
    return (await fsp.stat(file)).isFile();
  } catch {
    return false;
  }
}

/** @param {{ outDir: string, fetchImpl?: typeof fetch, force?: boolean, log?: (m: string) => void, onProgress?: (p: {received: number, total: number|null}) => void }} o */
export async function fetchYtdlp({ outDir, fetchImpl = fetch, force = false, log = () => {}, onProgress }) {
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
    label: 'yt-dlp.exe',
    onProgress
  });
  log(`yt-dlp.exe : OK (${formatSize(size)}, SHA-256 vérifié)`);
  return dest;
}

async function extractFfmpeg({ zipPath, dest }) {
  const zip = new AdmZip(zipPath);
  const entry = zip.getEntries().find((e) => !e.isDirectory && /(^|\/)bin\/ffmpeg\.exe$/i.test(e.entryName));
  if (!entry) throw new Error('ffmpeg.exe introuvable dans le zip');
  const part = `${dest}.part`;
  await fsp.writeFile(part, entry.getData());
  await fsp.rename(part, dest);
}

/** `cacheDir` : dossier de travail (zip, marqueur de somme). `onPhase('download'|'extract')` annonce l'étape. */
export async function fetchFfmpeg({ outDir, cacheDir, fetchImpl = fetch, force = false, log = () => {}, onProgress, onPhase }) {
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
    onPhase?.('download');
    log(`ffmpeg : téléchargement depuis ${source.name} (~100 Mo)…`);
    try {
      await downloadFile(source.zipUrl, zipPath, { expectedSha256: expected, fetchImpl, label: `ffmpeg (${source.name})`, onProgress });
    } catch (e) {
      if (e instanceof ChecksumError) throw e; // somme fausse : jamais de repli silencieux
      errors.push(`${source.name} : ${e.message}`);
      continue;
    }
    onPhase?.('extract');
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
 * Retélécharge yt-dlp.exe (dernière version, SHA-256 vérifié) dans `binDir`.
 * Rien d'automatique : à appeler à la demande. Sous Windows, ne pas l'appeler pendant un téléchargement
 * en cours (yt-dlp.exe en cours d'exécution ne peut pas être remplacé).
 */
export function updateYtDlp({ binDir, fetchImpl, log, onProgress } = {}) {
  return fetchYtdlp({ outDir: binDir, fetchImpl, force: true, log, onProgress });
}
