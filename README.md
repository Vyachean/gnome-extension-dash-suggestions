<p align="center">
  <img src="docs/logo.svg" alt="Dash Suggestions logo" width="128" height="128">
</p>

# Dash Suggestions

Local, adaptive application suggestions for the stock GNOME Dash, inspired by Pixel Launcher.

**Compatibility:** GNOME Shell 51; automated integration tests use GNOME 51.1 in a headless session. Custom docks are not supported. Fractional scaling, alternate themes and long-running hardware performance remain unverified.

## Installation and updates

Use [ExtStream](https://github.com/Vyachean/extstream) as the recommended release manager. Dash Suggestions publishes standard GNOME extension ZIPs in [GitHub Releases](https://github.com/Vyachean/gnome-extension-dash-suggestions/releases), with a stable UUID and asset name.

Use [ExtStream 1.0.0](https://github.com/Vyachean/extstream/releases/tag/v1.0.0) or later. The older 0.1.0 preview cannot install or update extensions.

Install ExtStream following its own documentation, then register this source:

```sh
extstream add https://github.com/Vyachean/gnome-extension-dash-suggestions
extstream check
```

Review the selected release, UUID and digest before confirmation. Registration alone does not install anything. To preview installation:

```sh
extstream install dash-suggestions@vyachean.github.io --dry-run
```

Follow ExtStream's host/session requirements: log out of GNOME completely, close extension preferences and log in as the same non-root user in a local text console. Then review and confirm the actual installation:

```sh
extstream install dash-suggestions@vyachean.github.io
```

Log back into GNOME and enable or configure the extension with GNOME's Extensions app. For subsequent updates, use `extstream check` and `extstream update dash-suggestions@vyachean.github.io` under the same offline-session requirements. ExtStream handles recovery and rollback; no project-specific updater is provided. Consult its [CLI contract](https://github.com/Vyachean/extstream/blob/main/docs/cli-contract.md) before applying changes.

GNOME's native installer remains an alternative for the release ZIP. For removal use GNOME's Extensions app; disable learning and clear history first if desired. See [persistence](docs/persistence.md) for retained data and reset limitations.

## Features

- Recommendations appear after pinned applications in the existing Dash, using native icons, launch and context menus. Recommendations have a small monochrome ✦ mark and localized identification in their tooltip; ranking changes are committed while Overview is hidden. Favorites are changed only by explicit native pin/unpin actions.
- Requested recommendation count defaults to three; zero hides suggestions. GNOME controls icon sizes; only the count is limited by space at the native minimum.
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

Strict TypeScript, Oxlint, unit tests, reproducible archive checks, ExtStream package verification and real GNOME Shell/GTK integration run in GitHub Actions. See [development](docs/development.md) and [releasing](docs/releasing.md). Project plans are maintained in GitHub Issues.

## License

Dash Suggestions is free software under the [GNU General Public License, version 3 or later](LICENSE) (GPL-3.0-or-later). The original author is [Vyachean](https://github.com/Vyachean). The [NOTICE](NOTICE) contains the original copyright and author-attribution term under GPLv3 section 7(b).

Redistribution of modified or compiled versions must comply with the GPL, including provision of corresponding source code and preservation of applicable notices. Private modifications do not have to be published.
