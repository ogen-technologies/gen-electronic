# Assistant et recherche globale — 0.4.0

**Ctrl/Cmd J** ouvre l’assistant dans l’explorateur de gauche. La scène et le suivi restent accessibles. Répétez le raccourci pour retrouver l’onglet précédent. **Ctrl/Cmd K** ouvre la recherche globale. Depuis ses résultats, vous pouvez ouvrir Carte ou Montage, afficher un composant ou transmettre votre saisie à l’assistant.

## Trouver et agir

La barre **Actions, vues, composants…** recherche dans les actions disponibles, les vues, les composants du document et le catalogue. Le champ reçoit le focus à l’ouverture. Les flèches parcourent les résultats ; Entrée active le résultat choisi, Échap ferme la recherche. Une action indisponible explique pourquoi et reste sans effet.

Les filtres **Tout**, **Actions et vues**, **Sur la carte** et **Catalogue** réduisent les résultats. Trois préfixes permettent la même recherche au clavier :

| Saisie | Résultat attendu |
| --- | --- |
| `> schema` | Ouvrir le schéma électrique |
| `@R1` | Sélectionner R1 dans le document et ouvrir Propriétés |
| `+ résistance axiale` | Ajouter le profil du catalogue à la carte |
| `4,7 kΩ` | Retrouver une valeur nominale sur la carte |
| `ESP32` | Retrouver le module présent ou ses profils de catalogue |

Les accents, virgules décimales et unités Ω/µ sont normalisés. Les références exactes et pièces du document passent avant le bruit du catalogue ; une faute simple de lettre est tolérée sur les mots assez longs. Au plus 60 résultats sont affichés. Six recherches récentes sont conservées dans les préférences locales ; les conversations ne sont pas enregistrées dans cet historique.

Pour une question ou une demande de circuit, **Aide** et **Conception** transfèrent le texte vers le bon mode de l’assistant. Le texte reste un brouillon : aucun appel au modèle n’est déclenché par la recherche.

## Comprendre ou concevoir

**Aide à l’application** explique les vues et outils à partir d’un guide de l’application livré avec Rust. Ce mode reste en lecture seule, même si le modèle tente d’émettre une commande.

**Conception électronique** propose soit d’améliorer le projet courant, soit de préparer une **Nouvelle carte**. Pour une création, préciser au minimum la fonction, l’alimentation et la charge ; ajouter les dimensions, interfaces et exigences de programme si nécessaires. Les réponses à une question de clarification sont prises en compte au message suivant.

Les trois conversations (aide, amélioration, nouvelle carte) gardent chacune leur brouillon et leurs échanges pendant la session. Fermer le dialogue ne les efface pas. **Nouvelle conversation** efface seulement le mode courant ; changer de document remet les trois conversations à zéro. Elles ne sont pas restaurées après redémarrage. Le contexte envoyé garde le brief initial et les échanges récents, dans la limite de huit messages / 32 Ko, avec indication dans l’interface.

Un aperçu montre les changements réels, les valeurs nominales et les contrôles Rust. Pour les circuits DC simples de sources/résistances/LED (24 pièces maximum), un essai numérique de 20 ms fournit aussi les tensions, courants et puissances dissipées calculés en Rust, séparément de l’explication du modèle. Cette durée ne valide pas la chauffe à long terme ; les circuits complexes restent à tester au laboratoire. **Nouvelle carte** affiche aussi un avertissement permanent : son application remplace composants, connexions, cuivre, programme et scène du document ouvert. Le bouton de remplacement est explicite. Une proposition périmée ou un essai actif empêche l’application ; Ctrl Z annule une application réussie.

Les **Outils de calcul sans modèle**, repliés en bas, restent disponibles sans LLM : analyse du dimensionnement et réduction heuristique des connexions. Ils suivent le même parcours d’aperçu et d’application.

## Langage graphique et mouvement

La recherche et l’assistant partagent les polices locales, les commandes en capsules et les deux thèmes de l’atelier. La palette multicolore demandée est limitée aux fonctions IA : cyan pour Aide, violet pour Conception, ambre pour Nouvelle carte, vert pour une connexion ou application réellement confirmée. Les couleurs sont partagées entre assistant et recherche dans `assistant.css`.

Les transitions de mode durent 160 ms. La dernière réponse apparaît sur 180 ms ; trois barres colorées s’animent uniquement pendant une demande active. Le mouvement réduit supprime ces animations et conserve les retours de couleur. Aucune dépendance d’animation ou police distante n’a été ajoutée.

## Vérification

Les tests de recherche couvrent classement, accents, unités, fautes simples et filtres. Le rendu React et les actions de l’atelier utilisent un vrai document fourni par le processus Rust. Les tests Playwright ajoutent recherche au clavier, sélection/ajout, transfert vers l’IA sans envoi, brouillons indépendants, attente, réponse longue, erreur récupérable, aperçu et captures aux tailles 1600×1000, 1280×800, 640×760 et 900×480.

Les états d’attente/réponse longue/erreur utilisent des messages de modèle contrôlés et explicitement nommés fixtures UI ; le document et les propositions de dimensionnement proviennent du vrai processus Rust. Ces fixtures ne qualifient pas une inférence. Les tailles ordinaires conservent le mouvement normal ; la fenêtre courte vérifie le mouvement réduit.

Dans l’environnement de réalisation, Chromium échoue avant la page (`sandbox_host_linux.cc`, `Operation not permitted`), y compris avec le navigateur déjà en cache. Les captures, le contraste calculé et le comportement graphique restent à vérifier sur le bureau Ubuntu. Le scan statique ne signale aucun défaut principal ; ses avis de gamme typographique, rayons et palette ne constituent pas une validation visuelle. La qualification du modèle et les limites du protocole sont décrites dans [l’assistant local](local-assistant.md).
