// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { retainVisibleMembership } from "../build/visible-membership.js";

const app = (id: string) => ({ get_id: () => id });

void test("visible capacity changes evict recommendations without refilling", () => {
  const [a, b, c] = [app("a"), app("b"), app("c")];
  const initial = retainVisibleMembership([a, b, c], null);
  const shrunk = retainVisibleMembership([a, b], new Set(initial.map((item) => item.get_id())));
  assert.deepEqual(shrunk, [a, b]);
  const grown = retainVisibleMembership([a, b, c], new Set(shrunk.map((item) => item.get_id())));
  assert.deepEqual(grown, [a, b]);
});

void test("new hidden reconciliation can establish fresh visible membership", () => {
  const [a, b] = [app("a"), app("b")];
  assert.deepEqual(retainVisibleMembership([a, b], null), [a, b]);
});
