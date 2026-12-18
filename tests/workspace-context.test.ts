// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import assert from "node:assert/strict";
import test from "node:test";
import { workspaceRunningApps } from "../build/workspace-context.js";
import { UsageModel } from "../build/history.js";
import { rankRecommendations } from "../build/recommendations.js";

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

void test("unavailable workspace context falls back, while an empty workspace stays empty", () => {
  const empty = {};
  const running = [app("global-app", [{ workspace: {} }])];
  assert.deepEqual(workspaceRunningApps(running, empty), []);
  assert.deepEqual(workspaceRunningApps(running, null), ["global-app"]);
  assert.deepEqual(workspaceRunningApps([app("broken", [{ workspace: empty }])], empty), ["broken"]);
});

void test("workspace-local usage keeps rank outcomes separate and excludes background-only apps", () => {
  const work = {};
  const chat = {};
  const apps = [
    app("editor", [{ workspace: work }]),
    app("chat", [{ workspace: chat }]),
    // Like a background-only Shell.App, this running app has no windows.
    app("background", []),
  ];
  const workContext = workspaceRunningApps(apps, work);
  const chatContext = workspaceRunningApps(apps, chat);
  assert.deepEqual(workContext, ["editor"]);
  assert.deepEqual(chatContext, ["chat"]);

  const now = 100 * 86400000;
  const localModel = new UsageModel();
  const globalModel = new UsageModel();
  for (let i = 0; i < 20; i++) {
    localModel.record("browser", now + i, { weekday: 1, hour: 9, runningApps: workContext });
    localModel.record("game", now + i, { weekday: 1, hour: 9, runningApps: chatContext });
    // The previous global-context behavior observed both workspace apps for
    // either activation, so train it independently with that shared context.
    const globalContext = [...new Set([...workContext, ...chatContext])];
    globalModel.record("browser", now + i, { weekday: 1, hour: 9, runningApps: globalContext });
    globalModel.record("game", now + i, { weekday: 1, hour: 9, runningApps: globalContext });
  }
  const rank = (model: UsageModel, runningApps: string[]) => rankRecommendations({
    eligibleIds: ["browser", "game"], displayed: new Set<string>(), usagePrior: [],
    enabled: true, count: 1, now: now + 20,
    history: model.snapshot(now + 20, { weekday: 1, hour: 9, runningApps }),
  });
  assert.deepEqual(rank(localModel, workContext), ["browser"]);
  assert.deepEqual(rank(localModel, chatContext), ["game"]);
  assert.deepEqual(rank(globalModel, workContext), ["browser"]);
  assert.deepEqual(rank(globalModel, chatContext), ["browser"]);
});
