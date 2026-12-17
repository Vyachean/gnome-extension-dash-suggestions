// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {bindtextdomain} from 'gettext';

function required<T>(value: T | null | undefined, description: string): T {
    if (value === null || value === undefined) throw new Error(description);
    return value;
}
Adw.init();
const root = Gio.File.new_for_path(required(ARGV[0], 'missing preferences directory'));
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    required(root.get_child('schemas').get_path(), 'missing schema path'), Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({settings_schema: required(schemaSource.lookup('org.gnome.shell.extensions.dash-suggestions', false), 'missing schema')});
// Import the exact packaged module, not the checkout copy. The runtime
// boundary is an executable export from our already-built artifact.
const prefsModule: unknown = await import(root.get_child('prefs-ui.js').get_uri());
function hasPreferences(value: unknown): value is Pick<typeof import('../../build/prefs-ui.js'), 'fillPreferences'> {
    return typeof value === 'object' && value !== null && 'fillPreferences' in value && typeof value.fillPreferences === 'function';
}
if (!hasPreferences(prefsModule)) throw new Error('missing preferences export');
const {fillPreferences} = prefsModule;
const window = new Adw.PreferencesWindow();
const translated = ARGV[1] === 'ru';
bindtextdomain('dash-suggestions', required(root.get_child('locale').get_path(), 'missing locale path'));
const t = (message: string) => GLib.dgettext('dash-suggestions', message);
function assert(condition: unknown, description: string): void {
    if (!condition) throw new Error(description);
}
function* walk(widget: Gtk.Widget): Generator<Gtk.Widget> {
    yield widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        yield* walk(child);
}
function row<T extends Adw.PreferencesRow>(title: string, type: abstract new (...args: never[]) => T): T {
    for (const widget of walk(window)) {
        if (widget instanceof type && widget.title === t(title)) return widget;
    }
    throw new Error('missing row: ' + title);
}
function settle() {
    const context = GLib.MainContext.default();
    for (let i = 0; i < 100 && context.pending(); i++) context.iteration(false);
}
settings.set_strv('excluded-apps', ['removed-test.desktop']);
if (translated) assert(t('Recommendations') === 'Рекомендации', 'Russian catalog is loaded');
fillPreferences(window, settings, t);
const secondWindow = new Adw.PreferencesWindow();
fillPreferences(secondWindow, settings, t);
window.present();
secondWindow.present();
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
const secondLearn = required([...walk(secondWindow)].find((widget): widget is Adw.SwitchRow => widget instanceof Adw.SwitchRow && widget.title === t('Learn from app usage')), 'second learning observer');
assert(!learn.active, 'learning default false');
learn.active = true;
settle();
assert(settings.get_boolean('learn-usage'), 'learning opt-in');
assert(secondLearn.active, 'second observer receives opt-in');
settings.set_uint('history-reset-generation', 4294967295);
settle();
assert(settings.get_uint('history-reset-generation') === 4294967295, 'set real uint maximum');
settings.set_boolean('learn-usage', false);
settle();
assert(settings.get_uint('history-reset-generation') === 0, 'external opt-out invalidates and wraps while preferences are open');
assert(!learn.active && !secondLearn.active, 'both observers receive external opt-out');
settings.set_boolean('learn-usage', true);
settle();
const beforeUserOptOut = settings.get_uint('history-reset-generation');
learn.active = false;
settle();
assert(!settings.get_boolean('learn-usage') && settings.get_uint('history-reset-generation') === (beforeUserOptOut + 1) % 4294967296, 'user opt-out invalidates once');
assert(!secondLearn.active, 'second observer receives user opt-out without duplicate invalidation');
const invalidatedGeneration = settings.get_uint('history-reset-generation');
learn.active = true;
settle();
assert(settings.get_boolean('learn-usage') && settings.get_uint('history-reset-generation') === invalidatedGeneration, 'opt-in after opt-out does not restore the old generation');
for (const [title, key] of [['Time and weekday', 'use-time-context'], ['Application context', 'use-app-context'], ['Consider notifications', 'use-notifications']] as const) {
    const toggle = row(title, Adw.SwitchRow);
    const before = settings.get_boolean(key);
    assert(toggle.active === before, 'initial toggle: ' + key);
    toggle.active = !before;
    settle();
    assert(settings.get_boolean(key) !== before, 'toggle writes settings: ' + key);
}
const reset = row('Clear learned history', Adw.ActionRow);
const button = required([...walk(reset)].find((widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === t('Clear')), 'reset button');
const beforeReset = settings.get_uint('history-reset-generation');
button.emit('clicked');
assert(settings.get_uint('history-reset-generation') === (beforeReset + 1) % 4294967296, 'clear history action');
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
secondWindow.close();
settle();
print(translated ? 'DASH_SUGGESTIONS_TRANSLATION_OK' : 'DASH_SUGGESTIONS_PREFS_OK');
