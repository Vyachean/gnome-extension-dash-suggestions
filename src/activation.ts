// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Monotonic dwell qualification, independent of timers or Shell.
export const MIN_DWELL_MS = 7000;

export class ActivationGate {
  private candidate: string | null = null;
  private since = 0;
  private lastAccepted: string | null = null;

  observe(id: string | null, now: number): boolean {
    if (id === null || id.length === 0 || !Number.isFinite(now) || now < 0) {
      this.pause();
      return false;
    }
    if (id === this.lastAccepted) {
      this.pause();
      return false;
    }
    if (id !== this.candidate) {
      this.candidate = id;
      this.since = now;
    }
    return true;
  }

  confirm(id: string | null, now: number): string | null {
    if (id === null || id !== this.candidate || !Number.isFinite(now) ||
        now - this.since < MIN_DWELL_MS) return null;
    this.lastAccepted = id;
    this.pause();
    return id;
  }

  pause(): void {
    this.candidate = null;
    this.since = 0;
  }

  reset(): void {
    this.pause();
    this.lastAccepted = null;
  }
}
