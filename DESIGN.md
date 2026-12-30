---
name: Gen Electronic
description: "Système graphique de l’atelier Gen Electronic."
colors:
  primary: "#66b6ff"
  accent-soft: "#66b6ff1c"
  app-bg: "#0a101a"
  panel: "#111e2bea"
  surface-solid: "#131f2e"
  field: "#0c1623"
  raised: "#ffffff0c"
  text: "#edf4f2"
  muted: "#a0b2b1"
  border: "#ffffff23"
  border-subtle: "#ffffff10"
  hover: "#ffffff15"
  warning: "#e7c586"
  danger: "#ffab9e"
  live: "#7ee6aa"
  canvas: "#0b1423"
  light-app-bg: "#edf0f2"
  light-panel: "#ffffff"
  light-surface-solid: "#ffffff"
  light-field: "#f8f9fa"
  light-primary: "#155e9c"
  light-text: "#202a34"
  light-muted: "#465561"
  light-border: "#bdc7ce"
  light-warning: "#79500e"
  light-danger: "#a53032"
  light-live: "#166644"
typography:
  headline:
    fontFamily: "'Manrope Variable', sans-serif"
    fontSize: "25px"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.03em"
  title:
    fontFamily: "'Manrope Variable', sans-serif"
    fontSize: "22px"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.025em"
  panel-title:
    fontFamily: "'Manrope Variable', sans-serif"
    fontSize: "16px"
    fontWeight: 650
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'DM Sans Variable', sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "'DM Sans Variable', sans-serif"
    fontSize: "13px"
    fontWeight: 500
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace"
rounded:
  control: "14px"
  panel: "24px"
  dialog: "28px"
  stage: "32px"
  pill: "999px"
  icon-button: "50%"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "20px"
  space-6: "24px"
  space-8: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "color-mix(in srgb, var(--accent) 12%, #080d17)"
    rounded: "{rounded.pill}"
    padding: "13px 22px"
  button-primary-hover:
    backgroundColor: "color-mix(in srgb, var(--accent), white 35%)"
  button-secondary:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "10px 18px"
  button-icon:
    textColor: "{colors.muted}"
    rounded: "{rounded.icon-button}"
    height: "44px"
    width: "44px"
  input:
    backgroundColor: "{colors.field}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  view-navigation:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.pill}"
    padding: "3px"
  micro-badge:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.muted}"
    rounded: "{rounded.pill}"
    padding: "2px 7px"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.panel}"
  dialog:
    backgroundColor: "{colors.surface-solid}"
    textColor: "{colors.text}"
    rounded: "{rounded.dialog}"
    padding: "32px"
    width: "min(640px, 100%)"
  window-control:
    textColor: "{colors.muted}"
    rounded: "{rounded.icon-button}"
    height: "44px"
    width: "44px"
  command-trigger:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.muted}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
---

# Design System: Gen Electronic

## Overview

L’atelier utilise un fond bleu nuit, un accent bleu, des boutons en forme de capsules et des cibles rondes pour les actions à icône. Les titres utilisent Manrope et les textes DM Sans.

La profondeur vient de surfaces légèrement transparentes, de contours discrets et d’ombres mesurées. Le thème clair garde la même géométrie ; le mode performance remplace les effets par des surfaces pleines. Les états électriques, les avertissements et les erreurs conservent leur sens propre.

### Principes visuels

- Manrope pour les titres ; DM Sans pour les textes et commandes.
- Capsules pour les actions textuelles ; cibles rondes pour les icônes.
- Tokens communs aux thèmes sombre et clair, aux dialogues et aux panneaux.
- Focus visible, mouvement réduit et surfaces pleines en mode performance.

Les couleurs et les dimensions sont définies dans [tokens.css](apps/desktop/src/styles/tokens.css). Les règles de base se trouvent dans [foundation.css](apps/desktop/src/styles/foundation.css) et les boutons dans [controls.css](apps/desktop/src/styles/controls.css). L’entrée unique [index.css](apps/desktop/src/styles/index.css) charge les polices puis les styles dans les couches `reset, base, layout, components, views, utilities`. Les valeurs calculées gardent leurs variables CSS afin de suivre les préférences réelles.

### Logo

Le [monogramme G](apps/desktop/public/brand/logo.svg) reprend les coudes à 45° des pistes d’un circuit imprimé. Sa barre centrale se termine par une pastille percée. Le fond, le perçage et l’espace entre les deux pistes restent transparents. Le bleu et le turquoise s’éclaircissent sur les surfaces sombres grâce au `color-scheme` de l’atelier.

Le bandeau associe le symbole de 32 px au nom en Manrope, en graisses 780 et 480. À 700 px de largeur et en dessous, le symbole mesure 28 px. Jusqu’à 390 px, il apparaît seul dans un lien de 44 px nommé « Gen Electronic ». Au démarrage, il mesure 56 px.

Après une modification du SVG, `npm run build:icons` utilise Chromium de Playwright pour régénérer les PNG, l’ICO Windows et l’ICNS macOS. Les icônes fixes reprennent les couleurs du thème clair.

## Colors

La palette associe des surfaces bleu nuit à un bleu clair réservé aux actions, aux choix actifs et au focus.

### Primary

- **Bleu accent** (`primary`) : boutons primaires, icônes actives, actions de l’assistant et liens.
- **Bleu de sélection** (`accent-soft`) : fond des vues choisies, des outils actifs et des commandes secondaires mises en avant.
- Le texte du bouton primaire et sa teinte de survol dérivent de l’accent via les mélanges CSS du socle ; ils ne constituent pas une seconde couleur d’identité.

### Neutral

- **Fond bleu nuit** (`app-bg`) : fond de base. L’enveloppe standard ajoute les deux dégradés radiaux existants de `--background-app`.
- **Panneau bleu nuit** (`panel`) : Bibliothèque et Propriétés. **Surface pleine** (`surface-solid`) : dialogues, menus et panneaux superposés.
- **Fond de champ** (`field`) : saisie et réglages. **Surface relevée translucide** (`raised`) : boutons secondaires, navigation segmentée et badges.
- **Texte principal**, **texte secondaire**, **contour**, **séparateur discret** et **survol** reprennent leurs rôles sémantiques. Les opacités font partie des couleurs extraites.
- **Fond de carte** (`canvas`) reste une surface de travail sombre ; il n’est pas remplacé par un fond de document blanc dans le thème clair.

### Semantic states

- **Avertissement ambre** (`warning`) : avertissements et modifications non enregistrées.
- **Erreur corail** (`danger`) : erreurs, champs invalides et action de fermeture au survol.
- **Activité verte** (`live`) : indicateurs d’activité et d’enregistrement.

**The Semantic States Rule.** Le bleu porte l’action et la sélection ; l’ambre, le corail et le vert restent attachés aux avertissements, erreurs et activités. Le changement de thème conserve ces rôles.

### Light theme

Les panneaux blancs se détachent sur un fond gris clair. Le texte graphite donne la priorité aux valeurs mesurées. Le bleu plein signale l’action principale, un fond bleu pâle marque la sélection et un fond gris indique le survol. Sur la scène technique, les commandes et la légende thermique utilisent un fond graphite et des graduations claires. Ces rôles s’appliquent aussi lorsque les effets visuels sont réduits. [Palette](apps/desktop/src/styles/tokens.css) · [Composants du thème clair](apps/desktop/src/styles/light.css)

Les rampes tonales du sidecar sont des aides de présentation synthétisées à partir de ces couleurs, pas de nouveaux tokens de production.

## Typography

**Display Font:** Manrope Variable, avec repli sans-serif.  
**Body Font:** DM Sans Variable, avec repli sans-serif.  
**Label/Mono Font:** la pile monospace du système pour le code, les unités techniques et les raccourcis.

Les titres sont compacts, légèrement resserrés, sans grande typographie d’affiche. Les commandes et informations utilisent une taille régulière adaptée à un outil dense.

### Hierarchy

- **Headline** : titre de dialogue, rôle `headline` ; sa taille descend à (22px) sous (700px).
- **Title** : titre de l’atelier, rôle `title` ; il descend à (18px) sous (1100px).
- **Panel title** : titres courts, rôle `panel-title`.
- **Body** : texte courant, rôle `body`. Les sous-titres de dialogue utilisent (13px), une hauteur de ligne de (1.7) et une largeur maximale de (60ch).
- **Label** : actions secondaires, rôle `label`. Les aides et métadonnées emploient généralement (12px) ; les badges et la barre d’état emploient (11px).
- **Mono** : code et raccourcis ; les champs numériques utilisent des chiffres tabulaires.

Utiliser les deux familles variables locales avec leurs noms CSS exacts.

Les fichiers WOFF2 et leurs licences sont intégrés dans [design-system/fonts](apps/desktop/src/styles/design-system/fonts). Les déclarations utilisent `font-display: swap` ; Manrope couvre les graisses (200–800) et DM Sans (100–1000).

## Layout

L’enveloppe occupe la hauteur disponible (`100dvh`) et distribue l’espace en colonnes et lignes flexibles. Le bandeau mesure (60px). Les zones de travail gardent `min-width: 0` et `min-height: 0` ; le défilement appartient aux listes, aux résultats et aux dialogues plutôt qu’au document entier.

Le rythme spatial reprend les pas `space-1` à `space-8` du frontmatter. L’atelier utilise une gouttière latérale de (16px), des intervalles de panneaux de (14px) et un intervalle central de (12px). Les deux panneaux latéraux mesurent (260px) et (300px), puis (240px) et (280px) sous (1400px).

Les boutons Bibliothèque et Propriétés indiquent leur état avec `aria-expanded` et désignent leur panneau avec `aria-controls`. À partir de 1100 px, l’atelier restaure la disposition choisie. Dans une fenêtre plus étroite, il démarre avec les panneaux repliés. Un seul panneau superposé de 320 px au maximum peut s’ouvrir. Échap le referme et rend le focus à son bouton. Le passage en fenêtre compacte conserve un assistant en cours d’utilisation. Les panneaux repliés portent `hidden`.

### Instruments et propriétés

Les commandes principales gardent une hauteur de (44px). Les champs numériques et commandes secondaires denses utilisent `--control-height` (36px), augmenté à (44px) avec un pointeur tactile. Un libellé reste séparé du cadre de saisie ; la valeur et son unité partagent une ligne, sans retour de l’unité. Dans Propriétés, la grille aligne libellés et valeurs ; X/Y restent sur deux colonnes. Les messages de validation sont reliés au champ et les unités sont décrites aux technologies d’assistance.

Propriétés regroupe identité, paramètres nominaux, mesures, implantation, modèle thermique, broches et provenance. Les mesures précèdent les réglages secondaires repliables. Pendant un essai, les champs physiques sont désactivés et un lien ouvre le Banc d’essai. Seul le sous-composant Mesures s’abonne aux trames rapides du laboratoire.

Le panneau inférieur possède un propriétaire de taille unique (`BottomPanel`), indépendant des onglets et du mode d’analyse. Sa hauteur choisie et son repli sont mémorisés localement. Le contenu défile dans le panneau. La poignée supérieure accepte glissement, flèches haut/bas, Maj pour un pas plus grand, Début/Fin et double-clic pour rétablir ; Échap annule un glissement. Le calcul de hauteur réserve 220 px à la scène lorsque la fenêtre permet aussi de garder 120 px pour les instruments. Le choix enregistré se réapplique à l’agrandissement.

L’éditeur de firmware utilise le texte, le curseur et le focus du thème actif. Tab indente, Maj+Tab revient au contrôle précédent et Échap rejoint la console. Les indications de zoom et de dimensions restent claires sur le fond sombre de la scène dans les deux thèmes.

Les textes du document PCB/schéma sont exprimés dans ses unités (millimètres), séparément de la typographie UI. Les axes des courbes utilisent les dimensions réelles de leur zone pour conserver les proportions de leurs caractères au redimensionnement.

### Adaptive behavior

- Sous (1400px), le bandeau et les panneaux se resserrent.
- Sous (1100px), les commandes secondaires du bandeau se simplifient et les panneaux se superposent.
- Sous (700px), un menu compact regroupe les actions du projet ; les vues gardent leurs icônes et noms accessibles, et les formulaires passent sur une colonne.
- Sous (390px), la marque se réduit à son pictogramme et les actions de l’atelier se répartissent sur la largeur.
- Pour une hauteur inférieure à (700px), les instruments et les espacements verticaux se réduisent.
- Une requête de conteneur à (720px) compacte la navigation des vues ; une autre à (640px) place les études sur une colonne selon l’espace disponible dans les instruments.

Ces règles sont extraites de [responsive.css](apps/desktop/src/styles/responsive.css), [utilities.css](apps/desktop/src/styles/utilities.css), [ApplicationFrame.tsx](apps/desktop/src/ui/ApplicationFrame.tsx) et [preferences.ts](apps/desktop/src/core/preferences.ts) ; leur présence dans les sources ne vaut pas validation graphique à ces dimensions.

## Elevation & Depth

La profondeur combine des fonds tonaux, un léger reflet intérieur et des ombres douces. Les panneaux ordinaires utilisent `--surface-edge` et `--surface-shadow`. Les dialogues ont une ombre plus ample ; le voile sous le bandeau utilise un flou de (8px). Les boutons primaires de l’atelier conservent leur changement de fond, leur déplacement de survol de (1px) et l’ombre d’accent du socle au survol. Au repos, le bouton primaire reste sans ombre.

Les valeurs exactes d’ombres sont consignées dans `extensions.shadows` du sidecar. Le mode performance retire les filtres, flous, ombres et fonds d’ambiance, puis applique les surfaces pleines. Il conserve les actions et leurs états. Ne pas ajouter d’effets ligne par ligne dans les collections.

Les durées de changement d’état sont `--motion-fast` (160ms) et `--motion-base` (260ms). Le chargement dispose d’un indicateur tournant ; `prefers-reduced-motion: reduce` désactive les animations et transitions du socle et réduit les durées complémentaires à (0.01ms). Le changement d’état reste immédiat.

## Shapes

Les capsules et les cibles rondes forment le vocabulaire des commandes. Les champs utilisent l’arrondi `control`, les panneaux l’arrondi `panel`, les dialogues l’arrondi `dialog` et la scène de travail l’arrondi `stage`. Les contours sont fins et discrets ; les éléments sélectionnés ajoutent un fond bleu doux ou un contour d’accent.

Sur petit écran, la scène réduit son rayon à (20px). Les lignes de catalogue et d’export restent organisées en listes : ne pas transformer chaque ligne en nouveau panneau vitré.

## Components

### Buttons

Les actions textuelles sont des capsules lisibles. Le bouton primaire reprend l’accent, une graisse de (650) et une hauteur minimale de (52px). Les secondaires utilisent une surface relevée, une graisse de (500) et une hauteur minimale de (44px). Le survol modifie le fond ; le primaire se lève légèrement puis revient au repos à l’activation. Les contrôles désactivés portent une opacité de 0,5.

Les actions à icône et commandes de fenêtre utilisent des cibles rondes de (44px). L’état actif associe l’accent à son fond doux. Les icônes sont des SVG cohérents et possèdent un nom accessible.

**The Control Geometry Rule.** Une action textuelle utilise une capsule ; une action à icône utilise une cible ronde. Les commandes principales de l’atelier et de la fenêtre gardent une cible d’au moins 44 px.

### Chips

Les compteurs et micro-badges sont de petites capsules de texte (11px), avec chiffres tabulaires, fond relevé et texte secondaire. L’état d’avertissement emploie l’ambre et son fond sémantique. Ce sont des indicateurs, sans cible d’interaction ajoutée par défaut.

### Cards / Containers

Les panneaux regroupent des listes ou réglages ; ils ne sont pas un habillage à répéter sur chaque ligne. Bibliothèque et Propriétés partagent la surface `panel`, l’arrondi `panel` et les mêmes règles de profondeur. Le mode compact remplace leur fond par `surface-solid`.

### Inputs / Fields

Les champs ont un fond dédié, un contour d’un pixel et l’arrondi `control`. Les champs simples atteignent au moins (44px). Les champs numériques alignent une valeur tabulaire et son unité dans une seule enveloppe ; `:focus-within` ajoute un contour d’accent intérieur de (2px). L’invalidité utilise le contour corail et un message textuel.

Le focus de l’atelier repose sur `:focus-visible`, avec un contour d’accent de (2px) décalé de (4px) sur les actions, les liens et le menu compact. Les champs utilisent un décalage intérieur de (−2px). Les libellés restent explicites. Sous (700px), la saisie passe à (16px).

### Navigation

Les vues Schéma, Carte 2D, Vue 3D et Code partagent un groupe en capsule. Les boutons au repos utilisent le texte secondaire ; la vue active associe l’accent et son fond doux avec `aria-pressed`. La navigation conserve les noms accessibles lorsque l’espace impose de ne montrer que les icônes.

### Dialogs

Le dialogue standard a une largeur maximale de (640px), ou (900px) pour la variante large. Il reste sous le bandeau natif, garde une hauteur maximale calculée et défile en interne. Le titre reçoit le focus ; les actions principales restent dans le pied du dialogue.

[Dialogs.tsx](apps/desktop/src/ui/Dialogs.tsx) et [useModalFocus.ts](apps/desktop/src/ui/useModalFocus.ts) déclarent le rôle modal, isolent l’arrière-plan, parcourent les cibles visibles, ferment avec Échap et restaurent le focus. Les commandes natives de fenêtre sont préservées. Sous (700px), le pied se met en colonne et les boutons prennent la largeur disponible.

### Window controls and command palette

Le bandeau déplaçable exclut explicitement ses contrôles de la région de déplacement. [WindowControls.tsx](apps/desktop/src/ui/WindowControls.tsx) affiche Réduire, Agrandir/Restaurer et Fermer uniquement quand le pont natif est disponible ; les noms et pictogrammes suivent l’état de la fenêtre. Le survol de Fermer utilise la couleur d’erreur. Le déclencheur de commandes est une capsule avec icône, libellé et raccourci `Ctrl K`.

Un bandeau minimal dans [index.html](apps/desktop/index.html), [startup.css](apps/desktop/public/startup.css) et [startup.js](apps/desktop/public/startup.js) assure la continuité des trois commandes natives avant le chargement de React, y compris si un import échoue. ApplicationFrame le remplace au montage.

## Do's and Don'ts

### Do:

- Do reprendre les tokens sémantiques existants pour les nouvelles surfaces et leurs états.
- Do préserver le contraste de rôle entre l’action bleue, l’avertissement ambre, l’erreur corail et l’activité verte.
- Do garder un nom accessible et un focus visible pour chaque action à icône.
- Do conserver le repli indépendant de Bibliothèque et Propriétés sur grand écran, et leur ouverture exclusive sous 1100 px.
- Do adapter les nouvelles surfaces aux thèmes clair et sombre, au mode performance et au mouvement réduit.
- Do vérifier le rendu dans l’application Electron sur les tailles cibles avant d’affirmer une fidélité visuelle.

### Don't:

- Utiliser les ressources locales de l’atelier pour conserver le fonctionnement hors ligne.
- Don't remplacer les icônes SVG par des emoji ou ajouter une identité graphique différente.
- Don't empiler un flou ou une ombre sur chaque ligne d’une collection défilante.
- Don't laisser les contrôles d’un panneau replié dans l’ordre de navigation clavier.
- Don't confondre un aperçu documentaire de composant avec une vérification du rendu ou du comportement natif.
