#!/usr/bin/env bash
set -u
set -o pipefail
umask 077

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
report="${1:-$repo_root/test-results/runtime-diagnostics-$(date +%Y%m%d-%H%M%S).log}"
mkdir -p "$(dirname -- "$report")" || exit 1
: > "$report" || exit 1

run() {
  printf '\n$' >> "$report"
  printf ' %q' "$@" >> "$report"
  printf '\n' >> "$report"
  "$@" >> "$report" 2>&1
  status=$?
  printf 'exit=%s\n' "$status" >> "$report"
  return 0
}

{
  printf 'Runtime diagnostics (no environment dump)\n'
  printf 'UTC: %s\n' "$(date -u +%FT%TZ)"
  printf 'Effective identity: '
  id
  printf 'OS: '
  uname -srm
} >> "$report"

run node --version
run npm --version
for tool in gnome-shell gjs dbus-run-session dbus-send dbus-daemon journalctl docker podman glib-compile-schemas msgfmt zip unzip; do
  if command -v "$tool" >/dev/null 2>&1; then
    printf '\n%s: available\n' "$tool" >> "$report"
    case "$tool" in
      gnome-shell|gjs|dbus-run-session|dbus-daemon|journalctl) run "$tool" --version ;;
    esac
  else
    printf '\n%s: unavailable\n' "$tool" >> "$report"
  fi
done

if command -v gnome-shell >/dev/null 2>&1; then
  run gnome-shell --version
fi
if command -v gjs >/dev/null 2>&1; then
  run gjs --version
fi
if command -v dbus-send >/dev/null 2>&1; then
  run dbus-send --system --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.ListNames
fi
if [[ -S /var/run/docker.sock ]]; then
  printf '\nDocker socket: present (not accessed by diagnostics)\n' >> "$report"
else
  printf '\nDocker socket: unavailable at /var/run/docker.sock\n' >> "$report"
fi
if command -v journalctl >/dev/null 2>&1; then
  run journalctl --user --no-pager --since '10 minutes ago' -o short-precise _COMM=gnome-shell
fi

printf 'Wrote runtime diagnostics to %s\n' "$report"
