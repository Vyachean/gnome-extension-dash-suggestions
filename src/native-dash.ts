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
const RANKING_IDLE_MS = 3000;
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

function iconOf(item: Clutter.Actor): NativeIcon | null {
  if (!(item instanceof Dash.DashItemContainer) || !("child" in item) ||
      !(item.child instanceof Dash.DashIcon)) return null;
  if ("animatingOut" in item && item.animatingOut) return null;
  return item.child;
}

function containsActor(root: Clutter.Actor, target: Clutter.Actor | null): boolean {
  for (let current = target; current !== null; current = current.get_parent()) {
    if (current === root) return true;
  }
  return false;
}

// Only decorate extension-owned recommendations. DashItemContainer already
// has a native BinLayout, so a small non-reactive label can overlap the icon
// without wrapping/reparenting the button or touching its running indicator.
class SuggestionMarkers {
  private readonly marks = new Map<NativeItem, {
    marker: St.Widget;
    name: string;
    icon: NativeIcon | null;
    destroySignal: number;
    allocationSignals: SignalOwner[];
    iconBin: St.Widget | null;
    iconBinSignal: number;
    iconBinDestroySignal: number;
    iconBinState: { alive: boolean };
    replacementIdle: number;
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
      const destroySignal = icon.connect("destroy", () => {
        this.remove(item, true);
      });
      const allocationSignals: SignalOwner[] = [];
      for (const signal of ["notify::x", "notify::y", "notify::width", "notify::height", "notify::allocation"]) {
        trackSignal(allocationSignals, icon, signal, () => this.updateItem(item));
        trackSignal(allocationSignals, item, signal, () => this.updateItem(item));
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
          iconBinDestroySignal = connectSignal(bin, "destroy", () => { iconBinState.alive = false; }) ?? 0;
          iconBinSignal = connectSignal(bin, "notify::child", () => {
            this.updateItem(item);
            const mark = this.marks.get(item);
            if (mark === undefined || mark.replacementIdle !== 0) return;
            mark.replacementIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
              mark.replacementIdle = 0;
              if (this.marks.get(item) === mark) this.updateItem(item);
              return GLib.SOURCE_REMOVE;
            });
          }) ?? 0;
          for (const signal of ["notify::width", "notify::height", "notify::mapped", "notify::allocation"])
            trackSignal(allocationSignals, bin, signal, () => this.updateItem(item));
        }
      }
      const menuSignal = icon.connect("menu-state-changed", () => {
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
      this.marks.set(item, { marker, name, icon, destroySignal, allocationSignals,
        iconBin, iconBinSignal, iconBinDestroySignal, iconBinState, replacementIdle, menuSignal, section: null });
      item.add_child(marker);
      item.setLabelText(`${name} — ${_("Recommendation")}`);
    }
    this.update();
  }

  update(): void {
    for (const item of this.marks.keys()) this.updateItem(item);
  }

  private updateItem(item: NativeItem): void {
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
    mark.iconBin = null;
    mark.icon = null;
    mark.iconBinSignal = 0;
    mark.iconBinDestroySignal = 0;
    iconBinState.alive = false;
    mark.replacementIdle = 0;
    mark.allocationSignals = [];
    mark.destroySignal = 0;
    mark.menuSignal = 0;
    if (!iconDestroyed) {
      if (icon !== null && destroySignal !== 0 && GObject.signal_handler_is_connected(icon, destroySignal)) icon.disconnect(destroySignal);
      if (icon !== null && menuSignal !== 0 && GObject.signal_handler_is_connected(icon, menuSignal)) icon.disconnect(menuSignal);
    }
    for (const pair of allocationSignals) {
      if (iconDestroyed && pair.actor === icon) continue;
      if (!pair.alive) continue;
      if (GObject.signal_handler_is_connected(pair.actor, pair.signal)) pair.actor.disconnect(pair.signal);
      if (pair.destroySignal !== null && GObject.signal_handler_is_connected(pair.actor, pair.destroySignal))
        pair.actor.disconnect(pair.destroySignal);
    }
    if (!iconDestroyed && iconBinAlive && iconBin !== null) {
      if (iconBinSignal !== 0 && GObject.signal_handler_is_connected(iconBin, iconBinSignal))
        iconBin.disconnect(iconBinSignal);
      if (iconBinDestroySignal !== 0 && GObject.signal_handler_is_connected(iconBin, iconBinDestroySignal))
        iconBin.disconnect(iconBinDestroySignal);
    }
    if (replacementIdle !== 0) GLib.source_remove(replacementIdle);
    mark.section?.destroy();
    mark.marker.destroy();
    if (!iconDestroyed) item.setLabelText(mark.name);
  }

  clear(): void {
    for (const item of this.marks.keys()) this.remove(item);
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
    const favorites = this.source.favorites;
    let unsubscribe: (() => void) | null = null;
    let unsubscribeMarker: (() => void) | null = null;
    let idle = 0;
    let idleWatch = 0;
    let activityWatch = 0;
    const overviewSignals: number[] = [];
    const overviewGroup = Main.layoutManager.overviewGroup;
    let entrySignal = 0;
    let focusSignal = 0;
    // GNOME 51 owns the swipe tracker; observe its existing begin signal,
    // without replacing gesture methods or creating another gesture handler.
    const tracker: unknown = Reflect.get(Main.overview, "_swipeTracker");
    const swipeTracker = tracker instanceof GObject.Object ? tracker : null;
    let swipeSignal = 0;
    let dragging = false;
    let destroySignal = 0;
    let observedBox: St.Widget | null = null;
    let boxSignals: number[] = [];
    let redisplaying = false;
    let active = true;
    let destroyed = false;
    let previousIds: readonly string[] = [];
    let committed: readonly App[] = [];
    let rankingPending = false;
    let observedCapacity = -1;
    let recommendationIds = new Set<string>();
    const ownsRecommendation = (id: string): boolean => recommendationIds.has(id) &&
      !this.source.getDisplayed().has(id) &&
      !Object.hasOwn(favorites.getFavoriteMap(), id) &&
      this.source.getRequestedCount() > 0 &&
      this.source.filterAllowed(committed).some((app) => app.get_id() === id);
    const markers = new SuggestionMarkers((id) => this.source.exclude(id), ownsRecommendation,
      this.source.showMarker, this.source.markerSize, this.source.markerPosition, this.source.markerAssetUri);

    const cancel = (): void => {
      if (idle !== 0) {
        GLib.Source.remove(idle);
        idle = 0;
      }
      if (idleWatch !== 0) {
        global.backend.get_core_idle_monitor().remove_watch(idleWatch);
        idleWatch = 0;
      }
      if (activityWatch !== 0) {
        global.backend.get_core_idle_monitor().remove_watch(activityWatch);
        activityWatch = 0;
      }
    };

    const interactionActive = (): boolean => {
      const box = boxOf(actor);
      if (box === null) return true;
      const focus = global.stage.get_key_focus();
      if (focus !== null && containsActor(box, focus)) return true;
      for (const item of box.get_children()) {
        if (!(item instanceof Dash.DashItemContainer)) continue;
        const [x, y] = global.get_pointer();
        const hovered = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        if (hovered !== null && containsActor(item, hovered)) return true;
        const icon = iconOf(item);
        if (icon !== null && "_menu" in icon) {
          const menu: unknown = Reflect.get(icon, "_menu");
          if (typeof menu === "object" && menu !== null && "isOpen" in menu && menu.isOpen === true) return true;
        }
      }
      return false;
    };

    const armIdleCommit = (): void => {
      if (!active || destroyed || idleWatch !== 0) return;
      const monitor = global.backend.get_core_idle_monitor();
      idleWatch = monitor.add_idle_watch(RANKING_IDLE_MS, () => {
        const firedWatch = idleWatch;
        idleWatch = 0;
        if (firedWatch !== 0) monitor.remove_watch(firedWatch);
        if (!active || destroyed || !rankingPending) return;
        // The idle watch is one-shot. Recheck input age immediately before
        // the queued commit, then re-arm after activity or an unsafe target.
        if (Main.overview.animationInProgress) return;
        if (monitor.get_idletime() < RANKING_IDLE_MS || interactionActive() || dragging) {
          if (interactionActive() && activityWatch === 0) {
            activityWatch = monitor.add_user_active_watch(() => {
              const activityId = activityWatch;
              activityWatch = 0;
              if (activityId !== 0) monitor.remove_watch(activityId);
              armIdleCommit();
            });
          } else if (!dragging && !Main.overview.animationInProgress && !interactionActive()) armIdleCommit();
          return;
        }
        schedule();
      });
    };

    const redisplay = (): void => {
      if (!active || destroyed || Main.overview.dash !== actor) return;
      const hidden = !Main.overview.visible && !Main.overview.animationInProgress && !overviewGroup.visible;
      const requested = this.source.getRequestedCount();
      const displayed = this.source.getDisplayed();
      const realIds = Object.keys(favorites.getFavoriteMap());
      const realSet = new Set(realIds);

      // Discretionary membership is projected only after global inactivity.
      // Native favorites/running/capacity changes still flow through redisplay.
      if (requested === 0) {
        committed = [];
        previousIds = [];
        rankingPending = false;
      }
      // Eligibility removals, disabled settings, and native capacity changes
      // are objective and remain unrestricted.
      committed = this.source.filterAllowed(committed);

      // A recommendation that starts running remains at its projected slot
      // until the next safe ranking commit. Native favorites always take precedence.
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
      const expected = [...projectedIds, ...[...displayed].filter((id) => !projectedSet.has(id))];

      redisplaying = true;
      try {
        if (suggestions.length === 0) originalRedisplay.call(dash);
        else withProjectedFavorites(favorites, suggestions, suggestions.length,
          () => originalRedisplay.call(dash));
      } finally {
        redisplaying = false;
      }
      // Correct order only while hidden; visible native actors are never moved.
      if (hidden && suggestions.length > 0) restoreOrder(actor, expected, projectedIds.length);
      // Running apps may remain in their committed native slots until the
      // ranking commit, but they are not recommendation-owned icons.
      // Redisplay may have changed native running membership after `displayed`
      // was sampled above. Re-read it after Shell commits its icon diff so a
      // newly running projected app never receives recommendation UI.
      const nativeDisplayed = this.source.getDisplayed();
      const nativeFavorites = favorites.getFavoriteMap();
      recommendationIds = new Set(suggestions.filter((app) =>
        !nativeDisplayed.has(app.get_id()) && !Object.hasOwn(nativeFavorites, app.get_id()))
        .map((app) => app.get_id()));
      markers.sync(actor, recommendationIds);
    };

    const reconcile = (): void => {
      try {
        redisplay();
      } catch (error) {
        logError(error, "Dash Suggestions redisplay failed");
        this.disable();
      }
    };

    // Ranking changes are discretionary and commit only at this boundary.
    // Preserve incumbent slot positions, but vacate slots for selected
    // challengers; allow requested/capacity increases to grow the projection.
    const commitRankingIfSafe = (): void => {
      if (!rankingPending || !active || destroyed) return;
      const monitor = global.backend.get_core_idle_monitor();
      if (monitor.get_idletime() < RANKING_IDLE_MS || interactionActive() || dragging ||
          Main.overview.animationInProgress) return;
      const requested = this.source.getRequestedCount();
      const displayed = this.source.getDisplayed();
      const count = requested === 0 ? 0 : availableCount(actor, displayed.size, requested);
      const selected = count === 0 ? [] : this.source.select(count, displayed, previousIds);
      // select() uses rankRecommendations(), which already preserves retained
      // slot indices and fills displaced or newly available slots in place.
      committed = this.source.filterAllowed(selected);
      previousIds = committed.map((app) => app.get_id());
      rankingPending = false;
    };

    const schedule = (): void => {
      if (!active || destroyed) return;
      if (idle !== 0) return;
      idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        idle = 0;
        if (rankingPending) {
          const monitor = global.backend.get_core_idle_monitor();
          if (Main.overview.animationInProgress || monitor.get_idletime() < RANKING_IDLE_MS || interactionActive() || dragging) {
            if (interactionActive() && activityWatch === 0) {
              activityWatch = monitor.add_user_active_watch(() => {
                const watch = activityWatch;
                activityWatch = 0;
                if (watch !== 0) monitor.remove_watch(watch);
                armIdleCommit();
              });
            } else if (!interactionActive()) armIdleCommit();
            reconcile(); // Mandatory native recovery/removals proceed while ranking waits.
            return GLib.SOURCE_REMOVE;
          }
          commitRankingIfSafe();
        }
        reconcile();
        return GLib.SOURCE_REMOVE;
      });
    };

    // A native deferred-work callback captured before this controller was
    // enabled can rebuild the box without passing through our queue wrapper.
    // Observe the resulting actor diff and restore the committed projection
    // once the native operation has completed. Internal redisplays are guarded
    // so this cannot recursively queue itself.
    const onNativeBoxMutation = (): void => {
      if (!active || destroyed || redisplaying || dragging ||
          Main.overview.dash !== actor || !Main.overview.visible ||
          recommendationIds.size === 0) return;
      schedule();
    };

    // Defer hidden work out of Shell's transition stack. The idle callback
    // rechecks state in redisplay(); if reopening already began, the prior
    // projection remains and the next hidden event schedules another pass.
    const onHidden = (): void => {
      if (!active || destroyed) return;
      schedule();
    };
    const onShown = (): void => {
      if (rankingPending) { armIdleCommit(); schedule(); }
    };

    // Recompute after geometry changes so capacity growth can fill newly
    // available recommendation slots; the normal idle commit guard still
    // protects the visible Dash from discretionary churn.
    const onAllocation = (): void => {
      if (active && !destroyed) {
        const capacity = availableCount(actor, this.source.getDisplayed().size, this.source.getRequestedCount());
        if (capacity === observedCapacity) return;
        observedCapacity = capacity;
        rankingPending = true;
        armIdleCommit();
        schedule();
      }
    };

    // GNOME 51's normal show path makes the overview group visible before
    // setting Overview.visible/animationInProgress and starting animation.
    // The synchronous actor notification is before any rendered frame.
    // Re-sample even without an invalidation (time, AppUsage, TTL changes).
    // Gesture entry sets Overview.visible earlier, so its begin signal
    // samples while still hidden, before the first progress update.
    const onEntry = (): void => {
      if (overviewGroup.visible && !Main.overview.visible && !Main.overview.animationInProgress) onHidden();
      else if (!overviewGroup.visible && !Main.overview.visible && !Main.overview.animationInProgress) schedule();
    };

    const onSwipeBegin = (): void => {
      if (!Main.overview.visible && !Main.overview.animationInProgress) onHidden();
    };

    // Ranking notifications are coalesced; the safe commit boundary enforces
    // global inactivity while mandatory removals reconcile immediately.
    const refresh = (): void => {
      if (!active || destroyed) return;
      rankingPending = true;
      armIdleCommit();
      schedule();
      if (committed.length > 0 && (this.source.getRequestedCount() === 0 ||
          this.source.filterAllowed(committed).length !== committed.length)) schedule();
    };
    const visualRefresh = (): void => markers.update();

    const dragBegin = (): void => { dragging = true; };
    const dragEnd = (): void => {
      dragging = false;
      if (rankingPending) { armIdleCommit(); schedule(); }
    };
    const onFocusChanged = (): void => {
      if (rankingPending && !interactionActive()) { armIdleCommit(); schedule(); }
    };

    this.cleanup = () => {
      active = false;
      cancel();
      for (const signal of overviewSignals) Main.overview.disconnect(signal);
      if (observedBox !== null) for (const signal of boxSignals) {
        if (GObject.signal_handler_is_connected(observedBox, signal)) observedBox.disconnect(signal);
      }
      boxSignals = [];
      observedBox = null;
      if (entrySignal !== 0) overviewGroup.disconnect(entrySignal);
      if (focusSignal !== 0) global.stage.disconnect(focusSignal);
      if (swipeSignal !== 0) swipeTracker?.disconnect(swipeSignal);
      unsubscribe?.();
      unsubscribeMarker?.();
      if (!destroyed) {
        markers.clear();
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
        const allocationSignal = connectSignal(box, "notify::allocation", onAllocation);
        if (allocationSignal !== null) boxSignals.push(allocationSignal);
      }
      overviewSignals.push(Main.overview.connect("hidden", onHidden));
      overviewSignals.push(Main.overview.connect("shown", onShown));
      entrySignal = overviewGroup.connect("notify::visible", onEntry);
      focusSignal = global.stage.connect("notify::key-focus", onFocusChanged);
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
      unsubscribe = this.source.subscribe(refresh);
      unsubscribeMarker = this.source.subscribeMarker(visualRefresh);
      destroySignal = actor.connect("destroy", () => {
        destroyed = true;
        this.disable();
      });
      // Enabling always starts a fresh pending rank. The idle callback checks
      // transition and interaction state before committing, even if Dash is visible.
      rankingPending = true;
      armIdleCommit();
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
