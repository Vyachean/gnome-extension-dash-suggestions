// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {bindtextdomain} from 'gettext';

Adw.init();
const root = Gio.File.new_for_path(ARGV[0]);
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    root.get_child('schemas').get_path(), Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({settings_schema: schemaSource.lookup('org.gnome.shell.extensions.dash-suggestions', false)});
const {fillPreferences} = await import(root.get_child('prefs-ui.js').get_uri());
const window = new Adw.PreferencesWindow();
const translated = ARGV[1] === 'ru';
bindtextdomain('dash-suggestions', root.get_child('locale').get_path());
const t = message => GLib.dgettext('dash-suggestions', message);
function assert(condition, description) {
    if (!condition) throw new Error(description);
}
function* walk(widget) {
    yield widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        yield* walk(child);
}
function row(title, type) {
    const result = [...walk(window)].find(widget => widget instanceof type && widget.title === t(title));
    assert(result, 'missing row: ' + title);
    return result;
}
function settle() {
    const context = GLib.MainContext.default();
    for (let i = 0; i < 100 && context.pending(); i++) context.iteration(false);
}
settings.set_strv('excluded-apps', ['removed-test.desktop']);
if (translated) assert(t('Recommendations') === 'Рекомендации', 'Russian catalog is loaded');
fillPreferences(window, settings, t);
window.present();
settle();
assert(window.visible_page !== null && window.search_enabled, 'preferences pages and search');
const count = row('Number of recommendations', Adw.SpinRow);
assert(count.value === 3, 'initial count binding');
count.value = 0;
settle();
assert(settings.get_uint('recommendation-count') === 0, 'zero count binding');
settings.set_uint('recommendation-count', 4294967295);
settle();
assert(count.value === 4294967295, 'full unsigned count range');
const learn = row('Learn from app usage', Adw.SwitchRow);
assert(!learn.active, 'learning default false');
learn.active = true;
settle();
assert(settings.get_boolean('learn-usage'), 'learning opt-in');
const generation = settings.get_uint('history-reset-generation');
learn.active = false;
settle();
assert(!settings.get_boolean('learn-usage') && settings.get_uint('history-reset-generation') !== generation, 'learning opt-out invalidation');
for (const [title, key] of [['Time and weekday', 'use-time-context'], ['Application context', 'use-app-context'], ['Consider notifications', 'use-notifications']]) {
    const toggle = row(title, Adw.SwitchRow);
    const before = settings.get_boolean(key);
    assert(toggle.active === before, 'initial toggle: ' + key);
    toggle.active = !before;
    settle();
    assert(settings.get_boolean(key) !== before, 'toggle writes settings: ' + key);
}
const reset = row('Clear learned history', Adw.ActionRow);
const button = [...walk(reset)].find(widget => widget instanceof Gtk.Button && widget.label === t('Clear'));
assert(button, 'reset button');
const beforeReset = settings.get_uint('history-reset-generation');
button.emit('clicked');
assert(settings.get_uint('history-reset-generation') !== beforeReset, 'clear history action');
const excluded = row('removed-test.desktop', Adw.SwitchRow);
assert(excluded.active, 'saved missing application accessible');
excluded.active = false;
settle();
assert(!settings.get_strv('excluded-apps').includes('removed-test.desktop'), 'remove missing exclusion');
settings.set_strv('excluded-apps', ['removed-test.desktop']);
settle();
assert(excluded.active, 'external exclusion setting sync');
settings.set_strv('excluded-apps', ['external-missing.desktop']);
settle();
const external = row('external-missing.desktop', Adw.SwitchRow);
assert(external.active && !excluded.active, 'new missing exclusion appears without reopening');
external.active = false;
settle();
assert(settings.get_strv('excluded-apps').length === 0, 'remove externally added missing exclusion');
window.close();
settle();
print(translated ? 'DASH_SUGGESTIONS_TRANSLATION_OK' : 'DASH_SUGGESTIONS_PREFS_OK');
