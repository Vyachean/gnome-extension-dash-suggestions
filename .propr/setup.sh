#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js and npm are required; install the Node version used by CI." >&2
  exit 1
fi

if [[ "$(node -p 'process.versions.node.split(".")[0]')" != 24 ]]; then
  echo "CI uses Node.js 24; this executor has $(node --version). Dependencies will still be installed from the lockfile." >&2
fi

if [[ -n "${PROPR_CACHE_DIR:-}" ]]; then
  npm_cache="$PROPR_CACHE_DIR/npm"
  mkdir -p "$npm_cache"
else
  npm_cache="$(npm config get cache)"
fi

lock_hash="$(sha256sum package-lock.json | cut -d ' ' -f 1)"
marker="node_modules/.propr-package-lock-sha256"
if [[ -x node_modules/.bin/tsc && -f "$marker" && "$(cat "$marker")" == "$lock_hash" ]]; then
  echo "Locked npm dependencies already prepared."
  exit 0
fi

echo "Installing locked npm dependencies with npm ci (cache: $npm_cache)."
npm ci --ignore-scripts --prefer-offline --cache "$npm_cache"
printf '%s\n' "$lock_hash" > "$marker"
