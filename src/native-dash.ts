// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import St from "gi://St";
import * as Dash from "resource:///org/gnome/shell/ui/dash.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { type Application, type FavoriteReaders, withProjectedFavorites } from "./projection.js";
import { fitSuggestions } from "./capacity.js";

// Private Shell methods: limited to the native GNOME 51 proof of concept.
const QUEUE_REDISPLAY = "_queueRedisplay";
const REDISPLAY = "_redisplay";

interface NativeDash {
  [REDISPLAY]: () => void;
  [QUEUE_REDISPLAY]: () => void;
}

function hasNativeRedisplay(value: object): value is NativeDash {
  return REDISPLAY in value && typeof value[REDISPLAY] === "function" &&
    QUEUE_REDISPLAY in value && typeof value[QUEUE_REDISPLAY] === "function";
}

// GJS provides logError globally; it is not part of the ES standard library.
declare function logError(error: unknown, message: string): void;

const MAX_WIDTH = "_maxWidth";
const BOX = "_box";
const MAX_HEIGHT = "_maxHeight";
const MIN_ICON_SIZE = 16;
const SEPARATOR = "_separator";
type DashActor = InstanceType<typeof Dash.Dash>;
type NativeIcon = InstanceType<typeof Dash.DashIcon>;

function boxOf(actor: DashActor): St.Widget | null {
  return BOX in actor && actor[BOX] instanceof St.Widget ? actor[BOX] : null;
}

function iconOf(item: Clutter.Actor): NativeIcon | null {
  if (!(item instanceof Dash.DashItemContainer) || !("child" in item) ||
      !(item.child instanceof Dash.DashIcon)) return null;
  if ("animatingOut" in item && item.animatingOut) return null;
  return item.child;
}

// Native redisplay inserts new actors before removing obsolete ones. When
// membership changes at several positions, correct active actor order in place
// without recreating launchers or touching outgoing animation actors.
function restoreOrder(actor: DashActor, expected: readonly string[], favoriteCount: number): void {
  const box = boxOf(actor);
  if (box === null) return;
  const children = box.get_children();
  const items = new Map<string, Clutter.Actor>();
  for (const child of children) {
    const icon = iconOf(child);
    if (icon === null) continue;
    const app = Dash.Dash.getAppFromSource(icon);
    if (app === null || items.has(app.get_id())) return;
    items.set(app.get_id(), child);
  }
  if (items.size !== expected.length) return;
  const ordered: Clutter.Actor[] = [];
  for (const id of expected) {
    const item = items.get(id);
    if (item === undefined) return;
    ordered.push(item);
  }
  const separator = SEPARATOR in actor && actor[SEPARATOR] instanceof St.Widget
    ? actor[SEPARATOR] : null;
  if (separator !== null) ordered.splice(favoriteCount, 0, separator);
  const movable = new Set(ordered);
  let index = 0;
  const desired = children.map((child) => movable.has(child) ? ordered[index++] ?? child : child);
  for (const [position, child] of desired.entries()) {
    if (box.get_child_at_index(position) !== child) box.set_child_at_index(child, position);
  }
}

function availableCount(actor: InstanceType<typeof Dash.Dash>, displayed: number, requested: number): number {
  if (!(MAX_WIDTH in actor) || typeof actor[MAX_WIDTH] !== "number" ||
      !(MAX_HEIGHT in actor) || typeof actor[MAX_HEIGHT] !== "number" ||
      !(BOX in actor) || !(actor[BOX] instanceof St.Widget)) return 0;
  const theme = actor.get_theme_node();
  const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
  // Match the native _adjustIconSize calculation: preferred button size
  // minus preferred icon texture size includes nested CSS padding and
  // minimum sizes, which get_horizontal_padding() alone misses.
  const overhead = (button: St.Widget, baseIcon: unknown): readonly [number, number] | null => {
    if (typeof baseIcon !== "object" || baseIcon === null || !("icon" in baseIcon) ||
        !(baseIcon.icon instanceof Clutter.Actor)) return null;
    const texture = baseIcon.icon;
    if (texture instanceof St.Widget) texture.ensure_style();
    const [, , iconWidth, iconHeight] = texture.get_preferred_size();
    const [, , buttonWidth, buttonHeight] = button.get_preferred_size();
    if (![iconWidth, iconHeight, buttonWidth, buttonHeight].every(Number.isFinite)) return null;
    return [Math.max(0, buttonWidth - iconWidth), Math.max(0, buttonHeight - iconHeight)];
  };
  const button = actor.showAppsButton;
  const showApps = overhead(button, button.child);
  if (showApps === null) return 0;
  let [padding, verticalPadding] = showApps;
  for (const item of actor[BOX].get_children()) {
    const icon = iconOf(item);
    if (icon === null) continue;
    const extents = overhead(icon, "icon" in icon ? icon.icon : null);
    if (extents === null) return 0;
    padding = Math.max(padding, extents[0]);
    verticalPadding = Math.max(verticalPadding, extents[1]);
  }
  const backgroundPadding = "_background" in actor && actor["_background"] instanceof St.Widget
    ? actor["_background"].get_theme_node().get_vertical_padding() : 0;
  const iconWidth = MIN_ICON_SIZE * scale;
  if (actor[MAX_HEIGHT] - actor.margin_top - actor.margin_bottom -
      theme.get_vertical_padding() - backgroundPadding - verticalPadding < iconWidth) return 0;
  return fitSuggestions({
    requested,
    displayed,
    width: actor[MAX_WIDTH] - theme.get_horizontal_padding(),
    iconWidth,
    padding,
    spacing: Math.max(0, theme.get_length("spacing")),
  });
}

export interface DashSource<App extends Application> {
  readonly favorites: FavoriteReaders<App>;
  readonly getDisplayed: () => ReadonlySet<string>;
  readonly getRequestedCount: () => number;
  readonly select: (count: number, displayed: ReadonlySet<string>, previousIds: readonly string[]) => readonly App[];
  readonly subscribe: (refresh: () => void) => () => void;
}

// The only module that knows private native Dash internals.
export class NativeDashController<App extends Application> {
  private cleanup: (() => void) | null = null;

  constructor(private readonly source: DashSource<App>) {}

  enable(): void {
    if (this.cleanup !== null) return;
    const actor = Main.overview.dash;
    if (!(actor instanceof Dash.Dash) || Object.getPrototypeOf(actor) !== Dash.Dash.prototype ||
        !hasNativeRedisplay(actor)) return;
    const dash: NativeDash = actor;
    const originalQueue = dash[QUEUE_REDISPLAY];
    const originalRedisplay = dash[REDISPLAY];
    if (typeof originalQueue !== "function" || typeof originalRedisplay !== "function") return;
    const descriptor = Object.getOwnPropertyDescriptor(dash, "_queueRedisplay");
    const favorites = this.source.favorites;
    let unsubscribe: (() => void) | null = null;
    let idle = 0;
    const overviewSignals: number[] = [];
    let dragging = false;
    let destroySignal = 0;
    let active = true;
    let destroyed = false;
    let previousIds: readonly string[] = [];
    let pending = false;
    const watched = new Map<NativeIcon, { signals: number[]; menuOpen: boolean }>();

    const cancel = (): void => {
      if (idle !== 0) {
        GLib.Source.remove(idle);
        idle = 0;
      }
    };

    const interacting = (): boolean => {
      for (const [icon, state] of watched) {
        if (state.menuOpen || icon.get_hover()) return true;
      }
      return false;
    };

    const redisplay = (): void => {
      if (!active || destroyed || dragging || !Main.overview.visible ||
          Main.overview.animationInProgress || Main.overview.dash !== actor) return;
      const requested = this.source.getRequestedCount();
      if (requested !== 0 && interacting()) { pending = true; return; }
      pending = false;
      const displayed = this.source.getDisplayed();
      const count = requested === 0 ? 0 : availableCount(actor, displayed.size, requested);
      const suggestions = count === 0 ? [] : this.source.select(count, displayed, previousIds);
      const realIds = Object.keys(favorites.getFavoriteMap());
      const suggestionIds = suggestions.map((app) => app.get_id());
      const projectedIds = [...realIds, ...suggestionIds];
      const projectedSet = new Set(projectedIds);
      const expected = [...projectedIds, ...[...displayed].filter((id) => !projectedSet.has(id))];
      withProjectedFavorites(favorites, suggestions, count,
        () => originalRedisplay.call(dash));
      restoreOrder(actor, expected, projectedIds.length);
      previousIds = suggestionIds;
      watchIcons();
    };

    const schedule = (): void => {
      if (!active || destroyed) return;
      if (dragging) { pending = true; return; }
      if (!Main.overview.visible || Main.overview.dash !== actor) {
        cancel();
        originalQueue.call(dash);
        return;
      }
      if (idle !== 0) return;
      idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        idle = 0;
        try {
          redisplay();
        } catch (error) {
          logError(error, "Dash Suggestions prototype redisplay failed");
          this.disable();
        }
        return GLib.SOURCE_REMOVE;
      });
    };

    const resume = (): void => {
      if (pending && !interacting()) schedule();
    };
    const watchIcons = (): void => {
      const box = boxOf(actor);
      if (box === null) return;
      for (const item of box.get_children()) {
        const icon = iconOf(item);
        if (icon === null || watched.has(icon)) continue;
        const state = { signals: [] as number[], menuOpen: false };
        watched.set(icon, state);
        state.signals.push(icon.connect("notify::hover", resume));
        state.signals.push(icon.connect("menu-state-changed", (_icon, opened) => {
          state.menuOpen = opened;
          resume();
        }));
        state.signals.push(icon.connect("destroy", () => {
          watched.delete(icon);
          resume();
        }));
      }
    };
    const dragBegin = (): void => {
      dragging = true;
      cancel();
    };
    const dragEnd = (): void => {
      dragging = false;
      schedule();
    };
    const hiding = (): void => {
      previousIds = [];
      pending = false;
      cancel();
      dragging = false;
    };

    this.cleanup = () => {
      active = false;
      cancel();
      for (const signal of overviewSignals) Main.overview.disconnect(signal);
      for (const [icon, state] of watched) for (const signal of state.signals) icon.disconnect(signal);
      watched.clear();
      unsubscribe?.();
      if (!destroyed) {
        if (destroySignal !== 0) actor.disconnect(destroySignal);
        if (dash[QUEUE_REDISPLAY] === schedule) {
          if (descriptor === undefined) {
            Reflect.deleteProperty(dash, "_queueRedisplay");
          } else {
            Object.defineProperty(dash, "_queueRedisplay", descriptor);
          }
          originalQueue.call(dash);
        }
      }
    };
    try {
      dash[QUEUE_REDISPLAY] = schedule;
      overviewSignals.push(Main.overview.connect("shown", schedule));
      overviewSignals.push(Main.overview.connect("hiding", hiding));
      overviewSignals.push(Main.overview.connect("item-drag-begin", dragBegin));
      overviewSignals.push(Main.overview.connect("item-drag-end", dragEnd));
      overviewSignals.push(Main.overview.connect("item-drag-cancelled", dragEnd));
      overviewSignals.push(Main.overview.connect("window-drag-begin", dragBegin));
      overviewSignals.push(Main.overview.connect("window-drag-end", dragEnd));
      overviewSignals.push(Main.overview.connect("window-drag-cancelled", dragEnd));
      watchIcons();
      unsubscribe = this.source.subscribe(schedule);
      destroySignal = actor.connect("destroy", () => {
        destroyed = true;
        this.disable();
      });
      schedule();
    } catch (error) {
      this.disable();
      throw error;
    }
  }

  disable(): void {
    const cleanup = this.cleanup;
    this.cleanup = null;
    cleanup?.();
  }
}
