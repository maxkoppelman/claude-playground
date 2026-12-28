/* Galley feature module: editing (see window.GalleyApp in js/app.js).
   Line commands (move, duplicate, delete, comment, go to line), auto-closed brackets and math dollars,
   moving whole sections (palette, outline drag and drop, Alt+arrows on an outline row), and
   "Show changes" in History (a line and word diff against the current text). */
(() => {
const A = window.GalleyApp; if (!A) return;
const G = window.Galley, { $, esc, store } = G, ta = A.ta;
const IS_MAC = A.IS_MAC, MOD = A.MOD;
const K = IS_MAC
  ? { up: '⌥↑', down: '⌥↓', dupDown: '⇧⌥↓', dupUp: '⇧⌥↑', del: '⇧⌘K', cmt: '⌘/', go: '⌃G' }
  : { up: 'Alt+↑', down: 'Alt+↓', dupDown: 'Shift+Alt+↓', dupUp: 'Shift+Alt+↑', del: 'Ctrl+Shift+K', cmt: 'Ctrl+/', go: 'Ctrl+G' };

/* ───── CSS ───── */
const css = document.createElement('style'); css.id = 'x-editing-css';
css.textContent = `
#outline{position:relative}
#outline .row.x-dragging{opacity:.45}
body.x-drag-on,body.x-drag-on *{cursor:grabbing!important;user-select:none!important;-webkit-user-select:none!important}
.x-drop{position:absolute;left:4px;right:4px;height:0;border-top:2px solid var(--focus);pointer-events:none;z-index:2}
.x-drop::before{content:"";position:absolute;left:-4px;top:-5px;width:8px;height:8px;border-radius:50%;background:var(--focus)}
.x-goto .hint{margin:8px 0 0;font-size:13px;color:var(--mute)}
.x-goto .err{color:var(--err)}
.tb.x-tg[aria-pressed=true]{background:var(--sel);border-color:color-mix(in srgb,var(--focus) 55%,var(--line))}
#xHistSum{margin:0 0 8px;font-size:13.5px;color:var(--mute)}
#xHistSum b{font-weight:600;color:var(--ink)}
#xHistSum .ad{color:var(--x-add)}#xHistSum .rm{color:var(--err)}
.hprev{--x-add:light-dark(#1B7340,#7BD69A);--x-addbg:light-dark(#E3F4E8,#123222);--x-addhi:light-dark(#B9E5C6,#1F5537);--x-rmbg:light-dark(#FBE7E5,#3A1714);--x-rmhi:light-dark(#F3BDB7,#6A2620)}
#hPrev.x-diff{padding:8px 0;white-space:normal}
#hPrev.x-diff .dl{display:grid;grid-template-columns:2.2em minmax(0,1fr);white-space:pre-wrap;overflow-wrap:anywhere;padding:0 12px 0 0;min-height:1.55em}
#hPrev.x-diff .dl .g{color:var(--mute);text-align:center;user-select:none;-webkit-user-select:none}
#hPrev.x-diff .dl.rm{background:var(--x-rmbg)}
#hPrev.x-diff .dl.ad{background:var(--x-addbg)}
#hPrev.x-diff .dl.rm .g{color:var(--err)}#hPrev.x-diff .dl.ad .g{color:var(--x-add)}
#hPrev.x-diff .dl.rm>span:last-child{text-decoration:line-through;text-decoration-color:color-mix(in srgb,var(--err) 70%,transparent)}
#hPrev.x-diff del,#hPrev.x-diff ins{text-decoration:none;border-radius:2px}
#hPrev.x-diff del{background:var(--x-rmhi);text-decoration:line-through;text-decoration-color:var(--err)}
#hPrev.x-diff ins{background:var(--x-addhi);text-decoration:underline;text-decoration-color:var(--x-add)}
#hPrev.x-diff .gap{display:block;color:var(--mute);font-style:italic;padding:4px 12px 4px 2.2em;border-block:1px dashed var(--rule);margin:2px 0;font-family:var(--ui);font-size:12.5px}
.x-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (forced-colors:active){#hPrev.x-diff del,#hPrev.x-diff ins{border:1px solid CanvasText}.x-drop{border-top-color:Highlight}}
`;
document.head.appendChild(css);

/* ───── helpers ───── */
const say = (m, ms) => A.toast(m, ms);
function starts(v) { const a = [0]; let i = -1; while ((i = v.indexOf('\n', i + 1)) !== -1) a.push(i + 1); return a; }
const lineAt = (S, p) => { let lo = 0, hi = S.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m] <= p) lo = m; else hi = m - 1; } return lo; };
const endOf = (S, v, l) => l + 1 < S.length ? S[l + 1] - 1 : v.length;
/** Selected whole lines: [first, last]. A selection that ends at the start of a line leaves that line out. */
function selLines() {
  const v = ta.value, S = starts(v), a = ta.selectionStart, b = ta.selectionEnd;
  const l0 = lineAt(S, a); let l1 = lineAt(S, b); if (b > a && l1 > l0 && S[l1] === b) l1--;
  return { v, S, a, b, l0, l1, from: S[l0], to: endOf(S, v, l1) };
}
const inEditor = () => A.mode === 'ed' && !!A.state.id;
const sheetOpen = () => !!document.querySelector('.scrim.show');

/* ───── 1. line commands ───── */
function moveLines(dir) {
  const { v, S, a, b, l0, l1, from, to } = selLines();
  if (dir < 0 ? l0 === 0 : l1 >= S.length - 1) return;
  const block = v.slice(from, to);
  if (dir < 0) {
    const pf = S[l0 - 1], prev = v.slice(pf, from - 1);
    A.replaceRange(pf, to, block + '\n' + prev);
    const d = prev.length + 1; ta.setSelectionRange(a - d, b - d);
  } else {
    const ne = endOf(S, v, l1 + 1), next = v.slice(to + 1, ne);
    A.replaceRange(from, ne, next + '\n' + block);
    const d = next.length + 1; ta.setSelectionRange(a + d, b + d);
  }
  A.revealPos(ta.selectionStart);
}
function dupLines(dir) {
  const { a, b, from, to, v } = selLines(); const block = v.slice(from, to);
  A.replaceRange(to, to, '\n' + block);
  // down: the selection moves onto the copy; up: it stays on the first of the two (the copy above)
  const d = dir > 0 ? block.length + 1 : 0; ta.setSelectionRange(a + d, b + d); A.revealPos(ta.selectionStart);
}
function deleteLines() {
  const { v, S, a, l0, l1, from, to } = selLines(); const col = a - from;
  let x = from, y = to;
  if (l1 < S.length - 1) y = to + 1; else if (l0 > 0) x = from - 1;
  if (x === y) return;
  A.replaceRange(x, y, '');
  const nv = ta.value, NS = starts(nv), nl = Math.min(l0, NS.length - 1), p = Math.min(NS[nl] + col, endOf(NS, nv, nl));
  ta.setSelectionRange(p, p); A.revealPos(p);
}
function toggleComment() {
  const { v, S, a, b, l0, l1, from, to } = selLines();
  const lines = v.slice(from, to).split('\n');
  const real = lines.filter(l => l.trim());
  const on = real.length > 0 && real.every(l => /^\s*%/.test(l));
  const ind = real.length ? Math.min(...real.map(l => l.match(/^[ \t]*/)[0].length)) : 0;
  const edits = []; // per line: [column, removed, inserted]
  const out = lines.map(l => {
    if (on) { const m = l.match(/^([ \t]*)% ?/); if (!m) { edits.push(null); return l; } edits.push([m[1].length, m[0].length - m[1].length, 0]); return m[1] + l.slice(m[0].length); }
    if (!l.trim() && real.length) { edits.push(null); return l; }
    edits.push([ind, 0, 2]); return l.slice(0, ind) + '% ' + l.slice(ind);
  }).join('\n');
  if (out === lines.join('\n')) return;
  A.replaceRange(from, to, out);
  const nS = starts(ta.value);
  const map = p => {
    const l = lineAt(S, p), k = l - l0, col = p - S[l]; if (k < 0) return p;
    if (k >= edits.length) return p + ta.value.length - v.length; // after the lines (a selection ending at a line start)
    const e = edits[k]; let c = col; if (e) { const [at, rm, ins] = e; c = col <= at ? col : ins ? col + ins : Math.max(at, col - rm); }
    return nS[l0 + k] + c;
  };
  ta.setSelectionRange(map(a), map(b));
}

/* go to line: a small sheet */
const gotoS = document.createElement('div'); gotoS.className = 'scrim'; gotoS.id = 'xGotoS';
gotoS.innerHTML = `<div class="sheet small x-goto" role="dialog" aria-labelledby="xGotoT"><header><h2 id="xGotoT">Go to line</h2><button class="x" data-close aria-label="Close">×</button></header><div class="body">
<form id="xGotoF" novalidate><label for="xGotoIn" class="x-sr">Line number</label><input id="xGotoIn" class="askin" inputmode="numeric" autocomplete="off" spellcheck="false" aria-describedby="xGotoH">
<p class="hint" id="xGotoH" aria-live="polite"></p>
<div class="row end"><button type="button" class="tb" data-close>Cancel</button><button type="submit" class="tb pri">Go to line</button></div></form></div></div>`;
document.body.appendChild(gotoS);
gotoS.addEventListener('mousedown', e => { if (e.target === gotoS || e.target.closest('[data-close]')) { e.preventDefault(); A.closeSheets(); } });
gotoS.addEventListener('click', e => { if (e.target.closest('[data-close]')) A.closeSheets(); });
function gotoHint(bad) {
  const n = starts(ta.value).length, h = $('xGotoH');
  h.classList.toggle('err', !!bad);
  h.textContent = bad || `A number from 1 to ${n.toLocaleString()}. Add a column after a colon, like 12:5.`;
}
function openGoto() {
  if (!inEditor()) return;
  const S = starts(ta.value), l = lineAt(S, ta.selectionStart);
  $('xGotoIn').value = String(l + 1); gotoHint(); A.openSheet('xGotoS', '#xGotoIn'); setTimeout(() => $('xGotoIn').select(), 30);
}
$('xGotoIn').addEventListener('input', () => gotoHint());
$('xGotoF').addEventListener('submit', e => {
  e.preventDefault();
  const m = $('xGotoIn').value.trim().match(/^(\d+)(?:\s*[:,.]\s*(\d+))?$/);
  const v = ta.value, S = starts(v);
  if (!m || +m[1] < 1) return gotoHint(`Type a line number from 1 to ${S.length.toLocaleString()}.`);
  const l = Math.min(+m[1], S.length) - 1, p = Math.min(S[l] + Math.max(0, (+m[2] || 1) - 1), endOf(S, v, l));
  A.closeSheets(false);
  if (A.work.dataset.view === 'proof') A.setView(innerWidth < 600 ? 'write' : 'split');
  ta.focus({ preventScroll: true }); ta.setSelectionRange(p, p); A.revealPos(p); A.markActive(true);
});

/* keys in the editor */
// Alt+↑/↓ moves lines even while a suggestion list is open (the list would otherwise take the arrow): close it first
document.addEventListener('keydown', e => {
  if (e.target === ta && e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.isComposing && e.keyCode !== 229) A.closePop?.();
}, true);
ta.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  const mod = IS_MAC ? e.metaKey : e.ctrlKey;
  const arrow = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
  if (arrow && e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault(); A.closePop?.();
    return e.shiftKey ? dupLines(arrow) : moveLines(arrow);
  }
  if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); return deleteLines(); }
  if (mod && !e.altKey && (e.key === '/' || (e.code === 'Slash' && !e.shiftKey))) { e.preventDefault(); return toggleComment(); }
});
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing) return;
  if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'g' && inEditor() && !sheetOpen()) { e.preventDefault(); openGoto(); }
});

/* ───── 2. auto-closed brackets and dollars ───── */
const OPEN = { '(': ')', '[': ']', '{': '}' }, CLOSE = new Set([')', ']', '}']);
const pairOn = () => store.get('galley.pref.autopair') !== '0';
const nextOK = c => c === undefined || c === '' || /[\s)\]};:.,!?$]/.test(c);
const escaped = (v, a) => { let n = 0; while (a - n - 1 >= 0 && v[a - n - 1] === '\\') n++; return n % 2 === 1; };
function inBlock(kinds, pos) {
  const R = A.R; if (!R || !R.doc) return false; const L = lineAt(starts(ta.value), pos);
  return (function f(bs) { return bs.some(x => kinds.includes(x.t) && x.line < L && L <= x.end || (x.blocks && f(x.blocks))); })(R.doc.blocks);
}
function inCodeSpan(v, a) { const ls = v.lastIndexOf('\n', a - 1) + 1; return ((v.slice(ls, a).match(/`/g) || []).length % 2) === 1; }
// auto-inserted pairs still open: {o, c, ch} (positions of the opener and closer)
let pairs = [], snap = null;
function track(o, c, ch) { pairs.push({ o, c, ch }); snap = ta.value; }
const tracked = (c, ch) => pairs.find(p => p.c === c && p.ch === ch);
function prune() {
  const v = ta.value, p = ta.selectionStart, q = ta.selectionEnd;
  pairs = pairs.filter(x => v[x.c] === x.ch && p === q && p > x.o && p <= x.c);
  if (!pairs.length) snap = null;
}
A.on('input', () => {
  if (!pairs.length) return;
  const v = ta.value, old = snap; if (old == null) { pairs = []; return; }
  const max = Math.min(v.length, old.length); let s = 0; while (s < max && v[s] === old[s]) s++;
  let e = 0; while (e < max - s && v[v.length - 1 - e] === old[old.length - 1 - e]) e++;
  const oldEnd = old.length - e, d = v.length - old.length;
  pairs = pairs.filter(x => (x.o < s || x.o >= oldEnd) && (x.c < s || x.c >= oldEnd)).map(x => ({ ...x, o: x.o >= oldEnd ? x.o + d : x.o, c: x.c >= oldEnd ? x.c + d : x.c }));
  snap = v; prune();
});
document.addEventListener('selectionchange', () => { if (pairs.length && document.activeElement === ta) prune(); });
ta.addEventListener('beforeinput', e => {
  if (e.isComposing || !pairOn() || e.defaultPrevented) return;
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
  if (e.inputType === 'deleteContentBackward') {
    // Backspace between a pair Galley just added removes both
    const t = a === b && a > 0 && tracked(a, v[a]); if (!t || t.o !== a - 1) return;
    e.preventDefault(); pairs = pairs.filter(x => x !== t); A.replaceRange(a - 1, a + 1, ''); ta.setSelectionRange(a - 1, a - 1); return;
  }
  if (e.inputType !== 'insertText' || !e.data || e.data.length !== 1) return;
  const c = e.data;
  // [@ starts a citation: drop the ] Galley added, so the Cite list closes the bracket itself (after the key)
  if (c === '@' && a === b && v[a] === ']' && v[a - 1] === '[') {
    const t = tracked(a, ']'); if (t && t.o === a - 1) { e.preventDefault(); pairs = pairs.filter(x => x !== t); A.replaceRange(a, a + 1, '@'); return; }
  }
  // typing the closer right before one Galley added steps over it
  if (a === b && v[a] === c && (CLOSE.has(c) || c === '$' || c === '"' || c === "'")) {
    const t = tracked(a, c); if (t) { e.preventDefault(); pairs = pairs.filter(x => x !== t); ta.setSelectionRange(a + 1, a + 1); return; }
  }
  if (OPEN[c]) {
    if (a !== b) { // wrap the selection
      e.preventDefault(); const sel = v.slice(a, b); A.replaceRange(a, b, c + sel + OPEN[c]); ta.setSelectionRange(a + 1, b + 1); return;
    }
    if (escaped(v, a) || !nextOK(v[a])) return;
    e.preventDefault(); A.replaceRange(a, a, c + OPEN[c]); ta.setSelectionRange(a + 1, a + 1); track(a, a + 1, OPEN[c]); return;
  }
  if (a !== b) return;
  if (c === '$') {
    // only to open inline math: not after \ or another $, not inside math or code, not after a word or digit (US$5)
    const prev = a ? v[a - 1] : '';
    if (escaped(v, a) || prev === '$' || (prev && !/[\s([{"'“‘—–-]/.test(prev)) || !nextOK(v[a]) || /\d/.test(v[a] || '')) return;
    if (A.inMathAt(a) || inCodeSpan(v, a) || inBlock(['code', 'plot', 'math'], a)) return;
    e.preventDefault(); A.replaceRange(a, a, '$$'); ta.setSelectionRange(a + 1, a + 1); track(a, a + 1, '$'); return;
  }
  if ((c === '"' || c === "'") && inBlock(['code'], a)) {
    // quotes pair only inside code blocks; in prose they are apostrophes and quotation marks
    const prev = a ? v[a - 1] : '';
    if (/[\p{L}\p{N}_\\]/u.test(prev) || !nextOK(v[a]) || v[a] === '$') return;
    e.preventDefault(); A.replaceRange(a, a, c + c); ta.setSelectionRange(a + 1, a + 1); track(a, a + 1, c);
  }
});

/* ───── 3. sections ───── */
let stale = true;
A.on('input', () => { stale = true; });
A.on('render', () => { stale = false; });
function fresh() { if (stale || !A.R) A.rerender(); return A.R; }
/** Sections as line ranges: {h, s0, s1} where s1 is the first line after the section (its subsections included). */
function sections() {
  const R = fresh(); if (!R) return [];
  const heads = R.num.heads.filter(h => typeof h.line === 'number').slice().sort((x, y) => x.line - y.line);
  const n = starts(ta.value).length;
  const stops = []; (function f(bs) { bs.forEach(x => { if (x.t === 'appendix') stops.push(x.line); if (x.blocks) f(x.blocks); }); })(R.doc.blocks || []);
  return heads.map((h, i) => {
    let s1 = n;
    for (let k = i + 1; k < heads.length; k++) if (heads[k].level <= h.level) { s1 = heads[k].line; break; }
    for (const st of stops) if (st > h.line && st < s1) s1 = st;
    return { h, s0: h.line, s1 };
  });
}
const secAtLine = (secs, L) => { let best = null; for (const s of secs) if (s.s0 <= L) best = s; return best; };
function siblings(secs, s) {
  const i = secs.indexOf(s);
  let prev = null; for (let k = i - 1; k >= 0; k--) { const t = secs[k]; if (t.h.level < s.h.level) break; if (t.h.level === s.h.level && t.s1 === s.s0) { prev = t; break; } }
  const nx = secs.find(t => t.s0 === s.s1); const next = nx && nx.h.level === s.h.level ? nx : null;
  return { prev, next };
}
/** Move lines [s0, s1) to just before line t (t may be the line count: the end). One undo step. Returns the moved block's new first line. */
function moveBlock(s0, s1, t, keepCaret = true) {
  if (t >= s0 && t <= s1) return null;
  const v = ta.value, L = v.split('\n'), S = starts(v);
  const cl = lineAt(S, ta.selectionStart), cc = ta.selectionStart - S[cl];
  let block = L.slice(s0, s1); while (block.length > 1 && !block[block.length - 1].trim()) block.pop();
  const rest = L.slice(0, s0).concat(L.slice(s1));
  let at = t > s0 ? t - (s1 - s0) : t;
  if (t >= L.length && rest.length && rest[rest.length - 1] === '') at = rest.length - 1; // keep the final newline last
  const ins = [];
  if (at > 0 && rest[at - 1].trim()) ins.push('');
  const first = at + ins.length;
  ins.push(...block);
  if (at < rest.length && rest[at].trim()) ins.push('');
  else if (at >= rest.length) ins.push(''); // a section moved to the very end still ends with a newline
  rest.splice(at, 0, ...ins);
  let out = rest.join('\n'); if (!v.endsWith('\n')) out = out.replace(/\n+$/, ''); else if (!out.endsWith('\n')) out += '\n';
  if (out === v) return null;
  const sc = ta.scrollTop;
  A.replaceAllText(out);
  const NS = starts(ta.value);
  let p;
  if (keepCaret && cl >= s0 && cl < s0 + block.length) { const nl = first + (cl - s0); p = Math.min(NS[nl] + cc, endOf(NS, ta.value, nl)); }
  else p = NS[first];
  ta.setSelectionRange(p, p); ta.scrollTop = sc; A.revealPos(p); A.markActive(true);
  return first;
}
function moveSection(dir, line) {
  if (!inEditor()) return null;
  const secs = sections(); const L = line != null ? line : lineAt(starts(ta.value), ta.selectionStart);
  const s = line != null ? secs.find(x => x.s0 === line) : secAtLine(secs, L);
  if (!s) { say(secs.length ? 'Put the cursor in a section to move it.' : 'This document has no sections yet.'); return null; }
  const { prev, next } = siblings(secs, s);
  if (dir < 0 && !prev) { say('This section is already first at its level.'); return null; }
  if (dir > 0 && !next) { say('This section is already last at its level.'); return null; }
  const first = dir < 0 ? moveBlock(s.s0, s.s1, prev.s0) : moveBlock(s.s0, s.s1, next.s1);
  if (first != null) say(`Moved “${A.plainTitle(s.h.text)}” ${dir < 0 ? 'up' : 'down'}. ${MOD}Z undoes it.`);
  return first;
}

/* outline: keyboard (Alt+↑/↓ on a row) and drag and drop */
const outline = $('outline');
A.on('chrome', () => {
  outline.querySelectorAll('.row[data-line]').forEach(r => { r.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown'); r.title = `Drag, or press ${IS_MAC ? '⌥↑ or ⌥↓' : 'Alt+↑ or Alt+↓'}, to move this section`; });
});
outline.addEventListener('keydown', e => {
  const r = e.target.closest('.row[data-line]'); if (!r || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (!dir) return;
  e.preventDefault();
  const first = moveSection(dir, +r.dataset.line);
  if (first != null) { A.rerender(); outline.querySelector(`.row[data-line="${first}"]`)?.focus({ preventScroll: false }); }
});
let drag = null, dropEl = null, eatClick = false;
function endDrag() {
  if (!drag) return;
  clearTimeout(drag.timer); document.body.classList.remove('x-drag-on');
  outline.querySelectorAll('.x-dragging').forEach(x => x.classList.remove('x-dragging'));
  dropEl?.remove(); dropEl = null; drag = null;
}
function rowsNow() { return [...outline.querySelectorAll('.row[data-line]')]; }
function startDrag() {
  const secs = sections(); const s = secs.find(x => x.s0 === drag.line); if (!s) { endDrag(); return; }
  drag.on = true; drag.sec = s; document.body.classList.add('x-drag-on');
  rowsNow().forEach(r => { const l = +r.dataset.line; if (l >= s.s0 && l < s.s1) r.classList.add('x-dragging'); });
  dropEl = document.createElement('div'); dropEl.className = 'x-drop'; dropEl.hidden = true; outline.appendChild(dropEl);
}
function placeDrop(y) {
  const s = drag.sec, rows = rowsNow(), n = starts(ta.value).length;
  let gap = rows.length; for (let i = 0; i < rows.length; i++) { const r = rows[i].getBoundingClientRect(); if (y < r.top + r.height / 2) { gap = i; break; } }
  const t = gap < rows.length ? +rows[gap].dataset.line : n;
  drag.target = (t >= s.s0 && t <= s.s1) || (gap === rows.length && s.s1 >= n) ? null : t;
  if (drag.target == null) { dropEl.hidden = true; return; }
  const ob = outline.getBoundingClientRect();
  const top = gap < rows.length ? rows[gap].getBoundingClientRect().top - 1 : rows[rows.length - 1].getBoundingClientRect().bottom + 1;
  dropEl.style.top = (top - ob.top) + 'px'; dropEl.hidden = false;
  // scroll the rail when dragging near its edges
  const rail = $('rail'), rb = rail.getBoundingClientRect();
  if (y < rb.top + 30) rail.scrollTop -= 12; else if (y > rb.bottom - 30) rail.scrollTop += 12;
}
outline.addEventListener('pointerdown', e => {
  const r = e.target.closest('.row[data-line]'); if (!r || e.button !== 0 || !inEditor()) return;
  endDrag();
  drag = { line: +r.dataset.line, id: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', armed: e.pointerType === 'mouse', on: false };
  // on touch, hold a moment before dragging, so a swipe still scrolls the outline
  if (drag.touch) drag.timer = setTimeout(() => { if (drag) { drag.armed = true; navigator.vibrate?.(10); startDrag(); } }, 380);
});
outline.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const far = Math.abs(e.clientY - drag.y) + Math.abs(e.clientX - drag.x) > 6;
  if (!drag.armed) { if (far) endDrag(); return; }
  if (!drag.on) { if (!far) return; startDrag(); if (!drag) return; }
  try { outline.setPointerCapture(e.pointerId); } catch (_) {}
  e.preventDefault(); placeDrop(e.clientY);
});
outline.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });
outline.addEventListener('contextmenu', e => { if (drag && drag.touch) e.preventDefault(); });
outline.addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; if (d.on) eatClick = true;
  if (d.on && d.target != null) {
    const s = d.sec; const rows = rowsNow(); const tr = rows.find(r => +r.dataset.line === d.target);
    const where = tr ? `before “${(tr.querySelector('span:last-child') || tr).textContent.trim()}”` : 'to the end';
    endDrag();
    const first = moveBlock(s.s0, s.s1, d.target, false);
    if (first != null) { A.rerender(); say(`Moved “${A.plainTitle(s.h.text)}” ${where}. ${MOD}Z undoes it.`); }
  } else endDrag();
  if (eatClick) setTimeout(() => { eatClick = false; }, 0);
});
outline.addEventListener('pointercancel', endDrag);
outline.addEventListener('click', e => { if (eatClick) { e.stopPropagation(); e.preventDefault(); eatClick = false; } }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag && drag.on) { e.preventDefault(); e.stopPropagation(); eatClick = true; endDrag(); setTimeout(() => { eatClick = false; }, 0); } }, true);
A.on('chrome', () => { if (drag && drag.on && !outline.contains(dropEl)) endDrag(); });

/* ───── 4. History: show changes ───── */
/** Myers diff of two int arrays. Returns ops [[type, aIndex, bIndex]] with type 0 same, -1 removed (a), 1 added (b); null when over the cap. */
function myers(a, b, cap) {
  const n = a.length, m = b.length, max = n + m; if (!max) return [];
  const off = max + 1, V = new Int32Array(2 * max + 3); const trace = [];
  let found = -1;
  for (let d = 0; d <= max; d++) {
    if (d > cap) return null;
    trace.push(V.slice(off - d - 1, off + d + 2)); // V for k in [-d-1, d+1] before this step
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) ? V[off + k + 1] : V[off + k - 1] + 1;
      let y = x - k; while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      V[off + k] = x; if (x >= n && y >= m) { found = d; break; }
    }
    if (found >= 0) break;
  }
  const ops = []; let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const T = trace[d], at = k => T[k + d + 1]; const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1)); const pk = down ? k + 1 : k - 1;
    const px = at(pk), py = px - pk;
    while (x > px + (down ? 0 : 1) && y > py + (down ? 1 : 0)) { x--; y--; ops.push([0, x, y]); }
    if (down) { y--; ops.push([1, x, y]); } else { x--; ops.push([-1, x, y]); }
  }
  while (x > 0 && y > 0) { x--; y--; ops.push([0, x, y]); }
  return ops.reverse();
}
/** Diff with common ends trimmed and a fallback to "all replaced" when the middle is too different. */
function diffSeq(a, b, cap) {
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const am = a.slice(s, a.length - e), bm = b.slice(s, b.length - e);
  let mid = myers(am, bm, cap); let exact = true;
  if (!mid) { exact = false; mid = []; am.forEach((_, i) => mid.push([-1, i, 0])); bm.forEach((_, j) => mid.push([1, am.length, j])); }
  const ops = [];
  for (let i = 0; i < s; i++) ops.push([0, i, i]);
  for (const [t, i, j] of mid) ops.push([t, i + s, j + s]);
  for (let i = 0; i < e; i++) ops.push([0, a.length - e + i, b.length - e + i]);
  return { ops, exact };
}
function intern(arrs) { const M = new Map(); return arrs.map(arr => arr.map(x => { let id = M.get(x); if (id === undefined) { id = M.size; M.set(x, id); } return id; })); }
const tokens = s => s.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];
/** Word diff of one changed line pair: [oldHTML, newHTML], or null when the lines share too little. */
function wordDiff(o, n) {
  const ta_ = tokens(o), tb = tokens(n); if (ta_.length + tb.length > 3000) return null;
  const [ia, ib] = intern([ta_, tb]); const r = diffSeq(ia, ib, 400); if (!r.exact) return null;
  let same = 0; r.ops.forEach(([t, i]) => { if (!t) same += ta_[i].length; });
  if (same < 0.35 * Math.max(o.length, n.length)) return null;
  let A1 = '', B1 = '', run = null, buf = '';
  const flush = () => { if (!buf) return; if (run === -1) A1 += `<del>${esc(buf)}</del>`; else if (run === 1) B1 += `<ins>${esc(buf)}</ins>`; else { A1 += esc(buf); B1 += esc(buf); } buf = ''; };
  for (const [t, i, j] of r.ops) { if (t !== run) { flush(); run = t; } buf += t === 1 ? tb[j] : ta_[i]; }
  flush(); return [A1, B1];
}
const CTX = 3, GAP = 8, MAXLINES = 20000;
function diffHTML(oldSrc, newSrc) {
  const a = oldSrc.split('\n'), b = newSrc.split('\n');
  if (a.length + b.length > 2 * MAXLINES) return null;
  const [ia, ib] = intern([a, b]); const { ops, exact } = diffSeq(ia, ib, 2000);
  let add = 0, rm = 0; ops.forEach(([t]) => { if (t === 1) add++; else if (t === -1) rm++; });
  // group into runs: same lines, and change hunks (removed then added)
  const rows = []; // {t:'same', i} | {t:'rm'|'ad', html}
  for (let k = 0; k < ops.length;) {
    if (ops[k][0] === 0) { rows.push({ t: 'same', s: a[ops[k][1]] }); k++; continue; }
    const R_ = [], A_ = []; while (k < ops.length && ops[k][0] !== 0) { const [t, i, j] = ops[k]; if (t < 0) R_.push(a[i]); else A_.push(b[j]); k++; }
    const pairs_ = Math.min(R_.length, A_.length), W = [];
    for (let p = 0; p < pairs_; p++) W.push(R_.length * A_.length <= 400 || p < 200 ? wordDiff(R_[p], A_[p]) : null);
    R_.forEach((s, p) => rows.push({ t: 'rm', html: W[p] ? W[p][0] : esc(s) }));
    A_.forEach((s, p) => rows.push({ t: 'ad', html: W[p] ? W[p][1] : esc(s) }));
  }
  // collapse long unchanged stretches
  const out = []; const line = (t, html) => out.push(`<div class="dl ${t}"><span class="g" aria-hidden="true">${t === 'rm' ? '−' : t === 'ad' ? '+' : ''}</span><span>${t === 'rm' ? '<span class="x-sr">Removed: </span>' : t === 'ad' ? '<span class="x-sr">Added: </span>' : ''}${html || '\u200b'}</span></div>`);
  for (let k = 0; k < rows.length;) {
    if (rows[k].t !== 'same') { line(rows[k].t, rows[k].html); k++; continue; }
    let e = k; while (e < rows.length && rows[e].t === 'same') e++;
    const len = e - k, head = k === 0 ? 0 : CTX, tail = e === rows.length ? 0 : CTX;
    if (len > head + tail + GAP - 1 || (len > head + tail && (k === 0 || e === rows.length))) {
      for (let i = k; i < k + head; i++) line('', esc(rows[i].s));
      const hid = len - head - tail; out.push(`<span class="gap">… ${hid.toLocaleString()} unchanged ${hid === 1 ? 'line' : 'lines'} …</span>`);
      for (let i = e - tail; i < e; i++) line('', esc(rows[i].s));
    } else for (let i = k; i < e; i++) line('', esc(rows[i].s));
    k = e;
  }
  return { html: out.join(''), add, rm, exact };
}
const prevEl = $('hPrev');
const sum = document.createElement('p'); sum.id = 'xHistSum'; sum.setAttribute('aria-live', 'polite'); sum.hidden = true; prevEl.before(sum);
const tg = document.createElement('button'); tg.type = 'button'; tg.className = 'tb x-tg'; tg.id = 'xHistDiff'; tg.textContent = 'Show changes';
const diffOn = () => store.get('galley.pref.histdiff') === '1';
tg.setAttribute('aria-pressed', String(diffOn()));
$('hRestore').after(tg);
let lastV = null;
function showVersion(v) {
  lastV = v; tg.disabled = !v;
  prevEl.classList.remove('x-diff'); sum.hidden = true;
  if (!v) return;
  if (!diffOn()) { prevEl.textContent = v.src; return; }
  const cur = ta.value;
  if (v.src === cur) { prevEl.textContent = v.src; sum.hidden = false; sum.textContent = 'No changes since this version.'; return; }
  const t0 = performance.now(); const d = diffHTML(v.src, cur);
  if (!d) { prevEl.textContent = v.src; sum.hidden = false; sum.textContent = 'This document is too long to compare. Showing the version as it was.'; return; }
  prevEl.innerHTML = d.html; prevEl.classList.add('x-diff'); prevEl.scrollTop = 0;
  const first = prevEl.querySelector('.dl.rm,.dl.ad'); if (first) prevEl.scrollTop = Math.max(0, first.offsetTop - prevEl.offsetTop - 60);
  sum.hidden = false;
  sum.innerHTML = `Since this version: <b class="ad">${d.add.toLocaleString()} ${d.add === 1 ? 'line' : 'lines'} added</b>, <b class="rm">${d.rm.toLocaleString()} removed</b>.${d.exact ? '' : ' The versions differ a lot, so changed stretches show as whole blocks.'}`;
  if (performance.now() - t0 > 500) console.info('Galley: history diff took', Math.round(performance.now() - t0), 'ms');
}
tg.addEventListener('click', () => {
  const on = !diffOn(); store.set('galley.pref.histdiff', on ? '1' : '0'); tg.setAttribute('aria-pressed', String(on));
  showVersion(A.histList[A.histSel] || lastV);
});
A.on('histselect', v => showVersion(v));
A.on('history', () => { if (A.histSel < 0) { lastV = null; sum.hidden = true; prevEl.classList.remove('x-diff'); tg.disabled = true; } });
// openHistory resets the preview as the sheet opens ('history' fires later, after the remote list loads): match that at once
new MutationObserver(() => { if ($('histS').classList.contains('show') && A.histSel < 0) { lastV = null; sum.hidden = true; prevEl.classList.remove('x-diff'); tg.disabled = true; } }).observe($('histS'), { attributes: true, attributeFilter: ['class'] });
tg.disabled = true;

/* ───── 5. palette and shortcut help ───── */
A.commands(({ inDoc }) => inDoc ? [
  ['Move line up', 'Edit', () => moveLines(-1), K.up, 'lines swap'],
  ['Move line down', 'Edit', () => moveLines(1), K.down, 'lines swap'],
  ['Duplicate line down', 'Edit', () => dupLines(1), K.dupDown, 'copy lines'],
  ['Duplicate line up', 'Edit', () => dupLines(-1), K.dupUp, 'copy lines'],
  ['Delete line', 'Edit', deleteLines, K.del, 'remove lines'],
  ['Comment or uncomment lines', 'Edit', toggleComment, K.cmt, 'toggle % hide'],
  ['Go to line…', 'Edit', () => setTimeout(openGoto, 0), K.go, 'jump number'],
  ['Move this section up', 'Edit', () => moveSection(-1), undefined, 'heading reorder outline'],
  ['Move this section down', 'Edit', () => moveSection(1), undefined, 'heading reorder outline'],
] : []);
A.addKeys?.([
  [K.up.replace('↑', '↑ / ') + (IS_MAC ? '⌥↓' : 'Alt+↓'), 'Move lines up or down'],
  [`${K.dupDown} / ${K.dupUp}`, 'Duplicate lines'],
  [K.del, 'Delete lines'],
  [K.cmt, 'Comment out lines with %'],
  [K.go, 'Go to line'],
  [IS_MAC ? '⌥↑ / ⌥↓ in the outline' : 'Alt+↑ / Alt+↓ in the outline', 'Move a section'],
]);

A.editing = { moveLines, dupLines, deleteLines, toggleComment, openGoto, moveSection, moveBlock, sections, myers, diffSeq, diffHTML };
})();
