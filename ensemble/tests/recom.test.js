/* Unit tests for recom.js. Environment-agnostic: the runner provides
     Recom            the module
     loadState(key)   -> { meta, G } for data/<key>/ (or null to skip)
     log(line)        output
   and calls runTests(), which returns { passed, failed }. */

function runTests(Recom, loadState, log) {
  let passed = 0, failed = 0;
  function test(name, fn) {
    const t0 = Date.now();
    try { fn(); passed++; log('ok    ' + name + '  (' + (Date.now() - t0) + ' ms)'); }
    catch (e) { failed++; log('FAIL  ' + name + '\n      ' + (e && e.message || e)); }
  }
  function assert(c, msg) { if (!c) throw new Error(msg || 'assertion failed'); }
  function near(x, y, eps, msg) { assert(Math.abs(x - y) <= eps, (msg || '') + ' expected ' + y + ', got ' + x); }

  /** w × h grid graph with population popFn(i). */
  function grid(w, h, popFn) {
    const n = w * h, lists = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const l = [];
      if (x > 0) l.push(y * w + x - 1);
      if (x < w - 1) l.push(y * w + x + 1);
      if (y > 0) l.push((y - 1) * w + x);
      if (y < h - 1) l.push((y + 1) * w + x);
      lists.push(l);
    }
    const adjStart = new Uint32Array(n + 1), adj = [];
    lists.forEach((l, i) => { adj.push(...l); adjStart[i + 1] = adj.length; });
    const pop = new Float64Array(n);
    for (let i = 0; i < n; i++) pop[i] = popFn ? popFn(i) : 1;
    return { n, adjStart, adj: Uint32Array.from(adj), pop };
  }

  /** base64url and run-length decoding, as index.html reads saved maps and baseline samples. */
  function fromB64u(str) {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', out = [];
    let acc = 0, bits = 0;
    for (let i = 0; i < str.length; i++) {
      const v = A.indexOf(str[i]); if (v < 0) throw new Error('not base64url: ' + str[i]);
      acc = ((acc << 6) | v) & 0xFFFFFF; bits += 6;
      if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
    }
    return Uint8Array.from(out);
  }
  function unrle(b, n) {
    const a = new Uint8Array(n); let i = 0, p = 0;
    while (p < b.length && i < n) { const v = b[p++]; let run = 0, sh = 0, c; do { c = b[p++]; run |= (c & 127) << sh; sh += 7; } while (c & 128); a.fill(v, i, Math.min(n, i + run)); i += run; }
    if (i !== n) throw new Error('decoded ' + i + ' precincts, expected ' + n);
    return a;
  }

  /** Every check a legal plan must pass: all assigned, k districts, each one piece, populations in range. */
  function checkPlan(G, a, k, tol, label) {
    const pops = Recom.districtPops(G, a, k);
    assert(pops[0] === 0, label + ': some precincts are unassigned');
    let total = 0;
    for (let d = 1; d <= k; d++) total += pops[d];
    const ideal = total / k;
    for (let d = 1; d <= k; d++) {
      const p = Recom.pieces(G, a, d);
      assert(p === 1, label + ': district ' + d + ' is in ' + p + ' pieces');
      const dev = Math.abs(pops[d] - ideal) / ideal;
      assert(dev <= tol + 1e-12, label + ': district ' + d + ' is ' + (dev * 100).toFixed(3) + '% off ideal (tolerance ' + tol * 100 + '%)');
    }
  }

  function runChain(G, k, tol, seed, steps, label) {
    const c = new Recom.Chain(G, k, tol, seed);
    checkPlan(G, c.a, k, tol, label + ' seed plan');
    let changed = 0, prev = Uint8Array.from(c.a);
    for (let s = 1; s <= steps; s++) {
      c.step();
      checkPlan(G, c.a, k, tol, label + ' after step ' + s);
      for (let v = 0; v < G.n; v++) if (c.a[v] !== prev[v]) { changed++; break; }
      prev.set(c.a);
    }
    assert(changed > steps * 0.5, label + ': the chain barely moved (' + changed + ' of ' + steps + ' steps changed the plan)');
    return c;
  }

  // ---------------- synthetic graphs ----------------

  test('rng is deterministic for a seed and roughly uniform', () => {
    const a = Recom.rng(42), b = Recom.rng(42);
    for (let i = 0; i < 100; i++) assert(a() === b(), 'same seed, different stream');
    const r = Recom.rng(7), bins = new Array(10).fill(0);
    for (let i = 0; i < 100000; i++) bins[(r() * 10) | 0]++;
    bins.forEach(c => assert(c > 9500 && c < 10500, 'bin count ' + c));
  });

  test("Wilson's algorithm draws each spanning tree of a 4-cycle equally often", () => {
    // A 2×2 grid is a 4-cycle: exactly 4 spanning trees, one per missing edge.
    const G = grid(2, 2), W = Recom.workspace(4), rand = Recom.rng(3);
    const nodes = Int32Array.from([0, 1, 2, 3]);
    const counts = {};
    const N = 40000;
    for (let i = 0; i < N; i++) {
      W.stamp++; for (const v of nodes) W.mark[v] = W.stamp;
      const r = Recom.wilson(G, W, nodes, 4, rand);
      const edges = [];
      for (const v of nodes) if (v !== r) edges.push(Math.min(v, W.parent[v]) + '-' + Math.max(v, W.parent[v]));
      const key = edges.sort().join(',');
      counts[key] = (counts[key] || 0) + 1;
    }
    const keys = Object.keys(counts);
    assert(keys.length === 4, 'expected 4 distinct trees, saw ' + keys.length);
    keys.forEach(k => near(counts[k] / N, 0.25, 0.015, 'tree ' + k));
  });

  test('a spanning tree of a region spans it and uses only graph edges inside it', () => {
    const G = grid(15, 15), W = Recom.workspace(G.n), rand = Recom.rng(11);
    // region: the left 9 columns
    W.stamp++;
    const nodes = [];
    for (let v = 0; v < G.n; v++) if (v % 15 < 9) { W.mark[v] = W.stamp; nodes.push(v); }
    const nn = Int32Array.from(nodes);
    for (let t = 0; t < 50; t++) {
      const r = Recom.wilson(G, W, nn, nn.length, rand);
      const reached = Recom.subtreePops(G, W, nn, nn.length, r);
      assert(reached === nn.length, 'tree reaches ' + reached + ' of ' + nn.length + ' nodes');
      near(W.sub[r], nn.length, 0, 'root subtree population');
      for (const v of nn) {
        if (v === r) continue;
        const p = W.parent[v];
        assert(W.mark[p] === W.stamp, 'tree leaves the region');
        let isEdge = false;
        for (let j = G.adjStart[v]; j < G.adjStart[v + 1]; j++) if (G.adj[j] === p) isEdge = true;
        assert(isEdge, 'tree uses a non-edge');
      }
    }
  });

  test('ReCom on a 20×20 grid, 4 districts, exact equality (0%), 300 steps', () => {
    runChain(grid(20, 20), 4, 0, 1, 300, 'grid');
  });

  test('ReCom on a 24×24 grid with uneven populations, 8 districts, 2%, 500 steps', () => {
    const r = Recom.rng(5);
    const G = grid(24, 24, () => 50 + Math.floor(r() * 150));
    runChain(G, 8, 0.02, 9, 500, 'uneven grid');
  });

  test('different seeds give different ensembles; the same seed repeats exactly', () => {
    const G = grid(16, 16);
    const a = new Recom.Chain(G, 4, 0.05, 1), b = new Recom.Chain(G, 4, 0.05, 1), c = new Recom.Chain(G, 4, 0.05, 2);
    for (let i = 0; i < 50; i++) { a.step(); b.step(); c.step(); }
    assert(a.a.every((x, i) => x === b.a[i]), 'same seed diverged');
    assert(!a.a.every((x, i) => x === c.a[i]), 'different seeds matched');
  });

  test('seedPlan reports an impossible tolerance instead of hanging', () => {
    // 3 nodes of population 1, 2 districts: halves of 1.5 are impossible at 0%.
    const G = grid(3, 1);
    let threw = false;
    try { Recom.seedPlan(G, 2, 0, Recom.rng(1), null, 3); } catch (e) { threw = true; }
    assert(threw, 'expected an error');
  });

  // ---------------- partisan measures ----------------

  test('score: seats, efficiency gap and mean–median on a worked example', () => {
    // Five districts of 100 voters. Democratic votes: 75, 75, 40, 40, 40.
    // D wins 2. Wasted: D = 25+25 (surplus over 50) + 40*3 = 170; R = 25*2 (all R votes in D seats) + 10*3 = 80.
    const D = [0, 75, 75, 40, 40, 40], R = [0, 25, 25, 60, 60, 60];
    const s = Recom.score(D, R, 5);
    assert(s.seatsD === 2, 'seats ' + s.seatsD);
    near(s.eg, (170 - 80) / 500, 1e-12, 'efficiency gap');
    // mean share .54, median .40, mean − median = .14 (favours Republicans)
    near(s.mm, 0.14, 1e-12, 'mean–median');
    assert(s.shares.join() === '0.4,0.4,0.4,0.75,0.75', 'sorted shares ' + s.shares.join());
  });

  test('score: a perfectly symmetric plan has zero efficiency gap and mean–median', () => {
    const D = [0, 60, 40, 60, 40], R = [0, 40, 60, 40, 60];
    const s = Recom.score(D, R, 4);
    near(s.eg, 0, 1e-12, 'eg'); near(s.mm, 0, 1e-12, 'mm'); assert(s.seatsD === 2);
  });

  // ---------------- real precinct graphs ----------------

  ['nc', 'pa'].forEach(key => {
    const st = loadState(key);
    if (!st) { log('skip  ' + key + ': data not available in this environment'); return; }
    const { meta, G } = st;
    test(key.toUpperCase() + ' graph is connected and symmetric', () => {
      const a = new Uint8Array(G.n).fill(1);
      assert(Recom.pieces(G, a, 1) === 1, 'graph is not connected');
      for (let u = 0; u < G.n; u++) for (let j = G.adjStart[u]; j < G.adjStart[u + 1]; j++) {
        const v = G.adj[j];
        let back = false;
        for (let i = G.adjStart[v]; i < G.adjStart[v + 1]; i++) if (G.adj[i] === u) back = true;
        assert(back, 'edge ' + u + '→' + v + ' has no reverse');
      }
    });
    const steps = key === 'pa' ? 60 : 120;
    test(key.toUpperCase() + ': ' + meta.seats + ' districts at 1%, ' + steps + ' ReCom steps stay contiguous and in tolerance', () => {
      runChain(G, meta.seats, 0.01, 2024, steps, key.toUpperCase());
    });
    test(key.toUpperCase() + ': a tight 0.5% tolerance still holds', () => {
      runChain(G, meta.seats, 0.005, 77, 30, key.toUpperCase() + ' 0.5%');
    });

    // the neutral maps drawn in advance (data/<key>/baseline.json, written by tools/prebake.js)
    const B = st.baseline;
    if (!B) { log('skip  ' + key + ' baseline: baseline.json not available in this environment'); return; }
    test(key.toUpperCase() + ' baseline: seat counts add up and quantiles are in order', () => {
      assert(B.format === 'ensemble-baseline' && B.state === key && B.seats === meta.seats, 'baseline is for another state');
      assert(B.maps === B.method.chains * B.method.steps, 'map count ' + B.maps);
      assert(meta.plans.some(p => p.key === B.featured), 'featured plan ' + B.featured + ' is not one of the state\'s plans');
      assert(B.elections.length === meta.elections.length, 'one entry per election');
      B.elections.forEach((el, e) => {
        assert(el.key === meta.elections[e].key, 'elections out of order at ' + el.key);
        assert(el.seats.length === meta.seats + 1, el.key + ': seat counts should run 0..' + meta.seats);
        assert(el.seats.reduce((x, y) => x + y, 0) === B.maps, el.key + ': seat counts do not add up to ' + B.maps);
        const rising = (v, what) => { for (let i = 1; i < v.length; i++) assert(v[i] >= v[i - 1], el.key + ' ' + what + ': quantile ' + i + ' is below quantile ' + (i - 1)); };
        assert(el.eg.length === 1001 && el.mm.length === 1001, el.key + ': 1,001 quantiles each');
        rising(el.eg, 'efficiency gap'); rising(el.mm, 'mean–median');
        assert(el.ranks.length === meta.seats, el.key + ': one row per district rank');
        el.ranks.forEach((r, i) => {
          assert(r.length === 101, el.key + ': 101 percentiles per rank');
          rising(r, 'rank ' + (i + 1));
          // shares are sorted within every map, so each rank's percentiles sit at or above the rank below
          if (i) for (let j = 0; j < 101; j++) assert(r[j] >= el.ranks[i - 1][j], el.key + ': rank ' + (i + 1) + ' is below rank ' + i + ' at percentile ' + j);
        });
      });
    });
    test(key.toUpperCase() + ' baseline: every stored neutral map is legal', () => {
      assert(B.samples.length >= 10, 'only ' + B.samples.length + ' sample maps');
      B.samples.forEach((code, i) => checkPlan(G, unrle(fromB64u(code), G.n), meta.seats, B.method.tolerance, 'sample ' + (i + 1)));
    });
  });

  return { passed, failed };
}

if (typeof module !== 'undefined' && module.exports) module.exports = runTests;
