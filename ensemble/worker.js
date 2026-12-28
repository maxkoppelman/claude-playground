/* Ensemble worker: runs one ReCom chain and streams scored maps back to the page.

   in:  { type:'run', meta, graph (ArrayBuffer), tol, count, seed, burn, samples }
        { type:'stop' }
   out: { type:'started' }
        { type:'batch', n, seats (Uint8Array n×E), eg, mm (Float32Array n×E), shares (Float32Array n×E×k), samples:[Uint8Array] }
        { type:'done' } | { type:'error', message }

   Each map is scored under every election in the file, so switching elections afterwards is instant. */
importScripts('recom.js');

let stopped = false;

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'stop') { stopped = true; return; }
  if (m.type === 'run') {
    stopped = false;
    try { run(m); } catch (e) { self.postMessage({ type: 'error', message: e.message || String(e) }); }
  }
};

function run({ meta, graph, tol, count, seed, burn, samples }) {
  const G = Recom.graphFrom(meta, graph);
  const k = meta.seats, n = G.n;
  const E = meta.elections.length;
  const D = meta.elections.map(e => Recom.section(meta, graph, 'D_' + e.key));
  const R = meta.elections.map(e => Recom.section(meta, graph, 'R_' + e.key));
  const chain = new Recom.Chain(G, k, tol, seed);
  self.postMessage({ type: 'started' });

  // per-election district totals, index 1..k, kept up to date as the chain moves
  const Dt = D.map(() => new Float64Array(k + 1)), Rt = R.map(() => new Float64Array(k + 1));
  const recount = (dA, dB) => {
    for (let e = 0; e < E; e++) { Dt[e][dA] = Rt[e][dA] = Dt[e][dB] = Rt[e][dB] = 0; }
    const a = chain.a;
    for (let v = 0; v < n; v++) {
      const d = a[v];
      if (d !== dA && d !== dB) continue;
      for (let e = 0; e < E; e++) { Dt[e][d] += D[e][v]; Rt[e][d] += R[e][v]; }
    }
  };
  for (let e = 0; e < E; e++) { Dt[e].set(Recom.tally(G, chain.a, k, D[e])); Rt[e].set(Recom.tally(G, chain.a, k, R[e])); }

  for (let i = 0; i < burn && !stopped; i++) { const [A, B] = chain.step(); recount(A, B); }

  const sampleEvery = Math.max(1, Math.floor(count / Math.max(1, samples)));
  let done = 0;
  const flushEvery = 120; // ms
  while (done < count && !stopped) {
    const cap = Math.min(count - done, 2000);
    const seats = new Uint8Array(cap * E), eg = new Float32Array(cap * E), mm = new Float32Array(cap * E);
    const shares = new Float32Array(cap * E * k);
    const sampleOut = [];
    let b = 0;
    const t0 = Date.now();
    while (b < cap && !stopped && Date.now() - t0 < flushEvery) {
      const [A, B] = chain.step();
      recount(A, B);
      for (let e = 0; e < E; e++) {
        const s = Recom.score(Dt[e], Rt[e], k);
        const o = b * E + e;
        seats[o] = s.seatsD; eg[o] = s.eg; mm[o] = s.mm;
        shares.set(s.shares, o * k);
      }
      if ((done + b) % sampleEvery === 0) sampleOut.push(Uint8Array.from(chain.a));
      b++;
    }
    done += b;
    const msg = { type: 'batch', n: b, seats: seats.slice(0, b * E), eg: eg.slice(0, b * E), mm: mm.slice(0, b * E), shares: shares.slice(0, b * E * k), samples: sampleOut };
    self.postMessage(msg, [msg.seats.buffer, msg.eg.buffer, msg.mm.buffer, msg.shares.buffer, ...sampleOut.map(s => s.buffer)]);
  }
  self.postMessage({ type: 'done', stopped });
}
