// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import {
  type AppAggregate,
  type Affinity,
  AFFINITY_LIMIT,
  HISTORY_APP_LIMIT,
  HISTORY_BUCKET_COUNT,
  HISTORY_ID_LIMIT,
  HISTORY_ROLLBACK_LIMIT_MS,
  HISTORY_TTL_MS,
  UsageModel,
} from "./history.js";

// GJS and Node provide the WHATWG UTF-8 primitives; the shared strict
// ES-only TypeScript configuration intentionally does not include DOM types.
declare const TextEncoder: { new(): { encode(input: string): Uint8Array } };
declare const TextDecoder: { new(label: string, options: { fatal: boolean }): { decode(input: Uint8Array): string } };

export const HISTORY_FORMAT_VERSION = 2;
export const MAX_HISTORY_BYTES = 512 * 1024;
// A valid document can be temporarily unreadable when the wall clock moved
// back beyond the recovery window. Keep it on disk until the clock catches up.
export const HISTORY_TIMELINE_UNAVAILABLE = Symbol("history timeline unavailable");
// Round only at serialization, not on each observation. This bounds size and
// preserves meaningful counts while avoiding floating-point noise in storage.
const PRECISION = 1_000_000;
const MAX_COUNT = 1_000_000_000;

interface StoredEntry {
  readonly id: string;
  readonly lastUsedAt: number;
  readonly buckets: readonly number[];
  readonly transitions?: readonly Affinity[];
  readonly running?: readonly Affinity[];
}

interface HistoryDocument {
  readonly version: number;
  readonly generation: number;
  readonly entries: readonly StoredEntry[];
}

function validGeneration(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4294967295;
}

function validClock(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_COUNT;
}

function parseAffinity(raw: unknown, target: string, frequency: number, eligible: (id: string) => boolean): Affinity[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > AFFINITY_LIMIT) return null;
  const result: Affinity[] = [];
  const seen = new Set<string>();
  for (const item of raw as unknown[]) {
    if (!Array.isArray(item) || item.length !== 2) return null;
    const id: unknown = item[0];
    const count: unknown = item[1];
    if (typeof id !== "string" || id.length === 0 || id.length > HISTORY_ID_LIMIT || id === target ||
        seen.has(id) || !validCount(count) || count <= 0 || count > frequency + 0.0001) return null;
    seen.add(id);
    if (eligible(id)) result.push([id, Math.min(count, frequency)]);
  }
  return result;
}

function parseEntry(value: unknown, eligible: (id: string) => boolean): [string, AppAggregate] | null {
  if (!isRecord(value)) return null;
  const id = value["id"];
  const lastUsedAt = value["lastUsedAt"];
  const raw = value["buckets"];
  if (typeof id !== "string" || id.length === 0 || id.length > HISTORY_ID_LIMIT ||
      !validClock(lastUsedAt) ||
      !Array.isArray(raw) || raw.length !== HISTORY_BUCKET_COUNT) return null;
  const buckets: number[] = [];
  for (const item of raw as unknown[]) {
    if (!validCount(item)) return null;
    buckets.push(item);
  }
  const frequency = buckets.reduce((sum, count) => sum + count, 0);
  if (!validCount(frequency) || frequency <= 0) return null;
  const transitions = parseAffinity(value["transitions"], id, frequency, eligible);
  const running = parseAffinity(value["running"], id, frequency, eligible);
  if (transitions === null || running === null) return null;
  return [id, { lastUsedAt, frequency, buckets, transitions, running }];
}

// Null means malformed, oversized, unsupported or invalidated. Never partially
// adopt a corrupt document. Expired and uninstalled entries may be pruned safely.
export function decodeHistory(
  bytes: Uint8Array,
  generation: number,
  now: number,
  isEligible: (id: string) => boolean,
  restoreNotificationAffinity?: (raw: unknown) => void,
): UsageModel | null | typeof HISTORY_TIMELINE_UNAVAILABLE {
  if (bytes.byteLength > MAX_HISTORY_BYTES || !validGeneration(generation) || !validClock(now)) return null;
  try {
    const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!isRecord(raw) || (raw["version"] !== 1 && raw["version"] !== HISTORY_FORMAT_VERSION) ||
        raw["generation"] !== generation || !Array.isArray(raw["entries"]) ||
        raw["entries"].length > HISTORY_APP_LIMIT) return null;
    const entries = new Map<string, AppAggregate>();
    const seen = new Set<string>();
    let unavailable = false;
    for (const value of raw["entries"] as unknown[]) {
      const entry = parseEntry(value, isEligible);
      if (entry === null || seen.has(entry[0])) return null;
      const [id, aggregate] = entry;
      seen.add(id);
      // A small future offset is reconciled as one common timeline shift by
      // UsageModel. An implausibly future-dated entry makes the timeline
      // unavailable; preserve the complete document until its clock recovers.
      if (aggregate.lastUsedAt - now > HISTORY_ROLLBACK_LIMIT_MS) { unavailable = true; continue; }
      if (now - aggregate.lastUsedAt <= HISTORY_TTL_MS && isEligible(id)) entries.set(id, aggregate);
    }
    if (unavailable) return HISTORY_TIMELINE_UNAVAILABLE;
    restoreNotificationAffinity?.(raw["notificationAffinity"]);
    return UsageModel.fromAggregates(entries);
  } catch {
    return null;
  }
}

function encodeAffinity(values: readonly Affinity[] | undefined, frequency: number): Affinity[] {
  const result: Affinity[] = [];
  for (const [id, count] of values ?? []) {
    const rounded = Math.min(frequency, Math.round(count * PRECISION) / PRECISION);
    if (rounded > 0) result.push([id, rounded]);
  }
  return result;
}

export function encodeHistory(model: UsageModel, generation: number, now: number,
  notificationAffinity?: readonly (readonly [string, string, string, number, number])[]): Uint8Array | null {
  if (!validGeneration(generation) || !validClock(now)) return null;
  const entries: StoredEntry[] = [];
  const exported = model.exportForStorage(now);
  if (exported === null) return null;
  for (const [id, aggregate] of exported) {
    const buckets = aggregate.buckets.map((count) => Math.round(count * PRECISION) / PRECISION);
    const frequency = buckets.reduce((sum, count) => sum + count, 0);
    if (!validCount(frequency) || frequency <= 0) continue;
    const transitions = encodeAffinity(aggregate.transitions, frequency);
    const running = encodeAffinity(aggregate.running, frequency);
    entries.push({ id, lastUsedAt: aggregate.lastUsedAt, buckets,
      ...(transitions.length > 0 ? { transitions } : {}),
      ...(running.length > 0 ? { running } : {}),
    });
  }
  const doc: HistoryDocument & { readonly notificationAffinity?: typeof notificationAffinity } = {
    version: HISTORY_FORMAT_VERSION, generation, entries,
    ...(notificationAffinity && notificationAffinity.length > 0 ? { notificationAffinity } : {}),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  if (bytes.byteLength <= MAX_HISTORY_BYTES) return bytes;
  // Preserve base statistics even if unusual desktop IDs exceed the optional
  // association budget. No history file may exceed the existing hard limit.
  const compact = new TextEncoder().encode(JSON.stringify({
    ...doc, entries: entries.map(({ id, lastUsedAt, buckets }) => ({ id, lastUsedAt, buckets })),
  }));
  return compact.byteLength <= MAX_HISTORY_BYTES ? compact : null;
}
