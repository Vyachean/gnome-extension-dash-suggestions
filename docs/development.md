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

## Four-repository tool inventory and executor fit

This inventory was made against the current default-branch checkouts of Dash Suggestions, Market Quotes, Transcode SearchApp and UUPD Indicator on 2026-12-20. The sibling checkouts were read-only under `/tmp/propr-pilot-repos`; no sibling files were changed. Their workflows define the authoritative gates. `npm ci` supplies each repository's pinned JS tools; it does not install OS packages or Python tools.

| Repository | Source and static checks | Unit/build/package commands | Native, capture and diagnostics |
| --- | --- | --- | --- |
| Dash Suggestions | `npm run typecheck`, `npm run typecheck:tests`, `npm run lint` (Oxlint) | `npm run build`, `npm run build:shell-tests`, `npm test`, `npm run package`; aggregate `npm run check` | `docker build -t dash-suggestions-shell-test tests/shell` then the `docker run` command in [shell-testing.md](shell-testing.md): Fedora 45, GNOME Shell 51 and `gnome-shell-test-tool`, GJS, GTK4/Adwaita, private system/session D-Bus, Xvfb/software rendering and archive inspection. `bash scripts/diagnostics.sh` captures bounded host/runtime and Shell journal evidence. This harness has no screenshot capture. |
| Market Quotes | `npm run typecheck`, `npm run lint`, `npm run format:check` (Oxlint/Oxfmt) | `npm run build`, `npm test`, `npm run package`; `npm run check` aggregates | `npm run test:gjs` needs GJS and libsoup; `bash test/shell/run.sh` runs GTK4/Adwaita preferences under private D-Bus + Xvfb, then GNOME Shell 51 through `gnome-shell-test-tool`. Its Dockerfile is `test/shell/Dockerfile`, based on Fedora 45. Package/locales need gettext, `glib-compile-schemas`, zip/unzip and Python 3 (`README.md`). Logs use `journalctl /usr/bin/gnome-shell -f`. |
| Transcode SearchApp | `npm run typecheck`, `npm run lint`, `npm run format:check`; `scripts/check.sh` also runs Ruff check/format, strict mypy and README checks | `npm run build`, `npm test`, `npm run benchmark`; `bash scripts/check.sh` is aggregate. `npm run generate` regenerates layouts. `scripts/package.sh` compiles schemas and translations. | GJS unit smoke is included by `scripts/check.sh` when GJS is present (required in CI); `scripts/prefs-smoke.sh` runs GTK4/Adwaita under Xvfb. CI installs `gjs python3-venv jq unzip shellcheck gettext libglib2.0-bin gir1.2-adw-1 xvfb xauth libglib2.0-dev-bin locales fonts-noto-core`; Python pins are `requirements-dev.txt`. |
| UUPD Indicator | `npm run typecheck`, `npm run lint`; `scripts/ci-static.sh` adds ShellCheck, Python/archive/release checks and metadata validation | `npm run build`, `npm run build:tests`, `just package`; `npm ci` precedes these. `just` is the command runner. | `./scripts/run-smoke-test.sh` runs GJS tests in `gnome-shell-test-tool` with a private bus. `just screenshots` invokes `scripts/capture-screenshots.sh`, capturing isolated Shell/GTK UI; Python validators and screenshot comparison require Pillow. `./scripts/collect-host-diagnostics.sh`, `just logs`, `scripts/extension-logs.sh`, and `python3 scripts/profile-shell.py ...` provide logs/host profiling. Screenshot capture requires Shell/GJS, Xvfb, D-Bus and Shell session services. |

Across the four, Node/TypeScript and npm tools are the only substantial repo-local dependency family. Oxlint/Oxfmt versions are lockfile-pinned. Transcode's Ruff/mypy versions are pinned, but not in npm's lockfile. The repositories call Python 3 for packaging, release, archive and screenshot scripts; Pillow is specifically required for UUPD image validation/comparison. No image-editing GUI is part of the automated checks. gettext (`msgfmt`, and where used `xgettext`/`msgcmp`), `glib-compile-schemas`, `glib-compile-resources`, `zip`/`unzip`, ShellCheck, jq, locales/fonts, GJS and introspection libraries are host packages. GTK4/Adwaita tests need the matching GObject introspection libraries (`Gtk-4.0`, `Adw-1`), not just Node type declarations. A private D-Bus session plus Xvfb can run GTK tests, but cannot substitute for GNOME Shell's `gnome-shell-test-tool` and its GNOME/session services. UUPD image checks also require a decoder (Pillow); Xvfb itself only supplies a display server, not GNOME or screenshot tools.

### What this executor can provision

Observed here: Debian 12, UID 1000, Node `v22.23.4`, npm `10.9.9`, Python `3.11`, `dbus-run-session`, Xvfb and `xvfb-run`; absent are `msgfmt`, `glib-compile-schemas`, `glib-compile-resources`, `zip`, `unzip`, GJS, GTK/Adwaita introspection, GNOME Shell, `gnome-shell-test-tool`, Docker/Podman, pip and `venv`/ensurepip. `npm ci` is already prepared. Two consecutive `bash .propr/setup.sh` calls each took 0.03 s and reported the lock marker; this measures warm hook overhead, not a cold installation. `python3 -m venv /tmp/propr-pilot-venv` failed with “ensurepip is not available”; `/usr/bin` is not writable and this UID cannot apt-install packages. No user-space attempt can add the missing compiled GLib/GNOME stack by just changing PATH. Python's standard-library `zipfile` is usable for scripts that explicitly use it, but does not provide the external `zip`/`unzip` commands expected by other checks.

The reproducible lightweight path is repository-local `npm ci` with `PROPR_CACHE_DIR/npm` and ignored `node_modules/` as currently implemented. It is portable, lockfile-based and has low warm cost; a genuinely cold run downloads packages and costs network time. Python tools and system dependencies installed in `.propr/setup.sh` would be re-downloaded/reinstalled for each fresh execution container unless a persistent cache is intentionally used, and would still not provide a trustworthy system-wide GTK/GNOME Shell runtime. A prepared agent image makes apt/dnf package installation a one-time image build and yields low per-task setup time, at the cost of image build/publish/refresh and storage. Keep repository-specific npm/Python dependencies in hooks; put shared OS utilities in an image. Put GNOME 51 + its exact shell test harness in a separate test image as the existing CI Dockerfiles do.

I also inspected the actual [ProPR `v0.9.4` source](https://github.com/integry/propr/tree/v0.9.4), including `packages/core/src/workflow/workflowExecution.ts`, `packages/core/src/workflow/repositoryWorkflow.ts`, and `Dockerfile.agent`. The published agent image is a unified Debian/glibc image built from `node:22.23.4-bookworm-slim` (with a separate Node 22.23.4 agent runtime); it is not a GNOME image. The 0.9.4 workflow source confirms `.propr/setup.sh` is the implicit setup hook, `.propr/workflow.yml` can set `after_create`, `before_run`, `after_run`, `before_remove`, and ordered `validation`, and hooks execute inside the agent container as the unprivileged user. Workflow policy is per repository but cannot grant privileges or change mounts/network. `AGENT_DOCKER_IMAGE` is an instance/agent configuration setting in the 0.9.4 source; no per-repository image selection exists in the workflow schema. The hook file and its lock marker persist only as files/cache associated with executions; a custom agent image is durable only when built/published and selected in the instance's agent configuration. This executor does not expose the live image tag/digest or instance settings, so whether this task ran exactly the published 0.9.4 image and the configured digest remain unverified. Repository validation is reported after the agent and does not replace CI.

**Actionable environment recommendation:** retain the locked npm hook and CI gates. Build a derivative of the exact `AGENT_DOCKER_IMAGE` tag/digest configured for the instance, install `gettext zip unzip libglib2.0-bin python3-venv shellcheck jq`, and configure the instance to select that derivative. For example, after checking the configured image and package availability, the image layer can be:

```dockerfile
ARG BASE_AGENT_IMAGE
FROM ${BASE_AGENT_IMAGE}
USER root
RUN apt-get update && apt-get install -y --no-install-recommends gettext zip unzip libglib2.0-bin python3-venv shellcheck jq \
 && rm -rf /var/lib/apt/lists/*
USER node
```

Pass the pinned configured image when building (`docker build --build-arg BASE_AGENT_IMAGE=propr/agent:<configured-tag-or-digest> -t local/propr-gnome-tools:0.9.4 .`) and set the instance's `AGENT_DOCKER_IMAGE` to the resulting qualified image. `gettext` supplies `msgfmt`/`xgettext`/`msgcmp`; `libglib2.0-bin` supplies schema/resource compilers. Keep Python repo packages in pinned venv setup (Transcode's `python3 -m pip install -r requirements-dev.txt`; UUPD needs Pillow for PNG comparisons) and npm dependencies in each repository hook. Do not add GJS/GTK to the Debian base as a substitute for the required Shell: versions may not match GNOME 51. Keep that runtime in the dedicated Fedora 45 GNOME 51 test image and expose only an explicitly supported container executor for launching it. No host Docker socket should be mounted into the agent. This Dockerfile recipe is concrete but its build, package resolution and runtime were not testable here because this executor has no Docker/Podman and no root package installation. Repository workflow validation can run the lightweight commands but cannot provision apt dependencies.

Upstream versioned executor references: [ProPR 0.9.4 release](https://propr.dev/whats-new/0.9.4/), [agent runtime](https://docs.propr.dev/docs/architecture/agent-runtime), and [repository workflow hooks](https://docs.propr.dev/docs/features/repository-workflow). Those references describe the versioned contract; exact live instance image settings are not available from this repository checkout.
