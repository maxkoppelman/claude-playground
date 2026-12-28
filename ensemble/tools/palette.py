#!/usr/bin/env python3
"""Search for Ensemble's 18 district colours (standard library only).

Maximises the smallest colour difference (CIE76 ΔE) between any two colours as seen with normal vision
and simulated protanopia, deuteranopia and tritanopia (Machado, Oliveira & Fernandes 2009, severity 1),
within a muted, light band where ink labels stay readable. Then orders them so consecutive district
numbers differ most. Prints the palette for PAL in index.html.

    python3 tools/palette.py
"""
import itertools, math, random

M = {'normal': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
     'protan': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
     'deutan': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
     'tritan': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]]}


def lin(c):
    c /= 255
    return c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4


def lab(r):
    X = 0.4124 * r[0] + 0.3576 * r[1] + 0.1805 * r[2]
    Y = 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2]
    Z = 0.0193 * r[0] + 0.1192 * r[1] + 0.9505 * r[2]
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    fx, fy, fz = f(X / 0.9505), f(Y), f(Z / 1.089)
    return (116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))


def views(rgb):
    r = [lin(c) for c in rgb]
    return [lab([max(0, min(1, sum(m[j][k] * r[k] for k in range(3)))) for j in range(3)]) for m in M.values()]


def dE(a, b):
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** .5


def worst(a, b):  # the smallest difference across the four kinds of vision
    return min(dE(x, y) for x, y in zip(a[1], b[1]))


UNASSIGNED = lab([lin(0xFA), lin(0xFB), lin(0xFA)])
COLLAR = lab([lin(0xDC), lin(0xE4), lin(0xE6)])

cands = []
for r in range(40, 256, 8):
    for g in range(40, 256, 8):
        for b in range(40, 256, 8):
            v = views((r, g, b))
            L, A, B = v[0]
            if 60 <= L <= 88 and math.hypot(A, B) <= 42 and dE(v[0], UNASSIGNED) > 18 and dE(v[0], COLLAR) > 12:
                cands.append(((r, g, b), v))

best = None
random.seed(7)
for trial in range(10):
    pal = [random.choice(cands)]
    while len(pal) < 18:
        pal.append(max(cands, key=lambda c: min(worst(c, p) for p in pal)))
    for _ in range(3):
        for i in range(18):
            others = pal[:i] + pal[i + 1:]
            pal[i] = max(cands, key=lambda c: min(worst(c, p) for p in others))
    score = min(worst(a, b) for a, b in itertools.combinations(pal, 2))
    if not best or score > best[0]:
        best = (score, pal)

score, pal = best
order = [min(pal, key=lambda c: abs(math.degrees(math.atan2(c[1][0][2], c[1][0][1])) + 100))]
rest = [c for c in pal if c is not order[0]]
while rest:
    nxt = max(rest, key=lambda c: min(worst(c, o) for o in order[-3:]))
    order.append(nxt); rest.remove(nxt)
print(f'smallest ΔE, any pair, any vision: {score:.1f}; consecutive numbers: {min(worst(order[i], order[i + 1]) for i in range(17)):.1f}')
print(', '.join("'#%02X%02X%02X'" % c[0] for c in order))
