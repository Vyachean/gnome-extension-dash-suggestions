import assert from "node:assert/strict";
import test from "node:test";
import { markerPosition, markerSize } from "../build/marker-sizing.js";

void test("marker size follows icon size and clamps to 8–20 logical pixels", () => {
  assert.equal(markerSize(16, 20), 8);
  assert.equal(markerSize(48, 20), 9.6);
  assert.equal(markerSize(256, 30), 20);
  assert.equal(markerSize(0, 20), 8);
});

void test("marker position maps all corners and inset from icon bounds", () => {
  assert.deepEqual(markerPosition("top-left", 40, 50, 8, 1), [1, 1]);
  assert.deepEqual(markerPosition("top-right", 40, 50, 8, 1), [31, 1]);
  assert.deepEqual(markerPosition("bottom-left", 40, 50, 8, 1), [1, 41]);
  assert.deepEqual(markerPosition("bottom-right", 40, 50, 8, 1), [31, 41]);
});
