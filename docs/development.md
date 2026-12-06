# Development

Initial scaffold targets GNOME Shell 51 only. It deliberately has no UI effects, learning, notification access or persistent resources. The UUID is provisional until the first release.

Use Node 24 and zip/unzip (Linux):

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

Check Shell logs for errors after both enable and disable. CI only checks TypeScript, lint, compilation and archive contents, not GJS runtime compatibility. The current scaffold is not a release and should not be distributed until the license is decided.
