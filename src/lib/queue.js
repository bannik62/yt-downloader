import { randomUUID } from 'node:crypto';
import { applyLine, finalizeJob, newJob, publicJob } from './progress.js';
import { redactText } from './redact.js';

/**
 * File d'attente en mémoire.
 * `runner(job, onLine)` lance yt-dlp et renvoie { code, error? } ;
 * il est injecté pour pouvoir tester sans réseau.
 */
export class DownloadQueue {
  #runner;
  #concurrency;
  #maxJobs;
  #jobs = [];
  #running = 0;
  #log;
  #closed = false;

  constructor({ runner, concurrency = 1, maxJobs = 50, log = () => {} }) {
    this.#runner = runner;
    this.#concurrency = concurrency;
    this.#maxJobs = maxJobs;
    this.#log = log;
  }

  add({ url, playlistEnd, quality, videoId = null, force = false }) {
    const job = newJob(randomUUID(), url, playlistEnd, quality, { videoId, force });
    this.#jobs.push(job);
    this.#trim();
    queueMicrotask(() => this.#pump());
    return publicJob(job);
  }

  list() {
    return this.#jobs.map(publicJob);
  }

  get(id) {
    const job = this.#jobs.find((j) => j.id === id);
    return job ? publicJob(job) : null;
  }

  /** true si un job en attente ou en cours concerne cette vidéo seule. */
  hasActiveVideo(videoId) {
    return this.#jobs.some(
      (j) => videoId && j.videoId === videoId && (j.status === 'queued' || j.status === 'running')
    );
  }

  /**
   * Retire de la file les jobs terminés (done, partial) ou en erreur.
   * Ne touche ni aux jobs en attente/en cours, ni aux fichiers sur le disque.
   * @returns {number} nombre de jobs retirés
   */
  clearFinished() {
    const before = this.#jobs.length;
    this.#jobs = this.#jobs.filter((j) => !['done', 'partial', 'error'].includes(j.status));
    return before - this.#jobs.length;
  }

  /** Garde les `maxJobs` derniers jobs (jamais un job en cours ou en attente). */
  #trim() {
    while (this.#jobs.length > this.#maxJobs) {
      const i = this.#jobs.findIndex((j) => j.status !== 'queued' && j.status !== 'running');
      if (i === -1) break;
      this.#jobs.splice(i, 1);
    }
  }

  /** Arrêt du serveur : plus aucun job ne démarre. */
  close() {
    this.#closed = true;
  }

  #pump() {
    while (!this.#closed && this.#running < this.#concurrency) {
      const job = this.#jobs.find((j) => j.status === 'queued');
      if (!job) return;
      this.#running++;
      this.#run(job).finally(() => {
        this.#running--;
        this.#trim();
        this.#pump();
      });
    }
  }

  async #run(job) {
    job.status = 'running';
    job.startedAt = new Date().toISOString();
    const onLine = (raw) => applyLine(job, redactText(raw));
    try {
      const { code, error } = await this.#runner(job, onLine);
      finalizeJob(job, code, error ? redactText(error) : undefined);
    } catch (e) {
      finalizeJob(job, -1, redactText(e?.message || 'Erreur interne'));
    }
    this.#log(job.id, job.status);
  }
}
