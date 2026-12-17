// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { HistorySession } from "../build/history-session.js";
import { HistoryStorage } from "../build/history-storage.js";
const now = 100 * 86400000;
const context = { weekday: 1, hour: 9 };
function deferred() {
  return Promise.withResolvers<void>();
}
function fixture() {
  let bytes: Uint8Array | null = null;
  const file = {
    async read(this: void) { return bytes; },
    async replace(next: Uint8Array) { bytes = next; },
    async remove() { bytes = null; },
  };
  const storage = new HistoryStorage(file);
  const create = () => new HistorySession(storage, () => now, () => true);
  return { file, storage, create };
}
void test("dirty close persists before next session restores; no collection before ready", async () => {
  const { create } = fixture();
  const first = create();
  assert.equal(first.record("app", now, context), false);
  await first.open(1);
  assert.equal(first.record("app", now, context), true);
  const closing = first.close();
  assert.equal(first.ready, false);
  const second = create();
  await second.open(1);
  await closing;
  assert.equal(second.snapshot(now, context).get("app")?.frequency, 1);
});
void test("reset invalidates an in-flight restore", async () => {
  const { create, file } = fixture();
  const first = create();
  await first.open(1);
  first.record("app", now, context);
  await first.close();
  const oldRead = file.read;
  const gate = deferred();
  const started = deferred();
  file.read = async () => {
    const data = await oldRead();
    started.resolve();
    await gate.promise;
    return data;
  };
  const second = create();
  const opening = second.open(1);
  await started.promise;
  const resetting = second.reset(2, true);
  gate.resolve();
  await Promise.all([opening, resetting]);
  assert.equal(second.snapshot(now, context).size, 0);
  assert.equal(second.ready, true);
});
void test("duplicate opt-out resets reject a stale restore but perform both deletions", async () => {
  let bytes: Uint8Array | null = null;
  let removals = 0;
  const file = {
    async read() { return bytes; },
    async replace(next: Uint8Array) { bytes = next; },
    async remove() { removals += 1; bytes = null; },
  };
  const storage = new HistoryStorage(file);
  const session = new HistorySession(storage, () => now, () => true);
  await session.open(8);
  session.record("private-app", now, context);
  await session.flush();

  // A preference observer and Shell policy observer may both reset for one
  // off transition. Each reset queues a physical deletion; safety is logical.
  const opening = session.open(10);
  const firstReset = session.reset(11, false);
  const secondReset = session.reset(12, false);
  await Promise.all([opening, firstReset, secondReset]);
  assert.equal(session.snapshot(now, context).size, 0);
  assert.equal(await storage.restore(), null);
  assert.equal(removals, 2);
});
void test("opt-out removes persisted history and prevents collection", async () => {
  const { create, storage } = fixture();
  const session = create();
  await session.open(1);
  session.record("app", now, context);
  const saving = session.flush();
  const reset = session.reset(2, false);
  await Promise.all([saving, reset]);
  assert.equal(session.record("app", now, context), false);
  assert.equal(await storage.restore(), null);
});
void test("generation mismatch discards previous data across instances", async () => {
  const { create, storage } = fixture();
  const first = create();
  await first.open(1);
  first.record("app", now, context);
  await first.close();
  const second = create();
  await second.open(2);
  assert.equal(second.snapshot(now, context).size, 0);
  assert.equal(await storage.restore(), null);
});

void test("disabled-extension preference opt-out generation rejects old history after opt-in", async () => {
  const { create, storage } = fixture();
  const learned = create();
  await learned.open(41);
  learned.record("private-app", now, context);
  await learned.close();

  // Model the preferences-side GSettings observer while Shell is disabled.
  // The false transition advances generation durably; true does not roll it back.
  let preferenceGeneration = 41;
  const learnPreference = (active: boolean): void => {
    if (!active) preferenceGeneration = (preferenceGeneration + 1) % 4294967296;
  };
  learnPreference(false);
  learnPreference(true);
  assert.equal(preferenceGeneration, 42);
  const optedIn = create();
  await optedIn.open(preferenceGeneration);
  assert.equal(optedIn.snapshot(now, context).size, 0);
  assert.equal(await storage.restore(), null);
});

void test("previous activation is session-local and expires after 30 minutes", async () => {
  const { create } = fixture();
  const session = create();
  await session.open(1);
  session.record("a", now - 1000, context);
  session.record("b", now, context);
  session.record("a", now, context);
  assert.equal(session.snapshot(now, context).get("b")?.transitionFrequency, 1);
  assert.equal(session.snapshot(now + 31 * 60000, context).get("b")?.transitionFrequency, 0);
  session.forgetPrevious();
  assert.equal(session.snapshot(now, context).get("b")?.transitionFrequency, 0);
});

void test("interrupted context never creates a transition across the boundary", async () => {
  const { create } = fixture();
  const session = create();
  await session.open(1);
  session.record("before", now - 1000, context);
  session.forgetPrevious();
  session.record("after", now, context);
  session.record("before", now + 1000, context);
  assert.equal(session.snapshot(now + 1000, context).get("after")?.transitionFrequency, 0);
});
