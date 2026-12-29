#!/usr/bin/env bash
# Cuts a release: bumps the version in package.json, extension/metadata.json and
# the README, commits, tags "v<version>", and with --push pushes branch + tag. The
# tag triggers .github/workflows/release.yml, which tests the packages on every
# supported GNOME version and publishes exactly those in the GitHub release.
#
#   scripts/release.sh 0.2.0          # bump, commit, tag v0.2.0
#   scripts/release.sh 0.2.0 --push   # and push, so that it's published
#   scripts/release.sh                # tag the current version as it is
#
# Usage: scripts/release.sh [X.Y.Z] [--push]
# Shared engine: https://github.com/L-K-M/release-tool (this stub only sets config).
set -euo pipefail

export RELEASE_APP_NAME="Linksabbieger"
export RELEASE_KIND="npm"
# shellcheck disable=SC2016 # for the engine, which knows the version
export RELEASE_POST_BUMP='perl -pi -e "s/(\"version-name\": \")[^\"]*/\${1}$RELEASE_NEW_VERSION/" extension/metadata.json &&
  grep -qF "\"version-name\": \"$RELEASE_NEW_VERSION\"" extension/metadata.json'
export RELEASE_CI_NOTE="CI (release.yml) will now test <tag> and publish the GitHub release."
export RELEASE_INVOKED_AS="scripts/release.sh"

BIN="${LKM_RELEASE_BIN:-lkm-release}"
command -v "$BIN" >/dev/null 2>&1 || {
  echo "error: lkm-release not found. Clone https://github.com/L-K-M/release-tool and run ./install.sh" >&2
  exit 1
}
exec "$BIN" "$@"
