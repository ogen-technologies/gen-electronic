# Assistant local

L’assistant travaille en lecture seule pour les questions sur l’application. En mode conception, il prépare un aperçu sur la révision du projet. Dans le montage, il peut lire un essai enregistré et proposer une consigne mécanique datée. L’application de chaque proposition reste explicite.

La campagne 0.7.0 avec llama.cpp et Qwen2.5-1.5B-Instruct Q4_K_M, configuré à 32 768 tokens, couvre les demandes en plusieurs échanges, la suppression ciblée et les réseaux passifs. Les deux suppressions contrôlées ont conservé les pièces et connexions voisines. En simulation, le pont de deux résistances de 10 kΩ sous 10 V a donné 4,99999 V en sortie. Le filtre de 10 kΩ et 1 µF sous 5 V a donné 4,29528 V à 20 ms. Ces quatre scénarios ont abouti en une génération chacun. Le banc historique documente séparément les 26 scénarios et leur modèle. [Qualification étendue](assistant-qualification.md) · [Essai sur le montage](industrial-workbench.md)

Le bouton **Assistant** et **Ctrl/Cmd J** ouvrent deux modes : **Aide à l’application**, strictement en lecture seule, et **Conception électronique**, avec les cibles **Améliorer ce projet** et **Nouvelle carte**. Les conversations et brouillons restent indépendants pendant la session. Une demande incomplète peut recevoir jusqu’à trois questions ; les précisions suivantes réutilisent le brief initial. Voir [utilisation et recherche globale](assistant-search.md).

Les outils **Analyser le dimensionnement** et **Raccourcir les connexions** sont regroupés dans **Outils de calcul sans modèle**. Ils fonctionnent sans LLM et proposent eux aussi un aperçu avant application.

## Connexion locale

Démarrer votre serveur llama.cpp avec un GGUF adapté aux instructions et au JSON structuré :

```sh
llama-server --model /chemin/vers/modele.gguf --host 127.0.0.1 --port 8080 --ctx-size 32768 --parallel 1
```

L’application utilise **http://127.0.0.1:8080 par défaut**. Aucune variable n’est nécessaire pour cette adresse. Pour un autre port loopback, définir `GEN_ASSISTANT_URL` avant de lancer l’application. `localhost` est converti directement en `127.0.0.1` ; `http://[::1]:8080` est aussi accepté. Une adresse invalide n’est jamais remplacée par un service distant. Le modèle et son cache doivent tenir en mémoire ; l’application ne télécharge ni ne démarre un modèle implicitement.

Le bouton **Se connecter / Vérifier** interroge réellement `/props` avec une limite de cinq secondes. L’interface distingue adresse configurée et serveur joignable, puis affiche l’alias de modèle. Un indicateur vert confirme cette connexion, sans garantir la qualité des réponses. Le connecteur utilise les endpoints natifs `/apply-template`, `/tokenize` et `/completion`, avec `json_schema` et un état de fin explicite. Un serveur limité à une API de chat compatible ne suffit pas.

`GEN_ASSISTANT_CONTEXT_TOKENS` peut réduire le budget entre 8 192 et 32 768 tokens. Le serveur doit disposer d’au moins cette capacité par slot. Une capacité supérieure côté serveur ne relève pas le plafond applicatif. La variable facultative `GEN_ASSISTANT_MODEL` transmet l’alias souhaité au serveur.

## Prompts et frontières

Les instructions sont séparées dans `crates/adapters/prompts/` et intégrées au binaire Rust :

| Fichier | Responsabilité |
| --- | --- |
| `common.txt` | Français concis, sortie JSON, données non fiables, aucune action prétendument appliquée |
| `help.txt` + `application-guide.txt` | Aide ancrée dans les fonctions et libellés réellement livrés ; aucune modification |
| `design.txt` | Exigences, hypothèses, profils exacts, unités, questions bloquantes et distinction limites nominales / fonctionnement |
| `edit.txt` | Modification ciblée du document, au plus douze opérations brutes |
| `create.txt` | Carte complète : affectation compacte des broches aux réseaux, exemple de topologie série, implantation confiée à Rust |
| `repair.txt` | Une seule correction à partir de l’erreur réelle de validation et de la réponse rejetée |

Le guide de l’application est une source de confiance livrée par le développeur. Noms, catalogue, code, métadonnées, historique et réponses précédentes restent des données. Le JSON échappe les marqueurs courants de rôles avant le template. Les demandes ne donnent accès à aucun shell, fichier arbitraire, réseau distant, téléchargement ou flash USB.

Le mode Aide reçoit seulement la vue, une synthèse du document et la sélection ; ni catalogue complet ni firmware ne sont nécessaires. Rust refuse toute commande et tout plan de circuit dans ce mode, même si le modèle contourne sa grammaire.

La cible Projet courant reçoit les composants, réseaux, liaisons thermiques, réglages et profils figés effectivement utilisés. Le cuivre détaillé et les provenances longues sont explicitement omis. Le firmware complet est transmis seulement quand la demande le concerne et que la source tient dans 16 Ko ; sinon un remplacement du code est refusé. Les commandes brutes de monde physique, recette, symboles ou cuivre sont interdites.

La cible Nouvelle carte ignore le nom et les dimensions de l’ancienne carte. Le contexte indique seulement ce qui sera remplacé et les profils disponibles. Elle utilise des profils génériques de base puis des références pertinentes et diversifiées : les centaines de variantes de résistance ne doivent pas évincer source ou LED. Les références précises, comme 7805 ou ESP32, sont prioritaires ; AC et DC participent au classement. Les nombres servent à départager les composants d’une famille pertinente, sans faire remonter un actionneur de 50 mm pour une fréquence de 50 Hz. Seuls les profils détaillés utilisables sont transmis, au plus vingt. Une définition absente de ces profils est refusée.

## Budget de contexte

L’historique envoyé contient au plus huit messages / 32 Ko. Le client conserve le brief initial et les échanges récents ; l’interface le signale quand cette sélection devient nécessaire. Les conversations sont en mémoire, distinctes de l’historique d’annulation et du journal d’audit.

Le contrôle de tokens utilise le serveur réel :

1. `/apply-template` formate les instructions et les données, sans raisonnement interne demandé.
2. `/tokenize` compte les identifiants du prompt formaté avec ses marqueurs, sans réinsérer le BOS.
3. `entrée + sortie réservée + 64 ≤ budget` est exigé. Ces mêmes identifiants sont envoyés à `/completion`.

La réserve vaut 2 048 tokens en Aide et 4 096 en Conception. Si le prompt dépasse le budget, seuls les détails optionnels du catalogue passent de vingt à huit puis zéro ; le document utile n’est pas coupé silencieusement. Si cela ne suffit pas, la demande échoue avant génération. Une réponse tronquée ou arrêtée par sa limite de tokens est refusée.

## Transactions et plans de carte

Une modification ciblée emploie le discriminateur `action` :

```json
{
  "action": "propose",
  "summary": "Je propose de porter la charge à 200 Ω : environ 50 mA sous 10 V.",
  "commands": [{ "action": "setParameter", "id": "load", "key": "resistance", "value": 200 }],
  "circuit": null
}
```

Le projet courant décide également d’abord entre `clarify`, `explain` et `propose`. Les deux premières réponses ne contiennent aucune commande ; une proposition doit contenir des opérations. Une valeur déjà correcte appelle une explication sans lot.

Un ajout utilise un alias unique `$nom`. Rust rejoue les préfixes sur une copie, apprend les identifiants réels, puis résout les paramètres et connexions. `addComponent` laisse l’implantation à Rust ; `moveComponent` permet ensuite une position imposée par l’utilisateur. Alias inconnus, réutilisés ou visant une pièce supprimée sont refusés. `deleteComponent` retire déjà les broches de la pièce des réseaux ; les broches conservées ne doivent pas être débranchées pour nettoyer une suppression. Pour remplacer une charge câblée, les nouvelles pièces sont connectées avant de supprimer l’ancienne afin de conserver les rails et leur retour GND. Le discriminateur historique `type` reste compris pour compatibilité ; le schéma fourni au modèle utilise `action` pour guider les petits modèles dès le début de chaque opération.

Deux outils privés du connecteur deviennent des commandes ordinaires dans l’aperçu :

- `setResistanceForCurrent`, avec `id` et `target: {voltageAcrossVolts, currentAmps}`, calcule R=U/I dans Rust et modifie seulement la résistance. Il ne change pas la puissance nominale de la pièce. Sur une nouvelle carte, le même calcul utilise `resistanceForCurrent` sur la résistance, sans `values.resistance` concurrent.
- `patchFirmware`, avec `find` et `replace`, remplace un extrait littéral présent exactement une fois. Le reste du programme est conservé octet pour octet. Les extraits absents, ambigus, vides, sans effet et les sources hors budget sont refusés. Comme un remplacement complet du code, cet outil exige que la source complète ait été transmise au modèle.

Une nouvelle carte décide d’abord `action` : `clarify` pour les exigences manquantes, `explain` pour une réponse sans changement, `propose` pour une carte assez définie. La grammaire impose `circuit: null` et aucune opération aux deux premiers choix ; Rust vérifie aussi cette cohérence. La proposition emploie `commands: []` et un objet `circuit` contenant, dans cet ordre logique, `board`, `components`, `firmware`. Chaque pièce déclare `alias`, `definitionId`, `pinNets` et `values`. `pinNets` associe chaque identifiant de broche à un nom de réseau ; Rust regroupe ces affectations sans demander au modèle de répéter les broches dans une liste de réseaux. Ainsi `pinNets: {"1":"VCC","2":"LED_A"}` sur une résistance partage VCC avec la source et LED_A avec l’anode de la LED. Les anciennes listes de réseaux restent décodables pour compatibilité interne, mais ne sont pas exposées dans le contrat du modèle. Les identifiants sont ceux des profils, pas des numéros inventés. `firmware: null` crée un programme Arduino vide. Un programme demandé doit être complet et tenir dans 16 Ko.

Rust implante les empreintes de façon déterministe avec une marge de 3 mm aux bords et 2 mm entre pièces ; les dimensions des broches participent à l’encombrement. Une carte trop petite, un chevauchement ou une implantation explicite invalide est refusé. La grammaire de création est spécialisée avec les profils détaillés : identifiants, broches et paramètres forment des objets fermés. Un petit modèle ne peut pas prolonger ces dictionnaires avec des clés inventées. Rust vérifie encore la sortie indépendamment de cette grammaire.

Les broches détaillées sont décrites par `[identifiant physique, nom, rôle, clé lisible]`. Les composants à plusieurs broches utilisent des clés comme `IO23 [21]` ou `GND [14]` dans le contrat du modèle. Rust résout ces clés vers les identifiants physiques du profil figé ; les anciennes réponses numériques restent lisibles. Les différentes broches GND restent identifiables séparément, et deux écritures de la même broche sont refusées. Une nouvelle carte ESP32 doit connecter une vraie masse et son alimentation 3V3, sur deux réseaux distincts.

`requiredPins` vient des bornes réellement utilisées par le moteur, en conservant les bornes optionnelles documentées. La grammaire et Rust exigent notamment IN/GND/OUT pour le régulateur et les quatre bornes du pont. Un nombre explicite comme « exactement cinq composants » dans la demande courante fixe aussi les bornes de la liste et sa validation native ; un doublon ne peut pas être accepté comme s’il respectait le brief.

Les valeurs de fonctionnement doivent être explicites dans le plan : tension des sources, fréquence AC, résistance ou calcul R=U/I, capacité et seuil LED. La grammaire et Rust refusent leur omission ; le résumé ne peut pas annoncer une résistance de 300 Ω tout en laissant silencieusement le défaut de 1 kΩ du profil.

Une résistance imposée en ohms conserve une valeur directe ; le calcul est réservé au dimensionnement demandé. Un minimum explicite de puissance nominale, rattaché sans ambiguïté à la résistance, borne ses calibres proposés et est revérifié dans Rust. La dissipation calculée ne remplace pas ce minimum.

Un retour unique comme `GND_PWR` est normalisé vers la référence `GND`. Les retours distincts sont réunis lorsque le brief demande explicitement une masse commune. Le découplage demandé d’un MCU unique avec un condensateur unique est contrôlé par rapport aux véritables réseaux de 3V3/GND, puis une correction ciblée peut réparer sa broche mal affectée.

Le plan est compilé en commandes ordinaires et annule le contenu précédent seulement après application de l’aperçu. Cette implantation n’est pas une optimisation électrique ou un routage ; le routeur reste une étape séparée.

Les contrôles refusent notamment les réseaux dupliqués, les broches réutilisées, les alias inconnus, les erreurs de carte et les composants fonctionnels à deux bornes partiellement câblés ou court-circuités dans une nouvelle carte. Pour les éditions aussi, les nouveaux courts-circuits de sources, les LED directement aux bornes d’une source DC au-dessus de leur seuil et les nouvelles erreurs DRC bloquent la proposition et alimentent la correction. Un défaut déjà présent et inchangé ne bloque pas une réparation indépendante. Ces contrôles ne prouvent pas toutes les propriétés électriques d’un circuit.

Une validation échouée, y compris un lot sans effet, renvoie son erreur au modèle pour **une seule correction**. L’erreur précise les broches concernées et la réponse précédente est transmise sous forme de données JSON structurées. Après un second échec, l’utilisateur reçoit l’erreur et garde son brouillon. Il n’y a aucun remplacement automatique par un circuit générique ou une réponse inventée.

Pour un plan dont certains réseaux n’appartiennent qu’à une pièce, la correction utilise un contrat plus petit : `repairs` associe les seules broches signalées à des réseaux déjà déclarés. Rust rejette une affectation inchangée, une autre broche, un réseau inventé ou une entrée répétée, puis repasse le plan complet dans la validation normale. Cette passe évite qu’un modèle répète le même circuit en modifiant seulement son explication. Une question sans opération reste possible. Le plafond reste de deux générations pour toute la demande, même si un repli du contexte intervient entre elles.

## Application explicite

Le cas d’usage applique le lot sur une copie et calcule les changements et diagnostics. Rust conserve la proposition sous un identifiant et sa révision. Le client applique uniquement cet identifiant ; une proposition périmée, consommée ou un essai actif bloque l’écriture. Ctrl Z annule la transaction réussie.

**Nouvelle carte** affiche le remplacement des pièces, connexions, cuivre, programme et scène avant et après la réponse ; son bouton nomme ce remplacement. Les avertissements du moteur et la provenance du texte restent visibles. Les changements ajoutés affichent leurs valeurs nominales réelles, et un identifiant réutilisé avec une autre définition est décrit comme un remplacement.

Pour les petits circuits DC composés exclusivement de sources, résistances et LED (au plus 24 pièces), l’aperçu exécute aussi un **essai numérique Rust de 20 ms**. Tensions, courants et puissances dissipées sont affichés séparément de la prose du modèle. Il s’agit d’un essai court avec les réglages et modèles du projet, pas d’une mesure matérielle ni d’une validation thermique à long terme. Les circuits complexes gardent leur parcours explicite au laboratoire. Si cet essai échoue, un avertissement remplace les chiffres, sans résultat inventé. Les calculs en prose du modèle peuvent être faux : relancer le laboratoire après application, contrôler les mesures et qualifier les références physiques.

Le journal local `assistant-audit.json` garde les événements et résumés, sans dupliquer les prompts ni les sources complets. Les propositions sont volatiles et doivent être régénérées après redémarrage. Un échec du journal après application est signalé séparément.

## Limites de ressources

| Ressource | Limite |
| --- | --- |
| Contexte total | 32 768 tokens ; configurable à la baisse jusqu’à 8 192 |
| Réserve de réponse / marge | Aide 2 048, Conception 4 096 / 64 tokens |
| Demande / historique | 8 000 octets / huit messages, 8 000 chacun et 32 000 au total |
| JSON utile / résumé | 32 000 / 6 000 octets |
| Modification ciblée | 12 opérations brutes |
| Nouvelle carte | 48 composants, 96 réseaux, 384 broches, 256 paramètres, 512 commandes compilées |
| Firmware | 16 000 octets |
| Connexion / vérification / inférence complète | 2 s / 5 s / 300 s partagés entre appels et correction |
| Messages / prompt formaté / requête HTTP | 384 000 / 480 000 / 512 000 octets |
| Réponse HTTP | En-têtes 16 384 ; corps 524 288 octets |
| Propositions / événements d’audit | 32 / 100 |
| Journal | 1,5 Mo ; événements anciens retirés |

Les tailles sont des octets UTF-8. Le transport loopback ne résout pas de nom distant, n’utilise pas de proxy, refuse redirections, compression et réponses ambiguës. L’annulation ferme la requête ; l’arrêt du calcul côté modèle dépend du serveur.

## Qualification reproductible

```sh
npm run check
npm run verify:assistant          # serveur réel 127.0.0.1:8080
npm run verify:assistant -- --case=help,edit,create
npm run verify:assistant:extended
npm run verify:assistant:extended -- --case=edit-routed,delete-parallel,replace-load
npm run verify:assistant:extended -- --list
```

Le script utilise le même `LocalAssistant.respond_with`, tokenizer, résolveur et aperçu Rust que l’application. Six scénarios couvrent aide, demande de mutation en mode lecture seule, édition, création, clarification et précision via historique. Le rapport `qualification.json` rassemble les derniers résultats conformes, l’alias de modèle, les tokens réels et empreintes de requête/réponse ; le temps de transfert manuel du mode spool ne mesure pas la latence du modèle. Les circuits candidats sont appliqués à une copie et les cas électriques simples sont simulés. Le document original doit rester strictement identique. Les résultats locaux sont dans `.tooling/assistant-validation/`.

Le mode `--spool` est réservé aux environnements de qualification dont seul un transport HTTP externe est autorisé : il expose chaque requête dans `pending.json`, attend sa réponse réelle puis poursuit le pipeline Rust. Il ne simule pas le modèle.

La qualification étendue passe par le vrai RPC natif, un relais loopback vers le serveur réel et des répertoires de données séparés pour chaque scénario. Les 26 cas comprennent conservation d’un PCB routé, suppressions, ajouts sans suppression, remplacements, créations, dimensionnement, clarification, suivi, valeur invalide, proposition périmée et firmware. Les assertions contrôlent les composants, valeurs et connexions produits ; les mesures proviennent du moteur du laboratoire. Les lots sont appliqués puis annulés dans ces seuls projets temporaires. Le scénario ESP32 compile le C++ généré et vérifie le clignotement dans le moteur natif. Le premier passage peut télécharger le SDK ; le cache de compilation créé par ce scénario est supprimé en fin d’essai.

Chaque campagne conserve les requêtes/réponses HTTP, tokens réellement envoyés, snapshots, résultats et empreintes du binaire, des prompts et du banc de qualification dans `.tooling/assistant-validation/extended/<date>/`. `--skip-firmware` marque explicitement le cas ESP32 comme partiel et termine avec un code non nul : ce résultat ne qualifie pas le programme. Les essais précédents et leurs échecs restent disponibles pour comparer les itérations.

Le serveur utilisateur `gemma-4-e4b-it-q4_k_m` a permis de tester de vraies inférences le 17 novembre 2026. L’édition d’une charge 100→200 Ω sous 10 V calcule environ 49,99 mA. Une carte 80×60 mm, source 5 V, LED 2 V et résistance série 330 Ω est produite dès la première réponse avec le format compact ; le moteur Rust mesure environ 9,21 mA et 28 mW dans la résistance. La demande d’alimentation sans tensions ni charge reçoit des questions sans opérations. Une réponse via historique produit également ce montage après précision des tensions. Les premières itérations ont aussi révélé des opérations sans effet, des réseaux redondants et des calculs en prose inexacts : cette qualification limitée ne garantit pas le comportement général d’un petit modèle local.

Les tests sans modèle couvrent les refus de protocole, les budgets, le mode Aide, une correction bornée, le câblage réel d’une LED et une carte de seize résistances dépassant douze opérations. La validation graphique des nouvelles surfaces reste à effectuer sur le bureau Ubuntu ; la tentative de la version 0.4.0 était bloquée avant le rendu Chromium.

Les six cas ont un résultat conforme avec ce serveur. Les branches Aide/édition ont été qualifiées dans le passage complet ; après le dernier ajustement de la cible Nouvelle carte, création, clarification et suivi ont été requalifiés ensemble : décisions `propose`, `clarify`, `propose` dès la première génération, avec respectivement 20, 0 et 18 opérations compilées. Dans les six cas, le snapshot original est inchangé. Ces cas déterministes ne constituent pas une garantie générale sur un LLM.
