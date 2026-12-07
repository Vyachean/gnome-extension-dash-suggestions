#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
set -euo pipefail
[[ "$(id -u)" == 1000 ]]
dbus-send --system --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.ListNames >/dev/null
version="$(gnome-shell --version)"
printf '%s\n' "$version"
[[ "$version" =~ ^GNOME\ Shell\ 51([.]|$) ]]
archive=/input/dash-suggestions@vyachean.github.io.shell-extension.zip
test -f "$archive"
prefs_dir="$(mktemp -d)"
trap 'rm -rf "$prefs_dir"' EXIT
unzip -q "$archive" -d "$prefs_dir"
timeout --kill-after=5s 30s dbus-run-session -- env GSETTINGS_BACKEND=memory GDK_BACKEND=x11 xvfb-run -a gjs -m /opt/dash-test/prefs-smoke.js "$prefs_dir"
timeout --kill-after=10s 120s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --extension "$archive" /opt/dash-test/smoke.js
