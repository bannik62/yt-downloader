import { buildApp } from './app.js';
import { loadConfig } from './lib/config.js';
import { resolveTools } from './lib/binaries.js';
import { CookieStore } from './lib/cookies.js';
import { DownloadQueue } from './lib/queue.js';
import { createYtdlpRunner } from './lib/runner.js';
import { createSearch } from './lib/search.js';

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

const app = await buildApp({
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
