#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
set -euo pipefail
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
output="${SCREENSHOT_OUTPUT_DIR:-$repo/screenshots}"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/dash-suggestions-capture.XXXXXX")"
cleanup() {
  local status=$?
  if (( status != 0 )); then
    mkdir -p "$output/diagnostics"
    cp -a "$tmp/." "$output/diagnostics/" || true
    printf 'Capture failed; partial captures and logs are in %s/diagnostics\n' "$output" >&2
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

command -v docker >/dev/null || { echo 'Docker is required for GNOME 51 screenshot capture' >&2; exit 1; }
if [[ "${SCREENSHOT_REUSE_BUILD:-0}" != 1 ]]; then
  npm --prefix "$repo" run package
  npm --prefix "$repo" run build:shell-tests
fi
docker build --tag dash-suggestions-shell-test "$repo/tests/shell"

images=(overview.png dash-context-menu.png preferences-dash.png preferences-marker.png preferences-privacy.png preferences-exclusions.png)
for run in a b; do
  mkdir -p "$tmp/run-$run"
  chmod 0777 "$tmp/run-$run"
  set -o pipefail
  printf 'Starting isolated screenshot capture run %s (six-minute limit per container)\n' "$run"
  timeout --signal=TERM --kill-after=20s 6m docker run --rm --stop-timeout 15 --network none \
    -e DASH_SCREENSHOT_CAPTURE=1 -e DASH_SCREENSHOT_DIR=/output \
    -v "$repo/dist:/input:ro" \
    -v "$repo/tests/shell:/test-source:ro" \
    -v "$repo/build-tests/shell:/test-build:ro" \
    -v "$tmp/run-$run:/output" \
    dash-suggestions-shell-test 2>&1 | tee "$tmp/run-$run.log"
  for image in "${images[@]}"; do
    python3 "$repo/scripts/validate-screenshot.py" "$tmp/run-$run/$image"
  done
done

for image in "${images[@]}"; do
  python3 "$repo/scripts/validate-screenshot.py" --compare "$tmp/run-a/$image" "$tmp/run-b/$image"
done
# Replace reviewed candidates only once both independent sets validate and match.
mkdir -p "$tmp/approved"
cp "$tmp/run-a/"*.png "$tmp/approved/"
mkdir -p "$output"
for image in "$tmp/approved/"*.png; do
  install -m 0644 "$image" "$output/$(basename "$image")"
done
cp "$tmp/run-a.log" "$tmp/run-b.log" "$output/"
printf 'Captured six rendered GNOME screenshots in %s (two visually stable runs).\n' "$output"
