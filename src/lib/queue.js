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

  constructor({ runner, concurrency = 1, maxJobs = 50, log = () => {} }) {
    this.#runner = runner;
    this.#concurrency = concurrency;
    this.#maxJobs = maxJobs;
    this.#log = log;
  }

  add({ url, playlistEnd, quality }) {
    const job = newJob(randomUUID(), url, playlistEnd, quality);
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

  /** Job interne (avec les chemins de fichiers) — usage serveur uniquement, jamais renvoyé tel quel. */
  getInternal(id) {
    return this.#jobs.find((j) => j.id === id) ?? null;
  }

  /** Garde les `maxJobs` derniers jobs (jamais un job en cours ou en attente). */
  #trim() {
    while (this.#jobs.length > this.#maxJobs) {
      const i = this.#jobs.findIndex((j) => j.status !== 'queued' && j.status !== 'running');
      if (i === -1) break;
      this.#jobs.splice(i, 1);
    }
  }

  #pump() {
    while (this.#running < this.#concurrency) {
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
