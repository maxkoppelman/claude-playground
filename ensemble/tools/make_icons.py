#!/usr/bin/env python3
"""Draw Ensemble's app icons (standard library only): a seat histogram on survey paper,
one bar marked in exhibit-sticker yellow. Run from ensemble/: python3 tools/make_icons.py"""
import os, struct, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'icons')
PAPER, INK, BAR, YELLOW = (0xF5, 0xF7, 0xF6), (0x1E, 0x27, 0x33), (0x87, 0x96, 0xA3), (0xF4, 0xC5, 0x42)
HEIGHTS = [0.14, 0.38, 0.72, 1.0, 0.8, 0.44, 0.16]   # a bell of random-map seat counts
MARK = 1                                             # your map sits out in the tail


def png(path, w, h, px):
    raw = b''.join(b'\0' + bytes(c for p in px[y * w:(y + 1) * w] for c in p) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def icon(size, inset):
    ss = 4  # supersample for smooth edges
    S = size * ss
    acc = [[0, 0, 0] for _ in range(size * size)]
    x0, x1 = S * inset, S * (1 - inset)
    base, top = S * (1 - inset - 0.04), S * (inset + 0.12)
    n = len(HEIGHTS)
    gap = (x1 - x0) * 0.035
    bw = ((x1 - x0) - gap * (n - 1)) / n
    rule = max(ss * 2, S * 0.022)
    for Y in range(S):
        for X in range(S):
            c = PAPER
            if base <= Y < base + rule and x0 - gap <= X < x1 + gap:
                c = INK
            else:
                i = int((X - x0) // (bw + gap)) if X >= x0 else -1
                if 0 <= i < n and X - x0 - i * (bw + gap) < bw:
                    h = HEIGHTS[i] * (base - top)
                    if base - h <= Y < base:
                        c = YELLOW if i == MARK else BAR
                        if i == MARK:
                            edge = min(X - x0 - i * (bw + gap), bw - (X - x0 - i * (bw + gap)), Y - (base - h))
                            if edge < rule * 0.8:
                                c = INK
            a = acc[(Y // ss) * size + X // ss]
            a[0] += c[0]; a[1] += c[1]; a[2] += c[2]
    k = ss * ss
    return [tuple(v // k for v in a) for a in acc]


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for name, size, inset in [('icon-180.png', 180, 0.16), ('icon-192.png', 192, 0.16), ('icon-512.png', 512, 0.16), ('icon-maskable-512.png', 512, 0.24)]:
        png(os.path.join(OUT, name), size, size, icon(size, inset))
        print('icons/' + name)
