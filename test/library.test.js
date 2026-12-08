import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { idFromFilename, listDownloadedIds, singleVideoId } from '../src/lib/library.js';
import { buildDownloadArgs } from '../src/lib/ytdlpArgs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/lib/config.js';
import { CookieStore } from '../src/lib/cookies.js';
import { DownloadQueue } from '../src/lib/queue.js';

async function tmpDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'ytd-lib-'));
}

test('regex : dernier bloc [id] avant .mp3, non-mp3 et ID invalide ignorés', () => {
  assert.equal(idFromFilename('Innocence [1998] (Single version) [riQCkRyuS8k].mp3'), 'riQCkRyuS8k');
  assert.equal(idFromFilename('Me at the zoo [jNQXAC9IVRw].mp3'), 'jNQXAC9IVRw');
  assert.equal(idFromFilename('Titre [jNQXAC9IVRw].MP3'), 'jNQXAC9IVRw');
  assert.equal(idFromFilename('Titre [jNQXAC9IVRw].webm'), null);
  assert.equal(idFromFilename('Titre [jNQXAC9IVRw].mp3.part'), null);
  assert.equal(idFromFilename('Titre [trop-court].mp3'), null);
  assert.equal(idFromFilename('Titre [jNQXAC9IVR!].mp3'), null);
  assert.equal(idFromFilename('Titre [jNQXAC9IVRw] suite.mp3'), null);
  assert.equal(idFromFilename('sans crochets.mp3'), null);
});

test('listDownloadedIds : fichiers du dossier principal seulement, dossier absent → vide', async () => {
  const dir = await tmpDir();
  try {
    await fs.writeFile(path.join(dir, 'A [aaaaaaaaaaa].mp3'), 'x');
    await fs.writeFile(path.join(dir, 'B [1998] [bbbbbbbbbbb].mp3'), 'x');
    await fs.writeFile(path.join(dir, 'C [ccccccccccc].webm'), 'x');
    await fs.mkdir(path.join(dir, 'sous'));
    await fs.writeFile(path.join(dir, 'sous', 'D [ddddddddddd].mp3'), 'x');
    const ids = await listDownloadedIds(dir);
    assert.deepEqual([...ids].sort(), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    assert.equal((await listDownloadedIds(path.join(dir, 'absent'))).size, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('singleVideoId : vidéo seule vs playlist', () => {
  assert.equal(singleVideoId('https://www.youtube.com/watch?v=jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.equal(singleVideoId('https://youtu.be/jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.equal(singleVideoId('https://www.youtube.com/shorts/jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.equal(singleVideoId('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PLabc'), null);
  assert.equal(singleVideoId('https://www.youtube.com/playlist?list=PLabc'), null);
  assert.equal(singleVideoId('https://www.youtube.com/@chaine'), null);
});

test('args : force ajoute --force-overwrites', () => {
  const base = { url: 'https://youtu.be/abc', outputDir: '/x', playlistEnd: 10 };
  assert.ok(!buildDownloadArgs(base).includes('--force-overwrites'));
  assert.ok(buildDownloadArgs({ ...base, force: true }).includes('--force-overwrites'));
});

async function setup({ hold = false } = {}) {
  const dir = await tmpDir();
  const downloadDir = path.join(dir, 'music');
  await fs.mkdir(downloadDir);
  const config = { ...loadConfig({}, { home: dir }), downloadDir, dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  const releases = [];
  const queue = new DownloadQueue({
    runner: () => (hold ? new Promise((r) => releases.push(r)) : Promise.resolve({ code: 0 }))
  });
  const search = async () => [
    { id: 'jNQXAC9IVRw', title: 'zoo' },
    { id: 'aaaaaaaaaaa', title: 'autre' }
  ];
  const app = await buildApp({ config, search, queue, cookies: new CookieStore(config.dataDir), logger: false });
  const cleanup = () => fs.rm(dir, { recursive: true, force: true });
  return { app, downloadDir, releases, cleanup };
}

const post = (app, payload) => app.inject({ method: 'POST', url: '/api/downloads', payload });

test('GET /api/search : champ downloaded', async () => {
  const { app, downloadDir, cleanup } = await setup();
  try {
    await fs.writeFile(path.join(downloadDir, 'Me at the zoo [jNQXAC9IVRw].mp3'), 'x');
    const items = (await app.inject('/api/search?q=zoo')).json().items;
    assert.deepEqual(items.map((i) => [i.id, i.downloaded]), [['jNQXAC9IVRw', true], ['aaaaaaaaaaa', false]]);
  } finally {
    await cleanup();
  }
});

test('POST /api/downloads : 409 déjà téléchargé, force passe outre', async () => {
  const { app, downloadDir, cleanup } = await setup();
  try {
    await fs.writeFile(path.join(downloadDir, 'Me at the zoo [jNQXAC9IVRw].mp3'), 'x');
    const dup = await post(app, { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' });
    assert.equal(dup.statusCode, 409);
    assert.deepEqual(dup.json(), { error: 'déjà téléchargé' });
    const forced = await post(app, { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', force: true });
    assert.equal(forced.statusCode, 202);
    assert.equal(forced.json().job.force, true);
    // playlist : pas de contrôle
    assert.equal((await post(app, { url: 'https://www.youtube.com/playlist?list=PLx' })).statusCode, 202);
    // force doit être un booléen
    for (const f of ['true', 1, 'yes']) {
      assert.equal((await post(app, { url: 'https://youtu.be/aaaaaaaaaaa', force: f })).statusCode, 400, String(f));
    }
  } finally {
    await cleanup();
  }
});

test('POST /api/downloads : 409 déjà en cours, même avec force', async () => {
  const { app, releases, cleanup } = await setup({ hold: true });
  try {
    assert.equal((await post(app, { url: 'https://youtu.be/jNQXAC9IVRw' })).statusCode, 202);
    for (const force of [false, true]) {
      const r = await post(app, { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', force });
      assert.equal(r.statusCode, 409);
      assert.deepEqual(r.json(), { error: 'déjà en cours' });
    }
    // autre vidéo : acceptée
    assert.equal((await post(app, { url: 'https://youtu.be/aaaaaaaaaaa' })).statusCode, 202);
    releases.forEach((r) => r({ code: 0 }));
  } finally {
    await cleanup();
  }
});
