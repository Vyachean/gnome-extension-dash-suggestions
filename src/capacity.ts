// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
export interface CapacityInput {
  readonly requested: number;
  readonly displayed: number;
  readonly width: number;
  readonly iconWidth: number;
  readonly padding: number;
  readonly spacing: number;
}

// Reserve Show Apps and one icon slot conservatively for a possible separator.
// GNOME owns icon sizing; this only bounds the count at its native minimum.
// No size observer, manual resizing, or preferred-size target; never remove real apps.
export function fitSuggestions(input: CapacityInput): number {
  const { requested, displayed, width, iconWidth, padding, spacing } = input;
  if (![requested, displayed, width, iconWidth, padding, spacing].every(Number.isFinite) ||
      requested <= 0 || displayed < 0 || width <= 0 || iconWidth <= 0 ||
      padding < 0 || spacing < 0) return 0;
  const slot = iconWidth + padding + spacing;
  const slots = Math.floor((width + spacing) / slot);
  return Math.min(Math.floor(requested), Math.max(0, slots - Math.ceil(displayed) - 2));
}
