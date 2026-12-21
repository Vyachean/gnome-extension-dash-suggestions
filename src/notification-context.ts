// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import GLib from "gi://GLib";
import Shell from "gi://Shell";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import type * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";
import { type NotificationObservation, notificationEvidence } from "./notification-policy.js";

declare function logError(error: unknown, message: string): void;

type Source = InstanceType<typeof MessageTray.Source>;
const GTK_APP = "_app";

function sourceApp(source: Source): Shell.App | null {
  // GNOME 51 FDO and GTK daemon sources expose distinct fields.
  // Never infer an identity from a title, body, icon, or arbitrary string.
  if ("app" in source && source.app instanceof Shell.App) return source.app;
  if (GTK_APP in source && source[GTK_APP] instanceof Shell.App) return source[GTK_APP];
  return null;
}

function* observations(sources: readonly Source[]): Iterable<NotificationObservation> {
  for (const source of sources) {
    const app = sourceApp(source);
    if (app === null || !("notifications" in source) || !Array.isArray(source.notifications)) continue;
    for (const notification of source.notifications as unknown[]) {
      if (typeof notification !== "object" || notification === null ||
          !("acknowledged" in notification) || notification.acknowledged !== false ||
          !("datetime" in notification) || !(notification.datetime instanceof GLib.DateTime)) continue;
      const urgency = "urgency" in notification && typeof notification.urgency === "number"
        ? notification.urgency : 1;
      yield { appId: app.get_id(), acknowledged: false, timestamp: notification.datetime.to_unix() * 1000, urgency };
    }
  }
}

// Exists only when enabled by the user and GNOME usage privacy allows it.
// No per-notification retention; snapshot reads current Shell metadata only.
export function observeNotifications(refresh: () => void): {
  snapshot: (now: number) => ReadonlyMap<string, number>;
  dispose: () => void;
} {
  const tray = Main.messageTray;
  const sources = new Map<Source, number>();
  const disconnects: (() => void)[] = [];
  let expiry = 0;
  let active = true;
  const cancelExpiry = (): void => {
    const ownedExpiry = expiry;
    expiry = 0;
    if (ownedExpiry !== 0) GLib.Source.remove(ownedExpiry);
  };
  const changed = (): void => {
    if (active) refresh();
  };
  const attach = (source: Source): void => {
    if (!active) return;
    if (!sources.has(source)) sources.set(source, source.connect("notify::count", changed));
  };
  const detach = (source: Source): void => {
    const signal = sources.get(source);
    sources.delete(source);
    if (signal !== undefined) {
      try { source.disconnect(signal); }
      catch (error) { logError(error, "Dash Suggestions notification cleanup failed"); }
    }
  };
  const dispose = (): void => {
    if (!active) return;
    active = false;
    const removals = disconnects.splice(0);
    const ownedSources = [...sources.entries()];
    sources.clear();
    try { cancelExpiry(); } catch (error) { logError(error, "Dash Suggestions notification cleanup failed"); }
    for (const remove of removals) {
      try { remove(); } catch (error) { logError(error, "Dash Suggestions notification cleanup failed"); }
    }
    for (const [source, signal] of ownedSources) {
      try { source.disconnect(signal); } catch (error) { logError(error, "Dash Suggestions notification cleanup failed"); }
    }
  };
  try {
    const added = tray.connect("source-added", (_tray, source) => {
      if (!active) return;
      attach(source);
      changed();
    });
    disconnects.push(() => tray.disconnect(added));
    const removed = tray.connect("source-removed", (_tray, source) => {
      if (!active) return;
      detach(source);
      changed();
    });
    disconnects.push(() => tray.disconnect(removed));
    // Ranking is frozen while visible; expiry matters while Overview is hidden.
    const showing = Main.overview.connect("showing", cancelExpiry);
    disconnects.push(() => Main.overview.disconnect(showing));
    for (const source of tray.getSources()) attach(source);
  } catch (error) {
    try { dispose(); } catch (cleanupError) { logError(cleanupError, "Dash Suggestions notification setup cleanup failed"); }
    throw error;
  }
  return {
    snapshot: (now) => {
      cancelExpiry();
      if (!active) return new Map<string, number>();
      const result = notificationEvidence(observations([...sources.keys()]), now);
      if (result.nextExpiry !== null && !Main.overview.visible && !Main.overview.animationInProgress) {
        const delay = Math.max(1, Math.ceil((result.nextExpiry - now) / 1000));
        expiry = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, delay, () => {
          expiry = 0;
          if (!active) return GLib.SOURCE_REMOVE;
          changed();
          return GLib.SOURCE_REMOVE;
        });
      }
      return result.scores;
    },
    dispose,
  };
}

// Title access is isolated in this separately opted-in observer. Existing
// notifications provide current ranking contexts, but only newly added
// notification objects are marked as arrivals.
export interface NotificationTitleContext { readonly senderAppId: string; readonly getTitle: () => string | null; readonly time: number; readonly arrival: boolean }
export function observeNotificationArrivals(allowed: () => boolean, update: (contexts: readonly NotificationTitleContext[]) => void): { dispose: () => void } {
  const tray = Main.messageTray;
  const sources = new Map<Source, number>();
  const seen = new WeakSet<object>();
  const disconnects: (() => void)[] = [];
  let active = true;
  const inspect = (newSource: Source | null): void => {
    if (!active) return;
    const current: NotificationTitleContext[] = [];
    for (const source of sources.keys()) {
      const app = sourceApp(source);
      if (app === null || !("notifications" in source) || !Array.isArray(source.notifications)) continue;
      for (const value of source.notifications as unknown[]) {
        if (typeof value !== "object" || value === null) continue;
        const isNew = !seen.has(value);
        if (isNew) seen.add(value);
        if (!("acknowledged" in value) || value.acknowledged !== false) continue;
        if (!allowed()) break;
        if (!("title" in value)) continue;
        current.push({ senderAppId: app.get_id(), getTitle: () => {
          if (!active || !allowed() || typeof value.title !== "string") return null;
          return value.title;
        }, time: Date.now(), arrival: isNew && source === newSource });
      }
    }
    if (active) update(current);
  };
  const attach = (source: Source, includeNew: boolean): void => {
    if (!active) return;
    if (!sources.has(source)) sources.set(source, source.connect("notify::count", () => inspect(source)));
    inspect(includeNew ? source : null);
  };
  const dispose = (): void => {
    if (!active) return;
    active = false;
    const removals = disconnects.splice(0);
    const ownedSources = [...sources.entries()];
    sources.clear();
    for (const remove of removals) {
      try { remove(); } catch (error) { logError(error, "Dash Suggestions title observer cleanup failed"); }
    }
    for (const [source, id] of ownedSources) {
      try { source.disconnect(id); } catch (error) { logError(error, "Dash Suggestions title observer cleanup failed"); }
    }
  };
  try {
    const added = tray.connect("source-added", (_tray, source) => attach(source, true));
    disconnects.push(() => tray.disconnect(added));
    const removed = tray.connect("source-removed", (_tray, source) => {
      if (!active) return;
      const id = sources.get(source);
      sources.delete(source);
      if (id !== undefined) {
        try { Reflect.apply(Reflect.get(source, "disconnect"), source, [id]); }
        catch (error) { logError(error, "Dash Suggestions title observer cleanup failed"); }
      }
      inspect(null);
    });
    disconnects.push(() => tray.disconnect(removed));
    for (const source of tray.getSources()) attach(source, false);
  } catch (error) {
    try { dispose(); } catch (cleanupError) { logError(cleanupError, "Dash Suggestions title observer setup cleanup failed"); }
    throw error;
  }
  return { dispose: () => { if (active) dispose(); } };
}
