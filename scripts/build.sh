#!/usr/bin/env bash
#
# Builds Linksabbieger's packages into dist/.
#
#   scripts/build.sh             # all that this computer can build
#   scripts/build.sh zip         # for "gnome-extensions install"
#   scripts/build.sh deb rpm     # for Ubuntu, and for Fedora and openSUSE
#
# The ZIP needs zip. The .deb needs dpkg-deb, glib-compile-schemas and
# desktop-file-validate. The .rpm is made from the .deb and also needs rpmbuild.
#
#   Fedora   sudo dnf install zip dpkg rpm-build glib2-devel desktop-file-utils
#   Ubuntu   sudo apt install zip rpm libglib2.0-dev-bin desktop-file-utils
#
# What can't be built here is skipped, unless you ask for it by name.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

usage() {
  awk 'NR==1 && /^#!/ {next} /^#/ {sub(/^# ?/,""); print; next} {exit}' scripts/build.sh
}

for kind in "$@"; do
  case "$kind" in
    zip | deb | rpm) ;;
    -h | --help) usage; exit ;;
    *) echo "!! unknown package: $kind" >&2; usage >&2; exit 2 ;;
  esac
done

version=$(sed -nE 's/^  "version": "(.*)",$/\1/p' package.json)
name=linksabbieger-v$version
deb=dist/$name-linux-all.deb

build() {
  case "$1" in
    zip)
      rm -f "dist/$name-gnome-shell.zip"
      (cd extension && zip -qrX "../dist/$name-gnome-shell.zip" . -x '.*' '*/.*' schemas/gschemas.compiled) &&
        zip -qX "dist/$name-gnome-shell.zip" LICENSE
      ;;
    deb) scripts/build-deb.sh "$version" "$deb" ;;
    rpm)
      if [[ ! -f "$deb" ]]; then build deb || return; fi
      scripts/build-rpm.sh "$deb" dist
      ;;
  esac
}

# Prints the programs that a package needs and that aren't here.
missing() {
  local tools=(dpkg-deb glib-compile-schemas desktop-file-validate) tool
  case "$1" in
    zip) tools=(zip) ;;
    rpm) tools+=(rpmbuild) ;;
  esac
  for tool in "${tools[@]}"; do
    command -v "$tool" >/dev/null || printf ' %s' "$tool"
  done
}

kinds=(zip deb rpm)
if (($#)); then kinds=("$@"); fi
summary=()
status=0
mkdir -p dist
rm -f "$deb" # Never make an .rpm from an old one.

for kind in "${kinds[@]}"; do
  echo "==> $kind"
  lacking=$(missing "$kind")
  if [[ -z "$lacking" ]] && build "$kind"; then
    summary+=("-- $kind: done")
  elif [[ -n "$lacking" ]] && (($# == 0)); then
    summary+=(".. $kind: skipped, needs$lacking")
  else
    summary+=("!! $kind: failed${lacking:+, needs$lacking}")
    status=1
  fi
done

echo "==> Summary, version $version, in dist/"
printf '%s\n' "${summary[@]}"
exit $status
