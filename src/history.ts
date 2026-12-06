import type { UsageHistory } from "./recommendations.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const HISTORY_HALF_LIFE_MS = 30 * DAY_MS;
export const HISTORY_TTL_MS = 90 * DAY_MS;
export const HISTORY_APP_LIMIT = 256;
const HOURS_PER_BUCKET = 4;
const BUCKETS_PER_DAY = 24 / HOURS_PER_BUCKET;
const BUCKET_COUNT = 7 * BUCKETS_PER_DAY;

export interface TimeContext {
  readonly weekday: number; // 0 = Sunday, local calendar day
  readonly hour: number; // 0..23, local time
}

interface AppAggregate {
  readonly lastUsedAt: number;
  readonly frequency: number;
  readonly buckets: readonly number[];
}

function validTime(now: number): boolean {
  return Number.isFinite(now) && now >= 0;
}

function bucketIndex(context: TimeContext): number | null {
  if (!Number.isInteger(context.weekday) || context.weekday < 0 || context.weekday > 6 ||
      !Number.isInteger(context.hour) || context.hour < 0 || context.hour > 23) return null;
  return context.weekday * BUCKETS_PER_DAY + Math.floor(context.hour / HOURS_PER_BUCKET);
}

function decay(age: number): number {
  return 2 ** (-age / HISTORY_HALF_LIFE_MS);
}

// Bounded aggregate model, no Shell dependencies, timers, raw event logs or I/O.
// The caller supplies only qualified activations and the local calendar context.
export class UsageModel {
  private readonly apps = new Map<string, AppAggregate>();
  private latestTime = 0;

  record(id: string, now: number, context: TimeContext): boolean {
    const index = bucketIndex(context);
    if (id.length === 0 || index === null || !validTime(now) || now < this.latestTime) return false;
    this.latestTime = now;
    this.prune(now);
    const previous = this.apps.get(id);
    const factor = previous === undefined ? 0 : decay(now - previous.lastUsedAt);
    const buckets = Array.from({ length: BUCKET_COUNT }, (_, i) =>
      (previous?.buckets[i] ?? 0) * factor + (i === index ? 1 : 0));
    this.apps.delete(id);
    this.apps.set(id, {
      lastUsedAt: now,
      frequency: (previous?.frequency ?? 0) * factor + 1,
      buckets,
    });
    // The map is in activation order, so oldest entries are evicted first.
    if (this.apps.size > HISTORY_APP_LIMIT) {
      const oldest = this.apps.keys().next().value;
      if (oldest !== undefined) this.apps.delete(oldest);
    }
    return true;
  }

  snapshot(now: number, context: TimeContext): ReadonlyMap<string, UsageHistory> {
    const result = new Map<string, UsageHistory>();
    const index = bucketIndex(context);
    if (index === null || !validTime(now) || now < this.latestTime) return result;
    const timeSlot = index % BUCKETS_PER_DAY;
    for (const [id, aggregate] of this.apps) {
      const age = now - aggregate.lastUsedAt;
      if (age > HISTORY_TTL_MS) continue;
      const factor = decay(age);
      const joint = aggregate.buckets[index] ?? 0;
      let hourCount = 0;
      let dayCount = 0;
      for (let i = 0; i < BUCKET_COUNT; i++) {
        const count = aggregate.buckets[i] ?? 0;
        if (i % BUCKETS_PER_DAY === timeSlot) hourCount += count;
        if (Math.floor(i / BUCKETS_PER_DAY) === context.weekday) dayCount += count;
      }
      result.set(id, {
        lastUsedAt: aggregate.lastUsedAt,
        frequency: aggregate.frequency * factor,
        contextFrequency: (0.5 * joint + 0.3 * hourCount + 0.2 * dayCount) * factor,
      });
    }
    return result;
  }

  prune(now: number): void {
    if (!validTime(now) || now < this.latestTime) return;
    for (const [id, aggregate] of this.apps) {
      if (now - aggregate.lastUsedAt > HISTORY_TTL_MS) this.apps.delete(id);
    }
  }

  clear(): void {
    this.apps.clear();
    this.latestTime = 0;
  }
}
