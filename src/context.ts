import Gio from "gi://Gio";
import Shell from "gi://Shell";
import * as AppFavorites from "resource:///org/gnome/shell/ui/appFavorites.js";
import * as ParentalControls from "resource:///org/gnome/shell/misc/parentalControlsManager.js";
import type { DashSource } from "./native-dash.js";
import type { FavoriteReaders } from "./projection.js";
import { rankRecommendations } from "./recommendations.js";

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
        const info = app.get_app_info();
        if (info !== null && parental.shouldShowApp(info)) eligible.set(app.get_id(), app);
      }
      return rankRecommendations({
        eligibleIds: [...eligible.keys()],
        displayed,
        usagePrior: usage.map((app) => app.get_id()),
        enabled: true,
        now: Date.now(),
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
        const count = settings.connect("changed::recommendation-count", refresh);
        disconnects.push(() => settings.disconnect(count));
        const usage = privacy.connect("changed::remember-app-usage", refresh);
        disconnects.push(() => privacy.disconnect(usage));
        const filter = parentalSignals.connect("app-filter-changed", refresh);
        disconnects.push(() => parentalSignals.disconnect(filter));
        return disconnect;
      } catch (error) {
        disconnect();
        throw error;
      }
    },
  };
}
