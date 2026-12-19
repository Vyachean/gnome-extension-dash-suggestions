// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { rankRecommendations } from "../build/recommendations.js";

const day = 86400000;
const now = 100 * day;
const rank = (overrides: Partial<import("../build/recommendations.js").RankingInput> = {}) => rankRecommendations({
  eligibleIds: ["a", "b", "c", "d"],
  displayed: new Set<string>(),
  usagePrior: ["c", "a", "b"],
  enabled: true,
  count: 3,
  now,
  ...overrides,
});

void test("cold start preserves the GNOME usage order and ignores unknown IDs", () => {
  assert.deepEqual(rank({ usagePrior: ["missing", "c", "c", "a", "b"] }), ["c", "a", "b"]);
});

void test("filters duplicates, ineligible, displayed and excluded applications before count", () => {
  assert.deepEqual(rank({
    eligibleIds: ["a", "b", "b", "c", "d", ""],
    usagePrior: ["missing", "c", "a", "b", "d", ""],
    displayed: new Set(["c"]),
    excluded: new Set(["a"]),
    count: 2,
  }), ["b", "d"]);
});

void test("no arbitrary fallback when there is no evidence, or usage is disabled", () => {
  assert.deepEqual(rank({ usagePrior: [] }), []);
  assert.deepEqual(rank({ enabled: false }), []);
});

void test("frequency and recency influence order with sparse history", () => {
  const history = new Map([
    ["a", { frequency: 5, lastUsedAt: now }],
    ["b", { frequency: 5, lastUsedAt: now - 56 * day }],
    ["c", { frequency: 1, lastUsedAt: now - 56 * day }],
  ]);
  assert.deepEqual(rank({ history, usagePrior: [] }), ["a", "b", "c"]);
  assert.deepEqual(rank({ history }), ["a", "b", "c"]);
});

void test("a one-off recent activation does not outrank an established routine", () => {
  const history = new Map([
    ["routine", { frequency: 20, lastUsedAt: now - 7 * day }],
    ["one-off", { frequency: 1, lastUsedAt: now }],
  ]);
  assert.deepEqual(rank({
    eligibleIds: ["one-off", "routine"], usagePrior: [], history, count: 1,
  }), ["routine"]);
});

void test("recent intensive work and changed habits can move ahead of an older routine", () => {
  const recent = now;
  const history = new Map([
    ["routine", { frequency: 20, lastUsedAt: now - 14 * day }],
    ["intensive", { frequency: 18, lastUsedAt: recent }],
  ]);
  assert.deepEqual(rank({ eligibleIds: ["routine", "intensive"], usagePrior: [], history, count: 1 }), ["intensive"]);

  // As the new habit accumulates, it remains preferred after the initial burst.
  history.set("routine", { frequency: 12, lastUsedAt: now - 30 * day });
  history.set("intensive", { frequency: 18, lastUsedAt: now - day });
  assert.deepEqual(rank({ eligibleIds: ["routine", "intensive"], usagePrior: [], history, count: 1 }), ["intensive"]);
});

void test("stable routines keep their order and a returning old routine regains preference", () => {
  const history = new Map([
    ["morning", { frequency: 24, lastUsedAt: now }],
    ["evening", { frequency: 20, lastUsedAt: now - day }],
  ]);
  assert.deepEqual(rank({ eligibleIds: ["morning", "evening"], usagePrior: [], history, count: 2 }), ["morning", "evening"]);

  history.set("morning", { frequency: 20, lastUsedAt: now - 14 * day });
  history.set("evening", { frequency: 18, lastUsedAt: now - 2 * day });
  assert.deepEqual(rank({ eligibleIds: ["morning", "evening"], usagePrior: [], history, count: 1 }), ["evening"]);
  history.set("morning", { frequency: 20, lastUsedAt: now });
  assert.deepEqual(rank({ eligibleIds: ["morning", "evening"], usagePrior: [], history, count: 1 }), ["morning"]);
});

void test("equal evidence has deterministic ID tie-break independent of input order", () => {
  const history = new Map(["a", "b"].map(id => [id, { frequency: 2, lastUsedAt: now }] as const));
  assert.deepEqual(rank({ eligibleIds: ["b", "a"], history, usagePrior: [] }), ["a", "b"]);
});

void test("invalid observations do not outrank valid usage", () => {
  const history = new Map([
    ["a", { frequency: Infinity, lastUsedAt: now }],
    ["b", { frequency: -1, lastUsedAt: now }],
    ["d", { frequency: 2, lastUsedAt: now + day }],
  ]);
  assert.deepEqual(rank({ history }), ["c", "a", "b"]);
});

void test("count accepts zero and large finite values without arbitrary cap", () => {
  for (const count of [0, -1, NaN, Infinity, 0.5]) assert.deepEqual(rank({ count }), []);
  assert.deepEqual(rank({ count: 1.9 }), ["c"]);
  const eligibleIds = Array.from({ length: 100 }, (_, i) => "app-" + i);
  assert.deepEqual(rank({ eligibleIds, usagePrior: eligibleIds, count: 1000 }), eligibleIds);
});

void test("invalid context evidence and sparse evidence do not dominate", () => {
  const history = new Map<string, import("../build/recommendations.js").UsageHistory>([
    ["a", { frequency: 10, lastUsedAt: now, contextFrequency: NaN }],
    ["b", { frequency: 1, lastUsedAt: now, contextFrequency: Infinity }],
  ]);
  assert.deepEqual(rank({ history, usagePrior: [] }), ["a", "b"]);
  history.set("b", { frequency: 1, lastUsedAt: now, contextFrequency: 1 });
  assert.deepEqual(rank({ history, usagePrior: [] }), ["a", "b"]);
});

void test("rank changes do not reorder retained recommendation slots", () => {
  assert.deepEqual(rank({ previousIds: ["a", "b", "c"] }), ["a", "b", "c"]);
});

void test("a stronger challenger fills the displaced incumbent's slot", () => {
  assert.deepEqual(rank({
    previousIds: ["a", "b", "c"],
    usagePrior: ["c", "a", "d", "b"],
  }), ["a", "d", "c"]);
});

void test("small score changes do not displace any incumbent regardless of slot", () => {
  const history = new Map(["a", "b", "c", "d"].map(id => [id, { frequency: 2, lastUsedAt: now }] as const));
  assert.deepEqual(rank({
    history, usagePrior: [], previousIds: ["c", "b", "a"],
    notifications: new Map([["d", 0.1]]),
  }), ["c", "b", "a"]);
});

void test("ineligible incumbents are replaced without moving surviving slots", () => {
  assert.deepEqual(rank({
    previousIds: ["a", "b", "c"],
    displayed: new Set(["b"]), usagePrior: ["c", "a", "b", "d"],
  }), ["a", "d", "c"]);
  assert.deepEqual(rank({
    previousIds: ["a", "b", "c"],
    excluded: new Set(["b"]), usagePrior: ["c", "a", "b"],
  }), ["a", "c"]);
});

void test("configured count changes do not create holes or duplicate slots", () => {
  assert.deepEqual(rank({
    previousIds: ["a", "b", "c"], count: 2,
  }), ["a", "c"]);
  assert.deepEqual(rank({
    previousIds: ["a", "a", "c"], usagePrior: ["c", "a", "b", "d"], count: 4,
  }), ["a", "c", "b", "d"]);
});
