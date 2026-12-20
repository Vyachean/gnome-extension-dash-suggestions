# Agent workflow

The manager-architect's issue and ProPR process is documented in [docs/task-setter-workflow.md](docs/task-setter-workflow.md).

- Read the task, relevant implementation, existing tests and latest CI failure before editing. For regressions, establish the cause or explicitly identify the missing evidence; inspect the matching upstream GNOME implementation when relevant.
- Prefer the smallest native-compatible fix. GNOME owns Dash layout and overflow; do not introduce custom layout, polling, dependencies or abstractions without demonstrated need. Preserve unrelated behavior and historical release notes.
- Review all affected tests, translations, packaging and documentation together. Run existing relevant checks before pushing; use `npm ci` and `npm run check` where available. Follow existing CI and shell-testing documentation. Do not weaken tests to hide regressions.
- Check required tools early. If missing, install permitted development dependencies where feasible; otherwise report exact blocked commands and use existing CI. Never claim unrun checks passed.
- After two unsuccessful attempts at the same defect, reassess the hypothesis using actual logs and upstream behavior before another fix. Combine related corrections in one change; avoid speculative rewrites and repeated diagnostic-only commits when evidence already suffices.
- Report the cause, fix, verification and remaining limitations concisely. Distinguish measured intermediate actor state from visible rendered behavior. Keep PRs focused; use squash merges and existing release automation.
- The manager may drive a stable release after merged user-visible product changes have green required CI. Delegate the version/release PR to ProPR and follow [docs/releasing.md](docs/releasing.md) exactly. The owner's standing approval covers maintainer approval steps. Never claim checks that were not performed (including real-host acceptance), move or recreate tags, overwrite published assets, or bypass required checks.

## Fast local checks and runtime diagnostics

- Start with `npm run typecheck` for source typing, `npm run lint` for lint, or `npm test` for Node tests. Run `npm run build` when validating compiled extension output; `npm run check` is the full required local suite.
- `npm run build:shell-tests` compiles the GJS fixtures. Use the isolated GNOME 51 container workflow for native integration tests; commands, timeouts, outputs and version-matched upstream references are documented in [docs/shell-testing.md](docs/shell-testing.md).
- Run `bash scripts/diagnostics.sh` when a native session or executor failure needs investigation. It records OS/UID, tool availability, selected versions, a bounded GNOME Shell journal window, and bus/socket availability without dumping the environment or querying Docker. Set the optional first argument to choose a report path.
- ProPR 0.9.4 runs `.propr/setup.sh` before the agent entrypoint. It installs only lockfile-pinned npm dependencies when absent or stale and uses `PROPR_CACHE_DIR/npm` when provided. See [docs/development.md](docs/development.md) for timing and executor limits.
- Keep screenshot capture coordinated with the existing screenshot work in issues #76/#77. This repository's GNOME 51 harness does not currently capture screenshots; do not add a second screenshot harness here.
