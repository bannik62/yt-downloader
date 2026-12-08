import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { buildApp } from '../src/app.js';
import { isOnPath, resolveBinary } from '../src/lib/binaries.js';
import { FFMPEG_SOURCES, YTDLP_BASE, updateYtDlp } from '../src/lib/binfetch.js';
import { loadConfig } from '../src/lib/config.js';
import { CookieStore } from '../src/lib/cookies.js';
import { DownloadQueue } from '../src/lib/queue.js';
import { createSetup } from '../src/lib/setup.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const YTDLP = Buffer.from('MZ-faux-yt-dlp-0123456789');
const FFMPEG = Buffer.from('MZ-faux-ffmpeg');
const GYAN = FFMPEG_SOURCES[0].zipUrl;
const zip = new AdmZip();
zip.addFile('ffmpeg-7.1-essentials_build/bin/ffmpeg.exe', FFMPEG);
zip.addFile('ffmpeg-7.1-essentials_build/bin/ffprobe.exe', Buffer.from('MZ-faux-ffprobe'));
const ZIP = zip.toBuffer();

function goodRoutes() {
  return {
    [`${YTDLP_BASE}/SHA2-256SUMS`]: `${sha(YTDLP)}  yt-dlp.exe\n`,
    [`${YTDLP_BASE}/yt-dlp.exe`]: YTDLP,
    [`${GYAN}.sha256`]: `${sha(ZIP)}\n`,
    [GYAN]: ZIP
  };
}

/** fetch factice (aucun réseau). `gate` : promesse à résoudre pour que yt-dlp.exe arrive (2 morceaux, pause entre les deux). */
function fakeFetch(routes, { gate } = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const body = routes[url];
    if (body === undefined) return new Response('nope', { status: 404 });
    if (gate && url === `${YTDLP_BASE}/yt-dlp.exe`) {
      const half = Math.floor(body.length / 2);
      let step = 0;
      const stream = new ReadableStream({
        async pull(controller) {
          if (step === 0) controller.enqueue(body.subarray(0, half));
          else {
            await gate.promise;
            controller.enqueue(body.subarray(half));
            controller.close();
          }
          step++;
        }
      });
      return new Response(stream, { headers: { 'content-length': String(body.length) } });
    }
    return new Response(body);
  };
  return { impl, calls };
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

const until = async (cond, ms = 2000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('délai dépassé');
    await new Promise((r) => setTimeout(r, 5));
  }
};

async function makeSetup({ routes = goodRoutes(), gate, autoDownload = true, preinstall = [] } = {}) {
  const binDir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-setup-')), 'bin');
  await fs.mkdir(binDir, { recursive: true });
  for (const f of preinstall) await fs.writeFile(path.join(binDir, f), 'déjà là');
  const tools = { ytdlp: { path: 'yt-dlp', fromBin: false }, ffmpeg: { path: 'ffmpeg', fromBin: false } };
  const fetcher = fakeFetch(routes, { gate });
  const logs = [];
  const setup = createSetup({
    tools,
    // dossier d'installation uniquement (ni à côté de l'exe, ni PATH) : ce que le test veut observer
    resolve: (name) => {
      const file = path.join(binDir, `${name}.exe`);
      return fsSync.existsSync(file) ? { path: file, fromBin: true } : { path: name, fromBin: false };
    },
    onPath: () => false,
    binDir,
    autoDownload,
    fetchImpl: fetcher.impl,
    log: (m) => logs.push(m)
  });
  return { setup, tools, binDir, calls: fetcher.calls, logs };
}

test('binaires absents : downloading (avec progression) puis ready, fichiers présents, outils mis à jour', async () => {
  const gate = deferred();
  const { setup, tools, binDir, calls } = await makeSetup({ gate });
  const done = setup.start();
  assert.equal(setup.getState().status, 'downloading');
  assert.equal(setup.isReady(), false);

  await until(() => setup.getState().received > 0);
  const mid = setup.getState();
  assert.equal(mid.current, 'yt-dlp');
  assert.equal(mid.step, 1);
  assert.equal(mid.steps, 2);
  assert.equal(mid.total, YTDLP.length);
  assert.equal(mid.percent, 48); // 12 octets sur 25

  gate.resolve();
  await done;
  assert.equal(setup.getState().status, 'ready');
  assert.deepEqual(await fs.readFile(path.join(binDir, 'yt-dlp.exe')), YTDLP);
  assert.deepEqual(await fs.readFile(path.join(binDir, 'ffmpeg.exe')), FFMPEG);
  assert.deepEqual((await fs.readdir(binDir)).sort(), ['ffmpeg.exe', 'yt-dlp.exe']); // ni .part, ni zip, ni ffprobe
  assert.deepEqual(tools.ytdlp, { path: path.join(binDir, 'yt-dlp.exe'), fromBin: true });
  assert.equal(tools.ffmpeg.fromBin, true);
  assert.ok(calls.includes(GYAN));
});

test('binaires présents : aucun téléchargement, aucun appel réseau', async () => {
  const { setup, calls } = await makeSetup({ preinstall: ['yt-dlp.exe', 'ffmpeg.exe'] });
  await setup.start();
  assert.equal(setup.getState().status, 'ready');
  assert.deepEqual(calls, []);
});

test('un seul binaire manquant : seul celui-là est téléchargé', async () => {
  const { setup, binDir, calls } = await makeSetup({ preinstall: ['yt-dlp.exe'] });
  await setup.start();
  assert.equal(setup.getState().status, 'ready');
  assert.ok(!calls.includes(`${YTDLP_BASE}/yt-dlp.exe`));
  assert.equal(await fs.readFile(path.join(binDir, 'yt-dlp.exe'), 'utf8'), 'déjà là'); // intact
  assert.deepEqual(await fs.readFile(path.join(binDir, 'ffmpeg.exe')), FFMPEG);
});

test('binaire dans le PATH : aucun téléchargement', async () => {
  const { binDir } = await makeSetup();
  const { impl, calls } = fakeFetch(goodRoutes());
  const s = createSetup({
    tools: { ytdlp: {}, ffmpeg: {} },
    resolve: (name) => ({ path: name, fromBin: false }),
    onPath: () => true,
    binDir,
    autoDownload: true,
    fetchImpl: impl
  });
  await s.start();
  assert.equal(s.getState().status, 'ready');
  assert.deepEqual(calls, []);
});

test('mode dev (autoDownload false) : jamais de téléchargement, prêt tout de suite', async () => {
  const { setup, calls } = await makeSetup({ autoDownload: false });
  await setup.start();
  assert.equal(setup.getState().status, 'ready');
  assert.deepEqual(calls, []);
});

test('hash faux : état error, aucun fichier final, retry possible', async () => {
  const routes = goodRoutes();
  routes[`${YTDLP_BASE}/yt-dlp.exe`] = Buffer.from('MZ-pirate-pirate-pirate!');
  const { setup, binDir, tools } = await makeSetup({ routes });
  await setup.start();
  const st = setup.getState();
  assert.equal(st.status, 'error');
  assert.match(st.error, /yt-dlp/);
  assert.match(st.error, /SHA-256 incorrect/);
  assert.deepEqual(await fs.readdir(binDir), []); // ni final, ni .part, ni dossier de travail
  assert.equal(tools.ytdlp.fromBin, false);

  // Le réseau est réparé : « Réessayer » relance et réussit.
  Object.assign(routes, goodRoutes());
  assert.equal(setup.retry(), true);
  assert.equal(setup.getState().status, 'downloading');
  await until(() => setup.isReady());
  assert.deepEqual((await fs.readdir(binDir)).sort(), ['ffmpeg.exe', 'yt-dlp.exe']);
});

test('hash ffmpeg faux : error, pas de ffmpeg.exe, yt-dlp.exe vérifié conservé', async () => {
  const routes = goodRoutes();
  routes[`${GYAN}.sha256`] = `${'a'.repeat(64)}\n`;
  const { setup, binDir } = await makeSetup({ routes });
  await setup.start();
  assert.equal(setup.getState().status, 'error');
  assert.match(setup.getState().error, /ffmpeg/);
  assert.deepEqual(await fs.readdir(binDir), ['yt-dlp.exe']);
});

test('retry : sans effet hors erreur', async () => {
  const { setup } = await makeSetup({ preinstall: ['yt-dlp.exe', 'ffmpeg.exe'] });
  await setup.start();
  assert.equal(setup.retry(), false);
});

test('updateYtDlp : retélécharge yt-dlp.exe même s’il est présent (SHA-256 vérifié)', async () => {
  const { binDir } = await makeSetup({ preinstall: ['yt-dlp.exe'] });
  const { impl, calls } = fakeFetch(goodRoutes());
  await updateYtDlp({ binDir, fetchImpl: impl });
  assert.ok(calls.includes(`${YTDLP_BASE}/yt-dlp.exe`));
  assert.deepEqual(await fs.readFile(path.join(binDir, 'yt-dlp.exe')), YTDLP);

  const bad = goodRoutes();
  bad[`${YTDLP_BASE}/SHA2-256SUMS`] = `${'b'.repeat(64)}  yt-dlp.exe\n`;
  await assert.rejects(updateYtDlp({ binDir, fetchImpl: fakeFetch(bad).impl }), /SHA-256 incorrect/);
  assert.deepEqual(await fs.readFile(path.join(binDir, 'yt-dlp.exe')), YTDLP); // l'ancien reste
  assert.deepEqual(await fs.readdir(binDir), ['yt-dlp.exe']);
});

// --- Recherche des binaires ---

test('resolveBinary : à côté de l’exe, puis dossier supplémentaire (LOCALAPPDATA), puis PATH', () => {
  const only = (...files) => (p) => files.includes(p);
  const base = {
    platform: 'win32',
    packaged: true,
    execPath: 'C:\\Apps\\ytd\\yt-downloader.exe',
    extraDirs: ['C:\\Users\\Y\\AppData\\Local\\yt-downloader\\bin']
  };
  const local = 'C:\\Users\\Y\\AppData\\Local\\yt-downloader\\bin\\yt-dlp.exe';
  assert.deepEqual(resolveBinary('yt-dlp', { ...base, exists: only(local, 'C:\\Apps\\ytd\\yt-dlp.exe') }), {
    path: 'C:\\Apps\\ytd\\yt-dlp.exe',
    fromBin: true
  });
  assert.deepEqual(resolveBinary('yt-dlp', { ...base, exists: only(local) }), { path: local, fromBin: true });
  assert.deepEqual(resolveBinary('yt-dlp', { ...base, exists: () => false }), { path: 'yt-dlp', fromBin: false });
});

test('isOnPath : cherche dans le PATH (Windows : Path et .exe)', () => {
  const exists = (p) => p === 'C:\\Tools\\ffmpeg.exe' || p === '/usr/bin/yt-dlp';
  assert.equal(isOnPath('ffmpeg', { platform: 'win32', env: { Path: 'C:\\X;C:\\Tools' }, exists }), true);
  assert.equal(isOnPath('yt-dlp', { platform: 'win32', env: { Path: 'C:\\X;C:\\Tools' }, exists }), false);
  assert.equal(isOnPath('yt-dlp', { platform: 'linux', env: { PATH: '/bin:/usr/bin' }, exists }), true);
  assert.equal(isOnPath('yt-dlp', { platform: 'linux', env: {}, exists }), false);
});

// --- Routes ---

async function appWith(setup) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytd-setup-app-'));
  const config = { ...loadConfig({}, { home: dir }), dataDir: path.join(dir, 'data'), publicDir: path.resolve('public') };
  const queue = new DownloadQueue({ runner: async () => ({ code: 0 }) });
  const preview = { open: async () => assert.fail('pré-écoute ne doit pas être appelée'), spawnPipe: null };
  return buildApp({
    config,
    search: async (q) => [{ id: 'abcdefghijk', title: q }],
    queue,
    cookies: new CookieStore(config.dataDir),
    preview,
    setup,
    logger: false
  });
}

test('routes : /api/setup/status et 503 (recherche, téléchargement, pré-écoute) tant que ce n’est pas prêt', async () => {
  const gate = deferred();
  const { setup } = await makeSetup({ gate });
  const app = await appWith(setup);
  const done = setup.start();

  const st = (await app.inject('/api/setup/status')).json();
  assert.equal(st.status, 'downloading');
  assert.equal(st.current, 'yt-dlp');

  const search = await app.inject('/api/search?q=daft');
  assert.equal(search.statusCode, 503);
  assert.match(search.json().error, /Préparation en cours/);
  const dl = await app.inject({ method: 'POST', url: '/api/downloads', payload: { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' } });
  assert.equal(dl.statusCode, 503);
  assert.equal((await app.inject('/api/preview/jNQXAC9IVRw')).statusCode, 503);
  // Le reste de l'API répond (la page doit s'ouvrir)
  assert.equal((await app.inject('/api/health')).statusCode, 200);
  assert.equal((await app.inject('/api/downloads')).statusCode, 200);
  // retry pendant le téléchargement : rien de lancé
  const retry = await app.inject({ method: 'POST', url: '/api/setup/retry' });
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().status, 'downloading');

  gate.resolve();
  await done;
  assert.equal((await app.inject('/api/setup/status')).json().status, 'ready');
  const ok = await app.inject('/api/search?q=daft');
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().items[0].title, 'daft');
  assert.equal((await app.inject({ method: 'POST', url: '/api/downloads', payload: { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' } })).statusCode, 202);
});

test('routes : erreur de préparation → 503 clair, POST /api/setup/retry relance (202)', async () => {
  const routes = goodRoutes();
  routes[`${YTDLP_BASE}/yt-dlp.exe`] = Buffer.from('MZ-pirate-pirate-pirate!');
  const { setup } = await makeSetup({ routes });
  const app = await appWith(setup);
  await setup.start();

  const st = (await app.inject('/api/setup/status')).json();
  assert.equal(st.status, 'error');
  assert.match(st.error, /SHA-256 incorrect/);
  const search = await app.inject('/api/search?q=daft');
  assert.equal(search.statusCode, 503);
  assert.match(search.json().error, /Réessayer/);

  Object.assign(routes, goodRoutes());
  const retry = await app.inject({ method: 'POST', url: '/api/setup/retry' });
  assert.equal(retry.statusCode, 202);
  assert.equal(retry.json().status, 'downloading');
  await until(() => setup.isReady());
  assert.equal((await app.inject('/api/search?q=daft')).statusCode, 200);
});

test('routes : sans setup (dev), tout est prêt', async () => {
  const app = await appWith(undefined);
  assert.deepEqual((await app.inject('/api/setup/status')).json(), { status: 'ready' });
  assert.equal((await app.inject('/api/search?q=daft')).statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: '/api/setup/retry' })).statusCode, 200);
});
