import { ExtensionPreferences, gettext as _ } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import { fillPreferences } from "./prefs-ui.js";

type PreferencesWindow = Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0];

export default class DashSuggestionsPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: PreferencesWindow): Promise<void> {
    fillPreferences(window, this.getSettings(), _);
    return Promise.resolve();
  }
}
