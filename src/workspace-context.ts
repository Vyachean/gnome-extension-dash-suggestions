// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).

interface WorkspaceWindow<Workspace> {
  get_workspace(): Workspace;
  is_on_all_workspaces(): boolean;
}

interface WorkspaceApp<Workspace> {
  get_id(): string;
  get_windows(): readonly WorkspaceWindow<Workspace>[];
}

/** Use workspace membership as a temporary affinity context, falling back safely. */
export function workspaceRunningApps<Workspace>(
  running: readonly WorkspaceApp<Workspace>[],
  activeWorkspace: Workspace | null,
): string[] {
  if (activeWorkspace === null) return running.map((app) => app.get_id());
  try {
    const local = new Set<string>();
    for (const app of running) {
      if (app.get_windows().some((window) =>
        window.is_on_all_workspaces() || window.get_workspace() === activeWorkspace)) {
        local.add(app.get_id());
      }
    }
    // An empty workspace has no meaningful app context; retain the existing signal.
    return local.size > 0 ? [...local].toSorted() : running.map((app) => app.get_id());
  } catch {
    // Shell context can be transient during workspace changes or teardown.
    return running.map((app) => app.get_id());
  }
}
