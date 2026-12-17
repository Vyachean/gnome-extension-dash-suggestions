#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
"""Release eligibility checks shared by CI policy tests and GitHub Actions."""
import json
from pathlib import Path
import re
import sys

SEMVER = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\Z")


def version_tuple(value):
    match = SEMVER.fullmatch(value)
    return tuple(map(int, match.groups())) if match else None


def retry_matches(draft, published_at, target_sha, expected_sha, assets, asset_name, digest):
    return (draft is True and not published_at and target_sha == expected_sha
            and len(assets) == 1 and assets[0].get("name") == asset_name
            and assets[0].get("digest") == digest)


def main_is_current(current_sha, tested_sha):
    return bool(current_sha) and current_sha == tested_sha


def plan(package, lock, metadata, releases, prior_numeric=None):
    version = package.get("version")
    current = version_tuple(version) if isinstance(version, str) else None
    if current is None:
        raise ValueError("package.json version must be stable MAJOR.MINOR.PATCH semver")
    if lock.get("version") != version or lock.get("packages", {}).get("", {}).get("version") != version:
        raise ValueError("package-lock.json root versions must match package.json")
    if metadata.get("version-name") != version:
        raise ValueError("metadata version-name must match package.json")
    numeric = metadata.get("version")
    if isinstance(numeric, bool) or not isinstance(numeric, int) or numeric < 1:
        raise ValueError("metadata version must be a positive GNOME numeric version")
    published = []
    for release in releases:
        if not release.get("draft") and not release.get("prerelease"):
            tag = release.get("tag_name", "")
            if tag.startswith("v") and version_tuple(tag[1:]) is not None:
                published.append((version_tuple(tag[1:]), tag))
    latest = max(published, default=(None, None))
    if latest[0] is None:
        return {"pending": True, "version": version, "tag": f"v{version}"}
    if current == latest[0]:
        return {"pending": False, "version": version, "tag": f"v{version}"}
    if prior_numeric is not None and numeric <= prior_numeric:
        raise ValueError("GNOME numeric version must increase over the prior stable release")
    if current < latest[0]:
        raise ValueError(f"version {version} is older than latest stable release {latest[1]}")
    return {"pending": True, "version": version, "tag": f"v{version}"}


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: release_checks.py RELEASES_JSON")
    releases = json.loads(Path(sys.argv[1]).read_text())
    package = json.loads(Path("package.json").read_text())
    lock = json.loads(Path("package-lock.json").read_text())
    metadata = json.loads(Path("src/metadata.json").read_text())
    previous_numeric = None
    stable = [r for r in releases if not r.get("draft") and not r.get("prerelease")
              and r.get("tag_name", "").startswith("v")
              and version_tuple(r["tag_name"][1:]) is not None]
    if stable:
        previous_tag = max(stable, key=lambda r: version_tuple(r["tag_name"][1:]))["tag_name"]
        import subprocess
        try:
            old = subprocess.check_output(["git", "show", f"{previous_tag}:src/metadata.json"], text=True)
            previous_numeric = json.loads(old).get("version")
        except (subprocess.CalledProcessError, json.JSONDecodeError):
            pass  # Historical metadata may not exist; semver ordering still applies.
    print(json.dumps(plan(package, lock, metadata, releases, previous_numeric)))


if __name__ == "__main__":
    main()
