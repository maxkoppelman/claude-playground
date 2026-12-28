/* Galley pagination: lays the rendered flow (R.html) out on fixed-size pages the
   way LaTeX's article class would.

   - Page geometry: the margins come from core's pageMargins(S), the same numbers
     toLatex hands to the geometry package (without core: article's own layout from
     size10/11/12.clo, or 1in / 2in margins); leading follows size1x.clo and setspace.
   - Measuring happens in an off-screen stage attached to document.body, so it
     works while the proof pane is hidden (Write view).
   - Paragraphs split between lines with widow/orphan control (2 lines each
     side); the continuation gets class "cont" and the first part class "spl"
     (its last line is justified). Lists, theorem-like blocks, quotes, code,
     description lists, tables, references and the contents split too.
   - Headings stay with what follows. Figures and tables that don't fit float
     to the top of the next page (LaTeX's [tp]) while text carries on.
   - Nothing is clipped: a block that can't be split and is taller than a page
     is scaled down to fit; display maths wider than the measure is scaled.
   - Footnote n is placed on the page where its <sup data-fn="n"> lands; a note too long
     for the room left is cut between lines and continues in the next page's notes.
   - Display maths, tables and inline maths wider than the measure are scaled to fit.
   - A document with lang: or dir: gives every .page lang and dir attributes (core's R.cx.lang).
   - Every .page gets class st-<style> (article, report, resume, letter), plus f-sans in a styled
     document set in Source Sans, and the CSS vars
     --accent and --head; a report's folio is a running footer:
     <div class="pfoot"><span class="pf-title">Title</span><span class="pf-num">3</span></div>
     (the title is left out on page 1, which opens with it).

   Exposes Galley.paginate(R, host) -> page count (synchronous),
           Galley.pageGeometry(S)   -> page metrics in CSS px,
           Galley.pageLatex(S)      -> preamble lines that reproduce the geometry.
   When an image without a known size finishes loading after layout, a
   'galley:relayout' CustomEvent is dispatched on host (bubbles); the app should
   re-run render + paginate when it hears it. Loaded after core.js. */
(() => {
'use strict';
const { FONTS, PAPER, SIZES, settings } = window.Galley;

/* ───────────── geometry ───────────── */
const PX = 96 / 72;   // CSS px per TeX point (the 0.4% pt/bp difference is ignored)
/* Per class option, from size1x.clo / setspace.sty (all in pt):
   pt = \normalsize, bs = \baselineskip, tw = one-column \textwidth cap,
   fn = \footnotesize [size, baselineskip], small/large/Large/LARGE = font sizes,
   sp15/sp2 = \onehalfspacing / \doublespacing stretch, footins = \skip\footins */
const SIZE = {
  '10pt': { pt:10,    bs:12,   tw:345, fn:[8, 9.5], small:9,     large:12,   Large:14.4,  LARGE:17.28, sp15:1.25,  sp2:1.667, footins:9 },
  '11pt': { pt:10.95, bs:13.6, tw:360, fn:[9, 11],  small:10,    large:12,   Large:14.4,  LARGE:17.28, sp15:1.213, sp2:1.618, footins:10 },
  '12pt': { pt:12,    bs:14.5, tw:390, fn:[10, 12], small:10.95, large:14.4, Large:17.28, LARGE:20.74, sp15:1.241, sp2:1.655, footins:10.8 }
};
// Text faces differ in x-height from Computer Modern, which KaTeX uses for maths;
// these factors make inline maths sit at the same visual size as the text.
const MATHSCALE = { classic:1, garamond:1.04, serif:1.1, sans:1.08 };
const CODESCALE = { classic:1, garamond:.86, serif:.86, sans:.86 };

/** Page metrics in CSS px for settings S (see core's settings()). */
function pageGeometry(S) {
  const z = SIZE[S.size] || SIZE['11pt'], P = PAPER[S.paper] || PAPER.letter;
  const fsv = SIZES[S.size]; const fs = typeof fsv === 'number' ? fsv : (fsv && fsv.fs) || z.pt * PX;
  const pwPt = P.w / PX, phPt = P.h / PX;
  let side, top, tw, th;
  const M = typeof window.Galley.pageMargins === 'function' ? window.Galley.pageMargins(S) : null;
  if (M && M.x >= 0 && M.top >= 0 && M.bottom >= 0) {
    // core's toLatex writes \usepackage[hmargin=x,top=t,bottom=b]{geometry} from these same numbers
    // (inches), so the proof uses them too and both break pages alike
    side = M.x * 72; top = M.top * 72; tw = pwPt - 2 * side; th = phPt - top - M.bottom * 72;
  } else if (S.margins === 'tight') {    // \usepackage[margin=0.75in]{geometry}
    side = 54; top = 54; tw = pwPt - 108; th = phPt - 108;
  } else if (S.margins === 'narrow') {   // \usepackage[margin=1in]{geometry}
    side = 72; top = 72; tw = pwPt - 144; th = phPt - 144;
  } else if (S.margins === 'wide') {     // \usepackage[hmargin=2in,vmargin=1.75in]{geometry}
    side = 144; top = 126; tw = pwPt - 288; th = phPt - 252;
  } else {                               // article's own layout
    tw = Math.min(pwPt - 144, S.cols === 2 ? 2 * z.tw : z.tw);
    side = (pwPt - tw) / 2;
    // \textheight: whole lines in \paperheight - 3.5in, plus \topskip
    th = Math.floor((phPt - 252) / z.bs) * z.bs + Math.round(z.pt);
    // \topmargin takes half of what headheight 12pt, headsep 25pt and footskip 30pt leave
    top = 72 + (phPt - 144 - 12 - 25 - th - 30) / 2 + 12 + 25;
  }
  const stretch = S.spacing === 'double' ? z.sp2 : S.spacing === '1.5' ? z.sp15 : 1;
  return {
    pw: P.w, ph: P.h, mx: side * PX, mt: top * PX, tw: tw * PX, th: th * PX,
    footskip: 30 * PX, colsep: 10 * PX, fs,
    lh: z.bs / z.pt * stretch,           // body leading as a ratio of the type size
    fnfs: z.fn[0] / z.pt, fnlh: z.fn[1] / z.fn[0], footins: z.footins * PX,
    small: z.small / z.pt, large: z.large / z.pt, Large: z.Large / z.pt, LARGE: z.LARGE / z.pt
  };
}

/** LaTeX preamble lines (and a line for after \maketitle) matching the proof's page setup.
 *  Safe to add to a preamble that already loads geometry/setspace: packages are loaded without
 *  options (no option clash) and the layout is set with \geometry{}. */
function pageLatex(S) {
  const pre = [];
  const M = typeof window.Galley.pageMargins === 'function' ? window.Galley.pageMargins(S) : null;
  const f = v => +(+v).toFixed(4);
  if (M) pre.push(`\\usepackage{geometry}\n\\geometry{hmargin=${f(M.x)}in,top=${f(M.top)}in,bottom=${f(M.bottom)}in}`);
  else if (S.margins === 'tight') pre.push('\\usepackage{geometry}\n\\geometry{margin=0.75in}');
  else if (S.margins === 'narrow') pre.push('\\usepackage{geometry}\n\\geometry{margin=1in}');
  else if (S.margins === 'wide') pre.push('\\usepackage{geometry}\n\\geometry{hmargin=2in,vmargin=1.75in}');
  if (S.spacing === '1.5') pre.push('\\usepackage{setspace}\n\\onehalfspacing');
  else if (S.spacing === 'double') pre.push('\\usepackage{setspace}\n\\doublespacing');
  if (S.pagenumbers === 'none') pre.push('\\pagestyle{empty}');
  return { preamble: pre.join('\n'), afterTitle: S.pagenumbers === 'none' ? '\\thispagestyle{empty}' : '' };
}

/* ───────────── helpers ───────────── */
const imgSize = new Map();   // image src -> {w, h} natural size (w = 0: failed), kept across layouts
const relayoutTimers = new WeakMap();
function requestRelayout(host) {
  clearTimeout(relayoutTimers.get(host));
  relayoutTimers.set(host, setTimeout(() => host.dispatchEvent(new CustomEvent('galley:relayout', { bubbles: true })), 40));
}

const rng = document.createRange();
const SLOP = 0.5;   // px of rounding tolerance in every fit test
/* Horizontal tests run in reading order: a right-to-left page's lines (and its second column) run leftwards, so
   there "past the end" is past the left edge. endX/startX give a rect's far and near edge as a number that grows
   along the line (mirrored when RTLX); every "too wide" and "next column" test below uses them. */
let RTLX = false;
const endX = r => RTLX ? -r.left : r.right, startX = r => RTLX ? -r.right : r.left;
// never cut inside these
const NOSPLIT = 'h1,h2,h3,h4,h5,h6,.eq,figure:not(.tbl),header,hr,tr,thead,img,svg,.katex-display,figcaption,[data-brk]';
// blocks of running text that may be cut between lines
const TEXTY = 'p,pre,li,dd,dt,blockquote,div';
// blocks that may be cut between their children
const BOXY = 'ul,ol,dl,li,dd,blockquote,div,section,nav,figure.tbl,table,tbody';
// inline things that are measured and moved whole
const ATOM = '.katex,img,svg,sup,sub,br,.qed,.bx,input';
// children that must not end a page
const KEEPNEXT = '.hd,h1,h2,h3,h4,h5,h6,thead,figcaption,dt,caption,.ct,.rl';

const isAtom = n => n.matches(ATOM) || getComputedStyle(n).display !== 'inline';
// block-level children (a floated QED box or similar inline atom still belongs to the text run)
const blockish = n => n.nodeType === 1 && !n.matches(ATOM) && !getComputedStyle(n).display.startsWith('inline');
const outerH = el => { const cs = getComputedStyle(el); return el.getBoundingClientRect().height + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0); };

/** The children of el as units: block children alone, runs of inline content grouped. */
function units(el) {
  const out = []; let run = null;
  for (const n of [...el.childNodes]) {
    if (n.nodeType === 8) continue;
    if (blockish(n)) { run = null; out.push({ el: n, nodes: [n] }); continue; }
    if (n.nodeType === 3 && !n.data.trim() && !run) continue;
    if (!run) { run = { el: null, nodes: [] }; out.push(run); }
    run.nodes.push(n);
  }
  return out;
}
function rectOf(u) {
  if (u.el) return u.el.getBoundingClientRect();
  rng.setStartBefore(u.nodes[0]); rng.setEndAfter(u.nodes[u.nodes.length - 1]);
  return rng.getBoundingClientRect();
}

/** Line boxes of a block of inline content, in order:
 *  [{cy, top, bottom, left, right, first:{node, idx}}] (left and right as startX and endX: in reading order);
 *  first is the piece that opens the line
 *  (a text node and the index of its client rect, or an atom with idx 0). */
function lineBoxes(el, lh, fs) {
  const lines = []; let cur = null;
  const r2 = document.createRange();
  const add = (r, node, idx) => {
    if (r.width < 0.5 || r.height < 0.5) return;          // collapsed spaces at line ends
    const cy = (r.top + r.bottom) / 2;
    // a new line starts when the piece sits a half line lower/higher, or jumps a long way
    // along the line (the next column in two-column mode)
    if (!cur || Math.abs(cy - cur.cy) > lh / 2 || startX(r) > cur.right + 3 * fs) {
      cur = { cy, top: r.top, bottom: r.bottom, left: startX(r), right: endX(r), first: { node, idx } };
      lines.push(cur);
    } else {
      cur.top = Math.min(cur.top, r.top); cur.bottom = Math.max(cur.bottom, r.bottom);
      cur.left = Math.min(cur.left, startX(r)); cur.right = Math.max(cur.right, endX(r));
    }
  };
  const walk = parent => {
    for (const n of parent.childNodes) {
      if (n.nodeType === 3) { if (!n.data.length) continue; r2.selectNodeContents(n); [...r2.getClientRects()].forEach((r, i) => add(r, n, i)); }
      else if (n.nodeType === 1) { if (isAtom(n)) [...n.getClientRects()].forEach(r => add(r, n, 0)); else walk(n); }
    }
  };
  walk(el);
  return lines;
}

/** First offset in text node `node` whose next visible character lies after line L. yOnly (code): below it
 *  only, since a code line can be shorter than the one before it, and "right of L" would then match there too. */
function firstAfter(node, L, lh, yOnly) {
  const t = node.data;
  const after = i => {
    let j = i; while (j < t.length && /\s/.test(t[j])) j++;
    if (j >= t.length) return true;
    const hi = t.charCodeAt(j); const len = hi >= 0xD800 && hi < 0xDC00 ? 2 : 1;
    rng.setStart(node, j); rng.setEnd(node, Math.min(t.length, j + len));
    const r = rng.getBoundingClientRect();
    return (r.top + r.bottom) / 2 > L.cy + lh / 2 || (!yOnly && startX(r) > L.right + 1);
  };
  let lo = 0, hi = t.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (after(mid)) hi = mid; else lo = mid + 1; }
  return lo;
}

// scripts whose lines break between letters with no hyphen
const NOHYPH = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{Script=Bopomofo}\p{Script=Yi}]/u;
function textNodes(el) { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); const a = []; while (w.nextNode()) a.push(w.currentNode); return a; }
function trimEdge(el, end, pre) {
  const ts = textNodes(el); if (end) ts.reverse();
  for (const t of ts) {
    const v = end ? t.data.replace(pre ? /\n+$/ : /\s+$/, '') : pre ? t.data : t.data.replace(/^\s+/, '');
    if (v === t.data) return;
    t.data = v; if (v) return;
  }
}
/** A continuation box for el: same tag, classes and data-line/data-end, no id. */
function shell(el) { const s = el.cloneNode(false); s.removeAttribute('id'); s.classList.remove('spl', 'jl'); return s; }
/** Range.extractContents copies the partly cut ancestors, ids included: keep each id once. */
function dedupeIds(first, rest) {
  rest.querySelectorAll('[id]').forEach(e => { if (first.querySelector(`[id="${CSS.escape(e.id)}"]`)) e.removeAttribute('id'); });
}

/** Code is cut between source lines only, so the widow and orphan rules count source lines: a source line
 *  that wraps is merged into one line box (else a cut inside it, moved back to its start, could leave
 *  a single line behind). */
function srcLines(el, lines, lh) {
  const out = [];
  lines.forEach((l, i) => {
    let src = !i;
    if (i) {
      const { node, idx } = l.first;
      const off = node.nodeType === 3 && idx > 0 ? firstAfter(node, lines[i - 1], lh, true) : -1;   // (it uses rng too)
      rng.setStart(el, 0);
      if (off >= 0) rng.setEnd(node, off); else rng.setEndBefore(node);
      const before = rng.toString();
      rng.setStart(rng.endContainer, rng.endOffset); rng.setEnd(el, el.childNodes.length);
      src = /\n[ \t]*$/.test(before) || /^[ \t]*\n/.test(rng.toString().slice(0, 200));
    }
    if (src) out.push({ ...l });
    else { const m = out[out.length - 1]; m.bottom = Math.max(m.bottom, l.bottom); m.right = Math.max(m.right, l.right); m.cy = l.cy; }
  });
  return out;
}

/** Cut a block of running text at the start of its first line that ends below B (or right of R).
 *  Leaves the first part in place and returns the continuation, or null if it can't be cut
 *  with at least two lines on each side. */
function splitText(el, B, R) {
  const cs = getComputedStyle(el), fs = parseFloat(cs.fontSize) || 16;
  const lh = parseFloat(cs.lineHeight) || fs * 1.25;
  const pre = /^pre/.test(cs.whiteSpace) || cs.whiteSpace === 'break-spaces';
  const lines = pre ? srcLines(el, lineBoxes(el, lh, fs), lh) : lineBoxes(el, lh, fs), n = lines.length;
  // glyph rects can be shorter than the line box (half-leading), so test the line box's foot
  let k = lines.findIndex(l => Math.max(l.bottom, l.cy + lh / 2) > B + SLOP || l.right > R + SLOP);
  if (k < 0) return null;
  if (n - k < 2) k = n - 2;      // no widow: carry at least two lines over
  if (k < 2) return null;        // no orphan: leave at least two lines here
  const L = lines[k - 1], start = lines[k].first;
  let node = start.node, off = 0;
  if (node.nodeType === 3 && start.idx > 0) off = firstAfter(node, L, lh, pre);
  if (pre && node.nodeType === 3 && off > 0) off = node.data.lastIndexOf('\n', off - 1) + 1;   // code: cut whole source lines
  if (node.nodeType === 3) rng.setStart(node, off); else rng.setStartBefore(node);
  // something visible must stay behind
  const startC = rng.startContainer, startO = rng.startOffset;
  rng.setStart(el, 0); rng.setEnd(startC, startO);
  if (!rng.toString().trim() && !rng.cloneContents().querySelector('.katex,img,svg')) return null;
  // break inside a word (the browser hyphenated it): the first part keeps a hyphen
  let hyph = false;
  if (!pre && node.nodeType === 3 && off > 0 && off < node.data.length) {
    const a = node.data[off - 1], b = node.data[off];
    // CJK, Thai and similar scripts break between letters without a hyphen, and so do
    // code/URLs and text set with hyphens:none|manual (there only a soft hyphen shows one)
    const auto = node.parentElement && getComputedStyle(node.parentElement).hyphens === 'auto' && !node.parentElement.closest('code,kbd,.url');
    hyph = a === '\u00AD' ? 'soft' : auto && /\p{L}/u.test(a) && /\p{L}/u.test(b) && !NOHYPH.test(a) && !NOHYPH.test(b);
  }
  rng.setStart(startC, startO); rng.setEnd(el, el.childNodes.length);
  const rest = shell(el);
  rest.appendChild(rng.extractContents());
  if (hyph === 'soft') node.data = node.data.slice(0, -1) + '-'; else if (hyph) node.data += '-';
  trimEdge(el, true, pre); trimEdge(rest, false, pre);
  dedupeIds(el, rest);
  el.classList.add('spl'); rest.classList.add('cont');
  if (!pre) el.classList.add('jl');   // its last line was a full line: keep it justified
  return rest;
}

/** Cut a container between (or inside) its children so that everything left ends above B. */
function splitBox(el, B, R, us) {
  if (!us.length) return null;
  const cs = getComputedStyle(el);
  const pad = (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
  const B2 = B - pad;
  const over = u => {
    const r = rectOf(u);
    const mb = pad > 0 && u.el ? parseFloat(getComputedStyle(u.el).marginBottom) || 0 : 0;
    return r.bottom + mb > B2 + SLOP || endX(r) > R + SLOP;
  };
  let i = us.findIndex(over);
  if (i < 0) i = us.length - 1;   // only the box's own padding/border overflows: carry its last child
  const restChild = us[i].el ? splitEl(us[i].el, B2, R) : null;
  let j = i;
  if (!restChild) { while (j > 0 && us[j - 1].el && us[j - 1].el.matches(KEEPNEXT)) j--; if (j === 0) return null; }
  const rest = shell(el);
  if (restChild) rest.appendChild(restChild);
  for (let q = restChild ? i + 1 : j; q < us.length; q++) us[q].nodes.forEach(nd => rest.appendChild(nd));
  if (el.tagName === 'OL') {
    // numbering carries on; the continued half of a cut item (li.cont) has no number
    const used = el.querySelectorAll(':scope > li:not(.cont)').length;
    rest.setAttribute('start', (el.hasAttribute('start') ? +el.getAttribute('start') : 1) + used);
    if (el.closest('.refs')) rest.style.counterReset = 'r ' + ((parseInt((el.style.counterReset || '').split(/\s+/)[1]) || 0) + used);
  }
  if (el.tagName === 'TABLE' && el.tHead && !rest.tHead) rest.insertBefore(el.tHead.cloneNode(true), rest.firstChild);   // repeat the header row
  dedupeIds(el, rest);
  el.classList.add('spl'); rest.classList.add('cont');
  return rest;
}

function splitEl(el, B, R) {
  if (el.matches(NOSPLIT)) return null;
  const us = units(el);
  if (us.length === 1 && !us[0].el) return el.matches(TEXTY) ? splitText(el, B, R) : null;
  return el.matches(BOXY) ? splitBox(el, B, R, us) : null;
}

/** Scale display maths and tables that are wider than the measure (LaTeX would report an
 *  overfull box; on paper, shrinking reads better than spilling into the margin). */
function fitWide(u) {
  // shrink el's font-size until `over()` (px it sticks out) is gone; a scaled box can still be a
  // pixel too wide from rounding, so measure again (at most three times)
  const shrink = (el, over, width) => {
    for (let k = 0; k < 3; k++) {
      const o = over(), w = width();
      if (!(o > 1) || !(w > 0)) return;
      // current size relative to the parent's (keeps any scale the stylesheet gave it)
      const fs = e => parseFloat(getComputedStyle(e).fontSize) || 16;
      const cur = el.parentElement ? fs(el) / fs(el.parentElement) : 1;
      const s = Math.max(0.3, Math.floor(cur * (w - o) / w * 1000) / 1000);
      if (s >= cur) return;
      el.style.fontSize = s + 'em';
      if (s === 0.3) return;
    }
  };
  u.querySelectorAll('.katex-display').forEach(d => {
    const k = d.querySelector('.katex-html') || d.firstElementChild; if (!k) return;
    // the display is centred between two equal side columns, one of which holds the number
    const box = d.closest('.eq') || d.parentElement, num = box.querySelector(':scope > .eqn');
    const gap = num ? parseFloat(getComputedStyle(box).columnGap) || 0 : 0;
    const width = () => { rng.selectNodeContents(k); return rng.getBoundingClientRect().width; };
    const avail = () => (box.clientWidth || d.clientWidth) - (num ? 2 * (num.getBoundingClientRect().width + gap) : 0);
    shrink(d, () => width() - avail(), width);
  });
  (u.matches('table') ? [u] : [...u.querySelectorAll('table')]).forEach(t => {
    const width = () => t.getBoundingClientRect().width;
    shrink(t, () => width() - (t.parentElement ? t.parentElement.clientWidth : Infinity), width);
  });
  // inline maths that can't break (a matrix, a long \text{}) and is wider than the line
  u.querySelectorAll('.katex').forEach(m => {
    if (m.closest('.katex-display')) return;
    const p = m.parentElement.closest('p,li,dd,dt,td,th,figcaption,div,blockquote') || u;
    const width = () => m.getBoundingClientRect().width;
    shrink(m, () => width() - p.clientWidth, width);
  });
}
/* ───────────── paginate ───────────── */
function paginate(R, host) {
  const S = settings(R.doc.meta), F = FONTS[S.font] || FONTS.classic, g = pageGeometry(S);
  const vars = {
    '--pw': g.pw + 'px', '--ph': g.ph + 'px', '--mx': g.mx.toFixed(2) + 'px', '--mt': g.mt.toFixed(2) + 'px',
    '--tw': g.tw.toFixed(2) + 'px', '--th': g.th.toFixed(2) + 'px', '--mb': (g.ph - g.mt - g.th).toFixed(2) + 'px',
    '--fsk': g.footskip.toFixed(2) + 'px', '--colsep': g.colsep.toFixed(2) + 'px', '--footins': g.footins.toFixed(2) + 'px',
    '--fs': g.fs + 'px', '--lh': g.lh.toFixed(4), '--fnfs': g.fnfs.toFixed(4), '--fnlh': g.fnlh.toFixed(4),
    '--small': g.small.toFixed(4), '--large': g.large.toFixed(4), '--Large': g.Large.toFixed(4), '--LARGE': g.LARGE.toFixed(4),
    '--mathscale': String(F.math || MATHSCALE[S.font] || 1), '--codescale': String(F.codescale || CODESCALE[S.font] || 1),
    '--doc': F.doc, '--code': F.code,
    // document style: accent colour, and the face of report headings (sans beside Source Serif)
    '--accent': S.accent || '#000000', '--head': S.style === 'report' && S.font === 'serif' ? (window.Galley.HEADSANS || F.doc) : F.doc
  };
  const style = S.style || 'article';
  const LG = (R.cx && R.cx.lang) || null;
  RTLX = !!(LG && LG.dir === 'rtl');
  // on #pages for anyone who reads them there, and on every page so a page is self-contained (export)
  const varCss = Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';');
  for (const k in vars) host.style.setProperty(k, vars[k]);

  // the measuring stage: always rendered, never seen, unzoomed
  const stage = document.createElement('div');
  stage.setAttribute('aria-hidden', 'true');
  stage.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;zoom:1;width:max-content;contain:layout style';
  document.body.appendChild(stage);
  try {
    const flow = document.createElement('div'); flow.innerHTML = R.html;
    const notes = {}; (R.cx.notes || []).forEach(o => { notes[o.n] = o.html; });

    // images: give each one an aspect box from its natural size when we know it
    flow.querySelectorAll('img').forEach(img => {
      const src = img.getAttribute('src') || '';
      let sz = imgSize.get(src);
      if (!sz && img.complete && img.naturalWidth) { sz = { w: img.naturalWidth, h: img.naturalHeight }; imgSize.set(src, sz); }
      if (sz && sz.w && !img.hasAttribute('width')) { img.setAttribute('width', sz.w); img.setAttribute('height', sz.h); }
    });
    // \paragraph is run in: the heading moves into the start of its paragraph, which then
    // spans both source ranges (so the caret on either line marks it)
    flow.querySelectorAll(':scope > h5.hd').forEach(h => {
      const p = h.nextElementSibling;
      if (!p || p.tagName !== 'P') return;
      p.prepend(h); p.classList.add('rh');
      if (h.dataset.line) p.dataset.line = h.dataset.line;
    });
    // reference labels are as wide as the widest one ([9] or [99])
    flow.querySelectorAll('section.refs').forEach(s => { const n = s.querySelectorAll('li').length; s.classList.toggle('wide', n > 9); s.classList.toggle('wider', n > 99); });

    // the folio; a report's running footer is the title on the left and the page number on the right
    const tEl = style === 'report' && flow.querySelector(':scope > .titleblock h1');
    let runTitle = '';
    if (tEl) { const c = tEl.cloneNode(true); c.querySelectorAll('.fnref,sup[data-fn]').forEach(x => x.remove()); runTitle = c.textContent.replace(/\s+/g, ' ').trim(); }
    const esc = t => t.replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
    // (not on page 1, which opens with the title itself: only the folio there, as LaTeX's \thispagestyle{plain})
    const foot = n => style === 'report' ? `<span class="pf-title">${n === 1 ? '' : esc(runTitle)}</span><span class="pf-num">${n}</span>` : String(n);

    const pages = [], floats = [];
    let pg = null;
    // Footnotes may fill the page except for a few lines of text (at least 40% of it stays for
    // text); a note that runs past that is cut between lines and goes on at the top of the next
    // page's notes, as LaTeX splits a long \footnote. noteCarry holds those pieces.
    const noteCap = Math.max(g.th * 0.4, g.th - 5 * g.lh * g.fs);
    let noteCarry = [];
    const finishNotes = p => {
      const nb = p.notes, kids = [...nb.children];
      if (kids.length) {
        const B = nb.getBoundingClientRect().top + nb.clientHeight;
        const i = kids.findIndex(d => d.getBoundingClientRect().bottom > B + SLOP);
        if (i >= 0) {
          const rest = splitText(kids[i], B, Infinity);
          const moved = rest ? [rest, ...kids.slice(i + 1)] : i > 0 ? kids.slice(i) : kids.slice(1);
          // carried pieces have no reference on the next page: keep syncNotes off them
          moved.forEach(d => { d.remove(); if (d.dataset.note) { d.dataset.carry = d.dataset.note; delete d.dataset.note; } });
          noteCarry = noteCarry.concat(moved);
        }
      }
      nb.style.maxHeight = '';
    };
    const newPage = () => {
      const el = document.createElement('div');
      // f-sans: a report set in Source Sans is ragged right (page.css)
      el.className = 'page st-' + style + (style !== 'article' && S.font === 'sans' ? ' f-sans' : '') + (S.cols === 2 ? ' twocol' : '');
      el.style.cssText = varCss;
      // lang: and dir: (core's langOf): hyphenation, quotes and screen readers follow the language; rtl mirrors the page
      if (LG) { if (LG.tag) el.lang = LG.tag; el.dir = LG.dir; }
      el.innerHTML = `<div class="pbody${S.cols === 2 ? ' two' : ''}"></div><div class="pnotes"></div><div class="pfoot">${S.pagenumbers === 'none' ? '' : foot(pages.length + 1)}</div>`;
      // finished pages leave the stage so each measurement only lays out the current page
      if (pg) { finishNotes(pg); pg.el.remove(); }
      stage.appendChild(el);
      const p = { el, body: el.firstChild, notes: el.children[1], placed: new Set() };
      p.notes.style.maxHeight = noteCap.toFixed(2) + 'px';
      if (noteCarry.length) { p.notes.append(...noteCarry); noteCarry = []; }
      pages.push(p); return p;
    };

    const addNotes = (u, p) => {
      const refs = [...u.querySelectorAll('[data-fn]')]; if (u.matches('[data-fn]')) refs.unshift(u);
      for (const r of refs) {
        const n = r.dataset.fn; if (p.placed.has(n)) continue; p.placed.add(n);
        const d = document.createElement('p'); d.dataset.note = n;
        d.innerHTML = `<span class="fnm"><sup>${n}</sup></span>${notes[n] || ''}`;
        p.notes.insertBefore(d, [...p.notes.children].find(x => +x.dataset.note > +n) || null);
      }
    };
    // drop notes whose reference is no longer on the page
    const syncNotes = p => [...p.notes.children].forEach(d => {
      if (d.dataset.note && !p.body.querySelector(`[data-fn="${d.dataset.note}"]`)) { p.placed.delete(d.dataset.note); d.remove(); }
    });
    const fits = p => {
      const last = p.body.lastElementChild; if (!last) return true;
      const b = p.body.getBoundingClientRect(), r = last.getBoundingClientRect();
      return r.bottom <= b.bottom + SLOP && endX(r) <= endX(b) + SLOP;
    };
    const put = u => { pg.body.appendChild(u); addNotes(u, pg); fitWide(u); };
    const take = u => { u.remove(); syncNotes(pg); };
    const isFloat = u => u.matches('figure:not(.cont)');

    /** Cut u (on the current page, overflowing) so its first part fits; returns [rest|null, u]. */
    const splitTop = u => {
      // Notes cited only inside u take room only if their reference stays on this page. Tries:
      //  'opt' cut as if those notes weren't there; kept if the part that stays fits with them.
      //  'all' cut with every note counted; kept if one of those references stays here.
      //  'ref' otherwise cut just above the first such reference: it leaves with its note, and
      //        the text before it fills the page ('all' counted a note that left anyway).
      // Each try that doesn't work puts the block back whole.
      const nums = [...pg.notes.children].filter(d => d.dataset.note && [...pg.body.querySelectorAll(`[data-fn="${d.dataset.note}"]`)].every(r => u.contains(r))).map(d => d.dataset.note);
      const attempt = mode => {
        const hidden = mode === 'all' ? [] : [...pg.notes.children].filter(d => nums.includes(d.dataset.note));
        hidden.forEach(d => { d.style.display = 'none'; });
        const b = pg.body.getBoundingClientRect();
        let B = b.bottom;
        // the middle of a reference mark lies inside its own line, whatever the mark's raise
        if (mode === 'ref') nums.forEach(n => u.querySelectorAll(`[data-fn="${n}"]`).forEach(r => { const q = r.getBoundingClientRect(); B = Math.min(B, (q.top + q.bottom) / 2); }));
        const snap = u.cloneNode(true);
        const rest = splitEl(u, B, endX(b));
        hidden.forEach(d => { d.style.display = ''; });
        if (!rest) return null;
        syncNotes(pg);
        if (fits(pg)) return { u, rest, snap };
        // the cut shifted the layout after all: put the block back whole
        u.replaceWith(snap); u = snap; syncNotes(pg); addNotes(u, pg);
        return null;
      };
      if (nums.length) { const r = attempt('opt'); if (r) return [r.rest, r.u]; }
      let r = attempt('all');
      if (r && nums.length && !nums.some(n => r.u.querySelector(`[data-fn="${n}"]`))) {
        r.u.replaceWith(r.snap); u = r.snap; syncNotes(pg); addNotes(u, pg);
        const r2 = attempt('ref');
        if (r2) return [r2.rest, r2.u];
        r = attempt('all');
      }
      return r ? [r.rest, r.u] : [null, u];
    };
    /** Last resort for a block that can't be cut and is taller (or wider) than the space. */
    const shrinkToFit = u => {
      const b = pg.body.getBoundingClientRect(); let r = u.getBoundingClientRect();
      if (r.bottom <= b.bottom + SLOP && endX(r) <= endX(b) + SLOP) return;
      const img = u.matches('figure') && u.querySelector('img');
      if (img && r.bottom > b.bottom) {
        const ih = img.getBoundingClientRect().height, target = ih - (r.bottom - b.bottom) - 1;
        if (target > 24) { img.style.maxHeight = Math.floor(target) + 'px'; img.style.width = 'auto'; r = u.getBoundingClientRect(); if (r.bottom <= b.bottom + SLOP) return; }
      }
      const s = Math.min((b.bottom - r.top) / Math.max(1, outerH(u)), (endX(b) - startX(r)) / Math.max(1, r.width), 1);
      if (s > 0.05 && s < 1) u.style.zoom = String(Math.floor(s * 990) / 1000);
    };
    const takeHeadings = () => {
      const carry = [];
      while (pg.body.children.length > 1 && pg.body.lastElementChild.matches('.hd')) { const h = pg.body.lastElementChild; h.remove(); carry.unshift(h); }
      syncNotes(pg); return carry;
    };
    const openPage = () => {
      pg = newPage();
      // figures and tables waiting for room go to the top of the new page, in order
      let tail = null;
      while (floats.length) {
        const f = floats[0]; put(f);
        if (fits(pg)) { floats.shift(); continue; }
        if (pg.body.children.length === 1) {
          // alone and still too tall: a long table is cut (longtable-style), anything else shrinks
          floats.shift();
          const [rest, f2] = splitTop(f);
          if (rest) { tail = rest; break; }
          shrinkToFit(f2); continue;
        }
        take(f); break;
      }
      if (tail) { pg = newPage(); place(tail); }
    };
    const flushFloats = () => { while (floats.length) openPage(); };

    const place = u => {
      if (u.hasAttribute('data-brk')) { flushFloats(); if (pg.body.children.length) openPage(); return; }
      if (isFloat(u) && floats.length) { floats.push(u); return; }   // floats keep their order
      put(u);
      if (fits(pg)) return;
      // a figure or table waits for the top of the next page while text carries on here; only a
      // table taller than a whole page is cut instead (a too-tall figure is shrunk when placed)
      if (isFloat(u) && pg.body.children.length > 1 && (!u.matches('.tbl') || outerH(u) <= g.th - 2)) {
        take(u); floats.push(u); return;
      }
      let rest; [rest, u] = splitTop(u);
      if (rest) { openPage(); place(rest); return; }
      take(u);
      const carry = takeHeadings();   // keep headings with what follows them
      if (pg.body.children.length || carry.length) {
        openPage(); carry.forEach(put); put(u);
        if (fits(pg)) return;
        [rest, u] = splitTop(u);
        if (rest) { openPage(); place(rest); return; }
      } else put(u);
      shrinkToFit(u);
    };

    pg = newPage();
    [...flow.children].forEach(place);
    flushFloats();
    // footnote text still to set goes on pages of its own
    finishNotes(pg);
    while (noteCarry.length) { pg = newPage(); finishNotes(pg); }
    const last = pages[pages.length - 1];
    if (pages.length > 1 && !last.body.children.length && !last.notes.children.length) pages.pop();

    // page numbers in the contents
    const where = new Map();
    pages.forEach((p, i) => p.el.querySelectorAll('[id]').forEach(e => { if (!where.has(e.id)) where.set(e.id, i + 1); }));
    // (an unknown target prints ?? as LaTeX's \pageref does)
    pages.forEach(p => p.el.querySelectorAll('[data-pg]').forEach(s => { const n = where.get(s.dataset.pg); s.textContent = n ? String(n) : '??'; }));

    host.replaceChildren(...pages.map(p => p.el));

    // images whose size we didn't know: lay out again once they arrive. Taken from the finished
    // pages, not the flow, because a block that was cut and put back is a clone.
    host.querySelectorAll('img').forEach(img => {
      const src = img.getAttribute('src') || '';
      if (imgSize.has(src)) return;
      const done = () => {
        if (imgSize.has(src)) return;
        imgSize.set(src, img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : { w: 0, h: 0 });
        if (host.contains(img)) requestRelayout(host);
      };
      if (img.complete) done();
      else { img.addEventListener('load', done, { once: true }); img.addEventListener('error', done, { once: true }); }
    });
    return pages.length;
  } finally {
    stage.remove();
  }
}

Object.assign(window.Galley, { paginate, pageGeometry, pageLatex });
})();
