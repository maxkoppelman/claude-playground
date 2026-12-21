/* Galley feature module: prefs (see window.GalleyApp in js/app.js).
   Preferences for this browser (editor text, writing aids, interface) and focus mode.
   Each preference is kept as localStorage 'galley.pref.<name>' and applied as a data-x-* attribute on <html>,
   so the CSS below takes effect before the first paint. The editor is a transparent textarea (#ta) over a
   highlight layer (#hl) and a hidden #mirror that places the suggestion lists: every rule that changes the
   text's metrics targets `#edw .src`, which all three share, so the text and the caret never drift apart. */
(() => {
const A = window.GalleyApp; if (!A) return;
const { store, $ } = A.G;
const ta = A.ta;
const KEY = n => 'galley.pref.' + n;
// regular weight only: the highlight never switches weight or style in a proportional face (see the CSS)
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible&display=swap';
const FOCUS_KEY = A.MOD === '⌘' ? '⌘⇧.' : 'Ctrl+Shift+.';

/* name: [default, [[value, label], …]] — the order here is the order of the buttons */
const P = {
  edsize: ['m', [['s', 'Small'], ['m', 'Default'], ['l', 'Large'], ['xl', 'Larger']]],
  edfont: ['mono', [['mono', 'Monospace'], ['sans', 'Sans'], ['serif', 'Serif'], ['legible', 'Hyperlegible']]],
  edspacing: ['normal', [['compact', 'Compact'], ['normal', 'Default'], ['relaxed', 'Relaxed']]],
  measure: ['full', [['full', 'Full width'], ['80', '80 characters'], ['66', '66 characters']]],
  spell: ['1', [['1', 'On'], ['0', 'Off']]],
  suggest: ['1', [['1', 'On'], ['0', 'Off']]],
  autopair: ['1', [['1', 'On'], ['0', 'Off']]],
  typewriter: ['0', [['1', 'On'], ['0', 'Off']]],
  uisize: ['default', [['default', 'Default'], ['large', 'Larger']]],
  motion: ['system', [['system', 'As the system'], ['reduce', 'Reduced']]],
};
const get = n => { const v = store.get(KEY(n)); return P[n][1].some(o => o[0] === v) ? v : P[n][0]; };
const set = (n, v) => { store.set(KEY(n), v); apply(n); };

/* ───────── styles ───────── */
const css = `
:root{--x-ed-base:14px;--x-ed-scale:1;--x-padl:30px;--x-padr:28px}
@media (max-width:760px){:root{--x-ed-base:13.5px;--x-padl:16px;--x-padr:16px}}
@media (pointer:coarse){:root{--x-ed-base:16px}}
:root[data-x-edsize=s]{--x-ed-scale:.9}:root[data-x-edsize=l]{--x-ed-scale:1.15}:root[data-x-edsize=xl]{--x-ed-scale:1.3}
:root[data-x-edsize] #edw .src{font-size:calc(var(--x-ed-base) * var(--x-ed-scale))}
/* below 16px, phones zoom the page when the editor takes focus */
@media (pointer:coarse){:root[data-x-edsize] #edw .src{font-size:max(16px,calc(var(--x-ed-base) * var(--x-ed-scale)))}}
:root[data-x-edfont=sans] #edw .src{font-family:"Source Sans 3",var(--ui)}
:root[data-x-edfont=serif] #edw .src{font-family:"Source Serif 4",Georgia,serif}
:root[data-x-edfont=legible] #edw .src{font-family:"Atkinson Hyperlegible","Source Sans 3",var(--ui)}
/* proportional faces: bold and italic glyphs are wider, and kerning differs across the highlight's spans, so
   the highlight keeps every glyph at its plain width and marks emphasis with a stroke instead */
:root[data-x-edfont]:not([data-x-edfont=mono]) #edw .src{font-kerning:none;font-feature-settings:"kern" 0,"liga" 0,"calt" 0;font-synthesis:none}
:root[data-x-edfont]:not([data-x-edfont=mono]) #hl *{font-weight:inherit!important;font-style:inherit!important}
:root[data-x-edfont]:not([data-x-edfont=mono]) #hl :is(.hh,.b,.env){-webkit-text-stroke:.035em currentColor}
:root[data-x-edspacing=compact] #edw .src{line-height:1.5}
:root[data-x-edspacing=relaxed] #edw .src{line-height:2}
:root[data-x-measure="80"]{--x-measure:80ch}:root[data-x-measure="66"]{--x-measure:66ch}
/* half a character of slack: a line of exactly the measure must fit in all three layers, never just in some */
:root[data-x-measure] #edw .src,body.x-focus[data-mode=ed] #edw .src{padding-left:max(var(--x-padl),calc((100% - var(--x-measure,72ch) - .5ch) / 2));padding-right:max(var(--x-padr),calc((100% - var(--x-measure,72ch) - .5ch) / 2))}
:root[data-x-typewriter] #edw .src{padding-bottom:60vh}
:root[data-x-uisize=large] :is(header.top,footer.st,.tools,.find,#rail,.lside,.lmain,.sheet){zoom:1.15}
/* zoom scales viewport units too: keep a centred sheet's height inside the window (phones size theirs by percent) */
@media (min-width:601px){:root[data-x-uisize=large] .sheet{max-height:calc(84vh / 1.15);max-height:calc(min(84vh,84dvh) / 1.15)}}
:root[data-x-motion=reduce] *,:root[data-x-motion=reduce] *::before,:root[data-x-motion=reduce] *::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}

/* focus mode: the source alone, centred */
body.x-focus[data-mode=ed]>header.top,body.x-focus[data-mode=ed]>footer.st,body.x-focus[data-mode=ed] #rail,body.x-focus[data-mode=ed] #proofp,body.x-focus[data-mode=ed] #tools{display:none!important}
body.x-focus[data-mode=ed] #work{grid-row:1 / -1;grid-template-columns:0 minmax(0,1fr) 0!important}
body.x-focus[data-mode=ed] #editp{display:flex!important;border-right:0}
body.x-focus[data-mode=ed] #edw .src{padding-top:56px}
#xFocusExit{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));right:max(14px,env(safe-area-inset-right,0px));z-index:36;opacity:.4;display:none}
body.x-focus[data-mode=ed] #xFocusExit{display:inline-flex}
#xFocusExit:hover,#xFocusExit:focus-visible{opacity:1}
@media (hover:none){#xFocusExit{opacity:.85}}

/* the library's Preferences button: link-like on a computer, a pill like its neighbours on a phone */
@media (min-width:761px){.lfoot #xPrefLib{border-color:transparent;background:none;color:var(--mute);font-weight:400;min-height:32px;margin-top:-2px}.lfoot #xPrefLib:hover{background:var(--soft);color:var(--ink)}}
@media (min-width:761px) and (pointer:coarse){.lfoot #xPrefLib{min-height:44px}}

/* the preferences sheet */
#xPrefS .set{grid-template-columns:150px minmax(0,1fr);gap:12px 16px}
#xPrefS .set h3{grid-column:1 / -1;margin:14px 0 -2px;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--mute)}
#xPrefS .set h3:first-child{margin-top:0}
#xPrefS .set .xl{font-size:14px;color:var(--mute)}
#xPrefS .row{justify-content:flex-start;margin-top:22px}
@media (max-width:600px){#xPrefS .set{grid-template-columns:minmax(0,1fr);gap:6px}#xPrefS .set .xl{margin-top:10px}#xPrefS .set h3{margin-top:18px}#xPrefS .set h3:first-child{margin-top:4px}}
`;
const st = document.createElement('style'); st.id = 'x-prefs-css'; st.textContent = css; document.head.appendChild(st);

/* ───────── applying ───────── */
const root = document.documentElement;
const ATTR = { edsize: 'xEdsize', edfont: 'xEdfont', edspacing: 'xEdspacing', measure: 'xMeasure', typewriter: 'xTypewriter', uisize: 'xUisize', motion: 'xMotion' };
let fontAsked = false;   // the person chose Hyperlegible just now, so a failed load is worth a word
function loadLegible() {
  if (document.getElementById('x-prefs-font')) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.id = 'x-prefs-font'; l.href = FONT_URL;
  const failed = () => { if (fontAsked) A.toast('Atkinson Hyperlegible didn’t load, so the editor uses a similar typeface until it can load.', 5000); fontAsked = false; };
  l.onerror = failed;
  l.onload = () => {
    if (!document.fonts || !document.fonts.load) return refresh();
    document.fonts.load('400 16px "Atkinson Hyperlegible"').then(f => { if (!f.length) failed(); fontAsked = false; refresh(); }, failed);
  };
  document.head.appendChild(l);
}
function apply(n) {
  const names = n ? [n] : Object.keys(P);
  for (const k of names) {
    const v = get(k);
    if (ATTR[k]) { const on = v !== P[k][0]; if (on) root.dataset[ATTR[k]] = v; else delete root.dataset[ATTR[k]]; }
    if (k === 'edfont' && v === 'legible') loadLegible();
    if (k === 'spell') ta.spellcheck = v === '1';
  }
  if (!n || ['edsize', 'edfont', 'edspacing', 'measure', 'typewriter', 'uisize'].includes(n)) refresh();
}
// the maths preview sits where the caret was: after the text moves it would float over the wrong line
const hideSlip = () => { const s = $('slip'); if (s) s.classList.remove('show'); };
/* the text moved: forget the caret's cached place, redraw the highlight and keep the caret in view */
function refresh() {
  if (A.resetCaret) A.resetCaret(); else { const m = $('mirror'); if (m) m.dataset.v = ''; }
  if (A.closePop) A.closePop();
  hideSlip();
  A.computeLines(); A.paintHL();
  if (A.mode === 'ed' && A.state.id) requestAnimationFrame(() => { A.resetCaret && A.resetCaret(); A.hl.scrollTop = ta.scrollTop; if (document.activeElement === ta) A.revealPos(ta.selectionStart); });
}
/* Reduce motion on top of the system setting: the CSS above stops transitions, and code that asks
   matchMedia('(prefers-reduced-motion: reduce)') (app.js scrolls the pages smoothly otherwise) hears yes. */
const mm = window.matchMedia.bind(window);
window.matchMedia = q => mm(typeof q === 'string' && get('motion') === 'reduce'
  ? q.replace(/\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/gi, '(min-width:0px)').replace(/\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/gi, '(max-width:0px) and (min-width:1px)').replace(/\(\s*prefers-reduced-motion\s*\)/gi, '(min-width:0px)')
  : q);

apply();
if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => { A.resetCaret && A.resetCaret(); });
// another tab changed a preference
addEventListener('storage', e => { if (e.key && e.key.startsWith('galley.pref.') && P[e.key.slice(12)]) { apply(e.key.slice(12)); if (sheetOpen()) draw(); } });

/* ───────── typewriter scrolling: keep the caret's line near the middle of the editor ───────── */
let twRaf = 0;
function typewrite() {
  if (get('typewriter') !== '1' || document.activeElement !== ta || A.mode !== 'ed') return;
  cancelAnimationFrame(twRaf);
  twRaf = requestAnimationFrame(() => {
    if (ta.selectionStart !== ta.selectionEnd && ta.selectionDirection === 'backward') return;
    const c = A.caretXY(ta.selectionEnd); const d = c.y - (ta.clientHeight - c.h) / 2;
    if (Math.abs(d) > 2) { ta.scrollTop += d; A.hl.scrollTop = ta.scrollTop; }
  });
}
A.on('input', typewrite);
ta.addEventListener('keydown', e => { if (/^(Arrow(Up|Down)|Page(Up|Down)|Enter|Backspace|Delete|Home|End)$/.test(e.key) || (e.key.length === 1 && !e.metaKey && !e.ctrlKey)) typewrite(); });

/* ───────── the sheet ───────── */
const ROWS = [
  ['Editor text'],
  ['edsize', 'Text size'],
  ['edfont', 'Typeface', 'Hyperlegible is Atkinson Hyperlegible, made for readers with low vision. It loads from Google Fonts.'],
  ['edspacing', 'Line spacing'],
  ['measure', 'Line length', 'Limits how wide the source column gets, and centres it.'],
  ['Writing'],
  ['spell', 'Spell check'],
  ['suggest', 'Suggestions', 'The lists that open after /, \\, @ and [@.'],
  ['autopair', 'Close brackets', 'Typing (, [, { or $ adds the closing one. Quotes pair only in code blocks.'],
  ['typewriter', 'Typewriter scrolling', 'Keeps the line you’re typing in the middle of the editor.'],
  ['Interface'],
  ['theme', 'Appearance'],
  ['uisize', 'Interface text'],
  ['motion', 'Motion'],
];
const THEMES = [['', 'System'], ['light', 'Light'], ['dark', 'Dark']];
const esc = A.G.esc;
const scrim = document.createElement('div');
scrim.className = 'scrim'; scrim.id = 'xPrefS';
scrim.innerHTML = `<div class="sheet" role="dialog" aria-labelledby="xPrefT"><header><h2 id="xPrefT">Preferences</h2><button class="x" data-close aria-label="Close">×</button></header><div class="body">
<p class="note">Preferences apply to every document in this browser. To change how a document’s pages look, use Page setup.</p>
<div class="set" id="xPrefForm"></div>
<div class="row"><button class="tb" id="xPrefReset">Restore defaults</button></div>
</div></div>`;
// before the toast, so a toast shown over the sheet moves out of its way on phones (index.html: .scrim.show ~ .toast)
document.body.insertBefore(scrim, $('toast'));
const form = scrim.querySelector('#xPrefForm');
const sheetOpen = () => scrim.classList.contains('show');
function cur(name) { return name === 'theme' ? (store.get('galley.theme') || '') : get(name); }
function draw() {
  form.innerHTML = ROWS.map(([name, label, hint]) => {
    if (!label) return `<h3>${esc(name)}</h3>`;
    const opts = name === 'theme' ? THEMES : P[name][1];
    const hid = hint ? ` aria-describedby="xph-${name}"` : '';
    return `<span class="xl" id="xpl-${name}">${esc(label)}</span><div class="seg" role="group" aria-labelledby="xpl-${name}"${hid}>${opts.map(([v, t]) => `<button type="button" data-p="${name}" data-v="${esc(v)}" aria-pressed="${v === cur(name)}">${esc(t)}</button>`).join('')}</div>`
      + (hint ? `<p class="sethint" id="xph-${name}">${esc(hint)}</p>` : '');
  }).join('');
}
function choose(name, v) {
  if (name === 'theme') A.setTheme(v);
  else { if (name === 'edfont' && v === 'legible') fontAsked = true; set(name, v); }
  form.querySelectorAll(`button[data-p="${name}"]`).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
}
form.addEventListener('click', e => { const b = e.target.closest('button[data-p]'); if (b) choose(b.dataset.p, b.dataset.v); });
scrim.addEventListener('mousedown', e => { if (e.target === scrim || e.target.closest('[data-close]')) A.closeSheets(); });
scrim.querySelector('#xPrefReset').addEventListener('click', () => {
  for (const n of Object.keys(P)) store.set(KEY(n), P[n][0]);
  A.setTheme(''); apply(); draw();
  scrim.querySelector('#xPrefReset').focus();
  A.toast('Preferences are back to their defaults.');
});
function openPrefs() { draw(); A.openSheet('xPrefS', '#xPrefForm [aria-pressed=true]'); }

/* ───────── focus mode ───────── */
const exitBtn = document.createElement('button');
exitBtn.className = 'tb'; exitBtn.id = 'xFocusExit'; exitBtn.type = 'button'; exitBtn.textContent = 'Leave focus mode';
exitBtn.title = `Leave focus mode (Esc or ${FOCUS_KEY})`;
exitBtn.addEventListener('click', () => setFocus(false));
document.body.appendChild(exitBtn);
const inFocus = () => document.body.classList.contains('x-focus');
function setFocus(on) {
  if (on && A.mode !== 'ed') return;
  if (on === inFocus()) return;
  const p = ta.selectionStart;
  document.body.classList.toggle('x-focus', on);
  A.resetCaret && A.resetCaret(); A.closePop && A.closePop(); hideSlip();
  // the 'Focus mode is on' note is stale once it's off
  const t = $('toast'); if (!on && t && t.classList.contains('show') && t.textContent.startsWith('Focus mode is on')) { clearTimeout(A.toast.t); t.classList.remove('show'); }
  requestAnimationFrame(() => {
    A.resetCaret && A.resetCaret(); A.hl.scrollTop = ta.scrollTop;
    if (A.mode === 'ed') { ta.focus({ preventScroll: true }); A.revealPos(p); }
    if (!on) A.applyZoom();
  });
  if (on) A.toast(matchMedia('(hover:none)').matches ? 'Focus mode is on. Tap Leave focus mode to come back.' : `Focus mode is on. Press Esc or ${FOCUS_KEY} to leave.`, 3500);
}
A.on('library', () => document.body.classList.remove('x-focus'));
// Escape leaves focus mode, unless it was closing something else first (a sheet, the find bar, a list or a menu)
let escBusy = false;
addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const menu = $('cardMenu');
  escBusy = !!document.querySelector('.scrim.show') || !$('findBar').hidden || $('pop').classList.contains('show') || $('slip').classList.contains('show') || (menu && !menu.hidden) || e.isComposing || e.target === $('titleIn');
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && inFocus() && !escBusy && !e.defaultPrevented) { e.preventDefault(); setFocus(false); return; }
  // Cmd+Shift+. (Ctrl+Shift+. elsewhere): by key code, or by key, since Shift+. types > on most layouts
  if (A.modKey(e) && e.shiftKey && !e.altKey && (e.code === 'Period' || e.key === '.' || e.key === '>') && A.mode === 'ed' && !document.querySelector('.scrim.show')) { e.preventDefault(); setFocus(!inFocus()); }
});

/* ───────── ways in ───────── */
const addAfter = (refId, el) => { const r = $(refId); if (r) r.after(el); };
const libBtn = document.createElement('button'); libBtn.className = 'tb wide'; libBtn.id = 'xPrefLib'; libBtn.type = 'button'; libBtn.textContent = 'Preferences';
// last in the library's sidebar foot, quieter than the backup buttons above it (they act on documents; this doesn't)
libBtn.addEventListener('click', openPrefs); { const f = document.querySelector('#lib .lfoot'); if (f) f.appendChild(libBtn); else addAfter('restoreBtn', libBtn); }
// hidden on phones like its neighbours (the status bar has no room there): Preferences is in the ⋯ commands
const stBtn = document.createElement('button'); stBtn.id = 'xPrefSt'; stBtn.className = 'hide-s'; stBtn.type = 'button'; stBtn.textContent = 'Preferences';
stBtn.addEventListener('click', openPrefs); addAfter('stHist', stBtn);

const STEPS = P.edsize[1].map(o => o[0]);
const bump = d => { const i = STEPS.indexOf(get('edsize')); const j = Math.max(0, Math.min(STEPS.length - 1, i + d)); if (i === j) return A.toast(d > 0 ? 'The editor text is already at its largest.' : 'The editor text is already at its smallest.'); set('edsize', STEPS[j]); A.toast(`Editor text size: ${P.edsize[1][j][1].toLowerCase()}.`); };
const flip = (n, on, off) => { const v = get(n) === '1' ? '0' : '1'; set(n, v); A.toast(v === '1' ? on : off); };
A.commands(({ inDoc }) => [
  ['Preferences', 'View', openPrefs, undefined, 'settings options font size typeface text spacing spell check suggestions brackets typewriter motion accessibility theme'],
  ...(inDoc ? [
    [inFocus() ? 'Leave focus mode' : 'Focus mode', 'View', () => setFocus(!inFocus()), FOCUS_KEY, 'distraction free zen writing fullscreen'],
    ['Make editor text larger', 'View', () => bump(1), undefined, 'font size bigger zoom'],
    ['Make editor text smaller', 'View', () => bump(-1), undefined, 'font size zoom'],
    [get('typewriter') === '1' ? 'Turn off typewriter scrolling' : 'Turn on typewriter scrolling', 'View', () => flip('typewriter', 'Typewriter scrolling is on.', 'Typewriter scrolling is off.')],
    [get('spell') === '1' ? 'Turn off spell check' : 'Turn on spell check', 'Edit', () => flip('spell', 'Spell check is on.', 'Spell check is off.'), undefined, 'spelling spellcheck'],
    [get('suggest') === '0' ? 'Turn on suggestions' : 'Turn off suggestions', 'Edit', () => flip('suggest', 'Suggestions are on.', 'Suggestions are off.'), undefined, 'autocomplete completion popup'],
  ] : []),
]);

window.GalleyPrefs = { get, set, open: openPrefs, focus: setFocus, get focused() { return inFocus(); } };
})();
