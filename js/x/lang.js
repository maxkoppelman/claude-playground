/* Galley feature module: lang (see window.GalleyApp in js/app.js).
   Document language: the palette command "Document language…" and the "More…" button of Page setup's
   Language row open a small picker that writes lang: into the front matter. Core (Galley.langOf) does
   the rest: translated fixed words, quotation marks, dates, hyphenation, and right-to-left pages. */
(() => {
'use strict';
const A = window.GalleyApp, G = window.Galley;
if (!A || !G || !G.LANGS) return;
const esc = G.esc;

/* the languages offered, in the order shown: English first, then by English name */
const LIST = Object.keys(G.LANGS).map(code => ({ code, name: G.LANGS[code].name, en: G.LANGS[code].en, rtl: !!G.LANGS[code].rtl }))
  .sort((a, b) => a.code === 'en' ? -1 : b.code === 'en' ? 1 : a.en.localeCompare(b.en));
const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const current = () => (A.R && G.langOf(A.R.doc.meta)) || null;

/* ───────── styles ───────── */
const css = document.createElement('style'); css.id = 'x-lang-css';
css.textContent = `
#langS .sheet{width:min(460px,100%)}
#langS .body{display:flex;flex-direction:column;gap:12px;min-height:0}
#langQ{height:var(--tap);border:1px solid var(--rule);border-radius:9px;padding:0 12px;background:var(--soft);color:var(--ink);font-size:15px;width:100%}
#langQ:focus-visible{outline:2px solid var(--pencil);outline-offset:1px}
#langL{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px;overflow:auto;min-height:0;max-height:min(52vh,420px)}
#langL button{display:flex;align-items:baseline;gap:10px;width:100%;min-height:var(--tap);padding:6px 10px;border:0;border-radius:8px;background:none;color:var(--ink);font-size:14.5px;text-align:start}
#langL button:hover{background:var(--soft)}
#langL button:focus-visible{outline:2px solid var(--pencil);outline-offset:-2px}
#langL button[aria-current=true]{background:var(--soft);font-weight:600}
#langL .le{color:var(--mute);font-size:13px;flex:1;min-width:0}
#langL .lc{color:var(--mute);font:12px var(--mono);flex:none}
#langS .note{margin:0;font-size:13px}
`;
document.head.appendChild(css);

/* ───────── the picker sheet ───────── */
const scrim = document.createElement('div');
scrim.className = 'scrim'; scrim.id = 'langS';
scrim.innerHTML = `<div class="sheet" role="dialog" aria-labelledby="langT"><header><h2 id="langT">Document language</h2><button class="x" data-close aria-label="Close">×</button></header>
<div class="body"><input id="langQ" type="search" placeholder="Search languages" aria-label="Search languages" aria-controls="langL" autocomplete="off" spellcheck="false">
<ul id="langL" aria-label="Languages"></ul>
<p class="note" id="langN">Sets the words Galley prints (Contents, Figure, Proof…), quotation marks, dates and hyphenation. Arabic, Hebrew, Persian and Urdu pages run right to left.</p></div></div>`;
document.body.appendChild(scrim);
scrim.addEventListener('mousedown', e => { if (e.target === scrim || e.target.closest('[data-close]')) A.closeSheets(); });
const q = scrim.querySelector('#langQ'), ul = scrim.querySelector('#langL');

function draw() {
  const t = fold(q.value.trim()), cur = current(), curKey = cur ? cur.key || cur.tag : 'en';
  const rows = LIST.filter(l => !t || fold(l.name).includes(t) || fold(l.en).includes(t) || l.code.toLowerCase().startsWith(t));
  ul.innerHTML = rows.length
    ? rows.map(l => `<li><button type="button" data-code="${esc(l.code)}"${l.code === curKey ? ' aria-current="true"' : ''}><span lang="${esc(l.code)}"${l.rtl ? ' dir="rtl"' : ''}>${esc(l.name)}</span><span class="le">${l.en === l.name ? '' : esc(l.en)}</span><span class="lc">${esc(l.code)}</span></button></li>`).join('')
    : `<li class="empty">No language matches “${esc(q.value.trim())}”. You can still type any code, like ${esc('lang: eu')}, in the settings at the top of the document.</li>`;
}
let backToSetup = false;
function open(fromSetup) {
  if (!A.state.id) return;
  backToSetup = !!fromSetup;
  q.value = ''; draw();
  // from Page setup, whose sheet closes now: focus comes back to the Page setup button when the picker closes
  A.closeSheets(false);
  if (fromSetup) document.getElementById('stSetup')?.focus({ preventScroll: true });
  A.openSheet('langS', '#langQ');
}
function pick(code) {
  const l = G.LANGS[code]; if (!l) return;
  A.setMeta('lang', code); A.rerender(); A.closeSheets();
  A.toast(`Language set to ${l.en}.`);
  // picked from Page setup: back to it, on its Language row, to finish setting up the page
  if (backToSetup && A.openSetup) {
    backToSetup = false; A.openSetup();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const f = document.querySelector('#setForm button[data-k="lang"][aria-pressed=true]') || document.querySelector('#setForm button[data-k="lang"][data-v="more"]');
      f && f.focus({ preventScroll: false });
    }));
  }
}
q.addEventListener('input', draw);
q.addEventListener('keydown', e => {
  const btns = [...ul.querySelectorAll('button')];
  if (e.key === 'ArrowDown' && btns.length) { e.preventDefault(); btns[0].focus(); }
  else if (e.key === 'Enter' && btns.length) { e.preventDefault(); pick(btns[0].dataset.code); }
});
ul.addEventListener('click', e => { const b = e.target.closest('button[data-code]'); if (b) pick(b.dataset.code); });
ul.addEventListener('keydown', e => {
  const btns = [...ul.querySelectorAll('button')], i = btns.indexOf(document.activeElement); if (i < 0) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); btns[Math.min(i + 1, btns.length - 1)].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); (i ? btns[i - 1] : q).focus(); }
  else if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); }
  else if (e.key === 'End') { e.preventDefault(); btns[btns.length - 1].focus(); }
});

/* Page setup's Language row ends with a "More…" button (data-v="more"): open the picker instead of writing it */
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#setForm button[data-k="lang"][data-v="more"]');
  if (!b) return;
  e.preventDefault(); e.stopImmediatePropagation();
  open(true);
}, true);

A.commands(({ inDoc }) => inDoc ? [['Document language…', 'Layout', () => open(false), '', 'language lang locale translate rtl right to left arabic hebrew french german spanish japanese chinese babel']] : []);
})();
