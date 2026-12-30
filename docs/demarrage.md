# Démarrer depuis les sources

Ce guide part d’une copie neuve du dépôt. Pour utiliser un paquet déjà construit, consultez [Installer Gen Electronic](installation.md).

## Prérequis

| Outil | Version et rôle |
| --- | --- |
| [Node.js](https://nodejs.org/fr/download) avec npm | Node.js 24 recommandé, comme dans la CI. Le manifeste accepte les versions à partir de 22.12. Avec nvm, exécutez `nvm install` puis `nvm use` à la racine. |
| [Rust et Cargo](https://rustup.rs/) | Rust stable 1.90 ou supérieur. La dépendance verrouillée `ordered-float` impose ce minimum. Avec rustup, `rustup update stable` met à jour la chaîne stable. |
| Compilateur et éditeur de liens | Sur Ubuntu, installez les paquets ci-dessous. Sur Windows, installez les outils MSVC et le SDK Windows. |
| Git | Nécessaire pour contribuer, exécuter la suite complète de tests, nettoyer les caches avec le script du dépôt ou qualifier une livraison. Le ZIP suffit pour lancer et compiler l’application. |

### Ubuntu x64

Pour le premier essai dans le navigateur, installez les outils système puis Node.js et Rust avec les liens ci-dessus.

```sh
sudo apt update
sudo apt install build-essential ca-certificates curl git
```

Pour Electron, les moteurs complémentaires et la création du paquet sur Ubuntu 24.04 ou 26.04, ajoutez les dépendances suivantes. Les bibliothèques graphiques servent aussi sur une machine de compilation sans bureau.

```sh
sudo apt install dpkg-dev binutils desktop-file-utils tar unzip xz-utils bzip2 \
  python3 libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libxss1 libxtst6 \
  libglu1-mesa libgcrypt20 libquadmath0 libgomp1 libtbb12
```

### Windows x64

Installez [Build Tools pour Visual Studio](https://visualstudio.microsoft.com/fr/downloads/) avec **Développement Desktop en C++** et un SDK Windows. Installez ensuite Node.js et Rust avec la chaîne stable MSVC x64. Rouvrez PowerShell après l’installation. Si PowerShell bloque `npm.ps1`, utilisez `npm.cmd` à la place de `npm`.

Les outils UCRT64 et NSIS ne sont nécessaires qu’à la [création de l’installateur](#créer-un-installateur-windows). Les tests Windows natifs restent distincts des vérifications sous Linux.

## Premier lancement

[Téléchargez et extrayez les sources](https://github.com/ogensec/gen-electronic/archive/refs/heads/main.zip) ou utilisez Git.

```sh
git clone https://github.com/ogensec/gen-electronic.git
cd gen-electronic
```

Dans le dossier contenant `package.json`, lancez ces commandes avec votre compte habituel.

```sh
npm run setup
npm run dev
```

`setup` vérifie Node.js, Cargo et Rust, puis compile un programme minimal pour tester l’éditeur de liens. Il réinstalle `node_modules/` avec `npm ci`, génère les contrats, compile `gen-host` avec `Cargo.lock` et charge le catalogue dans un profil temporaire. Sur la première installation, npm et Cargo ont besoin du réseau pour les dépendances absentes de leurs caches. Les téléchargements suivants réutilisent ces caches.

Quand Vite indique **Local**, ouvrez [127.0.0.1:4371](http://127.0.0.1:4371/). Avec `npm run dev -- --open`, Vite ouvre le navigateur. Essayez **Schéma → Aperçu PCB → Comparer** sur le projet d’exemple. Utilisez **Ctrl+C** pour arrêter le serveur. Relancez `npm run dev` après un changement de code Rust. Les changements React et CSS se rechargent automatiquement.

Le serveur écoute sur la boucle locale et crée un jeton de session pour le pont vers Rust. Gardez-le sur votre poste. Le fichier `dist/index.html` ouvert seul ne dispose pas de ce pont.

### Bureau Electron

| Commande | Comportement |
| --- | --- |
| `npm start -- --light` | Compile l’interface et le moteur puis ouvre Electron avec les outils déjà disponibles. |
| `npm start` ou `npm run desktop` | Sur Ubuntu x64, prépare aussi tous les moteurs Linux. Sur Windows x64, utilise les outils disponibles, dont ceux de `GEN_NATIVE_DIR` si vous les avez configurés. |
| `npm run test:desktop` | Ouvre Electron, vérifie le premier rendu et le catalogue, puis ferme la fenêtre. Un profil temporaire est créé si `GEN_DATA_DIR` est absent. |

Le premier lancement Electron récupère son exécutable si nécessaire. Une session graphique est requise. Si Chromium ne peut pas initialiser son isolation sur Ubuntu, utilisez le [paquet .deb](linux-desktop.md#isolation-et-paquet-portable) ou `npm run dev`. Conservez l’isolation active.

## Outils complémentaires

Le parcours navigateur n’installe aucun moteur natif en plus de Rust. Pour préparer tous les moteurs intégrés sur Ubuntu x64, exécutez **`npm run build:engines`**. Vous pouvez aussi limiter la préparation à une fonction.

| Fonction | Préparation |
| --- | --- |
| Solides, STEP, collisions mécaniques | `npm run build:cad` prépare Open CASCADE et compile `gen-solid`. |
| Simulation SPICE et co-simulation ESP32 | `npm run build:native` prépare ngspice, Arduino CLI, QEMU/PICSimLab et le lanceur isolé. |
| Études de structure | Après la CAO, `npm run build:structural` installe Gmsh et CalculiX dans le projet. |
| Compilation du firmware ESP32 | Au premier usage, environ 527 Mo d’archives sous Linux ou 588 Mo sous Windows. Pour un kit hors ligne, voir le [guide industriel](industrial-workbench.md#distribution-et-qualification). |
| Fabrication de PCB | Installez [KiCad CLI 9 ou 10](ecad-exchange.md) et indiquez son exécutable avec `GEN_KICAD_CLI` si nécessaire. |
| Assistant local | [Configurez llama.cpp](local-assistant.md). Aucun modèle n’est téléchargé par le démarrage. |

Les archives des moteurs sont vérifiées par SHA-256 avant extraction. Elles restent dans `.tooling/` avec les moteurs construits. Prévoyez plusieurs Go libres pour la compilation Rust, les archives et les paquets. Fermez puis relancez l’atelier après l’ajout d’un moteur. `npm run doctor` détaille les outils disponibles.

## Compilation

- `npm run build` régénère les contrats et compile l’interface TypeScript avec Vite dans `dist/`.
- `npm run build:core` compile le moteur de développement dans `target/debug/`. Les scripts npm utilisent le dossier `target/` de ce dépôt pour que l’interface retrouve le moteur.
- `npm run build:linux -- --installer-only` crée le paquet et `SHA256SUMS` dans `release/linux/` pour la distribution de compilation. Omettez l’option pour ajouter le dossier portable et l’archive `.tar.gz`. Voir le [guide Ubuntu](linux-desktop.md).
- Le shell expérimental Tauri 2 utilise [ses propres prérequis](https://v2.tauri.app/start/prerequisites/). Lancez `npm run build` puis `npm run desktop:tauri`. Il reste hors du parcours Electron qualifié.

Un paquet construit depuis le ZIP porte les métadonnées `revision: null` et `clean: false`. Pour une livraison publique, partez d’un clone propre et suivez la [procédure de qualification](release.md).

### Créer un installateur Windows

Installez [MSYS2](https://www.msys2.org/) et [NSIS](https://nsis.sourceforge.io/Download). Dans le terminal **MSYS2 UCRT64**, installez GCC, G++ et bsdtar.

```sh
pacman -S --needed mingw-w64-ucrt-x86_64-gcc libarchive
```

Dans PowerShell, à la racine du dépôt, adaptez les chemins aux installations locales. Les commandes de préparation initiale restent les mêmes. Les téléchargements utilisent `curl.exe`.

```powershell
$env:GEN_WINDOWS_CC = 'C:\msys64\ucrt64\bin\gcc.exe'
$env:GEN_WINDOWS_CXX = 'C:\msys64\ucrt64\bin\g++.exe'
$env:GEN_ARCHIVE_TOOL = 'C:\msys64\usr\bin\bsdtar.exe'
$env:GEN_MAKENSIS = "${env:ProgramFiles(x86)}\NSIS\makensis.exe"
npm run build:windows -- --installer-only
```

Le dossier `release/windows/` contient `GenElectronic-<version>-windows-x64-Setup.exe` et `SHA256SUMS`. Omettez `--installer-only` pour produire également l’archive ZIP portable. Une fois le ZIP extrait, vous pouvez pointer `GEN_NATIVE_DIR` vers le dossier absolu `GenElectronic\resources\native` pour lancer les sources avec ces moteurs.

## Données et nettoyage

| Mode | Profil par défaut |
| --- | --- |
| Navigateur | `.data/` dans le projet |
| Bureau Ubuntu | `$XDG_DATA_HOME/com.genelectronic.studio/` ou `~/.local/share/com.genelectronic.studio/` |
| Bureau Windows | `%APPDATA%\com.genelectronic.studio\` |

Les variables sont lues dans l’environnement du processus. Aucun fichier `.env` ni secret n’est requis. Définissez `GEN_DATA_DIR` pour isoler un profil, `GEN_RUST_TOOLCHAIN` pour utiliser un dossier contenant `bin/cargo` et `bin/rustc`, ou `GEN_RELEASE_ROOT` pour déplacer les paquets. Voir les [autres variables](atelier.md#outils-externes).

Arrêtez l’application avant de changer de version. Exportez vos projets en `.genelec` avant de supprimer une copie des sources. Dans un clone Git, `npm run clean -- --dry-run` liste les fichiers générés qui seraient supprimés. [Détails du nettoyage](linux-desktop.md#nettoyer-le-projet)

## Dépannage

| Symptôme | Action |
| --- | --- |
| Installation interrompue | Exécutez `npm run doctor`. Corrigez les lignes marquées ✗ puis relancez `npm run setup`. Les outils signalés par un tiret sont facultatifs pour le navigateur. |
| `cargo` absent ou trop ancien | Rouvrez le terminal après rustup. Vérifiez `rustc --version`, `cargo --version` et la chaîne sélectionnée par `GEN_RUST_TOOLCHAIN`. |
| Échec de l’édition de liens | Vérifiez les outils de compilation de la section Prérequis. Sur Windows, vérifiez le SDK et les outils C++ x64. |
| Port 4371 occupé | Fermez l’autre serveur Vite lancé pour ce projet, puis relancez `npm run dev`. |
| Moteur `solid` absent | Sur Ubuntu x64, exécutez `npm run build:cad`. Sur Windows x64, vérifiez `GEN_NATIVE_DIR`. |
| Archive refusée | Relancez la commande pour renouveler le téléchargement. Si l’erreur persiste, signalez le nom et l’URL de l’archive. Gardez le contrôle d’intégrité actif. |
| Fenêtre de bureau vide | Consultez `logs/startup.log` dans le profil et le [diagnostic du bureau](linux-desktop.md#diagnostic-et-contrôle-graphique). |
