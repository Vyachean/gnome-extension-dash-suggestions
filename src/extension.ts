// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Shell from "gi://Shell";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { createShellSource } from "./context.js";
import { NativeDashController } from "./native-dash.js";

export default class DashSuggestionsExtension extends Extension {
  private controller: NativeDashController<Shell.App> | null = null;

  override enable(): void {
    if (this.controller !== null) return;
    const controller = new NativeDashController(createShellSource(this.getSettings(), this.dir.get_child("marker.svg").get_uri()));
    this.controller = controller;
    try {
      controller.enable();
    } catch (error) {
      this.disable();
      throw error;
    }
  }

  override disable(): void {
    const controller = this.controller;
    this.controller = null;
    controller?.disable();
  }
}
