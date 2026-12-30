# Préparer une livraison de Gen Electronic

Le [guide d’installation](installation.md) accompagne les installateurs. Le dossier local `release/` est exclu de Git. Les archives de recette contiennent des journaux, des traces et des informations sur les machines de test. Conservez-les séparément des téléchargements publics.

Pour compiler du C++ ESP32, le premier essai prépare le SDK. Sur Ubuntu, APT installe Python 3 avec l’atelier. Le dossier optionnel `sdk-linux-x64` permet une première compilation hors ligne. Depuis le dossier de distribution, démarrez l’application avec le kit disponible localement.

```sh
GEN_SDK_ARCHIVES="$PWD/sdk-linux-x64" gen-electronic
```

## Reproduire la recette

Construire à partir d’une révision Git propre avec les [prérequis de la plateforme](demarrage.md). Exécuter `npm run setup`, puis `npm run build:linux` sur chaque Ubuntu, ou `npm run build:windows` avec les compilateurs UCRT64 et NSIS. `GEN_MAKENSIS` accepte un chemin explicite. Le paquet contient la révision des sources et l’empreinte du moteur. Un même paquet passe par l’installation, les essais puis la distribution.

1. Depuis cette révision, exécuter `npm run qualify:source -- <distribution>`. Cette commande construit et lance les tests Rust, JavaScript et Playwright. Le navigateur de test doit être installé. Sur les machines de recette Ubuntu minimales, installez aussi `libglib2.0-bin` pour que le banc puisse ouvrir un projet avec le lanceur du bureau `gio`.
2. Sur une machine de recette vierge de chaque cible, lancer `npm run qualify:install -- --package <installateur> --dir <distribution>`. Sur une seconde instance vierge, ajouter `--previous <ancien-paquet>` pour tester la mise à niveau et le projet existant. Pour Windows, le ZIP portable 0.7 est également accepté. Les deux essais alimentent le même dossier.
3. Sur le bureau de test équipé d’un GPU, lancer `npm run qualify:desktop -- --package <installateur> --dir <distribution>` en tant qu’utilisateur ordinaire. Sur un poste de recette hors ligne, fournir le kit via `GEN_SDK_ARCHIVES`. Le contrôle démarre l’application installée, vérifie le bac à sable, le parcours métier, les trois machines et 120 poses de caméra à 1920 × 1080.
4. Depuis la révision candidate, exécuter `npm run verify:release -- --target all --dir <distribution> --revision HEAD`. Pour vérifier une plateforme, choisir `ubuntu`, `ubuntu-24.04`, `ubuntu-26.04` ou `windows-11`. Pour vérifier une livraison archivée, fournir son identifiant Git complet dans `--revision`. Le code 2 indique un justificatif manquant, invalide ou rattaché à une autre révision. Conserver les justificatifs, les journaux et le SHA-256 avec l’installateur.

## Modèles physiques

Les modèles génériques fournissent des estimations. Dans les propriétés du composant, la source, les conditions, la plage et l’écart maximal précisent la portée d’une mesure. Chaque modèle documenté embarque une révision et les plages des paramètres vérifiés. Les paramètres de simulation non précisés utilisent leur valeur nominale pour la qualification. Les empreintes documentées exigent des cotes de pastille.

L’export KiCad fournit les révisions de modèles dans `qualification.json`. Pour qualifier un profil de catalogue, renseigner l’un des domaines `electrical`, `thermal`, `mechanical` ou `footprint` avec sa révision, sa source et son domaine d’utilisation. L’atelier réévalue l’applicabilité pour chaque instance. Dans un essai mécanique, **Comparer une mesure** importe un CSV `time_s,value`. **Associer la mesure au signal** conserve dans le projet la source, l’empreinte du CSV, les conditions, la plage observée et l’écart maximal par rapport à la simulation. Le CSV brut reste chez l’opérateur. Utiliser `npm run verify:models -- <dossier>` pour l’audit des acquisitions physiques.

Le firmware ESP32, les périphériques pris en charge et les modèles thermiques ont des limites propres. La boucle Modbus locale couvre le protocole. Les validations sur un automate ou sur une carte fabriquée s’attachent au matériel testé. Le guide `docs/simulation-laboratory.md` accompagne les sources.

## Préparer les téléchargements publics

Le workflow manuel **Qualify an installer** réunit les preuves à partir de deux exécutions de **Verify**, celle du candidat et celle de la version précédente. Il utilise des runners éphémères portant l’étiquette de leur plateforme et un runner graphique `gpu` pour la recette du bureau. L’archive `qualified-<plateforme>` contient le paquet accepté et les résultats associés.

Après réussite du contrôle, le workflow produit aussi une archive `GenElectronic-<plateforme>-x64.zip` qui contient seulement l’installateur, `SHA256SUMS` et `INSTALLATION.md`. Les deux paquets Ubuntu conservent ainsi leur nom interne sans collision entre versions. Aucune publication GitHub n’est automatique.

Pour préparer une archive des sources hors de GitHub, partez de la révision validée et exécutez la commande suivante à la racine du dépôt. Git inclut uniquement les fichiers du commit et conserve les permissions des scripts.

```sh
git archive --format=zip --prefix=gen-electronic/ --output=../gen-electronic-sources.zip HEAD
```

### Avant une publication

1. Vérifiez la version des manifestes, la révision et le contenu du dépôt, historique compris. Les règles de `.gitignore` s’appliquent aux nouveaux fichiers non suivis. Examinez aussi les paramètres de signalement privé décrits dans [SECURITY.md](../SECURITY.md).
2. Lancez **Verify** sur la révision destinée à la livraison. Pour **Qualify an installer**, choisissez uniquement des exécutions approuvées du dépôt sur les révisions attendues. Les machines de recette installent et exécutent les paquets sélectionnés. Utilisez des profils de test et vérifiez les journaux avant tout partage.
3. Téléchargez l’archive utilisateur de chaque plateforme validée. Vérifiez son contenu et sa somme de contrôle après extraction, en suivant [INSTALLATION.md](installation.md). Si une qualification est incomplète, mentionnez-le dans les notes de version et distinguez les candidats des paquets validés.
4. Associez la version GitHub à la révision testée. Joignez les archives utilisateur validées et indiquez les systèmes concernés, les changements, les limites et l’état de signature des installateurs. Vérifiez les liens de téléchargement. Les sources restent accessibles par le tag Git correspondant.
