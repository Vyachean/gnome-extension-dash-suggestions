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
