#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
set -euo pipefail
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
