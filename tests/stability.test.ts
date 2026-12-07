// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { rankRecommendations } from "../build/recommendations.js";

const now = 100000000;
const ids = ["a", "b", "c", "d", "e"];
const rank = (changes: Partial<import("../build/recommendations.js").RankingInput> = {}) => rankRecommendations({
  eligibleIds: ids, displayed: new Set<string>(), usagePrior: ids,
  enabled: true, count: 2, now, ...changes,
});
void test("near ties prefer visible incumbents, not a newly marginal candidate", () => {
  const history = new Map(ids.map(id => [id, { frequency: 10, lastUsedAt: now }] as const));
  assert.deepEqual(rank({ history, usagePrior: [], previousIds: ["c", "b"] }), ["c", "b"]);
});
void test("material evidence can replace an incumbent", () => {
  assert.deepEqual(rank({ previousIds: ["d", "e"] }), ["a", "b"]);
});
void test("stability cannot preserve excluded, displayed, unavailable or unsupported candidates", () => {
  assert.deepEqual(rank({
    eligibleIds: ["a", "b", "c", "e"], displayed: new Set(["b"]), excluded: new Set(["a"]),
    usagePrior: ["a", "b", "c", "d"], previousIds: ["a", "b", "d", "e"],
  }), ["c"]);
  assert.deepEqual(rank({ count: 0, previousIds: ["a"] }), []);
});
void test("duplicates and zero notification evidence cannot fabricate support", () => {
  assert.deepEqual(rank({ usagePrior: [], previousIds: ["b", "b", "a"] }), []);
  assert.deepEqual(rank({ usagePrior: [], previousIds: ["b"], notifications: new Map([["a", 1]]) }), ["a"]);
});
