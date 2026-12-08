// Construit dist/win/yt-downloader.exe (Windows x64) avec yt-dlp.exe et ffmpeg.exe à côté.
// Node pur : fonctionne sous Windows (PowerShell/cmd) et Linux.
//
//   npm run build:exe          (alias : npm run build:win)
//   node scripts/build-exe.js [--skip-fetch] [--force]
//   npm run build:release      → dist/release/yt-downloader.exe seul (node scripts/build-exe.js --release)
//
// Étapes :
//  1. fetch-binaries : yt-dlp.exe + ffmpeg.exe dans dist/win/ (SHA-256 vérifiés)
//  2. esbuild : src/exe-entry.js + dépendances + public/ embarqué → un seul bundle CommonJS
//  3. Node SEA : node.exe officiel (même version que le Node qui build, SHASUMS256.txt vérifié) + bundle injecté (postject)
//  4. signature Authenticode de node.exe retirée (elle devient invalide après injection)
import { execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { inject } from 'postject';
import { fetchBinaries } from './fetch-binaries.js';
import { ChecksumError, downloadFile, fetchText, formatSize, parseChecksums, sha256File } from '../src/lib/download.js';
import { readPublicDirAsRecord } from '../src/lib/embedded.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/** Bundle CommonJS unique (dépendances + public/ embarqué). */
export async function bundle({ root = ROOT, outFile }) {
  const publicRecord = readPublicDirAsRecord(path.join(root, 'public'));
  await build({
    entryPoints: [path.join(root, 'src', 'exe-entry.js')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    minify: false,
    legalComments: 'none',
    logLevel: 'warning',
    // import.meta.url n'existe pas en CommonJS : on le remplace par l'URL de l'exécutable.
    define: { 'import.meta.url': '__importMetaUrl' },
    banner: { js: "const __importMetaUrl = require('node:url').pathToFileURL(process.execPath).href;" },
    plugins: [
      {
        name: 'virtual-public',
        setup(b) {
          b.onResolve({ filter: /^virtual:public$/ }, () => ({ path: 'public', namespace: 'ytd-virtual' }));
          b.onLoad({ filter: /.*/, namespace: 'ytd-virtual' }, () => ({
            contents: `export default ${JSON.stringify(publicRecord)};`,
            loader: 'js'
          }));
        }
      }
    ]
  });
}

/** node.exe officiel win-x64 de la même version que le Node courant, vérifié par SHASUMS256.txt. */
export async function fetchNodeExe({ cacheDir, version = process.version, fetchImpl = fetch, log = console.log }) {
  const base = `https://nodejs.org/dist/${version}`;
  const sums = parseChecksums(await fetchText(`${base}/SHASUMS256.txt`, { fetchImpl }));
  const expected = sums.get('win-x64/node.exe');
  if (!expected) throw new Error(`SHASUMS256.txt : win-x64/node.exe introuvable pour ${version}`);
  const dest = path.join(cacheDir, `node-${version}-win-x64.exe`);
  try {
    if ((await sha256File(dest)) === expected) {
      log(`node.exe ${version} : déjà en cache (SHA-256 vérifié)`);
      return dest;
    }
  } catch {
    /* pas en cache */
  }
  log(`node.exe ${version} : téléchargement (~90 Mo)…`);
  await downloadFile(`${base}/win-x64/node.exe`, dest, { expectedSha256: expected, fetchImpl, label: `node.exe ${version}` });
  return dest;
}

/**
 * Retire la signature Authenticode d'un exécutable PE (invalide après injection du blob SEA).
 * La table des certificats est en fin de fichier : on met à zéro l'entrée du répertoire de données et on tronque.
 */
export function stripSignature(buf) {
  if (buf.readUInt16LE(0) !== 0x5a4d) throw new Error('Pas un exécutable PE');
  const peOffset = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', peOffset, peOffset + 4) !== 'PE\0\0') throw new Error('En-tête PE invalide');
  const optional = peOffset + 24;
  const magic = buf.readUInt16LE(optional);
  const dirBase = optional + (magic === 0x20b ? 112 : 96);
  const entry = dirBase + 4 * 8; // IMAGE_DIRECTORY_ENTRY_SECURITY
  const certOffset = buf.readUInt32LE(entry);
  const certSize = buf.readUInt32LE(entry + 4);
  if (certOffset === 0 || certSize === 0) return { buf, stripped: false };
  buf.writeUInt32LE(0, entry);
  buf.writeUInt32LE(0, entry + 4);
  // checksum PE : mise à zéro (non vérifiée pour un exécutable utilisateur)
  buf.writeUInt32LE(0, optional + 64);
  const end = certOffset + certSize >= buf.length ? certOffset : buf.length;
  return { buf: buf.subarray(0, end), stripped: true };
}

/**
 * @param {object} [o]
 * @param {boolean} [o.release]  build:release : uniquement dist/release/yt-downloader.exe, sans yt-dlp.exe/ffmpeg.exe
 *   (l'exécutable les télécharge au premier lancement). Sinon : dist/win/ avec les 3 .exe.
 */
export async function buildExe({ root = ROOT, release = false, skipFetch = false, force = false, log = console.log } = {}) {
  const outDir = path.join(root, 'dist', release ? 'release' : 'win');
  const cacheDir = path.join(root, 'dist', 'cache');
  if (release) await fsp.rm(outDir, { recursive: true, force: true }); // dossier de sortie à nous : rien d'autre que l'exe
  await fsp.mkdir(outDir, { recursive: true });
  await fsp.mkdir(cacheDir, { recursive: true });

  if (!release && !skipFetch) await fetchBinaries({ outDir, cacheDir, force, log });

  log('Bundle (esbuild)…');
  const bundleFile = path.join(cacheDir, 'bundle.cjs');
  await bundle({ root, outFile: bundleFile });

  const nodeExe = await fetchNodeExe({ cacheDir, log });

  log('Blob SEA…');
  const blobFile = path.join(cacheDir, 'sea.blob');
  const seaConfig = path.join(cacheDir, 'sea-config.json');
  await fsp.writeFile(
    seaConfig,
    JSON.stringify({ main: bundleFile, output: blobFile, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false })
  );
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' });

  log('Injection dans node.exe (postject)…');
  const target = path.join(outDir, 'yt-downloader.exe');
  const tmp = `${target}.part`;
  await fsp.copyFile(nodeExe, tmp);
  await inject(tmp, 'NODE_SEA_BLOB', await fsp.readFile(blobFile), { sentinelFuse: SENTINEL_FUSE });
  const { buf, stripped } = stripSignature(await fsp.readFile(tmp));
  if (stripped) await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, target);

  const files = [];
  for (const name of await fsp.readdir(outDir)) {
    const st = await fsp.stat(path.join(outDir, name));
    if (st.isFile()) files.push({ name, size: st.size });
  }
  log(`\ndist/${release ? 'release' : 'win'} :`);
  for (const f of files) log(`  ${f.name.padEnd(20)} ${formatSize(f.size)}`);
  log(
    release
      ? '\nExécutable seul : yt-dlp et ffmpeg sont téléchargés au premier lancement (%LOCALAPPDATA%\\yt-downloader\\bin).'
      : '\nLancer : dist/win/yt-downloader.exe (garder les 3 .exe dans le même dossier)'
  );
  return { target, files, signatureStripped: stripped };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    await buildExe({ release: args.includes('--release'), skipFetch: args.includes('--skip-fetch'), force: args.includes('--force') });
  } catch (e) {
    console.error(`build : ${e.message}`);
    if (e instanceof ChecksumError) console.error('Somme de contrôle incorrecte : build arrêté.');
    process.exit(1);
  }
}
