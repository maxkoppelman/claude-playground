/*
 * Corpus connections: which documents overlap most, read off the passage kNN graph.
 * Pure functions, no DOM.
 */

const MAX_PAIRS = 200;
const EXAMPLES = 3;

/**
 * documentOverlap({ knn, k, docIndex, nDocs, vectors, dims })
 *   knn: Int32Array(n*k), -1 padded; docIndex: Int32Array(n), document number per passage.
 * Returns up to 200 pairs sorted by score (desc):
 *   { a, b (a < b), score 0..1, links, examples: [[passageA, passageB, cosine], ...] (best 3) }
 * links  = distinct passage pairs joined by a kNN edge in either direction (a mutual edge counts once).
 * score  = links / (min(|a|, |b|) * k), capped at 1: 1 means every passage of the smaller document
 *          has all its neighbours in the other document.
 * Only pairs with links >= 2 are included.
 */
export function documentOverlap({ knn, k, docIndex, nDocs, vectors, dims } = {}) {
  if (!knn || !k || !docIndex) return [];
  const n = Math.min(docIndex.length, Math.floor(knn.length / k));
  if (!nDocs) {
    nDocs = 0;
    for (let i = 0; i < n; i++) if (docIndex[i] + 1 > nDocs) nDocs = docIndex[i] + 1;
  }
  const sizes = new Int32Array(nDocs);
  for (let i = 0; i < n; i++) {
    const d = docIndex[i];
    if (d >= 0 && d < nDocs) sizes[d]++;
  }
  const haveVectors = !!(vectors && dims && vectors.length >= n * dims);

  const pairs = new Map(); // key a*nDocs+b -> record
  for (let i = 0; i < n; i++) {
    const di = docIndex[i];
    if (di < 0 || di >= nDocs) continue;
    const oi = i * k;
    for (let t = 0; t < k; t++) {
      const j = knn[oi + t];
      if (j < 0 || j >= n || j === i) continue;
      const dj = docIndex[j];
      if (dj === di || dj < 0 || dj >= nDocs) continue;
      // A mutual edge i<->j is counted once, from its smaller end.
      if (j < i && rowHas(knn, j * k, k, i)) continue;

      const a = di < dj ? di : dj;
      const b = di < dj ? dj : di;
      const key = a * nDocs + b;
      let rec = pairs.get(key);
      if (!rec) {
        rec = { a, b, links: 0, examples: [] };
        pairs.set(key, rec);
      }
      rec.links++;
      const pa = di === a ? i : j;
      const pb = di === a ? j : i;
      const cos = haveVectors ? dot(vectors, pa, pb, dims) : 0;
      addExample(rec.examples, pa, pb, cos);
    }
  }

  const out = [];
  for (const rec of pairs.values()) {
    if (rec.links < 2) continue;
    const smaller = Math.min(sizes[rec.a], sizes[rec.b]);
    const score = smaller > 0 ? Math.min(1, rec.links / (smaller * k)) : 0;
    out.push({ a: rec.a, b: rec.b, score, links: rec.links, examples: rec.examples });
  }
  out.sort((x, y) => y.score - x.score || y.links - x.links || x.a - y.a || x.b - y.b);
  return out.length > MAX_PAIRS ? out.slice(0, MAX_PAIRS) : out;
}

/** Documents that overlap most with `docNumber`, best first. */
export function closestDocuments(docNumber, pairs) {
  const out = [];
  if (!pairs) return out;
  for (const p of pairs) {
    if (p.a === docNumber) out.push({ doc: p.b, score: p.score });
    else if (p.b === docNumber) out.push({ doc: p.a, score: p.score });
  }
  out.sort((x, y) => y.score - x.score);
  return out;
}

function rowHas(knn, offset, k, value) {
  for (let t = 0; t < k; t++) if (knn[offset + t] === value) return true;
  return false;
}

function dot(vectors, i, j, dims) {
  const oi = i * dims, oj = j * dims;
  let s = 0;
  for (let t = 0; t < dims; t++) s += vectors[oi + t] * vectors[oj + t];
  return s;
}

/** Keep the best EXAMPLES passage pairs by cosine, without repeating a passage on either side. */
function addExample(examples, pa, pb, cos) {
  const conflicts = examples.filter((e) => e[0] === pa || e[1] === pb);
  if (conflicts.some((e) => (e[0] === pa && e[1] === pb) || cos <= e[2])) return;
  // Same passage(s), better partner: drop every example that shares either side.
  for (let t = examples.length - 1; t >= 0; t--) if (examples[t][0] === pa || examples[t][1] === pb) examples.splice(t, 1);
  if (examples.length < EXAMPLES) {
    examples.push([pa, pb, cos]);
    examples.sort((x, y) => y[2] - x[2]);
  } else if (cos > examples[EXAMPLES - 1][2]) {
    examples[EXAMPLES - 1] = [pa, pb, cos];
    examples.sort((x, y) => y[2] - x[2]);
  }
}
