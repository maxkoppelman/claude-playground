/* Galley feature module: stats (see window.GalleyApp in js/app.js).
   Writing statistics: the status bar word count becomes a button that opens a statistics sheet,
   shows "120 of 922 words" for a selection, tracks a per-document word goal and the words added today. */
(() => {
'use strict';
const A = window.GalleyApp, G = window.Galley;
if (!A || !G) return;
const { ta, state, Lib } = A;
const store = G.store, esc = G.esc;
const $ = id => document.getElementById(id);
const fmt = n => Math.round(n).toLocaleString();
const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;

/* ───────── storage: goal and today's baseline, per document ───────── */
const goalKey = id => 'galley.goal.' + id, doneKey = id => 'galley.goal.' + id + '.done', dayKey = id => 'galley.today.' + id;
const getGoal = id => { const n = parseInt(store.get(goalKey(id)) || '', 10); return n > 0 ? n : 0; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function readDay(id) { try { const o = JSON.parse(store.get(dayKey(id)) || 'null'); return o && typeof o.base === 'number' ? o : null; } catch (e) { return null; } }
/** Words added today: the first count seen today is the baseline; if the text shrinks below it, the baseline follows it down. */
function trackToday(id, words) {
  const d = today(); let o = readDay(id);
  if (!o || o.d !== d) { o = { d, base: words }; store.set(dayKey(id), JSON.stringify(o)); }
  else if (words < o.base) { o.base = words; store.set(dayKey(id), JSON.stringify(o)); }
  return Math.max(0, words - o.base);
}
// a document deleted for good takes its goal and today's count with it (Lib.purge clears its own keys the same way)
if (Lib && typeof Lib.purge === 'function') {
  const purge = Lib.purge;
  Lib.purge = function (id) { const r = purge.apply(this, arguments); try { [goalKey(id), doneKey(id), dayKey(id)].forEach(k => localStorage.removeItem(k)); } catch (e) {} return r; };
}

/* ───────── text: the running text Lib.words counts, with every offset kept ───────── */
const WORD = /[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu;
const blank = m => m.replace(/[^\n]/g, ' ');
function fmEndLine(lines) {
  if (!/^---\s*$/.test(lines[0] || '')) return -1;
  let k = 1; while (k < lines.length && !lines[k].trim()) k++;
  if (k >= lines.length || !/^[A-Za-z][\w-]*:(\s|$)/.test(lines[k])) return -1;
  for (let j = k; j < lines.length; j++) if (/^(---|\.\.\.)\s*$/.test(lines[j])) return j;
  return -1;
}
/** Offset where the body starts (after front matter), 0 when there is none. */
function bodyStart(src) {
  if (!/^---/.test(src)) return 0;
  const lines = src.split('\n'), j = fmEndLine(lines); if (j < 0) return 0;
  let p = 0; for (let k = 0; k <= j; k++) p += lines[k].length + 1; return Math.min(p, src.length);
}
/** The source with everything Lib.words skips (front matter, comments, math, code, commands, citations, images, URLs…)
    turned into spaces, so the text that is left sits at the same offsets as in the source. */
function runningText(src) {
  const b = bodyStart(src);
  let t = blank(src.slice(0, b)) + src.slice(b)
    .replace(/^%.*$/gm, blank).replace(/(```|~~~)[\s\S]*?\1/g, blank)
    .replace(/\$\$[\s\S]*?\$\$/g, blank).replace(/\\\[[\s\S]*?\\\]/g, blank)
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|displaymath)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, blank)
    .replace(/(?<!\\)\$(?!\s)[^$\n]*?(?<![\s\\])\$(?!\d)/g, blank).replace(/\\\([\s\S]*?\\\)/g, blank)
    .replace(/^\s*\\(?:(?:re)?newcommand|DeclareMathOperator|def|usepackage|documentclass|bibliographystyle)\b.*$/gm, blank)
    .replace(/\\(?:cite[tp]?|citeauthor|citeyear|nocite|ref|eqref|cref|Cref|autoref|label|index|includegraphics|bibliography|begin|end)\*?(?:\[[^\]]*\])*(?:\{[^}]*\})?/g, blank)
    .replace(/\\[a-zA-Z]+\*?/g, blank)
    .replace(/!\[[^\]]*\]\([^)]*\)(\{[^}]*\})?/g, blank).replace(/\[([^\]]*)\]\(([^)]*)\)/g, (m, x, u) => ' ' + x + blank('](' + u + ')'))
    .replace(/\[-?@[^\]]+\]/g, blank).replace(/(^|[\s(])(-?@[\w:.-]*\w)/g, (m, a, r) => a + blank(r))
    .replace(/\[\^[^\]]+\]:?/g, blank).replace(/\{[#.][^}]*\}/g, blank)
    .replace(/^\s*(?::::|\[toc\]|Table:).*$/gim, blank).replace(/^(\s*)((?:[-*+]|\d+[.)])\s+)/gm, (m, s, k) => s + blank(k))
    .replace(/https?:\/\/\S+/g, blank)
    // markup that isn't text: emphasis marks, braces, heading hashes, quote marks, table bars, escapes
    .replace(/^(\s*)(#{1,6}|>+)(?=\s)/gm, (m, s, k) => s + blank(k))
    .replace(/[*`\\{}|^~]/g, ' ').replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, blank);
  return t;
}
// lines that aren't prose: headings, table rows, titles, reference entries. Their words count, but they aren't sentences.
const NOT_PROSE = /^\s{0,3}#{1,6}\s|^\s*\||^\s*\[@[^\]]+\]:|^\s*\\(?:part|chapter|(?:sub)*section|(?:sub)?paragraph|title|author|date|caption)\*?\s*[[{]/;
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+|^\s*\\item\b/;
const ABBR = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|al|approx|Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|Fig|Figs|Eq|Eqs|Sec|Ch|No|Vol|pp|resp|[A-Z])$/;
const END = /[.!?…]+["'”’»)\]]*(?=\s|$)|[。！？]+/g;

function syllables(w) {
  w = w.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 1; if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, m => m[0]).replace(/^y/, '');
  const g = w.match(/[aeiouy]+/g); return Math.max(1, g ? g.length : 1);
}

/** Sentences in paragraphs and list items: [{a, b, words}], offsets into the source. */
function sentences(src, text) {
  const out = []; const lines = src.split('\n');
  let pos = 0, segA = -1, segB = -1;
  const flush = () => {
    if (segA < 0) return;
    const seg = text.slice(segA, segB); let from = 0, m; END.lastIndex = 0;
    const cut = (to) => {
      const s = seg.slice(from, to); const n = (s.match(WORD) || []).length;
      if (n) { const lead = s.length - s.trimStart().length; out.push({ a: segA + from + lead, b: segA + from + s.trimEnd().length, words: n, text: s }); }
      from = to;
    };
    while ((m = END.exec(seg))) { const before = seg.slice(Math.max(from, m.index - 8), m.index + 1); if (m[0][0] === '.' && m[0].length === 1 && ABBR.test(before.slice(0, -1))) continue; cut(m.index + m[0].length); }
    cut(seg.length); segA = -1;
  };
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i], end = pos + L.length;
    if (!L.trim() || NOT_PROSE.test(L)) flush();
    else {
      if (ITEM.test(L)) flush();
      if (segA < 0) segA = pos; segB = end;
    }
    pos = end + 1;
  }
  flush();
  return out;
}

/** Everything the sheet shows. Cheap enough for 100k characters; runs only when the sheet opens. */
function compute() {
  const src = ta.value, R = A.R;
  const words = Lib.words(src);
  const text = runningText(src);
  const noNl = text.replace(/\n/g, ' ');
  const chars = noNl.replace(/\s+/g, ' ').trim(), charsWith = [...chars].length, charsWithout = (chars.match(/\S/gu) || []).length;
  const sents = sentences(src, text);
  let sw = 0, syl = 0, latin = 0, longest = null;
  for (const s of sents) {
    sw += s.words; if (!longest || s.words > longest.words) longest = s;
    for (const w of s.text.match(WORD) || []) { if (/^[A-Za-z’'-]+$/.test(w)) { latin++; syl += syllables(w); } else syl += 1; }
  }
  const n = sents.length, asl = n ? sw / n : 0;
  const english = sw >= 30 && n >= 3 && latin / sw >= 0.8;
  const fre = english ? 206.835 - 1.015 * asl - 84.6 * (syl / sw) : null;
  const fkg = english ? 0.39 * asl + 11.8 * (syl / sw) - 15.59 : null;
  // the document, as the typesetter numbered it
  let paras = 0, figs = 0, tbls = 0;
  const walk = bs => (bs || []).forEach(b => {
    if (b.t === 'p') paras++; else if (b.t === 'fig' || b.t === 'plot') figs++; else if (b.t === 'table') tbls++;
    if (b.blocks) walk(b.blocks);
  });
  if (R) { walk(R.doc.blocks); if (R.doc.abstract) walk(R.doc.abstract.blocks); }
  const body = src.slice(bodyStart(src)).replace(/^%.*$/gm, '').replace(/(```|~~~)[\s\S]*?\1/g, ' ').replace(/\$\$[\s\S]*?\$\$/g, ' ');
  const inlineMath = (body.match(/(?<!\\)\$(?!\s)[^$\n]*?(?<![\s\\])\$(?!\d)|\\\([\s\S]*?\\\)/g) || []).length;
  return {
    words, charsWith, charsWithout, sentences: n, paras, asl, longest, fre, fkg,
    heads: R ? R.num.heads.length : 0, figs, tbls, display: R ? R.num.maths.length : 0, inlineMath,
    cited: R ? (R.cx.citeOrder || []).length : 0, refs: R && R.doc.bib ? Object.keys(R.doc.bib).length : 0,
    notes: R ? (R.cx.notes || []).length : 0, pages: state.pages || 0,
  };
}
const dur = (words, wpm) => {
  const m = words / wpm; if (!words) return '0 min'; if (m < 1) return 'under 1 min';
  const r = Math.round(m); return r < 60 ? `${r} min` : `${Math.floor(r / 60)} h ${r % 60 ? (r % 60) + ' min' : ''}`.trim();
};
const ease = f => f >= 90 ? 'very easy' : f >= 80 ? 'easy' : f >= 70 ? 'fairly easy' : f >= 60 ? 'plain English' : f >= 50 ? 'fairly difficult' : f >= 30 ? 'difficult' : 'very difficult';
const grade = g => g < 1 ? 'below US grade 1' : g > 16 ? 'graduate level' : g > 12 ? 'college level' : `US grade ${Math.round(g)}`;

/* ───────── status bar ───────── */
let total = 0, seenId = null, selT = 0;
function statusBtn() {
  let b = $('stWords');
  if (b && b.tagName !== 'BUTTON') {
    const nb = document.createElement('button');
    nb.id = 'stWords'; nb.className = b.className + ' x-st'; nb.type = 'button';
    nb.title = 'Writing statistics'; nb.setAttribute('aria-haspopup', 'dialog');
    nb.textContent = b.textContent; b.replaceWith(nb); b = nb;
    nb.addEventListener('click', openStats);
  }
  return b;
}
function selWords() {
  if (A.mode !== 'ed' || document.activeElement !== ta) return -1;
  let a = ta.selectionStart, z = ta.selectionEnd; if (a === z) return -1;
  a = Math.max(a, bodyStart(ta.value)); if (z <= a) return 0;
  return Lib.words('\n' + ta.value.slice(a, z));
}
function paint() {
  const b = statusBtn(); if (!b || !state.id) return;
  const goal = getGoal(state.id), sel = selWords();
  const txt = sel >= 0 ? `${fmt(sel)} of ${fmt(total)} ${total === 1 ? 'word' : 'words'}` : goal ? `${fmt(total)} / ${fmt(goal)} words` : plural(total, 'word', 'words');
  const pct = goal ? Math.min(100, total / goal * 100) : 0;
  const html = `<span>${esc(txt)}</span>` + (goal ? `<span class="x-st-bar${total >= goal ? ' done' : ''}" aria-hidden="true"><i style="width:${pct.toFixed(1)}%"></i></span>` : '');
  // app.js rewrites the text after each render, so compare with what was last drawn and with what is there
  if (b.dataset.drawn !== html || !b.querySelector('span')) { b.innerHTML = html; b.dataset.drawn = html; }
  b.title = goal ? `Writing statistics. Goal: ${fmt(goal)} words, ${total >= goal ? 'reached' : fmt(goal - total) + ' to go'}` : 'Writing statistics';
}
function onChrome() {
  if (!state.id || A.mode !== 'ed') return;
  total = Lib.words(ta.value);
  trackToday(state.id, total);
  const goal = getGoal(state.id);
  if (goal) {
    const done = store.get(doneKey(state.id)) === '1';
    if (total >= goal && !done) {
      store.set(doneKey(state.id), '1');
      // opening a document that is already past its goal isn't news
      if (seenId === state.id) A.toast(`Word goal reached: ${fmt(goal)} words.`, 4000);
    }
  }
  seenId = state.id;
  paint();
  if ($('xStatsS')?.classList.contains('show')) drawSheet();
}
function onSel() { clearTimeout(selT); selT = setTimeout(() => { if (state.id && A.mode === 'ed') paint(); }, 90); }

/* ───────── goal ───────── */
async function setGoal(reopen) {
  if (!state.id) return;
  const id = state.id, cur = getGoal(id);
  if (reopen) A.closeSheets(false);
  const p = A.askText(cur ? 'Change the word goal' : 'Set a word goal', cur ? String(cur) : '');
  const inp = $('askIn'); if (inp) { inp.inputMode = 'numeric'; inp.placeholder = 'For example, 1500'; inp.autocomplete = 'off'; }
  $('askB')?.insertAdjacentHTML('afterbegin', `<p class="note x-st-note">Words of running text in this document, counted as in the status bar. It has ${plural(total, 'word', 'words')} now.</p>`);
  const v = await p;
  if (v != null) {
    const s = v.trim().toLowerCase();
    const n = !s ? 0 : /k$/.test(s) ? Math.round(parseFloat(s.replace(/[^\d.]/g, '')) * 1000) : parseInt(s.replace(/[^\d]/g, ''), 10);
    if (!s) { if (cur) clearGoal(true); }   // an empty answer clears the goal, or leaves things as they were
    else if (!(n > 0) || n > 1e7) A.toast('Enter a number of words, such as 1500.', 3500);
    else {
      store.set(goalKey(id), String(n)); store.set(doneKey(id), total >= n ? '1' : '');
      A.toast(total >= n ? `Word goal set to ${fmt(n)} words. You’re already past it.` : `Word goal set to ${fmt(n)} words.`, 3000);
      if (id === state.id) paint();
    }
  }
  if (reopen && state.id === id) openStats();
}
function clearGoal(quiet) {
  if (!state.id || !getGoal(state.id)) return;
  store.set(goalKey(state.id), ''); store.set(doneKey(state.id), '');
  paint(); if ($('xStatsS')?.classList.contains('show')) drawSheet();
  A.toast('Word goal cleared.');
}

/* ───────── the sheet ───────── */
let longest = null;
function ensureSheet() {
  if ($('xStatsS')) return;
  // before the toast, so a toast shown over the sheet moves out of its way on phones (index.html: .scrim.show ~ .toast)
  const tst = $('toast');
  (tst || document.body).insertAdjacentHTML(tst ? 'beforebegin' : 'beforeend', `<div class="scrim" id="xStatsS"><div class="sheet x-st-sheet" role="dialog" aria-labelledby="xStatsT"><header><h2 id="xStatsT">Writing statistics</h2><button class="x" data-close aria-label="Close">×</button></header><div class="body" id="xStatsB"></div></div></div>`);
  const s = $('xStatsS');
  s.addEventListener('mousedown', e => { if (e.target === s || e.target.closest('[data-close]')) { e.preventDefault(); A.closeSheets(); } });
  s.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const k = b.dataset.act;
    if (k === 'goal') setGoal(true);
    else if (k === 'clear') { clearGoal(); s.querySelector('[data-act=goal]')?.focus(); }
    else if (k === 'longest' && longest) jumpTo(longest.a, longest.b);
  });
}
function jumpTo(a, b) {
  A.closeSheets(false);
  A.jumpToLine(A.lineOf(a));
  ta.setSelectionRange(a, b); A.revealPos(a); A.markActive(true); paint();
}
const row = (k, v, extra = '') => `<dt>${k}</dt><dd${extra}>${v}</dd>`;
function drawSheet() {
  // the typeset figures (headings, pages…) can trail the text by a moment: the render that is on its way redraws
  // the sheet (onChrome), which is far cheaper than typesetting a long document again here
  const s = compute(); longest = s.longest;
  const had = document.activeElement && document.activeElement.closest && document.activeElement.closest('#xStatsB [data-act]');
  const hadAct = had ? had.dataset.act : '';
  const goal = getGoal(state.id), todayN = trackToday(state.id, s.words);
  const pct = goal ? Math.min(100, s.words / goal * 100) : 0;
  const goalHTML = goal
    ? `<div class="x-st-goal"><p class="x-st-big"><strong>${fmt(s.words)}</strong> of ${fmt(goal)} words</p>
       <div class="x-st-meter${s.words >= goal ? ' done' : ''}" role="progressbar" aria-label="Word goal" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(s.words, goal)}" aria-valuetext="${fmt(s.words)} of ${fmt(goal)} words"><i style="width:${pct.toFixed(1)}%"></i></div>
       <p class="note">${s.words >= goal ? `Goal reached${s.words > goal ? `, ${plural(s.words - goal, 'word', 'words')} over` : ''}.` : `${plural(goal - s.words, 'word', 'words')} to go.`} ${plural(todayN, 'word', 'words')} added today.</p>
       <div class="row"><button class="tb" data-act="goal">Change the goal</button><button class="tb" data-act="clear">Clear the goal</button></div></div>`
    : `<div class="x-st-goal"><p class="note">${plural(todayN, 'word', 'words')} added today. Set a goal to see your progress in the status bar.</p>
       <div class="row"><button class="tb" data-act="goal">Set a word goal</button></div></div>`;
  const lg = s.longest;
  const lgText = lg ? esc(ta.value.slice(lg.a, lg.b).replace(/\s+/g, ' ').slice(0, 140)) + (lg.b - lg.a > 140 ? '…' : '') : '';
  $('xStatsB').innerHTML = goalHTML + `
    <h3 class="x-st-h">Text</h3><dl class="x-st-dl">
      ${row('Words', fmt(s.words))}
      ${row('Characters', fmt(s.charsWith))}
      ${row('Characters without spaces', fmt(s.charsWithout))}
      ${row('Sentences', fmt(s.sentences))}
      ${row('Paragraphs', fmt(s.paras))}
      ${row('Average sentence', s.sentences ? `${s.asl.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${Math.round(s.asl * 10) === 10 ? 'word' : 'words'}` : '–')}
    </dl>
    ${lg ? `<button class="x-st-long" data-act="longest"><span class="x-st-lk">Longest sentence, ${plural(lg.words, 'word', 'words')}. Select it in the text</span><span class="x-st-lq" dir="auto">${lgText}</span></button>` : ''}
    <h3 class="x-st-h">Document</h3><dl class="x-st-dl">
      ${row('Headings', fmt(s.heads))}
      ${row('Figures', fmt(s.figs))}
      ${row('Tables', fmt(s.tbls))}
      ${row('Equations', `${fmt(s.display)} displayed, ${fmt(s.inlineMath)} in text`)}
      ${row('Citations', `${plural(s.cited, 'source', 'sources')} cited, ${fmt(s.refs)} in the references`)}
      ${row('Footnotes', fmt(s.notes))}
      ${row('Pages', fmt(s.pages))}
    </dl>
    <h3 class="x-st-h">Time</h3><dl class="x-st-dl">
      ${row('Reading', dur(s.words, 230))}
      ${row('Speaking', dur(s.words, 140))}
    </dl>
    <h3 class="x-st-h">Readability</h3>
    ${s.fre == null ? '<p class="note">Write a few more sentences of English text to see an estimate.</p>' : `<dl class="x-st-dl">
      ${row('Flesch reading ease', `${Math.round(s.fre)}, ${ease(s.fre)}`)}
      ${row('Flesch–Kincaid grade', grade(s.fkg))}
    </dl><p class="note x-st-foot">Estimates for English text, from sentence and word length. Reading and speaking times assume 230 and 140 words a minute.</p>`}`;
  // a redraw while the sheet is open keeps keyboard focus on the same button
  if (hadAct) $('xStatsB').querySelector(`[data-act="${hadAct}"]`)?.focus({ preventScroll: true });
}
function openStats() {
  if (!state.id || A.mode !== 'ed') return;
  ensureSheet(); total = Lib.words(ta.value); drawSheet();
  A.openSheet('xStatsS', '[data-act]');
}

/* ───────── styles ───────── */
document.head.insertAdjacentHTML('beforeend', `<style id="x-stats-css">
footer.st #stWords.x-st{display:inline-flex;align-items:center;gap:8px;margin:0 -8px;font-variant-numeric:tabular-nums;flex:none}
/* a crowded bar (tablets) shortens the line and column instead of running the goal bar into the count */
footer.st #stPos{overflow:hidden;text-overflow:ellipsis}
.x-st-bar{display:inline-block;width:44px;height:4px;border-radius:2px;background:var(--rule);overflow:hidden;flex:none}
.x-st-bar i,.x-st-meter i{display:block;height:100%;background:var(--focus);border-radius:inherit;transition:width .2s}
.x-st-bar.done i,.x-st-meter.done i{background:var(--h-cmd)}
.x-st-sheet{width:min(520px,100%)}
.x-st-goal{padding-bottom:4px}
.x-st-goal .row{margin-top:0}
.x-st-big{margin:0 0 8px;font-size:15px;font-variant-numeric:tabular-nums}
.x-st-big strong{font-size:22px;font-weight:600}
.x-st-meter{height:8px;border-radius:4px;background:var(--rule);overflow:hidden;margin:0 0 10px}
.x-st-goal .note{margin-bottom:12px}
.x-st-h{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin:22px 0 6px}
.x-st-dl{display:grid;grid-template-columns:minmax(0,1fr) auto;margin:0;font-size:14px}
.x-st-dl dt,.x-st-dl dd{padding:7px 0;border-bottom:1px solid var(--rule);margin:0}
.x-st-dl dt{color:var(--mute);padding-right:12px}
.x-st-dl dd{text-align:right;font-variant-numeric:tabular-nums;color:var(--ink)}
.x-st-long{display:block;width:100%;text-align:left;margin:10px 0 0;padding:10px 12px;border:1px solid var(--line);border-radius:9px;background:var(--pane);color:var(--ink);font:inherit}
.x-st-long:hover{background:var(--soft)}
.x-st-lk{display:block;font-size:12.5px;color:var(--mute);margin-bottom:4px}
.x-st-lq{display:block;font-size:13.5px;line-height:1.5;overflow-wrap:anywhere;text-align:start}
.x-st-foot{margin-top:10px;font-size:13px}
.x-st-note{margin-bottom:12px}
@media (max-width:760px){.x-st-bar{width:28px}}
@media (pointer:coarse){.x-st-long{min-height:44px}}
</style>`);

/* ───────── wiring ───────── */
A.on('chrome', onChrome);
A.on('open', () => { clearTimeout(selT); });
A.on('start', () => { statusBtn(); if (state.id && A.R) onChrome(); });
document.addEventListener('selectionchange', onSel);
['select', 'keyup', 'mouseup', 'touchend', 'focus', 'blur'].forEach(ev => ta.addEventListener(ev, onSel));
statusBtn();

A.commands(({ inDoc }) => inDoc ? [
  ['Writing statistics', 'View', openStats, '', 'word count words characters sentences readability reading time speaking time pages stats'],
  [state.id && getGoal(state.id) ? 'Change the word goal' : 'Set a word goal', 'Edit', () => setGoal(false), '', 'word count target goal progress'],
  ...(state.id && getGoal(state.id) ? [['Clear the word goal', 'Edit', () => clearGoal(), '', 'word count target goal remove']] : []),
] : []);
})();
