// Shared vocabulary between two documents, for the Connections view.
// Per-document term counts are built once (lazily) and scored with a simple TF-IDF so that
// the words shown are the ones both documents lean on, not words every document uses.

const STOP = new Set(`a about above after again against all almost alone along already also although always am among an and another any
anyone anything are around as at away back be became because become been before being below between both but by came can cannot could
did do does doing done down during each either else enough even ever every few find first for from further get give given go going gone got
had has have having he her here hers herself him himself his how however i if in indeed into is it its itself just keep know known last least
less let like likely made make many may me might mine more most mostly much must my myself near need neither never new next no nor not nothing
now of off often on once one only onto or other others otherwise our ours ourselves out over own part per perhaps put rather really said same
say says see seem seemed seems several shall she should since so some something sometimes still such take than that the their theirs them
themselves then there therefore these they thing things this those though three through thus to together too toward towards two under unless
until up upon us use used using very via was way we well were what whatever when whenever where whether which while who whole whom whose why
will with within without would yet you your yours yourself yourselves hath doth thee thou thy unto whereas wherein thereof herein every also
page pages chapter section figure table etc`.split(/\s+/));

const WORD = /[\p{L}][\p{L}'’-]{2,}/gu;

export function tokenize(text) {
  const out = [];
  const m = text.toLowerCase().match(WORD);
  if (!m) return out;
  for (let w of m) {
    w = w.replace(/['’]s$/, '').replace(/^[-'’]+|[-'’]+$/g, '');
    if (w.length < 3 || STOP.has(w)) continue;
    out.push(w);
  }
  return out;
}

// passages: array of { text }, docOf: Int32Array, nDocs
export function docTermStats(passages, docOf, nDocs) {
  const tf = Array.from({ length: nDocs }, () => new Map());
  const totals = new Float64Array(nDocs);
  for (let i = 0; i < passages.length; i++) {
    const d = docOf[i];
    if (d < 0) continue;
    const m = tf[d];
    const toks = tokenize(passages[i].text);
    totals[d] += toks.length;
    for (const t of toks) m.set(t, (m.get(t) || 0) + 1);
  }
  const df = new Map();
  for (const m of tf) for (const t of m.keys()) df.set(t, (df.get(t) || 0) + 1);
  return { tf, df, totals, nDocs };
}

export function sharedTerms(stats, a, b, k = 4) {
  const A = stats.tf[a], B = stats.tf[b];
  if (!A || !B) return [];
  const [small, big] = A.size < B.size ? [A, B] : [B, A];
  const ta = stats.totals[a] || 1, tb = stats.totals[b] || 1;
  const scored = [];
  for (const [t, ca] of small) {
    const cb = big.get(t);
    if (!cb) continue;
    const fa = (small === A ? ca : cb) / ta, fb = (small === A ? cb : ca) / tb;
    const idf = Math.log(1 + stats.nDocs / (stats.df.get(t) || 1));
    // The weaker side bounds how "shared" a term really is.
    scored.push([t, Math.min(fa, fb) * idf * Math.min(ca, cb) ** 0.25]);
  }
  scored.sort((x, y) => y[1] - x[1]);
  return scored.slice(0, k).map((s) => s[0]);
}
