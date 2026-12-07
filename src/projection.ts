// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
export interface Application {
  get_id(): string;
}

export interface FavoriteReaders<App extends Application> {
  getFavoriteMap: () => Record<string, App>;
}

export function projectFavorites<App extends Application>(
  original: readonly App[],
  suggestions: readonly App[],
  limit: number,
): App[] {
  const result = [...original];
  const seen = new Set(original.map((app) => app.get_id()));
  let remaining = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  for (const app of suggestions) {
    if (remaining === 0) break;
    const id = app.get_id();
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(app);
    remaining -= 1;
  }
  return result;
}

export function withProjectedFavorites<App extends Application, Result>(
  readers: FavoriteReaders<App>,
  suggestions: readonly App[],
  count: number,
  redisplay: () => Result,
): Result {
  const originalMap = readers.getFavoriteMap;
  const mapDescriptor = Object.getOwnPropertyDescriptor(readers, "getFavoriteMap");
  try {
    readers.getFavoriteMap = () => Object.fromEntries(
      projectFavorites(Object.values(originalMap.call(readers)), suggestions, count)
        .map((app) => [app.get_id(), app]),
    );
    return redisplay();
  } finally {
    if (mapDescriptor === undefined) {
      Reflect.deleteProperty(readers, "getFavoriteMap");
    } else {
      Object.defineProperty(readers, "getFavoriteMap", mapDescriptor);
    }
  }
}
