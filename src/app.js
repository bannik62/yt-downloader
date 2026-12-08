import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { loggerRedact } from './lib/redact.js';
import { validateYoutubeUrl } from './lib/urls.js';
import { COOKIES_MAX_BYTES } from './lib/cookies.js';
import { MAX_PLAYLIST_END } from './lib/config.js';
import { parseIndex, resolveJobFile } from './lib/media.js';
import { AUDIO_QUALITIES, DEFAULT_QUALITY } from './lib/ytdlpArgs.js';
import { SEARCH_DEFAULT, SEARCH_MAX, QUERY_MAX_LEN, clampLimit, validateQuery } from './lib/search.js';

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * Construit l'app Fastify. Tout ce qui touche au réseau / disque est injecté
 * (search, queue, cookies) pour tester avec fastify.inject.
 *
 * @param {object} deps
 * @param {ReturnType<import('./lib/config.js').loadConfig>} deps.config
 * @param {(q: string, n: number) => Promise<unknown[]>} deps.search
 * @param {import('./lib/queue.js').DownloadQueue} deps.queue
 * @param {import('./lib/cookies.js').CookieStore} deps.cookies
 * @param {object|boolean} [deps.logger]
 */
export async function buildApp({ config, search, queue, cookies, logger }) {
  const app = Fastify({
    logger:
      logger ??
      { level: config.logLevel, redact: loggerRedact },
    bodyLimit: COOKIES_MAX_BYTES + 4096
  });

  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err: { type: err.name, message: err.message } }, 'erreur');
    // Garde le Content-Range posé par @fastify/send sur un 416 (plage invalide).
    if (status === 416 && err.headers?.['Content-Range']) {
      reply.header('Content-Range', err.headers['Content-Range']);
    }
    reply.code(status).send({ error: status >= 500 ? 'Erreur interne' : err.message });
  });

  await app.register(multipart, { limits: { fileSize: COOKIES_MAX_BYTES, files: 1, fields: 0 } });
  await app.register(fastifyStatic, { root: config.publicDir });

  app.get('/api/health', async () => ({ ok: true }));

  // --- Recherche ---
  app.get(
    '/api/search',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            q: { type: 'string', maxLength: QUERY_MAX_LEN * 2 },
            n: { type: 'integer', minimum: 1, maximum: SEARCH_MAX, default: SEARCH_DEFAULT }
          }
        }
      }
    },
    async (req) => {
      const v = validateQuery(req.query.q);
      if (!v.ok) throw httpError(400, v.error);
      const limit = clampLimit(req.query.n);
      const items = await search(v.query, limit);
      return { query: v.query, items };
    }
  );

  // --- Téléchargements ---
  app.post(
    '/api/downloads',
    {
      schema: {
        body: {
          type: 'object',
          required: ['url'],
          properties: {
            url: { type: 'string' },
            playlistEnd: { type: 'integer', minimum: 1, maximum: MAX_PLAYLIST_END },
            quality: { type: 'string', enum: Object.keys(AUDIO_QUALITIES), default: DEFAULT_QUALITY }
          }
        }
      }
    },
    async (req, reply) => {
      const v = validateYoutubeUrl(req.body.url);
      if (!v.ok) throw httpError(400, v.error);
      const job = queue.add({
        url: v.url,
        playlistEnd: req.body.playlistEnd ?? config.playlistEnd,
        quality: req.body.quality ?? DEFAULT_QUALITY
      });
      return reply.code(202).send({ job });
    }
  );

  app.get('/api/downloads', async () => ({ jobs: queue.list() }));

  // Retire les jobs terminés / en erreur de la file (ne supprime aucun MP3).
  app.delete('/api/downloads/finished', async () => ({ removed: queue.clearFinished() }));

  app.get('/api/downloads/:id', async (req) => {
    const job = queue.get(req.params.id);
    if (!job) throw httpError(404, 'Téléchargement introuvable');
    return { job };
  });

  // MP3 n° index (1-based) d'un job terminé (done / partial). reply.sendFile gère Range (206 / 416).
  app.get('/api/downloads/:id/files/:index', async (req, reply) => {
    const index = parseIndex(req.params.index);
    const file = index && (await resolveJobFile(queue.getInternal(req.params.id), index, config.downloadDir));
    if (!file) throw httpError(404, 'Fichier introuvable');
    return reply.sendFile(file.rel, file.root, {
      acceptRanges: true,
      cacheControl: false,
      contentType: 'audio/mpeg'
    });
  });

  // --- Cookies (un seul compte) ---
  app.get('/api/account/cookies', async () => cookies.status());

  app.post('/api/account/cookies', async (req, reply) => {
    let text;
    if (req.isMultipart()) {
      const file = await req.file();
      if (!file) throw httpError(400, 'Fichier manquant');
      const buf = await file.toBuffer();
      if (file.file.truncated) throw httpError(413, 'Fichier trop gros');
      text = buf.toString('utf8');
    } else if (typeof req.body === 'string') {
      text = req.body;
    } else {
      throw httpError(400, 'Envoie le cookies.txt en multipart ou en text/plain');
    }
    const res = await cookies.save(text);
    if (!res.ok) throw httpError(400, res.error);
    return reply.code(201).send({ present: true, cookies: res.count });
  });

  app.delete('/api/account/cookies', async (req, reply) => {
    const removed = await cookies.remove();
    return reply.code(removed ? 200 : 404).send({ present: false });
  });

  return app;
}
