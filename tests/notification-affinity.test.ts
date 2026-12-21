// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { NotificationAffinityModel } from "../build/notification-affinity.js";
import { rankRecommendations } from "../build/recommendations.js";
import { readTitleKey } from "../build/notification-title.js";
import { encodeHistory, decodeHistory } from "../build/history-format.js";
import { UsageModel } from "../build/history.js";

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

void test("clear resets associations and backwards timestamps are rejected", () => {
  const model = new NotificationAffinityModel();
  record(model, "target", now - 10000);
  record(model, "target", now - 5000);
  assert.equal(model.arrive({ ...context, time: now - 20000 }), false);
  model.clear();
  assert.equal(model.scores("mail", context.titleKey, now).size, 0);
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
