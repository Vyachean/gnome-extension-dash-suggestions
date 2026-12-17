// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { UsageModel, HISTORY_APP_LIMIT, HISTORY_TTL_MS } from "../build/history.js";
import { encodeHistory, decodeHistory, HISTORY_TIMELINE_UNAVAILABLE, MAX_HISTORY_BYTES } from "../build/history-format.js";
const now = 100 * 86400000;
const context = { weekday: 1, hour: 9 };
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
function required<T>(value: T | null | undefined): T {
  assert.notEqual(value, HISTORY_TIMELINE_UNAVAILABLE, "history timeline is unavailable");
  assert.ok(value !== null && value !== undefined);
  return value;
}
const decodeRaw = (bytes: Uint8Array | null, generation = 4, eligible: (id: string) => boolean = () => true, time = now) =>
  decodeHistory(required(bytes), generation, time, eligible);
const decode = (bytes: Uint8Array | null, generation = 4, eligible: (id: string) => boolean = () => true, time = now) => {
  const result = decodeRaw(bytes, generation, eligible, time);
  if (result === HISTORY_TIMELINE_UNAVAILABLE) throw new Error("history timeline is unavailable");
  return result;
};
interface FixtureEntry {
  id: string;
  lastUsedAt: number;
  buckets: number[];
  transitions?: unknown;
  running?: unknown;
}
interface FixtureDocument { version: number; generation: number; entries: FixtureEntry[] }
function parseFixture(bytes: Uint8Array | null): FixtureDocument {
  const value: unknown = JSON.parse(new TextDecoder().decode(required(bytes)));
  assert.ok(value && typeof value === "object" && "version" in value && typeof value.version === "number" && "generation" in value && typeof value.generation === "number" && "entries" in value && Array.isArray(value.entries));
  const entries: unknown[] = value.entries;
  const parsed = entries.map((entry): FixtureEntry => {
    assert.ok(entry && typeof entry === "object" && "id" in entry && typeof entry.id === "string" && "lastUsedAt" in entry && typeof entry.lastUsedAt === "number" && "buckets" in entry && Array.isArray(entry.buckets));
    const raw: unknown[] = entry.buckets;
    const buckets = raw.map(bucket => {
      assert.ok(typeof bucket === "number");
      return bucket;
    });
    const result: FixtureEntry = { id: entry.id, lastUsedAt: entry.lastUsedAt, buckets };
    if ("transitions" in entry) result.transitions = entry.transitions;
    if ("running" in entry) result.running = entry.running;
    return result;
  });
  return {version: value.version, generation: value.generation, entries: parsed};
}
const model = () => {
  const m = new UsageModel();
  m.record("a.desktop", now - 86400000, context);
  m.record("a.desktop", now, context);
  m.record("b.desktop", now, { weekday: 2, hour: 20 });
  return m;
};
void test("round trip retains aggregate ranking evidence without raw events", () => {
  const m = model();
  const bytes = encodeHistory(m, 4, now);
  const restored = required(decode(bytes));
  const expected = m.snapshot(now, context);
  for (const [id, value] of restored.snapshot(now, context)) {
    assert.equal(value.lastUsedAt, required(expected.get(id)).lastUsedAt);
    assert.ok(Math.abs(value.frequency - required(expected.get(id)).frequency) < 0.000001);
    assert.ok(Math.abs(required(value.contextFrequency) - required(required(expected.get(id)).contextFrequency)) < 0.000001);
  }
  assert.equal(restored.snapshot(now, context).size, 2);
  const document = parseFixture(bytes);
  assert.deepEqual(Object.keys(required(document.entries[0])).toSorted(), ["buckets", "id", "lastUsedAt"]);
});
void test("reset generation prevents an old document from being restored", () => {
  const bytes = encodeHistory(model(), 4, now);
  assert.equal(decode(bytes, 5), null);
  assert.ok(decode(bytes, 4));
});
void test("expiry and eligibility are enforced at restore", () => {
  const bytes = encodeHistory(model(), 4, now);
  assert.deepEqual([...required(decode(bytes, 4, id => id === "a.desktop")).snapshot(now, context).keys()], ["a.desktop"]);
  const later = now + HISTORY_TTL_MS + 1;
  assert.equal(required(decode(bytes, 4, () => true, later)).snapshot(later, context).size, 0);
});
void test("rejects corrupt documents, unsupported versions and duplicate IDs", () => {
  const doc = parseFixture(encodeHistory(model(), 4, now));
  assert.equal(decode(new Uint8Array([255])), null);
  assert.equal(decode(new Uint8Array(MAX_HISTORY_BYTES + 1)), null);
  assert.equal(decode(encode({ ...doc, version: 999 })), null);
  assert.equal(decode(encode({ ...doc, entries: [required(doc.entries[0]), required(doc.entries[0])] })), null);
  assert.equal(decode(encode({ ...doc, entries: Array.from({length: HISTORY_APP_LIMIT + 1}, () => required(doc.entries[0])) })), null);
  for (const invalid of [
    { ...required(doc.entries[0]), id: "" },
    { ...required(doc.entries[0]), buckets: [1] },
    { ...required(doc.entries[0]), buckets: Array.from({length: 42}, () => -1) },
    { ...required(doc.entries[0]), buckets: Array.from({length: 42}, () => "1") },
    { ...required(doc.entries[0]), buckets: Array.from({length: 42}, () => 0) },
  ]) assert.equal(decode(encode({ ...doc, entries: [required(doc.entries[1]), invalid] })), null);
});
void test("future timestamp within rollback bound restores through a common timeline shift; unsafe outlier is unavailable", () => {
  const doc = parseFixture(encodeHistory(model(), 4, now));
  const a = required(doc.entries.find(entry => entry.id === "a.desktop"));
  a.lastUsedAt = now + 1000;
  const restored = required(decode(encode(doc)));
  assert.equal(restored.snapshot(now, context).size, 2);
  const unsafe = parseFixture(encodeHistory(model(), 4, now));
  required(unsafe.entries.find(entry => entry.id === "a.desktop")).lastUsedAt = now + 8 * 86400000;
  assert.equal(decodeRaw(encode(unsafe)), HISTORY_TIMELINE_UNAVAILABLE);
});
void test("serialization and restoration detach mutable arrays", () => {
  const m = model();
  const entries = m.exportAggregates(now);
  const buckets = required(entries.get("a.desktop")).buckets;
  assert.ok(Array.isArray(buckets));
  buckets.fill(0);
  assert.ok(required(m.snapshot(now, context).get("a.desktop")).frequency > 1);
  const restored = UsageModel.fromAggregates(m.exportAggregates(now));
  restored.clear();
  assert.equal(m.snapshot(now, context).size, 2);
});
void test("bounds and invalid metadata are respected at encoding", () => {
  const m = model();
  assert.equal(encodeHistory(m, -1, now), null);
  assert.equal(encodeHistory(m, 4, NaN), null);
  assert.equal(m.record("x".repeat(513), now, context), false);
  assert.ok(required(encodeHistory(m, 4, now)).byteLength <= MAX_HISTORY_BYTES);
});

void test("v1 documents still restore base evidence; v2 preserves eligible affinities", () => {
  const m = model();
  m.record("b.desktop", now, { ...context, previousApp: "a.desktop", runningApps: ["a.desktop", "other.desktop"] });
  const bytes = encodeHistory(m, 4, now);
  const ctx = { ...context, previousApp: "a.desktop", runningApps: ["a.desktop"] };
  const restored = required(decode(bytes, 4, id => id !== "other.desktop"));
  assert.equal(restored.snapshot(now, ctx).get("b.desktop")?.transitionFrequency, 1);
  assert.equal(restored.snapshot(now, ctx).get("b.desktop")?.runningFrequency, 1);
  const old = parseFixture(bytes);
  old.version = 1;
  for (const entry of old.entries) { delete entry.transitions; delete entry.running; }
  assert.equal(required(decode(encode(old))).snapshot(now, ctx).get("b.desktop")?.transitionFrequency, 0);
  const doc = parseFixture(bytes);
  required(doc.entries.find(entry => entry.id === "b.desktop")).transitions = [["a.desktop", 999999]];
  assert.equal(decode(encode(doc)), null);
});
