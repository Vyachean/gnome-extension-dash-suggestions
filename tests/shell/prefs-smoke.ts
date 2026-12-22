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
const markerToggle = row('Show recommendation marker', Adw.SwitchRow);
const markerSize = row('Marker size', Adw.SpinRow);
const markerPosition = row('Marker position', Adw.ComboRow);
assert(markerToggle.active && markerSize.value === 20 && markerPosition.selected === 1,
    'marker preference defaults');
assert(markerSize.sensitive && markerPosition.sensitive, 'marker controls enabled by default');
markerToggle.active = false;
settle();
assert(!settings.get_boolean('show-marker') && !markerSize.sensitive && !markerPosition.sensitive,
    'hiding marker persists and disables size and position');
settings.set_boolean('show-marker', true);
settings.set_uint('marker-size', 30);
settings.set_string('marker-position', 'bottom-left');
settle();
assert(markerToggle.active && markerSize.value === 30 && markerPosition.selected === 2,
    'external marker settings synchronize with GTK controls');
markerSize.value = 10;
markerPosition.selected = 3;
settle();
assert(settings.get_uint('marker-size') === 10 && settings.get_string('marker-position') === 'bottom-right',
    'GTK marker controls persist changes');
const count = row('Number of recommendations', Adw.SpinRow);
assert(count.value === 3 && count.adjustment.upper === 32, 'bounded count editor starts at default');
settings.set_uint('recommendation-count', 100);
settle();
assert(count.value === 32 && settings.get_uint('recommendation-count') === 100, 'out-of-range stored count is displayed capped without rewriting storage');
const countWindow = new Adw.PreferencesWindow();
fillPreferences(countWindow, settings, t);
countWindow.present();
settle();
const secondCount = required([...walk(countWindow)].find((widget): widget is Adw.SpinRow => widget instanceof Adw.SpinRow && widget.title === t('Number of recommendations')), 'second recommendation count row');
assert(secondCount.value === 32 && settings.get_uint('recommendation-count') === 100, 'second editor opens capped without rewriting storage');
settings.set_uint('recommendation-count', 80);
settle();
assert(count.value === 32 && secondCount.value === 32 && settings.get_uint('recommendation-count') === 80, 'external out-of-range value synchronizes without feedback write');
count.value = 12;
settle();
assert(settings.get_uint('recommendation-count') === 12 && count.value === 12 && secondCount.value === 12, 'valid user edit synchronizes both windows and storage');
count.value = 0;
settle();
assert(settings.get_uint('recommendation-count') === 0 && secondCount.value === 0, 'zero count edit disables recommendations');
count.value = 32;
settle();
assert(settings.get_uint('recommendation-count') === 32 && secondCount.value === 32, 'editor accepts its upper bound');
settings.set_uint('recommendation-count', 100);
settle();
try {
    countWindow.close();
} finally {
    countWindow.close();
}
settle();
assert(settings.get_uint('recommendation-count') === 100, 'closing a capped count editor does not rewrite storage');
const deniedCountWindow = new Adw.PreferencesWindow();
try {
    fillPreferences(deniedCountWindow, settings, t, {
        setUint: (key, _value, write) => key === 'recommendation-count' ? false : write(),
    });
    deniedCountWindow.present();
    settle();
    const deniedCount = required([...walk(deniedCountWindow)].find((widget): widget is Adw.SpinRow => widget instanceof Adw.SpinRow && widget.title === t('Number of recommendations')), 'denied-write count row');
    deniedCount.value = 9;
    settle();
    assert(settings.get_uint('recommendation-count') === 100 && deniedCount.value === 32, 'denied count write resynchronizes without overwriting external storage');
} finally {
    deniedCountWindow.close();
}
const learn = row('Learn from app usage', Adw.SwitchRow);
assert(!learn.active, 'learning default false');
learn.active = true;
settle();
assert(settings.get_boolean('learn-usage'), 'learning opt-in');
const generation = settings.get_uint('history-reset-generation');
const optOutObservations: Array<[boolean, number]> = [];
// Read through the original settings instance while the UI applies its
// separate delayed instance, proving both instances observe one backend.
const observeOptOut = () => optOutObservations.push([settings.get_boolean('learn-usage'), settings.get_uint('history-reset-generation')]);
settings.connect('changed::learn-usage', observeOptOut);
settings.connect('changed::history-reset-generation', observeOptOut);
learn.active = false;
settle();
assert(!settings.get_boolean('learn-usage') && settings.get_uint('history-reset-generation') !== generation, 'learning opt-out invalidation');
assert(optOutObservations.length > 0 && optOutObservations.every(([enabled, resetGeneration]) => !enabled && resetGeneration !== generation), 'source settings observes delayed opt-out atomically on the shared backend');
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
for (const [title, key] of [['Time and weekday', 'use-time-context'], ['Application context', 'use-app-context'], ['Consider notifications', 'use-notifications'], ['Learn notification title associations', 'use-notification-affinity']] as const) {
    const toggle = row(title, Adw.SwitchRow);
    const before = settings.get_boolean(key);
    assert(toggle.active === before, 'initial toggle: ' + key);
    toggle.active = !before;
    settle();
    assert(settings.get_boolean(key) !== before, 'toggle writes settings: ' + key);
}
const affinity = row('Learn notification title associations', Adw.SwitchRow);
settings.set_boolean('use-notification-affinity', true);
settle();
const titleRevocation = settings.get_uint('title-key-revoke-generation');
const titleOnlyReset = settings.get_uint('history-reset-generation');
affinity.active = false;
settle();
affinity.active = true;
settle();
assert(settings.get_uint('title-key-revoke-generation') !== titleRevocation, 'affinity disable records deferred title-key revocation');
assert(settings.get_uint('history-reset-generation') === titleOnlyReset, 'affinity revocation preserves unrelated history');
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
// Inject failures through a factory for the actual delayed transaction. The
// factory keeps a real Gio.Settings object and wraps only its instance methods;
// no global Gio.Settings prototype is changed.
settings.set_boolean('learn-usage', true);
const failureWindow = new Adw.PreferencesWindow();
const setterCalls = {learn: 0, generation: 0, clear: 0};
let delayedFactoryCalls = 0;
let delayedMatchesSourceSchemaAndPath = false;
fillPreferences(failureWindow, settings, t, {
    createDelayedSettings: source => {
        delayedFactoryCalls++;
        const delayed = new Gio.Settings({settings_schema: source.settings_schema, path: source.path});
        delayedMatchesSourceSchemaAndPath = delayed.settings_schema.get_id() === source.settings_schema.get_id() &&
            delayed.path === source.path;
        delayed.delay();
        return {
            set_boolean: (key, value) => {
                if (key === 'learn-usage') {
                    setterCalls.learn++;
                    delayed.set_boolean(key, value);
                    return false;
                }
                return delayed.set_boolean(key, value);
            },
            set_uint: (key, value) => {
                if (key === 'history-reset-generation') {
                    setterCalls.generation++;
                    delayed.set_uint(key, value);
                    return false;
                }
                return delayed.set_uint(key, value);
            },
            apply: () => delayed.apply(),
            revert: () => delayed.revert(),
        };
    },
    setUint: (key, _value, write) => {
        if (key === 'history-reset-generation') {
            setterCalls.clear++;
            return false;
        }
        return write();
    },
});
failureWindow.present();
settle();
const failedLearn = required([...walk(failureWindow)].find((widget): widget is Adw.SwitchRow => widget instanceof Adw.SwitchRow && widget.title === t('Learn from app usage')), 'failure test learning row');
const failureGeneration = settings.get_uint('history-reset-generation');
failedLearn.active = false;
settle();
assert(setterCalls.learn === 1 && setterCalls.generation === 1, 'opt-out failure injection reaches both staged setters');
assert(delayedFactoryCalls === 1, 'failure injection uses the private delayed settings transaction');
assert(delayedMatchesSourceSchemaAndPath, 'delayed transaction uses the source settings schema id and path');
assert(failedLearn.active && failedLearn.subtitle === t('Could not update learning privacy settings. Check that the settings are writable and try again.'), 'learning write failure restores switch and reports localized error');
assert(settings.get_boolean('learn-usage') && settings.get_uint('history-reset-generation') === failureGeneration, 'failed staged opt-out reverts both settings');
const failedReset = required([...walk(failureWindow)].find((widget): widget is Adw.ActionRow => widget instanceof Adw.ActionRow && widget.title === t('Clear learned history')), 'failure test clear row');
const failedButton = required([...walk(failedReset)].find((widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === t('Clear')), 'failure test reset button');
failedButton.emit('clicked');
assert(setterCalls.clear === 1, 'Clear failure injection reaches its setter');
assert(settings.get_uint('history-reset-generation') === failureGeneration, 'failed Clear leaves history generation unchanged');
assert(failedReset.subtitle === t('Could not clear learned history. Check that the settings are writable and try again.'), 'clear write failure reports localized error');
failureWindow.close();
settle();
// A failure after the marker settings observer has been acquired must remove
// its page and preserve the exact setup exception.
const setupWindow = new Adw.PreferencesWindow();
const setupError = new Error('injected preferences setup failure');
let caughtSetupError: unknown;
const sentinelPage = new Adw.PreferencesPage({title: 'Existing page'});
setupWindow.add(sentinelPage);
const nativeAdd = setupWindow.add.bind(setupWindow);
const nativeRemove = setupWindow.remove.bind(setupWindow);
let failedPage: Adw.PreferencesPage | null = null;
const removedPages: Adw.PreferencesPage[] = [];
setupWindow.add = (page: Adw.PreferencesPage) => {
    nativeAdd(page);
    failedPage = page;
};
setupWindow.remove = (page: Adw.PreferencesPage) => {
    removedPages.push(page);
    nativeRemove(page);
};
try {
    try {
        fillPreferences(setupWindow, settings, t, {
            onSettingsSignal: signal => { if (signal === 'writable-changed::learn-usage') throw setupError; },
        });
    } catch (error) {
        caughtSetupError = error;
    }
    assert(caughtSetupError === setupError, 'partial setup preserves the original exception');
    setupWindow.present();
    settle();
    assert(failedPage !== null && removedPages.length === 1 && removedPages[0] === failedPage,
        'partial setup removes its exact half-added page once');
    assert(setupWindow.visible_page === sentinelPage && setupWindow.visible_page !== failedPage,
        'partial setup leaves the pre-existing page visible');
} finally {
    setupWindow.add = nativeAdd;
    setupWindow.remove = nativeRemove;
    setupWindow.close();
}

// A disconnect failure must not skip delayed revert or other observers.
const closeWindow = new Adw.PreferencesWindow();
let markerDisconnectFailed = false;
let revertReached = false;
let settingsDisconnectReached = false;
let closeFilled = false;
let closeRequestCount = 0;
let markerDisconnectAttempts = 0;
let revertCalls = 0;
let settingsDisconnectAttempts = 0;
const registeredSettingsSignals: string[] = [];
let markerPositionSignalId = 0;
const strandedMarker = { disconnect: null as (() => void) | null };
let retainedMarkerPosition: Adw.ComboRow | null = null;
const markerPositionBeforeClose = settings.get_string('marker-position');
try {
fillPreferences(closeWindow, settings, t, {
    onSettingsSignal: (signal, id) => {
        registeredSettingsSignals.push(signal);
        if (signal === 'changed::marker-position') markerPositionSignalId = id;
    },
    disconnectSettings: (_signal, disconnect) => {
        settingsDisconnectAttempts++;
        if (!markerDisconnectFailed && _signal === markerPositionSignalId) {
            markerDisconnectFailed = true;
            markerDisconnectAttempts++;
            strandedMarker.disconnect = disconnect;
            throw new Error('injected disconnect failure');
        }
        settingsDisconnectReached = true;
        disconnect();
    },
    createDelayedSettings: source => {
        const delayed = new Gio.Settings({settings_schema: source.settings_schema, path: source.path});
        delayed.delay();
        return {set_boolean: (key, value) => delayed.set_boolean(key, value), set_uint: (key, value) => delayed.set_uint(key, value), apply: () => delayed.apply(), revert: () => { revertCalls++; revertReached = true; delayed.revert(); }};
    },
});
retainedMarkerPosition = required([...walk(closeWindow)].find((widget): widget is Adw.ComboRow => widget instanceof Adw.ComboRow && widget.title === t('Marker position')), 'retained marker position row');
closeWindow.connect('close-request', () => { closeRequestCount++; return false; });
closeFilled = true;
closeWindow.present();
settle();
assert(closeWindow.get_realized(), 'close fixture is realized before native close');
closeWindow.close();
} finally {
    closeWindow.close();
}
settle();
try {
    assert(closeFilled && markerDisconnectFailed && settingsDisconnectReached && revertReached && closeRequestCount > 0,
        `close continues through disconnect failure to later cleanup (marker disconnects: ${markerDisconnectAttempts}, settings disconnects: ${settingsDisconnectAttempts}, reverts: ${revertCalls}, close requests: ${closeRequestCount})`);
    assert(registeredSettingsSignals.includes('changed::marker-position') && markerPositionSignalId > 0, 'injected failed disconnect belongs to marker position');
    assert(markerDisconnectAttempts === 1 && settingsDisconnectAttempts > 1 && revertCalls === 1, 'close and destroy retire callbacks exactly once');
    const retainedMarker = required(retainedMarkerPosition, 'retained marker position row');
    const markerIndexAfterClose = retainedMarker.selected;
    settings.set_string('marker-position', markerIndexAfterClose === 0 ? 'top-right' : 'top-left');
    settle();
    assert(retainedMarker.selected === markerIndexAfterClose, 'stranded marker settings callback cannot update the closed ComboRow');
} finally {
    settings.set_string('marker-position', markerPositionBeforeClose);
    strandedMarker.disconnect?.();
}
print('DASH_SUGGESTIONS_PREFS_LIFECYCLE_OK');
print(translated ? 'DASH_SUGGESTIONS_TRANSLATION_OK' : 'DASH_SUGGESTIONS_PREFS_OK');
