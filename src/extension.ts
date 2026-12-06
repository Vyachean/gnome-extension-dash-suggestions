import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

export default class DashSuggestionsExtension extends Extension {
  override enable(): void {
    // Intentionally no Shell mutations until dock feasibility is validated.
  }

  override disable(): void {
    // No resources are allocated by the scaffold.
  }
}
