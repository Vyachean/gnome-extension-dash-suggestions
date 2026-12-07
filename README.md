# Dash Suggestions

Local, adaptive application suggestions for the stock GNOME Dash, inspired by Pixel Launcher.

**Compatibility:** GNOME Shell 51; automated integration tests use GNOME 51.1 in a headless session. Custom docks are not supported. Fractional scaling, alternate themes and long-running hardware performance remain unverified.

## Installation and updates

Use [ExtStream](https://github.com/Vyachean/extstream) as the recommended release manager. Dash Suggestions publishes standard GNOME extension ZIPs in [GitHub Releases](https://github.com/Vyachean/gnome-extension-dash-suggestions/releases), with a stable UUID and asset name.

After a stable Dash Suggestions release is available, register its source with ExtStream:

```sh
extstream add https://github.com/Vyachean/gnome-extension-dash-suggestions 51
extstream check
```

ExtStream v0.1.0 preview can validate and register sources and check releases, but cannot install or update extensions. Its development build has offline installation and update commands; follow its current documentation for availability and safety requirements. No project-specific updater is provided. Until ExtStream supports installation in its published version, download the release ZIP and install using GNOME's own tool:

```sh
gnome-extensions install dash-suggestions@vyachean.github.io.shell-extension.zip
```

Log out and back in if GNOME does not yet recognize the extension, then enable or configure it with GNOME's Extensions app. For removal use GNOME's Extensions app; disable learning and clear history first if desired. See [persistence](docs/persistence.md) for retained data and reset limitations.

## Features

- Recommendations appear after pinned applications in the existing Dash, using native icons, launch and context menus. Favorites are changed only by explicit native pin/unpin actions.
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
