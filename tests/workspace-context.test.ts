// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { workspaceRunningApps } from "../build/workspace-context.js";

function app(id: string, windows: { workspace: object; sticky?: boolean; minimized?: boolean }[]) {
  return {
    get_id: () => id,
    get_windows: () => windows.map((window) => ({
      get_workspace: () => window.workspace,
      is_on_all_workspaces: () => window.sticky ?? false,
      // Minimized state is deliberately irrelevant: the window still belongs to its workspace.
      minimized: window.minimized ?? false,
    })),
  };
}

void test("workspace-local observations separate work and chat contexts", () => {
  const work = {};
  const chat = {};
  const running = [app("editor", [{ workspace: work }]), app("chat", [{ workspace: chat }])];
  assert.deepEqual(workspaceRunningApps(running, work), ["editor"]);
  assert.deepEqual(workspaceRunningApps(running, chat), ["chat"]);
});

void test("sticky and minimized windows count by workspace membership", () => {
  const active = {};
  const other = {};
  const running = [
    app("sticky", [{ workspace: other, sticky: true }]),
    app("minimized", [{ workspace: active, minimized: true }]),
    app("elsewhere", [{ workspace: other }]),
  ];
  assert.deepEqual(workspaceRunningApps(running, active), ["minimized", "sticky"]);
});

void test("empty or unavailable workspace context falls back to global running apps", () => {
  const empty = {};
  const running = [app("global-app", [{ workspace: {} }])];
  assert.deepEqual(workspaceRunningApps(running, empty), ["global-app"]);
  assert.deepEqual(workspaceRunningApps(running, null), ["global-app"]);
  assert.deepEqual(workspaceRunningApps([app("broken", [{ workspace: empty }])], empty), ["broken"]);
  // Background-only applications have no Shell.App window and therefore never enter get_running().
  assert.deepEqual(workspaceRunningApps([], empty), []);
});
