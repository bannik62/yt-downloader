import { buildSearchArgs } from './ytdlpArgs.js';
import { redactText } from './redact.js';
import { processes, runCapture } from './proc.js';

export const SEARCH_DEFAULT = 10;
export const SEARCH_MAX = 50;
export const QUERY_MAX_LEN = 200;

/** Borne N : entier 1..SEARCH_MAX, défaut SEARCH_DEFAULT. */
export function clampLimit(n) {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v) || v < 1) return SEARCH_DEFAULT;
  return Math.min(v, SEARCH_MAX);
}

/** Valide la requête texte. */
export function validateQuery(q) {
  if (typeof q !== 'string' || !q.trim()) return { ok: false, error: 'Paramètre q manquant' };
  const query = q.trim();
  if (query.length > QUERY_MAX_LEN) return { ok: false, error: 'Requête trop longue' };
  return { ok: true, query };
}

/**
 * Transforme la sortie `--dump-json --flat-playlist` (un JSON par ligne)
 * en résultats publics. Les lignes illisibles ou sans id sont ignorées.
 * @param {string} stdout
 */
export function parseSearchOutput(stdout) {
  const items = [];
  for (const line of String(stdout ?? '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let row;
    try {
      row = JSON.parse(t);
    } catch {
      continue;
    }
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    const thumbs = Array.isArray(row.thumbnails) ? row.thumbnails : [];
    const thumb =
      (typeof row.thumbnail === 'string' && row.thumbnail) ||
      [...thumbs].reverse().find((x) => x && typeof x.url === 'string')?.url ||
      `https://i.ytimg.com/vi/${row.id}/hqdefault.jpg`;
    items.push({
      id: row.id,
      title: String(row.title ?? row.id),
      duration: Number.isFinite(row.duration) ? Math.round(row.duration) : null,
      channel: row.channel || row.uploader || null,
      thumbnail: thumb,
      url: `https://www.youtube.com/watch?v=${row.id}`
    });
  }
  return items;
}

/**
 * Lance la recherche via yt-dlp (arbre de processus tué au timeout ou à l'arrêt du serveur).
 * @param {{ ytdlpPath: string | (() => string), procs?: import('./proc.js').processes }} deps
 * @returns {(query: string, limit: number) => Promise<ReturnType<typeof parseSearchOutput>>}
 */
export function createSearch({ ytdlpPath, timeoutMs = 30_000, procs = processes }) {
  return async (query, limit) => {
    const bin = typeof ytdlpPath === 'function' ? ytdlpPath() : ytdlpPath; // fonction : le chemin peut changer après le setup
    const r = await runCapture(bin, buildSearchArgs({ query, limit }), { timeoutMs, procs });
    if (r.spawnError === 'ENOENT') {
      throw Object.assign(new Error('yt-dlp est introuvable (bin/ ou PATH)'), { statusCode: 503 });
    }
    if (r.spawnError || r.timedOut || r.code !== 0) {
      const detail = r.timedOut
        ? 'délai dépassé'
        : redactText(r.stderr.trim().split('\n').pop() || '');
      throw Object.assign(new Error(`Recherche impossible${detail ? ` : ${detail}` : ''}`), { statusCode: 502 });
    }
    return parseSearchOutput(r.stdout);
  };
}
