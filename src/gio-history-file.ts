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

function metadata(file: Gio.File): Promise<Gio.FileInfo> {
  return new Promise((resolve, reject) => file.query_info_async("standard::type,unix::mode", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, PRIORITY, null, (_source, result) => {
    try { resolve(file.query_info_finish(result)); } catch (error) { reject(error); }
  }));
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
  private bootstrapped = false;
  constructor(private readonly fileSource: Gio.File | (() => Gio.File), private readonly directory?: string) {}

  private get file(): Gio.File { return typeof this.fileSource === "function" ? this.fileSource() : this.fileSource; }

  private async prepare(create: boolean): Promise<void> {
    if (this.directory === undefined) return;
    if (create && !this.bootstrapped) {
      if (GLib.mkdir_with_parents(this.directory, 0o700) !== 0) throw new Error("Cannot create history directory");
      this.bootstrapped = true;
    }
    const folder = Gio.File.new_for_path(this.directory);
    try {
      const info = await metadata(folder);
      if (info.get_file_type() !== Gio.FileType.DIRECTORY || (info.get_attribute_uint32("unix::mode") & 0o077) !== 0)
        throw new Error("History directory is not private");
    } catch (error) { if (!create && missing(error)) return; throw error; }
  }

  async read(): Promise<Uint8Array | null> {
    let stream: Gio.FileInputStream;
    try {
      await this.prepare(false);
      const info = await metadata(this.file);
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
    return this.replaceAsync(bytes);
  }

  private async replaceAsync(bytes: Uint8Array): Promise<void> {
      await this.prepare(true);
      const file = this.file;
      await new Promise<void>((resolve, reject) => {
      file.replace_contents_bytes_async(
        new GLib.Bytes(bytes), null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
        null, (_source, result) => {
          try {
            const [ok] = file.replace_contents_finish(result);
            if (!ok) throw new Error("History replacement failed");
            resolve();
          } catch (error) { reject(error); }
        });
      });
  }

  remove(): Promise<void> {
    return this.removeAsync();
  }

  private async removeAsync(): Promise<void> {
    await this.prepare(false);
    const file = this.file;
    const info = await metadata(file).catch(error => { if (missing(error)) return null; throw error; });
    if (info !== null && (info.get_file_type() !== Gio.FileType.REGULAR || (info.get_attribute_uint32("unix::mode") & 0o077) !== 0)) throw new Error("History file is not a private regular file");
    await new Promise<void>((resolve, reject) => {
      file.delete_async(PRIORITY, null, (_source, result) => {
        try {
          if (!file.delete_finish(result)) throw new Error("History deletion failed");
          resolve();
        } catch (error) {
          if (missing(error)) resolve();
          else reject(error);
        }
      });
    });
  }
}
