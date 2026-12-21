// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import test from "node:test";

const archive = "dist/dash-suggestions@vyachean.github.io.shell-extension.zip";

void test("archive has only the required top-level files and valid metadata", () => {
  const entries = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n").toSorted();
  const locales = readdirSync("po").filter(file => file.endsWith(".po")).map(file => `locale/${file.slice(0,-3)}/LC_MESSAGES/dash-suggestions.mo`);
  assert.deepEqual(entries, ["LICENSE", "NOTICE", "activation.js", "capacity.js", "context.js", "extension.js", "focus-collector.js", "gio-history-file.js", "history-format.js", "history-session.js", "history-storage.js", "history.js", "marker-sizing.js", "marker.svg", "metadata.json", "native-dash.js", "notification-affinity.js", "notification-context.js", "notification-policy.js", "notification-title.js", "prefs-exclusions.js", "prefs-ui.js", "prefs.js", "projection.js", "recommendations.js", "schemas/gschemas.compiled", "schemas/org.gnome.shell.extensions.dash-suggestions.gschema.xml", "state-history.js", "workspace-context.js", ...locales].toSorted());
  for (const file of locales) {
    assert.deepEqual(execFileSync("unzip", ["-p", archive, file]), readFileSync("build/" + file));
  }
  assert.equal(execFileSync("unzip", ["-p", archive, "marker.svg"], { encoding: "utf8" }), readFileSync("src/marker.svg", "utf8"));
  const packaged: unknown = JSON.parse(execFileSync("unzip", ["-p", archive, "metadata.json"], { encoding: "utf8" }));
  const source: unknown = JSON.parse(readFileSync("src/metadata.json", "utf8"));
  assert.deepEqual(packaged, source);
  assert.ok(packaged && typeof packaged === "object" && "uuid" in packaged && "shell-version" in packaged);
  assert.equal(packaged.uuid, "dash-suggestions@vyachean.github.io");
  assert.deepEqual(packaged["shell-version"], ["51"]);
});

void test("archive contains compiled ESM, not TypeScript or dependencies", () => {
  for (const file of ["activation.js", "capacity.js", "context.js", "extension.js", "focus-collector.js", "gio-history-file.js", "history-format.js", "history-session.js", "history-storage.js", "history.js", "marker-sizing.js", "native-dash.js", "notification-affinity.js", "notification-context.js", "notification-policy.js", "notification-title.js", "prefs-exclusions.js", "prefs-ui.js", "prefs.js", "projection.js", "recommendations.js", "state-history.js", "workspace-context.js"]) {
    const source = execFileSync("unzip", ["-p", archive, file], { encoding: "utf8" });
    assert.equal(source, readFileSync("build/" + file, "utf8"));
    execFileSync(process.execPath, ["--check", "build/" + file]);
  }
});

void test("distribution preserves license and original author notice", () => {
  for (const file of ["LICENSE", "NOTICE"]) {
    assert.equal(execFileSync("unzip", ["-p", archive, file], { encoding: "utf8" }), readFileSync(file, "utf8"));
  }
});
