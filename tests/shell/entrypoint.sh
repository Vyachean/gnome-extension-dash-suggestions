#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
set -euo pipefail
# Fixtures and test scripts are mounted read-only from the same CI run.
# Keep them outside the reusable system image. Install only inside this
# disposable container, never modify the checkout or mounted artifact.
install -d -m 0755 /opt/dash-test
install -m 0644 /test-build/{prefs-smoke,geometry,performance,native-fixture,smoke,running-order,learning-window,capture,prefs-capture}.js /opt/dash-test/
install -m 0755 /test-source/{small-monitor,run}.sh /opt/dash-test/
mkdir -p /usr/share/applications
if [[ "${DASH_SCREENSHOT_CAPTURE:-0}" == 1 ]]; then
  fixture_names=(pinned alpha beta gamma)
else
  fixture_names=(pinned alpha beta gamma delta hidden)
fi
for name in "${fixture_names[@]}"; do
  title="Dash Test $name"
  icon=application-x-executable
  if [[ "${DASH_SCREENSHOT_CAPTURE:-0}" == 1 ]]; then
    case "$name" in
      pinned) title='Example Browser'; icon=web-browser ;;
      alpha) title='Example Notes'; icon=text-editor ;;
      beta) title='Example Music'; icon=audio-x-generic ;;
      gamma) title='Example Calendar'; icon=office-calendar ;;
    esac
  fi
  printf '[Desktop Entry]\nType=Application\nName=%s\nExec=/usr/bin/true\nIcon=%s\nTerminal=false\n' "$title" "$icon" > "/usr/share/applications/dash-test-$name.desktop"
done
if [[ "${DASH_SCREENSHOT_CAPTURE:-0}" != 1 ]]; then
printf 'NoDisplay=true\n' >> /usr/share/applications/dash-test-hidden.desktop
# GTK Notifications identifies applications by their valid GApplication ID.
# Keep this synthetic app installed only in the disposable Shell fixture.
printf '[Desktop Entry]\nType=Application\nName=Dash GTK Notification Fixture\nExec=/usr/bin/true\nIcon=application-x-executable\nTerminal=false\n' > /usr/share/applications/org.example.dash-test-beta.desktop
sed -i 's|^Exec=.*|Exec=/usr/bin/touch /run/user/1000/dash-test-launch|' /usr/share/applications/dash-test-alpha.desktop
cat > /usr/local/bin/dash-test-running <<'EOF'
#!/bin/sh
printf '%s\n' "$$" > /run/user/1000/dash-test-running.pid
exec /usr/bin/sleep 120
EOF
chmod 0755 /usr/local/bin/dash-test-running
printf '[Desktop Entry]\nType=Application\nName=Dash Test Running\nExec=/usr/local/bin/dash-test-running\nIcon=application-x-executable\nTerminal=false\n' > /usr/share/applications/dash-test-running.desktop
for i in $(seq 0 85); do
  printf '[Desktop Entry]\nType=Application\nName=Dash Geometry %s\nExec=/usr/bin/true\nIcon=application-x-executable\nTerminal=false\n' "$i" > "/usr/share/applications/dash-geometry-$i.desktop"
done
for name in Alpha Beta Running; do
  app_id="org.gnome.DashTest.$name"
  printf '[Desktop Entry]\nType=Application\nName=Learning fixture %s\nExec=gjs -m /opt/dash-test/learning-window.js %s\nIcon=application-x-executable\nTerminal=false\n' "$name" "$app_id" > "/usr/share/applications/$app_id.desktop"
done
fi
printf '%s\n' 'DASH_TEST_STAGE fixtures-ready'
# Only the disposable container's system bus is started as root.
install -d -m 0755 /run/dbus
dbus-uuidgen --ensure=/etc/machine-id
dbus-daemon --system --fork --nopidfile
test -S /run/dbus/system_bus_socket
export DBUS_SYSTEM_BUS_ADDRESS=unix:path=/run/dbus/system_bus_socket
# This container does not run systemd as PID 1. The RPM-created seats
# directory otherwise makes GNOME select its unavailable logind backend.
# GNOME Shell 51 loginManager.js selects its built-in dummy backend when
# /run/systemd/seats is absent. Never change this on the host.
test "$(cat /proc/1/comm)" != systemd
if [[ -d /run/systemd/seats ]]; then
  rmdir /run/systemd/seats
fi
test ! -e /run/systemd/seats
exec runuser -u shelltest -- bash /opt/dash-test/run.sh
