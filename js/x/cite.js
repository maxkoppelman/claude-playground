/* Galley citation machine: Cite a source sheet and the Sources panel (uses window.GalleyCite).
   Find a source by DOI, ISBN, URL, arXiv or PubMed ID or title, paste one, or fill it in; it is written as a BibTeX
   entry into the document's ```bib block and cited with [@key]. The reference list follows citestyle: in the
   front matter (numeric, apa, mla, chicago, harvard, ieee, vancouver). Every source added is also kept in this
   browser (My sources) to add to other documents. */
(() => {
'use strict';
const A = window.GalleyApp, G = window.Galley;
if (!A || !G) return;
const { esc, store } = G;
const ta = A.ta;
const $ = id => document.getElementById(id);
const C = () => window.GalleyCite || null;
const SHORT = A.IS_MAC ? '⌘⇧2' : 'Ctrl+Shift+2';
const LOAD_ERR = 'The citation tools didn’t load. Reload Galley.';
const MINE_KEY = 'galley.cite.mine', MINE_MAX = 300;

/* ───────────── styles of citation ───────────── */
const STYLE_FALLBACK = { numeric: { label: 'Numbered [1]' }, apa: { label: 'APA 7' }, mla: { label: 'MLA 9' }, chicago: { label: 'Chicago (author-date)' }, harvard: { label: 'Harvard' }, ieee: { label: 'IEEE' }, vancouver: { label: 'Vancouver' } };
const AUTHOR_DATE = new Set(['apa', 'mla', 'chicago', 'harvard']);
const styles = () => G.CITESTYLES || STYLE_FALLBACK;
const styleLabel = k => (styles()[k] || {}).label || k;
function normStyle(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s || s === 'numbered') return 'numeric';
  return Object.prototype.hasOwnProperty.call(styles(), s) ? s : 'numeric';
}
/** The front matter as typed now (the last render can trail the text by a moment). */
function fmRange(v) {
  const m = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(v);
  return m ? { a: 4, b: 4 + m[1].length, body: m[1] } : null;
}
function metaNow(key) {
  const fm = fmRange(ta.value); if (!fm) return '';
  const m = new RegExp('^' + key + ':[ \\t]*(.*)$', 'mi').exec(fm.body); return m ? m[1].trim().replace(/^(["'])(.*)\1$/, '$2') : '';
}
function curStyle() {
  const raw = metaNow('citestyle');
  if (G.settings) try { const s = G.settings({ citestyle: raw }).citestyle; if (s && styles()[s]) return s; } catch (e) {}
  return normStyle(raw);
}
/** Numbered styles list sources in citation order; author-date styles alphabetically. */
const isNumbered = k => { const st = styles()[k] || {}; if (st.kind) return st.kind === 'num'; return !AUTHOR_DATE.has(k); };
function setStyle(k, quiet) {
  if (!inDoc()) return;
  track(() => A.setMeta('citestyle', k)); A.rerender();
  if (!quiet) A.toast(`Citation style: ${styleLabel(k)}.`);
  redrawPreviews();
}
const styleSelect = id => `<label class="xc-style" for="${id}"><span>Style</span><select id="${id}" class="xc-sty">${Object.entries(styles()).map(([k, s]) => `<option value="${esc(k)}">${esc(s.label || k)}</option>`).join('')}</select></label>`;
function syncStyleSelects() { const k = curStyle(); document.querySelectorAll('select.xc-sty').forEach(s => { if (s.value !== k) s.value = k; }); }

/* ───────────── text helpers ───────────── */
/** BibTeX field text → plain text for labels (accents decoded, braces removed). */
function plain(v) {
  let s = String(v == null ? '' : v);
  if (G.accentsToUnicode) try { s = G.accentsToUnicode(s); } catch (e) {}
  return s.replace(/\\&/g, '&').replace(/\\([%$#_])/g, '$1').replace(/~/g, '\u00a0').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}
const normTitle = t => plain(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
const normDoi = d => String(d || '').trim().replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').toLowerCase();
const yearOf = f => String(f.year || (f.date || '').slice(0, 4) || '').trim();
/** Split "A and B and {C and D}" at the top-level " and ". */
function splitNames(s) {
  const t = String(s || ''), out = []; let d = 0, cur = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '{') d++; else if (c === '}') d = Math.max(0, d - 1);
    if (!d && /\s/.test(c)) { const m = /^\s+and\s+/i.exec(t.slice(i)); if (m) { out.push(cur); cur = ''; i += m[0].length - 1; continue; } }
    cur += c;
  }
  out.push(cur); return out.map(x => x.trim()).filter(Boolean);
}
const wholeBraced = x => { if (x[0] !== '{' || x[x.length - 1] !== '}') return false; let d = 0; for (let i = 0; i < x.length; i++) { if (x[i] === '{') d++; else if (x[i] === '}') { d--; if (!d && i < x.length - 1) return false; } } return true; };
/** One BibTeX name → {last, first, org}. */
function parsePerson(x) {
  x = x.trim();
  if (wholeBraced(x)) return { org: x.slice(1, -1).trim(), last: '', first: '' };
  const parts = []; let d = 0, cur = '';
  for (const c of x) { if (c === '{') d++; else if (c === '}') d--; if (c === ',' && !d) { parts.push(cur.trim()); cur = ''; } else cur += c; }
  parts.push(cur.trim());
  if (parts.length >= 3) return { last: parts[0] + ', ' + parts[1], first: parts.slice(2).join(' '), org: '' };
  if (parts.length === 2) return { last: parts[0], first: parts[1], org: '' };
  const w = x.split(/\s+/); if (w.length === 1) return { last: w[0], first: '', org: '' };
  // "Ludwig van Beethoven": lowercase particles stay with the last name
  let k = w.length - 1; while (k > 1 && /^[a-z]/.test(w[k - 1])) k--;
  return { first: w.slice(0, k).join(' '), last: w.slice(k).join(' '), org: '' };
}
const people = s => splitNames(s).map(parsePerson);
function writePeople(list) {
  return list.map(p => {
    if (p.isOrg) { const o = String(p.org || '').trim().replace(/^\{([\s\S]*)\}$/, '$1').trim(); return o ? `{${o}}` : ''; }
    const l = String(p.last || '').trim(), f = String(p.first || '').trim();
    return l && f ? `${l}, ${f}` : l || f;
  }).filter(Boolean).join(' and ');
}
const personName = p => p.org ? plain(p.org) : plain(p.last || p.first);
function namesShort(f, max = 3) {
  const ps = people(f.author || f.editor).map(personName).filter(Boolean);
  if (!ps.length) return '';
  if (ps.length > max) return ps[0] + ' et al.';
  return ps.length === 1 ? ps[0] : ps.slice(0, -1).join(', ') + ' and ' + ps[ps.length - 1];
}
/** "Smith 2020", "Smith and Lee 2020", "Smith et al. 2020", or the title when there is no author. */
function shortName(src) {
  const f = src.fields || {}; const who = namesShort(f, 2); const y = yearOf(f);
  const t = plain(f.title); const name = who || (t ? `“${t.length > 40 ? t.slice(0, 38).trim() + '…' : t}”` : 'the source');
  return y ? `${name} ${y}` : name;
}
const TYPE_LABEL = { article: 'Journal article', book: 'Book', incollection: 'Book chapter', inbook: 'Book chapter', inproceedings: 'Conference paper', conference: 'Conference paper', proceedings: 'Proceedings', online: 'Website', webpage: 'Website', www: 'Website', techreport: 'Report', report: 'Report', phdthesis: 'PhD thesis', mastersthesis: 'Master’s thesis', thesis: 'Thesis', dataset: 'Dataset', software: 'Software', misc: 'Other', manual: 'Manual', booklet: 'Booklet', unpublished: 'Unpublished' };
const typeLabel = t => TYPE_LABEL[t] || (t ? t[0].toUpperCase() + t.slice(1) : 'Source');
const container = f => plain(f.journal || f.journaltitle || f.booktitle || f.howpublished || f.publisher || f.institution || f.school || f.organization || '');

/* ───────────── formatting (core formatRef, with a fallback while it is missing) ───────────── */
function refText(type, fields, style) {
  if (G.formatRef) try { return G.formatRef(type, fields, style) || ''; } catch (e) { console.error(e); }
  // fallback: the reference list's own text, read back from a BibTeX entry
  const c = C(); if (!c || !G.parseBib) return plain(fields.title || '');
  try { const d = { bib: G.dict ? G.dict() : {}, issues: [] }; G.parseBib(c.toBibTeX({ type, fields }, 'x'), 0, d); return d.bib.x ? d.bib.x.text : ''; } catch (e) { return plain(fields.title || ''); }
}
function citeText(type, fields, style, o = {}) {
  if (G.formatCite) try { return G.formatCite(type, fields, style, o) || ''; } catch (e) { console.error(e); }
  if (isNumbered(style)) return `[${o.n || 1}]`;
  const who = namesShort(fields, 2) || plain(fields.title) || 'Anon.'; const y = yearOf(fields) || 'n.d.';
  return `(${who.replace(/ and /, ' & ')}, ${y}${o.page ? ', ' + o.page : ''})`;
}
/** The number a source gets in a numbered style: its own when the document cites it already, else the next one. */
function nextN(key) {
  const cx = A.R && A.R.cx; if (!cx) return 1;
  if (key && cx.citeNum && cx.citeNum[key]) return cx.citeNum[key];
  return ((cx.citeOrder && cx.citeOrder.length) || 0) + 1;
}
/** Galley inline markup (*italic*, <url>) → HTML for previews; links show as text (they're not for following here). */
function refHTML(text) {
  let h; try { h = G.inl ? G.inl(text) : esc(text); } catch (e) { h = esc(text); }
  return h.replace(/<a\b[^>]*>/g, '<span class="xc-u">').replace(/<\/a>/g, '</span>');
}
function refPlain(text) { const d = document.createElement('div'); d.innerHTML = refHTML(text); return d.textContent.replace(/\s+/g, ' ').trim(); }

/* ───────────── the document's sources ───────────── */
const inDoc = () => A.mode === 'ed' && !!A.state.id;
function needDoc() { if (inDoc()) return true; A.toast('Open a document first.'); return false; }
/** The document's sources as last rendered; the text is rendered first when it has changed since (a source
    just added must count as in the document straight away). */
let renderedV = null, freshing = false;
function bibNow() {
  if (inDoc() && ta.value !== renderedV && !freshing) { freshing = true; try { A.rerender(); } catch (e) { console.error(e); } finally { freshing = false; } renderedV = ta.value; }
  return (A.R && A.R.doc && A.R.doc.bib) || {};
}
/** Offsets of the fenced blocks, front matter and % comments: citations and entries there don't count as text. */
function codeSpans(v) {
  const out = []; const fm = fmRange(v); if (fm) out.push([0, fm.b + 4]);
  const re = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[ \t]*$|(?![\s\S]))/gm; let m;
  while ((m = re.exec(v))) out.push([m.index, m.index + m[0].length, /^(`{3,}|~{3,})\s*(bib|bibtex)\b/i.test(m[0])]);
  return out;
}
/** Every key defined in the text now: BibTeX entries anywhere and [@key]: lines. */
function keysNow(v = ta.value) {
  const ks = new Set(Object.keys(bibNow())); let m;
  const re = /@\s*[a-zA-Z]+\s*[{(]\s*([^,\s{}()]+)\s*,/g; while ((m = re.exec(v))) ks.add(m[1]);
  const re2 = /^\[@([^\]\s]+)\]:/gm; while ((m = re2.exec(v))) ks.add(m[1]);
  ['comment', 'string', 'preamble'].forEach(k => ks.delete(k));
  return ks;
}
/** Where each key is cited: {key: [{a, line}]}. [@a; @b], \cite{a,b} and @key for a known source. */
function citesNow(v = ta.value) {
  const known = keysNow(v), spans = codeSpans(v), out = Object.create(null);
  const inCode = p => spans.some(([a, b]) => p >= a && p < b);
  const lineAt = p => { let n = 1, i = -1; while ((i = v.indexOf('\n', i + 1)) >= 0 && i < p) n++; return n; };
  const add = (k, a) => { if (!known.has(k) || inCode(a) || /^\s*%/.test(v.slice(v.lastIndexOf('\n', a - 1) + 1, a + 1))) return; (out[k] = out[k] || []).push({ a, line: lineAt(a) }); };
  let m;
  const grp = /\[(-?@[^\[\]]+)\]/g, groups = [];
  while ((m = grp.exec(v))) {
    groups.push([m.index, m.index + m[0].length]);
    if (v[m.index + m[0].length] === ':' && (m.index === 0 || v[m.index - 1] === '\n')) continue;   // a [@key]: reference line
    const g = m[1], r = /(?:^|[\s;,])-?@([\w:.\-]*\w)/g; let k; while ((k = r.exec(g))) add(k[1], m.index);
  }
  const cmd = /\\(?:cite[a-z]*|parencite|textcite|autocite|footcite|nocite)\*?(?:\[[^\]]*\]){0,2}\{([^}]*)\}/g;
  while ((m = cmd.exec(v))) m[1].split(',').map(x => x.trim()).filter(Boolean).forEach(k => add(k, m.index));
  const bare = /(^|[^\w@\\[;\-])@([A-Za-z](?:[\w:.\-]*\w)?)/g;
  while ((m = bare.exec(v))) { const a = m.index + m[1].length; if (groups.some(([x, y]) => a > x && a < y)) continue; add(m[2], a); }
  for (const k in out) out[k].sort((x, y) => x.a - y.a);
  return out;
}
/** The BibTeX entry for key in the text now: {a, b} from the @ to after its closing brace. */
function findEntry(key, v = ta.value) {
  const re = new RegExp('@\\s*[a-zA-Z]+\\s*([{(])\\s*' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*,', 'g'); let m;
  while ((m = re.exec(v))) {
    const open = m[1], close = open === '{' ? '}' : ')'; let d = 0, i = m.index + m[0].indexOf(open);
    for (; i < v.length; i++) { const c = v[i]; if (c === '\\') { i++; continue; } if (c === open || (open === '(' && c === '{')) d++; else if (c === close || (open === '(' && c === '}')) { d--; if (!d) return { a: m.index, b: i + 1 }; } }
  }
  return null;
}
/** Whole lines a..b (with the line break after), and one blank line around it so no gap is left behind. */
function lineSpan(v, a, b) {
  let s = v.lastIndexOf('\n', a - 1) + 1; if (v.slice(s, a).trim()) s = a;
  let e = v.indexOf('\n', b); if (e < 0) e = v.length; else if (v.slice(b, e).trim()) e = b; else e++;
  const before = v.slice(0, s), after = v.slice(e);
  if (/\n[ \t]*\n$/.test(before) && /^[ \t]*\n/.test(after)) e += after.indexOf('\n') + 1;
  else if (/\n[ \t]*\n$/.test(before) && /^(`{3,}|~{3,})/.test(after)) s = before.replace(/[ \t]*\n$/, '').length + 1;
  return { a: s, b: e };
}
/** Where a new entry goes: the end of the first ```bib block, or a new block at the end of the document. */
function planInsert(v, bib) {
  const lines = v.split('\n'); let pos = 0, open = null;
  for (const l of lines) {
    if (!open) { const m = l.match(/^(`{3,}|~{3,})\s*([\w-]*)/); if (m) open = { f: m[1], bib: /^(bib|bibtex)$/i.test(m[2]), start: pos + l.length + 1 }; }
    else if (l.trim().startsWith(open.f[0].repeat(open.f.length)) && /^(`{3,}|~{3,})\s*$/.test(l.trim())) {
      if (open.bib) { const inside = v.slice(open.start, pos); return { at: pos, text: (inside.trim() ? (/\n[ \t]*\n$/.test(inside) ? '' : inside.endsWith('\n') ? '\n' : '\n\n') : '') + bib + '\n' }; }
      open = null;
    }
    pos += l.length + 1;
  }
  return { at: v.length, text: (!v || /\n[ \t]*\n$/.test(v) ? '' : v.endsWith('\n') ? '\n' : '\n\n') + '```bib\n' + bib + '\n```\n' };
}
/** The citation to insert for key at the caret {a, b}, or over the half-typed key of a [@… suggestion (replace). */
function planCite(v, key, at, replace) {
  if (replace) { const after = v[replace.b] === ']' ? '' : ']'; return { a: replace.a, b: replace.b, text: key + after, caret: key.length + after.length }; }
  const a = at.a, b = at.b;
  // inside a [@… ] group on this line: add to it, before its closing bracket ([@] alone takes the key after its @)
  if (a === b) {
    const ls = v.lastIndexOf('\n', a - 1) + 1, le = (v.indexOf('\n', a) + 1 || v.length + 1) - 1;
    const lb = v.lastIndexOf('[', a - 1), rb = lb >= ls ? v.indexOf(']', lb) : -1;
    if (lb >= ls && rb >= a && rb <= le && /^\[-?@/.test(v.slice(lb, lb + 3)) && !v.slice(lb + 1, rb).includes('[')) {
      const inner = v.slice(lb + 1, rb);
      if (/^-?@\s*$/.test(inner)) { const p = lb + 1 + inner.indexOf('@') + 1; return { a: p, b: rb, text: key, caret: key.length + 1 }; }
      const t = (/;\s*$/.test(inner) ? (/\s$/.test(inner) ? '' : ' ') : '; ') + '@' + key;
      return { a: rb, b: rb, text: t, caret: t.length + 1 };
    }
  }
  // right after a [@…] group (as the caret is after citing): add to that group, so the sources print together
  if (a === b && v[a - 1] === ']') {
    const ls = v.lastIndexOf('\n', a - 1) + 1, lb = v.lastIndexOf('[', a - 1);
    if (lb >= ls && /^\[-?@/.test(v.slice(lb, lb + 3)) && !v.slice(lb + 1, a - 1).includes(']') && !v.slice(lb + 1, a - 1).includes('[') && v[a] !== ':' && v[a] !== '(') {
      const t = '; @' + key; return { a: a - 1, b: a - 1, text: t, caret: t.length + 1 };
    }
  }
  const pre = /[^\s(\[{"'“‘—–-]/.test(v[a - 1] || ' ') ? ' ' : '';
  const t = `${pre}[@${key}]`;
  return { a, b, text: t, caret: t.length };
}

/* ───────────── My sources: every source added, kept in this browser ───────────── */
function mineAll() { try { const a = JSON.parse(store.get(MINE_KEY) || '[]'); return Array.isArray(a) ? a.filter(s => s && s.fields && s.type) : []; } catch (e) { return []; } }
const sameSource = (x, y) => { const dx = normDoi(x.fields.doi), dy = normDoi(y.fields.doi); if (dx && dy) return dx === dy; const tx = normTitle(x.fields.title), ty = normTitle(y.fields.title); return !!tx && tx === ty && yearOf(x.fields) === yearOf(y.fields); };
function remember(srcs, keys = []) {
  let list = mineAll();
  srcs.forEach((s, i) => { const e = { type: s.type, fields: { ...s.fields }, at: Date.now() }; const k = keys[i] || s.key; if (k) e.key = k; list = [e].concat(list.filter(x => !sameSource(x, e))); });
  if (list.length > MINE_MAX) list = list.slice(0, MINE_MAX);
  store.set(MINE_KEY, JSON.stringify(list));
}
function forget(src) { store.set(MINE_KEY, JSON.stringify(mineAll().filter(x => !sameSource(x, src)))); }
/** The document's entry that is the same source (same DOI, or same title and year), or ''. */
function dupKey(src) {
  const b = bibNow();
  for (const k in b) { const e = b[k]; if (e && e.fields && sameSource({ fields: e.fields }, src)) return k; }
  return '';
}

/* ───────────── editing the text ───────────── */
let saved = null, replaceAt = null;   // the caret when the sheet opened, and a half-typed [@key to finish
function rememberCaret() { saved = { a: ta.selectionStart, b: ta.selectionEnd }; }
/** Shift the remembered caret after an edit at `at` that added `n` characters before it. */
function shiftSaved(at, n, len) {
  const sh = p => (p > at || (p === at && at !== len)) ? p + n : p;
  if (saved) saved = { a: sh(saved.a), b: sh(saved.b) };
  if (replaceAt) replaceAt = { a: sh(replaceAt.a), b: sh(replaceAt.b) };
}
/** Run an edit made while a sheet is open, and keep the remembered caret on the same text. */
function track(fn) {
  const v0 = ta.value; const r = fn(); const v1 = ta.value; if (v0 === v1) return r;
  let p = 0; const n = Math.min(v0.length, v1.length); while (p < n && v0[p] === v1[p]) p++;
  shiftSaved(p, v1.length - v0.length, v0.length); return r;
}
function prepare(srcs) {
  const c = C(); const ks = [...keysNow()]; ks.has = k => ks.includes(k);
  // a source's own key (pasted BibTeX, or the key it had in another document) is kept when it is free,
  // so citations already typed with it work; otherwise Galley makes one (smith2020deep)
  return srcs.map(s => {
    const own = typeof s.key === 'string' && /^[A-Za-z](?:[\w:.\-]*\w)?$/.test(s.key) && !ks.has(s.key) ? s.key : '';
    const key = own || c.makeKey(s, ks); ks.push(key); return { src: s, key, bib: c.toBibTeX(s, key) };
  });
}
/** Add sources to the document, leaving any open sheet open: one undo step. Returns their keys. */
function addQuietly(srcs) {
  const v = ta.value, items = prepare(srcs);
  const ins = planInsert(v, items.map(x => x.bib).join('\n\n'));
  A.replaceAllText(v.slice(0, ins.at) + ins.text + v.slice(ins.at), true);
  shiftSaved(ins.at, ins.text.length, v.length);
  remember(srcs, items.map(x => x.key)); A.rerenderSoon ? A.rerenderSoon() : A.rerender();
  return items.map(x => x.key);
}
/** Close the sheets, put the caret back and insert the citation (and the entry, when src is given): one undo step. */
function citeAndClose(key, src) {
  const v = ta.value; let bib = null;
  if (src) { const it = prepare([src])[0]; key = it.key; bib = planInsert(v, it.bib); }
  const at = saved || { a: ta.selectionStart, b: ta.selectionEnd };
  const c = planCite(v, key, at, replaceAt);
  let out = v, caret;
  if (bib && bib.at >= c.b) { out = v.slice(0, bib.at) + bib.text + v.slice(bib.at); out = out.slice(0, c.a) + c.text + out.slice(c.b); caret = c.a + c.caret; }
  else if (bib) { out = v.slice(0, c.a) + c.text + v.slice(c.b); out = out.slice(0, bib.at) + bib.text + out.slice(bib.at); caret = c.a + c.caret + bib.text.length; }
  else { out = v.slice(0, c.a) + c.text + v.slice(c.b); caret = c.a + c.caret; }
  A.closeSheets(false);
  if (A.mode !== 'ed') return key;
  ta.focus({ preventScroll: true });
  A.replaceAllText(out);
  ta.setSelectionRange(caret, caret); A.revealPos(caret); A.markActive && A.markActive(true);
  if (src) remember([src], [key]);
  saved = null; replaceAt = null;
  return key;
}
function backToEditor() {
  A.closeSheets(false);
  if (A.mode !== 'ed') return;
  ta.focus({ preventScroll: true });
  if (saved) { const n = ta.value.length; ta.setSelectionRange(Math.min(saved.a, n), Math.min(saved.b, n)); A.revealPos(ta.selectionStart); }
}

/* ───────────── styles ───────────── */
const STYLE = `
.xc{height:min(84vh,84dvh,760px)}
.xc header{flex-wrap:wrap;row-gap:6px}
.xc-style{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--mute);flex:none}
.xc-style select{font-size:13.5px;border:1px solid var(--field);border-radius:8px;background:var(--pane);color:var(--ink);min-height:calc(var(--tap) - 4px);padding:0 6px;max-width:190px}
@media (pointer:coarse){.xc-style select,.xc-set select{min-height:44px}}
.xc-tabs{display:flex;gap:4px;padding:10px 20px 0;border-bottom:1px solid var(--rule);flex:none;overflow-x:auto}
.xc-tabs [role=tab]{border:0;background:none;padding:8px 12px 10px;font-size:14px;font-weight:500;color:var(--mute);border-bottom:2px solid transparent;margin-bottom:-1px;min-height:var(--tap);white-space:nowrap}
.xc-tabs [role=tab]:hover{color:var(--ink)}
.xc-tabs [role=tab][aria-selected=true]{color:var(--ink);border-bottom-color:var(--focus)}
.xc .body{flex:1;min-height:0}
.xc-q{display:flex;gap:8px;align-items:stretch}
.xc-q .askin{flex:1;min-width:0}
.xc-q .tb{min-height:44px;padding:0 18px}
.xc-hint{margin:8px 0 0;font-size:12.5px;color:var(--mute);min-height:1.4em}
.xc-h{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin:18px 0 8px;display:flex;align-items:center;gap:10px}
.xc-h .tb{margin-left:auto;text-transform:none;letter-spacing:0;font-weight:500;color:var(--ink)}
.xc-list{display:grid;gap:10px}
.xc-card{border:1px solid var(--rule);border-radius:10px;padding:12px 14px;background:var(--pane)}
.xc-card:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.xc-card:focus-within{border-color:var(--line)}
.xc-kind{font-size:11.5px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--mute);display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.xc-kind .xc-badge{letter-spacing:0;text-transform:none;font-weight:500;font-size:12px;border-radius:5px;padding:1px 6px;background:var(--soft);border:1px solid var(--rule);color:var(--ink)}
.xc-kind .xc-badge.check{background:color-mix(in srgb,#E0A200 16%,var(--pane));border-color:color-mix(in srgb,#E0A200 45%,var(--rule))}
.xc-ct{font-size:15px;font-weight:600;margin:4px 0 2px;line-height:1.35;overflow-wrap:anywhere}
.xc-meta{margin:0;font-size:13px;color:var(--mute);overflow-wrap:anywhere}
.xc-ref{margin:8px 0 0;padding:9px 12px;border-radius:8px;background:var(--paper);color:#151515;border:1px solid var(--rule);font:14px/1.5 "Latin Modern Roman",KaTeX_Main,Georgia,serif;overflow-wrap:anywhere}
.xc-ref .xc-u{color:#1C4E7A}
.xc-ref .katex{font-size:1em}
.xc-it{margin:6px 0 0;font-size:12.5px;color:var(--mute)}
.xc-it code{font:12px var(--mono);color:var(--ink)}
.xc-itx{font:14px "Latin Modern Roman",KaTeX_Main,Georgia,serif;color:var(--ink)}
.xc-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.xc-dup,.xc-done{margin:8px 0 0;font-size:13px;color:var(--ink)}
.xc-done{color:var(--h-cmd);font-weight:500}
.xc-note{border:1px solid color-mix(in srgb,#E0A200 45%,var(--rule));background:color-mix(in srgb,#E0A200 10%,var(--pane));border-radius:9px;padding:10px 12px;font-size:13.5px;margin:12px 0 0;line-height:1.45}
.xc-note p{margin:0}
.xc-note ul{margin:6px 0 0;padding-left:18px}
.xc-note a{color:var(--focus);overflow-wrap:anywhere}
.xc-info{font-size:13px;color:var(--mute);margin:12px 0 0}
.xc-busy{display:flex;align-items:center;gap:12px;margin:16px 0 0;font-size:14px;flex-wrap:wrap}
.xc-spin{width:16px;height:16px;border-radius:50%;border:2px solid var(--rule);border-top-color:var(--focus);animation:xcspin .8s linear infinite;flex:none}
@keyframes xcspin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.xc-spin{animation-duration:2.4s}}
:root.reduce .xc-spin{animation-duration:2.4s}
.xc-err{margin:16px 0 0;border:1px solid color-mix(in srgb,var(--err) 40%,var(--rule));border-radius:9px;padding:12px 14px}
.xc-err p{margin:0;font-size:14px}
.xc-err .row{margin-top:10px!important}
.xc-ta{width:100%;min-height:150px;resize:vertical;border:1px solid var(--line);border-radius:9px;padding:10px 12px;font:13px/1.5 var(--mono);background:var(--pane);color:var(--ink)}
.xc-ta:focus{outline:2px solid var(--focus);outline-offset:-1px;border-color:transparent}
.xc-set{grid-template-columns:130px minmax(0,1fr);gap:10px 14px}
.xc-set>label,.xc-set>.lab{font-size:14px;color:var(--mute)}
.xc-set select{min-height:40px;border:1px solid var(--field);border-radius:9px;background:var(--pane);padding:0 8px;font-size:15px;justify-self:start;max-width:100%}
.xc-set .askin{height:40px;font-size:15px}
.xc-set .xc-hint2{grid-column:2;margin:-4px 0 0;font-size:12.5px;color:var(--mute)}
.xc-ppl{display:grid;gap:6px}
.xc-pr{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.xc-pr .askin{flex:1 1 120px;width:auto}
.xc-pr .xc-org{display:flex;align-items:center;gap:5px;font-size:12.5px;color:var(--mute);flex:none;min-height:var(--tap)}
.xc-pr .xc-org input{width:16px;height:16px;margin:0;accent-color:var(--focus)}
.xc-ib{border:1px solid var(--rule);background:var(--pane);border-radius:8px;min-width:var(--tap);min-height:var(--tap);display:inline-grid;place-items:center;color:var(--mute);font-size:15px;flex:none}
.xc-ib:hover:not(:disabled){background:var(--soft);color:var(--ink)}
.xc-ib:disabled{opacity:.35}
.xc-ppl>.tb{justify-self:start}
.xc-more{grid-column:1/-1;border-top:1px solid var(--rule);padding-top:8px}
.xc-more summary{font-size:14px;color:var(--mute);cursor:pointer;min-height:var(--tap);display:flex;align-items:center}
.xc-more .set{margin-top:8px}
.xc-pv{margin-top:18px}
.xc-pv .xc-ref{margin-top:0}
.xc-ferr{color:var(--err);font-size:13.5px;margin:12px 0 0}
.xc-foot{position:sticky;bottom:-22px;z-index:1;background:var(--pane);margin:16px -20px -22px;padding:12px 20px 22px;border-top:1px solid var(--rule);display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
.xsrc-top{display:flex;gap:10px 14px;align-items:center;flex-wrap:wrap;padding:12px 20px;border-bottom:1px solid var(--rule);flex:none}
.xsrc-top .askin{flex:1 1 200px;width:auto;height:38px;font-size:15px}
.xsrc-top .chk{display:flex;gap:8px;align-items:center;font-size:13.5px;min-height:var(--tap)}
.xsrc-top .chk input{width:17px;height:17px;margin:0;accent-color:var(--focus)}
.xsrc-top .tb.pri{margin-left:auto}
.xsrc-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.xsrc-it{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;border:1px solid var(--rule);border-radius:10px;padding:12px 14px}
.xsrc-it.nc{border-style:dashed}
.xsrc-n{font:13px var(--mono);color:var(--mute);min-width:2.4em;padding-top:10px}
.xsrc-it .xc-ref{margin:0}
.xsrc-sub{grid-column:2;display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap;font-size:12.5px;color:var(--mute)}
.xsrc-sub code{font:12px var(--mono);color:var(--ink)}
.xsrc-nc{color:var(--ink);background:var(--soft);border:1px solid var(--rule);border-radius:5px;padding:1px 6px}
.xsrc-it .xc-acts{grid-column:2;margin-top:4px}
.xc .tb.danger{color:var(--err)}
.xc-empty{text-align:center;padding:30px 10px;color:var(--mute)}
.xc-empty p{margin:0 0 14px;font-size:14.5px}
@media (max-width:600px){
  .xc{height:auto;max-height:min(92vh,92dvh)}
  .xc-tabs{padding:8px 12px 0}
  .xc-set{grid-template-columns:minmax(0,1fr);gap:4px 0}
  .xc-set>label,.xc-set>.lab{margin-top:8px}
  .xc-set .xc-hint2{grid-column:1;margin:0}
  .xc-foot{bottom:calc(-20px - env(safe-area-inset-bottom,0px));margin:14px -16px calc(-20px - env(safe-area-inset-bottom,0px));padding:12px 16px calc(20px + env(safe-area-inset-bottom,0px))}
  .xsrc-top{padding:10px 16px}
  .xsrc-top .tb.pri{margin-left:0}
  .xsrc-it{grid-template-columns:minmax(0,1fr)}
  .xsrc-n{padding:0}
  .xsrc-sub,.xsrc-it .xc-acts{grid-column:1}
  .xc-style select{max-width:150px}
  .xc-style>span{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
}
@media (forced-colors:active){.xc-tabs [role=tab][aria-selected=true]{border-bottom-color:Highlight}.xc-spin{border-top-color:Highlight}}
`;
if (!$('x-cite-css')) { const s = document.createElement('style'); s.id = 'x-cite-css'; s.textContent = STYLE; document.head.appendChild(s); }

function makeSheet(id, inner, cls) {
  const d = document.createElement('div'); d.className = 'scrim'; d.id = id;
  d.innerHTML = `<div class="sheet wide xc ${cls || ''}" role="dialog" aria-labelledby="${id}T">${inner}</div>`;
  d.addEventListener('mousedown', e => { if (e.target === d || e.target.closest('[data-close]')) { e.preventDefault(); A.closeSheets(); } });
  const t = $('toast'); (t ? t.parentNode : document.body).insertBefore(d, t || null);
  return d;
}
const isOpen = id => !!$(id) && $(id).classList.contains('show');

/* ───────────── result cards ───────────── */
const lists = { find: [], paste: [], mine: [] };
const added = new Map();   // source object → key it was added under, while the sheet is open
function cardHTML(src, list, i, o = {}) {
  const f = src.fields || {}, style = curStyle();
  // a web address Galley couldn't read: the details still need filling in, so that is the first thing offered
  let host = ''; if (!f.title && f.url) try { host = new URL(f.url).hostname.replace(/^www\./, ''); } catch (e) {}
  const stub = !f.title;
  const title = plain(f.title) || (host ? `Untitled page on ${host}` : 'Untitled');
  const meta = [namesShort(f), container(f), yearOf(f)].filter(Boolean).map(esc).join(' · ');
  const dk = added.get(src) || dupKey(src), isAdded = added.has(src);
  const check = src.found && (src.found.confidence === 'check' || src.found.via === 'claude');
  const id = `xc-${list}-${i}`;
  let cite = ''; try { cite = citeText(src.type, f, style, { n: nextN(dk) }); } catch (e) {}
  const acts = dk
    ? `<button type="button" class="tb pri" data-act="citekey" data-key="${esc(dk)}">${isAdded ? 'Cite it' : 'Cite the existing one'}</button>`
    : stub ? `<button type="button" class="tb pri" data-act="edit">Fill in the details</button><button type="button" class="tb" data-act="addcite">Add and cite as it is</button>`
    : `<button type="button" class="tb pri" data-act="addcite">Add and cite</button><button type="button" class="tb" data-act="add">Add</button>`;
  return `<article class="xc-card" tabindex="${i ? -1 : 0}" data-list="${list}" data-i="${i}" aria-labelledby="${id}">
    <div class="xc-kind"><span>${esc(typeLabel(src.type))}</span>${check ? '<span class="xc-badge check">Check the details</span>' : ''}</div>
    <h3 class="xc-ct" id="${id}" dir="auto">${esc(title)}</h3>
    ${meta ? `<p class="xc-meta" dir="auto">${meta}</p>` : ''}
    <div class="xc-ref" aria-label="Reference in ${esc(styleLabel(style))}" dir="auto">${refHTML(refText(src.type, f, style))}</div>
    ${cite ? `<p class="xc-it">In the text: <span class="xc-itx">${refHTML(cite)}</span></p>` : ''}
    ${isAdded ? `<p class="xc-done">Added to your sources as @${esc(dk)}.</p>` : dk ? `<p class="xc-dup">Already in this document as @${esc(dk)}.</p>` : ''}
    <div class="xc-acts">${acts}${stub && !dk ? '' : `<button type="button" class="tb" data-act="edit">${dk ? 'Add a copy with changes' : 'Edit details first'}</button>`}${o.forget ? '<button type="button" class="tb" data-act="forget">Forget</button>' : ''}</div>
  </article>`;
}
const safeLink = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.href : ''; } catch (e) { return ''; } };
function claudeNote(res) {
  const srcs = (res.sources || []).map(s => ({ url: safeLink(s && s.url), title: s && s.title ? String(s.title) : '' })).filter(s => s.url).slice(0, 8);
  return `<div class="xc-note" role="note"><p><strong>Found with Claude using web search: check the details.</strong> Compare them with the source before you cite it.</p>${srcs.length ? `<ul>${srcs.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title ? `${s.title} (${new URL(s.url).hostname})` : s.url)}</a></li>`).join('')}</ul>` : ''}</div>`;
}
function drawResults(el, list, res, many) {
  const items = res.items || []; lists[list] = items;
  const viaClaude = res.via === 'claude' || items.some(s => s.found && s.found.via === 'claude');
  const fresh = items.filter(s => !dupKey(s) && !added.has(s)).length;
  el.innerHTML = `${viaClaude ? claudeNote(res) : ''}${res.note && !viaClaude ? `<p class="xc-info">${esc(res.note)}</p>` : ''}
    <h3 class="xc-h"><span>${items.length === 1 ? '1 result' : `${items.length} results`}</span>${many && items.length > 1 && fresh > 1 ? `<button type="button" class="tb" data-act="addall">Add all ${fresh}</button>` : ''}</h3>
    <div class="xc-list">${items.map((s, i) => cardHTML(s, list, i)).join('')}</div>`;
}
function drawBusy(el, msg) {
  el.innerHTML = `<div class="xc-busy" role="status"><span class="xc-spin" aria-hidden="true"></span><span class="xc-bm">${esc(msg)}</span><button type="button" class="tb" data-act="cancel">Cancel</button></div>`;
}
function drawError(el, msg, opts = {}) {
  el.innerHTML = `<div class="xc-err" role="alert"><p>${esc(msg)}</p><div class="row">${opts.fill !== false ? '<button type="button" class="tb" data-act="fillq">Fill in the details</button>' : ''}${opts.paste !== false ? '<button type="button" class="tb" data-act="topaste">Paste a reference</button>' : ''}</div></div>`;
}
function redrawPreviews() {
  syncStyleSelects();
  if (isOpen('xCiteS')) {
    ['find', 'paste'].forEach(l => { const el = $(l === 'find' ? 'xCiteR' : 'xCitePR'); if (el && el.querySelector('.xc-card[data-list="' + l + '"]')) redrawList(el, l); });
    if ($('xCiteR')?.querySelector('[data-list="mine"]')) drawMine();
    drawFormPreview();
  }
  if (isOpen('xSrcS')) drawSources();
}
/** Redraw the cards of a list in place, keeping focus on the same button. */
function redrawList(el, list) {
  const f = document.activeElement, card = f && f.closest && f.closest('.xc-card'), act = f && f.dataset ? f.dataset.act : '';
  const i = card ? card.dataset.i : null;
  el.querySelectorAll(`.xc-card[data-list="${list}"]`).forEach(c => { const s = lists[list][+c.dataset.i]; if (s) { c.outerHTML = cardHTML(s, list, +c.dataset.i, { forget: list === 'mine' }); } });
  const hdr = el.querySelector('[data-act=addall]'); if (hdr) { const n = lists[list].filter(s => !dupKey(s) && !added.has(s)).length; if (n > 1) hdr.textContent = `Add all ${n}`; else hdr.remove(); }
  if (i != null) { const c = el.querySelector(`.xc-card[data-list="${list}"][data-i="${i}"]`); const b = c && (c.querySelector(`[data-act="${act}"]`) || c.querySelector('.tb.pri')); (b || c)?.focus({ preventScroll: true }); }
}

/* ───────────── the Cite a source sheet ───────────── */
let citeS = null, tab = 'find', ac = null, busyT = 0;
const TABS = [['find', 'Find'], ['paste', 'Paste'], ['fill', 'Fill in']];
function buildCite() {
  citeS = makeSheet('xCiteS', `
    <header><h2 id="xCiteST">Cite a source</h2>${styleSelect('xCiteSty')}<button type="button" class="x" data-close aria-label="Close">×</button></header>
    <div class="xc-tabs" role="tablist" aria-label="How to add the source">${TABS.map(([k, t]) => `<button type="button" role="tab" id="xCiteTab-${k}" aria-controls="xCiteP-${k}" aria-selected="${k === 'find'}" tabindex="${k === 'find' ? 0 : -1}" data-tab="${k}">${t}</button>`).join('')}</div>
    <div class="body">
      <section id="xCiteP-find" role="tabpanel" aria-labelledby="xCiteTab-find">
        <form class="xc-q" role="search" id="xCiteF"><input id="xCiteQ" class="askin" type="search" placeholder="DOI, ISBN, URL, arXiv or PubMed ID, or title" aria-label="DOI, ISBN, URL, arXiv or PubMed ID, or title" aria-describedby="xCiteHint" autocomplete="off" spellcheck="false" autocapitalize="off" enterkeyhint="search"><button type="submit" class="tb pri" id="xCiteGo">Find</button></form>
        <p class="xc-hint" id="xCiteHint"></p>
        <div id="xCiteR"></div>
      </section>
      <section id="xCiteP-paste" role="tabpanel" aria-labelledby="xCiteTab-paste" hidden>
        <label for="xCitePT" class="xc-hint" style="display:block;margin:0 0 8px">Paste BibTeX, RIS, CSL-JSON, a PubMed record or a reference copied from a reference list.</label>
        <textarea id="xCitePT" class="xc-ta" spellcheck="false" autocapitalize="off" placeholder="@article{…}  or  Smith, J. (2020). Title. Journal, 12(3), 45–67."></textarea>
        <div class="row"><button type="button" class="tb pri" id="xCiteRead">Read</button><span class="xc-hint" style="margin:0">${A.IS_MAC ? '⌘' : 'Ctrl+'}Enter reads it too.</span></div>
        <div id="xCitePR"></div>
      </section>
      <section id="xCiteP-fill" role="tabpanel" aria-labelledby="xCiteTab-fill" hidden><div id="xCiteFill"></div></section>
    </div>`, 'xc-cite');
  citeS.querySelector('.sheet').setAttribute('aria-labelledby', 'xCiteST');
  const q = $('xCiteQ');
  $('xCiteF').addEventListener('submit', e => { e.preventDefault(); runFind(); });
  q.addEventListener('input', () => { if (!ac) drawMine(); hint(); });
  q.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { const c = $('xCiteR').querySelector('.xc-card'); if (c) { e.preventDefault(); focusCard(c); } } });
  $('xCiteSty').addEventListener('change', e => setStyle(e.target.value));
  // tabs: click, or the arrow keys
  const tl = citeS.querySelector('[role=tablist]');
  tl.addEventListener('click', e => { const b = e.target.closest('[role=tab]'); if (b) showTab(b.dataset.tab, true); });
  tl.addEventListener('keydown', e => {
    const bs = [...tl.querySelectorAll('[role=tab]')], i = bs.indexOf(document.activeElement); if (i < 0) return;
    const d = { ArrowRight: 1, ArrowLeft: -1, Home: -99, End: 99 }[e.key]; if (!d) return;
    e.preventDefault(); const j = d === -99 ? 0 : d === 99 ? bs.length - 1 : (i + d + bs.length) % bs.length;
    showTab(bs[j].dataset.tab, false); bs[j].focus();
  });
  $('xCiteRead').addEventListener('click', runPaste);
  $('xCitePT').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); runPaste(); } });
  // the cards: buttons, arrow keys between cards, Enter on a card adds and cites it
  citeS.querySelector('.body').addEventListener('click', onCardClick);
  citeS.querySelector('.body').addEventListener('keydown', onCardKey);
  // closing the sheet stops a lookup that is still running
  new MutationObserver(() => { if (!citeS.classList.contains('show')) { stop(); added.clear(); } }).observe(citeS, { attributes: true, attributeFilter: ['class'] });
}
function showTab(k, focusPanel) {
  tab = k;
  citeS.querySelectorAll('[role=tab]').forEach(b => { const on = b.dataset.tab === k; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  TABS.forEach(([t]) => { $('xCiteP-' + t).hidden = t !== k; });
  if (k === 'fill' && !$('xCiteFill').firstChild) openForm(null);
  if (focusPanel) requestAnimationFrame(() => { const f = k === 'find' ? $('xCiteQ') : k === 'paste' ? $('xCitePT') : $('xCiteFill').querySelector('select,input'); f && f.focus(); });
}
function hint() {
  const q = $('xCiteQ').value.trim(), c = C(), h = $('xCiteHint');
  if (!q) { h.textContent = 'Galley looks it up in Crossref, DataCite, Open Library and PubMed.'; return; }
  if (!c) { h.textContent = ''; return; }
  let k = ''; try { k = c.detect(q).kind; } catch (e) {}
  if (k === 'search' && $('xCiteR').querySelector('.xc-card[data-list="mine"]')) { h.textContent = 'Pick one of your sources below, or press Enter to search for it.'; return; }
  h.textContent = { doi: 'Looks like a DOI. Press Enter to look it up.', isbn: 'Looks like an ISBN. Press Enter to look up the book.', arxiv: 'Looks like an arXiv ID. Press Enter to look it up.', pmid: 'Looks like a PubMed ID. Press Enter to look it up.', url: 'A web address. Press Enter to make a website source from it.', bibtex: 'Looks like BibTeX. Press Enter to read it.', ris: 'Looks like RIS. Press Enter to read it.', csl: 'Looks like CSL-JSON. Press Enter to read it.', formatted: 'Looks like a formatted reference. Press Enter to read it.', search: 'Press Enter to search by title and author.' }[k] || 'Press Enter to look it up.';
}
function stop() { if (ac) { ac.abort(); ac = null; } clearTimeout(busyT); }
const shortQ = q => q.length > 48 ? q.slice(0, 46) + '…' : q;
async function runFind() {
  const q = $('xCiteQ').value.trim(), el = $('xCiteR');
  if (!q) { drawMine(); $('xCiteQ').focus(); return; }
  const c = C(); if (!c) { drawError(el, LOAD_ERR, { fill: false, paste: false }); return; }
  stop(); const ctl = ac = new AbortController();
  drawBusy(el, `Looking up ${shortQ(q)}…`);
  busyT = setTimeout(() => { const m = el.querySelector('.xc-bm'); if (m && ac === ctl) m.textContent = window.claude ? 'Still looking. A web search can take up to a minute.' : 'Still looking. Some databases are slow to answer.'; }, 4000);
  try {
    let kind = 'search'; try { kind = c.detect(q).kind; } catch (e) {}
    let res;
    if (kind === 'bibtex' || kind === 'ris' || kind === 'csl') res = { items: c.parse(q), via: 'pasted' };
    else res = await c.lookup(q, { signal: ctl.signal, claude: true });
    if (ac !== ctl) return;
    if (Array.isArray(res)) res = { items: res };
    if (!res || !res.items || !res.items.length) throw new Error('Nothing was found for that. Check it, or fill in the details yourself.');
    if (res.via === 'claude') res.items.forEach(s => { s.found = s.found || { via: 'claude', confidence: 'check' }; });
    drawResults(el, 'find', res, kind === 'bibtex' || kind === 'ris' || kind === 'csl');
    const first = el.querySelector('.xc-card'); if (first && document.activeElement === $('xCiteGo')) first.focus();
  } catch (err) {
    if (ac !== ctl || ctl.signal.aborted || (err && err.name === 'AbortError')) return;
    drawError(el, (err && err.message) || 'That lookup didn’t work. Try again, or fill in the details.');
  } finally { if (ac === ctl) { ac = null; clearTimeout(busyT); hint(); } }
}
async function runPaste() {
  const t = $('xCitePT').value.trim(), el = $('xCitePR');
  if (!t) { $('xCitePT').focus(); el.innerHTML = '<p class="xc-ferr" role="alert">Paste a reference first.</p>'; return; }
  const c = C(); if (!c) { drawError(el, LOAD_ERR, { fill: false, paste: false }); return; }
  stop(); const ctl = ac = new AbortController();
  drawBusy(el, 'Reading…');
  busyT = setTimeout(() => { const m = el.querySelector('.xc-bm'); if (m && ac === ctl) m.textContent = 'Still reading. This can take a few seconds.'; }, 4000);
  try {
    let items = [], res = {}; try { items = c.parse(t) || []; } catch (e) { items = []; }
    if (!items.length) {
      // a formatted reference (or a lone DOI, ISBN…) is looked up first, so it comes back exact when a database has it
      let kind = 'search'; try { kind = c.detect(t).kind; } catch (e) {}
      if (kind !== 'search') { try { res = (await c.lookup(t, { signal: ctl.signal, claude: true })) || {}; items = res.items || []; } catch (e) { if (ctl.signal.aborted || (e && e.name === 'AbortError')) throw e; res = {}; } }
      if (!items.length) { res = {}; items = (await c.parseFormatted(t, { signal: ctl.signal, claude: true })) || []; }
    }
    if (ac !== ctl) return;
    if (!items.length) throw new Error('Galley couldn’t read a reference in that. Check what you pasted, or fill in the details.');
    drawResults(el, 'paste', { ...res, items, via: res.via || (items.some(s => s.found && s.found.via === 'claude') ? 'claude' : 'pasted') }, true);
    el.querySelector('.xc-card')?.focus();
  } catch (err) {
    if (ac !== ctl || ctl.signal.aborted || (err && err.name === 'AbortError')) return;
    drawError(el, (err && err.message) || 'Galley couldn’t read that.', { paste: false });
  } finally { if (ac === ctl) { ac = null; clearTimeout(busyT); } }
}
/** My sources, shown in the Find tab while the search field is empty (or filtered by what is typed). */
function drawMine() {
  const el = $('xCiteR'); if (!el) return;
  const q = $('xCiteQ').value.trim().toLowerCase();
  if (q && el.querySelector('.xc-card[data-list="find"], .xc-err, .xc-busy') && !el.querySelector('[data-list="mine"]')) return;
  let all = mineAll();
  if (q) { const ws = q.split(/\s+/); all = all.filter(s => { const h = (plain(s.fields.title) + ' ' + namesShort(s.fields, 9) + ' ' + yearOf(s.fields) + ' ' + (s.fields.doi || '')).toLowerCase(); return ws.every(w => h.includes(w)); }); }
  lists.mine = all.slice(0, 20);
  if (!lists.mine.length) { el.innerHTML = q ? '' : '<p class="xc-info">Sources you add are kept in this browser, so you can add them to other documents quickly.</p>'; return; }
  el.innerHTML = `<h3 class="xc-h"><span>${q ? 'From your sources' : 'Recent sources'}</span></h3><div class="xc-list">${lists.mine.map((s, i) => cardHTML(s, 'mine', i, { forget: true })).join('')}</div>`;
}
function focusCard(c) { c.closest('.xc-list, .xsrc-list')?.querySelectorAll('[tabindex="0"].xc-card').forEach(x => { if (x !== c) x.tabIndex = -1; }); c.tabIndex = 0; c.focus(); c.scrollIntoView({ block: 'nearest' }); }
function onCardKey(e) {
  const card = e.target.closest('.xc-card'); if (!card) return;
  if (e.target.matches('input,textarea,select')) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const cards = [...card.parentNode.querySelectorAll('.xc-card')], i = cards.indexOf(card), t = cards[i + (e.key === 'ArrowDown' ? 1 : -1)];
    e.preventDefault();
    if (t) focusCard(t); else if (e.key === 'ArrowUp' && card.dataset.list !== 'paste') $('xCiteQ').focus();
    return;
  }
  if (e.key === 'Enter' && e.target === card) { e.preventDefault(); card.querySelector('.tb.pri')?.click(); }
}
function onCardClick(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const k = b.dataset.act, card = b.closest('.xc-card');
  const src = card ? lists[card.dataset.list][+card.dataset.i] : null;
  if (k === 'cancel') { stop(); b.closest('.xc-busy').outerHTML = '<p class="xc-info">Stopped.</p>'; (tab === 'paste' ? $('xCitePT') : $('xCiteQ')).focus(); return; }
  if (k === 'fillq') { showTab('fill'); openForm(fromQuery($('xCiteQ').value.trim())); focusForm(); return; }
  if (k === 'topaste') { showTab('paste', true); return; }
  if (k === 'addall') {
    const list = b.closest('#xCitePR') ? 'paste' : 'find';
    const srcs = lists[list].filter(s => !dupKey(s) && !added.has(s)); if (!srcs.length) return;
    if (!C()) return A.toast(LOAD_ERR, 4000);
    const keys = addQuietly(srcs); srcs.forEach((s, i) => added.set(s, keys[i]));
    A.toast(`Added ${srcs.length} sources. Cite them with [@key] or from Sources.`, 4000);
    redrawList(b.closest('#xCitePR') ? $('xCitePR') : $('xCiteR'), list); b.closest('#xCitePR, #xCiteR')?.querySelector('.xc-card .tb.pri')?.focus();
    return;
  }
  if (!src) return;
  if (k === 'forget') { forget(src); drawMine(); A.toast('Removed from your sources in this browser.'); ($('xCiteR').querySelector('.xc-card') || $('xCiteQ')).focus(); return; }
  if (k === 'edit') { showTab('fill'); openForm(src, { mode: 'new' }); focusForm(); return; }
  if (!C()) { A.toast(LOAD_ERR, 4000); return; }
  if (k === 'citekey') { const key = b.dataset.key, ex = bibNow()[key]; citeAndClose(key); A.toast(`Cited ${shortName(ex && ex.fields ? { fields: ex.fields } : src)}.`); return; }
  if (k === 'addcite') { const key = citeAndClose(null, src); A.toast(`Added ${shortName(src)} to your sources and cited it as @${key}.`, 3500); return; }
  if (k === 'add') {
    const [key] = addQuietly([src]); added.set(src, key);
    const list = card.dataset.list, i = card.dataset.i, box = card.closest('#xCiteR, #xCitePR') || card.parentNode;
    redrawList(box, list);
    box.querySelector(`.xc-card[data-list="${list}"][data-i="${i}"] .tb.pri`)?.focus();
    A.toast(`Added ${shortName(src)} to your sources.`);
  }
}
/** A Fill in form started from what was typed in the search field. */
function fromQuery(q) {
  const f = {}; let type = 'article', kind = 'search';
  const c = C(); if (c && q) try { const d = c.detect(q); kind = d.kind; q = d.value || q; } catch (e) {}
  if (kind === 'doi') f.doi = q.trim().replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  else if (kind === 'isbn') { type = 'book'; f.isbn = q; }
  else if (kind === 'url') { type = 'online'; f.url = q; f.urldate = isoToday(); }
  else if (kind === 'arxiv') { type = 'misc'; f.eprint = q.replace(/^arxiv:\s*/i, ''); f.eprinttype = 'arxiv'; }
  else if (kind === 'pmid') f.pmid = q.replace(/\D/g, '');
  else if (q && kind === 'search') f.title = q;
  return { type, fields: f };
}
const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Open the Cite a source sheet. o: {tab, query, replace:{a,b} (a half-typed [@key to finish), source, editKey, back} */
function openCite(o = {}) {
  if (!needDoc()) return;
  if (!citeS) buildCite();
  rememberCaret(); replaceAt = o.replace || null; added.clear(); stop();
  syncStyleSelects();
  $('xCiteQ').value = o.query || '';
  $('xCitePR').innerHTML = '';
  $('xCiteR').innerHTML = '';
  const c = C(); if (!c) drawError($('xCiteR'), LOAD_ERR, { fill: false, paste: false }); else drawMine();
  hint();
  $('xCiteST').textContent = o.editKey ? 'Edit source' : 'Cite a source';
  citeS.querySelector('.xc-tabs').hidden = !!o.editKey;
  if (o.source || o.editKey) { openForm(o.source, { mode: o.editKey ? 'edit' : 'new', key: o.editKey, back: o.back }); showTab('fill'); }
  else { $('xCiteFill').innerHTML = ''; showTab(o.tab || 'find'); }
  A.openSheet('xCiteS', o.source || o.editKey ? '#xCiteType' : o.tab === 'paste' ? '#xCitePT' : o.tab === 'fill' ? '#xCiteType' : '#xCiteQ');
}

/* ───────────── Fill in ───────────── */
const FORM_TYPES = [['article', 'Journal article'], ['book', 'Book'], ['incollection', 'Book chapter'], ['inproceedings', 'Conference paper'], ['online', 'Website'], ['techreport', 'Report'], ['thesis', 'Thesis'], ['dataset', 'Dataset'], ['software', 'Software'], ['misc', 'Other']];
const LAYOUT = {
  article: ['author', 'title', 'journal', 'date', 'volume', 'number', 'pages', 'doi', 'url'],
  book: ['author', 'editor', 'title', 'edition', 'publisher', 'address', 'date', 'isbn', 'doi', 'url'],
  incollection: ['author', 'title', 'editor', 'booktitle', 'edition', 'publisher', 'address', 'date', 'pages', 'isbn', 'doi', 'url'],
  inproceedings: ['author', 'title', 'booktitle', 'editor', 'publisher', 'address', 'date', 'pages', 'doi', 'url'],
  online: ['author', 'title', 'howpublished', 'date', 'url', 'urldate'],
  techreport: ['author', 'title', 'institution', 'type', 'number', 'address', 'date', 'doi', 'url'],
  thesis: ['author', 'title', 'degree', 'school', 'address', 'date', 'doi', 'url'],
  dataset: ['author', 'title', 'publisher', 'date', 'doi', 'url', 'urldate'],
  software: ['author', 'title', 'publisher', 'date', 'doi', 'url', 'urldate'],
  misc: ['author', 'title', 'howpublished', 'date', 'doi', 'url', 'urldate'],
};
const MORE = ['note', 'language', 'issn', 'urldate', 'isbn'];
/** The optional fields under More details for a type: the access date for anything online, ISSN for journals, ISBN for books. */
const moreFor = t => MORE.filter(k => !LAYOUT[t].includes(k) && (k === 'note' || k === 'language' || (k === 'issn' && t === 'article') || (k === 'isbn' && /^(book|incollection|inproceedings|techreport)$/.test(t)) || (k === 'urldate' && t !== 'book' && t !== 'thesis')));
const FIELD = {
  title: { l: 'Title', by: { incollection: 'Chapter title', inproceedings: 'Paper title', online: 'Page title' } },
  journal: { l: 'Journal' },
  booktitle: { l: 'Book title', by: { inproceedings: 'Proceedings or conference' } },
  date: { l: 'Year or date', ph: '2020, or 2020-05-14', by: { online: 'Published' }, hint: { online: 'Leave it empty if the page has no date.' } },
  volume: { l: 'Volume', ph: '12', w: 'short' }, number: { l: 'Issue', by: { techreport: 'Report number' }, w: 'short' },
  pages: { l: 'Pages', ph: '45–67', w: 'short' }, edition: { l: 'Edition', ph: '2', w: 'short', hint: { book: 'Leave it empty for a first edition.' } },
  publisher: { l: 'Publisher', by: { dataset: 'Repository or publisher', software: 'Publisher or platform' }, ph: '', phby: { dataset: 'Zenodo', software: 'GitHub' } },
  address: { l: 'Place', ph: 'City' }, isbn: { l: 'ISBN', w: 'short' }, issn: { l: 'ISSN', w: 'short' },
  doi: { l: 'DOI', ph: '10.1000/xyz123' }, url: { l: 'Web address', ph: 'https://' },
  urldate: { l: 'Accessed', type: 'date', hint: { online: 'The day you read it.' } },
  howpublished: { l: 'Published in or by', by: { online: 'Website name' }, phby: { online: 'BBC News' } },
  institution: { l: 'Institution' }, school: { l: 'University' }, type: { l: 'Report type', ph: 'Technical report' },
  note: { l: 'Note' }, language: { l: 'Language', ph: 'English', w: 'short' },
};
let FI = null;   // the form: {mode, key, back, type, degree, f:{}, author:[], editor:[], extra:{}}
const MONTH = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function dateUI(f) {
  if (f.date) return f.date;
  const y = String(f.year || '').trim(); if (!y) return '';
  const m = String(f.month || '').trim().toLowerCase(); if (!m) return y;
  const k = /^\d+$/.test(m) ? +m : MONTH.indexOf(m.slice(0, 3)) + 1;
  return k >= 1 && k <= 12 ? `${y}-${String(k).padStart(2, '0')}` : y;
}
function openForm(src, o = {}) {
  src = src || { type: 'article', fields: {} };
  const f = { ...(src.fields || {}) };
  let type = src.type || 'misc', degree = 'phd';
  if (type === 'phdthesis' || type === 'mastersthesis' || type === 'thesis') { degree = type === 'mastersthesis' ? 'masters' : 'phd'; type = 'thesis'; }
  else if (type === 'inbook') type = 'incollection';
  else if (type === 'conference') type = 'inproceedings';
  else if (type === 'webpage' || type === 'www') type = 'online';
  else if (type === 'report') type = 'techreport';
  else if (!LAYOUT[type]) type = 'misc';
  const shown = new Set([...Object.values(LAYOUT).flat(), ...MORE, 'year', 'month']);
  const extra = {}; Object.keys(f).forEach(k => { if (!shown.has(k)) extra[k] = f[k]; });
  const ppl = s => people(s).map(p => ({ last: p.last, first: p.first, org: p.org, isOrg: !!p.org }));
  FI = { mode: o.mode || 'new', key: o.key || '', back: o.back || null, type, degree, f: { ...f, date: dateUI(f) }, author: ppl(f.author), editor: ppl(f.editor), extra, origType: src.type };
  if (!FI.author.length) FI.author.push({ last: '', first: '', org: '', isOrg: false });
  if (type === 'online' && !FI.f.urldate && FI.mode === 'new') { FI.f.urldate = isoToday(); FI.autoDate = true; }
  drawForm();
}
const fid = k => 'xCiteF-' + k;
/** Focus the first empty field of the form (the title of a website still to fill in), or its Type. */
function focusForm() {
  const el = $('xCiteFill'); const f = [...el.querySelectorAll('.xc-set input.askin')].find(x => !x.value && x.offsetParent !== null);
  (f || $('xCiteType'))?.focus();
}
function fieldHTML(k) {
  const t = FI.type, d = FIELD[k] || { l: k };
  const label = (d.by && d.by[t]) || d.l, ph = (d.phby && d.phby[t]) || d.ph || '', h = d.hint && d.hint[t];
  if (k === 'author' || k === 'editor') return `<span class="lab" id="${fid(k)}L">${k === 'author' ? 'Authors' : 'Editors'}</span><div class="xc-ppl" role="group" aria-labelledby="${fid(k)}L" data-ppl="${k}">${pplHTML(k)}</div>`;
  if (k === 'degree') return `<label for="${fid(k)}">Degree</label><select id="${fid(k)}" data-f="degree"><option value="phd"${FI.degree === 'phd' ? ' selected' : ''}>PhD or doctorate</option><option value="masters"${FI.degree === 'masters' ? ' selected' : ''}>Master’s</option></select>`;
  const v = FI.f[k] == null ? '' : String(FI.f[k]);
  return `<label for="${fid(k)}">${esc(label)}</label><input class="askin" id="${fid(k)}" data-f="${k}" type="${d.type || (k === 'url' ? 'url' : 'text')}" value="${esc(v)}"${ph ? ` placeholder="${esc(ph)}"` : ''} autocomplete="off"${/^(doi|url|isbn|issn|pages|volume|number)$/.test(k) ? ' spellcheck="false" autocapitalize="off"' : ''}${d.w === 'short' ? ' style="max-width:220px"' : ''}${h ? ` aria-describedby="${fid(k)}H"` : ''}>${h ? `<p class="xc-hint2" id="${fid(k)}H">${esc(h)}</p>` : ''}`;
}
function pplHTML(role) {
  const L = FI[role], who = role === 'author' ? 'author' : 'editor';
  return L.map((p, i) => {
    const n = `${who} ${i + 1}`;
    return `<div class="xc-pr" data-i="${i}">${p.isOrg
      ? `<input class="askin" data-p="org" value="${esc(p.org || '')}" placeholder="Organization name" aria-label="Organization name, ${n}" autocomplete="off">`
      : `<input class="askin" data-p="last" value="${esc(p.last || '')}" placeholder="Last name" aria-label="Last name, ${n}" autocomplete="off"><input class="askin" data-p="first" value="${esc(p.first || '')}" placeholder="First names" aria-label="First names, ${n}" autocomplete="off">`}
      <label class="xc-org"><input type="checkbox" data-p="isOrg"${p.isOrg ? ' checked' : ''}> Organization</label>
      <button type="button" class="xc-ib" data-pa="up" aria-label="Move ${n} up"${i ? '' : ' disabled'}>↑</button><button type="button" class="xc-ib" data-pa="down" aria-label="Move ${n} down"${i < L.length - 1 ? '' : ' disabled'}>↓</button><button type="button" class="xc-ib" data-pa="del" aria-label="Remove ${n}">×</button></div>`;
  }).join('') + `<button type="button" class="tb" data-pa="add">Add ${role === 'author' ? 'an author' : 'an editor'}</button>`;
}
function drawForm() {
  const el = $('xCiteFill'); const lay = LAYOUT[FI.type];
  const more = moreFor(FI.type);
  const hasMore = more.some(k => FI.f[k]);
  el.innerHTML = `<div class="set xc-set">
      <label for="xCiteType">Type</label><select id="xCiteType">${FORM_TYPES.map(([k, t]) => `<option value="${k}"${k === FI.type ? ' selected' : ''}>${t}</option>`).join('')}</select>
      ${lay.map(fieldHTML).join('')}
      <details class="xc-more"${hasMore ? ' open' : ''}><summary>More details</summary><div class="set xc-set">${more.map(fieldHTML).join('')}</div></details>
    </div>
    <div class="xc-pv"><h3 class="xc-h"><span>Preview</span></h3><div class="xc-ref" id="xCiteFP" aria-live="polite" dir="auto"></div><p class="xc-it" id="xCiteFC"></p></div>
    <p class="xc-ferr" id="xCiteFE" role="alert" hidden></p>
    <div class="xc-foot">${FI.mode === 'edit'
      ? `<button type="button" class="tb" data-fa="cancel">Cancel</button><button type="button" class="tb pri" data-fa="save">Save changes</button>`
      : `<button type="button" class="tb" data-fa="add">Add</button><button type="button" class="tb pri" data-fa="addcite">Add and cite</button>`}</div>`;
  if (!el.dataset.wired) wireForm(el);
  drawFormPreview();
}
function wireForm(el) {
  el.dataset.wired = '1';
  el.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.f) { FI.f[t.dataset.f] = t.value; drawFormPreview(); return; }
    const pr = t.closest('.xc-pr'); if (pr && t.dataset.p && t.dataset.p !== 'isOrg') { FI[pr.closest('[data-ppl]').dataset.ppl][+pr.dataset.i][t.dataset.p] = t.value; drawFormPreview(); }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'xCiteType') {
      FI.type = t.value;
      // a website gets today as its access date; one Galley filled in goes again for types that don't show it
      if (FI.type === 'online' && !FI.f.urldate) { FI.f.urldate = isoToday(); FI.autoDate = true; }
      else if (FI.autoDate && !moreFor(FI.type).includes('urldate') && !LAYOUT[FI.type].includes('urldate')) { delete FI.f.urldate; FI.autoDate = false; }
      drawForm(); $('xCiteType').focus(); return;
    }
    if (t.dataset.f === 'urldate') FI.autoDate = false;
    if (t.dataset.f === 'degree') { FI.degree = t.value; drawFormPreview(); return; }
    const pr = t.closest('.xc-pr');
    if (pr && t.dataset.p === 'isOrg') {
      const role = pr.closest('[data-ppl]').dataset.ppl, i = +pr.dataset.i, p = FI[role][i];
      if (t.checked) { p.org = p.org || [p.first, p.last].filter(Boolean).join(' '); p.isOrg = true; } else { const q = parsePerson(p.org || ''); p.isOrg = false; p.last = p.last || q.last; p.first = p.first || q.first; }
      redrawPeople(role, i, t.checked ? 'org' : 'last'); return;
    }
    // "Smith, Jane" typed as a last name: split it
    if (pr && t.dataset.p === 'last' && t.value.includes(',')) {
      const role = pr.closest('[data-ppl]').dataset.ppl, p = FI[role][+pr.dataset.i];
      if (!p.first) { const [l, ...r] = t.value.split(','); p.last = l.trim(); p.first = r.join(',').trim(); redrawPeople(role, +pr.dataset.i, 'first'); }
    }
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-pa],[data-fa]'); if (!b) return;
    if (b.dataset.fa) return formAction(b.dataset.fa);
    const box = b.closest('[data-ppl]'), role = box.dataset.ppl, L = FI[role];
    const pr = b.closest('.xc-pr'), i = pr ? +pr.dataset.i : -1;
    if (b.dataset.pa === 'add') { L.push({ last: '', first: '', org: '', isOrg: false }); redrawPeople(role, L.length - 1, 'last'); }
    else if (b.dataset.pa === 'del') { L.splice(i, 1); redrawPeople(role, Math.min(i, L.length - 1), null, i >= L.length ? 'add' : 'del'); }
    else if (b.dataset.pa === 'up' && i > 0) { [L[i - 1], L[i]] = [L[i], L[i - 1]]; redrawPeople(role, i - 1, null, i - 1 ? 'up' : 'down'); }
    else if (b.dataset.pa === 'down' && i < L.length - 1) { [L[i + 1], L[i]] = [L[i], L[i + 1]]; redrawPeople(role, i + 1, null, i + 1 < L.length - 1 ? 'down' : 'up'); }
  });
  // Enter in a text field adds (and cites) the source; Cmd/Ctrl+Enter anywhere in the form too
  el.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.target.matches('input.askin') || ((e.metaKey || e.ctrlKey) && !e.target.matches('button'))) { e.preventDefault(); formAction(FI.mode === 'edit' ? 'save' : 'addcite'); }
  });
}
function redrawPeople(role, i, focusP, focusBtn) {
  const box = $('xCiteFill').querySelector(`[data-ppl="${role}"]`); box.innerHTML = pplHTML(role);
  const row = box.querySelector(`.xc-pr[data-i="${i}"]`);
  const f = focusP ? row && row.querySelector(`[data-p="${focusP}"]`) : focusBtn === 'add' || !row ? box.querySelector('[data-pa=add]') : row.querySelector(`[data-pa="${focusBtn}"]:not(:disabled)`) || row.querySelector('input');
  (f || box.querySelector('[data-pa=add]')).focus();
  drawFormPreview();
}
/** The form as a Source. */
function formSource() {
  const t = FI.type, lay = LAYOUT[t], f = { ...FI.extra };
  // optional fields this type doesn't show (an ISBN on a website) are kept as they came in
  const keys = lay.concat(moreFor(t)); MORE.forEach(k => { if (!keys.includes(k) && FI.f[k]) keys.push(k); });
  for (const k of keys) {
    if (k === 'degree') continue;
    if (k === 'author' || k === 'editor') { const s = writePeople(FI[k]); if (s) f[k] = s; continue; }
    let v = String(FI.f[k] == null ? '' : FI.f[k]).trim(); if (!v) continue;
    if (k === 'date') {
      const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(v);
      if (m) { f.year = m[1]; if (m[2] && !m[3]) f.month = MONTH[+m[2] - 1] || m[2]; if (m[3]) f.date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`; }
      else { const d = new Date(v); if (!isNaN(d) && /[a-z]/i.test(v) && /\d{4}/.test(v)) { f.year = String(d.getFullYear()); if (/\d{1,2}\D+\d{4}|\w+\s+\d{1,2},?\s+\d{4}/.test(v)) f.date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; else f.month = MONTH[d.getMonth()]; } else f.year = v; }
      continue;
    }
    if (k === 'pages') v = v.replace(/\s*[-–—]+\s*/g, '--');
    if (k === 'doi') v = v.replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
    f[k] = v;
  }
  const type = t === 'thesis' ? (FI.degree === 'masters' ? 'mastersthesis' : 'phdthesis') : t;
  return { type, fields: f };
}
function drawFormPreview() {
  const el = $('xCiteFP'); if (!el || !FI) return;
  const s = formSource(), st = curStyle();
  const has = s.fields.title || s.fields.author;
  el.innerHTML = has ? refHTML(refText(s.type, s.fields, st)) : '<span style="color:#5D6B78;font:14px var(--ui)">Fill in the title and authors to see the reference.</span>';
  el.setAttribute('aria-label', `Reference in ${styleLabel(st)}`);
  let c = ''; if (has) try { c = citeText(s.type, s.fields, st, { n: nextN(FI.mode === 'edit' ? FI.key : '') }); } catch (e) {}
  $('xCiteFC').innerHTML = c ? `In the text: <span class="xc-itx">${refHTML(c)}</span>` : '';
}
function formAction(k) {
  if (k === 'cancel') { if (FI.back === 'sources') { A.closeSheets(false); openSources(); } else backToEditor(); return; }
  const s = formSource(), err = $('xCiteFE');
  if (!s.fields.title && !(s.type === 'online' && s.fields.url)) { err.hidden = false; err.textContent = 'Add a title first.'; $(fid('title'))?.focus(); return; }
  err.hidden = true;
  if (!C()) { err.hidden = false; err.textContent = LOAD_ERR; return; }
  if (k === 'save') return saveEdit(s);
  const dk = dupKey(s);
  if (dk && FI.mode !== 'edit' && !FI.dupOK) {
    err.hidden = false; err.innerHTML = `This source is already in the document as @${esc(dk)}. <button type="button" class="tb" data-fa="citedup" style="margin-left:6px">Cite the existing one</button><button type="button" class="tb" data-fa="dupok" style="margin-left:6px">${k === 'add' ? 'Add it anyway' : 'Add and cite it anyway'}</button>`;
    const ex = bibNow()[dk], [citeB, anyB] = err.querySelectorAll('button');
    citeB.onclick = () => { citeAndClose(dk); A.toast(`Cited ${shortName(ex && ex.fields ? { fields: ex.fields } : s)}.`); };
    // a second copy is sometimes wanted (another edition or printing): it gets its own key
    anyB.onclick = () => { FI.dupOK = true; formAction(k); };
    citeB.focus(); return;
  }
  if (k === 'addcite') { const key = citeAndClose(null, s); A.toast(`Added ${shortName(s)} to your sources and cited it as @${key}.`, 3500); }
  else if (k === 'add') { const [key] = addQuietly([s]); backToEditor(); A.toast(`Added ${shortName(s)} to your sources. Cite it with [@${key}].`, 4000); }
}
function saveEdit(s) {
  const key = FI.key, back = FI.back, v = ta.value, r = findEntry(key);
  if (!r) { A.toast(`Galley couldn’t find @${key} in the text. It may have been renamed or removed.`, 5000); return; }
  const bib = C().toBibTeX(s, key);
  A.closeSheets(false);
  if (back === 'sources') {
    track(() => A.replaceAllText(v.slice(0, r.a) + bib + v.slice(r.b), true));
    remember([s], [key]); A.rerender(); openSources(key);
  } else {
    ta.focus({ preventScroll: true }); A.replaceRange(r.a, r.b, bib); remember([s], [key]);
    if (saved) { const d = bib.length - (r.b - r.a); const p = saved.a >= r.b ? saved.a + d : saved.a; ta.setSelectionRange(p, p); A.revealPos(p); }
  }
  A.toast(`Saved changes to ${shortName(s)}.`);
}

/* ───────────── the Sources panel ───────────── */
let srcS = null;
function buildSources() {
  srcS = makeSheet('xSrcS', `
    <header><h2 id="xSrcST">Sources</h2>${styleSelect('xSrcSty')}<button type="button" class="x" data-close aria-label="Close">×</button></header>
    <div class="xsrc-top">
      <input type="search" class="askin" id="xSrcQ" placeholder="Filter sources" aria-label="Filter sources" autocomplete="off" hidden>
      <label class="chk"><input type="checkbox" id="xSrcAll"> List all sources even if not cited</label>
      <button type="button" class="tb pri" data-act="new">Add a source</button>
    </div>
    <div class="body" id="xSrcB"></div>`, 'xsrc');
  srcS.querySelector('.sheet').setAttribute('aria-labelledby', 'xSrcST');
  $('xSrcSty').addEventListener('change', e => setStyle(e.target.value));
  $('xSrcQ').addEventListener('input', drawSources);
  $('xSrcQ').addEventListener('keydown', e => { if (e.key === 'ArrowDown') { const b = $('xSrcB').querySelector('.xsrc-it .tb'); if (b) { e.preventDefault(); b.focus(); } } });
  $('xSrcAll').addEventListener('change', e => setNocite(e.target.checked));
  srcS.addEventListener('click', onSrcClick);
  // arrow keys move between sources, to the same button
  $('xSrcB').addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const it = e.target.closest('.xsrc-it'); if (!it) return;
    const its = [...$('xSrcB').querySelectorAll('.xsrc-it')], j = its.indexOf(it) + (e.key === 'ArrowDown' ? 1 : -1);
    e.preventDefault();
    if (j < 0) { const q = $('xSrcQ'); (q.hidden ? $('xSrcAll') : q).focus(); return; }
    const t = its[j]; if (!t) return;
    (t.querySelector(`[data-act="${e.target.dataset.act}"]`) || t.querySelector('.tb')).focus(); t.scrollIntoView({ block: 'nearest' });
  });
}
function setNocite(on) {
  const fm = fmRange(ta.value);
  if (on) track(() => A.setMeta('nocite', '*'));
  else if (fm) {
    // the whole line goes, with one of the line breaks around it (the last line of the front matter has none after it)
    const m = /^nocite:.*(?:\n|$)/mi.exec(fm.body);
    if (m) { let a = fm.a + m.index, b = a + m[0].length; if (!m[0].endsWith('\n') && m.index > 0) a--; track(() => A.editQuietly(a, b, '')); }
  }
  A.rerender(); drawSources();
  A.toast(on ? 'The reference list now shows every source.' : 'The reference list now shows only the sources you cite.');
}
function entriesNow() {
  const b = bibNow(), cites = citesNow(), st = curStyle(), num = isNumbered(st);
  const order = (A.R && A.R.cx && A.R.cx.citeOrder) || [];
  const keys = Object.keys(b);
  // the reference list exactly as the document prints it (core's refList: its order, numbers and 2020a/2020b),
  // when the last render used this style; the sources it leaves out (not cited) follow
  let listed = [];
  if (G.refList && A.R && A.R.cx && (A.R.cx.cstyle || 'numeric') === st) try { listed = G.refList(A.R.doc, A.R.cx).items || []; } catch (e) { listed = []; }
  const inList = new Map(listed.filter(x => b[x.key]).map((x, i) => [x.key, { text: x.text, n: x.n, i }]));
  const es = keys.map(k => {
    const e = b[k], f = e.fields || {}, L = inList.get(k);
    const text = L ? L.text : e.bibtex && e.fields ? refText(e.type, f, st) : e.text;
    return { key: k, e, f, text, n: L ? L.n : 0, li: L ? L.i : -1, cites: cites[k] || [], sortName: (people(f.author || f.editor).map(personName)[0] || plain(f.title) || refPlain(e.text || '')).toLowerCase() };
  });
  if (inList.size) {
    const rest = es.filter(x => x.li < 0).sort((x, y) => num ? ((x.cites[0] ? x.cites[0].a : 1e12) - (y.cites[0] ? y.cites[0].a : 1e12)) || keys.indexOf(x.key) - keys.indexOf(y.key) : x.sortName.localeCompare(y.sortName) || x.key.localeCompare(y.key));
    return es.filter(x => x.li >= 0).sort((x, y) => x.li - y.li).concat(rest);
  }
  if (num) {
    const pos = k => { const i = order.indexOf(k); return i < 0 ? 1e9 : i; };
    es.sort((x, y) => (pos(x.key) - pos(y.key)) || ((x.cites[0] ? x.cites[0].a : 1e12) - (y.cites[0] ? y.cites[0].a : 1e12)) || keys.indexOf(x.key) - keys.indexOf(y.key));
  } else es.sort((x, y) => x.sortName.localeCompare(y.sortName) || yearOf(x.f).localeCompare(yearOf(y.f)) || x.key.localeCompare(y.key));
  return es;
}
function drawSources() {
  if (!srcS) return;
  const el = $('xSrcB'), st = curStyle(), num = isNumbered(st), all = /^\*$/.test(metaNow('nocite'));
  $('xSrcAll').checked = all; syncStyleSelects();
  const es = entriesNow();
  const q = $('xSrcQ'); q.hidden = es.length <= 8; if (q.hidden) q.value = '';
  const f = document.activeElement, fk = f && f.closest && f.closest('.xsrc-it') ? f.closest('.xsrc-it').dataset.key : null, fa = f && f.dataset ? f.dataset.act : '';
  if (!es.length) {
    el.innerHTML = `<div class="xc-empty"><p>No sources yet. Find one by DOI, ISBN, URL or title, paste one, or fill in the details.</p><button type="button" class="tb pri" data-act="new">Add your first source</button></div>`;
    return;
  }
  const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? es.filter(x => { const h = (x.key + ' ' + refPlain(x.text)).toLowerCase(); return words.every(w => h.includes(w)); }) : es;
  let n = 0;
  el.innerHTML = (shown.length ? `<ol class="xsrc-list">${shown.map(x => {
    const cited = x.cites.length > 0; if (cited || all) n++;
    const label = num ? (x.n ? `[${x.n}]` : cited || all ? `[${(A.R && A.R.cx && A.R.cx.citeNum && A.R.cx.citeNum[x.key]) || n}]` : '–') : '';
    const lines = [...new Set(x.cites.map(c => c.line))];
    return `<li class="xsrc-it${cited ? '' : ' nc'}" data-key="${esc(x.key)}" data-name="${esc(x.e.bibtex && (x.f.author || x.f.editor || x.f.title) ? shortName({ fields: x.f }) : '@' + x.key)}">
      ${num ? `<span class="xsrc-n" aria-hidden="true">${esc(label)}</span>` : '<span></span>'}
      <div class="xc-ref" dir="auto">${refHTML(x.text)}</div>
      <div class="xsrc-sub"><code>@${esc(x.key)}</code>${cited ? `<span>Cited ${x.cites.length === 1 ? 'once' : x.cites.length + ' times'}${lines.length ? `, line${lines.length > 1 ? 's' : ''} ${lines.slice(0, 6).join(', ')}${lines.length > 6 ? '…' : ''}` : ''}</span>` : `<span class="xsrc-nc">${all ? 'Not cited' : 'Not cited, so not in the list'}</span>`}${x.e.bibtex ? '' : '<span>Written as a [@key]: line</span>'}</div>
      <div class="xc-acts"><button type="button" class="tb" data-act="cite">Cite</button><button type="button" class="tb" data-act="edit">Edit</button><button type="button" class="tb" data-act="copy">Copy</button><button type="button" class="tb danger" data-act="remove">Remove</button></div>
    </li>`;
  }).join('')}</ol>` : `<p class="empty">No sources match “${esc(q.value.trim())}”.</p>`)
    + (!all && es.some(x => !x.cites.length) ? '<p class="xc-info">Sources you don’t cite are left out of the reference list. Cite them, or select List all sources even if not cited.</p>' : '');
  el.querySelectorAll('.xsrc-it .tb').forEach(b => { b.setAttribute('aria-label', `${b.textContent} ${b.closest('.xsrc-it').dataset.name}`); });
  if (fk) { const it = el.querySelector(`.xsrc-it[data-key="${CSS.escape(fk)}"]`); (it && (it.querySelector(`[data-act="${fa}"]`) || it.querySelector('.tb')))?.focus({ preventScroll: true }); }
}
function openSources(focusKey) {
  if (!needDoc()) return;
  if (!srcS) buildSources();
  if (!isOpen('xSrcS') && !isOpen('xCiteS')) rememberCaret();
  if (!isOpen('xSrcS') && !focusKey) $('xSrcQ').value = '';
  replaceAt = null;
  drawSources();
  const sel = focusKey ? `.xsrc-it[data-key="${CSS.escape(focusKey)}"] [data-act=edit]` : '.xsrc-it .tb';
  A.openSheet('xSrcS', srcS.querySelector(sel) ? sel : '[data-act=new]');
}
async function copyText(text) {
  const html = refHTML(text), plainT = refPlain(text);
  try {
    if (navigator.clipboard && window.ClipboardItem) { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([plainT], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]); return true; }
  } catch (e) {}
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(plainT); return true; } } catch (e) {}
  const t = document.createElement('textarea'); t.value = plainT; t.style.cssText = 'position:fixed;left:-9999px;top:0'; srcS.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); return ok;
}
async function onSrcClick(e) {
  const b = e.target.closest('[data-act]'); if (!b || !srcS.contains(b)) return;
  const k = b.dataset.act;
  if (k === 'new') { A.closeSheets(false); openCite(); return; }
  const it = b.closest('.xsrc-it'); if (!it) return;
  const key = it.dataset.key, e0 = bibNow()[key]; if (!e0) return;
  const name = e0.fields ? shortName({ fields: e0.fields }) : '@' + key;
  if (k === 'cite') { replaceAt = null; citeAndClose(key); A.toast(`Cited ${name}.`); return; }
  if (k === 'copy') { const x = entriesNow().find(y => y.key === key); const ok = await copyText(x ? x.text : e0.text); A.toast(ok ? 'Copied the reference.' : 'Galley couldn’t copy. Select the reference and copy it yourself.', ok ? 2200 : 4500); return; }
  if (k === 'edit') {
    if (!e0.bibtex || !e0.fields) { A.closeSheets(false); A.jumpToLine(e0.line, true); A.toast('This source is a line of text. Edit it there.', 3500); return; }
    A.closeSheets(false); openCite({ source: { type: e0.type, fields: { ...e0.fields } }, editKey: key, back: 'sources' }); return;
  }
  if (k === 'remove') {
    const lines = [...new Set((citesNow()[key] || []).map(c => c.line))];
    if (lines.length) {
      A.closeSheets(false);
      const list = lines.length === 1 ? `line ${lines[0]}` : `lines ${lines.slice(0, 8).join(', ').replace(/, (\d+)$/, ' and $1')}${lines.length > 8 ? ' and more' : ''}`;
      const ok = await A.ask({ title: `Remove ${name}?`, body: `It’s cited on ${list}. Those citations will show as missing until you remove them too.`, yes: 'Remove', danger: true });
      if (!ok) { openSources(key); return; }
    }
    const v = ta.value; let r = findEntry(key);
    if (!r && !e0.bibtex) { const p = v.search(new RegExp('^\\[@' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]:', 'm')); if (p >= 0) { let q = v.indexOf('\n', p); r = { a: p, b: q < 0 ? v.length : q }; } }
    if (!r) { A.toast(`Galley couldn’t find @${key} in the text.`, 4000); return; }
    const span = lineSpan(v, r.a, r.b);
    const items = [...$('xSrcB').querySelectorAll('.xsrc-it')].map(x => x.dataset.key), next = items[items.indexOf(key) + 1] || items[items.indexOf(key) - 1];
    if (!isOpen('xSrcS')) openSources();
    track(() => A.replaceAllText(v.slice(0, span.a) + v.slice(span.b), true));
    if (saved && saved.a > span.a) { const d = span.b - span.a; saved = { a: Math.max(span.a, saved.a - d), b: Math.max(span.a, saved.b - d) }; }
    A.rerender(); drawSources();
    const nb = next && $('xSrcB').querySelector(`.xsrc-it[data-key="${CSS.escape(next)}"] [data-act=remove]`); (nb || srcS.querySelector('[data-act=new]')).focus();
    A.toast(`Removed ${name}. Undo brings it back.`, 3500);
  }
}

/* ───────────── entry points ───────────── */
A.addSource = o => {
  if (!o || o.from == null) return openCite();
  // the suggestion list's range runs over a full stop or colon after the key ("[@smi." at the end of a sentence)
  const q = String(o.query || '').replace(/[^\w]+$/, '');
  openCite({ replace: { a: o.from, b: o.from + q.length }, query: q });
};
A.openCite = openCite; A.openSources = openSources;
A.on('render', () => { renderedV = ta.value; if (isOpen('xSrcS')) drawSources(); syncStyleSelects(); });

A.commands(({ inDoc: d }) => d ? [
  ['Cite a source…', 'Insert', () => openCite(), SHORT, 'citation reference bibliography doi isbn url arxiv pubmed zotero easybib add source bibtex apa mla chicago harvard ieee vancouver'],
  ['Sources', 'Insert', () => openSources(), '', 'references bibliography citations works cited list edit remove'],
  ...Object.entries(styles()).map(([k, s]) => [`Citation style: ${s.label || k}`, 'Layout', () => setStyle(k), '', 'citestyle reference list bibliography format ' + k]),
] : []);
A.addKeys && A.addKeys([[SHORT, 'Cite a source']]);

// toolbar: Cite inserts [@ and lists the sources, or opens Cite a source while there are none; Sources beside it
(function tools() {
  const T = A.TOOLS, ci = T.findIndex(t => t[2] === 'Citation');
  if (ci >= 0) {
    const orig = T[ci][4];
    T[ci] = [T[ci][0], T[ci][1], 'Cite a source', SHORT, () => { if (!Object.keys(bibNow()).length && !keysNow().size) openCite(); else orig(); }];
    if (!T.some(t => t[2] === 'Sources')) T.splice(ci + 1, 0, ['', 'Sources', 'Sources', '', () => openSources()]);
  }
  try { A.drawTools(); } catch (e) { console.error(e); }
})();

// Cmd+Shift+2 (Ctrl+Shift+2), the @ key: Cite a source, or close it
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || !e.shiftKey || e.altKey || !(A.IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
  if (e.code !== 'Digit2') return;
  if (isOpen('xCiteS')) { e.preventDefault(); A.closeSheets(); return; }
  if (A.mode !== 'ed' || document.querySelector('.scrim.show')) return;
  e.preventDefault(); openCite();
});

window.GalleyCiteUI = { openCite, openSources, planInsert, planCite, citesNow, findEntry, keysNow, splitNames, parsePerson, writePeople };
})();
