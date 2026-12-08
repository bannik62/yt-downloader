# yt-downloader v0.1.1 — notes de version

## Ce qui change

- **L'appli s'ouvre dans sa propre fenêtre** (Electron). Il suffit de double-cliquer sur `yt-downloader.exe` : plus besoin de navigateur, et il n'y a plus de fenêtre noire de console.
- **Fermer la fenêtre** arrête l'appli et les téléchargements en cours.
- Si yt-downloader est **déjà ouvert**, un second double-clic ne lance pas une deuxième copie.
- Si le port est déjà pris par un autre programme, une **boîte de dialogue** l'explique, puis l'appli se ferme.

## Ce qui ne change pas

- **Premier lancement** : yt-dlp et ffmpeg sont toujours téléchargés (environ 130 Mo, une seule fois, empreinte SHA-256 vérifiée), dans `%LOCALAPPDATA%\yt-downloader\bin`. La page affiche la progression et un bouton **Réessayer** en cas d'échec.
- Les **MP3** vont dans `Musique\yt-downloader`. Les **données** (yt-dlp, ffmpeg, cookies éventuels) vont dans `%LOCALAPPDATA%\yt-downloader`.
- Fonctions identiques à la v0.1.0 : recherche, MP3 (qualité Meilleure / 192 / 128), pré-écoute, badge « Déjà téléchargé » avec « Retélécharger », « Nettoyer les terminés ».

## SmartScreen

L'exe n'est pas signé. Windows peut afficher « Windows a protégé votre ordinateur » : clique sur **Informations complémentaires**, puis **Exécuter quand même**.

## Taille

`yt-downloader.exe` : environ **107 Mo** (111 774 509 octets). C'est plus gros que la v0.1.0 (environ 92 Mo) parce qu'Electron embarque son propre moteur d'affichage.

## Limites connues

- **Pas testé sur un vrai Windows.** Le build a été fait sous Linux. Sous Wine, le fichier portable (auto-extractible 32 bits) ne démarre pas, et la version extraite démarre son serveur puis le processus principal d'Electron s'arrête : `/api/health` ne répond pas. La même appli lancée avec Electron sous Linux répond bien (`/api/health`, page). Il faut donc essayer l'exe sur un vrai Windows.
- Premier lancement : internet obligatoire (environ 130 Mo).
- Pas de mise à jour automatique de yt-dlp.
- Windows 64 bits uniquement.
