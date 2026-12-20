# Native GNOME 51 integration tests

CI validates the TypeScript sources, runs type-aware Oxlint and the Node 24 tests, builds the reproducible extension archive and compiles the GJS test fixtures separately. A headless Fedora 45 container runs the upstream `gnome-shell-test-tool` on real GNOME Shell 51. The system bus starts in the container and GNOME runs unprivileged. No host display, buses, home or runtime network are shared.

The tests cover native Dash lifecycle, favorites and getter/queue restoration, privacy and exclusions, hover/menu/drag, native app launch, history persistence, real focus, notification signals, geometry on an 800×600 monitor, preferences including Russian translation and nine performance samples. Usage rankings and parental-policy responses use deterministic fixture inputs. The actual GNOME usage collection, physical input, lock screen, hardware-specific behavior and recommendation quality across real users are outside this automated scope. All success markers and performance sample counts are checked. The test fixtures are never packaged.

The GNOME Shell integration fixtures exercise ranking deferral around focused, hovered, menu, drag and Overview-transition states using Mutter's native core idle monitor and its 3000 ms idle watch. The watch rechecks Mutter's actual global idle age immediately before ranking can commit. The smoke fixture moves a Clutter virtual pointer outside the Dash, verifies that each motion resets Mutter's core idle age below 3000 ms, confirms ranking remains deferred before the renewed deadline, and confirms it commits after inactivity. This verifies the supported synthetic input path in GNOME Shell 51; physical keyboard and pointer timing still requires confirmation in a real GNOME session.

The recommendation-specific regression scenarios additionally verify hidden Overview commits, unchanged native actors during visible ranking changes, replacement in the displaced slot, marker membership, accessibility labels and geometry at minimum icon size. Notification tests exercise addition, acknowledgement, unacknowledgement and removal while hidden, and the first reopening without an unrelated native update. Qualified learning invalidates ranking independently of the 30-second persistence window. A one-shot notification expiry can refresh hidden ranking; visible expiry does not trigger visual changes. The synchronous hidden signal reconciles a queued reopening before the next transition. For normal Overview entry, the native group visibility notification precedes the Overview transition in GNOME 51; this permits sampling current usage/time/evidence before the first frame, even without a prior invalidation. The tests exercise changed usage without a native redisplay or settings event, and a notification near its TTL boundary. Gesture entry sets Overview.visible earlier, so the existing native swipe tracker's begin signal samples while still hidden; the test emits native begin/update/end signals and checks that progress never re-ranks. Physical gestures remain unverified. Two disposable GTK applications exercise real qualified focus, hidden invalidation for both within one persistence window, recommendations after their exit and opt-out cleanup. They are integration fixtures, not packaged code. Real-session contrast, alternate themes and fractional scaling remain unverified.

## Reproduce the CI test

From the repository root after installing development dependencies (Node 24, gettext, zip/unzip, GLib schema tools, Docker):

```sh
npm run check
docker build -t dash-suggestions-shell-test tests/shell
docker run --rm --network none \
  -v "$PWD/dist:/input:ro" \
  -v "$PWD/tests/shell:/test-source:ro" \
  -v "$PWD/build-tests/shell:/test-build:ro" \
  dash-suggestions-shell-test
```

The Docker build context contains only the system Dockerfile. The entrypoint installs the read-only compiled scripts and test desktop entries in the disposable container. It also removes the empty RPM-created `/run/systemd/seats` directory so GNOME chooses its own dummy logind backend; nothing on the host is changed.

## Cache and diagnostics

The Fedora/GNOME system image is independent of test code and extension changes. BuildKit imports the shared `gnome51` cache; only main exports its final image layers (`mode=min`). PRs without a matching accessible cache perform a cold build. The Fedora base tag is intentionally unchanged: a new base digest, Dockerfile change or explicit cache invalidation can refresh dependencies. Reuse does not freeze the Fedora package repository indefinitely; to force an update, invalidate the package-layer cache (locally `docker build --no-cache` or delete the relevant Actions cache before a main run). The actual GNOME version is checked every run.

Stage markers in the logs distinguish container setup, preferences, Shell session startup, history, real test-window operations, lifecycle, performance and geometry. Failure timeouts remain unchanged; no automatic retries conceal hangs.

Baseline before this change: [CI 47851965128](https://github.com/Vyachean/gnome-extension-dash-suggestions/actions/runs/47851965128) validation 30 s, Docker preparation 38 s, Shell tests 58 s, Shell job 112 s. Earlier cold/slow Docker preparation reached 310 s. Compare both warm and cold builds after this change; timings vary with runner and cache availability. No guaranteed speedup is claimed.

Upstream: [test tool](https://github.com/GNOME/gnome-shell/blob/51.0/src/gnome-shell-test-tool.in), [scripting](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/scripting.js), [login manager](https://github.com/GNOME/gnome-shell/blob/51.0/js/misc/loginManager.js).
