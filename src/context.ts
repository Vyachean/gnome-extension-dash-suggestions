import Gio from "gi://Gio";
import Shell from "gi://Shell";
import * as AppFavorites from "resource:///org/gnome/shell/ui/appFavorites.js";
import * as ParentalControls from "resource:///org/gnome/shell/misc/parentalControlsManager.js";
import type { DashSource } from "./native-dash.js";
import type { FavoriteReaders } from "./projection.js";
import { type UsageHistory, rankRecommendations } from "./recommendations.js";
import { UsageModel } from "./history.js";
import { localTime, observeFocus } from "./focus-collector.js";

interface ParentalFilterSignals {
  connect(signal: "app-filter-changed", callback: () => void): number;
  disconnect(id: number): void;
}

// Collects Shell inputs; the ranker does not depend on this module.
export function createShellSource(settings: Gio.Settings): DashSource<Shell.App> {
  // Generated declarations do not represent these verified GNOME 51 methods.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const favorites = AppFavorites.getAppFavorites() as unknown as FavoriteReaders<Shell.App>;
  const appSystem = Shell.AppSystem.get_default();
  const parental = ParentalControls.getDefault();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const parentalSignals = parental as unknown as ParentalFilterSignals;
  const privacy = new Gio.Settings({ schema_id: "org.gnome.desktop.privacy" });

  const model = new UsageModel();
  const permitted = (app: Shell.App): boolean => {
    const info = app.get_app_info();
    return info !== null && info.should_show() && parental.shouldShowApp(info);
  };
  const learningAllowed = (): boolean => settings.get_boolean("learn-usage") &&
    privacy.get_boolean("remember-app-usage");
  const canLearn = (): boolean => learningAllowed() && settings.get_uint("recommendation-count") > 0;

  return {
    favorites,
    getDisplayed: () => new Set([
      ...Object.keys(favorites.getFavoriteMap()),
      ...appSystem.get_running().map((app) => app.get_id()),
    ]),
    getRequestedCount: () => privacy.get_boolean("remember-app-usage")
      ? settings.get_uint("recommendation-count") : 0,
    select: (count, displayed) => {
      if (count <= 0 || !privacy.get_boolean("remember-app-usage")) return [];
      const usage = Shell.AppUsage.get_default().get_most_used();
      const eligible = new Map<string, Shell.App>();
      for (const app of usage) {
        if (permitted(app)) eligible.set(app.get_id(), app);
      }
      const now = Date.now();
      const history = learningAllowed() ? model.snapshot(now, localTime(now)) : new Map<string, UsageHistory>();
      for (const id of history.keys()) {
        if (eligible.has(id)) continue;
        const app = appSystem.lookup_app(id);
        if (app !== null && permitted(app)) eligible.set(id, app);
      }
      return rankRecommendations({
        eligibleIds: [...eligible.keys()],
        displayed,
        usagePrior: usage.map((app) => app.get_id()),
        enabled: true,
        history,
        now,
        count,
      }).flatMap((id) => {
        const app = eligible.get(id);
        return app === undefined ? [] : [app];
      });
    },
    subscribe: (refresh) => {
      const disconnects: (() => void)[] = [];
      const disconnect = (): void => {
        for (const remove of disconnects.splice(0)) remove();
      };
      try {
        const collector = observeFocus(model, canLearn, permitted);
        disconnects.push(collector.dispose);
        const changed = (): void => {
          if (!learningAllowed()) collector.reset();
          collector.reconcile();
          refresh();
        };
        const count = settings.connect("changed::recommendation-count", changed);
        disconnects.push(() => settings.disconnect(count));
        const usage = privacy.connect("changed::remember-app-usage", changed);
        disconnects.push(() => privacy.disconnect(usage));
        const learning = settings.connect("changed::learn-usage", changed);
        disconnects.push(() => settings.disconnect(learning));
        const reset = settings.connect("changed::history-reset-generation", () => {
          collector.reset();
          refresh();
        });
        disconnects.push(() => settings.disconnect(reset));
        const filter = parentalSignals.connect("app-filter-changed", () => {
          collector.reset();
          refresh();
        });
        disconnects.push(() => parentalSignals.disconnect(filter));
        return disconnect;
      } catch (error) {
        disconnect();
        throw error;
      }
    },
  };
}
