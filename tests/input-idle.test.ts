import assert from "node:assert/strict";
import test from "node:test";
import { InputIdleWatch, type IdleWatchSource } from "../build/input-idle.js";

class FakeIdleMonitor implements IdleWatchSource {
  now = 0;
  lastInput = 0;
  nextId = 1;
  watches = new Map<number, { due: number; callback: () => void }>();

  addIdleWatch(timeoutMs: number, callback: () => void): number {
    const id = this.nextId++;
    this.watches.set(id, { due: this.now + timeoutMs, callback });
    return id;
  }

  removeWatch(id: number): void { this.watches.delete(id); }
  getIdleTime(): number { return this.now - this.lastInput; }
  input(): void { this.lastInput = this.now; }

  advanceTo(time: number): void {
    this.now = time;
    const due = [...this.watches.entries()].filter(([, watch]) => watch.due <= time);
    for (const [id, watch] of due) {
      this.watches.delete(id);
      watch.callback();
    }
  }
}

test("global input age restarts the one-shot commit deadline after repeated input", () => {
  const monitor = new FakeIdleMonitor();
  let commits = 0;
  const watch = new InputIdleWatch(monitor, 3000, () => commits++);
  watch.arm();

  monitor.advanceTo(2500);
  monitor.input();
  monitor.advanceTo(3000);
  assert.equal(commits, 0, "old deadline must not commit after new input");
  assert.equal(monitor.watches.size, 1, "early one-shot callback must re-arm");

  monitor.advanceTo(5000);
  monitor.input();
  monitor.advanceTo(6000);
  assert.equal(commits, 0, "second input must restart the idle interval too");
  monitor.advanceTo(8999);
  assert.equal(commits, 0, "no commit before 3000 ms since the last input");
  monitor.advanceTo(9000);
  assert.equal(commits, 1, "commit at the 3000 ms inactivity boundary");
  assert.equal(monitor.watches.size, 0, "completed one-shot watch is removed");
});

test("cancel removes a pending one-shot idle watch", () => {
  const monitor = new FakeIdleMonitor();
  let commits = 0;
  const watch = new InputIdleWatch(monitor, 3000, () => commits++);
  watch.arm();
  watch.cancel();
  monitor.advanceTo(3000);
  assert.equal(commits, 0);
  assert.equal(monitor.watches.size, 0);
});
