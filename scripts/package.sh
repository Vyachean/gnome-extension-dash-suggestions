#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
set -euo pipefail
export LC_ALL=C TZ=UTC
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/dash-suggestions@vyachean.github.io.shell-extension.zip
cp src/metadata.json build/metadata.json
cp src/marker.svg build/marker.svg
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
files=(extension.js projection.js recommendations.js activation.js capacity.js context.js focus-collector.js history.js history-format.js history-storage.js history-session.js state-history.js gio-history-file.js native-dash.js marker-sizing.js marker.svg notification-context.js notification-policy.js notification-affinity.js notification-title.js workspace-context.js prefs.js prefs-exclusions.js prefs-ui.js metadata.json LICENSE NOTICE schemas/gschemas.compiled schemas/org.gnome.shell.extensions.dash-suggestions.gschema.xml "${locale_files[@]}")
(
  cd build
  # ZIP stores DOS local timestamps and file permissions. Normalize both,
  # using only the explicit archive manifest, not the rest of the build tree.
  chmod 0644 -- "${files[@]}"
  touch -t 198001010000.00 -- "${files[@]}"
  zip -q -X ../dist/dash-suggestions@vyachean.github.io.shell-extension.zip "${files[@]}"
)
