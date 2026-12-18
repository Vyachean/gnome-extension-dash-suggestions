// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Isolated helpers for deferred-lifecycle.ts; intentionally independent of native-fixture.ts.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

export const UUID = 'dash-suggestions@vyachean.github.io';
export const PINNED = 'dash-test-pinned.desktop';
export const RECOMMENDATIONS = ['dash-test-alpha.desktop', 'dash-test-beta.desktop', 'dash-test-gamma.desktop'];
const QUEUE = '_queueRedisplay';

export function assert(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
}

export function equal(actual: readonly string[], expected: readonly string[]): boolean {
    return JSON.stringify(actual) === JSON.stringify(expected);
}

export function dash() { return Main.overview.dash; }

export function queueRedisplay(): () => void {
    const actor = dash();
    const value: unknown = Reflect.get(actor, QUEUE);
    if (typeof value !== 'function') throw new Error('native Dash queue hook unavailable');
    const callable: () => void = function (): void {
        Reflect.apply(value, actor, []);
    };
    return callable;
}

export function ids(): string[] {
    const result: string[] = [];
    const box: unknown = Reflect.get(dash(), '_box');
    if (!(box instanceof Clutter.Actor)) throw new Error('native Dash box unavailable');
    for (const child of box.get_children()) {
        if (!(child instanceof Dash.DashItemContainer) || !('child' in child) || !(child.child instanceof Dash.DashIcon)) continue;
        const app = Dash.Dash.getAppFromSource(child.child);
        if (app instanceof Shell.App && !('animatingOut' in child && child.animatingOut)) result.push(app.get_id());
    }
    return result;
}

export function dashItems(): Clutter.Actor[] {
    const box: unknown = Reflect.get(dash(), '_box');
    if (!(box instanceof Clutter.Actor)) throw new Error('native Dash box unavailable');
    return box.get_children().filter((child): child is Dash.DashItemContainer =>
        child instanceof Dash.DashItemContainer && 'child' in child && child.child instanceof Dash.DashIcon);
}

export function itemsChanged(before: readonly Clutter.Actor[]): boolean {
    const after = dashItems();
    return before.length !== after.length || before.some((item, index) => item !== after[index]);
}

export function markers(): string[] {
    const result: string[] = [];
    const box: unknown = Reflect.get(dash(), '_box');
    if (!(box instanceof Clutter.Actor)) throw new Error('native Dash box unavailable');
    for (const child of box.get_children()) {
        if (!(child instanceof Dash.DashItemContainer) || !('child' in child) || !(child.child instanceof Dash.DashIcon)) continue;
        const app = Dash.Dash.getAppFromSource(child.child);
        if (app instanceof Shell.App && child.get_children().some(actor => actor.name === 'dash-suggestions-marker'))
            result.push(app.get_id());
    }
    return result;
}

export function settings(): Gio.Settings {
    const ext = Main.extensionManager.lookup(UUID);
    if (ext === null || typeof ext.stateObj !== 'object' || ext.stateObj === null ||
        !('getSettings' in ext.stateObj) || typeof ext.stateObj.getSettings !== 'function')
        throw new Error('extension settings unavailable');
    const getSettings: unknown = Reflect.get(ext.stateObj, 'getSettings');
    if (typeof getSettings !== 'function') throw new Error('extension settings unavailable');
    const value: unknown = Reflect.apply(getSettings, ext.stateObj, []);
    if (!(value instanceof Gio.Settings)) throw new Error('invalid extension settings');
    return value;
}

interface Favorites {
    reload(): void;
}

export function favorites(): Favorites {
    const value: unknown = AppFavorites.getAppFavorites();
    if (typeof value !== 'object' || value === null)
        throw new Error('native favorites API unavailable');
    const reload: unknown = Reflect.get(value, 'reload');
    if (typeof reload !== 'function') throw new Error('native favorites API unavailable');
    const callableReload: (...args: never[]) => unknown = function (...args: never[]): unknown {
        return Reflect.apply(reload, value, args);
    };
    const callable: Favorites = {
        reload(): void {
            Reflect.apply(callableReload, value, []);
        },
    };
    return callable;
}

export async function until(predicate: () => boolean, message: string): Promise<void> {
    for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        // Poll sequentially so the next predicate sees updated Shell state.
        // oxlint-disable-next-line eslint/no-await-in-loop
        await Scripting.sleep(100);
    }
    throw new Error(message);
}

export function nativeAppIds(): string[] {
    return global.settings.get_strv('favorite-apps');
}

