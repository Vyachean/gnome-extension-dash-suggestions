// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { exclusionsPage } from "./prefs-exclusions.js";

declare function logError(error: unknown, message: string): void;

const learningObservers = new WeakMap<Gio.Settings, { windows: number; signal: number }>();

function acquireLearningObserver(settings: Gio.Settings): () => void {
  let observer = learningObservers.get(settings);
  if (observer === undefined) {
    observer = {
      windows: 0,
      signal: settings.connect("changed::learn-usage", () => {
        if (settings.get_boolean("learn-usage")) return;
        const generation = settings.get_uint("history-reset-generation");
        if (!settings.set_uint("history-reset-generation", (generation + 1) % 4294967296)) {
          logError(new Error("Could not invalidate learned history after opt-out"), "Dash Suggestions preferences");
        }
      }),
    };
    learningObservers.set(settings, observer);
  }
  observer.windows += 1;
  return () => {
    const current = learningObservers.get(settings);
    if (current === undefined || --current.windows !== 0) return;
    settings.disconnect(current.signal);
    learningObservers.delete(settings);
  };
}

// Standalone UI construction; translation domain and settings are supplied by
// the GNOME preferences entrypoint, not by a test-only Shell shim.
export function fillPreferences(window: Adw.PreferencesWindow, settings: Gio.Settings, _: (message: string) => string): void {
  const page = new Adw.PreferencesPage({ title: _("Recommendations") });
  const group = new Adw.PreferencesGroup({ title: _("Dash") });
  const row = new Adw.SpinRow({
    title: _("Number of recommendations"),
    subtitle: _("Zero hides recommendations. The number shown adapts to available space."),
    adjustment: new Gtk.Adjustment({ lower: 0, upper: 4294967295, step_increment: 1, page_increment: 5 }),
    digits: 0,
  });
  settings.bind("recommendation-count", row, "value", Gio.SettingsBindFlags.DEFAULT);
  group.add(row);
  page.add(group);
  const privacy = new Adw.PreferencesGroup({ title: _("Learning and privacy") });
  const learn = new Adw.SwitchRow({
    title: _("Learn from app usage"),
    subtitle: _("Learn locally across sessions. Turning off invalidates learned history."),
  });
  // Keep one opt-out observer per settings object so external changes are
  // invalidated while preferences are open without one increment per window.
  const releaseLearningObserver = acquireLearningObserver(settings);
  let syncingLearning = false;
  const syncLearning = (): void => {
    syncingLearning = true;
    learn.active = settings.get_boolean("learn-usage");
    syncingLearning = false;
  };
  syncLearning();
  const learningChanged = settings.connect("changed::learn-usage", syncLearning);
  learn.connect("notify::active", () => {
    if (syncingLearning) return;
    const active = learn.active;
    syncingLearning = true;
    if (!settings.set_boolean("learn-usage", active)) {
      syncLearning();
      logError(new Error("Could not update learned history preference"), "Dash Suggestions preferences");
    }
    syncingLearning = false;
  });
  privacy.add(learn);
  const time = new Adw.SwitchRow({
    title: _("Time and weekday"),
    subtitle: _("Consider learned time-of-day and weekday patterns."),
  });
  settings.bind("use-time-context", time, "active", Gio.SettingsBindFlags.DEFAULT);
  privacy.add(time);
  const app = new Adw.SwitchRow({
    title: _("Application context"),
    subtitle: _("Consider learned transitions and running applications."),
  });
  settings.bind("use-app-context", app, "active", Gio.SettingsBindFlags.DEFAULT);
  privacy.add(app);
  const notifications = new Adw.SwitchRow({
    title: _("Consider notifications"),
    subtitle: _("Use recent unacknowledged notifications, never their contents."),
  });
  settings.bind("use-notifications", notifications, "active", Gio.SettingsBindFlags.DEFAULT);
  privacy.add(notifications);
  const reset = new Adw.ActionRow({
    title: _("Clear learned history"),
    subtitle: _("Invalidates this extension's history, not GNOME's own usage statistics."),
  });
  const button = new Gtk.Button({ label: _("Clear"), valign: Gtk.Align.CENTER });
  button.connect("clicked", () => {
    settings.set_uint("history-reset-generation", (settings.get_uint("history-reset-generation") + 1) % 4294967296);
  });
  reset.add_suffix(button);
  privacy.add(reset);
  page.add(privacy);
  window.add(page);
  const exclusions = exclusionsPage(settings, _);
  window.add(exclusions.page);
  window.search_enabled = true;
  window.connect("close-request", () => {
    settings.disconnect(learningChanged);
    releaseLearningObserver();
    exclusions.dispose();
    return false;
  });
}
