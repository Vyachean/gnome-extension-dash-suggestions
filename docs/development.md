# Development

Dash Suggestions targets GNOME Shell 51. See the README for current features, privacy controls and Extstream installation. All handwritten application and test code is TypeScript; the build emits JavaScript for GJS. Tests of the compiled product use Node 24 native type stripping, and the GJS integration fixtures compile to a separate directory.

Use Node 24, gettext, zip/unzip and glib-compile-schemas on Linux. ProPR 0.9.4 runs the repository-local [.propr/setup.sh](../.propr/setup.sh) before the agent entrypoint. It uses `npm ci --ignore-scripts --prefer-offline` and the committed lockfile, with npm's cache under `PROPR_CACHE_DIR/npm` when the hook provides that directory. A lock hash marker in ignored `node_modules/` skips repeat installs; no shell exports are relied on after the hook returns.

```sh
npm ci --ignore-scripts
npm run check
```

For short feedback while iterating, run only the relevant command: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, or `npm run build:shell-tests`. These are the same package scripts used by the full check. For OS, runtime, bus and recent Shell journal evidence, run `bash scripts/diagnostics.sh`; the optional first argument selects the output path. The script uses a private file mode and does not dump environment variables or query Docker.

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

## ProPR executor pilot evidence

In the ProPR 0.9.4 executor used for this issue, the runtime was Linux x86_64 (WSL2 kernel), effective UID/GID `1000:1000`, Node `v22.23.4`, and npm `10.9.9`. With `node_modules/` absent, the hook installed 51 locked packages in 3.193 seconds on its first run; the second run took 0.028 seconds and skipped installation. The npm cache state is not a controlled cold-cache baseline, so these are setup timings for this executor only, not a general speedup claim. CI uses Node 24, so repeat final validation there.

The executor had `dbus-run-session`, Xvfb and `xvfb-run`, but no `gnome-shell`, `gjs`, Docker or Podman; no system bus socket or Docker daemon was available. Therefore the isolated GNOME 51 container could not be built or run here, and there is no native screenshot to inspect. The smallest instance-side change to enable the existing native test is a supported Docker/Podman runtime with permission to build and launch an isolated container; installing standalone GJS would still not supply GNOME Shell 51 and its system services. No nested container or host socket workaround is supported. `npm run build`, `npm run typecheck:tests`, `npm run build:shell-tests`, `npm run lint` and `python3 scripts/ci_checks.py docs` passed. `npm test` ran 93 tests: 90 passed and 3 packaging tests could not spawn missing `unzip`. `npm run check` reached the build but stopped in packaging because `glib-compile-schemas` is also missing. CI remains the native integration gate.

Oxfmt was assessed and skipped: introducing a formatter or reformatting unrelated files adds churn without addressing a measured setup or validation delay. Screenshot tooling is likewise left to open PR #77 for issue #76; this work does not duplicate its scope.
