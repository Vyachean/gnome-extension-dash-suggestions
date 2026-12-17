# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "ci_checks", Path(__file__).resolve().parents[1] / "scripts/ci_checks.py"
)
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)
release_spec = importlib.util.spec_from_file_location(
    "release_checks", Path(__file__).resolve().parents[1] / "scripts/release_checks.py"
)
release = importlib.util.module_from_spec(release_spec)
release_spec.loader.exec_module(release)


class ScopeTests(unittest.TestCase):
    def test_allowlist(self):
        self.assertEqual(ci.classify(["README.md", "docs/releases/v0.1.0.md"]), "docs")
        self.assertEqual(ci.classify([ci.PIN]), "verifier")
        self.assertEqual(ci.classify(["docs/releasing.md", ci.PIN]), "verifier")
        for path in ("src/extension.ts", "package-lock.json", "NOTICE", "po/de.po",
                     "tests/shell/Dockerfile", "docs/script.sh", ".github/workflows/ci.yml",
                     "scripts/ci_checks.py", "unknown"):
            self.assertEqual(ci.classify(["README.md", ci.PIN, path]), "full")
        self.assertEqual(ci.classify([]), "full")

    def test_unknown_history(self):
        self.assertEqual(ci.changed_scope("", "a" * 40), "full")
        self.assertEqual(ci.changed_scope("0" * 40, "a" * 40), "full")
        self.assertEqual(ci.changed_scope("a" * 40, "a" * 40), "full")
        with patch.object(ci.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "git")):
            self.assertEqual(ci.changed_scope("a" * 40, "b" * 40), "full")

    def test_pending_release_forces_full_even_for_docs(self):
        self.assertEqual(ci.changed_scope("a" * 40, "b" * 40, True), "full")

    def test_nul_paths_and_rename_halves(self):
        with patch.object(ci.subprocess, "run"), patch.object(
            ci.subprocess, "check_output", return_value=b"README.md\0docs/space name.md\0"
        ):
            self.assertEqual(ci.changed_scope("a" * 40, "b" * 40), "docs")
        with patch.object(ci.subprocess, "run"), patch.object(
            ci.subprocess, "check_output", return_value=b"src/old.ts\0docs/new.md\0"
        ) as diff:
            self.assertEqual(ci.changed_scope("a" * 40, "b" * 40), "full")
            self.assertIn("--no-renames", diff.call_args.args[0])


class MarkdownTests(unittest.TestCase):
    def test_relative_links_and_fences(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            (root / "docs").mkdir()
            (root / "LICENSE").touch()
            doc = root / "docs" / "guide.md"
            doc.write_text(
                "[license](../LICENSE) [external](https://example.com/a) [anchor](#section)\n"
                "[missing](absent.md)\n"
                + "\x60\x60\x60sh\n[ignored](absent.md)\n\x60\x60\x60\n"
                + "\x60[ignored](absent.md)\x60\n~~~text\n",
                encoding="utf-8",
            )
            errors = ci.markdown_errors(root, "docs/guide.md")
            self.assertEqual(len(errors), 2)
            self.assertIn("absent.md", errors[0])
            self.assertIn("unclosed", errors[1])


class ReleasePolicyTests(unittest.TestCase):
    root = Path(__file__).resolve().parents[1]

    def fixture(self, version="0.1.10", numeric=3):
        package = {"version": version}
        lock = {"version": version, "packages": {"": {"version": version}}}
        metadata = {"version-name": version, "version": numeric}
        return package, lock, metadata

    def test_semver_numeric_order_and_pending(self):
        package, lock, metadata = self.fixture()
        old = [{"tag_name": "v0.1.9", "draft": False, "prerelease": False}]
        baseline = {"version-name": "0.1.9", "version": 2}
        self.assertTrue(release.plan(package, lock, metadata, old, baseline)["pending"])
        already = [{"tag_name": "v0.1.10", "draft": False, "prerelease": False}]
        self.assertFalse(release.plan(package, lock, metadata, already,
                                      {"version-name": "0.1.10", "version": 3})["pending"])

    def test_first_rollout_and_downgrade(self):
        package, lock, metadata = self.fixture("0.1.1", 2)
        self.assertTrue(release.plan(package, lock, metadata, [])["pending"])
        with self.assertRaisesRegex(ValueError, "older"):
            release.plan(package, lock, metadata,
                         [{"tag_name": "v0.1.2", "draft": False, "prerelease": False}],
                         {"version-name": "0.1.2", "version": 3})

    def test_consistent_versions_and_numeric_monotonicity(self):
        package, lock, metadata = self.fixture()
        lock["packages"][""]["version"] = "0.1.9"
        with self.assertRaisesRegex(ValueError, "package-lock"):
            release.plan(package, lock, metadata, [])
        package, lock, metadata = self.fixture(numeric=2)
        with self.assertRaisesRegex(ValueError, "numeric"):
            release.plan(package, lock, metadata,
                         [{"tag_name": "v0.1.9", "draft": False, "prerelease": False}],
                         {"version-name": "0.1.9", "version": 2})

    def test_numeric_baseline_tracks_latest_release_metadata(self):
        package, lock, metadata = self.fixture("0.1.2", 2)
        releases = [{"tag_name": "v0.1.1", "draft": False, "prerelease": False}]
        with self.assertRaisesRegex(ValueError, "increase"):
            release.plan(package, lock, metadata, releases,
                         {"version-name": "0.1.1", "version": 2})
        metadata["version"] = 3
        self.assertTrue(release.plan(package, lock, metadata, releases,
                                     {"version-name": "0.1.1", "version": 2})["pending"])

    def test_workflow_policy(self):
        workflow = (self.root / ".github/workflows/ci.yml").read_text()
        self.assertIn("github.event_name != 'pull_request'", workflow)
        self.assertIn("steps.release.outputs.pending", workflow)
        self.assertIn("cancel-in-progress: false", workflow)
        self.assertIn("permissions:\n      contents: write", workflow)
        self.assertNotIn("inputs.publish", workflow)

    def test_publish_guards_cover_retry_and_stale_main(self):
        workflow = (self.root / ".github/workflows/ci.yml").read_text()
        self.assertIn("scripts/release_checks.py publish", workflow)
        self.assertIn("permissions:\n      contents: write", workflow)

    def test_draft_retry_requires_same_sha_and_only_matching_asset(self):
        asset = {"name": "extension.zip", "digest": "sha256:abc"}
        self.assertTrue(release.retry_matches(True, None, "a" * 40, "a" * 40,
                                              [asset], "extension.zip", "sha256:abc"))
        self.assertFalse(release.retry_matches(True, None, "b" * 40, "a" * 40,
                                               [asset], "extension.zip", "sha256:abc"))
        self.assertFalse(release.retry_matches(True, None, "a" * 40, "a" * 40,
                                               [asset, asset], "extension.zip", "sha256:abc"))
        self.assertFalse(release.retry_matches(False, "published", "a" * 40, "a" * 40,
                                               [asset], "extension.zip", "sha256:abc"))

    def test_stale_main_sha_fails(self):
        self.assertTrue(release.main_is_current("a" * 40, "a" * 40))
        self.assertFalse(release.main_is_current("b" * 40, "a" * 40))
        self.assertFalse(release.main_is_current("", "a" * 40))

    def test_real_publish_path_resumes_empty_draft_and_promotes(self):
        class Driver(release.ReleaseDriver):
            def __init__(self):
                self.calls = []
                self.draft = {"id": 7, "tag_name": "v0.1.1", "draft": True,
                              "published_at": None, "target_commitish": "a" * 40}
                self.assets = []
            def api(self, path, paginate=False):
                self.calls.append(("api", path, paginate))
                if path.endswith("releases?per_page=100"):
                    return [self.draft]
                if "/assets?per_page=100" in path:
                    return self.assets
                if path.endswith("branches/main"):
                    return {"commit": {"sha": "a" * 40}}
                raise AssertionError(path)
            def tag_sha(self, tag):
                self.calls.append(("tag", tag))
                return None
            def run(self, args):
                self.calls.append(("run", args))
                if args[1:3] == ["release", "upload"]:
                    import hashlib
                    from pathlib import Path
                    self.assets = [{"name": Path(args[4]).name,
                                    "digest": "sha256:" + hashlib.sha256(Path(args[4]).read_bytes()).hexdigest()}]
                return ""
        with tempfile.TemporaryDirectory() as temp:
            asset = Path(temp) / "extension.zip"
            asset.write_bytes(b"verified artifact")
            driver = Driver()
            driver.publish("owner/repo", "0.1.1", "v0.1.1", "a" * 40, str(asset), "notes.md")
            self.assertTrue(any(c[0] == "run" and c[1][1:3] == ["release", "upload"] for c in driver.calls))
            self.assertTrue(any(c[0] == "run" and "--draft=false" in c[1] for c in driver.calls))

    def test_real_publish_path_creates_fresh_draft_and_promotes(self):
        class Driver(release.ReleaseDriver):
            def __init__(self):
                self.calls, self.draft, self.assets = [], None, []
            def api(self, path, paginate=False):
                self.calls.append(("api", path, paginate))
                if path.endswith("releases?per_page=100"):
                    return [self.draft] if self.draft else []
                if "/assets?per_page=100" in path: return self.assets
                if path.endswith("branches/main"): return {"commit": {"sha": "a" * 40}}
                raise AssertionError(path)
            def tag_sha(self, tag):
                self.calls.append(("tag", tag))
                return None
            def run(self, args):
                self.calls.append(("run", args))
                if args[1:3] == ["release", "create"]:
                    self.draft = {"id": 9, "tag_name": "v0.1.1", "draft": True,
                                  "published_at": None, "target_commitish": "a" * 40}
                elif args[1:3] == ["release", "upload"]:
                    import hashlib
                    self.assets = [{"name": Path(args[4]).name,
                                    "digest": "sha256:" + hashlib.sha256(Path(args[4]).read_bytes()).hexdigest()}]
                return ""
        with tempfile.TemporaryDirectory() as temp:
            asset = Path(temp) / "extension.zip"
            asset.write_bytes(b"verified artifact")
            driver = Driver()
            driver.publish("owner/repo", "0.1.1", "v0.1.1", "a" * 40, str(asset), "notes.md")
            commands = [call[1] for call in driver.calls if call[0] == "run"]
            self.assertTrue(any(command[1:3] == ["release", "create"] and
                                command[command.index("--target") + 1] == "a" * 40
                                for command in commands))
            self.assertTrue(any(command[1:3] == ["release", "upload"] for command in commands))
            self.assertTrue(any("--draft=false" in command for command in commands))

    def test_create_verification_retries_delayed_visibility(self):
        class Driver(release.ReleaseDriver):
            def __init__(self): self.reads, self.draft, self.assets = 0, None, []
            def api(self, path, paginate=False):
                if path.endswith("releases?per_page=100"):
                    self.reads += 1
                    return [self.draft] if self.draft and self.reads >= 3 else []
                if "/assets?per_page=100" in path: return self.assets
                if path.endswith("branches/main"): return {"commit": {"sha": "a" * 40}}
                raise AssertionError(path)
            def tag_sha(self, tag): return None
            def run(self, args):
                if args[1:3] == ["release", "create"]:
                    self.draft = {"id": 11, "tag_name": "v0.1.1", "draft": True,
                                  "published_at": None, "target_commitish": "a" * 40}
                elif args[1:3] == ["release", "upload"]:
                    import hashlib
                    self.assets = [{"name": Path(args[4]).name,
                                    "digest": "sha256:" + hashlib.sha256(Path(args[4]).read_bytes()).hexdigest()}]
                return ""
        with tempfile.TemporaryDirectory() as temp:
            asset = Path(temp) / "extension.zip"
            asset.write_bytes(b"verified artifact")
            driver = Driver()
            with patch.object(release.time, "sleep") as sleep:
                driver.publish("owner/repo", "0.1.1", "v0.1.1", "a" * 40, str(asset), "notes.md")
            self.assertGreaterEqual(driver.reads, 4)  # initial lookup, delayed reads, final verification
            self.assertEqual(sleep.call_count, 1)

    def test_create_verification_exhaustion_fails_without_upload(self):
        class Driver(release.ReleaseDriver):
            def __init__(self): self.reads = 0; self.commands = []
            def api(self, path, paginate=False):
                if path.endswith("releases?per_page=100"):
                    self.reads += 1
                    return []
                if path.endswith("branches/main"): return {"commit": {"sha": "a" * 40}}
                raise AssertionError(path)
            def tag_sha(self, tag): return None
            def run(self, args): self.commands.append(args); return ""
        with tempfile.TemporaryDirectory() as temp:
            asset = Path(temp) / "extension.zip"
            asset.write_bytes(b"artifact")
            driver = Driver()
            with patch.object(release.time, "sleep") as sleep:
                with self.assertRaisesRegex(ValueError, "cannot be verified"):
                    driver.publish("owner/repo", "0.1.1", "v0.1.1", "a" * 40, str(asset), "notes.md")
            self.assertEqual(driver.reads, release.CREATE_VERIFY_ATTEMPTS + 1)
            self.assertEqual(sleep.call_count, release.CREATE_VERIFY_ATTEMPTS - 1)
            self.assertFalse(any(command[1:3] == ["release", "upload"] for command in driver.commands))

    def test_publish_rejects_wrong_target_digest_existing_tag_stale_main_and_api_failure(self):
        class Driver(release.ReleaseDriver):
            def __init__(self, target="a" * 40, sha="a" * 40, assets=None, api_error=False, tag=None):
                self.draft = {"id": 8, "tag_name": "v0.1.1", "draft": True,
                              "published_at": None, "target_commitish": target}
                self.sha, self.assets, self.api_error, self.tag = sha, assets or [], api_error, tag
            def api(self, path, paginate=False):
                if self.api_error: raise RuntimeError("API unavailable")
                if path.endswith("releases?per_page=100"): return [self.draft]
                if "/assets?per_page=100" in path: return self.assets
                if path.endswith("branches/main"): return {"commit": {"sha": self.sha}}
            def tag_sha(self, tag): return self.tag
            def run(self, args): raise AssertionError("must not mutate")
        with tempfile.TemporaryDirectory() as temp:
            asset = Path(temp) / "extension.zip"
            asset.write_bytes(b"artifact")
            cases = [Driver(target="b" * 40), Driver(sha="b" * 40),
                     Driver(tag="b" * 40), Driver(api_error=True),
                     Driver(assets=[{"name": "extension.zip", "digest": "sha256:wrong"}])]
            for driver in cases:
                with self.subTest(driver=driver), self.assertRaises((ValueError, RuntimeError)):
                    driver.publish("owner/repo", "0.1.1", "v0.1.1", "a" * 40, str(asset), "notes.md")

    def test_annotated_tag_resolution_prefers_peeled_sha(self):
        driver = release.ReleaseDriver(lambda args: "1" * 40 + "\trefs/tags/v0.1.1\n" +
                                       "a" * 40 + "\trefs/tags/v0.1.1^{}")
        self.assertEqual(driver.tag_sha("v0.1.1"), "a" * 40)

    def test_paginated_api_combines_pages_and_api_errors_propagate(self):
        seen = []
        driver = release.ReleaseDriver(lambda args: (seen.append(args) or '[[{"id":1}],[{"id":2}]]'))
        self.assertEqual(driver.api("repos/owner/repo/releases?per_page=100", paginate=True),
                         [{"id": 1}, {"id": 2}])
        self.assertIn("--slurp", seen[0])
        malformed = release.ReleaseDriver(lambda args: '[{"id":1}]')
        with self.assertRaisesRegex(ValueError, "arrays"):
            malformed.api("repos/owner/repo/releases", paginate=True)
        failed = release.ReleaseDriver(lambda args: (_ for _ in ()).throw(RuntimeError("offline")))
        with self.assertRaisesRegex(RuntimeError, "offline"):
            failed.api("repos/owner/repo/releases?per_page=100", paginate=True)

    def test_metadata_validation_is_on_pr_and_baseline_is_explicit(self):
        workflow = (self.root / ".github/workflows/ci.yml").read_text()
        self.assertIn("name: Validate release metadata", workflow)
        self.assertIn("BASE_SHA: ${{ github.event.pull_request.base.sha || '' }}", workflow)
        self.assertIn("fetch-depth: 0", workflow)
        source = (self.root / "scripts/release_checks.py").read_text()
        self.assertIn("prior_release_metadata(releases)", source)

    def test_actual_cli_validate_entrypoint(self):
        result = subprocess.run(["python3", "scripts/release_checks.py", "validate"],
                                cwd=self.root, env={**__import__("os").environ,
                                                    "BASE_SHA": "HEAD"},
                                text=True, capture_output=True, check=True)
        self.assertIn('"pending": true', result.stdout)
