import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createProcessManager } from '../src/lib/proc.js';

function fakeSpawn() {
  const calls = [];
  const impl = (command, args, options) => {
    const child = new EventEmitter();
    child.pid = 1000 + calls.length;
    child.exitCode = null;
    child.signalCode = null;
    child.kill = (sig) => (child.killedWith = sig);
    calls.push({ command, args, options, child });
    return child;
  };
  return { impl, calls };
}

test('Windows : pas de detached, arrêt par taskkill /PID <pid> /T /F', () => {
  const { impl, calls } = fakeSpawn();
  const kills = [];
  const pm = createProcessManager({ platform: 'win32', spawnImpl: impl, killImpl: (...a) => kills.push(a) });

  const child = pm.spawn('C:\\app\\yt-dlp.exe', ['-g', 'x']);
  assert.equal(calls[0].options.detached, false);
  assert.equal(calls[0].options.windowsHide, true);

  pm.killTree(child);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].command, 'taskkill');
  assert.deepEqual(calls[1].args, ['/PID', String(child.pid), '/T', '/F']);
  assert.deepEqual(kills, [], 'pas de kill de groupe POSIX sous Windows');
});

test('Windows : si taskkill ne démarre pas, repli sur child.kill', () => {
  const { impl, calls } = fakeSpawn();
  const pm = createProcessManager({ platform: 'win32', spawnImpl: impl });
  const child = pm.spawn('yt-dlp.exe', []);
  pm.killTree(child);
  calls[1].child.emit('error', Object.assign(new Error('nope'), { code: 'ENOENT' }));
  assert.equal(child.killedWith, 'SIGKILL');
});

test('Linux : detached + kill du groupe (-pid, SIGKILL)', () => {
  const { impl, calls } = fakeSpawn();
  const kills = [];
  const pm = createProcessManager({ platform: 'linux', spawnImpl: impl, killImpl: (...a) => kills.push(a) });
  const child = pm.spawn('/bin/yt-dlp', []);
  assert.equal(calls[0].options.detached, true);
  pm.killTree(child);
  assert.deepEqual(kills, [[-child.pid, 'SIGKILL']]);
  assert.equal(calls.length, 1, 'pas de taskkill sous Linux');
});

test('killAll : tue les processus en cours, pas ceux déjà terminés', () => {
  const { impl, calls } = fakeSpawn();
  const kills = [];
  const pm = createProcessManager({ platform: 'linux', spawnImpl: impl, killImpl: (pid) => kills.push(pid) });
  const a = pm.spawn('a', []);
  const b = pm.spawn('b', []);
  const c = pm.spawn('c', []);
  assert.equal(pm.size, 3);
  b.emit('close', 0); // b terminé : oublié
  assert.equal(pm.size, 2);
  c.exitCode = 0; // c terminé sans événement : ignoré au kill
  assert.equal(pm.killAll(), 2);
  assert.deepEqual(kills.sort(), [-a.pid]);
  assert.equal(pm.size, 0);
  assert.equal(calls.length, 3);
});

test('killTree sans pid (échec de lancement) : sans effet', () => {
  const pm = createProcessManager({ platform: 'win32', spawnImpl: fakeSpawn().impl });
  assert.doesNotThrow(() => pm.killTree({ pid: undefined }));
  assert.doesNotThrow(() => pm.killTree(null));
});

test('processus réel : killTree arrête l’enfant et son petit-enfant (Linux/macOS)', { skip: process.platform === 'win32' }, async () => {
  const pm = createProcessManager();
  // le parent lance un petit-enfant puis attend
  const script = `
    const { spawn } = require('node:child_process');
    const g = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)'], { stdio: 'ignore' });
    console.log(g.pid);
    setTimeout(()=>{}, 60000);`;
  const child = pm.spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });
  const grandPid = await new Promise((resolve) => child.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  const closed = new Promise((r) => child.once('close', r));
  assert.doesNotThrow(() => process.kill(grandPid, 0), 'petit-enfant vivant');
  pm.killAll();
  await closed;
  await new Promise((r) => setTimeout(r, 100));
  assert.throws(() => process.kill(grandPid, 0), /ESRCH/, 'petit-enfant arrêté');
});

test('Windows simulé : annulation (client déconnecté) et timeout → taskkill /T /F via runCapture', async () => {
  const { PassThrough } = await import('node:stream');
  const { runCapture } = await import('../src/lib/proc.js');
  const calls = [];
  const impl = (command, args, options) => {
    const child = new EventEmitter();
    child.pid = 4242 + calls.length;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    child.signalCode = null;
    child.kill = () => {};
    calls.push({ command, args, options, child });
    // quand taskkill est lancé, le processus visé se termine
    if (command === 'taskkill') setImmediate(() => calls[0].child.emit('close', 1));
    return child;
  };
  const pm = createProcessManager({ platform: 'win32', spawnImpl: impl });

  const ctrl = new AbortController();
  const p = runCapture('yt-dlp.exe', ['-g'], { signal: ctrl.signal, procs: pm, timeoutMs: 5000 });
  ctrl.abort();
  const r = await p;
  assert.equal(r.aborted, true);
  assert.equal(calls[1].command, 'taskkill');
  assert.deepEqual(calls[1].args, ['/PID', '4242', '/T', '/F']);

  calls.length = 0;
  const t = await runCapture('yt-dlp.exe', ['-g'], { procs: pm, timeoutMs: 20 });
  assert.equal(t.timedOut, true);
  assert.deepEqual(calls[1].args, ['/PID', '4242', '/T', '/F']);
});
