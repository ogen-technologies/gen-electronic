#!/bin/sh
set -eu
package=${1:?Spécifiez le fichier deb}
fingerprint=${2:?Spécifiez l’empreinte de la clé GPG de diffusion}
suite=${3:-stable}
case "$suite" in *[!a-z0-9-]*|'') exit 2;; esac
mkdir -p release/apt
stage=$(mktemp -d "$PWD/release/apt/.staging-XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' HUP INT TERM
repo="$stage/repository"
arch=$(dpkg-deb --field "$package" Architecture)
test "$arch" = amd64
mkdir -p "$repo/pool/main" "$repo/dists/$suite/main/binary-$arch"
cp "$package" "$repo/pool/main/"
cd "$repo"
dpkg-scanpackages pool /dev/null > "dists/$suite/main/binary-$arch/Packages"
gzip -n -c "dists/$suite/main/binary-$arch/Packages" > "dists/$suite/main/binary-$arch/Packages.gz"
apt-ftparchive -o "APT::FTPArchive::Release::Suite=$suite" -o "APT::FTPArchive::Release::Codename=$suite" -o APT::FTPArchive::Release::Components=main -o "APT::FTPArchive::Release::Architectures=$arch" release "dists/$suite" > Release.tmp
mv Release.tmp "dists/$suite/Release"
gpg --local-user "$fingerprint" --clearsign --output "dists/$suite/InRelease" "dists/$suite/Release"
gpg --local-user "$fingerprint" --armor --detach-sign --output "dists/$suite/Release.gpg" "dists/$suite/Release"
gpg --export "$fingerprint" > "$stage/signer.gpg"
gpgv --keyring "$stage/signer.gpg" "dists/$suite/InRelease"
gpgv --keyring "$stage/signer.gpg" "dists/$suite/Release.gpg" "dists/$suite/Release"
destination="${stage%/*}/repository-${stage##*.staging-}"
mv "$repo" "$destination"
printf '%s\n' "$destination"
