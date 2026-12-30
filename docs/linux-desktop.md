# Application Ubuntu/Linux

Gen Electronic 1.0.0 est une application de bureau Electron avec un moteur Rust et un espace de travail local. Elle ouvre les projets `.genelec` depuis le gestionnaire de fichiers Ubuntu.

## Installer ou mettre à jour

Téléchargez l’archive de votre édition d’Ubuntu et vérifiez le paquet selon le [guide d’installation](installation.md#ubuntu). Les installateurs sont distribués séparément du code source.

Fermez l’application avant la mise à jour, puis ouvrez **Gen Electronic** dans le menu Applications ou avec la commande `gen-electronic`. APT met à jour le paquet existant et installe les dépendances système, dont Python 3 pour la compilation ESP32. L’installateur contient Chromium, le runtime interne d’Electron, l’interface et le moteur Rust.

Le bandeau comporte les boutons **Réduire**, **Agrandir/Rétablir** et **Fermer**. Faire glisser sa zone libre déplace la fenêtre ; les boutons et menus restent cliquables. Les contrôles de fenêtre restent disponibles au démarrage, en cas d’erreur React et pendant un dialogue. Les panneaux latéraux se replient depuis la barre des vues ; dans une petite fenêtre, ils s’ouvrent un à la fois. Voir [interface et performances](ui-performance.md).

Les éditions Ubuntu 24.04 et 26.04 ciblent les processeurs x86-64 (`amd64`). Chacune possède son installateur et son fichier `SHA256SUMS`. Dans le dossier de votre édition, exécutez `sha256sum -c SHA256SUMS` pour vérifier le téléchargement. [Recette et distribution](release.md)

Depuis les sources, `npm run build:linux` produit le paquet de la distribution de compilation dans `release/linux/`. Pour préparer un paquet sur une seconde édition, exécutez la commande suivante sur cette cible avec Node.js, `dpkg-dev` et les bibliothèques d’exécution installées. Le script calcule les dépendances ELF avec `dpkg-shlibdeps` et produit une somme SHA-256.

```sh
node scripts/debian-package.mjs release/linux/gen-electronic_1.0.0_amd64.deb release/linux/ubuntu-24.04
```

## Diagnostic et contrôle graphique

```sh
gen-electronic --check
gen-electronic --smoke-test
```

`--check` utilise le Node embarqué par Electron sans ouvrir Chromium. Il lit les ressources et appelle réellement le bootstrap du moteur Rust dans un dossier temporaire. Il ne valide pas l’affichage.

`--smoke-test` lance le véritable Electron avec son protocole, son preload et son moteur Rust. Il attend le premier rendu React et l’apparition de l’atelier, puis vérifie le catalogue et ferme proprement le moteur. Il nécessite une session graphique ou Xvfb et renvoie un code d’échec si le lancement ou le chargement échoue. Fermer l’instance existante avant ce contrôle, ou utiliser un `GEN_DATA_DIR` temporaire distinct. Le parcours visuel complet, les performances GPU et les sélecteurs natifs restent des contrôles séparés.

Le journal est `~/.local/share/com.genelectronic.studio/logs/startup.log` par défaut. Il contient les erreurs de ressources, du preload, de JavaScript et du moteur, ainsi que le résultat du contrôle graphique. Il est limité à environ 512 Ko avec une rotation. Les options `GEN_DATA_DIR` et `XDG_DATA_HOME` déplacent ce chemin avec les données applicatives.

Avant React, le HTML contient déjà un écran de chargement, un script classique qui capture les erreurs de modules et un bouton Réessayer. Electron détecte aussi les échecs de navigation, les crashs du renderer et l’absence de confirmation du premier rendu après vingt secondes. Un dialogue natif propose le rechargement ou l’ouverture du journal. Une erreur antérieure à l’initialisation d’Electron, par exemple dans les bibliothèques graphiques, reste visible en lançant `gen-electronic` depuis un terminal.

## Nettoyer le projet

Depuis la racine d’un clone Git, vérifier les chemins avec la première commande. Une fois les compilations arrêtées, lancer la seconde.

```sh
npm run clean -- --dry-run
npm run clean
```

Le nettoyage courant retire les caches Rust, les extractions OCCT et MSYS2, les SDK des essais ESP32, les rapports Playwright et les anciens paquets de développement. Les outils et SDK des essais sont reconstruits ou extraits selon les besoins.

Ajouter `--builds` pour retirer aussi les extractions lourdes de recette et les copies intermédiaires de compilation. Dès qu’un installateur existe pour la révision courante, cette option retire les candidats de ses révisions antérieures selon le format du dossier `release/candidates`. Les dossiers de livraison, les archives et les candidats contenant un projet sont protégés.

```sh
npm run clean -- --builds --dry-run
npm run clean -- --builds
```

Pour libérer aussi le cache de téléchargement d’Open CASCADE, des moteurs natifs Linux et des dépendances Windows, ajouter `--downloads`. La commande compare le nom et le SHA-256 de chaque archive aux manifestes de `data/native/`. Une future reconstruction de ces dépendances pourra les télécharger à nouveau. Les moteurs déjà assemblés et le kit ESP32 hors ligne restent utilisables.

```sh
npm run clean -- --builds --downloads --dry-run
npm run clean -- --builds --downloads
```

## Compiler depuis les sources

Suivez les [prérequis Ubuntu x64](demarrage.md#ubuntu-x64) puis ouvrez un terminal à la racine du projet.

```sh
npm run setup
npm run build:linux -- --installer-only
```

Le module npm d’Electron est verrouillé. Son exécutable est téléchargé au premier usage si nécessaire. Une mise à jour d’Electron se vérifie en rejouant les contrôles du bureau et du bac à sable sur les paquets reconstruits.

La commande prépare les moteurs natifs verrouillés, compile l’interface et le cœur Rust, puis vérifie le démarrage du moteur depuis Electron. Elle écrit le `.deb` et `SHA256SUMS` dans `release/linux`. Pour produire également le dossier portable et l’archive `.tar.gz`, lancez `npm run build:linux` en omettant l’option. Le paquet contient les notices des dépendances UI et Rust et les licences Electron et Chromium. Conservez les sources npm et Cargo dans les caches pendant la compilation.

`npm start` et `npm run desktop` compilent puis ouvrent Electron depuis les sources. `npm run test:desktop` lance le contrôle graphique depuis les sources. `npm run dev` reste le mode navigateur avec rechargement automatique pour développer l’interface. Le shell Tauri alternatif est accessible par `npm run desktop:tauri`, avec ses propres prérequis.

### Tester la version de développement

`npm run doctor` interroge le cœur local construit par `npm run build:core` pour distinguer les moteurs intégrés des exécutables disponibles séparément. `npm run test:desktop` utilise un profil temporaire. Sur les postes Linux où le paquet installé fournit un `chrome-sandbox` appartenant à root, de mode 4755 et de SHA-256 identique à celui d’Electron, le lanceur peut le réutiliser depuis un répertoire temporaire. Il laisse les permissions des fichiers installés et de `node_modules` inchangées.

Après `npm run build` et `npm run build:core`, la commande suivante mesure le parcours de la caméra dans l’application de développement avec une session graphique et un GPU compatible.

```sh
GEN_VIEWPORT_GPU=hardware node tests/native/viewport.mjs --development
```

Pour isoler un paquet local des livraisons existantes, définir `GEN_RELEASE_ROOT` lors de la construction. Le sous-dossier `linux` de ce chemin reçoit le paquet et sa somme de contrôle.

## Données et fichiers

Le dossier applicatif Linux reste `$XDG_DATA_HOME/com.genelectronic.studio`, ou `~/.local/share/com.genelectronic.studio`. `GEN_DATA_DIR` permet d’en choisir un autre. Le projet, la récupération et les bibliothèques du paquet GTK sont relus au même emplacement. Le mode navigateur de développement utilise `.data/` ; importer son fichier projet JSON permet de le reprendre dans le programme installé.

Les exports de dossiers sont créés dans le sous-dossier `exports/`, avec leur chemin affiché. Les exports de fichiers ouvrent le sélecteur d’enregistrement natif, puis effectuent une écriture temporaire synchronisée et un remplacement atomique. Annuler le sélecteur ne crée pas de fichier. Les imports restent des données validées par Rust.

## Isolation et paquet portable

Le renderer utilise `sandbox: true`, `contextIsolation: true` et `nodeIntegration: false`. Le preload expose les RPC métier, l’enregistrement d’un fichier et trois commandes de fenêtre bornées ; il ne transmet pas l’objet IPC générique. Le processus principal contrôle l’identité de la fenêtre et de sa frame principale. Le protocole `genelectronic://app` est enregistré comme standard et sécurisé, résout les modules et refuse les sorties du bundle, y compris par lien symbolique. Chaque ressource reçoit une CSP locale. Navigation distante, fenêtres externes, webviews et demandes de permissions sont refusées. Les messages, calculs actifs et exports sont bornés. La fermeture annule les tâches puis attend le processus Rust. Voir les [recommandations de sécurité Electron](https://www.electronjs.org/docs/latest/tutorial/security).

Le paquet `.deb` installe le helper Chromium `chrome-sandbox` fourni par Electron avec propriétaire root et mode 4755, afin de conserver le sandbox sur les systèmes qui restreignent les espaces de noms non privilégiés. Aucun lancement ne désactive le sandbox.

Le dossier `release/linux/GenElectronic/` peut être déplacé avec tout son contenu et lancé par `./GenElectronic`. Il contient Chromium et `resources/`, et n’ajoute pas de menu automatiquement. Dans cette variante portable, le helper reste en mode 0755 : le système doit autoriser les espaces de noms utilisateur nécessaires à Chromium. Pour Ubuntu, privilégier le `.deb`.

## État des vérifications

Les tests Node exercent la génération, le calcul, la sauvegarde, l’arrêt et l’annulation avec le moteur Rust. Les contrôles du bureau couvrent le protocole applicatif, le preload et la récupération après une erreur de démarrage.

La recette du paquet installé couvre l’installation neuve, la mise à niveau, le premier rendu d’Electron, les opérations sur un projet multicarte et la rotation du bras à six axes sur GPU. Les résultats et les temps de rendu restent dans le dossier de qualification de la distribution. [Reproduire les contrôles](release.md)

## Moteurs de simulation inclus

Le paquet 1.0.0 inclut Open CASCADE 7.9, ngspice 47, Arduino CLI, le pont QEMU/PICSimLab et le lanceur Landlock/seccomp. Les archives et licences sources sont dans `resources/native/`. À la première compilation du firmware ESP32, le moteur extrait le kit local indiqué par `GEN_SDK_ARCHIVES` ou télécharge les archives. Il vérifie leurs empreintes avant l’extraction puis réutilise le cache pour les compilations suivantes. La compilation et l’émulation n’exposent pas les autres fichiers de l’utilisateur et refusent le réseau. Linux 5.13 ou plus récent est nécessaire à cette isolation, disponible sur Ubuntu 22.04 et versions ultérieures ; les contraintes ELF calculées du build restent applicables. Voir [laboratoire et limites](simulation-laboratory.md).
