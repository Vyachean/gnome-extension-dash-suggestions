// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { NotificationAffinityModel } from "../build/notification-affinity.js";
import { rankRecommendations } from "../build/recommendations.js";
import { readTitleKey } from "../build/notification-title.js";
import { encodeHistory, decodeHistory } from "../build/history-format.js";
import { HISTORY_ROLLBACK_LIMIT_MS, UsageModel } from "../build/history.js";

const now = 100 * 86400000;
const context = { senderAppId: "mail", titleKey: "opaque-title-key" };
const record = (model: NotificationAffinityModel, appId: string, time: number, titleKey = context.titleKey) => {
  model.arrive({ senderAppId: context.senderAppId, titleKey, time });
  return model.activate({ appId, time: time + 1000 });
};
const rank = (signals?: ReadonlyMap<string, number>) => rankRecommendations({
  eligibleIds: ["target", "other"], displayed: new Set<string>(), usagePrior: [],
  history: new Map(["target", "other"].map((id) => [id, { frequency: 1, lastUsedAt: now }] as const)),
  enabled: true, count: 2, now, ...(signals === undefined ? {} : { notifications: signals }),
});

void test("repeated notification associations improve the matching target's rank", () => {
  const model = new NotificationAffinityModel();
  assert.equal(record(model, "target", now - 10000), true);
  assert.equal(record(model, "target", now - 5000), true);
  const signals = model.scores(context.senderAppId, context.titleKey, now);
  assert.ok((signals.get("target") ?? 0) > 0);
  assert.deepEqual(rank(), ["other", "target"]);
  assert.deepEqual(rank(signals), ["target", "other"]);
});

void test("one sender with distinct title keys learns separate targets", () => {
  const model = new NotificationAffinityModel();
  record(model, "mail-client", now - 20000, "key-invoice");
  record(model, "mail-client", now - 18000, "key-invoice");
  record(model, "calendar", now - 15000, "key-meeting");
  record(model, "calendar", now - 13000, "key-meeting");
  assert.ok((model.scores("mail", "key-invoice", now).get("mail-client") ?? 0) > 0);
  assert.equal(model.scores("mail", "key-invoice", now).has("calendar"), false);
  assert.ok((model.scores("mail", "key-meeting", now).get("calendar") ?? 0) > 0);
  assert.equal(model.scores("mail", "key-meeting", now).has("mail-client"), false);
});

void test("coincidence, bursts, ambiguous arrivals, focus-first and stale arrivals do not form durable evidence", () => {
  const coincidental = new NotificationAffinityModel();
  record(coincidental, "target", now - 10000);
  assert.equal(coincidental.scores("mail", context.titleKey, now).size, 0);

  const burst = new NotificationAffinityModel();
  burst.arrive({ ...context, time: now - 10000 });
  burst.arrive({ senderAppId: "chat", titleKey: "other-key", time: now - 9900 });
  burst.activate({ appId: "target", time: now - 9000 });
  assert.equal(burst.scores("mail", context.titleKey, now).size, 0);

  const ambiguous = new NotificationAffinityModel();
  for (let i = 0; i < 2; i++) record(ambiguous, "target", now - 20000 + i * 1000, `key-${i}`);
  ambiguous.arrive({ ...context, time: now - 5000 });
  ambiguous.arrive({ senderAppId: "chat", titleKey: "other-key", time: now - 4900 });
  ambiguous.activate({ appId: "target", time: now - 4000 });
  assert.equal(ambiguous.scores("mail", context.titleKey, now).size, 0);

  const focusFirst = new NotificationAffinityModel();
  focusFirst.activate({ appId: "target", time: now - 5000 });
  focusFirst.arrive({ ...context, time: now - 4000 });
  assert.equal(focusFirst.activate({ appId: "target", time: now - 3000 }), true);
  assert.equal(focusFirst.scores("mail", context.titleKey, now).size, 0);

  const stale = new NotificationAffinityModel();
  stale.arrive({ ...context, time: now - 60000 });
  stale.activate({ appId: "target", time: now - 1000 });
  assert.equal(stale.scores("mail", context.titleKey, now).size, 0);
});

void test("without notifications ranking exactly matches baseline; different titles do not inherit evidence", () => {
  const model = new NotificationAffinityModel();
  record(model, "target", now - 10000);
  record(model, "target", now - 5000);
  assert.deepEqual(rank(model.scores("mail", "another-title-key", now)), rank());
  assert.deepEqual(rank(), ["other", "target"]);
});

void test("clear resets associations; event timestamps and activation boundaries have distinct policies", () => {
  const model = new NotificationAffinityModel();
  record(model, "target", now - 10000);
  record(model, "target", now - 5000);
  // A real score advances trusted time, but it is not an activation boundary.
  const scored = new NotificationAffinityModel();
  scored.scores("mail", context.titleKey, now);
  assert.equal(scored.arrive({ ...context, time: now - 20000 }), true);
  assert.equal(scored.activate({ appId: "target", time: now + 1000 }), false);
  assert.equal(scored.arrive({ ...context, time: now }), false);
  model.clear();
  assert.equal(model.scores("mail", context.titleKey, now).size, 0);
  assert.equal(model.arrive({ ...context, time: now - 20000 }), true);
});

void test("only live samples initiate rollback; obsolete and pending arrivals cannot cross a discontinuity", () => {
  const model = new NotificationAffinityModel();
  const base = now;
  model.arrive({ ...context, time: base });
  const identity = model.timelineIdentity();
  // The delayed event carries its old event time, but that is not a clock sample.
  assert.equal(model.activate({ appId: "target", time: base + 1000 }), true);
  assert.equal(model.arrive({ ...context, time: base + 500 }, identity), false);
  assert.equal(model.activate({ appId: "target", time: base + 2000 }), false);

  model.arrive({ ...context, time: base + 5000 });
  const obsolete = model.timelineIdentity();
  assert.equal(model.scores("mail", context.titleKey, base - 60_000).size, 0);
  assert.equal(model.arrive({ ...context, time: base - 1000 }, obsolete), false);
  assert.equal(model.activate({ appId: "target", time: base - 50_000 }), false);
  assert.equal(model.arrive({ ...context, time: base - 49_000 }), true);
  assert.equal(model.activate({ appId: "target", time: base - 48_000 }), true);
  assert.equal(model.arrive({ ...context, time: base - 47_000 }), true);
  assert.equal(model.activate({ appId: "target", time: base - 46_000 }), true);
  assert.ok((model.scores("mail", context.titleKey, base - 45_000).get("target") ?? 0) > 0);
  const priorEpoch = model.timelineIdentity();
  assert.equal(model.reconcile(base - 120_000), true);
  assert.notEqual(model.timelineIdentity(), priorEpoch);
  assert.equal(model.arrive({ ...context, time: base - 46_000 }, priorEpoch), false);
  const currentEpoch = model.timelineIdentity();
  assert.equal(model.reconcile(base - 180_000), true);
  assert.notEqual(model.timelineIdentity(), currentEpoch);
  assert.equal(model.arrive({ ...context, time: base - 119_000 }, currentEpoch), false);
});

void test("an activation consumes the arrival window even when delayed work has not arrived", () => {
  const model = new NotificationAffinityModel();
  const base = now;
  model.reconcile(base);
  const captured = model.timelineIdentity();
  assert.equal(model.activate({ appId: "target", time: base + 500 }), false);
  assert.equal(model.arrive({ ...context, time: base }, captured), false);
  assert.equal(model.activate({ appId: "target", time: base + 1000 }), false);
  assert.equal(model.scores("mail", context.titleKey, base + 1000).size, 0);
});

void test("receipt reconciles rollback before capturing the first post-jump arrival", () => {
  const model = new NotificationAffinityModel();
  const base = now;
  model.reconcile(base);
  const preJump = model.timelineIdentity();
  assert.equal(model.arrive({ ...context, time: base - 60_000 }, preJump), true);
  // The first post-correction activity is receipt itself; no score/export precedes it.
  assert.equal(model.reconcile(base - 60_000), true);
  const postJump = model.timelineIdentity();
  assert.notEqual(postJump, preJump);
  assert.equal(model.arrive({ ...context, time: base - 60_000 }, postJump), true);
  assert.equal(model.activate({ appId: "target", time: base - 59_000 }), true);
});

void test("a later score does not invalidate a captured arrival still awaiting title work", () => {
  const model = new NotificationAffinityModel();
  model.reconcile(now);
  const captured = model.timelineIdentity();
  assert.equal(model.scores("mail", context.titleKey, now + 1000).size, 0);
  assert.equal(model.arrive({ ...context, time: now }, captured), true);
  assert.equal(model.activate({ appId: "target", time: now + 2000 }), true);
});

void test("a large rollback discards corrected-future rows during reconcile", () => {
  const model = new NotificationAffinityModel();
  const base = now;
  model.restore([
    ["mail", "eligible", "target", 2, base - 2 * HISTORY_ROLLBACK_LIMIT_MS - 1000],
    ["mail", "future", "target", 2, base - HISTORY_ROLLBACK_LIMIT_MS],
  ], base);
  const corrected = base - 2 * HISTORY_ROLLBACK_LIMIT_MS;
  model.reconcile(corrected);
  // Move forward past the discarded row without observing at the corrected time.
  model.reconcile(base - HISTORY_ROLLBACK_LIMIT_MS);
  assert.deepEqual(model.export(base - HISTORY_ROLLBACK_LIMIT_MS), [["mail", "eligible", "target", 2, corrected - 1000]]);
  assert.equal(model.scores("mail", "future", base - HISTORY_ROLLBACK_LIMIT_MS).size, 0);
});

void test("title affinity TTL expires without revival and does not affect ordinary history", () => {
  const model = new NotificationAffinityModel();
  record(model, "target", now - 10_000);
  record(model, "target", now - 5_000);
  const usage = new UsageModel();
  usage.record("ordinary", now, { weekday: 1, hour: 12 });
  assert.equal(model.export(now + 366 * 86400000).length, 0);
  assert.equal(model.scores("mail", context.titleKey, now + 366 * 86400000).size, 0);
  assert.equal(usage.snapshot(now + 86400000, { weekday: 1, hour: 12 }).has("ordinary"), true);
  assert.equal(model.reconcile(now), true);
  assert.equal(model.scores("mail", context.titleKey, now + 366 * 86400000).size, 0);
});

void test("bounded rollback shifts title rows together and preserves score age", () => {
  const model = new NotificationAffinityModel();
  record(model, "target", now - 10_000);
  record(model, "target", now - 5_000);
  const before = model.scores("mail", context.titleKey, now).get("target");
  const correction = 60_000;
  const after = model.scores("mail", context.titleKey, now - correction).get("target");
  assert.equal(after, before);
  const restored = new NotificationAffinityModel();
  restored.restore(model.export(now - correction), now - correction);
  assert.equal(restored.scores("mail", context.titleKey, now - correction).get("target"), after);
});

void test("title getter is never evaluated while title affinity is off", () => {
  let reads = 0;
  assert.equal(readTitleKey(false, () => { reads++; return "sensitive"; }, (title) => title), null);
  assert.equal(reads, 0);
  assert.equal(readTitleKey(true, () => { reads++; return "title"; }, (title) => `key:${title}`), "key:title");
  assert.equal(reads, 1);
});

void test("notification associations persist with history and old history remains compatible", () => {
  const model = new NotificationAffinityModel();
  record(model, "target", now - 10000);
  record(model, "target", now - 5000);
  const usage = new UsageModel();
  usage.record("target", now, { weekday: 1, hour: 12 });
  const encoded = encodeHistory(usage, 9, now, model.export(now));
  assert.ok(encoded);
  const restored = new NotificationAffinityModel();
  assert.ok(decodeHistory(encoded, 9, now, () => true, (raw) => restored.restore(raw, now)) instanceof UsageModel);
  assert.deepEqual(restored.scores("mail", context.titleKey, now), model.scores("mail", context.titleKey, now));

  const old = new TextEncoder().encode(JSON.stringify({ version: 2, generation: 9, entries: [] }));
  const compatible = new NotificationAffinityModel();
  assert.ok(decodeHistory(old, 9, now, () => true, (raw) => compatible.restore(raw, now)) instanceof UsageModel);
  assert.equal(compatible.scores("mail", context.titleKey, now).size, 0);
});

void test("restoring title associations skips denied senders and targets independently", () => {
  const model = new NotificationAffinityModel();
  const rows = [
    ["mail", context.titleKey, "target", 2, now - 1000],
    ["denied-sender", context.titleKey, "other", 2, now - 1000],
    ["mail", context.titleKey, "denied-target", 2, now - 1000],
  ] as const;
  model.restore(rows, now, (id) => !id.startsWith("denied-"));
  assert.deepEqual([...model.scores("mail", context.titleKey, now).keys()], ["target"]);
  assert.equal(model.export(now).length, 1);
});
