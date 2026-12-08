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

test('Electron : options de fenêtre (1100x800, sans menu) et URL locale', async () => {
  const { windowOptions, appUrl, isInternalUrl, isSafeExternalUrl } = await import('../src/lib/electronWindow.js');
  const o = windowOptions();
  assert.equal(o.width, 1100);
  assert.equal(o.height, 800);
  assert.equal(o.autoHideMenuBar, true);
  assert.equal(o.webPreferences.nodeIntegration, false);
  assert.equal(appUrl(3939), 'http://127.0.0.1:3939');
  assert.equal(appUrl(4000), 'http://127.0.0.1:4000');

  const local = appUrl(3939);
  assert.equal(isInternalUrl('http://127.0.0.1:3939/api/preview/x', local), true);
  assert.equal(isInternalUrl('https://www.youtube.com/watch?v=x', local), false);
  assert.equal(isInternalUrl('pas une url', local), false);
  assert.equal(isSafeExternalUrl('https://www.youtube.com/'), true);
  assert.equal(isSafeExternalUrl('file:///C:/Windows'), false);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
});
