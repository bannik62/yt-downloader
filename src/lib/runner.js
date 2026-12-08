import fs from 'node:fs/promises';
import { buildDownloadArgs } from './ytdlpArgs.js';
import { processes } from './proc.js';

/** Découpe un flux en lignes (yt-dlp utilise \n, parfois \r). */
export function createLineSplitter(onLine) {
  let buf = '';
  return {
    push(chunk) {
      buf += chunk;
      const parts = buf.split(/\r\n|\r|\n/);
      buf = parts.pop();
      parts.forEach(onLine);
    },
    end() {
      if (buf) onLine(buf);
      buf = '';
    }
  };
}

/**
 * Runner réel : lance yt-dlp avec une copie temporaire des cookies (si présents).
 * @param {{ ytdlp: {path:string}, ffmpeg: {path:string, fromBin:boolean}, cookies: import('./cookies.js').CookieStore, outputDir: string }} deps
 */
export function createYtdlpRunner({ ytdlp, ffmpeg, cookies, outputDir, procs = processes }) {
  return async (job, onLine) => {
    await fs.mkdir(outputDir, { recursive: true });
    return cookies.withTempCopy(
      (cookiesPath) =>
        new Promise((resolve) => {
          const args = buildDownloadArgs({
            url: job.url,
            outputDir,
            playlistEnd: job.playlistEnd,
            quality: job.quality,
            force: job.force,
            cookiesPath: cookiesPath ?? undefined,
            ffmpegPath: ffmpeg.fromBin ? ffmpeg.path : undefined
          });
          // Processus suivi : arrêté (avec ffmpeg, son descendant) à la fermeture du serveur.
          const child = procs.spawn(ytdlp.path, args, {
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, PYTHONUNBUFFERED: '1' }
          });
          // Le chemin de la copie des cookies ne doit jamais sortir dans une ligne.
          const mask = (line) => (cookiesPath ? line.split(cookiesPath).join('***') : line);
          const out = createLineSplitter((l) => onLine(mask(l)));
          const err = createLineSplitter((l) => onLine(mask(l)));
          child.stdout.setEncoding('utf8').on('data', (c) => out.push(c));
          child.stderr.setEncoding('utf8').on('data', (c) => err.push(c));
          child.on('error', (e) =>
            resolve({
              code: -1,
              error:
                e.code === 'ENOENT'
                  ? 'yt-dlp est introuvable (bin/ ou PATH)'
                  : `Impossible de lancer yt-dlp (${e.code || 'erreur'})`
            })
          );
          child.on('close', (code) => {
            out.end();
            err.end();
            resolve({ code: code ?? -1 });
          });
        })
    );
  };
}
