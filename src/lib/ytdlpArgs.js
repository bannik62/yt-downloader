import path from 'node:path';

/**
 * Arguments yt-dlp pour un téléchargement MP3.
 * La limite de playlist passe par --playlist-end (jamais --max-downloads).
 *
 * @param {object} o
 * @param {string} o.url            URL déjà validée
 * @param {string} o.outputDir
 * @param {number} o.playlistEnd
 * @param {string} [o.cookiesPath]  copie temporaire du cookies.txt
 * @param {string} [o.ffmpegPath]   fourni seulement si ffmpeg vient de bin/
 */
/** Qualités MP3 acceptées → valeur de --audio-quality de yt-dlp. */
export const AUDIO_QUALITIES = { best: '0', '192': '192K', '128': '128K' };
export const DEFAULT_QUALITY = 'best';

/**
 * @param {object} o
 * @param {'best'|'192'|'128'} [o.quality]
 */
export function buildDownloadArgs({ url, outputDir, playlistEnd, cookiesPath, ffmpegPath, quality = DEFAULT_QUALITY }) {
  const args = [
    '-x',
    '--audio-format',
    'mp3',
    '--audio-quality',
    AUDIO_QUALITIES[quality] ?? AUDIO_QUALITIES[DEFAULT_QUALITY],
    '--embed-metadata',
    '--playlist-end',
    String(playlistEnd),
    '--newline',
    // Chemin final de chaque MP3, sur une ligne `__FILE__:<chemin>` (après déplacement / conversion).
    // --print active le mode silencieux : --no-quiet et --progress gardent la sortie de progression.
    '--print',
    'after_move:__FILE__:%(filepath)s',
    '--no-simulate',
    '--no-quiet',
    '--progress',
    '--no-colors',
    '--windows-filenames',
    '-P',
    outputDir,
    '-o',
    '%(title).150B [%(id)s].%(ext)s'
  ];
  if (cookiesPath) args.push('--cookies', cookiesPath);
  if (ffmpegPath) args.push('--ffmpeg-location', path.dirname(ffmpegPath));
  args.push('--', url);
  return args;
}

/** Arguments yt-dlp pour une recherche (pas de téléchargement). */
export function buildSearchArgs({ query, limit }) {
  return [
    `ytsearch${limit}:${query}`,
    '--flat-playlist',
    '--dump-json',
    '--skip-download',
    '--no-warnings',
    '--quiet'
  ];
}
