#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail

results=benchmark-results
mkdir -p "$results"
current_stage='initialization'
trap 'status=$?; printf "FAILED stage=%s line=%s status=%s command=%s\\n" "$current_stage" "$LINENO" "$status" "$BASH_COMMAND" | tee -a "$results/failure.log" >&2; exit "$status"' ERR

stage() {
  current_stage=$1
  printf '\n=== %s ===\n' "$current_stage"
}

docker pull registry.fedoraproject.org/fedora:45
base_digest=$(docker image inspect registry.fedoraproject.org/fedora:45 --format '{{index .RepoDigests 0}}')
[[ "$base_digest" =~ ^registry\.fedoraproject\.org/fedora@sha256:[0-9a-f]{64}$ ]]
printf 'Runner image: %s\nBase image: %s\n' "$ImageOS ${ImageVersion:-unknown}" "$base_digest" > "$results/environment.txt"

sed "s|^FROM registry.fedoraproject.org/fedora:45$|FROM $base_digest|" tests/shell/Dockerfile > "$results/Dockerfile.current"
sed -E "s|^FROM registry\.fedoraproject\.org/fedora:45$|FROM $base_digest|; s/dnf -y install/dnf --setopt=install_weak_deps=False -y install/" \
  tests/shell/Dockerfile > "$results/Dockerfile.no-weak-deps"

expected_markers=(DASH_SUGGESTIONS_PREFS_OK DASH_SUGGESTIONS_TRANSLATION_OK DASH_SUGGESTIONS_GEOMETRY_OK DASH_SUGGESTIONS_FOCUS_OK DASH_SUGGESTIONS_LEARNING_OK DASH_SUGGESTIONS_GESTURE_OK DASH_SUGGESTIONS_NOTIFICATIONS_OK DASH_SUGGESTIONS_INTERACTION_OK DASH_SUGGESTIONS_LAUNCH_OK DASH_SUGGESTIONS_PERFORMANCE_OK DASH_SUGGESTIONS_SMOKE_OK)
for round in 1 2 3; do
  if (( round % 2 )); then variants=(current no-weak-deps); else variants=(no-weak-deps current); fi
  for variant in "${variants[@]}"; do
    image="weak-deps-${variant}:round-${round}"
    dockerfile="$results/Dockerfile.$variant"
    log="$results/round-${round}-${variant}.log"
    stage "round $round/$variant: image build"
    # No cache import or export: each build measures a cold package installation.
    start=$(date +%s%N)
    docker buildx build --no-cache --provenance=false --file "$dockerfile" --tag "$image" --load tests/shell 2>&1 | tee "$results/round-${round}-${variant}-build.log"
    build_ms=$(( ($(date +%s%N) - start) / 1000000 ))
    printf 'cold_build_ms=%s\n' "$build_ms" >> "$log"
    stage "round $round/$variant: RPM inventory and required package checks"
    package_file="$results/round-${round}-${variant}-packages.txt"
    docker run --rm --entrypoint rpm "$image" -qa --qf '%{NAME}-%{EVR}.%{ARCH}\n' > "$package_file"
    sort -o "$package_file" "$package_file"
    : > "$results/round-${round}-${variant}-required-packages.txt"
    required=(gnome-shell gnome-settings-daemon mesa-dri-drivers dbus-daemon dbus-tools shadow-utils util-linux unzip adwaita-icon-theme xkeyboard-config libadwaita gjs xorg-x11-server-Xvfb xauth glibc-langpack-ru)
    for package in "${required[@]}"; do
      if grep -Eq "^${package}-" "$package_file"; then
        grep -E "^${package}-" "$package_file" >> "$results/round-${round}-${variant}-required-packages.txt"
      else
        # RPM package names may be virtual or renamed; record any installed provider.
        if docker run --rm --entrypoint rpm "$image" -q --whatprovides "$package" \
          >> "$results/round-${round}-${variant}-required-packages.txt" 2>&1; then
          :
        else
          printf 'Missing required package/capability: %s\n' "$package" >&2
          false
        fi
      fi
    done

    archive="$RUNNER_TEMP/${variant}-${round}.oci.tar.gz"
    stage "round $round/$variant: OCI export (skopeo copy)"
    start=$(date +%s%N)
    skopeo copy --dest-compress-format gzip "docker-daemon:$image" "oci-archive:$archive:$image" 2>&1 | tee "$results/round-${round}-${variant}-skopeo-export.log"
    save_ms=$(( ($(date +%s%N) - start) / 1000000 ))
    bytes=$(stat -c %s "$archive")
    start=$(date +%s%N)
    stage "round $round/$variant: local OCI import (skopeo copy)"
    skopeo copy "oci-archive:$archive:$image" "docker-daemon:$image" 2>&1 | tee "$results/round-${round}-${variant}-load.log"
    load_ms=$(( ($(date +%s%N) - start) / 1000000 ))
    printf 'compressed_oci_bytes=%s\nlocal_deduplicated_import_load_ms=%s\noci_export_ms=%s\n' "$bytes" "$load_ms" "$save_ms" >> "$log"

    mkdir -p "$results/test-$round-$variant"
    stage "round $round/$variant: offline shell tests"
    set +e
    docker run --rm --network none \
      -v "$PWD/dist:/input:ro" -v "$PWD/tests/shell:/test-source:ro" \
      -v "$PWD/build-tests/shell:/test-build:ro" "$image" 2>&1 | tee "$results/test-$round-$variant/shell.log"
    status=${PIPESTATUS[0]}
    set -e
    (( status == 0 )) || { echo "Shell test failed: $round/$variant" >&2; exit "$status"; }
    for marker in "${expected_markers[@]}"; do grep -Fx "$marker" "$results/test-$round-$variant/shell.log"; done
    sed -n 's/^DASH_SUGGESTIONS_PERF //p' "$results/test-$round-$variant/shell.log" > "$results/test-$round-$variant/performance.jsonl"
    test "$(wc -l < "$results/test-$round-$variant/performance.jsonl")" -eq 9
    cp "$log" "$results/round-${round}-${variant}-metrics.txt"
    rm -f "$archive"
    docker image rm "$image"
  done
done

for round in 1 2 3; do
  diff -u "$results/round-${round}-current-packages.txt" "$results/round-${round}-no-weak-deps-packages.txt" \
    > "$results/round-${round}-package-diff.txt" || true
done

python3 - "$results" <<'PY'
import pathlib, re, statistics, sys
root = pathlib.Path(sys.argv[1])
rows = {}
for path in root.glob('round-*-metrics.txt'):
    match = re.fullmatch(r'round-(\d+)-(current|no-weak-deps)-metrics\.txt', path.name)
    values = dict(line.split('=', 1) for line in path.read_text().splitlines())
    rows[(int(match.group(1)), match.group(2))] = {key: int(value) for key, value in values.items()}
with (root / 'summary.md').open('w') as out:
    out.write('| Metric | Current median (range) | No weak deps median (range) |\n|---|---:|---:|\n')
    for key in ('compressed_oci_bytes', 'cold_build_ms', 'local_deduplicated_import_load_ms', 'oci_export_ms'):
        cells = []
        for variant in ('current', 'no-weak-deps'):
            values = [rows[(round_, variant)][key] for round_ in (1, 2, 3)]
            cells.append(f'{statistics.median(values):.0f} ({min(values)}–{max(values)})')
        out.write(f'| {key} | {cells[0]} | {cells[1]} |\n')
    out.write('\nImport timing measures a local deduplicated daemon import, not transfer from the GitHub Actions cache. All three rounds must pass the same 11 Shell markers and retain nine performance records per run. Package inventories are in the adjacent `round-*` files.\n')
PY
