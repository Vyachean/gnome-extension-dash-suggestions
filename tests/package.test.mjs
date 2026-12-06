import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import test from "node:test";

const archive = "dist/dash-suggestions@vyachean.github.io.shell-extension.zip";

test("archive has only the required top-level files and valid metadata", () => {
  const entries = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n").sort();
  assert.deepEqual(entries, ["extension.js", "metadata.json"]);
  const packaged = JSON.parse(execFileSync("unzip", ["-p", archive, "metadata.json"], { encoding: "utf8" }));
  const source = JSON.parse(readFileSync("src/metadata.json", "utf8"));
  assert.deepEqual(packaged, source);
  assert.equal(packaged.uuid, "dash-suggestions@vyachean.github.io");
  assert.deepEqual(packaged["shell-version"], ["51"]);
});

test("archive contains compiled ESM, not TypeScript or dependencies", () => {
  const source = execFileSync("unzip", ["-p", archive, "extension.js"], { encoding: "utf8" });
  assert.equal(source, readFileSync("build/extension.js", "utf8"));
  assert.match(source, /export default class DashSuggestionsExtension/);
  execFileSync(process.execPath, ["--check", "build/extension.js"]);
});
