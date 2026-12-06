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
    const privacy = new Adw.PreferencesGroup({ title: _("Learning and privacy") });
    const learn = new Adw.SwitchRow({
      title: _("Learn from app usage"),
      subtitle: _("Learn locally during this session. Turning off clears learned history."),
    });
    settings.bind("learn-usage", learn, "active", Gio.SettingsBindFlags.DEFAULT);
    privacy.add(learn);
    const reset = new Adw.ActionRow({
      title: _("Clear learned history"),
      subtitle: _("Does not clear GNOME's own application usage statistics."),
    });
    const button = new Gtk.Button({ label: _("Clear"), valign: Gtk.Align.CENTER });
    button.connect("clicked", () => {
      settings.set_uint("history-reset-generation", (settings.get_uint("history-reset-generation") + 1) % 4294967296);
    });
    reset.add_suffix(button);
    privacy.add(reset);
    page.add(privacy);
    window.add(page);
    return Promise.resolve();
  }
}
