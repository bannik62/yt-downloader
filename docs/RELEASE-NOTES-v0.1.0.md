# yt-downloader v0.1.0 — notes de version

Petit programme Windows qui cherche des vidéos YouTube et les enregistre en MP3 sur ton ordinateur.
Tout reste sur ton PC : rien n'est envoyé ailleurs.

## Lancer

1. Double-clique sur `yt-downloader.exe` (un seul fichier, rien à installer).
2. Une fenêtre noire s'ouvre : c'est le programme, laisse-la ouverte.
3. Ton navigateur s'ouvre tout seul sur la page (`http://127.0.0.1:3939`).
4. Pour quitter : ferme la fenêtre noire (ou Ctrl+C dedans). Les téléchargements en cours s'arrêtent.

## Premier lancement

- Le programme télécharge **yt-dlp** et **ffmpeg** (environ **130 Mo**, **une seule fois**). Il en a besoin pour chercher et convertir en MP3.
- La page s'ouvre quand même et affiche « Préparation : téléchargement de yt-dlp et ffmpeg… » avec la progression. La recherche et le téléchargement sont désactivés pendant ce temps.
- Si le téléchargement échoue (pas d'Internet, par exemple), la page affiche un message et un bouton **Réessayer**.
- Chaque fichier est vérifié (empreinte SHA-256) avant d'être gardé. Une empreinte fausse = fichier refusé.
- Aux lancements suivants, rien n'est retéléchargé.
- Si `yt-dlp.exe` ou `ffmpeg.exe` sont déjà à côté du programme (ou dans le PATH), ils sont utilisés tels quels et rien n'est téléchargé.

## Où sont mes fichiers ?

- Les **MP3** : `Musique\yt-downloader` (dans ton dossier utilisateur).
- Les **données du programme** (yt-dlp, ffmpeg, cookies éventuels) : `%LOCALAPPDATA%\yt-downloader` (les deux outils sont dans le sous-dossier `bin`).

## Windows SmartScreen

Le programme n'est pas signé : Windows peut afficher « Windows a protégé votre ordinateur ».
Clique sur **Informations complémentaires**, puis sur **Exécuter quand même**.
Un antivirus peut aussi le signaler : c'est le même problème (programme non signé).

## Ce que tu peux faire

- **Recherche** YouTube (10, 20, 25 ou 50 résultats, réglable dans ⚙ Paramètres) ou colle directement une adresse de vidéo / de playlist.
- **MP3** avec choix de la qualité dans ⚙ Paramètres : *Meilleure*, *192 kbit/s* ou *128 kbit/s*.
- **Pré-écoute** : le bouton ▶ à côté de chaque résultat joue l'extrait sans rien enregistrer.
- **Déjà téléchargé** : un badge s'affiche sur les vidéos dont le MP3 existe déjà, et le bouton devient **Retélécharger** si tu veux quand même le refaire.
- **Nettoyer les terminés** : retire de la liste les téléchargements finis ou en erreur (les MP3 restent sur le disque).

## Limites connues

À lire honnêtement : cette version a été construite et testée sur Linux (tests automatiques, et lancement sous Wine). **Elle n'a pas été testée sur un vrai Windows.**

- **Pas testé sur un vrai Windows** : le lancement par double-clic, l'ouverture automatique du navigateur, le téléchargement de yt-dlp/ffmpeg dans `%LOCALAPPDATA%`, la recherche, la conversion MP3 et la pré-écoute de bout en bout. Sous Wine, le programme démarre, la page s'affiche et yt-dlp/ffmpeg se téléchargent avec les bonnes empreintes ; en revanche `yt-dlp.exe` ne démarre pas sous Wine (limite de Wine, pas forcément de Windows), donc une vraie recherche ou un vrai MP3 n'ont pas pu être essayés.
- Programme **non signé** : SmartScreen / antivirus peuvent l'avertir (voir plus haut).
- **Premier lancement : internet obligatoire** (~130 Mo). Il faut pouvoir joindre GitHub (yt-dlp) et gyan.dev ou GitHub (ffmpeg).
- **Pas de mise à jour automatique** de yt-dlp. YouTube change souvent : si les téléchargements se mettent à échouer, supprime `yt-dlp.exe` dans `%LOCALAPPDATA%\yt-downloader\bin` (ferme le programme avant) : il sera retéléchargé au prochain lancement.
- Windows 64 bits uniquement. Poids du programme : environ 92 Mo.
- Une erreur côté yt-dlp pendant une recherche peut s'afficher simplement « Erreur interne ».
