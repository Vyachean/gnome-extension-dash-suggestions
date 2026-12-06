import {
  type AppAggregate,
  HISTORY_APP_LIMIT,
  HISTORY_BUCKET_COUNT,
  HISTORY_ID_LIMIT,
  HISTORY_TTL_MS,
  UsageModel,
} from "./history.js";

// GJS and Node provide the WHATWG UTF-8 primitives; the shared strict
// ES-only TypeScript configuration intentionally does not include DOM types.
declare const TextEncoder: { new(): { encode(input: string): Uint8Array } };
declare const TextDecoder: { new(label: string, options: { fatal: boolean }): { decode(input: Uint8Array): string } };

export const HISTORY_FORMAT_VERSION = 1;
export const MAX_HISTORY_BYTES = 512 * 1024;
// Round only at serialization, not on each observation. This bounds size and
// preserves meaningful counts while avoiding floating-point noise in storage.
const PRECISION = 1_000_000;
const MAX_COUNT = 1_000_000_000;

interface StoredEntry {
  readonly id: string;
  readonly lastUsedAt: number;
  readonly buckets: readonly number[];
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

function parseEntry(value: unknown, now: number): [string, AppAggregate] | null {
  if (!isRecord(value)) return null;
  const id = value["id"];
  const lastUsedAt = value["lastUsedAt"];
  const raw = value["buckets"];
  if (typeof id !== "string" || id.length === 0 || id.length > HISTORY_ID_LIMIT ||
      !validClock(lastUsedAt) || lastUsedAt > now ||
      !Array.isArray(raw) || raw.length !== HISTORY_BUCKET_COUNT) return null;
  const buckets: number[] = [];
  for (const item of raw as unknown[]) {
    if (!validCount(item)) return null;
    buckets.push(item);
  }
  const frequency = buckets.reduce((sum, count) => sum + count, 0);
  if (!validCount(frequency) || frequency <= 0) return null;
  return [id, { lastUsedAt, frequency, buckets }];
}

// Null means malformed, oversized, unsupported or invalidated. Never partially
// adopt a corrupt document. Expired and uninstalled entries may be pruned safely.
export function decodeHistory(
  bytes: Uint8Array,
  generation: number,
  now: number,
  isEligible: (id: string) => boolean,
): UsageModel | null {
  if (bytes.byteLength > MAX_HISTORY_BYTES || !validGeneration(generation) || !validClock(now)) return null;
  try {
    const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!isRecord(raw) || raw["version"] !== HISTORY_FORMAT_VERSION ||
        raw["generation"] !== generation || !Array.isArray(raw["entries"]) ||
        raw["entries"].length > HISTORY_APP_LIMIT) return null;
    const entries = new Map<string, AppAggregate>();
    const seen = new Set<string>();
    for (const value of raw["entries"] as unknown[]) {
      const entry = parseEntry(value, now);
      if (entry === null || seen.has(entry[0])) return null;
      const [id, aggregate] = entry;
      seen.add(id);
      if (now - aggregate.lastUsedAt <= HISTORY_TTL_MS && isEligible(id)) entries.set(id, aggregate);
    }
    return UsageModel.fromAggregates(entries);
  } catch {
    return null;
  }
}

export function encodeHistory(model: UsageModel, generation: number, now: number): Uint8Array | null {
  if (!validGeneration(generation) || !validClock(now)) return null;
  const entries: StoredEntry[] = [];
  for (const [id, aggregate] of model.exportAggregates(now)) {
    const buckets = aggregate.buckets.map((count) => Math.round(count * PRECISION) / PRECISION);
    const frequency = buckets.reduce((sum, count) => sum + count, 0);
    if (!validCount(frequency) || frequency <= 0) continue;
    entries.push({ id, lastUsedAt: aggregate.lastUsedAt, buckets });
  }
  const doc: HistoryDocument = { version: HISTORY_FORMAT_VERSION, generation, entries };
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  return bytes.byteLength <= MAX_HISTORY_BYTES ? bytes : null;
}
