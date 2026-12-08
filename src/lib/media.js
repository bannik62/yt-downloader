import fs from 'node:fs/promises';
import path from 'node:path';

/** Index de titre valide : entier ≥ 1 écrit en chiffres (1-based, = item.index). */
export function parseIndex(raw) {
  if (typeof raw !== 'string' || !/^\d{1,6}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 ? n : null;
}

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Résout le MP3 enregistré pour un job, en vérifiant qu'il reste dans le dossier
 * de téléchargement après résolution des liens symboliques (realpath).
 * @returns {Promise<{ root: string, rel: string } | null>} null → 404
 */
export async function resolveJobFile(job, index, downloadDir) {
  if (!job || (job.status !== 'done' && job.status !== 'partial')) return null;
  const item = job.items.find((i) => i.index === index);
  if (!item || item.status !== 'done' || !item.file) return null;
  try {
    const root = await fs.realpath(downloadDir);
    const real = await fs.realpath(path.resolve(root, item.file));
    if (!isInside(root, real)) return null;
    if (!(await fs.stat(real)).isFile()) return null;
    return { root, rel: path.relative(root, real) };
  } catch {
    return null; // fichier ou dossier absent
  }
}
