# Gen Electronic

## Platform

web

Application de bureau Electron destinée en priorité à Ubuntu/Linux, avec une interface React et un cœur Rust. Le navigateur sert aussi au développement de l’interface.

## Product Purpose

Un atelier local pour composer des circuits, placer des composants sur une carte, éditer le schéma, préparer le PCB et explorer le comportement électrique et thermique. L’ESP32 dispose d’un éditeur de firmware et d’adaptateurs d’outils locaux.

## Operating Context

Les vues 3D, carte 2D, schéma et code partagent le même document validé en Rust. Les panneaux Bibliothèque et Propriétés sont repliables pour agrandir la carte.

## Capabilities and Constraints

Le document Rust est l’autorité métier. Les commandes sont transactionnelles, persistées et annulables. Les suggestions de l’assistant local passent par un aperçu et une application explicite. Le budget souhaité pour le LLM est au plus 32k tokens, avec des prompts concis et des modifications effectivement applicables. Les modèles physiques génériques et intégrations matérielles restent à qualifier.

## Brand Commitments

La présentation de Gen Electronic s’appuie sur les styles, les icônes et les polices fournis dans le dépôt. Le [guide graphique](DESIGN.md) décrit les thèmes et les comportements communs aux vues.

## Product Principles

- Favoriser la carte et la tâche en cours, avec des outils accessibles et repliables.
- Faire les calculs dans Rust et maintenir une interface fluide et réactive.
- Conserver les validations, l’historique et les données lors de la refonte.
- Afficher les erreurs et les limites réelles, sans simulation de succès ni résultat physique inventé.

## Evidence on Hand

Catalogue local, projets de démonstration, tests analytiques Rust, parcours de runtime réels et tests d’interface. Les [licences des polices](apps/desktop/src/styles/design-system/ASSET_LICENSES.md) sont fournies avec les fichiers WOFF2. Le rendu GPU sur le bureau cible nécessite une vérification distincte des tests sans affichage.
