# Demonstration screenshots

Run `bash scripts/capture-screenshots.sh` from the repository root. The command builds the extension package and GNOME 51 test scripts, then captures the packaged UI in the isolated Fedora 45 test container. Docker, Node.js 24, GNU gettext and the package build tools are required.

The synthetic desktop fixtures use familiar Files, Text Editor, Calculator and Calendar icons. Captures include Overview and the real Dash in light and dark appearance, the native **Never recommend** context menu, and the GTK preferences window. The extension ranking and settings are reset for the capture; no host app history, personal data or network calls are used.

The runner captures each scenario twice and verifies PNG integrity, dimensions, nonblank output and byte-for-byte repeatability. It writes the six PNG files and run logs to `screenshots/` only after both runs pass. If capture fails, prior images are preserved and diagnostics are copied to `screenshots/diagnostics/`.

GitHub Actions runs this lane manually or for relevant pull request changes. It uploads images and diagnostics as a nonblocking artifact. Generated screenshots are synthetic demonstrations of the packaged extension, not verification on a personal GNOME desktop. Review the downloaded images for legibility and clipping before adding them to the README or replacing approved images.
