#!/usr/bin/env bash
#
# Builds the .deb. The .rpm is made from it, so this script decides which files
# both install.
#
#   scripts/build-deb.sh VERSION FILE
#
# scripts/build.sh calls it with the right version, and says what it needs.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

version=$1
deb=$2
app=ch.lkmc.Linksabbieger
extension=/usr/share/gnome-shell/extensions/linksabbieger@lkmc.ch
doc=/usr/share/doc/linksabbieger

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/DEBIAN" "$root$extension" "$root$doc" "$root"/usr/share/{applications,dbus-1/services,icons/hicolor/scalable/apps,metainfo}

cp -r extension/* "$root$extension"
rm -rf "$root$extension"/{data,schemas/gschemas.compiled}
glib-compile-schemas --strict "$root$extension/schemas"

date=$(date -u -d "@${SOURCE_DATE_EPOCH:-$(date +%s)}" +%F)
sed "s|@HANDLER@|$extension/handler.js|" "extension/data/$app.desktop" >"$root/usr/share/applications/$app.desktop"
sed "s|@HANDLER@|$extension/handler.js|" "extension/data/$app.service" >"$root/usr/share/dbus-1/services/$app.service"
sed "s|@VERSION@|$version|; s|@DATE@|$date|" "packaging/$app.metainfo.xml" >"$root/usr/share/metainfo/$app.metainfo.xml"
cp "extension/data/$app.svg" "$root/usr/share/icons/hicolor/scalable/apps/"
desktop-file-validate "$root/usr/share/applications/$app.desktop"

cp README.md CHANGELOG.md "$root$doc"
# Debian's format wants a space before each line of a license, and a dot in empty ones.
{ cat packaging/copyright; sed 's/^$/./; s/^/ /' LICENSE; } >"$root$doc/copyright"

# The same modes everywhere, whatever this computer's umask and file system make of them.
find "$root" -name '.?*' -delete
find "$root" -type d -exec chmod 755 {} +
find "$root" -type f -exec chmod 644 {} +
chmod 755 "$root$extension/handler.js" # TryExec in the desktop file needs a program.

size=$(du -sk "$root/usr" | cut -f1)
sed "s/@VERSION@/$version/; s/@SIZE@/$size/" packaging/control >"$root/DEBIAN/control"
(cd "$root" && find usr -type f -print0 | sort -z | xargs -0 md5sum) >"$root/DEBIAN/md5sums"

mkdir -p "$(dirname "$deb")"
dpkg-deb --root-owner-group --build "$root" "$deb"
