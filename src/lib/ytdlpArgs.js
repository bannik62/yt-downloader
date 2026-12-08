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
export function buildDownloadArgs({ url, outputDir, playlistEnd, cookiesPath, ffmpegPath }) {
  const args = [
    '-x',
    '--audio-format',
    'mp3',
    '--audio-quality',
    '0',
    '--embed-metadata',
    '--playlist-end',
    String(playlistEnd),
    '--newline',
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
