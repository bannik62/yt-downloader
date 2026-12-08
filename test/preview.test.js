import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/lib/config.js';
import { CookieStore } from '../src/lib/cookies.js';
import { DownloadQueue } from '../src/lib/queue.js';
import { PreviewService, buildPreviewArgs, resolveWithYtdlp, cacheTtl } from '../src/lib/preview.js';
import { redactUrls } from '../src/lib/redact.js';

const DATA = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz'); // 36 octets
// Binaire factice livré avec les tests (indépendant de bin/yt-dlp et du PATH).
const FAKE_YTDLP = fileURLToPath(new URL('./fixtures/fake-yt-dlp', import.meta.url));

let upstream;
let upstreamUrl;
const upstreamHits = [];
let upstreamMode = 'ok';

before(async () => {
  upstream = http.createServer((req, res) => {
    upstreamHits.push({ url: req.url, range: req.headers.range });
    if (upstreamMode === '403-once' && upstreamHits.filter((h) => h.url === req.url).length === 1) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const range = req.headers.range && req.headers.range.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), DATA.length - 1) : DATA.length - 1;
      if (start >= DATA.length) {
        res.writeHead(416, { 'Content-Range': `bytes */${DATA.length}` }).end();
        return;
      }
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Content-Range': `bytes ${start}-${end}/${DATA.length}`,
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes'
      }).end(DATA.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'audio/mp4', 'Content-Length': DATA.length, 'Accept-Ranges': 'bytes' }).end(DATA);
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;
});
after(() => upstream.close());

async function setup({ maxConcurrent = 3, delay = 0, fail = false, ttlMs } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytd-prev-'));
  const log = path.join(dir, 'calls.log');
  process.env.FAKE_LOG = log;
  process.env.FAKE_UPSTREAM = upstreamUrl;
  process.env.FAKE_DELAY_MS = String(delay);
  if (fail) process.env.FAKE_FAIL = '1';
  else delete process.env.FAKE_FAIL;
  const config = { ...loadConfig({}, { home: dir }), dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  const preview = new PreviewService({
    resolve: (videoId, signal) => resolveWithYtdlp(FAKE_YTDLP, buildPreviewArgs({ videoId }), { signal }),
    maxConcurrent,
    ttlMs
  });
  const queue = new DownloadQueue({ runner: async () => ({ code: 0 }) });
  const app = await buildApp({ config, search: async () => [], queue, cookies: new CookieStore(config.dataDir), preview, logger: false });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length : 0);
  return { app, calls };
}

test('ID invalide → 400', async () => {
  const { app, calls } = await setup();
  for (const id of ['abc', 'jNQXAC9IVRwX', 'jNQXAC9IVR!', '..%2F..%2Fetc', 'jNQXAC9IVR%2F']) {
    const r = await app.inject(`/api/preview/${id}`);
    assert.equal(r.statusCode, 400, id);
  }
  assert.equal(calls(), 0);
});

test('args de pré-écoute : bestaudio m4a, -g, cookies', () => {
  const a = buildPreviewArgs({ videoId: 'jNQXAC9IVRw' });
  assert.equal(a[a.indexOf('-f') + 1], 'bestaudio[ext=m4a]/bestaudio');
  assert.ok(a.includes('-g'));
  assert.ok(!a.includes('--cookies'));
  assert.deepEqual(a.slice(-2), ['--', 'https://www.youtube.com/watch?v=jNQXAC9IVRw']);
  const b = buildPreviewArgs({ videoId: 'jNQXAC9IVRw', cookiesPath: '/tmp/c.txt' });
  assert.equal(b[b.indexOf('--cookies') + 1], '/tmp/c.txt');
});

test('200 complet relayé, puis cache réutilisé (une seule résolution)', async () => {
  const { app, calls } = await setup();
  const r = await app.inject('/api/preview/jNQXAC9IVRw');
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['content-type'], 'audio/mp4');
  assert.equal(r.headers['accept-ranges'], 'bytes');
  assert.deepEqual(r.rawPayload, DATA);
  const r2 = await app.inject('/api/preview/jNQXAC9IVRw');
  assert.equal(r2.statusCode, 200);
  assert.equal(calls(), 1);
});

test('Range 206 relayé avec Content-Range, 416 relayé', async () => {
  const { app } = await setup();
  const r = await app.inject({ url: '/api/preview/aaaaaaaaaaa', headers: { range: 'bytes=2-5' } });
  assert.equal(r.statusCode, 206);
  assert.equal(r.headers['content-range'], 'bytes 2-5/36');
  assert.equal(r.headers['content-type'], 'audio/mp4');
  assert.equal(r.body, '2345');
  assert.equal(upstreamHits.at(-1).range, 'bytes=2-5');
  const bad = await app.inject({ url: '/api/preview/aaaaaaaaaaa', headers: { range: 'bytes=500-' } });
  assert.equal(bad.statusCode, 416);
  assert.equal(bad.headers['content-range'], 'bytes */36');
});

test('amont 403 (URL expirée) : cache invalidé et nouvel essai', async () => {
  const { app, calls } = await setup();
  upstreamMode = '403-once';
  try {
    const r = await app.inject('/api/preview/bbbbbbbbbbb');
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.rawPayload, DATA);
    assert.equal(calls(), 2);
  } finally {
    upstreamMode = 'ok';
  }
});

test('erreur yt-dlp : message lisible, aucune URL amont dans la réponse', async () => {
  const { app } = await setup({ fail: true });
  const r = await app.inject('/api/preview/ccccccccccc');
  assert.equal(r.statusCode, 502);
  assert.match(r.json().error, /Pré-écoute impossible/);
  assert.ok(!r.body.includes('googlevideo'));
  assert.ok(!r.body.includes(upstreamUrl));
});

test('masquage des URL googlevideo', () => {
  assert.equal(
    redactUrls('échec https://rr5---sn-x.googlevideo.com/videoplayback?expire=1&sig=abc fin'),
    'échec [url audio masquée] fin'
  );
});

test('limite de concurrence : au-delà de 3 résolutions → 429', async () => {
  const { app } = await setup({ maxConcurrent: 3, delay: 400 });
  const ids = ['dddddddddd1', 'dddddddddd2', 'dddddddddd3', 'dddddddddd4'];
  const results = await Promise.all(ids.map((id) => app.inject(`/api/preview/${id}`)));
  const codes = results.map((r) => r.statusCode).sort();
  assert.deepEqual(codes, [200, 200, 200, 429]);
});

test('TTL du cache : 5 min, raccourci si l’URL expire avant', () => {
  const now = 1_000_000_000_000;
  assert.equal(cacheTtl('https://x/v', now), 300_000);
  const expire = Math.floor(now / 1000) + 120; // expire dans 2 min → 2 min - 1 min de marge
  assert.equal(cacheTtl(`https://x/v?expire=${expire}`, now), 60_000);
  const soon = Math.floor(now / 1000) + 30;
  assert.equal(cacheTtl(`https://x/v?expire=${soon}`, now), 0);
});

test('repli : proxy impossible → stdout de yt-dlp relayé (200)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytd-prev-'));
  const config = { ...loadConfig({}, { home: dir }), dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  const { PassThrough } = await import('node:stream');
  let piped = 0;
  const preview = new PreviewService({
    resolve: async () => {
      throw Object.assign(new Error('Pré-écoute impossible'), { statusCode: 502, preview: true });
    },
    spawnPipe: () => {
      piped++;
      const stdout = new PassThrough();
      stdout.end(DATA);
      return { stdout, kill: () => {} };
    }
  });
  const queue = new DownloadQueue({ runner: async () => ({ code: 0 }) });
  const app = await buildApp({ config, search: async () => [], queue, cookies: new CookieStore(config.dataDir), preview, logger: false });
  const r = await app.inject('/api/preview/eeeeeeeeeee');
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['content-type'], 'audio/mp4');
  assert.deepEqual(r.rawPayload, DATA);
  assert.equal(piped, 1);
});

test('repli : pas utilisé pour un 429 (limite de concurrence)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytd-prev-'));
  const config = { ...loadConfig({}, { home: dir }), dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  let piped = 0;
  const preview = new PreviewService({
    resolve: () => new Promise((r) => setTimeout(() => r(`${upstreamUrl}/x`), 300)),
    maxConcurrent: 1,
    spawnPipe: () => {
      piped++;
      return { stdout: null, kill: () => {} };
    }
  });
  const queue = new DownloadQueue({ runner: async () => ({ code: 0 }) });
  const app = await buildApp({ config, search: async () => [], queue, cookies: new CookieStore(config.dataDir), preview, logger: false });
  const [a, b] = await Promise.all([app.inject('/api/preview/ffffffffff1'), app.inject('/api/preview/ffffffffff2')]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 429]);
  assert.equal(piped, 0);
});
