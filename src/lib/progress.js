/**
 * Lecture des lignes de sortie yt-dlp → état par vidéo.
 * Fonctions pures : testées sans lancer yt-dlp.
 */

const RE_PERCENT = /\[download\]\s+(\d+(?:\.\d+)?)%/;
const RE_ITEM = /Downloading (?:video|item)\s+(\d+)\s+of\s+(\d+)/i;
const RE_DEST = /\[(?:download|ExtractAudio)\]\s+Destination:\s*(.+)$/;
const RE_EXISTS = /\[download\]\s+(.+?)\s+has already been downloaded/;
const RE_FILE = /^__FILE__:(.+)$/;
const RE_ERROR = /^ERROR:\s*(?:\[[^\]]+\]\s*)?(?:([\w-]{6,}):\s*)?(.*)$/;

/** Message lisible à partir d'une erreur yt-dlp brute. */
export function friendlyError(message) {
  const m = String(message ?? '');
  if (/sign in to confirm|confirm you.?re not a bot/i.test(m)) {
    return "YouTube demande une connexion (anti-robot). Importe un cookies.txt dans les réglages.";
  }
  if (/confirm your age|age-restricted|inappropriate for some users/i.test(m)) {
    return 'Vidéo réservée aux adultes : un cookies.txt de compte connecté est nécessaire.';
  }
  if (/private video/i.test(m)) return 'Vidéo privée.';
  if (/video unavailable|this video is not available|has been removed/i.test(m)) {
    return 'Vidéo indisponible.';
  }
  if (/not available in your country|geo/i.test(m)) return 'Vidéo bloquée dans ton pays.';
  if (/live event|premieres? in|is live/i.test(m)) return "Direct ou première : pas encore téléchargeable.";
  if (/ffmpeg|ffprobe/i.test(m) && /not found|install/i.test(m)) {
    return 'ffmpeg est introuvable (bin/ ou PATH).';
  }
  if (/http error 429|too many requests/i.test(m)) return 'Trop de requêtes, réessaie plus tard.';
  return m.trim().slice(0, 300) || 'Erreur inconnue';
}

export function titleFromFile(file) {
  const base = String(file).split(/[\\/]/).pop() || '';
  return base.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\s*\[[\w-]{6,}\]$/, '');
}

export function newJob(id, url, playlistEnd, quality = 'best') {
  return {
    id,
    url,
    playlistEnd,
    quality,
    status: 'queued',
    items: [],
    current: -1,
    error: null,
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null
  };
}

function ensureItem(job, index) {
  while (job.items.length <= index) {
    job.items.push({ index: job.items.length + 1, title: null, status: 'pending', percent: 0, error: null, file: null });
  }
  return job.items[index];
}

function closeItem(item) {
  if (item && (item.status === 'downloading' || item.status === 'converting')) {
    item.status = 'done';
    item.percent = 100;
  }
}

/** Applique une ligne de sortie yt-dlp (déjà masquée) au job. */
export function applyLine(job, line) {
  const l = line.trim();
  if (!l) return;

  const it = l.match(RE_ITEM);
  if (it) {
    closeItem(job.items[job.current]);
    job.current = Number(it[1]) - 1;
    const item = ensureItem(job, job.current);
    item.status = 'downloading';
    return;
  }

  const f = l.match(RE_FILE);
  if (f) {
    if (job.current < 0) job.current = 0;
    const item = ensureItem(job, job.current);
    item.file = f[1].trim();
    item.title = item.title || titleFromFile(item.file);
    return;
  }

  const err = l.match(RE_ERROR);
  if (err) {
    if (job.current < 0) job.current = 0;
    const item = ensureItem(job, job.current);
    item.status = 'error';
    item.error = friendlyError(err[2] || l);
    if (err[1] && !item.title) item.title = err[1];
    return;
  }

  if (job.current < 0) {
    if (!/^\[(download|ExtractAudio)\]/.test(l)) return;
    job.current = 0;
  }
  const item = ensureItem(job, job.current);
  if (item.status === 'pending') item.status = 'downloading';

  const dest = l.match(RE_DEST);
  if (dest) {
    item.title = titleFromFile(dest[1]) || item.title;
    if (l.startsWith('[ExtractAudio]')) item.status = 'converting';
    return;
  }

  const exists = l.match(RE_EXISTS);
  if (exists) {
    item.title = titleFromFile(exists[1]) || item.title;
    item.percent = 100;
    return;
  }

  const pct = l.match(RE_PERCENT);
  if (pct && item.status === 'downloading') item.percent = Math.min(100, Number(pct[1]));
}

/** Termine le job selon le code de sortie de yt-dlp. */
export function finalizeJob(job, exitCode, fallbackError) {
  for (const item of job.items) {
    if (item.status === 'downloading' || item.status === 'converting' || item.status === 'pending') {
      if (exitCode === 0) {
        item.status = 'done';
        item.percent = 100;
      } else {
        item.status = 'error';
        item.error = item.error || 'Interrompu';
      }
    }
  }
  const done = job.items.filter((i) => i.status === 'done').length;
  const failed = job.items.filter((i) => i.status === 'error');
  if (exitCode === 0 && failed.length === 0) {
    job.status = 'done';
    job.error = null;
  } else if (done > 0) {
    job.status = 'partial';
    job.error = `${failed.length} titre(s) en erreur`;
  } else {
    job.status = 'error';
    job.error =
      failed[0]?.error || fallbackError || `yt-dlp a échoué (code ${exitCode})`;
  }
  job.finishedAt = new Date().toISOString();
}

/**
 * Vue publique d'un job (sans état interne ni chemin de fichier).
 * `playable` : le titre est terminé, le job aussi (done / partial) et un MP3 a été enregistré.
 */
export function publicJob(job) {
  const { current, items, ...rest } = job;
  const n = items.length;
  const finished = job.status === 'done' || job.status === 'partial';
  const percent =
    job.status === 'done' ? 100 : n ? Math.round(items.reduce((s, i) => s + i.percent, 0) / n) : 0;
  return {
    ...rest,
    percent,
    items: items.map(({ file, ...item }) => ({
      ...item,
      playable: finished && item.status === 'done' && Boolean(file)
    }))
  };
}
