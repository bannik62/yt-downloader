import { PassThrough } from 'node:stream';
import { buildApp } from './app.js';
import { loadConfig, pathFor } from './lib/config.js';
import { isOnPath, resolveBinary, resolveTools } from './lib/binaries.js';
import { createSetup } from './lib/setup.js';
import { CookieStore } from './lib/cookies.js';
import { DownloadQueue } from './lib/queue.js';
import { createYtdlpRunner } from './lib/runner.js';
import { createSearch } from './lib/search.js';
import { PreviewService, buildPreviewArgs, buildPreviewPipeArgs, resolveWithYtdlp, spawnYtdlpPipe } from './lib/preview.js';
import { processes } from './lib/proc.js';
import { installShutdown } from './lib/shutdown.js';
import { isPackaged } from './lib/runtime.js';
import { openBrowser, shouldOpenBrowser } from './lib/browser.js';

/**
 * Démarre le serveur.
 * @param {object} [o]
 * @param {Map<string, {type: string, data: Buffer}>} [o.embeddedPublic]  public/ embarqué (exécutable)
 * @param {boolean} [o.packaged]  mode exécutable unique (ouvre le navigateur, messages simples)
 * @param {typeof fetch} [o.fetchImpl]  fetch utilisé pour télécharger yt-dlp/ffmpeg (tests)
 * @param {boolean} [o.openUi]  false : n'ouvre pas le navigateur (mode Electron : sa propre fenêtre)
 * @param {boolean} [o.exitOnListenError]  false : en cas d'échec de app.listen, relance l'erreur au lieu de process.exit
 * @param {string} [o.logLevel]  niveau de log Fastify (ex. 'silent')
 */
export async function main({
  env = process.env,
  platform = process.platform,
  packaged = isPackaged(),
  embeddedPublic,
  procs = processes,
  fetchImpl = fetch,
  openUi = true,
  exitOnListenError = true,
  logLevel
} = {}) {
  const config = loadConfig(env, { platform });
  if (logLevel) config.logLevel = logLevel;
  // Exécutable Windows : yt-dlp/ffmpeg introuvables → téléchargés dans %LOCALAPPDATA%\yt-downloader\bin au premier lancement.
  const binDir = pathFor(platform).join(config.dataDir, 'bin');
  const resolveOpts = { platform, packaged, extraDirs: packaged ? [binDir] : [] };
  const tools = resolveTools(resolveOpts);
  const cookies = new CookieStore(config.dataDir);

  const queue = new DownloadQueue({
    runner: createYtdlpRunner({
      ytdlp: tools.ytdlp,
      ffmpeg: tools.ffmpeg,
      cookies,
      outputDir: config.downloadDir,
      procs
    }),
    concurrency: config.concurrency
  });

  const setup = createSetup({
    tools,
    resolve: (name) => resolveBinary(name, resolveOpts),
    onPath: (name) => isOnPath(name, { env, platform }),
    binDir,
    autoDownload: packaged && platform === 'win32',
    fetchImpl,
    log: (msg) => app.log.info(msg)
  });

  const preview = new PreviewService({
    resolve: (videoId, signal) =>
      cookies.withTempCopy((cookiesPath) =>
        resolveWithYtdlp(tools.ytdlp.path, buildPreviewArgs({ videoId, cookiesPath }), { signal, procs })
      ),
    // Repli si le proxy est impossible : yt-dlp écrit le flux sur stdout (copie temporaire des cookies si présents).
    spawnPipe: (videoId) => {
      const stdout = new PassThrough();
      let kill = () => {};
      cookies
        .withTempCopy(
          (cookiesPath) =>
            new Promise((resolve, reject) => {
              const handle = spawnYtdlpPipe(
                tools.ytdlp.path,
                buildPreviewPipeArgs({ videoId, cookiesPath }),
                { procs }
              );
              kill = handle.kill;
              handle.child.stdout.pipe(stdout);
              handle.child.on('error', reject);
              handle.child.on('close', resolve); // la copie des cookies est supprimée après la fin de yt-dlp
            })
        )
        .catch((e) => stdout.destroy(e));
      return { stdout, kill: () => kill() };
    }
  });

  const app = await buildApp({
    preview,
    config,
    search: createSearch({ ytdlpPath: () => tools.ytdlp.path, procs }),
    queue,
    cookies,
    setup,
    embeddedPublic
  });

  const { shutdown } = installShutdown({
    app,
    procs,
    hooks: [() => queue.close()],
    platform,
    log: (reason) => app.log.info(`arrêt (${reason})`)
  });

  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (err) {
    const msg =
      err.code === 'EADDRINUSE'
        ? `Le port ${config.port} est déjà utilisé (yt-downloader est peut-être déjà lancé). Changez-le avec la variable PORT.`
        : `Démarrage impossible : ${err.message}`;
    if (!exitOnListenError) throw Object.assign(err, { userMessage: msg });
    console.error(msg);
    // Double-clic sous Windows : on laisse le temps de lire le message avant la fermeture de la fenêtre.
    if (packaged && platform === 'win32') await new Promise((r) => setTimeout(r, 8000));
    process.exit(1);
  }

  // Le serveur est déjà joignable : le téléchargement éventuel se fait en arrière-plan (état : /api/setup/status).
  const setupDone = setup.start();

  const url = `http://127.0.0.1:${config.port}`;
  app.log.info(
    {
      downloadDir: config.downloadDir,
      lan: config.lan,
      ytdlp: tools.ytdlp.fromBin ? 'bin/' : 'PATH',
      ffmpeg: tools.ffmpeg.fromBin ? 'bin/' : 'PATH'
    },
    'yt-downloader prêt'
  );
  if (packaged) {
    console.log(`yt-downloader : ${url}\nMP3 : ${config.downloadDir}\nCtrl+C ou fermez cette fenêtre pour quitter.`);
    if (!setup.isReady()) {
      console.log('Premier lancement : téléchargement de yt-dlp et ffmpeg (environ 130 Mo, une seule fois)…');
    }
  }
  if (openUi && shouldOpenBrowser({ packaged, env })) openBrowser(url, { platform });
  return { app, config, tools, url, setup, setupDone, shutdown };
}
