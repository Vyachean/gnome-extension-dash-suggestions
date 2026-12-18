# Demonstration screenshots

Run `bash scripts/capture-screenshots.sh` from the repository root. The command builds the extension package and GNOME 51 test scripts, then captures the packaged UI in the isolated Fedora 45 test container. Docker, Node.js 24, GNU gettext and the package build tools are required.

The synthetic desktop fixtures use familiar Files, Text Editor, Calculator and Calendar icons. Captures include one Overview and real Dash pair, the native **Never recommend** context menu, and GTK preferences in light and dark color schemes. Stock GNOME Shell 51 provides a dark Shell theme and no distinct supported light Shell theme; changing `org.gnome.desktop.interface color-scheme` alone does not change the Shell Overview, so the artifacts do not label duplicate Shell views as light and dark. The extension ranking and settings are reset for the capture; no host app history, personal data or network calls are used.

The runner captures each scenario twice and verifies PNG integrity, dimensions, nonblank output and visual similarity within a bounded tolerance. It writes five PNG files and run logs to `screenshots/` only after both runs pass. If capture fails, prior images are preserved and diagnostics are copied to `screenshots/diagnostics/`. Review the actual uploaded artifacts visually for legibility, clipping, and the GTK light/dark difference before treating them as approved.

GitHub Actions runs this lane manually or for relevant pull request changes. It builds the package and capture scripts but leaves smoke and geometry checks to normal CI, then uploads images and diagnostics as a nonblocking artifact. Generated screenshots are synthetic demonstrations of the packaged extension, not verification on a personal GNOME desktop.
