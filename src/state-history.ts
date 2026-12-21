// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { GioHistoryFile } from "./gio-history-file.js";
import { HistoryStorage } from "./history-storage.js";

declare const TextEncoder: { new(): { encode(input: string): Uint8Array } };
declare const TextDecoder: { new(): { decode(input: Uint8Array): string } };

const directory = GLib.build_filenamev([GLib.get_user_state_dir(), "dash-suggestions"]);
const file = Gio.File.new_for_path(directory).get_child("history.json");
const secretFile = Gio.File.new_for_path(directory).get_child("notification-title.key");

// One queue for the path, including across extension enable/disable cycles.
// Creation of a private directory is a one-time local metadata operation.
function prepare(create: boolean): boolean {
  const folder = Gio.File.new_for_path(directory);
  if (create && GLib.mkdir_with_parents(directory, 0o700) !== 0) throw new Error("Cannot create history directory");
  let info: Gio.FileInfo;
  try {
    info = folder.query_info(
      "standard::type,unix::mode", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null,
    );
  } catch (error) {
    if (!create && error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)) return false;
    throw error;
  }
  if (info.get_file_type() !== Gio.FileType.DIRECTORY ||
      (info.get_attribute_uint32("unix::mode") & 0o077) !== 0) {
    throw new Error("History directory is not private");
  }
  return true;
}

export const stateHistory = new HistoryStorage(new GioHistoryFile(file, prepare));

export function notificationTitleDigest(secret: string, title: string): string {
  return GLib.compute_hmac_for_string(GLib.ChecksumType.SHA256, secret, title, -1);
}

export function notificationTitleKey(title: string, clearAssociations: () => void = () => {}): string {
  prepare(true);
  let secret: string;
  let replaceInvalid = false;
  try {
    const info = secretFile.query_info("standard::type,unix::mode", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if (info.get_file_type() !== Gio.FileType.REGULAR || (info.get_attribute_uint32("unix::mode") & 0o077) !== 0)
      throw new Error("Notification title key is not private");
    const [ok, bytes] = secretFile.load_contents(null);
    if (!ok) throw new Error("Cannot read notification title key");
    secret = new TextDecoder().decode(bytes);
    if (!/^[0-9a-f-]{144}$/.test(secret)) throw new Error("Invalid notification title key");
  } catch (error) {
    if (error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)) {
      replaceInvalid = false;
    } else {
      replaceInvalid = true;
    }
    if (replaceInvalid) {
      try { secretFile.delete(null); } catch (deleteError) {
        if (!(deleteError instanceof GLib.Error) || !deleteError.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)) throw deleteError;
      }
      clearAssociations();
    }
    secret = `${GLib.uuid_string_random()}${GLib.uuid_string_random()}${GLib.uuid_string_random()}${GLib.uuid_string_random()}`;
    const [ok] = secretFile.replace_contents(new TextEncoder().encode(secret), null, false,
      Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    if (!ok) throw new Error("Cannot create notification title key", { cause: error });
  }
  return notificationTitleDigest(secret, title);
}

export function clearNotificationTitleKey(): void {
  try { secretFile.delete(null); } catch (error) {
    if (!(error instanceof GLib.Error) || !error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)) throw error;
  }
}
