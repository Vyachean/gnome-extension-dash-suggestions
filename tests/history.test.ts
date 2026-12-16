// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { UsageModel, HISTORY_APP_LIMIT, HISTORY_HALF_LIFE_MS, HISTORY_TTL_MS, HISTORY_ROLLBACK_LIMIT_MS } from "../build/history.js";
import { rankRecommendations } from "../build/recommendations.js";

const day = 86400000;
const morning = { weekday: 1, hour: 9 };
const evening = { weekday: 1, hour: 21 };

void test("aggregates decay without storing individual activations", () => {
  const model = new UsageModel();
  assert.equal(model.record("a", day, morning), true);
  assert.equal(model.record("a", day, morning), true);
  const sample = model.snapshot(day + HISTORY_HALF_LIFE_MS, morning).get("a");
  assert.ok(sample);
  assert.equal(sample.frequency, 1);
  assert.equal(sample.contextFrequency, 1);
  assert.equal(sample.lastUsedAt, day);
  assert.equal(model.snapshot(day + HISTORY_TTL_MS + 1, morning).size, 0);
  model.prune(day + HISTORY_TTL_MS + 1);
  assert.equal(model.snapshot(day, morning).size, 0);
});

void test("different time and weekday routines change ranking", () => {
  const model = new UsageModel();
  const weekend = { weekday: 6, hour: 9 };
  for (let i = 0; i < 20; i++) {
    model.record("work", day, morning);
    model.record("media", day, evening);
    model.record("games", day, weekend);
  }
  const rank = (context: import("../build/history.js").UsageContext) => rankRecommendations({
    eligibleIds: ["games", "work", "media"], displayed: new Set<string>(), usagePrior: [],
    enabled: true, count: 1, now: day, history: model.snapshot(day, context),
  });
  assert.deepEqual(rank(morning), ["work"]);
  assert.deepEqual(rank(evening), ["media"]);
  assert.deepEqual(rank(weekend), ["games"]);
});

void test("adapts after old routine expires", () => {
  const model = new UsageModel();
  for (let i = 0; i < 100; i++) model.record("old", day, morning);
  const later = day + HISTORY_TTL_MS + 1;
  model.record("new", later, morning);
  assert.deepEqual([...model.snapshot(later, morning).keys()], ["new"]);
});

void test("bounded memory evicts least recently activated application", () => {
  const model = new UsageModel();
  for (let i = 0; i < HISTORY_APP_LIMIT; i++) model.record("app-" + i, day + i, morning);
  model.record("app-0", day + HISTORY_APP_LIMIT, morning);
  model.record("new", day + HISTORY_APP_LIMIT + 1, morning);
  const snapshot = model.snapshot(day + HISTORY_APP_LIMIT + 1, morning);
  assert.equal(snapshot.size, HISTORY_APP_LIMIT);
  assert.equal(snapshot.has("app-0"), true);
  assert.equal(snapshot.has("app-1"), false);
});

void test("small rollback rebases the whole timeline and resumes learning", () => {
  const model = new UsageModel();
  model.record("a", day * 100, morning);
  assert.equal(model.record("b", day * 100 - day, morning), true);
  assert.equal(model.snapshot(day * 100 - day, morning).get("a")?.frequency, 1);
  assert.equal(model.snapshot(day * 100 - day, morning).get("b")?.frequency, 1);
  assert.equal(model.record("c", day * 100 - day * 2, morning), true);
  assert.equal(model.record("d", day * 100 - day * 2 - HISTORY_ROLLBACK_LIMIT_MS - 1, morning), false);
});

void test("storage export distinguishes valid empty history from an unsafe timeline", () => {
  const empty = new UsageModel();
  assert.equal(empty.exportForStorage(day) instanceof Map, true);
  const learned = new UsageModel();
  learned.record("a", day * 100, morning);
  assert.equal(learned.exportForStorage(day * 100 - HISTORY_ROLLBACK_LIMIT_MS - 1), null);
});

void test("invalid time and context cannot add observations", () => {
  const model = new UsageModel();
  assert.equal(model.record("", day, morning), false);
  assert.equal(model.record("a", NaN, morning), false);
  assert.equal(model.record("a", day, { weekday: 7, hour: 9 }), false);
  assert.equal(model.record("a", day, { weekday: 1, hour: 24 }), false);
  model.record("a", day, morning);
  assert.equal(model.record("b", day - 1, morning), true);
  assert.equal(model.snapshot(day - 1, morning).size, 2);
  model.clear();
  assert.equal(model.snapshot(day, morning).size, 0);
  assert.equal(model.record("b", day - 1, morning), true);
});

void test("snapshot is detached from the model and includes no raw event list", () => {
  const model = new UsageModel();
  model.record("a", day, morning);
  const snapshot = model.snapshot(day, morning);
  const detached = snapshot.get("a");
  assert.ok(detached);
  Object.assign(detached, { frequency: 1000 });
  assert.ok(snapshot instanceof Map);
  snapshot.clear();
  assert.equal(model.snapshot(day, morning).get("a")?.frequency, 1);
});
