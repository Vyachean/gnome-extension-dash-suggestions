# Agent workflow

The manager-architect's issue and ProPR process is documented in [docs/task-setter-workflow.md](docs/task-setter-workflow.md).

- Read the task, relevant implementation, existing tests and latest CI failure before editing. For regressions, establish the cause or explicitly identify the missing evidence; inspect the matching upstream GNOME implementation when relevant.
- Prefer the smallest native-compatible fix. GNOME owns Dash layout and overflow; do not introduce custom layout, polling, dependencies or abstractions without demonstrated need. Preserve unrelated behavior and historical release notes.
- Review all affected tests, translations, packaging and documentation together. Run existing relevant checks before pushing; use `npm ci` and `npm run check` where available. Follow existing CI and shell-testing documentation. Do not weaken tests to hide regressions.
- Check required tools early. If missing, install permitted development dependencies where feasible; otherwise report exact blocked commands and use existing CI. Never claim unrun checks passed.
- After two unsuccessful attempts at the same defect, reassess the hypothesis using actual logs and upstream behavior before another fix. Combine related corrections in one change; avoid speculative rewrites and repeated diagnostic-only commits when evidence already suffices.
- Report the cause, fix, verification and remaining limitations concisely. Distinguish measured intermediate actor state from visible rendered behavior. Keep PRs focused; use squash merges and existing release automation.
