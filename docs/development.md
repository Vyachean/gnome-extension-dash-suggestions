# Development

Dash Suggestions targets GNOME Shell 51. See the README for current features, privacy controls and Extstream installation. All handwritten application and test code is TypeScript; the build emits JavaScript for GJS. Tests of the compiled product use Node 24 native type stripping, and the GJS integration fixtures compile to a separate directory.

Use Node 24, gettext, zip/unzip and glib-compile-schemas on Linux:

```sh
npm ci --ignore-scripts
npm run check
```

The extension archive is in `dist/`, compiled test fixtures in `build-tests/shell/`. The package manifest excludes declarations and all test code. CI verifies repeatable package bytes and package structure, digest and declared GNOME compatibility with the pinned Extstream verifier (not an Extstream installation or update test), then runs the actual GNOME 51 integration tests; see [shell-testing.md](shell-testing.md).

For manual evaluation of the development build on GNOME 51:

```sh
gnome-extensions install --force dist/dash-suggestions@vyachean.github.io.shell-extension.zip
# Log out and in if Shell has not discovered the extension.
gnome-extensions enable dash-suggestions@vyachean.github.io
gnome-extensions info dash-suggestions@vyachean.github.io
gnome-extensions disable dash-suggestions@vyachean.github.io
gnome-extensions uninstall dash-suggestions@vyachean.github.io
```

Manual evaluation is optional during development and complements, not replaces, automated checks. See [releasing.md](releasing.md) for publication.
