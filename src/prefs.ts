import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { ExtensionPreferences, gettext as _ } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

type PreferencesWindow = Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0];

export default class DashSuggestionsPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: PreferencesWindow): Promise<void> {
    const settings = this.getSettings();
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
    window.add(page);
    return Promise.resolve();
  }
}
