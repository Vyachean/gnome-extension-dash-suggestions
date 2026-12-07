// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { notificationEvidence, NOTIFICATION_TTL_MS } from "../build/notification-policy.js";
import { rankRecommendations } from "../build/recommendations.js";
const now = 10000000;
const row = (overrides = {}) => ({ appId: "mail", acknowledged: false, timestamp: now, urgency: 1, ...overrides });
test("ignore expired, future, acknowledged and unattributed notifications", () => {
  const evidence = notificationEvidence([
    row({ timestamp: now - NOTIFICATION_TTL_MS }), row({ timestamp: now + 1 }),
    row({ acknowledged: true }), row({ appId: "" }), row({ timestamp: NaN }),
  ], now);
  assert.equal(evidence.scores.size, 0);
  assert.equal(evidence.nextExpiry, null);
});
test("urgency and age affect bounded evidence, missing urgency is generic", () => {
  const evidence = notificationEvidence([
    row({ appId: "critical", urgency: 3 }), row({ appId: "low", urgency: 0 }),
    row({ appId: "old", urgency: 3, timestamp: now - NOTIFICATION_TTL_MS / 2 }),
    row({ urgency: NaN }),
  ], now);
  assert.equal(evidence.scores.get("critical"), 1);
  assert.equal(evidence.scores.get("low"), 0.35);
  assert.equal(evidence.scores.get("old"), 0.5);
  assert.equal(evidence.scores.get("mail"), 0.65);
  assert.equal(evidence.nextExpiry, now + NOTIFICATION_TTL_MS / 2);
});
test("a flood does not amplify one application's evidence", () => {
  assert.equal(notificationEvidence(Array(10000).fill(row()), now).scores.get("mail"), 0.65);
});
test("notification-only candidates work without bypassing eligibility or exclusions", () => {
  const input = { eligibleIds: ["mail", "chat", "hidden"], displayed: new Set(["chat"]),
    excluded: new Set(["hidden"]), usagePrior: [], enabled: true, count: 3, now,
    notifications: new Map([["mail", 1], ["chat", 1], ["hidden", 1], ["uninstalled", 1]]) };
  assert.deepEqual(rankRecommendations(input), ["mail"]);
  assert.deepEqual(rankRecommendations({ ...input, enabled: false }), []);
  assert.deepEqual(rankRecommendations({ ...input, notifications: new Map() }), []);
});
test("notification boost cannot overtake a strong prior just by magnitude", () => {
  const input = { eligibleIds: ["usual", "mail"], displayed: new Set(), usagePrior: ["usual"],
    enabled: true, count: 2, now, notifications: new Map([["mail", 1000]]) };
  assert.deepEqual(rankRecommendations(input), ["usual", "mail"]);
  assert.deepEqual(rankRecommendations({ ...input, notifications: new Map([["mail", Infinity]]) }), ["usual"]);
});
