// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Shell from "gi://Shell";
import * as AppFavorites from "resource:///org/gnome/shell/ui/appFavorites.js";
import * as ParentalControls from "resource:///org/gnome/shell/misc/parentalControlsManager.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import type { DashSource } from "./native-dash.js";
import type { FavoriteReaders } from "./projection.js";
import { type UsageHistory, rankRecommendations } from "./recommendations.js";
import { isMarkerCorner } from "./marker-sizing.js";
import { HistorySession } from "./history-session.js";
import { stateHistory, NotificationTitleKeyStore, purgeNotificationTitleKey } from "./state-history.js";
import { localTime, observeFocus } from "./focus-collector.js";
import { observeNotifications, observeNotificationArrivals } from "./notification-context.js";
import { NotificationAffinityModel } from "./notification-affinity.js";
import { workspaceRunningApps } from "./workspace-context.js";
import { sessionAllowsOptionalContext } from "./notification-policy.js";
import type { NotificationTitleContext } from "./notification-context.js";

declare function logError(error: unknown, message: string): void;

function report(error: unknown): void {
  logError(error, "Dash Suggestions history operation failed");
}

function cleanup(operation: () => void): void {
  try { operation(); } catch (error) { logError(error, "Dash Suggestions Shell context cleanup failed"); }
}

interface ParentalFilterSignals {
  connect(signal: "app-filter-changed", callback: () => void): number;
  disconnect(id: number): void;
}

// Collects Shell inputs; the ranker does not depend on this module.
export interface ShellSourceDependencies {
  purgeTitleKey: () => Promise<void>;
  observeNotifications: typeof observeNotifications;
  observeNotificationArrivals: typeof observeNotificationArrivals;
  sessionMode: {
    allowsOptionalContext(): boolean;
    connect(callback: () => void): number;
    disconnect(id: number): void;
  };
}

export function createShellSource(settings: Gio.Settings, markerAssetUri = "", dependencies: Partial<ShellSourceDependencies> = {}): DashSource<Shell.App> {
  const purgeTitleKey = dependencies.purgeTitleKey ?? purgeNotificationTitleKey;
  const startNotifications = dependencies.observeNotifications ?? observeNotifications;
  const startTitleObserver = dependencies.observeNotificationArrivals ?? observeNotificationArrivals;
  const sessionMode = dependencies.sessionMode ?? {
    allowsOptionalContext: () => sessionAllowsOptionalContext(Main.sessionMode),
    connect: (callback: () => void) => Main.sessionMode.connect("updated", callback),
    disconnect: (id: number) => Main.sessionMode.disconnect(id),
  };
  // Generated declarations do not represent these verified GNOME 51 methods.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const favorites = AppFavorites.getAppFavorites() as unknown as FavoriteReaders<Shell.App>;
  const appSystem = Shell.AppSystem.get_default();
  const parental = ParentalControls.getDefault();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const parentalSignals = parental as unknown as ParentalFilterSignals;
  const privacy = new Gio.Settings({ schema_id: "org.gnome.desktop.privacy" });

  const permitted = (app: Shell.App): boolean => {
    const info = app.get_app_info();
    return info !== null && info.should_show() && parental.shouldShowApp(info);
  };
  const learningAllowed = (): boolean => settings.get_boolean("learn-usage") &&
    privacy.get_boolean("remember-app-usage");
  let titleLifetime = 0;
  let historyRestore: Promise<void> | null = null;
  const titlePreferenceAllowed = (): boolean => settings.get_boolean("use-notification-affinity") &&
    learningAllowed() && settings.get_uint("title-key-revoke-generation") === settings.get_uint("title-key-revoke-acknowledged") &&
    settings.get_uint("history-reset-generation") === settings.get_uint("history-reset-ack-generation");
  const titleAffinityAllowed = (): boolean => titlePreferenceAllowed() && sessionMode.allowsOptionalContext();
  const notificationAffinity = new NotificationAffinityModel();
  const session = new HistorySession(stateHistory, Date.now, (id) => {
    const app = appSystem.lookup_app(id);
    return app !== null && permitted(app);
  }, notificationAffinity, () => titlePreferenceAllowed() ? titleLifetime : null);
  const canLearn = (): boolean => learningAllowed() && session.ready && settings.get_uint("recommendation-count") > 0;

  const runningApps = (): string[] => {
    const running = appSystem.get_running().filter(permitted);
    try {
      return workspaceRunningApps(running, global.workspace_manager.get_active_workspace());
    } catch {
      return running.map((app) => app.get_id());
    }
  };
  let notifications: ReturnType<typeof observeNotifications> | null = null;
  let titleObserver: ReturnType<typeof observeNotificationArrivals> | null = null;
  let titleKeyStore: NotificationTitleKeyStore | null = null;
  let titleContexts: { senderAppId: string; titleKey: string }[] = [];
  let titleObservation = 0;
  const notificationAllowed = (): boolean => privacy.get_boolean("remember-app-usage") &&
    settings.get_boolean("use-notifications") && settings.get_uint("recommendation-count") > 0;
  const generation = (): number => settings.get_uint("history-reset-generation");

  return {
    favorites,
    showMarker: () => settings.get_boolean("show-marker"),
    markerSize: () => settings.get_uint("marker-size"),
    markerPosition: () => {
      const value = settings.get_string("marker-position");
      return isMarkerCorner(value) ? value : "top-right";
    },
    markerAssetUri,
    subscribeMarker: (refresh) => {
      const ids: number[] = [];
      let active = true;
      const guardedRefresh = (): void => { if (active) refresh(); };
      const disconnect = (): void => {
        if (!active) return;
        active = false;
        for (const id of ids.splice(0)) cleanup(() => settings.disconnect(id));
      };
      try {
        ids.push(settings.connect("changed::show-marker", guardedRefresh));
        ids.push(settings.connect("changed::marker-size", guardedRefresh));
        ids.push(settings.connect("changed::marker-position", guardedRefresh));
      } catch (error) {
        disconnect();
        throw error;
      }
      return disconnect;
    },
    getDisplayed: () => new Set([
      ...Object.keys(favorites.getFavoriteMap()),
      ...appSystem.get_running().map((app) => app.get_id()),
    ]),
    getNativeRunningOrder: () => appSystem.get_running().map((app) => app.get_id()),
    getRequestedCount: () => privacy.get_boolean("remember-app-usage")
      ? settings.get_uint("recommendation-count") : 0,
    filterAllowed: (apps) => {
      if (!privacy.get_boolean("remember-app-usage")) return [];
      const excluded = new Set(settings.get_strv("excluded-apps"));
      return apps.flatMap((app) => {
        const id = app.get_id();
        const installed = appSystem.lookup_app(id);
        return !excluded.has(id) && installed !== null && permitted(installed) ? [installed] : [];
      });
    },
    exclude: (id) => {
      if (!settings.is_writable("excluded-apps")) return false;
      const current = settings.get_strv("excluded-apps");
      if (current.includes(id)) return true;
      return settings.set_strv("excluded-apps", [...current, id]);
    },
    select: (count, displayed, previousIds) => {
      if (count <= 0 || !privacy.get_boolean("remember-app-usage")) return [];
      const usage = Shell.AppUsage.get_default().get_most_used();
      const eligible = new Map<string, Shell.App>();
      for (const app of usage) {
        if (permitted(app)) eligible.set(app.get_id(), app);
      }
      const now = Date.now();
      const history = learningAllowed() ? session.snapshot(now, { ...localTime(now), runningApps: runningApps() }) : new Map<string, UsageHistory>();
      const notificationScores = notificationAllowed() ? notifications?.snapshot(now) : undefined;
      const combinedNotifications = notificationScores === undefined && !titleAffinityAllowed()
        ? undefined : new Map(notificationScores ?? []);
      if (titleAffinityAllowed() && combinedNotifications !== undefined) {
        for (const context of titleContexts) {
          const sender = appSystem.lookup_app(context.senderAppId);
          if (sender === null || !permitted(sender)) continue;
          for (const [id, score] of notificationAffinity.scores(context.senderAppId, context.titleKey, now)) {
            const target = appSystem.lookup_app(id);
            if (target !== null && permitted(target)) combinedNotifications.set(id, Math.max(combinedNotifications.get(id) ?? 0, score));
          }
        }
      }
      for (const id of [...history.keys(), ...(combinedNotifications?.keys() ?? [])]) {
        if (eligible.has(id)) continue;
        const app = appSystem.lookup_app(id);
        if (app !== null && permitted(app)) eligible.set(id, app);
      }
      return rankRecommendations({
        eligibleIds: [...eligible.keys()],
        displayed,
        excluded: new Set(settings.get_strv("excluded-apps")),
        previousIds,
        useTimeContext: settings.get_boolean("use-time-context"),
        useAppContext: settings.get_boolean("use-app-context"),
        usagePrior: usage.map((app) => app.get_id()),
        enabled: true,
        history,
        ...(combinedNotifications === undefined ? {} : { notifications: combinedNotifications }),
        now,
        count,
      }).flatMap((id) => {
        const app = eligible.get(id);
        return app === undefined ? [] : [app];
      });
    },
    subscribe: (refresh) => {
      const disconnects: (() => void)[] = [];
      let alive = true;
      let disconnected = false;
      let titleObserverOwnership = 0;
      let saveTimer = 0;
      const cancelSave = (): void => {
        const timer = saveTimer;
        saveTimer = 0;
        if (timer !== 0) GLib.Source.remove(timer);
      };
      const disconnect = (): void => {
        if (disconnected) return;
        disconnected = true;
        alive = false;
        titleLifetime += 1;
        titleObserverOwnership += 1;
        const ordinary = notifications;
        notifications = null;
        const observer = titleObserver;
        titleObserver = null;
        titleObservation += 1;
        const store = titleKeyStore;
        titleKeyStore = null;
        titleContexts = [];
        const removals = disconnects.splice(0);
        cleanup(cancelSave);
        if (ordinary !== null) cleanup(() => ordinary.dispose());
        if (observer !== null) cleanup(() => observer.dispose());
        if (store !== null) cleanup(() => store.revoke());
        for (const remove of removals) cleanup(remove);
        try {
          if (learningAllowed()) session.close().catch(report);
          else session.reset(generation(), false).catch(report);
        } catch (error) { report(error); }
      };
      try {
        const collector = observeFocus((id, now, time) => {
          if (!alive || !canLearn() || !session.record(id, now, { ...time, runningApps: runningApps() })) return;
          // Ranking invalidation is independent of persistence throttling.
          refresh();
          if (saveTimer !== 0) return;
          // Coalesce activations into one write, at most once per 30 seconds.
          saveTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 30, () => {
            if (!alive) return GLib.SOURCE_REMOVE;
            saveTimer = 0;
            if (learningAllowed()) session.flush().catch(report);
            return GLib.SOURCE_REMOVE;
          });
        }, canLearn, permitted, () => session.forgetPrevious());
        disconnects.push(collector.dispose);
        const tracker = Shell.WindowTracker.get_default();
        const permittedFocus = (): string | null => {
          const app = tracker.focus_app;
          return sessionMode.allowsOptionalContext() && app !== null && permitted(app) ? app.get_id() : null;
        };
        let previousFocus = permittedFocus();
        const focusSignal = tracker.connect("notify::focus-app", () => {
          if (!alive) return;
          const app = tracker.focus_app;
          const id = sessionMode.allowsOptionalContext() && app !== null && permitted(app) ? app.get_id() : null;
          if (id !== null && previousFocus !== null && id !== previousFocus && titleAffinityAllowed() &&
              notificationAffinity.activate({ appId: id, time: Date.now() })) {
            session.markDirty();
            refresh();
            if (saveTimer === 0) saveTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 30, () => {
              if (!alive) return GLib.SOURCE_REMOVE;
              saveTimer = 0;
              if (learningAllowed()) session.flush().catch(report);
              return GLib.SOURCE_REMOVE;
            });
          }
          previousFocus = id;
        });
        disconnects.push(() => tracker.disconnect(focusSignal));
        const reconcileNotifications = (): void => {
          if (!alive) return;
          if (notificationAllowed()) {
            if (notifications === null) {
              try { notifications = startNotifications(() => { if (alive) refresh(); }); }
              catch (error) { logError(error, "Dash Suggestions notification context unavailable"); }
            }
          } else {
            const observer = notifications;
            notifications = null;
            if (observer !== null) cleanup(() => observer.dispose());
          }
          if (titleAffinityAllowed()) {
            if (titleObserver === null) {
              try {
                const store = titleKeyStore ?? new NotificationTitleKeyStore();
                titleKeyStore = store;
                const ownership = ++titleObserverOwnership;
                type QueuedTitleContext = import("./notification-context.js").NotificationTitleContext & { readonly timeline: number };
                let pending: readonly QueuedTitleContext[] | null = null;
                let running = false;
                const epoch = titleLifetime;
                titleObserver = startTitleObserver(titleAffinityAllowed, (contexts: readonly NotificationTitleContext[]) => {
                  if (!alive || epoch !== titleLifetime || ownership !== titleObserverOwnership || titleKeyStore !== store) return;
                  notificationAffinity.reconcile(Date.now());
                  const timeline = notificationAffinity.timelineIdentity();
                  pending = contexts.map((context) => ({ ...context, timeline }));
                  titleObservation += 1;
                  if (running) return;
                  running = true;
                  const authorized = (revision: number): boolean => alive && epoch === titleLifetime && ownership === titleObserverOwnership && revision === titleObservation && titleAffinityAllowed() && titleKeyStore === store;
                  void (async () => {
                    try {
                      while (pending !== null) {
                        const revision = titleObservation;
                        const current = pending;
                        pending = null;
                        const next: { senderAppId: string; titleKey: string }[] = [];
                        for (const context of current) {
                          if (!authorized(revision)) break;
                          const sender = appSystem.lookup_app(context.senderAppId);
                          if (sender === null || !permitted(sender)) continue;
                          // Keep title reads bounded to one authorized current observation.
                          // oxlint-disable-next-line no-await-in-loop
                          const titleKey = await store.digest(context.getTitle, () => authorized(revision), () => notificationAffinity.clear());
                          if (!authorized(revision)) break;
                          if (titleKey === null) continue;
                          if (context.arrival) notificationAffinity.arrive({ senderAppId: context.senderAppId, titleKey, time: context.time }, context.timeline);
                          next.push({ senderAppId: context.senderAppId, titleKey });
                        }
                        if (authorized(revision)) { titleContexts = next; refresh(); }
                      }
                    } finally { running = false; }
                  })().catch((error: unknown) => logError(error, "Dash Suggestions notification title affinity unavailable"));
                });
              } catch (error) {
                if (titleKeyStore !== null) {
                  const failedStore = titleKeyStore;
                  titleKeyStore = null;
                  cleanup(() => failedStore.revoke());
                }
                logError(error, "Dash Suggestions notification title affinity unavailable");
              }
            }
          } else if (!titlePreferenceAllowed()) {
            const titleWasActive = titleObserver !== null || titleKeyStore !== null || titleContexts.length > 0;
            const observer = titleObserver;
            titleObserver = null;
            titleObserverOwnership += 1;
            const store = titleKeyStore;
            titleKeyStore = null;
            titleLifetime += 1;
            titleContexts = [];
            notificationAffinity.clear();
            if (observer !== null) cleanup(() => observer.dispose());
            if (store !== null) cleanup(() => store.revoke());
            if (titleWasActive) {
              const requested = settings.get_uint("title-key-revoke-generation");
              if (requested === settings.get_uint("title-key-revoke-acknowledged")) settings.set_uint("title-key-revoke-generation", (requested + 1) % 4294967296);
              session.markDirty();
              if (learningAllowed()) session.flush().catch(report);
            }
          } else {
            // Temporary session restriction: invalidate queued reads and live
            // contexts while preserving the key and durable learned rows.
            titleObservation += 1;
            titleObserverOwnership += 1;
            titleContexts = [];
            notificationAffinity.clearPending();
            const observer = titleObserver;
            titleObserver = null;
            if (observer !== null) cleanup(() => observer.dispose());
          }
        };
        const reconcile = (): void => {
          if (!alive) return;
          collector.reconcile();
          refresh();
        };
        const restore = (): void => {
          if (!alive) return;
          const resetGeneration = generation();
          const requested = settings.get_uint("title-key-revoke-generation");
          const resetPending = resetGeneration !== settings.get_uint("history-reset-ack-generation");
          const pending = requested !== settings.get_uint("title-key-revoke-acknowledged");
          const lifecycle = titleLifetime;
          const sessionOpen = learningAllowed() ? session.open(resetGeneration) : Promise.resolve();
          historyRestore = sessionOpen;
          const purge = pending || resetPending ? purgeTitleKey() : Promise.resolve();
          purge.then(async () => {
            if (!alive || lifecycle !== titleLifetime || resetGeneration !== generation() ||
                requested !== settings.get_uint("title-key-revoke-generation")) return;
            // A title revoke is durable only after the history read has also
            // completed its sanitized write. Keep the generation pending on
            // read or write failure so a later enable retries cleanup.
            await sessionOpen;
            if (!alive || lifecycle !== titleLifetime || resetGeneration !== generation() ||
                requested !== settings.get_uint("title-key-revoke-generation")) return;
            if (pending) settings.set_uint("title-key-revoke-acknowledged", requested);
            if (resetPending) settings.set_uint("history-reset-ack-generation", resetGeneration);
            reconcileNotifications();
          }).catch((error: unknown) => {
            report(error);
          });
          void sessionOpen.then(reconcile, (error: unknown) => { report(error); reconcile(); });
        };
        const clear = (): void => {
          titleLifetime += 1;
          titleObserverOwnership += 1;
          cleanup(cancelSave);
          cleanup(collector.reset);
          session.reset(generation(), learningAllowed()).catch(report);
          titleContexts = [];
          notificationAffinity.clear();
          const observer = titleObserver;
          titleObserver = null;
          const store = titleKeyStore;
          titleKeyStore = null;
          if (observer !== null) cleanup(() => observer.dispose());
          if (store !== null) cleanup(() => store.revoke());
          const requested = settings.get_uint("title-key-revoke-generation");
          if (requested === settings.get_uint("title-key-revoke-acknowledged")) settings.set_uint("title-key-revoke-generation", (requested + 1) % 4294967296);
          refresh();
        };
        const invalidate = (): void => {
          if (!alive) return;
          const next = (generation() + 1) % 4294967296;
          // The generation change also invalidates any file left by a crash.
          if (!settings.set_uint("history-reset-generation", next)) clear();
        };
        const changedPolicy = (): void => {
          if (!learningAllowed()) invalidate();
          else restore();
        };
        const count = settings.connect("changed::recommendation-count", () => {
          if (!alive) return;
          reconcileNotifications();
          if (!canLearn()) session.forgetPrevious();
          reconcile();
        });
        disconnects.push(() => settings.disconnect(count));
        const usage = privacy.connect("changed::remember-app-usage", () => {
          if (!alive) return;
          reconcileNotifications();
          changedPolicy();
        });
        disconnects.push(() => privacy.disconnect(usage));
        const notification = settings.connect("changed::use-notifications", () => {
          if (!alive) return;
          reconcileNotifications();
          refresh();
        });
        disconnects.push(() => settings.disconnect(notification));
        const titleAffinity = settings.connect("changed::use-notification-affinity", () => {
          if (!alive) return;
          reconcileNotifications();
          refresh();
        });
        disconnects.push(() => settings.disconnect(titleAffinity));
        const titleRevoke = settings.connect("changed::title-key-revoke-generation", () => {
          if (!alive) return;
          const requested = settings.get_uint("title-key-revoke-generation");
          if (requested === settings.get_uint("title-key-revoke-acknowledged")) return;
          titleKeyStore?.revoke();
          titleContexts = [];
          notificationAffinity.clear();
          purgeTitleKey().then(async () => {
            if (requested !== settings.get_uint("title-key-revoke-generation")) return;
            if (historyRestore !== null) await historyRestore;
            if (requested !== settings.get_uint("title-key-revoke-generation")) return;
            session.markDirty();
            await session.flush();
            if (requested === settings.get_uint("title-key-revoke-generation")) settings.set_uint("title-key-revoke-acknowledged", requested);
          }, report);
          refresh();
        });
        disconnects.push(() => settings.disconnect(titleRevoke));
        const timeContext = settings.connect("changed::use-time-context", () => { if (alive) refresh(); });
        disconnects.push(() => settings.disconnect(timeContext));
        const appContext = settings.connect("changed::use-app-context", () => { if (alive) refresh(); });
        disconnects.push(() => settings.disconnect(appContext));
        const exclusions = settings.connect("changed::excluded-apps", () => { if (alive) refresh(); });
        disconnects.push(() => settings.disconnect(exclusions));
        const learning = settings.connect("changed::learn-usage", () => {
          if (!alive) return;
          reconcileNotifications();
          changedPolicy();
        });
        disconnects.push(() => settings.disconnect(learning));
        const reset = settings.connect("changed::history-reset-generation", () => {
          if (!alive) return;
          clear();
          const requested = settings.get_uint("title-key-revoke-generation");
          const resetGeneration = generation();
          const lifecycle = titleLifetime;
          purgeTitleKey().then(() => {
            if (!alive || lifecycle !== titleLifetime || requested !== settings.get_uint("title-key-revoke-generation") || resetGeneration !== generation()) return;
            if (requested !== settings.get_uint("title-key-revoke-acknowledged")) settings.set_uint("title-key-revoke-acknowledged", requested);
            settings.set_uint("history-reset-ack-generation", resetGeneration);
            if (learningAllowed()) reconcileNotifications();
          }, report);
        });
        disconnects.push(() => settings.disconnect(reset));
        const filter = parentalSignals.connect("app-filter-changed", () => {
          if (!alive) return;
          notificationAffinity.clearPending();
          titleContexts = titleContexts.filter((context) => {
            const app = appSystem.lookup_app(context.senderAppId);
            return app !== null && permitted(app);
          });
          titleObservation += 1;
          invalidate();
          reconcileNotifications();
          refresh();
        });
        disconnects.push(() => parentalSignals.disconnect(filter));
        const shellSession = sessionMode.connect(() => {
          if (!alive) return;
          if (!sessionMode.allowsOptionalContext()) {
            previousFocus = null;
            titleObservation += 1;
            titleContexts = [];
            notificationAffinity.clearPending();
            session.forgetPrevious();
          } else previousFocus = permittedFocus();
          reconcileNotifications();
          refresh();
        });
        disconnects.push(() => sessionMode.disconnect(shellSession));
        reconcileNotifications();
        if (learningAllowed()) restore();
        else clear();
        return disconnect;
      } catch (error) {
        try { disconnect(); } catch (cleanupError) { report(cleanupError); }
        throw error;
      }
    },
  };
}
