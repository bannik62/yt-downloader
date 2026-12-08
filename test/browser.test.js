import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserCommand, openBrowser, shouldOpenBrowser } from '../src/lib/browser.js';

const URL_ = 'http://127.0.0.1:3939';

test('commande d’ouverture du navigateur selon la plateforme', () => {
  const w = browserCommand(URL_, 'win32');
  assert.equal(w.command, 'cmd');
  assert.deepEqual(w.args, ['/c', 'start', '""', URL_]);
  assert.deepEqual(browserCommand(URL_, 'linux'), { command: 'xdg-open', args: [URL_], options: {} });
  assert.deepEqual(browserCommand(URL_, 'darwin'), { command: 'open', args: [URL_], options: {} });
});

test('ouverture : seulement empaqueté, jamais avec YTD_NO_BROWSER=1 ni pendant les tests', () => {
  assert.equal(shouldOpenBrowser({ packaged: true, env: {} }), true);
  assert.equal(shouldOpenBrowser({ packaged: false, env: {} }), false);
  assert.equal(shouldOpenBrowser({ packaged: true, env: { YTD_NO_BROWSER: '1' } }), false);
  assert.equal(shouldOpenBrowser({ packaged: true, env: { NODE_TEST_CONTEXT: 'child-v8' } }), false);
  assert.equal(shouldOpenBrowser({ packaged: true, env: { YTD_NO_BROWSER: '0' } }), true);
});

test('openBrowser : spawn injecté, ne lève jamais', () => {
  const seen = [];
  const fake = (command, args, options) => {
    seen.push({ command, args, options });
    return { on() {}, unref() {} };
  };
  assert.equal(openBrowser(URL_, { platform: 'win32', spawnImpl: fake }), true);
  assert.equal(seen[0].command, 'cmd');
  assert.equal(seen[0].options.stdio, 'ignore');
  assert.equal(
    openBrowser(URL_, { platform: 'linux', spawnImpl: () => { throw new Error('x'); } }),
    false
  );
});
