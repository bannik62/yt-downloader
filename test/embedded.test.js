import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/lib/config.js';
import { CookieStore } from '../src/lib/cookies.js';
import { DownloadQueue } from '../src/lib/queue.js';
import { embeddedFilesFromRecord, mimeFor, readPublicDirAsRecord } from '../src/lib/embedded.js';

test('public/ embarqué : lecture du dossier, types MIME', () => {
  const record = readPublicDirAsRecord(path.resolve('public'));
  assert.ok(record['/index.html']);
  const files = embeddedFilesFromRecord(record);
  assert.match(files.get('/index.html').data.toString('utf8'), /<html/i);
  assert.equal(mimeFor('/a.js'), 'text/javascript; charset=utf-8');
  assert.equal(mimeFor('/a.bin'), 'application/octet-stream');
});

test('app avec public embarqué : / et /index.html servis depuis la mémoire, API intacte, 404 propres', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-test-'));
  const config = {
    ...loadConfig({}, { home: dir }),
    dataDir: path.join(dir, 'data'),
    publicDir: path.join(dir, 'public-inexistant') // prouve qu'on ne lit pas le disque
  };
  const embeddedPublic = embeddedFilesFromRecord({
    '/index.html': Buffer.from('<html><body>embarqué</body></html>').toString('base64'),
    '/app.js': Buffer.from('console.log(1)').toString('base64')
  });
  const app = await buildApp({
    config,
    search: async () => [],
    queue: new DownloadQueue({ runner: async () => ({ code: 0 }) }),
    cookies: new CookieStore(config.dataDir),
    logger: false,
    embeddedPublic
  });

  for (const url of ['/', '/index.html']) {
    const r = await app.inject(url);
    assert.equal(r.statusCode, 200, url);
    assert.match(r.headers['content-type'], /text\/html/);
    assert.match(r.body, /embarqué/);
  }
  const js = await app.inject('/app.js');
  assert.match(js.headers['content-type'], /javascript/);
  assert.equal((await app.inject({ method: 'HEAD', url: '/' })).statusCode, 200);

  assert.deepEqual((await app.inject('/api/health')).json(), { ok: true });
  assert.equal((await app.inject('/api/inconnu')).statusCode, 404);
  assert.equal((await app.inject('/nope.html')).statusCode, 404);
  assert.equal((await app.inject('/%2e%2e/package.json')).statusCode, 404);
  assert.equal((await app.inject('/%zz')).statusCode, 400);
  await app.close();
});
