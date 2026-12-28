#!/usr/bin/env python3
"""Build Ensemble's compact data files for one state from an MGGG-States shapefile.

    python3 tools/build_state.py nc              # download, build data/nc/
    python3 tools/build_state.py pa --zip PA.zip # use a zip you already have

Standard library only: no GDAL, shapely or pyproj. Writes, into data/<key>/:

  meta.json     what the app needs to know (counts, elections, plans, section offsets, about text)
  geometry.bin  precinct outlines: rings simplified along shared arcs, quantized to 16 bits
  graph.bin     per-precinct population, county, votes and enacted plans, plus the rook adjacency graph
  names.json    precinct names, loaded lazily for the hover card

Adjacency is "rook": two precincts are neighbours when they share a stretch of boundary, not just a
corner. It is computed on the full-resolution outlines, before simplification. If the graph comes out
in pieces (an island, say), each piece is joined to its nearest precinct and the join is listed in
meta.json so the app can say so.
"""
import argparse, io, json, math, os, struct, sys, urllib.request, zipfile
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
GRID = 65535          # output coordinates are integers 0..GRID along the longer side
SIMPLIFY = 5.0        # Douglas–Peucker tolerance, in grid units (≈ 1/13,000 of the state's width)


# ---------- reading ----------

def read_dbf(buf):
    n, hlen, rlen = struct.unpack('<IHH', buf[4:12])
    fields, off = [], 32
    while buf[off] != 0x0D:
        d = buf[off:off + 32]
        fields.append((d[:11].split(b'\0')[0].decode('latin-1'), chr(d[11]), d[16], d[17]))
        off += 32
    rows, pos = [], hlen
    for _ in range(n):
        rec, p, row = buf[pos:pos + rlen], 1, {}
        for name, typ, size, dec in fields:
            raw = rec[p:p + size].decode('utf-8', 'replace').strip()
            p += size
            if typ in 'NF':
                try: row[name] = float(raw) if raw else 0.0
                except ValueError: row[name] = 0.0
            else:
                row[name] = raw
        rows.append(row)
        pos += rlen
    return rows


def read_shp(buf):
    """Return a list of records, each a list of rings, each a list of (x, y)."""
    shape_type = struct.unpack('<i', buf[32:36])[0]
    if shape_type not in (5, 15, 25):
        sys.exit(f'Expected a polygon shapefile, got shape type {shape_type}')
    recs, pos = [], 100
    while pos < len(buf):
        clen = struct.unpack('>i', buf[pos + 4:pos + 8])[0] * 2
        c = pos + 8
        st = struct.unpack('<i', buf[c:c + 4])[0]
        if st == 0:
            recs.append([])
        else:
            nparts, npts = struct.unpack('<ii', buf[c + 36:c + 44])
            parts = list(struct.unpack(f'<{nparts}i', buf[c + 44:c + 44 + 4 * nparts]))
            p0 = c + 44 + 4 * nparts
            xy = struct.unpack(f'<{2 * npts}d', buf[p0:p0 + 16 * npts])
            parts.append(npts)
            recs.append([[(xy[2 * i], xy[2 * i + 1]) for i in range(parts[k], parts[k + 1])] for k in range(nparts)])
        pos = c + clen
    return recs


def signed_area(r):
    a = 0.0
    for i in range(len(r) - 1):
        a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
    return a / 2


def point_in_ring(pt, r):
    x, y, inside = pt[0], pt[1], False
    j = len(r) - 1
    for i in range(len(r)):
        xi, yi, xj, yj = r[i][0], r[i][1], r[j][0], r[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


# ---------- simplification along shared arcs ----------

def dp(pts, tol):
    """Douglas–Peucker on an open polyline; keeps both ends."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    t2 = tol * tol
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        best, bi = -1.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if L == 0:
                d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / L
                t = 0 if t < 0 else 1 if t > 1 else t
                d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > best:
                best, bi = d, i
        if best > t2:
            keep[bi] = True
            stack.append((a, bi)); stack.append((bi, b))
    return [p for p, k in zip(pts, keep) if k]


def simplify_rings(rings, owner, tol):
    """rings: list of closed rings of integer points (first == last). owner[i] = precinct of ring i.
    A vertex is fixed where the set of precincts touching it changes, so the two sides of a shared
    boundary are cut into the same arcs and simplified identically: no gaps, no overlaps."""
    touch = defaultdict(set)
    for i, r in enumerate(rings):
        for p in r[:-1]:
            touch[p].add(owner[i])
    memo, out = {}, []
    for r in rings:
        pts = r[:-1]
        n = len(pts)
        S = [frozenset(touch[p]) for p in pts]
        fixed = [S[i] != S[i - 1] or S[i] != S[(i + 1) % n] for i in range(n)]
        if not any(fixed):
            # a ring nobody else cuts (an island, or a precinct wholly inside one neighbour):
            # fix its lowest point and the point farthest from it, the same on both sides
            a = min(range(n), key=lambda i: pts[i])
            b = max(range(n), key=lambda i: ((pts[i][0] - pts[a][0]) ** 2 + (pts[i][1] - pts[a][1]) ** 2, pts[i]))
            fixed[a] = fixed[b] = True
        start = fixed.index(True)
        order = [pts[(start + k) % n] for k in range(n)] + [pts[start]]
        fx = [fixed[(start + k) % n] for k in range(n)] + [True]
        res, seg = [order[0]], [order[0]]
        for k in range(1, len(order)):
            seg.append(order[k])
            if fx[k]:
                key = (seg[0], seg[-1], len(seg), seg[len(seg) // 2])
                rkey = (seg[-1], seg[0], len(seg), seg[(len(seg) - 1) // 2])
                if key in memo:
                    s = memo[key]
                elif rkey in memo:
                    s = memo[rkey][::-1]
                else:
                    canon = seg if seg[0] <= seg[-1] else seg[::-1]
                    s = dp(canon, tol)
                    if canon is not seg:
                        s = s[::-1]
                    memo[key] = s
                res.extend(s[1:])
                seg = [order[k]]
        out.append(res)  # closed: res[0] == res[-1]
    return out


# ---------- main ----------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('state')
    ap.add_argument('--zip', help='path to the MGGG zip, instead of downloading it')
    ap.add_argument('--tol', type=float, default=SIMPLIFY)
    a = ap.parse_args()
    cfg = json.load(open(os.path.join(HERE, 'states.json')))[a.state]
    if a.zip:
        zbytes = open(a.zip, 'rb').read()
    else:
        print('Downloading', cfg['zip'])
        zbytes = urllib.request.urlopen(cfg['zip']).read()
    z = zipfile.ZipFile(io.BytesIO(zbytes))
    names = {os.path.basename(n): n for n in z.namelist()}
    base = cfg['shapefile']
    shp = read_shp(z.read(names[base + '.shp']))
    rows = read_dbf(z.read(names[base + '.dbf']))
    prj = z.read(names[base + '.prj']).decode('latin-1') if base + '.prj' in names else ''
    assert len(shp) == len(rows), 'shp/dbf record counts differ'
    n = len(rows)
    F = cfg['fields']
    print(f'{n} precincts')

    # Geographic coordinates get an equirectangular projection; projected ones are used as they are.
    geographic = prj.strip().startswith('GEOGCS')
    if geographic:
        lat0 = sum(p[1] for rec in shp for r in rec for p in r[:1]) / max(1, sum(len(rec) for rec in shp))
        k = math.cos(math.radians(lat0))
        shp = [[[(x * k * 111320, y * 110540) for x, y in r] for r in rec] for rec in shp]

    # ---- adjacency, on full-resolution outlines rounded to one source unit ----
    seg_owner = {}
    adj = [set() for _ in range(n)]
    for i, rec in enumerate(shp):
        for r in rec:
            q = [(round(x), round(y)) for x, y in r]
            for j in range(len(q) - 1):
                a_, b_ = q[j], q[j + 1]
                if a_ == b_:
                    continue
                key = (a_, b_) if a_ < b_ else (b_, a_)
                o = seg_owner.get(key)
                if o is None:
                    seg_owner[key] = i
                elif o != i:
                    adj[i].add(o); adj[o].add(i)
    del seg_owner

    # centroids (area-weighted over outer rings) for bridging and labels
    cent = []
    for rec in shp:
        A = cx = cy = 0.0
        for r in rec:
            for j in range(len(r) - 1):
                c = r[j][0] * r[j + 1][1] - r[j + 1][0] * r[j][1]
                A += c; cx += (r[j][0] + r[j + 1][0]) * c; cy += (r[j][1] + r[j + 1][1]) * c
        if abs(A) < 1e-9:
            pts = [p for r in rec for p in r] or [(0, 0)]
            cent.append((sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)))
        else:
            cent.append((cx / (3 * A), cy / (3 * A)))

    def components():
        comp, cid = [-1] * n, 0
        for s in range(n):
            if comp[s] >= 0:
                continue
            stack = [s]; comp[s] = cid
            while stack:
                u = stack.pop()
                for v in adj[u]:
                    if comp[v] < 0:
                        comp[v] = cid; stack.append(v)
            cid += 1
        return comp, cid

    bridges = []
    comp, nc = components()
    while nc > 1:
        sizes = defaultdict(int)
        for c in comp: sizes[c] += 1
        main_c = max(sizes, key=sizes.get)
        small = min((c for c in sizes if c != main_c), key=lambda c: sizes[c])
        members = [i for i in range(n) if comp[i] == small]
        others = [i for i in range(n) if comp[i] != small]
        best = min(((math.dist(cent[u], cent[v]), u, v) for u in members for v in others))
        _, u, v = best
        adj[u].add(v); adj[v].add(u)
        bridges.append([u, v])
        comp, nc = components()
    print(f'{sum(len(s) for s in adj) // 2} adjacencies; {len(bridges)} bridged across water or gaps')

    # ---- quantize to the output grid ----
    xs = [p[0] for rec in shp for r in rec for p in r]
    ys = [p[1] for rec in shp for r in rec for p in r]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    scale = GRID / max(x1 - x0, y1 - y0)
    del xs, ys

    def qz(p):  # y flipped so north is up in screen space
        return (round((p[0] - x0) * scale), round((y1 - p[1]) * scale))

    rings, owner, hole = [], [], []
    for i, rec in enumerate(shp):
        outers, holes = [], []
        for r in rec:
            (holes if signed_area(r) > 0 else outers).append(r)  # shapefile: outer rings clockwise
        if not outers and holes:
            outers, holes = holes, []
        groups = [[o] for o in outers]
        for h in holes:
            g = next((g for g in groups if point_in_ring(h[0], g[0])), groups[0])
            g.append(h)
        for g in groups:
            for k, r in enumerate(g):
                q = [qz(p) for p in r]
                dd = [q[0]]
                for p in q[1:]:
                    if p != dd[-1]: dd.append(p)
                if dd[0] != dd[-1]: dd.append(dd[0])
                if len(dd) < 4:
                    continue
                rings.append(dd); owner.append(i); hole.append(1 if k else 0)

    simp = simplify_rings(rings, owner, a.tol)
    final_r, final_o, final_h = [], [], []
    for r, s, o, h in zip(rings, simp, owner, hole):
        if len(set(s[:-1])) < 3:
            if h:  # a tiny hole that collapsed: drop it
                continue
            s = r  # a tiny precinct that collapsed: keep it at full grid resolution
        final_r.append(s[:-1]); final_o.append(o); final_h.append(h)
    present = set(final_o)
    missing = [i for i in range(n) if i not in present]
    if missing:
        print('warning: no outline survived for', len(missing), 'precincts')

    npts = sum(len(r) for r in final_r)
    print(f'{len(final_r)} rings, {npts} points (from {sum(len(r) - 1 for r in rings)})')

    # ---- write geometry.bin ----
    out = os.path.join(ROOT, 'data', a.state)
    os.makedirs(out, exist_ok=True)
    sections = {}

    def writer():
        buf = bytearray()
        def add(name, fmt, values, file):
            while len(buf) % 4: buf.append(0)
            off = len(buf)
            buf.extend(struct.pack(f'<{len(values)}{fmt}', *values))
            sections[name] = {'file': file, 'type': {'I': 'u32', 'H': 'u16', 'B': 'u8', 'f': 'f32', 'i': 'i32'}[fmt],
                              'offset': off, 'length': len(values)}
        return buf, add

    g, add = writer()
    starts = [0]
    for r in final_r: starts.append(starts[-1] + len(r))
    add('ringPrecinct', 'I', final_o, 'geometry.bin')
    add('ringStart', 'I', starts, 'geometry.bin')
    add('ringHole', 'B', final_h, 'geometry.bin')
    add('points', 'H', [c for r in final_r for p in r for c in p], 'geometry.bin')
    open(os.path.join(out, 'geometry.bin'), 'wb').write(g)

    # ---- write graph.bin ----
    gr, add = writer()
    pop = [int(round(r[F['pop']])) for r in rows]
    counties = sorted(set(str(r[F['county']]) for r in rows))
    cidx = {c: i for i, c in enumerate(counties)}
    add('pop', 'I', pop, 'graph.bin')
    add('county', 'H', [cidx[str(r[F['county']])] for r in rows], 'graph.bin')
    off = [0]
    nb = []
    for s in adj:
        nb.extend(sorted(s)); off.append(len(nb))
    add('adjStart', 'I', off, 'graph.bin')
    add('adj', 'I', nb, 'graph.bin')
    cxq = [qz(c) for c in cent]
    add('centroid', 'f', [v for c in cxq for v in c], 'graph.bin')

    elections = []
    for e in cfg['elections']:
        D = [r[e['dem']] for r in rows]; R = [r[e['rep']] for r in rows]
        td, tr = sum(D), sum(R)
        msg = f"  {e['label']}: D {td:,.0f}  R {tr:,.0f}"
        if 'check' in e:
            cd, cr = e['check']
            ok = abs(td - cd) / cd < 0.02 and abs(tr - cr) / cr < 0.02
            msg += '  matches official totals' if ok else f'  ** does not match official D {cd:,} R {cr:,} **'
            if not ok:
                sys.exit(msg)
        print(msg)
        add('D_' + e['key'], 'f', D, 'graph.bin')
        add('R_' + e['key'], 'f', R, 'graph.bin')
        elections.append({'key': e['key'], 'label': e['label'], 'dem': round(td), 'rep': round(tr)})

    plans = []
    for p in cfg['plans']:
        vals = []
        for r in rows:
            v = r[p['key']]
            try: vals.append(int(float(v)))
            except (TypeError, ValueError): vals.append(0)
        ids = sorted(set(vals))
        if len(ids) != cfg['seats'] or min(ids) < 0:
            print(f"  skipping plan {p['key']}: {len(ids)} districts")
            continue
        remap = {d: k + 1 for k, d in enumerate(ids)}  # 1..seats
        add('plan_' + p['key'], 'B', [remap[v] for v in vals], 'graph.bin')
        plans.append({k: v for k, v in p.items()})
    open(os.path.join(out, 'graph.bin'), 'wb').write(gr)

    json.dump({'ids': [str(r[F['id']]) for r in rows], 'names': [str(r[F['name']]) for r in rows]},
              open(os.path.join(out, 'names.json'), 'w'), separators=(',', ':'))

    meta = {
        'key': a.state, 'name': cfg['name'], 'abbr': cfg['abbr'], 'seats': cfg['seats'],
        'precincts': n, 'rings': len(final_r), 'points': npts, 'edges': len(nb) // 2,
        'population': sum(pop), 'grid': GRID,
        'size': [round((x1 - x0) * scale), round((y1 - y0) * scale)],
        'metresPerUnit': (1 / scale) * (0.3048006096 if 'Foot' in prj or 'foot' in prj else 1.0) if not geographic else 1 / scale,
        'counties': len(counties), 'bridges': bridges, 'unit': cfg['unit'],
        'elections': elections, 'plans': plans, 'sections': sections,
        'source': {'repo': cfg['repo'], 'licence': 'Open Database License (ODbL) 1.0; contents under the Database Contents License (DbCL) 1.0',
                   'licenceUrl': 'https://opendatacommons.org/licenses/odbl/1-0/', **cfg['about']},
    }
    json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), indent=1)
    for f in ('geometry.bin', 'graph.bin', 'names.json', 'meta.json'):
        print(f'  data/{a.state}/{f}: {os.path.getsize(os.path.join(out, f)) / 1024:,.0f} KB')

    # rebuild the index of available states
    idx = []
    for k in sorted(os.listdir(os.path.join(ROOT, 'data'))):
        mp = os.path.join(ROOT, 'data', k, 'meta.json')
        if os.path.exists(mp):
            m = json.load(open(mp))
            idx.append({'key': k, 'name': m['name'], 'abbr': m['abbr'], 'seats': m['seats'], 'precincts': m['precincts']})
    json.dump(idx, open(os.path.join(ROOT, 'data', 'states.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
