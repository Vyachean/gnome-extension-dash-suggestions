# Dash Suggestions

Adaptive, local-first application suggestions for GNOME Shell, inspired by Pixel Launcher.

**Status:** experimental implementation; automated smoke tests pass on GNOME 51.1. Stock GNOME 51 Dash is the sole initial target. Custom docks are considered only upon explicit user requests and are not release blockers. No support claims until runtime validation.

## Product goals

- Suggest the next likely application rather than simply listing frequently used apps.
- Integrate suggestions into the stock GNOME Dash; never replace the dock or mutate favorites.
- Allow the user to choose any non-negative number of suggestions (0 disables display). The effective number is constrained by available dock space and eligible candidates; provide an automatic fit option.
- Learn from actual behavior, time of day, weekday, recent activity, focused and running applications, and available notification metadata.
- Keep the dock visually stable and use native styling, sizing, keyboard navigation, launch actions and context menus where supported.
- Keep all learning local, with negligible shell overhead, no network calls or runtime third-party dependencies.

## User experience

Suggestions occupy a distinct, optional section of the existing dock. No duplicates with favorites or applications already displayed by the dock. Running applications still contribute to context. A suggestion can be launched, pinned through normal dock behavior, hidden or excluded. Do not automatically launch anything. Do not reorder under the pointer, while dragging or while a menu is open; coalesce updates until safe. Respect native overview layout, sizing and monitor behavior. If space is insufficient, reduce visible suggestions rather than compromise the existing dock.

Preferences should expose count/automatic fit, learning and notification signals, excluded applications, and reset history. Avoid exposing internal model weights by default. Respect GNOME usage/privacy preferences; if learning is disabled, stop recording and offer explicit deletion.

## Recommendation engine

A deterministic, explainable, lightweight statistical ranker, not an LLM or background service.

1. Enumerate eligible, launchable desktop applications; exclude hidden/uninstalled apps, user exclusions and items already displayed by the dock.
2. Use GNOME Shell AppUsage ranking as the cold-start prior, when available and permitted.
3. Maintain bounded, decayed aggregate counts of meaningful app activations, hour buckets, weekday and combined time context, previous focused app → next app transitions, and running-app co-occurrence. Ignore rapid focus noise and non-user-initiated/background app starts where distinguishable; do not assume every focus change is a launch.
4. Score candidates using normalized frequency, recency, time/day affinity, transition probability, running-app affinity and a capped notification boost. Smooth sparse histories toward the global prior, decay old behavior, and use stable tie-breaking and hysteresis. Learn from successful selections; do not treat unclicked impressions as explicit negative feedback.
5. Notification signal: use current Shell-visible, attributable, unacknowledged notification metadata where available: source app, age, urgency and optional category. No title/body parsing, no private message contents, no network. Missing metadata falls back to generic notification presence; GNOME acknowledgement is not proof of unread messages inside an app. Validate actual GNOME 51 fields and signals before implementation. Cap boosts and expire them so spam or stale notifications do not dominate. No D-Bus interception by default.
6. Return ordered application IDs plus optional reason codes; dock integration decides presentation and capacity, not model behavior.

Persist only versioned, bounded aggregate statistics locally; no raw event log, window titles, URLs or notification bodies. Use coalesced asynchronous persistence, atomic replacement, recovery on invalid data, pruning and explicit reset. No periodic high-frequency polling. Recompute on relevant changes and coarse time boundaries; suspend needless work when locked/disabled. Ensure all signals, sources and actors are released on disable.

## Architecture

Keep the initial codebase small, with four responsibilities:

- `extension.ts`: composition and extension lifecycle only.
- `recommendations.ts`: pure ranking and learning functions; no GJS dependency, deterministic unit tests.
- `context.ts`: Shell inputs and privacy/settings subscriptions; future `history.ts`: pure local learning aggregates.
- `native-dash.ts`: native refresh scheduling, geometry and lifecycle; `projection.ts` and `capacity.ts`: pure helpers, using existing Shell components. No speculative adapter layer or global monkey-patches; narrowly scoped patches require verified restoration and safety.

Do not introduce a generic plugin framework, ML runtime, external daemon or speculative abstraction. Reuse existing Shell components whenever practical.

## Dock compatibility

Support stock GNOME Dash on GNOME 51 first. Reuse native presentation and interactions. On unsupported or conflicting implementations, fail safely without mutating favorites. Custom docks (including Dash to Dock, Dash to Panel and Ubuntu Dock) are outside initial scope; consider them only on explicit user requests. No compatibility framework or custom-dock validation is required for release.

Verify native Dash enable/disable, overview transitions, scaling, favorites and running-app changes, drag-and-drop, menus and cleanup in a real GNOME session.

## Roadmap

1. **Feasibility:** inspect GNOME 51 source; prototype and validate native Dash integration. Verify notification metadata, context events, capacity and cleanup in a real session. Document tested versions and unsupported cases.
2. **First usable release:** native Dash; configurable count, exclusions, stable suggestions, GNOME usage cold start, frequency/recency and local adaptive time/weekday/transition context; strict privacy and reset.
3. **Context expansion:** running-app co-occurrence, notifications (including category only when available), ranking quality improvements. Prioritize usability over adding features.
4. **Release readiness:** localization, accessibility, performance and lifecycle tests; GitHub Releases and update mechanism. Keep version support explicit.

## Engineering

Proposed defaults: strict TypeScript, Oxlint, minimal build tooling, unit tests for ranking/history/filtering and projection and native integration tests, GitHub Actions for typecheck/lint/tests/build, package validation and release artifacts. Shell integration smoke tests must be exercised in a real GNOME session; CI success alone is not proof of dock compatibility. Keep PRs small and squash-merge after review. No release or support claims before validation.

## Acceptance criteria

- Favorites are unchanged after enable, use, and disable; no duplicate or leftover icons.
- Ranking is deterministic for equal inputs; learns repeated routines, adapts to changing habits, handles sparse/empty history and missing notification data.
- Requested count is not arbitrarily capped; actual display fits capacity and never hides existing dock elements.
- Existing dock interactions continue to work; unknown docks fail without breaking GNOME Shell.
- No personal notification content is read or persisted; no network traffic; history reset and learning opt-out work.
- No persistent timers, signal handlers, actors or patches remain after disable; performance measured against baseline on target Shell.
- Testable compatibility and limits documented, not inferred.

## Upstream references

- [Shell.AppUsage](https://gnome.pages.gitlab.gnome.org/gnome-shell/shell/class.AppUsage.html)
- [Shell.AppSystem](https://gnome.pages.gitlab.gnome.org/gnome-shell/shell/class.AppSystem.html)
- [GNOME Shell 51 usage implementation](https://sources.debian.org/src/gnome-shell/51.0-4/src/shell-app-usage.c/)
- [Dash to Dock](https://github.com/ubuntu/dash-to-dock)
- [Dash to Panel](https://github.com/home-sweet-gnome/dash-to-panel)
- [Desktop notification categories (optional)](https://specifications.freedesktop.org/notification/latest/categories.html)

## License

Dash Suggestions is free software under the [GNU General Public License, version 3 or later](LICENSE) (GPL-3.0-or-later). The original author is [Vyachean](https://github.com/Vyachean). The [NOTICE](NOTICE) contains the original copyright and the author-attribution term under GPLv3 section 7(b).

Redistribution of modified or compiled versions must comply with the GPL, including provision of the corresponding source code and preservation of applicable notices. Private modifications do not have to be published. The release policy remains pending.
