// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { UsageModel, HISTORY_APP_LIMIT, HISTORY_TTL_MS } from "../build/history.js";
import { encodeHistory, decodeHistory, MAX_HISTORY_BYTES } from "../build/history-format.js";
const now = 100 * 86400000;
const context = { weekday: 1, hour: 9 };
const encode = value => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes, generation = 4, eligible = () => true, time = now) =>
  decodeHistory(bytes, generation, time, eligible);
const model = () => {
  const m = new UsageModel();
  m.record("a.desktop", now - 86400000, context);
  m.record("a.desktop", now, context);
  m.record("b.desktop", now, { weekday: 2, hour: 20 });
  return m;
};
test("round trip retains aggregate ranking evidence without raw events", () => {
  const m = model();
  const bytes = encodeHistory(m, 4, now);
  const restored = decode(bytes);
  assert.ok(restored);
  const expected = m.snapshot(now, context);
  for (const [id, value] of restored.snapshot(now, context)) {
    assert.equal(value.lastUsedAt, expected.get(id).lastUsedAt);
    assert.ok(Math.abs(value.frequency - expected.get(id).frequency) < 0.000001);
    assert.ok(Math.abs(value.contextFrequency - expected.get(id).contextFrequency) < 0.000001);
  }
  assert.equal(restored.snapshot(now, context).size, 2);
  const document = JSON.parse(new TextDecoder().decode(bytes));
  assert.deepEqual(Object.keys(document.entries[0]).sort(), ["buckets", "id", "lastUsedAt"]);
});
test("reset generation prevents an old document from being restored", () => {
  const bytes = encodeHistory(model(), 4, now);
  assert.equal(decode(bytes, 5), null);
  assert.ok(decode(bytes, 4));
});
test("expiry and eligibility are enforced at restore", () => {
  const bytes = encodeHistory(model(), 4, now);
  assert.deepEqual([...decode(bytes, 4, id => id === "a.desktop").snapshot(now, context).keys()], ["a.desktop"]);
  const later = now + HISTORY_TTL_MS + 1;
  assert.equal(decode(bytes, 4, () => true, later).snapshot(later, context).size, 0);
});
test("rejects corrupt documents, unsupported versions and duplicate IDs", () => {
  const doc = JSON.parse(new TextDecoder().decode(encodeHistory(model(), 4, now)));
  assert.equal(decode(new Uint8Array([255])), null);
  assert.equal(decode(new Uint8Array(MAX_HISTORY_BYTES + 1)), null);
  assert.equal(decode(encode({ ...doc, version: 999 })), null);
  assert.equal(decode(encode({ ...doc, entries: [doc.entries[0], doc.entries[0]] })), null);
  assert.equal(decode(encode({ ...doc, entries: Array(HISTORY_APP_LIMIT + 1).fill(doc.entries[0]) })), null);
  for (const invalid of [
    { ...doc.entries[0], id: "" },
    { ...doc.entries[0], lastUsedAt: now + 1 },
    { ...doc.entries[0], buckets: [1] },
    { ...doc.entries[0], buckets: Array(42).fill(-1) },
    { ...doc.entries[0], buckets: Array(42).fill("1") },
    { ...doc.entries[0], buckets: Array(42).fill(0) },
  ]) assert.equal(decode(encode({ ...doc, entries: [doc.entries[1], invalid] })), null);
});
test("serialization and restoration detach mutable arrays", () => {
  const m = model();
  const entries = m.exportAggregates(now);
  entries.get("a.desktop").buckets.fill(0);
  assert.ok(m.snapshot(now, context).get("a.desktop").frequency > 1);
  const restored = UsageModel.fromAggregates(m.exportAggregates(now));
  restored.clear();
  assert.equal(m.snapshot(now, context).size, 2);
});
test("bounds and invalid metadata are respected at encoding", () => {
  const m = model();
  assert.equal(encodeHistory(m, -1, now), null);
  assert.equal(encodeHistory(m, 4, NaN), null);
  assert.equal(m.record("x".repeat(513), now, context), false);
  assert.ok(encodeHistory(m, 4, now).byteLength <= MAX_HISTORY_BYTES);
});

test("v1 documents still restore base evidence; v2 preserves eligible affinities", () => {
  const m = model();
  m.record("b.desktop", now, { ...context, previousApp: "a.desktop", runningApps: ["a.desktop", "other.desktop"] });
  const bytes = encodeHistory(m, 4, now);
  const ctx = { ...context, previousApp: "a.desktop", runningApps: ["a.desktop"] };
  const restored = decode(bytes, 4, id => id !== "other.desktop");
  assert.equal(restored.snapshot(now, ctx).get("b.desktop").transitionFrequency, 1);
  assert.equal(restored.snapshot(now, ctx).get("b.desktop").runningFrequency, 1);
  const old = JSON.parse(new TextDecoder().decode(bytes));
  old.version = 1;
  for (const entry of old.entries) { delete entry.transitions; delete entry.running; }
  assert.equal(decode(encode(old)).snapshot(now, ctx).get("b.desktop").transitionFrequency, 0);
  const doc = JSON.parse(new TextDecoder().decode(bytes));
  doc.entries.find(entry => entry.id === "b.desktop").transitions = [["a.desktop", 999999]];
  assert.equal(decode(encode(doc)), null);
});
