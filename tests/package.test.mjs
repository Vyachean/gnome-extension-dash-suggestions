import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import test from "node:test";

const archive = "dist/dash-suggestions@vyachean.github.io.shell-extension.zip";

test("archive has only the required top-level files and valid metadata", () => {
  const entries = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n").sort();
  assert.deepEqual(entries, ["activation.js", "capacity.js", "context.js", "extension.js", "focus-collector.js", "gio-history-file.js", "history-format.js", "history-session.js", "history-storage.js", "history.js", "metadata.json", "native-dash.js", "notification-context.js", "notification-policy.js", "prefs-exclusions.js", "prefs-ui.js", "prefs.js", "projection.js", "recommendations.js", "schemas/gschemas.compiled", "schemas/org.gnome.shell.extensions.dash-suggestions.gschema.xml", "state-history.js"]);
  const packaged = JSON.parse(execFileSync("unzip", ["-p", archive, "metadata.json"], { encoding: "utf8" }));
  const source = JSON.parse(readFileSync("src/metadata.json", "utf8"));
  assert.deepEqual(packaged, source);
  assert.equal(packaged.uuid, "dash-suggestions@vyachean.github.io");
  assert.deepEqual(packaged["shell-version"], ["51"]);
});

test("archive contains compiled ESM, not TypeScript or dependencies", () => {
  for (const file of ["activation.js", "capacity.js", "context.js", "extension.js", "focus-collector.js", "gio-history-file.js", "history-format.js", "history-session.js", "history-storage.js", "history.js", "native-dash.js", "notification-context.js", "notification-policy.js", "prefs-exclusions.js", "prefs-ui.js", "prefs.js", "projection.js", "recommendations.js", "state-history.js"]) {
    const source = execFileSync("unzip", ["-p", archive, file], { encoding: "utf8" });
    assert.equal(source, readFileSync("build/" + file, "utf8"));
    execFileSync(process.execPath, ["--check", "build/" + file]);
  }
});
