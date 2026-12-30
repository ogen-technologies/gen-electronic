# Installer Gen Electronic

Ouvrez les [versions publiées de Gen Electronic](https://github.com/ogensec/gen-electronic/releases). Dans les fichiers joints à la version choisie, cherchez l’archive de votre plateforme. La disponibilité des installateurs dépend de la version.

| Système x64 | Archive de bureau | Fichier à lancer ou à installer |
| --- | --- | --- |
| Ubuntu 24.04 | `GenElectronic-ubuntu-24.04-x64.zip` | `gen-electronic_<version>_amd64.deb` |
| Ubuntu 26.04 | `GenElectronic-ubuntu-26.04-x64.zip` | `gen-electronic_<version>_amd64.deb` |
| Windows 11 | `GenElectronic-windows-11-x64.zip` | `GenElectronic-<version>-windows-x64-Setup.exe` |

Les deux éditions Ubuntu ont le même nom de paquet interne. Extrayez **une seule archive** dans un dossier vide. Gardez le fichier `SHA256SUMS` à côté de l’installateur. Les liens **Source code** contiennent les sources à [compiler](https://github.com/ogensec/gen-electronic/blob/main/docs/demarrage.md). Vous pouvez aussi utiliser ce parcours quand le paquet de votre système est absent.

## Ubuntu

Ouvrez un terminal dans le dossier décompressé. Vérifiez le téléchargement et poursuivez seulement si le contrôle indique que le paquet est correct.

```sh
sha256sum -c SHA256SUMS
```

Fermez toute instance existante, puis installez le paquet. APT installe les dépendances système nécessaires.

```sh
sudo apt install ./gen-electronic_*_amd64.deb
gen-electronic --check
gen-electronic
```

Pour les lancements suivants, ouvrez **Gen Electronic** dans le menu Applications. Le profil se trouve par défaut dans `~/.local/share/com.genelectronic.studio/`.

## Windows 11

Ouvrez PowerShell dans le dossier décompressé. Le bloc suivant compare la somme de contrôle du fichier local à celle de la distribution.

```powershell
$setup = @(Get-ChildItem -File 'GenElectronic-*-windows-x64-Setup.exe')
if ($setup.Count -ne 1) { throw 'Un seul installateur est attendu.' }
$hash = (Get-FileHash -Algorithm SHA256 $setup[0].FullName).Hash.ToLowerInvariant()
if ((Get-Content .\SHA256SUMS) -notcontains "$hash  $($setup[0].Name)") {
    throw 'Empreinte incorrecte. Téléchargez de nouveau le paquet.'
}
'Empreinte vérifiée'
```

Après vérification, ouvrez le fichier `-Setup.exe` puis lancez **Gen Electronic** depuis le menu Démarrer. Le programme s’installe pour votre compte. Le profil est dans `%APPDATA%\com.genelectronic.studio\`.

## Premier projet

Ouvrez **Carte → Schéma** sur le projet d’exemple. Dans **Aperçu PCB**, cliquez sur **Comparer** pour examiner le placement et les pistes. **Ctrl+N** crée un projet, **Ctrl+S** l’enregistre dans un fichier `.genelec` et **Ctrl+O** rouvre un projet. Vous pouvez également ouvrir un fichier `.genelec` par double-clic.

Le premier lancement de l’atelier ne nécessite ni carte externe ni modèle d’IA. La première compilation ESP32 télécharge son SDK si vous n’avez pas fourni le kit hors ligne. Pour signaler une erreur de lancement, indiquez la version, votre système et un extrait anonymisé du fichier `logs/startup.log` de votre profil.

[Guide de l’atelier](https://github.com/ogensec/gen-electronic/blob/main/docs/atelier.md) · [Dépannage](https://github.com/ogensec/gen-electronic/blob/main/docs/demarrage.md#dépannage)
