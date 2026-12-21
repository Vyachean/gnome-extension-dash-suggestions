// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { GioHistoryFile } from "./gio-history-file.js";
import { HistoryStorage } from "./history-storage.js";

declare const TextEncoder: { new(): { encode(input: string): Uint8Array } };
declare const TextDecoder: { new(): { decode(input: Uint8Array): string } };

const directory = GLib.build_filenamev([GLib.get_user_state_dir(), "dash-suggestions"]);
export const stateHistory = new HistoryStorage(new GioHistoryFile(() => Gio.File.new_for_path(directory).get_child("history.json"), directory));

export function notificationTitleDigest(secret: string, title: string): string {
  return GLib.compute_hmac_for_string(GLib.ChecksumType.SHA256, secret, title, -1);
}

function missing(error: unknown): boolean {
  return error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND);
}

function metadata(target: Gio.File): Promise<Gio.FileInfo> {
  return new Promise((resolve, reject) => target.query_info_async("standard::type,unix::mode", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, null, (_f, result) => {
    try { resolve(target.query_info_finish(result)); } catch (error) { reject(error); }
  }));
}
async function readKey(target: Gio.File): Promise<Uint8Array | null> {
  const stream = await new Promise<Gio.FileInputStream>((resolve, reject) => target.read_async(GLib.PRIORITY_DEFAULT, null, (_f, result) => {
    try { resolve(target.read_finish(result)); } catch (error) { reject(error); }
  }));
  try {
    const bytes = await new Promise<Uint8Array>((resolve, reject) => stream.read_bytes_async(145, GLib.PRIORITY_DEFAULT, null, (_s, result) => {
      try { resolve(stream.read_bytes_finish(result).get_data() ?? new Uint8Array()); } catch (error) { reject(error); }
    }));
    return bytes;
  } finally {
    await new Promise<void>((resolve, reject) => stream.close_async(GLib.PRIORITY_DEFAULT, null, (_s, result) => {
      try { stream.close_finish(result); resolve(); } catch (error) { reject(error); }
    }));
  }
}
function replaceKey(target: Gio.File, bytes: Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => target.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null, (_f, result) => {
    try { const [ok] = target.replace_contents_finish(result); if (!ok) throw new Error("Cannot create notification title key"); resolve(); } catch (error) { reject(error); }
  }));
}
function deleteKey(target: Gio.File): Promise<void> {
  return new Promise((resolve, reject) => target.delete_async(GLib.PRIORITY_DEFAULT, null, (_f, result) => {
    try { target.delete_finish(result); resolve(); } catch (error) { if (missing(error)) resolve(); else reject(error); }
  }));
}

export interface NotificationTitleKeyFiles {
  read(target: Gio.File): Promise<Uint8Array | null>;
  replace(target: Gio.File, bytes: Uint8Array): Promise<void>;
  delete(target: Gio.File): Promise<void>;
}
const keyFiles: NotificationTitleKeyFiles = { read: readKey, replace: replaceKey, delete: deleteKey };

// One instance belongs to one authorized title observer lifetime. Operations
// are serialized so reset/delete always precedes a later create.
export class NotificationTitleKeyStore {
  private static tail: Promise<void> = Promise.resolve();
  private static deletionFailed = false;
  private secret: string | null = null;
  private revision = 0;
  private readonly target = Gio.File.new_for_path(directory).get_child("notification-title.key");
  private readonly files: NotificationTitleKeyFiles;

  constructor(files: NotificationTitleKeyFiles = keyFiles) { this.files = files; }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = NotificationTitleKeyStore.tail.then(operation);
    NotificationTitleKeyStore.tail = result.then(() => {}, () => {});
    return result;
  }

  async digest(getTitle: () => string | null, allowed: () => boolean, clear: () => void): Promise<string | null> {
    const revision = this.revision;
    return this.enqueue(async () => {
      if (revision !== this.revision || !allowed() || NotificationTitleKeyStore.deletionFailed) return null;
      if (this.secret === null) {
        if (GLib.mkdir_with_parents(directory, 0o700) !== 0) throw new Error("Cannot create history directory");
        const folder = Gio.File.new_for_path(directory);
        const folderInfo = await metadata(folder);
        if (folderInfo.get_file_type() !== Gio.FileType.DIRECTORY || (folderInfo.get_attribute_uint32("unix::mode") & 0o077) !== 0) throw new Error("History directory is not private");
        let value: string | null = null;
        try {
          const info = await metadata(this.target);
          if (info.get_file_type() !== Gio.FileType.REGULAR || (info.get_attribute_uint32("unix::mode") & 0o077) !== 0) throw new Error("Notification title key is not private");
          const bytes = await this.files.read(this.target);
          if (bytes === null || bytes.length > 145) throw new Error("Invalid notification title key size");
          const decoded = new TextDecoder().decode(bytes);
          if (/^[0-9a-f-]{144}$/.test(decoded)) value = decoded;
          else throw new Error("Invalid notification title key");
        } catch (error) {
          if (!missing(error)) {
            try { await this.files.delete(this.target); } catch (deleteError) { NotificationTitleKeyStore.deletionFailed = true; throw deleteError; }
            clear();
          }
        }
        if (!allowed() || revision !== this.revision) return null;
        if (value === null) {
          value = `${GLib.uuid_string_random()}${GLib.uuid_string_random()}${GLib.uuid_string_random()}${GLib.uuid_string_random()}`;
          await this.files.replace(this.target, new TextEncoder().encode(value));
        }
        if (!allowed() || revision !== this.revision) return null;
        this.secret = value;
      }
      if (!allowed() || revision !== this.revision) return null;
      const title = getTitle();
      if (!allowed() || revision !== this.revision || title === null) return null;
      return notificationTitleDigest(this.secret, title);
    });
  }

  reset(): Promise<void> {
    this.revision += 1;
    this.secret = null;
    return this.enqueue(async () => {
      try { await this.files.delete(this.target); NotificationTitleKeyStore.deletionFailed = false; }
      catch (error) { NotificationTitleKeyStore.deletionFailed = true; throw error; }
    });
  }

  // End this observer lifetime without removing an established on-disk key.
  revoke(): void {
    this.revision += 1;
    this.secret = null;
  }
}

// Purge does not depend on an active observer (for example after cold start).
export function purgeNotificationTitleKey(): Promise<void> {
  return new NotificationTitleKeyStore().reset();
}
