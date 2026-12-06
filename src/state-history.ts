import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { GioHistoryFile } from "./gio-history-file.js";
import { HistoryStorage } from "./history-storage.js";

const directory = GLib.build_filenamev([GLib.get_user_state_dir(), "dash-suggestions"]);
const file = Gio.File.new_for_path(directory).get_child("history.json");

// One queue for the path, including across extension enable/disable cycles.
// Creation of a private directory is a one-time local metadata operation.
function prepare(): void {
  if (GLib.mkdir_with_parents(directory, 0o700) !== 0) throw new Error("Cannot create history directory");
  const info = Gio.File.new_for_path(directory).query_info(
    "standard::type,unix::mode", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null,
  );
  if (info.get_file_type() !== Gio.FileType.DIRECTORY ||
      (info.get_attribute_uint32("unix::mode") & 0o077) !== 0) {
    throw new Error("History directory is not private");
  }
}

export const stateHistory = new HistoryStorage(new GioHistoryFile(file, prepare));
