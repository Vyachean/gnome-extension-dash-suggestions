// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Keeps the title getter behind the independent title-affinity setting.
export function readTitleKey(
  enabled: boolean,
  getTitle: () => string,
  digest: (title: string) => string,
): string | null {
  if (!enabled) return null;
  return digest(getTitle());
}
