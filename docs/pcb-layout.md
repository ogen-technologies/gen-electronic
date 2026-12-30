# Placer et router une carte

Dans **Carte → Schéma**, ouvrez le projet de démonstration ou partez d’un exemple. Le panneau **Aperçu PCB** en haut à droite montre une proposition pour la carte active. Repliez-le avec le chevron pour dégager le dessin. L’atelier mémorise ce choix sur le poste.

## Du schéma au cuivre

1. Choisissez **Connecter les broches** ou appuyez sur `W`. Cliquez sur deux broches pour les relier. Dans cet outil, `Alt + clic` déconnecte une broche.
2. Attendez la fin du calcul dans **Aperçu PCB**. Le compteur concerne la proposition. Les pistes de la carte ouverte restent inchangées. Déplacer un symbole seul conserve les positions physiques.
3. Cliquez sur la miniature ou sur l’icône d’agrandissement. La comparaison plein écran affiche la carte actuelle à gauche et la proposition à droite. La recherche globale `Ctrl/Cmd + K` permet aussi d’ouvrir **Optimiser le placement et le routage**.
4. En **2D**, isolez une face avec **Couches affichées**. Les pistes avant sont dorées et les pistes arrière bleues. Les deux dessins partagent le même point de vue du dessus. En **3D**, faites pivoter une carte ou sélectionnez **Dessous** pour examiner le revers. Les deux caméras restent synchronisées. La comparaison 2D fonctionne également sans WebGL.
5. Cliquez sur un composant ou choisissez une empreinte modifiée pour la repérer des deux côtés. Les déplacements indiquent la distance entre les deux origines et la rotation finale. **À relier** affiche uniquement les liaisons manquantes.
6. Lisez les erreurs et les réseaux à terminer. **Ignorer** écarte la proposition jusqu’à une nouvelle modification ou un recalcul. **Appliquer cette proposition** enregistre l’ensemble des changements dans une seule opération. `Ctrl/Cmd + Z` restaure la carte précédente.

Sur le schéma et son export SVG, un point plein marque la jonction d’au moins trois branches d’un même réseau. Un croisement entre réseaux différents reste sans point. Deux broches peuvent aussi être reliées par le nom du réseau, affiché près de chaque broche.

Si la carte ne contient encore aucun réseau nommé `GND` ou `0`, le premier nouveau réseau relié à une broche `GND` ou au retour continu d’une source, d’une batterie ou d’un pont redresseur reçoit le nom `GND`. Cette convention donne une référence au simulateur. Elle conserve les noms existants et laisse les retours distincts séparés. Pour renommer un réseau, sélectionnez sa pièce et ouvrez **Propriétés → Broches et réseaux**. Voir aussi [l’essai du DevKitC alimenté par USB](simulation-laboratory.md#comparer-un-banc-alimenté-par-le-devkitc).

La molette zoome sous le pointeur. Maintenez le bouton du milieu pour déplacer la vue. Utilisez **Ajuster la carte** dans l’éditeur ou **Recadrer les deux cartes** dans la comparaison pour retrouver le cadrage initial.

## Choisir les changements autorisés

| Mode | Ce qui peut changer après validation |
| --- | --- |
| Placement et routage | Positions et rotations libres, nouvelles pistes et nouveaux vias |
| Placement seul | Positions et rotations libres. Les pistes et vias restent identiques. La longueur des liaisons directes additionne les distances à vol d’oiseau entre les pastilles qui restent à relier. |
| Routage seul | Pistes et vias. Toutes les empreintes gardent leur position et leur rotation. |

Sur le PCB et en 3D, **Optimiser le placement** et **Router automatiquement** ouvrent respectivement les deux derniers modes. Le sélecteur du comparateur donne accès aux trois modes.

### Verrouiller un composant

Lors d’un ajout depuis la bibliothèque, l’atelier cherche un bord libre pour les borniers, barrettes, connecteurs de câblage et modules DevKitC ou Pico. Il tourne la pièce pour orienter vers l’extérieur les entrées de fil et les prises USB représentées dans les modèles. Il tient compte des trous de fixation et du cuivre déjà présent. Si les bords sont occupés, il cherche un emplacement à l’intérieur. Vérifiez le passage du câble et l’accès à la fiche dans votre boîtier. Les positions des pièces déjà présentes et celles demandées explicitement restent inchangées.

Les connecteurs, alimentations et microcontrôleurs sont fixes par défaut. Sélectionnez une pièce puis cochez ou décochez **Propriétés → Fixer sur le PCB**. Le choix reste enregistré dans le projet. **Rétablir le réglage par défaut** réactive la règle liée à la famille. Le verrouillage porte sur l’optimisation et laisse la main à l’édition manuelle.

Le cuivre existant est conservé par défaut. Une empreinte dont une pastille touche directement une piste ou un via de son réseau reste immobile, même si sa case est décochée. Les composants qui partagent le nom du réseau sans le toucher physiquement peuvent encore bouger.

**Recalculer entièrement** permet de comparer un nouveau routage en repartant sans pistes ni vias sur la carte active. Les verrouillages restent actifs. En placement seul, cette option passe au mode combiné. Utilisez **Conserver le cuivre** pour revenir au calcul incrémental. Fermer le comparateur abandonne le remplacement proposé. Le remplacement effectif exige une application explicite.

En édition manuelle, si un déplacement, une rotation, une suppression ou une déconnexion doit retirer du cuivre, l’atelier annonce le nombre de pistes et de vias touchés. **Conserver la carte** annule le geste. Après confirmation, seules les portions concernées sont retirées. Si le réseau lui-même disparaît, son cuivre est retiré. Le contrôle signale les îlots de pistes qui ne rejoignent plus aucune pastille.

### Reprendre un ancien projet

Ouvrir un fichier existant conserve ses positions, ses liaisons et son cuivre. Une pièce sans réglage de verrouillage explicite suit le réglage de sa famille. Commencez par lire **Contrôles**. Si deux boîtiers se chevauchent et que les deux pièces sont déjà reliées à du cuivre, le mode de conservation bloque leur déplacement. Pour réorganiser la carte, ouvrez **Comparer**, choisissez **Placement et routage** puis **Recalculer entièrement**. Vérifiez aussi les pièces fixes et la zone d’antenne avant de valider.

Sur les 15 exemples enregistrés avec l’ancienne version 1.0.0 (révision `1cd8fba`), la réouverture et le mode de conservation ont gardé les 277 pistes existantes. Le contrôle a relevé dix chevauchements répartis sur quatre cartes. Le recalcul complet a résolu ces conflits avec les verrouillages par défaut. KiCad a validé les 19 cartes recalculées, y compris les quatre projets à deux cartes.

### Inspecter et réparer une branche

1. Dans **Carte → PCB**, cliquez sur **Cuivre** ou sur une piste. Les boîtiers passent en pointillés pour laisser apparaître les trajets sous les composants.
2. Affichez les deux faces, l’avant ou l’arrière. Cliquez sur un trajet ou choisissez-le dans **Piste ou via**. Le trajet sélectionné est blanc. Le reste du réseau garde ses couleurs et les autres réseaux deviennent discrets.
3. Vérifiez le nom du réseau et les dimensions en millimètres. **Retirer** cible uniquement la piste complète ou le via sélectionné. **Conserver la carte** annule le retrait. **Échap** quitte l’inspection.
4. Après un retrait, affichez les **Connexions** pour voir les liaisons manquantes. Lancez **Router automatiquement**, comparez les deux cartes et appliquez si le résultat convient. Le routeur garde les autres pistes et vias par défaut. `Ctrl/Cmd + Z` annule la dernière opération.

Des cercles orange repèrent les extrémités libres et les vias incomplets. **Cuivre à vérifier** parcourt les pistes et vias concernés sur les faces affichées. Dans la comparaison 2D, activez **À relier** pour retrouver ces repères. Un réseau peut avoir toutes ses broches connectées et garder une branche inutile. Le routeur tente de réutiliser les tronçons proches d’une liaison manquante. Les tronçons restants sont signalés et restent disponibles pour une inspection ou un retrait manuel. Si deux pistes d’un même réseau se terminent au même endroit sur des faces opposées, le routeur peut rétablir uniquement le via lorsque l’espace le permet.

Une empreinte peut aussi empiéter sur sa voisine par une pastille qui dépasse du boîtier. Si le contrôle signale **Empreintes trop proches**, vérifiez les deux références. Utilisez le mode combiné si la pièce peut être déplacée. Le routage seul conserve la position en conflit.

### Terminer une piste à la main

Choisissez **Tracer une piste**, la couche initiale et la largeur. Cliquez sur une pastille puis survolez une autre pastille du même réseau. Le tracé se cale sur le centre réel de la pastille, même hors grille. Sur un trajet direct, l’aperçu indique le coude à 45° que le clic va enregistrer. Vous pouvez aussi imposer des points de passage en cliquant sur la carte. Chaque `Maj + clic` place un via et change de face. L’indication au-dessus des outils rappelle la broche de départ et la face active. `Échap` ou le clic droit annule le tracé en cours.

### Antenne du DevKitC

Sur l’empreinte ESP32-DevKitC V4 de l’atelier, le rectangle hachuré correspond au support d’antenne dessiné en 3D. Le routeur réserve sa projection de 18 × 10 mm sur les deux faces avec la marge de la carte. Cette convention géométrique est propre au modèle. Une piste ou un via déjà présent sous l’antenne déclenche un avertissement. Le mode de conservation laisse ce cuivre en place. Vérifiez le nouveau trajet en mode **Recalculer entièrement** avant de l’appliquer.

Vérifiez la [variante du module DevKitC](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32/esp32-devkitc/user_guide.html), l’accès au connecteur et l’environnement réel de l’antenne. L’atelier ne qualifie pas les performances radio, la découpe du support ou le dégagement du boîtier. Consultez les [recommandations d’implantation d’Espressif](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32/pcb-layout-design.html).

## Comprendre un résultat incomplet

Un réseau est relié lorsque toutes ses pastilles appartiennent au même ensemble conducteur. Un croisement entre faces ne crée aucune connexion. Une pastille traversante ou un via assure le changement de face. Pour rejoindre une pastille CMS depuis la face arrière en routage manuel, placez un via avec `Maj + clic` pour revenir en face avant.

Une carte peut garder des liaisons à terminer. Vérifiez la liste des réseaux, les dégagements, les composants fixes et les dimensions de la carte. Pour reprendre une branche, terminez-la à la main ou ouvrez le mode routage seul. Une erreur bloquante ou la perte d’une liaison déjà établie empêche l’application. Une proposition sans changement est aussi désactivée.

Sur une carte dense, fixez d’abord les éléments dont la position dépend du boîtier. Laissez au mode **Placement et routage** le choix de l’orientation des autres pièces. Il essaie de rapprocher les condensateurs de découplage des broches d’alimentation correspondantes et d’aligner les étages de commande sur leurs charges. Si une liaison reste bloquée, il peut essayer une autre implantation avec de la place pour deux pistes entre les empreintes.

La distance minimale entre le cuivre et le bord usiné est de **0,5 mm**, ou l’écartement du projet s’il est supérieur. Cette distance se mesure depuis l’extérieur de la piste, de la pastille ou du via. Une carte ancienne peut donc présenter une erreur de bord à sa réouverture. Avant la génération des Gerber, supprimez aussi les extrémités libres, les éléments isolés et les segments de longueur nulle.

La recherche est déterministe et bornée. Le placement accepte 256 composants. Au-delà, le mode combiné indique qu’il calcule seulement le routage. Le contrôle interactif et le routeur acceptent jusqu’à 512 composants, 2 000 segments de piste et 2 000 vias. L’atelier traite deux faces cuivre et des vias traversants. Il ne calcule ni plans de masse, ni impédances contrôlées, ni appairage de longueurs. Les largeurs proposées dépendent de la classe du réseau et de la largeur minimale du projet. Elles restent à dimensionner pour le procédé, l’intensité, la chute de tension et l’échauffement réels.

## Reproduire les vérifications

```sh
node scripts/cargo.mjs test --locked --test pcb --test pcb_layout
npm run verify:pcb
```

La première commande exerce le moteur interne, notamment sur une ligne commune à 256 composants dont certaines pistes sont retirées puis réparées. La seconde utilise `kicad-cli` dans le PATH ou à l’emplacement indiqué par `GEN_KICAD_CLI`. Elle crée des projets temporaires, applique les propositions et contrôle les schémas, le DRC, la concordance schéma/PCB et la production locale des Gerber et perçages. Pour conserver le détail des deux modes par carte, définissez `GEN_PCB_EVIDENCE` avec le dossier de destination. Une campagne réussie y écrit `pcb.json`. Les fichiers de fabrication temporaires sont supprimés à la fin du contrôle.

L’option `npm run verify:pcb -- --repairs` ajoute une campagne plus longue. Elle déplace une pièce à la fois sur les 11 exemples à une carte, à la première position sans conflit parmi des cibles prédéfinies. Le test exige la conservation à l’identique des pistes et vias restants après le geste, le maintien de la nouvelle position et un rapport KiCad sans défaut pour chaque réparation. Le tableau `repairs` dans `pcb.json` contient les positions et les mesures de ces essais.

L’option `--copper` retire, sur une copie de la carte optimisée, une piste ou un via à la fois. Chaque pièce de cuivre est ainsi supprimée puis réparée isolément. L’essai vérifie l’absence de toute modification des autres éléments et la concordance du PCB avec le schéma. Les résultats vont dans le tableau `removals`. Pour tout exécuter, lancez `npm run verify:pcb -- --repairs --copper`.

Un essai distinct tourne l’ESP32 à 37° et vérifie que KiCad accepte la carte routée. Il ajoute ensuite une piste sous l’antenne sur chaque face et exige que KiCad signale les deux intrusions. Cette carte de contrôle est exclue des totaux.

Trois contrôles complémentaires partent chacun d’une carte vierge de 80 × 42 mm. Ils ajoutent un DevKitC et une résistance CMS, puis utilisent tour à tour les broches de masse 14, 20 et 26 du modèle. Chaque proposition place le module à 90°, prise USB vers le bord gauche, et relie les deux réseaux avec deux pistes et aucun via. Ces cas figurent dans `usbBoards`, en dehors des totaux des exemples.

Sur les 15 exemples de `tests/native/pcb.mjs`, les quatre machines incluent chacune une carte de commande et une carte de puissance. Les totaux portent sur 19 cartes, avec des modèles de cartes réutilisés entre machines. Le test démarre avec les implantations générées sans cuivre et les verrouillages par défaut.

| Indicateur | Routage seul | Placement et routage |
| --- | ---: | ---: |
| Réseaux entièrement reliés | 153 sur 153 | 153 sur 153 |
| Longueur totale des pistes | 14 592,6 mm | 9 309,0 mm |
| Vias | 85 | 28 |

Les 90 essais de réparation partent chacun d’une copie de la carte optimisée. Ils ont rétabli au total 362 liaisons et résorbé 238 extrémités libres ou vias incomplets. Les 2 003 pistes et 159 vias présents après les déplacements sont restés identiques dans les propositions appliquées. Ces valeurs additionnent les essais et comptent plusieurs fois les éléments communs aux copies.

Les 214 essais de retrait isolé portent sur les 202 pistes et 12 vias des 11 exemples à une carte. Les 214 réparations ont conservé le reste du cuivre. Dans chacun des 12 cas de via manquant, le routeur a ajouté un seul via sans ajouter de piste.

## Cartes denses créées depuis un projet vide

Avec KiCad CLI et ngspice disponibles, lancez `npm run verify:pcb:dense`. Les variables `GEN_KICAD_CLI` et `GEN_NGSPICE` permettent de désigner les exécutables. Le script construit les six cartes par les commandes de l’éditeur, verrouille les commandes et voyants de façade, crée les réseaux, applique le placement et le routage, puis enregistre et rouvre les projets. Il vérifie qu’un nouveau routage sur ces positions reproduit exactement les pistes et vias. Chaque carte passe ensuite par la simulation, la comparaison de la netlist, le contrôle des erreurs ERC, le DRC avec concordance schéma/PCB et les exports Gerber et perçage.

| Projet | Composants | Réseaux reliés | Pistes | Longueur | Vias |
| --- | ---: | ---: | ---: | ---: | ---: |
| `timer-3` | 26 | 17/17 | 57 | 300,6 mm | 4 |
| `timer-6` | 50 | 32/32 | 123 | 606,4 mm | 19 |
| `mos-8` | 51 | 34/34 | 96 | 941,3 mm | 6 |
| `mos-16` | 100 | 66/66 | 202 | 2 244,3 mm | 24 |
| `mixed-8` | 123 | 74/74 | 318 | 2 480,9 mm | 76 |
| `mos-24` | 149 | 98/98 | 316 | 3 278,0 mm | 50 |

Les cartes `mos` alimentées sous 5 V comportent de 8 à 24 sorties commandées par interrupteurs DIP. Les deux moteurs simulent 10 ms. L’écart maximal observé sur le courant final des LED est de 0,051 mA. L’essai à 8 voies inverse aussi les huit interrupteurs et contrôle les nouveaux états. Les cartes avec temporisateurs 555 utilisent le modèle dynamique du moteur interactif sur 240 ms avec un pas maximal de 50 µs. La carte mixte associe huit 555, huit MOSFET et seize LED. Le test exige plusieurs fronts sur chaque sortie active et contrôle l’extinction des voies inhibées.

Le calcul électrique utilise le schéma et les modèles déclarés. Le routage ne produit pas de modèle parasite extrait des pistes. La mise sous tension modélise un échelon de 5 V sur des condensateurs initialement déchargés. Sur la carte mixte, les neuf capacités d’alimentation à 0,1 Ω de résistance série chacune et la source à 0,05 Ω expliquent le pic calculé à l’instant initial, environ 81,8 A. Le courant de la source vaut 49,85 mA à 240 ms. La montée réelle de la source et sa limitation de courant restent à caractériser.

Les fichiers temporaires sont supprimés après chaque carte. Pour garder les six projets ouvrables et `pcb-dense.json`, définissez `GEN_PCB_EVIDENCE` avec un dossier de sortie vide. L’option `--fabrication` y conserve aussi les dossiers KiCad, les nomenclatures, les rapports, les fichiers de fabrication et les mesures interactives `simulation.csv` en secondes, volts et ampères. Exemple sous Linux ou macOS avec un dossier local ignoré par Git.

```sh
GEN_PCB_EVIDENCE=release/pcb-validation npm run verify:pcb:dense -- --fabrication
```

Sur ces cartes optimisées, KiCad CLI 9.0.8 a produit des rapports DRC sans violation, sans connexion ouverte et sans écart entre schéma et PCB. Ces essais logiciels ne qualifient ni les composants achetés ni une carte physique. Vérifiez les empreintes, les dimensions mécaniques et les règles de votre fabricant. Voir [Échanger avec KiCad](ecad-exchange.md) et [Architecture](architecture.md#optimisation-du-placement).
