# yt-downloader

Downloader YouTube vers MP3 indépendant, sous forme de **PWA** installable sur PC et sur téléphone.

## Principe
- Installateurs **Windows / Mac / Linux** qui créent à l'installation un **serveur local** (Fastify + yt-dlp + ffmpeg intégrés). Il ne faut ni WSL ni Docker.
- Le serveur sert la PWA sur `localhost` (le téléphone y accède sur le même Wi-Fi).
- Les téléchargements partent de **l'IP de la maison** (pas de VPS ni de proxy).
- **Module de recherche** YouTube intégré.
- **cookies.txt optionnel** d'un **compte YouTube secondaire** (jamais le compte principal).
- Playlists limitées avec `--playlist-end`.
- Désinstallation par la méthode normale de chaque système.
- **Image Docker** en option.

## Architecture
```
PWA (Svelte) -> serveur local Fastify -> recherche (yt-dlp) / téléchargement (yt-dlp + ffmpeg, cookies optionnels) -> YouTube via IP maison -> dossier Musique
```

## Développement
- Développement dans WSL. Les utilisateurs finaux n'en ont pas besoin.
- Statut : en conception, pas encore de code.

## Sécurité
- Ne jamais committer `cookies*.txt` ni `.env` (exclus par le `.gitignore`).

---

# yt-downloader

Downloader YouTube → MP3 local et indépendant (yt-dlp + ffmpeg), serveur Node.js (Fastify).
Pas de VPS, pas de proxy : tout tourne sur ta machine.

## Dev

Prérequis : **Node.js ≥ 20**, **yt-dlp** et **ffmpeg** (avec ffprobe).

Les binaires sont cherchés d'abord dans `bin/` à la racine du projet (en dev ; pour l'exécutable : à côté du `.exe`),
sinon dans le `PATH`.

```bash
# Debian/Ubuntu/WSL
sudo apt install ffmpeg
# yt-dlp : binaire récent dans bin/ (recommandé, le paquet apt est souvent trop vieux)
curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o bin/yt-dlp
chmod +x bin/yt-dlp

npm install
npm test          # tests node:test, sans réseau
npm run dev       # node --watch, http://127.0.0.1:3939
npm start         # sans watch
```

### Configuration (variables d'environnement)

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3939` | Port HTTP |
| `YTD_LAN` | désactivé | `1` : écoute sur `0.0.0.0` (téléphone sur le même Wi-Fi). **Aucune authentification** : à n'utiliser que sur un réseau de confiance |
| `YTD_DOWNLOAD_DIR` | `~/Music/yt-downloader` (`%USERPROFILE%\Music\yt-downloader` sous Windows) | Dossier des MP3 |
| `YTD_DATA_DIR` | `~/.local/share/yt-downloader` (`%LOCALAPPDATA%\yt-downloader` sous Windows) | Données de l'appli (cookies) |
| `YTD_CONCURRENCY` | `1` | Téléchargements simultanés (1..4) |
| `YTD_PLAYLIST_END` | `10` | Titres max par playlist (1..50) |
| `YTD_NO_BROWSER` | désactivé | `1` : l'exécutable n'ouvre pas le navigateur au lancement |
| `LOG_LEVEL` | `info` | Niveau de log |

Exemple : `YTD_LAN=1 PORT=4000 npm run dev`

### API

| Route | Rôle |
|---|---|
| `GET /api/search?q=…&n=10` | Recherche YouTube (n : 1..50, défaut 10). Renvoie `id, title, duration, channel, thumbnail, url, downloaded` (`downloaded` : un MP3 `[id].mp3` existe dans le dossier de téléchargement) |
| `POST /api/downloads` `{ "url": "…", "playlistEnd": 10, "quality": "best", "force": false }` | Ajoute un MP3 / une playlist à la file (202). Anti-doublon pour une vidéo seule : 409 `{ "error": "déjà téléchargé" }` si un MP3 `[id].mp3` existe, 409 `{ "error": "déjà en cours" }` si un job pour cet ID est en attente ou en cours. `force: true` (booléen) passe outre « déjà téléchargé » et ajoute `--force-overwrites` ; « déjà en cours » reste refusé. Pas de contrôle pour les playlists. `playlistEnd` optionnel (1..50, défaut 10). `quality` optionnel : `"best"` (VBR, `--audio-quality 0`, défaut), `"192"` (`192K`) ou `"128"` (`128K`) — autre valeur → 400 |
| `GET /api/downloads` | File et progression (polling). Par titre : `status`, `percent`, `error` lisible |
| `GET /api/downloads/:id` | Un téléchargement |
| `GET /api/preview/:videoId` | Pré-écoute d'une vidéo (`videoId` : 11 caractères `[A-Za-z0-9_-]`, sinon 400). yt-dlp `-f bestaudio[ext=m4a]/bestaudio -g` donne l'URL directe (cookies utilisés s'ils sont configurés), gardée en cache mémoire 5 min (moins si l'URL expire avant). Le serveur relaie le flux en proxy en transmettant `Range` : 200 / 206 (+ `Content-Range`), 416 si la plage est invalide. Si l'amont répond 403, le cache est invalidé et la résolution est refaite une fois. Rien n'est écrit sur le disque. 3 résolutions yt-dlp simultanées max (au-delà 429, sans repli), timeout 30 s. **Repli** si le proxy est impossible (résolution `-g` en échec, amont injoignable ou refus persistant) : yt-dlp `-o -` envoie le flux sur stdout, relayé au client (200, sans Range donc sans seek). 502 si le repli échoue aussi |
| `DELETE /api/downloads/finished` | Retire de la file les téléchargements terminés ou en erreur (`{ "removed": n }`). Ne touche pas aux jobs en attente/en cours ni aux MP3 sur le disque |
| `GET /api/setup/status` | Préparation de yt-dlp/ffmpeg (exécutable Windows, premier lancement) : `{ status: "ready" \| "downloading" \| "error", current, step, steps, phase, received, total, percent, error }`. Hors exécutable, toujours `ready` |
| `POST /api/setup/retry` | Relance le téléchargement après une erreur (202 + état ; 200 si rien à relancer) |
| `GET /api/account/cookies` | `{ present, updatedAt }` |
| `POST /api/account/cookies` | Envoie un `cookies.txt` (Netscape) : multipart (champ fichier) ou corps `text/plain` — 512 Ko max |
| `DELETE /api/account/cookies` | Supprime le cookies.txt |

```bash
curl 'localhost:3939/api/search?q=daft+punk&n=3'
curl -XPOST localhost:3939/api/downloads -H 'content-type: application/json' \
  -d '{"url":"https://www.youtube.com/watch?v=jNQXAC9IVRw"}'
curl localhost:3939/api/downloads
curl -F file=@cookies.txt localhost:3939/api/account/cookies
```

### Page (provisoire)

- Deux colonnes : recherche à gauche, téléchargements à droite (empilées sous 800 px).
- Bouton **▶** à côté de chaque résultat de recherche : pré-écoute via `/api/preview/<id>` dans un seul lecteur `<audio>` partagé. Re-cliquer met en pause, cliquer sur un autre résultat change de piste.
- Anti-doublon : badge **Déjà téléchargé** sur les résultats dont le MP3 existe, et le bouton devient **Retélécharger** (envoie `force: true`). Le badge se met à jour quand un téléchargement se termine (polling). Un refus 409 affiche « déjà téléchargé » ou « déjà en cours ».
- Bouton **⚙ Paramètres** dans l'en-tête : ouvre une fenêtre modale (`<dialog>`), fermée par Échap, un clic à côté ou « Fermer ». Réglages gardés dans le `localStorage` :
  - *Nombre de résultats de recherche* : 10 (défaut), 20, 25 ou 50 → envoyé en `n=` à `/api/search` ;
  - *Qualité MP3* : Meilleure (VBR, défaut), 192 kbit/s, 128 kbit/s → envoyée en `quality` à `POST /api/downloads`.

### Cookies YouTube (optionnel)

Si YouTube répond « Sign in to confirm you're not a bot », exporte un `cookies.txt` (format Netscape)
d'un compte YouTube **secondaire** avec une extension de navigateur, puis envoie-le via `POST /api/account/cookies`.
Il est stocké dans le dossier de données (permissions 600), jamais loggé, et yt-dlp travaille sur une copie temporaire.

### Structure

```
src/index.js        démarrage (src/main.js : assemblage ; src/exe-entry.js : point d'entrée de l'exécutable)
src/app.js          routes Fastify
src/lib/            config, binaires, setup/binfetch (téléchargement vérifié de yt-dlp/ffmpeg), args yt-dlp, recherche, file, cookies, masquage des secrets
public/             page provisoire (la PWA viendra plus tard)
scripts/            fetch-binaries.js (yt-dlp.exe + ffmpeg.exe vérifiés), build-exe.js (exécutable Windows)
test/               tests node:test
bin/                yt-dlp / ffmpeg embarqués (ignorés par git)
```

## Obtenir l'exécutable

Un seul `.exe` Windows (x64), page web embarquée, qui ouvre ton navigateur au lancement
(`YTD_NO_BROWSER=1` pour l'éviter). Les MP3 vont dans `%USERPROFILE%\Music\yt-downloader`.

**Option A — le construire soi-même** (Windows PowerShell/cmd ou Linux, Node ≥ 20, aucun autre outil) :

```bash
git clone <ce dépôt> && cd yt-downloader
npm install
npm run build:exe        # télécharge yt-dlp.exe + ffmpeg.exe (SHA-256 vérifiés) puis construit l'exécutable
dist/win/yt-downloader.exe
```

`dist/win/` contient `yt-downloader.exe`, `yt-dlp.exe` et `ffmpeg.exe` : garde les trois dans le même dossier.
Ctrl+C ou la fermeture de la fenêtre arrête aussi les téléchargements en cours.
L'exécutable n'est pas signé : Windows SmartScreen / l'antivirus peut le signaler (« Informations complémentaires » → « Exécuter quand même »).

**Option A bis — exécutable seul pour la diffusion (Electron, v0.1.1)** :

```bash
npm run app              # fenêtre Electron en développement (Linux/Windows), sans construire d'exe
npm run build:release    # produit uniquement dist/release/yt-downloader.exe (Electron portable x64, ~107 Mo), sans yt-dlp.exe ni ffmpeg.exe
```

`build:release` utilise electron-builder (cible `portable`, x64) : depuis Linux, il télécharge Electron Windows, NSIS et 7-Zip au premier build
(accès Internet). L'interface s'ouvre dans sa propre fenêtre ; fermer la fenêtre arrête le serveur. Détails : `docs/RELEASE-NOTES-v0.1.1.md`.

Au premier lancement, l'exécutable télécharge lui-même yt-dlp.exe et ffmpeg.exe (~130 Mo, mêmes sources et même
vérification SHA-256 que `fetch-binaries`) dans `%LOCALAPPDATA%\yt-downloader\bin`, sauf s'ils sont déjà à côté de lui ou dans le PATH
(ordre de recherche : à côté de l'exe, `%LOCALAPPDATA%\yt-downloader\bin`, PATH). Pendant ce temps la page est disponible mais recherche,
téléchargement et pré-écoute sont désactivés (503 côté API). Voir `docs/RELEASE-NOTES-v0.1.0.md`.
Mise à jour de yt-dlp : rien d'automatique ; `updateYtDlp()` (`src/lib/binfetch.js`) le retélécharge à la demande.

**Option B — installeur Inno Setup** : à venir.
