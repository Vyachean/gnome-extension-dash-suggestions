// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { GioHistoryFile } from "./gio-history-file.js";
import { HistoryStorage } from "./history-storage.js";

const directory = GLib.build_filenamev([GLib.get_user_state_dir(), "dash-suggestions"]);
const file = Gio.File.new_for_path(directory).get_child("history.json");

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
