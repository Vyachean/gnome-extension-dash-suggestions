import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Shell from "gi://Shell";
import St from "gi://St";
import * as AppFavorites from "resource:///org/gnome/shell/ui/appFavorites.js";
import * as Dash from "resource:///org/gnome/shell/ui/dash.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as ParentalControls from "resource:///org/gnome/shell/misc/parentalControlsManager.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { type FavoriteReaders, withProjectedFavorites } from "./projection.js";
import { rankRecommendations } from "./recommendations.js";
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

// GNOME 51's GObject signal exists in the source but is missing from generated types.
interface ParentalFilterSignals {
  connect(signal: "app-filter-changed", callback: () => void): number;
  disconnect(id: number): void;
}

const MAX_WIDTH = "_maxWidth";
const BOX = "_box";

function availableCount(actor: InstanceType<typeof Dash.Dash>, displayed: number, requested: number): number {
  if (!(MAX_WIDTH in actor) || typeof actor[MAX_WIDTH] !== "number" ||
      !(BOX in actor) || !(actor[BOX] instanceof St.Widget)) return 0;
  const theme = actor.get_theme_node();
  const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
  const button = actor.showAppsButton;
  const [, buttonWidth] = button.get_preferred_width(-1);
  let padding = Math.max(0, buttonWidth - actor.iconSize * scale);
  // A running/favorite item can have different padding from Show Apps.
  for (const item of actor[BOX].get_children()) {
    if (item instanceof St.Bin && item.child instanceof St.Widget) {
      const [, width] = item.child.get_preferred_width(-1);
      padding = Math.max(padding, width - actor.iconSize * scale);
    }
  }
  return fitSuggestions({
    requested,
    displayed,
    width: actor[MAX_WIDTH] - theme.get_horizontal_padding(),
    iconWidth: 16 * scale,
    padding,
    spacing: Math.max(0, theme.get_length("spacing")),
  });
}

export default class DashSuggestionsExtension extends Extension {
  private cleanup: (() => void) | null = null;

  override enable(): void {
    if (this.cleanup !== null) return;
    const actor = Main.overview.dash;
    if (!(actor instanceof Dash.Dash) || Object.getPrototypeOf(actor) !== Dash.Dash.prototype ||
        !hasNativeRedisplay(actor)) return;
    const dash: NativeDash = actor;
    const originalQueue = dash[QUEUE_REDISPLAY];
    const originalRedisplay = dash[REDISPLAY];
    if (typeof originalQueue !== "function" || typeof originalRedisplay !== "function") return;
    const descriptor = Object.getOwnPropertyDescriptor(dash, "_queueRedisplay");
    // The generated types do not fully represent the verified GNOME 51 JS getters.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const favorites = AppFavorites.getAppFavorites() as unknown as FavoriteReaders<Shell.App>;
    const appSystem = Shell.AppSystem.get_default();
    const parental = ParentalControls.getDefault();
    // Signal name is confirmed in GNOME 51 source but absent from generated types.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const parentalSignals = parental as unknown as ParentalFilterSignals;
    const privacy = new Gio.Settings({ schema_id: "org.gnome.desktop.privacy" });
    const settings = this.getSettings();
    let countSignal = 0;
    let idle = 0;
    const overviewSignals: number[] = [];
    let dragging = false;
    let privacySignal = 0;
    let parentalSignal = 0;
    let destroySignal = 0;
    let active = true;
    let destroyed = false;

    const cancel = (): void => {
      if (idle !== 0) {
        GLib.Source.remove(idle);
        idle = 0;
      }
    };

    const redisplay = (): void => {
      if (!active || destroyed || dragging || !Main.overview.visible ||
          Main.overview.animationInProgress || Main.overview.dash !== actor) return;
      const requested = settings.get_uint("recommendation-count");
      const allowed = requested > 0 && privacy.get_boolean("remember-app-usage");
      const usage = allowed ? Shell.AppUsage.get_default().get_most_used() : [];
      const eligible = new Map<string, Shell.App>();
      for (const app of usage) {
        const info = app.get_app_info();
        if (info !== null && parental.shouldShowApp(info)) eligible.set(app.get_id(), app);
      }
      const displayed = new Set([
        ...Object.keys(favorites.getFavoriteMap()),
        ...appSystem.get_running().map((app) => app.get_id()),
      ]);
      const count = availableCount(actor, displayed.size, requested);
      const suggestions = rankRecommendations({
        eligibleIds: [...eligible.keys()],
        displayed,
        usagePrior: usage.map((app) => app.get_id()),
        enabled: allowed,
        now: Date.now(),
        count,
      }).flatMap((id) => {
        const app = eligible.get(id);
        return app === undefined ? [] : [app];
      });
      withProjectedFavorites(favorites, suggestions, count,
        () => originalRedisplay.call(dash));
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
      cancel();
      dragging = false;
    };

    this.cleanup = () => {
      active = false;
      cancel();
      for (const signal of overviewSignals) Main.overview.disconnect(signal);
      if (privacySignal !== 0) privacy.disconnect(privacySignal);
      if (countSignal !== 0) settings.disconnect(countSignal);
      if (parentalSignal !== 0) parentalSignals.disconnect(parentalSignal);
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
      countSignal = settings.connect("changed::recommendation-count", schedule);
      privacySignal = privacy.connect("changed::remember-app-usage", schedule);
      parentalSignal = parentalSignals.connect("app-filter-changed", schedule);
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

  override disable(): void {
    const cleanup = this.cleanup;
    this.cleanup = null;
    cleanup?.();
  }
}
