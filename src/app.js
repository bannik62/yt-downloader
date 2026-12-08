import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { registerEmbedded } from './lib/embedded.js';
import { loggerRedact, redactText } from './lib/redact.js';
import { validateYoutubeUrl } from './lib/urls.js';
import { COOKIES_MAX_BYTES } from './lib/cookies.js';
import { MAX_PLAYLIST_END } from './lib/config.js';
import { AUDIO_QUALITIES, DEFAULT_QUALITY } from './lib/ytdlpArgs.js';
import { RELAY_HEADERS, isValidVideoId, toNodeStream } from './lib/preview.js';
import { listDownloadedIds, singleVideoId } from './lib/library.js';
import { SEARCH_DEFAULT, SEARCH_MAX, QUERY_MAX_LEN, clampLimit, validateQuery } from './lib/search.js';

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * Repli : relaie le stdout de yt-dlp (`-o -`) au client. Pas de Range possible ici
 * (flux séquentiel) : réponse 200 complète, sans Accept-Ranges.
 */
function sendPipeFallback(reply, preview, videoId, ac) {
  const { stdout, kill } = preview.spawnPipe(videoId);
  ac.signal.addEventListener('abort', kill, { once: true });
  stdout.on('error', () => {
    if (!reply.raw.headersSent) reply.code(502).send({ error: 'Pré-écoute impossible' });
    else reply.raw.destroy();
  });
  reply.header('Cache-Control', 'no-store');
  reply.header('Content-Type', 'audio/mp4');
  return reply.send(stdout);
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
 * @param {ReturnType<import('./lib/setup.js').createSetup>} [deps.setup]  préparation de yt-dlp/ffmpeg ; sans lui, toujours « prêt »
 * @param {object|boolean} [deps.logger]
 * @param {Map<string, {type: string, data: Buffer}>} [deps.embeddedPublic]  public/ embarqué (exécutable) ; sinon config.publicDir
 */
export async function buildApp({ config, search, queue, cookies, preview, setup, logger, embeddedPublic }) {
  const app = Fastify({
    logger:
      logger ??
      { level: config.logLevel, redact: loggerRedact },
    bodyLimit: COOKIES_MAX_BYTES + 4096,
    forceCloseConnections: true // app.close() ne reste pas bloqué par un flux de pré-écoute ouvert
  });

  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    const message = redactText(err.message);
    if (status >= 500) req.log.error({ err: { type: err.name, message } }, 'erreur');
    reply.code(status).send({ error: status >= 500 && !err.preview && !err.expose ? 'Erreur interne' : message });
  });

  await app.register(multipart, { limits: { fileSize: COOKIES_MAX_BYTES, files: 1, fields: 0 } });
  if (embeddedPublic) registerEmbedded(app, embeddedPublic);
  else await app.register(fastifyStatic, { root: config.publicDir });

  app.get('/api/health', async () => ({ ok: true }));

  // --- Préparation de yt-dlp / ffmpeg (premier lancement de l'exécutable) ---
  app.get('/api/setup/status', async () => (setup ? setup.getState() : { status: 'ready' }));
  app.post('/api/setup/retry', async (req, reply) => {
    const started = setup ? setup.retry() : false;
    return reply.code(started ? 202 : 200).send(setup ? setup.getState() : { status: 'ready' });
  });

  // Recherche, téléchargement et pré-écoute ont besoin de yt-dlp (et ffmpeg) : 503 tant que ce n'est pas prêt.
  const requireReady = async () => {
    const st = setup?.getState();
    if (!st || st.status === 'ready') return;
    throw Object.assign(
      httpError(
        503,
        st.status === 'error'
          ? `Préparation impossible. ${st.error} — clique sur « Réessayer ».`
          : 'Préparation en cours : téléchargement de yt-dlp et ffmpeg… Réessaie dans un instant.'
      ),
      { expose: true } // message lisible renvoyé tel quel malgré le 5xx
    );
  };

  // --- Recherche ---
  app.get(
    '/api/search',
    {
      onRequest: requireReady,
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
      const [items, downloaded] = await Promise.all([search(v.query, limit), listDownloadedIds(config.downloadDir)]);
      return {
        query: v.query,
        items: items.map((item) => ({ ...item, downloaded: downloaded.has(item.id) }))
      };
    }
  );

  // --- Téléchargements ---
  app.post(
    '/api/downloads',
    {
      onRequest: requireReady,
      // force : booléen strict (pas de conversion de "true" / 1).
      preValidation: async (req) => {
        if (req.body && typeof req.body === 'object' && 'force' in req.body && typeof req.body.force !== 'boolean') {
          throw httpError(400, 'force doit être un booléen');
        }
      },
      schema: {
        body: {
          type: 'object',
          required: ['url'],
          properties: {
            url: { type: 'string' },
            playlistEnd: { type: 'integer', minimum: 1, maximum: MAX_PLAYLIST_END },
            quality: { type: 'string', enum: Object.keys(AUDIO_QUALITIES), default: DEFAULT_QUALITY },
            force: { type: 'boolean', default: false }
          }
        }
      }
    },
    async (req, reply) => {
      const v = validateYoutubeUrl(req.body.url);
      if (!v.ok) throw httpError(400, v.error);
      const force = req.body.force ?? false;
      // Anti-doublon : seulement pour une vidéo seule (pas pour les playlists).
      const videoId = singleVideoId(v.url);
      if (videoId) {
        if (queue.hasActiveVideo(videoId)) {
          return reply.code(409).send({ error: 'déjà en cours' });
        }
        if (!force && (await listDownloadedIds(config.downloadDir)).has(videoId)) {
          return reply.code(409).send({ error: 'déjà téléchargé' });
        }
      }
      const job = queue.add({
        url: v.url,
        playlistEnd: req.body.playlistEnd ?? config.playlistEnd,
        quality: req.body.quality ?? DEFAULT_QUALITY,
        videoId,
        force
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

  // --- Pré-écoute (rien n'est écrit sur le disque) ---
  app.get('/api/preview/:videoId', { onRequest: requireReady }, async (req, reply) => {
    const { videoId } = req.params;
    if (!isValidVideoId(videoId)) throw httpError(400, 'Identifiant vidéo invalide');
    if (!preview) throw httpError(503, 'Pré-écoute indisponible');

    // Le client coupe → on annule la résolution yt-dlp et le fetch amont.
    const ac = new AbortController();
    // 'close' sur la requête entrante : émis quand le client coupe avant la fin de la réponse.
    req.raw.on('close', () => {
      if (!reply.raw.writableFinished) ac.abort();
    });

    let upstream;
    try {
      upstream = await preview.open(videoId, { range: req.headers.range, signal: ac.signal });
    } catch (e) {
      if (e.statusCode === 499) return reply.hijack();
      // Repli si le proxy est impossible (résolution -g ou amont en échec) : yt-dlp en pipe vers un fichier temporaire.
      if (preview.spawnPipe && e.statusCode !== 429) {
        return sendPipeFallback(reply, preview, videoId, ac);
      }
      throw Object.assign(httpError(e.statusCode || 502, e.preview ? e.message : 'Pré-écoute impossible'), { preview: true });
    }

    reply.code(upstream.status);
    for (const h of RELAY_HEADERS) {
      const v = upstream.headers.get(h);
      if (v) reply.header(h, v);
    }
    reply.header('Cache-Control', 'no-store');
    if (upstream.status === 416 || !upstream.body) return reply.send();
    const stream = toNodeStream(upstream.body);
    stream.on('error', () => stream.destroy());
    ac.signal.addEventListener('abort', () => stream.destroy(), { once: true });
    return reply.send(stream);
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
