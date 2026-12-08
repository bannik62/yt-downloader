import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildDownloadArgs, buildSearchArgs } from '../src/lib/ytdlpArgs.js';
import { validateYoutubeUrl } from '../src/lib/urls.js';
import { resolveBinary } from '../src/lib/binaries.js';
import { redactText, redactUrls } from '../src/lib/redact.js';
import { parseSearchOutput, clampLimit, validateQuery } from '../src/lib/search.js';
import { loadConfig } from '../src/lib/config.js';

const base = { url: 'https://youtu.be/abc', outputDir: '/tmp/out', playlistEnd: 10 };

test('args de téléchargement : mp3, playlistEnd, jamais max-downloads', () => {
  const args = buildDownloadArgs(base);
  assert.ok(args.includes('-x'));
  assert.equal(args[args.indexOf('--audio-format') + 1], 'mp3');
  assert.equal(args[args.indexOf('--playlist-end') + 1], '10');
  assert.ok(!args.includes('--max-downloads'));
  assert.ok(!args.includes('--cookies'));
  assert.ok(!args.includes('--ffmpeg-location'));
  assert.deepEqual(args.slice(-2), ['--', 'https://youtu.be/abc']);
});

test('args de téléchargement : cookies et ffmpeg de bin/', () => {
  const args = buildDownloadArgs({
    ...base,
    playlistEnd: 3,
    cookiesPath: '/tmp/x/cookies.txt',
    ffmpegPath: '/app/bin/ffmpeg'
  });
  assert.equal(args[args.indexOf('--cookies') + 1], '/tmp/x/cookies.txt');
  assert.equal(args[args.indexOf('--playlist-end') + 1], '3');
  assert.equal(args[args.indexOf('--ffmpeg-location') + 1], path.dirname('/app/bin/ffmpeg'));
});

test('args de recherche : ytsearchN, flat, sans téléchargement', () => {
  const args = buildSearchArgs({ query: 'daft punk', limit: 5 });
  assert.equal(args[0], 'ytsearch5:daft punk');
  assert.ok(args.includes('--flat-playlist'));
  assert.ok(args.includes('--skip-download'));
});

test('validation URL YouTube', () => {
  for (const ok of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://music.youtube.com/playlist?list=PL123',
    ' http://m.youtube.com/watch?v=x '
  ]) {
    assert.equal(validateYoutubeUrl(ok).ok, true, ok);
  }
  for (const bad of [
    '',
    undefined,
    42,
    'not a url',
    'file:///etc/passwd',
    'https://evil.com/watch?v=x',
    'https://youtube.com.evil.com/x',
    'https://user:pw@www.youtube.com/watch?v=x',
    '-o /etc/passwd'
  ]) {
    assert.equal(validateYoutubeUrl(bad).ok, false, String(bad));
  }
});

test('résolution des binaires : bin/ de l’exécutable, bin/ du projet, sinon PATH', () => {
  const opts = { execPath: '/app/yt.exe', projectRoot: '/proj', platform: 'linux' };
  const only = (...found) => (p) => found.includes(p);

  assert.deepEqual(resolveBinary('yt-dlp', { ...opts, exists: only('/app/bin/yt-dlp', '/proj/bin/yt-dlp') }), {
    path: '/app/bin/yt-dlp',
    fromBin: true
  });
  assert.deepEqual(resolveBinary('yt-dlp', { ...opts, exists: only('/proj/bin/yt-dlp') }), {
    path: '/proj/bin/yt-dlp',
    fromBin: true
  });
  assert.deepEqual(resolveBinary('ffmpeg', { ...opts, exists: () => false }), {
    path: 'ffmpeg',
    fromBin: false
  });
});

test('résolution des binaires : .exe sous Windows', () => {
  const r = resolveBinary('ffmpeg', {
    execPath: 'C:\\app\\yt.exe',
    projectRoot: 'C:\\proj',
    platform: 'win32',
    exists: (p) => p.endsWith('ffmpeg.exe')
  });
  assert.equal(r.fromBin, true);
  assert.ok(r.path.endsWith('ffmpeg.exe'));
  assert.equal(resolveBinary('ffmpeg', { platform: 'win32', exists: () => false }).path, 'ffmpeg');
});

test('masquage des identifiants dans les URL et des secrets', () => {
  assert.equal(
    redactUrls('proxy http://bob:s3cret@10.0.0.1:8080 ok'),
    'proxy http://***@10.0.0.1:8080 ok'
  );
  assert.equal(redactUrls('socks5://user@host:1080'), 'socks5://***@host:1080');
  assert.equal(redactUrls('https://x.test/a?token=abc&b=1'), 'https://x.test/a?token=***&b=1');
  assert.equal(redactUrls('https://www.youtube.com/watch?v=abc'), 'https://www.youtube.com/watch?v=abc');
  assert.equal(
    redactText('--cookies /tmp/ytd-1/cookies.txt', ['/tmp/ytd-1/cookies.txt']),
    '--cookies ***'
  );
});

test('parsing de la recherche (sortie JSON factice)', () => {
  const stdout = [
    JSON.stringify({
      id: 'aaa',
      title: 'Titre A',
      duration: 212.4,
      channel: 'Chaîne A',
      thumbnails: [{ url: 'https://i/small.jpg' }, { url: 'https://i/big.jpg' }]
    }),
    'ligne illisible {',
    JSON.stringify({ id: 'bbb', title: 'Titre B', uploader: 'Up B' }),
    JSON.stringify({ title: 'sans id' }),
    ''
  ].join('\n');
  const items = parseSearchOutput(stdout);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    id: 'aaa',
    title: 'Titre A',
    duration: 212,
    channel: 'Chaîne A',
    thumbnail: 'https://i/big.jpg',
    url: 'https://www.youtube.com/watch?v=aaa'
  });
  assert.equal(items[1].channel, 'Up B');
  assert.equal(items[1].duration, null);
  assert.equal(items[1].thumbnail, 'https://i.ytimg.com/vi/bbb/hqdefault.jpg');
});

test('bornes de la recherche', () => {
  assert.equal(clampLimit(undefined), 10);
  assert.equal(clampLimit(0), 10);
  assert.equal(clampLimit(3), 3);
  assert.equal(clampLimit(999), 50);
  assert.equal(clampLimit(50), 50);
  assert.equal(validateQuery('  ').ok, false);
  assert.equal(validateQuery('x'.repeat(201)).ok, false);
  assert.deepEqual(validateQuery(' abc '), { ok: true, query: 'abc' });
});

test('config : défauts, LAN, port invalide', () => {
  const home = '/home/u';
  const c = loadConfig({}, { platform: 'linux', home });
  assert.equal(c.host, '127.0.0.1');
  assert.equal(c.port, 3939);
  assert.equal(c.playlistEnd, 10);
  assert.equal(c.downloadDir, path.join(home, 'Music', 'yt-downloader'));
  assert.equal(c.dataDir, path.join(home, '.local', 'share', 'yt-downloader'));

  const lan = loadConfig({ YTD_LAN: '1', PORT: '4000', YTD_DOWNLOAD_DIR: '~/mp3' }, { platform: 'linux', home });
  assert.equal(lan.host, '0.0.0.0');
  assert.equal(lan.port, 4000);
  assert.equal(lan.downloadDir, path.join(home, 'mp3'));

  const win = loadConfig({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, { platform: 'win32', home });
  assert.ok(win.dataDir.endsWith('yt-downloader'));
  assert.throws(() => loadConfig({ PORT: 'abc' }, { home }), /PORT invalide/);
});
