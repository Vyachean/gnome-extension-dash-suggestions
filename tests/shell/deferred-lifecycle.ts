// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Standalone GNOME Shell 51 investigation. Never included in the extension archive.
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {assert, dash, equal, favorites, ids, markers, nativeAppIds, PINNED, RECOMMENDATIONS,
    settings, until, UUID, queueRedisplay} from './deferred-fixture.js';

const ACTIVE = Number(Reflect.get(ExtensionState, 'ACTIVE'));
if (!Number.isFinite(ACTIVE)) throw new Error('GNOME 51 ACTIVE extension state unavailable');
const extState = () => Number(Main.extensionManager.lookup(UUID)?.state);
const favoriteBeta = 'dash-test-beta.desktop';
const expectedNative = [PINNED, favoriteBeta];
const projected = RECOMMENDATIONS.filter(id => !expectedNative.includes(id));

export const METRICS = {};

export async function run(): Promise<void> {
    const ext = Main.extensionManager.lookup(UUID);
    assert(ext !== null, 'extension missing from Shell extension manager');
    const oldIds = nativeAppIds();
    const oldCount = settings().get_uint('recommendation-count');
    const extensionSettings = settings();
    const oldLearn = extensionSettings.get_boolean('learn-usage');
    const oldNotifications = extensionSettings.get_boolean('use-notifications');
    const oldExclusions = extensionSettings.get_strv('excluded-apps');
    const privacy = new Gio.Settings({schema_id: 'org.gnome.desktop.privacy'});
    const oldPrivacy = privacy.get_boolean('remember-app-usage');
    const usage = Shell.AppUsage.get_default();
    const parental = ParentalControls.getDefault();
    const oldUsage = usage.get_most_used;
    const oldPolicy = parental.shouldShowApp;
    const nativeQueue = queueRedisplay();
    let extensionQueue: () => void = nativeQueue;
    let extensionQueueCalls = 0;
    const observedQueue = function (this: unknown): void {
        extensionQueueCalls++;
        extensionQueue.call(this);
    };

    try {
        if (extState() === ACTIVE) {
            assert(Main.extensionManager.disableExtension(UUID), 'initial disable failed');
            await until(() => extState() !== ACTIVE, 'initial extension disable did not settle');
        }
        global.settings.set_strv('favorite-apps', [PINNED]);
        favorites().reload();
        await until(() => equal(ids(), [PINNED]), 'native baseline did not settle');
        assert(markers().length === 0, 'markers present in native baseline');

        // Shell constructed the Dash earlier and bound its original _redisplay
        // callback into DeferredWorkManager. Queue that native work while
        // disabled, then immediately install the fixture favorite change.
        // Enabling replaces only _queueRedisplay; the pending callback keeps
        // the native bound callback and will read the current real favorites.
        nativeQueue.call(dash());
        global.settings.set_strv('favorite-apps', expectedNative);
        favorites().reload();
        extensionSettings.set_boolean('learn-usage', false);
        extensionSettings.set_boolean('use-notifications', false);
        extensionSettings.set_strv('excluded-apps', []);
        extensionSettings.set_uint('recommendation-count', 3);
        privacy.set_boolean('remember-app-usage', true);
        usage.get_most_used = () => RECOMMENDATIONS.map(id => {
            const app = Shell.AppSystem.get_default().lookup_app(id);
            if (app === null) throw new Error('missing lifecycle fixture app: ' + id);
            return app;
        });
        parental.shouldShowApp = info => info.should_show();
        assert(Main.extensionManager.enableExtension(UUID), 'enable failed with native work pending');
        await until(() => extState() === ACTIVE, 'extension did not enable');
        extensionQueue = queueRedisplay();
        assert(Reflect.set(dash(), '_queueRedisplay', observedQueue), 'cannot observe extension queue wrapper');
        await until(() => equal(ids(), [...expectedNative, ...projected]), 'native deferred work and recommendation pass did not settle');
        await until(() => equal(markers(), projected), 'extension projection markers did not settle');
        assert(equal(nativeAppIds(), expectedNative), 'projection mutated native favorite settings');
        assert(new Set(ids()).size === ids().length, 'native callback and extension pass duplicated Dash IDs');

        // A mapped Overview work request exercises the actor-mapped path. Call
        // the constructor-bound native queue directly to bypass the extension
        // wrapper, while also counting extension-owned queue invocations.
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not map');
        const before = extensionQueueCalls;
        // Change favorite order while the Dash is mapped. Native deferred
        // work must commit this real native order without invoking the
        // extension-owned queue wrapper or retaining suggestion markers.
        const mappedNative = [favoriteBeta, PINNED];
        global.settings.set_strv('favorite-apps', mappedNative);
        favorites().reload();
        nativeQueue.call(dash());
        await until(() => equal(ids(), mappedNative), 'mapped native deferred redisplay did not commit real favorite order');
        await until(() => markers().length === 0, 'native deferred redisplay left stale recommendation markers');
        assert(extensionQueueCalls === before, 'native bound redisplay re-entered extension queue');
        assert(equal(nativeAppIds(), mappedNative), 'mapped redisplay changed favorite settings');
        global.settings.set_strv('favorite-apps', expectedNative);
        favorites().reload();
        nativeQueue.call(dash());
        await until(() => equal(ids(), expectedNative), 'mapped native redisplay did not restore favorite order');
        const queueHook: unknown = Reflect.get(dash(), '_queueRedisplay');
        assert(typeof queueHook === 'function', 'extension queue hook missing');
        Reflect.apply(queueHook, dash(), []);
        await until(() => equal(ids(), [...expectedNative, ...projected]), 'extension-owned pass did not restore recommendation projection');
        await until(() => equal(markers(), projected), 'extension-owned pass did not restore recommendation markers');
        assert(extensionQueueCalls > before, 'extension-owned queue pass was not observed');

        assert(Reflect.set(dash(), '_queueRedisplay', extensionQueue), 'cannot restore extension queue hook');
        assert(Main.extensionManager.disableExtension(UUID), 'disable failed');
        await until(() => extState() !== ACTIVE, 'extension did not disable');
        await until(() => equal(ids(), expectedNative), 'disable left projected IDs after native cleanup');
        assert(markers().length === 0, 'disable left recommendation markers');
        assert(equal(nativeAppIds(), expectedNative), 'disable changed favorites');

        // Re-enable with the Overview mapped, then hide it before queueing new
        // native deferred work. With the Dash unmapped GNOME 51 settles this
        // through the DeferredWorkManager timeout rather than the mapped idle.
        assert(Main.extensionManager.enableExtension(UUID), 're-enable failed');
        await until(() => extState() === ACTIVE, 'extension did not re-enable');
        extensionQueue = queueRedisplay();
        assert(Reflect.set(dash(), '_queueRedisplay', extensionQueue), 'cannot restore extension queue hook after enable');
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not hide');
        nativeQueue.call(dash());
        await Scripting.sleep(21_000);
        assert(equal(ids(), [...expectedNative, ...projected]), 'hidden native timeout lost projected order');
        assert(equal(nativeAppIds(), expectedNative), 'hidden timeout changed favorites');
        assert(new Set(ids()).size === ids().length, 'hidden timeout duplicated native or projected IDs');

        assert(Main.extensionManager.disableExtension(UUID), 'final disable failed');
        await until(() => extState() !== ACTIVE, 'final disable did not settle');
        await until(() => equal(ids(), expectedNative), 'final native cleanup did not settle');
        assert(markers().length === 0, 'final disable left markers');
        assert(equal(nativeAppIds(), expectedNative), 'final disable changed favorites');
        print('DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_OK ' + JSON.stringify({
            nativeBeforeEnable: true, mappedNativePass: true, hiddenTimeoutMs: 21000,
            extensionQueueCalls, finalIds: ids(), favorites: nativeAppIds(), markers: markers(),
        }));
    } finally {
        if (extState() === ACTIVE) {
            Reflect.set(dash(), '_queueRedisplay', extensionQueue);
            Main.extensionManager.disableExtension(UUID);
        }
        Reflect.set(dash(), '_queueRedisplay', nativeQueue);
        usage.get_most_used = oldUsage;
        parental.shouldShowApp = oldPolicy;
        global.settings.set_strv('favorite-apps', oldIds);
        favorites().reload();
        extensionSettings.set_uint('recommendation-count', oldCount);
        extensionSettings.set_boolean('learn-usage', oldLearn);
        extensionSettings.set_boolean('use-notifications', oldNotifications);
        extensionSettings.set_strv('excluded-apps', oldExclusions);
        privacy.set_boolean('remember-app-usage', oldPrivacy);
        Main.overview.hide();
    }
}
