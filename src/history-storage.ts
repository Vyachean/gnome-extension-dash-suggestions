// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
// Serializes file operations across reset, restore and save. The caller owns
// the opt-in policy and coalescing timer; this class never schedules a timer.
export interface HistoryFile {
  read(): Promise<Uint8Array | null>;
  replace(bytes: Uint8Array): Promise<void>;
  remove(): Promise<void>;
}

export class HistoryStorage {
  private tail: Promise<void> = Promise.resolve();
  private revision = 0;

  constructor(private readonly file: HistoryFile) {}

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    // A failed operation must not prevent subsequent deletion or writes.
    this.tail = result.then(() => {}, () => {});
    return result;
  }

  restore(): Promise<Uint8Array | null> {
    const revision = this.revision;
    return this.enqueue(async () => {
      if (revision !== this.revision) return null;
      const bytes = await this.file.read();
      return revision === this.revision ? bytes : null;
    });
  }

  save(bytes: Uint8Array): Promise<void> {
    const revision = this.revision;
    const snapshot = bytes.slice();
    return this.enqueue(async () => {
      if (revision === this.revision) await this.file.replace(snapshot);
    });
  }

  // Invalidate old reads immediately, skip queued stale writes and delete
  // after any in-flight replacement. Later saves are ordered after deletion.
  reset(): Promise<void> {
    this.revision += 1;
    return this.enqueue(() => this.file.remove());
  }
}
