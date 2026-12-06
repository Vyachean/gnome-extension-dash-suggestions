#!/usr/bin/env bash
set -euo pipefail
[[ "$(id -u)" == 1000 ]]
dbus-send --system --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.ListNames >/dev/null
version="$(gnome-shell --version)"
printf '%s\n' "$version"
[[ "$version" =~ ^GNOME\ Shell\ 51([.]|$) ]]
archive=/input/dash-suggestions@vyachean.github.io.shell-extension.zip
test -f "$archive"
timeout --kill-after=10s 120s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --extension "$archive" /opt/dash-test/smoke.js
