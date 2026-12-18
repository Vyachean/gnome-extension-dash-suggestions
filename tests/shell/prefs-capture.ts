// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

function required<T>(value: T | null | undefined, label: string): T {
    if (value === null || value === undefined) throw new Error(label);
    return value;
}

type PreferencesUi = {
    fillPreferences(window: Adw.PreferencesWindow, settings: Gio.Settings, translate: (message: string) => string): void;
};
function isPreferencesUi(value: unknown): value is PreferencesUi {
    return typeof value === 'object' && value !== null && 'fillPreferences' in value &&
        typeof value.fillPreferences === 'function';
}

Adw.init();
const path = ARGV[0];
if (!path) throw new Error('packaged extension directory is required');
const root = Gio.File.new_for_path(path);
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    required(root.get_child('schemas').get_path(), 'packaged schema path is missing'), Gio.SettingsSchemaSource.get_default(), false);
const schema = schemaSource.lookup('org.gnome.shell.extensions.dash-suggestions', false);
if (!schema) throw new Error('packaged settings schema missing');
const settings = new Gio.Settings({settings_schema: schema});
const prefs: unknown = await import(required(root.get_child('prefs-ui.js').get_uri(), 'packaged preferences module is missing'));
if (!isPreferencesUi(prefs)) throw new Error('packaged preferences UI is missing');
const window = new Adw.PreferencesWindow({title: 'Dash Suggestions Preferences', default_width: 760, default_height: 720});
prefs.fillPreferences(window, settings, (message: string) => message);
window.present();
GLib.MainLoop.new(null, false).run();
