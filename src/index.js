import { PassThrough } from 'node:stream';
import { buildApp } from './app.js';
import { loadConfig } from './lib/config.js';
import { resolveTools } from './lib/binaries.js';
import { CookieStore } from './lib/cookies.js';
import { DownloadQueue } from './lib/queue.js';
import { createYtdlpRunner } from './lib/runner.js';
import { createSearch } from './lib/search.js';
import { PreviewService, buildPreviewArgs, buildPreviewPipeArgs, resolveWithYtdlp, spawnYtdlpPipe } from './lib/preview.js';

const config = loadConfig();
const tools = resolveTools();
const cookies = new CookieStore(config.dataDir);

const queue = new DownloadQueue({
  runner: createYtdlpRunner({
    ytdlp: tools.ytdlp,
    ffmpeg: tools.ffmpeg,
    cookies,
    outputDir: config.downloadDir
  }),
  concurrency: config.concurrency
});

const preview = new PreviewService({
  resolve: (videoId, signal) =>
    cookies.withTempCopy((cookiesPath) =>
      resolveWithYtdlp(tools.ytdlp.path, buildPreviewArgs({ videoId, cookiesPath }), { signal })
    ),
  // Repli si le proxy est impossible : yt-dlp écrit le flux sur stdout (copie temporaire des cookies si présents).
  spawnPipe: (videoId) => {
    const stdout = new PassThrough();
    let kill = () => {};
    cookies
      .withTempCopy(
        (cookiesPath) =>
          new Promise((resolve, reject) => {
            const handle = spawnYtdlpPipe(tools.ytdlp.path, buildPreviewPipeArgs({ videoId, cookiesPath }));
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
  search: createSearch({ ytdlpPath: tools.ytdlp.path }),
  queue,
  cookies
});

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    {
      downloadDir: config.downloadDir,
      lan: config.lan,
      ytdlp: tools.ytdlp.fromBin ? 'bin/' : 'PATH',
      ffmpeg: tools.ffmpeg.fromBin ? 'bin/' : 'PATH'
    },
    'yt-downloader prêt'
  );
} catch (err) {
  app.log.error({ err: { message: err.message, code: err.code } }, 'démarrage impossible');
  process.exit(1);
}
