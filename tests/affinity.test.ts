// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { UsageModel, AFFINITY_LIMIT, HISTORY_HALF_LIFE_MS } from "../build/history.js";
import { rankRecommendations } from "../build/recommendations.js";
const now = 100 * 86400000;
const time = { weekday: 1, hour: 9 };
void test("transition and running evidence distinguish equally used applications", () => {
  const model = new UsageModel();
  for (let i = 0; i < 20; i++) {
    model.record("browser", now, { ...time, previousApp: "mail", runningApps: ["editor"] });
    model.record("game", now, { ...time, previousApp: "chat", runningApps: ["music"] });
  }
  const rank = (context: Partial<import("../build/history.js").UsageContext>) => rankRecommendations({
    eligibleIds: ["browser", "game"], displayed: new Set<string>(), usagePrior: [],
    enabled: true, count: 1, now, history: model.snapshot(now, { ...time, ...context }),
  });
  assert.deepEqual(rank({ previousApp: "chat" }), ["game"]);
  assert.deepEqual(rank({ runningApps: ["music"] }), ["game"]);
  assert.deepEqual(rank({ previousApp: "mail", runningApps: ["editor"] }), ["browser"]);
});
void test("affinities decay, deduplicate and ignore self", () => {
  const model = new UsageModel();
  model.record("a", now, { ...time, previousApp: "a", runningApps: ["a", "b", "b"] });
  const sample = model.snapshot(now + HISTORY_HALF_LIFE_MS, { ...time, previousApp: "a", runningApps: ["b"] }).get("a");
  assert.ok(sample);
  assert.equal(sample.transitionFrequency, 0);
  assert.equal(sample.runningFrequency, 0.5);
});
void test("bounded associations adapt to new contexts and clear with history", () => {
  const model = new UsageModel();
  for (let i = 0; i < 20; i++) model.record("a", now, { ...time, previousApp: "p" + i, runningApps: ["r" + i] });
  const entry = model.exportAggregates(now).get("a");
  assert.ok(entry?.transitions && entry.running);
  assert.equal(entry.transitions.length, AFFINITY_LIMIT);
  assert.equal(entry.running.length, AFFINITY_LIMIT);
  assert.ok(entry.transitions.some(([id]) => id === "p19"));
  assert.ok(entry.running.some(([id]) => id === "r19"));
  model.clear();
  assert.equal(model.snapshot(now, time).size, 0);
});
