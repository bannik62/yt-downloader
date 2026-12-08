import fs from 'node:fs';
import path from 'node:path';

/**
 * Fichiers de public/ embarqués dans l'exécutable : on les sert depuis la mémoire
 * (pas de dossier public/ à côté du .exe).
 */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

export function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/** Parcourt un dossier : { '/index.html': base64 } (utilisé à la compilation et dans les tests). */
export function readPublicDirAsRecord(dir, prefix = '') {
  const out = {};
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(out, readPublicDirAsRecord(dir, rel));
    else if (entry.isFile()) out[rel] = fs.readFileSync(path.join(dir, rel)).toString('base64');
  }
  return out;
}

/** @param {Record<string, string>} record  chemin URL -> contenu en base64 */
export function embeddedFilesFromRecord(record) {
  const files = new Map();
  for (const [urlPath, b64] of Object.entries(record)) {
    files.set(urlPath, { type: mimeFor(urlPath), data: Buffer.from(b64, 'base64') });
  }
  return files;
}

/** Sert les fichiers embarqués (GET/HEAD) ; `/` = index.html ; /api/* inconnu = 404 JSON. */
export function registerEmbedded(app, files) {
  app.get('/*', async (req, reply) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent(req.params['*'] ?? '');
    } catch {
      return reply.code(400).send({ error: 'URL invalide' });
    }
    const key = urlPath === '' || urlPath === '/' ? '/index.html' : `/${urlPath.replace(/^\/+/, '')}`;
    const file = files.get(key);
    if (!file) return reply.code(404).send({ error: 'Introuvable' });
    return reply.header('Cache-Control', 'no-cache').type(file.type).send(file.data);
  });
}
