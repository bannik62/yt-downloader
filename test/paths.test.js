import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadConfig } from '../src/lib/config.js';
import { resolveBinary, resolveTools } from '../src/lib/binaries.js';
import { isPackaged } from '../src/lib/runtime.js';

const only = (...found) => (p) => found.includes(p);

test('config Windows : MP3 dans %USERPROFILE%\\Music\\yt-downloader, données dans %LOCALAPPDATA%', () => {
  const env = { USERPROFILE: 'C:\\Users\\yo', LOCALAPPDATA: 'C:\\Users\\yo\\AppData\\Local' };
  const c = loadConfig(env, { platform: 'win32', home: 'C:\\ignore' });
  assert.equal(c.downloadDir, 'C:\\Users\\yo\\Music\\yt-downloader');
  assert.equal(c.dataDir, 'C:\\Users\\yo\\AppData\\Local\\yt-downloader');
});

test('config Windows : repli sur le dossier personnel sans variables, et surcharges', () => {
  const home = 'C:\\Users\\yo';
  const c = loadConfig({}, { platform: 'win32', home });
  assert.equal(c.downloadDir, 'C:\\Users\\yo\\Music\\yt-downloader');
  assert.equal(c.dataDir, 'C:\\Users\\yo\\AppData\\Local\\yt-downloader');

  const o = loadConfig({ YTD_DOWNLOAD_DIR: 'D:\\mp3', YTD_DATA_DIR: '~\\donnees' }, { platform: 'win32', home });
  assert.equal(o.downloadDir, 'D:\\mp3');
  assert.equal(o.dataDir, 'C:\\Users\\yo\\donnees');
});

test('config Linux inchangée : ~/Music/yt-downloader et XDG', () => {
  const home = '/home/u';
  const c = loadConfig({}, { platform: 'linux', home });
  assert.equal(c.downloadDir, path.join(home, 'Music', 'yt-downloader'));
  assert.equal(c.dataDir, path.join(home, '.local', 'share', 'yt-downloader'));
  // les variables Windows n'ont aucun effet sous Linux
  const c2 = loadConfig({ USERPROFILE: 'C:\\x', LOCALAPPDATA: 'C:\\y', XDG_DATA_HOME: '/xdg' }, { platform: 'linux', home });
  assert.equal(c2.downloadDir, path.join(home, 'Music', 'yt-downloader'));
  assert.equal(c2.dataDir, '/xdg/yt-downloader');
});

test('binaires Windows, exécutable empaqueté : à côté du .exe d’abord, puis bin\\, puis PATH', () => {
  const opts = { execPath: 'C:\\Apps\\ytd\\yt-downloader.exe', projectRoot: 'C:\\proj', platform: 'win32', packaged: true };

  assert.deepEqual(
    resolveBinary('yt-dlp', {
      ...opts,
      exists: only('C:\\Apps\\ytd\\yt-dlp.exe', 'C:\\Apps\\ytd\\bin\\yt-dlp.exe', 'C:\\proj\\bin\\yt-dlp.exe')
    }),
    { path: 'C:\\Apps\\ytd\\yt-dlp.exe', fromBin: true }
  );
  assert.deepEqual(resolveBinary('ffmpeg', { ...opts, exists: only('C:\\Apps\\ytd\\bin\\ffmpeg.exe') }), {
    path: 'C:\\Apps\\ytd\\bin\\ffmpeg.exe',
    fromBin: true
  });
  // le bin\ du projet n'est pas consulté en mode empaqueté
  assert.deepEqual(resolveBinary('ffmpeg', { ...opts, exists: only('C:\\proj\\bin\\ffmpeg.exe') }), {
    path: 'ffmpeg',
    fromBin: false
  });
});

test('binaires Windows, mode dev : bin\\ du projet, sinon PATH', () => {
  const opts = { execPath: 'C:\\Program Files\\nodejs\\node.exe', projectRoot: 'C:\\proj', platform: 'win32', packaged: false };
  assert.deepEqual(resolveBinary('yt-dlp', { ...opts, exists: only('C:\\proj\\bin\\yt-dlp.exe') }), {
    path: 'C:\\proj\\bin\\yt-dlp.exe',
    fromBin: true
  });
  assert.deepEqual(resolveBinary('yt-dlp', { ...opts, exists: () => false }), { path: 'yt-dlp', fromBin: false });
});

test('resolveTools renvoie yt-dlp et ffmpeg', () => {
  const t = resolveTools({
    execPath: '/opt/ytd/yt-downloader',
    platform: 'linux',
    packaged: true,
    exists: only('/opt/ytd/yt-dlp')
  });
  assert.equal(t.ytdlp.path, '/opt/ytd/yt-dlp');
  assert.equal(t.ffmpeg.fromBin, false);
});

test('détection du mode empaqueté : process.pkg, Node SEA, sinon non', () => {
  assert.equal(isPackaged({ proc: {}, getSea: () => null }), false);
  assert.equal(isPackaged({ proc: {}, getSea: () => ({ isSea: () => false }) }), false);
  assert.equal(isPackaged({ proc: {}, getSea: () => ({ isSea: () => true }) }), true);
  assert.equal(isPackaged({ proc: { pkg: {} }, getSea: () => null }), true);
  assert.equal(isPackaged({ proc: {}, getSea: () => { throw new Error('x'); } }), false);
  assert.equal(isPackaged(), false); // sous node --test on n'est pas empaqueté
});

test('isPackaged : Electron empaqueté = mode exe ; Electron en dev (defaultApp) = non', () => {
  assert.equal(isPackaged({ proc: { versions: { electron: '45.0.0' } }, getSea: () => null }), true);
  assert.equal(isPackaged({ proc: { versions: { electron: '45.0.0' }, defaultApp: true }, getSea: () => null }), false);
  assert.equal(isPackaged({ proc: { versions: { node: '24.0.0' } }, getSea: () => null }), false);
});

test('resolveBinary : version portable Electron → dossier de l’exe (PORTABLE_EXECUTABLE_DIR)', () => {
  const only = (...files) => (p) => files.includes(p);
  const base = {
    platform: 'win32',
    packaged: true,
    execPath: 'C:\\Users\\Y\\AppData\\Local\\Temp\\3X\\yt-downloader.exe', // copie extraite
    env: { PORTABLE_EXECUTABLE_DIR: 'D:\\Outils' }
  };
  assert.deepEqual(resolveBinary('yt-dlp', { ...base, exists: only('D:\\Outils\\yt-dlp.exe') }), {
    path: 'D:\\Outils\\yt-dlp.exe',
    fromBin: true
  });
});
