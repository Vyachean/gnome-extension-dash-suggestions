#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail

results=benchmark-results
mkdir -p "$results"
current_stage='initialization'
failure_log="$results/failure.log"
resource_log="$results/resources.log"
trap 'status=$?; printf "FAILED stage=%s line=%s status=%s command=%q\\n" "$current_stage" "$LINENO" "$status" "$BASH_COMMAND" | tee -a "$failure_log" >&2; exit "$status"' ERR

stage() {
  current_stage=$1
  printf '\n=== %s ===\n' "$current_stage"
  {
    printf 'stage=%s time=%s\n' "$current_stage" "$(date -Is)"
    printf '%s\n' '-- memory --'; free -h
    printf '%s\n' '-- filesystem --'; df -h "$PWD" "$RUNNER_TEMP"
    printf '%s\n' '-- docker disk usage --'; docker system df
  } 2>&1 | tee -a "$resource_log"
}

if [[ ${1:-} == --summarize ]]; then
  python3 - "$results" <<'PY'
import pathlib, re, statistics, sys
root = pathlib.Path(sys.argv[1])
expected_keys = {
    'compressed_oci_bytes',
    'cold_build_ms',
    'local_deduplicated_import_load_ms',
    'oci_export_ms',
}
expected_records = {
    (round_, variant)
    for round_ in (1, 2, 3)
    for variant in ('current', 'no-weak-deps')
}
rows = {}
for round_ in (1, 2, 3):
    current = set((root / f'round-{round_}-current-packages.txt').read_text().splitlines())
    candidate = set((root / f'round-{round_}-no-weak-deps-packages.txt').read_text().splitlines())
    with (root / f'round-{round_}-package-diff.txt').open('w') as diff:
        for package in sorted(current - candidate):
            diff.write(f'- {package}\n')
        for package in sorted(candidate - current):
            diff.write(f'+ {package}\n')
for path in root.glob('round-*-metrics.txt'):
    match = re.fullmatch(r'round-(\d+)-(current|no-weak-deps)-metrics\.txt', path.name)
    if not match:
        continue
    record = (int(match.group(1)), match.group(2))
    if record in rows:
        raise SystemExit(f'{path}: duplicate metrics record for {record}')
    values = {}
    for line_number, line in enumerate(path.read_text().splitlines(), 1):
        if not line or '=' not in line:
            if any(line.startswith(key) for key in expected_keys):
                raise SystemExit(f'{path}:{line_number}: malformed metric line {line!r}')
            continue  # Older artifacts contain the runner log around the metric lines.
        key, value = line.split('=', 1)
        if key not in expected_keys:
            continue  # Ignore stage and resource log fields in older artifacts.
        if key in values:
            raise SystemExit(f'{path}:{line_number}: duplicate metric key {key!r}')
        if not re.fullmatch(r'[0-9]+', value):
            raise SystemExit(f'{path}:{line_number}: metric {key!r} must be a non-negative integer, got {value!r}')
        values[key] = int(value)
    missing_keys = expected_keys - values.keys()
    if missing_keys:
        raise SystemExit(f'{path}: missing metric keys: {", ".join(sorted(missing_keys))}')
    rows[record] = values
missing_records = expected_records - rows.keys()
extra_records = rows.keys() - expected_records
if missing_records or extra_records or len(rows) != 6:
    details = []
    if missing_records:
        details.append('missing records: ' + ', '.join(f'round-{r}-{v}' for r, v in sorted(missing_records)))
    if extra_records:
        details.append('unexpected records: ' + ', '.join(f'round-{r}-{v}' for r, v in sorted(extra_records)))
    raise SystemExit('expected exactly six benchmark metric records (' + '; '.join(details or [f'found {len(rows)}']) + ')')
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
  exit 0
fi

round=${1:?usage: benchmark-weak-dependencies.sh ROUND VARIANT BASE_DIGEST}
variant=${2:?usage: benchmark-weak-dependencies.sh ROUND VARIANT BASE_DIGEST}
base_digest=${3:?usage: benchmark-weak-dependencies.sh ROUND VARIANT BASE_DIGEST}
[[ "$round" =~ ^[123]$ && ( "$variant" == current || "$variant" == no-weak-deps ) ]]
[[ "$base_digest" =~ ^registry\.fedoraproject\.org/fedora@sha256:[0-9a-f]{64}$ ]]
failure_log="$results/failure-${round}-${variant}.log"
resource_log="$results/resources-${round}-${variant}.log"

stage "runner and pinned base metadata"
printf 'Runner image: %s %s\nBase image: %s\n' "${ImageOS:-unknown}" "${ImageVersion:-unknown}" "$base_digest" > "$results/environment-${round}-${variant}.txt"
docker pull "$base_digest"

sed "s|^FROM registry.fedoraproject.org/fedora:45$|FROM $base_digest|" tests/shell/Dockerfile > "$results/Dockerfile.current"
sed -E "s|^FROM registry\.fedoraproject\.org/fedora:45$|FROM $base_digest|; s/dnf -y install/dnf --setopt=install_weak_deps=False -y install/" \
  tests/shell/Dockerfile > "$results/Dockerfile.no-weak-deps"

expected_markers=(DASH_SUGGESTIONS_PREFS_OK DASH_SUGGESTIONS_TRANSLATION_OK DASH_SUGGESTIONS_GEOMETRY_OK DASH_SUGGESTIONS_FOCUS_OK DASH_SUGGESTIONS_LEARNING_OK DASH_SUGGESTIONS_GESTURE_OK DASH_SUGGESTIONS_NOTIFICATIONS_OK DASH_SUGGESTIONS_INTERACTION_OK DASH_SUGGESTIONS_LAUNCH_OK DASH_SUGGESTIONS_PERFORMANCE_OK DASH_SUGGESTIONS_SMOKE_OK)
{
    image="weak-deps-${variant}:round-${round}"
    dockerfile="$results/Dockerfile.$variant"
    log="$results/round-${round}-${variant}.log"
    metrics_file="$results/round-${round}-${variant}-metrics.txt"
    : > "$metrics_file"
    stage "round $round/$variant: image build"
    # No cache import or export: each build measures a cold package installation.
    start=$(date +%s%N)
    docker buildx build --no-cache --provenance=false --file "$dockerfile" --tag "$image" --load tests/shell 2>&1 | tee "$results/round-${round}-${variant}-build.log"
    build_ms=$(( ($(date +%s%N) - start) / 1000000 ))
    printf 'cold_build_ms=%s\n' "$build_ms" >> "$metrics_file"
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
    printf 'compressed_oci_bytes=%s\nlocal_deduplicated_import_load_ms=%s\noci_export_ms=%s\n' "$bytes" "$load_ms" "$save_ms" >> "$metrics_file"

    mkdir -p "$results/test-$round-$variant"
    stage "round $round/$variant: offline shell tests (CI-equivalent invocation)"
    printf 'command=docker run --rm --network none -v %s/dist:/input:ro -v %s/tests/shell:/test-source:ro -v %s/build-tests/shell:/test-build:ro %s\n' "$PWD" "$PWD" "$PWD" "$image" | tee "$results/smoke-invocation-${round}-${variant}.txt"
    env | sort | grep -E '^(ImageOS|ImageVersion|RUNNER_|GITHUB_ACTIONS=)' > "$results/smoke-environment-${round}-${variant}.txt" || true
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
    rm -f "$archive"
    docker image rm "$image"
} 2>&1 | tee "$results/round-${round}-${variant}.log"
