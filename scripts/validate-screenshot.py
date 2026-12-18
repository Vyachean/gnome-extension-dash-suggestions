#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Validate that a GNOME screenshot is a decodable, nonblank PNG."""
import struct
import sys
import zlib
from pathlib import Path

def decode(path):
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
    raw = zlib.decompress(b"".join(chunks))
    channels = {0: 1, 2: 3, 4: 2, 6: 4}[color_type]
    stride = width * channels
    if len(raw) != height * (stride + 1):
        raise SystemExit(f"{path}: decoded pixel size does not match dimensions")
    rows = []
    pos = 0
    for _ in range(height):
        filter_type = raw[pos]
        source = raw[pos + 1:pos + 1 + stride]
        pos += stride + 1
        prior = rows[-1] if rows else bytearray(stride)
        row = bytearray(stride)
        for x, value in enumerate(source):
            left = row[x - channels] if x >= channels else 0
            above = prior[x]
            upper_left = prior[x - channels] if x >= channels else 0
            if filter_type == 1:
                value += left
            elif filter_type == 2:
                value += above
            elif filter_type == 3:
                value += (left + above) // 2
            elif filter_type == 4:
                p = left + above - upper_left
                pa, pb, pc = abs(p - left), abs(p - above), abs(p - upper_left)
                value += left if pa <= pb and pa <= pc else above if pb <= pc else upper_left
            elif filter_type != 0:
                raise SystemExit(f"{path}: invalid PNG row filter")
            row[x] = value & 255
        rows.append(row)
    return width, height, color_type, channels, rows

def compare(first, second, appearance=False):
    a, b = decode(first), decode(second)
    if a[:2] != b[:2]:
        raise SystemExit(f"{first}, {second}: dimensions differ")
    width, height = a[:2]
    changed = 0
    total_delta = 0
    for row_a, row_b in zip(a[4], b[4]):
        for x in range(width):
            pixel_a = row_a[x*a[3]:x*a[3]+min(3, a[3])]
            pixel_b = row_b[x*b[3]:x*b[3]+min(3, b[3])]
            delta = max(abs(pixel_a[c] - pixel_b[c]) for c in range(min(len(pixel_a), len(pixel_b))))
            total_delta += delta
            changed += delta > (12 if appearance else 24)
    ratio = changed / (width * height)
    mean = total_delta / (width * height)
    if appearance and (ratio < 0.03 or mean < 5):
        raise SystemExit(f"{first}, {second}: appearance change too small ({ratio:.1%} pixels, mean delta {mean:.1f})")
    if not appearance and (ratio > 0.08 or mean > 12):
        raise SystemExit(f"{first}, {second}: independent captures differ too much ({ratio:.1%} pixels, mean delta {mean:.1f})")
    print(f"{first}, {second}: visual comparison passed ({ratio:.1%} pixels changed, mean delta {mean:.1f})")

if len(sys.argv) == 4 and sys.argv[1] == "--compare":
    compare(Path(sys.argv[2]), Path(sys.argv[3]))
    raise SystemExit(0)
if len(sys.argv) == 4 and sys.argv[1] == "--appearance":
    compare(Path(sys.argv[2]), Path(sys.argv[3]), appearance=True)
    raise SystemExit(0)
if len(sys.argv) != 2:
    raise SystemExit("usage: validate-screenshot.py IMAGE | --compare IMAGE IMAGE | --appearance IMAGE IMAGE")

path = Path(sys.argv[1])
width, height, color_type, channels, rows = decode(path)
if len(set(byte for row in rows for byte in row)) < 16:
    raise SystemExit(f"{path}: blank or nearly blank image")
print(f"{path}: valid rendered PNG ({width}x{height})")
