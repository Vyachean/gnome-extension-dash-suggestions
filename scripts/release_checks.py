#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
"""Release eligibility checks shared by CI policy tests and GitHub Actions."""
import json
from pathlib import Path
import re
import subprocess
import sys
import time

SEMVER = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\Z")
CREATE_VERIFY_ATTEMPTS = 5
CREATE_VERIFY_INTERVAL_SECONDS = 1


def version_tuple(value):
    match = SEMVER.fullmatch(value)
    return tuple(map(int, match.groups())) if match else None


def retry_matches(draft, published_at, target_sha, expected_sha, assets, asset_name, digest):
    return (draft is True and not published_at and target_sha == expected_sha
            and len(assets) == 1 and assets[0].get("name") == asset_name
            and assets[0].get("digest") == digest)


def main_is_current(current_sha, tested_sha):
    return bool(current_sha) and current_sha == tested_sha


class ReleaseDriver:
    """GitHub release decisions, with the command runner injectable for tests."""
    def __init__(self, run=None):
        self.run = run or self._run

    @staticmethod
    def _run(args):
        return subprocess.check_output(args, text=True).strip()

    def api(self, path, paginate=False):
        args = ["gh", "api"]
        if paginate:
            args.extend(["--paginate", "--slurp"])
        args.append(path)
        raw = self.run(args)
        if paginate:
            parsed = json.loads(raw)
            if not isinstance(parsed, list) or any(not isinstance(page, list) for page in parsed):
                raise ValueError("paginated GitHub API response must be an array of arrays")
            return [item for page in parsed for item in page]
        return json.loads(raw)

    def current_main(self, repo):
        return self.api(f"repos/{repo}/branches/main").get("commit", {}).get("sha", "")

    def tag_sha(self, tag):
        raw = self.run(["git", "ls-remote", "--tags", "origin", f"refs/tags/{tag}", f"refs/tags/{tag}^{{}}"])
        refs = {}
        for line in raw.splitlines():
            sha, ref = line.split("\t", 1)
            refs[ref] = sha
        return refs.get(f"refs/tags/{tag}^{{}}") or refs.get(f"refs/tags/{tag}")

    def publish(self, repo, version, tag, tested_sha, asset, notes):
        name = Path(asset).name
        digest = "sha256:" + __import__("hashlib").sha256(Path(asset).read_bytes()).hexdigest()
        releases = self.api(f"repos/{repo}/releases?per_page=100", paginate=True)
        matches = [r for r in releases if r.get("tag_name") == tag]
        if len(matches) > 1:
            raise ValueError(f"Multiple releases use {tag}")
        if not main_is_current(self.current_main(repo), tested_sha):
            raise ValueError("main moved since validation")
        if matches:
            release = matches[0]
            if release.get("draft") is not True or release.get("published_at"):
                raise ValueError("Release is already published or is not a draft")
            if release.get("target_commitish") != tested_sha:
                raise ValueError("Draft target does not match tested commit")
            ref_sha = self.tag_sha(tag)
            if ref_sha and ref_sha != tested_sha:
                raise ValueError("Existing tag does not match tested commit")
            assets = self.api(f"repos/{repo}/releases/{release['id']}/assets?per_page=100", paginate=True)
            if assets:
                if not retry_matches(True, None, tested_sha, tested_sha, assets, name, digest):
                    raise ValueError("Draft assets do not match this artifact")
            else:
                self.run(["gh", "release", "upload", tag, asset, "--repo", repo])
        else:
            if self.tag_sha(tag):
                raise ValueError("Tag already exists without a matching draft")
            self.run(["gh", "release", "create", tag, "--repo", repo, "--target", tested_sha,
                      "--draft", "--title", f"Dash Suggestions {tag}", "--notes-file", notes])
            # GitHub can briefly omit a newly created draft from list responses.
            # Retry only that absent state; any visible ambiguity or unsafe state
            # fails immediately.
            created = None
            for attempt in range(CREATE_VERIFY_ATTEMPTS):
                matches = [r for r in self.api(f"repos/{repo}/releases?per_page=100", paginate=True)
                           if r.get("tag_name") == tag]
                if matches:
                    if len(matches) != 1:
                        raise ValueError(f"Multiple releases use {tag}")
                    candidate = matches[0]
                    if (candidate.get("draft") is not True or candidate.get("published_at")
                            or candidate.get("target_commitish") != tested_sha):
                        raise ValueError("Created draft cannot be verified")
                    created = candidate
                    break
                if attempt + 1 < CREATE_VERIFY_ATTEMPTS:
                    time.sleep(CREATE_VERIFY_INTERVAL_SECONDS)
            if created is None:
                raise ValueError("Created draft cannot be verified")
            created_tag_sha = self.tag_sha(tag)
            if created_tag_sha and created_tag_sha != tested_sha:
                raise ValueError("Created tag does not match tested commit")
            self.run(["gh", "release", "upload", tag, asset, "--repo", repo])
        release = [r for r in self.api(f"repos/{repo}/releases?per_page=100", paginate=True)
                   if r.get("tag_name") == tag and r.get("draft") is True]
        if len(release) != 1 or release[0].get("target_commitish") != tested_sha:
            raise ValueError("Draft changed before promotion")
        assets = self.api(f"repos/{repo}/releases/{release[0]['id']}/assets?per_page=100", paginate=True)
        if not retry_matches(True, None, tested_sha, tested_sha, assets, name, digest):
            raise ValueError("Draft asset verification failed")
        if not main_is_current(self.current_main(repo), tested_sha):
            raise ValueError("main moved before promotion")
        ref_sha = self.tag_sha(tag)
        if ref_sha and ref_sha != tested_sha:
            raise ValueError("Tag changed before promotion")
        self.run(["gh", "release", "edit", tag, "--repo", repo, "--draft=false", "--latest"])


def plan(package, lock, metadata, releases, prior_metadata=None):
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
    prior_numeric = None
    prior_version = None
    if prior_metadata is not None:
        prior_numeric = prior_metadata.get("version")
        prior_version = prior_metadata.get("version-name")
        if isinstance(prior_numeric, bool) or not isinstance(prior_numeric, int) or prior_numeric < 1:
            raise ValueError("prior stable release has invalid GNOME numeric version")
        if not isinstance(prior_version, str) or version_tuple(prior_version) is None:
            raise ValueError("prior stable release has invalid version-name")
    if latest[0] is not None and prior_metadata is None:
        raise ValueError(f"cannot verify GNOME numeric baseline from {latest[1]}")
    if prior_metadata is not None:
        prior_tuple = version_tuple(prior_version)
        if latest[0] is not None and prior_tuple != latest[0]:
            raise ValueError(f"metadata version-name does not match latest stable tag {latest[1]}")
        if current < prior_tuple:
            raise ValueError(f"version {version} is older than prior stable release {prior_version}")
        if current == prior_tuple and numeric != prior_numeric:
            raise ValueError("GNOME numeric version must equal the prior version's numeric version")
        if current > prior_tuple and numeric <= prior_numeric:
            raise ValueError("GNOME numeric version must increase over the prior stable release")
    if latest[0] is None:
        return {"pending": True, "version": version, "tag": f"v{version}"}
    if current == latest[0]:
        return {"pending": False, "version": version, "tag": f"v{version}"}
    if current < latest[0]:
        raise ValueError(f"version {version} is older than latest stable release {latest[1]}")
    return {"pending": True, "version": version, "tag": f"v{version}"}


def git_metadata(ref):
    raw = subprocess.check_output(["git", "show", f"{ref}:src/metadata.json"], text=True)
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise ValueError(f"{ref} metadata is not an object")
    return parsed


def prior_release_metadata(releases):
    stable = []
    for release in releases:
        if not release.get("draft") and not release.get("prerelease"):
            tag = release.get("tag_name", "")
            parsed = version_tuple(tag[1:]) if tag.startswith("v") else None
            if parsed is not None:
                stable.append((parsed, tag))
    if not stable:
        return None
    return git_metadata(max(stable)[1])


def main():
    package = json.loads(Path("package.json").read_text())
    lock = json.loads(Path("package-lock.json").read_text())
    metadata = json.loads(Path("src/metadata.json").read_text())
    if len(sys.argv) == 2 and sys.argv[1] == "validate":
        base = __import__("os").environ.get("BASE_SHA")
        baseline = git_metadata(base) if base else None
        result = plan(package, lock, metadata, [], baseline)
        print(json.dumps(result))
        return
    if len(sys.argv) == 3 and sys.argv[1] == "plan":
        releases = json.loads(Path(sys.argv[2]).read_text())
        print(json.dumps(plan(package, lock, metadata, releases, prior_release_metadata(releases))))
        return
    if len(sys.argv) == 7 and sys.argv[1] == "publish":
        _, _, repo, version, tag, sha, asset = sys.argv
        releases = ReleaseDriver().api(f"repos/{repo}/releases?per_page=100", paginate=True)
        decision = plan(package, lock, metadata, releases, prior_release_metadata(releases))
        if version != decision["version"] or tag != decision["tag"]:
            raise ValueError("release version changed since validation")
        if not decision["pending"]:
            raise ValueError("version is no longer newer than the latest stable release")
        ReleaseDriver().publish(repo, version, tag, sha, asset, f"docs/releases/{tag}.md")
        return
    raise SystemExit("Usage: release_checks.py validate | plan RELEASES_JSON | publish REPO VERSION TAG SHA ASSET")


if __name__ == "__main__":
    main()
