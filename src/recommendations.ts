// Pure recommendation policy. All time and observations are explicit inputs.
export interface UsageHistory {
  readonly frequency: number;
  readonly lastUsedAt: number;
  readonly contextFrequency?: number;
}

export interface RankingInput {
  readonly eligibleIds: readonly string[];
  readonly displayed: ReadonlySet<string>;
  readonly excluded?: ReadonlySet<string>;
  readonly usagePrior: readonly string[];
  readonly history?: ReadonlyMap<string, UsageHistory>;
  readonly enabled: boolean;
  readonly count: number;
  readonly now: number;
}

const RECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

function contextFrequency(sample: UsageHistory): number {
  const value = sample.contextFrequency ?? 0;
  return Number.isFinite(value) && value > 0 ? Math.min(value, sample.frequency) : 0;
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
  const observations = new Map<string, UsageHistory>();
  if (Number.isFinite(input.now)) {
    for (const id of candidates) {
      const sample = input.history?.get(id);
      if (sample === undefined || !Number.isFinite(sample.frequency) || sample.frequency <= 0 ||
          !Number.isFinite(sample.lastUsedAt) || sample.lastUsedAt < 0 ||
          sample.lastUsedAt > input.now) continue;
      observations.set(id, sample);
      maxFrequency = Math.max(maxFrequency, sample.frequency);
      maxContext = Math.max(maxContext, contextFrequency(sample));
    }
  }

  // Sparse contextual evidence falls back smoothly to the global ranking.
  const contextWeight = 0.35 * (maxContext / (maxContext + 3));
  const scored = candidates.map((id) => {
    const p = prior.get(id) ?? 0;
    const sample = observations.get(id);
    if (sample === undefined) return { id, score: (1 - contextWeight) * (maxFrequency > 0 ? 0.25 * p : p) };
    const frequency = sample.frequency / maxFrequency;
    const recency = 2 ** (-(input.now - sample.lastUsedAt) / RECENCY_HALF_LIFE_MS);
    const baseScore = 0.25 * p + 0.45 * frequency + 0.30 * recency;
    const contextual = maxContext > 0 ? contextFrequency(sample) / maxContext : 0;
    return { id, score: (1 - contextWeight) * baseScore + contextWeight * contextual };
  });
  return scored.filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, count)
    .map(({ id }) => id);
}
