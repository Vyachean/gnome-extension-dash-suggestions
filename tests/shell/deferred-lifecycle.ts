// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Standalone GNOME Shell 51 investigation. Never included in the extension archive.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {assert, dash, equal, favorites, ids, markers, nativeAppIds, PINNED, RECOMMENDATIONS,
    settings, until, UUID, queueRedisplay, dashItems, itemsChanged} from './deferred-fixture.js';

const ACTIVE = Number(Reflect.get(ExtensionState, 'ACTIVE'));
if (!Number.isFinite(ACTIVE)) throw new Error('GNOME 51 ACTIVE extension state unavailable');
const extState = () => Number(Main.extensionManager.lookup(UUID)?.state);
const expectedNative = [PINNED, 'dash-test-beta.desktop'];
const projected = RECOMMENDATIONS.filter(id => !expectedNative.includes(id));
const expectedVisibleRecovery = GLib.getenv('DASH_TEST_EXPECT_VISIBLE_RECOVERY');
if (expectedVisibleRecovery !== 'true' && expectedVisibleRecovery !== 'false')
    throw new Error('DASH_TEST_EXPECT_VISIBLE_RECOVERY must be true or false');
type UsageMethod = typeof Shell.AppUsage.prototype.get_most_used;
type PolicyMethod = ReturnType<typeof ParentalControls.getDefault>['shouldShowApp'];
const recommendationSource: UsageMethod = function (this: unknown, ..._args: Parameters<UsageMethod>): ReturnType<UsageMethod> {
    return RECOMMENDATIONS.map(id => {
        const app = Shell.AppSystem.get_default().lookup_app(id);
        if (app === null) throw new Error('missing lifecycle fixture app: ' + id);
        return app;
    });
};
const syntheticPolicy: PolicyMethod = function (this: unknown, ...args: Parameters<PolicyMethod>): ReturnType<PolicyMethod> {
    const info = args[0];
    const shouldShow = Reflect.get(info, 'should_show');
    if (typeof shouldShow !== 'function') throw new Error('native app visibility API unavailable');
    return Reflect.apply(shouldShow, info, []);
};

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
    const oldUsage: typeof usage.get_most_used = Reflect.get(usage, 'get_most_used');
    const oldPolicy: typeof parental.shouldShowApp = Reflect.get(parental, 'shouldShowApp');
    let initialScenario: Record<string, unknown> = {};
    let mappedScenario: Record<string, unknown> = {};
    let hiddenScenario: Record<string, unknown> = {};
    let overviewEntryScenario: Record<string, unknown> = {};
    let visibleRecoveryScenario: Record<string, unknown> = {};
    let overlappingTransitionScenario: Record<string, unknown> = {};

    try {
        if (extState() === ACTIVE) {
            assert(Main.extensionManager.disableExtension(UUID), 'initial disable failed');
            await until(() => extState() !== ACTIVE, 'initial extension disable did not settle');
        }
        // Keep the Dash mapped for all observations except the explicit hidden
        // timeout scenario; otherwise initial deferred work waits 20 seconds.
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not map for native baseline');
        const nativeQueue = queueRedisplay();
        global.settings.set_strv('favorite-apps', [PINNED]);
        favorites().reload();
        await until(() => equal(ids(), [PINNED]), 'native baseline did not settle');
        assert(markers().length === 0, 'markers present in native baseline');

        // Set and settle the fixture favorites before queueing, so this
        // observation cannot be attributed to favorites.reload().
        global.settings.set_strv('favorite-apps', expectedNative);
        favorites().reload();
        await until(() => equal(ids(), expectedNative), 'native favorites setup did not settle');
        // Shell constructed Dash earlier and bound its original _redisplay
        // callback into DeferredWorkManager. Queue it while disabled, then
        // enable without another favorite change or reload.
        nativeQueue.call(dash());
        extensionSettings.set_boolean('learn-usage', false);
        extensionSettings.set_boolean('use-notifications', false);
        extensionSettings.set_strv('excluded-apps', []);
        extensionSettings.set_uint('recommendation-count', 3);
        privacy.set_boolean('remember-app-usage', true);
        usage.get_most_used = recommendationSource;
        parental.shouldShowApp = syntheticPolicy;
        assert(Main.extensionManager.enableExtension(UUID), 'enable failed with native work pending');
        await until(() => extState() === ACTIVE, 'extension did not enable');
        await Scripting.sleep(500);
        initialScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected])};

        // Invoke the constructor-bound native queue explicitly with favorites
        // unchanged. This isolates native redisplay from favorites.reload().
        const mappedItemsBefore = dashItems();
        nativeQueue.call(dash());
        await Scripting.sleep(500);
        mappedScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected]),
            nativeQueueInvoked: true, nativeRedisplayObserved: itemsChanged(mappedItemsBefore)};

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
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not hide');
        const hiddenItemsBefore = dashItems();
        nativeQueue.call(dash());
        await Scripting.sleep(21_000);
        hiddenScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected]),
            nativeQueueInvoked: true, nativeRedisplayObserved: itemsChanged(hiddenItemsBefore)};

        // Check the next Overview entry after hidden timeout loss, then queue
        // native work while visible to see whether a real redisplay recovers
        // the projection. Neither observation changes favorites.
        const entryItemsBefore = dashItems();
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress,
            'Overview did not reopen after hidden timeout');
        await Scripting.sleep(500);
        overviewEntryScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected]),
            nativeRedisplayObserved: itemsChanged(entryItemsBefore)};
        assert(equal(nativeAppIds(), expectedNative), 'next Overview entry changed native favorites');
        assert(overviewEntryScenario['projectionPresent'],
            'next Overview entry did not restore ordered recommendations');
        assert(equal(markers(), projected), 'next Overview entry did not restore recommendation markers in order');

        const recoveryItemsBefore = dashItems();
        nativeQueue.call(dash());
        await Scripting.sleep(500);
        visibleRecoveryScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected]),
            nativeQueueInvoked: true, nativeRedisplayObserved: itemsChanged(recoveryItemsBefore)};
        assert(visibleRecoveryScenario['nativeRedisplayObserved'],
            'visible native queue did not rebuild Dash items for rollback comparison');
        assert(visibleRecoveryScenario['projectionPresent'] === (expectedVisibleRecovery === 'true'),
            'visible native rebuild recovery did not match configured comparison expectation');
        assert(equal(markers(), expectedVisibleRecovery === 'true' ? projected : []),
            'visible native rebuild markers did not match configured comparison expectation');
        assert(equal(nativeAppIds(), expectedNative), 'visible native rebuild changed native favorites');

        // Re-enter Overview after the visible rebuild to verify lifecycle
        // reconciliation restores the recommendation projection again.
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress,
            'Overview did not hide after visible native rebuild');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress,
            'Overview did not reopen after visible native rebuild');
        await Scripting.sleep(500);
        const subsequentEntryScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected])};
        assert(subsequentEntryScenario['projectionPresent'],
            'subsequent Overview entry did not restore ordered recommendations');
        assert(equal(markers(), projected), 'subsequent Overview entry did not restore recommendation markers in order');
        assert(equal(nativeAppIds(), expectedNative), 'subsequent Overview entry changed native favorites');

        // Bound the rollback observation to a rapid hide/show reversal while
        // the same native Dash and synthetic favorites remain installed.
        Main.overview.hide();
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress,
            'Overview did not settle after overlapping hide/show');
        await Scripting.sleep(500);
        overlappingTransitionScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected])};
        assert(equal(ids(), [...expectedNative, ...projected]),
            'overlapping Overview transition did not retain ordered recommendation IDs');
        assert(equal(markers(), projected),
            'overlapping Overview transition did not retain ordered recommendation markers');
        assert(equal(nativeAppIds(), expectedNative), 'overlapping Overview transition changed native favorites');

        assert(Main.extensionManager.disableExtension(UUID), 'final disable failed');
        await until(() => extState() !== ACTIVE, 'final disable did not settle');
        await until(() => equal(ids(), expectedNative), 'final native cleanup did not settle');
        assert(markers().length === 0, 'final disable left markers');
        assert(equal(nativeAppIds(), expectedNative), 'final disable changed favorites');
        print('DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_RESULT ' + JSON.stringify({
            nativePendingBeforeEnable: initialScenario, explicitNativeQueue: mappedScenario,
            hiddenTimeoutMs: 21000, hiddenNativeQueue: hiddenScenario,
            nextOverviewEntry: overviewEntryScenario, visibleRecovery: visibleRecoveryScenario,
            subsequentOverviewEntry: subsequentEntryScenario,
            overlappingOverviewTransition: overlappingTransitionScenario,
            finalIds: ids(), favorites: nativeAppIds(), markers: markers(), errors: [],
            expectedVisibleRecovery: expectedVisibleRecovery === 'true',
        }));
    } catch (error) {
        print('DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_ERROR ' + JSON.stringify({
            expectedVisibleRecovery: expectedVisibleRecovery === 'true',
            nativePendingBeforeEnable: initialScenario, explicitNativeQueue: mappedScenario,
            hiddenNativeQueue: hiddenScenario, nextOverviewEntry: overviewEntryScenario,
            visibleRecovery: visibleRecoveryScenario,
            overlappingOverviewTransition: overlappingTransitionScenario,
            errors: [String(error)],
        }));
        throw error;
    } finally {
        if (extState() === ACTIVE) {
            Main.extensionManager.disableExtension(UUID);
        }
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
