// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Standalone GNOME Shell 51 investigation. Never included in the extension archive.
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {assert, dash, equal, favorites, ids, markers, nativeAppIds, PINNED, RECOMMENDATIONS,
    settings, until, UUID, queueRedisplay, dashItems, itemsChanged, observeDashBoxChanges} from './deferred-fixture.js';

const ACTIVE = Number(Reflect.get(ExtensionState, 'ACTIVE'));
if (!Number.isFinite(ACTIVE)) throw new Error('GNOME 51 ACTIVE extension state unavailable');
const extState = () => Number(Main.extensionManager.lookup(UUID)?.state);
const expectedNative = [PINNED, 'dash-test-beta.desktop'];
const projected = RECOMMENDATIONS.filter(id => !expectedNative.includes(id));
let recommendationOrder = [...RECOMMENDATIONS];
type UsageMethod = typeof Shell.AppUsage.prototype.get_most_used;
type PolicyMethod = ReturnType<typeof ParentalControls.getDefault>['shouldShowApp'];
const recommendationSource: UsageMethod = function (this: unknown, ..._args: Parameters<UsageMethod>): ReturnType<UsageMethod> {
    return recommendationOrder.map(id => {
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
    let iconChurnScenario: Record<string, unknown> = {};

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

        const recoveryItemsBefore = dashItems();
        const boxObserver = observeDashBoxChanges();
        nativeQueue.call(dash());
        try {
            await until(() => itemsChanged(recoveryItemsBefore), 'visible native rebuild did not change Dash item identities');
            await until(() => equal(ids(), [...expectedNative, ...projected]) &&
                equal(markers(), projected), 'visible native rebuild did not recover ordered projection');
            assert((boxObserver.signals.includes('child-added') || boxObserver.signals.includes('actor-added')) &&
                (boxObserver.signals.includes('child-removed') || boxObserver.signals.includes('actor-removed')),
                'GNOME 51 Dash box did not connect both child mutation signals');
            assert(boxObserver.count() > 0, 'connected Dash box mutation signals did not report native rebuild callbacks');
        } finally {
            boxObserver.disconnect();
        }
        const recoveredItems = dashItems();
        await Scripting.sleep(500);
        visibleRecoveryScenario = {ids: ids(), markers: markers(), favorites: nativeAppIds(),
            projectionPresent: equal(ids(), [...expectedNative, ...projected]),
            nativeQueueInvoked: true, nativeRedisplayObserved: itemsChanged(recoveryItemsBefore),
            connectedBoxSignals: boxObserver.signals, boxMutationCallbacks: boxObserver.count()};
        assert(visibleRecoveryScenario['projectionPresent'], 'visible recovery changed projection order');
        assert(equal(markers(), projected), 'visible recovery did not restore recommendation markers');
        assert(equal(nativeAppIds(), expectedNative), 'visible recovery changed favorites');
        assert(visibleRecoveryScenario['nativeRedisplayObserved'], 'visible native queue did not rebuild Dash items');
        assert(!itemsChanged(recoveredItems), 'visible recovery identities changed during redraw/leisure');

        // Replace a displayed native icon while the controller is observing
        // the box, then return to baseline before exercising disable cleanup.
        const churnBefore = dashItems();
        const alphaBefore = churnBefore.map(item => item instanceof Dash.DashItemContainer && 'child' in item &&
            item.child instanceof Dash.DashIcon ? item.child : null).find(icon => icon !== null &&
                (() => { const app = Dash.Dash.getAppFromSource(icon); return app instanceof Shell.App && app.get_id() === 'dash-test-alpha.desktop'; })());
        const churnState = () => `ids=${JSON.stringify(ids())} markers=${JSON.stringify(markers())} favorites=${JSON.stringify(nativeAppIds())} excluded=${JSON.stringify(extensionSettings.get_strv('excluded-apps'))} visible=${Main.overview.visible}`;
        const alphaId = 'dash-test-alpha.desktop';
        extensionSettings.set_strv('excluded-apps', [alphaId]);
        await until(() => !ids().includes(alphaId) && !markers().includes(alphaId),
            'native icon churn did not remove alpha from projection; ' + churnState());
        const removedItems = dashItems();
        assert(!removedItems.some(item => item instanceof Dash.DashItemContainer && 'child' in item &&
            item.child instanceof Dash.DashIcon && Dash.Dash.getAppFromSource(item.child) instanceof Shell.App &&
            Dash.Dash.getAppFromSource(item.child).get_id() === alphaId),
        'excluded alpha native icon remained after removal; ' + churnState());
        extensionSettings.set_strv('excluded-apps', []);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not hide for churn reopen; ' + churnState());
        const churnFavorites = nativeAppIds();
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not reopen for churn; ' + churnState());
        await until(() => ids().includes(alphaId) && markers().includes(alphaId),
            'native icon churn did not restore alpha projection; ' + churnState());
        assert(itemsChanged(churnBefore), 'native icon churn did not replace Dash item identities; ' + churnState());
        const churnItems = dashItems();
        const replacement = churnItems.map(item => item instanceof Dash.DashItemContainer && 'child' in item &&
            item.child instanceof Dash.DashIcon ? item.child : null).find(icon => {
            if (icon === null) return false;
            const app = Dash.Dash.getAppFromSource(icon);
            return app instanceof Shell.App && app.get_id() === alphaId;
        });
        assert(replacement !== undefined && replacement !== null, 'fresh replacement icon missing after churn; ' + churnState());
        assert(alphaBefore !== undefined && alphaBefore !== null && replacement !== alphaBefore,
            'alpha DashIcon identity was not replaced by churn; oldFound=' + (alphaBefore !== undefined && alphaBefore !== null) +
            ' replacementFound=' + (replacement !== undefined && replacement !== null) +
            ' sameIdentity=' + (replacement === alphaBefore) + ' ' + churnState());
        replacement.set_hover(true);
        await until(() => replacement.hover, 'replacement DashIcon did not enter native hover state');
        const deltaId = 'dash-test-delta.desktop';
        recommendationOrder = [alphaId, deltaId, 'dash-test-beta.desktop'];
        await Scripting.sleep(50);
        queueRedisplay().call(dash());
        await Scripting.sleep(100);
        assert(equal(ids(), [...churnFavorites, alphaId, 'dash-test-gamma.desktop']) &&
            equal(markers(), [alphaId, 'dash-test-gamma.desktop']),
        'replacement hover did not freeze the current visible membership; ' + churnState());
        replacement.set_hover(false);
        await Scripting.sleep(100);
        assert(equal(ids(), [...churnFavorites, alphaId, 'dash-test-gamma.desktop']) &&
            equal(markers(), [alphaId, 'dash-test-gamma.desktop']),
        'shown Overview changed membership after hover release; ' + churnState());
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not hide for ranking reopen');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not reopen for ranking');
        await until(() => ids().includes(deltaId) && markers().includes(deltaId) &&
            !ids().includes('dash-test-gamma.desktop') && !markers().includes('dash-test-gamma.desktop'),
        () => 'next qualified Overview opening did not apply changed membership; ' + churnState());
        recommendationOrder = [...RECOMMENDATIONS];
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not hide for baseline restore; ' + churnState());
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'Overview did not reopen for baseline restore; ' + churnState());
        await until(() => equal(ids(), [...expectedNative, ...projected]) && equal(markers(), projected),
            () => 'native icon churn baseline did not restore; ' + churnState());
        iconChurnScenario = {nativeIconReplacementObserved: replacement !== alphaBefore, replacementHovered: true,
            restoredProjection: equal(ids(), [...expectedNative, ...projected])};

        assert(Main.extensionManager.disableExtension(UUID), 'final disable failed');
        await until(() => extState() !== ACTIVE, 'final disable did not settle');
        await until(() => equal(ids(), expectedNative), 'final native cleanup did not settle');
        assert(markers().length === 0, 'final disable left markers');
        assert(equal(nativeAppIds(), expectedNative), 'final disable changed favorites');
        assert(iconChurnScenario['nativeIconReplacementObserved'] && iconChurnScenario['restoredProjection'],
            'icon churn cleanup assertions failed');
        iconChurnScenario['replacementHovered'] = true;
        print('DASH_SUGGESTIONS_ICON_CHURN ' + JSON.stringify(iconChurnScenario));
        print('DASH_SUGGESTIONS_DEFERRED_LIFECYCLE_RESULT ' + JSON.stringify({
            nativePendingBeforeEnable: initialScenario, explicitNativeQueue: mappedScenario,
            hiddenTimeoutMs: 21000, hiddenNativeQueue: hiddenScenario,
            nextOverviewEntry: overviewEntryScenario, visibleRecovery: visibleRecoveryScenario,
            iconChurn: iconChurnScenario,
            finalIds: ids(), favorites: nativeAppIds(), markers: markers(),
        }));
    } finally {
        if (extState() === ACTIVE) {
            Main.extensionManager.disableExtension(UUID);
        }
        recommendationOrder = [...RECOMMENDATIONS];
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
