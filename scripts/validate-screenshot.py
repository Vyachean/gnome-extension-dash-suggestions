#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Validate that a GNOME screenshot is a decodable, nonblank PNG."""
import struct
import sys
import zlib
from pathlib import Path

path = Path(sys.argv[1])
data = path.read_bytes()
if not data.startswith(b"\x89PNG\r\n\x1a\n"):
    raise SystemExit(f"{path}: invalid PNG signature")
offset = 8
chunks = []
width = height = bit_depth = color_type = None
while offset < len(data):
    length = struct.unpack_from(">I", data, offset)[0]
    kind = data[offset + 4:offset + 8]
    end = offset + 12 + length
    if end > len(data):
        raise SystemExit(f"{path}: truncated PNG chunk")
    payload = data[offset + 8:offset + 8 + length]
    expected_crc = struct.unpack_from(">I", data, offset + 8 + length)[0]
    if zlib.crc32(kind + payload) & 0xFFFFFFFF != expected_crc:
        raise SystemExit(f"{path}: invalid PNG CRC")
    if kind == b"IHDR":
        width, height, bit_depth, color_type, compression, filtering, interlace = struct.unpack(">IIBBBBB", payload)
        if compression != 0 or filtering != 0 or interlace != 0:
            raise SystemExit(f"{path}: unsupported PNG encoding")
    elif kind == b"IDAT":
        chunks.append(payload)
    elif kind == b"IEND":
        break
    offset = end
if width is None or height is None or width < 20 or height < 20 or bit_depth != 8 or color_type not in (0, 2, 4, 6):
    raise SystemExit(f"{path}: invalid or too-small dimensions/format")
pixels = zlib.decompress(b"".join(chunks))
channels = {0: 1, 2: 3, 4: 2, 6: 4}[color_type]
row_bytes = width * channels
if len(pixels) != height * (row_bytes + 1):
    raise SystemExit(f"{path}: decoded pixel size does not match dimensions")
if len(set(pixels)) < 16:
    raise SystemExit(f"{path}: blank or nearly blank image")
print(f"{path}: valid rendered PNG ({width}x{height})")
