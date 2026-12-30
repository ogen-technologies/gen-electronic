# Utiliser Gen Electronic

[Démarrage depuis les sources](demarrage.md) · [Installation sur le bureau](installation.md) · [Retour au projet](../README.md)

Le schéma, le PCB et la simulation interactive fonctionnent avec le moteur Rust. Les manipulations de solides et les programmes ESP32 de ce guide utilisent les [moteurs complémentaires](demarrage.md#outils-complémentaires).

## Premier essai

Le projet initial est une commande de charge résistive **12 V / 1 A** : ESP32 DevKitC, MOSFET N, fusible, NTC, LED et composants associés. L’ESP32 représente un module alimenté séparément par USB. Les autres gabarits proposent un moteur DC avec roue libre, un banc résistif, une alimentation linéaire 5 V, un redressement AC/DC filtré et un oscillateur 555. Le courant du moteur est son courant rotor bloqué ; la tension du redresseur est une amplitude crête. Le PWM du banc agit sur GPIO23. Dans **Code → Simuler mon programme**, le programme compilé pilote réellement cette sortie et lit la NTC sur GPIO34 ; les outils sont préparés automatiquement au premier usage.

1. Sélectionner un composant en **3D** ou sur le **PCB**, puis modifier ses propriétés. `Maj/Ctrl/Cmd + clic` compose un groupe ; déplacement, rotation, duplication et suppression restent annulables en une étape.
2. Ouvrir **Schéma** et relier les broches avec l’outil de connexion. Le placement des symboles est indépendant du PCB. Dans cet outil, `Alt + clic` déconnecte une broche. Sélectionner une pièce puis utiliser **Fixer sur le PCB** pour verrouiller ou libérer son empreinte.
3. Choisir **Laboratoire** puis **Simuler** pour accéder à la pause, au pas manuel, aux huit sondes et à l’export CSV/VCD. Dans **Banc d’essai**, régler la pièce sélectionnée ou injecter son défaut. Arrêter l’essai pour modifier la structure de la carte. **Code → Simuler mon programme** exécute le vrai programme ESP32.
4. Ouvrir **Aperçu PCB → Comparer** puis examiner les empreintes, les deux faces et les liaisons manquantes. **Appliquer cette proposition** crée une opération annulable. Le cuivre existant est conservé par défaut. **Recalculer entièrement** propose son remplacement. En routage manuel, `Maj + clic` place un via et change de couche.
5. **Exporter** fournit un projet portable ou un projet KiCad avec schéma et bibliothèques locales. **Récupérer un routage KiCad** propose de remplacer le cuivre après contrôle de l’implantation et des connexions. La fabrication nécessite KiCad CLI et un DRC réussi.

Raccourcis : `Ctrl/Cmd J` assistant local, `Ctrl/Cmd K` recherche globale (actions, vues et composants), `Ctrl/Cmd S` sauvegarde, `Ctrl/Cmd Z` annuler, `Ctrl/Cmd Shift Z` rétablir, `Ctrl/Cmd A` tout sélectionner, `Ctrl/Cmd D` dupliquer la sélection, `V` sélectionner, `M` déplacer, `W` connecter, `R` tourner la sélection, `Suppr` supprimer. En 3D : glisser le fond pour orbiter, molette pour zoomer, outil Déplacer pour déplacer la sélection. Le mode 2D reste disponible sans WebGL.

## Créer un projet

Le bandeau contient les commandes de fenêtre et les panneaux latéraux sont repliables. La 3D partage les modèles entre instances, construit progressivement et propose qualité automatique, dessus orthographique et cadrage de sélection. Voir [interface et performances](ui-performance.md).

Dans l’en-tête, cliquez sur **Nouveau projet** (Ctrl+N). **Projet vide** est présélectionné. Nommez le projet et cliquez sur **Créer le projet**. Dans le schéma, **Ajouter le premier composant** ouvre la bibliothèque. **Enregistrer** (Ctrl+S) permet de choisir un fichier `.genelec`.

La barre globale propose **Carte** pour le PCB, le schéma, la 3D et le code, et **Montage** pour les cartes installées, les périphériques et les solides imprimables. **Ajouter une carte** ajoute un PCB vierge ou importé au projet déjà ouvert. Dans **Schéma**, la mini-carte **Aperçu PCB** recalcule le placement et le routage après chaque modification. **Comparer** ouvre les deux cartes en 2D et en 3D. Le projet reste intact jusqu’à validation. [Guide du placement et du routage](pcb-layout.md). Voir [modélisation et impression STL](physical-world.md) et [placement et fabrication](ecad-exchange.md).

## Monter et tester un chariot à deux cartes

Dans **Scène 3D**, cliquez sur un élément pour faire apparaître son pivot. **M** affiche les flèches de déplacement et **R** les anneaux de rotation. Le petit carré déplace la sélection dans le plan indiqué. Cliquez sur le pas en millimètres ou en degrés pour basculer entre accrochage et réglage libre. **F** cadre la sélection et **Échap** annule le geste en cours. Les poignées acceptent aussi les flèches du clavier après sélection par Tab. Sur le PCB, utilisez Maj+clic pour transformer plusieurs composants ensemble.

Dans **Nouveau projet → Depuis un exemple**, choisissez **Chariot Modbus**. Ouvrez **Montage** dans la barre globale. Dans **Bibliothèque**, **Placer** ajoute un exemplaire. Dans **Assembler**, sélectionnez cet exemplaire pour choisir son support ou ouvrir son PCB avec **Modifier cette carte**. Deux exemplaires du même modèle partagent leur circuit et peuvent recevoir des programmes différents. **Créer une carte indépendante** copie le modèle pour le modifier séparément.

Dans **Dessiner**, ajoutez un **Cube** ou tracez un **Pavé** ou un **Cylindre** dans la scène. **Pousser / tirer** ajuste la hauteur et **Découper** produit une ouverture traversante. Les exports STL et STEP utilisent le solide calculé par Open CASCADE, en millimètres. [Outils de dessin](industrial-workbench.md#dessiner-une-pièce-dans-le-montage) Dans **Câbler**, choisissez les deux bornes, la section, la longueur et les points de passage du fil.

Choisissez **Montage complet** à côté de **Simuler**. Dans le panneau inférieur, réglez la durée sur **0,55 s** ou plus, puis cliquez sur **Simuler**. Les deux ESP32 démarrent avec leurs programmes Arduino, échangent la consigne sur UART2 puis lisent le fin de course. Le curseur rejoue la position, les températures et les mesures du faisceau. Répétez l’essai avec le chariot bloqué ou avec D1 débranché pour comparer le déplacement et les acquittements. Le profil de bus utilise 19 200 bauds, 8E1 et des transceivers semi-duplex câblés sur GPIO17/GPIO16. La glissière utilise un pignon de rayon 5 mm. Les collisions libres et l’intégrité analogique des fronts série restent hors du modèle.

**Exporter → Dossier de conception** inclut les fichiers KiCad par modèle, les quantités montées et la liste de coupe du faisceau. **Actions du projet → Enregistrer sous…** enregistre le projet complet.

## Scène physique et automatisation

Dans **Montage**, les outils **Environnement** permettent d’ajouter des blocs opaques, des personnes mobiles, des réservoirs, des sols et des toitures. Lasers, PIR, capteurs de sol et de débit, pompes, vérins, servos, écrans et panneaux solaires sont couplés au circuit et au programme ESP32. Cinq projets câblés sont disponibles dans le générateur. Voir [utilisation, sources et limites des modèles](physical-world.md).

## Fonctions disponibles

| Fonction                     | État de cette version                                                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Atelier 3D / PCB 2D / schéma | Sélection multiple, opérations de groupe atomiques, symboles logiques indépendants des empreintes, connexion des broches, pistes, propriétés, thèmes, palette                                                    |
| Projet                       | Modèle validé dans Rust, commandes atomiques, révisions, annuler/rétablir, récupération automatique, import/export JSON                                                                                          |
| Bibliothèque                 | 900 définitions, dont 49 piles/accumulateurs et 25 interrupteurs ; recherche multi-termes, catégories, import de packs locaux persistants                                                                                                                           |
| Génération                   | 15 exemples répartis entre électronique, machines et environnement. Les quatre machines associent chacune deux cartes. |
| Implantation et routage      | Placement selon les connexions et les contraintes mécaniques, recherche A\* sur deux faces, vias, préservation du cuivre et réparation de liaisons. Une carte complexe peut garder des liaisons à terminer. |
| Simulation interactive       | Analyse nodale, R/C/L, sources, LED/diode/MOSFET, BJT NPN/PNP, LDO, buck moyen, pont redresseur, relais temporisé, AOP statique, optocoupleur dynamique, 555, NTC, TVS, PTC, moteur, thermique RC et fusible I²t |
| Analyse SPICE                | Ngspice 47 inclus dans les paquets de bureau, analyse électrique transitoire, courants natifs et netlist numérique                                                                                                                  |
| ESP32                        | Préparation C++ automatique, exécution LX6 isolée, couplage GPIO/ADC 11 dB/LEDC/UART en temps virtuel et flash USB explicite                                                                                                         |
| Conception                   | Projet KiCad 9+, schéma natif et SVG, bibliothèques locales, BOM CSV, source, netlist ; retour des pistes et vias par aperçu contrôlé                                                                            |
| Fabrication                  | Adaptateur CLI DRC → Gerber / perçages / placement ; aucun Gerber fictif en l’absence du moteur                                                                                                                  |
| Assistant                    | Aide en lecture seule, conception ciblée ou nouvelle carte avec llama.cpp, historique par mode, calculs sans modèle, aperçu révisé et journal                                                                                                    |

Le schéma possède son propre placement et ses symboles logiques, partagés avec les exports SVG et `.kicad_sch`. Le retour KiCad importe seulement le cuivre d’une implantation conservée ; il ne fusionne pas un schéma externe. Voir [le parcours ECAD](ecad-exchange.md). Les projets v1 sont migrés automatiquement. Les définitions embarquées restent figées : un ancien projet conserve ses anciens modèles. Le catalogue distingue les composants simulables des modèles d’implantation seule. Voir [la couverture des modèles](models.md) et [les recherches et familles de la bibliothèque](component-library.md).

## Outils externes

`npm run doctor` inventorie les prérequis. Les réglages de l’atelier affichent les moteurs détectés. Une présence sur disque n’est pas une certification de compatibilité.

| Variable facultative | Programme / prérequis                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `GEN_NGSPICE`        | Exécutable ngspice avec sortie RAW ASCII                                                        |
| `GEN_KICAD_CLI`      | `kicad-cli` de KiCad 9 ou 10                                                                    |
| `GEN_PYTHON`         | Interpréteur Python pour les outils externes `.py`                                              |
| `GEN_ESPTOOL`        | Remplacement facultatif de l’esptool géré dans le SDK ESP32                                                                                   |
| `GEN_RUST_TOOLCHAIN` | Dossier facultatif contenant `bin/cargo` et `bin/rustc`                                         |

Le firmware utilise Arduino-ESP32 3.x. Le paquet Linux contient le moteur natif ; les outils de compilation nécessaires sont téléchargés avec vérification SHA-256 au premier lancement du programme, puis réutilisés hors ligne. Les sources utilisateur sont compilées dans un espace de travail isolé, sans accès aux autres fichiers de l’utilisateur ni au réseau. La co-simulation livrée vise l’ESP32 LX6 classique, avec ADC 12 bits à 11 dB fixes ; les écrans LCD/PCF8574 et OLED/SSD1306 acceptent les écritures I²C natives. SPI matériel et RMT externes non modélisés provoquent un arrêt explicite. Voir [préparation, utilisation et qualification](simulation-laboratory.md).

Une compilation produit une image fusionnée. La simulation et le flash refusent une image périmée après changement du code. Le flash USB reste une action distincte et explicite ; aucun flash matériel n’a été réalisé pendant les tests de développement.

Freerouting, SQLite, Monaco et le téléchargement guidé des modèles restent des étapes ultérieures. La conversation locale conserve déjà un historique borné pendant la session. La version 1.0 utilise un stockage JSON, un routeur interne et un éditeur C++ léger. Aucun modèle LLM n’est téléchargé automatiquement. Le téléchargement géré du SDK ESP32 est décrit ci-dessus.

## Assistant et transferts thermiques

Le bouton **Assistant** (`Ctrl/Cmd J`) distingue **Aide à l’application**, en lecture seule, et **Conception électronique** : améliorer le document ou préparer une **Nouvelle carte** sur mesure. Chaque mode garde son brouillon et ses échanges pendant la session. Les calculs internes de dimensionnement et placement restent accessibles sans modèle. Les modifications passent par un aperçu gardé par la révision du document et s’annulent dans l’historique habituel. Une nouvelle carte annonce explicitement le remplacement du contenu ouvert.

Le serveur llama.cpp local est recherché par défaut sur **http://127.0.0.1:8080** ; **Se connecter / Vérifier** contrôle réellement la connexion. Le budget total reste plafonné à 32 768 tokens avec le tokenizer du serveur. Les prompts sont distincts par mode, les identifiants et paramètres sont validés dans Rust et un retour de validation peut demander une seule correction au modèle. L’édition reste limitée à douze opérations brutes ; une création peut compiler jusqu’à 512 opérations, avec implantation déterministe des empreintes. Les calculs en prose du modèle restent à vérifier. Voir [configuration, qualification réelle et limites](local-assistant.md).

La barre globale du haut retrouve actions, vues, références du document et profils du catalogue, avec filtres, unités, fautes simples et clavier. Elle peut préparer une question ou demande de circuit dans l’assistant sans l’envoyer. Voir [utilisation de l’assistant et de la recherche](assistant-search.md).

Dans les propriétés d’un composant possédant un modèle thermique, la section **Échanges entre composants** permet de renseigner une résistance d’échange en K/W. Le transfert conserve l’énergie échangée et se combine à l’échauffement propre et aux pertes vers l’ambiance. La distance ne définit pas automatiquement une résistance thermique. Les modèles et paramètres restent à qualifier pour le montage réel.

## Études de valeurs et tolérances

L’onglet **Études** compare un balayage linéaire/logarithmique ou des tolérances Monte-Carlo à graine fixe. Il accepte des mesures de composant et des tensions entre réseaux, calcule les moyennes/RMS à chaque pas du solveur et exporte CSV/JSON. Une variante choisie passe par un aperçu avant application annulable ; le calcul conserve le projet. Voir [les conditions et limites des études](numerical-studies.md).

## Vérifications complémentaires

```sh
npm run check       # Ubuntu x64 avec CAO, TypeScript, production frontend, tests Rust + intégration Node, format Rust
npm run doctor
npm run verify:native # vrais moteurs optionnels, code 2 si un moteur manque
npm run verify:pcb  # contrôles KiCad, Gerber et perçages sur les 19 cartes des exemples
npm run verify:pcb -- --repairs --copper  # ajoute 90 déplacements et le retrait isolé de chaque piste et via
npm run verify:pcb:dense  # cartes créées depuis un projet vide, simulation, ngspice et KiCad
npm run verify:assistant # six cas avec votre vrai serveur llama.cpp local
npm run verify:assistant:extended # 26 cas natifs, calculs, éditions, dialogues et programme ESP32 réel
npm run verify:assistant:report # consolider les derniers résultats avec leur provenance
npm run test:e2e    # nécessite Chromium Playwright
npm run test:desktop # vrai Electron + protocole + preload + Rust ; nécessite un bureau
```

Installer le navigateur de test une première fois avec `npx playwright install chromium`, ou définir `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Les parcours Playwright utilisent le bundle produit et un vrai processus Rust ; les fichiers sont servis par interception, sans serveur de développement. Les états de conversation lente/longue/en erreur utilisent des réponses contrôlées explicitement séparées des essais avec le vrai LLM ; document et simulations restent réels.

Les tests vérifient notamment les références analytiques DC/RC/thermique, la protection par fusible, le PWM déterministe, les transactions, le routage, la sauvegarde, la corruption, l’import de bibliothèque, l’annulation et les modifications UI consécutives. Le rendu React statique est testé contre un projet provenant de Rust. Il ne remplace pas une vérification WebGL dans un navigateur.

Le diagnostic du bureau vérifie le transport Electron–Rust, les moteurs et l’isolation. Les erreurs de démarrage sont journalisées dans `logs/startup.log`. Le premier rendu React et la rotation du bras à six axes ont été vérifiés sur le bureau Ubuntu. KiCad CLI 9.0.8 a contrôlé les 19 cartes optimisées des exemples, comprenant 153 réseaux. [Protocole, mesures et limites](pcb-layout.md#reproduire-les-vérifications). La co-simulation exécute les firmwares ESP32 dans QEMU. Les essais avec llama.cpp valident notamment la création, la modification et la demande de précisions. Les comparaisons avec des mesures physiques précisent la qualification de chaque modèle. [Essais et qualification](industrial-workbench.md#distribution-et-qualification)
