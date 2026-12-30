# État de l’implémentation

## Évolution de l’atelier PCB et 3D dans les sources

Le schéma déclenche un aperçu repliable du placement et du routage. La comparaison 2D ou 3D propose des modes séparés ou combinés. Les pistes et vias existants sont conservés par défaut. Les verrouillages par composant, l’application contrôlée par révision et l’annulation par lot couvrent chaque carte du montage. Les vues partagent la géométrie des pastilles, des perçages et du cuivre. [Utilisation et vérification](pcb-layout.md)

Le contrôle natif des 15 exemples avec KiCad CLI 9.0.8 couvre 19 cartes et 153 réseaux. Le contrôle se répète après 90 déplacements de composants et 214 retraits de pistes ou de vias. Les [six cartes supplémentaires](pcb-layout.md#cartes-denses-créées-depuis-un-projet-vide) totalisent 321 réseaux et vont jusqu’à 149 composants sur deux faces. Les rapports des cartes optimisées ne signalent aucune connexion ouverte, aucune violation du DRC et aucun écart entre schéma et PCB. Les tests de volume vérifient les 900 modèles procéduraux par rapport aux dimensions du catalogue. La qualification des pièces réelles et les mesures sur le matériel assemblé restent à faire.

La vérification du code PCB sur Linux a validé 217 tests Rust, 83 tests Node et 22 parcours Playwright ciblés sur le schéma, le PCB et la simulation. Une campagne antérieure sur Ubuntu 26.04 couvrait 70 parcours Playwright. Le paquet extrait avait également passé les essais Electron de comparaison 2D et 3D, d’application et d’annulation. Le contrôle de l’assistant avec un modèle réel nécessite un serveur llama.cpp disponible. Cinq jeux de mesures physiques restent à fournir pour la qualification des modèles.

Les 15 exemples routés avec la version précédemment installée (1.0.0, révision `1cd8fba`) ont été rouverts à l’identique. Le recalcul complet a conservé les composants fixes sur les 19 cartes. Les vérifications incluent l’annulation de chaque recalcul, la relecture des copies et l’intégrité des originaux.

Les moteurs interactif et ngspice partagent la résistance du banc virtuel ESP32 et le coefficient de température des résistances. Les essais à 19, 25 et 85 °C comparent la tension et le courant de démarrage à une référence analytique. [Protocole du banc](simulation-laboratory.md#comparer-un-banc-alimenté-par-le-devkitc)

Les sections datées ci-dessous décrivent les livraisons précédentes et leurs essais au moment de leur réalisation.

## Version 1.0.0

Les projets multicarte s’ouvrent depuis le bureau avec leur câblage, leur firmware et leurs solides. L’atelier conserve l’état des modifications et signale un changement externe avant d’écrire le fichier. Les propriétés, la simulation et l’export KiCad indiquent le niveau de qualification des modèles et la plage d’utilisation documentée.

La distribution est qualifiée par plateforme avec son installateur, son SHA-256 et ses essais de bureau. La livraison Ubuntu comprend deux paquets x64 et un kit de compilation ESP32 hors ligne. Windows dispose d’un installateur par utilisateur et d’une recette native dédiée. Le résultat sous Wine et l’état de la recette Windows 11 sont consignés dans le dossier de distribution. [Recette et distribution](release.md)

## Historique de la version 0.7.0

L’atelier enregistre les montages multi-cartes dans un fichier `.genelec`, importe et exporte des solides STEP et couple les firmwares ESP32 aux actionneurs. Le convoyeur, le bras à six axes et la station pneumatique ont exécuté leurs essais avec les moteurs installés par APT sous Ubuntu 24.04 et 26.04. Le contrôle de la scène a aussi tourné dans le paquet Electron sur le GPU Intel du poste Ubuntu. Les contrôles Windows locaux couvrent les exécutables x64 sous Wine.

Les essais automatisés couvrent 153 tests Rust, 52 tests JavaScript et 35 parcours d’interface. La feuille de route de cette préversion recensait aussi les essais sur les postes cibles et les acquisitions sur le matériel fabriqué. [Guide de l’atelier et contrôles reproductibles](industrial-workbench.md)

## Historique de la version 0.5.0

La version 0.5.0 réunit carte et environnement en une scène 3D. Elle ajoute les primitives cotées, le tracé et l’extrusion, les groupes, l’export STL et la thermographie simulée. Le placement sur grille tient compte des réseaux et des dégagements, puis s’exporte avec les coordonnées d’implantation. Les essais de fabrication et d’impression sur matériel restent à réaliser.


Le cœur Rust, l’application Electron Linux et les vues 3D/PCB/schéma/code sont conservés. Le laboratoire isolé, le rendu instancié et la boucle ESP32 compilée sont implémentés. Les modèles restent génériques ; le projet initial complet dépasse encore la couverture de cette alpha.

| Domaine | Livré | Qualification ou extension restante |
| --- | --- | --- |
| Bureau Linux | Fenêtre Electron intégrée, panneaux repliables, thèmes, paquet amd64 et portable, moteurs natifs inclus | Contrôle graphique sur Ubuntu cible, GPU/FPS/mémoire, autres architectures/distributions, signature |
| Éditeur 3D | Instances et géométries partagées, atlas, construction progressive, rendu à la demande, qualité automatique/persistée, dessus orthographique, sélection/cadrage, connexions de broches, états de simulation | Rendus sur GPU réels, grands assemblages hétérogènes, export STEP et modèles fabricants |
| Laboratoire | Processus Rust séparé, temps virtuel, pause/reprise/pas/reset, interventions datées, défauts ciblés, sources CV/CC et formes d’onde, huit sondes, statistiques temporelles, curseurs, CSV/VCD, recette v3 | Oscilloscope déclenché matériel, analyses fréquentielles, stockage long des mesures |
| Physique | R/C/L et modèles actifs existants, pas adaptatif et événements, dérives thermiques, diode exponentielle, MOSFET/diode de corps/capacité de grille explicite, thermique RC et échanges conservatifs, fusible I²t, dommages estimés documentés | SOA, vieillissement, dispersion et parasites fabricants, mécanique/thermique 3D, mesures sur banc réel |
| ESP32 | Préparation Arduino/C++ automatique et cache hors ligne, compilation isolée, exécution réelle LX6 QEMU/PICSimLab séparée, GPIO/LEDC/ADC/UART couplés, retour d’erreur sans faux PWM | ADC autres atténuations/calibrations, I²C/SPI/RMT externes, radio, autres MCU et précision au cycle |
| SPICE | Ngspice 47 embarqué ; tensions et courants de bornes lus dans le RAW ; DC, LDO et redressement vérifiés | Modèles fabricants, électrothermique SPICE, validation de chaque famille et référence matérielle |
| Bibliothèque | 900 définitions, dont 49 piles/accumulateurs et 25 interrupteurs, recherche et packs persistants ; contributions conservées | Empreintes exactes, modèles physiques et sources fabricants qualifiés |
| Conception | Six gabarits, études paramétriques/tolérances, dimensionnement et placement prévisualisé, routeur A*, schémas et échanges KiCad | Placement/routage global, zones et couches internes, symboles normalisés complets, import ECAD arbitraire |
| Fabrication | Export KiCad/BOM/netlist, chaîne DRC/Gerber et aperçu de retour de cuivre | KiCad réel dans cet environnement, empreintes et fabrication qualifiées, flash matériel |
| Assistant local | Aide en lecture seule, conception ciblée ou carte sur mesure, conversations bornées par mode, 32k avec tokenizer local, implantation Rust, correction unique, propositions révisées ; cas réels avec Gemma local | Fiabilité générale des calculs et montages du LLM, gestion de modèles, historique durable, grandes conceptions et références physiques |
| Recherche globale | Actions, vues, pièces du document et catalogue ; filtres, unités, classement, fautes simples, clavier et transfert de brouillon vers l’IA | Vérification visuelle et ergonomique sur bureau Ubuntu |

## Vérifications

La recette de chaque révision conserve les résultats Rust, Node et Playwright avec les journaux de compilation TypeScript/Vite, du shell Electron, des contrats et du formatage. Les contrôles ajoutent notamment résolution LU et singularité, commandes live sans mutation, défauts sur pièce renommée, référence thermique et refroidissement, datation analytique du fusible, convergence d’un vrai GPIO sur MOSFET, transfert ADC, équivalence des trois masses ESP32 et isolation du laboratoire. La qualification de l’assistant couvre aussi calcul R=U/I en Rust, patch firmware unique, classement des références, implantation, clés de broches lisibles, correction ciblée des réseaux et plafond global de deux générations. Les parcours existants du catalogue, du routage, des études, de la sauvegarde et de l’assistant restent exécutés.

`npm run verify:esp32` compile du C++ avec le SDK réel, démarre le processeur LX6, vérifie la mesure NTC à 25 °C et le PWM à 50 %, puis l’arrêt de la charge quand le programme lit environ 85 °C. Il teste aussi le redémarrage du processeur et le refus explicite d’un programme utilisant l’I²C externe. Le rapport local est `.tooling/native/qualification.json`. Le test ne remplace jamais un outil absent par une réponse simulée.

`npm run verify:native` vérifie ngspice 47 sur DC, LDO et redressement. KiCad reste absent dans cet environnement. Le serveur llama.cpp utilisateur est joignable ; sa qualification spécifique utilise `npm run verify:assistant` et des inférences réelles, distinctes des fixtures de protocole. Le flash USB n’a pas été exécuté.

Le benchmark de géométrie de 500 résistances constate huit lots GPU et huit géométries partagées, avec couleurs indépendantes par pièce. Il s’exécute sur de vrais objets Three.js, sans contexte graphique ; il ne mesure pas de FPS.

La tentative graphique de la version 0.4.0 s’est arrêtée avant la page : `sandbox_host_linux.cc`, `Operation not permitted`. La revue d’interface, y compris la revue fraîche assistant/recherche, renvoie **recapture**, sans certifier l’interface ni les performances GPU. Les scénarios ajoutés couvrent aide, nouvelle carte, recherche, attente, réponse longue, aperçu et erreur. Ces captures ont depuis été produites dans Chromium/SwiftShader pendant la qualification 0.4.2 ; la validation sur GPU matériel Ubuntu reste distincte. Les réponses contrôlées de certains tests UI servent uniquement à qualifier ces états et sont distinctes des essais avec le vrai modèle. La validation sur bureau Ubuntu reste nécessaire, aux tailles et états indiqués dans [le guide du laboratoire](simulation-laboratory.md).

## Déplacement des entités — 0.4.2

Les vues PCB, schéma et 3D partagent une projection des positions en attente ; le document Rust reste la seule source de révision, d’historique et de simulation. Le relâchement garde la destination affichée jusqu’à la réponse native. Les destinations sont absolues et chaque geste forme un lot annulable. Une réponse ancienne ne remplace pas une destination plus récente ; une erreur retire son seul aperçu. Les réponses d’un document remplacé sont ignorées.

Les mouvements 2D sont regroupés par image et mettent à jour les seules transformations concernées et leurs connexions. Le schéma conserve son cadrage pendant le déplacement ; **Ajuster la carte** recalcule explicitement son étendue. En 3D, la construction progressive et les mises à jour de projet préservent le geste actif. Scène utilise le même plan pour la prise et le déplacement, conserve les modèles quand seules les positions changent, et rend à la demande. Les interventions en simulation gardent leur aperçu pendant les lectures périodiques et refusent les trames périmées.

Les **27 parcours Playwright** passent dans Chromium/SwiftShader. La qualification des déplacements comprend réponses retardées, deux gestes consécutifs ou chevauchants, annulations, perte de focus/capture, sélection multiple depuis une broche, annulation historique, erreur puis reprise, file de 32 gestes et changement de document. Sur une carte de 500 pièces créée par Rust, 200 paquets de pointeur synchrones produisent une écriture de transformation sur l’image suivante et aucun parcours React des 500 composants. Cette mesure de regroupement ne garantit pas de FPS sur un GPU réel. Les tests comparent aussi les pixels des canvas 3D et Scène avant/après relâchement pendant l’attente native.

Chromium Playwright peut désormais s’exécuter avec SwiftShader dans cet environnement. Le contrôle graphique Electron direct reste bloqué avant React par le helper SUID local ; le contrôle headless du paquet et son intégrité sont distincts. Aucune configuration système ni application installée n’est modifiée.

## Architecture et limites assumées

Le noyau incrémental est partagé par le laboratoire, les analyses et les études. Les matrices et la factorisation sont réutilisées ; des masques de lignes évitent les opérations nulles, mais le stockage reste dense et borné. L’ajout prévu d’un solveur CSC externe a été écarté dans cet environnement où le registre Cargo était indisponible ; aucune dépendance non résolue n’a été laissée dans le projet.

Le profil ADC livré est limité à 12 bits/11 dB fixes et une calibration nominale ; le coude de saturation est pris en compte. La synchronisation en temps virtuel ne prétend pas être une exécution exacte au cycle. Les dégradations génériques sont des hypothèses explicites et modifiables, distinctes d’une qualification fabricant. Les autres familles encore géométriques restent refusées à la simulation.

Le shell alternatif Tauri, Windows/macOS et arm64 restent non qualifiés. La publication, la signature et l’installation système ne sont pas effectuées par les scripts de build. Les archives Linux sont des alphas locales.

## Assistant et recherche 0.4.0

Les prompts sont séparés par mode et cible, avec guide de l’application de confiance et histoire bornée. Le serveur 127.0.0.1:8080 est le défaut et la connexion est sondée réellement. Les premières sorties du modèle ont révélé des commandes sans effet et des réseaux redondants ; la validation de l’aperçu participe à une unique correction. Les valeurs imposées priment sur les valeurs nominales des profils. La grammaire ferme les dictionnaires sur les broches et paramètres détaillés. Un essai DC Rust court, borné à 24 pièces sources/résistances/LED, fournit les valeurs numériques séparément de la prose. Les contrôles structurels ne garantissent pas les calculs rédigés par le LLM. Voir [protocole et qualification](local-assistant.md) et [parcours UI](assistant-search.md).
