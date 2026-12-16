// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import { UsageModel, type UsageContext } from "./history.js";
import { decodeHistory, encodeHistory } from "./history-format.js";
import type { UsageHistory } from "./recommendations.js";
import type { HistoryStorage } from "./history-storage.js";

// Owns one learning session; storage outlives this object across enable/disable.
export class HistorySession {
  private model = new UsageModel();
  private epoch = 0;
  private generation = 0;
  private available = false;
  private dirty = false;
  private previous: { id: string; at: number } | null = null;
  private lastObservedTime: number | null = null;

  constructor(
    private readonly storage: HistoryStorage,
    private readonly clock: () => number,
    private readonly eligible: (id: string) => boolean,
  ) {}

  get ready(): boolean { return this.available; }

  private invalidate(generation: number, ready: boolean): void {
    this.epoch += 1;
    this.generation = generation;
    this.available = ready;
    this.dirty = false;
    this.model.clear();
    this.previous = null;
    this.lastObservedTime = null;
  }

  async open(generation: number): Promise<void> {
    this.invalidate(generation, false);
    const epoch = this.epoch;
    try {
      const bytes = await this.storage.restore();
      if (epoch !== this.epoch) return;
      if (bytes !== null) {
        const restored = decodeHistory(bytes, generation, this.clock(), this.eligible);
        if (restored === null) {
          await this.storage.reset();
        } else {
          this.model = restored;
        }
      }
    } finally {
      if (epoch === this.epoch) this.available = true;
    }
  }

  private contextualize(now: number, context: UsageContext): UsageContext {
    const previous = this.previous;
    const previousApp = previous !== null && now >= previous.at &&
      now - previous.at <= 30 * 60 * 1000 && this.eligible(previous.id) ? previous.id : null;
    return { ...context, previousApp };
  }

  forgetPrevious(): void { this.previous = null; }

  record(id: string, now: number, context: UsageContext): boolean {
    if (this.lastObservedTime !== null && now < this.lastObservedTime) this.previous = null;
    this.lastObservedTime = now;
    if (!this.available || !this.eligible(id) || !this.model.record(id, now, this.contextualize(now, context))) return false;
    this.previous = { id, at: now };
    this.dirty = true;
    return true;
  }

  snapshot(now: number, context: UsageContext): ReadonlyMap<string, UsageHistory> {
    return this.available ? this.model.snapshot(now, this.contextualize(now, context)) : new Map<string, UsageHistory>();
  }

  async flush(): Promise<void> {
    if (!this.available || !this.dirty) return;
    const bytes = encodeHistory(this.model, this.generation, this.clock());
    if (bytes === null) return;
    const epoch = this.epoch;
    this.dirty = false;
    try {
      await this.storage.save(bytes);
    } catch (error) {
      if (epoch === this.epoch) this.dirty = true;
      throw error;
    }
  }

  reset(generation: number, ready: boolean): Promise<void> {
    this.invalidate(generation, ready);
    return this.storage.reset();
  }

  close(): Promise<void> {
    // Capture dirty history before dropping memory; the shared queue orders
    // this final write before the next session's restore.
    const flushed = this.flush();
    this.invalidate(this.generation, false);
    return flushed;
  }
}
