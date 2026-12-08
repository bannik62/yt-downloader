// Après electron-builder : ne garde que dist/release/yt-downloader.exe (supprime win-unpacked/ et builder-debug.yml).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'release');
for (const name of await fsp.readdir(dir)) {
  if (name !== 'yt-downloader.exe') await fsp.rm(path.join(dir, name), { recursive: true, force: true });
}
const { size } = await fsp.stat(path.join(dir, 'yt-downloader.exe'));
console.log(`dist/release/yt-downloader.exe : ${(size / 1024 / 1024).toFixed(1)} Mo (${size} octets)`);
