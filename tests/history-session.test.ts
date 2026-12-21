// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { HistorySession } from "../build/history-session.js";
import { HistoryStorage } from "../build/history-storage.js";
import { decodeHistory, encodeHistory } from "../build/history-format.js";
import { UsageModel } from "../build/history.js";
const now = 100 * 86400000;
const context = { weekday: 1, hour: 9 };
function deferred() {
  return Promise.withResolvers<void>();
}
function fixture() {
  let bytes: Uint8Array | null = null;
  let currentTime = now;
  const file = {
    async read(this: void) { return bytes; },
    async replace(next: Uint8Array) { bytes = next; },
    async remove() { bytes = null; },
  };
  const storage = new HistoryStorage(file);
  const create = (affinity?: { export: () => readonly (readonly [string, string, string, number, number])[]; restore: () => void; clear: () => void }, allowed = true) =>
    new HistorySession(storage, () => currentTime, () => true, affinity === undefined ? undefined : {
      export: () => affinity.export(), restore: () => affinity.restore(), clear: () => affinity.clear(),
    }, () => allowed);
  return { file, storage, create, setTime: (value: number) => { currentTime = value; } };
}
void test("dirty flush after clearing notification affinity removes the persisted field", async () => {
  const { create, storage } = fixture();
  let associations: readonly (readonly [string, string, string, number, number])[] = [["sender", "digest", "target", 1, now]];
  const affinity = { export: () => associations, restore: () => {}, clear: () => { associations = []; } };
  const session = create(affinity);
  await session.open(1);
  session.markDirty();
  await session.flush();
  affinity.clear();
  session.markDirty();
  await session.flush();
  const bytes = await storage.restore();
  assert.ok(bytes);
  assert.equal(new TextDecoder().decode(bytes).includes("notificationAffinity"), false);
});

void test("opt-out skips restoring persisted notification affinity", async () => {
  const bytes = encodeHistory(new UsageModel(), 1, now, [["sender", "digest", "target", 1, now]]);
  assert.ok(bytes);
  const file = { async read() { return bytes; }, async replace() {}, async remove() {} };
  const optedOutStorage = new HistoryStorage(file);
  let restores = 0;
  const session = new HistorySession(optedOutStorage, () => now, () => true,
    { export: () => [], restore: () => { restores += 1; }, clear: () => {} }, () => false);
  await session.open(1);
  assert.equal(restores, 0);
});
void test("ordinary-only history stays untouched while title restore is disallowed", async () => {
  const model = new UsageModel();
  model.record("ordinary", now, context);
  const seeded = encodeHistory(model, 1, now);
  assert.ok(seeded);
  let bytes: Uint8Array | null = seeded;
  let saves = 0;
  const storage = new HistoryStorage({
    async read() { return bytes; },
    async replace(next) { saves += 1; bytes = next; },
    async remove() { bytes = null; },
  });
  const session = new HistorySession(storage, () => now, () => true, {
    export: () => [], restore: () => {}, clear: () => {},
  }, () => false);
  await session.open(1);
  assert.equal(saves, 0);
  assert.equal(bytes, seeded);
  assert.equal(session.snapshot(now, context).get("ordinary")?.frequency, 1);
});
void test("restore started during title revoke drops old rows and persists sanitized activity", async () => {
  const model = new UsageModel();
  model.record("ordinary", now, context);
  const seeded = encodeHistory(model, 1, now, [["sender", "digest", "target", 1, now]]);
  assert.ok(seeded);
  let bytes: Uint8Array | null = seeded;
  let finishRead!: () => void;
  let startedRead!: () => void;
  const readGate = new Promise<void>((resolve) => { finishRead = resolve; });
  const started = new Promise<void>((resolve) => { startedRead = resolve; });
  const storage = new HistoryStorage({
    async read() { startedRead(); await readGate; return bytes; },
    async replace(next) { bytes = next; },
    async remove() { bytes = null; },
  });
  let allowed = false;
  let restores = 0;
  const session = new HistorySession(storage, () => now, () => true, {
    export: () => [],
    restore: () => { restores += 1; },
    clear: () => {},
  }, () => allowed);
  const opening = session.open(1);
  await started;
  allowed = true; // purge acknowledgement arrives before the history read
  finishRead();
  await opening;

  assert.equal(restores, 0);
  assert.equal(session.snapshot(now, context).get("ordinary")?.frequency, 1);
  assert.ok(bytes);
  const persisted = decodeHistory(bytes, 1, now, () => true);
  assert.ok(persisted instanceof UsageModel);
  assert.equal(persisted.snapshot(now, context).get("ordinary")?.frequency, 1);
  assert.equal(new TextDecoder().decode(bytes).includes("notificationAffinity"), false);
});
void test("authorized restore drops title rows when its authorization lifetime changes", async () => {
  const model = new UsageModel();
  model.record("ordinary", now, context);
  const seeded = encodeHistory(model, 1, now, [["sender", "digest", "target", 1, now]]);
  assert.ok(seeded);
  let bytes: Uint8Array | null = seeded;
  let finishRead!: () => void;
  let startedRead!: () => void;
  const readGate = new Promise<void>((resolve) => { finishRead = resolve; });
  const started = new Promise<void>((resolve) => { startedRead = resolve; });
  const storage = new HistoryStorage({
    async read() { startedRead(); await readGate; return bytes; },
    async replace(next) { bytes = next; },
    async remove() { bytes = null; },
  });
  let lifetime: number | null = 1;
  let restores = 0;
  const session = new HistorySession(storage, () => now, () => true, {
    export: () => [], restore: () => { restores += 1; }, clear: () => {},
  }, () => lifetime);
  const opening = session.open(1);
  await started;
  lifetime = null;
  lifetime = 2; // off/on has restored the Boolean but not the authorization lifetime
  finishRead();
  await opening;

  assert.equal(restores, 0);
  assert.equal(session.snapshot(now, context).get("ordinary")?.frequency, 1);
  assert.ok(bytes);
  assert.equal(new TextDecoder().decode(bytes).includes("notificationAffinity"), false);
});
void test("failed title sanitization rejects open and a retry preserves ordinary history", async () => {
  const model = new UsageModel();
  model.record("ordinary", now, context);
  const seeded = encodeHistory(model, 1, now, [["sender", "digest", "target", 1, now]]);
  assert.ok(seeded);
  let bytes: Uint8Array | null = seeded;
  let failReplace = true;
  const storage = new HistoryStorage({
    async read() { return bytes; },
    async replace(next) { if (failReplace) throw new Error("sanitized write failed"); bytes = next; },
    async remove() { bytes = null; },
  });
  const session = new HistorySession(storage, () => now, () => true, {
    export: () => [], restore: () => {}, clear: () => {},
  }, () => null);
  await assert.rejects(session.open(1), /sanitized write failed/);
  assert.ok(bytes && new TextDecoder().decode(bytes).includes("notificationAffinity"));
  failReplace = false;
  await session.open(1);
  assert.equal(session.snapshot(now, context).get("ordinary")?.frequency, 1);
  assert.ok(bytes);
  const persisted = decodeHistory(bytes, 1, now, () => true);
  assert.ok(persisted instanceof UsageModel);
  assert.equal(persisted.snapshot(now, context).get("ordinary")?.frequency, 1);
  assert.equal(new TextDecoder().decode(bytes).includes("notificationAffinity"), false);
});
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

void test("dirty flush during rollback preserves and rebases history without a transition", async () => {
  const { create, storage, setTime } = fixture();
  const session = create();
  await session.open(1);
  session.record("before", now, context);
  await session.flush();
  setTime(now - 86400000);
  assert.equal(session.record("after", now - 86400000, context), true);
  await session.flush();
  const restored = await storage.restore();
  assert.ok(restored);
  const second = create();
  await second.open(1);
  assert.equal(second.snapshot(now - 86400000, context).size, 2);
  assert.equal(second.snapshot(now - 86400000, context).get("after")?.transitionFrequency, 0);
});

void test("dirty flush observes rollback before any new record", async () => {
  const { create, storage, setTime } = fixture();
  const session = create();
  await session.open(1);
  session.record("app", now, context);
  setTime(now - 86400000);
  await session.flush();
  const restored = await storage.restore();
  assert.ok(restored);
  const second = create();
  await second.open(1);
  assert.equal(second.snapshot(now - 86400000, context).get("app")?.frequency, 1);
});

void test("large restart rollback preserves stored bytes and blocks overwrite", async () => {
  const { create, storage, setTime } = fixture();
  const first = create();
  await first.open(1);
  first.record("kept", now, context);
  await first.flush();
  const before = await storage.restore();
  assert.ok(before);
  setTime(now - 8 * 86400000);
  const restarted = create();
  await restarted.open(1);
  assert.equal(restarted.record("new", now - 8 * 86400000, context), false);
  await restarted.flush();
  assert.deepEqual(await storage.restore(), before);
});

void test("snapshot-observed rollback clears previous-app transition context", async () => {
  const { create } = fixture();
  const session = create();
  await session.open(1);
  session.record("before", now, context);
  session.snapshot(now - 1000, context);
  assert.equal(session.record("after", now - 1000, context), true);
  assert.equal(session.snapshot(now - 1000, context).has("after"), true);
  assert.equal(session.snapshot(now - 1000, context).get("after")?.transitionFrequency, 0);
});

void test("rejected large jump then return cannot bridge previous-app context", async () => {
  const { create, setTime } = fixture();
  const session = create();
  await session.open(1);
  session.record("before", now, context);
  session.snapshot(now + 8 * 86400000, context);
  session.snapshot(now, context);
  assert.equal(session.record("after", now, context), false);
  assert.deepEqual(session.snapshot(now, context), new Map());

  const acceptedTime = now + 8 * 86400000;
  setTime(acceptedTime);
  assert.equal(session.record("after", acceptedTime, context), true);
  const accepted = session.snapshot(acceptedTime, context);
  assert.equal(accepted.has("after"), true);
  assert.equal(session.snapshot(acceptedTime, { ...context, previousApp: "before" }).get("after")?.transitionFrequency, 0);
});
