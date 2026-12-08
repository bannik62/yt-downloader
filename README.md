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
