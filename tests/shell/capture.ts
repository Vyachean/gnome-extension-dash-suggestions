// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Produces rendered captures from the real packaged extension in GNOME Shell.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import {ACTIVE, assert, required, iconEntries, markerEntries, actorProperty, extensionSettings, extension, openMenu, neverRecommendAction} from './native-fixture.js';

const directory = required(GLib.getenv('DASH_SCREENSHOT_DIR'), 'DASH_SCREENSHOT_DIR is required');
const desktop = Gio.Settings.new('org.gnome.desktop.interface');
const originalColorScheme = desktop.get_string('color-scheme');
const usage = Shell.AppUsage.get_default();
const appSystem = Shell.AppSystem.get_default();
const UUID = 'dash-suggestions@vyachean.github.io';

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (predicate()) return;
        // oxlint-disable-next-line eslint/no-await-in-loop
        await Scripting.sleep(100);
    }
    throw new Error('Timed out waiting for ' + label);
}

async function saveStage(name: string): Promise<void> {
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, name]));
    const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    const screenshot = Shell.Screenshot.new();
    try {
        const width = Math.ceil(global.stage.get_width());
        const height = Math.ceil(global.stage.get_height());
        await screenshot.screenshot_area(0, 0, width, height, stream);
        if (!stream.close(null)) throw new Error('Could not close screenshot stream');
        const size = file.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size();
        assert(size > 1024, 'Rendered capture is empty: ' + name);
        print('DASH_SCREENSHOT_CAPTURED ' + name + ' ' + size);
    } catch (error) {
        stream.close(null);
        throw new Error('Shell rendered-stage capture failed for ' + name + ': ' + String(error), {cause: error});
    }
}

async function saveDash(name: string, menuActor: { get_transformed_position(): [number, number]; get_transformed_size(): [number, number] }): Promise<void> {
    const textures = markerEntries().map(({icon}) => actorProperty(icon.icon, 'icon'));
    assert(textures.length === 4, 'Expected four visible screenshot icons');
    const boxes = textures.map(texture => {
        const [x, y] = texture.get_transformed_position();
        const [width, height] = texture.get_transformed_size();
        return {x, y, width, height};
    });
    const [menuX, menuY] = menuActor.get_transformed_position();
    const [menuWidth, menuHeight] = menuActor.get_transformed_size();
    const all = [...boxes, {x: menuX, y: menuY, width: menuWidth, height: menuHeight}];
    const left = Math.floor(Math.min(...all.map(box => box.x)) - 12);
    const top = Math.floor(Math.min(...all.map(box => box.y)) - 12);
    const right = Math.ceil(Math.max(...all.map(box => box.x + box.width)) + 12);
    const bottom = Math.ceil(Math.max(...all.map(box => box.y + box.height)) + 12);
    const bounds = {x: left, y: top, width: right - left, height: bottom - top};
    assert(bounds.width > 100 && bounds.height > 30, 'Dash icon content is not rendered at expected size');
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, name]));
    const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    const screenshot = Shell.Screenshot.new();
    await screenshot.screenshot_area(bounds.x, bounds.y, bounds.width, bounds.height, stream);
    if (!stream.close(null)) throw new Error('Could not close Dash screenshot stream');
    assert(file.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size() > 1024,
        'Dash capture is empty: ' + name);
    print('DASH_SCREENSHOT_CAPTURED ' + name + ' icon-content ' + bounds.width + 'x' + bounds.height);
}

async function savePreferences(name: string): Promise<void> {
    let rect: ReturnType<Meta.Window['get_frame_rect']> | null = null;
    for (let attempt = 0; attempt < 300; attempt++) {
        const windowActor = global.get_window_actors().find(candidate =>
            candidate.meta_window instanceof Meta.Window &&
            candidate.meta_window.get_title() === 'Dash Suggestions Preferences' && candidate.is_mapped());
        if (windowActor) {
            const preferencesWindow = windowActor.meta_window;
            if (preferencesWindow instanceof Meta.Window) {
                const frame = preferencesWindow.get_frame_rect();
                const stageWidth = global.stage.get_width();
                const stageHeight = global.stage.get_height();
                if (frame.width >= 500 && frame.height >= 400 && frame.x >= 0 && frame.y >= 0 &&
                    frame.x + frame.width <= stageWidth && frame.y + frame.height <= stageHeight) {
                    rect = frame;
                    break;
                }
            }
        }
        // The separate GTK process can take time to map and negotiate its final size.
        // oxlint-disable-next-line eslint/no-await-in-loop
        await Scripting.sleep(100);
    }
    const frame = required(rect, 'Packaged GTK preferences window did not map with a capturable frame');
    // Shell login notices can briefly cover the newly mapped preferences window.
    // Let their normal timeout complete before recording the GTK surface.
    await Scripting.sleep(6000);
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, name]));
    const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    await Shell.Screenshot.new().screenshot_area(frame.x, frame.y, frame.width, frame.height, stream);
    if (!stream.close(null)) throw new Error('Could not close preferences screenshot stream');
    assert(file.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size() > 4096,
        'Preferences capture is empty');
    print('DASH_SCREENSHOT_CAPTURED ' + name + ' ' + frame.width + 'x' + frame.height);
}

export async function run(): Promise<void> {
    const ext = extension();
    assert(ext.uuid === UUID, 'Unexpected packaged extension');
    const settings = extensionSettings();
    const ids = ['dash-test-pinned.desktop', 'dash-test-alpha.desktop', 'dash-test-beta.desktop', 'dash-test-gamma.desktop'];
    const apps = ids.map(id => appSystem.lookup_app(id));
    const requiredApps = apps.map((app, index) => required(app, 'Missing screenshot fixture: ' + ids[index]));
    const originalUsage = usage.get_most_used.bind(usage);
    const originalFavorites = global.settings.get_strv('favorite-apps');
    const originalCount = settings.get_uint('recommendation-count');
    const originalExcluded = settings.get_strv('excluded-apps');
    const originalLearn = settings.get_boolean('learn-usage');
    const originalNotify = settings.get_boolean('use-notifications');
    const originalPrivacy = Gio.Settings.new('org.gnome.desktop.privacy');
    const originalRemember = originalPrivacy.get_boolean('remember-app-usage');
    try {
        Main.extensionManager.disableExtension(UUID);
        await waitFor(() => Number(Main.extensionManager.lookup(UUID)?.state) !== ACTIVE, 'extension disable before setup');
        usage.get_most_used = () => requiredApps;
        originalPrivacy.set_boolean('remember-app-usage', true);
        settings.set_boolean('learn-usage', false);
        settings.set_boolean('use-notifications', false);
        settings.set_uint('recommendation-count', 3);
        settings.set_strv('excluded-apps', []);
        global.settings.set_strv('favorite-apps', [required(ids[0], 'Missing pinned fixture id')]);
        // Close any client fixture windows before enabling the extension or
        // entering Overview. A mapped client can otherwise remain above the
        // headless Shell scene even after the Overview transition begins.
        for (const actor of global.get_window_actors()) {
            const window = actor.meta_window;
            if (window instanceof Meta.Window) window.delete(global.get_current_time());
        }
        await waitFor(() => global.get_window_actors().length === 0, 'fixture windows closed before Overview');
        Main.extensionManager.enableExtension(UUID);
        await waitFor(() => Number(Main.extensionManager.lookup(UUID)?.state) === ACTIVE, 'extension activation');
        desktop.set_string('color-scheme', 'default');
        await Scripting.sleep(500);
        Main.overview.show();
        await waitFor(() => Main.overview.visible && !Main.overview.animationInProgress &&
            Main.overview.dash.is_mapped(), 'mapped Overview and Dash');
        await waitFor(() => iconEntries().length === 4, 'recommendation Dash icons');
        await waitFor(() => {
            const recommendations = markerEntries().filter(entry => entry.id !== ids[0]);
            return recommendations.length === 3 && recommendations.every(entry =>
                entry.marker?.visible && entry.marker.is_mapped());
        }, 'visible recommendation markers');
        await saveStage('overview.png');
        const recommended = required(iconEntries().find(entry => entry.id === ids[1]), 'Missing recommended menu fixture');
        const menu = openMenu(recommended.icon);
        assert(neverRecommendAction(menu).label.text === 'Never recommend', 'Native exclusion menu action missing');
        await Scripting.sleep(300);
        await saveDash('dash-context-menu.png', actorProperty(menu, 'actor'));
        menu.close();
        Main.overview.hide();
        desktop.set_string('color-scheme', originalColorScheme);
        await waitFor(() => !Main.overview.visible, 'Overview close');
        for (const [section, image] of [['dash', 'preferences-dash.png'], ['marker', 'preferences-marker.png'],
            ['privacy', 'preferences-privacy.png'], ['exclusions', 'preferences-exclusions.png']]) {
            const extensionPath = required(ext.dir.get_path(), 'Extension path unavailable');
            const preferences = Gio.Subprocess.new(['gjs', '-m', '/opt/dash-test/prefs-capture.js', extensionPath, required(section, 'Preferences section unavailable')],
                Gio.SubprocessFlags.NONE);
            try {
                // oxlint-disable-next-line eslint/no-await-in-loop
                await savePreferences(required(image, 'Preferences image name unavailable'));
            } finally {
                preferences.force_exit();
            }
        }
        print('DASH_SCREENSHOT_SHELL_OK');
    } finally {
        Main.overview.hide();
        desktop.set_string('color-scheme', originalColorScheme);
        Main.extensionManager.disableExtension(UUID);
        usage.get_most_used = originalUsage;
        global.settings.set_strv('favorite-apps', originalFavorites);
        settings.set_uint('recommendation-count', originalCount);
        settings.set_strv('excluded-apps', originalExcluded);
        settings.set_boolean('learn-usage', originalLearn);
        settings.set_boolean('use-notifications', originalNotify);
        originalPrivacy.set_boolean('remember-app-usage', originalRemember);
    }
}
