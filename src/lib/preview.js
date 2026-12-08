import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { redactText } from './redact.js';

export const PREVIEW_TTL_MS = 5 * 60_000;
const EXPIRY_MARGIN_MS = 60_000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function isValidVideoId(id) {
  return typeof id === 'string' && VIDEO_ID.test(id);
}

/** Arguments yt-dlp pour obtenir l'URL directe du meilleur flux audio (sans rien écrire sur le disque). */
export function buildPreviewArgs({ videoId, cookiesPath }) {
  const args = [
    '-f',
    'bestaudio[ext=m4a]/bestaudio',
    '-g',
    '--no-playlist',
    '--no-warnings'
  ];
  if (cookiesPath) args.push('--cookies', cookiesPath);
  args.push('--', `https://www.youtube.com/watch?v=${videoId}`);
  return args;
}

/** Arguments du repli : yt-dlp écrit le flux audio sur stdout (`-o -`), rien sur le disque. */
export function buildPreviewPipeArgs({ videoId, cookiesPath }) {
  const args = ['-f', 'bestaudio[ext=m4a]/bestaudio', '-o', '-', '--no-playlist', '--no-warnings', '--no-progress'];
  if (cookiesPath) args.push('--cookies', cookiesPath);
  args.push('--', `https://www.youtube.com/watch?v=${videoId}`);
  return args;
}

/** Démarre yt-dlp en mode pipe. `kill()` tue tout le groupe de processus. */
export function spawnYtdlpPipe(ytdlpPath, args) {
  const group = process.platform !== 'win32';
  const child = spawn(ytdlpPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: group });
  child.stderr.resume(); // on ne lit pas stderr : pas d'URL dans les logs
  const kill = () => {
    try {
      if (group && child.pid) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      /* déjà terminé */
    }
  };
  return { child, kill };
}

function previewError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode, preview: true });
}

/** Durée de cache : TTL, mais toujours avant l'expiration de l'URL (paramètre `expire`, en secondes). */
export function cacheTtl(url, now, ttlMs = PREVIEW_TTL_MS) {
  let ttl = ttlMs;
  try {
    const expire = Number(new URL(url).searchParams.get('expire'));
    if (Number.isFinite(expire) && expire > 0) {
      ttl = Math.min(ttl, expire * 1000 - now - EXPIRY_MARGIN_MS);
    }
  } catch {
    /* URL non analysable : TTL par défaut */
  }
  return Math.max(0, ttl);
}

/** Lance yt-dlp -g et renvoie l'URL directe. Tué si `signal` est annulé ou au timeout. */
export function resolveWithYtdlp(ytdlpPath, args, { signal, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    // detached (hors Windows) : yt-dlp est un lanceur qui démarre un processus fils ;
    // un groupe de processus permet de tuer les deux d'un coup.
    const group = process.platform !== 'win32';
    const child = spawn(ytdlpPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: group
    });
    const killTree = () => {
      try {
        if (group && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        /* déjà terminé */
      }
    };
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);
    const onAbort = () => killTree();
    if (signal?.aborted) killTree();
    else signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8').on('data', (c) => (out += c));
    child.stderr.setEncoding('utf8').on('data', (c) => (err += c));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(
        previewError(503, e.code === 'ENOENT' ? 'yt-dlp est introuvable (bin/ ou PATH)' : 'Impossible de lancer yt-dlp')
      );
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(previewError(499, 'Client déconnecté'));
      if (timedOut) return reject(previewError(504, 'Pré-écoute : yt-dlp a mis trop de temps'));
      const url = out.split('\n').map((l) => l.trim()).find((l) => /^https?:\/\//.test(l));
      if (code !== 0 || !url) {
        const detail = redactText(err.trim().split('\n').pop() || '');
        return reject(previewError(502, `Pré-écoute impossible${detail ? ` : ${detail}` : ''}`));
      }
      resolve(url);
    });
  });
}

/**
 * Pré-écoute : URL directe en cache mémoire + proxy (avec Range) vers cette URL.
 * `resolve(videoId, signal)` renvoie l'URL directe (injectable pour les tests).
 */
export class PreviewService {
  #resolve;
  #fetch;
  #ttl;
  #maxConcurrent;
  #now;
  #cache = new Map(); // videoId → { url, expiresAt }
  #pending = new Map(); // videoId → Promise<url>
  #active = 0;
  /** Repli : (videoId) → { child, kill } (yt-dlp -o -). Absent = pas de repli. */
  spawnPipe;

  constructor({ resolve, fetchImpl = fetch, ttlMs = PREVIEW_TTL_MS, maxConcurrent = 3, now = Date.now, spawnPipe }) {
    this.spawnPipe = spawnPipe;
    this.#resolve = resolve;
    this.#fetch = fetchImpl;
    this.#ttl = ttlMs;
    this.#maxConcurrent = maxConcurrent;
    this.#now = now;
  }

  #cached(videoId) {
    const hit = this.#cache.get(videoId);
    if (hit && hit.expiresAt > this.#now()) return hit.url;
    if (hit) this.#cache.delete(videoId);
    return null;
  }

  invalidate(videoId) {
    this.#cache.delete(videoId);
  }

  /** URL directe (cache, sinon résolution yt-dlp). Les demandes simultanées pour le même ID partagent une résolution. */
  async getUrl(videoId, signal) {
    const hit = this.#cached(videoId);
    if (hit) return hit;
    if (this.#pending.has(videoId)) return this.#pending.get(videoId);
    if (this.#active >= this.#maxConcurrent) {
      throw previewError(429, 'Trop de pré-écoutes en cours, réessaie dans un instant');
    }
    this.#active++;
    const p = this.#resolve(videoId, signal)
      .then((url) => {
        const ttl = cacheTtl(url, this.#now(), this.#ttl);
        if (ttl > 0) this.#cache.set(videoId, { url, expiresAt: this.#now() + ttl });
        return url;
      })
      .finally(() => {
        this.#active--;
        this.#pending.delete(videoId);
      });
    this.#pending.set(videoId, p);
    return p;
  }

  /**
   * Proxy vers l'URL directe en transmettant Range.
   * @returns {Promise<Response>} réponse amont (200 / 206 / 416)
   */
  async open(videoId, { range, signal } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const url = await this.getUrl(videoId, signal);
      const headers = range ? { range } : {};
      let upstream;
      try {
        upstream = await this.#fetch(url, { headers, signal, redirect: 'follow' });
      } catch (e) {
        if (signal?.aborted) throw previewError(499, 'Client déconnecté');
        throw previewError(502, 'Pré-écoute : serveur audio injoignable');
      }
      if (upstream.status === 403 && attempt === 0) {
        this.invalidate(videoId);
        await upstream.body?.cancel().catch(() => {});
        continue;
      }
      if (![200, 206, 416].includes(upstream.status)) {
        await upstream.body?.cancel().catch(() => {});
        throw previewError(502, `Pré-écoute : réponse inattendue du serveur audio (${upstream.status})`);
      }
      return upstream;
    }
    // Deux 403 de suite : URL toujours refusée → repli éventuel côté route.
    throw previewError(502, 'Pré-écoute : serveur audio refuse la lecture');
  }
}

/** En-têtes amont à relayer au client (rien d'autre : pas de cookie, pas d'URL). */
export const RELAY_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges'];

export function toNodeStream(webStream) {
  return webStream ? Readable.fromWeb(webStream) : null;
}
