# Gen Electronic

Gen Electronic est un atelier local pour dessiner un schéma, router un circuit imprimé et simuler une carte dans un montage mécanique. Le projet de départ, **Power Lab · ESP32**, permet d’essayer l’éditeur sans carte physique, sans compte et sans modèle d’IA.

[Installer l’application](docs/installation.md) · [Compiler depuis les sources](docs/demarrage.md) · [Utiliser l’atelier](docs/atelier.md) · [Contribuer](CONTRIBUTING.md)

![Carte Power Lab en 3D avec bibliothèque de composants, propriétés du MOSFET et instruments de mesure](docs/atelier.png)

## Télécharger

- **Application de bureau** — Consultez les [versions publiées](https://github.com/ogensec/gen-electronic/releases). Si un paquet existe pour votre système, suivez le [guide d’installation et de vérification](docs/installation.md). L’installateur contient le nécessaire pour lancer l’application sans installer Node.js ni Rust.
- **Sources** — [Téléchargez le ZIP de la branche principale](https://github.com/ogensec/gen-electronic/archive/refs/heads/main.zip) et décompressez-le, ou clonez le dépôt avec les commandes ci-dessous. Les sources restent utilisables même si aucun installateur n’a encore été publié.

```sh
git clone https://github.com/ogensec/gen-electronic.git
cd gen-electronic
```

## Essayer en local

Installez **Node.js 24** avec npm, **Rust stable ≥ 1.90** avec Cargo et les [outils de compilation de votre système](docs/demarrage.md#prérequis). Avec un ZIP, ouvrez un terminal dans le dossier décompressé qui contient `package.json` et `Cargo.toml`.

```sh
npm run setup
npm run dev
```

La première commande vérifie l’environnement, installe les dépendances verrouillées et teste le démarrage du moteur Rust. La seconde lance l’éditeur sur **[http://127.0.0.1:4371](http://127.0.0.1:4371/)**. Pour les sessions suivantes, relancez uniquement `npm run dev`. Arrêtez le serveur avec **Ctrl+C**.

**Premier essai** — Ouvrez **Carte → Schéma → Aperçu PCB → Comparer**. Examinez le routage proposé puis fermez la comparaison. Cliquez sur **Simuler** pour afficher les mesures du circuit. Pour créer votre propre carte, utilisez **Nouveau projet → Projet vide**.

Le navigateur utilise le vrai moteur de calcul. La CAO, les études mécaniques, ngspice et l’exécution de firmware ESP32 demandent des [outils complémentaires](docs/demarrage.md#outils-complémentaires). Les exemples et les modèles fournissent des estimations dont les [limites sont documentées](docs/models.md).

Avec KiCad CLI et ngspice, `npm run verify:pcb:dense` construit et teste [six cartes de 26 à 149 composants](docs/pcb-layout.md#cartes-denses-créées-depuis-un-projet-vide). Le guide explique comment conserver les projets, les mesures et les fichiers de fabrication.

## Compiler et lancer le bureau

Après `npm run setup`, choisissez la commande qui correspond à votre objectif. Le [guide de démarrage](docs/demarrage.md) précise les paquets Ubuntu et les outils Windows à installer.

| Objectif | Commande | Résultat |
| --- | --- | --- |
| Vérifier le poste | `npm run doctor` | Prérequis manquants et moteurs disponibles |
| Lancer Electron sans télécharger les moteurs optionnels | `npm start -- --light` | Fenêtre locale sur Ubuntu ou Windows x64 |
| Lancer le bureau complet sur Ubuntu x64 | `npm start` | Préparation des moteurs puis ouverture de l’atelier |
| Compiler l’interface | `npm run build` | Ressources dans `dist/` |
| Compiler le moteur | `npm run build:core` | `target/debug/gen-host` ou `gen-host.exe` |
| Créer le paquet Ubuntu x64 | `npm run build:linux -- --installer-only` | `.deb` et `SHA256SUMS` dans `release/linux/` |
| Créer l’installateur Windows x64 | `npm run build:windows -- --installer-only` | `*-Setup.exe` et `SHA256SUMS` dans `release/windows/` |

Le mode navigateur conserve les projets dans `.data/`. Le bureau utilise un [profil séparé](docs/demarrage.md#données-et-nettoyage). Utilisez un fichier `.genelec` pour passer de l’un à l’autre.

## Documentation

- [Guide de l’atelier et raccourcis](docs/atelier.md) · [Bibliothèque](docs/component-library.md) · [Placement et routage PCB](docs/pcb-layout.md) · [Échanges KiCad](docs/ecad-exchange.md)
- [Laboratoire et ESP32](docs/simulation-laboratory.md) · [Études numériques](docs/numerical-studies.md) · [Machines et assemblages](docs/industrial-workbench.md) · [Scène physique](docs/physical-world.md)
- [Assistant local](docs/local-assistant.md) · [Recherche et commandes](docs/assistant-search.md) · [Interface et performances](docs/ui-performance.md)
- [Architecture React, Rust et Electron](docs/architecture.md) · [Tests et contributions](CONTRIBUTING.md) · [Distribution et qualification](docs/release.md) · [État du projet](docs/implementation-status.md)

## Licence et sécurité

Le projet est distribué sous [licence Apache-2.0](LICENSE). Les [polices](apps/desktop/src/styles/design-system/ASSET_LICENSES.md) et les composants tiers gardent leurs propres licences. Les paquets de bureau contiennent `THIRD_PARTY_NOTICES.txt` et les ressources des moteurs.

Pour signaler un problème sensible, consultez la [politique de sécurité](SECURITY.md).
