# Native GNOME 51 integration test

CI first runs the fast TypeScript/Oxlint/unit/package checks and then runs a separate headless integration job using Fedora 45, GNOME Shell 51 and the upstream `gnome-shell-test-tool`. The container starts its own system D-Bus, then drops to an unprivileged user for GNOME Shell and the session bus. It has no host display, buses, home or runtime network access. The job checks the actual Shell major version and requires both a zero exit code and the smoke-test success marker.

The script installs the CI-produced archive through the upstream test tool, uses real Shell.App fixtures, inspects real Dash actors, toggles the extension twice, checks favorites remain unchanged, verifies getter/queue restoration and privacy opt-out. Usage rankings and parental-policy responses are deterministic test fixtures, not tests of GNOME's own collection or AccountsService. No test code is packaged. The fixture .desktop files are installed only inside the test container.

Run after building the development archive (Docker):

```sh
npm run package
docker build -t dash-suggestions-shell-test tests/shell
docker run --rm --network none -v "$PWD/dist:/input:ro" dash-suggestions-shell-test
```

GNOME sources: [test tool](https://github.com/GNOME/gnome-shell/blob/51.0/src/gnome-shell-test-tool.in), [automation scripting](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/scripting.js). Fedora 45 packages GNOME 51. The job records the actual Shell version. BuildKit caches the expensive Fedora package layer across runs; a change to the test scripts does not invalidate that layer. To explicitly refresh Fedora packages, invalidate the build cache or change the base image reference. The initial smoke test passed on GNOME 51.1 ([CI run 47695997587](https://github.com/Vyachean/gnome-extension-dash-suggestions/actions/runs/47695997587)).

The smoke and geometry scenarios cover native launch, drag/drop, menus, privacy, hidden Overview recommendation commits, retained actors during visible rank changes, recommendation marker membership and layout bounds, and small-screen capacity. These tests are distinct from visual verification: marker contrast, fractional scaling, alternate themes, and real pointer interaction still require verification. Performance checks record idle/burst measurements and enforce no ranking polling; they do not establish a hardware performance guarantee.

The container does not run systemd as PID 1. The entrypoint removes the empty RPM-created `/run/systemd/seats` directory so GNOME Shell selects its own built-in `LoginManagerDummy` (see [loginManager.js](https://github.com/GNOME/gnome-shell/blob/51.0/js/misc/loginManager.js)) instead of attempting to activate logind. This affects only the disposable container; session locking and suspend are outside the smoke test scope.
