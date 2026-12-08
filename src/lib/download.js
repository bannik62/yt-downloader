// Téléchargement vérifié (SHA-256), en Node pur (pas de curl, unzip, tar ni bash).
// Partagé par les scripts de build (scripts/*.js) et par l'exécutable (src/lib/binfetch.js).
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export class ChecksumError extends Error {
  constructor(what, expected, actual) {
    super(`SHA-256 incorrect pour ${what} (attendu ${expected}, reçu ${actual}). Fichier supprimé.`);
    this.name = 'ChecksumError';
  }
}

/** Lit un fichier de sommes (`<sha256>  <nom>` ou `<sha256> *<nom>`) → Map nom -> sha256 (minuscules). */
export function parseChecksums(text) {
  const map = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line.trim());
    if (m) map.set(m[2].replace(/^\.\//, ''), m[1].toLowerCase());
  }
  return map;
}

/** Une somme seule (`<sha256>` éventuellement suivie d'un nom). */
export function parseSingleChecksum(text) {
  const m = /^\s*([0-9a-fA-F]{64})\b/.exec(String(text));
  return m ? m[1].toLowerCase() : null;
}

export async function fetchText(url, { fetchImpl = fetch, timeoutMs = 30_000 } = {}) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} pour ${url}`);
  return res.text();
}

export async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/**
 * Télécharge `url` vers `dest` (fichier .part puis renommage) en calculant le SHA-256 au vol.
 * Si `expectedSha256` est fourni et ne correspond pas : fichier supprimé + ChecksumError.
 * `onProgress({ received, total })` : appelé à chaque morceau reçu (`total` = null si Content-Length absent).
 * @returns {Promise<{ sha256: string, size: number }>}
 */
export async function downloadFile(url, dest, { expectedSha256, fetchImpl = fetch, timeoutMs = 15 * 60_000, label = url, onProgress } = {}) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} pour ${url}`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const hash = crypto.createHash('sha256');
  let size = 0;
  const total = Number(res.headers.get('content-length')) || null;
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      hash.update(chunk);
      size += chunk.length;
      onProgress?.({ received: size, total });
      cb(null, chunk);
    }
  });
  try {
    await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(part));
  } catch (e) {
    await fsp.rm(part, { force: true });
    throw e;
  }
  const sha256 = hash.digest('hex');
  if (expectedSha256 && sha256 !== expectedSha256.toLowerCase()) {
    await fsp.rm(part, { force: true });
    throw new ChecksumError(label, expectedSha256, sha256);
  }
  await fsp.rename(part, dest);
  return { sha256, size };
}

export function formatSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} Mo` : `${Math.round(bytes / 1024)} Ko`;
}
