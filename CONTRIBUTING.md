# Contribuer à Gen Electronic

Pour un premier essai, suivez le [guide de démarrage](docs/demarrage.md). Pour une contribution, partez d’un clone Git afin de pouvoir vérifier le diff et exécuter les tests de nettoyage.

## Préparer une modification

1. Créez une branche dédiée à la modification.
2. Exécutez `npm run setup`, puis `npm run dev`. Testez sur un exemple intégré ou un profil temporaire défini par `GEN_DATA_DIR`.
3. Reproduisez le comportement, ajoutez si possible un test ciblé et documentez tout changement de commande, de modèle ou de format.

## Choisir le bon dossier

| Emplacement | Responsabilité |
| --- | --- |
| `apps/desktop/src/` | Interface React, état des vues, rendu Three.js et appels au moteur |
| `apps/electron/` | Fenêtre, dialogues système, protocole local et transport vers Rust |
| `crates/domain/` | Document, règles et calculs indépendants du système |
| `crates/application/` | Cas d’usage, historique, transactions et interfaces des services externes |
| `crates/adapters/` | Persistance, outils externes, CAO et simulation native |
| `crates/host/` | Assemblage des services et commandes JSON |
| `native/`, `data/native/` | Ponts C/C++, versions, sources et empreintes des outils natifs |
| `scripts/`, `packaging/` | Environnement, génération, construction et distribution |

Le [guide d’architecture](docs/architecture.md) explique le parcours d’une commande. Les modifications métier passent par Rust. Pour changer le contrat public, modifiez `crates/domain/src/models.rs`, exécutez `npm run contracts` et incluez les deux fichiers produits dans `packages/contracts/`. Pour le catalogue, suivez la [procédure de génération](docs/component-library.md).

Conservez `package-lock.json` et `Cargo.lock` avec leurs manifestes. Si vous modifiez une dépendance native, vérifiez l’archive complète, son origine, sa taille quand elle est connue, son SHA-256 et les notices à distribuer. Conservez les sources et les licences pendant le packaging.

## Vérifier

Sur Ubuntu x64 avec les [dépendances de compilation](docs/demarrage.md#ubuntu-x64), utilisez les mêmes commandes que la CI.

```sh
npm run contracts -- --check
npm run check
npx playwright install --with-deps chromium
npm run test:e2e
```

- `npm run check` vérifie TypeScript, le bundle, Electron, Rust, les tests Node et le format Rust. Il prépare Open CASCADE pour les essais mécaniques. Si nécessaire, installez rustfmt avec `rustup component add rustfmt`.
- `npm run test:e2e` prépare en plus Gmsh et CalculiX. Il teste le vrai serveur de développement et les parcours du bundle de production dans Chromium. Pour cibler le lancement sans ces moteurs, utilisez `npm run test:dev` après installation du navigateur.
- `npm run test:desktop` vérifie Electron dans une session graphique. Les [essais complémentaires](docs/atelier.md#vérifications-complémentaires) précisent les besoins en outils externes.
- Si vous changez la présentation, vérifiez les deux thèmes, le clavier et une fenêtre étroite. Le [guide graphique](DESIGN.md) précise les règles communes.

## Proposer le changement

Décrivez le problème, la correction et les tests effectués. Mentionnez clairement les plateformes ou matériels non vérifiés. Relisez `git status --short` et `git diff --check`. Gardez les projets personnels, captures sensibles, clés et résultats locaux hors du dépôt.

Pour un problème reproductible, utilisez les [tickets du projet](https://github.com/ogensec/gen-electronic/issues). Pour un problème de sécurité, suivez [SECURITY.md](SECURITY.md).
