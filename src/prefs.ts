// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import { ExtensionPreferences, gettext as _ } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import { fillPreferences } from "./prefs-ui.js";

type PreferencesWindow = Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0];

export default class DashSuggestionsPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: PreferencesWindow): Promise<void> {
    fillPreferences(window, this.getSettings(), _);
    return Promise.resolve();
  }
}
