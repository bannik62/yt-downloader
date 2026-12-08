import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { installShutdown } from '../src/lib/shutdown.js';

function setup(opts = {}) {
  const proc = new EventEmitter();
  const order = [];
  const exits = [];
  const app = { close: async () => { order.push('app.close'); await (opts.closing ?? Promise.resolve()); } };
  const procs = { killAll: () => { order.push('killAll'); return 2; } };
  const sd = installShutdown({
    app,
    procs,
    hooks: [() => order.push('hook')],
    proc,
    exit: (c) => exits.push(c),
    platform: opts.platform ?? 'linux',
    timeoutMs: opts.timeoutMs ?? 1000
  });
  return { proc, order, exits, sd };
}

test('SIGINT : hooks, kill des processus, fermeture de Fastify, exit(0), une seule fois', async () => {
  const { proc, order, exits, sd } = setup();
  proc.emit('SIGINT');
  proc.emit('SIGTERM'); // second signal ignoré
  await sd.shutdown();
  assert.deepEqual(order, ['hook', 'killAll', 'app.close']);
  assert.deepEqual(exits, [0]);
});

test('Windows : SIGBREAK et SIGHUP (fermeture de la console) sont écoutés ; pas SIGBREAK sous Linux', () => {
  const win = setup({ platform: 'win32' });
  assert.ok(win.sd.signals.includes('SIGBREAK'));
  assert.ok(win.sd.signals.includes('SIGHUP'));
  assert.ok(win.sd.signals.includes('SIGINT'));
  assert.ok(win.proc.listenerCount('SIGBREAK') === 1);
  const lin = setup({ platform: 'linux' });
  assert.ok(!lin.sd.signals.includes('SIGBREAK'));
});

test('SIGBREAK déclenche l’arrêt propre', async () => {
  const { proc, order, exits, sd } = setup({ platform: 'win32' });
  proc.emit('SIGBREAK');
  await sd.shutdown();
  assert.deepEqual(order, ['hook', 'killAll', 'app.close']);
  assert.deepEqual(exits, [0]);
});

test('événement exit : dernier filet, kill des processus restants', () => {
  const { proc, order } = setup();
  proc.emit('exit');
  assert.deepEqual(order, ['killAll']);
});

test('si Fastify ne se ferme pas, sortie forcée après le délai', async () => {
  const never = new Promise(() => {});
  const { proc, exits } = setup({ closing: never, timeoutMs: 30 });
  proc.emit('SIGINT');
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(exits, [1]);
});

test('uninstall retire les écouteurs', () => {
  const { proc, sd } = setup();
  sd.uninstall();
  assert.equal(proc.listenerCount('SIGINT'), 0);
  assert.equal(proc.listenerCount('exit'), 0);
});
