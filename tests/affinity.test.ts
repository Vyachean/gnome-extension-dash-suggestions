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
  assert.ok(entry.transitions.some(([id]) => id === "p0"));
  assert.ok(!entry.transitions.some(([id]) => id === "p19"));
  assert.ok(entry.running.some(([id]) => id === "r0"));
  assert.ok(!entry.running.some(([id]) => id === "r19"));
  model.clear();
  assert.equal(model.snapshot(now, time).size, 0);
});

void test("more than four simultaneous valid IDs are order-independent and tracked beyond lexical cutoff", () => {
  const first = new UsageModel();
  const second = new UsageModel();
  const initial = ["a-app", "b-app", "c-app", "d-app"];
  for (let i = 0; i < 6; i++) {
    first.record("target", now + i, { ...time, runningApps: initial });
    second.record("target", now + i, { ...time, runningApps: initial.toReversed() });
  }
  for (let i = 0; i < 12; i++) {
    const simultaneous = [`transient-${i}-a`, `transient-${i}-b`, `transient-${i}-c`, `transient-${i}-d`, "z-app"];
    first.record("target", now + 6 + i, { ...time, runningApps: [...simultaneous, "z-app", "target", "", "x".repeat(513)] });
    second.record("target", now + 6 + i, { ...time, runningApps: simultaneous.toReversed() });
  }
  const firstEvidence = first.exportAggregates(now + 18).get("target")?.running;
  const secondEvidence = second.exportAggregates(now + 18).get("target")?.running;
  assert.deepEqual(firstEvidence, secondEvidence);
  assert.equal(firstEvidence?.length, AFFINITY_LIMIT);
  assert.ok(firstEvidence?.some(([id]) => id === "z-app"));
  assert.ok(!firstEvidence?.some(([id]) => id === "target" || id === "" || id.length > 512));
});

void test("repeated challengers eventually displace entrenched associations while transients do not", () => {
  const model = new UsageModel();
  for (let i = 0; i < 8; i++) {
    model.record("target", now + i, { ...time, runningApps: ["steady", "one", "two", "three", "four"] });
  }
  model.record("target", now + 9, { ...time, runningApps: ["transient"] });
  let running = model.exportAggregates(now + 9).get("target")?.running ?? [];
  assert.ok(running.some(([id]) => id === "steady"));
  assert.ok(!running.some(([id]) => id === "transient"));
  for (let i = 0; i < 12; i++) {
    model.record("target", now + 10 + i, { ...time, runningApps: ["challenger"] });
  }
  running = model.exportAggregates(now + 21).get("target")?.running ?? [];
  assert.ok(running.some(([id]) => id === "challenger"));
  assert.ok(!running.some(([id]) => id === "transient"));
  const aggregate = model.exportAggregates(now + 21).get("target");
  assert.ok(aggregate);
  assert.ok(running.every(([, count]) => count <= aggregate.frequency));
});

void test("transition challengers promote and equal evidence uses deterministic ID ties", () => {
  const model = new UsageModel();
  const established = ["steady", "old-a", "old-b", "old-c"];
  for (let i = 0; i < 32; i++) {
    model.record("target", now + i, { ...time, previousApp: established[i % established.length] ?? "steady" });
  }
  model.record("target", now + 32, { ...time, previousApp: "one-off" });
  for (let i = 0; i < 12; i++) model.record("target", now + 33 + i, { ...time, previousApp: "challenger" });
  const transitions = model.exportAggregates(now + 44).get("target")?.transitions ?? [];
  assert.ok(transitions.some(([id]) => id === "challenger"));
  assert.ok(!transitions.some(([id]) => id === "one-off"));
  const aggregate = model.exportAggregates(now + 44).get("target");
  assert.ok(aggregate);
  assert.ok(transitions.every(([, count]) => count <= aggregate.frequency));

  const ties = new UsageModel();
  ties.record("target", now, { ...time, runningApps: ["d", "c", "b", "a", "e"] });
  assert.deepEqual(ties.exportAggregates(now).get("target")?.running?.map(([id]) => id), ["a", "b", "c", "d"]);
});

void test("probation decays, reset clears it, and restore starts with empty probation", () => {
  const halfLife = HISTORY_HALF_LIFE_MS;
  const decaying = new UsageModel();
  for (let i = 0; i < 4; i++) decaying.record("target", now + i, { ...time, runningApps: ["challenger"] });
  decaying.record("target", now + 4 + halfLife, { ...time, runningApps: ["other"] });
  for (let i = 0; i < 3; i++) decaying.record("target", now + 5 + halfLife + i, { ...time, runningApps: ["challenger"] });
  assert.ok(decaying.exportAggregates(now + 7 + halfLife).get("target")?.running?.some(([id]) => id === "challenger"));

  const reset = new UsageModel();
  for (let i = 0; i < 4; i++) reset.record("target", now + i, { ...time, runningApps: ["challenger"] });
  reset.clear();
  reset.record("target", now + 10, { ...time, runningApps: ["challenger"] });
  assert.equal(reset.exportAggregates(now + 10).get("target")?.running?.find(([id]) => id === "challenger")?.[1], 1);

  const restored = UsageModel.fromAggregates(new Map([["target", {
    lastUsedAt: now, frequency: 8, buckets: Array(42).fill(0),
    running: [["old0", 8.5], ["old1", 8.5], ["old2", 8.5], ["old3", 8.5]],
  }]]));
  for (let i = 0; i < 9; i++) restored.record("target", now, { ...time, runningApps: ["challenger"] });
  assert.ok(restored.exportAggregates(now).get("target")?.running?.some(([id]) => id === "challenger"));
});

void test("overflow batches credit tracked candidates before deterministic bounded admission", () => {
  const first = new UsageModel();
  const second = new UsageModel();
  for (let i = 0; i < 8; i++) {
    const ids = ["persistent", ...Array.from({ length: 9 }, (_, j) => `m${String(j).padStart(2, "0")}-${i}`)];
    first.record("target", now + i, { ...time, runningApps: ids });
    second.record("target", now + i, { ...time, runningApps: ids.toReversed() });
  }
  for (let i = 0; i < 8; i++) {
    first.record("target", now + 8 + i, { ...time, runningApps: ["persistent"] });
    second.record("target", now + 8 + i, { ...time, runningApps: ["persistent"] });
  }
  assert.deepEqual(first.exportAggregates(now + 15).get("target")?.running,
    second.exportAggregates(now + 15).get("target")?.running);
  assert.ok(first.exportAggregates(now + 15).get("target")?.running?.some(([id]) => id === "persistent"));
});

void test("renaming a repeated challenger does not change overflow promotion", () => {
  const outcomes = ["a", "z"].map((candidate) => {
    const model = UsageModel.fromAggregates(new Map([["target", {
      lastUsedAt: now, frequency: 10, buckets: Array(42).fill(0),
      running: [["old0", 8.5], ["old1", 8.5], ["old2", 8.5], ["old3", 8.5]],
    }]]));
    for (let i = 0; i < 10; i++) {
      const transient = Array.from({ length: 9 }, (_, j) => `m${String(j).padStart(2, "0")}-${String(i).padStart(2, "0")}`);
      model.record("target", now, { ...time, runningApps: [candidate, ...transient] });
    }
    for (let i = 0; i < 8; i++) model.record("target", now, { ...time, runningApps: [candidate] });
    const running = model.exportAggregates(now).get("target")?.running ?? [];
    return {
      challenger: running.find(([id]) => id === candidate)?.[1],
      retainedScores: running.filter(([id]) => id.startsWith("old")).map(([, count]) => count),
    };
  });
  assert.deepEqual(outcomes[0], outcomes[1]);
  assert.equal(outcomes[0]?.challenger, 18);
});
