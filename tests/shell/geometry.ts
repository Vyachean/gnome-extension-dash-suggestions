// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {ACTIVE, assert, required, method, extensionSettings, extension, favorites as nativeFavorites, dash as nativeDash, ids, iconEntries, textureGeometry, actorProperty, markerEntries, assertMarkerSize, nextOverview as commitOverview} from './native-fixture.js';
export const METRICS = {};
const UUID = 'dash-suggestions@vyachean.github.io';
const until = async (predicate: () => boolean, message: string) => {
    for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        // Polling is intentionally sequential; each predicate observes new Shell state.
        // oxlint-disable-next-line eslint/no-await-in-loop
        await Scripting.sleep(100);
    }
    throw new Error(message);
};
async function nextOverview(predicate: () => boolean, message: string): Promise<void> {
    await commitOverview(predicate, message, until);
}

export async function run() {
    const ext = extension();
    await until(() => Number(ext.state) === ACTIVE, 'extension not active');
    const monitor = required(Main.layoutManager.primaryMonitor, 'no primary monitor');
    assert(monitor?.width === 800 && monitor.height === 600, 'unexpected virtual monitor geometry');
    const favorites = nativeFavorites();
    const system = Shell.AppSystem.get_default();
    const usage = Shell.AppUsage.get_default();
    const parental = ParentalControls.getDefault();
    const settings = extensionSettings();
    const privacy = new Gio.Settings({schema_id: 'org.gnome.desktop.privacy'});
    const pinned = Array.from({length: 6}, (_, i) => 'dash-geometry-' + i + '.desktop');
    const candidates = Array.from({length: 80}, (_, i) => 'dash-geometry-' + (i + 6) + '.desktop');
    const apps = [...pinned, ...candidates].map(id => required(system.lookup_app(id), 'missing fixture app: ' + id));
    assert(apps.every(Boolean), 'missing geometry fixture apps');
    const oldUsage = method(usage, 'get_most_used');
    const oldPolicy = method(parental, 'shouldShowApp');
    const oldFavorites = global.settings.get_strv('favorite-apps');
    const oldPrivacy = privacy.get_boolean('remember-app-usage');
    const oldCount = settings.get_uint('recommendation-count');
    try {
        usage.get_most_used = () => apps;
        parental.shouldShowApp = info => info.should_show();
        privacy.set_boolean('remember-app-usage', true);
        global.settings.set_strv('favorite-apps', pinned);
        favorites.reload();
        settings.set_uint('recommendation-count', 3);
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview not shown');
        await nextOverview(() => ids().length === pinned.length + 3 &&
            pinned.every((id, i) => ids()[i] === id), 'three recommendations not visible');
        settings.set_uint('recommendation-count', 4294967295);
        await Scripting.sleep(300);
        assert(ids().length === pinned.length + 3, 'count expansion changed visible Dash');
        await nextOverview(() => ids().length > pinned.length + 3, 'large count did not expand');
        await Scripting.waitLeisure();
        const shown = ids();
        const dash = nativeDash();
        assert(pinned.every((id, i) => shown[i] === id), 'favorites displaced');
        assert(new Set(shown).size === shown.length, 'duplicate icons');
        assert(shown.slice(pinned.length).every(id => candidates.includes(id)), 'unexpected app');
        assert(dash.iconSize >= 16, 'below native minimum icon size');
        // GNOME chooses icon sizes. Only clamp the number if the minimum
        // size would otherwise overflow; 80 candidates exceed even a
        // padding-free 800px monitor at 16px per icon.
        const [x, y] = actorProperty(dash, '_dashContainer').get_transformed_position();
        const [w, h] = actorProperty(dash, '_dashContainer').get_transformed_size();
        const [boxX] = actorProperty(dash, '_box').get_transformed_position();
        const [boxWidth] = actorProperty(dash, '_box').get_transformed_size();
        const [showX] = actorProperty(dash, '_showAppsIcon').get_transformed_position();
        const [showWidth] = actorProperty(dash, '_showAppsIcon').get_transformed_size();
        const icons = iconEntries().map(({id, icon}) => {
                const {left, width} = textureGeometry(icon);
                return {id, left, width, right: left + width};
            }).toSorted((a, b) => a.left - b.left);
        print('DASH_SUGGESTIONS_GEOMETRY ' + JSON.stringify({
            monitor: [monitor.width, monitor.height], pinned: pinned.length,
            recommendations: shown.length - pinned.length, iconSize: dash.iconSize,
            container: {x, w}, box: {x: boxX, w: boxWidth}, showApps: {x: showX, w: showWidth},
            maxWidth: Reflect.get(dash, '_maxWidth') as unknown, first: icons[0], last: icons.at(-1),
        }));
        assert(Number.isFinite(x + y + w + h) && w > 0 && h > 0, 'invalid dash geometry');
        assert(x >= monitor.x - 1 && x + w <= monitor.x + monitor.width + 1, 'dash overflows monitor');
        assert(shown.length < pinned.length + candidates.length, 'all oversized candidates displayed');
        assert(icons.length === shown.length, 'unexpected texture count');
        for (const {id, item, marker} of markerEntries()) {
            assert((marker !== undefined) === candidates.includes(id), 'incorrect marker at small icon size');
            if (marker === undefined) continue;
            const [left, top] = marker.get_transformed_position();
            const [width, height] = marker.get_transformed_size();
            const [itemX, itemY] = item.get_transformed_position();
            const [itemW, itemH] = item.get_transformed_size();
            assert(width > 0 && height > 0 && left >= itemX - 1 && top >= itemY - 1 &&
                left + width <= itemX + itemW + 1 && top + height <= itemY + itemH + 1,
            'marker clipped or outside native item');
            assertMarkerSize(item, marker);
        }
        assert(icons.every(icon => Number.isFinite(icon.left + icon.width) &&
            icon.width >= 15 && icon.left >= boxX - 1 && icon.right <= boxX + boxWidth + 1),
        'app icon clipped or smaller than native minimum');
        assert(icons.every((icon, i) => i === 0 || icon.left >= required(icons[i - 1], 'missing previous icon').right - 1), 'app icons overlap');
        assert(showWidth > 0 && showX >= monitor.x - 1 && showX + showWidth <= monitor.x + monitor.width + 1,
            'Show Apps outside monitor');
        assert(JSON.stringify(global.settings.get_strv('favorite-apps')) === JSON.stringify(pinned), 'favorites mutated');
        settings.set_uint('recommendation-count', 3);
        await nextOverview(() => ids().length === pinned.length + 3, 'requested count restore failed');
        assert(Main.extensionManager.disableExtension(UUID), 'disable failed');
        await until(() => JSON.stringify(ids()) === JSON.stringify(pinned), 'cleanup failed');
        print('DASH_SUGGESTIONS_GEOMETRY_OK');
    } finally {
        if (Number(ext.state) === ACTIVE) Main.extensionManager.disableExtension(UUID);
        usage.get_most_used = oldUsage;
        parental.shouldShowApp = oldPolicy;
        global.settings.set_strv('favorite-apps', oldFavorites);
        favorites.reload();
        privacy.set_boolean('remember-app-usage', oldPrivacy);
        settings.set_uint('recommendation-count', oldCount);
        Main.overview.hide();
    }
}
