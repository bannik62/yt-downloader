import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildDownloadArgs } from '../src/lib/ytdlpArgs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/lib/config.js';
import { CookieStore } from '../src/lib/cookies.js';
import { DownloadQueue } from '../src/lib/queue.js';

const base = { url: 'https://youtu.be/abc', outputDir: '/tmp/out', playlistEnd: 10 };
const aq = (args) => args[args.indexOf('--audio-quality') + 1];

test('args : qualité MP3 → --audio-quality', () => {
  assert.equal(aq(buildDownloadArgs(base)), '0'); // défaut best
  assert.equal(aq(buildDownloadArgs({ ...base, quality: 'best' })), '0');
  assert.equal(aq(buildDownloadArgs({ ...base, quality: '192' })), '192K');
  assert.equal(aq(buildDownloadArgs({ ...base, quality: '128' })), '128K');
});

test('args : --print after_move pour enregistrer le chemin du MP3, progression conservée', () => {
  const args = buildDownloadArgs(base);
  assert.equal(args[args.indexOf('--print') + 1], 'after_move:__FILE__:%(filepath)s');
  assert.ok(args.includes('--no-quiet'));
  assert.ok(args.includes('--progress'));
});

test('POST /api/downloads : quality best par défaut, 192/128 acceptés, inconnue → 400', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-q-'));
  const config = { ...loadConfig({}, { home: dir }), dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  const queue = new DownloadQueue({ runner: async () => ({ code: 0 }) });
  const app = await buildApp({ config, search: async () => [], queue, cookies: new CookieStore(config.dataDir), logger: false });
  const post = (payload) => app.inject({ method: 'POST', url: '/api/downloads', payload });

  assert.equal((await post({ url: 'https://youtu.be/a' })).json().job.quality, 'best');
  assert.equal((await post({ url: 'https://youtu.be/a', quality: '192' })).json().job.quality, '192');
  assert.equal((await post({ url: 'https://youtu.be/a', quality: '128' })).json().job.quality, '128');
  for (const q of ['320', 'vbr', '', 0, null]) {
    assert.equal((await post({ url: 'https://youtu.be/a', quality: q })).statusCode, 400, String(q));
  }
});
