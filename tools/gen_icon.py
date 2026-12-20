#!/usr/bin/env python3
"""Generate the Tasks app icon: a blue (#0a84ff) square with a large white
checkmark that has a subtle vertical gradient (brighter at the top, slightly
darker toward the bottom).

Pure standard library (zlib + struct) — no Pillow required. Renders at 1024px
with 4x supersampling for smooth edges, then writes a 512px master PNG. The
192/180 sizes are produced by downscaling with macOS `sips`.

Usage:  python3 tools/gen_icon.py
"""
import math
import os
import struct
import zlib

SIZE = 1024          # supersampled canvas
OUT = 512            # master output size
SS = SIZE // OUT     # supersample factor (4)

# Background blue — matches the app's --accent (#0a84ff).
BG = (10, 132, 255)

# Checkmark geometry, in 512-space (scaled up by SS for the 1024 canvas).
# A thick rounded-cap stroke: short left arm, long right arm.
P1 = (150, 285)      # left tip
P2 = (225, 360)      # bottom vertex
P3 = (372, 175)      # right tip
WIDTH = 66           # stroke width (512-space)

# Vertical gradient for the checkmark: white at the top, slightly grey at the
# bottom. The checkmark spans roughly y=142..393 in 512-space.
GRAD_TOP = 1.0       # white
GRAD_BOT = 0.86      # slightly darker toward the bottom
GRAD_Y0 = 142.0      # top of the checkmark (512-space)
GRAD_Y1 = 393.0      # bottom of the checkmark (512-space)


def dist_to_segment(px, py, ax, ay, bx, by):
    """Distance from point (px,py) to segment (ax,ay)-(bx,by)."""
    dx, dy = bx - ax, by - ay
    seg_len2 = dx * dx + dy * dy
    if seg_len2 == 0:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / seg_len2
    t = max(0.0, min(1.0, t))
    cx, cy = ax + t * dx, ay + t * dy
    return math.hypot(px - cx, py - cy)


def main():
    s = SS
    half = WIDTH * s / 2.0
    p1 = (P1[0] * s, P1[1] * s)
    p2 = (P2[0] * s, P2[1] * s)
    p3 = (P3[0] * s, P3[1] * s)

    # Build the 1024 supersampled buffer.
    buf = bytearray()
    for y in range(SIZE):
        # Gradient factor for this row (512-space y).
        fy = (y / s - GRAD_Y0) / (GRAD_Y1 - GRAD_Y0)
        fy = max(0.0, min(1.0, fy))
        g = GRAD_TOP + (GRAD_BOT - GRAD_TOP) * fy
        for x in range(SIZE):
            d = min(
                dist_to_segment(x, y, *p1, *p2),
                dist_to_segment(x, y, *p2, *p3),
            )
            # Rounded caps: distance to the two endpoints.
            d = min(d, math.hypot(x - p1[0], y - p1[1]),
                    math.hypot(x - p3[0], y - p3[1]))
            if d < half:
                # Coverage for anti-aliasing at the edge.
                cov = min(1.0, (half - d) / 1.0)
                r = BG[0] + (255 - BG[0]) * g * cov
                gg = BG[1] + (255 - BG[1]) * g * cov
                b = BG[2] + (255 - BG[2]) * g * cov
                buf += bytes((int(r), int(gg), int(b)))
            else:
                buf += bytes(BG)

    # Downsample 1024 -> 512 by averaging 4x4 blocks.
    out = bytearray()
    for y in range(OUT):
        for x in range(OUT):
            r = g = b = 0
            for sy in range(SS):
                for sx in range(SS):
                    o = ((y * SS + sy) * SIZE + (x * SS + sx)) * 3
                    r += buf[o]
                    g += buf[o + 1]
                    b += buf[o + 2]
            n = SS * SS
            out += bytes((r // n, g // n, b // n))

    write_png('pc_public/icons/icon-512.png', OUT, OUT, bytes(out))
    print('wrote pc_public/icons/icon-512.png')


def write_png(path, width, height, rgb):
    """Write an 8-bit RGB PNG from a raw byte buffer (row-major, no alpha)."""
    def chunk(typ, data):
        c = struct.pack('>I', len(data)) + typ + data
        return c + struct.pack('>I', zlib.crc32(typ + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 3
    for y in range(height):
        raw.append(0)  # filter type 0 (None) for each row
        raw += rgb[y * stride:(y + 1) * stride]

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(raw), 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


if __name__ == '__main__':
    main()
