# Scène physique, écrans et robotique

Extension du 17 novembre 2026 : **57 composants fonctionnels supplémentaires**, soit **896 définitions**, dont les **48 piles/accumulateurs** et **25 interrupteurs** déjà disponibles. L’application reste un atelier local Rust / Electron / React / Three.js. La scène complète le circuit MNA adaptatif et le laboratoire ESP32 natif existants.

## Utilisation

1. Dans **Nouveau projet → Depuis un exemple**, choisir **Barrière optique**, **Écrans programmables**, **Robot de potager**, **Récupération d’eau** ou **Recharge solaire**. La carte est dimensionnée à 200 × 140 mm ; les connexions, l’environnement et le C++ sont fournis.
2. Ouvrir **Montage → Environnement**. Les coordonnées physiques sont en **mètres**, avec **Y vertical** ; le PCB garde ses millimètres. Définir les positions/directions, les objets observés et les objets entraînés dans **Composants**. Un laser pointe vers +X à 0°.
3. Dans **Code**, **Simuler mon programme** compile et exécute réellement le C++ Arduino sur l’ESP32 LX6 émulé. La première préparation du SDK demande un accès réseau ; les compilations suivantes utilisent le SDK local. **Simuler** en mode banc injecte les signaux du banc et n’exécute pas ce C++.
4. Déplacer un bloc entre l’émetteur et son récepteur, ou une personne dans le champ du PIR. Les positions restent modifiables à la souris et au clavier pendant l’essai. Le circuit reçoit les niveaux électriques résultants ; la console et le LCD suivent le programme.
5. La structure reste figée pendant un essai. Les déplacements et changements de météo sont des interventions horodatées, conservées avec **Enregistrer la recette**. La relecture affiche les états physiques et les écrans enregistrés sans modifier le calcul courant. La réinitialisation repart du document et de sa recette.

Sur petit écran, **Propriétés** bascule entre la scène et ses réglages. Les propriétés numériques restent utilisables si WebGL est indisponible.

## Composants et programmation

| Famille             | Ajouts | Couplage implémenté                                                                                                                                  |
| ------------------- | -----: | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Écrans              |     11 | LCD 16×2 et 20×4 parallèle/I²C, OLED 128×32/64 I²C, matrice LED 8×8, sept segments rouges/verts à anode/cathode commune                              |
| Capteurs de terrain |     11 | Barrière, PIR, distance analogique, ultrasons TRIG/ECHO, humidité du sol, flotteur logique, débit Hall, pluie, lumière, température et fin de course |
| Lasers              |      2 | Émetteurs 3,3/5 V alimentés électriquement, alignement et intersection avec les objets opaques                                                       |
| Hydraulique         |      6 | Pompes DC et électrovannes normalement fermées 5/12/24 V, transfert entre volumes                                                                    |
| Mécanique robotique |     12 | Vérins DC de 50/100/200/300 mm, trois servos positionnels, quatre assemblages moteur/driver STEP-DIR, pont en H réversible                           |
| Adaptation logique  |      1 | Trois buffers HCT génériques, entrées TTL 3,3 V, sorties 5 V                                                                                         |
| Solaire et charge   |     14 | Huit classes de panneaux et six chargeurs CC/CV : Li-ion 1S/2S/3S, LiFePO₄ 1S/4S et plomb 12 V                                                       |

Les modules sont des **définitions et brochages génériques originaux**. Le nom d’une famille commerciale sert de repère ; il ne garantit ni empreinte compatible ni paramètres certifiés. Les définitions déjà embarquées dans un projet restent figées.

### LCD, OLED et LED

- Le LCD interprète l’initialisation HD44780 4/8 bits, DDRAM, CGRAM et les déplacements d’adresse. Les écritures respectent les temps occupés ; RW doit rester bas. Les caractères personnalisés utilisent les cinq bits des huit lignes CGRAM. Les glyphes ROM non ASCII sont représentés par un substitut ; le clignotement du curseur n’est pas reproduit.
- Le backpack I²C suit `P0=RS, P1=RW, P2=E, P3=BL, P4..7=D4..7`, adresse initiale `0x27`. L’interface logique est une abstraction de module 3,3 V : pour un backpack PCF8574 réel alimenté en 5 V, prévoir une adaptation de niveaux appropriée. Les deux résistances de rappel des exemples sont sur 3,3 V. [LCD1602](https://www.waveshare.com/datasheet/LCD_en_PDF/LCD1602.pdf), [PCF8574](https://www.ti.com/lit/ds/symlink/pcf8574.pdf).
- L’OLED conserve une GDDRAM de 1 024 octets, les modes page/horizontal/vertical, les limites d’adressage, activation, inversion, orientation et décalage. Les commandes de défilement matériel actif sont refusées ; sa désactivation est acceptée. L’adresse initiale est `0x3c`. [SSD1306, documentation fabricant](https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf).
- Le MAX7219 est piloté par fronts GPIO, avec registres, scan limit, shutdown et test. Le modèle livré est une matrice sans décodage de chiffres ; SPI matériel et chaînage ne sont pas qualifiés. L’exemple inclut un adaptateur logique pour passer de 3,3 à 5 V. Le sept segments est pilotable directement, avec résistance série réglable intégrée dans chaque branche du modèle. [MAX7219](https://www.analog.com/en/products/MAX7219.html), [buffer HCT](https://www.ti.com/lit/ds/symlink/sn74hct125.pdf).

Le pont C natif transmet les transactions **Wire/I²C** au domaine Rust aux frontières de temps virtuel. Les GPIO SDA/SCL sont résolus depuis la matrice de routage ESP32, puis comparés aux réseaux réellement câblés. Adresse absente, fils inversés ou alimentation coupée donnent un NACK ; une collision d’adresses arrête l’essai. Les lectures I²C d’écran, SPI matériel et RMT non pris en charge sont refusés explicitement. Les formes analogiques et délais de montée du bus I²C ne sont pas simulés.

### Capteurs et obstacles

La barrière vérifie alimentation de l’émetteur, portée, alignement et intersection rayon/boîte orientée. Le récepteur générique présente une sortie active haute **quand le faisceau est interrompu**. Le PIR réagit au déplacement d’un objet **Personne**, avec champ angulaire, obstruction et temporisation ; une présence immobile seule ne déclenche pas. Ces paramètres ne constituent pas une qualification optique. [Principe de barrière](https://www.adafruit.com/product/2167), [famille de lasers](https://www.adafruit.com/product/1054), [PIR](https://docs.sunfounder.com/projects/umsk/en/latest/01_components_basic/12-component_pir_motion.html).

L’ultrason mesure un rayon central et produit une impulsion ECHO après un TRIG d’au moins 10 µs. Sa durée vaut `2 × distance / (331,3 + 0,606 × température)`. ECHO est à 5 V par défaut : un diviseur est nécessaire devant un ESP32. Pas de diffraction, réflexions multiples ou matériaux acoustiques. Le brochage du module générique est **VCC/GND/TRIG/ECHO**, distinct de nombreuses cartes réelles. [HC-SR04 ElecFreaks](https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf).

Le capteur de sol interpole entre deux tensions de calibration selon la fraction d’eau du bac. Le débitmètre produit des fronts proportionnels au volume réellement transféré, **450 impulsions/L** par défaut ; `digitalRead`, interruptions GPIO et ADC lisent les résultats électriques. Le TMP36 utilise `0,5 V + 10 mV/°C`. Les cartes 5 V réelles ne sont pas toutes compatibles directement avec des entrées 3,3 V. [SEN0193](https://wiki.dfrobot.com/Capacitive_Soil_Moisture_Sensor_SKU_SEN0193), [débitmètre](https://www.adafruit.com/product/828), [TMP36](https://www.analog.com/media/en/technical-documentation/data-sheets/TMP35_36_37.pdf).

### Eau et mécanique

Les réservoirs, toitures et sols stockent des **litres**. Une pluie de 1 mm sur 1 m² apporte 1 L. Le bilan inclut pluie, évaporation et débordement ; toutes les surfaces de stockage sont considérées exposées. Une liaison possède une pompe/vanne et éventuellement une vanne en série. Le transfert est limité par le stock de départ et la capacité d’arrivée ; les litres retirés sont ajoutés à destination. La pompe n’agit que si elle consomme effectivement du courant. Plusieurs liaisons sont évaluées dans l’ordre du document.

Les débits sont des modèles moyens à hauteur nominale : **pas de pression, pertes de charge, filtration, chimie de l’eau ni potabilité**. L’exemple de recyclage représente la collecte et le transfert d’eau, pas son traitement sanitaire.

Un vérin a une course, un effort résistant, une force de blocage, une vitesse et une constante mécanique. Le courant et la contre-EMF sont couplés au mouvement ; le modèle limite la course, sans coupure de fin de course implicite. Un bloc lié suit sa translation. Les servos attendent une impulsion GPIO valide, puis approchent l’angle demandé à vitesse limitée. STEP/DIR accumule les pas avec EN actif bas et SLEEP actif haut ; un objet lié tourne. Les assemblages de drivers ont un brochage fonctionnel original. [Familles de vérins](https://www.pololu.com/category/127/linear-actuators), [principe du pont en H](https://www.pololu.com/product/713).

Pas de corps rigides, contact mécanique, engrenages, flexion, inertie robotique complète ou pertes de pas : les blocs sont des obstacles optiques et des objets cinématiques. Ces modèles permettent de construire et programmer des scénarios d’automatisation, sans certifier une machine physique.

### Recharge solaire

Le panneau utilise `I = Iph − Is × (exp(V/nVt) − 1) − V/Rsh`, avec paramètres STC estimés, courant photoélectrique proportionnel à l’irradiance et tension dépendante de la température. La scène estime la température de cellule à `T extérieure + 0,025 × irradiance`. Sans scène, le paramètre propre au panneau fixe l’irradiance. La classe en watts du nom n’est pas une puissance garantie. [Famille nominale de panneau](https://www.adafruit.com/product/1525).

Le chargeur moyen abaisseur combine limite de courant, consigne de tension, réduction de courant quand le panneau passe sous sa tension d’entrée réglée et blocage du retour batterie→panneau. La puissance d’entrée couvre la puissance de sortie et les pertes déclarées par le rendement. Il s’agit d’une **régulation de tension d’entrée**, sans algorithme de recherche MPPT dynamique, terminaison électrochimique, équilibrage ou BMS implicite. [Principe CC/CV et régulation solaire du BQ24650](https://www.ti.com/lit/ds/symlink/bq24650.pdf).

Le projet solaire démarre avec une Li-ion 18650 à 30 % de charge. Observer les courants du panneau, du chargeur et de la batterie ainsi que le SOC, puis changer l’ensoleillement. Le domaine accepte maintenant jusqu’à **3 600 s** par essai, sous les budgets numériques existants ; une simulation robotique à impulsions rapides peut atteindre son budget avant cette limite.

## Architecture et validation

`ProjectSnapshot.world` est une extension optionnelle du document v3. Les anciens documents v2 se chargent sans scène. `setWorld` est transactionnelle et participe à annuler/rétablir ; suppression de composants et d’objets nettoie les liaisons. Les stimuli `moveObject` et `environment` sont validés et rejouables. `SimulationSample.world` transporte les volumes, poses et états des périphériques, indépendamment des mesures électriques.

Les essais complets et les demi-pas du solveur restaurent **aussi l’état physique**, les décodeurs et mémoires d’affichage. L’estimation d’erreur inclut positions et volumes. Les impulsions ECHO et débitmètre posent des frontières de pas. Les phénomènes continus restent discrétisés ; la scène avec objets borne le pas à 10 ms, et le programme natif avance avec ses propres frontières GPIO/I²C et échéances de 1 ms. Les nouveaux modèles sont destinés au moteur interactif ; ngspice refuse les familles qui n’ont pas de traduction.

Vérifications dédiées :

```sh
node scripts/cargo.mjs test -p gen-domain --test mechatronics
npx playwright test tests/e2e/world.spec.mjs
npm run verify:world
```

Les tests Rust couvrent convergence des cinq projets, obstruction/rejeu, mouvement PIR, conservation d’eau, vérin, charge/obscurité/bilan de puissance, KCL et Jacobiennes, écritures LCD/I²C/parallèle, OLED, matrice LED, sept segments, servo, STEP/DIR, ultrasons et sérialisation. Le test natif compile quatre programmes et vérifie leurs affichages, entrées, arrosage et comptage de débit. Il utilise un SDK géré local et écrit sa qualification dans `.tooling/native/world-validation/world-qualification.json`. Le test navigateur manipule un obstacle en cours d’essai et vérifie les rendus à 1600/1280/640 px.

## Carte, environnement et formes dans la scène 3D

Dans la barre globale, **Montage** affiche les cartes installées, les pièces et leurs environnements dans une même scène. **Environnement** ouvre les réglages des objets, des périphériques et de l’eau. Dans **Projet**, chaque carte installée possède sa propre liste d’objets et de périphériques. Cliquer sur un élément affiche ses propriétés sur la carte concernée et conserve le cadrage du montage. L’origine de chaque environnement est le centre de sa carte. Un mètre dans la scène représente 1 000 mm sur le PCB. Le menu **Cadrage 3D** permet de retrouver la sélection, une vue de dessus ou l’ensemble du montage.

Un clic sur un bloc visible ouvre ses propriétés et affiche le pivot. **M** active les flèches et le carré de déplacement dans le plan. **R** affiche les anneaux, **F** cadre la sélection et **Échap** annule le geste. Le pas affiché se désactive pour un ajustement libre. Les formes imprimables et les blocs opaques tournent autour des trois axes. Les volumes hydrauliques conservent leur verticale. Pendant l’essai, les déplacements des objets deviennent des entrées de simulation.

Pour dessiner une pièce, choisissez un pavé, un cylindre, un ellipsoïde, un prisme triangulaire ou un tube. Réglez la hauteur, activez **Tracer au sol** et glissez entre deux coins. Échap annule le tracé. Les dimensions et positions des formes sont éditables en millimètres. Activez **Pousser / tirer** puis saisissez la flèche au centre de sa face supérieure. L’extrusion suit la normale de cette face et conserve la base en place, même sur une pièce inclinée. Pour assembler plusieurs pièces, attribuez-leur le même **Groupe d’impression**. Une translation ou une rotation en édition transforme tout le groupe autour de la pièce sélectionnée. Effacer le nom détache la pièce. L’export STL binaire contient les solides de la sélection ou du groupe, en millimètres, axe Z vertical, posés sur le plateau. Le groupe conserve ses coques individuelles. Pour obtenir une pièce monobloc à partir de solides qui se chevauchent, effectuez leur union dans le trancheur avant impression.

**Thermique** active une palette fixe de 20 à 150 °C. Les boîtiers prennent la température de l’échantillon simulé. Les composants sans donnée thermique apparaissent en gris. La couleur du substrat entre les sources est une interpolation de visualisation dépendant des dimensions et de l’orientation des boîtiers. Il s’agit d’une estimation, sans modèle spatial des couches de cuivre ni calibration de caméra infrarouge.
