# Development

Dash Suggestions targets GNOME Shell 51. See the README for current features, privacy controls and Extstream installation. Application code and GNOME/Node tests are TypeScript; the CI policy and its unit tests use Python. The build emits JavaScript for GJS. Tests of the compiled product use Node 24 native type stripping, and the GJS integration fixtures compile to a separate directory.

Use Node 24, gettext, zip/unzip and glib-compile-schemas on Linux:

```sh
npm ci --ignore-scripts
npm run check
```

The extension archive is in `dist/`, compiled test fixtures in `build-tests/shell/`. The package manifest excludes declarations and all test code. Full CI verifies repeatable package bytes and package structure, digest and declared GNOME compatibility with the pinned Extstream verifier (not an Extstream installation or update test), then runs the actual GNOME 51 integration tests; see [shell-testing.md](shell-testing.md).

## CI scope

The `validate` job always runs CI-policy unit tests and checks tracked Markdown under `README.md` and `docs/` for balanced fenced code blocks and existing inline relative file links. It does not perform a complete Markdown lint, check external URLs, reference-style links or heading anchors. The extension package manifest does not include these documentation files.

| Changed paths (entire PR or push range) | Checks |
| --- | --- |
| Only `README.md` and `docs/**/*.md` | Lightweight documentation checks; no Node dependency install or Shell tests |
| Only `.github/extstream.json`, optionally with the above Markdown | Documentation checks, package build/reproducibility and pinned Extstream archive and package verification; no Shell tests |
| Any other path, including build scripts, tests, workflow or CI-policy code | Full CI, including Shell integration |
| Manual dispatch, missing/ambiguous history, empty diff or non-ancestor base | Full CI |

The classifier compares the checked-out commit with the event base and treats renames as deletions/additions. Unknown paths and unavailable history do not skip the full suite. The `validate` job retains its existing name; `shell-integration` is intentionally skipped only for the two reduced scopes. Release publication explicitly requires successful full validation and Shell integration in the same run. Run a manual CI dispatch without publication to request a full check at any time. No branch protection settings are changed by this policy.

For manual evaluation of the development build on GNOME 51:

```sh
gnome-extensions install --force dist/dash-suggestions@vyachean.github.io.shell-extension.zip
# Log out and in if Shell has not discovered the extension.
gnome-extensions enable dash-suggestions@vyachean.github.io
gnome-extensions info dash-suggestions@vyachean.github.io
gnome-extensions disable dash-suggestions@vyachean.github.io
gnome-extensions uninstall dash-suggestions@vyachean.github.io
```

Manual evaluation is optional during development and complements, not replaces, automated checks. See [releasing.md](releasing.md) for publication.
