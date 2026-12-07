#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/dash-suggestions@vyachean.github.io.shell-extension.zip
cp src/metadata.json build/metadata.json
cp LICENSE NOTICE build/
mkdir -p build/schemas
cp src/schemas/*.gschema.xml build/schemas/
glib-compile-schemas --strict build/schemas
(cd build && zip -q -X ../dist/dash-suggestions@vyachean.github.io.shell-extension.zip extension.js projection.js recommendations.js activation.js capacity.js context.js focus-collector.js history.js history-format.js history-storage.js history-session.js state-history.js gio-history-file.js native-dash.js notification-context.js notification-policy.js prefs.js prefs-exclusions.js metadata.json LICENSE NOTICE schemas/gschemas.compiled schemas/org.gnome.shell.extensions.dash-suggestions.gschema.xml)
