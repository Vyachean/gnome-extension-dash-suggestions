export interface Application {
  get_id(): string;
}

export interface FavoriteReaders<App extends Application> {
  getFavoriteMap: () => Record<string, App>;
  getFavorites: () => App[];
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
  const originalList = readers.getFavorites;
  const mapDescriptor = Object.getOwnPropertyDescriptor(readers, "getFavoriteMap");
  const listDescriptor = Object.getOwnPropertyDescriptor(readers, "getFavorites");
  try {
    readers.getFavoriteMap = () => Object.fromEntries(
      projectFavorites(Object.values(originalMap.call(readers)), suggestions, count)
        .map((app) => [app.get_id(), app]),
    );
    readers.getFavorites = () =>
      projectFavorites(originalList.call(readers), suggestions, count);
    return redisplay();
  } finally {
    if (listDescriptor === undefined) {
      Reflect.deleteProperty(readers, "getFavorites");
    } else {
      Object.defineProperty(readers, "getFavorites", listDescriptor);
    }
    if (mapDescriptor === undefined) {
      Reflect.deleteProperty(readers, "getFavoriteMap");
    } else {
      Object.defineProperty(readers, "getFavoriteMap", mapDescriptor);
    }
  }
}
