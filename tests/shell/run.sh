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
if [[ "${DASH_SCREENSHOT_CAPTURE:-0}" == 1 ]]; then
  output="${DASH_SCREENSHOT_DIR:?DASH_SCREENSHOT_DIR is required for capture}"
  mkdir -p "$output"
  printf '%s\n' 'DASH_TEST_STAGE screenshots'
  timeout --kill-after=10s 90s dbus-run-session -- env DASH_SCREENSHOT_DIR="$output" \
    gnome-shell-test-tool --headless --disable-animations --extension "$archive" /opt/dash-test/capture.js
else
  printf '%s\n' 'DASH_TEST_STAGE preferences-en'
  timeout --kill-after=5s 30s dbus-run-session -- env LC_ALL=C.UTF-8 GSETTINGS_BACKEND=memory GDK_BACKEND=x11 xvfb-run -a gjs -m /opt/dash-test/prefs-smoke.js "$prefs_dir"
  printf '%s\n' 'DASH_TEST_STAGE preferences-ru'
  timeout --kill-after=5s 30s dbus-run-session -- env LC_ALL=ru_RU.UTF-8 LANGUAGE=ru GSETTINGS_BACKEND=memory GDK_BACKEND=x11 xvfb-run -a gjs -m /opt/dash-test/prefs-smoke.js "$prefs_dir" ru
  export DASH_TEST_CLK_TCK="$(getconf CLK_TCK)"
  printf '%s\n' 'DASH_TEST_STAGE shell-smoke'
  timeout --kill-after=10s 150s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --extension "$archive" /opt/dash-test/smoke.js

  printf '%s\n' 'DASH_TEST_STAGE geometry'
  timeout --kill-after=10s 60s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --wrap /opt/dash-test/small-monitor.sh --extension "$archive" /opt/dash-test/geometry.js
fi
