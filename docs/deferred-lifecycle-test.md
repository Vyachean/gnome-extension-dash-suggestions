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

Completion emits `DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_RESULT` with separate `nativePendingBeforeEnable`, `explicitNativeQueue`, `hiddenNativeQueue`, `nextOverviewEntry`, and `visibleRecovery` observations, plus final cleanup state. `nativeQueueInvoked` records that the captured native hook was directly called; `nativeRedisplayObserved` records whether the Dash item actors changed after that call/observation window. The marker indicates the investigation completed; scenario fields report evidence and do not require projection survival.

Real GNOME job 154938610468 observed that projection survived pending-before-enable, then was lost after explicit native queue and after the hidden 21-second timeout. The rollback comparison now asserts expected recommendation loss on the next Overview entry and after an observed visible native rebuild, while asserting native favorites remain unchanged in both cases. The #68-enabled behavior is represented by the earlier acceptance assertions, which required visible rebuild recovery and unchanged favorites; these are bounded synthetic lifecycle observations, not reproduction of the intermittent user report. Passing CI therefore supports only the stated rollback tradeoff as a mitigation candidate, not a proven defect fix. See the [0.1.4 follow-up release note](releases/v0.1.4.md).
