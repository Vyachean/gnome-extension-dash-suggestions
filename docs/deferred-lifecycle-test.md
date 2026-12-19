# Deferred Dash lifecycle investigation

`tests/shell/deferred-lifecycle.ts` is an isolated GNOME Shell 51 investigation for issue #55. It does not share or modify the regular Shell fixture, runner or CI workflow. The fixture expects the disposable test desktop entries (`dash-test-pinned`, `dash-test-alpha`, `dash-test-beta`, and `dash-test-gamma`) and an installed Dash Suggestions archive. The dedicated `Deferred lifecycle` pull request workflow runs the same compiled fixture against separately packaged base and pull request revisions in the same GNOME 51 image.

Build the shell scripts and archive from the repository root, then run the standalone module in the same GNOME 51 test container used by the regular shell suite:

```sh
npm run build:shell-tests
npm run package
docker build -t dash-suggestions-shell-test tests/shell
docker run --rm --network none -e DASH_TEST_EXPECT_VISIBLE_RECOVERY=false \
  -v "$PWD/dist:/input:ro" \
  -v "$PWD/tests/shell:/test-source:ro" \
  -v "$PWD/build-tests/shell:/test-build:ro" \
  --entrypoint bash dash-suggestions-shell-test \
  /test-source/deferred-entrypoint.sh
```

The fixture captures the native queue after disabling the extension and keeps Overview mapped for the baseline and initial pending-work observation. It records the resulting IDs and markers as evidence; a lost projection is a reproduction result, not a test failure. It then invokes the captured native queue directly with favorites unchanged and records that outcome separately, avoiding favorite reloads as a confounder and never replacing the extension-owned hook. Read-only Dash item identity snapshots distinguish queue invocation from an observed Dash item rebuild; elapsed timeout alone is not reported as proof that native redisplay ran. It records the hidden queue outcome after 21 seconds, beyond GNOME's 20-second unmapped timeout, then checks the next Overview entry and a further explicit native queue while visible. Favorites remain unchanged through those observations. Disable cleanup remains asserted.

Completion emits `DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_RESULT` with separate `nativePendingBeforeEnable`, `explicitNativeQueue`, `hiddenNativeQueue`, `nextOverviewEntry`, `visibleRecovery`, `subsequentOverviewEntry`, and `overlappingOverviewTransition` observations, plus final cleanup state. `nativeQueueInvoked` records that the captured native hook was directly called; `nativeRedisplayObserved` records whether the Dash item actors changed after that call/observation window. CI runs this same fixture against base with visible recovery expected, then against the pull request with visible recovery not expected. Both runs check ordered IDs and markers after overlapping hide/show. Failures emit `DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_ERROR` with observed transitions and the error.

The rollback fixture requires recovery on the next Overview entry, records loss after an observed visible native rebuild, then requires recovery on a subsequent entry; native favorites must remain unchanged throughout. The paired comparison records both revisions' actual outcomes. If both runs pass, the original defect was not reproduced by this bounded comparison; the results do not establish causality. See the [0.1.4 follow-up release note](releases/v0.1.4.md).
