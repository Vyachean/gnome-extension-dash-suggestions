// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { fitSuggestions } from "../build/capacity.js";
const fit = (changes: Partial<Parameters<typeof fitSuggestions>[0]> = {}) => fitSuggestions({
  requested: 1000, displayed: 3, width: 298, iconWidth: 16, padding: 8, spacing: 6, ...changes,
});
void test("reserves real apps, Show Apps and possible separator", () => {
  assert.equal(fit(), 5);
  assert.equal(fit({ requested: 2 }), 2);
  assert.equal(fit({ displayed: 10 }), 0);
});
void test("adapts to scale, theme and width", () => {
  assert.equal(fit({ iconWidth: 32, padding: 16, spacing: 12 }), 0);
  assert.equal(fit({ width: 148 }), 0);
  assert.equal(fit({ width: 10000, displayed: 0 }), 331);
});
void test("invalid geometry or count fails closed", () => {
  for (const changes of [{width: -1}, {spacing: NaN}, {requested: Infinity}, {iconWidth: 0}, {requested: 0}]) {
    assert.equal(fit(changes), 0);
  }
});
