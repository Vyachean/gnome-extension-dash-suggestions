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

The fixture captures the native queue after disabling the extension and keeps Overview mapped for the baseline and initial pending-work observation. It records the resulting IDs and markers as evidence; a lost projection is a reproduction result, not a test failure. It then invokes the captured native queue directly with favorites unchanged and records that outcome separately, avoiding favorite reloads as a confounder and never replacing the extension-owned hook. Finally it records the hidden queue outcome after 21 seconds, beyond GNOME's 20-second unmapped timeout. Native favorites are reported alongside each scenario. Disable cleanup remains asserted.

Completion emits `DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_RESULT` with separate `nativePendingBeforeEnable`, `explicitNativeQueue`, and `hiddenNativeQueue` observations, plus final cleanup state. The marker indicates the investigation completed; the scenario fields report whether projection was present and do not require that it survive native redisplay. This environment has no GNOME Shell session, so runtime output is not available here; the dedicated PR workflow now provides an isolated way to run it. The regular workflow and shared fixtures remain unchanged.
