// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { HistoryStorage } from "../build/history-storage.js";

function deferred() {
  return Promise.withResolvers<void>();
}
const bytes = (n: number) => Uint8Array.of(n);
function fixture() {
  let value: Uint8Array | null = null;
  const operations: string[] = [];
  return {
    operations,
    file: {
      async read() { operations.push("read"); return value; },
      async replace(this: void, next: Uint8Array) { operations.push("save:" + next[0]); value = next; },
      async remove() { operations.push("reset"); value = null; },
    },
  };
}
void test("serialize saves and reads, snapshot caller-owned buffer", async () => {
  const { file, operations } = fixture();
  const storage = new HistoryStorage(file);
  const input = bytes(1);
  const save = storage.save(input);
  input[0] = 9;
  const second = storage.save(bytes(2));
  assert.deepEqual(await storage.restore(), bytes(2));
  await Promise.all([save, second]);
  assert.deepEqual(operations, ["save:1", "save:2", "read"]);
});
void test("reset waits for in-flight save and skips queued stale writes", async () => {
  const { file, operations } = fixture();
  const gate = deferred();
  const started = deferred();
  const original = file.replace;
  file.replace = async next => {
    if (next[0] === 1) { started.resolve(); await gate.promise; }
    await original(next);
  };
  const storage = new HistoryStorage(file);
  const first = storage.save(bytes(1));
  await started.promise;
  const stale = storage.save(bytes(2));
  const reset = storage.reset();
  const fresh = storage.save(bytes(3));
  gate.resolve();
  await Promise.all([first, stale, reset, fresh]);
  assert.deepEqual(operations, ["save:1", "reset", "save:3"]);
  assert.deepEqual(await storage.restore(), bytes(3));
});
void test("reset invalidates a read that is already in flight", async () => {
  const { file } = fixture();
  const gate = deferred();
  const started = deferred();
  file.read = async () => { started.resolve(); await gate.promise; return bytes(1); };
  const storage = new HistoryStorage(file);
  const restoring = storage.restore();
  await started.promise;
  const reset = storage.reset();
  gate.resolve();
  assert.equal(await restoring, null);
  await reset;
});
void test("failed write cannot block subsequent deletion", async () => {
  const { file, operations } = fixture();
  file.replace = async () => { throw Error("write failed"); };
  const storage = new HistoryStorage(file);
  await assert.rejects(storage.save(bytes(1)), /write failed/);
  await storage.reset();
  assert.deepEqual(operations, ["reset"]);
});
