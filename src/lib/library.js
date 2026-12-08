import fs from 'node:fs/promises';

/** Dernier bloc `[id]` juste avant `.mp3` (fin de nom). */
const FILE_ID = /\[([A-Za-z0-9_-]{11})\]\.mp3$/i;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** ID YouTube d'un nom de fichier MP3, ou null. */
export function idFromFilename(name) {
  const m = String(name).match(FILE_ID);
  return m ? m[1] : null;
}

/**
 * IDs des MP3 présents dans le dossier principal (pas de sous-dossiers).
 * Scan à chaque appel, aucun index persistant. Dossier absent → Set vide.
 * @param {string} dir
 * @returns {Promise<Set<string>>}
 */
export async function listDownloadedIds(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return new Set();
    throw e;
  }
  const ids = new Set();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const id = idFromFilename(entry.name);
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * ID d'une URL de vidéo seule. Renvoie null pour une playlist
 * (`/playlist` ou paramètre `list=`) et si aucun ID n'est extractible.
 * @param {string} url URL déjà validée
 */
export function singleVideoId(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const list = u.searchParams.get('list');
  if (u.pathname.toLowerCase().startsWith('/playlist')) return null;
  if (list) return null;

  let id = null;
  const host = u.hostname.toLowerCase();
  if (host === 'youtu.be') {
    id = u.pathname.split('/')[1] || null;
  } else {
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
    id = m ? m[1] : u.searchParams.get('v');
  }
  return id && VIDEO_ID.test(id) ? id : null;
}
