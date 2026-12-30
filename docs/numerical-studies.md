# Étudier les valeurs et tolérances

L’onglet **Études**, sous l’atelier, compare les variantes d’un circuit avec le moteur interactif Rust. Il est aussi accessible par la palette **Étudier les variantes**. Le projet et ses réglages restent inchangés pendant le calcul.

## Préparer une expérience

1. Choisir **Balayage de valeur** pour un paramètre à valeurs régulièrement espacées, en échelle linéaire ou logarithmique. Les valeurs logarithmiques doivent être strictement positives.
2. Ou choisir **Tolérances Monte-Carlo**, ajouter les paramètres concernés et leurs dispersions relatives en pourcentage. Les tirages sont uniformes et indépendants ; la graine rend les mêmes tirages reproductibles.
3. Choisir une sonde de composant ou la tension différentielle entre deux réseaux. Les unités sont SI : A, V, W, °C ou rad/s.
4. Choisir l’indicateur : valeur finale, moyenne temporelle, valeur efficace RMS, minimum ou maximum. Les seuils d’acceptation sont facultatifs et inclusifs.
5. Fixer la durée par variante, le début de la fenêtre de mesure et, si nécessaire, le pas maximal en secondes. Un champ de pas vide utilise la résolution automatique. L’ambiante, le scénario et le PWM proviennent des réglages du projet.
6. Calculer puis examiner le graphique, les valeurs, les échecs et les conditions du rapport.

Le circuit nominal est évalué d’abord. S’il ne peut pas être simulé, l’étude s’arrête avec une erreur. Ensuite, chaque variante valide son document puis résout son circuit. Une variante incompatible ou non convergente reste dans le rapport avec son erreur : elle n’est pas remplacée par une mesure nulle et compte comme hors intervalle lorsque des seuils sont définis. Une annulation ou un budget total dépassé arrête l’étude et ne publie pas un rapport partiel comme résultat complet.

Les tolérances doivent conserver toute leur plage dans les bornes du paramètre ; le moteur ne tronque pas la distribution pour l’y faire entrer. Une tolérance relative sur une valeur nulle ne la fait pas varier. Les paramètres discrets `polarity` et `closed` ne sont pas proposés comme variations continues.

## Mesures et statistiques

Les mesures utilisent **chaque pas convergé du solveur**, avant la réduction des courbes destinées à l’écran. Les moyennes tiennent compte du temps, pas du nombre de points affichés. Entre deux instants réguliers, le calcul intègre l’interpolation linéaire. Sur un front PWM, il utilise la valeur juste avant la commutation pour terminer l’intervalle et la nouvelle valeur pour commencer le suivant. Le saut instantané a une durée nulle.

```text
∫ x(t) dt  ≈ Σ dt × (x0 + x1) / 2
∫ x(t)² dt ≈ Σ dt × (x0² + x0×x1 + x1²) / 3
RMS = sqrt(∫ x² dt / durée de la fenêtre)
```

Si la fenêtre commence entre deux pas, sa première valeur est interpolée. Une fenêtre réduite à l’instant final retourne cette valeur, et sa valeur absolue pour RMS. Les extrêmes portent sur les valeurs résolues dans la fenêtre ; ils ne prédisent pas un pic plus court que le pas temporel.

Le rapport donne l’étendue, la moyenne entre variantes, l’écart type de population et les quantiles empiriques P05, médiane et P95, interpolés entre rangs. Les calculs en échec sont exclus de ces statistiques numériques mais inclus dans le dénominateur du nombre de variantes acceptées. Aucun intervalle de confiance ou rendement industriel garanti n’est calculé. Les résultats dépendent de la distribution choisie, du nombre de tirages, des modèles et des conditions initiales.

## Proposer une variante

**Prévisualiser** demande au runtime les valeurs du résultat conservé côté Rust. La requête transmet seulement l’identifiant du rapport et l’index de la variante. Elle ouvre une proposition dans l’assistant ; elle ne modifie pas encore le document.

**Appliquer cette proposition** utilise le mécanisme habituel de révision, validation, persistance atomique et historique. Seules les valeurs des composants sont proposées ; la durée et les réglages de l’expérience ne sont pas adoptés. Une modification du document, même suivie d’une annulation, rend l’ancien rapport périmé pour cette action. Les rapports restent consultables et exportables dans l’interface jusqu’à leur remplacement.

Un paramètre de calibre ou de puissance déclarée doit correspondre au composant physique sélectionné. Modifier sa valeur de catalogue ne lui procure pas un refroidissement ou une protection qui n’existe pas dans son modèle.

## Export et reproductibilité

- **JSON** conserve la requête, la graine, les paramètres tirés, les statistiques, erreurs, unités, conditions et identifiants du projet. Conserver aussi le `.genelec.json` correspondant à la révision étudiée ; le rapport ne contient pas le circuit complet.
- **CSV** fournit les valeurs et mesures de chaque variante. Les nombres utilisent le point décimal et les textes sont échappés, y compris les préfixes de formules de tableur.

La comparaison est disponible hors ligne sans ngspice ni modèle de langage. Elle ne compile ni n’exécute le firmware ESP32 ; son PWM reste un stimulus de banc. Les études ngspice, analyses fréquentielles, corrélations de tolérances, distributions gaussiennes et méthodes de recherche d’optimum restent à développer.

## Budgets

| Ressource                         | Limite                                             |
| --------------------------------- | -------------------------------------------------- |
| Variantes                         | 2 à 64, plus le circuit nominal                    |
| Paramètres simultanés             | 12 pour les tolérances, un pour un balayage        |
| Tolérance relative                | 0 à 50 %, sans dépassement des bornes du paramètre |
| Graine                            | Entier non signé 32 bits                           |
| Pas de calcul                     | 300 000 demi-pas acceptés par simulation, trois millions au total   |
| Travail numérique cumulé              | Un milliard d’unités pour l’étude entière      |
| Rapports conservés par le runtime | Huit, volatils ; un rapport affiché côté interface |

Les expériences partagent la limite de quatre tâches lourdes simultanées du runtime. Le moteur vérifie le minimum de demi-pas nécessaire avant de démarrer. Il décompte ensuite le travail d’assemblage du circuit, de calcul des résidus et de résolution du système, y compris les tentatives rejetées. Une variante ne peut donc pas réinitialiser le budget commun. Les variantes calculent les statistiques en flux et ne conservent pas leurs courbes de rendu complètes en mémoire.
