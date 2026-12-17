#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
"""Conservative CI scope and lightweight checks for repository Markdown."""

import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote, urlsplit

PIN = ".github/extstream.json"
SHA = re.compile(r"[0-9a-f]{40}")
FENCE = re.compile(r"^ {0,3}(" + r"\x60{3,}|~{3,})(.*)$")
INLINE_CODE = re.compile(r"(\x60+).*?\1")
LINK = re.compile(r"\[[^\]\n]*\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+[^)]*)?\)")


def is_doc(path):
    return path == "README.md" or (
        path.startswith("docs/") and path.endswith(".md")
    )


def classify(paths):
    if not paths or any(not is_doc(p) and p != PIN for p in paths):
        return "full"
    return "verifier" if PIN in paths else "docs"


def changed_scope(base, head, pending_release=False):
    if pending_release:
        return "full"
    # Dispatches, initial pushes, missing history and non-ancestor bases fail full.
    if not SHA.fullmatch(base) or not SHA.fullmatch(head):
        return "full"
    if base == "0" * 40 or base == head:
        return "full"
    try:
        subprocess.run(
            ["git", "merge-base", "--is-ancestor", base, head],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        raw = subprocess.check_output(
            ["git", "diff", "--name-only", "--no-renames", "-z", base, head, "--"]
        )
        paths = [os.fsdecode(p) for p in raw.split(b"\0") if p]
    except (OSError, subprocess.CalledProcessError):
        return "full"
    return classify(paths)


def markdown_errors(root, path):
    """Check fenced code and simple inline relative links; no HTTP requests."""
    errors = []
    fence = None
    doc = root / path
    if doc.is_symlink() or not doc.is_file():
        return [f"{path}: expected a regular Markdown file"]
    for number, line in enumerate(doc.read_text(encoding="utf-8").splitlines(), 1):
        marker = FENCE.match(line)
        if fence:
            if (marker and marker[1][0] == fence[0]
                    and len(marker[1]) >= len(fence) and not marker[2].strip()):
                fence = None
            continue
        if marker:
            fence = marker[1]
            continue
        for link in LINK.finditer(INLINE_CODE.sub("", line)):
            target = link[1] or link[2]
            try:
                parsed = urlsplit(target)
            except ValueError:
                errors.append(f"{path}:{number}: invalid link {target!r}")
                continue
            if parsed.scheme or parsed.netloc or not parsed.path or parsed.path.startswith("/"):
                continue
            resolved = (doc.parent / unquote(parsed.path)).resolve()
            if not resolved.is_relative_to(root) or not resolved.exists():
                errors.append(f"{path}:{number}: missing or outside repository: {target!r}")
    if fence:
        errors.append(f"{path}: unclosed fenced code block")
    return errors


def check_docs():
    root = Path.cwd().resolve()
    raw = subprocess.check_output(["git", "ls-files", "-z"])
    paths = [os.fsdecode(p) for p in raw.split(b"\0") if p and is_doc(os.fsdecode(p))]
    if "README.md" not in paths:
        raise SystemExit("README.md is missing")
    errors = [error for path in paths for error in markdown_errors(root, path)]
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"Checked {len(paths)} Markdown files (fences and inline relative links)")


if __name__ == "__main__":
    if len(sys.argv) in (4, 5) and sys.argv[1] == "scope":
        print(changed_scope(sys.argv[2], sys.argv[3], len(sys.argv) == 5 and sys.argv[4] == "--release"))
    elif sys.argv[1:] == ["docs"]:
        check_docs()
    else:
        raise SystemExit("Usage: ci_checks.py scope BASE HEAD | docs")
