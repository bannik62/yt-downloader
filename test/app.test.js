import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/lib/config.js';
import { CookieStore, validateNetscapeCookies } from '../src/lib/cookies.js';
import { DownloadQueue } from '../src/lib/queue.js';

const COOKIES =
  '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tsecretvalue\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\tHSID\tx\n';

async function setup(runner) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-test-'));
  const config = { ...loadConfig({}, { home: dir }), dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  const cookies = new CookieStore(config.dataDir);
  const queue = new DownloadQueue({
    runner: runner ?? (async (job, onLine) => {
      onLine('[download] Destination: /x/Titre [abcdefghijk].webm');
      return { code: 0 };
    })
  });
  const search = async (q, n) => [{ id: 'a', title: q, n }];
  const app = await buildApp({ config, search, queue, cookies, logger: false });
  return { app, dir, cookies, queue, config };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('GET /api/search : validation et bornes', async () => {
  const { app } = await setup();
  assert.equal((await app.inject('/api/search')).statusCode, 400);
  assert.equal((await app.inject('/api/search?q=%20')).statusCode, 400);
  assert.equal((await app.inject('/api/search?q=a&n=500')).statusCode, 400);
  const ok = await app.inject('/api/search?q=daft&n=3');
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(ok.json().items, [{ id: 'a', title: 'daft', n: 3, downloaded: false }]);
  assert.equal((await app.inject('/api/search?q=daft')).json().items[0].n, 10);
});

test('POST /api/downloads : URL non YouTube refusée, playlistEnd par défaut 10', async () => {
  let seen;
  const { app, queue } = await setup(async (job) => {
    seen = job;
    return { code: 0 };
  });
  const bad = await app.inject({ method: 'POST', url: '/api/downloads', payload: { url: 'https://evil.com/x' } });
  assert.equal(bad.statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/api/downloads', payload: {} })).statusCode, 400);

  const ok = await app.inject({
    method: 'POST',
    url: '/api/downloads',
    payload: { url: 'https://www.youtube.com/playlist?list=PL1' }
  });
  assert.equal(ok.statusCode, 202);
  assert.equal(ok.json().job.playlistEnd, 10);
  await wait(30);
  assert.equal(seen.playlistEnd, 10);
  assert.equal(queue.list()[0].status, 'done');

  const tooBig = await app.inject({
    method: 'POST',
    url: '/api/downloads',
    payload: { url: 'https://youtu.be/x', playlistEnd: 9999 }
  });
  assert.equal(tooBig.statusCode, 400);
  const list = await app.inject('/api/downloads');
  assert.equal(list.json().jobs.length, 1);
});

test('file : concurrence 1 respectée et erreur runner lisible', async () => {
  let active = 0;
  let maxActive = 0;
  const queue = new DownloadQueue({
    runner: async (job) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await wait(20);
      active--;
      if (job.url.includes('bad')) return { code: -1, error: 'yt-dlp est introuvable' };
      return { code: 0 };
    }
  });
  queue.add({ url: 'https://youtu.be/a', playlistEnd: 10 });
  queue.add({ url: 'https://youtu.be/bad', playlistEnd: 10 });
  await wait(120);
  const [a, b] = queue.list();
  assert.equal(maxActive, 1);
  assert.equal(a.status, 'done');
  assert.equal(b.status, 'error');
  assert.equal(b.error, 'yt-dlp est introuvable');
});

test('cookies : format Netscape', () => {
  assert.equal(validateNetscapeCookies(COOKIES).ok, true);
  assert.equal(validateNetscapeCookies(COOKIES).count, 2);
  assert.equal(validateNetscapeCookies('').ok, false);
  assert.equal(validateNetscapeCookies('# juste un commentaire\n').ok, false);
  const bad = validateNetscapeCookies('pas des cookies secretvalue');
  assert.equal(bad.ok, false);
  assert.ok(!JSON.stringify(bad).includes('secretvalue'));
});

test('cookies : upload texte et multipart, statut sans chemin, perm. 600, DELETE', async () => {
  const { app, config } = await setup();
  assert.deepEqual((await app.inject('/api/account/cookies')).json().present, false);

  const bad = await app.inject({
    method: 'POST', url: '/api/account/cookies', headers: { 'content-type': 'text/plain' }, payload: 'nope'
  });
  assert.equal(bad.statusCode, 400);

  const ok = await app.inject({
    method: 'POST', url: '/api/account/cookies', headers: { 'content-type': 'text/plain' }, payload: COOKIES
  });
  assert.equal(ok.statusCode, 201);
  const file = path.join(config.dataDir, 'cookies.txt');
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);

  const st = await app.inject('/api/account/cookies');
  assert.equal(st.json().present, true);
  assert.ok(!st.body.includes(config.dataDir));

  const boundary = 'XBOUNDARY';
  const body =
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="cookies.txt"\r\nContent-Type: text/plain\r\n\r\n${COOKIES}\r\n--${boundary}--\r\n`;
  const mp = await app.inject({
    method: 'POST',
    url: '/api/account/cookies',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body
  });
  assert.equal(mp.statusCode, 201);

  assert.equal((await app.inject({ method: 'DELETE', url: '/api/account/cookies' })).statusCode, 200);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/account/cookies' })).statusCode, 404);
});

test('cookies : copie temporaire supprimée après usage', async () => {
  const { cookies } = await setup();
  await cookies.save(COOKIES);
  let copy;
  await cookies.withTempCopy(async (p) => {
    copy = p;
    assert.equal(await fs.readFile(p, 'utf8'), COOKIES);
  });
  await assert.rejects(fs.access(copy));
  await cookies.remove();
  await cookies.withTempCopy(async (p) => assert.equal(p, null));
});

test('page statique servie', async () => {
  const { app } = await setup();
  const res = await app.inject('/');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /yt-downloader/);
});

test('DELETE /api/downloads/finished : retire done et error, garde queued et running, aucun fichier touché', async () => {
  const releases = [];
  const { app, dir, queue, config } = await setup(
    (job) =>
      new Promise((resolve) => {
        // 1er job en erreur, 2e job réussi, 3e reste en cours, 4e reste en attente (concurrence 1)
        releases.push((code) => resolve({ code }));
      })
  );
  // Un MP3 présent sur le disque ne doit pas être supprimé
  const outDir = config.downloadDir;
  await fs.mkdir(outDir, { recursive: true });
  const mp3 = path.join(outDir, 'garde.mp3');
  await fs.writeFile(mp3, 'x');

  const post = (u) => app.inject({ method: 'POST', url: '/api/downloads', payload: { url: u } });
  await post('https://youtu.be/aaa');
  await post('https://youtu.be/bbb');
  await post('https://youtu.be/ccc');
  await post('https://youtu.be/ddd');
  await wait(20);
  releases[0](1); // erreur
  await wait(20);
  releases[1](0); // done, le 3e démarre
  await wait(20);

  let jobs = queue.list();
  assert.deepEqual(jobs.map((j) => j.status), ['error', 'done', 'running', 'queued']);

  const res = await app.inject({ method: 'DELETE', url: '/api/downloads/finished' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { removed: 2 });

  jobs = (await app.inject('/api/downloads')).json().jobs;
  assert.deepEqual(jobs.map((j) => j.status), ['running', 'queued']);
  assert.equal(await fs.readFile(mp3, 'utf8'), 'x');
  assert.deepEqual(await fs.readdir(outDir), ['garde.mp3']);

  // Rien à nettoyer ensuite
  assert.deepEqual((await app.inject({ method: 'DELETE', url: '/api/downloads/finished' })).json(), { removed: 0 });

  releases[2]?.(0);
  await wait(20);
  releases[3]?.(0);
  await fs.rm(dir, { recursive: true, force: true });
});
