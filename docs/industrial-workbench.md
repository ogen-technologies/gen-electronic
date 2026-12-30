# Atelier industriel 1.0.0

L’atelier réunit plusieurs modèles de PCB, leurs exemplaires montés, le câblage et les pièces mécaniques dans une scène. Un exemplaire peut avoir son propre programme ESP32. Dans le menu projet, exportez un fichier `.genelec` pour transférer le montage, les modèles, les programmes et les solides STEP importés. Les essais enregistrés restent dans le dossier de données du poste. Le panneau de mesures exporte le signal choisi en CSV.

## Ajouter des cartes au projet

**Ajouter une carte** est disponible au-dessus de chaque vue. Donnez un nom à la carte, éventuellement choisissez un fichier `.genelec` ou JSON, puis validez avec **Ajouter la carte**. L’atelier crée un modèle indépendant et place son premier exemplaire à côté des éléments existants. Pour un fichier multicarte, il importe la carte active du fichier. **Carte active** permet de passer d’un modèle à l’autre dans le schéma, le PCB et le code.

Choisissez **Carte** ou **Montage** dans la barre supérieure. Dans **Carte**, le sélecteur **Carte active** détermine le modèle utilisé par le schéma, le PCB, la vue 3D et le code. Dans **Montage**, **Projet** distingue les modèles et leurs exemplaires. Un clic sur un exemplaire le sélectionne. Un double-clic ou **Modifier cette carte** ouvre son PCB. Revenez à **Montage** pour retrouver le cadrage précédent.

**Assembler**, **Dessiner**, **Câbler** et **Environnement** sont les outils du montage. La grille et l’isolation de la sélection se règlent dans la vue 3D. Pour masquer une pièce, utilisez l’œil à côté de son nom dans **Projet**.

Dans **Suivi**, cochez les éléments à mesurer ou utilisez **Épingler la sélection** après un Ctrl-clic ou un Maj-clic. Vous pouvez ensuite éditer d’autres éléments. En laboratoire, le suivi présente les mesures de la carte. En mode **Montage complet**, il distingue les composants par exemplaire, les axes et les conducteurs. Sur le bras articulé, **Paramètres de l’essai** permet de choisir la mécanique seule ou le calcul électrique couplé. Le curseur des mesures synchronise les valeurs avec la scène.

## Dessiner une pièce dans le montage

Ouvrez **Montage → Dessiner**. **Cube** ajoute un solide de 24 mm à côté du montage. Avec **Pavé** ou **Cylindre**, glissez sur le plan de la scène pour tracer l’empreinte. La hauteur initiale est de 24 mm.

Sélectionnez la pièce, puis utilisez **Pousser / tirer** et glissez la flèche pour modifier la hauteur de l’extrusion. **Propriétés → Dimensions du solide** permet de régler la largeur, la longueur ou le diamètre. Si la pièce comporte plusieurs opérations, le menu **Opération** sélectionne celle à modifier.

Avec **Découper**, choisissez **Rectangle** ou **Cercle**, puis glissez le contour sur la pièce. L’outil traverse toute son épaisseur dans l’axe Z local. **Esquisse cotée** permet de choisir un plan et une profondeur précis. Chaque validation est annulable avec **Ctrl Z**. **Exporter la pièce STL** et **Exporter la pièce STEP** utilisent la géométrie calculée de la pièce.

## Premier essai

1. Dans **Nouveau projet → Depuis un exemple**, choisissez la cellule convoyeur, le bras à six axes ou la station pneumatique. Ces exemples sont des projets éditables.
2. Dans la barre d’atelier, choisissez **Montage complet** puis **Simuler**. Le bras et les deux stations démarrent en mode **Mécanismes et séquence** pour 3 s. **Paramètres de l’essai** permet de modifier la durée ou d’inclure le firmware.
3. Déplacez le curseur sous la courbe pour retrouver la position des pièces à cet instant. Changez le signal pour lire une course en mm, un angle en degrés ou une pression relative en bar.
4. Sélectionnez une pièce dans la scène pour adapter sa masse, sa friction, son actionneur et sa séquence. Pour un essai avec le firmware, choisissez **Cartes, firmware et mécanismes**. Les trois exemples utilisent le signal RUN de la carte d’entraînement. Le firmware l’active après réception de la commande Modbus. Dans un montage personnalisé, choisissez la borne d’autorisation ou laissez l’axe sous le contrôle de sa séquence. Le seuil est de 1,65 V. À la coupure, le servo perd son couple, la bande s’arrête et le distributeur revient en position de repos.

| Projet | Essai à reproduire | Observation attendue |
| --- | --- | --- |
| Cellule convoyeur | Lancer 3 s et suivre la charge puis la butée | Le frottement de la bande entraîne la pièce. La butée limite la course. Le signal de contacts compte les paires de collision actives. |
| Bras à six axes | Sélectionner le dernier pivot, saisir la pose de l’outil et un instant dans **Pose de l’outil** | Le solveur calcule six consignes dans les limites des pivots. Une cible inaccessible affiche une erreur. Le mouvement observé dépend ensuite des couples, masses et contacts. |
| Station pneumatique | Comparer la course et les chambres A et B sur 3 s, puis lancer **Mécanismes bloqués** | La vanne change à 0,2 s et 1,5 s. Les pressions évoluent avec le débit et le volume des chambres. La tige revient vers son origine. Le blocage permet d’isoler l’effet de la pression. |

La mécanique utilise Rapier en double précision, des maillages issus des solides OCCT et des enveloppes convexes pour les pièces mobiles. Le pas mécanique nominal vaut 2 ms. Le vérin utilise un gaz parfait isotherme, deux chambres et un débit compressible. Raideurs, frottements, fuites et transferts thermiques dépendent des paramètres saisis. La caméra thermique représente les températures calculées. La décision de construire une machine et les fonctions de sécurité nécessitent leurs propres validations.

Le test couplé de la station compare deux exécutions de 0,65 s des mêmes firmwares ESP32. Dans la simulation, la tige avance de 32,95 mm lorsque la commande Modbus atteint la carte d’entraînement. Après coupure de cette liaison, sa course reste à 0,00 mm. [Scénario reproductible](../tests/native/machine.mjs)

## Mesurer sur un banc

Dans le panneau de mesures, **Exporter le signal** écrit les échantillons enregistrés, avec l’en-tête `time_s,value`. **Comparer une mesure** accepte un CSV d’instrument contenant le temps en secondes et les valeurs dans l’unité affichée. Alignez les origines de temps lors de l’acquisition. L’atelier interpole le signal simulé aux instants mesurés et affiche l’erreur quadratique moyenne et l’écart absolu maximal. Il signale toute mesure hors de la plage temporelle. Les essais de la révision ouverte sont accessibles dans le sélecteur des enregistrements.

Le poste tient le rôle de serveur Modbus TCP et l’automate celui de client. Dans **Banc automate**, choisissez l’IP locale du poste, l’IP autorisée du client et un port de 1024 à 65535. Armez explicitement la session. Le PLC agit sur la machine simulée. Commencez avec les sorties physiques de puissance déconnectées. Le client de référence pour Opta utilise Ethernet, ArduinoModbus et ArduinoRS485. Adaptez les deux adresses dans le sketch, ouvrez le moniteur série et envoyez **A** pour armer ou **S** pour arrêter. [Sketch du banc](../data/firmware/opta-bench/opta-bench.ino) · [Guide Ethernet Modbus de l’Opta](https://docs.arduino.cc/tutorials/opta/getting-started-with-modbus-tcp/)

| Zone, adresse à partir de zéro | Contenu |
| --- | --- |
| Holding `i` | Consigne de l’actionneur i de 0 à 10 000, unité Modbus 1 |
| Input 0, 1, 2 | Écriture reçue, échéances en retard, compteur de cycles modulo 65 536 |
| Input `16 + 3i` | Position signée en dixièmes de mm ou de degré selon la liaison |
| Input `17 + 3i`, `18 + 3i` | Pressions relatives A et B en millièmes de bar, entiers signés |

Le cycle cible est de 20 ms. Une absence d’écriture pendant deux secondes ou une déconnexion arrête le banc et impose un réarmement. Le panneau affiche les retards constatés. La liaison TCP a été testée en boucle locale. Les retards d’un vrai réseau et d’un vrai PLC doivent être mesurés.

## Distribution et qualification

Suivez le [guide d’installation](installation.md) pour le paquet Ubuntu ou Windows x64. L’installateur contient Electron, le cœur Rust, ngspice, OCCT et le moteur ESP32. Pour [compiler depuis les sources](demarrage.md), lancez `npm run setup`, puis `npm run build:linux` ou `npm run build:windows` sur la plateforme cible. La construction Windows demande Rust stable, GCC/G++ UCRT64, NSIS, curl et un tar capable de lire zstd. `GEN_WINDOWS_CC`, `GEN_WINDOWS_CXX` et `GEN_ARCHIVE_TOOL` sélectionnent ces outils. Le firmware utilise un profil AppContainer sur Windows et un bac à sable Linux. KiCad CLI est une installation séparée. L’assistant contacte le serveur llama.cpp sur la boucle locale. La limite de contexte vaut le minimum entre la capacité déclarée par le serveur, le réglage local et 32 768 tokens.

Pour un poste de compilation déconnecté, `npm run build:sdk-kit -- linux` ou `npm run build:sdk-kit -- win32` télécharge les archives ESP32 vérifiées par SHA-256. Copiez le dossier produit puis lancez l’atelier avec `GEN_SDK_ARCHIVES` pointant vers celui-ci. Le SDK est extrait à la première compilation dans les données du poste.

| Commande | Contrôle |
| --- | --- |
| `npm run check` | Contrats, TypeScript, Rust, tests métier et persistance |
| `npm run test:e2e` | Parcours de l’interface dans Chromium |
| `npm run verify:industrial` | Trois machines, STEP, réouverture, cas bloqué, protocoles Modbus en boucle locale |
| `npm run verify:machine` | Deux firmwares ESP32, télégrammes Modbus, blocage et rupture de fil |
| `npm run verify:native` | KiCad, ngspice et modèle IA local |
| `npm run verify:assistant:assembly` | Consultation d’essai, consigne ciblée et contrôle de révision |
| `npm run verify:viewport -- <exécutable>` | Rotation du bras à six axes dans Electron avec un projet et un profil temporaires |
| `npm run verify:release -- --target ubuntu --dir <dossier>` | Inventaire des preuves, intégrité des fichiers, performances et tolérances |

Chaque plateforme possède un dossier de distribution vérifiable. Les campagnes sur banc alimentent la qualification des modèles concernés. Un canal APT ou MSIX signé utilise les clés de l’éditeur lors de son activation. [Procédure de recette](release.md)

Pour mesurer les performances du paquet sur Ubuntu, lancez la commande suivante depuis le projet. Sous Windows, utilisez le chemin de `GenElectronic.exe`. La mesure ouvre le programme avec le bac à sable Chromium actif et un profil temporaire.

```sh
GEN_VIEWPORT_GPU=hardware GEN_VIEWPORT_EVIDENCE="$PWD/.tooling/mesure-gpu" \
  npm run verify:viewport -- /usr/lib/gen-electronic/GenElectronic
```

L’essai fait tourner la caméra devant le bras à six axes dans une vue de 1920 × 1080. Il écrit 120 intervalles entre poses de caméra effectivement rendues dans `frame-times.json` et le nom du GPU, le runtime, la révision du projet et le 95e percentile dans `renderer.json`. La commande `qualify:desktop` enregistre ces fichiers et leurs empreintes dans le justificatif du paquet. Le seuil est de 33,34 ms au 95e percentile sur GPU matériel. Le même geste peut être rejoué dans Chromium via `npm run test:e2e -- -g "frame intervals"` avec `GEN_VIEWPORT_EVIDENCE` défini.
