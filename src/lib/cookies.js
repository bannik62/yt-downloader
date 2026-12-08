import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const COOKIES_MAX_BYTES = 512 * 1024;

/**
 * Contrôle simple du format Netscape : chaque ligne utile a 7 champs séparés
 * par des tabulations. Ne renvoie jamais le contenu dans les erreurs.
 * @returns {{ ok: true, count: number } | { ok: false, error: string }}
 */
export function validateNetscapeCookies(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'Fichier vide' };
  if (Buffer.byteLength(text) > COOKIES_MAX_BYTES) return { ok: false, error: 'Fichier trop gros' };
  if (text.includes('\0')) return { ok: false, error: 'Fichier binaire refusé' };
  let count = 0;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.startsWith('#') && !line.startsWith('#HttpOnly_')) continue;
    if (line.split('\t').length !== 7) {
      return { ok: false, error: `Format Netscape invalide (ligne ${i + 1} : 7 champs séparés par des tabulations attendus)` };
    }
    count++;
  }
  if (count === 0) return { ok: false, error: 'Aucun cookie dans le fichier' };
  return { ok: true, count };
}

/** Stockage d'un seul cookies.txt dans le dossier de données (perm. 600). */
export class CookieStore {
  #file;
  #dir;

  constructor(dataDir) {
    this.#dir = dataDir;
    this.#file = path.join(dataDir, 'cookies.txt');
  }

  async save(text) {
    const check = validateNetscapeCookies(text);
    if (!check.ok) return check;
    await fs.mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.#file}.tmp`;
    await fs.writeFile(tmp, text, { mode: 0o600 });
    await fs.chmod(tmp, 0o600);
    await fs.rename(tmp, this.#file);
    return check;
  }

  /** @returns {Promise<boolean>} true si un fichier a été supprimé */
  async remove() {
    try {
      await fs.unlink(this.#file);
      return true;
    } catch (e) {
      if (e.code === 'ENOENT') return false;
      throw e;
    }
  }

  /** Statut public : jamais de chemin ni de contenu. */
  async status() {
    try {
      const st = await fs.stat(this.#file);
      return { present: true, updatedAt: st.mtime.toISOString() };
    } catch {
      return { present: false, updatedAt: null };
    }
  }

  /**
   * Appelle fn(copiePath) avec une copie temporaire (yt-dlp réécrit le fichier),
   * ou fn(null) s'il n'y a pas de cookies. La copie est supprimée ensuite.
   */
  async withTempCopy(fn) {
    let tmpDir;
    try {
      await fs.access(this.#file);
    } catch {
      return fn(null);
    }
    try {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-'));
      const copy = path.join(tmpDir, 'cookies.txt');
      await fs.copyFile(this.#file, copy);
      await fs.chmod(copy, 0o600);
      return await fn(copy);
    } finally {
      if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}
