// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { rankRecommendations } from "../build/recommendations.js";
const now = 100000000;
const input: import("../build/recommendations.js").RankingInput = { eligibleIds: ["a","b"], displayed: new Set<string>(), usagePrior: [],
  history: new Map([["a", {frequency: 20, lastUsedAt: now}], ["b", {frequency: 20, lastUsedAt: now, contextFrequency: 20, transitionFrequency: 20, runningFrequency: 20}]]),
  enabled: true, count: 1, now };
void test("time and app context can independently be disabled without changing history", () => {
  assert.deepEqual(rankRecommendations(input), ["b"]);
  assert.deepEqual(rankRecommendations({...input,useTimeContext:false}), ["b"]);
  assert.deepEqual(rankRecommendations({...input,useAppContext:false}), ["b"]);
  assert.deepEqual(rankRecommendations({...input,useTimeContext:false,useAppContext:false}), ["a"]);
});
