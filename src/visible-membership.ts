// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).

// Preserve the current order while making capacity-driven visible membership
// shrink-only until the next hidden reconciliation.
export function retainVisibleMembership<T extends { get_id(): string }>(
  current: readonly T[],
  previousIds: ReadonlySet<string> | null,
): T[] {
  return previousIds === null
    ? [...current]
    : current.filter((item) => previousIds.has(item.get_id()));
}
