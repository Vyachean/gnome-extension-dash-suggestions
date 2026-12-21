// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Adw from "gi://Adw";
import Gio from "gi://Gio";

interface AppChoice {
  readonly id: string;
  readonly name: string;
}

function choices(excluded: readonly string[]): AppChoice[] {
  const apps = new Map<string, string>();
  for (const app of Gio.AppInfo.get_all()) {
    const id = app.get_id();
    if (id !== null && id.length > 0 && app.should_show()) apps.set(id, app.get_display_name());
  }
  // Preserve access to saved exclusions even after an application is removed.
  for (const id of excluded) if (!apps.has(id)) apps.set(id, id);
  return [...apps].map(([id, name]) => ({ id, name }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function exclusionsPage(settings: Gio.Settings, _: (message: string) => string): { page: Adw.PreferencesPage; dispose: () => void } {
  const page = new Adw.PreferencesPage({ title: _("Excluded apps"), icon_name: "view-app-grid-symbolic" });
  const group = new Adw.PreferencesGroup({
    title: _("Never recommend"),
    description: _("Excluded apps can still appear as favorites or running apps. This does not delete usage history."),
  });
  const rows = new Map<string, Adw.SwitchRow>();
  let updating = false;
  let alive = true;
  const signals: number[] = [];
  const dispose = (): void => {
    if (!alive) return;
    alive = false;
    for (const signal of signals.splice(0)) {
      try { settings.disconnect(signal); } catch (error) { logError(error instanceof Error ? error : new Error(String(error)), "Exclusions cleanup failed"); }
    }
  };
  const addRow = (app: AppChoice): void => {
    if (rows.has(app.id)) return;
    const row = new Adw.SwitchRow({ title: app.name, subtitle: app.id, use_markup: false });
    rows.set(app.id, row);
    row.connect("notify::active", () => {
      if (!alive || updating) return;
      const excluded = new Set(settings.get_strv("excluded-apps"));
      if (row.active) excluded.add(app.id);
      else excluded.delete(app.id);
      if (!settings.set_strv("excluded-apps", [...excluded].toSorted())) sync();
    });
    group.add(row);
  };
  const sync = (): void => {
    if (!alive) return;
    updating = true;
    try {
      const excluded = new Set(settings.get_strv("excluded-apps"));
      // Entries added externally while this window is open remain editable,
      // even when the corresponding application is no longer installed.
      for (const id of excluded) if (!rows.has(id)) addRow({ id, name: id });
      const writable = settings.is_writable("excluded-apps");
      for (const [id, row] of rows) {
        row.active = excluded.has(id);
        row.sensitive = writable;
      }
    } finally {
      updating = false;
    }
  };
  for (const app of choices(settings.get_strv("excluded-apps"))) addRow(app);
  sync();
  try {
    signals.push(settings.connect("changed::excluded-apps", sync));
    signals.push(settings.connect("writable-changed::excluded-apps", sync));
    page.add(group);
    return { page, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
