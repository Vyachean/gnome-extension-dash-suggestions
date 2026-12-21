// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';

export function required<T>(value: T | null | undefined, description: string): T {
    if (value === null || value === undefined) throw new Error(description);
    return value;
}

export function assert(condition: unknown, message: string): void {
    if (!condition) throw new Error(message);
}

export function method<T, K extends keyof T>(target: T, key: K): T[K] {
    return target[key];
}

// The generated enum still uses pre-51 names; verify the actual exports.
function stateValue(key: string): number {
    const value: unknown = Reflect.get(ExtensionState, key);
    if (typeof value !== 'number') throw new Error('missing GNOME 51 extension state: ' + key);
    return value;
}

export const ACTIVE = stateValue('ACTIVE');
const QUEUE = '_queueRedisplay';
const MENU = '_menu';
const TOGGLE = '_toggleFavoriteItem';
export const INACTIVE = stateValue('INACTIVE');

export function extension() {
    return required(Main.extensionManager.lookup('dash-suggestions@vyachean.github.io'), 'extension missing');
}

export function extensionSettings(): Gio.Settings {
    const ext = extension();
    const state: unknown = ext.stateObj;
    if (typeof state !== 'object' || state === null || !('getSettings' in state) || typeof state.getSettings !== 'function')
        throw new Error('missing extension settings accessor');
    const settings: unknown = Reflect.apply(state.getSettings, state, []);
    if (!(settings instanceof Gio.Settings)) throw new Error('invalid extension settings');
    return settings;
}

type NativeDash = InstanceType<typeof Dash.Dash>;
export function dash(): NativeDash {
    return Main.overview.dash;
}

export function queueRedisplay(): () => void {
    const actor = dash();
    if (!(QUEUE in actor) || typeof actor[QUEUE] !== 'function')
        throw new Error('missing native queue hook');
    // The generated private method type is unknown. Capture the exact
    // reference for restoration checks, not a bound copy.
    return method(actor, QUEUE);
}

export function actorProperty(value: object, key: string) {
    const property: unknown = Reflect.get(value, key);
    if (!(property instanceof Clutter.Actor)) throw new Error('missing actor: ' + key);
    return property;
}

type NativeIcon = InstanceType<typeof Dash.DashIcon>;
export function iconEntries(): {id: string; icon: NativeIcon}[] {
    const entries: {id: string; icon: NativeIcon}[] = [];
    for (const actor of actorProperty(dash(), '_box').get_children()) {
        if ('animatingOut' in actor && actor.animatingOut) continue;
        if (!(actor instanceof Dash.DashItemContainer) || !('child' in actor) || !(actor.child instanceof Dash.DashIcon)) continue;
        const icon = actor.child;
        const app = Dash.Dash.getAppFromSource(icon);
        if (app instanceof Shell.App) entries.push({id: app.get_id(), icon});
    }
    return entries;
}

export function ids(): string[] {
    return iconEntries().map(entry => entry.id);
}

export function iconFor(id: string): NativeIcon {
    return required(iconEntries().find(entry => entry.id === id), 'missing icon: ' + id).icon;
}

export function textureGeometry(icon: NativeIcon): {left: number; width: number} {
    if (!('icon' in icon) || typeof icon.icon !== 'object' || icon.icon === null)
        throw new Error('missing native base icon');
    const texture = actorProperty(icon.icon, 'icon');
    const [left] = texture.get_transformed_position();
    const [width] = texture.get_transformed_size();
    return {left, width};
}

interface Menu {
    readonly isOpen: boolean;
    close(): void;
    readonly [TOGGLE]: {readonly visible: boolean; activate(event: null): void};
  // oxlint-disable-next-line eslint/no-underscore-dangle
  _getMenuItems(): unknown[];
}

interface MenuContainer {
  // oxlint-disable-next-line eslint/no-underscore-dangle
  _getMenuItems(): unknown[];
}

function isMenuContainer(value: unknown): value is MenuContainer {
    // oxlint-disable-next-line eslint/no-underscore-dangle
    return typeof value === 'object' && value !== null &&
        // oxlint-disable-next-line eslint/no-underscore-dangle
        '_getMenuItems' in value &&
        // oxlint-disable-next-line eslint/no-underscore-dangle
        typeof value._getMenuItems === 'function';
}

function menuItems(menu: MenuContainer): unknown[] {
    const items: unknown[] = [];
    // oxlint-disable-next-line eslint/no-underscore-dangle
    for (const item of menu._getMenuItems()) {
        items.push(item);
        if (isMenuContainer(item))
            items.push(...menuItems(item));
    }
    return items;
}

function isMenu(value: unknown): value is Menu {
    if (typeof value !== 'object' || value === null || !('isOpen' in value) || typeof value.isOpen !== 'boolean' ||
        !('close' in value) || typeof value.close !== 'function' || !('_toggleFavoriteItem' in value)) return false;
    const item = value[TOGGLE];
    return typeof item === 'object' && item !== null && 'visible' in item && typeof item.visible === 'boolean' &&
        'activate' in item && typeof item.activate === 'function';
}

export function favoriteAction(menu: Menu) { return menu[TOGGLE]; }

interface NeverRecommendMenuItem {
    readonly label: { readonly text: string };
    activate(event: null): void;
}

function isNeverRecommendMenuItem(value: unknown): value is NeverRecommendMenuItem {
    if (typeof value !== 'object' || value === null || !('label' in value) ||
        typeof value.label !== 'object' || value.label === null || !('text' in value.label) ||
        typeof value.label.text !== 'string' || value.label.text !== 'Never recommend' ||
        !('activate' in value)) return false;
    return typeof value.activate === 'function';
}

export function neverRecommendAction(menu: Menu): NeverRecommendMenuItem {
    // The extension adds the action through a PopupMenuSection, so inspect its
    // real child items as well as the native menu's top-level items.
    const item = menuItems(menu).find((candidate) => typeof candidate === 'object' && candidate !== null &&
        'label' in candidate && typeof candidate.label === 'object' && candidate.label !== null &&
        'text' in candidate.label && candidate.label.text === 'Never recommend');
    if (!isNeverRecommendMenuItem(item)) throw new Error('missing Never recommend action');
    return item;
}

export function neverRecommendActions(menu: Menu): unknown[] {
    return menuItems(menu).filter((candidate) => typeof candidate === 'object' && candidate !== null &&
        'label' in candidate && typeof candidate.label === 'object' && candidate.label !== null &&
        'text' in candidate.label && candidate.label.text === 'Never recommend');
}

export function openMenu(icon: NativeIcon): Menu {
    if (!('popupMenu' in icon) || typeof icon.popupMenu !== 'function') throw new Error('missing native menu action');
    icon.popupMenu();
    if (!(MENU in icon) || !isMenu(icon[MENU])) throw new Error('missing native menu');
    return icon[MENU];
}

interface Favorites {
    getFavoriteMap(): Record<string, Shell.App>;
    getFavorites(): Shell.App[];
    reload(): void;
    isFavorite(id: string): boolean;
    removeFavorite(id: string): void;
}
function isFavorites(value: unknown): value is Favorites {
    return typeof value === 'object' && value !== null &&
        'getFavoriteMap' in value && typeof value.getFavoriteMap === 'function' &&
        'getFavorites' in value && typeof value.getFavorites === 'function' &&
        'reload' in value && typeof value.reload === 'function' &&
        'isFavorite' in value && typeof value.isFavorite === 'function' &&
        'removeFavorite' in value && typeof value.removeFavorite === 'function';
}

export function favorites(): Favorites {
    const value: unknown = AppFavorites.getAppFavorites();
    if (!isFavorites(value)) throw new Error('missing native favorites API');
    return value;
}

export async function nextOverview(predicate: () => boolean, description: string,
    until: (predicate: () => boolean, description: string) => Promise<void>): Promise<void> {
    Main.overview.hide();
    await until(() => !Main.overview.visible && !Main.overview.animationInProgress, description + ': hidden');
    await Scripting.sleep(100);
    await until(predicate, description + ': committed while hidden');
    Main.overview.show();
    await until(() => Main.overview.visible && !Main.overview.animationInProgress, description + ': shown');
    await Scripting.waitLeisure();
    await Scripting.sleep(100);
    await until(predicate, description + ': retained when shown');
}

export function markerEntries() {
    return iconEntries().map(({id, icon}) => {
        const item = required(icon.get_parent(), 'missing native item');
        const app = required(Dash.Dash.getAppFromSource(icon), 'missing native app');
        const markers = item.get_children().filter(child => child.name === 'dash-suggestions-marker');
        assert(markers.length <= 1, 'duplicate recommendation marker');
        const marker = markers[0];
        if (marker !== undefined && !(marker instanceof St.Widget)) throw new Error('invalid recommendation marker');
        return {id, icon, item, app, marker};
    });
}

export function assertMarkerSize(item: Clutter.Actor, marker: St.Widget): void {
    const preferred = item.get_preferred_size();
    marker.hide();
    try {
        assert(JSON.stringify(item.get_preferred_size()) === JSON.stringify(preferred),
            'marker changes native item preferred size');
    } finally {
        marker.show();
    }
}

// Emit the native tracker signals, not a mocked Overview method. This
// exercises the Shell's gesture state machine, not physical input hardware.
export function overviewSwipeTracker(): {
    emit(signal: 'begin' | 'update', value: number): void;
    emit(signal: 'end', duration: number, progress: number): void;
} {
    const tracker: unknown = Reflect.get(Main.overview, '_swipeTracker');
    if (!(tracker instanceof GObject.Object)) throw new Error('missing native Overview swipe tracker');
    return {
        emit(signal: 'begin' | 'update' | 'end', ...args: number[]): void {
            // The GObject base declaration does not list SwipeTracker signals.
            const emit: unknown = Reflect.get(tracker, 'emit');
            if (typeof emit !== 'function') throw new Error('missing native swipe signal emitter');
            Reflect.apply(emit, tracker, [signal, ...args]);
        },
    };
}
