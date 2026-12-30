# Qualification de l’assistant local — 0.4.1

Le 17 novembre 2026, les dernières exécutions des **26 scénarios** sont conformes avec le serveur utilisateur `gemma-4-e4b-it-q4_k_m`, sur `127.0.0.1:8080`. Les assertions électriques et de conservation actuelles ont également été réexécutées sur les résultats natifs enregistrés.

Les résultats réunissent une campagne complète et des requalifications ciblées après correction, réparties sur plusieurs révisions. Chaque scénario conserve sa date, le hash du binaire, les hashes des prompts, les requêtes/réponses et le résultat. Le [rapport consolidé local](../.tooling/assistant-validation/qualification-extended.json) indique cette provenance ; les campagnes et leurs échecs intermédiaires restent disponibles dans `.tooling/assistant-validation/extended/`.

| Domaine | Cas couverts |
| --- | --- |
| Aide | Navigation et demande de suppression en mode lecture seule |
| Éditions | PCB routé conservé, valeur déjà correcte, dimensionnement d’une charge MOSFET, métadonnées hostiles, suivi 100→200→400 Ω, fréquence du programme |
| Composition | Retrait d’une pièce inutilisée, suppression d’une branche parallèle, ajout sans suppression, remplacement par deux résistances physiques |
| Création | LED calculée depuis une carte vide, remplacement d’un projet, diviseur, trois branches LED, RC, 7805, redresseur AC |
| ESP32 | LED GPIO23 avec programme compilé et exécuté ; ADC34 avec deux alimentations, diviseur et filtrage |
| Clarification | Alimentation non définie, composant inconnu, réponse aux précisions |
| Transactions | Proposition périmée, valeur négative, application unique et annulation des lots |

Les essais passent par le vrai RPC Rust et le vrai serveur llama.cpp, avec un répertoire de données par cas. Les projets utilisateur restent en dehors du banc. L’application des propositions et leur annulation se font dans ces seuls projets temporaires.

## Mesures indépendantes du texte du modèle

| Cas | Résultat du moteur |
| --- | --- |
| Charge 200 Ω sous 10 V | 49,987 mA |
| LED 5 V / seuil 2 V / résistance calculée 300 Ω | 10,112 mA ; 30,675 mW ; calibre respecté à 0,125 W |
| Régulateur 7805, entrée 12 V et charge 1 kΩ | Sortie 4,99975 V |
| Redresseur 12 V crête / 50 Hz, filtrage 100 µF / 1 kΩ | 10,085 V à 80 ms |
| Diviseur 50 kΩ / 10 kΩ vers ADC34 | 1,999998 V à 20 ms |
| Programme ESP32, GPIO23 alterné toutes les 500 ms | Image de 4 Mo compilée ; temps virtuel 1,135 s ; courant LED entre environ 0 et 3,898 mA |

Le programme ESP32 a été compilé avec le SDK géré puis exécuté par le moteur natif. Le journal de compilation et le hash de l’image sont conservés avec le résultat. Son cache de compilation temporaire est supprimé après l’essai. Aucun flash USB n’a été effectué.

Le plus grand contexte réservé des derniers résultats vaut **19 304 tokens**, entrée réellement envoyée, sortie réservée et marge comprises, pour un plafond applicatif de **32 768**.

## Corrections issues des essais

- Décision `clarify` / `explain` / `propose` avant les opérations, y compris sur le projet courant.
- Suppressions qui conservent les connexions des pièces restantes ; remplacement câblé avant retrait de l’ancienne charge.
- Implantation automatique Rust et refus des nouveaux défauts DRC, courts-circuits et LED sans limitation.
- Récupération des références précises ; recherche qui distingue LED et OLED et filtre les mots génériques du brief.
- Calcul R=U/I dans Rust, valeurs de fonctionnement obligatoires et protection des résistances imposées en ohms contre un recalcul non demandé.
- Minimum de puissance nominale explicite dans le contrat et contrôlé indépendamment de la dissipation.
- Clés de broches lisibles, bornes fonctionnelles obligatoires et vérification de l’alimentation/masse ESP32.
- Référence de masse unique normalisée ; partage des retours lorsque la demande impose explicitement une masse commune.
- Contrôle du découplage demandé pour le cas non ambigu d’un MCU et d’un condensateur ; correction bornée de la seule broche concernée.
- Corrections structurées limitées aux broches et réseaux admissibles ; deux générations maximum, même après repli du contexte.
- Patch firmware littéral unique, avec conservation des autres octets et contrôle de la source complète.
- Échappement des marqueurs de rôle dans les données et dans les libellés du schéma dynamique.

Les textes libres du petit modèle peuvent encore être verbeux, employer du LaTeX ou commenter un calcul incorrectement. Les valeurs et connexions de l’aperçu et les mesures Rust restent les références techniques. Cette matrice couvre un minimum fonctionnel ; de nouvelles demandes nécessitent toujours la revue de leur proposition et les contrôles adaptés au circuit.

## Reproduire

```sh
npm run check
npm run verify:assistant:extended
npm run verify:assistant:extended -- --case=esp32-blink,esp32-adc-divider
npm run verify:assistant:report
```

`--list` affiche les 26 noms. Le premier essai ESP32 peut télécharger le SDK. `--skip-firmware` produit un résultat partiel et un code de sortie non nul. Le rapport consolidé sélectionne la dernière exécution de chaque scénario, y compris un échec récent ; il conserve les révisions et vérifie les assertions actuelles sur les résultats enregistrés.
