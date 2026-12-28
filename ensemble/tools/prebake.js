/* Draw each state's neutral maps ahead of time, so the app can show a result the moment a state opens.

   Run from ensemble/ with the JavaScriptCore shell that ships with macOS (or any shell with load/readFile/print):
     JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
     $JSC tools/prebake.js -- nc > data/nc/baseline.json
     $JSC tools/prebake.js -- pa > data/pa/baseline.json

   It runs the same recom.js chain the page's workers run, with fixed seeds so a rebuild gives the same file:
   CHAINS chains, each started from its own random plan, BURN warm-up steps, then STEPS recorded steps.
   Every recorded step is scored under every election in the file. Raw per-map results would be megabytes,
   so the file keeps what the result screen needs:
     seats[e]        how many maps give Democrats 0..k seats under election e (exact counts)
     eg[e], mm[e]    efficiency gap and mean–median, 1,001 quantiles (0, 0.1%, …, 100%), ×100,000 as integers
     ranks[e][r]     the r-th least Democratic district's Democratic share, 101 percentiles, ×10,000 as integers
     samples         SAMPLES plans spread evenly through the run, run-length encoded like the app's saved maps
   The page reads it in loadBaseline() (index.html). Bump CACHE in sw.js after rebuilding. */
load('recom.js');

const CHAINS = 8, BURN = 2000, STEPS = 12500, SAMPLES = 30, TOL = 0.01, SEED = 20261227;

const key = (typeof arguments !== 'undefined' && arguments[0]) || 'nc';
const meta = JSON.parse(readFile('data/' + key + '/meta.json'));
const bytes = readFile('data/' + key + '/graph.bin', 'binary');
const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const config = JSON.parse(readFile('tools/states.json'))[key] || {};
const G = Recom.graphFrom(meta, buf), n = G.n, k = meta.seats, E = meta.elections.length;
const D = meta.elections.map(e => Recom.section(meta, buf, 'D_' + e.key));
const R = meta.elections.map(e => Recom.section(meta, buf, 'R_' + e.key));

const N = CHAINS * STEPS;
const seats = Array.from({ length: E }, () => new Array(k + 1).fill(0));
const eg = Array.from({ length: E }, () => new Float32Array(N));
const mm = Array.from({ length: E }, () => new Float32Array(N));
const shares = new Uint16Array(N * E * k); // [map][election][rank], share × 65535
const samples = [];
const sampleEvery = Math.floor(N / SAMPLES);
const t0 = Date.now();
let i = 0, rejected = 0;

for (let c = 0; c < CHAINS; c++) {
  const chain = new Recom.Chain(G, k, TOL, SEED + c * 7919);
  const Dt = D.map(() => new Float64Array(k + 1)), Rt = R.map(() => new Float64Array(k + 1));
  for (let e = 0; e < E; e++) { Dt[e].set(Recom.tally(G, chain.a, k, D[e])); Rt[e].set(Recom.tally(G, chain.a, k, R[e])); }
  const recount = (dA, dB) => { // the same incremental update worker.js makes
    for (let e = 0; e < E; e++) { Dt[e][dA] = Rt[e][dA] = Dt[e][dB] = Rt[e][dB] = 0; }
    const a = chain.a;
    for (let v = 0; v < n; v++) {
      const d = a[v];
      if (d !== dA && d !== dB) continue;
      for (let e = 0; e < E; e++) { Dt[e][d] += D[e][v]; Rt[e][d] += R[e][v]; }
    }
  };
  for (let s = 0; s < BURN; s++) { const [A, B] = chain.step(); recount(A, B); }
  for (let s = 0; s < STEPS; s++, i++) {
    const [A, B] = chain.step(); recount(A, B);
    for (let e = 0; e < E; e++) {
      const sc = Recom.score(Dt[e], Rt[e], k);
      seats[e][sc.seatsD]++; eg[e][i] = sc.eg; mm[e][i] = sc.mm;
      const o = (i * E + e) * k;
      for (let r = 0; r < k; r++) shares[o + r] = Math.round(sc.shares[r] * 65535);
    }
    if (i % sampleEvery === Math.floor(sampleEvery / 2) && samples.length < SAMPLES) samples.push(encode(chain.a));
  }
  rejected += chain.rejected;
}

function quantiles(sorted, m, scale) {
  const out = new Array(m);
  for (let j = 0; j < m; j++) {
    const x = (sorted.length - 1) * j / (m - 1), lo = Math.floor(x), f = x - lo;
    const v = sorted[lo] + ((sorted[lo + 1] ?? sorted[lo]) - sorted[lo]) * f;
    out[j] = Math.round(v * scale);
  }
  return out;
}
/** Run-length encoding, byte-for-byte the app's rle(): [district, run as a varint] pairs, then base64url. */
function encode(a) {
  const out = [];
  const varint = x => { while (x > 127) { out.push((x & 127) | 128); x >>>= 7; } out.push(x); };
  for (let p = 0; p < a.length;) { let q = p; while (q < a.length && a[q] === a[p]) q++; out.push(a[p]); varint(q - p); p = q; }
  const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let s = '';
  for (let j = 0; j < out.length; j += 3) {
    const x = (out[j] << 16) | ((out[j + 1] || 0) << 8) | (out[j + 2] || 0);
    s += B[x >> 18 & 63] + B[x >> 12 & 63] + (j + 1 < out.length ? B[x >> 6 & 63] : '') + (j + 2 < out.length ? B[x & 63] : '');
  }
  return s;
}

const col = new Float64Array(N);
const result = {
  format: 'ensemble-baseline', version: 1, state: key, seats: k,
  featured: config.featured || (meta.plans[0] && meta.plans[0].key) || null,
  method: { sampler: 'ReCom (recom.js)', tolerance: TOL, chains: CHAINS, burn: BURN, steps: STEPS, seed: SEED, rejectedTrees: rejected, seconds: Math.round((Date.now() - t0) / 1000) },
  maps: N,
  elections: meta.elections.map((el, e) => {
    const egS = Float64Array.from(eg[e]).sort(), mmS = Float64Array.from(mm[e]).sort();
    const ranks = [];
    for (let r = 0; r < k; r++) {
      for (let j = 0; j < N; j++) col[j] = shares[(j * E + e) * k + r] / 65535;
      ranks.push(quantiles(col.slice().sort(), 101, 10000));
    }
    return { key: el.key, seats: seats[e], eg: quantiles(egS, 1001, 100000), mm: quantiles(mmS, 1001, 100000), ranks };
  }),
  samples,
};
print(JSON.stringify(result));
