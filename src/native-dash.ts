// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Dash from "resource:///org/gnome/shell/ui/dash.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { type Application, type FavoriteReaders, withProjectedFavorites } from "./projection.js";
import { fitSuggestions } from "./capacity.js";
import { markerPosition, markerSize, type MarkerCorner } from "./marker-sizing.js";

// Private Shell methods: limited to the native GNOME 51 proof of concept.
const QUEUE_REDISPLAY = "_queueRedisplay";
const REDISPLAY = "_redisplay";

function cleanupStep(operation: () => void): void {
  try { operation(); } catch (error) { logError(error, "Dash Suggestions cleanup failed"); }
}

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
const ICON_BIN = "_iconBin";
const MIN_ICON_SIZE = 16;
const SEPARATOR = "_separator";
type DashActor = InstanceType<typeof Dash.Dash>;
type NativeIcon = InstanceType<typeof Dash.DashIcon>;
type NativeItem = InstanceType<typeof Dash.DashItemContainer>;
type SignalOwner = { actor: GObject.Object; signal: number; destroySignal: number | null; alive: boolean };

function connectSignal(actor: GObject.Object, signal: string, callback: () => void): number | null {
  const type: unknown = Reflect.get(actor.constructor, "$gtype");
  if (typeof type !== "object" || type === null || !("name" in type) || typeof type.name !== "string") return null;
  const gtype = GObject.type_from_name(type.name);
  if (gtype.name.length === 0 || GObject.signal_lookup(signal.split("::", 1)[0] ?? signal, gtype) === 0) return null;
  const connect: unknown = Reflect.get(actor, "connect");
  if (typeof connect !== "function") return null;
  const result: unknown = Reflect.apply(connect, actor, [signal, callback]);
  return typeof result === "number" && Number.isInteger(result) && result > 0 ? result : null;
}

function trackSignal(owners: SignalOwner[], actor: GObject.Object, signal: string, callback: () => void): void {
  const id = connectSignal(actor, signal, callback);
  if (id === null) return;
  const owner: SignalOwner = { actor, signal: id, destroySignal: null, alive: true };
  owners.push(owner);
  // A descendant can be disposed before the owning DashIcon emits destroy.
  // Record that fact while the actor is alive so cleanup never probes a dead GObject.
  owner.destroySignal = connectSignal(actor, "destroy", () => { owner.alive = false; });
}

function boxOf(actor: DashActor): St.Widget | null {
  return BOX in actor && actor[BOX] instanceof St.Widget ? actor[BOX] : null;
}

function isWithin(actor: Clutter.Actor | null, parent: Clutter.Actor): boolean {
  for (let current = actor; current !== null; current = current.get_parent())
    if (current === parent) return true;
  return false;
}

function iconOf(item: Clutter.Actor): NativeIcon | null {
  if (!(item instanceof Dash.DashItemContainer) || !("child" in item) ||
      !(item.child instanceof Dash.DashIcon)) return null;
  if ("animatingOut" in item && item.animatingOut) return null;
  return item.child;
}

// Only decorate extension-owned recommendations. DashItemContainer already
// has a native BinLayout, so a small non-reactive label can overlap the icon
// without wrapping/reparenting the button or touching its running indicator.
class SuggestionMarkers {
  private readonly marks = new Map<NativeItem, {
    marker: St.Widget;
    lifetime: object;
    name: string;
    icon: NativeIcon | null;
    destroySignal: number;
    allocationSignals: SignalOwner[];
    iconBin: St.Widget | null;
    iconBinSignal: number;
    iconBinDestroySignal: number;
    iconBinState: { alive: boolean };
    replacementIdle: number;
    geometryIdle: number;
    menuSignal: number;
    section: PopupMenu.PopupMenuSection | null;
  }>();

  constructor(private readonly exclude: (id: string) => boolean,
    private readonly isRecommended: (id: string) => boolean,
    private readonly show: () => boolean,
    private readonly percent: () => number,
    private readonly corner: () => MarkerCorner,
    private readonly markerUri: string) {}

  sync(actor: DashActor, ids: ReadonlySet<string>): void {
    const box = boxOf(actor);
    if (box === null) { this.clear(); return; }
    const wanted = new Map<NativeItem, { name: string; id: string }>();
    for (const item of box.get_children()) {
      if (!(item instanceof Dash.DashItemContainer)) continue;
      const icon = iconOf(item);
      if (icon === null) continue;
      const app = Dash.Dash.getAppFromSource(icon);
      if (app !== null && ids.has(app.get_id())) wanted.set(item, { name: app.get_name(), id: app.get_id() });
    }
    for (const item of this.marks.keys()) if (!wanted.has(item)) this.remove(item);
    for (const [item, { name, id }] of wanted) {
      if (this.marks.has(item)) continue;
      const icon = iconOf(item);
      if (icon === null) continue;
      const marker = new St.Widget({
        name: "dash-suggestions-marker",
        style: `background-image: url("${this.markerUri}"); background-size: contain; background-repeat: no-repeat;`,
        reactive: false,
        can_focus: false,
        x_align: Clutter.ActorAlign.END,
        y_align: Clutter.ActorAlign.START,
      });
      const lifetime = {};
      const isCurrent = (): boolean => this.marks.get(item)?.lifetime === lifetime;
      const destroySignal = icon.connect("destroy", () => {
        if (isCurrent()) this.remove(item, true);
      });
      const allocationSignals: SignalOwner[] = [];
      for (const signal of ["notify::x", "notify::y", "notify::width", "notify::height", "allocation-changed"]) {
        trackSignal(allocationSignals, icon, signal, () => { if (isCurrent()) this.queueItem(item); });
        trackSignal(allocationSignals, item, signal, () => { if (isCurrent()) this.queueItem(item); });
      }
      let iconBin: St.Widget | null = null;
      let iconBinSignal = 0;
      const iconBinState = { alive: true };
      let iconBinDestroySignal = 0;
      let replacementIdle = 0;
      const baseActor: unknown = "icon" in icon ? icon.icon : null;
      if (baseActor instanceof GObject.Object) {
        const bin: unknown = ICON_BIN in baseActor ? Reflect.get(baseActor, ICON_BIN) : null;
        if (bin instanceof St.Widget) {
          iconBin = bin;
          iconBinDestroySignal = connectSignal(bin, "destroy", () => { if (isCurrent()) iconBinState.alive = false; }) ?? 0;
          iconBinSignal = connectSignal(bin, "notify::child", () => {
            if (!isCurrent()) return;
            this.queueItem(item);
            const mark = this.marks.get(item);
            if (mark === undefined || mark.replacementIdle !== 0) return;
            mark.replacementIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
              mark.replacementIdle = 0;
              if (this.marks.get(item) === mark) this.queueItem(item);
              return GLib.SOURCE_REMOVE;
            });
          }) ?? 0;
          for (const signal of ["notify::width", "notify::height", "notify::mapped", "allocation-changed"])
            trackSignal(allocationSignals, bin, signal, () => { if (isCurrent()) this.queueItem(item); });
        }
      }
      const menuSignal = icon.connect("menu-state-changed", () => {
        if (!isCurrent()) return;
        if (!this.isRecommended(id)) return;
        const rawMenu: unknown = Reflect.get(icon, "_menu");
        if (!isNativeAppMenu(rawMenu)) return;
        const menu = rawMenu;
        const mark = this.marks.get(item);
        if (mark === undefined || mark.section !== null) return;
        const section = new PopupMenu.PopupMenuSection();
        section.addAction(_("Never recommend"), () => {
          if (this.isRecommended(id)) this.exclude(id);
        });
        menu.addMenuItem(section);
        mark.section = section;
      });
      this.marks.set(item, { marker, lifetime, name, icon, destroySignal, allocationSignals,
        iconBin, iconBinSignal, iconBinDestroySignal, iconBinState, replacementIdle, geometryIdle: 0,
        menuSignal, section: null });
      item.add_child(marker);
      item.setLabelText(`${name} — ${_("Recommendation")}`);
    }
    this.update();
  }

  update(): void {
    for (const item of this.marks.keys()) this.queueItem(item);
  }

  private queueItem(item: NativeItem): void {
    const mark = this.marks.get(item);
    if (mark === undefined || mark.geometryIdle !== 0) return;
    mark.geometryIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      mark.geometryIdle = 0;
      if (this.marks.get(item) === mark) this.applyItem(item);
      return GLib.SOURCE_REMOVE;
    });
  }

  private applyItem(item: NativeItem): void {
    const mark = this.marks.get(item);
    if (mark === undefined) return;
    if (!mark.iconBinState.alive) {
      if (mark.marker.visible) mark.marker.visible = false;
      return;
    }
    const visible = this.show();
    const iconBin = mark.iconBin;
    if (!visible || iconBin === null || !iconBin.is_mapped() || !iconBin.is_visible() ||
        !Number.isFinite(iconBin.width) || !Number.isFinite(iconBin.height) ||
        iconBin.width <= 0 || iconBin.height <= 0) {
      if (mark.marker.visible) mark.marker.visible = false;
      return;
    }
    // BaseIcon.update() removes the old child before installing its replacement.
    // During that short mapped interval the bin remains the stable artwork box,
    // even if Clutter has not allocated the new child (or the bin) yet. Preserve
    // the previous geometry until mapped positive bin bounds can be measured.
    if (!("child" in iconBin) || iconBin.child === null) return;
    // The bin's finite bounds are the stable geometry source during replacement;
    // requiring has_allocation() here can strand a marker hidden after child swap.
    const [stageX, stageY] = iconBin.get_transformed_position();
    const [width, height] = iconBin.get_transformed_size();
    if (!(Number.isFinite(stageX) && Number.isFinite(stageY) && Number.isFinite(width) &&
        Number.isFinite(height) && width > 0 && height > 0)) {
      if (mark.marker.visible) mark.marker.visible = false;
      return;
    }
    const [ok, left, top] = item.transform_stage_point(stageX, stageY);
    const [okRight, right, bottom] = item.transform_stage_point(stageX + width, stageY + height);
    if (!ok || !okRight || ![left, top, right, bottom].every(Number.isFinite) || !(right > left && bottom > top)) {
      if (mark.marker.visible) mark.marker.visible = false;
      return;
    }
    const localWidth = right - left;
    const localHeight = bottom - top;
    const size = markerSize(Math.min(localWidth, localHeight), this.percent());
    const inset = Math.max(1, Math.round(size * 0.12));
    const [mx, my] = markerPosition(this.corner(), localWidth, localHeight, size, inset);
    const x = left + mx;
    const y = top + my;
    if (mark.marker.width !== size || mark.marker.height !== size) mark.marker.set_size(size, size);
    const [oldX, oldY] = mark.marker.get_position();
    if (oldX !== x || oldY !== y) mark.marker.set_position(x, y);
    if (!mark.marker.visible) mark.marker.visible = true;
  }

  private remove(item: NativeItem, iconDestroyed = false): void {
    const mark = this.marks.get(item);
    if (mark === undefined) return;
    this.marks.delete(item);
    const icon = mark.icon;
    const destroySignal = mark.destroySignal;
    const menuSignal = mark.menuSignal;
    const allocationSignals = mark.allocationSignals;
    const iconBin = mark.iconBin;
    const iconBinSignal = mark.iconBinSignal;
    const iconBinDestroySignal = mark.iconBinDestroySignal;
    const iconBinState = mark.iconBinState;
    const iconBinAlive = iconBinState.alive;
    const replacementIdle = mark.replacementIdle;
    const geometryIdle = mark.geometryIdle;
    mark.iconBin = null;
    mark.icon = null;
    mark.iconBinSignal = 0;
    mark.iconBinDestroySignal = 0;
    iconBinState.alive = false;
    mark.replacementIdle = 0;
    mark.geometryIdle = 0;
    mark.allocationSignals = [];
    mark.destroySignal = 0;
    mark.menuSignal = 0;
    if (!iconDestroyed) {
      if (icon !== null && destroySignal !== 0) cleanupStep(() => {
        if (GObject.signal_handler_is_connected(icon, destroySignal)) icon.disconnect(destroySignal);
      });
      if (icon !== null && menuSignal !== 0) cleanupStep(() => {
        if (GObject.signal_handler_is_connected(icon, menuSignal)) icon.disconnect(menuSignal);
      });
    }
    for (const pair of allocationSignals) {
      if (iconDestroyed && pair.actor === icon) continue;
      if (!pair.alive) continue;
      cleanupStep(() => {
        if (GObject.signal_handler_is_connected(pair.actor, pair.signal)) pair.actor.disconnect(pair.signal);
      });
      const pairDestroySignal = pair.destroySignal;
      if (pairDestroySignal !== null) cleanupStep(() => {
        if (GObject.signal_handler_is_connected(pair.actor, pairDestroySignal))
          pair.actor.disconnect(pairDestroySignal);
      });
    }
    if (!iconDestroyed && iconBinAlive && iconBin !== null) {
      if (iconBinSignal !== 0) cleanupStep(() => {
        if (GObject.signal_handler_is_connected(iconBin, iconBinSignal)) iconBin.disconnect(iconBinSignal);
      });
      if (iconBinDestroySignal !== 0) cleanupStep(() => {
        if (GObject.signal_handler_is_connected(iconBin, iconBinDestroySignal)) iconBin.disconnect(iconBinDestroySignal);
      });
    }
    if (replacementIdle !== 0) cleanupStep(() => { GLib.source_remove(replacementIdle); });
    if (geometryIdle !== 0) cleanupStep(() => { GLib.source_remove(geometryIdle); });
    if (mark.section !== null) cleanupStep(() => { mark.section?.destroy(); });
    cleanupStep(() => { mark.marker.destroy(); });
    if (!iconDestroyed) cleanupStep(() => { item.setLabelText(mark.name); });
  }

  clear(): void {
    const items = Array.from(this.marks.keys());
    for (const item of items) cleanupStep(() => this.remove(item));
  }
}

interface NativeAppMenu {
  addMenuItem(item: PopupMenu.PopupMenuSection): void;
}

function isNativeAppMenu(value: unknown): value is NativeAppMenu {
  return typeof value === "object" && value !== null && "addMenuItem" in value &&
    typeof value.addMenuItem === "function";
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

// Match the native _adjustIconSize calculation: preferred button size
// minus preferred icon texture size includes nested CSS padding and
// minimum sizes, which get_horizontal_padding() alone misses.
function overhead(button: St.Widget, baseIcon: unknown): readonly [number, number] | null {
  if (typeof baseIcon !== "object" || baseIcon === null || !("icon" in baseIcon) ||
      !(baseIcon.icon instanceof Clutter.Actor)) return null;
  const texture = baseIcon.icon;
  if (texture instanceof St.Widget) texture.ensure_style();
  const [, , iconWidth, iconHeight] = texture.get_preferred_size();
  const [, , buttonWidth, buttonHeight] = button.get_preferred_size();
  if (![iconWidth, iconHeight, buttonWidth, buttonHeight].every(Number.isFinite)) return null;
  return [Math.max(0, buttonWidth - iconWidth), Math.max(0, buttonHeight - iconHeight)];
}

function availableCount(actor: InstanceType<typeof Dash.Dash>, displayed: number, requested: number): number {
  if (!(MAX_WIDTH in actor) || typeof actor[MAX_WIDTH] !== "number" ||
      !(MAX_HEIGHT in actor) || typeof actor[MAX_HEIGHT] !== "number" ||
      !(BOX in actor) || !(actor[BOX] instanceof St.Widget)) return 0;
  const theme = actor.get_theme_node();
  const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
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
  readonly filterAllowed: (apps: readonly App[]) => readonly App[];
  readonly select: (count: number, displayed: ReadonlySet<string>, previousIds: readonly string[]) => readonly App[];
  readonly subscribe: (refresh: () => void) => () => void;
  readonly exclude: (id: string) => boolean;
  readonly showMarker: () => boolean;
  readonly markerSize: () => number;
  readonly markerPosition: () => MarkerCorner;
  readonly markerAssetUri: string;
  readonly subscribeMarker: (refresh: () => void) => () => void;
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
    const redisplayDescriptor = Object.getOwnPropertyDescriptor(dash, REDISPLAY);
    const favorites = this.source.favorites;
    let unsubscribe: (() => void) | null = null;
    let unsubscribeMarker: (() => void) | null = null;
    let idle = 0;
    let shownIdle = 0;
    let pendingNativeRedisplay = false;
    let pendingRanking = false;
    const overviewSignals: number[] = [];
    const stageSignals: Array<{ actor: GObject.Object; id: number }> = [];
    const interactionSignals: Array<{ actor: NativeIcon | null; hoverId: number; menuId: number; destroyId: number }> = [];
    const overviewGroup = Main.layoutManager.overviewGroup;
    // GNOME 51 owns the swipe tracker; observe its existing begin signal,
    // without replacing gesture methods or creating another gesture handler.
    const tracker: unknown = Reflect.get(Main.overview, "_swipeTracker");
    const swipeTracker = tracker instanceof GObject.Object ? tracker : null;
    let swipeSignal = 0;
    let dragging = false;
    let committing = false;
    let destroySignal = 0;
    let observedBox: St.Widget | null = null;
    let boxSignals: number[] = [];
    let redisplaying = false;
    let active = true;
    let destroyed = false;
    let previousIds: readonly string[] = [];
    let committed: readonly App[] = [];
    let initialized = false;
    let reconciledThisOpening = false;
    let recommendationIds = new Set<string>();
    let previousSuggestionIds = new Set<string>();
    let lastDisplayedMembership: string | null = null;
    let lastFavoriteOrder: string | null = null;
    const ownsRecommendation = (id: string): boolean => recommendationIds.has(id) &&
      !this.source.getDisplayed().has(id) &&
      !Object.hasOwn(favorites.getFavoriteMap(), id) &&
      this.source.getRequestedCount() > 0 &&
      this.source.filterAllowed(committed).some((app) => app.get_id() === id);
    const markers = new SuggestionMarkers((id) => this.source.exclude(id), ownsRecommendation,
      this.source.showMarker, this.source.markerSize, this.source.markerPosition, this.source.markerAssetUri);

    const interactionActive = (): boolean => {
      if (dragging || isWithin(global.stage.get_key_focus(), actor)) return true;
      const box = boxOf(actor);
      if (box === null) return false;
      for (const item of box.get_children()) {
        const icon = iconOf(item);
        if (icon === null) continue;
        const labelTimeout: unknown = Reflect.get(icon, "_labelTimeoutId");
        if (icon.hover || (typeof labelTimeout === "number" && labelTimeout !== 0)) return true;
        const menu: unknown = Reflect.get(icon, "_menu");
        if (typeof menu === "object" && menu !== null && "isOpen" in menu && menu.isOpen === true) return true;
      }
      return false;
    };

    const redisplay = (applyPendingRanking: boolean, shownPass = false, nativeInvalidation = false): void => {
      if (!active || destroyed || Main.overview.dash !== actor) return;
      if (!committing && interactionActive()) { schedule(nativeInvalidation, applyPendingRanking); return; }
      const hidden = !Main.overview.visible && !Main.overview.animationInProgress;
      const trulyHidden = hidden && !overviewGroup.visible;
      const requested = this.source.getRequestedCount();
      const displayed = this.source.getDisplayed();
      const realIds = Object.keys(favorites.getFavoriteMap());
      const realSet = new Set(realIds);

      // Reconcile native state even while visible or during a drag. Only
      // recommendation selection is frozen, not the native Dash redisplay.
      // Initial activation with the Overview already open is a one-time
      // bootstrap; all subsequent ranking commits require a hidden Overview.
      const bootstrap = !initialized && !Main.overview.animationInProgress &&
        !dragging && Main.overview.visible;
      if (requested === 0) {
        committed = [];
        previousIds = [];
        initialized = true;
      } else if (!dragging && (applyPendingRanking || trulyHidden) && (hidden || bootstrap || shownPass)) {
        const count = availableCount(actor, displayed.size, requested);
        committed = count === 0 ? [] : this.source.select(count, displayed, previousIds);
        previousIds = committed.map((app) => app.get_id());
        // Unknown initial allocation may become usable once Overview is shown.
        if (count > 0 || bootstrap) initialized = true;
        if (shownPass) reconciledThisOpening = true;
      } else {
        // Mandatory eligibility removals take precedence over visual stability.
        // Retain prior slot IDs for the next hidden ranking pass.
        committed = this.source.filterAllowed(committed);
      }

      // A recommendation that starts running remains at its projected slot
      // until hidden reconciliation. Native favorites always take precedence.
      const candidates = committed.filter((app) => !realSet.has(app.get_id()));
      // A running app consumes a native slot whether projected or not.
      // Only non-running recommendations consume additional capacity.
      let budget = candidates.length === 0 ? 0 : availableCount(actor, displayed.size, candidates.length);
      const suggestions = candidates.filter((app) => {
        if (displayed.has(app.get_id())) return true;
        if (budget === 0) return false;
        budget -= 1;
        return true;
      });
      const projectedIds = [...realIds, ...suggestions.map((app) => app.get_id())];
      const projectedSet = new Set(projectedIds);
      const beforeActors = boxOf(actor)?.get_children().flatMap((child) => {
        const icon = iconOf(child);
        return icon === null ? [] : [Dash.Dash.getAppFromSource(icon)?.get_id() ?? ""];
      }).filter((id) => id.length > 0) ?? [];
      const projectionChanged = projectedIds.some((id, index) => beforeActors[index] !== id) ||
        beforeActors.slice(0, projectedIds.length).length !== projectedIds.length ||
        beforeActors.some((id, index) => (recommendationIds.has(id) || previousSuggestionIds.has(id)) &&
          projectedIds[index] !== id) ||
        [...previousSuggestionIds].some((id) => !suggestions.some((app) => app.get_id() === id));
      const stableRunning = beforeActors.filter((id) => displayed.has(id) && !realSet.has(id) && !projectedSet.has(id));
      const nativeMembership = [...displayed].toSorted().join("\0");
      const membershipChanged = lastDisplayedMembership !== null && lastDisplayedMembership !== nativeMembership;
      const favoriteOrder = realIds.join("\0");
      const favoriteOrderChanged = lastFavoriteOrder !== null && lastFavoriteOrder !== favoriteOrder;
      // Native Dash owns ordinary native ordering. Only let our computed
      // projection drive a redisplay while recommendations are present or
      // while this pass is clearing the last recommendation.
      const recommendationProjectionActive = suggestions.length > 0 || previousSuggestionIds.size > 0;
      const shouldRedisplay = nativeInvalidation || membershipChanged || favoriteOrderChanged ||
        (recommendationProjectionActive && projectionChanged);
      if (shouldRedisplay) {
        redisplaying = true;
        try {
          if (suggestions.length === 0) originalRedisplay.call(dash);
          else withProjectedFavorites(favorites, suggestions, suggestions.length,
            () => originalRedisplay.call(dash));
        } finally {
          redisplaying = false;
        }
      }
      // Only correct the native multi-item diff when the recommendation
      // projection is active and invisible. Never manually move visible icons.
      const afterDisplayed = this.source.getDisplayed();
      const afterActors = boxOf(actor)?.get_children().flatMap((child) => {
        const icon = iconOf(child);
        return icon === null ? [] : [Dash.Dash.getAppFromSource(icon)?.get_id() ?? ""];
      }).filter((id) => id.length > 0) ?? [];
      lastDisplayedMembership = [...afterDisplayed].toSorted().join("\0");
      lastFavoriteOrder = realIds.join("\0");
      if (shouldRedisplay && recommendationProjectionActive && hidden &&
          [...afterDisplayed].toSorted().join("\0") === nativeMembership) {
        const runningSuffix = nativeInvalidation
          ? afterActors.filter((id) => afterDisplayed.has(id) && !projectedSet.has(id))
          : stableRunning;
        const expectedOrder = [...projectedIds, ...runningSuffix,
          ...[...afterDisplayed].filter((id) => !projectedSet.has(id) && !runningSuffix.includes(id))];
        restoreOrder(actor, expectedOrder, projectedIds.length);
      }
      // Running apps may remain in their committed native slots until the
      // hidden ranking pass, but they are not recommendation-owned icons.
      // Redisplay may have changed native running membership after `displayed`
      // was sampled above. Re-read it after Shell commits its icon diff so a
      // newly running projected app never receives recommendation UI.
      const nativeDisplayed = this.source.getDisplayed();
      const nativeFavorites = favorites.getFavoriteMap();
      recommendationIds = new Set(suggestions.filter((app) =>
        !nativeDisplayed.has(app.get_id()) && !Object.hasOwn(nativeFavorites, app.get_id()))
        .map((app) => app.get_id()));
      previousSuggestionIds = new Set(suggestions.map((app) => app.get_id()));
      markers.sync(actor, recommendationIds);
    };

    const reconcile = (applyPendingRanking: boolean, shownPass = false, nativeInvalidation = false): void => {
      try {
        redisplay(applyPendingRanking, shownPass, nativeInvalidation);
      } catch (error) {
        logError(error, "Dash Suggestions redisplay failed");
        this.disable();
      }
    };

    const schedule = (native = false, ranking = false): void => {
      if (!active || destroyed) return;
      pendingNativeRedisplay ||= native;
      pendingRanking ||= ranking;
      if (idle !== 0) return;
      idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        idle = 0;
        if (interactionActive()) return GLib.SOURCE_REMOVE;
        // Lifecycle callbacks will re-arm this work once Shell has finished
        // the transition. Keep the pending flags intact until that happens.
        if (Main.overview.animationInProgress ||
            (overviewGroup.visible && !Main.overview.visible)) return GLib.SOURCE_REMOVE;
        const applyNative = pendingNativeRedisplay;
        const applyRanking = pendingRanking;
        pendingNativeRedisplay = false;
        pendingRanking = false;
        committing = true;
        if (applyNative || applyRanking) reconcile(applyRanking, false, applyNative);
        committing = false;
        return GLib.SOURCE_REMOVE;
      });
    };
    const queueRedisplay = (): void => schedule(true);

    const wrappedRedisplay = (): void => {
      // Shell may redisplay while overview.js is entering or exiting. Keep its
      // native actor update in that stack, then let the shown/hidden lifecycle
      // callbacks reconcile the projection after the transition settles.
      if (Main.overview.animationInProgress ||
          (overviewGroup.visible && !Main.overview.visible)) {
        pendingNativeRedisplay = true;
        originalRedisplay.call(dash);
        return;
      }
      if (!committing && interactionActive()) { schedule(true); return; }
      const trulyHidden = !Main.overview.visible && !Main.overview.animationInProgress && !overviewGroup.visible;
      committing = true;
      try { reconcile(trulyHidden, false, true); } finally { committing = false; }
    };

    const interactionChanged = (): void => { if (active && !destroyed && !interactionActive()) schedule(); };
    const watchHover = (): void => {
      const currentBox = boxOf(actor);
      const live = new Set<NativeIcon>();
      if (currentBox !== null) for (const item of currentBox.get_children()) {
        const icon = iconOf(item);
        if (icon !== null) live.add(icon);
      }
      for (let index = interactionSignals.length - 1; index >= 0; index--) {
        const owner = interactionSignals[index];
        if (owner === undefined || owner.actor === null || live.has(owner.actor)) continue;
        interactionSignals.splice(index, 1);
        const oldActor = owner.actor;
        owner.actor = null;
        cleanupStep(() => { if (owner.hoverId !== 0) oldActor.disconnect(owner.hoverId); });
        cleanupStep(() => { if (owner.menuId !== 0) oldActor.disconnect(owner.menuId); });
        cleanupStep(() => { if (owner.destroyId !== 0) oldActor.disconnect(owner.destroyId); });
      }
      for (const icon of live) {
        if (interactionSignals.some((owner) => owner.actor === icon)) continue;
        const owner = { actor: icon as NativeIcon | null, hoverId: 0, menuId: 0, destroyId: 0 };
        const retire = (): void => {
          const index = interactionSignals.indexOf(owner);
          if (index >= 0) interactionSignals.splice(index, 1);
          owner.actor = null;
        };
        interactionSignals.push(owner);
        try {
          owner.destroyId = connectSignal(icon, "destroy", retire) ?? 0;
          if (owner.destroyId === 0) { retire(); continue; }
          if (owner.actor !== icon) continue;
          const changed = (): void => {
            if (owner.actor !== icon || !active || destroyed || Main.overview.dash !== actor) return;
            if (!interactionActive()) schedule();
          };
          owner.hoverId = connectSignal(icon, "notify::hover", changed) ?? 0;
          owner.menuId = connectSignal(icon, "menu-state-changed", changed) ?? 0;
          if (owner.hoverId === 0 || owner.menuId === 0) throw new Error("unable to observe DashIcon interaction");
        } catch (error) {
          const stillOwned = owner.actor === icon;
          retire();
          if (stillOwned) for (const id of [owner.hoverId, owner.menuId, owner.destroyId])
            if (id !== 0) cleanupStep(() => icon.disconnect(id));
          throw error;
        }
      }
    };

    // A native deferred-work callback captured before this controller was
    // enabled can rebuild the box without passing through our queue wrapper.
    // Observe the resulting actor diff and restore the committed projection
    // once the native operation has completed. Internal redisplays are guarded
    // so this cannot recursively queue itself.
    const onNativeBoxMutation = (): void => {
      if (!active || destroyed || Main.overview.dash !== actor) return;
      watchHover();
      if (redisplaying || dragging || !Main.overview.visible) return;
      // The observed actor mutation may be one of our own deferred removals.
      // Reconcile the live actor projection and native membership instead of
      // treating every child notification as a foreign native invalidation.
      schedule(false, true);
    };

    // GNOME can emit hidden and immediately begin a queued reopening in
    // the same stack. Commit here, before the next transition, not at idle.
    const onHidden = (): void => {
      if (shownIdle !== 0) {
        GLib.Source.remove(shownIdle);
        shownIdle = 0;
      }
      reconciledThisOpening = false;
      schedule(false, true);
    };

    const onShown = (): void => {
      if (reconciledThisOpening) return;
      const shouldRank = !interactionActive();
      reconciledThisOpening = true;
      if (!shouldRank) return;
      // Preserve any native queue request received just before `shown`.
      // Its idle may have deferred during the transition and must be re-armed.
      if (pendingNativeRedisplay || pendingRanking) schedule(pendingNativeRedisplay, pendingRanking);
      if (shownIdle !== 0) GLib.Source.remove(shownIdle);
      shownIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        shownIdle = 0;
        if (!active || destroyed || !Main.overview.visible || Main.overview.animationInProgress ||
            interactionActive()) return GLib.SOURCE_REMOVE;
        const applyNative = pendingNativeRedisplay;
        pendingNativeRedisplay = false;
        pendingRanking = false;
        committing = true;
        try { reconcile(true, true, applyNative); } finally { committing = false; }
        return GLib.SOURCE_REMOVE;
      });
    };

    const onSwipeBegin = (): void => {
      if (!Main.overview.visible && !Main.overview.animationInProgress) onHidden();
    };

    // Ranking notifications need no native redisplay while the committed
    // set is visible. Only mandatory eligibility removals bypass that freeze.
    const refresh = (): void => {
      if (!active || destroyed) return;
      if (!Main.overview.visible && !Main.overview.animationInProgress) {
        schedule(false, true);
      } else if (committed.length > 0 &&
          (this.source.getRequestedCount() === 0 ||
           this.source.filterAllowed(committed).length !== committed.length)) {
        schedule(false, true);
      }
    };
    const visualRefresh = (): void => markers.update();

    const dragBegin = (): void => { dragging = true; };
    const dragEnd = (): void => {
      dragging = false;
      schedule(true);
    };

    this.cleanup = () => {
      active = false;
      const retireSource = (getId: () => number, clearId: () => void): void => {
        const id = getId();
        if (id === 0) return;
        clearId();
        cleanupStep(() => { GLib.Source.remove(id); });
      };
      retireSource(() => idle, () => { idle = 0; });
      retireSource(() => shownIdle, () => { shownIdle = 0; });
      for (const signal of overviewSignals) cleanupStep(() => Main.overview.disconnect(signal));
      for (const owner of interactionSignals.splice(0)) {
        const signalActor = owner.actor;
        if (signalActor === null) continue;
        owner.actor = null;
        for (const id of [owner.hoverId, owner.menuId, owner.destroyId])
          if (id !== 0) cleanupStep(() => signalActor.disconnect(id));
      }
      for (const { actor: signalActor, id } of stageSignals) cleanupStep(() => {
        if (GObject.signal_handler_is_connected(signalActor, id)) signalActor.disconnect(id);
      });
      if (observedBox !== null) for (const signal of boxSignals) {
        cleanupStep(() => {
          if (observedBox !== null && GObject.signal_handler_is_connected(observedBox, signal)) observedBox.disconnect(signal);
        });
      }
      boxSignals = [];
      observedBox = null;
      if (swipeSignal !== 0) cleanupStep(() => swipeTracker?.disconnect(swipeSignal));
      cleanupStep(() => unsubscribe?.());
      cleanupStep(() => unsubscribeMarker?.());
      if (!destroyed) {
        cleanupStep(() => markers.clear());
        if (destroySignal !== 0) cleanupStep(() => actor.disconnect(destroySignal));
        const ownsQueue = dash[QUEUE_REDISPLAY] === queueRedisplay;
        const ownsRedisplay = dash[REDISPLAY] === wrappedRedisplay;
        let queueRestored = !ownsQueue;
        let redisplayRestored = !ownsRedisplay;
        if (ownsQueue) {
          try {
            if (descriptor === undefined) {
              if (!Reflect.deleteProperty(dash, QUEUE_REDISPLAY)) throw new Error("Cannot delete owned Dash queue method");
            } else Object.defineProperty(dash, QUEUE_REDISPLAY, descriptor);
            queueRestored = true;
          } catch (error) { logError(error, "Dash Suggestions cleanup failed"); }
        }
        if (ownsRedisplay) {
          try {
            if (redisplayDescriptor === undefined) {
              if (!Reflect.deleteProperty(dash, REDISPLAY)) throw new Error("Cannot delete owned Dash redisplay method");
            } else Object.defineProperty(dash, REDISPLAY, redisplayDescriptor);
            redisplayRestored = true;
          } catch (error) { logError(error, "Dash Suggestions cleanup failed"); }
        }
        if (ownsQueue && queueRestored && redisplayRestored && !destroyed) {
          cleanupStep(() => originalQueue.call(dash));
        }
      }
    };
    try {
      dash[QUEUE_REDISPLAY] = queueRedisplay;
      dash[REDISPLAY] = wrappedRedisplay;
      const box = boxOf(actor);
      if (box !== null) {
        observedBox = box;
        const changeSignals: readonly [string, string][] = [
          ["child-added", "actor-added"], ["child-removed", "actor-removed"],
        ];
        for (const [primary, fallback] of changeSignals) {
          const primaryId = connectSignal(box, primary, onNativeBoxMutation);
          const id = primaryId ?? connectSignal(box, fallback, onNativeBoxMutation);
          if (id !== null) {
            boxSignals.push(id);
          }
        }
      }
      overviewSignals.push(Main.overview.connect("shown", onShown));
      overviewSignals.push(Main.overview.connect("hidden", onHidden));
      if (swipeTracker !== null) {
        // The generated base GObject declaration lacks the verified GNOME 51
        // SwipeTracker signal. Validate the returned native handler ID.
        const connect: unknown = Reflect.get(swipeTracker, "connect");
        if (typeof connect !== "function") throw new Error("Missing native swipe signal connection");
        const signal: unknown = Reflect.apply(connect, swipeTracker, ["begin", onSwipeBegin]);
        if (typeof signal !== "number" || signal <= 0) throw new Error("Cannot observe Overview swipe begin");
        swipeSignal = signal;
      }
      overviewSignals.push(Main.overview.connect("item-drag-begin", dragBegin));
      overviewSignals.push(Main.overview.connect("item-drag-end", dragEnd));
      overviewSignals.push(Main.overview.connect("item-drag-cancelled", dragEnd));
      overviewSignals.push(Main.overview.connect("window-drag-begin", dragBegin));
      overviewSignals.push(Main.overview.connect("window-drag-end", dragEnd));
      overviewSignals.push(Main.overview.connect("window-drag-cancelled", dragEnd));
      watchHover();
      const keyFocusSignal = connectSignal(global.stage, "notify::key-focus", interactionChanged);
      if (keyFocusSignal !== null) stageSignals.push({ actor: global.stage, id: keyFocusSignal });
      unsubscribe = this.source.subscribe(refresh);
      unsubscribeMarker = this.source.subscribeMarker(visualRefresh);
      destroySignal = actor.connect("destroy", () => {
        destroyed = true;
        this.disable();
      });
      // Enable is a ranking-relevant event even when the Overview is hidden.
      // Seed the committed projection before a later opening replays it.
      schedule(false, true);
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
