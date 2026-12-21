// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {ACTIVE, assert, required, method, extensionSettings, extension, favorites as nativeFavorites, dash as nativeDash, queueRedisplay, ids, iconEntries, textureGeometry, actorProperty, markerEntries, assertMarkerSize, nextOverview as commitOverview} from './native-fixture.js';
export const METRICS = {};
const UUID = 'dash-suggestions@vyachean.github.io';
const WAIT_TIMEOUT_MS = 10000;
const until = async (predicate: () => boolean, message: string, onTimeout?: () => void) => {
    const attempts = WAIT_TIMEOUT_MS / 100;
    for (let i = 0; i < attempts; i++) {
        if (predicate()) return;
        // Polling is intentionally sequential; each predicate observes new Shell state.
        // oxlint-disable-next-line eslint/no-await-in-loop
        await Scripting.sleep(100);
    }
    onTimeout?.();
    throw new Error(`DASH_SUGGESTIONS_GEOMETRY_FAIL: ${message} (timed out after ${WAIT_TIMEOUT_MS}ms)`);
};
async function waitForShellLeisure(message: string): Promise<void> {
    let settled = false;
    let failure: unknown;
    Scripting.waitLeisure().then(() => { settled = true; }, error => {
        failure = error;
        settled = true;
    });
    await until(() => settled, message);
    if (failure !== undefined)
        throw new Error(`DASH_SUGGESTIONS_GEOMETRY_FAIL: ${message}: ${failure instanceof Error
            ? failure.message : JSON.stringify(failure)}`);
}
const actorIds = new WeakMap<object, number>();
let nextActorId = 1;
function actorId(value: unknown): string | null {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return null;
    let id = actorIds.get(value);
    if (id === undefined) {
        id = nextActorId++;
        actorIds.set(value, id);
    }
    return `actor-${id}`;
}
function actorAllocation(value: unknown): number[] | null {
    return value instanceof Clutter.Actor
        ? [value.x, value.y, value.width, value.height] : null;
}
function bounds(actor: Clutter.Actor): number[] {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    return [x, y, width, height];
}
function stableBinGeometryReady(entry: ReturnType<typeof markerEntries>[number]): boolean {
    const bin = actorProperty(actorProperty(entry.icon, 'icon'), '_iconBin');
    if (!bin.is_mapped()) return false;
    const values = bounds(bin);
    const width = values[2];
    const height = values[3];
    return values.every(Number.isFinite) && width !== undefined && height !== undefined &&
        width > 0 && height > 0;
}
async function nextOverview(predicate: () => boolean, message: string): Promise<void> {
    await commitOverview(predicate, message, until);
}

function markerAtCorner(entry: ReturnType<typeof markerEntries>[number], corner: string): boolean {
    const {icon, item, marker} = entry;
    if (marker === undefined || !marker.visible) return false;
    const bin = actorProperty(actorProperty(icon, 'icon'), '_iconBin');
    const [sx, sy] = bin.get_transformed_position();
    const [sw, sh] = bin.get_transformed_size();
    const [okA, ax, ay] = item.transform_stage_point(sx, sy);
    const [okB, bx, by] = item.transform_stage_point(sx + sw, sy + sh);
    if (!okA || !okB) return false;
    const [mx, my] = marker.get_position();
    const [mw, mh] = marker.get_size();
    const inset = Math.max(1, Math.round(mw * 0.12));
    const expectedX = corner.endsWith('right') ? bx - mw - inset : ax + inset;
    const expectedY = corner.startsWith('bottom') ? by - mh - inset : ay + inset;
    return mw > 0 && mh > 0 && Math.abs(mx - expectedX) <= 1 && Math.abs(my - expectedY) <= 1;
}

function expectedMarkerSize(entry: ReturnType<typeof markerEntries>[number], percent: number): number {
    const bin = actorProperty(actorProperty(entry.icon, 'icon'), '_iconBin');
    const [width, height] = bin.get_transformed_size();
    return Math.max(8, Math.min(20, Math.min(width, height) * percent / 100));
}

function overhead(button: St.Widget, texture: Clutter.Actor): number {
    if (texture instanceof St.Widget) texture.ensure_style();
    const [, , textureWidth] = texture.get_preferred_size();
    const [, , buttonWidth] = button.get_preferred_size();
    return Math.max(0, buttonWidth - textureWidth);
}

function assertBinMatchesArtwork(entry: ReturnType<typeof markerEntries>[number]): void {
    const base = actorProperty(entry.icon, 'icon');
    const bin = actorProperty(base, '_iconBin');
    const artwork = actorProperty(base, 'icon');
    assert(bin.is_mapped(), 'icon bin is not mapped');
    const [bx, by] = bin.get_transformed_position();
    const [bw, bh] = bin.get_transformed_size();
    const [ax, ay] = artwork.get_transformed_position();
    const [aw, ah] = artwork.get_transformed_size();
    assert([bx, by, bw, bh].every(Number.isFinite), 'icon bin transform is non-finite');
    assert(bw > 0 && bh > 0, 'icon bin bounds are not positive');
    // Native artwork may not have an allocation during a child swap. Compare
    // it when Clutter has finite bounds; stable bin bounds anchor the marker.
    if ([ax, ay, aw, ah].every(Number.isFinite) && aw > 0 && ah > 0)
        assert(Math.abs(bx - ax) <= 1 && Math.abs(by - ay) <= 1 &&
            Math.abs(bw - aw) <= 1 && Math.abs(bh - ah) <= 1,
        'icon bin bounds differ from artwork bounds');
}

function geometryReadinessDiagnostic(entries: ReturnType<typeof markerEntries>): void {
    print('DASH_SUGGESTIONS_GEOMETRY_READINESS_TIMEOUT ' + JSON.stringify(entries.map(entry => {
        const base = actorProperty(entry.icon, 'icon');
        const bin = actorProperty(base, '_iconBin');
        const artwork = actorProperty(base, 'icon');
        return {
            id: entry.id,
            item: actorId(entry.item), icon: actorId(entry.icon), marker: actorId(entry.marker),
            bin: actorId(bin), artwork: actorId(artwork),
            binAllocated: bin.has_allocation(), binMapped: bin.is_mapped(),
            artworkAllocated: artwork.has_allocation(), artworkMapped: artwork.is_mapped(),
            binBounds: bounds(bin), artworkBounds: bounds(artwork),
            finiteBinBounds: bounds(bin).every(Number.isFinite),
            finiteArtworkBounds: bounds(artwork).every(Number.isFinite),
            markerVisible: entry.marker?.visible ?? null,
            markerBounds: entry.marker === undefined ? null : bounds(entry.marker),
            markerLocalBounds: entry.marker === undefined ? null : [
                ...entry.marker.get_position(), ...entry.marker.get_size()],
        };
    })));
}

async function waitForArtworkGeometry(idsToCheck: string[], label: string): Promise<void> {
    const currentEntries = () => markerEntries().filter(entry =>
        entry.marker !== undefined && idsToCheck.includes(entry.id));
    await until(() => {
        const entries = currentEntries();
        return entries.length === idsToCheck.length && entries.every(stableBinGeometryReady);
    }, label, () => geometryReadinessDiagnostic(currentEntries()));
}

export async function run() {
    print('DASH_TEST_STAGE geometry-shell-started');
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
    const oldMarkerVisibility = settings.get_boolean('show-marker');
    const oldMarkerSize = settings.get_uint('marker-size');
    const oldMarkerPosition = settings.get_string('marker-position');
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
        await waitForShellLeisure('Shell did not become idle after large-count layout');
        const unlimitedIds = ids();
        const dash = nativeDash();
        assert(pinned.every((id, i) => unlimitedIds[i] === id), 'favorites displaced');
        assert(new Set(unlimitedIds).size === unlimitedIds.length, 'duplicate icons');
        assert(unlimitedIds.slice(pinned.length).every(id => candidates.includes(id)), 'unexpected app');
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
            recommendations: unlimitedIds.length - pinned.length, iconSize: dash.iconSize,
            container: {x, w}, box: {x: boxX, w: boxWidth}, showApps: {x: showX, w: showWidth},
            maxWidth: Reflect.get(dash, '_maxWidth') as unknown, first: icons[0], last: icons.at(-1),
        }));
        assert(Number.isFinite(x + y + w + h) && w > 0 && h > 0, 'invalid dash geometry');
        assert(x >= monitor.x - 1 && x + w <= monitor.x + monitor.width + 1, 'dash overflows monitor');
        assert(unlimitedIds.length < pinned.length + candidates.length, 'all oversized candidates displayed');
        assert(icons.length === unlimitedIds.length, 'unexpected texture count');
        const smallIconIds = markerEntries().filter(entry => entry.marker !== undefined && unlimitedIds.includes(entry.id))
            .map(entry => entry.id);
        await waitForArtworkGeometry(smallIconIds, 'small-icon artwork geometry not ready');
        for (const {id, icon, item, marker} of markerEntries()) {
            assert((marker !== undefined) === candidates.includes(id), 'incorrect marker at small icon size');
            if (marker === undefined) continue;
            const measured = required(markerEntries().find(entry => entry.id === id), 'missing marker geometry entry');
            assertBinMatchesArtwork(measured);
            const base = actorProperty(icon, 'icon');
            const bin = actorProperty(base, '_iconBin');
            const [artX, artY] = bin.get_transformed_position();
            const [artW, artH] = bin.get_transformed_size();
            const [ok, localX, localY] = item.transform_stage_point(artX, artY);
            const [okRight, localRight, localBottom] = item.transform_stage_point(artX + artW, artY + artH);
            assert(ok && okRight, 'cannot map artwork bounds into item coordinates');
            const [markerX, markerY] = marker.get_position();
            const [markerW, markerH] = marker.get_size();
            print('DASH_SUGGESTIONS_MARKER_BOUNDS ' + JSON.stringify({
                id, bin: [artX, artY, artW, artH], marker: [markerX, markerY, markerW, markerH],
                markerLocalBounds: [markerX, markerY, markerX + markerW, markerY + markerH],
            }));
            assert(markerW > 0 && markerH > 0 && markerX >= localX - 1 && markerY >= localY - 1 &&
                markerX + markerW <= localRight + 1 && markerY + markerH <= localBottom + 1,
            'marker outside artwork bounds');
            assertMarkerSize(item, marker);
        }
        // Keep unlimited measurements separate, then capture the fresh
        // ordered IDs for the three-item marker fixture after redisplay settles.
        settings.set_uint('recommendation-count', 3);
        await nextOverview(() => ids().length === pinned.length + 3 &&
            pinned.every((id, i) => ids()[i] === id), 'three recommendations not visible for marker settings');
        await waitForShellLeisure('Shell did not become idle after three-item layout');
        const threeIds = ids();
        assert(threeIds.length === pinned.length + 3 && pinned.every((id, i) => threeIds[i] === id),
            'incorrect current three-item Dash IDs');
        // Record the baseline behavior for a real GNOME 51 Dash capacity
        // shrink/grow while Overview is visible. The Dash actor and its normal
        // redisplay path remain in use; retain exact order in the diagnostics.
        const originalMaxWidth = Reflect.get(dash, '_maxWidth');
        assert(typeof originalMaxWidth === 'number' && originalMaxWidth > 0, 'missing native Dash width');
        const theme = dash.get_theme_node();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        let padding = overhead(dash.showAppsButton, dash.showAppsButton.child);
        for (const {icon} of iconEntries()) {
            const texture = actorProperty(icon, 'icon');
            padding = Math.max(padding, overhead(icon, texture));
        }
        const spacing = Math.max(0, theme.get_length('spacing'));
        const displayed = new Set([...pinned, ...Shell.AppSystem.get_default().get_running().map(app => app.get_id())]).size;
        const capacityAt = (width: number): number => Math.min(3,
            Math.max(0, Math.floor((width - theme.get_horizontal_padding() + spacing) /
                (16 * scale + padding + spacing)) - displayed - 2));
        let shrinkWidth = Math.floor(originalMaxWidth);
        while (shrinkWidth > 0 && capacityAt(shrinkWidth) >= 3) shrinkWidth -= 1;
        const shrinkBudget = capacityAt(shrinkWidth);
        print('DASH_SUGGESTIONS_CAPACITY_INPUT ' + JSON.stringify({
            originalMaxWidth, shrinkWidth, displayed, iconWidth: 16 * scale, padding, spacing,
            horizontalPadding: theme.get_horizontal_padding(), resultingBudget: shrinkBudget,
        }));
        assert(shrinkWidth > 0 && shrinkBudget < 3, 'could not select a width below the current recommendation budget');
        const originalSetMaxSize = dash.setMaxSize.bind(dash);
        const originalSetMaxSizeDescriptor = Object.getOwnPropertyDescriptor(dash, 'setMaxSize');
        let maxSizeRestored = false;
        const restoreMaxSize = () => {
            if (maxSizeRestored) return;
            if (originalSetMaxSizeDescriptor === undefined)
                Reflect.deleteProperty(dash, 'setMaxSize');
            else
                Object.defineProperty(dash, 'setMaxSize', originalSetMaxSizeDescriptor);
            originalSetMaxSize(originalMaxWidth, Reflect.get(dash, '_maxHeight'));
            maxSizeRestored = true;
        };
        try {
            dash.setMaxSize = function (_width, height) {
                originalSetMaxSize(shrinkWidth, height);
            };
            dash.setMaxSize(shrinkWidth, Reflect.get(dash, '_maxHeight'));
            const nativeQueue = queueRedisplay();
            const box = actorProperty(dash, '_box');
            const queuedAt = Date.now();
            const childEvents: Array<{event: string; id: string | null; offsetMs: number}> = [];
            const itemIds = new Map(iconEntries().map(({id, icon}) => [actorId(icon.get_parent()), id]));
            const childAdded = box.connect('child-added', (_box: unknown, child: unknown) => {
                childEvents.push({event: 'child-added', id: itemIds.get(actorId(child)) ?? null,
                    offsetMs: Date.now() - queuedAt});
            });
            const childRemoved = box.connect('child-removed', (_box: unknown, child: unknown) => {
                childEvents.push({event: 'child-removed', id: itemIds.get(actorId(child)) ?? null,
                    offsetMs: Date.now() - queuedAt});
            });
            const snapshot = () => ({
                dashIds: ids(),
                icons: iconEntries().map(({id, icon}) => {
                    const labelTimeoutId: unknown = Reflect.get(icon, '_labelTimeoutId');
                    return {
                    id,
                    labelTimeoutId,
                    menuIsOpen: (() => {
                        const menu: unknown = Reflect.get(icon, '_menu');
                        return typeof menu === 'object' && menu !== null && 'isOpen' in menu
                            ? menu.isOpen : null;
                    })(),
                    };
                }),
                maxWidth: Reflect.get(dash, '_maxWidth'),
            });
            nativeQueue.call(dash);
            const queueMatchesNative = Reflect.get(dash, '_queueRedisplay') === nativeQueue;
            const snapshots: Array<{afterMs: number; state: ReturnType<typeof snapshot>}> = [];
            const snapshotAfter = async (delay: number) => {
                await Scripting.sleep(delay);
                const state = snapshot();
                snapshots.push({afterMs: Date.now() - queuedAt, state});
                print('DASH_SUGGESTIONS_GEOMETRY_SHRINK_STEP ' + JSON.stringify(
                    snapshots[snapshots.length - 1]));
            };
            await snapshotAfter(50);
            await snapshotAfter(50);
            await snapshotAfter(50);
            await until(() => ids().length < threeIds.length, 'native capacity shrink did not evict visible recommendations', () => {
                const focus = global.stage.get_key_focus();
                const hovered = iconEntries().find(({icon}) => icon.hover);
                print('DASH_SUGGESTIONS_GEOMETRY_TIMEOUT ' + JSON.stringify({
                    overviewVisible: Main.overview.visible,
                    animationInProgress: Main.overview.animationInProgress,
                    overviewGroupVisible: Main.layoutManager.overviewGroup.visible,
                    keyFocus: focus === null ? null : {
                        name: focus.name,
                        type: focus.constructor?.name,
                        inDash: (() => {
                            for (let current: Clutter.Actor | null = focus;
                                current !== null; current = current.get_parent())
                                if (current === nativeDash()) return true;
                            return false;
                        })(),
                    },
                    hoveredIcon: hovered?.id ?? null,
                    dashIds: ids(),
                    maxWidth: Reflect.get(dash, '_maxWidth'),
                    queueMatchesNative,
                    icons: snapshot().icons,
                    snapshots,
                    childEvents,
                }));
            });
            box.disconnect(childAdded);
            box.disconnect(childRemoved);
            const shrunkIds = ids();
            assert(shrunkIds.length >= pinned.length && pinned.every((id, i) => shrunkIds[i] === id),
                'capacity shrink displaced native favorites');
            assert(JSON.stringify(shrunkIds) === JSON.stringify(threeIds.filter(id => shrunkIds.includes(id))),
                'capacity shrink changed the order of retained IDs');
            restoreMaxSize();
            queueRedisplay().call(dash);
            await until(() => ids().length >= threeIds.length, 'native capacity growth did not restore baseline capacity');
            const grownVisibleIds = ids();
            assert(grownVisibleIds.length === threeIds.length &&
                pinned.every((id, i) => grownVisibleIds[i] === id), 'capacity growth did not restore count or displaced favorites');
            print('DASH_SUGGESTIONS_MEMBERSHIP ' + JSON.stringify({
                full: threeIds, shrunk: shrunkIds, grownVisible: grownVisibleIds,
            }));
        } finally {
            restoreMaxSize();
            queueRedisplay().call(dash);
        }
        const markerTargets = markerEntries().filter(entry => entry.marker !== undefined && threeIds.includes(entry.id));
        await waitForArtworkGeometry(markerTargets.map(entry => entry.id), 'three-item artwork geometry not ready');
        for (const entry of markerTargets) assertBinMatchesArtwork(entry);
        const threeIconGeometry = iconEntries().map(({id, icon}) => {
            const {left, width} = textureGeometry(icon);
            return {id, left, width, right: left + width};
        }).toSorted((a, b) => a.left - b.left);
        print('DASH_SUGGESTIONS_MARKER_DIAGNOSTIC ' + JSON.stringify({
            requestedCount: settings.get_uint('recommendation-count'), iconSize: dash.iconSize,
            maxWidth: Reflect.get(dash, '_maxWidth') as unknown,
            dashWidth: w, boxWidth, shownIds: threeIds,
            recommendationIds: threeIds.slice(pinned.length),
            markerIds: markerTargets.map(({id}) => id),
        }));
        assert(markerTargets.length === 3, 'expected three recommendation markers');
        const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
        for (const corner of corners) {
            const beforeIds = ids();
            // oxlint-disable-next-line eslint/no-await-in-loop
            settings.set_string('marker-position', corner);
            // oxlint-disable-next-line eslint/no-await-in-loop
            await until(() => markerTargets.every(entry => markerAtCorner(entry, corner)),
                'live external corner setting: ' + corner);
            assert(JSON.stringify(ids()) === JSON.stringify(beforeIds), 'corner setting changed current Dash IDs');
        }
        const beforeHideIds = ids();
        settings.set_boolean('show-marker', false);
        await until(() => markerTargets.every(({marker}) => marker === undefined || !marker.visible),
            'live external marker hide');
        assert(JSON.stringify(ids()) === JSON.stringify(beforeHideIds), 'hiding markers changed current Dash IDs');
        const beforeRestoreIds = ids();
        settings.set_boolean('show-marker', true);
        settings.set_uint('marker-size', oldMarkerSize);
        settings.set_string('marker-position', oldMarkerPosition);
        await until(() => markerTargets.every(entry => markerAtCorner(entry, oldMarkerPosition) &&
            entry.marker !== undefined && Math.abs(entry.marker.width - expectedMarkerSize(entry, oldMarkerSize)) <= 1),
            'restore marker settings');
        assert(JSON.stringify(ids()) === JSON.stringify(beforeRestoreIds), 'restoring marker settings changed current Dash IDs');
        assert(threeIconGeometry.every(icon => Number.isFinite(icon.left + icon.width) &&
            icon.width >= 15 && icon.left >= boxX - 1 && icon.right <= boxX + boxWidth + 1),
        'app icon clipped or smaller than native minimum');
        assert(threeIconGeometry.every((icon, i) => i === 0 || icon.left >= required(threeIconGeometry[i - 1], 'missing previous icon').right - 1), 'app icons overlap');
        assert(showWidth > 0 && showX >= monitor.x - 1 && showX + showWidth <= monitor.x + monitor.width + 1,
            'Show Apps outside monitor');
        assert(JSON.stringify(global.settings.get_strv('favorite-apps')) === JSON.stringify(pinned), 'favorites mutated');
        assert(markerTargets.length === 3, 'expected markers after restoring requested count');
        const beforeSmallIds = ids();
        settings.set_uint('marker-size', 10);
        await until(() => markerTargets.every(entry => entry.marker !== undefined &&
            Math.abs(entry.marker.width - expectedMarkerSize(entry, 10)) <= 1),
            'live external small marker size setting');
        assert(JSON.stringify(ids()) === JSON.stringify(beforeSmallIds), 'small marker size changed current Dash IDs');
        const smallMarkerSizes = markerTargets.map(({marker}) => marker?.width ?? 0);
        const beforeLargeIds = ids();
        settings.set_uint('marker-size', 30);
        await until(() => markerTargets.every(({marker}, index) => {
            const target = required(markerTargets[index], 'missing marker size target');
            return marker !== undefined && Math.abs(marker.width - expectedMarkerSize(target, 30)) <= 1 &&
                marker.width > required(smallMarkerSizes[index], 'missing prior marker size');
        }),
            'live external marker size changed geometry');
        assert(JSON.stringify(ids()) === JSON.stringify(beforeLargeIds), 'large marker size changed current Dash IDs');
        assert(markerTargets.every(({marker}) => marker !== undefined && marker.width <= 20),
            'marker size exceeded logical clamp');
        const replacementTarget = required(markerTargets[0], 'missing artwork replacement target');
        const baseIcon = actorProperty(replacementTarget.icon, 'icon');
        const oldArtwork = actorProperty(baseIcon, 'icon');
        const oldMarker = required(replacementTarget.marker, 'missing marker before artwork replacement');
        const update: unknown = Reflect.get(baseIcon, 'update');
        if (typeof update !== 'function') throw new Error('BaseIcon update method unavailable');
        Reflect.apply(update, baseIcon, []);
        // The diagnostic showed that the fixture's direct BaseIcon.update()
        // swaps the child between Shell layout passes and can leave it
        // unallocated. Let the native overview parent unmap/remap and lay out
        // its children before asserting final artwork alignment.
        Main.overview.hide();
        await until(() => !Main.overview.visible && !replacementTarget.item.is_mapped(),
            'overview did not unmap replacement fixture');
        Main.overview.show();
        await until(() => Main.overview.visible && replacementTarget.item.is_mapped(),
            'overview did not remap replacement fixture');
        await waitForShellLeisure('Shell did not become idle after artwork replacement');
        await until(() => {
            const replacementArtwork = actorProperty(baseIcon, 'icon');
            if (replacementArtwork === oldArtwork || replacementArtwork.width <= 0 || replacementArtwork.height <= 0)
                return false;
            const current = markerEntries().find(entry => entry.id === replacementTarget.id);
            if (current === undefined || current.icon !== replacementTarget.icon || current.item !== replacementTarget.item ||
                current.marker !== oldMarker || !oldMarker.visible) return false;
            const artwork = actorProperty(current.icon, 'icon');
            if (actorProperty(artwork, 'icon') !== replacementArtwork) return false;
            if (!stableBinGeometryReady(current)) return false;
            const bin = actorProperty(artwork, '_iconBin');
            const [sx, sy] = bin.get_transformed_position();
            const [sw, sh] = bin.get_transformed_size();
            if (![sx, sy, sw, sh].every(Number.isFinite) || !(sw > 0 && sh > 0)) return false;
            const [okA, ax, ay] = current.item.transform_stage_point(sx, sy);
            const [okB, bx, by] = current.item.transform_stage_point(sx + sw, sy + sh);
            if (!okA || !okB) return false;
            const [mx, my] = oldMarker.get_position();
            const [mw, mh] = oldMarker.get_size();
            const inset = Math.max(1, Math.round(mw * 0.12));
            const corner = settings.get_string('marker-position');
            const expectedX = corner.endsWith('right') ? bx - mw - inset : ax + inset;
            const expectedY = corner.startsWith('bottom') ? by - mh - inset : ay + inset;
            return mw > 0 && mh > 0 && Math.abs(mx - expectedX) <= 1 && Math.abs(my - expectedY) <= 1;
        },
        'artwork replacement did not preserve the current marker identity', () => {
            const replacementArtwork: unknown = actorProperty(baseIcon, 'icon');
            const current = markerEntries().find(entry => entry.id === replacementTarget.id);
            const currentIcon: unknown = current?.icon ?? null;
            const currentItem: unknown = current?.item ?? null;
            const currentMarker: unknown = current?.marker ?? null;
            const iconBin: unknown = Reflect.get(baseIcon, '_iconBin');
            const binChild: unknown = iconBin !== null && typeof iconBin === 'object' && 'child' in iconBin
                ? Reflect.get(iconBin, 'child') : null;
            let actual: number[] | null = null;
            let expected: number[] | null = null;
            let artworkAllocation: number[] | null = null;
            let artworkTransform: number[] | null = null;
            let artworkVisible: boolean | null = null;
            let artworkHasAllocation: boolean | null = null;
            let artworkMapped: boolean | null = null;
            let artworkTransformFinite: boolean | null = null;
            let binAllocation: number[] | null = null;
            let binTransform: number[] | null = null;
            let binHasAllocation: boolean | null = null;
            let binMapped: boolean | null = null;
            let binTransformFinite: boolean | null = null;
            if (replacementArtwork instanceof Clutter.Actor) {
                const [sx, sy] = replacementArtwork.get_transformed_position();
                const [sw, sh] = replacementArtwork.get_transformed_size();
                artworkAllocation = [replacementArtwork.x, replacementArtwork.y,
                    replacementArtwork.width, replacementArtwork.height, sw, sh];
                artworkTransform = [sx, sy, sw, sh];
                artworkTransformFinite = [sx, sy, sw, sh].every(Number.isFinite);
                artworkVisible = replacementArtwork.is_visible();
                artworkHasAllocation = replacementArtwork.has_allocation();
                artworkMapped = replacementArtwork.is_mapped();
                if (iconBin instanceof Clutter.Actor) {
                    const [bx, by] = iconBin.get_transformed_position();
                    const [bw, bh] = iconBin.get_transformed_size();
                    binAllocation = [iconBin.x, iconBin.y, iconBin.width, iconBin.height];
                    binTransform = [bx, by, bw, bh];
                    binTransformFinite = [bx, by, bw, bh].every(Number.isFinite);
                    binHasAllocation = iconBin.has_allocation();
                    binMapped = iconBin.is_mapped();
                }
                if (iconBin instanceof Clutter.Actor && current?.item !== undefined && currentMarker instanceof Clutter.Actor) {
                    const [bx, by] = iconBin.get_transformed_position();
                    const [bw, bh] = iconBin.get_transformed_size();
                    const [okA] = current.item.transform_stage_point(bx, by);
                    const [okB, right, bottom] = current.item.transform_stage_point(bx + bw, by + bh);
                    const [okOrigin, binX, binY] = current.item.transform_stage_point(bx, by);
                    const [mx, my] = currentMarker.get_position();
                    const [mw, mh] = currentMarker.get_size();
                    actual = [mx, my];
                    if (okA && okB && okOrigin) {
                        const inset = Math.max(1, Math.round(mw * 0.12));
                        const corner = settings.get_string('marker-position');
                        expected = [corner.endsWith('right') ? right - mw - inset : binX + inset,
                            corner.startsWith('bottom') ? bottom - mh - inset : binY + inset];
                    }
                }
            }
            print('ARTWORK_REPLACEMENT_TIMEOUT ' + JSON.stringify({
                oldArtwork: actorId(oldArtwork), newArtwork: actorId(replacementArtwork),
                oldArtworkStillCurrent: oldArtwork === replacementArtwork,
                expectedItem: actorId(replacementTarget.item), currentItem: actorId(currentItem),
                expectedIcon: actorId(replacementTarget.icon), currentIcon: actorId(currentIcon),
                expectedMarker: actorId(oldMarker), currentMarker: actorId(currentMarker),
                visible: {replacementArtwork: artworkVisible,
                    marker: currentMarker instanceof Clutter.Actor ? currentMarker.visible : null},
                allocation: {artwork: artworkAllocation, item: actorAllocation(currentItem),
                    icon: actorAllocation(currentIcon), marker: actorAllocation(currentMarker), bin: binAllocation},
                hasAllocation: {artwork: artworkHasAllocation, bin: binHasAllocation},
                mapped: {artwork: artworkMapped, bin: binMapped},
                transformFinite: {artwork: artworkTransformFinite, bin: binTransformFinite},
                transformed: {artwork: artworkTransform, bin: binTransform}, actual, expected,
                bin: actorId(iconBin), binChild: actorId(binChild),
            }));
        });
        const currentTarget = required(markerEntries().find(entry => entry.id === replacementTarget.id),
            'replacement recommendation disappeared');
        assertBinMatchesArtwork(currentTarget);
        const currentBin = actorProperty(actorProperty(currentTarget.icon, 'icon'), '_iconBin');
        assert(currentBin.is_mapped(), 'replacement bin is not mapped');
        const [sx, sy] = currentBin.get_transformed_position();
        const [sw, sh] = currentBin.get_transformed_size();
        const [okA, ax, ay] = currentTarget.item.transform_stage_point(sx, sy);
        const [okB, bx, by] = currentTarget.item.transform_stage_point(sx + sw, sy + sh);
        assert(okA && okB, 'replacement artwork conversion failed');
        const [mx, my] = currentTarget.marker?.get_position() ?? [NaN, NaN];
        const [mw, mh] = currentTarget.marker?.get_size() ?? [NaN, NaN];
        const inset = Math.max(1, Math.round(mw * 0.12));
        const corner = settings.get_string('marker-position');
        const expectedX = corner.endsWith('right') ? bx - mw - inset : ax + inset;
        const expectedY = corner.startsWith('bottom') ? by - mh - inset : ay + inset;
        assert(currentTarget.marker === oldMarker && mw > 0 && mh > 0 &&
            Math.abs(mx - expectedX) <= 1 && Math.abs(my - expectedY) <= 1,
        'marker geometry did not follow replacement artwork');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !currentBin.is_mapped() && !oldMarker.is_mapped(),
            'marker did not hide when its Dash icon was unmapped');
        Main.overview.show();
        await until(() => Main.overview.visible && currentBin.is_mapped() && oldMarker.visible &&
            stableBinGeometryReady(currentTarget) && markerAtCorner(currentTarget, corner),
        'marker did not restore with allocated matching artwork after its Dash icon was remapped');
        assertBinMatchesArtwork(currentTarget);
        // notify::child queues a one-shot post-allocation update. Disable while
        // that idle is pending to exercise cleanup of the bin-owned handler.
        Reflect.apply(update, baseIcon, []);
        assert(Main.extensionManager.disableExtension(UUID), 'disable failed');
        await until(() => JSON.stringify(ids()) === JSON.stringify(pinned), 'cleanup failed');
        assert(markerEntries().every(({marker}) => marker === undefined), 'marker remained after extension cleanup');
        print('DASH_SUGGESTIONS_GEOMETRY_OK');
    } finally {
        if (Number(ext.state) === ACTIVE) Main.extensionManager.disableExtension(UUID);
        usage.get_most_used = oldUsage;
        parental.shouldShowApp = oldPolicy;
        global.settings.set_strv('favorite-apps', oldFavorites);
        favorites.reload();
        privacy.set_boolean('remember-app-usage', oldPrivacy);
        settings.set_uint('recommendation-count', oldCount);
        settings.set_boolean('show-marker', oldMarkerVisibility);
        settings.set_uint('marker-size', oldMarkerSize);
        settings.set_string('marker-position', oldMarkerPosition);
        Main.overview.hide();
    }
}
