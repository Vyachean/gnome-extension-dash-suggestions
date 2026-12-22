// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Pure, bounded notification-to-activation evidence. Callers provide opaque title keys.
import { AFFINITY_LIMIT, HISTORY_HALF_LIFE_MS, HISTORY_ID_LIMIT, HISTORY_ROLLBACK_LIMIT_MS, HISTORY_TTL_MS } from "./history.js";

const ASSOCIATION_WINDOW_MS = 30_000;
const BURST_WINDOW_MS = 2_000;
const CONTEXT_LIMIT = 64;
const PENDING_LIMIT = 16;

export interface NotificationArrival {
  readonly senderAppId: string;
  readonly titleKey: string;
  readonly time: number;
}

export interface QualifiedActivation {
  readonly appId: string;
  readonly time: number;
}

interface Association {
  readonly senderAppId: string;
  readonly titleKey: string;
  readonly targetAppId: string;
  count: number;
  lastUsedAt: number;
}

interface Pending extends NotificationArrival {}

function validId(value: string): boolean {
  return value.length > 0 && value.length <= HISTORY_ID_LIMIT;
}

function validTime(time: number): boolean {
  return Number.isFinite(time) && time >= 0;
}

function contextKey(senderAppId: string, titleKey: string): string {
  return `${senderAppId.length}:${senderAppId}${titleKey}`;
}

function decay(age: number): number {
  return 2 ** (-age / HISTORY_HALF_LIFE_MS);
}

/** Bounded ephemeral association model; it stores opaque keys and aggregate counts only. */
export class NotificationAffinityModel {
  private readonly associations = new Map<string, Association[]>();
  private pending: Pending[] = [];
  private recentArrivals: Pending[] = [];
  private latestTime = 0;
  private latestQualifiedActivationTime: number | null = null;
  private timeline = 0;

  /** Identity to capture before asynchronous title processing. */
  timelineIdentity(): number { return this.timeline; }

  /** Reconcile a trusted live clock sample before asynchronous work is queued. */
  reconcile(now: number): boolean { return this.liveSample(now); }

  arrive(arrival: NotificationArrival, timeline = this.timeline): boolean {
    if (!validId(arrival.senderAppId) || !validId(arrival.titleKey) || !validTime(arrival.time) ||
        timeline !== this.timeline || (this.latestQualifiedActivationTime !== null &&
          arrival.time < this.latestQualifiedActivationTime)) return false;
    const duplicate = this.pending.some((item) => item.senderAppId === arrival.senderAppId &&
      item.titleKey === arrival.titleKey && item.time === arrival.time);
    if (!duplicate) {
      this.pending.push({ ...arrival });
      this.recentArrivals.push({ ...arrival });
    }
    this.pending = this.pending.filter((item) => item.time > arrival.time || arrival.time - item.time <= ASSOCIATION_WINDOW_MS).slice(-PENDING_LIMIT);
    this.recentArrivals = this.recentArrivals.filter((item) => item.time > arrival.time || arrival.time - item.time <= BURST_WINDOW_MS).slice(-PENDING_LIMIT);
    return !duplicate;
  }

  activate(activation: QualifiedActivation): boolean {
    if (!validId(activation.appId) || !this.liveSample(activation.time)) return false;
    this.latestQualifiedActivationTime = activation.time;
    this.prune(activation.time);
    const eligible = this.pending.filter((item) => item.time <= activation.time &&
      activation.time - item.time <= ASSOCIATION_WINDOW_MS);
    this.pending = this.pending.filter((item) => item.time > activation.time);
    if (eligible.length !== 1 || this.recentArrivals.filter((item) => item.time <= activation.time &&
      activation.time - item.time <= BURST_WINDOW_MS).length !== 1) return false;
    const arrival = eligible[0];
    if (!arrival || arrival.senderAppId === activation.appId) return false;
    const key = contextKey(arrival.senderAppId, arrival.titleKey);
    let targets = this.associations.get(key) ?? [];
    const previous = targets.find((item) => item.targetAppId === activation.appId);
    if (previous) {
      previous.count = previous.count * decay(activation.time - previous.lastUsedAt) + 1;
      previous.lastUsedAt = activation.time;
    } else {
      targets.push({ senderAppId: arrival.senderAppId, titleKey: arrival.titleKey,
        targetAppId: activation.appId, count: 1, lastUsedAt: activation.time });
    }
    targets = targets.toSorted((a, b) => b.count - a.count || a.targetAppId.localeCompare(b.targetAppId)).slice(0, AFFINITY_LIMIT);
    this.associations.delete(key);
    this.associations.set(key, targets);
    while (this.associations.size > CONTEXT_LIMIT) {
      const oldest = this.associations.keys().next().value;
      if (oldest === undefined) break;
      this.associations.delete(oldest);
    }
    return true;
  }

  /** Returns target boosts in the [0, 1] range for one exact opaque context. */
  scores(senderAppId: string, titleKey: string, now: number): ReadonlyMap<string, number> {
    const result = new Map<string, number>();
    if (!validId(senderAppId) || !validId(titleKey) || !this.liveSample(now)) return result;
    this.prune(now);
    for (const association of this.associations.get(contextKey(senderAppId, titleKey)) ?? []) {
      const value = association.count * decay(now - association.lastUsedAt);
      // One observation is probation. Two or more independent matches are durable evidence.
      if (value >= 1.5) result.set(association.targetAppId, Math.min(1, value / 2));
    }
    return result;
  }

  clear(): void {
    this.associations.clear();
    this.pending = [];
    this.recentArrivals = [];
    this.latestTime = 0;
    this.latestQualifiedActivationTime = null;
    this.timeline++;
  }

  /** Drop evidence awaiting an activation while retaining learned associations. */
  clearPending(): void {
    this.pending = [];
    this.recentArrivals = [];
    this.latestQualifiedActivationTime = null;
    this.timeline++;
  }

  export(now: number): readonly (readonly [string, string, string, number, number])[] {
    if (!this.liveSample(now)) return [];
    this.prune(now);
    return [...this.associations.values()].flat().map((item) =>
      [item.senderAppId, item.titleKey, item.targetAppId, item.count, item.lastUsedAt] as const);
  }

  restore(raw: unknown, now: number, eligible: (id: string) => boolean = () => true): void {
    this.clear();
    if (!Array.isArray(raw) || raw.length > CONTEXT_LIMIT * AFFINITY_LIMIT || !validTime(now)) return;
    for (const entry of raw as unknown[]) {
      if (!Array.isArray(entry) || entry.length !== 5) continue;
      const [senderAppId, titleKey, targetAppId, count, lastUsedAt] = entry as unknown[];
      if (typeof senderAppId !== "string" || !validId(senderAppId) || typeof titleKey !== "string" || !validId(titleKey) ||
          typeof targetAppId !== "string" || !validId(targetAppId) || typeof count !== "number" || !Number.isFinite(count) ||
          count <= 0 || count > 1_000_000_000 || typeof lastUsedAt !== "number" || !validTime(lastUsedAt) ||
          now < lastUsedAt || now - lastUsedAt > HISTORY_TTL_MS || !eligible(senderAppId) || !eligible(targetAppId)) continue;
      const key = contextKey(senderAppId, titleKey);
      const values = this.associations.get(key) ?? [];
      if (values.length >= AFFINITY_LIMIT || values.some((item) => item.targetAppId === targetAppId)) continue;
      values.push({ senderAppId, titleKey, targetAppId, count, lastUsedAt });
      this.associations.set(key, values);
      if (this.associations.size > CONTEXT_LIMIT) this.associations.delete(this.associations.keys().next().value ?? key);
    }
    this.latestTime = now;
  }

  private liveSample(now: number): boolean {
    if (!validTime(now)) return false;
    if (now < this.latestTime) {
      const shift = this.latestTime - now;
      this.prune(this.latestTime);
      this.pending = [];
      this.recentArrivals = [];
      this.latestQualifiedActivationTime = null;
      this.timeline++;
      for (const [key, targets] of this.associations) {
        const kept = targets.flatMap((item) => {
          if (item.lastUsedAt > this.latestTime) return [];
          if (shift <= HISTORY_ROLLBACK_LIMIT_MS) {
            const shifted = item.lastUsedAt - shift;
            return Number.isSafeInteger(shifted) && shifted >= 0 && shifted <= now ? [{ ...item, lastUsedAt: shifted }] : [];
          }
          return item.lastUsedAt <= now ? [{ ...item }] : [];
        });
        if (kept.length === 0) this.associations.delete(key);
        else this.associations.set(key, kept);
      }
    }
    this.latestTime = now;
    return true;
  }

  private prune(now: number): void {
    this.pending = this.pending.filter((item) => now >= item.time && now - item.time <= ASSOCIATION_WINDOW_MS);
    this.recentArrivals = this.recentArrivals.filter((item) => now >= item.time && now - item.time <= BURST_WINDOW_MS);
    for (const [key, targets] of this.associations) {
      const retained = targets.filter((item) => now >= item.lastUsedAt && now - item.lastUsedAt <= HISTORY_TTL_MS);
      if (retained.length === 0) this.associations.delete(key);
      else if (retained.length !== targets.length) this.associations.set(key, retained);
    }
  }
}
