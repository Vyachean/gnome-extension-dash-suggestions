// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// GNOME 51's test-only scripting module is not included in @girs.
declare module 'resource:///org/gnome/shell/ui/scripting.js' {
    export function sleep(milliseconds: number): Promise<void>;
    export function waitLeisure(): Promise<void>;
    export function createTestWindow(options: {width: number; height: number}): Promise<void>;
    export function waitTestWindows(): Promise<void>;
    export function destroyTestWindows(): Promise<void>;
}
