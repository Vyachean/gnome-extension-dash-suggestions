// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Short real-Shell regression stage for running-app order reconciliation.
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import {ACTIVE, INACTIVE, assert, required, method, extensionSettings, dash as nativeDash, ids, iconEntries, queueRedisplay} from './native-fixture.js';

export const METRICS = {};
const UUID = 'dash-suggestions@vyachean.github.io';
const id = (name: string) => 'dash-test-' + name + '.desktop';
async function until(predicate: () => boolean, description: string) {
    for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        // oxlint-disable-next-line eslint/no-await-in-loop
        await Scripting.sleep(100);
    }
    throw new Error('Timed out: ' + description + '; current dash: ' + JSON.stringify(ids()));
}
function equalIds(actual: readonly string[], wanted: readonly string[]) { return JSON.stringify(actual) === JSON.stringify(wanted); }
function state() { return Number(Main.extensionManager.lookup(UUID)?.state); }
async function toggle(enabled: boolean) {
    const ok = enabled ? Main.extensionManager.enableExtension(UUID) : Main.extensionManager.disableExtension(UUID);
    assert(ok, 'Extension manager rejected toggle');
    await until(() => state() === (enabled ? ACTIVE : INACTIVE), 'extension state: ' + enabled);
}
async function checkRunningOrderRegression(settings: Gio.Settings, usageReads: () => number): Promise<void> {
    const tracker = Shell.WindowTracker.get_default();
    const system = Shell.AppSystem.get_default();
    const firstId = 'org.gnome.DashTest.Alpha.desktop';
    const secondId = 'org.gnome.DashTest.Beta.desktop';
    const processes: Gio.Subprocess[] = [];
    const dash = nativeDash();
    const redisplayDescriptor = Object.getOwnPropertyDescriptor(dash, '_redisplay');
    const queueDescriptor = Object.getOwnPropertyDescriptor(dash, '_queueRedisplay');
    let redisplays = 0;
    const originalRedisplay = method(dash, '_redisplay');
    let tracedQueue: (() => void) | null = null;
    let queueToRestore: (() => void) | null = null;
    const trace: Array<{kind: string; caller: string; dash: string[]; running: string[]; favorites: string[]}> = [];
    const record = (kind: string) => {
        trace.push({kind, caller: new Error().stack ?? '', dash: ids(),
            running: Shell.AppSystem.get_default().get_running().map(app => app.get_id()),
            favorites: global.settings.get_strv('favorite-apps')});
        if (trace.length > 40) trace.shift();
    };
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
            record('original redisplay');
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
        const stockQueue = queueRedisplay();
        tracedQueue = function(this: object, ...args: unknown[]) {
            record('stock queue request');
            Reflect.apply(stockQueue, this, args);
        };
        trace.length = 0;
        Reflect.set(dash, '_queueRedisplay', tracedQueue);
        await activateRunningWindow(disabledLeastRecent, 'disabled baseline');
        await until(() => nativeOrder()[0] === disabledLeastRecent, 'disabled baseline MRU changed');
        assert(nativeOrder()[0] !== disabledMru[0], 'stock Shell MRU did not reverse after focusing the other running window');
        assert(nativeOrder()[0] === disabledLeastRecent && nativeOrder()[1] === disabledActors[0] ||
            nativeOrder()[0] === disabledLeastRecent && nativeOrder()[1] === disabledActors[1],
            'stock Shell did not expose focused app at MRU head');
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'disabled MRU overview shown');
        await until(() => runningOrder().length === 2, 'disabled MRU actors settled');
        await Scripting.waitLeisure();
        const disabledShownActors = runningOrder();
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'disabled MRU overview hidden');
        const disabledHiddenActors = runningOrder();
        print('DASH_TEST_RUNNING_ORDER_STOCK_QUEUE ' + JSON.stringify({trace}));
        if (queueRedisplay() === tracedQueue) Reflect.set(dash, '_queueRedisplay', stockQueue);
        tracedQueue = null;
        print('DASH_TEST_RUNNING_ORDER_DISABLED_BASELINE ' + JSON.stringify({
            actors: disabledActors, mru: disabledMru, focused: disabledLeastRecent,
            actualFocusedWindow: global.display.focus_window?.get_id() ?? null,
            trackedFocusedApp: tracker.focus_app?.get_id() ?? null,
            reversedMru: nativeOrder(), shownActors: disabledShownActors, hiddenActors: disabledHiddenActors,
        }));

        await toggle(true);
        // Enabling replaces the native queue with the controller's owned
        // wrapper. Trace that live wrapper only during the controlled focus
        // window, then restore it before disable so teardown still sees and
        // restores its own method.
        queueToRestore = queueRedisplay();
        tracedQueue = function(this: object, ...args: unknown[]) {
            record('enabled queue request');
            Reflect.apply(required(queueToRestore, 'missing enabled queue'), this, args);
        };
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
        let baseline: string[] = runningOrder();
        const enabledMru = nativeOrder();
        assert(baseline.length === 2 && new Set(baseline).size === 2 &&
            enabledMru.length === 2 && new Set(enabledMru).size === 2, 'invalid enabled running order baseline');
        const enabledIds = ids();
        const recommendationPrefix = [id('pinned'), id('alpha'), id('beta'), id('gamma')];
        assert(equalIds(enabledIds.slice(0, recommendationPrefix.length), recommendationPrefix),
            'deterministic recommendation prefix was not pinned/alpha/beta/gamma: ' + JSON.stringify(enabledIds));
        const runningSuffix = enabledIds.slice(recommendationPrefix.length);
        assert(runningSuffix.length === 2 && new Set(runningSuffix).size === 2 &&
            runningSuffix.every(appId => baseline.includes(appId)) && baseline.every(appId => runningSuffix.includes(appId)),
            'actual distinct running suffix did not contain both native running apps: ' + JSON.stringify(enabledIds));
        let unchangedRecommendations = enabledIds;
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'enabled baseline hidden before focus regression');
        await Scripting.waitLeisure();
        await Scripting.sleep(300);
        // Count only the controlled acceptance window, after both native actors
        // and any qualified usage update from the launch/focus dwell have settled.
        redisplays = 0;
        trace.length = 0;
        Reflect.set(dash, '_queueRedisplay', tracedQueue);
        const enabledLeastRecent = required(enabledMru[enabledMru.length - 1], 'missing enabled least-recently-used app');
        const runFocusTrial = async (target: string, label: string, expectedIds: string[]) => {
            const beforeDwell = usageReads();
            const beforeRedisplays = redisplays;
            const beforeTrace = trace.length;
            const beforeIds = ids();
            const beforeActors = runningOrder();
            await activateRunningWindow(target, label);
            await until(() => nativeOrder()[0] === target, label + ' Shell MRU changed');
            await until(() => usageReads() > beforeDwell, label + ' qualified focus dwell');
            await Scripting.waitLeisure();
            await Scripting.sleep(300);
            const newTrace = trace.slice(beforeTrace);
            const queueRequests = newTrace.filter(item => item.kind === 'enabled queue request');
            const nativeQueues = newTrace.filter(item => item.kind === 'enabled queue request' &&
                /dash\.js:383\b/.test(item.caller));
            const delta = redisplays - beforeRedisplays;
            const afterIds = ids();
            const afterActors = runningOrder();
            print('DASH_TEST_RUNNING_ORDER_FOCUS_TRIAL ' + JSON.stringify({label, target,
                queueRequests: queueRequests.length, installedChangedQueues: nativeQueues.length,
                originalRedisplays: delta, beforeIds, afterIds, beforeActors, afterActors, trace: newTrace}));
            assert(equalIds(afterIds.slice(0, recommendationPrefix.length), recommendationPrefix),
                label + ' changed recommendation prefix: ' + JSON.stringify(afterIds));
            assert(afterActors.length === 2 && new Set(afterActors).size === 2 &&
                beforeActors.length === 2 && beforeActors.every(appId => afterActors.includes(appId)),
                label + ' changed actual running actor membership: ' + JSON.stringify({beforeActors, afterActors}));
            if (queueRequests.length === 1 && nativeQueues.length === 1) {
                assert(delta === 1,
                    label + ' original redisplay count was not attributable exactly to installed-changed queue');
                return {contaminated: true, count: redisplays, ids: afterIds, actors: afterActors};
            }
            assert(nativeQueues.length === 0 && queueRequests.length === 0,
                label + ' had a queue request other than one attributable installed-changed event');
            assert(delta === 0, label + ' caused an extra redisplay without a native installed-changed queue');
            assert(equalIds(afterIds, expectedIds), label + ' changed exact actor sequence without native queue: ' +
                JSON.stringify({expectedIds, afterIds}));
            return {contaminated: false, count: redisplays, ids: afterIds, actors: afterActors};
        };
        const firstTrial = await runFocusTrial(enabledLeastRecent, 'enabled focus regression', unchangedRecommendations);
        let cleanTrial = !firstTrial.contaminated;
        if (firstTrial.contaminated) {
            baseline = firstTrial.actors;
            unchangedRecommendations = firstTrial.ids;
            await Scripting.waitLeisure();
            await Scripting.sleep(1200);
            await until(() => equalIds(ids(), unchangedRecommendations), 'settled before bounded second focus trial');
            const secondTarget = enabledLeastRecent === firstId ? secondId : firstId;
            const secondTrial = await runFocusTrial(secondTarget, 'bounded second enabled focus regression', unchangedRecommendations);
            cleanTrial = !secondTrial.contaminated;
        }
        assert(cleanTrial, 'no uncontaminated actual focus/dwell trial had zero extra redisplays');
        baseline = runningOrder();
        unchangedRecommendations = ids();
        const redisplaysAfterRank = redisplays;
        if (queueRedisplay() === tracedQueue) Reflect.set(dash, '_queueRedisplay', queueToRestore);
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

        // Removing the final recommendation needs one cleanup pass. Once the
        // projection is empty, a genuine native invalidation must preserve
        // the stock Dash actor sequence without extension-only repair.
        const beforeEmptyProjection = ids();
        settings.set_uint('recommendation-count', 0);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.overview.animationInProgress, 'empty projection hidden');
        await until(() => equalIds(ids(), beforeEmptyProjection.slice(0, 1).concat(runningOrder())),
            'last recommendation cleanup');
        await Scripting.waitLeisure();
        const afterCleanup = redisplays;
        assert(afterCleanup > afterExclusionShow && afterCleanup <= afterExclusionShow + 1,
            'clearing the final recommendation did not coalesce its cleanup redisplay');
        Reflect.apply(queueRedisplay(), dash, []);
        await until(() => redisplays === afterCleanup + 1, 'empty projection native invalidation');
        const nativeEmptyResult = ids();
        await Scripting.waitLeisure();
        assert(equalIds(ids(), nativeEmptyResult), 'empty projection native redisplay caused an extension-only follow-up order change');
        assert(redisplays === afterCleanup + 1, 'empty projection caused an extension-only follow-up redisplay');
        print('DASH_TEST_RUNNING_ORDER_COUNTS ' + JSON.stringify({afterFocus: redisplaysAfterRank, afterExclusion}));
        print('DASH_SUGGESTIONS_RUNNING_ORDER_OK');
    } finally {
        if (tracedQueue !== null && queueToRestore !== null && queueRedisplay() === tracedQueue)
            Reflect.set(dash, '_queueRedisplay', queueToRestore);
        for (const process of processes) process.force_exit();
        await until(() => !system.get_running().some(app => [firstId, secondId].includes(app.get_id())), 'running-order fixtures stopped');
        settings.set_uint('recommendation-count', 3);
        settings.set_strv('excluded-apps', []);
        settings.set_boolean('learn-usage', false);
        if (state() === ACTIVE) await toggle(false);
        if (redisplayDescriptor === undefined) Reflect.deleteProperty(dash, '_redisplay');
        else Object.defineProperty(dash, '_redisplay', redisplayDescriptor);
        if (queueDescriptor === undefined) Reflect.deleteProperty(dash, '_queueRedisplay');
        else Object.defineProperty(dash, '_queueRedisplay', queueDescriptor);
        Main.overview.show();
        await until(() => Main.overview.visible && !Main.overview.animationInProgress, 'restore after running-order test');
    }
}

export async function run() {
    print('DASH_TEST_RUNNING_ORDER_ENTRY');
    print('DASH_TEST_RUNNING_ORDER_INITIAL ' + JSON.stringify({state: state(), overviewVisible: Main.overview.visible, dash: ids()}));
    await until(() => state() === ACTIVE, 'initial extension activation');
    const settings = extensionSettings();
    print('DASH_TEST_RUNNING_ORDER_START ' + JSON.stringify({state: state(), overviewVisible: Main.overview.visible, initialDash: ids()}));
    const system = Shell.AppSystem.get_default();
    const usage = Shell.AppUsage.get_default();
    const parental = ParentalControls.getDefault();
    const privacy = new Gio.Settings({schema_id: 'org.gnome.desktop.privacy'});
    const originalUsage = method(usage, 'get_most_used');
    const originalPolicy = method(parental, 'shouldShowApp');
    const originalPinned = global.settings.get_strv('favorite-apps');
    const originalPrivacy = privacy.get_boolean('remember-app-usage');
    const originalCount = settings.get_uint('recommendation-count');
    const originalExcluded = settings.get_strv('excluded-apps');
    const originalLearn = settings.get_boolean('learn-usage');
    const originalNotifications = settings.get_boolean('use-notifications');
    const app = (name: string) => required(system.lookup_app(id(name)), 'missing recommendation fixture app: ' + name);
    const pinned = id('pinned');
    const rankedApps = [app('pinned'), app('hidden'), app('alpha'), app('alpha'), app('beta'), app('gamma'), app('delta')];
    let reads = 0;
    usage.get_most_used = function() {
        reads++;
        return rankedApps;
    };
    parental.shouldShowApp = info => info.should_show();
    try {
        settings.set_boolean('learn-usage', false);
        settings.set_boolean('use-notifications', false);
        settings.set_strv('excluded-apps', []);
        settings.set_uint('recommendation-count', 3);
        privacy.set_boolean('remember-app-usage', true);
        global.settings.set_strv('favorite-apps', [pinned]);
        await toggle(false);
        print('DASH_TEST_STAGE running-order-regression');
        await checkRunningOrderRegression(settings, () => reads);
    } finally {
        if (state() === ACTIVE) await toggle(false);
        usage.get_most_used = originalUsage;
        parental.shouldShowApp = originalPolicy;
        global.settings.set_strv('favorite-apps', originalPinned);
        settings.set_uint('recommendation-count', originalCount);
        settings.set_strv('excluded-apps', originalExcluded);
        settings.set_boolean('learn-usage', originalLearn);
        settings.set_boolean('use-notifications', originalNotifications);
        privacy.set_boolean('remember-app-usage', originalPrivacy);
    }
}
