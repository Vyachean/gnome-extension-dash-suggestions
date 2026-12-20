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

On 2026-12-20, the executor reported healthy after the instance administrator added gettext, zip, unzip, `libglib2.0-bin`, `python3-venv`, ShellCheck, jq and GJS to the runtime profile. The observed runtime was Debian 12 on Linux x86_64 (WSL2 kernel), effective UID/GID `1000:1000`, Node `v22.23.4`, npm `10.9.9`, Python `3.11.2`, gettext `0.21`, GLib tools `2.74.6`, zip `3.0`, unzip `6.00`, GJS `1.74.2`, ShellCheck `0.9.0` and jq `1.6`. These versions were queried directly in the executor; no environment variables or credentials were dumped. `bash scripts/diagnostics.sh /tmp/pr89-diagnostics.txt` completed in 0.085 s and reported no GNOME Shell or Docker/Podman executable, no Docker socket at `/var/run/docker.sock`, and no system bus socket. No `DISPLAY`, `WAYLAND_DISPLAY` or session bus address was inherited. The home directory resolved to the executor's overlay filesystem.

`bash .propr/setup.sh` completed successfully in 0.031 s and reported that the lockfile-pinned npm dependencies were already prepared. This is a warm hook result, not a cold install measurement. `npm run check` passed in 2.229 s using Node 22 (CI uses Node 24). It ran packaging/build, test TypeScript typechecking, GJS fixture compilation, Oxlint and all 93 Node tests (93 passed). Individual targeted timings from a separate run were: `npm run typecheck` 0.296 s; `npm run typecheck:tests` 0.135 s; `npm run build:shell-tests` 0.329 s; `npm run lint` 0.411 s; and `npm test` 0.788 s. The test runner reported 0.681 s of test duration in that targeted run. Timings are warm runs in this executor and will vary.

The installed Debian GJS is 1.74.2, not the GJS bundled with the Fedora 45 / GNOME Shell 51 test image. `npm run build:shell-tests` proves fixture TypeScript compiles against the pinned GNOME 51 declarations; it does not execute the Shell fixtures. Standalone GJS can be used only for tests whose imports and APIs are compatible with 1.74.2. The native fixtures import GNOME Shell modules and require the matching Shell runtime, so no native integration result is claimed from this executor. The requested `docker build -t dash-suggestions-shell-test tests/shell` was attempted and exited 127 (`docker: command not found`); Podman is also absent. Private D-Bus and Xvfb tools alone do not supply GNOME Shell 51. Native tests, screenshots and visual inspection therefore remain blocked here. Do not pass a host socket, display, bus or home into this executor to work around that boundary. Screenshot work remains coordinated with issue #76 / PR #77; this repository does not add another capture harness.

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

### Native Shell and screenshot limits

The safe runtime boundary remains the same with the lightweight tools installed. The executor cannot build or launch the GNOME 51 test image without a supported container runtime; there is no host Docker/Podman socket to use, and the task explicitly keeps host display, bus and home mounts out of the agent. Xvfb can provide a virtual X server for compatible GTK applications, but it is not a GNOME Shell session. No screenshot was captured or visually inspected here. Keep GNOME 51 integration in the existing isolated CI harness and coordinate screenshot tooling with PR #77.

CI run [50585340896](https://github.com/Vyachean/gnome-extension-dash-suggestions/actions/runs/50585340896) passed `validate`. In `shell-integration`, the real Shell smoke command reached `DASH_SUGGESTIONS_SMOKE_OK` at 05:22:22 UTC; the separate geometry command started at 05:22:22 and hit its existing 60-second timeout (exit 124). At timeout, the log reports Xwayland connection loss, Xwayland termination and GNOME Shell exiting because Xwayland was mandatory. This establishes the observed failure sequence, but not whether the initiating cause was resource pressure, Xwayland, or geometry-test behavior. The failure is not reproducible in this executor because the GNOME 51 runtime and container runner are absent. No geometry code or timeout change is justified by this evidence; keep the current CI gate and timeout while obtaining a reproducible native run.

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
