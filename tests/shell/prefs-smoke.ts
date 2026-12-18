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
const optOutObservations: Array<[boolean, number]> = [];
const observeOptOut = () => optOutObservations.push([settings.get_boolean('learn-usage'), settings.get_uint('history-reset-generation')]);
settings.connect('changed::learn-usage', observeOptOut);
settings.connect('changed::history-reset-generation', observeOptOut);
learn.active = false;
settle();
assert(!settings.get_boolean('learn-usage') && settings.get_uint('history-reset-generation') !== generation, 'learning opt-out invalidation');
assert(optOutObservations.length > 0 && optOutObservations.every(([enabled, resetGeneration]) => !enabled && resetGeneration !== generation), 'opt-out publishes both privacy settings atomically');
const generationAfterOptOut = settings.get_uint('history-reset-generation');
learn.active = true;
learn.active = false;
settle();
assert(!settings.get_boolean('learn-usage') && settings.get_uint('history-reset-generation') !== generationAfterOptOut, 'rapid opt-in then opt-out ends with invalidated history');
const secondWindow = new Adw.PreferencesWindow();
fillPreferences(secondWindow, settings, t);
secondWindow.present();
settle();
const secondLearn = required([...walk(secondWindow)].find((widget): widget is Adw.SwitchRow => widget instanceof Adw.SwitchRow && widget.title === t('Learn from app usage')), 'second learning row');
assert(!secondLearn.active, 'second preferences window starts synchronized');
settings.set_boolean('learn-usage', true);
settle();
assert(learn.active && secondLearn.active, 'external learning setting synchronizes across preferences windows');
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
secondWindow.close();
window.close();
settle();
settings.set_boolean('learn-usage', false);
settle();
assert(learn.active && secondLearn.active, 'closed preferences windows disconnect settings handlers');
// Exercise UI failures with a settings facade that simulates lockdown. GSettings
// has no public API to make a memory-backend key non-writable.
const failureWindow = new Adw.PreferencesWindow();
settings.set_boolean('learn-usage', true);
class LockedSettings extends Gio.Settings {
    override is_writable(key: string): boolean {
        return key === 'recommendation-count' || key === 'use-time-context' || key === 'use-app-context' || key === 'use-notifications' || key === 'excluded-apps';
    }
}
const lockedSettings = new LockedSettings({settings_schema: settings.settings_schema, path: settings.path});
fillPreferences(failureWindow, lockedSettings, t);
failureWindow.present();
settle();
const failedLearn = required([...walk(failureWindow)].find((widget): widget is Adw.SwitchRow => widget instanceof Adw.SwitchRow && widget.title === t('Learn from app usage')), 'failure test learning row');
failedLearn.active = false;
settle();
assert(failedLearn.active && failedLearn.subtitle === t('Could not update learning privacy settings. Check that the settings are writable and try again.'), 'learning write failure restores switch and reports localized error');
const failedReset = required([...walk(failureWindow)].find((widget): widget is Adw.ActionRow => widget instanceof Adw.ActionRow && widget.title === t('Clear learned history')), 'failure test clear row');
const failedButton = required([...walk(failedReset)].find((widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === t('Clear')), 'failure test reset button');
failedButton.emit('clicked');
assert(failedReset.subtitle === t('Could not clear learned history. Check that the settings are writable and try again.'), 'clear write failure reports localized error');
failureWindow.close();
settle();
class FailedSetterSettings extends Gio.Settings {
    override set_boolean(key: string, value: boolean): boolean {
        return key === 'learn-usage' ? false : super.set_boolean(key, value);
    }
    override set_uint(key: string, value: number): boolean {
        return key === 'history-reset-generation' ? false : super.set_uint(key, value);
    }
}
settings.set_boolean('learn-usage', false);
const failedSetterWindow = new Adw.PreferencesWindow();
fillPreferences(failedSetterWindow, new FailedSetterSettings({settings_schema: settings.settings_schema, path: settings.path}), t);
failedSetterWindow.present();
settle();
const failedSetterLearn = required([...walk(failedSetterWindow)].find((widget): widget is Adw.SwitchRow => widget instanceof Adw.SwitchRow && widget.title === t('Learn from app usage')), 'failed setter learning row');
failedSetterLearn.active = true;
settle();
assert(!failedSetterLearn.active && failedSetterLearn.subtitle === t('Could not update learning privacy settings. Check that the settings are writable and try again.'), 'failed learning setter restores switch and reports localized error');
const failedSetterReset = required([...walk(failedSetterWindow)].find((widget): widget is Adw.ActionRow => widget instanceof Adw.ActionRow && widget.title === t('Clear learned history')), 'failed setter clear row');
required([...walk(failedSetterReset)].find((widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === t('Clear')), 'failed setter reset button').emit('clicked');
assert(failedSetterReset.subtitle === t('Could not clear learned history. Check that the settings are writable and try again.'), 'failed clear setter reports localized error');
failedSetterWindow.close();
settle();
print(translated ? 'DASH_SUGGESTIONS_TRANSLATION_OK' : 'DASH_SUGGESTIONS_PREFS_OK');
