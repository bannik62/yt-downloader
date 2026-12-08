import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/lib/config.js';
import { CookieStore } from '../src/lib/cookies.js';
import { DownloadQueue } from '../src/lib/queue.js';
import { applyLine, finalizeJob, publicJob } from '../src/lib/progress.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const CONTENT = Buffer.from('0123456789abcdefghij'); // 20 octets

/**
 * Prépare un job terminé dont les lignes yt-dlp (dont `__FILE__:`) sont rejouées.
 * `files` : { nom relatif → contenu } créés dans le dossier de téléchargement.
 */
async function setup(lines, { exitCode = 0 } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-files-'));
  const downloadDir = path.join(dir, 'music');
  await fs.mkdir(downloadDir);
  const config = {
    ...loadConfig({}, { home: dir }),
    downloadDir,
    dataDir: path.join(dir, 'data'),
    publicDir: path.resolve('public')
  };
  const queue = new DownloadQueue({
    runner: async (job, onLine) => {
      lines(downloadDir, dir).forEach(onLine);
      return { code: exitCode };
    }
  });
  const app = await buildApp({ config, search: async () => [], queue, cookies: new CookieStore(config.dataDir), logger: false });
  const res = await app.inject({ method: 'POST', url: '/api/downloads', payload: { url: 'https://youtu.be/x' } });
  const id = res.json().job.id;
  await wait(30);
  return { app, dir, downloadDir, queue, id };
}

const single = (dl) => [
  `[download] Destination: ${path.join(dl, 'Titre [abcdefghijk].webm')}`,
  `[ExtractAudio] Destination: ${path.join(dl, 'Titre [abcdefghijk].mp3')}`,
  `__FILE__:${path.join(dl, 'Titre [abcdefghijk].mp3')}`
];

test('ligne __FILE__ : chemin enregistré, jamais exposé, playable seulement une fois terminé', () => {
  const job = { id: 'j', url: 'u', status: 'running', items: [], current: -1, error: null };
  applyLine(job, '__FILE__:/m/Titre [abcdefghijk].mp3');
  assert.equal(job.items[0].file, '/m/Titre [abcdefghijk].mp3');
  assert.equal(publicJob(job).items[0].playable, false);
  finalizeJob(job, 0);
  const pub = publicJob(job).items[0];
  assert.equal(pub.playable, true);
  assert.equal('file' in pub, false);
  assert.ok(!JSON.stringify(publicJob(job)).includes('/m/'));
});

test('GET .../files/:index : 200 avec le bon contenu et audio/mpeg', async () => {
  const { app, downloadDir, id } = await setup(single);
  await fs.writeFile(path.join(downloadDir, 'Titre [abcdefghijk].mp3'), CONTENT);
  const r = await app.inject(`/api/downloads/${id}/files/1`);
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['content-type'], 'audio/mpeg');
  assert.equal(r.headers['accept-ranges'], 'bytes');
  assert.deepEqual(r.rawPayload, CONTENT);
});

test('Range : 206 et le bon morceau, 416 si plage invalide', async () => {
  const { app, downloadDir, id } = await setup(single);
  await fs.writeFile(path.join(downloadDir, 'Titre [abcdefghijk].mp3'), CONTENT);
  const r = await app.inject({ url: `/api/downloads/${id}/files/1`, headers: { range: 'bytes=2-5' } });
  assert.equal(r.statusCode, 206);
  assert.equal(r.headers['content-range'], 'bytes 2-5/20');
  assert.equal(r.headers['content-type'], 'audio/mpeg');
  assert.equal(r.body, '2345');
  const tail = await app.inject({ url: `/api/downloads/${id}/files/1`, headers: { range: 'bytes=-3' } });
  assert.equal(tail.statusCode, 206);
  assert.equal(tail.body, 'hij');
  const bad = await app.inject({ url: `/api/downloads/${id}/files/1`, headers: { range: 'bytes=500-600' } });
  assert.equal(bad.statusCode, 416);
  assert.equal(bad.headers['content-range'], 'bytes */20');
});

test('index invalide ou hors limites, job inconnu, fichier absent → 404', async () => {
  const { app, downloadDir, id } = await setup(single);
  await fs.writeFile(path.join(downloadDir, 'Titre [abcdefghijk].mp3'), CONTENT);
  for (const idx of ['0', '2', 'abc', '-1', '1.5', '01x', '%2e%2e']) {
    const r = await app.inject(`/api/downloads/${id}/files/${idx}`);
    assert.equal(r.statusCode, 404, idx);
  }
  assert.equal((await app.inject('/api/downloads/inconnu/files/1')).statusCode, 404);
  await fs.unlink(path.join(downloadDir, 'Titre [abcdefghijk].mp3'));
  assert.equal((await app.inject(`/api/downloads/${id}/files/1`)).statusCode, 404);
});

test('job non terminé → 404', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-files-'));
  const downloadDir = path.join(dir, 'music');
  await fs.mkdir(downloadDir);
  let release;
  const config = { ...loadConfig({}, { home: dir }), downloadDir, dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  const queue = new DownloadQueue({
    runner: (job, onLine) => {
      single(downloadDir).forEach(onLine);
      return new Promise((r) => (release = r));
    }
  });
  const app = await buildApp({ config, search: async () => [], queue, cookies: new CookieStore(config.dataDir), logger: false });
  await fs.writeFile(path.join(downloadDir, 'Titre [abcdefghijk].mp3'), CONTENT);
  const id = (await app.inject({ method: 'POST', url: '/api/downloads', payload: { url: 'https://youtu.be/x' } })).json().job.id;
  await wait(30);
  assert.equal(queue.list()[0].status, 'running');
  assert.equal((await app.inject(`/api/downloads/${id}/files/1`)).statusCode, 404);
  release({ code: 0 });
  await wait(30);
  assert.equal((await app.inject(`/api/downloads/${id}/files/1`)).statusCode, 200);
});

test('job partial : seuls les titres réussis sont servis', async () => {
  const { app, downloadDir, id, queue } = await setup(
    (dl) => [
      '[download] Downloading item 1 of 2',
      `__FILE__:${path.join(dl, 'Un [aaaaaaaaaaa].mp3')}`,
      '[download] Downloading item 2 of 2',
      'ERROR: [youtube] bbbbbbbbbbb: Private video'
    ],
    { exitCode: 1 }
  );
  await fs.writeFile(path.join(downloadDir, 'Un [aaaaaaaaaaa].mp3'), CONTENT);
  assert.equal(queue.list()[0].status, 'partial');
  assert.equal((await app.inject(`/api/downloads/${id}/files/1`)).statusCode, 200);
  assert.equal((await app.inject(`/api/downloads/${id}/files/2`)).statusCode, 404);
});

test('chemin enregistré hors du dossier (via .. ou lien symbolique) → refusé', async () => {
  const outside = (dl, dir) => [
    `__FILE__:${path.join(dl, '..', 'secret.mp3')}`
  ];
  const a = await setup(outside);
  await fs.writeFile(path.join(a.dir, 'secret.mp3'), 'SECRET');
  let r = await a.app.inject(`/api/downloads/${a.id}/files/1`);
  assert.equal(r.statusCode, 404);
  assert.ok(!r.body.includes('SECRET'));

  const b = await setup((dl) => [`__FILE__:${path.join(dl, 'lien.mp3')}`]);
  await fs.writeFile(path.join(b.dir, 'secret.mp3'), 'SECRET');
  await fs.symlink(path.join(b.dir, 'secret.mp3'), path.join(b.downloadDir, 'lien.mp3'));
  r = await b.app.inject(`/api/downloads/${b.id}/files/1`);
  assert.equal(r.statusCode, 404);
  assert.ok(!r.body.includes('SECRET'));

  // Chemin absolu ailleurs
  const c = await setup((dl, dir) => [`__FILE__:${path.join(dir, 'secret.mp3')}`]);
  await fs.writeFile(path.join(c.dir, 'secret.mp3'), 'SECRET');
  r = await c.app.inject(`/api/downloads/${c.id}/files/1`);
  assert.equal(r.statusCode, 404);
});
