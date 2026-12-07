#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/dash-suggestions@vyachean.github.io.shell-extension.zip
cp src/metadata.json build/metadata.json
cp LICENSE NOTICE build/
mkdir -p build/schemas
cp src/schemas/*.gschema.xml build/schemas/
glib-compile-schemas --strict build/schemas
bash scripts/locales.sh
locale_files=()
for catalog in po/*.po; do
  language="$(basename "$catalog" .po)"
  locale_files+=("locale/$language/LC_MESSAGES/dash-suggestions.mo")
done
(cd build && zip -q -X ../dist/dash-suggestions@vyachean.github.io.shell-extension.zip extension.js projection.js recommendations.js activation.js capacity.js context.js focus-collector.js history.js history-format.js history-storage.js history-session.js state-history.js gio-history-file.js native-dash.js notification-context.js notification-policy.js prefs.js prefs-exclusions.js prefs-ui.js metadata.json LICENSE NOTICE schemas/gschemas.compiled schemas/org.gnome.shell.extensions.dash-suggestions.gschema.xml "${locale_files[@]}")
