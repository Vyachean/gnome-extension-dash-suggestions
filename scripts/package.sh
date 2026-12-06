#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/dash-suggestions@vyachean.github.io.shell-extension.zip
cp src/metadata.json build/metadata.json
(cd build && zip -q -X ../dist/dash-suggestions@vyachean.github.io.shell-extension.zip extension.js projection.js recommendations.js metadata.json)
