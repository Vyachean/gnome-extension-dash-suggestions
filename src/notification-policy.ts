// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
export const NOTIFICATION_TTL_MS = 30 * 60 * 1000;

export interface NotificationObservation {
  readonly appId: string;
  readonly acknowledged: boolean;
  readonly timestamp: number;
  readonly urgency: number;
}

export interface NotificationEvidence {
  readonly scores: ReadonlyMap<string, number>;
  readonly nextExpiry: number | null;
}

// GNOME 51 urgency: low=0, normal=1, high=2, critical=3.
// A maximum, not a sum: notification bursts cannot amplify the boost.
export function notificationEvidence(observations: Iterable<NotificationObservation>, now: number): NotificationEvidence {
  const scores = new Map<string, number>();
  let nextExpiry: number | null = null;
  if (!Number.isFinite(now)) return { scores, nextExpiry };
  for (const observation of observations) {
    const { appId, acknowledged, timestamp, urgency } = observation;
    if (appId.length === 0 || acknowledged || !Number.isFinite(timestamp) ||
        timestamp < 0 || timestamp > now) continue;
    const expires = timestamp + NOTIFICATION_TTL_MS;
    if (expires <= now) continue;
    const priority = urgency === 0 ? 0.35 : urgency === 2 ? 0.85 : urgency === 3 ? 1 : 0.65;
    const score = priority * (expires - now) / NOTIFICATION_TTL_MS;
    scores.set(appId, Math.max(scores.get(appId) ?? 0, score));
    nextExpiry = nextExpiry === null ? expires : Math.min(nextExpiry, expires);
  }
  return { scores, nextExpiry };
}
/** Fail closed when a Shell session mode omits any required capability. */
export function sessionAllowsOptionalContext(mode: object): boolean {
  return "isLocked" in mode && mode.isLocked === false &&
    "isGreeter" in mode && mode.isGreeter === false &&
    "hasWindows" in mode && mode.hasWindows === true;
}

