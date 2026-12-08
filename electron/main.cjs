// Processus principal Electron : démarre le serveur Fastify existant (src/main.js) dans ce processus,
// puis affiche l'interface dans une fenêtre. Chargé en CommonJS (le projet est en ESM : import dynamique).
const { app: electronApp, BrowserWindow, Menu, dialog, shell } = require('electron');

if (!electronApp.requestSingleInstanceLock()) {
  electronApp.quit();
} else {
  let server = null;
  let win = null;
  let quitting = false;

  electronApp.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  electronApp.whenReady().then(async () => {
    const { main } = await import('../src/main.js');
    const { windowOptions, appUrl, isInternalUrl, isSafeExternalUrl } = await import('../src/lib/electronWindow.js');

    try {
      // Mode « exe » : setup des binaires (setup.js) actif sous Windows ; pas d'ouverture du navigateur.
      server = await main({ openUi: false, exitOnListenError: false, logLevel: 'warn' });
    } catch (err) {
      dialog.showErrorBox('yt-downloader', err.userMessage || `Démarrage impossible : ${err.message}`);
      electronApp.exit(1);
      return;
    }

    const url = appUrl(server.config.port);
    Menu.setApplicationMenu(null);
    win = new BrowserWindow(windowOptions());

    const openExternal = (target) => {
      if (isSafeExternalUrl(target)) shell.openExternal(target).catch(() => {});
    };
    // window.open / target=_blank : jamais de nouvelle fenêtre Electron, ouverture dans le navigateur système.
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      if (!isInternalUrl(target, url)) openExternal(target);
      return { action: 'deny' };
    });
    // Navigation de la fenêtre elle-même vers un autre site : bloquée et ouverte dans le navigateur système.
    win.webContents.on('will-navigate', (event, target) => {
      if (!isInternalUrl(target, url)) {
        event.preventDefault();
        openExternal(target);
      }
    });

    // Fermer la fenêtre : arrêt propre du serveur (yt-dlp/ffmpeg en cours tués), puis sortie.
    win.on('closed', () => {
      win = null;
      quitting = true;
      server.shutdown('fenêtre fermée');
    });

    await win.loadURL(url);
  });

  electronApp.on('window-all-closed', () => {
    if (!quitting) electronApp.quit();
  });
}
