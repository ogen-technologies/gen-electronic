# Interface et performances

L’atelier associe le bleu nuit et les accents bleus aux polices locales DM Sans et Manrope. **Réglages** mémorise le thème clair ou sombre et la qualité 3D dans le profil local. Les deux panneaux latéraux sont repliables. Le panneau d’instruments conserve sa hauteur au changement d’onglet et au redémarrage. **Carte** et **Montage** se trouvent dans la barre globale, au-dessus des outils de la vue courante.

## Scène 3D

`DemandLoop` ne conserve qu’une image en attente, même pendant les invalidations réentrantes d’OrbitControls, puis s’arrête au repos. `PartGraph` sépare les modèles partagés, les proxies de sélection et les lots GPU instanciés. Un déplacement met à jour les matrices concernées ; les autres transformations mondiales ne sont pas recalculées à chaque image. Les tests de sélection éliminent d’abord les boîtes non traversées par le rayon.

Les instances partagent géométries et matériaux par type de forme. Les couleurs thermiques, émissions de LED et états de filaments restent indépendants via attributs d’instance. Les étiquettes utilisent des atlas bornés ; les grandes cartes privilégient les références plutôt que les détails de broches. La construction est découpée en tranches de temps ; la carte, le cuivre et les liaisons ont leurs propres clés de cache.

Le rendu ajoute un environnement PBR local, sans téléchargement de texture. Les modes rapide, équilibré et détaillé bornent la résolution et les ombres. Le mode automatique descend après une séquence d’images actives lentes et ne remonte qu’après une séquence stable. Il ignore les périodes au repos. Sur un moteur graphique matériel, il peut afficher les ombres de la carte jusqu’à 48 composants. La rotation de la caméra réutilise la même carte d’ombres. Le mode rapide les désactive.

Le dessus et le dessous utilisent une projection orthographique. En vue oblique, le cadrage projette les huit coins de l’enveloppe de la carte et des composants. Il tient compte des dimensions du panneau et des hauteurs déclarées, y compris pour les modèles en attente de chargement.

La carte et le montage partagent un maillage qui laisse ouverts les perçages. Les coupes passent dans les intervalles libres entre les trous. Les grandes marges de substrat sont traitées séparément pour limiter le nombre de triangles très allongés. Cette répartition réduit le travail de rendu logiciel en vue oblique et conserve les parois métallisées et les ouvertures à 16 côtés.

Dans la comparaison 3D, faites tourner la carte actuelle ou la proposition pour orienter les deux vues ensemble. Les caméras liées partagent la projection, la cible et l’orientation. Elles s’arrêtent au lâcher du pointeur pour maintenir l’alignement. Sur un rendu logiciel, les deux fenêtres réduisent ensemble leur résolution pendant le geste. Le changement de pose actualise la projection sans recréer les surfaces de dessin. La scène 3D principale conserve son inertie habituelle.

Le mode de connexion accepte les broches directement dans la vue 3D. Leur survol indique la référence et le nom exacts. Les marqueurs de surchauffe, ouverture, dégradation et limitation suivent les états calculés ; la carte thermique possède une échelle explicite. Ils ne constituent pas un modèle de fumée ou de combustion. La perte de contexte WebGL affiche un message et tente une restauration ; la carte 2D reste accessible.

## Déplacer et annuler

En carte 2D et en schéma, **M** active le déplacement et **V** la sélection. Glisser une pièce déplace la sélection existante ; Maj/Ctrl/Cmd permet d’étendre la sélection. La sélection reste visible après relâchement, y compris si le geste commence sur une broche. Le pas vaut 0,5 mm et les limites de la carte s’appliquent au groupe entier.

**Échap**, une perte de capture ou de focus annule le geste en cours sans sauvegarde. Un geste terminé reste à sa destination pendant l’enregistrement ; une erreur restaure la dernière position acceptée et permet de recommencer. **Ctrl/Cmd Z** annule un déplacement terminé en une opération. Le schéma garde son cadrage pendant les mouvements ; **Ajuster la carte** recalcule explicitement l’étendue.

Dans **Carte → 3D** et **Montage**, un clic sélectionne l’élément. **M** affiche les flèches et le carré de déplacement dans le plan, **R** les anneaux, **F** cadre la sélection. Le glissement sur le fond ou le corps de l’objet commande la caméra. Le repère du PCB travaille en XY et tourne autour de Z. Dans **Montage**, le repère suit les axes du support et une transformation entraîne les descendants et les extrémités des fils.

Les objets physiques se déplacent sur trois axes. Le pas initial vaut 10 mm pour le laboratoire, 1 mm pour les formes imprimables et 0,5 mm sur la carte et le montage. L’accrochage angulaire vaut 15°. Le bouton du pas bascule en réglage libre. Pendant un essai, déplacer un objet physique produit une intervention datée. Les poignées restent accessibles par Tab et les touches fléchées. L’orientation dans le coin de la vue suit la caméra.

La file de sauvegarde est bornée et les positions en attente sont séparées du document natif. Les anciennes réponses ne font pas reculer un geste récent. Voir la qualification dans [l’état d’implémentation](implementation-status.md#déplacement-des-entités--042).

## Laboratoire et instruments

La physique, le firmware et le rendu utilisent des processus distincts. L’UI n’avance pas le circuit par image. Les demandes de lecture ne s’empilent pas : lecture nominale à 20 Hz, réduite en arrière-plan et au repos ; les courbes sont requêtées moins souvent et sont réduites avec conservation des extrema. Pause et pas manuel contrôlent le temps virtuel réel.

Les composants du panneau sont séparés en transport, contrôles de banc, profils et oscilloscope. Huit sondes peuvent être ajoutées, avec courbes distinctes et statistiques sur fenêtre. Les exports gardent les points bruts. Les états et messages sont présentés à proximité de leur action, et la structure du circuit est verrouillée pendant un essai actif pour conserver un contexte cohérent.

## Corrections de disposition et de Propriétés

La vidéo utilisateur `Screencast From 2026-11-17 03-58-39.webm` montre la version 0.2.0. Les défauts de taille SVG, de structure des champs et de hauteur des instruments étaient encore présents dans les sources 0.3.0 et ont été corrigés ensemble.

- Les références, valeurs, noms de broches et graduations PCB/schéma utilisent des tailles adaptées aux unités du document. Un `font-size: 12px` dans ce SVG correspondait à douze unités millimétriques, puis était agrandi par le viewport.
- `ui/NumberField` est partagé par les propriétés et instruments : libellé explicite, valeur et unité alignées, erreurs accessibles, virgule décimale, Entrée pour valider et Échap pour annuler. Les champs nominaux sont désactivés pendant un essai.
- Les mesures de Propriétés précèdent implantation et modèle thermique, devenus repliables. Seules les mesures s’abonnent aux trames fréquentes, pour préserver le focus des champs.
- `ui/BottomPanel` porte seul la hauteur des deux parcours d’analyse. Glisser sa poignée, utiliser Haut/Bas (Maj pour un pas plus grand), Début/Fin ou double-cliquer pour rétablir. Échap annule le glissement. Changer d’onglet conserve la hauteur ; contenu, études et événements défilent à l’intérieur. Le repli et la hauteur sont mémorisés ; une petite fenêtre borne la hauteur effective sans effacer le choix.
- Les graphiques mesurent leur propre zone avec `ResizeObserver` ; leurs textes ne sont plus étirés avec un `preserveAspectRatio="none"`.

Les tests de dimensionnement et le rendu React relié au vrai Rust couvrent limites de hauteur, changement d’onglet, repli et verrouillage de Propriétés. Les nouveaux parcours Playwright vérifient glissement, clavier, persistance, alignement valeur/unité et taille des textes SVG. Ces parcours s’exécutent dans Chromium avec le moteur Rust. Les images de la vidéo de la version 0.2.0 documentent l’état antérieur à la correction.

## Évidence disponible

`tests/viewport.test.mjs` vérifie la boucle, les géométries, les déplacements sans reconstruction des composants et la libération des ressources. Le cas de 500 résistances utilise sept lots de rendu et sept géométries partagées. Il mesure la construction côté processeur. La cadence sur une machine réelle se mesure séparément.

`tests/pcb-geometry.test.mjs` contrôle les volumes de 900 modèles et les ouvertures de perçage par lancer de rayons, y compris sur une carte de 1 000 vias. Sur deux rangées de broches et des trous décalés, le test compare la surface des deux faces à l’aire de la plaque diminuée de celle des ouvertures. Il borne aussi la somme des aires des rectangles qui entourent chaque triangle. Les parcours Playwright comparent les trois axes des repères après une rotation manuelle de chaque côté. Ils exercent aussi le zoom centré sur le pointeur, les deux faces, les réponses retardées et le retour à la comparaison 2D sans contexte WebGL.

### Mesures du 12 décembre 2026

Sur les 19 cartes optimisées enregistrées, un contrôle depuis chaque face a vérifié l’ouverture des 984 perçages dont 39 vias. Sans les pattes des composants, aucun rayon passant par le centre d’un trou n’a rencontré le substrat, une paroi métallisée ou une piste. L’écart maximal de surface avec le modèle à 16 côtés est inférieur à 0,0002 mm². Ce contrôle porte sur la géométrie numérique.

Sur le bras à six axes à 1 920 × 1 080, le 95ᵉ percentile des 120 intervalles entre poses de caméra rendues atteint **7,2 ms** dans le paquet Electron extrait sous Ubuntu 26.04 avec Intel UHD Graphics et Mesa. Dans Chromium avec SwiftShader, le parcours complet donne **31,9 ms**. Trois répétitions isolées donnent **31,4 ms**, **31,0 ms** et **31,3 ms**. Sur le même poste et avec le même moteur Rust, l’interface de départ de la révision `8add100` donnait deux fois **33,0 ms**. La première triangulation des nouveaux perçages donnait **47,7 ms** en médiane sur trois essais.

Le comparateur 3D utilise un protocole distinct. Deux vues de la carte ESP32 sont ouvertes côte à côte dans Electron à 1 920 × 1 080. Le test fait pivoter successivement chaque vue en attendant 16 ms entre deux déplacements de souris. Pour les deux rotations et les deux vues, le 95ᵉ percentile se situe entre **28,2 et 28,3 ms** sur quatre séries de 120 intervalles. Les repères des deux caméras sont alignés à la fin de chaque geste.

### Mesures des versions précédentes

Les tests React statiques utilisent le projet du vrai runtime Rust ; ils ne remplacent pas une vérification du rendu. La tentative Playwright de la version 0.3.1 était bloquée avant la page. La version 0.4.2 est vérifiée dans Chromium/SwiftShader, avec comparaison des canvas pendant les sauvegardes retardées et une carte de 500 composants. Le paquet Electron 0.7.0 extrait a démarré sur le bureau Ubuntu avec le helper SUID installé, dont l’empreinte correspond à celle du paquet. Le contrôle vérifie le premier rendu React et l’initialisation du moteur Rust.

Dans la version 0.7.0, une rotation baisse temporairement la résolution sous SwiftShader en qualité automatique ou rapide. La scène retrouve sa résolution de repos lorsque la caméra s’arrête. Un déplacement avec les poignées conserve sa résolution jusqu’à la sauvegarde, ce qui évite un changement de netteté au lâcher.

Sur le bras à six axes à 1920 × 1080, le 95e percentile des intervalles entre 120 poses de caméra rendues atteint **7,3 ms** dans le paquet Electron avec l’Intel UHD du poste. Dans Chromium, la RTX 3050 Ti a donné **20,7 ms**. Sur SwiftShader, le même geste a donné **96,5 ms avant optimisation** et **61,2 ms après optimisation**. Ces mesures portent sur une rotation de ce montage. La mémoire et les assemblages plus grands relèvent de campagnes distinctes. [Reproduire la mesure](industrial-workbench.md#distribution-et-qualification)

### Rejouer les contrôles sur un bureau Ubuntu

```sh
npm run check
GEN_VIEWPORT_EVIDENCE=/tmp/gen-electronic-viewport npm run test:e2e
npm run test:desktop
gen-electronic --check
gen-electronic --smoke-test
```

Vérifier en sombre et clair, à 1600×1000, 1280×800 et 640×760 : panneaux, sélection/déplacement, connexions 3D, dessus/cadrage, clavier, huit sondes, courbes, réglages live, code et fermeture pendant un calcul. Mesurer séparément les FPS et la mémoire après ajout/suppression, changement de qualité, perte/restauration WebGL et simulation longue. Le contrôle headless du paquet ne valide pas ces interactions graphiques.
