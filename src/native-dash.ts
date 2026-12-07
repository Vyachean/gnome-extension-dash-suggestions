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

function availableCount(actor: InstanceType<typeof Dash.Dash>, displayed: number, requested: number): number {
  if (!(MAX_WIDTH in actor) || typeof actor[MAX_WIDTH] !== "number" ||
      !(MAX_HEIGHT in actor) || typeof actor[MAX_HEIGHT] !== "number" ||
      !(BOX in actor) || !(actor[BOX] instanceof St.Widget)) return 0;
  const theme = actor.get_theme_node();
  const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
  const button = actor.showAppsButton;
  let padding = button.get_theme_node().get_horizontal_padding();
  let verticalPadding = button.get_theme_node().get_vertical_padding();
  // Theme extents are stable during icon size animations, unlike preferred texture sizes.
  for (const item of actor[BOX].get_children()) {
    if (item instanceof St.Bin && item.child instanceof St.Widget) {
      const itemTheme = item.child.get_theme_node();
      padding = Math.max(padding, itemTheme.get_horizontal_padding());
      verticalPadding = Math.max(verticalPadding, itemTheme.get_vertical_padding());
    }
  }
  const iconWidth = MIN_ICON_SIZE * scale;
  if (actor[MAX_HEIGHT] - actor.margin_top - actor.margin_bottom -
      theme.get_vertical_padding() - verticalPadding < iconWidth) return 0;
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

    const cancel = (): void => {
      if (idle !== 0) {
        GLib.Source.remove(idle);
        idle = 0;
      }
    };

    const redisplay = (): void => {
      if (!active || destroyed || dragging || !Main.overview.visible ||
          Main.overview.animationInProgress || Main.overview.dash !== actor) return;
      const requested = this.source.getRequestedCount();
      const displayed = this.source.getDisplayed();
      const count = requested === 0 ? 0 : availableCount(actor, displayed.size, requested);
      const suggestions = count === 0 ? [] : this.source.select(count, displayed, previousIds);
      withProjectedFavorites(favorites, suggestions, count,
        () => originalRedisplay.call(dash));
      previousIds = suggestions.map((app) => app.get_id());
    };

    const schedule = (): void => {
      if (!active || destroyed) return;
      if (dragging) return;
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
      cancel();
      dragging = false;
    };

    this.cleanup = () => {
      active = false;
      cancel();
      for (const signal of overviewSignals) Main.overview.disconnect(signal);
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
