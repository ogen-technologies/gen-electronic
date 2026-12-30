# Laboratoire, rendu 3D et ESP32 — 0.3.0

## Utilisation

Dans **Banc d’essai**, **Durée de l’essai** fixe le temps simulé auquel le laboratoire affiche **Terminé · durée atteinte**. Les nouveaux projets démarrent avec une température ambiante de **19 °C**. Avant le lancement, ce réglage est enregistré dans le projet. Pendant l’essai, il agit sur la simulation en cours. À puissance constante, la température d’un composant peut continuer à monter pendant tout un essai court avant de se stabiliser. L’onglet **Événements** signale les dépassements de la température admissible du modèle.

**Simuler → Laboratoire** ouvre un essai indépendant du document. Pause/reprise, pas de 1 ms, arrêt et réinitialisation contrôlent réellement son avancement. La vitesse demandée est un plafond ; le rapport effectif indique si le calcul suit. La modification structurelle du circuit est verrouillée pendant l’essai, y compris côté Rust. Arrêter permet de reprendre l’édition.

Sélectionner une pièce puis ouvrir **Banc d’essai** : modifier ses paramètres, la température ambiante ou injecter un défaut sur cette pièce. Ces interventions ne changent pas les valeurs nominales du document. Les sources acceptent un signal continu, sinusoïdal ou impulsionnel ; l’API et la recette acceptent aussi une forme PWL. Les réglages PWM de banc sont séparés du programme ESP32.

L’oscilloscope accepte huit sondes de branche ou tensions différentielles. Les sondes peuvent être ajoutées pendant l’essai ; une nouvelle sonde n’invente pas son passé. Le graphique conserve les extrema par colonne lors de la réduction d’affichage. Les statistiques min/max/moyenne/RMS sont intégrées sur les points de la fenêtre demandée. Cliquer place A, Maj+clic place B ; Δt et 1/Δt sont affichés. Le curseur de relecture affiche sur la carte les dernières trames conservées, sans rembobiner le calcul.

CSV et VCD exportent les points bruts des sondes dans la fenêtre, indépendamment de leur réduction d’affichage. VCD utilise des variables `real` et une base de 1 ns. Un export est limité à 100 000 points ; réduire la fenêtre si ce budget est atteint. Les traces de session sont bornées à deux millions de points, les événements/interventions à 2 048 et les trames de relecture à 600.

**Enregistrer la recette** conserve profils physiques, sondes, liaison firmware, vitesse et interventions datées dans le document v3. Les projets v1/v2 restent lisibles, avec leurs définitions figées. La suppression d’une pièce nettoie ses références dans la recette. Un nouvel essai réinitialise les états électriques et thermiques ; les résultats ne modifient jamais les composants du document.

Les analyses intégrées, SPICE et études paramétriques restent disponibles. Le laboratoire fournit l’interaction et la co-simulation ; ngspice est une analyse électrique indépendante. Une recette avec interventions datées ou programme ESP32 doit être exécutée dans le laboratoire : l’adaptateur SPICE la refuse explicitement.

### Comparer un banc alimenté par le DevKitC

Sur une carte vierge, ajoutez **ESP32 DevKitC** et **Résistance CMS**. Reliez `3V3` à la broche 1 de la résistance et l’une des broches `GND` à la broche 2. Le nouveau réseau de retour prend le nom `GND`. Le modèle du banc fournit alors le 3,3 V via une alimentation USB virtuelle. Si une source explicite alimente déjà ce réseau, elle prend le relais. Ce choix du simulateur ne détermine pas les modes d’alimentation compatibles avec un module réel.

En mode interactif comme en analyse détaillée, la résistance nominale est définie à 25 °C. Le coefficient de température s’exprime en ppm/K. Pour 1 kΩ et 100 ppm/K à 19 °C, la résistance initiale vaut 999,4 Ω. Le modèle virtuel des sorties 3V3 et PWM du banc introduit une résistance série de 0,01 Ω. Dans cet exercice, on obtient donc environ 3,302 mA avec les deux moteurs. Cette résistance série est un paramètre de simulation. Elle ne représente pas une caractérisation matérielle du module.

Le mode interactif actualise la résistance en fonction de la température simulée du composant. L’analyse ngspice conserve la valeur calculée à la température ambiante choisie pour l’essai. Pour comparer les moteurs, examinez le début des courbes avant l’échauffement. Le contrôle `npm run verify:native` compare le courant et la tension aux valeurs attendues à 19, 25 et 85 °C.


## Modèles et précision

Le circuit est assemblé une fois ; ses matrices et le solveur LU pivoté sont réutilisés. Le chemin numérique utilise des masques de lignes pour éviter les opérations sur les coefficients nuls, tout en gardant un stockage dense borné. Ce n’est pas une intégration de faer/CSC. Le solveur est isolé dans son module pour pouvoir évoluer sans changer l’application.

L’intégration est à pas adaptatif, avec un intervalle entier comparé à deux demi-intervalles. Les essais rejetés restaurent les états. Les fronts PWM, ruptures des sources et interventions délimitent les pas ; les discontinuités sont restampées sans avancer le temps. Le solveur tient compte du courant limité des alimentations, des dérives thermiques, de la diode de corps et de la commande progressive du MOSFET dans le profil `engineering-v2`, d’une diode exponentielle à résistance série et, si renseignée, de la capacité de grille. Les Jacobiennes incluent la dépendance du courant de drain à la grille.

La température reste un réseau RC concentré, avec échanges conservatifs entre capacités ; ce n’est pas une résolution de conduction 3D du PCB. Une alarme de surchauffe disparaît au refroidissement. La fusion I²t et les dégradations configurées sont irréversibles pendant l’essai. Les dégradations génériques du profil initial sont marquées **estimées** : seuil déclaré +75 °C pendant deux secondes, puis ouverture ou court-circuit suivant la famille. Ce sont des hypothèses pédagogiques modifiables, pas des courbes constructeur. Les pièces sans modèle thermique sont signalées comme telles.

Les limites du moteur interactif restent 250 composants, 160 nœuds et 300 000 demi-pas acceptés. Un échec de convergence ou un dépassement de budget arrête l’essai avec sa dernière trame et une raison, sans publier un résultat prétendument complet.

## Programmer l’ESP32

Dans **Code**, écrire Arduino/C++ puis cliquer **Simuler mon programme**. L’application prépare automatiquement un SDK verrouillé dans ses données : Arduino CLI 1.6.0, cœur ESP32 3.3.12 et dépendances minimales pour l’ESP32 classique. Le premier usage télécharge environ 526 Mo, vérifiés par taille et SHA-256 ; les suivants réutilisent ce cache hors ligne. Aucun outil ni paquet système ESP-IDF n’est à configurer. L’installation embarque Arduino CLI, le pont natif et les ROM nécessaires.

La compilation s’exécute sous Landlock et seccomp : accès au SDK, au dossier de travail et aux bibliothèques système ; accès aux autres fichiers de l’utilisateur et au réseau refusé, environnement filtré, ressources bornées. Le firmware compilé s’exécute dans un second processus soumis à la même isolation. Le cœur Rust et le renderer ne chargent jamais la bibliothèque QEMU.

Le pont charge le fork QEMU/PICSimLab 9.2.2 distribué avec PICSimLab 0.9.3. GPIO, sorties LEDC, ADC et UART échangent avec le circuit à des rendez-vous en temps virtuel. Les sorties possèdent une résistance estimée de 25 Ω. Les signaux proviennent du programme compilé : aucun interpréteur C++ simulé et aucun remplacement silencieux par le PWM du banc. Le cache de traduction QEMU est borné à 64 Mo.

Le profil livré vise `esp32-devkit`, ESP32 LX6 classique. L’ADC est actuellement un profil **12 bits à 11 dB fixes**, avec Vref nominale 1,107 V ; les autres atténuations, le bruit et les calibrations propres à une puce ne sont pas qualifiés. Le temps est synchronisé, sans prétention de précision au cycle. Les écrans LCD/PCF8574 et OLED/SSD1306 acceptent les écritures I²C natives, avec vérification des réseaux, adresses et alimentations. Une adresse I²C sans périphérique renvoie un désaccord (NACK). Les lectures I²C non modélisées, le SPI matériel et le RMT externes interrompent explicitement l’essai ; radio, Wi-Fi, Bluetooth et autres cibles ESP ne sont pas émulés par ce parcours. Ces limites sont affichées avec la console.

## Construire et vérifier

`npm run build:native` prépare les ressources natives depuis `data/native/runtime.lock.json`, vérifie les archives, compile ngspice 47, libfdt et les deux petits exécutables C d’isolation/pont. Le paquet inclut ces ressources, leurs licences et les archives sources. `npm run build:linux` appelle cette étape avant d’assembler le paquet. Le SDK Arduino reste un téléchargement géré au premier usage.

```sh
npm run check
npm run verify:native    # ngspice, puis outils facultatifs disponibles
npm run verify:esp32    # vraie compilation, exécution LX6 et boucle ADC/PWM
npm run verify:world    # LCD/OLED/LED, laser/PIR, potager et débitmètre
npm run test:e2e        # nécessite un environnement autorisant Chromium
npm run build:linux
```

La qualification ESP32 vérifie un courant haut proche de 1 A et une moyenne proche de 0,5 A à 50 % de rapport cyclique. L’air passe de 25 à 85 °C. La sonde soudée à la carte chauffe avec une inertie et le programme coupe le MOSFET dès qu’il relève au moins 70 °C. L’essai utilise un RC accéléré pour la sonde et vérifie la coupure pendant au moins 40 ms. La température lue, la trace UART et les mesures sont écrites dans `.tooling/native/qualification.json`. L’essai contrôle aussi l’absence de mutation du document et la réinitialisation du processeur. Ngspice est vérifié sur DC, LDO et pont redresseur ; ses courants sont lus dans le RAW via des sources de mesure à zéro volt, pas recalculés par le modèle Rust.

La scène Three.js utilise des géométries/matériaux partagés, des instances GPU et des atlas d’étiquettes bornés. Construction progressive, rendu à la demande, réglage automatique avec hystérésis, vues orthographiques, cadrage de la sélection, connexions de broches et restauration après perte du contexte complètent le parcours. Les marqueurs et la couleur montrent les états du solveur ; ils ne simulent pas une combustion.

Le test de 500 résistances mesure huit lots GPU et huit géométries partagées ; il exerce les vraies géométries Three.js sur CPU. Il ne mesure pas de FPS. La capture actuelle de Chromium/Electron est bloquée dans l’environnement de réalisation (`Operation not permitted`). La vérification visuelle reste à reprendre sur le bureau cible. Contrôler les formats 1600×1000, 1280×800 et 640×760, thèmes sombre/clair, panneaux, interactions, perte/restauration WebGL et mémoire/FPS. Aucune validation visuelle ou performance GPU n’est déduite des tests headless.

Les écrans, capteurs, obstacles 3D, volumes d’eau, actionneurs et composants solaires sont documentés dans [Scène physique, écrans et robotique](physical-world.md). L’horizon accepté atteint 3 600 s, sous les budgets numériques du moteur.
