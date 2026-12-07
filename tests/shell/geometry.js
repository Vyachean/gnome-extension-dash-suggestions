// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
export const METRICS = {};
const UUID = 'dash-suggestions@vyachean.github.io';
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const until = async (predicate, message) => {
    for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        await Scripting.sleep(100);
    }
    throw new Error(message);
};
const ids = () => Main.overview.dash._box.get_children()
    .filter(actor => !actor.animatingOut)
    .map(actor => actor.child?._delegate?.app?.get_id()).filter(Boolean);
async function nextOverview(predicate, message) {
    Main.overview.hide();
    await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview not hidden');
    await Scripting.sleep(100);
    await until(predicate, message + ' (hidden)');
    Main.overview.show();
    await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview not shown');
    await until(predicate, message + ' (shown)');
}
export async function run() {
    const extension = Main.extensionManager.lookup(UUID);
    await until(() => extension?.state === ExtensionState.ACTIVE, 'extension not active');
    const monitor = Main.layoutManager.primaryMonitor;
    assert(monitor?.width === 800 && monitor.height === 600, 'unexpected virtual monitor geometry');
    const favorites = AppFavorites.getAppFavorites();
    const system = Shell.AppSystem.get_default();
    const usage = Shell.AppUsage.get_default();
    const parental = ParentalControls.getDefault();
    const settings = extension.stateObj.getSettings();
    const privacy = new Gio.Settings({schema_id: 'org.gnome.desktop.privacy'});
    const pinned = Array.from({length: 6}, (_, i) => 'dash-geometry-' + i + '.desktop');
    const candidates = Array.from({length: 80}, (_, i) => 'dash-geometry-' + (i + 6) + '.desktop');
    const apps = [...pinned, ...candidates].map(id => system.lookup_app(id));
    assert(apps.every(Boolean), 'missing geometry fixture apps');
    const oldUsage = usage.get_most_used;
    const oldPolicy = parental.shouldShowApp;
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
        // Ensure the initial monitor allocation is established, then commit
        // the deterministic fixture at the next hidden boundary.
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
        const dash = Main.overview.dash;
        assert(pinned.every((id, i) => shown[i] === id), 'favorites displaced');
        assert(new Set(shown).size === shown.length, 'duplicate icons');
        assert(shown.slice(pinned.length).every(id => candidates.includes(id)), 'unexpected app');
        assert(dash.iconSize >= 16, 'below native minimum icon size');
        // GNOME chooses icon sizes. Only clamp the number if the minimum
        // size would otherwise overflow; 80 candidates exceed even a
        // padding-free 800px monitor at 16px per icon.
        const [x, y] = dash._dashContainer.get_transformed_position();
        const [w, h] = dash._dashContainer.get_transformed_size();
        const [boxX] = dash._box.get_transformed_position();
        const [boxWidth] = dash._box.get_transformed_size();
        const [showX] = dash._showAppsIcon.get_transformed_position();
        const [showWidth] = dash._showAppsIcon.get_transformed_size();
        const icons = dash._box.get_children()
            .filter(actor => !actor.animatingOut && actor.child?._delegate?.app)
            .map(actor => {
                const texture = actor.child._delegate.icon.icon;
                const [left] = texture.get_transformed_position();
                const [width] = texture.get_transformed_size();
                return {id: actor.child._delegate.app.get_id(), left, width, right: left + width};
            }).sort((a, b) => a.left - b.left);
        print('DASH_SUGGESTIONS_GEOMETRY ' + JSON.stringify({
            monitor: [monitor.width, monitor.height], pinned: pinned.length,
            recommendations: shown.length - pinned.length, iconSize: dash.iconSize,
            container: {x, w}, box: {x: boxX, w: boxWidth}, showApps: {x: showX, w: showWidth},
            maxWidth: dash._maxWidth, first: icons[0], last: icons.at(-1),
        }));
        assert(Number.isFinite(x + y + w + h) && w > 0 && h > 0, 'invalid dash geometry');
        assert(x >= monitor.x - 1 && x + w <= monitor.x + monitor.width + 1, 'dash overflows monitor');
        assert(shown.length < pinned.length + candidates.length, 'all oversized candidates displayed');
        assert(icons.length === shown.length, 'unexpected texture count');
        for (const item of dash._box.get_children()) {
            if (item.animatingOut || !item.child?._delegate?.app) continue;
            const appId = item.child._delegate.app.get_id();
            const markers = item.get_children().filter(child => child.name === 'dash-suggestions-marker');
            assert(markers.length === Number(candidates.includes(appId)), 'incorrect marker at small icon size');
            if (markers.length === 0) continue;
            const marker = markers[0];
            const [left, top] = marker.get_transformed_position();
            const [width, height] = marker.get_transformed_size();
            const [itemX, itemY] = item.get_transformed_position();
            const [itemW, itemH] = item.get_transformed_size();
            assert(width > 0 && height > 0 && left >= itemX - 1 && top >= itemY - 1 &&
                left + width <= itemX + itemW + 1 && top + height <= itemY + itemH + 1,
            'marker clipped or outside native item');
            const preferred = item.get_preferred_size();
            marker.hide();
            try {
                assert(JSON.stringify(item.get_preferred_size()) === JSON.stringify(preferred),
                    'marker changes minimum-size item geometry');
            } finally {
                marker.show();
            }
        }
        assert(icons.every(icon => Number.isFinite(icon.left + icon.width) &&
            icon.width >= 15 && icon.left >= boxX - 1 && icon.right <= boxX + boxWidth + 1),
        'app icon clipped or smaller than native minimum');
        assert(icons.every((icon, i) => i === 0 || icon.left >= icons[i - 1].right - 1), 'app icons overlap');
        assert(showWidth > 0 && showX >= monitor.x - 1 && showX + showWidth <= monitor.x + monitor.width + 1,
            'Show Apps outside monitor');
        assert(JSON.stringify(global.settings.get_strv('favorite-apps')) === JSON.stringify(pinned), 'favorites mutated');
        settings.set_uint('recommendation-count', 3);
        await nextOverview(() => ids().length === pinned.length + 3, 'requested count restore failed');
        assert(Main.extensionManager.disableExtension(UUID), 'disable failed');
        await until(() => JSON.stringify(ids()) === JSON.stringify(pinned), 'cleanup failed');
        print('DASH_SUGGESTIONS_GEOMETRY_OK');
    } finally {
        if (extension.state === ExtensionState.ACTIVE) Main.extensionManager.disableExtension(UUID);
        usage.get_most_used = oldUsage;
        parental.shouldShowApp = oldPolicy;
        global.settings.set_strv('favorite-apps', oldFavorites);
        favorites.reload();
        privacy.set_boolean('remember-app-usage', oldPrivacy);
        settings.set_uint('recommendation-count', oldCount);
        Main.overview.hide();
    }
}
