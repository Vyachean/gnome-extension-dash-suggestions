<p align="center">
  <img src="docs/logo.svg" alt="Dash Suggestions logo" width="128" height="128">
</p>

# Dash Suggestions

Local, adaptive application suggestions for the stock GNOME Dash, inspired by Pixel Launcher.

**Compatibility:** GNOME Shell 51; automated integration tests use GNOME 51.1 in a headless session. Custom docks are not supported. Fractional scaling, alternate themes and long-running hardware performance remain unverified.

## Installation and updates

Use [Extstream](https://github.com/Vyachean/extstream) as the recommended release manager. Dash Suggestions publishes standard GNOME extension ZIPs in [GitHub Releases](https://github.com/Vyachean/gnome-extension-dash-suggestions/releases), with a stable UUID and asset name.

Install or upgrade to the current stable Extstream using its [installation guide](https://github.com/Vyachean/extstream#install). These instructions use the guided installation and native delivery available since 1.1.1; CI verifies packages with [Extstream 1.1.3](https://github.com/Vyachean/extstream/releases/tag/v1.1.3).

In a supported GNOME 51 Wayland session, install directly from this repository as your normal user (no sudo):

```sh
extstream install https://github.com/Vyachean/gnome-extension-dash-suggestions
```

Review the verified release and choose notifications (recommended) or explicitly authorize automatic delivery. Periodic checks are separately optional. For a non-mutating preview with exact release identifiers and digest, append `--dry-run`. After installation, log out and back in normally if needed, then enable or configure the extension through GNOME's Extensions app. Extstream never activates extensions automatically.

For manual updates in the supported graphical session:

```sh
extstream update dash-suggestions@vyachean.github.io
```

A queued update is not yet installed: GNOME applies the package at a later Shell startup, normally after logout/login. Native delivery creates no new Extstream rollback backup. Use `extstream list --details` and `extstream status` to inspect recorded source and scheduler state. See the [Extstream user guide](https://github.com/Vyachean/extstream/blob/main/docs/user-guide.md) for existing installations, update modes, host requirements, legacy offline operations and recovery. No project-specific updater is provided.

GNOME's native installer remains an alternative for the release ZIP. For removal, stop Extstream tracking if applicable (`extstream remove dash-suggestions@vyachean.github.io`; see its user guide for retained backup restrictions), then uninstall through GNOME's Extensions app. Stopping tracking does not uninstall the extension. Disable learning and clear history first if desired; see [persistence](docs/persistence.md) for retained data and reset limitations.

## Features

- Recommendations appear after pinned applications in the existing Dash, using native icons, launch and context menus. Recommendations have a small monochrome ✦ mark and localized identification in their tooltip. Favorites are changed only by explicit native pin/unpin actions.
- Fresh recommendation membership and configured-count growth commit after at least three seconds without global user input, whether Dash is visible or hidden. Mutter's idle watch wakes the controller; the controller checks the actual idle age again immediately before native redisplay. Focus, hover, open menus, drags and Overview transitions defer that commit until a safe event-driven retry. Native favorite, running app and eligibility changes continue to reconcile as they happen.
- Retained recommendations keep their slots when the ranker selects replacements. The displayed count follows the configured count and eligible apps, so count increases and newly available eligible apps can grow the projection. GNOME controls Dash geometry and overflow; same-count replacement can still expose native intermediate layout changes. Third-party dock behavior is not guaranteed.
- A suggested app's native Dash context menu includes **Never recommend**. Exclusions are stored in the existing Excluded apps preference and can be undone there; favorites and running apps remain available, and usage history is kept.
- Requested recommendation count defaults to three; zero hides suggestions. The displayed count follows this setting and the number of eligible apps. GNOME controls Dash geometry and overflow behavior.
- Cold-start ranking uses GNOME's app usage statistics when permitted. Optional local learning considers frequency, recency, time/day, previous app and running apps. Optional notification context uses current app identity, time and urgency.
- Per-app exclusions, local history reset, separate time/application ranking controls and ten translated preferences catalogs plus English.
- No runtime third-party dependencies, network access or external service.

## Privacy and limitations

Learning and notification context are off by default. GNOME usage privacy disables suggestions. Learned aggregate history (up to 512 KiB) is stored in a private file under `$XDG_STATE_HOME/dash-suggestions/history.json` (normally `~/.local/state/dash-suggestions/history.json`). No raw activity log or notification contents. Entries older than 90 days do not influence ranking; dormant files are not proactively erased. Reset while disabled invalidates the generation; physical deletion occurs on next enable. System privacy changes made entirely while the extension is disabled cannot be observed. Exclusions affect suggestions, not history or real favorites.

This is a statistical ranker, not an LLM. Recommendation quality is not validated on representative real-world users. The native integration uses GNOME 51 private methods, so other versions and custom docks are not supported. See [runtime performance](docs/performance.md), [release review](docs/release-review.md) and [localization](docs/localization.md).

## Development

Node.js 24, GNU gettext, GLib schema compiler and ZIP tools are required. Run:

```sh
npm ci --ignore-scripts
npm run check
```

GitHub Actions selects checks by changed paths: documentation checks, package/verifier checks, or the full suite (strict TypeScript, Oxlint, unit tests, reproducible archives, Extstream package verification and real GNOME Shell/GTK integration). Releases always require the full suite. See [development](docs/development.md) and [releasing](docs/releasing.md). Project plans are maintained in GitHub Issues.

## License

Dash Suggestions is free software under the [GNU General Public License, version 3 or later](LICENSE) (GPL-3.0-or-later). The original author is [Vyachean](https://github.com/Vyachean). The [NOTICE](NOTICE) contains the original copyright and author-attribution term under GPLv3 section 7(b).

Redistribution of modified or compiled versions must comply with the GPL, including provision of corresponding source code and preservation of applicable notices. Private modifications do not have to be published.
