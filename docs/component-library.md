# Bibliothèque de composants : analyse, recherche et extension

Le catalogue embarqué compte 900 définitions. Il comprend les 896 composants de base, l’interface industrielle et trois profils de référence pour la résistance Vishay CRCW0603, la pile Energizer E91 et le motoréducteur Pololu 998. Les projets conservent une copie des profils utilisés.

## Rôle du projet et frontières

Gen Electronic est un atelier électronique local pour composer un circuit, éditer ses connexions et son schéma, implanter ses composants sur un PCB en 2D/3D, simuler son comportement électrique et thermique et exporter vers KiCad. Il ne calcule pas les champs électromagnétiques en 3D et ne qualifie pas automatiquement des composants réels.

- **Rust** porte le document, les commandes transactionnelles, les validations, les symboles et les calculs. `gen-domain` reste indépendant d’Electron et du système de fichiers.
- **Electron** compose la fenêtre Linux et transporte les appels en stdio vers `gen-host`. La bibliothèque reste embarquée et disponible hors ligne, partagée avec Tauri et le mode navigateur.
- **React/Zustand** affiche les définitions et envoie les commandes au domaine. La recherche est indexée lorsque le catalogue change ; l’affichage progresse par lots de 100 références.
- **Three.js** représente les corps et contacts par géométrie procédurale. Les piles cylindriques, boutons et blocs ainsi que les commandes ont une représentation dédiée, sans ressource distante, avec la libération des ressources de la scène existante.
- **KiCad/SPICE** reçoivent les mêmes broches, valeurs et symboles que le document. Un modèle dynamique indisponible dans SPICE est refusé explicitement.

L’audit initial a identifié des passifs et composants actifs génériques déjà fonctionnels, mais aucune pile, un seul interrupteur SPST et peu de formats. Plusieurs tests et documents supposaient encore exactement 111 références.

## Inventaire

| Famille                           | Couverture                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Résistances axiales               | E24 complète, 1 Ω à 9,1 MΩ, ¼ W ; références initiales conservées                                                             |
| Résistances CMS                   | E12, 10 Ω à 820 kΩ, formats impériaux 0603/0805/1206 et puissances distinctes ; shunts 2512 de 1 mΩ à 470 mΩ                  |
| Résistances de puissance          | 1/5/10 W, charges et faibles valeurs usuelles                                                                                 |
| Condensateurs                     | C0G/X7R, MLCC 0603/0805/1206, électrolytiques 16/25/50 V, film et EDLC 0,1 à 25 F                                             |
| Magnétiques et capteurs résistifs | Inductances 1 µH à 10 mH, NTC B3435/B3950, LDR à éclairement réglable                                                         |
| Semi-conducteurs                  | Signal/redressement/Schottky, 21 Zener de 2,4 à 33 V, NPN/PNP, MOSFET N, régulateurs linéaires et bucks moyens                |
| Électromécanique                  | Relais SPDT 3/5/12/24 V et moteurs DC 3/6/12/24 V                                                                             |
| Commandes                         | NO/NF, tactiles quatre broches, SPST/SPDT/DPST/DPDT, DIP 2/4/8 voies, rotatifs 1P3T/1P6T, dix potentiomètres                  |
| Connecteurs                       | Barrettes simples/doubles, embases femelles, borniers 3,5/5,08 mm, PH 2,00 mm, XH 2,50 mm, raccordements et supports de piles |
| Implantation seule | Capteur I²C générique, écran OLED générique et Raspberry Pi Pico RP2040 |
| Circuits identifiés | ADS1115, INA219, DS3231, BME280, SN74HC595 et modules correspondants. Quartz à branche motionnelle RLC. |

Le catalogue inclut 49 piles et accumulateurs, 56 connecteurs passifs et trois références réservées à l’implantation. L’ESP32 dispose du banc GPIO et de l’exécution de firmware.

## Sources et décisions

Le registre [`data/catalog/sources.json`](../data/catalog/sources.json) conserve les sources primaires, la date de revue et leur périmètre. Le champ `source` des nouvelles définitions conserve les identifiants et URL ; ces informations voyagent avec le projet portable. Les fiches ne sont pas redistribuées. CC0 concerne les définitions et géométries originales, pas les documents liés.

- [Vishay, séries E](https://www.vishay.com/docs/28372/e-series.pdf) documente les valeurs normalisées ; [D/CRCW e3](https://www.vishay.com/docs/20035/dcrcwe3.pdf) documente formats et puissances CMS. Le cuivre et les modèles thermiques restent génériques.
- [Energizer E91](https://data.energizer.com/pdfs/E91_Max_NA.pdf) distingue tension nominale, résistance interne neuve et capacité variant avec le drain. [E92](https://data.energizer.com/pdfs/e92_ap.pdf), [522](https://data.energizer.com/pdfs/522.pdf), [123](https://data.energizer.com/pdfs/123.pdf), [LR44](https://energizer.com/wp-content/uploads/2024/09/a76z-.pdf) et [SR44](https://data.energizer.com/pdfs/357.pdf) documentent d’autres formats et conditions.
- [Panasonic, lithium primaire](https://energy.panasonic.com/dam/master/pdf/en/material/lithium/Introduction_of_primary_lthium_batteries_EN_240701.pdf) documente les boutons CR. CR2032 : 3 V, 225 mAh, 20 × 3,2 mm ; capacité donnée à faible drain avec arrêt à 2 V, sans garantie pour toute charge.
- [Panasonic BK-3MCC](https://panasonic.jp/battery/products/BK-3MCC_12/spec.html), [Murata cylindriques](https://www.murata.com/en-us/products/batteries/cylindrical), [Saft LS14500](https://saft4u.saft.com/en/download_file/738dfd7b-3131-4e31-8924-401cd9a36bbc/English), [Rayovac zinc-air](https://rayovac.com/wp-content/uploads/2023/06/rov_premium_size_675.pdf) et [Yuasa NP7-12](https://www.yuasa.com/uk/np7-12) distinguent NiMH, Li-ion/LFP, Li-SOCl₂, zinc-air et plomb.
- [TI SLUAAR3](https://www.ti.com/lit/an/sluaar3/sluaar3.pdf) explique comptage coulombique, OCV et limites des estimations. La courbe OCV/SOC du catalogue reste une approximation originale.
- [Omron D2F](https://omronfs.omron.com/en_US/ecb/products/pdf/en-d2f.pdf), [C&K 7000](https://www.littelfuse.com/products/switches/toggle-switches/7000), [PTS645](https://www.ckswitches.com/media/1471/pts645.pdf) et [BPA](https://www.littelfuse.com/assetdocs/littelfuse-ck-dip-bpa-series-datasheet?assetguid=24004277-dde4-425d-ba82-fa9cbf591137) documentent contacts et familles de commandes ; dimensions et numérotation des modèles sont génériques.
- [JST PH](https://www.jst-mfg.com/product/pdf/eng/ePH.pdf) et [XH](https://www.jst-mfg.com/product/pdf/eng/eXH.pdf) évitent la confusion entre XH **2,50 mm** et barrette **2,54 mm**.

La résistance interne **DC** d’une pile n’est pas assimilée à une impédance **AC** mesurée à 40 Hz ou 1 kHz. Les paramètres DC non mesurés et les thermiques sont explicitement estimés. Les capacités des profils salins, NiCd, LiPo et de plusieurs formats secondaires sont des hypothèses de travail, pas des spécifications certifiées.

## Piles et accumulateurs

**30 piles primaires** : alcalines AAAA/AAA/AA/C/D/A23/9 V, salines AAA/AA/C/D/9 V, onze boutons CR, CR123A, CR2, LR44, SR44, zinc-air 675 et Li-SOCl₂ ½ AA/AA.

**18 accumulateurs/batteries** : NiMH AAA/AA/C/D/PP3 8,4 V, NiCd AA, Li-ion 14500/16340/18650/21700/26650, LiPo 1S 500/1000/2000 mAh, LiFePO₄ 18650/26650 et plomb AGM 6 V/12 V.

AA alcaline 1,5 V, AA NiMH 1,2 V et Li-ion 14500 3,6 V restent distincts. PP3 NiMH sept éléments vaut 8,4 V nominaux et n’hérite pas d’une source fixe 9 V.

Chaque cellule possède `1 = +`, `2 = −`, le préfixe **BT**, une capacité, une résistance interne et un SOC initial. La capacité est en **coulombs** : `1 Ah = 3600 C`, `1 mAh = 3,6 C`. Noms et descriptions donnent aussi les mAh.

Le modèle interpole `E(0) = emptyVoltage`, `E(0,5) = nominalVoltage`, `E(1) = fullVoltage`. Avec `I` positif en décharge et `Q` en coulombs :

```text
Vbornes = E(SOCnouveau) − Rinterne × I
SOCnouveau = SOCprécédent − I × dt / Q
Pthermique = I² × Rinterne
```

Les deux relations sont résolues implicitement, y compris si un pas traverse 50 %. L’état est validé après convergence ; Newton ne multiplie pas la décharge. L’inspecteur affiche le SOC au curseur de simulation. Chaque run repart du SOC initial du document.

Le domaine impose `0 < emptyVoltage ≤ nominalVoltage ≤ fullVoltage`, capacité et résistance positives, et `0 ≤ SOCinitial ≤ 1`. Recharge forcée de pile primaire, surcharge ou épuisement arrêtent l’analyse avec le composant et l’instant concernés. **Aucun BMS, chargeur ou dispositif physique de coupure n’est inventé.** Réduire la fenêtre ou adapter le circuit est nécessaire.

Vieillissement, auto-décharge, relaxation, passivation Li-SOCl₂, diffusion d’oxygène zinc-air, Peukert et emballement thermique sont exclus. La pleine tension est une OCV estimée, pas une consigne de chargeur. Le plateau LFP est grossièrement approché. Une capacité commerciale ne garantit pas l’autonomie calculée sous une charge quelconque.

SPICE/ngspice refuse ce modèle dynamique plutôt que de le remplacer par une source infinie. L’export conserve le projet, le PCB et le symbole et signale l’omission de la netlist SPICE.

## Interrupteurs et commandes

Les propriétés offrent **Ouvert/Fermé**, **NF/NO**, **Coupure centrale** ou **Position 1…N**. Rust rejette les positions fractionnaires. La position reste fixe pendant le run ; « momentané » décrit le mécanisme, sans simuler un doigt, un aimant ou le firmware.

| Composant                                     | Connexions du modèle                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| SPST, NO/NF, reed, clé, inclinaison, arrêt NF | Deux bornes A/B, résistance ouverte ou fermée                                |
| Tactile quatre broches                        | `1/2 A1/A2` reliées ; `3/4 B1/B2` reliées ; l’appui ferme A/B                |
| SPDT                                          | `1 COM`, `2 NO`, `3 NC` ; 0 = COM/NC, 1 = COM/NO, éventuellement 2 = ouverts |
| DPDT                                          | Pôles `1/2/3` et `4/5/6` ; même commande, aucune liaison entre pôles         |
| DPST                                          | Paires `1/2` et `3/4` commandées ensemble, isolées                           |
| DIP N voies                                   | `Ai/Bi` selon `closedi` ; indices `i` et `2N + 1 − i`                        |
| Rotatif                                       | `1 COM` vers la borne `position + 1`                                         |
| Potentiomètre                                 | `1 A`, `2 curseur`, `3 B` ; deux segments, curseur chargé                    |

Les bornes inutilisées et voies libres restent des nœuds internes. Elles ne deviennent pas une masse cachée ; les réseaux externes flottants restent rejetés. Les nœuds internes entrent dans la limite de 160 nœuds.

Le courant affiché d’un commutateur multipolaire est celui du premier pôle/voie ; la puissance regroupe ses contacts. Le tactile mesure le courant A/B, même avec les broches doublées. Le potentiomètre affiche le courant fourni par le curseur et sa tension par rapport à B.

Rebond, arc et usure sont exclus. L’arrêt NF reste une représentation pédagogique du contact. Les réseaux statiques sont exportables vers SPICE, avec séparation des pôles.

## Entretien et validation

`scripts/catalog/` sépare familles, constructeurs de définitions et provenance. `scripts/extend-catalog.mjs` conserve les identifiants historiques et applique les extensions de façon idempotente :

```sh
node scripts/extend-catalog.mjs
node scripts/extend-catalog.mjs --check
npm run contracts
node scripts/cargo.mjs test --locked --workspace
node --experimental-strip-types --test --test-isolation=none tests/catalog.test.mjs
```

Les tests couvrent toutes les définitions et instances initiales, identifiants, symboles, unités, provenance et génération. Les batteries sont comparées à une solution exponentielle indépendante et à un bilan coulombique. Contacts et Jacobiennes sont vérifiés par circuits réels et différences finies. Node utilise le vrai runtime Rust pour simulation, export et réouverture. Playwright couvre recherche, pagination, insertion et réglage/annulation d’un DPDT.

Les corps procéduraux et dimensions des cellules ne qualifient pas pastilles, perçages ou supports. Les CMS conservent le suffixe `-smd` attendu par l’export. Avant fabrication, contrôler ou remplacer les empreintes et effectuer le DRC natif.


## Inventaire par référence

Après `npm run build:core`, `npm run verify:catalog` exporte les modèles réellement servis par le moteur dans `.tooling/catalogue`. Avec `-- --host <moteur> --out <dossier>` on peut contrôler un moteur livré. Le CSV indique pour chaque référence le modèle électrique, le boîtier et l’origine des données. Le JSON détaille les valeurs, unités, conditions, domaines qualifiés et l’empreinte du binaire. Une donnée de fiche couvre la grandeur citée. Un module peut ainsi reprendre les registres de sa puce tout en conservant une implantation estimée. La série IEC 60063 justifie uniquement la valeur préférentielle. [Séries E, Vishay](https://www.vishay.com/docs/28372/e-series.pdf)
