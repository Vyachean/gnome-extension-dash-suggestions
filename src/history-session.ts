// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import { UsageModel, type UsageContext } from "./history.js";
import { decodeHistory, encodeHistory, HISTORY_TIMELINE_UNAVAILABLE } from "./history-format.js";
import type { UsageHistory } from "./recommendations.js";
import type { HistoryStorage } from "./history-storage.js";

export interface NotificationAffinityPersistence {
  export(now: number): readonly (readonly [string, string, string, number, number])[];
  restore(raw: unknown, now: number, eligible?: (id: string) => boolean): void;
  clear(): void;
}

// Owns one learning session; storage outlives this object across enable/disable.
export class HistorySession {
  private model = new UsageModel();
  private epoch = 0;
  private generation = 0;
  private available = false;
  private dirty = false;
  private previous: { id: string; at: number } | null = null;
  private lastObservedTime: number | null = null;
  private preserveStoredHistory = false;

  constructor(
    private readonly storage: HistoryStorage,
    private readonly clock: () => number,
    private readonly eligible: (id: string) => boolean,
    private readonly notificationAffinity?: NotificationAffinityPersistence,
    private readonly restoreNotificationAffinity: () => unknown = () => true,
  ) {}

  get ready(): boolean { return this.available; }

  private invalidate(generation: number, ready: boolean): void {
    this.epoch += 1;
    this.generation = generation;
    this.available = ready;
    this.dirty = false;
    this.model.clear();
    this.notificationAffinity?.clear();
    this.previous = null;
    this.lastObservedTime = null;
    this.preserveStoredHistory = false;
  }

  async open(generation: number): Promise<void> {
    this.invalidate(generation, false);
    const epoch = this.epoch;
    // A pending title revoke must govern this whole read, even if its purge is
    // acknowledged while storage.restore() is in flight.
    const restoreLifetime = this.restoreNotificationAffinity();
    const restoreAffinity = restoreLifetime !== null && restoreLifetime !== false;
    try {
      const bytes = await this.storage.restore();
      if (epoch !== this.epoch) return;
      const affinityStillAuthorized = restoreAffinity && restoreLifetime === this.restoreNotificationAffinity();
      let hasPersistedNotificationAffinity = false;
      if (bytes !== null) {
        const restored = decodeHistory(bytes, generation, this.clock(), this.eligible,
          (raw) => {
            hasPersistedNotificationAffinity = Array.isArray(raw) && raw.length > 0;
            if (affinityStillAuthorized) this.notificationAffinity?.restore(raw, this.clock(), this.eligible);
          });
        if (restored === HISTORY_TIMELINE_UNAVAILABLE) {
          // The timestamped document may become readable when wall time
          // recovers. Do not reinterpret it as empty or overwrite it.
          this.preserveStoredHistory = true;
        } else if (restored === null) {
          await this.storage.reset();
        } else {
          this.model = restored;
          // Persist the sanitized document after a title-only revoke. This
          // keeps ordinary activity while ensuring the old title rows cannot
          // return after restart, even without another activation.
          if (!affinityStillAuthorized && hasPersistedNotificationAffinity && this.notificationAffinity !== undefined) this.dirty = true;
        }
      }
    } finally {
      if (epoch === this.epoch) {
        this.available = true;
        if (this.dirty) await this.flush();
      }
    }
  }

  private contextualize(now: number, context: UsageContext): UsageContext {
    const previous = this.previous;
    const previousApp = previous !== null && now >= previous.at &&
      now - previous.at <= 30 * 60 * 1000 && this.eligible(previous.id) ? previous.id : null;
    return { ...context, previousApp };
  }

  // Every clock-bearing boundary participates in rollback detection. A rejected
  // observation still breaks the session-local previous-app chain.
  private observe(now: number): boolean {
    if (!Number.isSafeInteger(now) || now < 0) { this.previous = null; return false; }
    const discontinuity = this.lastObservedTime !== null && now < this.lastObservedTime;
    if (discontinuity) this.previous = null;
    this.lastObservedTime = now;
    return discontinuity;
  }

  forgetPrevious(): void { this.previous = null; }
  markDirty(): void { if (this.available && !this.preserveStoredHistory) this.dirty = true; }

  record(id: string, now: number, context: UsageContext): boolean {
    this.observe(now);
    if (!this.available || this.preserveStoredHistory || !this.eligible(id) || !this.model.record(id, now, this.contextualize(now, context))) return false;
    this.previous = { id, at: now };
    this.dirty = true;
    return true;
  }

  snapshot(now: number, context: UsageContext): ReadonlyMap<string, UsageHistory> {
    this.observe(now);
    return this.available ? this.model.snapshot(now, this.contextualize(now, context)) : new Map<string, UsageHistory>();
  }

  async flush(): Promise<void> {
    if (!this.available) return;
    const now = this.clock();
    this.observe(now);
    if (this.preserveStoredHistory || !this.dirty) return;
    const bytes = encodeHistory(this.model, this.generation, now, this.notificationAffinity?.export(now));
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
