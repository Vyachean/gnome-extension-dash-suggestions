# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
FROM registry.fedoraproject.org/fedora:45
RUN dnf -y install gnome-shell gnome-settings-daemon mesa-dri-drivers dbus-daemon dbus-tools shadow-utils util-linux unzip adwaita-icon-theme xkeyboard-config libadwaita gjs xorg-x11-server-Xvfb xauth glibc-langpack-ru && dnf clean all
RUN useradd --create-home --uid 1000 shelltest && install -d -m 0700 -o shelltest -g shelltest /run/user/1000 && mkdir -p /usr/share/applications && for name in pinned alpha beta gamma delta hidden; do printf '[Desktop Entry]\nType=Application\nName=Dash Test %s\nExec=/usr/bin/true\nIcon=application-x-executable\nTerminal=false\n' "$name" > "/usr/share/applications/dash-test-$name.desktop"; done && printf 'NoDisplay=true\n' >> /usr/share/applications/dash-test-hidden.desktop
COPY prefs-smoke.js /opt/dash-test/prefs-smoke.js
RUN sed -i 's|^Exec=.*|Exec=/usr/bin/touch /run/user/1000/dash-test-launch|' /usr/share/applications/dash-test-alpha.desktop
RUN for i in $(seq 0 85); do printf '[Desktop Entry]\nType=Application\nName=Dash Geometry %s\nExec=/usr/bin/true\nIcon=application-x-executable\nTerminal=false\n' "$i" > "/usr/share/applications/dash-geometry-$i.desktop"; done
COPY geometry.js /opt/dash-test/geometry.js
COPY small-monitor.sh /opt/dash-test/small-monitor.sh
RUN chmod 0755 /opt/dash-test/small-monitor.sh
COPY performance.js /opt/dash-test/performance.js
COPY native-fixture.js /opt/dash-test/native-fixture.js
COPY smoke.js /opt/dash-test/smoke.js
COPY run.sh /opt/dash-test/run.sh
COPY entrypoint.sh /opt/dash-test/entrypoint.sh
ENV XDG_RUNTIME_DIR=/run/user/1000 XDG_SESSION_TYPE=wayland GNOME_SHELL_SESSION_MODE=user LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe META_DBUS_RUNNER_DISABLE_LOGIND_PASSTHROUGH=1
ENTRYPOINT ["bash", "/opt/dash-test/entrypoint.sh"]
