// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { exclusionsPage } from "./prefs-exclusions.js";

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
  settings.bind("learn-usage", learn, "active", Gio.SettingsBindFlags.DEFAULT);
  learn.connect("notify::active", () => {
    if (!learn.active) settings.set_uint("history-reset-generation", (settings.get_uint("history-reset-generation") + 1) % 4294967296);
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
    settings.disconnect(cornerSignal);
    exclusions.dispose();
    return false;
  });
}
