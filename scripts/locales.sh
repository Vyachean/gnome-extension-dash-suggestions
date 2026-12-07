#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. See NOTICE.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
# Extract the actual shipped UI calls from compiled JavaScript; TS is not
# passed to the gettext JavaScript parser.
xgettext --language=JavaScript --from-code=UTF-8 --keyword=_ --sort-output --output=build/messages.pot build/prefs-ui.js build/prefs-exclusions.js build/native-dash.js
rm -rf build/locale
for catalog in po/*.po; do
  language="$(basename "$catalog" .po)"
  target="build/locale/$language/LC_MESSAGES"
  mkdir -p "$target"
  msgcmp "$catalog" build/messages.pot
  msgfmt --check --check-format -o "$target/dash-suggestions.mo" "$catalog"
done
