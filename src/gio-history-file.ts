// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { MAX_HISTORY_BYTES } from "./history-format.js";
import type { HistoryFile } from "./history-storage.js";

const PRIORITY = GLib.PRIORITY_DEFAULT;
const CHUNK_SIZE = 65536;

function missing(error: unknown): boolean {
  return error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND);
}

function openFile(file: Gio.File): Promise<Gio.FileInputStream> {
  return new Promise((resolve, reject) => {
    file.read_async(PRIORITY, null, (_source, result) => {
      try { resolve(file.read_finish(result)); } catch (error) { reject(error); }
    });
  });
}

function readChunk(stream: Gio.InputStream, count: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    stream.read_bytes_async(count, PRIORITY, null, (_source, result) => {
      try {
        resolve(stream.read_bytes_finish(result).get_data() ?? new Uint8Array());
      } catch (error) { reject(error); }
    });
  });
}

function closeStream(stream: Gio.InputStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.close_async(PRIORITY, null, (_source, result) => {
      try { stream.close_finish(result); resolve(); } catch (error) { reject(error); }
    });
  });
}

export class GioHistoryFile implements HistoryFile {
  constructor(private readonly file: Gio.File, private readonly prepare?: (create: boolean) => boolean) {}

  async read(): Promise<Uint8Array | null> {
    let stream: Gio.FileInputStream;
    try {
      if (this.prepare?.(false) === false) return null;
      const info = this.file.query_info("standard::type,unix::mode", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
      if (info.get_file_type() !== Gio.FileType.REGULAR ||
          (info.get_attribute_uint32("unix::mode") & 0o077) !== 0) {
        throw new Error("History file is not a private regular file");
      }
      stream = await openFile(this.file);
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
    try {
      const buffer = new Uint8Array(MAX_HISTORY_BYTES + 1);
      let used = 0;
      while (used < buffer.length) {
        // Reads share a stream cursor and must be sequential; memory stays bounded.
        // oxlint-disable-next-line eslint/no-await-in-loop
        const chunk = await readChunk(stream, Math.min(CHUNK_SIZE, buffer.length - used));
        if (chunk.length === 0) return buffer.slice(0, used);
        buffer.set(chunk, used);
        used += chunk.length;
      }
      return null;
    } finally {
      await closeStream(stream);
    }
  }

  replace(bytes: Uint8Array): Promise<void> {
    if (bytes.byteLength > MAX_HISTORY_BYTES) return Promise.reject(new Error("History is too large"));
    try { this.prepare?.(true); } catch (error) { return Promise.reject(error); }
    return new Promise((resolve, reject) => {
      this.file.replace_contents_bytes_async(
        new GLib.Bytes(bytes), null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
        null, (_source, result) => {
          try {
            const [ok] = this.file.replace_contents_finish(result);
            if (!ok) throw new Error("History replacement failed");
            resolve();
          } catch (error) { reject(error); }
        });
    });
  }

  remove(): Promise<void> {
    try { if (this.prepare?.(false) === false) return Promise.resolve(); } catch (error) { return Promise.reject(error); }
    return new Promise((resolve, reject) => {
      this.file.delete_async(PRIORITY, null, (_source, result) => {
        try {
          if (!this.file.delete_finish(result)) throw new Error("History deletion failed");
          resolve();
        } catch (error) {
          if (missing(error)) resolve();
          else reject(error);
        }
      });
    });
  }
}
