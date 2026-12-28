/* Ensemble — the ReCom Markov chain and the partisan measures, with no dependencies.
   Shared by the page (scoring your map), worker.js (running chains) and tests/ (checking both).

   A plan is a Uint8Array `a` with a[v] = district 1..k for precinct v (0 = not yet assigned).
   A graph is { n, adjStart, adj, pop }: compressed adjacency lists and per-precinct population.

   ReCom (DeFord, Duchin & Solomon, 2021), one step:
     1. pick a random edge between two different districts, and merge those two districts;
     2. draw a uniformly random spanning tree of the merged region (Wilson's algorithm);
     3. list the tree edges whose removal leaves two pieces that are both within the population
        tolerance, and cut one of them at random. If none exists, draw another tree.
   Each piece of a cut tree is connected, so every district stays contiguous by construction. */
(function (root) {
  'use strict';

  /** Small, fast, seedable PRNG (mulberry32). Returns floats in [0, 1). */
  function rng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Undirected edge list (u < v), built once per graph. */
  function edgeList(G) {
    let m = 0;
    for (let u = 0; u < G.n; u++) for (let j = G.adjStart[u]; j < G.adjStart[u + 1]; j++) if (G.adj[j] > u) m++;
    const eu = new Uint32Array(m), ev = new Uint32Array(m);
    let k = 0;
    for (let u = 0; u < G.n; u++) for (let j = G.adjStart[u]; j < G.adjStart[u + 1]; j++) {
      const v = G.adj[j];
      if (v > u) { eu[k] = u; ev[k] = v; k++; }
    }
    return { eu, ev, m };
  }

  /** Scratch space reused across steps, so a long chain allocates nothing per step. */
  function workspace(n) {
    return {
      mark: new Int32Array(n), stamp: 0,       // region membership: mark[v] === stamp
      tree: new Int32Array(n), tstamp: 0,      // Wilson: tree[v] === tstamp once v is in the tree
      next: new Int32Array(n), parent: new Int32Array(n),
      first: new Int32Array(n), sib: new Int32Array(n),
      order: new Int32Array(n), sub: new Float64Array(n),
      nodes: new Int32Array(n), cand: new Int32Array(n),
    };
  }

  /** Uniform random spanning tree of the region {v : W.mark[v] === W.stamp} (nodes[0..len)),
      by Wilson's algorithm. Fills W.parent (root's parent is -1). The region must be connected. */
  function wilson(G, W, nodes, len, rand) {
    const { adjStart, adj } = G, mark = W.mark, st = W.stamp, tree = W.tree, next = W.next, parent = W.parent;
    const ts = ++W.tstamp;
    const r = nodes[(rand() * len) | 0];
    tree[r] = ts; parent[r] = -1;
    for (let i = 0; i < len; i++) {
      let u = nodes[i];
      while (tree[u] !== ts) {                        // loop-erased random walk until it hits the tree
        const a0 = adjStart[u], deg = adjStart[u + 1] - a0;
        let w;
        do { w = adj[a0 + ((rand() * deg) | 0)]; } while (mark[w] !== st);
        next[u] = w; u = w;
      }
      u = nodes[i];
      while (tree[u] !== ts) { tree[u] = ts; parent[u] = next[u]; u = next[u]; }
    }
    return r;
  }

  /** Is the region {mark === stamp} connected? One breadth-first search; guards Wilson's walk,
      which would never finish on a region in pieces. */
  function regionConnected(G, W, nodes, len) {
    if (len === 0) return false;
    const seen = W.tree, ts = ++W.tstamp, q = W.order, mark = W.mark, st = W.stamp;
    let head = 0, tail = 0;
    q[tail++] = nodes[0]; seen[nodes[0]] = ts;
    while (head < tail) {
      const u = q[head++];
      for (let j = G.adjStart[u]; j < G.adjStart[u + 1]; j++) {
        const w = G.adj[j];
        if (mark[w] === st && seen[w] !== ts) { seen[w] = ts; q[tail++] = w; }
      }
    }
    return tail === len;
  }

  /** After wilson(): order nodes root-first and fill W.sub with subtree populations. */
  function subtreePops(G, W, nodes, len, root) {
    const { first, sib, order, sub, parent } = W, pop = G.pop;
    for (let i = 0; i < len; i++) first[nodes[i]] = -1;
    for (let i = 0; i < len; i++) {
      const v = nodes[i], p = parent[v];
      if (p >= 0) { sib[v] = first[p]; first[p] = v; }
    }
    let head = 0, tail = 0;
    order[tail++] = root;
    while (head < tail) {
      const u = order[head++];
      for (let c = first[u]; c !== -1; c = sib[c]) order[tail++] = c;
    }
    for (let i = 0; i < len; i++) sub[nodes[i]] = pop[nodes[i]];
    for (let i = len - 1; i > 0; i--) { const v = order[i]; sub[parent[v]] += sub[v]; }
    return tail; // equals len when the tree spans the region
  }

  /** Assign district d to the subtree hanging below v (v included). */
  function paintSubtree(W, a, v, d) {
    const stack = W.cand; // reuse as a stack; callers are done with candidates by now
    let sp = 0;
    stack[sp++] = v;
    while (sp) {
      const u = stack[--sp];
      a[u] = d;
      for (let c = W.first[u]; c !== -1; c = W.sib[c]) stack[sp++] = c;
    }
  }

  /** Try to split the region into a piece in [lo1, hi1] and a remainder in [lo2, hi2].
      On success, the piece gets district dPiece and the rest dRest. */
  function splitRegion(G, W, a, nodes, len, total, lo1, hi1, lo2, hi2, dPiece, dRest, rand, tries) {
    for (let t = 0; t < tries; t++) {
      const root = wilson(G, W, nodes, len, rand);
      subtreePops(G, W, nodes, len, root);
      let nc = 0;
      for (let i = 0; i < len; i++) {
        const v = nodes[i];
        if (v === root) continue;
        const s = W.sub[v], r = total - s;
        if (s >= lo1 && s <= hi1 && r >= lo2 && r <= hi2) W.cand[nc++] = v;
        else if (r >= lo1 && r <= hi1 && s >= lo2 && s <= hi2) W.cand[nc++] = ~v; // the other side is the piece
      }
      if (!nc) continue;
      const pick = W.cand[(rand() * nc) | 0];
      for (let i = 0; i < len; i++) a[nodes[i]] = dRest;
      if (pick >= 0) paintSubtree(W, a, pick, dPiece);
      else {
        const v = ~pick;
        for (let i = 0; i < len; i++) a[nodes[i]] = dPiece;
        paintSubtree(W, a, v, dRest);
      }
      return true;
    }
    return false;
  }

  /** A random starting plan: carve off one district at a time from a random spanning tree
      ("recursive tree partitioning"). Throws if it cannot find one within `maxRestarts`. */
  function seedPlan(G, k, tol, rand, W, maxRestarts) {
    W = W || workspace(G.n);
    const a = new Uint8Array(G.n);
    let total = 0;
    for (let v = 0; v < G.n; v++) total += G.pop[v];
    const ideal = total / k, lo = ideal * (1 - tol), hi = ideal * (1 + tol);
    for (let attempt = 0; attempt < (maxRestarts || 40); attempt++) {
      a.fill(k);
      let ok = true, remaining = total;
      for (let d = 1; d < k && ok; d++) {
        W.stamp++;
        let len = 0;
        for (let v = 0; v < G.n; v++) if (a[v] === k) { W.mark[v] = W.stamp; W.nodes[len++] = v; }
        const left = k - d;
        ok = splitRegion(G, W, a, W.nodes, len, remaining, lo, hi, lo * left, hi * left, d, k, rand, 400);
        if (ok) { remaining = 0; for (let i = 0; i < len; i++) if (a[W.nodes[i]] === k) remaining += G.pop[W.nodes[i]]; }
      }
      if (ok) return a;
    }
    throw new Error('Could not find a starting plan within this tolerance. Try a looser tolerance.');
  }

  /** A ReCom chain. Holds the current plan and steps it in place. */
  function Chain(G, k, tol, seed, start) {
    this.G = G; this.k = k; this.tol = tol;
    this.rand = rng(seed);
    this.W = workspace(G.n);
    this.E = edgeList(G);
    let total = 0;
    for (let v = 0; v < G.n; v++) total += G.pop[v];
    this.ideal = total / k;
    this.lo = this.ideal * (1 - tol); this.hi = this.ideal * (1 + tol);
    this.a = start ? Uint8Array.from(start) : seedPlan(G, k, tol, this.rand, this.W);
    for (let d = 1; d <= k; d++) if (pieces(G, this.a, d) !== 1) throw new Error('District ' + d + ' of the starting plan is not one connected piece.');
    this.steps = 0; this.rejected = 0;
    this.last = [0, 0];
  }
  /** Advance one accepted ReCom move. Returns the pair of districts that changed. */
  Chain.prototype.step = function () {
    const { G, W, a, E, rand } = this;
    for (let guard = 0; guard < 10000; guard++) {
      let e, A, B;
      do { e = (rand() * E.m) | 0; A = a[E.eu[e]]; B = a[E.ev[e]]; } while (A === B);
      W.stamp++;
      let len = 0, total = 0;
      for (let v = 0; v < G.n; v++) if (a[v] === A || a[v] === B) { W.mark[v] = W.stamp; W.nodes[len++] = v; total += G.pop[v]; }
      if (!regionConnected(G, W, W.nodes, len)) throw new Error('Districts ' + A + ' and ' + B + ' together are not connected; the plan is not contiguous.');
      if (splitRegion(G, W, a, W.nodes, len, total, this.lo, this.hi, this.lo, this.hi, A, B, rand, 25)) {
        this.steps++; this.last[0] = A; this.last[1] = B;
        return this.last;
      }
      this.rejected++;
    }
    throw new Error('The chain is stuck: no balanced split found after many tries.');
  };

  // ---------- checks used by tests and by the live panel ----------

  /** Number of connected pieces of district d (0 if the district is empty). */
  function pieces(G, a, d, seen) {
    seen = seen || new Uint8Array(G.n);
    let count = 0;
    const stack = [];
    for (let s = 0; s < G.n; s++) {
      if (a[s] !== d || seen[s]) continue;
      count++;
      seen[s] = 1; stack.push(s);
      while (stack.length) {
        const u = stack.pop();
        for (let j = G.adjStart[u]; j < G.adjStart[u + 1]; j++) {
          const w = G.adj[j];
          if (a[w] === d && !seen[w]) { seen[w] = 1; stack.push(w); }
        }
      }
    }
    return count;
  }

  function districtPops(G, a, k) {
    const p = new Float64Array(k + 1);
    for (let v = 0; v < G.n; v++) p[a[v]] += G.pop[v];
    return p;
  }

  // ---------- partisan measures (two-party vote, Democratic share) ----------

  /** Given per-district D and R totals (index 1..k), return the summary of one plan. */
  function score(Dk, Rk, k) {
    const share = new Float64Array(k);
    let seatsD = 0, wastedD = 0, wastedR = 0, votes = 0, sum = 0;
    for (let d = 1; d <= k; d++) {
      const D = Dk[d], R = Rk[d], T = D + R;
      const s = T > 0 ? D / T : 0.5;
      share[d - 1] = s; sum += s; votes += T;
      if (D > R) { seatsD++; wastedD += D - T / 2; wastedR += R; }
      else { wastedR += R - T / 2; wastedD += D; }
    }
    const sorted = Array.from(share).sort((x, y) => x - y);
    const mid = k >> 1;
    const median = k % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return {
      seatsD, shares: sorted,
      // Efficiency gap: (Democratic wasted votes − Republican wasted votes) / all votes.
      // Positive means Democratic votes were wasted more, so the map favours Republicans.
      eg: votes ? (wastedD - wastedR) / votes : 0,
      // Mean–median: mean Democratic share minus median Democratic share.
      // Positive means the median district is less Democratic than the average: favours Republicans.
      mm: sum / k - median,
    };
  }

  /** Per-district totals of any per-precinct array. */
  function tally(G, a, k, values) {
    const t = new Float64Array(k + 1);
    for (let v = 0; v < G.n; v++) t[a[v]] += values[v];
    return t;
  }

  // ---------- reading the files tools/build_state.py writes ----------

  const TYPES = { u32: Uint32Array, u16: Uint16Array, u8: Uint8Array, f32: Float32Array, i32: Int32Array };
  /** A typed-array view of one named section of geometry.bin or graph.bin (an ArrayBuffer). */
  function section(meta, buf, name) {
    const s = meta.sections[name];
    if (!s) throw new Error('No section ' + name);
    return new TYPES[s.type](buf, s.offset, s.length);
  }
  /** The graph Recom needs, from meta.json and graph.bin. */
  function graphFrom(meta, buf) {
    return {
      n: meta.precincts,
      adjStart: section(meta, buf, 'adjStart'),
      adj: section(meta, buf, 'adj'),
      pop: Float64Array.from(section(meta, buf, 'pop')),
    };
  }

  const api = { rng, edgeList, workspace, wilson, regionConnected, subtreePops, seedPlan, Chain, pieces, districtPops, score, tally, section, graphFrom };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Recom = api;
})(typeof self !== 'undefined' ? self : this);
