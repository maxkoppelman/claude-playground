/*
 * Corpus layout worker (a classic worker, so umap-js can be loaded with importScripts).
 *
 * Messages in:
 *   { type: 'layout', vectors: Float32Array(n*dims), n, dims, texts: string[] }
 *   { type: 'place',  vectors, n, dims, texts, prev: Layout }
 * Messages out:
 *   { type: 'progress', stage: 'neighbours'|'arranging'|'regions'|'labels', fraction }
 *   { type: 'frame', xy: Float32Array(2n) }          (during UMAP optimisation)
 *   { type: 'done', layout: Layout }
 *   { type: 'error', message }
 *
 * Pipeline for a full layout:
 *   1. PCA to 50 dimensions (covariance of a row sample + orthogonal iteration + Rayleigh-Ritz).
 *   2. k nearest neighbours: exact brute force for n <= 5000, otherwise umap-js nn-descent on the
 *      PCA vectors. Either way the returned knn is re-ranked by cosine on the ORIGINAL vectors.
 *   3. UMAP 2D with umap-js, initialised from the first two principal components (stable, deterministic
 *      global structure instead of a random start), stepping epoch by epoch so frames can be posted.
 *   4. Seeded k-means++ on the 2D layout: coarse regions, then fine places inside each region.
 *   5. Class-based TF-IDF labels from the passage texts (unigrams + bigrams).
 */
'use strict';

importScripts('../vendor/umap/umap-js.min.js');

const KNN_K = 15;            // neighbours kept per passage in Layout.knn (self excluded)
const PCA_DIMS = 50;
const EXACT_KNN_MAX = 5000;  // above this, nn-descent
const EXACT_FULL_DIMS_MAX = 2500; // brute force on the full vectors up to here, on PCA vectors above
const FRAME_MS = 120;
const SEED = 0x5eed1787;

/* ------------------------------------------------------------------ messaging */

let lastProgressAt = 0;
let lastProgressStage = '';

function progress(stage, fraction) {
  const now = performance.now();
  // Throttle, but never drop a stage change or a completion.
  if (stage === lastProgressStage && fraction < 1 && now - lastProgressAt < 60) return;
  lastProgressAt = now;
  lastProgressStage = stage;
  self.postMessage({ type: 'progress', stage, fraction: Math.max(0, Math.min(1, fraction)) });
}

self.onmessage = (event) => {
  const msg = event.data || {};
  try {
    let layout;
    if (msg.type === 'layout') layout = fullLayout(msg);
    else if (msg.type === 'place') layout = placeNewLayout(msg);
    else throw new Error(`Unknown layout request "${msg.type}".`);
    const transfer = [layout.xy.buffer, layout.fine.buffer, layout.coarse.buffer, layout.knn.buffer];
    self.postMessage({ type: 'done', layout }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: (err && err.message) || String(err) });
  }
};

/* ------------------------------------------------------------------ utilities */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function validateInput({ vectors, n, dims, texts }) {
  if (!Number.isInteger(n) || n < 0) throw new Error('The layout needs a passage count.');
  if (!Number.isInteger(dims) || dims < 1) throw new Error('The layout needs the embedding size.');
  if (!vectors || vectors.length < n * dims) {
    throw new Error('Some passages have no embedding yet, so the map cannot be drawn. Add the files again.');
  }
  if (!Array.isArray(texts) || texts.length < n) throw new Error('The layout needs the text of every passage.');
}

/** L2-normalise rows in place (the embedder already does this; this guards against drift and zero rows). */
function normalizeRows(X, n, d) {
  for (let i = 0; i < n; i++) {
    const o = i * d;
    let s = 0;
    for (let j = 0; j < d; j++) s += X[o + j] * X[o + j];
    if (s > 0 && Math.abs(s - 1) > 1e-6) {
      const inv = 1 / Math.sqrt(s);
      for (let j = 0; j < d; j++) X[o + j] *= inv;
    }
  }
}

function dotRows(A, ia, B, ib, d) {
  const oa = ia * d, ob = ib * d;
  let s = 0;
  for (let j = 0; j < d; j++) s += A[oa + j] * B[ob + j];
  return s;
}

/** Centre the bounding box on 0 and scale so the longer axis spans [-1, 1]. */
function normalizeXY(raw, n) {
  const out = new Float32Array(2 * n);
  if (n === 0) return out;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = raw[2 * i], y = raw[2 * i + 1];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const span = Math.max(maxX - minX, maxY - minY);
  const scale = span > 0 ? 2 / span : 0;
  for (let i = 0; i < n; i++) {
    out[2 * i] = (raw[2 * i] - cx) * scale;
    out[2 * i + 1] = (raw[2 * i + 1] - cy) * scale;
  }
  return out;
}

/* ------------------------------------------------------------------ PCA */

/** Cyclic Jacobi eigen-decomposition of a small symmetric q×q matrix (destroys A). Columns of `vectors` are eigenvectors. */
function jacobiEigen(A, q) {
  const V = new Float64Array(q * q);
  for (let i = 0; i < q; i++) V[i * q + i] = 1;
  for (let sweep = 0; sweep < 80; sweep++) {
    let off = 0, diag = 0;
    for (let p = 0; p < q; p++) {
      diag += A[p * q + p] * A[p * q + p];
      for (let r = p + 1; r < q; r++) off += A[p * q + r] * A[p * q + r];
    }
    if (off <= 1e-24 * (diag || 1)) break;
    for (let p = 0; p < q; p++) {
      for (let r = p + 1; r < q; r++) {
        const apr = A[p * q + r];
        if (Math.abs(apr) < 1e-300) continue;
        const theta = (A[r * q + r] - A[p * q + p]) / (2 * apr);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < q; k++) {
          const akp = A[k * q + p], akr = A[k * q + r];
          A[k * q + p] = c * akp - s * akr;
          A[k * q + r] = s * akp + c * akr;
        }
        for (let k = 0; k < q; k++) {
          const apk = A[p * q + k], ark = A[r * q + k];
          A[p * q + k] = c * apk - s * ark;
          A[r * q + k] = s * apk + c * ark;
        }
        for (let k = 0; k < q; k++) {
          const vkp = V[k * q + p], vkr = V[k * q + r];
          V[k * q + p] = c * vkp - s * vkr;
          V[k * q + r] = s * vkp + c * vkr;
        }
      }
    }
  }
  const values = new Float64Array(q);
  for (let i = 0; i < q; i++) values[i] = A[i * q + i];
  return { values, vectors: V };
}

/** Modified Gram-Schmidt on q columns of length d stored column-major in W (W[c*d + j]). */
function orthonormalizeColumns(W, d, q, random) {
  for (let c = 0; c < q; c++) {
    const oc = c * d;
    for (let pass = 0; pass < 2; pass++) {
      for (let b = 0; b < c; b++) {
        const ob = b * d;
        let proj = 0;
        for (let j = 0; j < d; j++) proj += W[oc + j] * W[ob + j];
        for (let j = 0; j < d; j++) W[oc + j] -= proj * W[ob + j];
      }
    }
    let norm = 0;
    for (let j = 0; j < d; j++) norm += W[oc + j] * W[oc + j];
    norm = Math.sqrt(norm);
    if (norm < 1e-10) {
      // Degenerate direction (rank-deficient data): restart this column at random and retry once.
      for (let j = 0; j < d; j++) W[oc + j] = random() - 0.5;
      for (let b = 0; b < c; b++) {
        const ob = b * d;
        let proj = 0;
        for (let j = 0; j < d; j++) proj += W[oc + j] * W[ob + j];
        for (let j = 0; j < d; j++) W[oc + j] -= proj * W[ob + j];
      }
      norm = 0;
      for (let j = 0; j < d; j++) norm += W[oc + j] * W[oc + j];
      norm = Math.sqrt(norm) || 1;
    }
    for (let j = 0; j < d; j++) W[oc + j] /= norm;
  }
}

/**
 * PCA projection of n×d rows to nComp dimensions, components sorted by variance.
 * The covariance comes from an evenly strided sample of rows (plenty for 384-d text embeddings),
 * then the top eigenvectors from orthogonal iteration refined by Rayleigh-Ritz.
 */
function pca(X, n, d, nComp, random, onProgress) {
  nComp = Math.max(1, Math.min(nComp, d, n));
  const mean = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    const o = i * d;
    for (let j = 0; j < d; j++) mean[j] += X[o + j];
  }
  for (let j = 0; j < d; j++) mean[j] /= n || 1;

  const maxSample = 6000;
  const m = Math.min(n, maxSample);
  const stride = n / m;
  const C = new Float64Array(d * d);
  const row = new Float64Array(d);
  for (let s = 0; s < m; s++) {
    const o = Math.floor(s * stride) * d;
    for (let j = 0; j < d; j++) row[j] = X[o + j] - mean[j];
    for (let a = 0; a < d; a++) {
      const ra = row[a];
      if (ra === 0) continue;
      const base = a * d;
      for (let b = a; b < d; b++) C[base + b] += ra * row[b];
    }
    if (onProgress && (s & 255) === 0) onProgress(0.5 * s / m);
  }
  const norm = 1 / Math.max(1, m - 1);
  for (let a = 0; a < d; a++) {
    for (let b = a; b < d; b++) {
      const v = C[a * d + b] * norm;
      C[a * d + b] = v;
      C[b * d + a] = v;
    }
  }

  // Orthogonal iteration with a little oversampling for faster convergence of the kept components.
  const q = Math.min(d, nComp + 6);
  let V = new Float64Array(q * d);
  for (let i = 0; i < V.length; i++) V[i] = random() - 0.5;
  orthonormalizeColumns(V, d, q, random);
  const W = new Float64Array(q * d);
  const iterations = 24;
  for (let it = 0; it < iterations; it++) {
    W.fill(0);
    for (let c = 0; c < q; c++) {
      const oc = c * d;
      for (let a = 0; a < d; a++) {
        const base = a * d;
        let s = 0;
        for (let b = 0; b < d; b++) s += C[base + b] * V[oc + b];
        W[oc + a] = s;
      }
    }
    V.set(W);
    orthonormalizeColumns(V, d, q, random);
    if (onProgress) onProgress(0.5 + 0.2 * (it + 1) / iterations);
  }

  // Rayleigh-Ritz: T = Vᵀ C V, rotate V onto T's eigenvectors, sorted by eigenvalue.
  const CV = new Float64Array(q * d);
  for (let c = 0; c < q; c++) {
    const oc = c * d;
    for (let a = 0; a < d; a++) {
      const base = a * d;
      let s = 0;
      for (let b = 0; b < d; b++) s += C[base + b] * V[oc + b];
      CV[oc + a] = s;
    }
  }
  const T = new Float64Array(q * q);
  for (let r = 0; r < q; r++) {
    for (let c = r; c < q; c++) {
      let s = 0;
      for (let j = 0; j < d; j++) s += V[r * d + j] * CV[c * d + j];
      T[r * q + c] = s;
      T[c * q + r] = s;
    }
  }
  const { values, vectors: U } = jacobiEigen(T, q);
  const order = Array.from({ length: q }, (_, i) => i).sort((a, b) => values[b] - values[a]);
  const comps = new Float64Array(nComp * d);
  for (let c = 0; c < nComp; c++) {
    const src = order[c];
    const oc = c * d;
    for (let r = 0; r < q; r++) {
      const w = U[r * q + src];
      if (w === 0) continue;
      const or = r * d;
      for (let j = 0; j < d; j++) comps[oc + j] += w * V[or + j];
    }
  }

  // Project every row: P[i,c] = X_i · comp_c − mean · comp_c.
  const meanProj = new Float64Array(nComp);
  for (let c = 0; c < nComp; c++) {
    let s = 0;
    for (let j = 0; j < d; j++) s += mean[j] * comps[c * d + j];
    meanProj[c] = s;
  }
  const comps32 = new Float32Array(comps);
  const P = new Float32Array(n * nComp);
  for (let i = 0; i < n; i++) {
    const o = i * d;
    for (let c = 0; c < nComp; c++) {
      const oc = c * d;
      let s = 0;
      for (let j = 0; j < d; j++) s += X[o + j] * comps32[oc + j];
      P[i * nComp + c] = s - meanProj[c];
    }
    if (onProgress && (i & 1023) === 0) onProgress(0.7 + 0.3 * i / n);
  }
  if (onProgress) onProgress(1);
  return P;
}

/* ------------------------------------------------------------------ nearest neighbours */

/** Insert (j, s) into a row of a descending top-K list. */
function insertTop(idx, sim, row, K, j, s) {
  const o = row * K;
  if (!(s > sim[o + K - 1])) return;
  let p = K - 1;
  while (p > 0 && sim[o + p - 1] < s) {
    sim[o + p] = sim[o + p - 1];
    idx[o + p] = idx[o + p - 1];
    p--;
  }
  sim[o + p] = s;
  idx[o + p] = j;
}

/** Exact top-K by dot product (cosine on normalised rows), self excluded, symmetric blocked loop. */
function knnBruteForce(S, n, d, K, onProgress) {
  const idx = new Int32Array(n * K).fill(-1);
  const sim = new Float32Array(n * K).fill(-Infinity);
  const totalPairs = n * (n - 1) / 2;
  let done = 0;
  for (let i = 0; i < n; i++) {
    const oi = i * d;
    for (let j = i + 1; j < n; j++) {
      const oj = j * d;
      let s = 0;
      for (let t = 0; t < d; t++) s += S[oi + t] * S[oj + t];
      insertTop(idx, sim, i, K, j, s);
      insertTop(idx, sim, j, K, i, s);
    }
    done += n - 1 - i;
    if (onProgress && (i & 63) === 0) onProgress(totalPairs ? done / totalPairs : 1);
  }
  return { idx, sim };
}

/** Re-rank candidate neighbour rows by cosine on the original vectors (descending), -1 padded. */
function rerankByCosine(candidates, n, K, X, d) {
  const idx = new Int32Array(n * K).fill(-1);
  const sim = new Float32Array(n * K).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    const list = candidates(i);
    for (let t = 0; t < list.length; t++) {
      const j = list[t];
      if (j < 0 || j === i) continue;
      insertTop(idx, sim, i, K, j, dotRows(X, i, X, j, d));
    }
  }
  return { idx, sim };
}

/* ------------------------------------------------------------------ full layout */

function fullLayout(msg) {
  validateInput(msg);
  const { n, dims } = msg;
  const texts = msg.texts;
  const X = msg.vectors.length === n * dims ? msg.vectors : msg.vectors.slice(0, n * dims);
  normalizeRows(X, n, dims);
  const random = mulberry32(SEED);

  if (n === 0) return emptyLayout();

  progress('neighbours', 0);

  // 1. Reduce dimensions. PCA also gives the 2D start for UMAP.
  const reduce = dims > PCA_DIMS && n > 200;
  let search = X, searchDims = dims, init2d;
  if (reduce) {
    const P = pca(X, n, dims, PCA_DIMS, random, (f) => progress('neighbours', 0.3 * f));
    const pd = Math.min(PCA_DIMS, dims, n);
    init2d = new Float32Array(2 * n);
    for (let i = 0; i < n; i++) {
      init2d[2 * i] = P[i * pd];
      init2d[2 * i + 1] = pd > 1 ? P[i * pd + 1] : 0;
    }
    normalizeRows(P, n, pd); // cosine geometry in the reduced space
    search = P;
    searchDims = pd;
  } else {
    const P2 = n >= 2 ? pca(X, n, dims, 2, random, (f) => progress('neighbours', 0.3 * f)) : new Float32Array(2);
    init2d = new Float32Array(2 * n);
    const pd = Math.min(2, dims, n);
    for (let i = 0; i < n; i++) {
      init2d[2 * i] = P2[i * pd] || 0;
      init2d[2 * i + 1] = pd > 1 ? P2[i * pd + 1] : 0;
    }
  }

  // Tiny corpora: UMAP has nothing to learn from; PCA 2D is honest and stable.
  if (n < 20) {
    const K = KNN_K;
    const { idx } = knnBruteForce(X, n, dims, K, null);
    progress('neighbours', 1);
    const raw = new Float32Array(2 * n);
    for (let i = 0; i < 2 * n; i++) raw[i] = init2d[i] + (random() - 0.5) * 1e-6;
    if (n === 2) { raw[0] = -1; raw[1] = 0; raw[2] = 1; raw[3] = 0; }
    const xy = normalizeXY(raw, n);
    self.postMessage({ type: 'frame', xy: xy.slice() });
    progress('arranging', 1);
    return finishLayout({ n, xy, knn: idx, k: K, texts, random, full: true });
  }

  // 2. Nearest neighbours.
  const nNeighbors = Math.min(KNN_K + 1, n - 1); // UMAP counts the point itself as its first neighbour
  const distanceFn = (a, b) => {
    let s = 0;
    for (let t = 0; t < a.length; t++) s += a[t] * b[t];
    const dist = 1 - s;
    return dist > 0 ? dist : 0;
  };
  const rows = new Array(n);
  for (let i = 0; i < n; i++) rows[i] = search.subarray(i * searchDims, (i + 1) * searchDims);

  const umap = new UMAP.UMAP({
    nComponents: 2,
    nNeighbors,
    minDist: 0.08,
    spread: 1,
    random,
    distanceFn,
  });

  let knn; // Layout.knn: by cosine on the original vectors
  if (n <= EXACT_KNN_MAX) {
    const useFull = n <= EXACT_FULL_DIMS_MAX || !reduce;
    const S = useFull ? X : search;
    const Sd = useFull ? dims : searchDims;
    const exact = knnBruteForce(S, n, Sd, KNN_K, (f) => progress('neighbours', 0.3 + 0.6 * f));
    knn = useFull ? exact.idx : rerankByCosine((i) => exact.idx.subarray(i * KNN_K, (i + 1) * KNN_K), n, KNN_K, X, dims).idx;
    // umap-js expects the point itself at position 0 with distance 0.
    const indices = new Array(n), distances = new Array(n);
    for (let i = 0; i < n; i++) {
      const ri = [i], rd = [0];
      for (let t = 0; t < nNeighbors - 1; t++) {
        const j = exact.idx[i * KNN_K + t];
        if (j < 0) break;
        ri.push(j);
        rd.push(Math.max(0, 1 - exact.sim[i * KNN_K + t]));
      }
      while (ri.length < nNeighbors) { ri.push(-1); rd.push(0); }
      indices[i] = ri;
      distances[i] = rd;
    }
    umap.setPrecomputedKNN(indices, distances);
  }

  progress('neighbours', n <= EXACT_KNN_MAX ? 0.92 : 0.35);
  const nEpochs = umap.initializeFit(rows); // nn-descent (large n) + fuzzy graph
  progress('neighbours', 0.97);

  if (!knn) {
    const found = umap.knnIndices;
    knn = rerankByCosine((i) => found[i] || [], n, KNN_K, X, dims).idx;
  }
  progress('neighbours', 1);

  // 3. UMAP: replace the random start with the scaled PCA plane.
  let maxAbs = 0;
  for (let i = 0; i < 2 * n; i++) maxAbs = Math.max(maxAbs, Math.abs(init2d[i]));
  const scale = maxAbs > 0 ? 10 / maxAbs : 1;
  const emb = umap.getEmbedding();
  for (let i = 0; i < n; i++) {
    emb[i][0] = init2d[2 * i] * scale + (random() - 0.5) * 1e-3;
    emb[i][1] = init2d[2 * i + 1] * scale + (random() - 0.5) * 1e-3;
  }

  const raw = new Float32Array(2 * n);
  const readRaw = () => {
    const e = umap.getEmbedding();
    for (let i = 0; i < n; i++) {
      raw[2 * i] = e[i][0];
      raw[2 * i + 1] = e[i][1];
    }
  };
  readRaw();
  postFrame(normalizeXY(raw, n));
  progress('arranging', 0);
  let lastFrame = performance.now();
  for (let epoch = 0; epoch < nEpochs; epoch++) {
    umap.step();
    const now = performance.now();
    if (now - lastFrame >= FRAME_MS) {
      lastFrame = now;
      readRaw();
      postFrame(normalizeXY(raw, n));
      progress('arranging', (epoch + 1) / nEpochs);
    }
  }
  readRaw();
  const xy = normalizeXY(raw, n);
  postFrame(xy.slice());
  progress('arranging', 1);

  return finishLayout({ n, xy, knn, k: KNN_K, texts, random, full: true });
}

function postFrame(xy) {
  self.postMessage({ type: 'frame', xy }, [xy.buffer]);
}

function emptyLayout() {
  return {
    n: 0, xy: new Float32Array(0), fine: new Int32Array(0), coarse: new Int32Array(0),
    clusters: [], knn: new Int32Array(0), k: KNN_K, full: true, version: 1,
  };
}

/* ------------------------------------------------------------------ clustering */

/** Seeded k-means++ then Lloyd iterations on 2D points. Returns compact labels 0..k'-1 for `members`. */
function kmeans2d(xy, members, k, random) {
  const m = members.length;
  const labels = new Int32Array(m);
  if (m === 0) return { labels, k: 0 };
  k = Math.max(1, Math.min(k, m));
  if (k === 1) return { labels, k: 1 };

  const px = new Float64Array(m), py = new Float64Array(m);
  for (let t = 0; t < m; t++) {
    px[t] = xy[2 * members[t]];
    py[t] = xy[2 * members[t] + 1];
  }

  // k-means++ seeding.
  const cx = new Float64Array(k), cy = new Float64Array(k);
  const d2 = new Float64Array(m);
  let first = Math.floor(random() * m);
  cx[0] = px[first]; cy[0] = py[first];
  let sum = 0;
  for (let t = 0; t < m; t++) {
    const dx = px[t] - cx[0], dy = py[t] - cy[0];
    d2[t] = dx * dx + dy * dy;
    sum += d2[t];
  }
  let chosen = 1;
  for (; chosen < k; chosen++) {
    if (sum <= 0) break; // all remaining points coincide with existing centres
    let target = random() * sum;
    let pick = m - 1;
    for (let t = 0; t < m; t++) {
      target -= d2[t];
      if (target <= 0) { pick = t; break; }
    }
    cx[chosen] = px[pick]; cy[chosen] = py[pick];
    sum = 0;
    for (let t = 0; t < m; t++) {
      const dx = px[t] - cx[chosen], dy = py[t] - cy[chosen];
      const dd = dx * dx + dy * dy;
      if (dd < d2[t]) d2[t] = dd;
      sum += d2[t];
    }
  }
  k = chosen;

  // Lloyd iterations.
  const sx = new Float64Array(k), sy = new Float64Array(k), cnt = new Int32Array(k);
  labels.fill(-1);
  for (let iter = 0; iter < 60; iter++) {
    let changed = 0;
    for (let t = 0; t < m; t++) {
      let best = 0, bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const dx = px[t] - cx[c], dy = py[t] - cy[c];
        const dd = dx * dx + dy * dy;
        if (dd < bestD) { bestD = dd; best = c; }
      }
      if (labels[t] !== best) { labels[t] = best; changed++; }
    }
    if (changed === 0) break;
    sx.fill(0); sy.fill(0); cnt.fill(0);
    for (let t = 0; t < m; t++) {
      const c = labels[t];
      sx[c] += px[t]; sy[c] += py[t]; cnt[c]++;
    }
    for (let c = 0; c < k; c++) {
      if (cnt[c] > 0) { cx[c] = sx[c] / cnt[c]; cy[c] = sy[c] / cnt[c]; }
    }
  }

  // Compact away empty clusters.
  const remap = new Int32Array(k).fill(-1);
  let next = 0;
  for (let t = 0; t < m; t++) {
    const c = labels[t];
    if (remap[c] < 0) remap[c] = next++;
  }
  // Keep a stable order by first appearance; relabel.
  for (let t = 0; t < m; t++) labels[t] = remap[labels[t]];
  return { labels, k: next };
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/** Coarse regions then fine places inside each. Returns per-point cluster indices into `clusters`. */
function clusterLayout(xy, n, random) {
  const coarseOf = new Int32Array(n);
  const fineOf = new Int32Array(n);
  const all = new Int32Array(n);
  for (let i = 0; i < n; i++) all[i] = i;

  let kCoarse = clamp(Math.round(Math.sqrt(n / 40)), 3, 14);
  kCoarse = Math.max(1, Math.min(kCoarse, Math.floor(n / 2) || 1));
  const coarseRes = kmeans2d(xy, all, kCoarse, random);
  const C = coarseRes.k;
  const regionMembers = Array.from({ length: C }, () => []);
  for (let i = 0; i < n; i++) {
    coarseOf[i] = coarseRes.labels[i];
    regionMembers[coarseRes.labels[i]].push(i);
  }

  // Order regions by size so the biggest ones get first pick of labels and low ids.
  const regionOrder = Array.from({ length: C }, (_, c) => c).sort((a, b) => regionMembers[b].length - regionMembers[a].length);
  const regionRank = new Int32Array(C);
  regionOrder.forEach((c, r) => { regionRank[c] = r; });
  for (let i = 0; i < n; i++) coarseOf[i] = regionRank[coarseOf[i]];
  const regions = regionOrder.map((c) => Int32Array.from(regionMembers[c]));

  let totalFine = clamp(Math.round(n / 60), 6, 400);
  totalFine = Math.min(totalFine, Math.max(1, Math.floor(n / 3)));

  const fineLists = []; // per fine cluster: { parent, members }
  for (let r = 0; r < C; r++) {
    const members = regions[r];
    const size = members.length;
    let kf = Math.max(1, Math.round(size * totalFine / n));
    kf = Math.min(kf, Math.max(1, Math.floor(size / 3)));
    const res = kmeans2d(xy, members, kf, random);
    const lists = Array.from({ length: res.k }, () => []);
    for (let t = 0; t < size; t++) lists[res.labels[t]].push(members[t]);
    lists.sort((a, b) => b.length - a.length);
    for (const list of lists) fineLists.push({ parent: r, members: Int32Array.from(list) });
  }

  const clusters = [];
  const memberLists = [];
  for (let r = 0; r < C; r++) {
    clusters.push({ id: r, level: 0, parent: null, label: '', terms: [], x: 0, y: 0, size: regions[r].length, radius: 0 });
    memberLists.push(regions[r]);
  }
  for (const f of fineLists) {
    const id = clusters.length;
    clusters.push({ id, level: 1, parent: f.parent, label: '', terms: [], x: 0, y: 0, size: f.members.length, radius: 0 });
    memberLists.push(f.members);
    for (let t = 0; t < f.members.length; t++) fineOf[f.members[t]] = id;
  }
  return { clusters, memberLists, coarseOf, fineOf, C };
}

/** x,y = member nearest the centroid (so a label sits on real ink), radius = 80th percentile distance. */
function clusterGeometry(cluster, members, xy, keepCentre) {
  const m = members.length;
  cluster.size = m;
  if (m === 0) { cluster.radius = 0; return; }
  if (!keepCentre) {
    let sx = 0, sy = 0;
    for (let t = 0; t < m; t++) { sx += xy[2 * members[t]]; sy += xy[2 * members[t] + 1]; }
    const mx = sx / m, my = sy / m;
    let best = members[0], bestD = Infinity;
    for (let t = 0; t < m; t++) {
      const p = members[t];
      const dx = xy[2 * p] - mx, dy = xy[2 * p + 1] - my;
      const dd = dx * dx + dy * dy;
      if (dd < bestD) { bestD = dd; best = p; }
    }
    cluster.x = xy[2 * best];
    cluster.y = xy[2 * best + 1];
  }
  const dist = new Float32Array(m);
  for (let t = 0; t < m; t++) {
    const p = members[t];
    dist[t] = Math.hypot(xy[2 * p] - cluster.x, xy[2 * p + 1] - cluster.y);
  }
  dist.sort();
  cluster.radius = dist[Math.min(m - 1, Math.floor(0.8 * (m - 1)))];
}

function finishLayout({ n, xy, knn, k, texts, random, full }) {
  progress('regions', 0);
  const { clusters, memberLists, coarseOf, fineOf, C } = clusterLayout(xy, n, random);
  for (let c = 0; c < clusters.length; c++) clusterGeometry(clusters[c], memberLists[c], xy, false);
  progress('regions', 1);
  progress('labels', 0);
  labelClusters(texts, n, clusters, memberLists, coarseOf, C);
  progress('labels', 1);
  return { n, xy, fine: fineOf, coarse: coarseOf, clusters, knn, k, full, version: 1 };
}

/* ------------------------------------------------------------------ labels (c-TF-IDF) */

const STOPWORDS = new Set((
  // Function words
  'a about above across after afterwards again against all almost alone along already also although always am among amongst ' +
  'an and another any anybody anyhow anyone anything anyway anywhere are around as at back be became because become becomes ' +
  'becoming been before beforehand behind being below beside besides between beyond both but by can cannot could did do does ' +
  'doing done down during each either else elsewhere enough etc even ever every everybody everyone everything everywhere ' +
  'except few for former formerly from further furthermore had has have having he hence her here hereafter hereby herein ' +
  'hereupon hers herself him himself his how however i if in indeed into is it its itself just last latter latterly least less ' +
  'let lest like likewise made mainly make makes making many may me meanwhile might mine more moreover most mostly much must my ' +
  'myself namely neither never nevertheless next no nobody none noone nor not nothing now nowhere of off often on once only onto ' +
  'or other others otherwise our ours ourselves out over own per perhaps please quite rather really same seem seemed seeming ' +
  'seems several she should since so some somebody somehow someone something sometime sometimes somewhat somewhere still such ' +
  'than that the their theirs them themselves then thence there thereafter thereby therefore therein thereof thereupon these ' +
  'they this those though through throughout thru thus to together too toward towards under unless until unto up upon us very ' +
  'via was we well were what whatever when whence whenever where whereafter whereas whereby wherein whereupon wherever whether ' +
  'which while whither who whoever whole whom whose why will with within without would yet you your yours yourself yourselves ' +
  // Archaic and formal function words (old books, legal and political prose)
  'hath doth thee thou thy thine shall shalt ye unto wherefore whilst amongst albeit viz ' +
  // Contraction leftovers once apostrophes are split
  'don doesn didn isn aren wasn weren hasn haven hadn won wouldn shouldn couldn mustn ain ll ve re ' +
  // Generic verbs, adverbs and adjectives that never characterise a topic
  'able across actually add added adding almost already among another anything appear appears around ask asked become began ' +
  'begin best better big came certain certainly clear clearly come comes coming consider considered could day days described ' +
  'different does done due early easily either end enough especially example examples far find finds found general generally ' +
  'get gets getting give given gives giving go goes going gone good got great greater greatest group high however important ' +
  'include included includes including indeed instance keep kind kinds know known knows large largely later least left less ' +
  'likely little long look looked looking lot lots low main major make many matter mean means meant might mostly much near ' +
  'nearly necessary need needed needs new no non nor note noted number numbers obviously old one ones open order others ' +
  'particular particularly people perhaps place possible present probably put rather read real really reason regard regarding ' +
  'related respect result said same saw say saying says see seeing seem seems seen set shall show showed shown shows side ' +
  'significant similar simply since small something soon specific still sure take taken takes taking tell tells term terms ' +
  'thing things think thought three time times today told took true try trying turn turned two type types upon use used useful ' +
  'uses using usually various want wanted wants way ways went whose wide work would yes yet ' +
  // Discourse words: argument scaffolding rather than subject matter
  'ought hold holds held prove proves proved evident evidently deserve deserves persuaded secondly thirdly lastly firstly ' +
  'finally vide shew shewn shewing respecting render rendered renders rendering afford afforded affords following follows ' +
  'followed follow doubt doubts question questions answer answers interesting notice noticed approve approved suppose ' +
  'supposed supposing perceive perceived contend imagine imagined affirm hear heard seek sought examine examined ascertain ' +
  'ascertained readily properly merely wholly entirely truly greatly highly fully hardly scarcely surely accordingly ' +
  'consequently undoubtedly unquestionably regard regards view views manner degree degrees instance instances circumstance ' +
  'circumstances consideration considerations object objects purpose purposes effect effects course occasion sort case cases ' +
  'reasons point points sense idea ideas part parts sides account nay aught naught oft ere tis twas whereof thereto hitherto ' +
  'yes okay ok etc ' +
  // Counting and ordinals
  'first second third fourth fifth sixth seventh eighth ninth tenth one two three four five six seven eight nine ten eleven ' +
  'twelve twenty thirty forty fifty hundred thousand million billion once twice ' +
  // Document furniture (PDFs, papers, books)
  'page pages chapter chapters section sections figure figures fig table tables vol volume pp ibid op cit et al eds ed edition ' +
  'press university journal doi http https www com org html pdf isbn copyright rights reserved abstract introduction conclusion ' +
  'appendix references reference cited see also note notes footnote preface contents index online available accessed retrieved'
).split(/\s+/).filter(Boolean));

function isRomanNumeral(w) {
  return w.length <= 6 && /^(?=[mdclxvi])m{0,3}(c[md]|d?c{0,3})(x[cl]|l?x{0,3})(i[xv]|v?i{0,3})$/.test(w);
}

/** Light plural folding so "state" and "states" count together; the display form is the most frequent spelling. */
function stemKey(w) {
  const L = w.length;
  if (L > 3 && w.charCodeAt(L - 1) === 115) { // ends in s
    if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.endsWith('sses')) return w.slice(0, -2);
    const prev = w.charCodeAt(L - 2);
    // keep -ss, -us, -is, -ys endings (process, census, analysis, always-like words)
    if (prev === 115 || prev === 117 || prev === 105 || prev === 121) return w;
    return w.slice(0, -1);
  }
  return w;
}

const WORD_RE = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;

/**
 * Tokenise all passages into one flat sequence of term ids. A -1 marks a break (stopword, punctuation,
 * short or junk token), so adjacent ids are genuine two-word phrases for bigrams.
 */
function tokenizeAll(texts, n) {
  const vocab = new Map();
  const bestSurface = [];
  const bestCount = [];
  const surfaceCount = new Map();
  let seq = new Int32Array(Math.max(1024, n * 64));
  let len = 0;
  const offsets = new Int32Array(n + 1);
  const push = (v) => {
    if (len === seq.length) {
      const grown = new Int32Array(seq.length * 2);
      grown.set(seq);
      seq = grown;
    }
    seq[len++] = v;
  };

  for (let p = 0; p < n; p++) {
    offsets[p] = len;
    const text = texts[p] || '';
    WORD_RE.lastIndex = 0;
    let prevEnd = 0;
    let lastWasBreak = true;
    let m;
    while ((m = WORD_RE.exec(text)) !== null) {
      // Anything but spaces or hyphens between two words breaks a phrase.
      if (!lastWasBreak) {
        for (let q = prevEnd; q < m.index; q++) {
          const ch = text.charCodeAt(q);
          if (!(ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 160 || ch === 45 || ch === 8208 || ch === 8209)) {
            push(-1);
            lastWasBreak = true;
            break;
          }
        }
      }
      prevEnd = m.index + m[0].length;

      let w = m[0].toLowerCase();
      if (w.endsWith("'s") || w.endsWith('’s')) w = w.slice(0, -2);
      if (w.length < 3 || w.length > 24 || w.indexOf("'") >= 0 || w.indexOf('’') >= 0 ||
          STOPWORDS.has(w) || isRomanNumeral(w)) {
        if (!lastWasBreak) { push(-1); lastWasBreak = true; }
        continue;
      }
      const key = stemKey(w);
      if (STOPWORDS.has(key)) {
        if (!lastWasBreak) { push(-1); lastWasBreak = true; }
        continue;
      }
      let id = vocab.get(key);
      if (id === undefined) {
        id = vocab.size;
        vocab.set(key, id);
        bestSurface.push(w);
        bestCount.push(0);
      }
      const sc = (surfaceCount.get(w) || 0) + 1;
      surfaceCount.set(w, sc);
      if (sc > bestCount[id]) { bestCount[id] = sc; bestSurface[id] = w; }
      push(id);
      lastWasBreak = false;
    }
    offsets[p + 1] = len;
  }
  offsets[n] = len;
  return { seq, offsets, V: vocab.size, surface: bestSurface };
}

/**
 * Place names should be nouns. Without a tagger, word shape is a decent proxy: adverbs (-ly) and
 * participles (-ed, -ing) rarely name a topic, so they are down-weighted rather than banned
 * ("assembly", "building" and "united" can still win when they are clearly the subject).
 */
function shapePenalty(w) {
  if (w.length > 5 && w.endsWith('ly')) return 0.4;
  if (w.length > 6 && w.endsWith('ing')) return 0.7;
  if (w.length > 5 && w.endsWith('ed')) return 0.6;
  return 1;
}

function titleCase(phrase) {
  return phrase.split(' ').map((w) => (w ? w.charAt(0).toLocaleUpperCase() + w.slice(1) : w)).join(' ');
}

/**
 * Label every cluster with class-based TF-IDF. Counts are passage presence (a word repeated in one
 * passage counts once), so one long passage cannot dominate a place's name.
 * Coarse clusters are indices 0..C-1 and `coarseOf` maps each passage to one of them.
 */
function labelClusters(texts, n, clusters, memberLists, coarseOf, C) {
  const tok = tokenizeAll(texts, n);
  const { seq, offsets, V } = tok;
  const nClusters = clusters.length;
  const F = nClusters - C;
  progress('labels', 0.3);

  const stamp = new Int32Array(Math.max(1, V)).fill(-1);
  const counts = new Int32Array(Math.max(1, V));
  const touched = new Int32Array(Math.max(1, V));

  // Corpus-wide passage frequency of each word.
  const total = new Int32Array(Math.max(1, V));
  for (let p = 0; p < n; p++) {
    for (let q = offsets[p]; q < offsets[p + 1]; q++) {
      const id = seq[q];
      if (id < 0 || stamp[id] === p) continue;
      stamp[id] = p;
      total[id]++;
    }
  }

  const bigramMin = (size) => (size < 10 ? 2 : 3);
  const support = (size) => (size < 8 ? 1 : clamp(Math.round(size * 0.03), 2, 8));

  // Pass 1: candidate bigrams from each fine place (bounded memory: one small map per place).
  const candIndex = new Map(); // key a*V+b -> candidate index
  const candA = [], candB = [];
  const fineBigrams = new Array(nClusters); // per fine cluster: [candIdx, count, candIdx, count, ...]
  for (let c = C; c < nClusters; c++) {
    const members = memberLists[c];
    const local = new Map();
    for (let t = 0; t < members.length; t++) {
      const p = members[t];
      const seen = new Set();
      for (let q = offsets[p]; q < offsets[p + 1] - 1; q++) {
        const a = seq[q], b = seq[q + 1];
        if (a < 0 || b < 0 || a === b) continue;
        const key = a * V + b;
        if (seen.has(key)) continue;
        seen.add(key);
        local.set(key, (local.get(key) || 0) + 1);
      }
    }
    const minCount = Math.max(bigramMin(members.length), support(members.length));
    const list = [];
    for (const [key, count] of local) {
      if (count < minCount) continue;
      let ci = candIndex.get(key);
      if (ci === undefined) {
        ci = candA.length;
        candIndex.set(key, ci);
        candA.push(Math.floor(key / V));
        candB.push(key % V);
      }
      list.push(ci, count);
    }
    fineBigrams[c] = list;
  }
  progress('labels', 0.5);

  // Global and per-region presence counts for the candidate bigrams.
  const nCand = candA.length;
  const candTotal = new Int32Array(Math.max(1, nCand));
  const candRegion = new Int32Array(Math.max(1, nCand * C));
  const candStamp = new Int32Array(Math.max(1, nCand)).fill(-1);
  if (nCand > 0) {
    for (let p = 0; p < n; p++) {
      const region = coarseOf[p];
      for (let q = offsets[p]; q < offsets[p + 1] - 1; q++) {
        const a = seq[q], b = seq[q + 1];
        if (a < 0 || b < 0 || a === b) continue;
        const ci = candIndex.get(a * V + b);
        if (ci === undefined || candStamp[ci] === p) continue;
        candStamp[ci] = p;
        candTotal[ci]++;
        candRegion[ci * C + region]++;
      }
    }
  }
  progress('labels', 0.65);

  const termText = (code) => (code < V ? tok.surface[code] : `${tok.surface[candA[code - V]]} ${tok.surface[candB[code - V]]}`);
  const isBigram = (code) => code >= V;
  const wordsOf = (code) => (code < V ? [code] : [candA[code - V], candB[code - V]]);

  // Rank terms for one cluster; returns deduplicated [{code, score}] best first.
  const rankCluster = (c) => {
    const members = memberLists[c];
    const size = members.length;
    if (size === 0) return [];
    const isCoarse = c < C;
    const avg = n / (isCoarse ? C : Math.max(1, F));
    const minSup = support(size);

    let nt = 0;
    for (let t = 0; t < size; t++) {
      const p = members[t];
      for (let q = offsets[p]; q < offsets[p + 1]; q++) {
        const id = seq[q];
        if (id < 0 || stamp[id] === p) continue;
        stamp[id] = p;
        if (counts[id] === 0) touched[nt++] = id;
        counts[id]++;
      }
    }
    const scored = [];
    for (let t = 0; t < nt; t++) {
      const id = touched[t];
      const cnt = counts[id];
      counts[id] = 0;
      if (cnt < minSup) continue;
      scored.push({ code: id, score: (cnt / size) * Math.log(1 + avg / total[id]) * shapePenalty(tok.surface[id]) });
    }
    // Bigrams are more specific than single words, so they get a small bonus; an adverb-led phrase does not.
    const bigramScore = (ci, cnt) => 1.2 * (cnt / size) * Math.log(1 + avg / Math.max(1, candTotal[ci])) *
      (tok.surface[candA[ci]].endsWith('ly') ? 0.5 : 1);
    const minBigram = Math.max(bigramMin(size), minSup);
    if (isCoarse) {
      for (let ci = 0; ci < nCand; ci++) {
        const cnt = candRegion[ci * C + c];
        if (cnt >= minBigram) scored.push({ code: V + ci, score: bigramScore(ci, cnt) });
      }
    } else {
      const list = fineBigrams[c] || [];
      for (let t = 0; t < list.length; t += 2) scored.push({ code: V + list[t], score: bigramScore(list[t], list[t + 1]) });
    }
    scored.sort((a, b) => b.score - a.score);

    // Deduplicate overlapping terms: a strong bigram replaces the unigrams it contains.
    const chosen = [];
    const limit = Math.min(scored.length, 80);
    for (let s = 0; s < limit && chosen.length < 12; s++) {
      const cand = scored[s];
      const words = wordsOf(cand.code);
      const overlaps = [];
      for (let u = 0; u < chosen.length; u++) {
        const cw = wordsOf(chosen[u].code);
        if (cw.some((w) => words.includes(w))) overlaps.push(u);
      }
      if (overlaps.length === 0) {
        chosen.push(cand);
      } else if (isBigram(cand.code) && overlaps.every((u) => !isBigram(chosen[u].code))) {
        const bestOverlap = Math.max(...overlaps.map((u) => chosen[u].score));
        if (cand.score >= 0.5 * bestOverlap) {
          const keepAt = overlaps[0];
          chosen[keepAt] = { code: cand.code, score: Math.max(cand.score, chosen[keepAt].score) };
          for (let r = overlaps.length - 1; r >= 1; r--) chosen.splice(overlaps[r], 1);
        }
      }
    }
    return chosen;
  };

  const ranked = new Array(nClusters);
  for (let c = 0; c < nClusters; c++) {
    // Each passage is in exactly one cluster per level, so the per-passage stamp is reset once per level.
    if (c === 0 || c === C) stamp.fill(-1);
    ranked[c] = rankCluster(c);
    clusters[c].terms = ranked[c].slice(0, 8).map((t) => termText(t.code));
    if ((c & 15) === 0) progress('labels', 0.65 + 0.3 * (c + 1) / nClusters);
  }

  // Candidate labels in order of preference.
  const coarseOptions = (list) => {
    const out = [];
    if (list.length === 0) return out;
    const [t0, t1, t2] = list;
    if (isBigram(t0.code)) out.push(termText(t0.code));
    else if (t1 && !isBigram(t1.code)) out.push(`${termText(t0.code)} & ${termText(t1.code)}`);
    out.push(termText(t0.code));
    if (t2 && !isBigram(t0.code) && !isBigram(t2.code)) out.push(`${termText(t0.code)} & ${termText(t2.code)}`);
    if (t1 && t2 && !isBigram(t1.code) && !isBigram(t2.code)) out.push(`${termText(t1.code)} & ${termText(t2.code)}`);
    for (let i = 1; i < list.length; i++) out.push(termText(list[i].code));
    return out;
  };
  const fineOptions = (list) => {
    const out = [];
    if (list.length === 0) return out;
    const [t0, t1] = list;
    if (t1 && !isBigram(t0.code) && !isBigram(t1.code) && t1.score >= 0.8 * t0.score) {
      out.push(`${termText(t0.code)} & ${termText(t1.code)}`);
    }
    for (let i = 0; i < list.length; i++) out.push(termText(list[i].code));
    return out;
  };

  const pickLabel = (options, used, fallback, preferAvoid) => {
    // First choice: a name no other place uses anywhere; then one unique among siblings.
    if (preferAvoid) {
      for (const opt of options) {
        const label = titleCase(opt);
        const key = label.toLowerCase();
        if (!used.has(key) && !preferAvoid.has(key)) return label;
      }
    }
    for (const opt of options) {
      const label = titleCase(opt);
      if (!used.has(label.toLowerCase())) return label;
    }
    let label = fallback;
    for (let i = 2; used.has(label.toLowerCase()); i++) label = `${fallback} ${i}`;
    return label;
  };

  // Regions: biggest first; all regions are siblings.
  const usedCoarse = new Set();
  const coarseIds = [];
  for (let c = 0; c < C; c++) coarseIds.push(c);
  coarseIds.sort((a, b) => clusters[b].size - clusters[a].size);
  for (const c of coarseIds) {
    const label = pickLabel(coarseOptions(ranked[c]), usedCoarse, 'Uncharted');
    clusters[c].label = label;
    usedCoarse.add(label.toLowerCase());
  }

  // Places: unique among siblings, and never just repeating their region's name.
  const usedByParent = new Map();
  const usedFineAnywhere = new Set(usedCoarse);
  const fineIds = [];
  for (let c = C; c < nClusters; c++) fineIds.push(c);
  fineIds.sort((a, b) => clusters[b].size - clusters[a].size);
  for (const c of fineIds) {
    const parent = clusters[c].parent;
    if (!usedByParent.has(parent)) {
      const used = new Set();
      if (parent !== null && clusters[parent]) used.add(clusters[parent].label.toLowerCase());
      usedByParent.set(parent, used);
    }
    const used = usedByParent.get(parent);
    const label = pickLabel(fineOptions(ranked[c]), used, 'Uncharted', usedFineAnywhere);
    clusters[c].label = label;
    used.add(label.toLowerCase());
    usedFineAnywhere.add(label.toLowerCase());
  }
}

/* ------------------------------------------------------------------ incremental placement */

function placeNewLayout(msg) {
  validateInput(msg);
  const { n, dims, texts, prev } = msg;
  if (!prev || !Number.isInteger(prev.n) || !prev.xy || prev.xy.length < 2 * prev.n) {
    throw new Error('There is no existing map to add to. Re-map the corpus.');
  }
  const n0 = prev.n;
  if (n0 > n) throw new Error('The existing map has more passages than the corpus. Re-map the corpus.');
  const hasFine = Array.isArray(prev.clusters) && prev.clusters.some((c) => c.level === 1);
  // Too little to anchor on: a full layout is cheap and better.
  // A previous layout with missing or short arrays (e.g. from an older or damaged file) cannot be extended safely.
  const intact = hasFine && prev.fine && prev.fine.length >= n0 && prev.coarse && prev.coarse.length >= n0 &&
    prev.knn && Number.isInteger(prev.k) && prev.k > 0 && prev.knn.length >= n0 * prev.k &&
    Array.from(prev.fine.subarray ? prev.fine.subarray(0, n0) : prev.fine.slice(0, n0))
      .every((f) => prev.clusters[f] && prev.clusters[f].level === 1);
  if (n0 < 50 || !hasFine || !intact) return fullLayout(msg);

  const X = msg.vectors.length === n * dims ? msg.vectors : msg.vectors.slice(0, n * dims);
  normalizeRows(X, n, dims);
  const k = prev.k;
  const m = n - n0;
  progress('neighbours', 0);

  const xy = new Float32Array(2 * n);
  xy.set(prev.xy.subarray(0, 2 * n0));
  const fine = new Int32Array(n);
  fine.set(prev.fine.subarray(0, n0));
  const coarse = new Int32Array(n);
  coarse.set(prev.coarse.subarray(0, n0));
  const knn = new Int32Array(n * k).fill(-1);
  knn.set(prev.knn.subarray(0, n0 * k));
  const clusters = prev.clusters.map((c) => ({ ...c, terms: Array.isArray(c.terms) ? c.terms.slice() : [] }));

  // Fine-place centroids in embedding space: probe the closest places instead of scanning every passage.
  const fineIds = [];
  const slotOf = new Map();
  clusters.forEach((c, idx) => { if (c.level === 1) { slotOf.set(idx, fineIds.length); fineIds.push(idx); } });
  const S = fineIds.length;
  const centroids = new Float32Array(S * dims);
  const slotMembers = Array.from({ length: S }, () => []);
  for (let i = 0; i < n0; i++) {
    const slot = slotOf.get(fine[i]);
    if (slot === undefined) continue;
    slotMembers[slot].push(i);
    const o = i * dims, oc = slot * dims;
    for (let j = 0; j < dims; j++) centroids[oc + j] += X[o + j];
  }
  normalizeRows(centroids, S, dims);
  const slotLists = slotMembers.map((list) => Int32Array.from(list));

  const PROBES = Math.min(S, 8);
  const OLD_K = 8;
  const includeNewNew = m <= 2000;
  const probeIdx = new Int32Array(PROBES), probeSim = new Float32Array(PROBES);
  const topIdx = new Int32Array(k), topSim = new Float32Array(k);
  const oldIdx = new Int32Array(OLD_K), oldSim = new Float32Array(OLD_K);
  const rowSimCache = new Map();

  const rowSims = (j) => {
    let sims = rowSimCache.get(j);
    if (!sims) {
      sims = new Float32Array(k).fill(-Infinity);
      // Re-sort the row by similarity so insertion can keep it ordered.
      const ids = [];
      for (let t = 0; t < k; t++) {
        const nb = knn[j * k + t];
        if (nb >= 0) ids.push([nb, dotRows(X, j, X, nb, dims)]);
      }
      ids.sort((a, b) => b[1] - a[1]);
      for (let t = 0; t < k; t++) {
        knn[j * k + t] = t < ids.length ? ids[t][0] : -1;
        sims[t] = t < ids.length ? ids[t][1] : -Infinity;
      }
      rowSimCache.set(j, sims);
    }
    return sims;
  };

  for (let i = n0; i < n; i++) {
    probeIdx.fill(-1); probeSim.fill(-Infinity);
    for (let s = 0; s < S; s++) insertTop(probeIdx, probeSim, 0, PROBES, s, dotRows(X, i, centroids, s, dims));

    topIdx.fill(-1); topSim.fill(-Infinity);
    oldIdx.fill(-1); oldSim.fill(-Infinity);
    for (let pi = 0; pi < PROBES; pi++) {
      const slot = probeIdx[pi];
      if (slot < 0) continue;
      const list = slotLists[slot];
      for (let t = 0; t < list.length; t++) {
        const j = list[t];
        const s = dotRows(X, i, X, j, dims);
        insertTop(topIdx, topSim, 0, k, j, s);
        insertTop(oldIdx, oldSim, 0, OLD_K, j, s);
      }
    }
    if (includeNewNew) {
      for (let j = n0; j < n; j++) {
        if (j !== i) insertTop(topIdx, topSim, 0, k, j, dotRows(X, i, X, j, dims));
      }
    }
    for (let t = 0; t < k; t++) knn[i * k + t] = topIdx[t];

    // Let existing passages gain the newcomer as a neighbour when it is closer than their current ones.
    for (let t = 0; t < k; t++) {
      const j = topIdx[t];
      if (j < 0 || j >= n0) continue;
      const sims = rowSims(j);
      if (topSim[t] > sims[k - 1]) {
        const row = knn.subarray(j * k, (j + 1) * k);
        insertTop(row, sims, 0, k, i, topSim[t]);
      }
    }

    // Position: similarity-weighted mean of the closest existing passages, plus a small deterministic jitter.
    let wsum = 0, px = 0, py = 0;
    const best = oldSim[0];
    const weights = new Float64Array(OLD_K);
    for (let t = 0; t < OLD_K; t++) {
      const j = oldIdx[t];
      if (j < 0) continue;
      const w = Math.exp((oldSim[t] - best) / 0.05);
      weights[t] = w;
      wsum += w;
      px += w * xy[2 * j];
      py += w * xy[2 * j + 1];
    }
    if (wsum > 0) { px /= wsum; py /= wsum; }
    let spread = 0;
    for (let t = 0; t < OLD_K; t++) {
      const j = oldIdx[t];
      if (j < 0) continue;
      spread += weights[t] * ((xy[2 * j] - px) ** 2 + (xy[2 * j + 1] - py) ** 2);
    }
    spread = wsum > 0 ? Math.sqrt(spread / wsum) : 0;
    const jr = mulberry32(Math.imul(i + 1, 2654435761));
    const radius = (Math.min(0.3 * spread, 0.02) + 0.002) * Math.sqrt(jr());
    const angle = jr() * Math.PI * 2;
    xy[2 * i] = px + radius * Math.cos(angle);
    xy[2 * i + 1] = py + radius * Math.sin(angle);

    // Cluster membership: weighted vote of those neighbours' places.
    const votes = new Map();
    for (let t = 0; t < OLD_K; t++) {
      const j = oldIdx[t];
      if (j < 0) continue;
      votes.set(fine[j], (votes.get(fine[j]) || 0) + weights[t]);
    }
    let bestFine = fineIds[probeIdx[0]] ?? fineIds[0], bestVote = -1;
    for (const [f, v] of votes) if (v > bestVote) { bestVote = v; bestFine = f; }
    fine[i] = bestFine;
    const parent = clusters[bestFine].parent;
    coarse[i] = parent === null || parent === undefined ? 0 : parent;

    if (((i - n0) & 63) === 0) progress('neighbours', m ? (i - n0 + 1) / m : 1);
  }
  progress('neighbours', 1);

  // Sizes and extents change; label positions stay put so the map does not shift under the reader.
  const memberArrays = Array.from({ length: clusters.length }, () => []);
  for (let i = 0; i < n; i++) {
    if (memberArrays[coarse[i]]) memberArrays[coarse[i]].push(i);
    if (memberArrays[fine[i]]) memberArrays[fine[i]].push(i);
  }
  const memberLists = memberArrays.map((a) => Int32Array.from(a));
  for (let c = 0; c < clusters.length; c++) clusterGeometry(clusters[c], memberLists[c], xy, true);

  const C = clusters.reduce((acc, c) => acc + (c.level === 0 ? 1 : 0), 0);
  progress('labels', 0);
  labelClusters(texts, n, clusters, memberLists, coarse, C);
  progress('labels', 1);

  return { n, xy, fine, coarse, clusters, knn, k, full: false, version: 1 };
}
