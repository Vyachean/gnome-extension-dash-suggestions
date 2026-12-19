# Deferred Dash lifecycle investigation

`tests/shell/deferred-lifecycle.ts` is an isolated GNOME Shell 51 investigation for issue #55. It does not share or modify the regular Shell fixture, runner or CI workflow. The fixture expects the disposable test desktop entries (`dash-test-pinned`, `dash-test-alpha`, `dash-test-beta`, and `dash-test-gamma`) and an installed Dash Suggestions archive. The dedicated `Deferred lifecycle` pull request workflow runs it independently.

Build the shell scripts and archive from the repository root, then run the standalone module in the same GNOME 51 test container used by the regular shell suite:

```sh
npm run build:shell-tests
npm run package
docker build -t dash-suggestions-shell-test tests/shell
docker run --rm --network none \
  -v "$PWD/dist:/input:ro" \
  -v "$PWD/tests/shell:/test-source:ro" \
  -v "$PWD/build-tests/shell:/test-build:ro" \
  --entrypoint bash dash-suggestions-shell-test \
  /test-source/deferred-entrypoint.sh
```

The fixture captures the native queue after disabling the extension and keeps Overview mapped for the baseline and initial pending-work observation. It records the resulting IDs and markers as evidence; a lost projection is a reproduction result, not a test failure. It then invokes the captured native queue directly with favorites unchanged and records that outcome separately, avoiding favorite reloads as a confounder and never replacing the extension-owned hook. Read-only Dash item identity snapshots distinguish queue invocation from an observed Dash item rebuild; elapsed timeout alone is not reported as proof that native redisplay ran. It records the hidden queue outcome after 21 seconds, beyond GNOME's 20-second unmapped timeout, then checks the next Overview entry and a further explicit native queue while visible. Favorites remain unchanged through those observations. Disable cleanup remains asserted.

Completion emits `DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_RESULT` with separate `nativePendingBeforeEnable`, `explicitNativeQueue`, `hiddenNativeQueue`, `nextOverviewEntry`, `visibleRecovery`, and `subsequentOverviewEntry` observations, plus final cleanup state. `nativeQueueInvoked` records that the captured native hook was directly called; `nativeRedisplayObserved` records whether the Dash item actors changed after that call/observation window. After a visible native rebuild, the rollback behavior is expected to lose recommendations and markers while leaving favorites unchanged. The next Overview entry must restore ordered recommendation IDs and markers, including the entry after the visible rebuild observation.

Real GNOME job 154938610468 observed that projection survived pending-before-enable, then was lost after explicit native queue and after the hidden 21-second timeout. The rollback fixture now requires recovery on the next Overview entry, documents loss after an observed visible native rebuild, then requires recovery on a subsequent entry; native favorites must remain unchanged throughout. The current deferred lifecycle workflow checks only the pull request revision and cannot compare the same overlapping hide/show fixture on main and rollback. The paired comparison remains unavailable, and these observations do not reproduce the intermittent user report or establish its cause. See the [0.1.4 follow-up release note](releases/v0.1.4.md).
