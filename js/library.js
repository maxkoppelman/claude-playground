/* Galley library: every document the viewer keeps, with versions and images.
   Storage: this browser (localStorage) always; the viewer's private claude.ai
   store (db: data/users/<id>) when the page is opened signed in, which syncs
   across devices. Images go to the artifact's assets when available.
   Hosted anywhere else, documents stay in this browser; GalleyFolder (below) can
   also keep a copy of them in a folder the viewer chooses. */
(() => {
'use strict';

const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  json(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } }
};
const K = { index: 'galley.v2.index', doc: id => 'galley.v2.doc.' + id, ver: id => 'galley.v2.ver.' + id, last: 'galley.v2.last' };
const MAX_VERSIONS = 30;
const VERSION_EVERY = 10 * 60 * 1000;      // automatic snapshot at most every 10 minutes of editing
const DOC_LIMIT = 240 * 1024;              // stay under the store's 256 KiB document cap

const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const newId = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ── metadata derived from source ── */
const normSrc = s => String(s ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
/** Index of the line that closes the front matter, or -1. Same rule as the typesetter (core.js fmEnd). */
function fmEnd(lines) {
  if (!/^---\s*$/.test(lines[0] || '')) return -1;
  let k = 1; while (k < lines.length && !lines[k].trim()) k++;
  if (k >= lines.length || !/^[A-Za-z][\w-]*:(\s|$)/.test(lines[k])) return -1;
  for (let j = k; j < lines.length; j++) if (/^(---|\.\.\.)\s*$/.test(lines[j])) return j;
  return -1;
}
/** Front matter as the typesetter reads it: comments skipped, YAML lists joined with "; ", outer quotes removed. */
function frontMatter(lines, end) {
  const m = {}; let key = null;
  for (let k = 1; k < end; k++) {
    const ln = lines[k]; if (!ln.trim() || /^\s*#/.test(ln)) continue;
    const r = ln.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (r) { key = r[1].toLowerCase(); let v = r[2].trim(); if (/^[|>][-+]?$/.test(v)) v = ''; m[key] = v; }
    else if (key) { const li = ln.match(/^\s*-\s+(.*)$/); const add = li ? li[1].trim() : ln.trim(); m[key] = m[key] ? m[key] + (li ? '; ' : ' ') + add : add; }
  }
  for (const k in m) m[k] = m[k].replace(/^(["'])([\s\S]*)\1$/, '$2');
  return m;
}
// a few math commands people put in titles, so “$\sqrt{2}$” reads √2 on a card rather than 2
const MATHSYM = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', infty: '∞', times: '×', cdot: '·', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', to: '→', rightarrow: '→', in: '∈', partial: '∂', nabla: '∇', sum: '∑', int: '∫', prod: '∏', ldots: '…', dots: '…', cdots: '⋯', today: '', LaTeX: 'LaTeX', TeX: 'TeX' };
function plainText(s) {
  return (s || '')
    .replace(/\\(?:cite[tp]?|citeauthor|citeyear|nocite|ref|eqref|cref|Cref|autoref|label|index)\*?(?:\[[^\]]*\])?\{[^}]*\}/g, '')
    // spacing commands take a length (\vspace{3.5em}), not words
    .replace(/\\(?:vspace|hspace|vskip|hskip|addvspace|phantom|hphantom|vphantom)\*?\{[^{}]*\}/g, ' ').replace(/\\setlength\{[^{}]*\}\{[^{}]*\}/g, '')
    // single-digit subscripts and superscripts in math read as ω₀ and x²
    .replace(/(?<!\\)\$([^$\n]+)\$/g, (_, t) => '$' + t.replace(/_\{?(\d)\}?(?!\d)/g, (x, d) => '₀₁₂₃₄₅₆₇₈₉'[d]).replace(/\^\{?(\d)\}?(?!\d)/g, (x, d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]) + '$')
    .replace(/---/g, '—').replace(/--/g, '–')
    .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√$1')
    .replace(/\\(?:mathbb|mathbf|mathrm|mathit|mathcal|operatorname|text|textbf|textit|emph|textsc|texttt|underline|section|subsection|chapter|paragraph)\*?\{([^{}]*)\}/g, '$1')
    .replace(/\\([a-zA-Z]+)(?![a-zA-Z])/g, (all, c) => c in MATHSYM ? MATHSYM[c] : '')
    .replace(/\\\\/g, ' ').replace(/\\([&%#_{}$*<>|[\]])/g, '$1').replace(/\\[,;:! ]/g, ' ')
    .replace(/(?<!\\)~/g, ' ').replace(/[*`\\{}^$]/g, '').replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '').replace(/^\s*#+\s*/, '')
    .replace(/[ \t]+/g, ' ').trim();
}
/** Words of running text in a document body: the one count Galley shows (editor, library cards, History).
    Comments, math, code blocks, labels, citations, images and markup aren't words people wrote. */
function countWords(body) {
  const t = String(body)
    .replace(/^%.*$/gm, '').replace(/(```|~~~)[\s\S]*?\1/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ').replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|displaymath)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, ' ')
    .replace(/(?<!\\)\$(?!\s)[^$\n]*?(?<![\s\\])\$(?!\d)/g, ' ').replace(/\\\([\s\S]*?\\\)/g, ' ')
    .replace(/^\s*\\(?:(?:re)?newcommand|DeclareMathOperator|def|usepackage|documentclass|bibliographystyle)\b.*$/gm, ' ')
    .replace(/\\(?:cite[tp]?|citeauthor|citeyear|nocite|ref|eqref|cref|Cref|autoref|label|index|includegraphics|bibliography|begin|end)\*?(?:\[[^\]]*\])*(?:\{[^}]*\})?/g, ' ')
    .replace(/\\[a-zA-Z]+\*?/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)(\{[^}]*\})?/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[-?@[^\]]+\]/g, ' ').replace(/(^|[\s(])-?@[\w:.-]*\w/g, '$1')
    .replace(/\[\^[^\]]+\]:?/g, ' ').replace(/\{[#.][^}]*\}/g, ' ')
    .replace(/^\s*(?::::|\[toc\]|Table:).*$/gim, ' ').replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, ' ')
    .replace(/https?:\/\/\S+/g, ' ');
  return (t.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) || []).length;
}
function wordsOf(src) { const lines = normSrc(src).split('\n'); const j = fmEnd(lines); return countWords((j > 0 ? lines.slice(j + 1) : lines).join('\n')); }
function metaOf(src) {
  src = normSrc(src); const lines = src.split('\n');
  const j = fmEnd(lines); const m = j > 0 ? frontMatter(lines, j) : {};
  const body = (j > 0 ? lines.slice(j + 1) : lines).join('\n');
  let title = plainText(m.title);
  if (!title) { const h = headingTitle(body); title = h ? plainText(h.text) : ''; }
  const text = body.replace(/^%.*$/gm, '').replace(/\$\$[\s\S]*?\$\$/g, ' ').replace(/\\\[[\s\S]*?\\\]/g, ' ').replace(/(```|~~~)[\s\S]*?\1/g, ' ');
  const words = countWords(body);
  const preview = plainText(text
    .replace(/^\s*(#|:::|\||\\begin|\\end|\\(?:re)?newcommand|\\DeclareMathOperator|\\(?:title|author|date|documentclass|usepackage)\b|\\def\\|\\maketitle|\\tableofcontents|\[toc\]|\[@[^\]]*\]:|\[\^[^\]]*\]:|!\[|Table:|-{3,}\s*$|\*{3,}\s*$).*$/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)(\{[^}]*\})?/g, '')
    .replace(/\^\[(?:[^\[\]]|\[[^\]]*\])*\]/g, '').replace(/\[\^[^\]]+\]/g, '')
    .replace(/\[-?@[^\]]+\]/g, '').replace(/(^|[\s(])@[a-z]+:[\w.:-]*\w/g, '$1')
    .replace(/\{[#.-][^}]*\}/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')).replace(/\s+([.,;:!?)])/g, '$1').slice(0, 180);
  const seen = new Set();
  const tags = (m.tags || m.keywords || '').replace(/^\[|\]$/g, '').split(/[,;]/).map(t => t.trim().replace(/^["'#]+|["']+$/g, '').trim())
    .filter(t => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 8);
  // the settings a card thumbnail draws (document style, accent, typeface): "style|accent|font", '' when none is set
  const look = ['style', 'accent', 'font'].map(k => String(m[k] || '').trim().toLowerCase()).join('|').replace(/^\|+$/, '');
  return { title: title || 'Untitled', words, preview, tags, look };
}
/** Where the library takes a title from when the front matter has none: {text, line} or null. A \title{…}
    line in the body is the document's title, as the typesetter reads it; otherwise the first heading. */
function headingTitle(body) {
  const lines = body.split('\n'); let fence = false, head = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^(```|~~~)/.test(l)) { fence = !fence; continue; } if (fence) continue;
    let h = l.match(/^\s*\\title\{(.*)\}\s*$/); if (h && h[1].trim()) return { text: h[1], line: i };
    if (head) continue;
    h = l.match(/^#{1,3}\s+(.+?)\s*(\{[^}]*\})?\s*$/); if (h) { head = { text: h[1], line: i }; continue; }
    h = l.match(/^\\(?:section|chapter)\*?\{(.+)\}/); if (h) head = { text: h[1], line: i };
  }
  return head;
}
/** “Notes” → “Notes (copy)” → “Notes (copy 2)” … */
const copyName = t => { const m = t.match(/^(.*?)\s*\(copy(?:\s+(\d+))?\)$/); return m ? `${m[1]} (copy ${m[2] ? +m[2] + 1 : 2})` : `${t} (copy)`; };
/** Rename a document in its source: the front matter title if there is one, else the heading the title
    came from. A document with neither is returned as it is. */
function retitle(src, make) {
  src = normSrc(src); const lines = src.split('\n'); const j = fmEnd(lines);
  if (j > 0) {
    for (let k = 1; k < j; k++) {
      const r = lines[k].match(/^(title:\s*)(.*?)\s*$/i); if (!r) continue;
      let e = k + 1; if (/^[|>][-+]?$/.test(r[2]) || !r[2]) { while (e < j && /^\s+\S/.test(lines[e])) e++; }
      const old = r[2] && !/^[|>][-+]?$/.test(r[2]) ? r[2] : lines.slice(k + 1, e).map(x => x.trim()).join(' ');
      if (!old.replace(/^(["'])\1$/, '').trim()) break;   // an empty title: the name comes from the body, as on the card
      const q = old.match(/^(["'])([\s\S]*)\1$/);
      lines.splice(k, e - k, r[1] + (q ? q[1] + make(q[2]) + q[1] : make(old)));
      return lines.join('\n');
    }
  }
  const off = j > 0 ? j + 1 : 0; const h = headingTitle(lines.slice(off).join('\n'));
  if (h) { const i = off + h.line; const at = lines[i].indexOf(h.text); lines[i] = lines[i].slice(0, at) + make(h.text) + lines[i].slice(at + h.text.length); return lines.join('\n'); }
  return src;   // no title anywhere: adding one would print a title block the original doesn't have
}

/* ── state ── */
const storageWorks = (() => { try { localStorage.setItem('galley.probe', '1'); localStorage.removeItem('galley.probe'); return true; } catch (e) { return false; } })();
function loadIndex() { const a = LS.json(K.index, []); return Array.isArray(a) ? a.filter(e => e && typeof e.id === 'string') : []; }
let index = loadIndex();                    // [{id,title,created,updated,words,preview,tags,trashed,pinned,synced}]
// drop entries whose text is gone (storage cleared or full); the account copy brings synced ones back
if (storageWorks) { const n = index.length; index = index.filter(e => LS.get(K.doc(e.id)) !== null); if (index.length !== n) LS.set(K.index, JSON.stringify(index)); }
/* Another tab may have changed the index since this one read it. Every change starts from what is
   stored, so one tab never writes back a stale list (which lost documents made in another tab and
   brought back ones deleted there). */
function fresh() { if (storageWorks) index = loadIndex(); }
const listeners = new Set();
const emit = (what) => listeners.forEach(f => { try { f(what); } catch (e) { console.error(e); } });
let db = null, uid = null, assets = null, coll = null, unsub = null;
let status = 'local';                       // local | connecting | synced | offline | error
let remoteLoaded = false;
const pending = new Map();                  // id -> timer for debounced remote write
const writing = new Map();                  // id -> promise of in-flight write
const lastVersionAt = {};

function saveIndex() { return LS.set(K.index, JSON.stringify(index)); }
function entry(id) { return index.find(e => e.id === id); }
function upsert(e) {
  fresh(); const i = index.findIndex(x => x.id === e.id);
  if (i < 0) index.push({ created: e.updated || Date.now(), trashed: false, pinned: false, ...e }); else index[i] = { ...index[i], ...e };
  return saveIndex();
}
function readLocal(id) { return LS.json(K.doc(id), null); }
function writeLocal(id, d) { return LS.set(K.doc(id), JSON.stringify(d)); }

/* ── remote ── */
async function connect() {
  if (!window.claude?.use) return;
  status = 'connecting'; emit('status');
  try {
    const [d, u, a] = await Promise.all([window.claude.use('db'), window.claude.use('user'), window.claude.use('assets').catch(() => null)]);
    assets = a;
    if (!d || !u) { status = 'local'; emit('status'); return; }
    uid = await u.id();
    if (!uid) { status = 'local'; emit('status'); return; }
    db = d; coll = db.collection('data/users/' + uid);
  } catch (e) { status = 'local'; emit('status'); return; }
  const timer = setTimeout(() => { if (!remoteLoaded) { status = 'offline'; emit('status'); } }, 10000);
  unsub = coll.onSnapshot(snap => {
    if (snap.metadata.fromCache && !remoteLoaded) { mergeRemote(snap, false); return; }
    clearTimeout(timer);
    const first = !remoteLoaded; remoteLoaded = true; status = 'synced';
    mergeRemote(snap, true);
    if (first) pushUnsynced();
    emit('status');
  }, err => { clearTimeout(timer); status = err && err.code === 'revoked' ? 'local' : 'error'; emit('status'); });
}

function mergeRemote(snap, definitive) {
  fresh(); let changed = false; const seen = new Set();
  snap.docs.forEach(s => {
    if (!s.exists) return; const r = s.data(); const id = s.id; seen.add(id);
    if (r.kind !== 'galley-doc') return;
    const loc = entry(id); const lp = readLocal(id);
    if (pending.has(id) || writing.has(id)) return;               // our own edit is on its way
    if (!loc || !lp || (r.updated || 0) > (lp.updated || 0)) {
      // images kept only in this browser (data the account doesn't have) stay: a row without them never wipes them
      const imgs = { ...(r.images && typeof r.images === 'object' ? r.images : {}) };
      let kept = 0; if (lp && lp.images) Object.entries(lp.images).forEach(([k, v]) => { if (v && typeof v.data === 'string' && !imgs[k]) { imgs[k] = v; kept++; } });
      writeLocal(id, { src: r.src || '', images: imgs, updated: r.updated || 0 });
      if (kept && assets) setTimeout(() => queueRemote(id, 0), 0);   // send them up, so the other devices get them
      const m = metaOf(r.src || '');
      upsert({ id, title: m.title, words: m.words, preview: m.preview, tags: m.tags, look: m.look, created: r.created || r.updated || 0, updated: r.updated || 0, trashed: !!r.trashed, pinned: !!r.pinned, template: !!r.template, tname: r.template ? String(r.tname || '') : '', synced: true });
      changed = true; emit({ remoteDoc: id });
    } else if (loc && (loc.trashed !== !!r.trashed || loc.pinned !== !!r.pinned || !!loc.template !== !!r.template || (loc.tname || '') !== String(r.tname || '')) && (r.updated || 0) >= (loc.updated || 0)) {
      upsert({ id, trashed: !!r.trashed, pinned: !!r.pinned, template: !!r.template, tname: r.template ? String(r.tname || '') : '', synced: true }); changed = true;
    } else if (loc && !loc.synced && (r.updated || 0) === (lp.updated || 0)) { upsert({ id, synced: true }); changed = true; }
  });
  if (definitive) {
    // a document deleted on another device: drop it here too, unless it was never uploaded
    index.filter(e => e.synced && !seen.has(e.id) && !pending.has(e.id)).forEach(e => { LS.del(K.doc(e.id)); LS.del(K.ver(e.id)); index = index.filter(x => x.id !== e.id); changed = true; });
    saveIndex();
  }
  if (changed) emit('list');
}

function pushUnsynced() { index.filter(e => !e.synced).forEach(e => queueRemote(e.id, 0)); }

/** A data: URL as a Blob, or null. */
function dataBlob(u) {
  const c = u.indexOf(','); if (c < 0) return null; const h = u.slice(0, c), b = u.slice(c + 1); const mime = h.slice(5).split(';')[0] || 'application/octet-stream';
  try {
    if (!/;base64$/i.test(h)) return new Blob([decodeURIComponent(b)], { type: mime });
    const bin = atob(b); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: mime });
  } catch (e) { return null; }
}
const imgFailed = new Set(), imgWarned = new Set();
/* Images kept as data (added before the account connected, restored from a backup, or whose upload
   failed) go up to the account's assets before the row is written, so other devices get them too. */
async function uploadDataImages(id, title) {
  const d = readLocal(id); if (!assets || !d || !d.images) return;
  const done = {}; let failed = 0;
  for (const [k, v] of Object.entries(d.images)) {
    if (!v || v.asset || typeof v.data !== 'string' || !v.data.startsWith('data:')) continue;
    if (imgFailed.has(id + '\n' + k)) { failed++; continue; }
    const blob = dataBlob(v.data); if (!blob) { imgFailed.add(id + '\n' + k); failed++; continue; }
    try { const r = await assets.upload(blob, { type: blob.type || undefined }); if (r && r.id) done[k] = { asset: r.id, data: v.data }; }
    catch (err) {
      if (err && err.code === 'unavailable') throw err;
      // a type or size the account refuses won't change: don't try again this session; anything else is tried at the next save
      if (err && (err.code === 'unsupported_type' || err.code === 'too_large' || err.code === 'quota_exceeded')) imgFailed.add(id + '\n' + k);
      failed++;
    }
  }
  if (Object.keys(done).length) {
    // write back onto what's there now, in case the document changed while uploading
    const cur = readLocal(id);
    // a millisecond newer, so devices that already have this version take the one with the images
    if (cur && cur.images) { let n = 0; for (const [k, u] of Object.entries(done)) if (cur.images[k] && cur.images[k].data === u.data) { cur.images[k] = { asset: u.asset }; n++; } if (n) { cur.updated = (cur.updated || Date.now()) + 1; writeLocal(id, cur); } }
  }
  if (failed && !imgWarned.has(id)) { imgWarned.add(id); emit({ warn: `“${title || 'A document'}” has images that couldn’t be uploaded to your account, so they stay in this browser only.` }); }
}

function queueRemote(id, delay = 1500) {
  if (!coll) return;
  clearTimeout(pending.get(id));
  pending.set(id, setTimeout(() => { pending.delete(id); flushRemote(id); }, delay));
}
async function flushRemote(id) {
  if (!coll) return;
  if (writing.has(id)) { await writing.get(id).catch(() => {}); }
  const e = entry(id);
  const run = (async () => {
    if (!e) { await coll.doc(id).delete(); return; }
    await uploadDataImages(id, e.title);
    const d = readLocal(id);
    if (!d) return;
    if ((d.src || '').length > DOC_LIMIT) { emit({ warn: 'This document is too long to sync (over about 240,000 characters). It is still saved in this browser.' }); return; }
    const imgs = {}; Object.entries(d.images || {}).forEach(([k, v]) => { if (v && v.asset) imgs[k] = { asset: v.asset }; });
    // a template (the viewer's own, made with Save as a template) is a row like any document, flagged and named
    await coll.doc(id).set({ kind: 'galley-doc', src: d.src || '', images: imgs, created: e.created || d.updated, updated: d.updated || Date.now(), trashed: !!e.trashed, pinned: !!e.pinned, ...(e.template ? { template: true, tname: e.tname || '' } : {}) });
    upsert({ id, synced: true }); emit('list');
  })();
  writing.set(id, run);
  try { await run; if (status !== 'synced' && remoteLoaded) { status = 'synced'; emit('status'); } }
  catch (err) {
    const code = err && err.code;
    if (code === 'unavailable') { setTimeout(() => queueRemote(id, 0), 2500 + Math.random() * 2000); }
    else { status = code === 'quota_exceeded' ? 'full' : 'error'; emit('status'); }
  } finally { writing.delete(id); }
}

/* ── versions ── */
function localVersions(id) { return LS.json(K.ver(id), []); }
function addVersion(id, src, label, auto) {
  const list = localVersions(id);
  if (list.length && list[0].src === src) { if (label && !list[0].label) { list[0].label = label; LS.set(K.ver(id), JSON.stringify(list)); } return; }
  list.unshift({ at: Date.now(), src, label: label || '', auto: !!auto });
  while (list.length > MAX_VERSIONS) { const i = list.map(v => !v.label).lastIndexOf(true); list.splice(i >= 0 ? i : list.length - 1, 1); }
  if (!LS.set(K.ver(id), JSON.stringify(list))) { list.splice(Math.ceil(list.length / 2)); LS.set(K.ver(id), JSON.stringify(list)); }
  if (coll && src.length < DOC_LIMIT) coll.doc(id).collection('versions').doc('v' + list[0].at).set({ at: list[0].at, src, label: label || '', auto: !!auto }).catch(() => {});
}

/** What restoring a backup compares: the text, and whether it's a template. */
const srcKey = (tpl, src) => (tpl ? 't' : 'd') + '\n' + (typeof src === 'string' ? src : '');

/* ── public API ── */
const Lib = {
  metaOf,
  words: wordsOf,
  get status() { return status; },
  get canUpload() { return !!assets; },
  get synced() { return !!coll; },
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  init() {
    // refresh titles and previews made by older versions of the preview generator
    try { const list = (typeof readIndex === 'function' ? readIndex() : index); list.forEach(e => { const d = readLocal(e.id); if (!d || typeof d.src !== 'string') return; const m = metaOf(d.src); if (m.preview !== e.preview || m.title !== e.title || m.words !== e.words || m.look !== (e.look || '')) upsert({ id: e.id, title: m.title, preview: m.preview, words: m.words, tags: m.tags, look: m.look }); }); } catch (err) {}
    connect(); return Lib;
  },

  /** Documents, newest first, pinned on top. q matches every word, in any order, ignoring case and
      accents, in the title, tags or text; a word written #tag matches that tag only. The viewer's own
      templates aren't documents: they're left out, except in the trash (a template moved there from the editor). */
  list({ trashed = false, q = '', tag = '' } = {}) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    const tagWords = words.filter(w => w.length > 1 && w[0] === '#').map(w => w.slice(1)), textWords = words.filter(w => !(w.length > 1 && w[0] === '#'));
    return index.filter(e => !!e.trashed === trashed && (trashed || !e.template))
      .filter(e => !tag || (e.tags || []).includes(tag))
      .filter(e => {
        if (!words.length) return true;
        const tl = (e.tags || []).map(fold);
        if (!tagWords.every(w => tl.some(t => t.startsWith(w)))) return false;   // “#mach” finds “machine learning” while typing
        if (!textWords.length) return true;
        const head = fold(e.title + ' ' + (e.preview || '') + ' ' + tl.join(' '));
        const rest = textWords.filter(w => !head.includes(w)); if (!rest.length) return true;
        const d = readLocal(e.id); if (!d) return false; const body = fold(d.src || '');
        return rest.every(w => body.includes(w));
      })
      .sort((a, b) => (b.pinned - a.pinned) || ((b.updated || 0) - (a.updated || 0)));
  },
  tags() { const t = {}; index.filter(e => !e.trashed && !e.template).forEach(e => (e.tags || []).forEach(x => t[x] = (t[x] || 0) + 1)); return Object.entries(t).sort((a, b) => b[1] - a[1]).map(x => x[0]); },
  count(trashed = false) { return index.filter(e => !!e.trashed === trashed && (trashed || !e.template)).length; },
  /** The viewer's own templates, oldest first: [{id, tname, title, look, …}]. Kept as library entries flagged
      template, so they're stored, synced, backed up and restored exactly like documents. */
  templates() { return index.filter(e => e.template && !e.trashed).sort((a, b) => (a.created || 0) - (b.created || 0)); },
  /** Keep a document's text and images as a template called name. Returns the template's id. */
  saveAsTemplate(id, name) {
    const d = this.get(id); if (!d) throw new Error('That document is no longer here, so it couldn’t be saved as a template.');
    return this.create(d.src, JSON.parse(JSON.stringify(d.images || {})), { template: true, tname: String(name || d.title).trim() || d.title, label: 'Saved as a template' });
  },
  /** A new, independent document from one of the viewer's templates (images copied). Returns its id. */
  fromTemplate(id) {
    const d = this.get(id); if (!d) throw new Error('That template is no longer here.');
    return this.create(d.src, JSON.parse(JSON.stringify(d.images || {})));
  },
  renameTemplate(id, name) {
    const e = entry(id); if (!e || !e.template) return;
    // a newer date, so every device takes the new name
    const now = Date.now(); const d = readLocal(id); if (d) { d.updated = now; writeLocal(id, d); }
    upsert({ id, tname: String(name).trim(), updated: now, synced: false }); queueRemote(id, 0); emit('list');
  },
  entry,
  get(id) { const d = readLocal(id); const e = entry(id); return d && e ? { id, ...e, src: d.src, images: d.images || {} } : null; },
  get lastOpened() { const id = LS.get(K.last); return id && entry(id) && !entry(id).trashed ? id : null; },
  set lastOpened(id) { if (id) LS.set(K.last, id); else LS.del(K.last); },
  /** The PDF form open when Galley was last left (kept as 'form:<id>' in the same place), or null. The app checks it still exists. */
  get lastForm() { const v = LS.get(K.last); return v && v.startsWith('form:') ? v.slice(5) : null; },

  /** Make a document. Throws if this browser has no room for it. */
  create(src, images = {}, { created, updated, trashed = false, pinned = false, template = false, tname = '', id: wantId, label = 'Created' } = {}) {
    const id = wantId || newId(); const now = Date.now(); const m = metaOf(src);
    const when = t => (+t > 0 && +t <= now + 864e5 ? +t : 0);   // dates from a backup file: ignore nonsense
    updated = when(updated) || now; created = Math.min(when(created) || updated, updated);
    if (!writeLocal(id, { src, images, updated })) { LS.del(K.doc(id)); throw new Error('This browser is out of storage, so the document couldn’t be made. Back up your documents, then empty the trash or remove images.'); }
    if (!upsert({ id, title: m.title, words: m.words, preview: m.preview, tags: m.tags, look: m.look, created, updated, trashed: !!trashed, pinned: !!pinned, ...(template ? { template: true, tname: String(tname || m.title) } : {}), synced: false })) {
      index = index.filter(e => e.id !== id); LS.del(K.doc(id));
      throw new Error('This browser is out of storage, so the document couldn’t be made. Back up your documents, then empty the trash or remove images.');
    }
    lastVersionAt[id] = now; addVersion(id, src, label, false);
    queueRemote(id, 0); emit('list');
    return id;
  },
  /** Save the source of a document. Returns false if this browser refused to store it. */
  save(id, src) {
    const d = readLocal(id) || { images: {} }; if (d.src === src) return true;
    const now = Date.now(); d.src = src; d.updated = now;
    const ok = writeLocal(id, d); const m = metaOf(src);
    upsert({ id, title: m.title, words: m.words, preview: m.preview, tags: m.tags, look: m.look, updated: now, synced: false });
    if (!lastVersionAt[id]) lastVersionAt[id] = (localVersions(id)[0] || {}).at || 0;
    if (now - lastVersionAt[id] > VERSION_EVERY) { lastVersionAt[id] = now; addVersion(id, src, '', true); }
    queueRemote(id); emit('list');
    return ok;
  },
  duplicate(id) {
    const d = this.get(id); if (!d) return null;
    // rename where the title comes from: the front matter, or the heading that names the document; a second
    // copy of the same document is “(copy 2)”, not another “(copy)”
    fresh(); const taken = new Set(index.map(e => e.title));
    let src = retitle(d.src, copyName);
    for (let k = 0; k < 200 && src !== d.src && taken.has(metaOf(src).title); k++) src = retitle(src, copyName);
    return this.create(src, JSON.parse(JSON.stringify(d.images || {})));
  },
  setFlag(id, k, v) { const e = entry(id); if (!e) return; upsert({ id, [k]: v, updated: k === 'trashed' ? Date.now() : e.updated, synced: false }); if (k === 'trashed') { const d = readLocal(id); if (d) { d.updated = Date.now(); writeLocal(id, d); } } queueRemote(id, 0); emit('list'); },
  trash(id) { this.setFlag(id, 'trashed', true); if (LS.get(K.last) === id) LS.del(K.last); },
  restore(id) { this.setFlag(id, 'trashed', false); },
  pin(id, on) { this.setFlag(id, 'pinned', !!on); },
  /** Delete for good. The caller has already asked the viewer. */
  purge(id) {
    const d = readLocal(id); fresh();
    index = index.filter(e => e.id !== id); saveIndex(); LS.del(K.doc(id)); LS.del(K.ver(id)); LS.del('galley.pos.' + id);
    if (LS.get(K.last) === id) LS.del(K.last);
    clearTimeout(pending.get(id)); pending.delete(id);
    if (coll) coll.doc(id).delete().catch(() => {});
    if (assets && d && d.images) {
      const used = new Set(); index.forEach(e => { const o = readLocal(e.id); Object.values((o && o.images) || {}).forEach(v => v && v.asset && used.add(v.asset)); });
      Object.values(d.images).forEach(v => { if (v && v.asset && !used.has(v.asset)) assets.delete(v.asset).catch(() => {}); });
    }
    emit('list');
  },
  emptyTrash() { fresh(); index.filter(e => e.trashed).map(e => e.id).forEach(id => this.purge(id)); },

  versions(id) { return localVersions(id); },
  snapshot(id, label) { const d = readLocal(id); if (d) { lastVersionAt[id] = Date.now(); addVersion(id, d.src, label || 'Saved version', false); emit('list'); } },
  async remoteVersions(id) {
    if (!coll) return [];
    try { const s = await coll.doc(id).collection('versions').orderBy('at', 'desc').limit(60).get(); return s.docs.filter(x => x.exists).map(x => ({ ...x.data() })); } catch (e) { return []; }
  },

  /** Store an image for a document; resolves the name used in the source. */
  async putImage(id, name, blob, dataURL) {
    const d = readLocal(id); if (!d) throw new Error('That document is no longer here, so the image wasn’t added.');
    d.images = d.images || {};
    // the name goes into the source as img:name, which can't hold spaces or brackets
    // (accents are dropped, “café.png” → “cafe.png”; a name with no Latin letters left becomes “image”)
    const raw = String(name || 'image.png').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const em = raw.match(/\.([A-Za-z0-9]{1,8})$/); let ext = em ? em[0] : '';
    let base = raw.slice(0, raw.length - ext.length).replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
    if (!/[A-Za-z0-9]/.test(base)) { base = 'image'; ext = ext || '.png'; }
    name = base + ext; let n = name, k = 2;
    while (d.images[n]) n = `${base}-${k++}${ext}`;
    if (assets) {
      try { const r = await assets.upload(blob, { type: blob.type || undefined }); d.images[n] = { asset: r.id }; }
      catch (e) { if (e && e.code === 'unsupported_type') throw new Error(e.message); d.images[n] = { data: dataURL }; }
    } else d.images[n] = { data: dataURL };
    d.updated = Date.now();
    if (!writeLocal(id, d)) { delete d.images[n]; writeLocal(id, d); throw new Error(window.claude?.use ? 'This browser is out of room for images. Remove some, or open Galley signed in to keep them online.' : 'This browser is out of room for images. Remove some images or old documents, then try again.'); }
    queueRemote(id, 0);
    return n;
  },
  imageURL(id, name) {
    const d = readLocal(id); const v = d && d.images && d.images[name];
    if (!v) return null; if (v.asset) return '/_blob/' + v.asset; return v.data || null;
  },
  async imageBlob(id, name) {
    const u = this.imageURL(id, name); if (!u) return null;
    if (u.startsWith('data:')) {
      const c = u.indexOf(','); const h = u.slice(0, c), b = u.slice(c + 1); const mime = h.slice(5).split(';')[0];
      if (!/;base64$/i.test(h)) { try { return new Blob([decodeURIComponent(b)], { type: mime }); } catch (e) { return null; } }
      let bin; try { bin = atob(b); } catch (e) { return null; } const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: mime }); }
    try { const r = await fetch(u); return r.ok ? await r.blob() : null; } catch (e) { return null; }
  },

  /** Everything, for a backup file. Images kept in this browser go in as data; images uploaded to the
      account go in as {asset} references (use backupWithImages to put their data in too). */
  backup() {
    fresh();
    return { kind: 'galley-backup', version: 2, exported: new Date().toISOString(), documents: index.map(e => {
      const d = readLocal(e.id) || {};
      const images = {}; Object.entries(d.images || {}).forEach(([k, v]) => { if (v && v.data) images[k] = v.data; else if (v && v.asset) images[k] = { asset: v.asset }; });
      return { id: e.id, title: e.title, created: e.created, updated: e.updated, trashed: !!e.trashed, pinned: !!e.pinned, ...(e.template ? { template: true, tname: e.tname || '' } : {}), src: d.src || '', images };
    }) };
  },
  /** Like backup(), with images uploaded to the account fetched and written in as data. */
  async backupWithImages() {
    const b = this.backup();
    for (const doc of b.documents) for (const [k, v] of Object.entries(doc.images)) {
      if (typeof v === 'string') continue;
      const blob = await this.imageBlob(doc.id, k).catch(() => null); if (!blob) continue;
      doc.images[k] = await new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => res(v); r.readAsDataURL(blob); });
    }
    return b;
  },
  /** How many documents a backup holds, and how many of those aren't in the library yet (for the question before restoring). */
  backupCounts(obj) {
    const docs = obj && Array.isArray(obj.documents) ? obj.documents.filter(d => d && typeof d.src === 'string') : [];
    fresh(); const have = new Set(index.map(e => srcKey(!!e.template, (readLocal(e.id) || {}).src)));
    return { total: docs.length, fresh: docs.filter(d => !have.has(srcKey(!!d.template, d.src))).length };
  },
  /** Add the documents in a backup. Nothing is replaced: a document already here with the same text is
      skipped, anything else is added (as a copy if its id is taken). Two documents in the backup with the
      same text (say, two untouched copies of a template) both come back. Dates, pins and the trash are kept.
      Returns how many were added. */
  restoreBackup(obj) {
    if (!obj || obj.kind !== 'galley-backup' || !Array.isArray(obj.documents)) throw new Error('That file isn’t a Galley backup. Choose a file made with Back up everything.');
    fresh();
    // a template saved from a document has the same text as the document: each is matched with its own kind
    const have = new Set(index.map(e => srcKey(!!e.template, (readLocal(e.id) || {}).src)));
    let n = 0, same = 0;
    for (const doc of obj.documents) {
      if (!doc || typeof doc.src !== 'string') continue;
      if (have.has(srcKey(!!doc.template, doc.src))) { same++; continue; }
      const images = {};
      Object.entries(doc.images && typeof doc.images === 'object' ? doc.images : {}).forEach(([k, v]) => {
        if (typeof v === 'string' && /^data:image\//.test(v)) images[k] = { data: v };
        else if (v && typeof v === 'object' && typeof v.data === 'string' && /^data:image\//.test(v.data)) images[k] = { data: v.data };
        else if (v && typeof v === 'object' && typeof v.asset === 'string' && /^[\w-]{1,200}$/.test(v.asset)) images[k] = { asset: v.asset };
      });
      // keep the id when it's free here (and, when syncing, once the account's list has loaded)
      const keep = typeof doc.id === 'string' && /^[\w-]{4,60}$/.test(doc.id) && !entry(doc.id) && LS.get(K.doc(doc.id)) === null && (!coll || remoteLoaded);
      try { this.create(doc.src, images, { id: keep ? doc.id : undefined, created: doc.created, updated: doc.updated, trashed: doc.trashed, pinned: doc.pinned, template: !!doc.template, tname: typeof doc.tname === 'string' ? doc.tname.slice(0, 200) : '', label: 'Restored from a backup' }); }
      catch (e) {
        if (!n) throw e;
        throw new Error(`This browser ran out of storage after restoring ${n === 1 ? '1 document' : n + ' documents'}. Empty the trash or remove images, then restore the backup again. Documents already restored are skipped.`);
      }
      n++;
    }
    if (!n) emit({ warn: same ? 'Everything in that backup is already in your library, so nothing was added.' : 'That backup has no documents in it.' });
    return n;
  },

  /** Move the single document kept by the first version of Galley into the library. */
  migrateV1() {
    const old = LS.get('galley.src'); if (!old || LS.get('galley.v1.moved')) return null;
    const imgs = LS.json('galley.images', {}); const images = {};
    Object.entries(imgs && typeof imgs === 'object' ? imgs : {}).forEach(([k, v]) => { if (typeof v === 'string' && /^data:image\//.test(v)) images[k] = { data: v }; });
    let id; try { id = this.create(normSrc(old), images); } catch (e) { emit({ warn: e.message }); return null; }
    LS.set('galley.v1.moved', '1');
    LS.set(K.last, id);    // someone coming back to the old Galley lands in their document, as before
    return id;
  },
  flush() { [...pending.keys()].forEach(id => { clearTimeout(pending.get(id)); pending.delete(id); flushRemote(id); }); }
};
addEventListener('pagehide', () => Lib.flush());
// another tab added, renamed or deleted documents: show the same list here
addEventListener('storage', e => { if (e.key === K.index || e.key === null) { index = loadIndex(); emit('list'); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') Lib.flush(); });
window.GalleyLib = Lib;
})();

/* Galley folder copy. Off claude.ai, in browsers that can write to a folder (Chrome and Edge on a computer),
   every document is also kept in a folder the viewer chooses: <slug>.galley.md holds the Galley source as
   typed, images kept as data go to images/<slug>/<name>, and .galley-folder.json maps document ids to file
   names, so a renamed document renames its file and a document moved to the trash has its copy moved into
   trash/ (never deleted; .galley-folder.json's "trash" lists what Galley put there, and a document restored
   from the trash has its trash copy removed). PDF forms (GalleyForms) are written as <slug>.pdf with the
   answers filled in (the fields stay fillable), rewritten a couple of seconds after the answers change.
   File names keep letters in any script (“Привет.galley.md”); only characters file systems refuse are
   replaced. Files Galley didn't write are never overwritten: a name that's taken gets a suffix instead.
   The viewer's own templates (Save as a template) aren't copied: the folder holds documents, and a
   .galley.md file opened again would come back as a document, not a template. Lib.list() leaves them out,
   so a template never gets a file here; backups (Back up everything) keep them. The folder's handle is remembered
   in IndexedDB (database 'galley', store 'handles'). Exposes window.GalleyFolder. */
(() => {
'use strict';
const Lib = window.GalleyLib;
const MANIFEST = '.galley-folder.json', SUFFIX = '.galley.md', KEY = 'folder';
const SAVE_DELAY = 2000;

const crossOriginFrame = () => { try { return window.top !== window.self && !window.top.location.href; } catch (e) { return true; } };
let blocked = false;   // the picker threw SecurityError here (a sandboxed or cross-origin frame)
const supported = () => !blocked && !window.claude?.use && typeof window.showDirectoryPicker === 'function' && window.isSecureContext !== false && !!window.indexedDB && !crossOriginFrame();

/* ── IndexedDB: database 'galley' v1 with stores 'pdfs' and 'handles' (shared with the PDF module; whichever opens it first makes both) ── */
const STORES = ['pdfs', 'handles'];
function openDB() {
  const open = version => new Promise((res, rej) => {
    let req; try { req = version ? indexedDB.open('galley', version) : indexedDB.open('galley'); } catch (e) { rej(e); return; }
    req.onupgradeneeded = () => { const db = req.result; STORES.forEach(n => { if (!db.objectStoreNames.contains(n)) db.createObjectStore(n); }); };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => db.close(); res(db); };
    req.onerror = () => rej(req.error);
    req.onblocked = () => rej(new Error('blocked'));
  });
  // someone upgraded the database past version 1: open whatever version is there
  return open(1).catch(e => { if (e && e.name === 'VersionError') return open(0); throw e; });
}
async function idb(mode, fn) {
  const db = await openDB();
  try {
    if (!db.objectStoreNames.contains('handles')) return undefined;   // made by an older module without our store: keep nothing
    return await new Promise((res, rej) => {
      const tx = db.transaction('handles', mode); const st = tx.objectStore('handles'); let out;
      const req = fn(st); if (req) req.onsuccess = () => { out = req.result; };
      tx.oncomplete = () => res(out); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
    });
  } finally { db.close(); }
}
const putRec = st => { const rec = { id: KEY, key: KEY, handle }; try { return st.put(rec, KEY); } catch (e) { return st.put(rec); } };  // tolerant of a store made with a keyPath
const loadHandle = () => idb('readonly', st => st.get(KEY)).then(r => (r && r.handle) || (r && r.kind === 'directory' ? r : null)).catch(() => null);
const saveHandle = () => idb('readwrite', putRec).catch(() => {});
const forgetHandle = () => idb('readwrite', st => st.delete(KEY)).catch(() => {});

/* ── state ── */
let handle = null, state = 'off', error = '', at = 0, timer = 0, running = null, again = false, formsHooked = false, skippedForms = 0, skipped = 0;
const listeners = new Set();
const info = () => ({ supported: supported(), state, name: handle ? handle.name : '', error, at, skipped });
const emit = () => { const i = info(); listeners.forEach(f => { try { f(i); } catch (e) { console.error(e); } }); };
// which browser wrote an entry: a library in another browser may share the folder, and its documents aren't ours to move
const ORIGIN = (() => { try { let o = localStorage.getItem('galley.folder.origin'); if (!o) { o = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); localStorage.setItem('galley.folder.origin', o); } return o; } catch (e) { return 'b0'; } })();

/* ── files ── */
/** A file name stem from a title: letters and digits in any script, other runs as '-', at most 60
    characters. Accents on Latin letters are dropped as before (“Café” → “Cafe”), so existing copies keep their names. */
function slug(t) {
  let s = String(t || '').normalize('NFKD').replace(/([A-Za-z])[\u0300-\u036f]+/g, '$1').normalize('NFC');
  s = s.replace(/\\[a-zA-Z]+/g, ' ').replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^[-\p{M}]+|-+$/gu, '');
  const cp = [...s];
  if (cp.length > 60) { s = cp.slice(0, 60).join(''); const k = s.lastIndexOf('-'); if (k > 30) s = s.slice(0, k); }
  return s || 'document';
}
const safeName = n => { const s = String(n || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 120); return s || 'image'; };
const missing = e => e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');
async function exists(dir, name) {
  try { await dir.getFileHandle(name); return true; }
  catch (e) { if (e && e.name === 'TypeMismatchError') return true; if (e && e.name === 'NotFoundError') return false; throw e; }
}
async function writeFile(dir, name, data) {
  const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable();
  try { await w.write(data); await w.close(); } catch (e) { try { await w.abort(); } catch (x) {} throw e; }
}
async function subdir(dir, path, create = true) { for (const p of path) dir = await dir.getDirectoryHandle(p, { create }); return dir; }
async function removeFile(dir, name) { try { await dir.removeEntry(name); } catch (e) { if (!missing(e) && !(e && e.name === 'InvalidModificationError')) throw e; } }
async function readManifest(dir) {
  try { const f = await (await dir.getFileHandle(MANIFEST)).getFile(); const m = JSON.parse(await f.text()); if (m && m.docs && typeof m.docs === 'object') return m; }
  catch (e) { if (!missing(e) && !(e instanceof SyntaxError)) throw e; }
  return { kind: 'galley-folder', version: 1, docs: {} };
}
const stemOf = file => file.slice(0, -SUFFIX.length);
/** Remove a document's images from images/<stem>/ (only the ones Galley wrote), and the folder if it's left empty. */
async function dropImages(dir, stem, names, keep = new Set()) {
  let d; try { d = await subdir(dir, ['images', stem], false); } catch (e) { if (missing(e)) return; throw e; }
  for (const n of names) if (!keep.has(n)) await removeFile(d, n);
  if (!keep.size) { try { await (await subdir(dir, ['images'], false)).removeEntry(stem); } catch (e) {} }   // fails if something else is in it: leave it
}
const extOf = file => file.endsWith(SUFFIX) ? SUFFIX : (file.match(/\.[^.]+$/) || [''])[0];
/** A name in dir that's free, or already ours: the name, then name-2, name-3… (before the extension). */
async function freeName(dir, name, ours = new Set()) {
  const ext = extOf(name), base = name.slice(0, name.length - ext.length);
  for (let k = 1; k < 1000; k++) { const t = k === 1 ? name : `${base}-${k}${ext}`; if (ours.has(t) || !(await exists(dir, t))) return t; }
  return `${base}-${Date.now().toString(36)}${ext}`;
}
/** Move a document's or form's copy (and its images) into trash/, under a name that's free there, and
    note it in trash (the manifest's record of what Galley put in trash/). */
async function toTrash(dir, m, id, trash) {
  const tr = await subdir(dir, ['trash']);
  const ext = extOf(m.file), base = m.file.slice(0, m.file.length - ext.length);
  const owned = trash && trash[id] ? trash[id].file : null;
  let name = null;
  for (const t of [m.file, `${base}-${String(id).slice(-5)}${ext}`, `${base}-${id}${ext}`]) { if (t === owned || !(await exists(tr, t))) { name = t; break; } }
  if (!name) name = await freeName(tr, `${base}-${id}${ext}`);
  try { const f = await (await dir.getFileHandle(m.file)).getFile(); await writeFile(tr, name, f); await removeFile(dir, m.file); }
  catch (e) { if (!missing(e)) throw e; }
  const rec = { file: name, images: [], origin: ORIGIN };
  const stem = stemOf(m.file), names = m.images || [];
  if (names.length) {
    let from = null; try { from = await subdir(dir, ['images', stem], false); } catch (e) { if (!missing(e)) throw e; }
    if (from) {
      const tstem = name.slice(0, name.length - ext.length);
      const to = await subdir(tr, ['images', tstem]); const ours = new Set(owned === name ? trash[id].images || [] : []);
      for (const n of names) {
        try { const file = await (await from.getFileHandle(n)).getFile(); const nm = await freeName(to, n, ours); await writeFile(to, nm, file); rec.images.push(nm); }
        catch (e) { if (!missing(e)) throw e; }
      }
      await dropImages(dir, stem, names);
    }
  }
  if (trash) trash[id] = rec;
}
/** Back from the trash: remove the copy Galley moved into trash/ (the live copy is written again). */
async function fromTrash(dir, id, trash) {
  const t = trash && trash[id]; if (!t || typeof t.file !== 'string') return false;
  let tr; try { tr = await subdir(dir, ['trash'], false); } catch (e) { if (missing(e)) { delete trash[id]; return true; } throw e; }
  await removeFile(tr, t.file);
  const ext = extOf(t.file), tstem = t.file.slice(0, t.file.length - ext.length);
  if (Array.isArray(t.images) && t.images.length) {
    let d = null; try { d = await subdir(tr, ['images', tstem], false); } catch (e) { if (!missing(e)) throw e; }
    if (d) { for (const n of t.images) await removeFile(d, n); try { await (await subdir(tr, ['images'], false)).removeEntry(tstem); } catch (e) {} }
  }
  delete trash[id]; return true;
}

/** Bring the folder up to date with the library. Exposed for tests with any object that has the
    FileSystemDirectoryHandle methods used here. Returns how many files were written or moved. */
async function mirror(dir) {
  const man = await readManifest(dir); const before = JSON.stringify(man); const docs = man.docs;
  const trash = man.trash && typeof man.trash === 'object' ? man.trash : (man.trash = {});
  const live = Lib.list(); const liveIds = new Set(live.map(e => e.id)); let n = 0;
  // documents that left (moved to the trash, or deleted for good here): their copies go into trash/
  for (const [id, m] of Object.entries(docs)) {
    if (liveIds.has(id) || !m || typeof m.file !== 'string') continue;
    if (m.origin !== ORIGIN && !Lib.entry(id)) continue;          // another browser's document
    await toTrash(dir, m, id, trash); delete docs[id]; n++;
  }
  const taken = new Map(Object.entries(docs).map(([id, m]) => [m.file, id]));
  for (const e of live) {
    const d = Lib.get(e.id); if (!d) continue;
    const m = docs[e.id]; const base = slug(e.title);
    let file = m && m.base === base ? m.file : null;
    if (!file) {
      const tries = [base + SUFFIX, `${base}-${e.id.slice(-5)}${SUFFIX}`, `${base}-${e.id}${SUFFIX}`];
      for (const t of tries) { const owner = taken.get(t); if (owner === e.id || (!owner && (m && m.file === t || !(await exists(dir, t))))) { file = t; break; } }
      file = file || tries[2];
    }
    const imgs = Object.entries(d.images || {}).filter(([, v]) => v && typeof v.data === 'string' && v.data.startsWith('data:')).map(([k]) => k);
    const stem = stemOf(file);
    const renamed = m && m.file !== file;
    const stale = !m || renamed || m.updated !== e.updated || !(await exists(dir, file));
    if (stale) {
      await writeFile(dir, file, d.src || '');
      const names = [];
      if (imgs.length) {
        const idir = await subdir(dir, ['images', stem]);
        // an image name already there that Galley didn't write for this document isn't overwritten
        const ours = new Set(m && !renamed && Array.isArray(m.images) ? m.images : []);
        for (const k of imgs) { const blob = await Lib.imageBlob(e.id, k); if (!blob) continue; const nm = await freeName(idir, safeName(k), ours); await writeFile(idir, nm, blob); names.push(nm); ours.add(nm); }
      }
      if (renamed) { await removeFile(dir, m.file); taken.delete(m.file); await dropImages(dir, stemOf(m.file), m.images || []); }
      else if (m && m.images) await dropImages(dir, stem, m.images, new Set(names));
      docs[e.id] = { file, base, title: e.title, updated: e.updated, images: names, origin: ORIGIN };
      taken.set(file, e.id); n++;
      if (!m && trash[e.id]) await fromTrash(dir, e.id, trash);   // restored from the trash
    }
  }
  n += await mirrorForms(dir, man);
  if (!Object.keys(man.trash || {}).length) delete man.trash;
  man.kind = 'galley-folder'; man.version = 1; man.note = 'Written by Galley. Each document is a .galley.md file; import one into Galley to open it. PDF forms are .pdf files with the answers filled in.';
  const sorted = {}; Object.keys(docs).sort().forEach(k => { sorted[k] = docs[k]; }); man.docs = sorted;
  if (JSON.stringify(man) !== before) await writeFile(dir, MANIFEST, JSON.stringify(man, null, 2) + '\n');
  return n;
}

/** PDF forms: <slug>.pdf, filled in (fields stay editable). A form whose PDF can't be written right now
    (its PDF tools didn't load, or its file isn't in this browser) is left for the next run. */
async function mirrorForms(dir, man) {
  const Forms = window.GalleyForms; if (!Forms) return 0;
  const fm = man.forms && typeof man.forms === 'object' ? man.forms : (man.forms = {});
  const trash = man.trash && typeof man.trash === 'object' ? man.trash : (man.trash = {});
  const live = Forms.list(); const liveIds = new Set(live.map(e => e.id)); let n = 0;
  skippedForms = 0;
  for (const [id, m] of Object.entries(fm)) {
    if (liveIds.has(id) || !m || typeof m.file !== 'string') continue;
    if (m.origin !== ORIGIN && !Forms.entry(id)) continue;
    await toTrash(dir, { file: m.file, images: [] }, id, trash); delete fm[id]; n++;
  }
  const taken = new Map(Object.entries(fm).map(([id, m]) => [m.file, id]));
  for (const e of live) {
    const m = fm[e.id]; const base = slug(e.title) === 'document' && !/document/i.test(e.title) ? 'form' : slug(e.title);
    let file = m && m.base === base ? m.file : null;
    if (!file) {
      const tries = [base + '.pdf', `${base}-${e.id.slice(-5)}.pdf`, `${base}-${e.id}.pdf`];
      for (const t of tries) { const owner = taken.get(t); if (owner === e.id || (!owner && (m && m.file === t || !(await exists(dir, t))))) { file = t; break; } }
      file = file || tries[2];
    }
    const renamed = m && m.file !== file;
    if (m && !renamed && m.updated === e.updated && await exists(dir, file)) continue;
    // a form whose PDF can't be written now is counted (the folder box says so) and tried again next time
    let bytes; try { bytes = await Forms.filledBytes(e.id, { quiet: true }); } catch (err) { skippedForms++; continue; }
    await writeFile(dir, file, new Blob([bytes], { type: 'application/pdf' }));
    if (renamed) { await removeFile(dir, m.file); taken.delete(m.file); }
    fm[e.id] = { file, base, title: e.title, updated: e.updated, origin: ORIGIN };
    taken.set(file, e.id); n++;
    if (!m && trash[e.id]) await fromTrash(dir, e.id, trash);   // restored from the trash
  }
  const sorted = {}; Object.keys(fm).sort().forEach(k => { sorted[k] = fm[k]; }); man.forms = sorted;
  if (!Object.keys(sorted).length) delete man.forms;
  return n;
}

function explain(e) {
  const name = handle ? handle.name : 'the folder';
  if (e && e.name === 'NotFoundError') return `“${name}” can’t be found. It may have been moved or deleted. Stop copying, then choose a folder again.`;
  if (e && (e.name === 'NoModificationAllowedError' || e.name === 'InvalidModificationError')) return 'A file in the folder is locked by another program. Galley tries again after your next change.';
  if (e && e.name === 'QuotaExceededError') return 'The disk is full, so copying stopped. Free some space; Galley tries again after your next change.';
  return `Copying to the folder stopped${e && e.message ? ` (${e.message})` : ''}. Galley tries again after your next change.`;
}
async function run() {
  if (!handle) return;
  if (running) { again = true; return running; }
  clearTimeout(timer); timer = 0;
  state = 'copying'; error = ''; emit();
  running = (async () => {
    try {
      do { again = false; await mirror(handle); } while (again && handle);
      if (handle) { state = 'ok'; at = Date.now(); skipped = skippedForms; }
    } catch (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) { state = 'reconnect'; error = ''; }
      else { state = 'error'; error = explain(e); }
    } finally { running = null; emit(); }
  })();
  return running;
}
function schedule() { if (!handle || state === 'reconnect') return; clearTimeout(timer); timer = setTimeout(run, SAVE_DELAY); }
async function permitted(h, ask) {
  const o = { mode: 'readwrite' };
  try { if ((await h.queryPermission(o)) === 'granted') return true; return ask ? (await h.requestPermission(o)) === 'granted' : false; } catch (e) { return false; }
}

const Folder = {
  get info() { return info(); },
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  /** Ask for a folder and start copying into it. Resolves false if the viewer closed the picker. */
  async choose() {
    let h;
    try { h = await window.showDirectoryPicker({ id: 'galley-folder', mode: 'readwrite' }); }
    catch (e) {
      if (e && e.name === 'AbortError') return false;
      if (e && e.name === 'SecurityError') { blocked = true; emit(); throw new Error('This page can’t open a folder here. Open Galley in its own browser tab to keep a copy in a folder.'); }
      throw new Error('The folder couldn’t be opened. Try again, or choose a different folder.');
    }
    if (!(await permitted(h, true))) throw new Error('Galley wasn’t allowed to save in that folder. Choose it again and allow saving.');
    handle = h; await saveHandle(); await run(); return true;
  },
  /** After a reload the browser asks again before Galley may write; this needs a click. */
  async reconnect() {
    if (!handle) return false;
    if (!(await permitted(handle, true))) { state = 'reconnect'; error = ''; emit(); return false; }
    await run(); return true;
  },
  async stop() { clearTimeout(timer); timer = 0; again = false; handle = null; state = 'off'; error = ''; at = 0; await forgetHandle(); emit(); },
  syncNow: run,
  async init() {
    // forms.js loads after this file: listen for its changes once everything is there
    if (!formsHooked && window.GalleyForms) { formsHooked = true; window.GalleyForms.onChange(w => { if (w === 'list' || (w && w.remoteForm)) schedule(); }); }
    if (!supported()) { emit(); return; }
    const h = await loadHandle(); if (!h || typeof h.queryPermission !== 'function') { emit(); return; }
    handle = h;
    if (await permitted(h, false)) run(); else { state = 'reconnect'; emit(); }
  },
  mirror
};
Lib.onChange(what => { if (what === 'list' || (what && what.remoteDoc)) schedule(); });
// leaving the page: start a pending copy now rather than in two seconds
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) run(); });
window.GalleyFolder = Folder;
if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) window.__galleyFolderTest = { mirror, ORIGIN, setHandle: h => { handle = h; }, info };
})();
