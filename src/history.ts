// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import type { UsageHistory } from "./recommendations.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const HISTORY_HALF_LIFE_MS = 30 * DAY_MS;
export const HISTORY_TTL_MS = 90 * DAY_MS;
// A common timeline shift is defensible only for small, ordinary clock
// corrections. Larger jumps require a fresh session/model restore.
export const HISTORY_ROLLBACK_LIMIT_MS = 7 * DAY_MS;
export const HISTORY_APP_LIMIT = 256;
const HOURS_PER_BUCKET = 4;
const BUCKETS_PER_DAY = 24 / HOURS_PER_BUCKET;
export const HISTORY_BUCKET_COUNT = 7 * BUCKETS_PER_DAY;
export const HISTORY_ID_LIMIT = 512;
const BUCKET_COUNT = HISTORY_BUCKET_COUNT;
export const AFFINITY_LIMIT = 4;
// Ephemeral bounded probation counters per target and affinity type.
const AFFINITY_PROBATION_LIMIT = 16;
export type Affinity = readonly [string, number];

export interface TimeContext {
  readonly weekday: number; // 0 = Sunday, local calendar day
  readonly hour: number; // 0..23, local time
}

export interface UsageContext extends TimeContext {
  readonly previousApp?: string | null;
  readonly runningApps?: readonly string[];
}

export interface AppAggregate {
  readonly lastUsedAt: number;
  readonly frequency: number;
  readonly buckets: readonly number[];
  readonly transitions?: readonly Affinity[];
  readonly running?: readonly Affinity[];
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

function validRelated(id: string, target: string): boolean {
  return id.length > 0 && id.length <= HISTORY_ID_LIMIT && id !== target;
}

function orderAffinity(values: readonly Affinity[]): Affinity[] {
  return [...values].toSorted((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function updateAffinity(
  old: readonly Affinity[] | undefined,
  ids: readonly string[],
  factor: number,
  probation: Map<string, number>,
): Affinity[] {
  const counts = new Map((old ?? []).map(([id, count]) => [id, count * factor]));
  for (const [id, count] of probation) probation.set(id, count * factor);
  const observed = [...new Set(ids)].toSorted();
  const retained = new Set(counts.keys());
  const newcomers: string[] = [];
  for (const id of observed) {
    if (retained.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
    else if (probation.has(id)) probation.set(id, (probation.get(id) ?? 0) + 1);
    else newcomers.push(id);
  }

  // Admit this observation as a batch. Existing probation evidence is credited
  // before capacity is considered; otherwise an ID's lexical position among
  // simultaneous newcomers could decide whether its repeated evidence survives.
  for (const id of newcomers) probation.set(id, 1);
  const probationOrder = (a: Affinity, b: Affinity): number =>
    b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

  // Use genuinely vacant persisted slots before overflow cancellation. A fresh
  // batch of equally scored candidates otherwise ties at the sketch boundary
  // and can all be discarded, leaving useful cold-start slots empty forever.
  // ID order only resolves which equal-scored observations occupy those slots.
  let ordered = orderAffinity([...counts]);
  const vacancy = Math.max(0, AFFINITY_LIMIT - ordered.length);
  const rankedProbation = [...probation].toSorted(probationOrder);
  for (const [id, score] of rankedProbation.slice(0, vacancy)) {
    counts.set(id, score);
    probation.delete(id);
  }

  const remainingProbation = [...probation].toSorted(probationOrder);
  // A tie at the capacity boundary is unresolved evidence. Drop the whole
  // boundary group instead of letting an ID sort order choose the survivors.
  const cutoff = remainingProbation.length > AFFINITY_PROBATION_LIMIT
    ? remainingProbation[AFFINITY_PROBATION_LIMIT - 1]?.[1]
    : undefined;
  const admitted = cutoff === undefined
    ? remainingProbation
    : remainingProbation.filter(([, score]) => score > cutoff);
  probation.clear();
  for (const [id, count] of admitted) probation.set(id, count);

  // Fill unused slots immediately; otherwise admit a heavy hitter only after
  // its lower-bound score beats the weakest retained aggregate. Probation score
  // is never added to another counter: it is conservative evidence, not a boost.
  ordered = orderAffinity([...counts]);
  for (const [id, score] of [...probation].toSorted(probationOrder)) {
    if (ordered.length < AFFINITY_LIMIT) {
      counts.set(id, score);
      probation.delete(id);
    } else {
      const weakest = ordered.at(-1);
      if (weakest && (score > weakest[1] || (score === weakest[1] && id < weakest[0]))) {
        counts.delete(weakest[0]);
        counts.set(id, score);
        probation.delete(id);
      }
    }
    ordered = orderAffinity([...counts]);
  }
  return ordered.slice(0, AFFINITY_LIMIT);
}

function matchingAffinity(values: readonly Affinity[] | undefined, ids: ReadonlySet<string>): number {
  let best = 0;
  for (const [id, count] of values ?? []) {
    if (ids.has(id)) best = Math.max(best, count);
  }
  return best;
}

function copyAggregate(aggregate: AppAggregate): AppAggregate {
  return {
    ...aggregate,
    buckets: [...aggregate.buckets],
    transitions: (aggregate.transitions ?? []).map(([id, count]) => [id, count]),
    running: (aggregate.running ?? []).map(([id, count]) => [id, count]),
  };
}

// Bounded aggregate model, no Shell dependencies, timers, raw event logs or I/O.
// The caller supplies only qualified activations and the local calendar context.
export class UsageModel {
  private readonly apps = new Map<string, AppAggregate>();
  private readonly transitionProbation = new Map<string, Map<string, number>>();
  private readonly runningProbation = new Map<string, Map<string, number>>();
  private latestTime = 0;

  private reconcile(now: number): boolean {
    if (!validTime(now)) return false;
    if (now >= this.latestTime) { this.latestTime = now; return true; }
    const shift = this.latestTime - now;
    if (shift > HISTORY_ROLLBACK_LIMIT_MS) return false;
    // Expire against the last observed timeline before moving it backward.
    this.pruneAt(this.latestTime);
    if ([...this.apps.values()].some((entry) => !Number.isSafeInteger(entry.lastUsedAt - shift) || entry.lastUsedAt < shift)) return false;
    // Shift the whole retained timeline by the same amount. This preserves
    // relative ages and ordering without manufacturing observations.
    for (const [id, aggregate] of this.apps) {
      this.apps.set(id, { ...aggregate, lastUsedAt: aggregate.lastUsedAt - shift });
    }
    this.latestTime = now;
    return true;
  }

  record(id: string, now: number, context: UsageContext): boolean {
    const index = bucketIndex(context);
    if (id.length === 0 || id.length > HISTORY_ID_LIMIT || index === null || !this.reconcile(now)) return false;
    this.latestTime = now;
    this.prune(now);
    const previous = this.apps.get(id);
    const factor = previous === undefined ? 0 : decay(now - previous.lastUsedAt);
    const buckets = Array.from({ length: BUCKET_COUNT }, (_, i) =>
      (previous?.buckets[i] ?? 0) * factor + (i === index ? 1 : 0));
    const previousId = context.previousApp;
    const transitions = previousId !== null && previousId !== undefined && validRelated(previousId, id)
      ? [previousId] : [];
    const running = [...new Set(context.runningApps ?? [])].filter((app) => validRelated(app, id));
    this.apps.delete(id);
    this.apps.set(id, {
      lastUsedAt: now,
      frequency: (previous?.frequency ?? 0) * factor + 1,
      buckets,
      transitions: updateAffinity(previous?.transitions, transitions, factor, this.probation(this.transitionProbation, id)),
      running: updateAffinity(previous?.running, running, factor, this.probation(this.runningProbation, id)),
    });
    // The map is in activation order, so oldest entries are evicted first.
    if (this.apps.size > HISTORY_APP_LIMIT) {
      const oldest = this.apps.keys().next().value;
      if (oldest !== undefined) {
        this.apps.delete(oldest);
        this.forget(oldest);
      }
    }
    return true;
  }

  private probation(store: Map<string, Map<string, number>>, id: string): Map<string, number> {
    let counters = store.get(id);
    if (!counters) {
      counters = new Map();
      store.set(id, counters);
    }
    return counters;
  }

  private forget(id: string): void {
    this.transitionProbation.delete(id);
    this.runningProbation.delete(id);
  }

  snapshot(now: number, context: UsageContext): ReadonlyMap<string, UsageHistory> {
    const result = new Map<string, UsageHistory>();
    const index = bucketIndex(context);
    if (index === null || !this.reconcile(now)) return result;
    const timeSlot = index % BUCKETS_PER_DAY;
    const previous = new Set(context.previousApp ? [context.previousApp] : []);
    const running = new Set(context.runningApps ?? []);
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
        transitionFrequency: matchingAffinity(aggregate.transitions, previous) * factor,
        runningFrequency: matchingAffinity(aggregate.running, running) * factor,
      });
    }
    return result;
  }

  prune(now: number): void {
    if (!this.reconcile(now)) return;
    this.pruneAt(now);
  }

  private pruneAt(now: number): void {
    for (const [id, aggregate] of this.apps) {
      if (now - aggregate.lastUsedAt > HISTORY_TTL_MS) {
        this.apps.delete(id);
        this.forget(id);
      }
    }
  }

  // A detached copy; the storage boundary never receives mutable model internals.
  exportAggregates(now: number): ReadonlyMap<string, AppAggregate> {
    return this.exportForStorage(now) ?? new Map<string, AppAggregate>();
  }

  // Null distinguishes an unsafe/unavailable timeline from a valid empty model.
  exportForStorage(now: number): ReadonlyMap<string, AppAggregate> | null {
    const result = new Map<string, AppAggregate>();
    if (!this.reconcile(now)) return null;
    for (const [id, aggregate] of this.apps) {
      if (now - aggregate.lastUsedAt <= HISTORY_TTL_MS) {
        result.set(id, copyAggregate(aggregate));
      }
    }
    return result;
  }

  // Only use with aggregates validated by the storage codec.
  static fromAggregates(entries: ReadonlyMap<string, AppAggregate>): UsageModel {
    const model = new UsageModel();
    for (const [id, aggregate] of [...entries].toSorted((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)
      .slice(-HISTORY_APP_LIMIT)) {
      model.apps.set(id, copyAggregate(aggregate));
      model.latestTime = Math.max(model.latestTime, aggregate.lastUsedAt);
    }
    return model;
  }

  clear(): void {
    this.apps.clear();
    this.transitionProbation.clear();
    this.runningProbation.clear();
    this.latestTime = 0;
  }
}
