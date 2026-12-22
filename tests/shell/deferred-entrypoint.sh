#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
# Standalone counterpart to entrypoint.sh for issue #55; does not alter the shared workflow.
set -euo pipefail
test -f /input/dash-suggestions@vyachean.github.io.shell-extension.zip
install -d -m 0755 /opt/dash-test
install -m 0644 /test-build/deferred-lifecycle.js /opt/dash-test/
install -m 0644 /test-build/deferred-fixture.js /opt/dash-test/
mkdir -p /usr/share/applications
for name in pinned alpha beta gamma delta; do
  printf '[Desktop Entry]\nType=Application\nName=Dash Test %s\nExec=/usr/bin/true\nIcon=application-x-executable\nTerminal=false\n' "$name" > "/usr/share/applications/dash-test-$name.desktop"
done
printf '%s\n' 'DASH_TEST_STAGE deferred-fixtures-ready'
install -d -m 0755 /run/dbus
dbus-uuidgen --ensure=/etc/machine-id
dbus-daemon --system --fork --nopidfile
export DBUS_SYSTEM_BUS_ADDRESS=unix:path=/run/dbus/system_bus_socket
if [[ -d /run/systemd/seats ]]; then rmdir /run/systemd/seats; fi
export DASH_TEST_CLK_TCK="$(getconf CLK_TCK)"
exec runuser -u shelltest -- env \
  XDG_RUNTIME_DIR=/run/user/1000 XDG_SESSION_TYPE=wayland \
  GNOME_SHELL_SESSION_MODE=user LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe \
  META_DBUS_RUNNER_DISABLE_LOGIND_PASSTHROUGH=1 \
  bash -lc 'timeout --kill-after=10s 90s dbus-run-session -- gnome-shell-test-tool --headless --disable-animations --extension /input/dash-suggestions@vyachean.github.io.shell-extension.zip /opt/dash-test/deferred-lifecycle.js'
