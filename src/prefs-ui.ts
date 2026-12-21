// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { exclusionsPage } from "./prefs-exclusions.js";


export interface PreferencesSettingsOperations {
  setBoolean?: (key: string, value: boolean, write: () => boolean) => boolean;
  setUint?: (key: string, value: number, write: () => boolean) => boolean;
  createDelayedSettings?: (settings: Gio.Settings) => DelayedPreferencesSettings;
}

export interface DelayedPreferencesSettings {
  set_boolean(key: string, value: boolean): boolean;
  set_uint(key: string, value: number): boolean;
  apply(): void;
  revert(): void;
}

// Standalone UI construction; translation domain and settings are supplied by
// the GNOME preferences entrypoint, not by a test-only Shell shim.
export function fillPreferences(window: Adw.PreferencesWindow, settings: Gio.Settings, _: (message: string) => string, operations: PreferencesSettingsOperations = {}): { pages: Adw.PreferencesPage[]; recommendationGroups: Adw.PreferencesGroup[] } {
  const setBoolean = (key: string, value: boolean, write: () => boolean): boolean => operations.setBoolean?.(key, value, write) ?? write();
  const setUint = (key: string, value: number, write: () => boolean): boolean => operations.setUint?.(key, value, write) ?? write();
  // Use a private delayed view for the two-key privacy transaction. Applying
  // it publishes the opt-out and history invalidation together.
  const createDelayedSettings = operations.createDelayedSettings ?? ((source: Gio.Settings): DelayedPreferencesSettings => {
    const delayed = new Gio.Settings({ settings_schema: source.settings_schema, path: source.path });
    delayed.delay();
    return delayed;
  });
  const privacySettings = createDelayedSettings(settings);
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
  const markerGroup = new Adw.PreferencesGroup({ title: _("Recommendation marker") });
  const markerVisible = new Adw.SwitchRow({ title: _("Show recommendation marker") });
  settings.bind("show-marker", markerVisible, "active", Gio.SettingsBindFlags.DEFAULT);
  markerGroup.add(markerVisible);
  const markerSize = new Adw.SpinRow({
    title: _("Marker size"), subtitle: _("Percentage of icon size; rendered size is clamped to 8–20 logical pixels."),
    adjustment: new Gtk.Adjustment({ lower: 10, upper: 30, step_increment: 5, page_increment: 5 }), digits: 0,
  });
  settings.bind("marker-size", markerSize, "value", Gio.SettingsBindFlags.DEFAULT);
  markerGroup.add(markerSize);
  const markerPosition = new Adw.ComboRow({ title: _("Marker position") });
  markerPosition.model = Gtk.StringList.new([_("Top left"), _("Top right"), _("Bottom left"), _("Bottom right")]);
  const corners = ["top-left", "top-right", "bottom-left", "bottom-right"];
  const updateCorner = (): void => { settings.set_string("marker-position", corners[markerPosition.selected] ?? "top-right"); };
  markerPosition.selected = Math.max(0, corners.indexOf(settings.get_string("marker-position")));
  markerPosition.connect("notify::selected", updateCorner);
  const cornerSignal = settings.connect("changed::marker-position", () => {
    const index = corners.indexOf(settings.get_string("marker-position"));
    if (index >= 0 && markerPosition.selected !== index) markerPosition.selected = index;
  });
  markerGroup.add(markerPosition);
  const updateSensitivity = (): void => {
    markerSize.sensitive = markerVisible.active;
    markerPosition.sensitive = markerVisible.active;
  };
  markerVisible.connect("notify::active", updateSensitivity);
  updateSensitivity();
  page.add(markerGroup);
  page.add(group);
  const privacy = new Adw.PreferencesGroup({ title: _("Learning and privacy") });
  const learn = new Adw.SwitchRow({
    title: _("Learn from app usage"),
    subtitle: _("Learn locally across sessions. Turning off invalidates learned history."),
  });
  const learnSubtitle = learn.subtitle;
  let syncingLearn = false;
  const reportLearnFailure = () => { learn.subtitle = _("Could not update learning privacy settings. Check that the settings are writable and try again."); };
  // Preferences only observes the current value; an external off/on cycle
  // while Shell is absent cannot be detected without a new persisted protocol.
  const syncLearn = () => {
    syncingLearn = true;
    learn.active = settings.get_boolean("learn-usage");
    syncingLearn = false;
  };
  const settingsSignals: number[] = [];
  settingsSignals.push(settings.connect("changed::learn-usage", () => {
    syncLearn();
    learn.subtitle = learnSubtitle;
  }));
  settingsSignals.push(settings.connect("writable-changed::learn-usage", () => { learn.sensitive = settings.is_writable("learn-usage"); }));
  learn.sensitive = settings.is_writable("learn-usage");
  learn.active = settings.get_boolean("learn-usage");
  learn.connect("notify::active", () => {
    if (syncingLearn) return;
    const enabled = learn.active;
    if (!settings.is_writable("learn-usage") || (!enabled && !settings.is_writable("history-reset-generation"))) {
      syncLearn();
      reportLearnFailure();
      return;
    }
    if (enabled) {
      if (!setBoolean("learn-usage", true, () => settings.set_boolean("learn-usage", true))) {
        syncLearn();
        reportLearnFailure();
      }
      return;
    }
    const nextGeneration = (settings.get_uint("history-reset-generation") + 1) % 4294967296;
    const stagedLearn = privacySettings.set_boolean("learn-usage", false);
    const stagedReset = privacySettings.set_uint("history-reset-generation", nextGeneration);
    if (!stagedLearn || !stagedReset) {
      privacySettings.revert();
      syncLearn();
      reportLearnFailure();
      return;
    }
    // apply() has no result: success here means the request was staged and
    // submitted, not that the backend durably stored it.
    privacySettings.apply();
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
  const notificationAffinity = new Adw.SwitchRow({
    title: _("Learn notification title associations"),
    subtitle: _("Use keyed title digests to learn which apps you open after notifications. No raw titles or message bodies are stored."),
  });
  settings.bind("use-notification-affinity", notificationAffinity, "active", Gio.SettingsBindFlags.DEFAULT);
  let syncingAffinity = false;
  notificationAffinity.connect("notify::active", () => {
    if (syncingAffinity || notificationAffinity.active || !settings.is_writable("title-key-revoke-generation")) return;
    const next = (settings.get_uint("title-key-revoke-generation") + 1) % 4294967296;
    settings.set_uint("title-key-revoke-generation", next);
  });
  privacy.add(notificationAffinity);
  const reset = new Adw.ActionRow({
    title: _("Clear learned history"),
    subtitle: _("Invalidates this extension's history, not GNOME's own usage statistics."),
  });
  const button = new Gtk.Button({ label: _("Clear"), valign: Gtk.Align.CENTER });
  const resetSubtitle = reset.subtitle;
  button.connect("clicked", () => {
    const nextGeneration = (settings.get_uint("history-reset-generation") + 1) % 4294967296;
    if (!settings.is_writable("history-reset-generation") || !setUint("history-reset-generation", nextGeneration, () => settings.set_uint("history-reset-generation", nextGeneration))) {
      reset.subtitle = _("Could not clear learned history. Check that the settings are writable and try again.");
      return;
    }
    reset.subtitle = resetSubtitle;
  });
  reset.add_suffix(button);
  privacy.add(reset);
  page.add(privacy);
  window.add(page);
  const exclusions = exclusionsPage(settings, _);
  window.add(exclusions.page);
  window.search_enabled = true;
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    settings.disconnect(cornerSignal);
    for (const signal of settingsSignals) settings.disconnect(signal);
    privacySettings.revert();
    exclusions.dispose();
  };
  window.connect("close-request", () => {
    dispose();
    return false;
  });
  window.connect("destroy", dispose);
  return { pages: [page, exclusions.page], recommendationGroups: [group, markerGroup, privacy] };
}
