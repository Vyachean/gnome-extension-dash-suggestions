# Development

Initial prototype targets GNOME Shell 51 only. The experimental native Dash prototype displays a configurable number of suggestions (default three) using existing GNOME usage statistics. It has no new learning, notification access or persistent storage. See [prototype.md](prototype.md) for manual validation and limitations. The UUID is provisional until the first release.

Use Node 24, zip/unzip and glib-compile-schemas (Linux):

```sh
npm ci --ignore-scripts
npm run check
```

The archive is written to dist/. For a manual smoke test on GNOME 51:

```sh
gnome-extensions install --force dist/dash-suggestions@vyachean.github.io.shell-extension.zip
# Log out and in if Shell has not discovered the extension.
gnome-extensions enable dash-suggestions@vyachean.github.io
gnome-extensions info dash-suggestions@vyachean.github.io
gnome-extensions disable dash-suggestions@vyachean.github.io
gnome-extensions uninstall dash-suggestions@vyachean.github.io
```

Check Shell logs for errors after both enable and disable. CI checks TypeScript, lint, compilation and archive contents, then exercises the installed extension in a real headless GNOME 51 session. See [shell-testing.md](shell-testing.md). The current prototype is not a release and should not be distributed until the license is decided.
