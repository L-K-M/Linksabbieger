#!/bin/bash
# Runs the tests that need GNOME in a session of their own: a Shell without a
# screen, an empty home folder and stand-ins for the browsers. Your own session,
# settings and default browser stay as they are.
#
#   tests/gnome/run.sh [settings | overlay [PART OF A TEST'S NAME]]
#
# INSTALLED=1 tests the extension that a package has installed instead of the one
# here, and ZIP=FILE installs that file as a user would. ANIMATIONS=1 leaves the
# animations of the Shell on. Needs gnome-shell, gjs and dbus-run-session, which
# Fedora has in the package dbus-daemon.
#
# shellcheck disable=SC2317,SC2329 # the functions are called by name
set -euo pipefail
cd "$(dirname "$0")/../.."

home=$(mktemp -d "${TMPDIR:-/tmp}/linksabbieger-test.XXXXXX")
cleanup() {
    fusermount3 -quz "$home/run/doc" 2>/dev/null || true
    # Services of the session need a moment to end, and may write until then.
    for _ in $(seq 20); do rm -rf "$home" 2>/dev/null && return; sleep 0.5; done
    echo "Could not remove $home" >&2
}
trap cleanup EXIT
mkdir -m 700 "$home/run"
export HOME=$home XDG_RUNTIME_DIR=$home/run
export XDG_CONFIG_HOME=$home/.config XDG_DATA_HOME=$home/.local/share XDG_CACHE_HOME=$home/.cache XDG_STATE_HOME=$home/.local/state
export XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=wayland-test
export LIBGL_ALWAYS_SOFTWARE=1 GSK_RENDERER=cairo GTK_A11Y=none
unset DISPLAY DBUS_SESSION_BUS_ADDRESS

extensions=gnome-shell/extensions
if [ -n "${INSTALLED:-}" ]; then
    export EXTENSION=/usr/share/$extensions/linksabbieger@lkmc.ch
else
    export EXTENSION=$XDG_DATA_HOME/$extensions/linksabbieger@lkmc.ch
    if [ -n "${ZIP:-}" ]; then
        gnome-extensions install "$ZIP"
    else
        mkdir -p "$XDG_DATA_HOME/$extensions"
        cp -r extension "$EXTENSION"
        glib-compile-schemas --strict "$EXTENSION/schemas"
    fi
fi

# The settings window only needs a screen; the other test starts a Shell itself.
settings() {
    gnome-shell --headless --wayland --no-x11 --wayland-display=wayland-test --virtual-monitor 1600x1000 &
    for _ in $(seq 100); do [ -S "$XDG_RUNTIME_DIR/wayland-test" ] && break; sleep 0.1; done
    local result=0
    GSETTINGS_BACKEND=memory gjs -m tests/gnome/settings.js || result=$?
    kill %1
    return "$result"
}
overlay() {
    gjs -m tests/gnome/overlay.js "$filter"
}
export -f settings overlay
export filter=${2:-}

status=0
for name in ${1:-settings overlay}; do
    echo "== $name"
    timeout 300 dbus-run-session -- bash -c "$name" 2>"$home/log" || { status=1; tail -60 "$home/log"; }
done
exit $status
