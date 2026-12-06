#!/usr/bin/env bash
set -euo pipefail
# Only the disposable container's system bus is started as root.
install -d -m 0755 /run/dbus
dbus-uuidgen --ensure=/etc/machine-id
dbus-daemon --system --fork --nopidfile
test -S /run/dbus/system_bus_socket
export DBUS_SYSTEM_BUS_ADDRESS=unix:path=/run/dbus/system_bus_socket
exec runuser -u shelltest -- bash /opt/dash-test/run.sh
