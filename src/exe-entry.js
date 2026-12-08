// Point d'entrée de l'exécutable (compilé par scripts/build-exe.js).
// 'virtual:public' est généré à la compilation : contenu de public/ en base64.
import publicRecord from 'virtual:public';
import { embeddedFilesFromRecord } from './lib/embedded.js';
import { main } from './main.js';

// Pas de top-level await : le bundle est en CommonJS (exigé par Node SEA).
main({ packaged: true, embeddedPublic: embeddedFilesFromRecord(publicRecord) }).catch((err) => {
  console.error(`Démarrage impossible : ${err.message}`);
  setTimeout(() => process.exit(1), process.platform === 'win32' ? 8000 : 0);
});
