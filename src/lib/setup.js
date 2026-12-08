import fsp from 'node:fs/promises';
import path from 'node:path';
import { fetchFfmpeg, fetchYtdlp } from './binfetch.js';

const KEYS = { 'yt-dlp': 'ytdlp', ffmpeg: 'ffmpeg' };

/**
 * Préparation des outils au premier lancement de l'exécutable : si yt-dlp ou ffmpeg est introuvable
 * (à côté de l'exe, dans `binDir`, puis dans le PATH), ils sont téléchargés dans `binDir`
 * (SHA-256 vérifié, fichier .part renommé après vérification). Rien n'est téléchargé s'ils sont présents.
 *
 * État (`getState()`) : { status: 'ready' | 'downloading' | 'error', current, step, steps, phase,
 *   received, total, percent, error }. Le serveur démarre pendant le téléchargement ; les routes
 * de recherche / téléchargement / pré-écoute répondent 503 tant que status !== 'ready'.
 *
 * @param {object} o
 * @param {{ ytdlp: object, ffmpeg: object }} o.tools  objets mis à jour sur place une fois les binaires installés
 * @param {(name: string) => { path: string, fromBin: boolean }} o.resolve  recherche dans les dossiers (cf. resolveBinary)
 * @param {(name: string) => boolean} o.onPath  le binaire est-il dans le PATH ?
 * @param {string} o.binDir  dossier d'installation (%LOCALAPPDATA%\yt-downloader\bin)
 * @param {boolean} [o.autoDownload]  false : jamais de téléchargement (mode dev, comportement inchangé)
 */
export function createSetup({
  tools,
  resolve,
  onPath,
  binDir,
  autoDownload = false,
  fetchImpl = fetch,
  log = () => {}
}) {
  const READY = { status: 'ready', current: null, step: 0, steps: 0, phase: null, received: 0, total: null, percent: null, error: null };
  let state = { ...READY };
  let running = null;

  const missing = () => Object.keys(KEYS).filter((name) => !(resolve(name).fromBin || onPath(name)));
  const refreshTools = () => {
    for (const [name, key] of Object.entries(KEYS)) Object.assign(tools[key], resolve(name));
  };
  const progress = (received, total) => {
    state = { ...state, received, total, percent: total ? Math.min(100, Math.round((received / total) * 100)) : null };
  };

  async function run(names) {
    const workDir = path.join(binDir, '.work');
    let error = null;
    try {
      await fsp.mkdir(workDir, { recursive: true });
      for (const [i, name] of names.entries()) {
        state = { ...state, current: name, step: i + 1, phase: 'download', received: 0, total: null, percent: null };
        const common = { outDir: binDir, fetchImpl, log, onProgress: ({ received, total }) => progress(received, total) };
        if (name === 'yt-dlp') await fetchYtdlp(common);
        else await fetchFfmpeg({ ...common, cacheDir: workDir, onPhase: (phase) => (state = { ...state, phase }) });
      }
      refreshTools();
    } catch (e) {
      const code = e.cause?.code ? ` (${e.cause.code})` : '';
      error = `Téléchargement de ${state.current ?? 'yt-dlp et ffmpeg'} impossible : ${e.message}${code}`;
    }
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    // Fin synchrone : un « Réessayer » ne peut pas arriver entre l'erreur et la fin de `running`.
    running = null;
    state = error ? { ...state, status: 'error', phase: null, error } : { ...READY };
    log(error ?? 'yt-dlp et ffmpeg prêts');
  }

  /** Lance la vérification (et le téléchargement si nécessaire). Résolu quand le setup est fini (prêt ou en erreur). */
  function start() {
    if (running) return running;
    const names = missing();
    if (!names.length || !autoDownload) {
      state = { ...READY };
      return Promise.resolve();
    }
    state = { ...READY, status: 'downloading', steps: names.length, current: names[0], step: 1, phase: 'download' };
    log(`premier lancement : téléchargement de ${names.join(' et ')}…`);
    running = run(names);
    return running;
  }

  return {
    start,
    getState: () => ({ ...state }),
    isReady: () => state.status === 'ready',
    /** Relance après une erreur. Renvoie true si un nouveau téléchargement a démarré. */
    retry() {
      if (state.status !== 'error') return false;
      start();
      return true;
    }
  };
}
