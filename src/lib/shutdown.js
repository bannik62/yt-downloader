/**
 * Arrêt propre : sur Ctrl+C / fermeture de la console / kill, on tue les yt-dlp et ffmpeg
 * en cours, on ferme Fastify, puis on quitte.
 *  - SIGINT (Ctrl+C), SIGTERM, SIGHUP (fermeture de la console, y compris sous Windows)
 *  - SIGBREAK (Ctrl+Pause, Windows)
 * `proc`, `exit` et `platform` sont injectables pour les tests.
 *
 * @param {object} o
 * @param {{ close: () => Promise<void> }} o.app
 * @param {{ killAll: () => number }} o.procs
 * @param {Array<() => void>} [o.hooks]  appelés avant l'arrêt des processus (ex. stopper la file)
 */
export function installShutdown({
  app,
  procs,
  hooks = [],
  proc = process,
  exit = (code) => process.exit(code),
  platform = process.platform,
  timeoutMs = 5000,
  log = () => {}
}) {
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', ...(platform === 'win32' ? ['SIGBREAK'] : [])];
  let closing = null;

  function shutdown(reason = 'arrêt') {
    if (closing) return closing;
    closing = (async () => {
      log(reason);
      const timer = setTimeout(() => exit(1), timeoutMs);
      timer.unref?.();
      for (const hook of hooks) {
        try {
          hook();
        } catch {
          /* on continue l'arrêt */
        }
      }
      try {
        procs.killAll();
      } catch {
        /* idem */
      }
      try {
        await app.close();
      } catch {
        /* idem */
      }
      clearTimeout(timer);
      exit(0);
    })();
    return closing;
  }

  const handlers = signals.map((s) => [s, () => shutdown(s)]);
  for (const [s, h] of handlers) proc.on(s, h);
  // Dernier filet : si le processus se termine autrement, aucun enfant ne reste.
  const onExit = () => {
    try {
      procs.killAll();
    } catch {
      /* rien */
    }
  };
  proc.on('exit', onExit);

  return {
    shutdown,
    signals,
    uninstall() {
      for (const [s, h] of handlers) proc.off(s, h);
      proc.off('exit', onExit);
    }
  };
}
