// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Runs inside the real GNOME Shell process, never shipped with the extension.
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {measurePhase} from './performance.js';
import {ACTIVE, INACTIVE, assert, required, method, extension, extensionSettings, favorites as nativeFavorites, dash as nativeDash, queueRedisplay, ids, iconFor, openMenu, favoriteAction, neverRecommendAction, neverRecommendActions, actorProperty, iconEntries, markerEntries, assertMarkerSize, overviewSwipeTracker, nextOverview as commitOverview} from './native-fixture.js';

const UUID = 'dash-suggestions@vyachean.github.io';
const id = (name: string) => 'dash-test-' + name + '.desktop';
const pinned = id('pinned');
const expected = [pinned, id('alpha'), id('beta'), id('gamma')];
export const METRICS = {};
const replacementRedisplay = function replacementRedisplay() {};

function is_controller(value: unknown): value is new (source: object) => {enable(): void; disable(): void} {
    return typeof value === 'function';
}


async function until(predicate: () => boolean, description: string) {
    for (let i = 0; i < 100; i++) {
        if (predicate())
            return;
        // Poll sequentially so the next predicate sees the updated Shell state.
        // oxlint-disable-next-line eslint/no-await-in-loop
        await Scripting.sleep(100);
    }
    throw new Error('Timed out: ' + description + '; current dash: ' + JSON.stringify(ids()));
}


function equalIds(actual: readonly string[], wanted: readonly string[]) {
    return JSON.stringify(actual) === JSON.stringify(wanted);
}

function isLearningSignal(signal: unknown): boolean {
    return signal === 'changed::learn-usage';
}

function isCallback(value: unknown): value is (...args: unknown[]) => unknown {
    return typeof value === 'function';
}

async function nextOverview(predicate: () => boolean, description: string): Promise<void> {
    await commitOverview(predicate, description, until);
}

function assertMarkers(wanted: readonly string[]): void {
    const found: string[] = [];
    for (const {id: appId, app, icon, item, marker} of markerEntries()) {
        if (marker === undefined) {
            assert(icon.accessible_name === app.get_name(), 'ordinary tooltip altered');
            continue;
        }
        found.push(appId);
        assert(!marker.reactive && !marker.can_focus, 'marker intercepts native interaction');
        assert(icon.accessible_name !== app.get_name() &&
            icon.accessible_name?.startsWith(app.get_name()), 'recommendation label absent');
        assertMarkerSize(item, marker);
    }
    assert(equalIds(found, wanted), 'incorrect recommendation markers: ' + JSON.stringify(found));
}

function state() {
    return Number(Main.extensionManager.lookup(UUID)?.state);
}

async function toggle(enabled: boolean) {
    const ok = enabled
        ? Main.extensionManager.enableExtension(UUID)
        : Main.extensionManager.disableExtension(UUID);
    assert(ok, 'Extension manager rejected toggle');
    await until(() => state() === (enabled ? ACTIVE : INACTIVE),
        'extension state: ' + enabled);
}

async function checkNativeControllerTeardown(): Promise<void> {
    assert(state() === INACTIVE, 'controller teardown fixture requires disabled extension');
    const ext = extension();
    const module: unknown = await import(ext.dir.get_child('native-dash.js').get_uri());
    const exportedController: unknown = typeof module === 'object' && module !== null
        ? Reflect.get(module, 'NativeDashController') : undefined;
    if (!is_controller(exportedController)) throw new Error('missing native Dash controller export');
    const Controller = exportedController;
    const dash = nativeDash();
    const names = ['_queueRedisplay', '_redisplay'] as const;
    const originals = names.map(name => Object.getOwnPropertyDescriptor(dash, name));
    const originalQueue = queueRedisplay();
    let queueCalls = 0;
    let markerUnsubscribed = false;
    let redisplayWasRestoredBeforeQueue = false;
    const source = {
        favorites: nativeFavorites(),
        getDisplayed: () => new Set<string>(),
        getNativeRunningOrder: () => [],
        getRequestedCount: () => 0,
        filterAllowed: (apps: readonly Shell.App[]) => apps,
        select: () => [],
        subscribe: () => () => { throw new Error('expected unsubscribe failure'); },
        exclude: () => false,
        showMarker: () => false,
        markerSize: () => 0,
        markerPosition: () => 'top-right' as const,
        markerAssetUri: '',
        subscribeMarker: () => () => { markerUnsubscribed = true; },
    };
    try {
        Reflect.set(dash, '_queueRedisplay', function() {
            queueCalls++;
            const restored = Object.getOwnPropertyDescriptor(dash, '_redisplay');
            const original = originals[1];
            redisplayWasRestoredBeforeQueue = original === undefined ? restored === undefined :
                restored !== undefined && restored.value === original.value && restored.get === original.get &&
                restored.set === original.set && restored.writable === original.writable &&
                restored.configurable === original.configurable;
            originalQueue.call(dash);
        });
        const controller = new Controller(source);
        controller.enable();
        controller.disable();
        assert(markerUnsubscribed, 'marker subscription was not retired after unsubscribe failure');
        assert(queueCalls === 1 && redisplayWasRestoredBeforeQueue,
            'native queue did not run once after redisplay restoration');

        // Repeat against a fresh installation to verify teardown leaves a slot
        // replacement made by another owner untouched.
        const preserving = new Controller(source);
        preserving.enable();
        Reflect.set(dash, '_redisplay', replacementRedisplay);
        preserving.disable();
        assert(Reflect.get(dash, '_redisplay') === replacementRedisplay, 'teardown replaced a foreign redisplay slot');
        print('DASH_TEST_NATIVE_CONTROLLER_TEARDOWN_OK');
    } finally {
        names.forEach((name, index) => {
            const descriptor = originals[index];
            if (descriptor === undefined) Reflect.deleteProperty(dash, name);
            else Object.defineProperty(dash, name, descriptor);
        });
    }
}

function is_history(value: unknown): value is Pick<typeof import('../../build/history.js'), 'UsageModel'> {
    return typeof value === 'object' && value !== null && 'UsageModel' in value && typeof value.UsageModel === 'function';
}

function is_state_history(value: unknown): value is Pick<typeof import('../../build/state-history.js'), 'notificationTitleDigest'> {
    return typeof value === 'object' && value !== null && 'notificationTitleDigest' in value && typeof value.notificationTitleDigest === 'function';
}

function is_title_key_store(value: unknown): value is Pick<typeof import('../../build/state-history.js'), 'NotificationTitleKeyStore' | 'purgeNotificationTitleKey'> {
    return typeof value === 'object' && value !== null && 'NotificationTitleKeyStore' in value && typeof value.NotificationTitleKeyStore === 'function' && 'purgeNotificationTitleKey' in value && typeof value.purgeNotificationTitleKey === 'function';
}

function is_history_format(value: unknown): value is Pick<typeof import('../../build/history-format.js'), 'encodeHistory' | 'decodeHistory' | 'HISTORY_TIMELINE_UNAVAILABLE' | 'MAX_HISTORY_BYTES'> {
    return typeof value === 'object' && value !== null && 'encodeHistory' in value && typeof value.encodeHistory === 'function' && 'decodeHistory' in value && typeof value.decodeHistory === 'function' && 'HISTORY_TIMELINE_UNAVAILABLE' in value && typeof value.HISTORY_TIMELINE_UNAVAILABLE === 'symbol' && 'MAX_HISTORY_BYTES' in value && typeof value.MAX_HISTORY_BYTES === 'number';
}

function is_history_storage(value: unknown): value is Pick<typeof import('../../build/history-storage.js'), 'HistoryStorage'> {
    return typeof value === 'object' && value !== null && 'HistoryStorage' in value && typeof value.HistoryStorage === 'function';
}

function is_history_session(value: unknown): value is Pick<typeof import('../../build/history-session.js'), 'HistorySession'> {
    return typeof value === 'object' && value !== null && 'HistorySession' in value && typeof value.HistorySession === 'function';
}

function is_gio_history_file(value: unknown): value is Pick<typeof import('../../build/gio-history-file.js'), 'GioHistoryFile'> {
    return typeof value === 'object' && value !== null && 'GioHistoryFile' in value && typeof value.GioHistoryFile === 'function';
}

function is_focus_collector(value: unknown): value is Pick<typeof import('../../build/focus-collector.js'), 'observeFocus'> {
    return typeof value === 'object' && value !== null && 'observeFocus' in value && typeof value.observeFocus === 'function';
}

function is_activation(value: unknown): value is Pick<typeof import('../../build/activation.js'), 'MIN_DWELL_MS'> {
    return typeof value === 'object' && value !== null && 'MIN_DWELL_MS' in value && typeof value.MIN_DWELL_MS === 'number';
}

function is_notification_context(value: unknown): value is Pick<typeof import('../../build/notification-context.js'), 'observeNotifications'> {
    return typeof value === 'object' && value !== null && 'observeNotifications' in value && typeof value.observeNotifications === 'function';
}

function is_observer_setup_module(value: unknown): value is Pick<typeof import('../../build/notification-context.js'), 'observeNotifications'> {
    return is_notification_context(value);
}

function checkPartialObserverSetup(module: Pick<typeof import('../../build/notification-context.js'), 'observeNotifications'>) {
    const tray = Main.messageTray;
    const overview = Main.overview;
    const trayConnect = Object.getOwnPropertyDescriptor(tray, 'connect');
    const trayDisconnect = Object.getOwnPropertyDescriptor(tray, 'disconnect');
    const overviewConnect = Object.getOwnPropertyDescriptor(overview, 'connect');
    let registrations = 0;
    let removals = 0;
    const setupFailure = new Error('fixture later registration failed');
    try {
        Reflect.set(tray, 'connect', () => ++registrations);
        Reflect.set(tray, 'disconnect', () => {
            removals++;
            if (removals === 1) throw new Error('fixture first cleanup failed');
        });
        Reflect.set(overview, 'connect', () => { throw setupFailure; });
        let caught: unknown;
        try { module.observeNotifications(() => {}); } catch (error) { caught = error; }
        assert(caught === setupFailure, 'partial observer setup did not retain the original setup error');
        assert(registrations === 2 && removals === 2,
            'partial observer setup did not attempt later cleanup after the first cleanup failed');
    } finally {
        restoreMethod(tray, 'connect', trayConnect);
        restoreMethod(tray, 'disconnect', trayDisconnect);
        restoreMethod(overview, 'connect', overviewConnect);
    }
}

function restoreMethod(target: object, name: string, descriptor: PropertyDescriptor | undefined) {
    if (descriptor === undefined) Reflect.deleteProperty(target, name);
    else Object.defineProperty(target, name, descriptor);
}

function is_shell_context(value: unknown): value is Pick<typeof import('../../build/context.js'), 'createShellSource'> {
    return typeof value === 'object' && value !== null && 'createShellSource' in value &&
        typeof value.createShellSource === 'function';
}

async function checkStorage() {
    const ext = extension();
    const stateHistoryModule: unknown = await import(ext.dir.get_child('state-history.js').get_uri());
    if (!is_state_history(stateHistoryModule)) throw new Error('missing title digest export');
    if (!is_title_key_store(stateHistoryModule)) throw new Error('missing title key store exports');
    const firstDigest = stateHistoryModule.notificationTitleDigest('test-secret', 'exact title');
    assert(firstDigest === stateHistoryModule.notificationTitleDigest('test-secret', 'exact title'), 'title digest stability');
    assert(firstDigest !== stateHistoryModule.notificationTitleDigest('test-secret', 'different title'), 'title digest separation');
    const keyStore = new stateHistoryModule.NotificationTitleKeyStore();
    const firstKeyDigest = await keyStore.digest(() => 'lifecycle title', () => true, () => {});
    assert(firstKeyDigest !== null, 'title key was not created');
    const keyPath = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_state_dir(), 'dash-suggestions', 'notification-title.key']));
    keyStore.revoke();
    assert(keyPath.query_exists(null), 'ordinary observer revocation deleted established key');
    const reenabledStore = new stateHistoryModule.NotificationTitleKeyStore();
    assert(await reenabledStore.digest(() => 'lifecycle title', () => true, () => {}) === firstKeyDigest,
        're-enabled observer did not restore usable title associations');
    reenabledStore.revoke();
    let releaseRead!: () => void;
    let readStarted!: () => void;
    const held = new Promise<void>(resolve => { releaseRead = resolve; });
    const started = new Promise<void>(resolve => { readStarted = resolve; });
    const order: string[] = [];
    let reads = 0;
    const files = {
        read: async (target: Gio.File) => {
            reads += 1;
            order.push('read');
            readStarted();
            await held;
            try { const [ok, bytes] = target.load_contents(null); return ok ? bytes : null; }
            catch { return null; }
        },
        replace: async (target: Gio.File, bytes: Uint8Array) => {
            order.push('create');
            target.replace_contents(bytes, null, false,
                Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        },
        delete: async (target: Gio.File) => { order.push('purge'); if (target.query_exists(null)) target.delete(null); },
    };
    const heldStore = new stateHistoryModule.NotificationTitleKeyStore(files);
    let revokedGetterCalls = 0;
    const stale = heldStore.digest(() => { revokedGetterCalls += 1; return 'revoked'; }, () => true, () => {});
    await started;
    heldStore.revoke();
    const purge = heldStore.reset();
    const currentStore = new stateHistoryModule.NotificationTitleKeyStore(files);
    let currentGetterCalls = 0;
    const currentOne = currentStore.digest(() => { currentGetterCalls += 1; return 'current one'; }, () => true, () => {});
    releaseRead();
    assert(await stale === null, 'revoked in-flight key read returned a title digest');
    await purge;
    assert(await currentOne !== null, 'new observer failed after ordered purge');
    const currentTwo = await currentStore.digest(() => { currentGetterCalls += 1; return 'current two'; }, () => true, () => {});
    assert(currentTwo !== null && revokedGetterCalls === 0, 'revoked title getter ran or current digest missing');
    assert(reads === 1, 'new observer reread key for each title');
    assert(order.join(',') === 'read,purge,create', 'purge/create ordering changed: ' + order.join(','));
    currentStore.revoke();
    await stateHistoryModule.purgeNotificationTitleKey();
    assert(!keyPath.query_exists(null), 'cold purge left title key on disk');
    const moduleUrl = (name: string) => ext.dir.get_child(name + '.js').get_uri();
    const historyModule: unknown = await import(moduleUrl('history'));
    if (!is_history(historyModule)) throw new Error('missing history exports');
    const {UsageModel} = historyModule;
    const history_formatModule: unknown = await import(moduleUrl('history-format'));
    if (!is_history_format(history_formatModule)) throw new Error('missing history-format exports');
    const {encodeHistory, decodeHistory, HISTORY_TIMELINE_UNAVAILABLE, MAX_HISTORY_BYTES} = history_formatModule;
    const history_storageModule: unknown = await import(moduleUrl('history-storage'));
    if (!is_history_storage(history_storageModule)) throw new Error('missing history-storage exports');
    const {HistoryStorage} = history_storageModule;
    const history_sessionModule: unknown = await import(moduleUrl('history-session'));
    if (!is_history_session(history_sessionModule)) throw new Error('missing history-session exports');
    const {HistorySession} = history_sessionModule;
    const gio_history_fileModule: unknown = await import(moduleUrl('gio-history-file'));
    if (!is_gio_history_file(gio_history_fileModule)) throw new Error('missing gio-history-file exports');
    const {GioHistoryFile} = gio_history_fileModule;
    const directory = GLib.dir_make_tmp('dash-suggestions-history-XXXXXX');
    const file = Gio.File.new_for_path(directory).get_child('history.json');
    const storage = new HistoryStorage(new GioHistoryFile(file, directory));
    const now = Date.now();
    const context = {weekday: 1, hour: 9};
    const model = new UsageModel();
    model.record('dash-test-alpha.desktop', now, context);
    const bytes = required(encodeHistory(model, 1, now), 'history encoding failed');
    try {
        assert(await storage.restore() === null, 'missing history not empty');
        await storage.save(bytes);
        const restored = decodeHistory(required(await storage.restore(), 'missing saved history'), 1, now, () => true);
        if (restored === HISTORY_TIMELINE_UNAVAILABLE) throw new Error('history timeline unexpectedly unavailable');
        assert(restored instanceof UsageModel && restored.snapshot(now, context).has('dash-test-alpha.desktop'), 'history roundtrip');
        assert(decodeHistory(required(await storage.restore(), 'missing saved history'), 2, now, () => true) === null, 'stale generation');
        const mode = file.query_info('unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null)
            .get_attribute_uint32('unix::mode');
        assert((mode & 0o077) === 0, 'history file permissions');
        await storage.save(bytes);
        await storage.reset();
        assert(await storage.restore() === null, 'reset did not delete file');
        await storage.reset();
        assert(!file.query_exists(null), 'history file resurrected');
        const first = new HistorySession(storage, () => now, () => true);
        await first.open(3);
        first.record('dash-test-alpha.desktop', now, context);
        const closing = first.close();
        const second = new HistorySession(storage, () => now, () => true);
        await second.open(3);
        await closing;
        assert(second.snapshot(now, context).has('dash-test-alpha.desktop'), 'session restore');
        await second.reset(4, false);
        assert(await storage.restore() === null, 'session reset');
        await new GioHistoryFile(file).replace(new Uint8Array(MAX_HISTORY_BYTES));
        assert(required(await storage.restore(), 'missing bounded history').length === MAX_HISTORY_BYTES, 'bounded read failed');
    } finally {
        await storage.reset();
        GLib.rmdir(directory);
    }
}

// Use actual mapped test windows and Shell.WindowTracker; no focus signal mock.
async function checkFocusCollector() {
    const ext = extension();
    const focus_collectorModule: unknown = await import(ext.dir.get_child('focus-collector.js').get_uri());
    if (!is_focus_collector(focus_collectorModule)) throw new Error('missing focus-collector exports');
    const {observeFocus} = focus_collectorModule;
    const activationModule: unknown = await import(ext.dir.get_child('activation.js').get_uri());
    if (!is_activation(activationModule)) throw new Error('missing activation exports');
    const {MIN_DWELL_MS} = activationModule;
    const tracker = Shell.WindowTracker.get_default();
    const accepted: string[] = [];
    let allowed = true;
    Main.overview.hide();
    await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    const collector = observeFocus(appId => accepted.push(appId), () => allowed, () => true);
    try {
        print('DASH_TEST_STAGE focus-create-window');
        await Scripting.createTestWindow({width: 320, height: 240});
        print('DASH_TEST_STAGE focus-wait-window');
        await Scripting.waitTestWindows();
        await until(() => tracker.focus_app !== null && global.display.focus_window !== null, 'real test window focus');
        const appId = required(tracker.focus_app, 'missing focus app').get_id();
        // Start a fresh dwell interval, then interrupt it with the overview.
        collector.reconcile();
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview interrupts dwell');
        await Scripting.sleep(MIN_DWELL_MS + 200);
        assert(accepted.length === 0, 'overview interruption learned focus');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden again');
        await until(() => tracker.focus_app?.get_id() === appId, 'focus restored');
        await until(() => accepted.length === 1, 'qualified real window focus');
        assert(accepted[0] === appId, 'wrong focus identity');
        allowed = false;
        collector.reset();
        collector.reconcile();
        await Scripting.sleep(MIN_DWELL_MS + 200);
        assert(accepted.length === 1, 'opt-out learned focus');
        print('DASH_SUGGESTIONS_FOCUS_OK');
    } finally {
        collector.dispose();
        print('DASH_TEST_STAGE focus-destroy-window');
        await Scripting.destroyTestWindows();
        await until(() => global.display.focus_window === null, 'test window removed');
    }
}

// Use actual Shell notification objects and signals; source identity is a
// fixture representing the fields exposed by the two native notification daemons.
const addNotification = (source: InstanceType<typeof MessageTray.Source>) => {
    const n = new MessageTray.Notification({
        source, title: 'Test fixture', urgency: MessageTray.Urgency.LOW,
    });
    source.addNotification(n);
    return n;
};

function callSession(busName: string, path: string, interfaceName: string, methodName: string,
    parameters: GLib.Variant, replyType: GLib.VariantType | null): Promise<GLib.Variant> {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(busName, path, interfaceName, methodName, parameters,
            replyType, Gio.DBusCallFlags.NONE, 5000, null, (connection, result) => {
                try {
                    resolve(required(connection, 'missing session bus connection').call_finish(result));
                } catch (error) {
                    reject(error);
                }
            });
    });
}

type ProbeNotification = InstanceType<typeof MessageTray.Notification>;
type ProbeSource = InstanceType<typeof MessageTray.Source> & {
    app?: Shell.App;
    notifications: ProbeNotification[];
};

function isProbeSource(source: InstanceType<typeof MessageTray.Source>): source is ProbeSource {
    return Array.isArray(Reflect.get(source, 'notifications'));
}

function privateAppId(source: object): string | null {
    const app: unknown = Reflect.get(source, '_app');
    if (typeof app !== 'object' || app === null || !('get_id' in app) || typeof app.get_id !== 'function')
        return null;
    const appId: unknown = Reflect.apply(app.get_id, app, []);
    return typeof appId === 'string' ? appId : null;
}

async function checkNotificationDbusDelivery(): Promise<void> {
    const fdoName = 'org.freedesktop.Notifications';
    const fdoPath = '/org/freedesktop/Notifications';
    const fdoInterface = 'org.freedesktop.Notifications';
    const gtkName = 'org.gtk.Notifications';
    const gtkPath = '/org/gtk/Notifications';
    const gtkInterface = 'org.gtk.Notifications';
    const gtkAppId = 'org.example.dash-test-beta';
    const fdoHints = {
        'desktop-entry': new GLib.Variant('s', 'dash-test-alpha'),
        urgency: new GLib.Variant('y', 1),
    };
    const gtkId = 'dash-synthetic-gtk';
    const gtkData = {
        title: new GLib.Variant('s', 'Synthetic GTK title'),
        body: new GLib.Variant('s', 'Synthetic GTK body'),
        priority: new GLib.Variant('s', 'normal'),
    };
    let fdoNotificationId = 0;
    let sharedFdoNotificationId = 0;
    try {
        print('DASH_TEST_STAGE notification-dbus-fdo-first-send');
        const fdoReply = (await callSession(fdoName, fdoPath, fdoInterface, 'Notify',
            new GLib.Variant('(susssasa{sv}i)', [
                'Dash synthetic FDO', 0, '', 'Synthetic FDO title', 'Synthetic FDO body', [], fdoHints, 10000,
            ]), new GLib.VariantType('(u)'))).deepUnpack();
        if (!Array.isArray(fdoReply) || typeof fdoReply[0] !== 'number')
            throw new Error('invalid FDO Notify reply');
        fdoNotificationId = fdoReply[0];
        print('DASH_TEST_STAGE notification-dbus-fdo-first-reply');

        print('DASH_TEST_STAGE notification-dbus-fdo-second-send');
        const sharedFdoReply = (await callSession(fdoName, fdoPath, fdoInterface, 'Notify',
            new GLib.Variant('(susssasa{sv}i)', [
                'Dash synthetic FDO', 0, '', 'Synthetic FDO second title', 'Synthetic FDO second body', [], fdoHints, 10000,
            ]), new GLib.VariantType('(u)'))).deepUnpack();
        if (!Array.isArray(sharedFdoReply) || typeof sharedFdoReply[0] !== 'number')
            throw new Error('invalid shared FDO Notify reply');
        sharedFdoNotificationId = sharedFdoReply[0];
        print('DASH_TEST_STAGE notification-dbus-fdo-second-reply');

        print('DASH_TEST_STAGE notification-dbus-gtk-send');
        await callSession(gtkName, gtkPath, gtkInterface, 'AddNotification',
            new GLib.Variant('(ssa{sv})', [gtkAppId, gtkId, gtkData]), null);
        print('DASH_TEST_STAGE notification-dbus-gtk-reply');
        print('DASH_TEST_STAGE notification-dbus-wait-delivery');
        await until(() => {
            const sources = Main.messageTray.getSources().filter(isProbeSource);
            return sources.some(source => source.notifications.some(notification => notification.title === 'Synthetic FDO title') &&
                source.notifications.some(notification => notification.title === 'Synthetic FDO second title')) &&
                sources.some(source => source.notifications.some(notification => notification.title === 'Synthetic GTK title'));
        }, 'synthetic D-Bus notifications delivered');

        const sources = Main.messageTray.getSources().filter(isProbeSource);
        const fdoSource = required(sources.find(source => source.notifications.some(notification => notification.title === 'Synthetic FDO title')),
            'missing synthetic FDO source');
        const sharedFdoSource = required(sources.find(source => source.notifications.some(notification => notification.title === 'Synthetic FDO second title')),
            'missing shared synthetic FDO source');
        const gtkSource = required(sources.find(source => source.notifications.some(notification => notification.title === 'Synthetic GTK title')),
            'missing synthetic GTK source');
        const fdoNotification = required(fdoSource.notifications.find(notification => notification.title === 'Synthetic FDO title'),
            'missing synthetic FDO notification');
        const sharedFdoNotification = required(fdoSource.notifications.find(notification => notification.title === 'Synthetic FDO second title'),
            'missing second synthetic FDO notification');
        const gtkNotification = required(gtkSource.notifications.find(notification => notification.title === 'Synthetic GTK title'),
            'missing synthetic GTK notification');
        const report = {
            fdo: {
                appId: fdoSource.app?.get_id() ?? null,
                sharedAppId: sharedFdoSource.app?.get_id() ?? null,
                sameSource: fdoSource === sharedFdoSource,
                sourceTitle: fdoSource.title ?? null,
                notificationTitle: fdoNotification.title ?? null,
                sharedNotificationTitle: sharedFdoNotification.title ?? null,
                urgency: fdoNotification.urgency ?? null,
                datetime: fdoNotification.datetime?.to_unix() ?? null,
                fields: Object.keys(fdoSource).toSorted(),
            },
            gtk: {
                appId: privateAppId(gtkSource),
                sourceTitle: gtkSource.title ?? null,
                notificationTitle: gtkNotification.title ?? null,
                urgency: gtkNotification.urgency ?? null,
                datetime: gtkNotification.datetime?.to_unix() ?? null,
                fields: Object.keys(gtkSource).toSorted(),
            },
            sameSenderConnection: Gio.DBus.session.get_unique_name(),
        };
        assert(report.fdo.appId === 'dash-test-alpha.desktop', 'FDO desktop-entry did not resolve app');
        assert(report.fdo.sameSource && report.fdo.sharedAppId === report.fdo.appId,
            'FDO notifications with the same desktop-entry did not share a resolved source');
        assert(report.gtk.appId === gtkAppId + '.desktop', 'GTK app_id did not resolve installed fixture app');
        assert(report.fdo.notificationTitle === 'Synthetic FDO title' &&
            report.fdo.sharedNotificationTitle === 'Synthetic FDO second title', 'FDO titles not retained');
        assert(report.gtk.notificationTitle === 'Synthetic GTK title', 'GTK title not retained');
        print('DASH_SUGGESTIONS_NOTIFICATION_DBUS ' + JSON.stringify(report));
    } finally {
        if (fdoNotificationId) {
            print('DASH_TEST_STAGE notification-dbus-close-fdo-first');
            await callSession(fdoName, fdoPath, fdoInterface, 'CloseNotification',
                new GLib.Variant('(u)', [fdoNotificationId]), null);
        }
        if (sharedFdoNotificationId) {
            print('DASH_TEST_STAGE notification-dbus-close-fdo-second');
            await callSession(fdoName, fdoPath, fdoInterface, 'CloseNotification',
                new GLib.Variant('(u)', [sharedFdoNotificationId]), null);
        }
        print('DASH_TEST_STAGE notification-dbus-remove-gtk');
        await callSession(gtkName, gtkPath, gtkInterface, 'RemoveNotification',
            new GLib.Variant('(ss)', [gtkAppId, gtkId]), null);
        print('DASH_TEST_STAGE notification-dbus-wait-cleanup');
        await until(() => !Main.messageTray.getSources().filter(isProbeSource)
            .some(source => source.notifications.some(notification =>
                notification.title === 'Synthetic FDO title' || notification.title === 'Synthetic FDO second title' ||
                notification.title === 'Synthetic GTK title')),
        'synthetic D-Bus notifications cleaned up');
    }
}

async function checkNotifications(settings: Gio.Settings, app: Shell.App) {
    await checkNotificationDbusDelivery();
    const ext = extension();
    const notification_contextModule: unknown = await import(ext.dir.get_child('notification-context.js').get_uri());
    if (!is_notification_context(notification_contextModule)) throw new Error('missing notification-context exports');
    const {observeNotifications} = notification_contextModule;
    let changes = 0;
    const observer = observeNotifications(() => changes++);
    const fdo = new MessageTray.Source({});
    const gtk = new MessageTray.Source({});
    const unknown = new MessageTray.Source({});
    Object.assign(fdo, {app});
    Object.assign(gtk, {_app: app});
    const sources = [fdo, gtk, unknown];

    try {
        for (const source of sources) Main.messageTray.add(source);
        const first = addNotification(fdo);
        const second = addNotification(gtk);
        const ignored = addNotification(unknown);
        const appId = app.get_id();
        assert(observer.snapshot(Date.now()).has(appId), 'attributed notification');
        first.acknowledged = true;
        assert(observer.snapshot(Date.now()).has(appId), 'GTK source attribution');
        second.acknowledged = true;
        assert(observer.snapshot(Date.now()).size === 0, 'acknowledged and unknown sources ignored');
        first.acknowledged = false;
        assert(observer.snapshot(Date.now()).has(appId), 'FDO source attribution');
        first.destroy();
        assert(observer.snapshot(Date.now()).size === 0, 'removed notification');
        assert(changes > 0, 'real notification signals not observed');
        observer.dispose();
        const before = changes;
        second.acknowledged = false;
        assert(changes === before && observer.snapshot(Date.now()).size === 0, 'notification listener cleanup');
        second.destroy();
        ignored.destroy();
        settings.set_boolean('use-notifications', true);
        const live = new MessageTray.Source({});
        Object.assign(live, {app});
        sources.push(live);
        Main.messageTray.add(live);
        const liveNotification = addNotification(live);
        await Scripting.sleep(300);
        assert(!ids().includes(appId), 'notification changed visible Dash');
        await nextOverview(() => ids().includes(appId), 'notification-only recommendation');
        settings.set_strv('excluded-apps', [appId]);
        await until(() => !ids().includes(appId), 'exclude notification-only candidate');
        settings.set_strv('excluded-apps', []);
        await nextOverview(() => ids().includes(appId), 'restore notification-only candidate');
        settings.set_boolean('use-notifications', false);
        await nextOverview(() => !ids().includes(appId), 'notification opt-out');
        settings.set_boolean('use-notifications', true);
        await nextOverview(() => ids().includes(appId), 'notification opt-in');
        liveNotification.destroy();
        await nextOverview(() => !ids().includes(appId), 'notification removal in Dash');
        // Hidden evidence must be committed without a second Overview cycle
        // or a native app-state/favorite update.
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'notification hidden fixture');
        const hiddenSource = new MessageTray.Source({});
        Object.assign(hiddenSource, {app});
        sources.push(hiddenSource);
        Main.messageTray.add(hiddenSource);
        const hiddenNotification = addNotification(hiddenSource);
        await until(() => ids().includes(appId), 'hidden notification committed');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'first reopen after notification');
        assert(ids().includes(appId), 'first reopen missed hidden notification');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'hidden acknowledgement fixture');
        hiddenNotification.acknowledged = true;
        await until(() => !ids().includes(appId), 'hidden acknowledgement committed');
        hiddenNotification.acknowledged = false;
        await until(() => ids().includes(appId), 'hidden unacknowledged notification committed');
        hiddenNotification.destroy();
        await until(() => !ids().includes(appId), 'hidden notification removal committed');
        const expirySource = new MessageTray.Source({});
        Object.assign(expirySource, {app});
        sources.push(expirySource);
        Main.messageTray.add(expirySource);
        // Set the timestamp near the TTL boundary rather than waiting 30 minutes.
        const expiring = new MessageTray.Notification({
            source: expirySource, title: 'Expiry fixture', urgency: MessageTray.Urgency.LOW,
            datetime: required(GLib.DateTime.new_from_unix_local(Math.floor(Date.now() / 1000) - 1800 + 5),
                'invalid expiry fixture timestamp'),
        });
        expirySource.addNotification(expiring);
        await until(() => ids().includes(appId), 'near-expiry notification committed');
        await until(() => !ids().includes(appId), 'hidden notification expired without another event');
        assert(!expiring.acknowledged, 'expiry fixture was acknowledged instead of expiring');
        expiring.destroy();
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'reopen after hidden removal');
        assert(!ids().includes(appId), 'first reopen retained removed notification');
        print('DASH_SUGGESTIONS_NOTIFICATIONS_OK');
    } finally {
        observer.dispose();
        settings.set_boolean('use-notifications', false);
        for (const source of sources) {
            if (Main.messageTray.contains(source)) Reflect.apply(method(source, 'destroy'), source, []);
        }
    }
}

async function checkLearningToDash(settings: Gio.Settings, usageReads: () => number): Promise<void> {
    const tracker = Shell.WindowTracker.get_default();
    const system = Shell.AppSystem.get_default();
    const first = 'org.gnome.DashTest.Alpha';
    const second = 'org.gnome.DashTest.Beta';
    const firstId = first + '.desktop';
    const secondId = second + '.desktop';
    assert(system.lookup_app(firstId) !== null && system.lookup_app(secondId) !== null, 'missing learning desktop fixtures');
    const processes: Gio.Subprocess[] = [];
    const file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_state_dir(), 'dash-suggestions', 'history.json']));
    try {
        settings.set_boolean('learn-usage', true);
        await toggle(true);
        await nextOverview(() => equalIds(ids(), expected), 'learning baseline');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'learning hidden');
        const qualify = async (appId: string, desktopId: string): Promise<Gio.Subprocess> => {
            const process = Gio.Subprocess.new(['gjs', '-m', '/opt/dash-test/learning-window.js', appId], Gio.SubprocessFlags.NONE);
            processes.push(process);
            await until(() => tracker.focus_app?.get_id() === desktopId, 'fixture focus: ' + desktopId);
            // Let the app-state redisplay settle before sampling usage reads.
            await Scripting.waitLeisure();
            await Scripting.sleep(300);
            const before = usageReads();
            await until(() => usageReads() > before, 'qualified activation invalidated hidden rank: ' + desktopId);
            return process;
        };
        const firstProcess = await qualify(first, firstId);
        const secondProcess = await qualify(second, secondId);
        assert(!file.query_exists(null), 'learning saved before coalescing interval');
        firstProcess.force_exit();
        secondProcess.force_exit();
        await until(() => !system.get_running().some(app => [firstId, secondId].includes(app.get_id())), 'learning fixtures stopped');
        await until(() => ids().includes(firstId) && ids().includes(secondId), 'learned applications recommended while hidden');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'learning first reopen');
        assert(ids().includes(firstId) && ids().includes(secondId), 'first reopen missed learned apps');
        settings.set_boolean('learn-usage', false);
        await nextOverview(() => equalIds(ids(), expected), 'learning opt-out restores cold start');
        await until(() => !file.query_exists(null), 'learning history removed');
        print('DASH_SUGGESTIONS_LEARNING_OK');
    } finally {
        for (const process of processes) process.force_exit();
        settings.set_boolean('learn-usage', false);
        if (state() === ACTIVE) await toggle(false);
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'restore after learning test');
        await until(() => equalIds(ids(), [pinned]), 'learning test cleanup');
    }
}

async function checkRunningOrderRegression(settings: Gio.Settings, usageReads: () => number): Promise<void> {
    const tracker = Shell.WindowTracker.get_default();
    const system = Shell.AppSystem.get_default();
    const firstId = 'org.gnome.DashTest.Alpha.desktop';
    const secondId = 'org.gnome.DashTest.Beta.desktop';
    const processes: Gio.Subprocess[] = [];
    const dash = nativeDash();
    const redisplayDescriptor = Object.getOwnPropertyDescriptor(dash, '_redisplay');
    let redisplays = 0;
    const originalRedisplay = method(dash, '_redisplay');
    const runningOrder = () => iconEntries().map(entry => entry.id)
        .filter(appId => appId === firstId || appId === secondId);
    const nativeOrder = () => system.get_running().map(app => app.get_id())
        .filter(appId => appId === firstId || appId === secondId);
    const activateRunningWindow = async (appId: string, description: string) => {
        const app = required(system.lookup_app(appId), 'missing running app ' + appId);
        const workspace = global.workspace_manager.get_active_workspace();
        const windows = app.get_windows().filter(window => {
            const actor = window.get_compositor_private<{mapped?: boolean}>();
            return actor?.mapped === true && window.showing_on_its_workspace() &&
                (window.get_workspace() === workspace || window.is_on_all_workspaces());
        });
        assert(windows.length === 1, description + ': expected one mapped fixture window for ' + appId +
            ', found ' + windows.length);
        const window = required(windows[0], 'missing fixture Meta.Window');
        const identity = () => JSON.stringify({
            appId, window: window.get_id(), title: window.get_title(),
            mapped: window.get_compositor_private<{mapped?: boolean}>()?.mapped === true,
            workspace: window.get_workspace().index(), focusedWindow: global.display.focus_window?.get_id() ?? null,
            focusedApp: tracker.focus_app?.get_id() ?? null, nativeOrder: nativeOrder(),
        });
        Main.activateWindow(window, global.get_current_time());
        try {
            await until(() => global.display.focus_window === window && tracker.focus_app?.get_id() === appId,
                description + ' actual window and app focused');
        } catch (error) {
            throw new Error(String(error) + '; activation state: ' + identity(), {cause: error});
        }
    };
    try {
        settings.set_boolean('learn-usage', true);
        Reflect.set(dash, '_redisplay', function(this: object, ...args: unknown[]) {
            redisplays++;
            Reflect.apply(originalRedisplay, this, args);
        });
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'running-order overview hidden');
        for (const appId of ['org.gnome.DashTest.Alpha', 'org.gnome.DashTest.Beta']) {
            processes.push(Gio.Subprocess.new(['gjs', '-m', '/opt/dash-test/learning-window.js', appId], Gio.SubprocessFlags.NONE));
            // The next fixture is launched only after Shell tracks this app.
            // oxlint-disable-next-line eslint/no-await-in-loop
            await until(() => tracker.focus_app?.get_id() === appId + '.desktop', 'running-order fixture focus: ' + appId);
        }
        await until(() => system.get_running().some(app => app.get_id() === firstId) &&
            system.get_running().some(app => app.get_id() === secondId), 'both regression apps running');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'disabled baseline overview shown');
        await until(() => runningOrder().length === 2, 'both regression actors displayed');
        await Scripting.waitLeisure();
        const disabledActors = runningOrder();
        const disabledMru = nativeOrder();
        assert(disabledActors.length === 2 && new Set(disabledActors).size === 2 &&
            disabledMru.length === 2 && new Set(disabledMru).size === 2, 'invalid disabled running order baseline');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'disabled baseline overview hidden');
        const disabledLeastRecent = required(disabledMru[disabledMru.length - 1], 'missing disabled least-recently-used app');
        await activateRunningWindow(disabledLeastRecent, 'disabled baseline');
        await until(() => nativeOrder()[0] === disabledLeastRecent, 'disabled baseline MRU changed');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'disabled MRU overview shown');
        await until(() => runningOrder().length === 2, 'disabled MRU actors settled');
        await Scripting.waitLeisure();
        const disabledShownActors = runningOrder();
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'disabled MRU overview hidden');
        const disabledHiddenActors = runningOrder();
        print('DASH_TEST_RUNNING_ORDER_DISABLED_BASELINE ' + JSON.stringify({
            actors: disabledActors, mru: disabledMru, focused: disabledLeastRecent,
            shownActors: disabledShownActors, hiddenActors: disabledHiddenActors,
        }));

        await toggle(true);
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'enabled running-order overview shown');
        await until(() => runningOrder().length === 2, 'enabled running actors settled');
        await Scripting.waitLeisure();
        await Scripting.sleep(1200);
        await until(() => !Main.overview.animationInProgress, 'enabled running-order transition settled');
        const settledActors = JSON.stringify(runningOrder());
        const settledMru = JSON.stringify(nativeOrder());
        const settledUsageReads = usageReads();
        await Scripting.sleep(300);
        assert(JSON.stringify(runningOrder()) === settledActors && JSON.stringify(nativeOrder()) === settledMru &&
            usageReads() === settledUsageReads, 'running actors or qualified usage changed during enabled settling window');
        const baseline: string[] = runningOrder();
        const enabledMru = nativeOrder();
        assert(baseline.length === 2 && new Set(baseline).size === 2 &&
            enabledMru.length === 2 && new Set(enabledMru).size === 2, 'invalid enabled running order baseline');
        assert(ids().includes(id('gamma')), 'gamma was not actually recommended before exclusion');
        const unchangedRecommendations = ids();
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'enabled baseline hidden before focus regression');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        // Count only the controlled acceptance window, after both native actors
        // and any qualified usage update from the launch/focus dwell have settled.
        redisplays = 0;
        const enabledLeastRecent = required(enabledMru[enabledMru.length - 1], 'missing enabled least-recently-used app');
        const beforeDwell = usageReads();
        await activateRunningWindow(enabledLeastRecent, 'enabled focus regression');
        await until(() => nativeOrder()[0] === enabledLeastRecent && enabledMru[0] !== enabledLeastRecent,
            'Shell running-app MRU changed to selected least-recently-used app');
        await until(() => usageReads() > beforeDwell, 'already-running focus qualified and rank refreshed');
        await until(() => JSON.stringify(runningOrder()) === JSON.stringify(baseline), 'running order stable after MRU refresh');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        assert(equalIds(ids(), unchangedRecommendations), 'focus refresh changed recommendation projection');
        const redisplaysAfterRank = redisplays;
        assert(redisplaysAfterRank === 0, 'unchanged projection caused native redisplay after MRU refresh');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'enabled running-order overview hidden');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        assert(redisplays === redisplaysAfterRank, 'unchanged projection caused native Dash redisplay on hide');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'enabled running-order overview restored');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        assert(redisplays === redisplaysAfterRank, 'unchanged projection caused native Dash redisplay on show');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'enabled running-order overview hidden');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        assert(redisplays === redisplaysAfterRank, 'unchanged projection caused native Dash redisplay on hide');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'running-order overview restored');
        const beforeRecommendations = ids();
        settings.set_strv('excluded-apps', [id('gamma')]);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'recommendation change hidden');
        await until(() => !ids().includes(id('gamma')), 'recommendation membership changed with both apps running');
        assert(!equalIds(ids(), beforeRecommendations), 'recommendation exclusion did not change membership');
        assert(JSON.stringify(runningOrder()) === JSON.stringify(baseline), 'recommendation change reordered running suffix');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        const afterExclusion = redisplays;
        assert(afterExclusion > redisplaysAfterRank && afterExclusion <= redisplaysAfterRank + 1,
            'recommendation exclusion did not coalesce its necessary native Dash redisplay');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'recommendation change shown');
        await until(() => JSON.stringify(runningOrder()) === JSON.stringify(baseline), 'running order stable after recommendation hide/show');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        const afterExclusionShow = redisplays;
        assert(afterExclusionShow === afterExclusion, 'settled recommendation projection caused an extra redisplay on show');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'unchanged recommendation overview hidden');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        assert(redisplays === afterExclusionShow, 'unchanged recommendation projection caused extra native Dash redisplay');
        print('DASH_TEST_RUNNING_ORDER_COUNTS ' + JSON.stringify({afterFocus: redisplaysAfterRank, afterExclusion}));
        print('DASH_SUGGESTIONS_RUNNING_ORDER_OK');
    } finally {
        for (const process of processes) process.force_exit();
        await until(() => !system.get_running().some(app => [firstId, secondId].includes(app.get_id())), 'running-order fixtures stopped');
        settings.set_uint('recommendation-count', 3);
        settings.set_strv('excluded-apps', []);
        settings.set_boolean('learn-usage', false);
        if (state() === ACTIVE) await toggle(false);
        if (redisplayDescriptor === undefined) Reflect.deleteProperty(dash, '_redisplay');
        else Object.defineProperty(dash, '_redisplay', redisplayDescriptor);
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'restore after running-order test');
    }
}

export async function run() {
    await until(() => state() === ACTIVE, 'initial extension activation');
    await toggle(false);
    print('DASH_TEST_STAGE storage');
    await checkStorage();
    const notificationModule: unknown = await import(extension().dir.get_child('notification-context.js').get_uri());
    if (!is_observer_setup_module(notificationModule)) throw new Error('missing notification observer exports');
    checkPartialObserverSetup(notificationModule);
    print('DASH_TEST_OBSERVER_PARTIAL_SETUP_OK');
    print('DASH_TEST_STAGE focus');
    await checkFocusCollector();

    const system = Shell.AppSystem.get_default();
    const apps = ['pinned', 'alpha', 'beta', 'gamma', 'delta', 'hidden']
        .map(name => required(system.lookup_app(id(name)), 'missing fixture app: ' + name));
    const appAt = (index: number) => required(apps[index], 'missing app fixture');
    assert(apps.every(Boolean), 'Test desktop applications missing');
    const usage = Shell.AppUsage.get_default();
    const parental = ParentalControls.getDefault();
    const favorites = nativeFavorites();
    const privacy = new Gio.Settings({schema_id: 'org.gnome.desktop.privacy'});
    const originalUsage = method(usage, 'get_most_used');
    const originalPolicy = method(parental, 'shouldShowApp');
    const originalMap = method(favorites, 'getFavoriteMap');
    const originalList = method(favorites, 'getFavorites');
    const originalQueue = queueRedisplay();
    const originalRedisplay = method(nativeDash(), '_redisplay');
    const originalPinned = global.settings.get_strv('favorite-apps');
    const originalPrivacy = privacy.get_boolean('remember-app-usage');
    const settings = extensionSettings();
    const originalCount = settings.get_uint('recommendation-count');
    const originalLearn = settings.get_boolean('learn-usage');
    const originalReset = settings.get_uint('history-reset-generation');
    const originalResetAck = settings.get_uint('history-reset-ack-generation');
    const originalTitleRevoke = settings.get_uint('title-key-revoke-generation');
    const originalTitleRevokeAck = settings.get_uint('title-key-revoke-acknowledged');
    const originalTitleAffinity = settings.get_boolean('use-notification-affinity');
    const originalNotifications = settings.get_boolean('use-notifications');
    const originalShowMarker = settings.get_boolean('show-marker');
    const originalMarkerSize = settings.get_uint('marker-size');
    const originalMarkerPosition = settings.get_string('marker-position');
    const originalExclusions = settings.get_strv('excluded-apps');

    const shellContextModule: unknown = await import(extension().dir.get_child('context.js').get_uri());
    if (!is_shell_context(shellContextModule)) throw new Error('missing shell context source factory');

    // Drive the production session callback and observer lifecycle with a
    // controlled Shell mode signal, while retaining real settings/storage.
    {
        let allowed = true;
        let modeCallback: (() => void) | undefined;
        const callbacks: ((contexts: readonly import('../../build/notification-context.js').NotificationTitleContext[]) => void)[] = [];
        let getters = 0;
        const resetBefore = settings.get_uint('history-reset-generation');
        const revokeBefore = settings.get_uint('title-key-revoke-generation');
        settings.set_boolean('learn-usage', true);
        privacy.set_boolean('remember-app-usage', true);
        settings.set_boolean('use-notifications', true);
        settings.set_boolean('use-notification-affinity', true);
        settings.set_uint('history-reset-ack-generation', resetBefore);
        settings.set_uint('title-key-revoke-generation', settings.get_uint('title-key-revoke-acknowledged'));
        const lifecycleSource = shellContextModule.createShellSource(settings, '', {
            sessionMode: {
                allowsOptionalContext: () => allowed,
                connect: callback => { modeCallback = callback; return 1; },
                disconnect: () => { modeCallback = undefined; },
            },
            observeNotifications: () => ({snapshot: () => new Map<string, number>(), dispose: () => {}}),
            observeNotificationArrivals: (_allowed, update) => {
                callbacks.push(update);
                return {dispose: () => {}};
            },
        });
        const stopLifecycle = lifecycleSource.subscribe(() => {});
        try {
            await until(() => callbacks.length === 1 && modeCallback !== undefined, 'title lifecycle observer starts');
            const oldCallback = callbacks[0];
            if (oldCallback === undefined) throw new Error('initial title callback unavailable');
            allowed = false;
            modeCallback?.();
            oldCallback([{senderAppId: appAt(1).get_id(), getTitle: () => { getters++; return 'stale'; }, time: Date.now(), arrival: true}]);
            await Scripting.sleep(50);
            assert(getters === 0, 'restricted session read a retained title');
            assert(settings.get_uint('history-reset-generation') === resetBefore &&
                settings.get_uint('title-key-revoke-generation') === revokeBefore,
                'temporary session transition changed durable reset generations');
            allowed = true;
            modeCallback?.();
            await until(() => callbacks.length === 2, 'title observer resumes after session restriction');
            const resumed = callbacks[1];
            if (resumed === undefined) throw new Error('resumed title callback unavailable');
            oldCallback([{senderAppId: appAt(1).get_id(), getTitle: () => { getters++; return 'stale after resume'; }, time: Date.now(), arrival: true}]);
            await Scripting.sleep(50);
            assert(getters === 0, 'former observer read a title after session resume');
            resumed([{senderAppId: appAt(1).get_id(), getTitle: () => { getters++; return 'fresh'; }, time: Date.now(), arrival: true}]);
            await until(() => getters === 1, 'fresh allowed title read');
            stopLifecycle();
            resumed([{senderAppId: appAt(1).get_id(), getTitle: () => { getters++; return 'after dispose'; }, time: Date.now(), arrival: true}]);
            await Scripting.sleep(50);
            assert(getters === 1, 'post-dispose title callback remained authorized');
            print('DASH_SUGGESTIONS_SESSION_TITLE_LIFECYCLE_OK');
        } finally {
            stopLifecycle();
            settings.set_boolean('use-notification-affinity', originalTitleAffinity);
            settings.set_boolean('use-notifications', originalNotifications);
            settings.set_boolean('learn-usage', originalLearn);
            privacy.set_boolean('remember-app-usage', originalPrivacy);
            settings.set_uint('title-key-revoke-generation', originalTitleRevoke);
            settings.set_uint('title-key-revoke-acknowledged', originalTitleRevokeAck);
            settings.set_uint('history-reset-ack-generation', originalResetAck);
        }
    }

    // Exercise the production source subscription with real GSettings while
    // controlling only the asynchronous purge and observer entry points.
    const titleGateFixture = async (rejectPurge: boolean): Promise<void> => {
        const purgeControl: { resolve?: () => void; reject?: (error: Error) => void } = {};
        let ordinaryStarts = 0;
        let titleStarts = 0;
        const revoke = (settings.get_uint('title-key-revoke-acknowledged') + 1) % 4294967296;
        settings.set_boolean('learn-usage', true);
        privacy.set_boolean('remember-app-usage', true);
        settings.set_boolean('use-notifications', true);
        settings.set_boolean('use-notification-affinity', true);
        settings.set_uint('history-reset-ack-generation', settings.get_uint('history-reset-generation'));
        settings.set_uint('title-key-revoke-generation', revoke);
        const source = shellContextModule.createShellSource(settings, '', {
            purgeTitleKey: () => new Promise<void>((resolve, reject) => {
                purgeControl.resolve = resolve;
                purgeControl.reject = reject;
            }),
            observeNotifications: () => {
                ordinaryStarts++;
                return {snapshot: () => new Map<string, number>(), dispose: () => {}};
            },
            observeNotificationArrivals: () => {
                titleStarts++;
                return {dispose: () => {}};
            },
        });
        const stop = source.subscribe(() => {});
        try {
            await until(() => ordinaryStarts === 1, 'ordinary observer starts during title purge');
            assert(titleStarts === 0, 'title observer started before purge acknowledgement');
            if (rejectPurge) {
                const reject = purgeControl.reject;
                if (reject === undefined) throw new Error('purge rejection callback unavailable');
                reject(new Error('fixture purge rejected'));
                await Scripting.sleep(50);
                assert(ordinaryStarts === 1, 'failed title purge removed metadata observer');
                assert(titleStarts === 0, 'failed title purge started title observer');
            } else {
                const resolve = purgeControl.resolve;
                if (resolve === undefined) throw new Error('purge completion callback unavailable');
                resolve();
                await until(() => titleStarts === 1, 'title observer starts after purge acknowledgement');
                await Scripting.sleep(50);
                assert(titleStarts === 1, 'title observer started more than once');
                assert(settings.get_uint('title-key-revoke-acknowledged') === revoke,
                    'successful purge was not acknowledged');
            }
        } finally {
            stop();
            settings.set_boolean('use-notification-affinity', originalTitleAffinity);
            settings.set_boolean('use-notifications', originalNotifications);
            settings.set_boolean('learn-usage', originalLearn);
            privacy.set_boolean('remember-app-usage', originalPrivacy);
            settings.set_uint('title-key-revoke-generation', originalTitleRevoke);
            settings.set_uint('title-key-revoke-acknowledged', originalTitleRevokeAck);
            settings.set_uint('history-reset-ack-generation', originalResetAck);
        }
    };
    await titleGateFixture(false);
    await titleGateFixture(true);

    // An ordinary parental-policy change must take the durable invalidation
    // path even while learning remains enabled; it must not call restore().
    {
        settings.set_boolean('learn-usage', true);
        privacy.set_boolean('remember-app-usage', true);
        const before = settings.get_uint('history-reset-generation');
        const source = shellContextModule.createShellSource(settings, '', {
            observeNotifications: () => ({snapshot: () => new Map<string, number>(), dispose: () => {}}),
            observeNotificationArrivals: () => ({dispose: () => {}}),
        });
        const stop = source.subscribe(() => {});
        try {
            await until(() => settings.get_uint('history-reset-ack-generation') === settings.get_uint('history-reset-generation'), 'policy fixture restore');
            Reflect.apply(method(parental, 'emit'), parental, ['app-filter-changed']);
            await until(() => settings.get_uint('history-reset-generation') === (before + 1) % 4294967296,
                'ordinary policy invalidates history generation');
            print('DASH_SUGGESTIONS_POLICY_INVALIDATION_OK');
        } finally {
            stop();
        }
    }

    // A failing earlier observer teardown must not skip title observer teardown
    // or leave a retained callback authorized after stop.
    const retainedTitleUpdate: { callback?: (contexts: readonly import('../../build/notification-context.js').NotificationTitleContext[]) => void } = {};
    let ordinaryDisposals = 0;
    let titleDisposals = 0;
    let staleRefreshes = 0;
    let retainedLearningCallback: unknown;
    const settingsConnectDescriptor = Object.getOwnPropertyDescriptor(settings, 'connect');
    const nativeSettingsConnect = settings.connect.bind(settings);
    settings.set_boolean('learn-usage', true);
    privacy.set_boolean('remember-app-usage', true);
    settings.set_boolean('use-notifications', true);
    settings.set_boolean('use-notification-affinity', true);
    settings.set_uint('history-reset-ack-generation', settings.get_uint('history-reset-generation'));
    settings.set_uint('title-key-revoke-generation', settings.get_uint('title-key-revoke-acknowledged'));
    try {
    settings.connect = (signal, callback) => {
        const handler = nativeSettingsConnect(signal, callback);
        if (isLearningSignal(signal)) retainedLearningCallback = callback;
        return handler;
    };
    const teardownSource = shellContextModule.createShellSource(settings, '', {
        observeNotifications: () => ({
            snapshot: () => new Map<string, number>(),
            dispose: () => { ordinaryDisposals++; throw new Error('fixture ordinary cleanup failure'); },
        }),
        observeNotificationArrivals: (_allowed, update) => {
            retainedTitleUpdate.callback = update;
            return {dispose: () => { titleDisposals++; }};
        },
    });
    const stopTeardown = teardownSource.subscribe(() => staleRefreshes++);
    await until(() => retainedTitleUpdate.callback !== undefined, 'title observer starts for teardown fixture');
    stopTeardown();
    stopTeardown();
    const stoppedGeneration = settings.get_uint('history-reset-generation');
    settings.set_boolean('learn-usage', false);
    const retainedCallback = required(retainedLearningCallback, 'retained learning settings callback unavailable');
    if (!isCallback(retainedCallback)) throw new Error('retained learning settings callback is not callable');
    retainedCallback();
    assert(settings.get_uint('history-reset-generation') === stoppedGeneration,
        'inactive learning settings callback advanced history generation');
    const baselineRefreshes = staleRefreshes;
    let staleTitleReads = 0;
    const invokeRetained = retainedTitleUpdate.callback;
    required(invokeRetained, 'retained title callback unavailable')([{
        senderAppId: id('alpha'), getTitle: () => { staleTitleReads++; return 'stale retained title'; },
        time: Date.now(), arrival: true,
    }]);
    assert(ordinaryDisposals === 1 && titleDisposals === 1, 'throwing cleanup skipped or repeated another observer cleanup');
    assert(staleRefreshes === baselineRefreshes && staleTitleReads === 0, 'inactive title callback read or published an observation');
        print('DASH_TEST_CONTEXT_TEARDOWN_FIXTURE_OK');
    } finally {
        restoreMethod(settings, 'connect', settingsConnectDescriptor);
        settings.set_boolean('use-notification-affinity', originalTitleAffinity);
        settings.set_boolean('use-notifications', originalNotifications);
        settings.set_boolean('learn-usage', originalLearn);
        privacy.set_boolean('remember-app-usage', originalPrivacy);
        settings.set_uint('title-key-revoke-generation', originalTitleRevoke);
        settings.set_uint('title-key-revoke-acknowledged', originalTitleRevokeAck);
        settings.set_uint('history-reset-ack-generation', originalResetAck);
    }

    const exclusionSource = shellContextModule.createShellSource(settings);
    // A late marker subscription failure must roll back prior connections and
    // leave callbacks inert even when a disconnect itself fails.
    const markerConnectDescriptor = Object.getOwnPropertyDescriptor(settings, 'connect');
    const markerDisconnectDescriptor = Object.getOwnPropertyDescriptor(settings, 'disconnect');
    const nativeMarkerConnect = settings.connect.bind(settings);
    const nativeMarkerDisconnect = settings.disconnect.bind(settings);
    const markerCallbacks: unknown[] = [];
    const markerIds: number[] = [];
    let markerConnects = 0;
    let failedMarkerSignalId = 0;
    let failedMarkerDisconnect = false;
    let markerRefreshes = 0;
    settings.connect = (signal, callback) => {
        if (signal.startsWith('changed::show-marker') || signal.startsWith('changed::marker-size') || signal.startsWith('changed::marker-position')) {
            markerConnects++;
            if (markerConnects === 3) throw new Error('injected late marker connection failure');
        }
        const handlerId = nativeMarkerConnect(signal, callback);
        if (signal.startsWith('changed::show-marker') || signal.startsWith('changed::marker-size')) {
            markerCallbacks.push(callback);
            markerIds.push(handlerId);
        }
        return handlerId;
    };
    settings.disconnect = handlerId => {
        if (!failedMarkerDisconnect && markerIds.includes(handlerId)) {
            failedMarkerDisconnect = true;
            failedMarkerSignalId = handlerId;
            throw new Error('injected marker disconnect failure');
        }
        nativeMarkerDisconnect(handlerId);
    };
    try {
        let markerSetupFailed = false;
        try { exclusionSource.subscribeMarker(() => markerRefreshes++); } catch { markerSetupFailed = true; }
        assert(markerSetupFailed && markerConnects === 3 && failedMarkerDisconnect,
            'late marker connection failure triggers partial rollback');
        const beforeRetained = markerRefreshes;
        const retainedMarkerCallback = required(markerCallbacks[0], 'retained marker callback unavailable');
        if (!isCallback(retainedMarkerCallback)) throw new Error('retained marker callback is not callable');
        retainedMarkerCallback();
        assert(markerRefreshes === beforeRetained, 'failed marker subscription callback is inactive after rollback');
        const normallyDisconnectedId = markerIds.find(handlerId => handlerId !== failedMarkerSignalId);
        assert(normallyDisconnectedId !== undefined, 'normally disconnected marker handler unavailable');
        assert(GObject.signal_handler_is_connected(settings, failedMarkerSignalId),
            'failed marker disconnect retained its handler');
        assert(!GObject.signal_handler_is_connected(settings, required(normallyDisconnectedId, 'normally disconnected marker handler unavailable')),
            'successful marker disconnect retired its handler');
        nativeMarkerDisconnect(failedMarkerSignalId);
        assert(!GObject.signal_handler_is_connected(settings, failedMarkerSignalId),
            'native retry retired failed marker handler');
        assert(settings.get_boolean('show-marker') === originalShowMarker,
            'marker setting behavior changed after subscription rollback');
    } finally {
        for (const handlerId of markerIds) {
            if (GObject.signal_handler_is_connected(settings, handlerId)) nativeMarkerDisconnect(handlerId);
        }
        restoreMethod(settings, 'connect', markerConnectDescriptor);
        restoreMethod(settings, 'disconnect', markerDisconnectDescriptor);
    }
    const originalSetStrv = settings.set_strv.bind(settings);
    try {
        settings.set_strv = () => false;
        assert(!exclusionSource.exclude('failed-write.desktop'), 'failed exclusion write reported success');
        assert(equalIds(settings.get_strv('excluded-apps'), originalExclusions),
            'failed exclusion write changed the exclusion list');
    } finally {
        settings.set_strv = originalSetStrv;
    }

    // Fixture inputs only: real Shell.App, native Dash and lifecycle remain unmocked.
    // No AccountsService/usage history dependency in the disposable container.
    let usageReads = 0;
    const normalUsage = () => {
        usageReads++;
        return [appAt(0), appAt(5), appAt(1), appAt(1), appAt(2), appAt(3), appAt(4)];
    };
    usage.get_most_used = normalUsage;
    parental.shouldShowApp = info => info.should_show();

    try {
        settings.set_boolean('learn-usage', false);
        settings.set_boolean('use-notifications', false);
        settings.set_strv('excluded-apps', []);
        settings.set_uint('recommendation-count', 3);
        privacy.set_boolean('remember-app-usage', true);
        global.settings.set_strv('favorite-apps', [pinned]);
        favorites.reload();
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress,
            'overview shown');
        queueRedisplay().call(nativeDash());
        await until(() => equalIds(ids(), [pinned]), 'baseline: ' + JSON.stringify(ids()));

        // Exercise repeated transition boundaries against the real Shell
        // Overview while the extension is enabled. The smoke runner disables
        // animations, so each cycle also checks the queued lifecycle path.
        const cycleOverview = async (cycle: number): Promise<void> => {
            if (cycle === 20) return;
            Main.overview.hide();
            await until(() => !Main.overview.visible && !Main.overview.animationInProgress,
                'rapid-cycle hidden ' + cycle);
            Main.overview.show();
            await until(() => Main.overview.visible && !Main.overview.animationInProgress,
                'rapid-cycle shown ' + cycle);
            await cycleOverview(cycle + 1);
        };
        await cycleOverview(0);
        print('DASH_SUGGESTIONS_OVERVIEW_CYCLES_OK');

        const runCycle = async (cycle: number): Promise<void> => {
            await toggle(true);
            await until(() => equalIds(ids(), expected), 'recommendations: ' + JSON.stringify(ids()));
            const reenabledMenu = openMenu(iconFor(pinned));
            assert(neverRecommendActions(reenabledMenu).length === 0,
                'ordinary pinned app got exclusion action after re-enable');
            reenabledMenu.close();
            await Scripting.sleep(300);
            assertMarkers(expected.slice(1));
            assert(equalIds(global.settings.get_strv('favorite-apps'), [pinned]),
                'Extension wrote favorite-apps');
            assert(equalIds(favorites.getFavorites().map(app => app.get_id()), [pinned]),
                'Real favorites list changed');
            assert(method(favorites, 'getFavoriteMap') === originalMap && method(favorites, 'getFavorites') === originalList,
                'Favorite getters leaked outside redisplay');

            settings.set_boolean('learn-usage', true);
            settings.set_uint('history-reset-generation', (originalReset + 1) % 4294967296);
            settings.set_boolean('learn-usage', false);
            await until(() => equalIds(ids(), expected), 'learning controls retain cold start');
            if (cycle === 0) {
                settings.set_uint('recommendation-count', 5);
                usage.get_most_used = () => {
                    usageReads++;
                    return [appAt(0), appAt(1), appAt(2), appAt(3)];
                };
                await nextOverview(() => equalIds(ids(), expected), 'notification-only baseline');
                await checkNotifications(settings, appAt(4));
                usage.get_most_used = normalUsage;
                settings.set_uint('recommendation-count', 3);
                await nextOverview(() => equalIds(ids(), expected), 'restore notification fixture');
                Main.overview.hide();
                await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'hidden usage freshness fixture');
                const readsBeforeEntry = usageReads;
                usage.get_most_used = () => {
                    usageReads++;
                    return [appAt(0), appAt(4), appAt(1), appAt(2), appAt(3)];
                };
                // No queueRedisplay or settings event: keep the prior projection
                // stable through opening, then reconcile once the Overview is shown.
                Main.overview.show();
                assert(usageReads === readsBeforeEntry, 'opening synchronously sampled current usage');
                assert(equalIds(ids(), expected), 'opening changed the previous projection');
                await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'fresh usage first reopen');
                await until(() => equalIds(ids(), [pinned, id('alpha'), id('beta'), id('delta')]), 'post-open usage reconciliation');
                usage.get_most_used = normalUsage;
                await nextOverview(() => equalIds(ids(), expected), 'restore usage freshness fixture');

                // Queue a reopen before the hide transition settles. Shell must
                // keep the committed projection until the reopened Overview is shown.
                const beforeQueuedReopen = usageReads;
                usage.get_most_used = () => {
                    usageReads++;
                    return [appAt(0), appAt(4), appAt(1), appAt(2), appAt(3)];
                };
                Main.overview.hide();
                Main.overview.show();
                assert(usageReads === beforeQueuedReopen, 'queued reopen synchronously sampled current usage');
                assert(equalIds(ids(), expected), 'queued reopen changed the committed projection');
                await until(() => Main.overview.visible && !Main.overview.animationInProgress,
                    'queued reopen shown');
                await until(() => equalIds(ids(), [pinned, id('alpha'), id('beta'), id('delta')]),
                    'queued reopen reconciliation');
                usage.get_most_used = normalUsage;
                await nextOverview(() => equalIds(ids(), expected), 'restore queued reopen fixture');
                Main.overview.hide();
                await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'hidden gesture fixture');
                const beforeGesture = usageReads;
                usage.get_most_used = () => {
                    usageReads++;
                    return [appAt(0), appAt(4), appAt(1), appAt(2), appAt(3)];
                };
                const swipe = overviewSwipeTracker();
                swipe.emit('begin', 0);
                swipe.emit('update', 0.5);
                swipe.emit('end', 0, 0);
                assert(!Main.overview.visible, 'cancelled gesture opened the Overview');
                assert(usageReads === beforeGesture, 'cancelled gesture sampled current usage');
                swipe.emit('begin', 0);
                assert(usageReads === beforeGesture, 'gesture begin synchronously sampled current usage');
                assert(equalIds(ids(), expected), 'gesture begin changed the previous projection');
                const beforeProgress = usageReads;
                swipe.emit('update', 0.5);
                swipe.emit('end', 0, 1);
                assert(equalIds(ids(), expected), 'gesture progress changed membership');
                await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'gesture overview shown');
                assert(usageReads === beforeProgress, 'gesture progress queried ranking');
                await until(() => equalIds(ids(), [pinned, id('alpha'), id('beta'), id('delta')]), 'post-gesture-open usage reconciliation');
                usage.get_most_used = normalUsage;
                await nextOverview(() => equalIds(ids(), expected), 'restore gesture freshness fixture');
                print('DASH_SUGGESTIONS_GESTURE_OK');
            }
            const alphaIcon = iconFor(id('alpha'));
            alphaIcon.set_hover(true);
            usage.get_most_used = () => {
                usageReads++;
                return [appAt(0), appAt(4), appAt(1), appAt(2), appAt(3)];
            };
            const beforeRanking = usageReads;
            const originalItems = iconEntries().map(entry => entry.icon);
            queueRedisplay().call(nativeDash());
            await Scripting.sleep(300);
            assert(equalIds(ids(), expected), 'hover must not change recommendation slots');
            alphaIcon.set_hover(false);
            const menuIcon = iconFor(id('alpha'));
            const menu = openMenu(menuIcon);
            assert(menu.isOpen, 'native app menu opened');
            queueRedisplay().call(nativeDash());
            await Scripting.sleep(300);
            assert(equalIds(ids(), expected), 'open menu must not change recommendation slots');
            menu.close();
            menuIcon.set_hover(false);
            await Scripting.sleep(300);
            assert(equalIds(ids(), expected), 'post-open ranking changed after interaction ended');
            assert(usageReads === beforeRanking, 'shown Overview re-read ranking after its opening reconciliation');
            assert(originalItems.every(item => iconEntries().some(entry => entry.icon === item)), 'deferred rank update recreated a native launcher');
            const focusedIcon = iconFor(id('alpha'));
            global.stage.set_key_focus(focusedIcon);
            const focusedBefore = iconEntries().map(entry => entry.icon);
            const focusedReads = usageReads;
            queueRedisplay().call(nativeDash());
            await Scripting.sleep(300);
            assert(equalIds(ids(), expected), 'focused launcher changed the committed projection');
            assert(iconEntries().some(entry => entry.icon === focusedIcon), 'focused launcher was destroyed');
            assert(focusedBefore.every(item => iconEntries().some(entry => entry.icon === item)),
                'focused interaction changed native launcher actors');
            assert(usageReads === focusedReads, 'focused launcher queried ranking after opening reconciliation');
            global.stage.set_key_focus(null);
            await Scripting.sleep(300);
            assert(equalIds(ids(), expected), 'focused pending ranking changed after focus left');
            await nextOverview(() => equalIds(ids(), [pinned, id('alpha'), id('beta'), id('delta')]),
                'deferred ranking commits on next Overview opening');
            usage.get_most_used = normalUsage;

            if (cycle === 0) {
                const workspaceManager = global.workspace_manager;
                const currentIndex = workspaceManager.get_active_workspace_index();
                const workspaceCount = workspaceManager.get_n_workspaces();
                assert(workspaceCount > 1, 'workspace switch fixture requires multiple workspaces');
                const alternateIndex = (currentIndex + 1) % workspaceCount;
                const alternate = required(workspaceManager.get_workspace_by_index(alternateIndex),
                    'missing alternate workspace');
                Main.overview.hide();
                await until(() => !Main.overview.visible && !Main.overview.animationInProgress,
                    'hide before workspace switch');
                alternate.activate(global.get_current_time());
                await until(() => workspaceManager.get_active_workspace_index() === alternateIndex,
                    'alternate workspace activated');
                const readsBeforeSwitchOverview = usageReads;
                await nextOverview(() => equalIds(ids(), expected), 'ranking after workspace switch');
                assert(usageReads > readsBeforeSwitchOverview,
                    'workspace switch was not followed by a fresh Overview ranking');
                const originalWorkspace = required(workspaceManager.get_workspace_by_index(currentIndex),
                    'missing original workspace');
                Main.overview.hide();
                await until(() => !Main.overview.visible && !Main.overview.animationInProgress,
                    'hide before workspace restore');
                originalWorkspace.activate(global.get_current_time());
                await until(() => workspaceManager.get_active_workspace_index() === currentIndex,
                    'original workspace restored');
                await nextOverview(() => equalIds(ids(), expected), 'ranking after workspace restore');
            }

            await nextOverview(() => equalIds(ids(), expected), 'restore ranking before exclusion');
            settings.set_strv('excluded-apps', [pinned, id('alpha'), id('alpha')]);
            await until(() => equalIds(ids(), [pinned, id('beta'), id('gamma')]),
                'explicit exclusion removes suggestion without replacing it while visible');
            assert(equalIds(global.settings.get_strv('favorite-apps'), [pinned]), 'exclusion modified favorites');
            await nextOverview(() => equalIds(ids(), [pinned, id('delta'), id('beta'), id('gamma')]),
                'fill excluded slot while hidden');
            settings.set_strv('excluded-apps', []);
            await nextOverview(() => equalIds(ids(), expected), 'restore excluded recommendation');
            const ordinaryMenu = openMenu(iconFor(pinned));
            assert(favoriteAction(ordinaryMenu).visible, 'native favorite action preserved on pinned app');
            assert(neverRecommendActions(ordinaryMenu).length === 0, 'ordinary pinned app got exclusion action');
            ordinaryMenu.close();
            const neverIcon = iconFor(id('alpha'));
            const markerBeforeHide = markerEntries().find(entry => entry.id === id('alpha'))?.marker;
            assert(markerBeforeHide !== undefined, 'recommended marker missing before hide');
            settings.set_boolean('show-marker', false);
            await until(() => markerEntries().every(entry => entry.marker === undefined || !entry.marker.visible),
                'external marker visibility setting applies live');
            assert(equalIds(ids(), expected), 'hiding markers changed recommendation membership');
            const neverMenu = openMenu(neverIcon);
            assert(favoriteAction(neverMenu).visible, 'native favorite action preserved');
            assert(neverRecommendAction(neverMenu).label.text === 'Never recommend', 'localized native exclusion action');
            assert(neverRecommendActions(neverMenu).length === 1, 'hidden marker removed or duplicated native action');
            settings.set_boolean('show-marker', true);
            await until(() => markerEntries().filter(entry => expected.slice(1).includes(entry.id)).every(entry => entry.marker?.visible),
                'external marker visibility setting restores live');
            // Reopening uses the same native menu and must not duplicate the extension action.
            neverMenu.close();
            const reopenedNeverMenu = openMenu(neverIcon);
            const neverItems = neverRecommendActions(reopenedNeverMenu);
            assert(neverItems.length === 1, 'repeated open duplicated exclusion action');
            const staleAction = neverRecommendAction(reopenedNeverMenu);
            settings.set_strv('excluded-apps', ['preserved-existing.desktop']);
            const pendingReplacementBase = actorProperty(neverIcon, 'icon');
            const pendingReplacementUpdate: unknown = Reflect.get(pendingReplacementBase, 'update');
            if (typeof pendingReplacementUpdate !== 'function')
                throw new Error('BaseIcon update method unavailable for removal regression');
            Reflect.apply(pendingReplacementUpdate, pendingReplacementBase, []);
            settings.set_uint('recommendation-count', 0);
            queueRedisplay().call(nativeDash());
            staleAction.activate(null);
            assert(equalIds(settings.get_strv('excluded-apps'), ['preserved-existing.desktop']),
                'stale queued menu action changed exclusions');
            reopenedNeverMenu.close();
            await until(() => equalIds(ids(), [pinned]), 'queued removal before stale action redisplay');
            await until(() => !iconEntries().some(entry => entry.id === id('alpha')),
                'destroyed recommendation icon cleanup');
            assert(neverRecommendActions(reopenedNeverMenu).length === 0,
                'destroyed recommendation left an owned menu section');
            settings.set_uint('recommendation-count', 3);
            await nextOverview(() => equalIds(ids(), expected), 'restore recommendation after stale action check');
            const currentNeverIcon = iconFor(id('alpha'));
            const currentNeverMenu = openMenu(currentNeverIcon);
            settings.set_strv('excluded-apps', [pinned, 'preserved-existing.desktop']);
            neverRecommendAction(currentNeverMenu).activate(null);
            currentNeverIcon.set_hover(false);
            await until(() => equalIds(settings.get_strv('excluded-apps'),
                [pinned, 'preserved-existing.desktop', id('alpha')]), 'persist exclusion without replacing existing entries');
            await until(() => equalIds(ids(), [pinned, id('beta'), id('gamma')]), 'menu exclusion removes suggestion immediately');
            assertMarkers([id('beta'), id('gamma')]);
            settings.set_strv('excluded-apps', []); // Preferences can undo the same persisted exclusion.
            await nextOverview(() => equalIds(ids(), expected), 'restore recommendation after preference undo');
            settings.set_boolean('show-marker', false);
            const hiddenActionMenu = openMenu(iconFor(id('alpha')));
            const hiddenAction = neverRecommendAction(hiddenActionMenu);
            hiddenAction.activate(null);
            await until(() => settings.get_strv('excluded-apps').includes(id('alpha')),
                'Never recommend works while its marker is hidden');
            await until(() => equalIds(ids(), [pinned, id('beta'), id('gamma')]),
                'hidden-marker action removes recommendation');
            hiddenActionMenu.close();
            settings.set_strv('excluded-apps', []);
            await nextOverview(() => equalIds(ids(), expected), 'restore hidden-action recommendation');
            settings.set_boolean('show-marker', true);
            await until(() => markerEntries().filter(entry => expected.slice(1).includes(entry.id))
                .every(entry => entry.marker?.visible), 'restore markers after hidden action');
            // Activate the real favorite item in the native menu. Only this
            // explicit user action is allowed to change the favorite setting.
            const pinIcon = iconFor(id('alpha'));
            const pinMenu = openMenu(pinIcon);
            assert(favoriteAction(pinMenu).visible, 'native favorite action visible');
            assert(!favorites.isFavorite(id('alpha')), 'suggestion falsely considered favorite');
            favoriteAction(pinMenu).activate(null);
            pinIcon.set_hover(false);
            await until(() => equalIds(global.settings.get_strv('favorite-apps'), [pinned, id('alpha')]), 'pin suggested app through menu');
            await until(() => equalIds(ids(), expected), 'pin does not duplicate app or refill a visible slot');
            await Scripting.sleep(300);
            assertMarkers([id('beta'), id('gamma')]);
            const unpinIcon = iconFor(id('alpha'));
            const unpinMenu = openMenu(unpinIcon);
            favoriteAction(unpinMenu).activate(null);
            unpinIcon.set_hover(false);
            await until(() => equalIds(global.settings.get_strv('favorite-apps'), [pinned]), 'unpin through native menu');
            await until(() => equalIds(ids(), expected), 'unpin restores suggestions');
            await Scripting.sleep(300);
            assertMarkers(expected.slice(1));

            // Native drag/drop target methods, with real Shell.App and actor.
            // This exercises the actual index calculation and scheduled favorite
            // mutation without depending on a physical pointer device.
            const dash = nativeDash();
            const dragIcon = iconFor(id('beta'));
            Main.overview.emit('item-drag-begin', dragIcon);
            try {
                dash.handleDragOver(dragIcon, actorProperty(dash, '_box'), 0, 0, 0);
                assert('_dragPlaceholder' in dash && Reflect.get(dash, '_dragPlaceholder') !== null, 'native drag placeholder');
                assert(dash.acceptDrop(dragIcon, actorProperty(dash, '_box'), 0, 0, 0), 'native drag accepted');
            } finally {
                Main.overview.emit('item-drag-end', dragIcon);
            }
            dragIcon.set_hover(false);
            await until(() => equalIds(global.settings.get_strv('favorite-apps'), [id('beta'), pinned]), 'drag pins at requested position');
            await until(() => equalIds(ids(), [id('beta'), pinned, id('alpha'), id('gamma')]), 'drag pin preserves native order without visible refill');
            favorites.removeFavorite(id('beta'));
            await until(() => equalIds(ids(), expected), 'restore after explicit drag pin');
            print('DASH_SUGGESTIONS_INTERACTION_OK');
            const beforeDisabled = usageReads;
            settings.set_uint('recommendation-count', 0);
            await until(() => equalIds(ids(), [pinned]), 'count zero');
            assert(usageReads === beforeDisabled, 'Usage read while count is zero');
            settings.set_uint('recommendation-count', 1);
            await nextOverview(() => equalIds(ids(), [pinned, id('alpha')]), 'count one');
            settings.set_uint('recommendation-count', 4294967295);
            await nextOverview(() => equalIds(ids(), [...expected, id('delta')]), 'large count');
            settings.set_uint('recommendation-count', 3);
            await nextOverview(() => equalIds(ids(), expected), 'restore count');

            const beforePrivacy = usageReads;
            privacy.set_boolean('remember-app-usage', false);
            await until(() => equalIds(ids(), [pinned]), 'privacy opt-out');
            assert(usageReads === beforePrivacy, 'Usage read while privacy disabled');
            privacy.set_boolean('remember-app-usage', true);
            await nextOverview(() => equalIds(ids(), expected), 'privacy opt-in');

            if (cycle === 1) {
                const appSystem = Shell.AppSystem.get_default();
                const runningId = 'org.gnome.DashTest.Running.desktop';
                required(appSystem.lookup_app(runningId), 'missing running-only fixture app');
                // A process without a Shell-tracked window is not in
                // AppSystem.get_running(). Launch the installed GTK fixture
                // with its matching desktop identity so Shell observes the
                // actual native running state deterministically.
                const runningProcess = Gio.Subprocess.new(
                    ['gjs', '-m', '/opt/dash-test/learning-window.js', 'org.gnome.DashTest.Running'],
                    Gio.SubprocessFlags.NONE);
                try {
                    await until(() => appSystem.get_running().some(app => app.get_id() === runningId),
                        'running-only app entered native running set');
                    await until(() => iconEntries().some(entry => entry.id === runningId),
                        'running-only native Dash icon');
                    const runningIcon = iconFor(runningId);
                    const runningEntry = required(markerEntries().find(entry => entry.id === runningId),
                        'missing running-only icon entry');
                    assert(runningEntry.marker === undefined,
                        'running-only app got recommendation marker');
                    const runningMenu = openMenu(runningIcon);
                    assert(neverRecommendActions(runningMenu).length === 0,
                        'running-only app got exclusion action');
                    runningMenu.close();
                } finally {
                    runningProcess.force_exit();
                }
                await until(() => !appSystem.get_running().some(app => app.get_id() === runningId),
                    'running-only fixture stopped');
                await until(() => !iconEntries().some(entry => entry.id === runningId),
                    'running-only Dash icon removed');
            }

            let markerCleanupFailureFired = false;
            let failedMarkerHandlerRetried = false;
            let failedItemHandlerId = 0;
            const markerDestroyEvents: string[] = [];
            let watchedMarkerIds: string[] = [];
            if (cycle === 0) {
                const populatedMarkers = markerEntries().filter(entry => entry.marker !== undefined);
                assert(populatedMarkers.length >= 2, 'failure fixture requires two real markers');
                const watched = populatedMarkers.slice(0, 2).map(entry => ({
                    id: entry.id,
                    marker: required(entry.marker, 'real marker unavailable'),
                }));
                watchedMarkerIds = watched.map(entry => entry.id);
                watched.forEach(({id: appId, marker}) => {
                    const original = marker.destroy.bind(marker);
                    marker.destroy = () => {
                        markerDestroyEvents.push(appId);
                        if (appId === watched[0]?.id && markerCleanupFailureFired && !failedMarkerHandlerRetried) {
                            assert(GObject.signal_handler_is_connected(firstItem, failedItemHandlerId),
                                'failed item handler was not retained');
                            nativeDisconnect(failedItemHandlerId);
                            failedMarkerHandlerRetried = true;
                        }
                        if (appId === watched[0]?.id)
                            restoreMethod(firstItem, 'disconnect', disconnectDescriptor);
                        marker.destroy = original;
                        original();
                    };
                });
                const firstItem = required(populatedMarkers[0]?.item, 'first marked item unavailable');
                const disconnectDescriptor = Object.getOwnPropertyDescriptor(firstItem, 'disconnect');
                const nativeDisconnect = firstItem.disconnect.bind(firstItem);
                firstItem.disconnect = handlerId => {
                    if (!markerCleanupFailureFired) {
                        markerCleanupFailureFired = true;
                        failedItemHandlerId = handlerId;
                        throw new Error('injected item handler disconnect failure');
                    }
                    nativeDisconnect(handlerId);
                };
            }
            await toggle(false);
            if (cycle === 0) {
                assert(markerCleanupFailureFired && failedItemHandlerId !== 0,
                    'injected item handler disconnect failure did not fire');
                assert(failedMarkerHandlerRetried, 'failed handler was not retried during marker teardown');
                assert(equalIds(markerDestroyEvents, watchedMarkerIds),
                    'production teardown did not destroy both marked widgets');
                assert(queueRedisplay() === originalQueue && method(dash, '_redisplay') === originalRedisplay,
                    'native methods were not restored after marker cleanup failure');
            }
            await until(() => equalIds(ids(), [pinned]), 'recommendation cleanup');
            assertMarkers([]);
            if (cycle === 0) print('DASH_SUGGESTIONS_MARKER_CLEANUP_FAILURE_OK');
            const disabledMenu = openMenu(iconFor(pinned));
            assert(neverRecommendActions(disabledMenu).length === 0,
                'ordinary pinned app got exclusion action after disable');
            disabledMenu.close();
            assert(queueRedisplay() === originalQueue,
                'Native queue hook not restored');
            assert(equalIds(global.settings.get_strv('favorite-apps'), [pinned]),
                'Favorites changed after disabling');
        };
        // Both cycles operate on the same native session and must run in sequence.
        print('DASH_TEST_STAGE lifecycle-first');
        await runCycle(0);
        await checkNativeControllerTeardown();
        print('DASH_TEST_STAGE lifecycle-second');
        await runCycle(1);
        // GNOME 51's PerfHelper exits after 30 seconds without a D-Bus call.
        // Keep the real test-window fixture alive across the longer learning
        // and performance phases so runPerfScript can perform its orderly Exit.
        await Scripting.waitTestWindows();
        // Same process and fixture, baseline -> enabled -> disabled. No
        // wall-time thresholds on shared CI; enforce deterministic no-polling
        // and coalescing invariants, record numerical results for review.
        const reads = () => usageReads;
        print('DASH_TEST_STAGE learning-to-dash');
        await checkLearningToDash(settings, () => usageReads);
        print('DASH_TEST_STAGE running-order-regression');
        await checkRunningOrderRegression(settings, () => usageReads);
        await Scripting.waitTestWindows();
        print('DASH_TEST_STAGE performance-baseline');
        await measurePhase('baseline', reads, until, () => equalIds(ids(), [pinned]));
        await toggle(true);
        await until(() => equalIds(ids(), expected), 'performance enabled');
        settings.set_boolean('learn-usage', true);
        settings.set_boolean('use-notifications', true);
        await Scripting.sleep(300);
        print('DASH_TEST_STAGE performance-enabled');
        await measurePhase('enabled', reads, until, () => equalIds(ids(), expected));

        // Actual native icon activation launches an installed fixture desktop
        // entry, which writes a marker rather than depending on app timing.
        const marker = Gio.File.new_for_path('/run/user/1000/dash-test-launch');
        if (marker.query_exists(null)) marker.delete(null);
        const launchIcon = iconFor(id('alpha'));
        launchIcon.activate(1);
        await until(() => marker.query_exists(null), 'native application launch');
        await until(() => !Main.overview.visible, 'launch hides overview');
        marker.delete(null);
        assert(equalIds(global.settings.get_strv('favorite-apps'), [pinned]), 'launch changed favorites');
        print('DASH_SUGGESTIONS_LAUNCH_OK');

        settings.set_boolean('learn-usage', false);
        settings.set_boolean('use-notifications', false);
        await toggle(false);
        print('DASH_TEST_STAGE performance-disabled');
        await measurePhase('disabled-again', reads, until, () => equalIds(ids(), [pinned]));
        assert(queueRedisplay() === originalQueue, 'performance cleanup restores queue');
        print('DASH_SUGGESTIONS_PERFORMANCE_OK');
        print('DASH_SUGGESTIONS_SMOKE_OK');
    } finally {
        if (state() === ACTIVE)
            await toggle(false);
        usage.get_most_used = originalUsage;
        parental.shouldShowApp = originalPolicy;
        global.settings.set_strv('favorite-apps', originalPinned);
        settings.set_uint('recommendation-count', originalCount);
        settings.set_boolean('show-marker', originalShowMarker);
        settings.set_uint('marker-size', originalMarkerSize);
        settings.set_string('marker-position', originalMarkerPosition);
        settings.set_boolean('learn-usage', originalLearn);
        settings.set_uint('history-reset-generation', originalReset);
        settings.set_boolean('use-notifications', originalNotifications);
        settings.set_strv('excluded-apps', originalExclusions);
        privacy.set_boolean('remember-app-usage', originalPrivacy);
        favorites.reload();
        Main.overview.hide();
    }
}
