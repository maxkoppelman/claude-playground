/* Galley feature module: exporters (see window.GalleyApp in js/app.js).
   More formats in the Export sheet: EPUB 3, Rich Text (RTF), OpenDocument Text (ODT) and page images (PNG),
   plus Copy formatted text (HTML and plain text on the clipboard) and Export all documents (a zip of Markdown).

   Every format starts from the typeset document (R.html), cleaned into plain semantic HTML by cleanDoc():
   math keeps KaTeX's MathML and its TeX, footnote markers keep their numbers, cross references become links.
   EPUB and the clipboard use that HTML directly; RTF and ODT read it as a short list of blocks (irOf).
   Math: EPUB carries MathML. RTF and the clipboard write simple formulas as text with real superscripts and
   subscripts, and anything harder (matrices, aligned rows) as its TeX. ODT draws every formula as a picture,
   as the Word export does, with the TeX as the picture's description. Exposes window.GalleyExportX. */
(() => {
'use strict';
const A = window.GalleyApp, X = window.GalleyExport;
if (!A || !X || !X.need) return;
const G = () => window.Galley;

/* ───────────── small helpers ───────────── */
const BAD_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const xesc = s => String(s == null ? '' : s).replace(BAD_XML, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);
const blobOf = (data, type) => data instanceof Blob ? data : new Blob([data], { type });
async function blobURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('read')); r.readAsDataURL(blob); });
}
async function fetchBlob(src) {
  if (!src) return null;
  try { const r = await fetch(src); return r.ok ? await r.blob() : null; } catch (e) { return null; }
}
/** Image kind from its first bytes. */
function sniff(u8) {
  if (u8[0] === 0x89 && u8[1] === 0x50) return 'png';
  if (u8[0] === 0xFF && u8[1] === 0xD8) return 'jpeg';
  if (u8[0] === 0x47 && u8[1] === 0x49) return 'gif';
  if (u8[0] === 0x52 && u8[1] === 0x49 && u8[8] === 0x57) return 'webp';
  if (u8[0] === 0x42 && u8[1] === 0x4D) return 'bmp';
  return '';
}
const hexOf = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) { s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16); if (i % 64 === 63) s += '\n'; } return s; };

/** Title, authors, date, language and settings of the rendered document. */
function infoOf(R, fallbackTitle) {
  const g = G(), meta = (R && R.doc && R.doc.meta) || {};
  const cx = X.freshCx(R);
  const plain = t => {
    const tp = document.createElement('template'); tp.innerHTML = g.inl(t || '', cx);
    tp.content.querySelectorAll('.katex').forEach(k => k.replaceWith(X.texOf(k)));
    tp.content.querySelectorAll('.fnref').forEach(k => k.remove());
    return tp.content.textContent.replace(/\s+/g, ' ').trim();
  };
  const title = (meta.title && plain(meta.title)) || fallbackTitle || 'Document';
  const authors = g.authorsOf(meta).map(a => plain(a.n)).filter(Boolean);
  const date = !meta.date ? '' : /^(today|\\today)$/i.test(String(meta.date).trim()) ? g.todayStr() : plain(meta.date);
  const L = X.langOf(meta, 'en');
  // a fixed word (Contents) in the document's language, as the pages print it
  const LG = g.langOf ? g.langOf(meta) : null;
  const word = w => (LG && LG.W && LG.W[w]) || w;
  return { title, authors, date, lang: L.lang, dir: L.dir, word, S: g.settings(meta), meta };
}

/* ───────────── math as linear text ───────────── */
/* KaTeX's MathML, flattened into runs: [{s, i}] text (i: italic), {sup: runs}, {sub: runs}.
   Throws on structures that don't read well on one line (matrices, aligned rows, binomials). */
const DS = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };
const ACCENT = { '^': '\u0302', 'ˆ': '\u0302', '~': '\u0303', '˜': '\u0303', '¯': '\u0304', '‾': '\u0305', '→': '\u20D7', '⃗': '\u20D7', '˙': '\u0307', '¨': '\u0308', 'ˇ': '\u030C', '˘': '\u0306' };
const BIGOP = /^[∑∏∐⋃⋂⨁⨂∫∬∭∮⋀⋁]$|^(lim|max|min|sup|inf|det|Pr|gcd|liminf|limsup)$/;
const SPACED = /^[=<>≤≥≠≈≡∼≃≅∝→←↔⇒⇐⇔↦∈∉⊂⊆⊃⊇∪∩±∓×÷·∧∨+−∣≪≫⊕⊗]$/;
class MathTooHard extends Error {}
function mathRuns(math) {
  const txt = n => n.textContent.replace(/\s+/g, ' ');
  const len = rs => rs.reduce((k, r) => k + (r.s !== undefined ? r.s.trim().length : 2), 0);
  // a single name or number needs no brackets: 24, x, sin; a + b and i = 1 do
  const wrap = rs => rs.length > 1 || (rs[0] && (rs[0].sup || rs[0].sub || (rs[0].s !== undefined && /[\s+\-−=/,]/.test(rs[0].s.trim())))) ? [{ s: '(' }, ...rs, { s: ')' }] : rs;
  let tight = 0;   // inside a superscript or subscript: no spaces around operators
  const script = p => { tight++; try { return lin(p); } finally { tight--; } };
  function kids(n) { const out = []; [...n.children].forEach((c, k, all) => out.push(...lin(c, all[k - 1], all[k + 1]))); return out; }
  function lin(n, prev, next) {
    const t = n.localName;
    switch (t) {
      case 'math': case 'mrow': case 'mstyle': case 'mpadded': return kids(n);
      case 'semantics': return n.firstElementChild ? lin(n.firstElementChild) : [];
      case 'annotation': case 'annotation-xml': case 'mphantom': return [];
      case 'mi': {
        let s = txt(n); const v = n.getAttribute('mathvariant') || '';
        if (v === 'double-struck') s = [...s].map(c => DS[c] || (/[A-Z]/.test(c) ? String.fromCodePoint(0x1D538 + c.charCodeAt(0) - 65) : c)).join('');
        const it = !v && [...s].length === 1 && /\p{L}/u.test(s);
        // a function name (sin, log) stands apart from what comes before it
        const lead = [...s].length > 1 && prev && !tight && prev.localName !== 'mo' ? ' ' : '';
        return [{ s: lead + s, i: it, b: /bold/.test(v) }];
      }
      case 'mn': case 'mtext': case 'ms': return [{ s: txt(n), b: /bold/.test(n.getAttribute('mathvariant') || '') }];
      case 'mo': {
        const s = txt(n).trim();
        // invisible function application and times: a space before a bare argument (sin x), nothing before a bracket
        if (/^[\u2061\u2062\u2063]$/.test(s)) return s === '\u2061' && next && !/^[(\[{|]/.test(txt(next).trim()) ? [{ s: ' ' }] : [];
        if (n.getAttribute('fence') === 'true' || n.getAttribute('stretchy') === 'true') return [{ s }];
        if (SPACED.test(s)) { const unary = (s === '−' || s === '+') && (!prev || prev.localName === 'mo'); return [{ s: unary || !prev || tight ? s : ' ' + s + ' ' }]; }
        if ((s === ',' || s === ';') && !tight) return [{ s: s + ' ' }];
        return [{ s }];
      }
      case 'mspace': { const w = parseFloat(n.getAttribute('width') || '0'); return w >= 0.25 ? [{ s: ' ' }] : []; }
      case 'msup': {
        const [b, p] = n.children; const up = script(p);
        // y' is a prime, not a superscript
        if (up[0] && up[0].s !== undefined && /^[′″‴]/.test(up[0].s)) { const pr = up[0].s.match(/^[′″‴]+/)[0]; up[0] = Object.assign({}, up[0], { s: up[0].s.slice(pr.length) }); const rest = up.filter(r => r.s !== '' ); return [...lin(b), { s: pr }, ...(rest.length ? [{ sup: rest }] : [])]; }
        return [...lin(b), { sup: up }];
      }
      case 'msub': { const [b, p] = n.children; return [...lin(b), { sub: script(p) }]; }
      case 'msubsup': { const [b, s1, s2] = n.children; return [...lin(b), { sub: script(s1) }, { sup: script(s2) }, ...(BIGOP.test(txt(b).trim()) && next && !tight ? [{ s: ' ' }] : [])]; }
      case 'munder': case 'mover': case 'munderover': {
        const [b, p1, p2] = n.children; const base = lin(b), bt = txt(b).trim();
        if (t === 'mover' && (n.getAttribute('accent') === 'true' || ACCENT[txt(p1).trim()])) {
          const acc = ACCENT[txt(p1).trim()];
          if (acc && [...bt].length === 1) return [{ s: bt + acc, i: base[0] && base[0].i }];
          if (txt(p1).trim() === '¯' || txt(p1).trim() === '‾') return [{ s: 'overline(' }, ...base, { s: ')' }];
          throw new MathTooHard();
        }
        if (t === 'munder' && /^[_‾¯]$/.test(txt(p1).trim())) return base;
        if (BIGOP.test(bt) || n.getAttribute('movablelimits') !== 'false') {
          const gap = next && !tight ? [{ s: ' ' }] : [];
          if (t === 'munder') return [...base, { sub: script(p1) }, ...gap];
          if (t === 'mover') return [...base, { sup: script(p1) }, ...gap];
          return [...base, { sub: script(p1) }, { sup: script(p2) }, ...gap];
        }
        throw new MathTooHard();
      }
      case 'mfrac': {
        if (/^0/.test(n.getAttribute('linethickness') || '')) throw new MathTooHard();
        const [a, b] = n.children;
        return [...wrap(lin(a)), { s: '/' }, ...wrap(lin(b)), ...(next && !tight && next.localName !== 'mo' ? [{ s: ' ' }] : [])];
      }
      case 'msqrt': { const inner = kids(n); return [{ s: '√' }, ...wrap(inner)]; }
      case 'mroot': { const [b, i] = n.children; return [{ sup: script(i) }, { s: '√' }, ...wrap(lin(b))]; }
      default: throw new MathTooHard();
    }
  }
  try {
    const rs = lin(math);
    // merge neighbouring plain text so "sin" or "10" stay one run
    const out = [];
    rs.forEach(r => { if (r.s === '') return; const l = out[out.length - 1]; if (r.s !== undefined && l && l.s !== undefined && !!l.i === !!r.i && !!l.b === !!r.b) l.s += r.s; else out.push(r); });
    // no doubled or edge spaces
    out.forEach((r, k) => { if (r.s === undefined) return; r.s = r.s.replace(/ {2,}/g, ' '); const p = out[k - 1]; if (p && p.s !== undefined && / $/.test(p.s) && /^ /.test(r.s)) r.s = r.s.slice(1); });
    if (out[0] && out[0].s !== undefined) out[0].s = out[0].s.replace(/^ +/, '');
    const last = out[out.length - 1]; if (last && last.s !== undefined) last.s = last.s.replace(/ +$/, '');
    const kept = out.filter(r => r.s !== '');
    return kept.length ? kept : null;
  } catch (e) { if (e instanceof MathTooHard) return null; throw e; }
}
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '−': '⁻', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '−': '₋', '-': '₋', '=': '₌', '(': '₍', ')': '₎' };
/** Plain Unicode for a formula (for alt text and the navigation of an EPUB), or null. */
function mathPlain(xm) {
  const m = xm && xm.querySelector ? xm.querySelector('math') : xm; const rs = m ? mathRuns(m) : null;
  if (!rs) return null;
  const flat = list => list.map(r => {
    if (r.s !== undefined) return r.s;
    const inner = flat(r.sup || r.sub).trim(), map = r.sup ? SUP : SUB;
    const conv = [...inner].map(c => map[c]);
    return conv.length && conv.every(Boolean) ? conv.join('') : (r.sup ? '^' : '_') + ([...inner].length > 1 ? '(' + inner + ')' : inner);
  }).join('');
  return flat(rs).replace(/\s+/g, ' ').trim();
}

/* ───────────── the typeset document as clean semantic HTML ───────────── */
const KEEP_CLASS = new Set(['xm', 'fnref', 'eq', 'eqn', 'titleblock', 'subtitle', 'author', 'affil', 'affils', 'email', 'date', 'meta', 'contact', 'org', 'abstract', 'abs-h', 'kw',
  'env', 'thm', 'dfn', 'prf', 'callout', 'ct', 'toc', 'toc-h', 'lv1', 'lv2', 'lv3', 'lv4', 'num', 'refs', 'tbl', 'plot', 'ph', 'sc', 'total', 'task', 'lab', 'ni', 'center', 'eh', 'qed', 'fl', 'code']);
const DATA_KEEP = new Set(['tex', 'd', 'fn', 'first', 'plot', 'lang', 'to', 'epub']);

/** {doc, root, notes: [{n, el}], plots: Map(line -> block)} from a render. Works on an inert document, so no image loads. */
function cleanDoc(R) {
  const g = G();
  const doc = document.implementation.createHTMLDocument('');
  const root = doc.createElement('div'); root.innerHTML = R.html || '';
  doc.body.appendChild(root);
  const plots = new Map(); X.walkBlocks(R.doc.blocks, b => { if (b.t === 'plot') plots.set(b.line, b); });
  const notes = (R.cx && R.cx.notes || []).map(n => { const el = doc.createElement('div'); el.innerHTML = n.html || ''; doc.body.appendChild(el); return { n: n.n, el }; });
  [root, ...notes.map(n => n.el)].forEach(el => cleanTree(el, plots));
  // stable, XML-safe ids, and links that point at them
  const ids = new Map(); let k = 0;
  const all = [root, ...notes.map(n => n.el)];
  all.forEach(r => r.querySelectorAll('[id]').forEach(el => {
    const old = el.id; let nu = old.replace(/[^A-Za-z0-9_.-]/g, '_'); if (!/^[A-Za-z_]/.test(nu)) nu = 'x' + nu;
    while ([...ids.values()].includes(nu)) nu = nu + '_' + (++k);
    if (!ids.has(old)) ids.set(old, nu);
    el.id = nu;
  }));
  all.forEach(r => r.querySelectorAll('a').forEach(a => {
    const to = a.dataset.to; a.removeAttribute('data-to');
    if (to) {
      const id = [to, g.domId ? g.domId(to) : null].filter(Boolean).map(x => ids.get(x)).find(Boolean);
      if (id) a.setAttribute('href', '#' + id); else return a.replaceWith(...a.childNodes);
    } else {
      const h = a.getAttribute('href') || '';
      if (!/^(https?:|mailto:)/i.test(h)) return a.replaceWith(...a.childNodes);
    }
  }));
  // the first marker of each footnote carries its link target
  const seen = new Set();
  root.querySelectorAll('sup.fnref').forEach(s => { const n = s.dataset.fn; if (!seen.has(n)) { seen.add(n); s.dataset.first = '1'; } });
  notes.forEach(n => n.el.querySelectorAll('sup.fnref').forEach(s => { if (!seen.has(s.dataset.fn)) { seen.add(s.dataset.fn); s.dataset.first = '1'; } }));
  return { doc, root, notes, plots };
}

/** Readable text of cleaned content: formulas as Unicode where simple, else their TeX. */
function plainOf(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('.xm').forEach(x => x.replaceWith(mathPlain(x) || x.dataset.tex || ''));
  c.querySelectorAll('sup.fnref').forEach(x => x.remove());
  return c.textContent.replace(/\s+/g, ' ').trim();
}
function cleanTree(root, plots) {
  const d = root.ownerDocument;
  const $$ = s => [...root.querySelectorAll(s)];
  const el = (tag, cls, kids) => { const e = d.createElement(tag); if (cls) e.className = cls; if (kids) e.append(...kids); return e; };
  // math: <span class="xm" data-tex data-d> holding KaTeX's MathML
  $$('.katex').forEach(k => {
    const tex = X.texOf(k), m = k.querySelector('.katex-mathml math');
    const s = el('span', 'xm'); s.dataset.tex = tex;
    if (k.closest('.katex-display')) s.dataset.d = '1';
    if (m) { m.removeAttribute('xmlns'); if (s.dataset.d) m.setAttribute('display', 'block'); s.appendChild(m); } else s.textContent = tex;
    k.replaceWith(s);
  });
  $$('.katex-display').forEach(x => x.replaceWith(...x.childNodes));
  $$('.texerr').forEach(x => x.replaceWith(el('code', '', [x.textContent])));
  // plots: an <img class="plot" data-plot=line> stands in for the SVG; each format draws it as it needs
  $$('figure').forEach(f => {
    const svg = [...f.children].find(c => c.localName === 'svg'); if (!svg) return;
    const line = +f.dataset.line;
    if (plots.has(line)) { const i = el('img', 'plot'); i.dataset.plot = String(line); const cap = f.querySelector('figcaption'); i.setAttribute('alt', (cap && plainOf(cap)) || 'Plot'); svg.replaceWith(i); }
    else svg.remove();
  });
  $$('svg').forEach(s => { if (!s.closest('math')) s.remove(); });
  $$('.ph').forEach(x => x.replaceWith(el('p', 'ph', [el('em', '', [x.textContent])])));
  $$('.rawtex').forEach(x => { const pre = x.querySelector('pre'); x.replaceWith(...(pre ? [pre] : [])); });
  $$('[data-brk], .vsp, .tb-rule, .eqa:empty:not([id])').forEach(x => x.remove());
  // contents list: links with the section number, by level
  $$('nav.toc').forEach(nav => {
    const h = nav.querySelector('h2,h3,h4');
    const ul = el('ul', 'toc');
    nav.querySelectorAll('a').forEach(a => {
      const lv = (a.className.match(/\bt(\d)\b/) || [, '1'])[1];
      const na = el('a'); na.dataset.to = a.dataset.to || '';
      const tn = a.querySelector('.tn'); const txt = [...a.children].find(c => !c.className);
      if (tn && tn.textContent.trim()) na.append(tn.textContent.trim() + '\u2002');
      if (txt) na.append(...txt.childNodes);
      ul.append(el('li', 'lv' + lv, [na]));
    });
    nav.replaceWith(el('p', 'toc-h', [el('strong', '', [h ? h.textContent : 'Contents'])]), ul);
  });
  $$('.hd .num').forEach(n => { n.textContent = n.textContent.trim() + '\u2002'; });
  // title block: the title, then one paragraph per line
  $$('header.titleblock').forEach(hd => {
    const out = [];
    const P = (cls, nodes) => el('p', cls, nodes);
    for (const c of [...hd.children]) {
      const cl = c.classList;
      if (c.localName === 'h1') { out.push(el('h1', '', [...c.childNodes])); continue; }
      if (cl.contains('authors')) {
        [...c.children].forEach(a => { const p = P('author'); const parts = [...a.children]; if (!parts.length) p.append(...a.childNodes); parts.forEach((x, i) => { if (i) p.append(el('br')); p.append(...x.childNodes); }); out.push(p); });
        continue;
      }
      if (cl.contains('affils')) { [...c.children].forEach(a => out.push(P(a.classList.contains('email') ? 'email' : 'affil', [...a.childNodes]))); continue; }
      if (cl.contains('tb-meta')) { const p = P('meta'); [...c.children].forEach((x, i) => { if (i) p.append(' · '); p.append(...x.childNodes); }); out.push(p); continue; }
      if (cl.contains('tb-contact')) { c.querySelectorAll('.sep').forEach(s => s.replaceWith(' | ')); out.push(P('contact', [...c.childNodes])); continue; }
      const name = (c.className.match(/\b(?:tb-)?(subtitle|org|date)\b/) || [, 'meta'])[1];
      out.push(P(name, [...c.childNodes]));
    }
    hd.replaceWith(el('header', 'titleblock', out));
  });
  $$('section.abstract > h6').forEach(h => h.replaceWith(el('p', 'abs-h', [el('strong', '', [...h.childNodes])])));
  // theorems and proofs: their heads in bold or italic; callouts become block quotes with a bold title
  $$('.env .eh').forEach(h => h.replaceWith(el(h.closest('.prf') ? 'em' : 'strong', 'eh', [...h.childNodes])));
  $$('.env.callout').forEach(c => {
    const ct = c.querySelector(':scope > .ct');
    if (ct) ct.replaceWith(el('p', 'ct', [el('strong', '', [...ct.childNodes])]));
    c.replaceWith(el('blockquote', 'callout', [...c.childNodes]));
  });
  $$('div.env').forEach(e => { if (!/\b(thm|dfn|prf)\b/.test(e.className)) e.replaceWith(...e.childNodes); else e.className = 'env ' + e.className.match(/\b(thm|dfn|prf)\b/)[1]; });
  $$('.runin').forEach(s => s.replaceWith(el('strong', '', [...s.childNodes])));
  $$('.hfr').forEach(s => s.replaceWith('\u2003', ...s.childNodes));
  $$('.ilab').forEach(s => s.replaceWith(...s.childNodes, ' '));
  $$('.bx').forEach(s => s.replaceWith(s.classList.contains('x') ? '☑ ' : '☐ '));
  $$('div.center').forEach(c => { c.className = 'center'; c.removeAttribute('style'); });
  // attributes: only what a format can use
  for (const e of [...root.querySelectorAll('*')]) {
    if (e.closest('math') && e.localName !== 'math') continue;
    const tag = e.localName;
    for (const at of [...e.attributes]) {
      const n = at.name;
      if (n === 'id' || (n === 'href' && tag === 'a') || ((n === 'src' || n === 'alt') && tag === 'img') || (n === 'start' && tag === 'ol') || n === 'colspan' || n === 'rowspan') continue;
      if (tag === 'math' && (n === 'display' || n === 'alttext')) continue;
      if (n.startsWith('data-') && DATA_KEEP.has(n.slice(5))) continue;
      if (n === 'class') { const keep = [...e.classList].filter(c => KEEP_CLASS.has(c)); if (keep.length) { e.className = keep.join(' '); continue; } }
      if (n === 'style') {
        const ta = e.style.textAlign, col = e.style.color;
        const st = [ta && /^(td|th|p|div)$/.test(tag) ? `text-align:${ta}` : '', col && tag === 'span' ? `color:${col}` : ''].filter(Boolean).join(';');
        if (st) { e.setAttribute('style', st); continue; }
      }
      e.removeAttribute(n);
    }
    // a span with nothing left to say is just its text
    if (tag === 'span' && !e.attributes.length) e.replaceWith(...e.childNodes);
  }
  // text that can't go into XML
  const tw = d.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = tw.nextNode(); t; t = tw.nextNode()) if (BAD_XML.test(t.nodeValue)) { BAD_XML.lastIndex = 0; t.nodeValue = t.nodeValue.replace(BAD_XML, ''); }
  BAD_XML.lastIndex = 0;
}

/* ───────────── images ───────────── */
/** Image data for every <img> under the roots: Map(img -> {blob, type, w, h}) (plots drawn to PNG, or SVG when asked). */
async function collectImages(roots, R, { svgPlots = false, rasterOnly = false } = {}) {
  const out = new Map();
  const imgs = roots.flatMap(r => [...r.querySelectorAll('img')]);
  for (const img of imgs) {
    try {
      if (img.dataset.plot) {
        const b = cleanPlots(R).get(+img.dataset.plot); if (!b) continue;
        if (svgPlots) { const svg = X.plotFile(b, R.doc.meta); const vb = svg.match(/width="([\d.]+)" height="([\d.]+)"/); out.set(img, { blob: new Blob([svg], { type: 'image/svg+xml' }), type: 'svg', w: vb ? +vb[1] : 420, h: vb ? +vb[2] : 260 }); continue; }
        const p = await X.plotPNG(b, R.doc.meta);
        out.set(img, { blob: new Blob([p.data], { type: 'image/png' }), type: 'png', w: p.w, h: p.h });
        continue;
      }
      let blob = await fetchBlob(img.getAttribute('src')); if (!blob) continue;
      const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      let type = sniff(head) || (/svg/i.test(blob.type) ? 'svg' : '');
      if (!type || (rasterOnly && !/^(png|jpeg)$/.test(type))) { blob = await X.toPNGBlob(blob); type = 'png'; }
      const dims = await sizeOf(blob, type);
      out.set(img, { blob, type, w: dims.w, h: dims.h });
    } catch (e) { /* left out; the format says so in its place */ }
  }
  return out;
}
let plotCache = { R: null, map: null };
function cleanPlots(R) {
  if (plotCache.R !== R) { const m = new Map(); X.walkBlocks(R.doc.blocks, b => { if (b.t === 'plot') m.set(b.line, b); }); plotCache = { R, map: m }; }
  return plotCache.map;
}
async function sizeOf(blob, type) {
  try {
    if (type !== 'svg' && window.createImageBitmap) { const bm = await createImageBitmap(blob); const r = { w: bm.width, h: bm.height }; bm.close && bm.close(); return r; }
    const url = await blobURL(blob);
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    return { w: im.naturalWidth || 600, h: im.naturalHeight || 400 };
  } catch (e) { return { w: 600, h: 400 }; }
}
const EXT_OF = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', svg: 'svg', bmp: 'bmp' };
const MIME_OF = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };

/* ───────────── EPUB 3 ───────────── */
const EPUB_FONTS = {
  classic: '"Latin Modern Roman", "CMU Serif", "Computer Modern Serif", Georgia, "Times New Roman", serif',
  garamond: '"EB Garamond", Garamond, "Adobe Garamond Pro", Georgia, serif',
  serif: '"Source Serif 4", "Source Serif Pro", Georgia, serif',
  sans: '"Source Sans 3", "Source Sans Pro", "Helvetica Neue", Arial, sans-serif'
};
function epubCSS(I) {
  const S = I.S, styled = S.style !== 'article';
  return `@charset "utf-8";
@namespace epub "http://www.idpf.org/2007/ops";
html { font-family: ${EPUB_FONTS[S.font] || EPUB_FONTS.classic}; }
body { margin: 0 4%; line-height: 1.4; text-align: justify; -webkit-hyphens: auto; hyphens: auto; widows: 2; orphans: 2; }
p { margin: 0; text-indent: ${styled ? '0' : '1.5em'}; }
${styled ? 'p + p { margin-top: .6em; }' : ''}
h1 + p, h2 + p, h3 + p, h4 + p, h5 + p, h6 + p, .titleblock p, .abstract p, blockquote p, li p, dd p, figcaption, p.ni, p.toc-h, p.ct, .eq + p.ni, .env p:first-child, ul + p, ol + p, pre + p, figure + p, .eq + p, table + p, blockquote + p { text-indent: 0; }
h1, h2, h3, h4, h5, h6 { font-weight: bold; text-align: left; -webkit-hyphens: none; hyphens: none; line-height: 1.2; page-break-after: avoid; break-after: avoid; }
h1 { font-size: 1.7em; font-weight: normal; text-align: center; margin: 1.2em 0 .4em; }
h2 { font-size: 1.25em; margin: 1.6em 0 .6em; }
h3 { font-size: 1.08em; margin: 1.3em 0 .5em; }
h4, h5, h6 { font-size: 1em; margin: 1.1em 0 .4em; }
h5, h6 { font-style: italic; }
.titleblock { text-align: center; margin: 1em 0 2em; }
.titleblock p { text-align: center; margin: .25em 0; }
.subtitle { font-size: 1.2em; }
.author { font-size: 1.1em; margin-top: .9em !important; }
.affil, .email, .contact, .meta, .org { font-size: .92em; }
.abstract { margin: 1.5em 2em; font-size: .92em; }
.abs-h { text-align: center; margin-bottom: .4em; }
.eq { margin: .8em 0; text-align: center; text-indent: 0; }
.eqn { float: right; margin-left: 1em; }
math[display="block"] { display: block; margin: .3em auto; }
figure { margin: 1.2em 0; text-align: center; page-break-inside: avoid; break-inside: avoid; }
figure img { max-width: 100%; height: auto; }
figcaption { font-size: .92em; margin-top: .4em; text-align: center; }
figure.tbl figcaption { margin: 0 0 .4em; }
table { border-collapse: collapse; margin: 0 auto; }
th, td { padding: .25em .7em; font-weight: normal; vertical-align: top; }
thead th { border-top: 1.5px solid; border-bottom: 1px solid; }
tbody tr:last-child td { border-bottom: 1.5px solid; }
tr.total td { border-top: 1px solid; }
pre { font-family: "JetBrains Mono", Menlo, Consolas, monospace; font-size: .82em; line-height: 1.45; background: rgba(128, 128, 128, .12); padding: .6em .8em; white-space: pre-wrap; text-align: left; -webkit-hyphens: none; hyphens: none; margin: .8em 0; }
code { font-family: "JetBrains Mono", Menlo, Consolas, monospace; font-size: .88em; }
pre code { font-size: 1em; }
blockquote { margin: 1em 1.5em; }
blockquote.callout { margin: 1em 0; padding: .4em 1em; border-left: 3px solid ${S.accent || '#777'}; }
.env { margin: .8em 0; }
.env.thm p { font-style: italic; }
.env.thm .eh { font-style: normal; }
ul, ol { margin: .5em 0 .5em 1.6em; padding: 0; text-align: left; }
li { margin: .15em 0; }
li.task, li.lab { list-style: none; }
ul.toc { list-style: none; margin-left: 0; }
ul.toc li.lv2 { margin-left: 1.5em; }
ul.toc li.lv3 { margin-left: 3em; }
ul.toc li.lv4 { margin-left: 4.5em; }
dt { font-weight: bold; }
dd { margin: 0 0 .4em 1.5em; }
hr { border: 0; border-top: 1px solid; width: 30%; margin: 1.5em auto; }
a { color: inherit; text-decoration: none; }
a[href^="http"], a[href^="mailto"] { text-decoration: underline; }
a.noteref { font-size: .75em; vertical-align: super; line-height: 0; }
sup, sub { line-height: 0; }
.sc { font-variant: small-caps; }
.ph { font-style: italic; }
section.notes ol { font-size: .92em; }
section.notes li p { text-indent: 0; }
a.back { margin-left: .3em; }
`;
}

/** Nested <ol> of the headings, for nav.xhtml; tree = [{label, href, kids}]. */
function navTree(entries) {
  const root = { kids: [], lv: 0 }, stack = [root];
  entries.forEach(e => {
    while (stack.length > 1 && stack[stack.length - 1].lv >= e.lv) stack.pop();
    const node = { label: e.label, href: e.href, lv: e.lv, kids: [] };
    stack[stack.length - 1].kids.push(node); stack.push(node);
  });
  return root.kids;
}
const navOL = list => `<ol>${list.map(n => `<li><a href="${xesc(n.href)}">${xesc(n.label)}</a>${n.kids.length ? navOL(n.kids) : ''}</li>`).join('')}</ol>`;

async function stableUUID(key) {
  try {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode('galley-epub:' + key)));
    h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
    const x = [...h.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
  } catch (e) { return crypto.randomUUID ? crypto.randomUUID() : 'galley-' + Date.now().toString(36); }
}

/** EPUB 3 book from a render. opts: {title, id (for a stable identifier), split: 'auto'|'always'|'never', say}. */
async function toEPUB(R, opts = {}) {
  const JSZip = await X.need('jszip', 'JSZip', 'zip maker');
  const I = infoOf(R, opts.title);
  const say = opts.say || (() => {});
  const { doc, root, notes } = cleanDoc(R);
  const el = (tag, attrs, kids) => { const e = doc.createElement(tag); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); if (kids) e.append(...kids); return e; };
  // math: just the MathML, with its TeX as alt text
  [root, ...notes.map(n => n.el)].forEach(r => r.querySelectorAll('span.xm').forEach(s => {
    const m = s.querySelector('math');
    if (!m) return s.replaceWith(el('code', {}, [s.dataset.tex || s.textContent]));
    m.setAttribute('alttext', s.dataset.tex || '');
    const plain = mathPlain(m); if (plain) m.setAttribute('data-plain', plain);
    if (s.dataset.d) m.setAttribute('display', 'block');
    s.replaceWith(m);
  }));
  // equation numbers float right, so they go first
  root.querySelectorAll('div.eq > .eqn').forEach(n => n.parentNode.insertBefore(n, n.parentNode.firstChild));
  // footnote markers: links to the endnotes
  root.querySelectorAll('sup.fnref').forEach(s => {
    const n = s.dataset.fn;
    const a = el('a', { class: 'noteref', href: `notes.xhtml#fn-${n}`, role: 'doc-noteref', 'data-epub': 'noteref' }, [n]);
    if (s.dataset.first) a.id = `fnref-${n}`;
    s.replaceWith(a);
  });
  notes.forEach(nt => nt.el.querySelectorAll('sup.fnref').forEach(s => s.replaceWith(el('sup', {}, [s.dataset.fn]))));
  // headings need ids for the navigation
  let hk = 0;
  root.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(h => { if (!h.id) h.id = 'h-' + (++hk); });
  // images
  say('Packing images…');
  const imgs = await collectImages([root, ...notes.map(n => n.el)], R, { svgPlots: true });
  const files = [];
  let ik = 0;
  for (const img of [...root.querySelectorAll('img'), ...notes.flatMap(n => [...n.el.querySelectorAll('img')])]) {
    const d = imgs.get(img);
    if (!d) { img.replaceWith(el('span', { class: 'ph' }, [`[Image: ${img.getAttribute('alt') || 'not available'}]`])); continue; }
    const name = `images/${img.dataset.plot ? 'plot' : 'image'}-${++ik}.${EXT_OF[d.type] || 'png'}`;
    files.push({ name, blob: d.blob, type: MIME_OF[d.type] || 'image/png' });
    img.setAttribute('src', name);
    if (!img.hasAttribute('alt')) img.setAttribute('alt', '');
    img.removeAttribute('data-plot');
  }

  // one file, or one per top-level section in a long document
  const kids = [...root.childNodes].filter(n => n.nodeType === 1 || n.textContent.trim());
  const heads = kids.filter(n => /^h[2-6]$/.test(n.localName || ''));
  const top = heads.length ? Math.min(...heads.map(h => +h.localName[1])) : 0;
  const nTop = heads.filter(h => +h.localName[1] === top).length;
  const split = opts.split === 'always' || (opts.split !== 'never' && root.textContent.length > 20000);
  const chunks = [[]];
  kids.forEach(n => {
    const starts = split && nTop >= 2 && (n.localName === 'h' + top || (n.localName === 'section' && n.classList.contains('refs')));
    if (starts && chunks[chunks.length - 1].length) chunks.push([]);
    chunks[chunks.length - 1].push(n);
  });
  const fname = k => `text-${String(k + 1).padStart(2, '0')}.xhtml`;
  // where each id lives, so links across files work
  const home = new Map();
  chunks.forEach((c, k) => c.forEach(n => { if (n.nodeType !== 1) return; if (n.id) home.set(n.id, fname(k)); n.querySelectorAll('[id]').forEach(e => home.set(e.id, fname(k))); }));
  const fixLinks = (nodes, here) => nodes.forEach(n => n.nodeType === 1 && n.querySelectorAll('a[href^="#"]').forEach(a => {
    const id = a.getAttribute('href').slice(1), f = home.get(id);
    if (!f) a.replaceWith(...a.childNodes); else if (f !== here) a.setAttribute('href', f + '#' + id);
  }));
  chunks.forEach((c, k) => fixLinks(c, fname(k)));
  notes.forEach(n => fixLinks([n.el], 'notes.xhtml'));

  const L = I.lang, rtl = I.dir === 'rtl';
  const htmlOpen = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xesc(L)}" xml:lang="${xesc(L)}"${rtl ? ' dir="rtl"' : ''}>`;
  const ser = new XMLSerializer();
  const textOf = n => { const c = n.cloneNode(true); c.querySelectorAll('math').forEach(m => m.replaceWith(m.getAttribute('data-plain') || m.getAttribute('alttext') || '')); c.querySelectorAll('a.noteref').forEach(a => a.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); };
  /** Serialise nodes as an XHTML file: built in a real XML document so the output is well-formed. */
  function xhtml(title, nodes, bodyAttrs = '') {
    const skel = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html>${htmlOpen}<head><meta charset="utf-8"/><title>${xesc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body${bodyAttrs}></body></html>`;
    const xd = new DOMParser().parseFromString(skel, 'application/xhtml+xml');
    const body = xd.getElementsByTagName('body')[0];
    nodes.forEach(n => body.appendChild(xd.importNode(n, true)));
    for (const e of [...body.getElementsByTagName('*')]) {
      const ep = e.getAttribute('data-epub');
      if (ep) e.setAttributeNS('http://www.idpf.org/2007/ops', 'epub:type', ep);
      [...e.attributes].forEach(a => { if (a.name.startsWith('data-')) e.removeAttribute(a.name); });
    }
    // some browsers keep the parsed XML declaration, some drop it: write exactly one
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ser.serializeToString(xd).replace(/^\s*<\?xml[^>]*\?>\s*/, '').replace(/^<!DOCTYPE html>\s*/, '<!DOCTYPE html>\n');
  }
  const items = [], spine = [], navEntries = [];
  chunks.forEach((c, k) => {
    const f = fname(k);
    // the first file opens with the title block, so it carries the book's title
    const h = k ? c.find(n => n.nodeType === 1 && /^h[1-6]$/.test(n.localName)) : null;
    const title = h ? textOf(h) : I.title;
    const body = xhtml(title, c, k === 0 ? ' epub:type="bodymatter"' : '');
    const props = [/<math[\s>]/.test(body) ? 'mathml' : ''].filter(Boolean).join(' ');
    files.push({ name: f, data: body });
    items.push(`<item id="t${k + 1}" href="${f}" media-type="application/xhtml+xml"${props ? ` properties="${props}"` : ''}/>`);
    spine.push(`<itemref idref="t${k + 1}"/>`);
    c.forEach(n => {
      if (n.nodeType !== 1) return;
      const hs = /^h[1-6]$/.test(n.localName) ? [n] : [...n.querySelectorAll('h2, h3, h4')].filter(x => !x.closest('.titleblock'));
      hs.forEach(x => { const lv = +x.localName[1]; if (lv === 1 || lv > 4) return; navEntries.push({ lv, label: textOf(x), href: `${f}#${x.id}` }); });
    });
  });
  if (notes.length) {
    const sec = el('section', { class: 'notes', role: 'doc-endnotes', 'data-epub': 'endnotes' }, [el('h2', { id: 'notes' }, ['Notes'])]);
    const ol = el('ol');
    notes.forEach(nt => {
      const back = home.get(`fnref-${nt.n}`);
      const li = el('li', { id: `fn-${nt.n}`, role: 'doc-endnote', 'data-epub': 'endnote' });
      const p = el('p', {}, [...nt.el.childNodes]);
      if (back) p.append(' ', el('a', { class: 'back', href: `${back}#fnref-${nt.n}`, role: 'doc-backlink', 'aria-label': `Back to note ${nt.n}` }, ['↩\uFE0E']));
      li.append(p); ol.append(li);
    });
    sec.append(ol);
    const body = xhtml('Notes', [sec]);
    files.push({ name: 'notes.xhtml', data: body });
    items.push(`<item id="notes" href="notes.xhtml" media-type="application/xhtml+xml"${/<math[\s>]/.test(body) ? ' properties="mathml"' : ''}/>`);
    spine.push('<itemref idref="notes" linear="yes"/>');
    navEntries.push({ lv: Math.min(...navEntries.map(e => e.lv).concat(2)), label: 'Notes', href: 'notes.xhtml#notes' });
  }
  if (!navEntries.length) navEntries.push({ lv: 2, label: I.title, href: fname(0) });
  const tree = navTree(navEntries);
  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
${htmlOpen}
<head><meta charset="utf-8"/><title>${xesc(I.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
<nav epub:type="toc" role="doc-toc" id="toc"><h1>${xesc(I.word('Contents'))}</h1>${navOL(tree)}</nav>
<nav epub:type="landmarks" hidden="hidden"><h2>Landmarks</h2><ol><li><a epub:type="bodymatter" href="${fname(0)}">Start of text</a></li><li><a epub:type="toc" href="nav.xhtml#toc">${xesc(I.word('Contents'))}</a></li></ol></nav>
</body>
</html>
`;
  // NCX for older readers (EPUB 2 systems such as some Kobo and Adobe readers)
  let po = 0;
  const ncxPoints = list => list.map(n => { const k = ++po; return `<navPoint id="np${k}" playOrder="${k}"><navLabel><text>${xesc(n.label)}</text></navLabel><content src="${xesc(n.href)}"/>${ncxPoints(n.kids)}</navPoint>`; }).join('');
  const uuid = await stableUUID(opts.id || I.title);
  const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${xesc(L)}">
<head><meta name="dtb:uid" content="urn:uuid:${uuid}"/><meta name="dtb:depth" content="3"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
<docTitle><text>${xesc(I.title)}</text></docTitle>
<navMap>${ncxPoints(tree)}</navMap>
</ncx>
`;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const pd = I.date ? new Date(I.date) : null;
  const dcDate = pd && !isNaN(pd) ? pd.toISOString().slice(0, 10) : '';
  const hasMath = files.some(f => typeof f.data === 'string' && /<math[\s>]/.test(f.data));
  const hasImg = files.some(f => f.blob);
  const imgItems = files.filter(f => f.blob).map((f, k) => `<item id="img${k + 1}" href="${xesc(f.name)}" media-type="${f.type}"/>`);
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${xesc(L)}"${rtl ? ' dir="rtl"' : ''}>
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:uuid:${uuid}</dc:identifier>
<dc:title id="title">${xesc(I.title)}</dc:title>
<dc:language>${xesc(L)}</dc:language>
${I.authors.map((a, k) => `<dc:creator id="au${k + 1}">${xesc(a)}</dc:creator>\n<meta refines="#au${k + 1}" property="role" scheme="marc:relators">aut</meta>`).join('\n')}
${dcDate ? `<dc:date>${dcDate}</dc:date>` : ''}
<meta property="dcterms:modified">${modified}</meta>
<meta name="generator" content="Galley"/>
<meta property="schema:accessMode">textual</meta>
${hasImg ? '<meta property="schema:accessMode">visual</meta>' : ''}
<meta property="schema:accessModeSufficient">textual</meta>
<meta property="schema:accessibilityFeature">structuralNavigation</meta>
<meta property="schema:accessibilityFeature">tableOfContents</meta>
${hasMath ? '<meta property="schema:accessibilityFeature">MathML</meta>' : ''}
<meta property="schema:accessibilityHazard">none</meta>
<meta property="schema:accessibilitySummary">Reflowable text with headings for navigation${hasMath ? ', and math in MathML with its TeX as alternative text' : ''}.</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
${items.join('\n')}
${imgItems.join('\n')}
</manifest>
<spine toc="ncx"${rtl ? ' page-progression-direction="rtl"' : ''}>
${spine.join('\n')}
</spine>
</package>
`.replace(/\n{2,}/g, '\n');
  say('Packing the book…');
  const z = new JSZip();
  const zf = (name, data) => z.file(name, data, { createFolders: false });
  // the mimetype comes first and is stored uncompressed, so readers can recognise the file
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zf('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`);
  zf('EPUB/content.opf', opf);
  zf('EPUB/nav.xhtml', nav);
  zf('EPUB/toc.ncx', ncx);
  zf('EPUB/style.css', epubCSS(I));
  files.forEach(f => zf('EPUB/' + f.name, f.blob || f.data));
  return z.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

/* ───────────── blocks and runs, for RTF and ODT ───────────── */
/** Inline content of an element as runs: {text, b, i, u, s, code, sup, sub, sc, mark, href} | {math, tex, display} | {fn, first} | {img} | {br}. */
function runsOf(node, st = {}, out = []) {
  for (const n of (Array.isArray(node) ? node : node.childNodes)) {
    if (n.nodeType === 3) { const t = n.nodeValue.replace(/[ \t\r\n]+/g, ' '); if (t) out.push(Object.assign({}, st, { text: t })); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.localName, cl = n.classList;
    if (cl.contains('xm')) { out.push(Object.assign({}, st, { math: n.querySelector('math'), tex: n.dataset.tex || n.textContent, display: !!n.dataset.d })); continue; }
    if (cl.contains('fnref')) { out.push({ fn: +n.dataset.fn, first: n.dataset.first === '1' }); continue; }
    if (tag === 'br') { out.push({ br: true }); continue; }
    if (tag === 'img') { out.push({ img: n }); continue; }
    if (/^(ul|ol|dl|p|div|blockquote|pre|table|figure)$/.test(tag)) continue;   // blocks inside an item are read separately
    const s = Object.assign({}, st);
    if (tag === 'a') { const h = n.getAttribute('href') || ''; if (h) s.href = h; }
    else if (tag === 'strong' || tag === 'b') s.b = true;
    else if (tag === 'em' || tag === 'i') s.i = !st.i;
    else if (tag === 'u') s.u = true;
    else if (tag === 'del' || tag === 's') s.s = true;
    else if (tag === 'code' || tag === 'kbd') s.code = true;
    else if (tag === 'sup') s.sup = true;
    else if (tag === 'sub') s.sub = true;
    else if (tag === 'mark') s.mark = true;
    else if (cl.contains('sc')) s.sc = true;
    runsOf(n, s, out);
  }
  return out;
}
const FLAGS = ['b', 'i', 'u', 's', 'code', 'sup', 'sub', 'sc', 'mark', 'href'];
/** Merge neighbouring text runs that look the same, and trim the paragraph's ends (only where text is at an end). */
function trimRuns(rs) {
  const out = [];
  rs.forEach(r => { const l = out[out.length - 1]; if (r.text !== undefined && l && l.text !== undefined && FLAGS.every(k => (l[k] || false) === (r[k] || false))) l.text += r.text; else out.push(Object.assign({}, r)); });
  out.forEach(r => { if (r.text !== undefined) r.text = r.text.replace(/ {2,}/g, ' '); });
  if (out[0] && out[0].text !== undefined) out[0].text = out[0].text.replace(/^\s+/, '');
  const last = out[out.length - 1]; if (last && last.text !== undefined) last.text = last.text.replace(/\s+$/, '');
  return out.filter(r => r.text === undefined || r.text !== '');
}
/** Ids that become bookmarks in RTF and ODT (sections, equations, figures, tables, theorems, references). */
function anchorIds(root) {
  const ids = new Set();
  root.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id], figure[id], div.eq[id], div.eq [id], div.env[id], li[id], p[id], pre[id]').forEach(e => ids.add(e.id));
  return ids;
}
/** Word allows letters, digits and underscores in a bookmark name, at most 40, starting with a letter. */
const bmName = id => ('G' + String(id).replace(/[^A-Za-z0-9_]/g, '_')).slice(0, 40);
const BLOCK = /^(p|h[1-6]|ul|ol|dl|blockquote|pre|table|figure|div|header|section|nav|aside|hr)$/;
/** Clean HTML -> blocks: {k:'p', cls, runs, id, align} {k:'h', level, runs, id} {k:'title', runs} {k:'list', ord, start, cls, items:[{runs, kids, cls}]}
    {k:'quote', callout, blocks} {k:'pre', text} {k:'table', head, rows, align, cap, id} {k:'fig', runs, cap, id} {k:'eq', math, tag, id} {k:'hr'}
    {k:'dl', items:[{term, defs:[blocks]}]} {k:'group', cls, blocks}. */
function irOf(parent) {
  const out = [];
  let buf = [];
  const flush = () => { const rs = trimRuns(buf); buf = []; if (rs.length) out.push({ k: 'p', runs: rs }); };
  for (const n of parent.childNodes) {
    if (n.nodeType === 3) { buf.push(n); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.localName, cl = n.classList;
    if (!BLOCK.test(tag)) { buf.push(n); continue; }
    if (buf.length) { buf = runsOf(buf); flush(); }
    if (tag === 'p') out.push({ k: 'p', cls: n.className, runs: trimRuns(runsOf(n)), id: n.id || '', align: n.style.textAlign || '' });
    else if (tag === 'h1') out.push({ k: 'title', runs: trimRuns(runsOf(n)), id: n.id || '' });
    else if (/^h[2-6]$/.test(tag)) out.push({ k: 'h', level: +tag[1] - 1, runs: trimRuns(runsOf(n)), id: n.id || '' });
    else if (tag === 'ul' || tag === 'ol') out.push({ k: 'list', ord: tag === 'ol', start: +(n.getAttribute('start') || 1), cls: n.className, id: n.id || '', items: [...n.children].map(li => ({ runs: trimRuns(runsOf(li)), kids: irOf(onlyBlocks(li)), cls: li.className, id: li.id || '' })) });
    else if (tag === 'dl') {
      const items = []; [...n.children].forEach(c => { if (c.localName === 'dt') items.push({ term: trimRuns(runsOf(c)), defs: [] }); else if (c.localName === 'dd') { if (!items.length) items.push({ term: [], defs: [] }); items[items.length - 1].defs.push(irOf(c)); } });
      out.push({ k: 'dl', items });
    }
    else if (tag === 'blockquote') out.push({ k: 'quote', callout: cl.contains('callout'), blocks: irOf(n) });
    else if (tag === 'pre') out.push({ k: 'pre', text: n.textContent.replace(/\n$/, ''), id: n.id || '' });
    else if (tag === 'table') out.push(tableIR(n, null, ''));
    else if (tag === 'figure') {
      const cap = n.querySelector(':scope > figcaption'), tb = n.querySelector('table');
      if (tb) out.push(tableIR(tb, cap, n.id || ''));
      else {
        const imgs = [...n.querySelectorAll('img')];
        // a missing image's note sits where the picture would be, above the caption (which keeps the figure's bookmark)
        n.querySelectorAll('p.ph').forEach(p => out.push({ k: 'p', cls: 'ph', runs: trimRuns(runsOf(p)) }));
        out.push({ k: 'fig', imgs, cap: cap ? trimRuns(runsOf(cap)) : [], id: n.id || '' });
      }
    }
    else if (tag === 'div' && cl.contains('eq')) {
      const xm = n.querySelector('.xm'), tag2 = n.querySelector('.eqn');
      const ids = [n.id, ...[...n.querySelectorAll('[id]')].map(e => e.id)].filter(Boolean);
      out.push({ k: 'eq', math: xm ? xm.querySelector('math') : null, tex: xm ? xm.dataset.tex : n.textContent, tag: tag2 ? tag2.textContent.trim() : '', id: ids[0] || '', ids });
    }
    else if (tag === 'hr') out.push({ k: 'hr' });
    else if (tag === 'header') out.push({ k: 'group', cls: 'titleblock', blocks: irOf(n) });
    else if (tag === 'section' && cl.contains('abstract')) out.push({ k: 'group', cls: 'abstract', blocks: irOf(n) });
    else if (tag === 'section' && cl.contains('refs')) out.push({ k: 'group', cls: 'refs', blocks: irOf(n) });
    else if (tag === 'div' && cl.contains('env')) out.push({ k: 'group', cls: 'env ' + n.className, blocks: irOf(n), id: n.id || '' });
    else if (tag === 'div' && cl.contains('center')) out.push({ k: 'group', cls: 'center', blocks: irOf(n) });
    else out.push({ k: 'group', cls: '', blocks: irOf(n), id: n.id || '' });
  }
  if (buf.length) { buf = runsOf(buf); flush(); }
  return out;
}
/** A list item's nested blocks (its own text is read by runsOf, which skips blocks). Moved, not copied,
    so images keep their identity (the image data is looked up by element). */
function onlyBlocks(li) {
  const d = li.ownerDocument.createElement('div');
  [...li.children].forEach(c => { if (BLOCK.test(c.localName)) d.appendChild(c); });
  return d;
}
function tableIR(t, cap, id) {
  const rows = [...t.querySelectorAll('tr')];
  const headRow = t.querySelector('thead tr');
  const cells = r => [...r.children].map(c => ({ runs: trimRuns(runsOf(c)), align: c.style.textAlign || 'left' }));
  return { k: 'table', id, cap: cap ? trimRuns(runsOf(cap)) : null, head: headRow ? cells(headRow) : null, rows: rows.filter(r => r !== headRow).map(r => ({ cells: cells(r), total: r.classList.contains('total') })) };
}

/* page measurements shared by RTF and ODT (inches) */
function pageOf(S) {
  const g = G();
  const paper = S.paper === 'a4' ? { w: 8.2677, h: 11.6929 } : { w: 8.5, h: 11 };
  const m = { tight: 0.75, narrow: 0.75, normal: 1, wide: 1.25 }[S.margins] || 1;
  const PM = S.style !== 'article' && g.pageMargins ? g.pageMargins(S) : null;
  const mx = PM ? PM.x : m, mt = PM ? PM.top : m, mb = PM ? PM.bottom : m;
  const pt = parseFloat(S.size) || 11;
  return { w: paper.w, h: paper.h, mx, mt, mb, tw: paper.w - 2 * mx, pt, line: S.spacing === 'double' ? 2 : S.spacing === '1.5' ? 1.5 : 1.1 };
}
const FONT_NAME = { classic: 'Latin Modern Roman', garamond: 'EB Garamond', serif: 'Source Serif 4', sans: 'Source Sans 3' };
const FONT_ALT = { classic: 'Times New Roman', garamond: 'Garamond', serif: 'Georgia', sans: 'Arial' };

/* ───────────── RTF ───────────── */
const LCID = { en: 1033, 'en-gb': 2057, 'en-au': 3081, 'en-ca': 4105, de: 1031, 'de-at': 3079, 'de-ch': 2055, fr: 1036, 'fr-ca': 3084, es: 3082, 'es-mx': 2058, it: 1040, nl: 1043, pt: 2070, 'pt-br': 1046, sv: 1053, da: 1030, nb: 1044, no: 1044, nn: 2068, fi: 1035, is: 1039, pl: 1045, cs: 1029, sk: 1051, sl: 1060, hr: 1050, sr: 3098, hu: 1038, ro: 1048, bg: 1026, ru: 1049, uk: 1058, el: 1032, tr: 1055, ar: 1025, he: 1037, fa: 1065, ur: 1056, hi: 1081, bn: 1093, ta: 1097, th: 1054, vi: 1066, id: 1057, ms: 1086, ja: 1041, ko: 1042, zh: 2052, 'zh-tw': 1028, 'zh-hk': 3076, ca: 1027, eu: 1069, gl: 1110, et: 1061, lv: 1062, lt: 1063, ga: 2108, cy: 1106, la: 1142 };
/** A link address as RTF field text: letters outside ASCII percent-encoded (readers stop at \\u escapes there). */
const urlRTF = h => String(h).replace(/["\\{}\s]/g, '').replace(/[^\x21-\x7e]/gu, c => { try { return encodeURIComponent(c); } catch (e) { return ''; } });
/** Text escaped for RTF: \uN? for anything outside ASCII (UTF-16 units, signed). */
function rtfEsc(s) {
  let out = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch;
    else if (ch === '\t') out += '\\tab ';
    else if (ch === '\n') out += '\\line ';
    else if (c < 32) continue;
    else if (c < 128) out += ch;
    else if (c === 0xA0) out += '\\~';
    else if (c > 0xFFFF) { const v = c - 0x10000; const hi = 0xD800 + (v >> 10), lo = 0xDC00 + (v & 0x3FF); out += `\\u${hi - 65536}?\\u${lo - 65536}?`; }
    else out += `\\u${c > 32767 ? c - 65536 : c}?`;
  }
  return out;
}
async function toRTF(R, opts = {}) {
  const I = infoOf(R, opts.title), S = I.S, P = pageOf(S);
  const say = opts.say || (() => {});
  const { root, notes } = cleanDoc(R);
  say('Preparing images…');
  const imgs = await collectImages([root, ...notes.map(n => n.el)], R, { rasterOnly: true });
  const imgHex = new Map();
  for (const [img, d] of imgs) imgHex.set(img, Object.assign({ hex: hexOf(new Uint8Array(await d.blob.arrayBuffer())) }, d));
  say('Writing the document…');
  const tw = in_ => Math.round(in_ * 1440);
  const TW = tw(P.tw), FS = Math.round(P.pt * 2), SL = Math.round(P.pt * 20 * P.line * 1.1);
  const styled = S.style !== 'article';
  const langKey = (I.lang || 'en').toLowerCase(), lcid = LCID[langKey] || LCID[langKey.split('-')[0]] || 1033;
  const rtl = I.dir === 'rtl';
  const PL = `\\plain\\f0\\fs${FS}\\lang${lcid}${rtl ? '\\rtlch' : ''}`;
  const PD = `\\pard${rtl ? '\\rtlpar' : ''}\\sl${SL}\\slmult0`;
  const accent = (S.accent || '#000000').replace('#', '');
  const [ar, ag, ab] = [0, 2, 4].map(k => parseInt(accent.slice(k, k + 2), 16) || 0);
  const noteRuns = new Map(notes.map(n => [n.n, n.el]));
  const anchors = anchorIds(root);
  const bk = id => id ? `{\\*\\bkmkstart ${bmName(id)}}{\\*\\bkmkend ${bmName(id)}}` : '';

  function mathRTF(r, fs) {
    const rs = r.math ? mathRuns(r.math) : null;
    if (!rs) return `{\\f1\\fs${Math.round((fs || FS) * 0.9)} ${rtfEsc(r.tex)}}`;
    const go = list => list.map(t => { if (t.s === undefined) return `{${t.sup ? '\\super' : '\\sub'} ${go(t.sup || t.sub)}}`; const f = (t.i ? '\\i' : '') + (t.b ? '\\b' : ''); return f ? `{${f} ${rtfEsc(t.s)}}` : rtfEsc(t.s); }).join('');
    return `{\\i0\\b0 ${go(rs)}}`;
  }
  function runsRTF(rs, base = {}) {
    return rs.map(r => {
      if (r.br) return '\\line ';
      if (r.fn) {
        if (r.first && noteRuns.has(r.fn)) {
          const body = runsRTF(trimRuns(runsOf(noteRuns.get(r.fn))));
          return `{\\super\\chftn}{\\footnote\\pard${rtl ? '\\rtlpar' : ''}\\plain\\f0\\fs${Math.round(FS * 0.82)}\\lang${lcid} {\\super\\chftn} ${body}}`;
        }
        return `{\\super ${r.fn}}`;
      }
      if (r.img) return imgRTF(r.img, true);
      if (r.math !== undefined) return mathRTF(r, base.fs);
      let s = rtfEsc(r.text);
      const f = [r.b && '\\b', r.i && '\\i', r.u && '\\ul', r.s && '\\strike', r.code && `\\f1\\fs${Math.round(FS * 0.9)}`, r.sup && '\\super', r.sub && '\\sub', r.sc && '\\scaps', r.mark && '\\highlight7'].filter(Boolean).join('');
      if (f) s = `{${f} ${s}}`;
      if (r.href && r.href[0] === '#') { if (anchors.has(r.href.slice(1))) s = `{\\field{\\*\\fldinst{HYPERLINK \\\\l "${bmName(r.href.slice(1))}"}}{\\fldrslt{${s}}}}`; }
      else if (r.href) s = `{\\field{\\*\\fldinst{HYPERLINK "${urlRTF(r.href)}"}}{\\fldrslt{\\ul\\cf2 ${s}}}}`;
      return s;
    }).join('');
  }
  function imgRTF(img, inline) {
    const d = imgHex.get(img);
    if (!d) return `{\\i ${rtfEsc('[' + (img.getAttribute('alt') || 'Image') + ' isn’t available]')}}`;
    const maxW = inline ? TW / 3 : TW * (img.dataset.plot ? 0.8 : 1);
    let wT = d.w * 15 / (img.dataset.plot ? 1 : 1), hT = d.h * 15;
    if (wT > maxW) { hT = hT * maxW / wT; wT = maxW; }
    return `{\\pict${d.type === 'jpeg' ? '\\jpegblip' : '\\pngblip'}\\picw${d.w}\\pich${d.h}\\picwgoal${Math.round(wT)}\\pichgoal${Math.round(hT)}\n${d.hex}}`;
  }
  const out = [];
  let afterHead = true;
  const para = (fmt, body) => { out.push(`${PD}${fmt}${PL} ${body}\\par\n`); };
  function blocks(list, c = {}) {
    list.forEach(b => block(b, c));
  }
  const ind = c => `\\li${c.li || 0}\\ri${c.ri || 0}`;
  function block(b, c) {
    const al = c.align === 'center' ? '\\qc' : styled || c.ragged ? '\\ql' : '\\qj';
    switch (b.k) {
      case 'title': para(`\\qc\\sb240\\sa120\\keepn`, `{\\fs${Math.round(FS * 1.6)}${styled ? '\\b' : ''} ${runsRTF(b.runs)}}`); afterHead = true; return;
      case 'h': {
        const size = [1.3, 1.12, 1.0, 1.0, 1.0][b.level - 1] || 1;
        const color = styled && b.level === 1 && S.style !== 'resume' ? '\\cf3' : '';
        para(`\\s${b.level}\\outlinelevel${b.level - 1}\\keepn\\sb${Math.round(SL * 1.1)}\\sa${Math.round(SL * 0.45)}\\ql`, `{${bk(b.id)}\\b${b.level >= 4 ? '\\i' : ''}\\fs${Math.round(FS * size)}${color} ${runsRTF(b.runs)}}`);
        afterHead = true; return;
      }
      case 'p': {
        if (!b.runs.length) return;
        const cls = b.cls || '';
        if (c.group === 'titleblock') { para(`\\qc\\sa${cls === 'author' ? 0 : 40}${cls === 'author' ? `\\sb${Math.round(SL * 0.6)}` : ''}`, `{\\fs${cls === 'subtitle' ? Math.round(FS * 1.2) : cls === 'author' ? Math.round(FS * 1.1) : FS} ${runsRTF(b.runs)}}`); return; }
        if (cls === 'abs-h') { para('\\qc\\sa80', runsRTF(b.runs)); afterHead = true; return; }
        // an author-date or MLA reference list entry: a hanging indent of half an inch, as on the page
        if (c.refs) { para(`\\ql\\li${(c.li || 0) + 720}\\ri${c.ri || 0}\\fi-720\\sa${Math.round(SL * 0.2)}`, bk(b.id) + '{' + runsRTF(b.runs) + '}'); afterHead = false; return; }
        const first = afterHead || c.noIndent || styled || /\b(ni|toc-h|ct|ph)\b/.test(cls);
        const align = b.align === 'center' ? '\\qc' : b.align === 'right' ? '\\qr' : cls === 'ph' ? '\\qc' : al;
        para(`${align}${ind(c)}${first ? '' : '\\fi360'}${styled ? `\\sa${Math.round(SL * 0.5)}` : ''}`, bk(b.id) + (c.italic ? '{\\i ' : '{') + runsRTF(b.runs) + '}');
        afterHead = false; return;
      }
      case 'list': {
        const lvl = c.lvl || 0;
        b.items.forEach((it, k) => {
          const toc = /\btoc\b/.test(b.cls);
          const mark = toc ? '' : b.ord && c.refs ? `[${b.start + k}]` : b.ord ? (lvl % 3 === 1 ? `(${String.fromCharCode(97 + ((b.start - 1 + k) % 26))})` : `${b.start + k}.`) : (/\btask\b/.test(it.cls) ? '' : ['•', '◦', '▪'][lvl % 3]);
          const tocLv = toc ? +(it.cls.match(/lv(\d)/) || [, 1])[1] - 1 : 0;
          const li = (c.li || 0) + 360 * (lvl + 1) + tocLv * 360;
          para(`\\ql\\li${li}\\fi${mark ? -300 - (c.refs ? 120 : 0) : 0}\\tx${li}\\sa${Math.round(SL * 0.12)}`, bk(it.id) + (mark ? rtfEsc(mark) + '\\tab ' : '') + runsRTF(it.runs));
          if (it.kids.length) blocks(it.kids, Object.assign({}, c, { lvl: lvl + 1, li: (c.li || 0) + 360 * (lvl + 1), noIndent: true }));
        });
        afterHead = false; return;
      }
      case 'dl': b.items.forEach(it => { para(`\\ql${ind(c)}\\keepn`, `{\\b ${runsRTF(it.term)}}`); it.defs.forEach(dd => blocks(dd, Object.assign({}, c, { li: (c.li || 0) + 360, noIndent: true }))); }); afterHead = false; return;
      case 'quote': blocks(b.blocks, Object.assign({}, c, { li: (c.li || 0) + 576, ri: (c.ri || 0) + (b.callout ? 0 : 576), noIndent: true })); afterHead = false; return;
      case 'pre': para(`\\ql${ind(c)}\\li${(c.li || 0) + 288}\\sb80\\sa80`, `{\\f1\\fs${Math.round(FS * 0.82)} ${rtfEsc(b.text)}}`); afterHead = false; return;
      case 'hr': para(`\\qc\\sb120\\sa120`, rtfEsc('⁂')); return;
      case 'eq': {
        const m = mathRTF({ math: b.math, tex: b.tex });
        const w = TW - (c.li || 0) - (c.ri || 0);
        const marks = (b.ids || []).map(bk).join('');
        if (b.tag) para(`\\ql\\sb80\\sa80\\tqc\\tx${Math.round(w / 2)}\\tqr\\tx${w}${ind(c)}`, marks + '\\tab ' + m + '\\tab ' + rtfEsc(b.tag));
        else para(`\\qc\\sb80\\sa80${ind(c)}`, marks + m);
        afterHead = false; return;
      }
      case 'fig': {
        b.imgs.forEach((img, k) => para(`\\qc\\sb120\\keepn`, (k ? '' : bk(b.id)) + imgRTF(img, false)));
        if (b.cap.length) para(`\\qc\\sa120${ind(c)}`, (b.imgs.length ? '' : bk(b.id)) + `{\\fs${Math.round(FS * 0.92)} ${runsRTF(b.cap)}}`);
        afterHead = false; return;
      }
      case 'table': {
        if (b.cap) para(`\\qc\\sb120\\sa80\\keepn`, bk(b.id) + `{\\fs${Math.round(FS * 0.92)} ${runsRTF(b.cap)}}`);
        const n = Math.max(1, ...(b.head ? [b.head.length] : []), ...b.rows.map(r => r.cells.length));
        const avail = TW - (c.li || 0);
        const colW = Math.floor(avail / n);
        const all = [...(b.head ? [{ cells: b.head, head: true }] : []), ...b.rows];
        all.forEach((r, ri) => {
          const last = ri === all.length - 1, firstRow = ri === 0;
          let row = `\\trowd\\trgaph108\\trleft${c.li || 0}\\trqc${r.head ? '\\trhdr' : ''}${rtl ? '\\rtlrow' : ''}`;
          for (let k = 0; k < n; k++) {
            row += (firstRow ? '\\clbrdrt\\brdrs\\brdrw20' : '') + (r.head || (last && !r.head) ? `\\clbrdrb\\brdrs\\brdrw${r.head ? 10 : 20}` : '') + (r.total ? '\\clbrdrt\\brdrs\\brdrw10' : '') + `\\cellx${(c.li || 0) + colW * (k + 1)}`;
          }
          row += '\n';
          for (let k = 0; k < n; k++) {
            const cell = r.cells[k] || { runs: [], align: 'left' };
            const a = cell.align === 'right' ? '\\qr' : cell.align === 'center' ? '\\qc' : '\\ql';
            row += `\\pard\\intbl${rtl ? '\\rtlpar' : ''}${a}${PL} ${runsRTF(cell.runs)}\\cell\n`;
          }
          out.push(row + '\\row\n');
        });
        out.push(`${PD}${PL}\\sa120\\par\n`);
        afterHead = false; return;
      }
      case 'group': {
        const cls = b.cls || '';
        const f0 = b.blocks[0];
        if (b.id && f0 && !f0.id && /^(p|h|fig|table|title)$/.test(f0.k)) f0.id = b.id;
        else if (b.id) out.push(bk(b.id));
        if (cls === 'refs') { blocks(b.blocks, Object.assign({}, c, { refs: true })); return; }
        if (cls === 'titleblock') { blocks(b.blocks, Object.assign({}, c, { group: 'titleblock' })); out.push(`${PD}${PL}\\sa240\\par\n`); afterHead = true; return; }
        if (cls === 'abstract') { blocks(b.blocks, Object.assign({}, c, { li: (c.li || 0) + 720, ri: (c.ri || 0) + 720 })); return; }
        if (/\bthm\b/.test(cls)) { blocks(b.blocks, Object.assign({}, c, { italic: true, noIndent: true })); afterHead = false; return; }
        if (/\b(dfn|prf)\b/.test(cls)) { blocks(b.blocks, Object.assign({}, c, { noIndent: true })); afterHead = false; return; }
        if (cls === 'center') { blocks(b.blocks, Object.assign({}, c, { align: 'center', noIndent: true })); return; }
        blocks(b.blocks, c); return;
      }
    }
  }
  blocks(irOf(root));
  const fname = FONT_NAME[S.font] || FONT_NAME.classic, falt = FONT_ALT[S.font] || FONT_ALT.classic;
  const fam = S.font === 'sans' ? '\\fswiss' : '\\froman';
  const info = `{\\info{\\title ${rtfEsc(I.title)}}${I.authors.length ? `{\\author ${rtfEsc(I.authors.join(', '))}}` : ''}{\\doccomm Exported from Galley}}`;
  const styles = `{\\stylesheet{\\s0\\f0\\fs${FS} Normal;}` + [1, 2, 3, 4, 5].map(l => `{\\s${l}\\outlinelevel${l - 1}\\keepn\\b\\f0\\fs${Math.round(FS * ([1.3, 1.12, 1, 1, 1][l - 1]))}\\sbasedon0\\snext0 heading ${l};}`).join('') + '}';
  const cols = S.cols === 2 ? '\\cols2\\colsx403' : '';
  const footer = S.pagenumbers === 'none' ? '' : `{\\footer\\pard\\qc\\plain\\f0\\fs${Math.round(FS * 0.9)}\\chpgn\\par}`;
  return new Blob([`{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\\deflang${lcid}${rtl ? '\\rtldoc' : ''}
{\\fonttbl{\\f0${fam}\\fcharset0 ${fname}{\\*\\falt ${falt}};}{\\f1\\fmodern\\fcharset0 Courier New;}}
{\\colortbl;\\red0\\green0\\blue0;\\red20\\green81\\blue138;\\red${ar}\\green${ag}\\blue${ab};}
${styles}
${info}
\\paperw${tw(P.w)}\\paperh${tw(P.h)}\\margl${tw(P.mx)}\\margr${tw(P.mx)}\\margt${tw(P.mt)}\\margb${tw(P.mb)}\\widowctrl\\ftnbj\\ftnnar\\fet0
\\sectd${cols}${footer}
${out.join('')}}
`], { type: 'application/rtf' });
}

/* ───────────── OpenDocument Text ───────────── */
const ODF_NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"';
async function toODT(R, opts = {}) {
  const JSZip = await X.need('jszip', 'JSZip', 'zip maker');
  const I = infoOf(R, opts.title), S = I.S, P = pageOf(S), g = G();
  const say = opts.say || (() => {});
  const { root, notes } = cleanDoc(R);
  const cm = inch => (inch * 2.54).toFixed(3) + 'cm';
  const pxcm = px => (px / 96 * 2.54).toFixed(3) + 'cm';
  const styled = S.style !== 'article';
  const twIn = P.tw / (S.cols === 2 ? 2.1 : 1);
  // formulas as pictures, as in the Word export
  const jobs = new Map(), mathKey = (tex, d) => (d ? 'D' : 'I') + tex;
  [root, ...notes.map(n => n.el)].forEach(r => r.querySelectorAll('.xm').forEach(x => jobs.set(mathKey(x.dataset.tex, !!x.dataset.d), { tex: x.dataset.tex || '', display: !!x.dataset.d })));
  const fsPx = (g.SIZES && g.SIZES[S.size]) || 14.667;
  let raster = new Map();
  if (jobs.size) {
    say('Setting formulas…');
    try { raster = await X.rasterizeMath(jobs, { fsPx, macros: (R.cx && R.cx.macros) || R.doc.macros || {}, onProgress: (i, n) => say(`Setting formulas ${i} of ${n}…`) }); }
    catch (e) { raster = new Map(); }
  }
  say('Preparing images…');
  const imgs = await collectImages([root, ...notes.map(n => n.el)], R, {});
  const pics = []; const picOf = new Map();
  let pk = 0;
  for (const [img, d] of imgs) { const ext = d.type === 'svg' ? 'png' : EXT_OF[d.type] || 'png'; let blob = d.blob; if (d.type === 'svg' || d.type === 'webp') blob = await X.toPNGBlob(d.blob); const name = `Pictures/image${++pk}.${ext === 'webp' ? 'png' : ext}`; pics.push({ name, blob, type: ext === 'jpg' ? 'image/jpeg' : 'image/' + (ext === 'webp' ? 'png' : ext) }); picOf.set(img, Object.assign({ name }, d)); }
  const mathPic = new Map();
  for (const [key, m] of raster) { const name = `Pictures/math${++pk}.png`; pics.push({ name, blob: new Blob([m.data], { type: 'image/png' }), type: 'image/png' }); mathPic.set(key, Object.assign({ name }, m)); }
  say('Writing the document…');

  // automatic paragraph styles, made on demand and shared
  const autoP = new Map(), autoXml = [];
  function pStyle(parent, props) {
    const key = parent + JSON.stringify(props);
    if (autoP.has(key)) return autoP.get(key);
    const name = 'P' + (autoP.size + 1); autoP.set(key, name);
    const pp = Object.entries(props).filter(([k]) => k !== 'tabs').map(([k, v]) => `${k}="${v}"`).join(' ');
    const tabs = props.tabs ? `<style:tab-stops>${props.tabs.map(([pos, type]) => `<style:tab-stop style:position="${pos}" style:type="${type}"/>`).join('')}</style:tab-stops>` : '';
    autoXml.push(`<style:style style:name="${name}" style:family="paragraph" style:parent-style-name="${parent}"><style:paragraph-properties ${pp}>${tabs}</style:paragraph-properties></style:style>`);
    return name;
  }
  const noteEls = new Map(notes.map(n => [n.n, n.el]));
  let noteSeq = 0, frameSeq = 0, tableSeq = 0;
  const TXT = { b: 'Strong_20_Emphasis', i: 'Emphasis', u: 'GUnderline', s: 'GStrike', code: 'Source_20_Text', sup: 'GSup', sub: 'GSub', sc: 'GSmallCaps', mark: 'GMark' };
  function textXml(s) {
    return xesc(s).replace(/ {2,}/g, m => ' ' + `<text:s text:c="${m.length - 1}"/>`).replace(/\t/g, '<text:tab/>');
  }
  function frame(pic, alt, { inline, maxW, depth } = {}) {
    let w = pic.w, h = pic.h;
    const mw = (maxW || twIn) * 96;
    if (w > mw) { h = h * mw / w; w = mw; }
    const st = inline ? 'frMath' : 'frImg';
    const y = inline ? ` svg:y="${pxcm(-(h - (depth || 0)))}"` : '';
    return `<draw:frame draw:style-name="${st}" draw:name="Image${++frameSeq}" text:anchor-type="as-char" svg:width="${pxcm(w)}" svg:height="${pxcm(h)}"${y} draw:z-index="0"><draw:image xlink:href="${pic.name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><svg:title>${xesc(alt || '')}</svg:title></draw:frame>`;
  }
  function mathXml(r) {
    const pic = mathPic.get(mathKey(r.tex, r.display));
    if (pic) return frame(pic, r.tex, { inline: !r.display, depth: pic.depth, maxW: twIn });
    return `<text:span text:style-name="Source_20_Text">${textXml(r.display ? r.tex : '$' + r.tex + '$')}</text:span>`;
  }
  function runsXml(rs) {
    return rs.map(r => {
      if (r.br) return '<text:line-break/>';
      if (r.fn) {
        if (r.first && noteEls.has(r.fn)) {
          const body = runsXml(trimRuns(runsOf(noteEls.get(r.fn))));
          return `<text:note text:id="ftn${++noteSeq}" text:note-class="footnote"><text:note-citation>${r.fn}</text:note-citation><text:note-body><text:p text:style-name="Footnote">${body}</text:p></text:note-body></text:note>`;
        }
        return `<text:span text:style-name="GSup">${r.fn}</text:span>`;
      }
      if (r.img) { const p = picOf.get(r.img); return p ? frame(p, r.img.getAttribute('alt'), { maxW: twIn / 3 }) : textXml('[' + (r.img.getAttribute('alt') || 'Image') + ']'); }
      let s = r.math !== undefined ? mathXml(r) : textXml(r.text);
      if (r.math === undefined) Object.keys(TXT).forEach(k => { if (r[k]) s = `<text:span text:style-name="${TXT[k]}">${s}</text:span>`; });
      if (r.href && r.href[0] === '#') { if (anchors.has(r.href.slice(1))) s = `<text:a xlink:type="simple" xlink:href="#${xesc(bmName(r.href.slice(1)))}">${s}</text:a>`; }
      else if (r.href) s = `<text:a xlink:type="simple" xlink:href="${xesc(r.href)}" text:style-name="Internet_20_link" text:visited-style-name="Visited_20_Internet_20_Link">${s}</text:a>`;
      return s;
    }).join('');
  }
  const anchors = anchorIds(root);
  const bm = id => id ? `<text:bookmark text:name="${xesc(bmName(id))}"/>` : '';
  const out = [];
  let afterHead = true;
  const P_ = (style, body) => out.push(`<text:p text:style-name="${style}">${body}</text:p>`);
  function blocks(list, c = {}) { list.forEach(b => block(b, c)); }
  const marg = c => (c.li || c.ri) ? { 'fo:margin-left': cm((c.li || 0)), 'fo:margin-right': cm((c.ri || 0)) } : {};
  function block(b, c) {
    switch (b.k) {
      case 'title': out.push(`<text:p text:style-name="Title">${bm(b.id)}${runsXml(b.runs)}</text:p>`); afterHead = true; return;
      case 'h': out.push(`<text:h text:style-name="Heading_20_${Math.min(b.level, 5)}" text:outline-level="${b.level}">${bm(b.id)}${runsXml(b.runs)}</text:h>`); afterHead = true; return;
      case 'p': {
        if (!b.runs.length) return;
        const cls = b.cls || '';
        if (c.group === 'titleblock') { P_(cls === 'subtitle' ? 'Subtitle' : cls === 'author' ? 'GAuthor' : 'GTitleLine', runsXml(b.runs)); return; }
        if (cls === 'abs-h') { P_('GCenter', runsXml(b.runs)); afterHead = true; return; }
        // an author-date or MLA reference list entry: a hanging indent of half an inch, as on the page
        if (c.group === 'refs') { out.push(`<text:p text:style-name="${pStyle('Text_20_body', { 'fo:margin-left': cm((c.li || 0) + 0.5), 'fo:margin-right': cm(c.ri || 0), 'fo:text-indent': cm(-0.5), 'fo:text-align': 'start', 'fo:margin-top': '0cm', 'fo:margin-bottom': '0.1cm' })}">${bm(b.id)}${runsXml(b.runs)}</text:p>`); afterHead = false; return; }
        const first = afterHead || c.noIndent || styled || /\b(ni|toc-h|ct)\b/.test(cls);
        const align = b.align === 'center' || cls === 'ph' || c.align === 'center' ? 'center' : b.align === 'right' ? 'end' : '';
        const base = first ? 'First_20_paragraph' : 'Text_20_body';
        const props = Object.assign({}, marg(c), align ? { 'fo:text-align': align } : {});
        const st = Object.keys(props).length ? pStyle(base, props) : base;
        let body = runsXml(b.runs);
        if (c.italic) body = `<text:span text:style-name="Emphasis">${body}</text:span>`;
        out.push(`<text:p text:style-name="${st}">${bm(b.id)}${body}</text:p>`);
        afterHead = false; return;
      }
      case 'list': {
        const toc = /\btoc\b/.test(b.cls);
        if (toc) { b.items.forEach(it => { const lv = +(it.cls.match(/lv(\d)/) || [, 1])[1]; P_(pStyle('GToc', { 'fo:margin-left': cm(0.25 * (lv - 1)) }), runsXml(it.runs)); }); return; }
        const refs = c.group === 'refs';
        const xml = list => `<text:list text:style-name="${list.ord ? (refs ? 'GRefs' : 'GNumber') : 'GBullet'}">` + list.items.map((it, k) => {
          const task = /\btask\b/.test(it.cls);
          const start = k === 0 && list.ord && list.start !== 1 ? ` text:start-value="${list.start}"` : '';
          const kids = it.kids.map(kb => kb.k === 'list' ? xml(kb) : (() => { const save = out.length; block(kb, Object.assign({}, c, { noIndent: true })); return out.splice(save).join(''); })()).join('');
          return `<text:list-item${start}><text:p text:style-name="${task ? 'GTask' : 'List_20_Paragraph'}">${bm(it.id)}${runsXml(it.runs)}</text:p>${kids}</text:list-item>`;
        }).join('') + '</text:list>';
        out.push(xml(b)); afterHead = false; return;
      }
      case 'dl': b.items.forEach(it => { P_('GTerm', runsXml(it.term)); it.defs.forEach(dd => blocks(dd, Object.assign({}, c, { li: (c.li || 0) + 0.3, noIndent: true }))); }); afterHead = false; return;
      case 'quote': blocks(b.blocks, Object.assign({}, c, { li: (c.li || 0) + 0.4, ri: (c.ri || 0) + (b.callout ? 0 : 0.4), noIndent: true })); afterHead = false; return;
      case 'pre': {
        const lines = b.text.split('\n').map(textXml).join('<text:line-break/>');
        out.push(`<text:p text:style-name="${c.li ? pStyle('Preformatted_20_Text', marg(c)) : 'Preformatted_20_Text'}">${bm(b.id)}${lines}</text:p>`); afterHead = false; return;
      }
      case 'hr': P_('Horizontal_20_Line', ''); return;
      case 'eq': {
        const pic = mathPic.get(mathKey(b.tex, true));
        const tw = P.tw - (c.li || 0) - (c.ri || 0);
        const st = pStyle('GEquation', Object.assign({}, marg(c), { tabs: [[cm(tw / 2 - (S.cols === 2 ? P.tw / 4 : 0)), 'center'], [cm(S.cols === 2 ? twIn : tw), 'right']] }));
        const m = pic ? frame(pic, b.tex, { maxW: twIn * 0.85 }) : `<text:span text:style-name="Source_20_Text">${textXml(b.tex)}</text:span>`;
        out.push(`<text:p text:style-name="${st}">${(b.ids || []).map(bm).join('')}<text:tab/>${m}${b.tag ? `<text:tab/>${textXml(b.tag)}` : ''}</text:p>`);
        afterHead = false; return;
      }
      case 'fig': {
        b.imgs.forEach((img, k) => { const p = picOf.get(img); out.push(`<text:p text:style-name="GFigure">${k === 0 ? bm(b.id) : ''}${p ? frame(p, img.getAttribute('alt') || '', { maxW: img.dataset.plot ? twIn * 0.8 : twIn }) : textXml('[' + (img.getAttribute('alt') || 'Image') + ' isn’t available]')}</text:p>`); });
        if (b.cap.length) P_('Caption', (b.imgs.length ? '' : bm(b.id)) + runsXml(b.cap));
        afterHead = false; return;
      }
      case 'table': {
        if (b.cap) out.push(`<text:p text:style-name="GTableCaption">${bm(b.id)}${runsXml(b.cap)}</text:p>`);
        const n = Math.max(1, ...(b.head ? [b.head.length] : []), ...b.rows.map(r => r.cells.length));
        const all = [...(b.head ? [{ cells: b.head, head: true }] : []), ...b.rows];
        const cellSt = (r, ri) => { const top = ri === 0, bot = ri === all.length - 1; return 'GC' + (top ? 'T' : '') + (r.head ? 'H' : '') + (bot ? 'B' : '') + (r.total ? 'S' : ''); };
        const usedCells = new Set();
        const row = (r, ri) => `<table:table-row>${Array.from({ length: n }, (_, k) => { const cell = r.cells[k] || { runs: [], align: 'left' }; const cs = cellSt(r, ri); usedCells.add(cs); const pa = cell.align === 'right' ? 'GCellR' : cell.align === 'center' ? 'GCellC' : 'GCellL'; return `<table:table-cell table:style-name="${cs}" office:value-type="string"><text:p text:style-name="${pa}">${runsXml(cell.runs)}</text:p></table:table-cell>`; }).join('')}</table:table-row>`;
        const t = ++tableSeq;
        const head = b.head ? `<table:table-header-rows>${row(all[0], 0)}</table:table-header-rows>` : '';
        const body = all.slice(b.head ? 1 : 0).map((r, k) => row(r, k + (b.head ? 1 : 0))).join('');
        autoXml.push(`<style:style style:name="Tbl${t}" style:family="table"><style:table-properties table:align="margins" fo:margin-top="0.1cm" fo:margin-bottom="0.3cm"/></style:style>`);
        usedCells.forEach(cs => { if (autoP.has('cell' + cs)) return; autoP.set('cell' + cs, cs); const T = cs.includes('T'), H = cs.includes('H'), B = cs.includes('B'), Sx = cs.includes('S'); autoXml.push(`<style:style style:name="${cs}" style:family="table-cell"><style:table-cell-properties fo:padding-top="0.05cm" fo:padding-bottom="0.05cm" fo:padding-left="0.18cm" fo:padding-right="0.18cm" fo:border-top="${T ? '1.2pt solid #000000' : Sx ? '0.6pt solid #000000' : 'none'}" fo:border-bottom="${H ? '0.6pt solid #000000' : B ? '1.2pt solid #000000' : 'none'}" fo:border-left="none" fo:border-right="none"/></style:style>`); });
        out.push(`<table:table table:name="Table${t}" table:style-name="Tbl${t}"><table:table-column table:number-columns-repeated="${n}"/>${head}${body}</table:table>`);
        afterHead = false; return;
      }
      case 'group': {
        const cls = b.cls || '';
        const f0 = b.blocks[0];
        if (b.id && f0 && !f0.id && /^(p|h|eq|pre|fig|table|title)$/.test(f0.k)) { f0.id = b.id; if (f0.ids) f0.ids.unshift(b.id); }
        else if (b.id) out.push(`<text:p text:style-name="GAnchor">${bm(b.id)}</text:p>`);
        if (cls === 'titleblock') { blocks(b.blocks, Object.assign({}, c, { group: 'titleblock' })); afterHead = true; return; }
        if (cls === 'abstract') { blocks(b.blocks, Object.assign({}, c, { li: (c.li || 0) + 0.5, ri: (c.ri || 0) + 0.5 })); return; }
        if (cls === 'refs') { blocks(b.blocks, Object.assign({}, c, { group: 'refs' })); return; }
        if (/\bthm\b/.test(cls)) { blocks(b.blocks, Object.assign({}, c, { italic: true, noIndent: true })); afterHead = false; return; }
        if (/\b(dfn|prf)\b/.test(cls)) { blocks(b.blocks, Object.assign({}, c, { noIndent: true })); afterHead = false; return; }
        if (cls === 'center') { blocks(b.blocks, Object.assign({}, c, { align: 'center', noIndent: true })); return; }
        blocks(b.blocks, c); return;
      }
    }
  }
  blocks(irOf(root));
  // the bookmark targets of in-document links (bookmarks are named by id)
  const fname = FONT_NAME[S.font] || FONT_NAME.classic, falt = FONT_ALT[S.font] || FONT_ALT.classic;
  const [lg, ct] = (I.lang || 'en').split('-');
  const rtl = I.dir === 'rtl';
  // right-to-left scripts are "complex" text in ODF, with a language of their own
  const langProps = `fo:language="${xesc(lg.toLowerCase())}"${ct && /^[A-Za-z]{2}$/.test(ct) ? ` fo:country="${xesc(ct.toUpperCase())}"` : ''}${rtl ? ` style:language-complex="${xesc(lg.toLowerCase())}"` : ''}`;
  const pt = P.pt, accent = S.accent || '#000000';
  const lineH = Math.round(P.line * 115) + '%';
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${ODF_NS} office:version="1.2">
<office:font-face-decls><style:font-face style:name="${xesc(fname)}" svg:font-family="'${xesc(fname)}'" style:font-family-generic="${S.font === 'sans' ? 'swiss' : 'roman'}" style:font-pitch="variable"/><style:font-face style:name="Courier New" svg:font-family="'Courier New'" style:font-family-generic="modern" style:font-pitch="fixed"/></office:font-face-decls>
<office:automatic-styles>
<style:style style:name="frImg" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:vertical-pos="top" style:vertical-rel="baseline" fo:padding="0cm" fo:border="none"/></style:style>
<style:style style:name="frMath" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:vertical-pos="from-top" style:vertical-rel="baseline" fo:margin-left="0.02cm" fo:margin-right="0.02cm" fo:padding="0cm" fo:border="none"/></style:style>
${autoXml.join('\n')}
</office:automatic-styles>
<office:body><office:text>
${out.join('\n')}
</office:text></office:body>
</office:document-content>
`;
  const span = (name, display, props) => `<style:style style:name="${name}" style:display-name="${display}" style:family="text"><style:text-properties ${props}/></style:style>`;
  const para = (name, display, parent, pp, tp, extra = '') => `<style:style style:name="${name}"${display ? ` style:display-name="${display}"` : ''} style:family="paragraph"${parent ? ` style:parent-style-name="${parent}"` : ''}${extra}>${pp ? `<style:paragraph-properties ${pp}/>` : ''}${tp ? `<style:text-properties ${tp}/>` : ''}</style:style>`;
  const sp = f => (pt * f).toFixed(2) + 'pt';
  const headSize = [1.3, 1.12, 1, 1, 1];
  const listLevels = (kind) => [1, 2, 3, 4, 5].map(l => {
    const pos = `<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${(0.65 * l).toFixed(2)}cm" fo:text-indent="-0.55cm" fo:margin-left="${(0.65 * l).toFixed(2)}cm"/></style:list-level-properties>`;
    if (kind === 'bullet') return `<text:list-level-style-bullet text:level="${l}" text:bullet-char="${['•', '◦', '▪'][(l - 1) % 3]}">${pos}</text:list-level-style-bullet>`;
    if (kind === 'refs') return `<text:list-level-style-number text:level="${l}" style:num-prefix="[" style:num-suffix="]" style:num-format="1">${pos}</text:list-level-style-number>`;
    return `<text:list-level-style-number text:level="${l}" ${(l - 1) % 3 === 1 ? 'style:num-prefix="(" style:num-suffix=")" style:num-format="a"' : (l - 1) % 3 === 2 ? 'style:num-suffix="." style:num-format="i"' : 'style:num-suffix="." style:num-format="1"'}>${pos}</text:list-level-style-number>`;
  }).join('');
  const cols = S.cols === 2 ? '<style:columns fo:column-count="2" fo:column-gap="0.71cm"/>' : '';
  const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${ODF_NS} office:version="1.2">
<office:font-face-decls><style:font-face style:name="${xesc(fname)}" svg:font-family="'${xesc(fname)}'" style:font-family-generic="${S.font === 'sans' ? 'swiss' : 'roman'}" style:font-pitch="variable"/><style:font-face style:name="${xesc(falt)}" svg:font-family="'${xesc(falt)}'" style:font-family-generic="roman" style:font-pitch="variable"/><style:font-face style:name="Courier New" svg:font-family="'Courier New'" style:font-family-generic="modern" style:font-pitch="fixed"/></office:font-face-decls>
<office:styles>
<style:default-style style:family="paragraph"><style:paragraph-properties fo:hyphenation-ladder-count="no-limit" style:writing-mode="${rtl ? 'rl-tb' : 'lr-tb'}" style:tab-stop-distance="1.25cm"/><style:text-properties style:font-name="${xesc(fname)}" fo:font-size="${pt}pt" ${langProps} fo:hyphenate="true" fo:hyphenation-remain-char-count="2" fo:hyphenation-push-char-count="2"/></style:default-style>
<style:default-style style:family="graphic"><style:graphic-properties fo:wrap-option="no-wrap" style:wrap="none"/></style:default-style>
${para('Standard', '', '', `fo:line-height="${lineH}"`, '', ' style:class="text"')}
${para('Text_20_body', 'Text body', 'Standard', `fo:text-align="${styled ? 'start' : 'justify'}" fo:text-indent="${styled ? '0cm' : '0.53cm'}" fo:margin-top="0cm" fo:margin-bottom="${styled ? sp(0.6) : '0cm'}"`, '', ' style:class="text"')}
${para('First_20_paragraph', 'First paragraph', 'Text_20_body', 'fo:text-indent="0cm"', '', ' style:class="text"')}
${para('Heading', '', 'Standard', 'fo:margin-top="0.42cm" fo:margin-bottom="0.21cm" fo:keep-with-next="always" fo:text-align="start"', 'fo:font-weight="bold" fo:hyphenate="false"', ' style:next-style-name="First_20_paragraph" style:class="text"')}
${headSize.map((f, k) => para(`Heading_20_${k + 1}`, `Heading ${k + 1}`, 'Heading', `fo:margin-top="${sp(1.3 - k * 0.1)}" fo:margin-bottom="${sp(0.55 - k * 0.05)}"`, `fo:font-size="${(pt * f).toFixed(1)}pt"${k >= 3 ? ' fo:font-style="italic"' : ''}${styled && k === 0 && S.style !== 'resume' ? ` fo:color="${accent}"` : ''}`, ` style:default-outline-level="${k + 1}" style:next-style-name="First_20_paragraph"`)).join('\n')}
${para('Title', 'Title', 'Standard', 'fo:text-align="center" fo:margin-top="0.4cm" fo:margin-bottom="0.3cm"', `fo:font-size="${(pt * 1.6).toFixed(1)}pt"${styled ? ' fo:font-weight="bold"' : ''}`, ' style:class="chapter"')}
${para('Subtitle', 'Subtitle', 'Standard', 'fo:text-align="center" fo:margin-bottom="0.2cm"', `fo:font-size="${(pt * 1.2).toFixed(1)}pt"`, ' style:class="chapter"')}
${para('GAuthor', 'Author', 'Standard', 'fo:text-align="center" fo:margin-top="0.3cm"', `fo:font-size="${(pt * 1.1).toFixed(1)}pt"`)}
${para('GTitleLine', 'Title block line', 'Standard', 'fo:text-align="center" fo:margin-top="0.05cm"', '')}
${para('GCenter', 'Centered', 'Standard', 'fo:text-align="center" fo:margin-top="0.4cm" fo:margin-bottom="0.1cm"', '')}
${para('GAnchor', 'Anchor', 'Standard', '', 'fo:font-size="1pt"')}
${para('GToc', 'Contents line', 'Standard', 'fo:margin-bottom="0.05cm"', '')}
${para('List_20_Paragraph', 'List Paragraph', 'Standard', 'fo:margin-bottom="0.08cm" fo:text-align="start"', '', ' style:class="list"')}
${para('GTask', 'Task', 'List_20_Paragraph', '', '')}
${para('GTerm', 'Term', 'Standard', 'fo:keep-with-next="always" fo:margin-top="0.1cm"', 'fo:font-weight="bold"')}
${para('Preformatted_20_Text', 'Preformatted Text', 'Standard', 'fo:margin-top="0.15cm" fo:margin-bottom="0.15cm" fo:margin-left="0.4cm" fo:text-align="start" fo:line-height="115%"', `style:font-name="Courier New" fo:font-size="${(pt * 0.82).toFixed(1)}pt" fo:hyphenate="false"`, ' style:class="html"')}
${para('Horizontal_20_Line', 'Horizontal Line', 'Standard', 'fo:margin-top="0.3cm" fo:margin-bottom="0.3cm" fo:margin-left="5cm" fo:margin-right="5cm" fo:border-bottom="0.6pt solid #000000" fo:padding="0cm"', 'fo:font-size="4pt"', ' style:class="html"')}
${para('GEquation', 'Equation', 'Standard', 'fo:margin-top="0.2cm" fo:margin-bottom="0.2cm" fo:text-align="start"', '')}
${para('GFigure', 'Figure', 'Standard', 'fo:text-align="center" fo:margin-top="0.3cm" fo:keep-with-next="always"', '')}
${para('Caption', 'Caption', 'Standard', 'fo:text-align="center" fo:margin-top="0.15cm" fo:margin-bottom="0.3cm"', `fo:font-size="${(pt * 0.92).toFixed(1)}pt"`, ' style:class="extra"')}
${para('GTableCaption', 'Table caption', 'Caption', 'fo:keep-with-next="always" fo:margin-top="0.3cm" fo:margin-bottom="0.1cm"', '')}
${para('Table_20_Contents', 'Table Contents', 'Standard', 'fo:text-align="start"', '', ' style:class="extra"')}
${para('GCellL', 'Table cell left', 'Table_20_Contents', 'fo:text-align="start"', '')}
${para('GCellC', 'Table cell centred', 'Table_20_Contents', 'fo:text-align="center"', '')}
${para('GCellR', 'Table cell right', 'Table_20_Contents', 'fo:text-align="end"', '')}
${para('Footnote', 'Footnote', 'Standard', 'fo:margin-left="0.4cm" fo:text-indent="-0.4cm" fo:text-align="start"', `fo:font-size="${(pt * 0.82).toFixed(1)}pt"`, ' style:class="extra"')}
${para('Footer', 'Footer', 'Standard', 'fo:text-align="center"', `fo:font-size="${(pt * 0.9).toFixed(1)}pt"`, ' style:class="extra"')}
<style:style style:name="Graphics" style:family="graphic"><style:graphic-properties text:anchor-type="as-char" svg:y="0cm" style:wrap="none" style:vertical-pos="top" style:vertical-rel="baseline"/></style:style>
${span('Emphasis', 'Emphasis', 'fo:font-style="italic"')}
${span('Strong_20_Emphasis', 'Strong Emphasis', 'fo:font-weight="bold"')}
${span('Source_20_Text', 'Source Text', `style:font-name="Courier New" fo:font-size="${(pt * 0.9).toFixed(1)}pt"`)}
${span('GUnderline', 'Underline', 'style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"')}
${span('GStrike', 'Strikethrough', 'style:text-line-through-style="solid"')}
${span('GSup', 'Superscript', 'style:text-position="super 58%"')}
${span('GSub', 'Subscript', 'style:text-position="sub 58%"')}
${span('GSmallCaps', 'Small capitals', 'fo:font-variant="small-caps"')}
${span('GMark', 'Highlight', 'fo:background-color="#fff3a3"')}
${span('Internet_20_link', 'Internet link', 'fo:color="#14518a" style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"')}
${span('Visited_20_Internet_20_Link', 'Visited Internet Link', 'fo:color="#14518a" style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"')}
<text:list-style style:name="GBullet" style:display-name="Bullets">${listLevels('bullet')}</text:list-style>
<text:list-style style:name="GNumber" style:display-name="Numbering">${listLevels('number')}</text:list-style>
<text:list-style style:name="GRefs" style:display-name="References">${listLevels('refs')}</text:list-style>
<text:notes-configuration text:note-class="footnote" style:num-format="1" text:start-value="0" text:footnotes-position="page" text:start-numbering-at="document"/>
</office:styles>
<office:automatic-styles>
<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="${cm(P.w)}" fo:page-height="${cm(P.h)}" style:print-orientation="portrait" fo:margin-top="${cm(P.mt)}" fo:margin-bottom="${cm(S.pagenumbers === 'none' ? P.mb : Math.max(0.3, P.mb - 0.5))}" fo:margin-left="${cm(P.mx)}" fo:margin-right="${cm(P.mx)}" style:writing-mode="${rtl ? 'rl-tb' : 'lr-tb'}">${cols}<style:footnote-sep style:width="0.018cm" style:distance-before-sep="0.1cm" style:distance-after-sep="0.1cm" style:line-style="solid" style:adjustment="left" style:rel-width="25%" style:color="#000000"/></style:page-layout-properties><style:footer-style><style:header-footer-properties fo:min-height="0cm" fo:margin-top="0.3cm"/></style:footer-style></style:page-layout>
</office:automatic-styles>
<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1">${S.pagenumbers === 'none' ? '' : '<style:footer><text:p text:style-name="Footer"><text:page-number text:select-page="current">1</text:page-number></text:p></style:footer>'}</style:master-page></office:master-styles>
</office:document-styles>
`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, '');
  const meta = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta ${ODF_NS} office:version="1.2"><office:meta><meta:generator>Galley</meta:generator><dc:title>${xesc(I.title)}</dc:title>${I.authors.length ? `<meta:initial-creator>${xesc(I.authors.join(', '))}</meta:initial-creator><dc:creator>${xesc(I.authors.join(', '))}</dc:creator>` : ''}<dc:language>${xesc(I.lang)}</dc:language><meta:creation-date>${now}</meta:creation-date><dc:date>${now}</dc:date></office:meta></office:document-meta>
`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.text"/>
<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
${pics.map(p => `<manifest:file-entry manifest:full-path="${p.name}" manifest:media-type="${p.type}"/>`).join('\n')}
</manifest:manifest>
`;
  const z = new JSZip();
  z.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  const zf = (name, data) => z.file(name, data, { createFolders: false });
  zf('META-INF/manifest.xml', manifest);
  zf('content.xml', content);
  zf('styles.xml', styles);
  zf('meta.xml', meta);
  pics.forEach(p => zf(p.name, p.blob));
  return z.generateAsync({ type: 'blob', mimeType: 'application/vnd.oasis.opendocument.text', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

/* ───────────── page images ───────────── */
/** Each page as a PNG at 2x: {name: 'png'|'zip', data}. */
async function toPageImages(pagesEl, opts = {}) {
  const pages = pagesEl ? [...pagesEl.querySelectorAll('.page')] : [];
  if (!pages.length) throw new Error('There are no pages to export yet. Write something first.');
  let h2c;
  try { h2c = await X.need('html2canvas', 'html2canvas', 'page drawer'); }
  catch (e) { throw new Error("Couldn't load the page drawer. Check your connection and try again."); }
  const host = X.offscreenHost(pagesEl);
  const out = [];
  try {
    for (let i = 0; i < pages.length; i++) {
      if (opts.say) opts.say(`Drawing page ${i + 1} of ${pages.length}…`);
      const c = X.cleanClone(pages[i]);
      c.style.margin = '0'; c.style.boxShadow = 'none';
      c.querySelectorAll('.katex-mathml').forEach(e => e.remove());
      host.replaceChildren(c);
      void c.offsetHeight;
      await X.fontsReady(); await X.imagesReady(c);
      try { X.bakeHyphens(c); } catch (e) {}
      try { if (X.bakeMarkers) X.bakeMarkers(c); } catch (e) {}
      X.plainColors(c);
      let canvas;
      try { canvas = await h2c(c, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false }); }
      catch (e) { throw new Error(`Couldn't draw page ${i + 1}. Try again.`); }
      const blob = await new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error("Couldn't save page " + (i + 1) + '. Try again.')), 'image/png'));
      canvas.width = canvas.height = 0;
      out.push(blob);
      await sleep(0);
    }
  } finally { host.remove(); }
  if (out.length === 1) return { name: 'png', data: out[0] };
  const w = String(out.length).length;
  return { name: 'zip', data: await X.zip(out.map((b, k) => ({ name: `page-${String(k + 1).padStart(Math.max(2, w), '0')}.png`, data: b }))) };
}

/* ───────────── formatted text for the clipboard ───────────── */
/** {html, text}: HTML with inline styles (other apps ignore classes) and the plain text of the pages. */
async function toClipboardHTML(R, pagesEl) {
  const { doc, root, notes } = cleanDoc(R);
  const imgs = await collectImages([root, ...notes.map(n => n.el)], R, {});
  for (const img of [...root.querySelectorAll('img'), ...notes.flatMap(n => [...n.el.querySelectorAll('img')])]) {
    const d = imgs.get(img);
    if (!d || d.blob.size > 4e6) { img.replaceWith(doc.createTextNode(`[${img.getAttribute('alt') || 'Image'}]`)); continue; }
    let blob = d.blob; if (d.type === 'svg' || d.type === 'webp') blob = await X.toPNGBlob(blob);
    img.setAttribute('src', await blobURL(blob));
    const max = img.dataset.plot ? 480 : 640; const w = Math.min(d.w, max);
    img.setAttribute('width', String(Math.round(w))); img.setAttribute('height', String(Math.round(d.h * w / d.w)));
    img.removeAttribute('data-plot'); img.removeAttribute('class');
  }
  const mathHTML = x => {
    const m = x.querySelector('math'); const rs = m ? mathRuns(m) : null;
    const s = doc.createElement('span');
    if (!rs) { s.textContent = x.dataset.d ? x.dataset.tex : '$' + x.dataset.tex + '$'; s.setAttribute('style', 'font-family:Menlo,Consolas,monospace;font-size:90%'); return s; }
    const go = (list, into) => list.forEach(t => {
      if (t.s !== undefined) { const e = doc.createElement(t.i ? 'i' : t.b ? 'b' : 'span'); e.textContent = t.s; if (e.localName === 'span') into.append(t.s); else into.append(e); return; }
      const e = doc.createElement(t.sup ? 'sup' : 'sub'); go(t.sup || t.sub, e); into.append(e);
    });
    go(rs, s); return s;
  };
  [root, ...notes.map(n => n.el)].forEach(r => {
    r.querySelectorAll('div.eq').forEach(eq => {
      const p = doc.createElement('p'); p.setAttribute('style', 'text-align:center');
      const x = eq.querySelector('.xm'), n = eq.querySelector('.eqn');
      if (x) p.append(mathHTML(x)); if (n) p.append('\u2003' + n.textContent);
      eq.replaceWith(p);
    });
    r.querySelectorAll('.xm').forEach(x => x.replaceWith(mathHTML(x)));
    r.querySelectorAll('sup.fnref').forEach(s => { const e = doc.createElement('sup'); e.textContent = s.dataset.fn; s.replaceWith(e); });
    r.querySelectorAll('a[href^="#"]').forEach(a => a.replaceWith(...a.childNodes));
    r.querySelectorAll('table').forEach(t => { t.setAttribute('style', 'border-collapse:collapse;margin:8px 0'); t.querySelectorAll('th,td').forEach(c => c.setAttribute('style', (c.getAttribute('style') || '') + ';border:1px solid #999;padding:4px 8px;vertical-align:top')); t.querySelectorAll('th').forEach(c => { c.style.fontWeight = 'bold'; }); });
    r.querySelectorAll('pre').forEach(p => p.setAttribute('style', 'font-family:Menlo,Consolas,monospace;font-size:90%;background:#f4f5f6;padding:8px 10px;white-space:pre-wrap'));
    r.querySelectorAll('blockquote').forEach(b => b.setAttribute('style', 'margin:8px 0 8px 12px;padding-left:12px;border-left:3px solid #bbb'));
    r.querySelectorAll('.titleblock h1, .titleblock p, figure, figcaption, .abs-h').forEach(e => e.setAttribute('style', 'text-align:center'));
    r.querySelectorAll('.sc').forEach(e => e.setAttribute('style', 'font-variant:small-caps'));
    r.querySelectorAll('[data-tex],[data-d],[data-fn],[data-first],[data-to],[data-epub]').forEach(e => [...e.attributes].forEach(a => { if (a.name.startsWith('data-')) e.removeAttribute(a.name); }));
    r.querySelectorAll('[class]').forEach(e => e.removeAttribute('class'));
  });
  let html = root.innerHTML;
  if (notes.length) html += '<hr><h3>Notes</h3><ol>' + notes.map(n => `<li value="${n.n}">${n.el.innerHTML}</li>`).join('') + '</ol>';
  const text = X.toText ? X.toText(R, pagesEl) : root.textContent;
  // the language and direction come along, so Arabic or Hebrew pastes right to left
  const L = X.langOf((R.doc && R.doc.meta) || {}, '');
  const la = (L.lang ? ` lang="${xesc(L.lang)}"` : '') + (L.dir === 'rtl' ? ' dir="rtl"' : '');
  return { html: `<meta charset="utf-8"><div${la}>${html}</div>`, text };
}

/** Put HTML and plain text on the clipboard. Resolves true when copied; the work promise may still be running. */
async function writeClipboard(work) {
  if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
    try {
      // ClipboardItem takes promises, so the copy keeps the click's permission while the HTML is built
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': work.then(w => new Blob([w.html], { type: 'text/html' })),
        'text/plain': work.then(w => new Blob([w.text], { type: 'text/plain' }))
      })]);
      return true;
    } catch (e) { /* fall through */ }
  }
  const w = await work;
  let ok = false;
  const h = e => { try { e.clipboardData.setData('text/html', w.html); e.clipboardData.setData('text/plain', w.text); e.preventDefault(); ok = true; } catch (err) {} };
  document.addEventListener('copy', h, true);
  try { document.execCommand('copy'); } catch (e) {}
  document.removeEventListener('copy', h, true);
  if (ok) return true;
  // last resort: select the formatted text so Cmd+C copies it
  const box = document.createElement('div');
  box.contentEditable = 'true'; box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;left:-10000px;top:0;width:600px;opacity:0;';
  box.innerHTML = w.html; document.body.appendChild(box);
  const r = document.createRange(); r.selectNodeContents(box); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  if (ok) { sel.removeAllRanges(); box.remove(); return true; }
  setTimeout(() => box.remove(), 30000);
  return false;
}
async function copyFormatted(say) {
  const R = A.R;
  if (!R || A.mode !== 'ed') { say('Open a document to copy it.', true); return; }
  say('Copying…');
  const work = toClipboardHTML(R, document.getElementById('pages'));
  try {
    const ok = await writeClipboard(work);
    say(ok ? 'Copied. Paste it into Google Docs, Word, Gmail or Notion.' : `Copying was blocked here. Press ${A.MOD}C now to copy, or use Copy as text instead.`, !ok);
  } catch (e) { say('Couldn’t copy the formatted text. Try again, or use Copy as text instead.', true); }
}

/* ───────────── every document as Markdown ───────────── */
async function exportAll() {
  const Lib = A.Lib, g = G();
  const list = Lib.list({});
  if (!list.length) { A.toast('There are no documents to export yet.'); return; }
  A.toast(`Preparing ${list.length === 1 ? '1 document' : list.length.toLocaleString() + ' documents'}…`, 8000);
  if (A.state.id) { try { A.flushSave(); } catch (e) {} }
  const files = [], taken = new Set(), index = [];
  // images resolve against the document being exported only while it renders (synchronously), then against
  // whichever document is open, as the app sets it, so an edit made while this runs still finds its images
  const resolveFor = idOf => {
    g.setImageResolver(name => Lib.imageURL(idOf(), name));
    g.setLooseImageResolver && g.setLooseImageResolver(stem => { const d = Lib.get(idOf()); const k = d && Object.keys(d.images || {}).find(n => n.replace(/\.[^.]+$/, '') === stem); return k ? Lib.imageURL(idOf(), k) : null; });
  };
  const restore = () => resolveFor(() => A.state.id);
  try {
    for (const e of list) {
      const d = Lib.get(e.id); if (!d) continue;
      let base = X.slug(e.title || 'document'), k = 2; while (taken.has(base.toLowerCase())) base = `${X.slug(e.title || 'document')}-${k++}`;
      taken.add(base.toLowerCase());
      let md = '';
      try {
        let R;
        resolveFor(() => e.id);
        try { R = g.render(d.src || ''); md = X.toMarkdown(d.src || '', R); } finally { restore(); }
        const seen = new Set();
        for (const m of X.mediaOf(R.doc)) {
          if (seen.has(m.path)) continue; seen.add(m.path);
          let blob = null;
          if (m.kind === 'img') blob = await Lib.imageBlob(e.id, m.name).catch(() => null);
          else if (m.kind === 'data') blob = await X.dataURLBlob(m.b.src).catch(() => null);
          else blob = new Blob([X.plotFile(m.b, R.doc.meta)], { type: 'image/svg+xml' });
          if (blob) files.push({ name: `${base}/${m.path}`, data: blob });
        }
      } catch (err) { md = d.src || ''; }
      files.push({ name: `${base}/${base}.md`, data: md });
      files.push({ name: `${base}/${base}.galley.md`, data: d.src || '' });
      index.push(`- ${e.title || 'Untitled'}: ${base}/${base}.md`);
      await sleep(0);
    }
  } finally { restore(); }
  const day = today();
  files.push({ name: 'README.txt', data: `Galley documents, exported ${day}.\n\nEach document has its own folder:\n  <name>.md         Markdown, for Obsidian, GitHub or any editor (images and plots sit next to it)\n  <name>.galley.md  what you typed, to open in Galley again with Import\n\n${index.join('\n')}\n` });
  let data;
  try { data = await X.zip(files); } catch (err) { A.toast(err.message, 6000); return; }
  try { await A.saveFile(`galley-documents-${day}.zip`, data); A.toast(`Exported ${list.length === 1 ? '1 document' : list.length.toLocaleString() + ' documents'} as Markdown.`, 3500); }
  catch (err) { A.toast(err.code === 'unavailable' ? 'Downloads aren’t available in this view, so the documents can’t be exported. Open Galley on claude.ai in a browser to export.' : err.message, 6000); }
}

/* ───────────── registration ───────────── */
const idOf = () => A.state.id || '';
/** A slip in the code (not a message written for people) becomes a plain sentence about the format. */
const plainly = (what, f) => async (...a) => {
  try { return await f(...a); }
  catch (e) { if (e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError || !e || !e.message) { console.error(e); throw new Error(`Couldn’t make the ${what}. Try again, or export to PDF or Word instead.`); } throw e; }
};
A.addFormat({ key: 'epub', name: 'EPUB', ext: '.epub', desc: 'An e-book for Apple Books, Kobo or Calibre. Text reflows to fit the screen.',
  run: plainly('e-book', async ({ name, R, say, title }) => ({ file: name + '.epub', data: await toEPUB(R, { title, id: idOf(), say }) })) });
A.addFormat({ key: 'rtf', name: 'Rich Text', ext: '.rtf', desc: 'Opens in Word, Pages, TextEdit or LibreOffice. Math stays as text.',
  run: plainly('Rich Text file', async ({ name, R, say, title }) => ({ file: name + '.rtf', data: await toRTF(R, { title, say }) })) });
A.addFormat({ key: 'odt', name: 'OpenDocument', ext: '.odt', desc: 'Editable in LibreOffice, OpenOffice or Google Docs. Math becomes pictures.',
  run: plainly('OpenDocument file', async ({ name, R, say, title }) => ({ file: name + '.odt', data: await toODT(R, { title, say }) })) });
A.addFormat({ key: 'png', name: 'Page images', ext: '.png', desc: 'Each page as a sharp picture for slides or posts. Several pages come zipped.',
  run: async ({ name, pages, say }) => { const r = await toPageImages(pages, { say }); return { file: name + (r.name === 'zip' ? '-pages.zip' : '.png'), data: r.data }; } });

// Copy formatted text: a button in the Export sheet's copy area
const css = document.createElement('style'); css.id = 'x-exporters-css';
css.textContent = `#xCopyRow{margin-top:10px}#xCopyMsg.bad{color:var(--err)}`;
document.head.appendChild(css);
const copyBox = document.getElementById('copyBox');
if (copyBox) {
  const row = document.createElement('div'); row.className = 'row'; row.id = 'xCopyRow';
  row.innerHTML = '<button class="tb" type="button" id="xCopyRich" aria-describedby="xCopyMsg">Copy formatted text</button><span id="xCopyMsg" class="mutetext" role="status">Keeps headings, lists, tables and links when you paste into Google Docs, Word or Notion.</span>';
  copyBox.parentNode.insertBefore(row, copyBox);
  const msg = row.querySelector('#xCopyMsg'), btn = row.querySelector('#xCopyRich');
  const hint = msg.textContent;
  btn.addEventListener('click', async () => {
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    try { await copyFormatted((m, bad) => { msg.textContent = m; msg.classList.toggle('bad', !!bad); }); }
    finally { btn.removeAttribute('aria-busy'); }
  });
  // forms have no text to copy: follow the copy box, which the Export sheet hides for them
  const sync = () => { row.hidden = copyBox.hidden; if (!row.hidden) { msg.textContent = hint; msg.classList.remove('bad'); } };
  new MutationObserver(sync).observe(copyBox, { attributes: true, attributeFilter: ['hidden'] });
  // a fresh hint each time the sheet opens, however it was opened
  const sheet = document.getElementById('expS');
  if (sheet) { let was = false; new MutationObserver(() => { const on = sheet.classList.contains('show'); if (on && !was) sync(); was = on; }).observe(sheet, { attributes: true, attributeFilter: ['class'] }); }
  sync();
}
// Export all documents: next to Back up everything in the library
const backup = document.getElementById('backupBtn');
if (backup) {
  const b = document.createElement('button'); b.className = 'tb wide'; b.id = 'xExportAll'; b.type = 'button'; b.textContent = 'Export all as Markdown';
  b.title = 'A zip with every document as Markdown, its images and its Galley source';
  b.addEventListener('click', async () => { if (b.disabled) return; b.disabled = true; try { await exportAll(); } finally { b.disabled = false; } });
  backup.insertAdjacentElement('afterend', b);
}
A.commands(({ inDoc }) => [
  ...(inDoc ? [
    ['Copy formatted text', 'Export', () => copyFormatted((m, bad) => A.toast(m, bad ? 6000 : 3000)), undefined, 'clipboard rich html paste google docs word gmail notion'],
    ['Export as EPUB', 'Export', () => runFormat('epub'), undefined, 'ebook e-book kindle apple books kobo calibre'],
    ['Export as Rich Text', 'Export', () => runFormat('rtf'), undefined, 'rtf word pages textedit'],
    ['Export as OpenDocument', 'Export', () => runFormat('odt'), undefined, 'odt libreoffice openoffice'],
    ['Export pages as images', 'Export', () => runFormat('png'), undefined, 'png picture screenshot'],
  ] : []),
  ['Export all documents as Markdown', 'File', exportAll, undefined, 'zip obsidian archive backup every library'],
]);
/** Open the Export sheet and start a format, so its progress and errors show where they always do. */
function runFormat(key) {
  A.openExport();
  setTimeout(() => { const b = document.querySelector(`#fmtGrid [data-ex="${key}"]`); if (b) b.click(); }, 0);
}

window.GalleyExportX = { cleanDoc, irOf, mathRuns, mathPlain, toEPUB, toRTF, toODT, toPageImages, toClipboardHTML, copyFormatted, exportAll };
})();
