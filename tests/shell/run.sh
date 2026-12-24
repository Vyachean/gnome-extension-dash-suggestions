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
  run_shell_stage() {
    local stage="$1"
    shift
    local runtime_dir
    runtime_dir="$(mktemp -d "$XDG_RUNTIME_DIR/$stage.XXXXXX")"
    chmod 0700 "$runtime_dir"
    local status=0
    XDG_RUNTIME_DIR="$runtime_dir" timeout --kill-after=10s "$@" || status=$?
    rm -rf "$runtime_dir"
    cleanup_shell_state
    return "$status"
  }
  cleanup_shell_state() {
    local process
    for process in gnome-shell Xwayland; do
      pkill -TERM -u "$(id -u)" -x "$process" 2>/dev/null || true
    done
    for ((i = 0; i < 50; i++)); do
      if ! pgrep -u "$(id -u)" -x gnome-shell >/dev/null &&
         ! pgrep -u "$(id -u)" -x Xwayland >/dev/null; then
        break
      fi
      sleep 0.1
    done
    # The disposable test container has no other X11 clients or displays.
    rm -f /tmp/.X*-lock /tmp/.X11-unix/X*
  }
  printf '%s\n' 'DASH_TEST_STAGE running-order-regression'
  running_order_log="$(mktemp)"
  if ! run_shell_stage running-order 60s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --extension "$archive" /opt/dash-test/running-order.js >"$running_order_log" 2>&1; then
    cat "$running_order_log"
    rm -f "$running_order_log"
    exit 1
  fi
  cat "$running_order_log"
  if ! grep -Fxq 'DASH_SUGGESTIONS_RUNNING_ORDER_OK' "$running_order_log"; then
    printf '%s\n' 'DASH_SUGGESTIONS_RUNNING_ORDER_FAIL: required success marker missing'
    rm -f "$running_order_log"
    exit 1
  fi
  rm -f "$running_order_log"

  smoke_log="$(mktemp)"
  if ! run_shell_stage smoke 150s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --extension "$archive" /opt/dash-test/smoke.js >"$smoke_log" 2>&1; then
    cat "$smoke_log"
    rm -f "$smoke_log"
    exit 1
  fi
  cat "$smoke_log"
  if ! grep -Fxq 'DASH_TEST_OBSERVER_PARTIAL_SETUP_OK' "$smoke_log" ||
     ! grep -Fxq 'DASH_TEST_CONTEXT_TEARDOWN_FIXTURE_OK' "$smoke_log" ||
     ! grep -Fxq 'DASH_SUGGESTIONS_SESSION_TITLE_LIFECYCLE_OK' "$smoke_log"; then
    printf '%s\n' 'DASH_SUGGESTIONS_SMOKE_FAIL: lifecycle fixture completion markers missing'
    rm -f "$smoke_log"
    exit 1
  fi
  rm -f "$smoke_log"

  printf '%s\n' 'DASH_TEST_STAGE geometry'
  geometry_log="$(mktemp)"
  geometry_runtime="$(mktemp -d "$XDG_RUNTIME_DIR/geometry.XXXXXX")"
  chmod 0700 "$geometry_runtime"
  XDG_RUNTIME_DIR="$geometry_runtime" timeout --kill-after=10s 60s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --wrap /opt/dash-test/small-monitor.sh --extension "$archive" /opt/dash-test/geometry.js >"$geometry_log" 2>&1 &
  geometry_pid=$!
  geometry_started=0
  for ((i = 0; i < 300; i++)); do
    if grep -Fxq 'DASH_TEST_STAGE geometry-shell-started' "$geometry_log"; then
      geometry_started=1
      break
    fi
    if ! kill -0 "$geometry_pid" 2>/dev/null; then
      break
    fi
    sleep 0.1
  done
  if [[ "$geometry_started" == 0 ]]; then
    printf '%s\n' 'DASH_SUGGESTIONS_GEOMETRY_FAIL: shell did not start'
    tail -n 80 "$geometry_log"
    kill -TERM "$geometry_pid" 2>/dev/null || true
  fi
  set +e
  wait "$geometry_pid"
  geometry_status=$?
  set -e
  if [[ "$geometry_started" == 0 && "$geometry_status" == 0 ]]; then
    geometry_status=1
  fi
  cat "$geometry_log"
  cleanup_shell_state
  rm -rf "$geometry_runtime" "$geometry_log"
  exit "$geometry_status"
fi
