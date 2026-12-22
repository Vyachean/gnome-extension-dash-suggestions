// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { notificationEvidence, NOTIFICATION_TTL_MS, sessionAllowsOptionalContext } from "../build/notification-policy.js";
import { rankRecommendations } from "../build/recommendations.js";
const now = 10000000;
void test("optional context requires a known unlocked non-greeter session with windows", () => {
  assert.equal(sessionAllowsOptionalContext({ isLocked: false, isGreeter: false, hasWindows: true }), true);
  for (const mode of [
    { isLocked: true, isGreeter: false, hasWindows: true },
    { isLocked: false, isGreeter: true, hasWindows: true },
    { isLocked: false, isGreeter: false, hasWindows: false },
    { isLocked: false, isGreeter: false }, {},
  ]) assert.equal(sessionAllowsOptionalContext(mode), false);
});
const row = (overrides: Partial<import("../build/notification-policy.js").NotificationObservation> = {}) => ({ appId: "mail", acknowledged: false, timestamp: now, urgency: 1, ...overrides });
void test("ignore expired, future, acknowledged and unattributed notifications", () => {
  const evidence = notificationEvidence([
    row({ timestamp: now - NOTIFICATION_TTL_MS }), row({ timestamp: now + 1 }),
    row({ acknowledged: true }), row({ appId: "" }), row({ timestamp: NaN }),
  ], now);
  assert.equal(evidence.scores.size, 0);
  assert.equal(evidence.nextExpiry, null);
});
void test("urgency and age affect bounded evidence, missing urgency is generic", () => {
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
void test("a flood does not amplify one application's evidence", () => {
  assert.equal(notificationEvidence(Array.from({ length: 10000 }, () => row()), now).scores.get("mail"), 0.65);
});
void test("notification-only candidates work without bypassing eligibility or exclusions", () => {
  const input: import("../build/recommendations.js").RankingInput = { eligibleIds: ["mail", "chat", "hidden"], displayed: new Set(["chat"]),
    excluded: new Set(["hidden"]), usagePrior: [], enabled: true, count: 3, now,
    notifications: new Map([["mail", 1], ["chat", 1], ["hidden", 1], ["uninstalled", 1]]) };
  assert.deepEqual(rankRecommendations(input), ["mail"]);
  assert.deepEqual(rankRecommendations({ ...input, enabled: false }), []);
  assert.deepEqual(rankRecommendations({ ...input, notifications: new Map<string, number>() }), []);
});
void test("notification boost cannot overtake a strong prior just by magnitude", () => {
  const input = { eligibleIds: ["usual", "mail"], displayed: new Set<string>(), usagePrior: ["usual"],
    enabled: true, count: 2, now, notifications: new Map([["mail", 1000]]) };
  assert.deepEqual(rankRecommendations(input), ["usual", "mail"]);
  assert.deepEqual(rankRecommendations({ ...input, notifications: new Map([["mail", Infinity]]) }), ["usual"]);
});
