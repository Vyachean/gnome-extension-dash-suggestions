// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import GLib from "gi://GLib";
import Shell from "gi://Shell";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { ActivationGate, MIN_DWELL_MS } from "./activation.js";
import type { TimeContext } from "./history.js";

declare function logError(error: unknown, message: string): void;

export function localTime(now: number): TimeContext {
  const date = new Date(now);
  return { weekday: date.getDay(), hour: date.getHours() };
}

const monotonic = (): number => GLib.get_monotonic_time() / 1000;

function sessionAllowsFocus(mode: object): boolean {
  // SessionMode dynamically copies these properties; unknown modes fail closed.
  return "isLocked" in mode && mode.isLocked === false &&
    "isGreeter" in mode && mode.isGreeter === false &&
    "hasWindows" in mode && mode.hasWindows === true;
}

// One cancellable, one-shot dwell timer. No polling or raw activity log.
export function observeFocus(
  record: (id: string, now: number, context: TimeContext) => void,
  canLearn: () => boolean,
  eligible: (app: Shell.App) => boolean,
  onRestrictedSession?: () => void,
): { reset: () => void; reconcile: () => void; dispose: () => void } {
  const tracker = Shell.WindowTracker.get_default();
  const gate = new ActivationGate();
  const disconnects: (() => void)[] = [];
  let timer = 0;
  let active = true;

  const cancel = (): void => {
    const ownedTimer = timer;
    timer = 0;
    if (ownedTimer !== 0) GLib.Source.remove(ownedTimer);
  };
  const pause = (): void => {
    if (!active) return;
    cancel();
    gate.pause();
  };
  const current = (): string | null => {
    if (!active || !canLearn() || Main.overview.visible || !sessionAllowsFocus(Main.sessionMode)) return null;
    const app = tracker.focus_app;
    return app !== null && eligible(app) ? app.get_id() : null;
  };
  const observe = (): void => {
    if (!active) return;
    const id = current();
    // A focus notification starts a new qualification interval; interruptions never count.
    pause();
    if (!gate.observe(id, monotonic())) return;
    timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MIN_DWELL_MS, () => {
      timer = 0;
      if (!active) return GLib.SOURCE_REMOVE;
      const accepted = gate.confirm(current(), monotonic());
      gate.pause();
      if (accepted !== null) {
        const now = Date.now();
        record(accepted, now, localTime(now));
      }
      return GLib.SOURCE_REMOVE;
    });
  };
  const reset = (): void => {
    try { cancel(); } finally { gate.reset(); }
  };
  const dispose = (): void => {
    if (!active) return;
    active = false;
    const removals = disconnects.splice(0);
    try { reset(); } catch (error) { logError(error, "Dash Suggestions focus cleanup failed"); }
    for (const remove of removals) {
      try { remove(); } catch (error) { logError(error, "Dash Suggestions focus cleanup failed"); }
    }
  };
  try {
    const focus = tracker.connect("notify::focus-app", observe);
    disconnects.push(() => tracker.disconnect(focus));
    const showing = Main.overview.connect("showing", pause);
    disconnects.push(() => Main.overview.disconnect(showing));
    const hidden = Main.overview.connect("hidden", observe);
    disconnects.push(() => Main.overview.disconnect(hidden));
    const session = Main.sessionMode.connect("updated", () => {
      if (!active) return;
      if (!sessionAllowsFocus(Main.sessionMode)) {
        reset();
        onRestrictedSession?.();
      } else observe();
    });
    disconnects.push(() => Main.sessionMode.disconnect(session));
  } catch (error) {
    try { dispose(); } catch (cleanupError) { logError(cleanupError, "Dash Suggestions focus setup cleanup failed"); }
    throw error;
  }
  return { reset, reconcile: observe, dispose };
}
