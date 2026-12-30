# Échanger avec KiCad

Le dossier de conception est un projet KiCad 9+ autonome. Ses fichiers conservent les références, les numéros de broches et les noms de réseaux du document. Les symboles ont une géométrie logique indépendante des empreintes ; l’éditeur et les exports la partagent. Les empreintes restent génériques et doivent être qualifiées.

## Fichiers exportés

| Fichier                                                | Contenu                                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `board.kicad_pro`                                      | Réglages du projet et règles de cuivre issues de la carte                                  |
| `board.kicad_sch`                                      | Schéma avec symboles embarqués, labels de réseaux aux bornes et marqueurs de non-connexion |
| `board.kicad_pcb`                                      | Empreintes, pistes, vias, contour et perçages                                              |
| `GenElectronic.kicad_sym`, `sym-lib-table`             | Bibliothèque locale de symboles                                                            |
| `GenElectronic.pretty/`, `fp-lib-table`                | Bibliothèque locale d’empreintes                                                           |
| `schematic.svg`                                        | Vue vectorielle du schéma logique                                                          |
| `project.genelec.json`                                 | Document portable avec ses définitions figées et son firmware                              |
| `bom.csv`, `main.cpp`, `validation.json`, `NOTICE.txt` | Nomenclature, source, contrôles internes et limites de l’export                            |
| `circuit.cir`                                          | Netlist fonctionnelle SPICE, seulement si tous les modèles sont représentables             |

Les associations symbole/empreinte utilisent des identifiants stables. Les noms de bibliothèque utilisent `${KIPRJMOD}` : conserver le dossier complet lors d’un déplacement. Les rotations schématiques doivent être des multiples de 90° pour le format natif. Sinon, l’archive conserve le PCB et le SVG et décrit l’omission du schéma natif dans `NOTICE.txt`.

Les connexions KiCad sont portées par les labels de même nom, aux positions exactes des broches ; les lignes décoratives des symboles n’ajoutent pas de réseau. Les traits orthogonaux du SVG servent à lire le graphe et ne sont pas des segments de cuivre. La bibliothèque fournit des symboles génériques, sans revendiquer une conformité graphique normalisée complète.

Les labels locaux du schéma donnent des noms de PCB préfixés par `/` dans KiCad. Le document conserve les noms saisis. Une broche explicitement non connectée reçoit un réseau privé de non-connexion dans le PCB exporté. Les trous de fixation restent des éléments mécaniques. À la jonction d’une dérivation et d’une piste, le fichier KiCad écrit deux segments de part et d’autre du point de contact. Cette opération conserve le trajet et les identifiants du document source.

Pour le modèle ESP32-DevKitC, le schéma exporté reprend la convention du simulateur. Si le modèle fournit le 3,3 V via son alimentation USB virtuelle, le contrôle électrique de KiCad voit une sortie sur `3V3` et, en l’absence de source de retour, sur la première broche `GND` connectée. Une alimentation explicite du réseau logique prend le relais. Les broches de masse restent sur les réseaux du document. Vérifiez le câblage et la variante du module physique séparément.

Les références sont placées sur la sérigraphie avant quand un espace lisible est disponible à proximité. Les références sans place restent sur `F.Fab` et sont listées dans `NOTICE.txt`.

## Modifier le routage puis le récupérer

1. Exporter **Dossier de conception** et ouvrir `board.kicad_pro` dans KiCad.
2. Router dans l’éditeur PCB en conservant les composants, leurs faces, positions, rotations, pastilles, connexions, contour et perçages.
3. Utiliser des segments rectilignes et des vias traversants F.Cu/B.Cu. Retirer les zones de cuivre et convertir les arcs avant cet échange. Conserver la zone d’exclusion de l’antenne sur l’empreinte ESP32-DevKitC V4.
4. Dans Gen Electronic, ouvrir **Exporter → Récupérer un routage KiCad** et choisir le `.kicad_pcb`.
5. Examiner l’aperçu, le nombre de pistes/vias et les diagnostics, puis appliquer la proposition. Le cuivre existant est remplacé en une seule transaction annulable.
6. Relancer les contrôles et le DRC natif avant toute fabrication.

Le retour accepte les noms des anciens dossiers sans préfixe et ceux des dossiers actuels. Il vérifie les références, les réseaux de chaque pastille, leurs types, tailles, orientations, perçages et couches, les deux faces de cuivre, l’épaisseur, le contour rectangulaire et les quatre trous de fixation. Les changements incompatibles sont refusés avant modification. Les entrées sont des données S-expression bornées : 16 Mo, profondeur 64 et 300 000 éléments. Un fichier n’exécute aucune directive ou script.

L’aperçu est gardé côté Rust et associé à la révision courante. Si le projet change entre l’analyse et l’application, l’application est refusée. Un nom de fichier identique ne suffit donc pas à autoriser un retour sur une implantation différente. Le schéma, le firmware et les modèles électriques ne sont pas importés depuis ce fichier PCB.

Le retour reconnaît la [zone d’exclusion KiCad](https://dev-docs.kicad.org/en/file-formats/sexpr-intro/) du DevKitC, sans cuivre, avec ses quatre sommets, ses deux faces et ses interdictions de pistes, vias, pastilles et remplissages. Elle accompagne les rotations de l’empreinte. Une ancienne carte sans cette zone reste lisible. Le contrôle interne signale le cuivre sous l’antenne. Le DRC de fabrication de KiCad contrôle l’exclusion sur la carte exportée.

L’import d’un projet KiCad arbitraire, des zones de cuivre, des arcs, des couches internes, du placement modifié et de schémas externes reste à développer. Ce parcours est un échange de cuivre sur un projet exporté par l’atelier.

## Vérifier avec le vrai moteur

Avec `kicad-cli` installé ou configuré par `GEN_KICAD_CLI`, **Vérifier le schéma KiCad** exporte une copie locale et utilise `sch export netlist --format kicadsexpr`. L’adaptateur compare la netlist effectivement relue avec chaque référence, empreinte associée et broche connectée du document. Il refuse une connexion perdue, fusionnée, fragmentée ou supplémentaire. Cette comparaison ne remplace pas l’ERC ni la qualification des empreintes.

`npm run verify:native` prépare ce parcours sur les six gabarits et une rotation de symbole, ainsi que le DRC et les Gerber d’un banc résistif. KiCad CLI 9.0.8 a relu ces schémas, y compris le symbole tourné. Le banc résistif a produit quinze Gerber et un fichier de perçage après ERC et DRC. Le dossier contient la bibliothèque des empreintes et les trous NPTH. `qualification.json` expose séparément les preuves électriques et celles des empreintes. L’assemblage et la mesure d’une carte fabriquée restent à qualifier.

Références : [format du schéma](https://dev-docs.kicad.org/en/file-formats/sexpr-schematic/), [format des symboles](https://dev-docs.kicad.org/en/file-formats/sexpr-symbol-lib/), [CLI KiCad 9](https://docs.kicad.org/9.0/en/cli/cli.html).

## Du placement à la fabrication

Dans **Schéma**, utilisez **Aperçu PCB → Comparer** pour évaluer ensemble les déplacements et le cuivre. Le mode **Routage seul** maintient les positions. Par défaut, le routeur complète les branches manquantes et garde les pistes et vias existants. L’option **Recalculer entièrement** propose un remplacement à valider. Le retour depuis KiCad reste une opération de remplacement du cuivre. Voir le [guide du placement et du routage](pcb-layout.md).

`npm run verify:pcb` exerce le parcours complet des 15 exemples. Le programme contrôle les rapports KiCad des 19 cartes et vérifie que chaque dossier contient les sorties de fabrication. Le DRC inclut la concordance avec le schéma et l’ensemble des erreurs de pistes (`--schematic-parity --all-track-errors`).

Le dossier de conception inclut **board-positions.csv**, avec les centres d’empreintes en millimètres depuis le coin supérieur gauche, X vers la droite, Y vers le bas, rotation horaire, sur la face supérieure. Il accompagne le PCB KiCad et la nomenclature. Vérifiez les empreintes des références réellement commandées. La commande de fabrication existante demande le DRC natif KiCad avant de produire les Gerber, les perçages et le fichier de placement de production.
