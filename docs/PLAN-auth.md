# Plan : connexion du compte YouTube secondaire

Objectif : aucun fichier cookies.txt à manipuler ; l'utilisateur se connecte une seule fois.

## Flux
1. Dans la PWA, page « Mon compte YouTube » : l'utilisateur choisit son navigateur (Firefox conseillé ; Chrome/Edge possibles mais leurs cookies chiffrés sous Windows sont souvent illisibles par yt-dlp) et le profil (profil habituel ou profil dédié au compte secondaire).
2. Le serveur lance lui-même une fenêtre de ce navigateur sur la page de connexion YouTube (ex. `firefox -P <profil> -no-remote https://accounts.google.com/ServiceLogin?service=youtube`).
3. L'utilisateur se connecte avec son compte secondaire.
4. Le serveur vérifie toutes les 2-3 s, via `yt-dlp --cookies-from-browser <navigateur>:<profil>`, que les cookies de session YouTube sont présents (compte connecté).
5. Dès que c'est bon, le serveur ferme la fenêtre qu'il a lancée (uniquement ce processus, jamais les autres fenêtres de l'utilisateur) et la PWA affiche « Compte connecté ».
6. Ensuite, chaque téléchargement passe `--cookies-from-browser <navigateur>:<profil>` à yt-dlp : les cookies sont relus à chaque fois, donc plus de cookies périmés.

## Secours
- Dépôt manuel d'un cookies.txt (route existante /api/account/cookies).

## Notes
- Si le profil habituel est choisi, c'est le compte qui y est connecté qui sert (souvent le compte principal) : la PWA doit l'afficher clairement.
- Pas d'OAuth Google : il donne un jeton d'API, pas les cookies dont yt-dlp a besoin.
- Fermeture auto : possible seulement si le navigateur a été lancé par l'appli (instance séparée).

---

# Demande : mise en page de la page provisoire

Demande de mise en page uniquement (pas encore le design final, qui viendra avec la PWA Svelte et grok-uiux) :
- Passer de la disposition verticale (recherche au-dessus, téléchargements en dessous) à **deux colonnes** :
  - **colonne gauche** : recherche YouTube (champ + résultats + bouton MP3) ;
  - **colonne droite** : liste des téléchargements en cours avec leur barre de progression.
- Sur petit écran (téléphone), les colonnes peuvent repasser l'une sous l'autre.
