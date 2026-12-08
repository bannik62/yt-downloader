import { spawn } from 'node:child_process';

/**
 * Gestion des processus enfants (yt-dlp, ffmpeg...) : lancement suivi + arrêt de tout l'arbre.
 *  - Linux/macOS : processus lancé `detached` (nouveau groupe) puis `kill(-pid, SIGKILL)`.
 *  - Windows     : pas de `detached`, arrêt par `taskkill /PID <pid> /T /F`.
 * `platform`, `spawnImpl` et `killImpl` sont injectables pour les tests.
 */
export function createProcessManager({
  platform = process.platform,
  spawnImpl = spawn,
  killImpl = (pid, signal) => process.kill(pid, signal)
} = {}) {
  const isWin = platform === 'win32';
  const live = new Set();

  function fallbackKill(child) {
    try {
      child.kill('SIGKILL');
    } catch {
      /* déjà terminé */
    }
  }

  /** Arrête le processus et tous ses descendants. */
  function killTree(child) {
    const pid = child?.pid;
    if (!pid || child.exitCode != null || child.signalCode != null) return;
    if (isWin) {
      try {
        const killer = spawnImpl('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true
        });
        killer.on?.('error', () => fallbackKill(child));
      } catch {
        fallbackKill(child);
      }
      return;
    }
    try {
      killImpl(-pid, 'SIGKILL');
    } catch {
      fallbackKill(child);
    }
  }

  /** spawn() suivi : l'enfant est retiré de la liste à sa fin. */
  function spawnTracked(command, args, options = {}) {
    const child = spawnImpl(command, args, { ...options, windowsHide: true, detached: !isWin });
    live.add(child);
    const forget = () => live.delete(child);
    child.once?.('close', forget);
    child.once?.('error', forget);
    return child;
  }

  /** Tue tous les processus encore suivis. @returns {number} nombre de processus visés */
  function killAll() {
    const children = [...live];
    live.clear();
    children.forEach(killTree);
    return children.length;
  }

  return { spawn: spawnTracked, killTree, killAll, get size() { return live.size; } };
}

/** Gestionnaire partagé par toute l'appli. */
export const processes = createProcessManager();

/**
 * Lance une commande et capture sa sortie. Ne rejette jamais.
 * Tuée (arbre complet) au timeout ou si `signal` est annulé.
 * @returns {Promise<{ code: number|null, stdout: string, stderr: string, timedOut: boolean, aborted: boolean, spawnError: string|null }>}
 */
export function runCapture(
  command,
  args,
  { signal, timeoutMs = 30_000, maxBytes = 10 * 1024 * 1024, procs = processes } = {}
) {
  return new Promise((resolve) => {
    const child = procs.spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let spawnError = null;
    const kill = () => procs.killTree(child);
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const onAbort = () => kill();
    if (signal?.aborted) kill();
    else signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.setEncoding('utf8').on('data', (c) => {
      stdout += c;
      if (stdout.length > maxBytes) kill();
    });
    child.stderr?.setEncoding('utf8').on('data', (c) => {
      if (stderr.length < 64 * 1024) stderr += c;
    });
    child.on('error', (e) => {
      spawnError = e.code || 'ERROR';
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code: null, stdout, stderr, timedOut, aborted: Boolean(signal?.aborted), spawnError });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (spawnError) return; // déjà résolu par 'error'
      resolve({ code, stdout, stderr, timedOut, aborted: Boolean(signal?.aborted), spawnError: null });
    });
  });
}
