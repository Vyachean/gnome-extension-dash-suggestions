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
  onSettingsSignal?: (signal: string, id: number) => void;
  disconnectSettings?: (signal: number, disconnect: () => void) => void;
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
  let alive = true;
  const cleanup: Array<() => void> = [];
  const addedPages: Adw.PreferencesPage[] = [];
  const retire = (): void => {
    if (!alive) return;
    alive = false;
    for (const action of cleanup.splice(0)) {
      try { action(); } catch (error) { logError(error instanceof Error ? error : new Error(String(error)), "Preferences cleanup failed"); }
    }
  };
  const ownSignal = (object: { disconnect(id: number): void }, id: number): void => {
    cleanup.push(() => object.disconnect(id));
  };
  const ownSettingsSignal = (id: number, signal: string): void => {
    cleanup.push(() => {
      if (operations.disconnectSettings) operations.disconnectSettings(id, () => settings.disconnect(id));
      else settings.disconnect(id);
    });
    operations.onSettingsSignal?.(signal, id);
  };
  try {
  const closeSignal = window.connect("close-request", () => { retire(); return false; });
  ownSignal(window, closeSignal);
  const destroySignal = window.connect("destroy", retire);
  ownSignal(window, destroySignal);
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
  cleanup.push(() => privacySettings.revert());
  const page = new Adw.PreferencesPage({ title: _("Recommendations") });
  const group = new Adw.PreferencesGroup({ title: _("Dash") });
  const row = new Adw.SpinRow({
    title: _("Number of recommendations"),
    subtitle: _("Zero hides recommendations. The Dash adapts the number shown to available space."),
    adjustment: new Gtk.Adjustment({ lower: 0, upper: 32, step_increment: 1, page_increment: 5 }),
    digits: 0,
  });
  let syncingRecommendationCount = false;
  const syncRecommendationCount = (): void => {
    if (!alive) return;
    syncingRecommendationCount = true;
    row.value = Math.min(settings.get_uint("recommendation-count"), 32);
    syncingRecommendationCount = false;
  };
  syncRecommendationCount();
  const recommendationCountChanged = settings.connect("changed::recommendation-count", syncRecommendationCount);
  ownSettingsSignal(recommendationCountChanged, "changed::recommendation-count");
  const recommendationCountWritable = settings.connect("writable-changed::recommendation-count", () => {
    if (alive) row.sensitive = settings.is_writable("recommendation-count");
  });
  ownSettingsSignal(recommendationCountWritable, "writable-changed::recommendation-count");
  row.sensitive = settings.is_writable("recommendation-count");
  const recommendationCountEdited = row.connect("notify::value", () => {
    if (!alive || syncingRecommendationCount) return;
    const value = Math.max(0, Math.min(32, Math.round(row.value)));
    if (!settings.is_writable("recommendation-count") || !setUint("recommendation-count", value, () => settings.set_uint("recommendation-count", value)))
      syncRecommendationCount();
  });
  ownSignal(row, recommendationCountEdited);
  group.add(row);
  const markerGroup = new Adw.PreferencesGroup({ title: _("Recommendation marker") });
  const markerVisible = new Adw.SwitchRow({ title: _("Show recommendation marker") });
  settings.bind("show-marker", markerVisible, "active", Gio.SettingsBindFlags.DEFAULT);
  cleanup.push(() => Gio.Settings.unbind(markerVisible, "active"));
  markerGroup.add(markerVisible);
  const markerSize = new Adw.SpinRow({
    title: _("Marker size"), subtitle: _("Percentage of icon size; rendered size is clamped to 8–20 logical pixels."),
    adjustment: new Gtk.Adjustment({ lower: 10, upper: 30, step_increment: 5, page_increment: 5 }), digits: 0,
  });
  settings.bind("marker-size", markerSize, "value", Gio.SettingsBindFlags.DEFAULT);
  cleanup.push(() => Gio.Settings.unbind(markerSize, "value"));
  markerGroup.add(markerSize);
  const markerPosition = new Adw.ComboRow({ title: _("Marker position") });
  markerPosition.model = Gtk.StringList.new([_("Top left"), _("Top right"), _("Bottom left"), _("Bottom right")]);
  const corners = ["top-left", "top-right", "bottom-left", "bottom-right"];
  const updateCorner = (): void => { if (alive) settings.set_string("marker-position", corners[markerPosition.selected] ?? "top-right"); };
  markerPosition.selected = Math.max(0, corners.indexOf(settings.get_string("marker-position")));
  const cornerUiSignal = markerPosition.connect("notify::selected", updateCorner);
  ownSignal(markerPosition, cornerUiSignal);
  const cornerSignal = settings.connect("changed::marker-position", () => {
    if (!alive) return;
    const index = corners.indexOf(settings.get_string("marker-position"));
    if (index >= 0 && markerPosition.selected !== index) markerPosition.selected = index;
  });
  ownSettingsSignal(cornerSignal, "changed::marker-position");
  markerGroup.add(markerPosition);
  const updateSensitivity = (): void => {
    if (!alive) return;
    markerSize.sensitive = markerVisible.active;
    markerPosition.sensitive = markerVisible.active;
  };
  const markerSignal = markerVisible.connect("notify::active", updateSensitivity);
  ownSignal(markerVisible, markerSignal);
  updateSensitivity();
  page.add(markerGroup);
  page.add(group);
  window.add(page);
  addedPages.push(page);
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
  const learnChanged = settings.connect("changed::learn-usage", () => {
    if (!alive) return;
    syncLearn();
    learn.subtitle = learnSubtitle;
  });
  ownSettingsSignal(learnChanged, "changed::learn-usage");
  const learnWritable = settings.connect("writable-changed::learn-usage", () => { if (alive) learn.sensitive = settings.is_writable("learn-usage"); });
  ownSettingsSignal(learnWritable, "writable-changed::learn-usage");
  learn.sensitive = settings.is_writable("learn-usage");
  learn.active = settings.get_boolean("learn-usage");
  const learnUiSignal = learn.connect("notify::active", () => {
    if (!alive) return;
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
  ownSignal(learn, learnUiSignal);
  privacy.add(learn);
  const time = new Adw.SwitchRow({
    title: _("Time and weekday"),
    subtitle: _("Consider learned time-of-day and weekday patterns."),
  });
  settings.bind("use-time-context", time, "active", Gio.SettingsBindFlags.DEFAULT);
  cleanup.push(() => Gio.Settings.unbind(time, "active"));
  privacy.add(time);
  const app = new Adw.SwitchRow({
    title: _("Application context"),
    subtitle: _("Consider learned transitions and running applications."),
  });
  settings.bind("use-app-context", app, "active", Gio.SettingsBindFlags.DEFAULT);
  cleanup.push(() => Gio.Settings.unbind(app, "active"));
  privacy.add(app);
  const notifications = new Adw.SwitchRow({
    title: _("Consider notifications"),
    subtitle: _("Use recent unacknowledged notifications for context. Titles and message bodies are not read."),
  });
  settings.bind("use-notifications", notifications, "active", Gio.SettingsBindFlags.DEFAULT);
  cleanup.push(() => Gio.Settings.unbind(notifications, "active"));
  privacy.add(notifications);
  const notificationAffinity = new Adw.SwitchRow({
    title: _("Learn notification title associations"),
    subtitle: _("Use notification titles locally to learn which apps you open next. Raw titles and message bodies are not stored."),
  });
  settings.bind("use-notification-affinity", notificationAffinity, "active", Gio.SettingsBindFlags.DEFAULT);
  cleanup.push(() => Gio.Settings.unbind(notificationAffinity, "active"));
  let syncingAffinity = false;
  const affinityUiSignal = notificationAffinity.connect("notify::active", () => {
    if (!alive) return;
    if (syncingAffinity || notificationAffinity.active || !settings.is_writable("title-key-revoke-generation")) return;
    const next = (settings.get_uint("title-key-revoke-generation") + 1) % 4294967296;
    settings.set_uint("title-key-revoke-generation", next);
  });
  ownSignal(notificationAffinity, affinityUiSignal);
  privacy.add(notificationAffinity);
  const reset = new Adw.ActionRow({
    title: _("Clear learned history"),
    subtitle: _("Invalidates this extension's history, not GNOME's own usage statistics."),
  });
  const button = new Gtk.Button({ label: _("Clear"), valign: Gtk.Align.CENTER });
  const resetSubtitle = reset.subtitle;
  const resetClickSignal = button.connect("clicked", () => {
    if (!alive) return;
    const nextGeneration = (settings.get_uint("history-reset-generation") + 1) % 4294967296;
    if (!settings.is_writable("history-reset-generation") || !setUint("history-reset-generation", nextGeneration, () => settings.set_uint("history-reset-generation", nextGeneration))) {
      reset.subtitle = _("Could not clear learned history. Check that the settings are writable and try again.");
      return;
    }
    reset.subtitle = resetSubtitle;
  });
  ownSignal(button, resetClickSignal);
  reset.add_suffix(button);
  privacy.add(reset);
  page.add(privacy);
  const exclusions = exclusionsPage(settings, _);
  cleanup.push(() => exclusions.dispose());
  window.add(exclusions.page);
  addedPages.push(exclusions.page);
  window.search_enabled = true;
  return { pages: [page, exclusions.page], recommendationGroups: [group, markerGroup, privacy] };
  } catch (error) {
    retire();
    for (const addedPage of addedPages.toReversed()) {
      try { window.remove(addedPage); } catch (removeError) { logError(removeError instanceof Error ? removeError : new Error(String(removeError)), "Preferences page removal failed"); }
    }
    throw error;
  }
}
