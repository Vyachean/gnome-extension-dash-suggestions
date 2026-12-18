# Deferred Dash lifecycle investigation

`tests/shell/deferred-lifecycle.ts` is an isolated GNOME Shell 51 investigation for issue #55. It does not share or modify the regular Shell fixture, runner or CI workflow. The fixture expects the disposable test desktop entries (`dash-test-pinned`, `dash-test-alpha`, `dash-test-beta`, and `dash-test-gamma`) and an installed Dash Suggestions archive.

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

The initial native queue is invoked while the extension is disabled; the real `favorite-apps` value then changes before the deferred callback can run. After enable, the test checks native favorites alongside the separate extension recommendation projection and its markers. While Overview is mapped, it reorders real favorites and invokes the constructor-bound native queue directly. That pass must show only the new native order, clear stale recommendation markers and leave the extension queue call count unchanged. Explicitly invoking the extension queue hook then restores the projection, distinguishing extension-owned duplication from the native redisplay. The test checks native-only order and marker cleanup after disable, then repeats enable/hide/native-queue to exercise the GNOME deferred timeout for an unmapped Dash (21 seconds).

Success emits `DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_OK` with final IDs, unchanged fixture favorites and an empty marker list. This environment has no GNOME Shell session, so runtime output is not available here; compilation alone does not establish Shell behavior. The regular workflow and shared fixtures intentionally remain untouched for manager integration after #52.
