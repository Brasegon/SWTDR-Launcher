# SWTDR Launcher

Launcher Minecraft (Electron + React + TypeScript) qui installe **Minecraft 1.21.1 + NeoForge** et
synchronise automatiquement les **ressources du serveur** (mods, configs, resource packs…) avant
chaque partie.

- Connexion **Microsoft** (jetons chiffrés sur le disque) ; mode hors-ligne réservé au développement.
- Téléchargement automatique de **Java 21** (runtime officiel de Mojang) : rien à installer pour les joueurs.
- Installation de **Minecraft** et de **NeoForge** sans l'installeur graphique.
- **Synchronisation** depuis un `manifest.json` hébergé où tu veux : seuls les fichiers modifiés sont
  téléchargés, les mods retirés du serveur sont supprimés chez les joueurs.
- Statut du serveur en direct (joueurs connectés, latence), connexion directe au serveur au lancement.
- Réglages : mémoire, dossier d'installation, comportement après lancement, arguments Java,
  réparation de l'installation.
- **Mises à jour automatiques** du launcher : téléchargées en arrière-plan, installées au redémarrage.

## Démarrage rapide

Prérequis : Node.js 22 ou plus récent.

```powershell
npm install
npm run dev
```

Le premier lancement télécharge Electron (~100 Mo). Le premier clic sur **Jouer** télécharge environ
1 Go (Java, Minecraft, NeoForge) dans le dossier d'installation (`%APPDATA%\.swtdr` par défaut) ; les
lancements suivants ne vérifient que ce qui a changé.

## Configuration du launcher

Tout se règle dans [`launcher.config.json`](launcher.config.json) :

| Clé | Rôle |
| --- | --- |
| `name` | Nom affiché du serveur. Un nom « Préfixe: Titre » (ex. `Star Wars: The Dark Republic`) s'affiche sur deux niveaux. |
| `shortName` | Nom court sans caractères spéciaux (`SWTDR`) : noms de dossiers et nom du launcher transmis au jeu. |
| `manifestUrl` | URL du `manifest.json` du serveur (voir plus bas). **À remplacer** avant de distribuer le launcher. |
| `gameDirectoryName` | Dossier du jeu dans `%APPDATA%` (`.swtdr`). |
| `microsoft.clientId` / `redirectUri` | Application utilisée pour la connexion Microsoft (voir « Compte Microsoft »). |

Pour tester un autre manifest sans modifier la config, définis la variable `LAUNCHER_MANIFEST_URL`.

## Publier les ressources du serveur

1. **Prépare le dossier `distribution/`** : il reproduit le dossier du jeu côté joueur. Mets-y
   uniquement ce dont le *client* a besoin (pas les mods « serveur uniquement ») :

   ```
   distribution/
     pack.json            ← description du serveur (versionné dans git)
     mods/                ← mods client
     resourcepacks/       ← optionnel
     servers.dat          ← optionnel (liste de serveurs pré-remplie)
   ```

   Tu peux aussi y copier une instance complète : seuls les fichiers listés dans `include` sont
   publiés, et tout le reste (`config/`, `saves/`, `logs/`…) est **supprimé du dossier** à chaque
   génération du manifest.

2. **Renseigne [`distribution/pack.json`](distribution/pack.json)** :

   | Clé | Rôle |
   | --- | --- |
   | `name` | Nom du serveur affiché dans le launcher. |
   | `minecraft`, `neoforge` | Versions installées chez les joueurs (`1.21.1` / `21.1.233`). |
   | `server.host`, `server.port` | Adresse du serveur : statut en direct et connexion automatique. |
   | `include` | Fichiers et dossiers publiés (`mods`, `resourcepacks`, `servers.dat`). Tout le reste du dossier, sauf `pack.json`, `manifest.json` et `ignore`, est **supprimé** à la génération du manifest. Sans `include`, tout le dossier est publié et rien n'est supprimé. |
   | `managedDirs` | Dossiers entièrement gérés chez les joueurs : tout fichier qui n'est pas dans le manifest y est **supprimé** (par défaut `mods`). |
   | `preserve` | Fichiers installés seulement s'ils sont absents : les modifications des joueurs sont conservées (`servers.dat`, `options.txt`…). |
   | `ignore` | Fichiers gardés dans le dossier mais jamais publiés ni supprimés. `launcher/` (mises à jour du launcher) et `.git/` le sont toujours. |

   `include`, `preserve` et `ignore` acceptent des motifs glob (`*`, `**`) ; un nom de dossier couvre
   tout son contenu (`mods` équivaut à `mods/**`).

3. **Génère le manifest** :

   ```powershell
   npm run manifest -- distribution
   ```

   Le script calcule l'empreinte SHA-1 et la taille de chaque fichier, écrit
   `distribution/manifest.json`, puis supprime les fichiers hors `include` (la liste s'affiche).
   Il n'a aucune dépendance : tu peux copier `tools/generate-manifest.mjs` sur ton serveur et le
   lancer avec `node`.

4. **Mets le dossier en ligne** tel quel, sur n'importe quel hébergement statique (nginx sur la
   machine du serveur, S3, Cloudflare R2, GitHub Pages…). **HTTPS est obligatoire** (les mods sont du
   code exécuté chez les joueurs) ; seul `localhost` est accepté en HTTP, pour les tests. Les URL du manifest
   sont relatives : `manifest.json` doit rester à la racine du dossier publié. Indique ensuite l'URL
   de `manifest.json` dans `launcher.config.json` (`manifestUrl`).

5. **Pour une mise à jour** : modifie les fichiers, régénère le manifest, remets en ligne. Les joueurs
   récupèrent les changements à leur prochain clic sur **Jouer**. Un fichier retiré du manifest est
   supprimé chez les joueurs s'il avait été installé par le launcher ; ceux qu'ils ont ajoutés
   eux-mêmes sont gardés, sauf dans les `managedDirs`.

> Tu peux remplacer l'`url` d'un fichier par une URL absolue (par exemple le CDN de Modrinth) pour
> économiser ta bande passante : le launcher vérifie de toute façon le SHA-1.

### Tester une distribution en local

```powershell
npm run manifest -- distribution
npm run serve:distribution
```

Puis, dans un autre terminal :

```powershell
$env:LAUNCHER_MANIFEST_URL = "http://localhost:8080/manifest.json"; npm run dev
```

## Publier depuis le navigateur (serveur d'administration)

Le dossier [`admin/`](admin) contient un petit serveur Node à installer sur la machine qui héberge la
distribution. Depuis une page web protégée par mot de passe, tu y déposes un zip de ressources :

1. le zip est extrait dans un dossier temporaire (chemins dangereux refusés, `__MACOSX` ignoré, un
   dossier englobant éventuel retiré) ;
2. le manifest est généré **avant** la mise en ligne, et les fichiers hors `include` sont supprimés :
   en cas d'erreur, rien ne change ;
3. la nouvelle version remplace l'ancienne d'un coup, et l'ancienne est sauvegardée (3 dernières dans
   `distribution-backups/`) ;
4. tout s'affiche en temps réel dans le journal de la page.

Deux modes : **Remplacer** (le zip devient la distribution complète ; `pack.json` et `launcher/` sont
gardés s'ils n'y sont pas) ou **Fusionner** (ajoute ou remplace des fichiers et garde le reste). Le
bouton **Régénérer** reconstruit le manifest après une modification faite à la main ; il supprime lui
aussi les fichiers hors `include`, directement dans la distribution en ligne (sans sauvegarde).

### Installation sur le serveur

```bash
git clone https://github.com/Brasegon/SWTDR-Launcher.git ~/swtdr-launcher
cd ~/swtdr-launcher/admin && npm install --omit=dev
DISTRIBUTION_DIR=/home/brangers/swtdr/distribution node server.mjs
```

Pour le lancer en permanence, adapte et installe [`admin/swtdr-admin.service`](admin/swtdr-admin.service)
(`sudo systemctl enable --now swtdr-admin`).

| Variable | Par défaut | Rôle |
| --- | --- | --- |
| `DISTRIBUTION_DIR` | `../distribution` | Dossier publié par Apache. |
| `PORT` / `HOST` | `3100` / `127.0.0.1` | Écoute locale uniquement : Apache fait l'intermédiaire. |
| `BACKUP_COUNT` | `3` | Nombre de versions précédentes gardées. |
| `MAX_UPLOAD_MB` / `MAX_EXTRACTED_MB` | `2048` / `8192` | Tailles maximales du zip et de son contenu. |
| `MANIFEST_SCRIPT` | `../tools/generate-manifest.mjs` | Générateur de manifest. |

### Accès protégé par Apache

Crée le mot de passe (paquet `apache2-utils`) :

```bash
sudo htpasswd -c /etc/apache2/.htpasswd/swtdr-admin brangers
```

Puis, dans le `VirtualHost *:443`, **avant** les lignes `ProxyPass /swtdr !` et `ProxyPass /` :

```apache
    # Administration de la distribution : outil Node local, protégé par mot de passe
    <Location /swtdr-admin>
        AuthType Basic
        AuthName "SWTDR - administration"
        AuthUserFile /etc/apache2/.htpasswd/swtdr-admin
        Require valid-user
        LimitRequestBody 2147483648
    </Location>
    ProxyPass        /swtdr-admin/ http://127.0.0.1:3100/ flushpackets=on
    ProxyPass        /swtdr-admin !
    RedirectMatch    ^/swtdr-admin$ /swtdr-admin/
    ProxyPassReverse /swtdr-admin/ http://127.0.0.1:3100/
```

Recharge Apache (`sudo apachectl configtest && sudo systemctl reload apache2`) et ouvre
`https://mmo.brangers.eu/swtdr-admin/`. `flushpackets=on` fait arriver le journal sans délai, et
`LimitRequestBody` relève la limite d'envoi d'Apache (1 Go par défaut) à 2 Go. Le serveur refuse en
plus toute requête venant d'un autre site (CSRF), puisque le navigateur renvoie le mot de passe
automatiquement.

**Revenir à une version précédente :** remplace le dossier de distribution par une sauvegarde, puis
clique sur Régénérer.

```bash
cd /home/brangers/swtdr
mv distribution distribution-cassee && mv distribution-backups/distribution-<date> distribution
```

## Côté joueur

Par défaut, tout est installé dans `%APPDATA%\.swtdr`. Le joueur peut choisir un autre dossier dans
**Paramètres → Dossier d'installation** :

- l'installation existante est déplacée dans le nouveau dossier, y compris d'un disque à l'autre ;
- s'il choisit un dossier qui contient déjà d'autres fichiers (par exemple `D:\Jeux`), le launcher
  crée un sous-dossier `SWTDR` pour ne rien mélanger ;
- s'il choisit un dossier qui contient déjà une installation du launcher, elle est réutilisée telle
  quelle ;
- **Par défaut** ramène l'installation dans `%APPDATA%\.swtdr`.

Contenu du dossier d'installation :

| Dossier | Contenu |
| --- | --- |
| `game/` | Dossier du jeu : `mods`, `config`, `saves`, `options.txt`, `logs` (dont `launcher.log`)… |
| `versions/`, `libraries/`, `assets/` | Minecraft et NeoForge. |
| `runtime/` | Java fourni par Mojang. |
| `launcher/` | Cache du manifest et état de la synchronisation. |
| `.launcher-install.json` | Marque le dossier comme installation du launcher. |

Le compte et les réglages, dont le dossier d'installation choisi, sont dans
`%APPDATA%\SWTDR Launcher` : `account.json` (chiffré avec `safeStorage`) et `settings.json`.

**Réparer l'installation** (dans les paramètres) revérifie l'empreinte de chaque fichier et relance
l'installation de NeoForge.

## Thème

L'interface tient en une seule scène, comme l'ouverture d'un film de space opera : le logo du
serveur au-dessus d'une planète, et dessous une action à la fois (se connecter, « Jouer », ou la
progression du lancement). « Jouer » déclenche un saut en hyperespace qui dure le temps de préparer
le jeu. Le compte, dans la barre de titre, ouvre les paramètres. Hormis le logo, il n'y a aucune
image : étoiles et planète sont dessinées par
[`Space.tsx`](src/renderer/src/components/Space.tsx).

- Les couleurs sont des variables CSS en tête de
  [`src/renderer/src/styles.css`](src/renderer/src/styles.css) (`--gold`, `--sky`, `--saber`, etc.).
  `--gold` reprend l'or du logo.
- Le logo est animé par [`ServerLogo.tsx`](src/renderer/src/components/ServerLogo.tsx) : un reflet
  balaie le métal, les zones incandescentes respirent, des braises s'en détachent, et le tout
  s'attise pendant le saut en hyperespace. Il se compose de trois calques dans
  `src/renderer/src/assets/` : `logo.webp` (le logo détouré), `logo-heat.webp` (l'incandescence) et
  `logo-mask.webp` (la silhouette du métal, qui borne le reflet).
- Pour changer de logo, pars d'une image sur fond blanc et régénère les trois calques :

  ```bash
  pip install numpy scipy pillow opencv-python
  python tools/prepare-logo.py chemin/vers/logo.webp
  ```

  Le script est réglé pour ce logo-ci (métal doré, lueurs rouges, barre argentée) : avec un autre
  visuel, vérifie le détourage. Si les proportions changent, ajuste `aspect-ratio` de `.logo` dans
  `styles.css` et les foyers des braises (`spawnPoint`) dans `ServerLogo.tsx`.
- L'icône du launcher (exécutable, installeur, barre des tâches, marque de la barre de titre) se
  régénère à partir d'une image carrée sur fond transparent :

  ```bash
  python tools/prepare-icon.py chemin/vers/icone.png
  ```

  Sous 32 px, le dessin complet est illisible : les petites tailles ne gardent que l'emblème
  central, dont la position est réglée par `EMBLEM` dans le script.
- Police embarquée : **Archivo** (variable en graisse et en largeur), sous licence SIL Open Font
  License 1.1, via `@fontsource-variable`. Elle fonctionne hors ligne. Pour en changer, modifie
  l'import de `src/renderer/src/main.tsx` et la variable `--font`.

## Compte Microsoft

Par défaut, le launcher utilise l'identifiant d'application public du launcher Minecraft
(`00000000402b5328`), comme la plupart des launchers tiers. Le joueur se connecte sur la page
officielle de Microsoft : le launcher ne voit jamais son mot de passe.

Si tu préfères ta propre application Azure, renseigne son identifiant dans `launcher.config.json`.
Mojang doit d'abord l'autoriser à utiliser l'API Minecraft (formulaire :
<https://aka.ms/mce-reviewappid>), sinon la connexion échoue avec « identifiant d'application Azure
non autorisé ».

Le **mode hors-ligne** n'apparaît qu'en développement (`npm run dev`) et n'est jamais disponible
dans le launcher installé. Il ne fonctionne que sur un serveur en `online-mode=false`.

## Construire l'installeur

```powershell
npm run dist:win
```

L'installeur NSIS est produit dans `dist/`, avec `latest.yml` et un `.blockmap` pour les mises à
jour. Avant de distribuer :

- vérifie `manifestUrl` dans `launcher.config.json` et `publish.url` dans `electron-builder.yml` ;
- l'icône est dans `build/` (`icon.ico` pour Windows, `icon.png` pour le reste) ; pour la changer,
  voir « Thème » ;
- sans signature de code, Windows SmartScreen affichera un avertissement au premier lancement.

## Mises à jour du launcher

Le launcher installé vérifie au démarrage, puis toutes les 4 heures, s'il existe une nouvelle version
à l'adresse `publish.url` d'[`electron-builder.yml`](electron-builder.yml)
(`https://mmo.brangers.eu/swtdr/launcher/`). Il la télécharge en arrière-plan, affiche
**« Mise à jour prête · Redémarrer »**, et l'installe au redémarrage ou à la fermeture du launcher.
Pendant une partie, le redémarrage est bloqué pour ne pas couper le jeu.

**Publier une nouvelle version :**

1. Augmente la version dans `package.json` (ou `npm version patch --no-git-tag-version`).
2. Construis l'installeur : `npm run dist:win`.
3. Envoie dans le dossier `launcher/` du serveur, dans cet ordre :
   `swtdr-launcher-X.Y.Z-setup.exe`, `swtdr-launcher-X.Y.Z-setup.exe.blockmap`, **puis** `latest.yml`
   (les joueurs ne voient la version qu'une fois `latest.yml` remplacé).

Garde les anciens `.blockmap` sur le serveur : ils permettent de ne télécharger que les différences.
La toute première version avec les mises à jour automatiques doit être installée une fois à la main ;
les suivantes arrivent toutes seules.

Les mises à jour sont vérifiées par leur empreinte SHA-512 et téléchargées en HTTPS. Sans signature
de code, leur authenticité repose sur la sécurité de ton serveur, comme pour les mods.

Pour tester sans publier : sers un dossier contenant un `latest.yml` et l'installeur
(`npm run serve:distribution -- <dossier> 8766`), puis lance le launcher avec
`LAUNCHER_UPDATE_URL=http://localhost:8766/`. Ça fonctionne aussi avec `npm run dev`.

## Outils de développement

| Commande | Rôle |
| --- | --- |
| `npm run dev` | Launcher en mode développement (rechargement à chaud de l'interface). |
| `npm run build` | Vérification des types + build de production dans `out/`. |
| `npm run typecheck` | Vérification des types uniquement. |
| `npm run manifest -- <dossier>` | Génère le `manifest.json` d'une distribution. |
| `npm run serve:distribution -- <dossier> <port>` | Sert une distribution en local. |
| `npm run dev:launch -- <pseudo> [--repair] [--no-launch]` | Installe et lance le jeu sans interface, en hors-ligne (débogage). Dossier par défaut, ou `LAUNCHER_INSTALL_DIR`. |

Variables d'environnement utiles pour les tests :

| Variable | Effet |
| --- | --- |
| `LAUNCHER_MANIFEST_URL` | Utilise un autre manifest. |
| `LAUNCHER_INSTALL_DIR` | Impose le dossier d'installation (ignore le réglage du joueur). |
| `LAUNCHER_UPDATE_URL` | Cherche les mises à jour à une autre adresse, même en développement. |
| `LAUNCHER_USER_DATA_DIR` | Utilise un autre dossier pour le compte et les réglages (profil de test isolé). |

## Architecture

```
launcher.config.json         Configuration (nom, URL du manifest, connexion Microsoft)
distribution/pack.json       Description du serveur pour le générateur de manifest
admin/                       Serveur d'administration (envoi du zip, manifest, journal en direct)
tools/
  generate-manifest.mjs      Génère manifest.json (sans dépendance)
  serve-distribution.mjs     Serveur HTTP de test
  dev-launch.ts              Installation + lancement sans interface
src/
  shared/                    Types partagés et format du manifest (validation des chemins)
  main/                      Processus principal Electron
    index.ts                 Fenêtre, cycle de vie
    ipc.ts                   API exposée à l'interface
    game.ts                  Préparation → lancement → suivi du processus du jeu
    installLocation.ts       Dossier d'installation choisi par le joueur, déplacement
    updater.ts               Mises à jour automatiques du launcher (electron-updater)
    accounts.ts              Comptes, stockage chiffré, rafraîchissement des sessions
    auth/microsoft.ts        Microsoft → Xbox Live → Minecraft
    core/                    Logique indépendante d'Electron
      java.ts                Runtime Java de Mojang
      minecraft.ts           Client, librairies et assets vanilla
      neoforge.ts            Installation de NeoForge (processors de l'installeur)
      sync.ts                Synchronisation des ressources du serveur
      launch.ts              Arguments JVM / jeu, démarrage du processus
      serverPing.ts          Statut du serveur (Server List Ping)
      launcherCore.ts        Enchaînement des étapes
  preload/                   Pont sécurisé entre l'interface et le processus principal
  renderer/                  Interface React
```

Le processus principal ne fait confiance à rien de ce qui vient du manifest : chaque chemin est
validé (pas de chemin absolu ni de `..`), et chaque fichier est vérifié par SHA-1 avant d'être mis
en place.
