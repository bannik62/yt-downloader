import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { FFMPEG_SOURCES, YTDLP_BASE, fetchBinaries } from '../scripts/fetch-binaries.js';
import { ChecksumError, parseChecksums, parseSingleChecksum } from '../scripts/lib/download.js';
import { stripSignature } from '../scripts/build-exe.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const YTDLP = Buffer.from('MZ-faux-yt-dlp');
const FFMPEG = Buffer.from('MZ-faux-ffmpeg');
const GYAN = FFMPEG_SOURCES[0].zipUrl;
const BTBN_ZIP = FFMPEG_SOURCES[1].zipUrl;
const BTBN_SUMS = 'https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/checksums.sha256';

function makeZip(prefix) {
  const zip = new AdmZip();
  zip.addFile(`${prefix}/bin/ffmpeg.exe`, FFMPEG);
  zip.addFile(`${prefix}/bin/ffprobe.exe`, Buffer.from('MZ-faux-ffprobe'));
  zip.addFile(`${prefix}/LICENSE`, Buffer.from('lic'));
  return zip.toBuffer();
}

/** fetch factice : url -> Buffer | string ; sinon 404. Garde la liste des URL demandées. */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const body = routes[url];
    if (body === undefined) return new Response('nope', { status: 404 });
    return new Response(body);
  };
  return { impl, calls };
}

async function tmp() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-fetch-'));
  return { outDir: path.join(dir, 'win'), cacheDir: path.join(dir, 'cache') };
}
const quiet = () => {};

function goodRoutes() {
  const zip = makeZip('ffmpeg-7.1-essentials_build');
  return {
    [`${YTDLP_BASE}/SHA2-256SUMS`]: `${sha(YTDLP)}  yt-dlp.exe\n${'0'.repeat(64)}  yt-dlp\n`,
    [`${YTDLP_BASE}/yt-dlp.exe`]: YTDLP,
    [`${GYAN}.sha256`]: `${sha(zip)}\n`,
    [GYAN]: zip
  };
}

test('fetch-binaries : yt-dlp.exe et ffmpeg.exe vérifiés, seul ffmpeg.exe extrait du zip', async () => {
  const { outDir, cacheDir } = await tmp();
  const { impl } = fakeFetch(goodRoutes());
  await fetchBinaries({ outDir, cacheDir, fetchImpl: impl, log: quiet });
  assert.deepEqual(await fs.readFile(path.join(outDir, 'yt-dlp.exe')), YTDLP);
  assert.deepEqual(await fs.readFile(path.join(outDir, 'ffmpeg.exe')), FFMPEG);
  assert.deepEqual((await fs.readdir(outDir)).sort(), ['ffmpeg.exe', 'yt-dlp.exe']); // ni ffprobe, ni .part
  assert.deepEqual(await fs.readdir(cacheDir), ['ffmpeg.zip.sha256']); // zip supprimé
});

test('fetch-binaries : second passage sans retéléchargement', async () => {
  const { outDir, cacheDir } = await tmp();
  const first = fakeFetch(goodRoutes());
  await fetchBinaries({ outDir, cacheDir, fetchImpl: first.impl, log: quiet });
  const second = fakeFetch(goodRoutes());
  await fetchBinaries({ outDir, cacheDir, fetchImpl: second.impl, log: quiet });
  assert.ok(!second.calls.includes(`${YTDLP_BASE}/yt-dlp.exe`));
  assert.ok(!second.calls.includes(GYAN));
  await fetchBinaries({ outDir, cacheDir, fetchImpl: second.impl, log: quiet, force: true });
  assert.ok(second.calls.includes(GYAN));
});

test('fetch-binaries : somme yt-dlp incorrecte = échec dur, rien conservé', async () => {
  const { outDir, cacheDir } = await tmp();
  const routes = goodRoutes();
  routes[`${YTDLP_BASE}/yt-dlp.exe`] = Buffer.from('MZ-pirate');
  await assert.rejects(fetchBinaries({ outDir, cacheDir, fetchImpl: fakeFetch(routes).impl, log: quiet }), ChecksumError);
  assert.deepEqual(await fs.readdir(outDir), []);
});

test('fetch-binaries : somme ffmpeg incorrecte = échec dur, pas de repli sur une autre source', async () => {
  const { outDir, cacheDir } = await tmp();
  const routes = goodRoutes();
  routes[`${GYAN}.sha256`] = `${'a'.repeat(64)}\n`;
  const { impl, calls } = fakeFetch(routes);
  await assert.rejects(fetchBinaries({ outDir, cacheDir, fetchImpl: impl, log: quiet }), ChecksumError);
  assert.ok(!calls.includes(BTBN_ZIP));
  assert.ok(!(await fs.readdir(outDir)).includes('ffmpeg.exe'));
  assert.deepEqual(await fs.readdir(cacheDir), []); // ni zip ni .part
});

test('fetch-binaries : gyan.dev injoignable → repli BtbN (somme vérifiée aussi)', async () => {
  const { outDir, cacheDir } = await tmp();
  const routes = goodRoutes();
  delete routes[`${GYAN}.sha256`];
  const zip = makeZip('ffmpeg-master-latest-win64-gpl');
  routes[BTBN_ZIP] = zip;
  routes[BTBN_SUMS] = `${sha(zip)}  ffmpeg-master-latest-win64-gpl.zip\n`;
  await fetchBinaries({ outDir, cacheDir, fetchImpl: fakeFetch(routes).impl, log: quiet });
  assert.deepEqual(await fs.readFile(path.join(outDir, 'ffmpeg.exe')), FFMPEG);
});

test('fetch-binaries : aucune source ffmpeg → erreur claire', async () => {
  const { outDir, cacheDir } = await tmp();
  const routes = goodRoutes();
  delete routes[`${GYAN}.sha256`];
  await assert.rejects(
    fetchBinaries({ outDir, cacheDir, fetchImpl: fakeFetch(routes).impl, log: quiet }),
    /aucune source n'a répondu/
  );
});

test('lecture des fichiers de sommes', () => {
  const h = 'ab'.repeat(32);
  assert.equal(parseChecksums(`${h}  yt-dlp.exe\n${h.toUpperCase()} *autre.zip\nbruit\n`).get('autre.zip'), h);
  assert.equal(parseChecksums(`${h}  ./win-x64/node.exe`).get('win-x64/node.exe'), h);
  assert.equal(parseSingleChecksum(`${h}\n`), h);
  assert.equal(parseSingleChecksum('<html>'), null);
});

test('stripSignature : retire la table de certificats en fin de fichier', () => {
  // PE64 minimal factice : en-tête à 0x80, répertoire Security -> certificat de 16 octets en fin de fichier
  const buf = Buffer.alloc(0x400);
  buf.writeUInt16LE(0x5a4d, 0);
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write('PE\0\0', 0x80, 'latin1');
  const opt = 0x80 + 24;
  buf.writeUInt16LE(0x20b, opt);
  const entry = opt + 112 + 32;
  buf.writeUInt32LE(0x3f0, entry);
  buf.writeUInt32LE(0x10, entry + 4);
  const r = stripSignature(buf);
  assert.equal(r.stripped, true);
  assert.equal(r.buf.length, 0x3f0);
  assert.equal(r.buf.readUInt32LE(entry), 0);
  assert.equal(r.buf.readUInt32LE(entry + 4), 0);
  assert.equal(stripSignature(r.buf).stripped, false); // déjà sans signature
  assert.throws(() => stripSignature(Buffer.alloc(100)), /PE/);
});
