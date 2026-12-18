// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Pure recommendation policy. All time and observations are explicit inputs.
export interface UsageHistory {
  readonly frequency: number;
  readonly lastUsedAt: number;
  readonly contextFrequency?: number;
  readonly transitionFrequency?: number;
  readonly runningFrequency?: number;
}

export interface RankingInput {
  readonly eligibleIds: readonly string[];
  readonly displayed: ReadonlySet<string>;
  readonly excluded?: ReadonlySet<string>;
  readonly previousIds?: readonly string[];
  readonly usagePrior: readonly string[];
  readonly history?: ReadonlyMap<string, UsageHistory>;
  readonly useTimeContext?: boolean;
  readonly useAppContext?: boolean;
  readonly notifications?: ReadonlyMap<string, number>;
  readonly enabled: boolean;
  readonly count: number;
  readonly now: number;
}

// Small, bounded preference for visible incumbents, never a source of evidence.
const STABILITY_MARGIN = 0.03;
const RECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

function evidence(sample: UsageHistory, key: "contextFrequency" | "transitionFrequency" | "runningFrequency"): number {
  const value = sample[key] ?? 0;
  return Number.isFinite(value) && value > 0 ? Math.min(value, sample.frequency) : 0;
}

function confidence(count: number, limit: number): number {
  return limit * count / (count + 3);
}

function normalized(value: number, max: number): number {
  return max > 0 ? value / max : 0;
}

export function rankRecommendations(input: RankingInput): string[] {
  if (!input.enabled || !Number.isFinite(input.count) || input.count < 1) return [];
  const count = Math.floor(input.count);
  const prior = new Map<string, number>();
  for (const id of input.usagePrior) {
    if (id.length > 0 && !prior.has(id)) prior.set(id, 1 / (prior.size + 1));
  }

  const candidates = [...new Set(input.eligibleIds)].filter((id) =>
    id.length > 0 && !input.displayed.has(id) && !input.excluded?.has(id));
  let maxFrequency = 0;
  let maxContext = 0;
  let maxTransition = 0;
  let maxRunning = 0;
  const observations = new Map<string, UsageHistory>();
  if (Number.isFinite(input.now)) {
    for (const id of candidates) {
      const sample = input.history?.get(id);
      if (sample === undefined || !Number.isFinite(sample.frequency) || sample.frequency <= 0 ||
          !Number.isFinite(sample.lastUsedAt) || sample.lastUsedAt < 0 ||
          sample.lastUsedAt > input.now) continue;
      observations.set(id, sample);
      maxFrequency = Math.max(maxFrequency, sample.frequency);
      maxContext = Math.max(maxContext, evidence(sample, "contextFrequency"));
      maxTransition = Math.max(maxTransition, evidence(sample, "transitionFrequency"));
      maxRunning = Math.max(maxRunning, evidence(sample, "runningFrequency"));
    }
  }

  // Sparse contextual evidence falls back smoothly to the global ranking.
  const contextWeight = input.useTimeContext === false ? 0 : confidence(maxContext, 0.35);
  const transitionWeight = input.useAppContext === false ? 0 : confidence(maxTransition, 0.20);
  const runningWeight = input.useAppContext === false ? 0 : confidence(maxRunning, 0.15);
  const baseWeight = 1 - contextWeight - transitionWeight - runningWeight;
  const scored = candidates.map((id) => {
    const p = prior.get(id) ?? 0;
    const signal = input.notifications?.get(id) ?? 0;
    const boost = Number.isFinite(signal) ? 0.20 * Math.max(0, Math.min(1, signal)) : 0;
    const sample = observations.get(id);
    if (sample === undefined) return { id, score: baseWeight * (maxFrequency > 0 ? 0.25 * p : p) + boost };
    const frequency = sample.frequency / maxFrequency;
    // Relative normalization alone gives a lone activation the same frequency
    // score as a well-established routine. Discount sparse aggregate evidence
    // with the same three-observation confidence scale used for context.
    const frequencyConfidence = confidence(sample.frequency, 1);
    const recency = 2 ** (-(input.now - sample.lastUsedAt) / RECENCY_HALF_LIFE_MS);
    const baseScore = 0.25 * p + 0.45 * frequency * frequencyConfidence + 0.30 * recency;
    const contextual = normalized(evidence(sample, "contextFrequency"), maxContext);
    const transition = normalized(evidence(sample, "transitionFrequency"), maxTransition);
    const running = normalized(evidence(sample, "runningFrequency"), maxRunning);
    return { id, score: baseWeight * baseScore + contextWeight * contextual +
      transitionWeight * transition + runningWeight * running + boost };
  });
  const priorOrder = [...new Set(input.previousIds ?? [])];
  const previous = new Set(priorOrder);
  const selected = scored.filter(({ score }) => score > 0)
    .map(({ id, score }) => ({ id, score: score + (previous.has(id) ? STABILITY_MARGIN : 0) }))
    .toSorted((a, b) => b.score - a.score ||
      Number(previous.has(b.id)) - Number(previous.has(a.id)) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, count)
    .map(({ id }) => id);

  // Membership follows the score, but slot order is independent of rank.
  // Preserve incumbents at their original indices wherever capacity permits.
  const remaining = new Set(selected);
  const slots: (string | undefined)[] = Array.from({ length: selected.length });
  for (const [index, id] of priorOrder.entries()) {
    if (index < slots.length && remaining.delete(id)) slots[index] = id;
  }
  const replacements = [...remaining];
  let next = 0;
  const result: string[] = [];
  for (const slot of slots) {
    const id = slot ?? replacements[next++];
    if (id !== undefined) result.push(id);
  }
  return result;
}
