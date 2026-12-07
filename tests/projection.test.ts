// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { projectFavorites, withProjectedFavorites } from "../build/projection.js";

const app = (id: string) => ({ get_id: () => id });
const a = app("a.desktop");
const b = app("b.desktop");
const c = app("c.desktop");
const d = app("d.desktop");

class Favorites {
  map: Record<string, ReturnType<typeof app>> = { "a.desktop": a };
  getFavoriteMap() { return this.map; }
  getFavorites() { return Object.values(this.map); }
  isFavorite(id: string) { return Object.hasOwn(this.map, id); }
}

void test("projection preserves originals and counts only distinct suggestions", () => {
  const original = [a];
  assert.deepEqual(projectFavorites(original, [a, b, b, c, d], 2), [a, b, c]);
  assert.deepEqual(original, [a]);
  assert.deepEqual(projectFavorites(original, [b], 0), [a]);
  assert.deepEqual(projectFavorites(original, [b], Number.NaN), [a]);
  assert.deepEqual(projectFavorites(original, [b], -1), [a]);
  assert.deepEqual(projectFavorites(original, [b, c], 999), [a, b, c]);
});

void test("only the map getter projects during redisplay, without mutating real favorites", () => {
  const readers = new Favorites();
  const map = readers.getFavoriteMap();
  const originalMap = Reflect.getOwnPropertyDescriptor(Favorites.prototype, "getFavoriteMap");
  const originalList = Reflect.getOwnPropertyDescriptor(Favorites.prototype, "getFavorites");
  const result = withProjectedFavorites(readers, [a, b, c], 2, () => {
    assert.deepEqual(readers.getFavorites(), [a]);
    assert.deepEqual(Object.values(readers.getFavoriteMap()), [a, b, c]);
    assert.equal(readers.isFavorite("b.desktop"), false);
    assert.deepEqual(readers.map, { "a.desktop": a });
    return 42;
  });
  assert.equal(result, 42);
  assert.equal(readers.getFavoriteMap(), map);
  assert.deepEqual(Reflect.getOwnPropertyDescriptor(Favorites.prototype, "getFavoriteMap"), originalMap);
  assert.deepEqual(Reflect.getOwnPropertyDescriptor(Favorites.prototype, "getFavorites"), originalList);
  assert.equal(Object.hasOwn(readers, "getFavorites"), false);
  assert.equal(Object.hasOwn(readers, "getFavoriteMap"), false);
});

void test("restore inherited and own map reader on exception", () => {
  const readers = new Favorites();
  readers.getFavoriteMap = () => readers.map;
  const descriptor = Object.getOwnPropertyDescriptor(readers, "getFavoriteMap");
  assert.throws(() => withProjectedFavorites(readers, [b], 1, () => {
    throw new Error("redisplay failed");
  }), /redisplay failed/);
  assert.deepEqual(Object.getOwnPropertyDescriptor(readers, "getFavoriteMap"), descriptor);
  assert.deepEqual(readers.getFavorites(), [a]);
});

void test("nested projections restore the outer projection and then real favorites", () => {
  const readers = new Favorites();
  withProjectedFavorites(readers, [b], 1, () => {
    withProjectedFavorites(readers, [c], 1, () => {
      assert.deepEqual(Object.values(readers.getFavoriteMap()), [a, b, c]);
    });
    assert.deepEqual(Object.values(readers.getFavoriteMap()), [a, b]);
  });
  assert.deepEqual(Object.values(readers.getFavoriteMap()), [a]);
});
