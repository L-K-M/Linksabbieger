#!/bin/bash
# Installs the package from dist/ in a container and runs the tests that need
# GNOME against it, as an ordinary user. Needs Docker.
#
#   tests/gnome/container.sh IMAGE [arguments for run.sh]
#
# IMAGE is for example quay.io/fedora/fedora:45 or ubuntu:26.04. ZIP=1 tests the
# ZIP from dist/ instead of the package.
set -euo pipefail
cd "$(dirname "$0")/../.."

image=$1
shift

# Without recommended packages: those that ours asks for have to suffice. The
# others are for the tests. A container has no system bus and no login service,
# and the Shell doesn't start without them. Its own tests use dbusmock too.
# shellcheck disable=SC2016 # for the shell in the container
docker run --rm -v "$PWD:/src:ro" -e ANIMATIONS -e ZIP "$image" bash -euo pipefail -c '
cd /src
if command -v dnf >/dev/null; then
    dnf -y --setopt=install_weak_deps=False install ./dist/linksabbieger-*.noarch.rpm dbus-daemon python3-dbusmock
else
    export DEBIAN_FRONTEND=noninteractive
    apt-get update
    apt-get -y --no-install-recommends install ./dist/linksabbieger-*.deb dbus-daemon python3-dbusmock
fi >/tmp/log 2>&1 || { tail -n 40 /tmp/log; exit 1; }
gnome-shell --version
case $(gio mime x-scheme-handler/x-linksabbieger) in
    *ch.lkmc.Linksabbieger.desktop*) ;;
    *) echo "The desktop does not know who opens x-linksabbieger:// links"; exit 1 ;;
esac

mkdir -p /run/dbus
dbus-daemon --system --fork 2>/dev/null
python3 -m dbusmock --system --template logind >/dev/null 2>&1 &
until busctl --system status org.freedesktop.login1 >/dev/null 2>&1; do sleep 0.1; done

if [ -n "${ZIP:-}" ]; then
    # It needs the same as the package, which must not help it out.
    rpm -e linksabbieger 2>/dev/null || dpkg -r linksabbieger
    ZIP=$(ls dist/linksabbieger-*.zip)
else
    export INSTALLED=1
fi

useradd linksabbieger
exec setpriv --reuid linksabbieger --regid linksabbieger --init-groups tests/gnome/run.sh "$@"
' bash "$@"
