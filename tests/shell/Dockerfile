# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
FROM registry.fedoraproject.org/fedora:45
RUN dnf -y --setopt=install_weak_deps=False install gnome-shell gnome-settings-daemon mesa-dri-drivers dbus-daemon dbus-tools shadow-utils util-linux procps-ng unzip adwaita-icon-theme xkeyboard-config libadwaita gjs xorg-x11-server-Xvfb xauth glibc-langpack-ru && dnf clean all
ENV XDG_RUNTIME_DIR=/run/user/1000 XDG_SESSION_TYPE=wayland GNOME_SHELL_SESSION_MODE=user LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe META_DBUS_RUNNER_DISABLE_LOGIND_PASSTHROUGH=1
RUN useradd --create-home --uid 1000 shelltest && install -d -m 0700 -o shelltest -g shelltest /run/user/1000
ENTRYPOINT ["bash", "/test-source/entrypoint.sh"]
