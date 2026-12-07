// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { ActivationGate, MIN_DWELL_MS } from "../build/activation.js";

void test("accepts only continuous focus after minimum dwell", () => {
  const gate = new ActivationGate();
  assert.equal(gate.observe("a", 100), true);
  assert.equal(gate.confirm("a", 100 + MIN_DWELL_MS - 1), null);
  assert.equal(gate.confirm("a", 100 + MIN_DWELL_MS), "a");
  assert.equal(gate.confirm("a", 100 + MIN_DWELL_MS), null);
  assert.equal(gate.observe("a", 20000), false);
});

void test("rapid switches never qualify and returning to last accepted app is not a new activation", () => {
  const gate = new ActivationGate();
  gate.observe("a", 0);
  gate.confirm("a", MIN_DWELL_MS);
  gate.observe("b", 8000);
  gate.observe("c", 9000);
  assert.equal(gate.confirm("b", 16000), null);
  assert.equal(gate.observe("a", 16000), false);
  assert.equal(gate.confirm("c", 20000), null);
  gate.observe("b", 22000);
  assert.equal(gate.confirm("b", 22000 + MIN_DWELL_MS), "b");
});

void test("pause cancels pending work; reset also forgets last accepted app", () => {
  const gate = new ActivationGate();
  gate.observe("a", 0);
  gate.pause();
  assert.equal(gate.confirm("a", 20000), null);
  gate.observe("a", 20000);
  assert.equal(gate.confirm("a", 20000 + MIN_DWELL_MS), "a");
  gate.pause();
  assert.equal(gate.observe("a", 40000), false);
  gate.reset();
  assert.equal(gate.observe("a", 40000), true);
});

void test("null, invalid timestamps and changed focus cannot qualify", () => {
  const gate = new ActivationGate();
  assert.equal(gate.observe("a", NaN), false);
  assert.equal(gate.observe(null, 0), false);
  gate.observe("a", 1000);
  assert.equal(gate.confirm("b", 20000), null);
  assert.equal(gate.confirm("a", 0), null);
  assert.equal(gate.confirm("a", Infinity), null);
});
