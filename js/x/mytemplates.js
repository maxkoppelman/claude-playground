/* Galley feature module: mytemplates (see window.GalleyApp in js/app.js).
   1. The viewer's own templates. Save as a template (palette, or a document card's ⋯ menu) keeps a document's
      text and images as a library entry flagged template (js/library.js), so templates are stored and synced
      exactly where documents are, and go into backups. app.js draws them after the built-in templates with a
      "Yours" marker and a ⋯ menu (New document from it, Rename, Edit template, Delete template). This file
      redraws that row when they change, adds palette commands and marks the editor while a template is open.
   2. Selecting several documents and forms in the library: a Select toggle beside the sort buttons, a checkbox
      on each card, Shift-click for a range, Cmd/Ctrl+A for everything shown, Escape to leave. A bar acts on the
      selection: pin or unpin, add a tag, export as a .zip, move to the trash (with Undo); in the trash, restore
      or delete for good. */
(() => {
'use strict';
const A = window.GalleyApp, G = window.Galley;
if (!A || !G || !A.Lib) return;
const { Lib, state } = A;
const Forms = A.Forms || null;
const esc = G.esc;
const $ = id => document.getElementById(id);
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const isMac = A.IS_MAC;

/* ───────── styles ───────── */
const css = `
.ucard{position:relative}
.ucard .open{display:block;width:100%;border:0;background:none;padding:0;text-align:left;color:inherit;border-radius:6px}
.ucard:hover .mini,.ucard:focus-within .mini{transform:translateY(-3px);box-shadow:0 1px 0 rgba(0,0,0,.25),0 14px 30px rgba(0,0,0,.45)}
.ucard .lb{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ucard .utm{position:absolute;right:6px;bottom:8px;font:600 10.5px/1 var(--ui);letter-spacing:.02em;background:#1D3547;color:#fff;border-radius:4px;padding:3px 6px;pointer-events:none}
.ucard .more{position:absolute;top:4px;right:4px;width:var(--tap);height:var(--tap);border-radius:8px;border:0;background:rgba(255,255,255,.94);color:#152331;font-size:18px;line-height:1;opacity:0;box-shadow:0 1px 3px rgba(0,0,0,.2),0 0 0 1px rgba(21,35,49,.08)}
.ucard .more:hover{background:#fff}
.ucard:hover .more,.ucard .more:focus-visible,.ucard .more[aria-expanded=true]{opacity:1}
@media (hover:none){.ucard .more{opacity:1}}
.xchip{flex:none;max-width:min(14em,22vw);overflow:hidden;text-overflow:ellipsis;font-size:12px;font-weight:600;color:var(--mute);border:1px solid var(--line);border-radius:999px;padding:2px 9px;margin-left:4px;white-space:nowrap}
#xSelBtn{margin-left:auto}
.lmain #xSelBtn[aria-pressed=true]{background:#fff;color:#152331;border-color:#fff}
.xbar{position:sticky;top:-12px;z-index:3;display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 18px;padding:8px 10px;border-radius:12px;background:color-mix(in srgb,var(--desk) 82%,#000);border:1px solid rgba(255,255,255,.18);box-shadow:0 8px 24px rgba(0,0,0,.3)}
.xbar .xcount{font-weight:600;font-size:14px;margin:0 8px 0 4px;color:var(--desk-ink);min-width:9ch;font-variant-numeric:tabular-nums}
.xbar .xgap{flex:1 1 0}
.lmain .xbar .tb:disabled{opacity:.42;background:transparent;color:var(--desk-ink);border-color:rgba(255,255,255,.34)}
.lmain .xbar .tb.danger:not(:disabled){color:#FFB4AA;border-color:rgba(255,180,170,.5)}
.dcard .xck{position:absolute;top:4px;left:4px;z-index:2;width:var(--tap);height:var(--tap);display:grid;place-items:center;background:rgba(255,255,255,.94);border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.2),0 0 0 1px rgba(21,35,49,.08);cursor:pointer}
.dcard .xck input{width:18px;height:18px;margin:0;accent-color:#1C6FAE;color-scheme:light;cursor:pointer}
.dcard .xck:focus-within{outline:2px solid var(--desk-focus);outline-offset:2px}
.xsel-mode .dcard .more{display:none}
.xsel-mode .dcard .pin{left:48px}
.xsel-mode .dcard .mini:not(.pdfm){padding-top:calc(var(--tap) + 10px)}
.xsel-mode .dcard .open{cursor:pointer}
.dcard.xon .mini{outline:3px solid var(--desk-focus);outline-offset:3px}
.xundo{position:fixed;left:50%;bottom:calc(52px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:61;display:flex;align-items:center;gap:14px;background:var(--ink);color:var(--pane);padding:7px 8px 7px 18px;border-radius:10px;font-size:14px;box-shadow:0 10px 30px rgba(0,0,0,.25);max-width:calc(100vw - 32px);line-height:1.4}
.xundo button{border:1px solid color-mix(in srgb,var(--pane) 45%,transparent);background:transparent;color:var(--pane);border-radius:8px;min-height:var(--tap);padding:0 14px;font-weight:600;font-size:14px;flex:none}
.xundo button:hover{background:color-mix(in srgb,var(--pane) 14%,transparent)}
.xundo button:focus-visible{outline:2px solid var(--pencil);outline-offset:2px}
@media (max-width:600px){
 .xbar{gap:5px;padding:7px}
 .xbar .xcount{flex:1 0 100%;margin:0 2px 2px}
 .xbar .xgap{display:none}
 .xbar .tb{flex:1 1 auto}
 #xSelBtn{padding:0 12px}
}
@media (prefers-reduced-motion:reduce){.ucard .mini{transition:none}}
`;
const st = document.createElement('style'); st.id = 'x-mytemplates-css'; st.textContent = css; document.head.appendChild(st);

/* ───────── 1. the viewer's own templates ───────── */
const tplSig = () => JSON.stringify((Lib.templates ? Lib.templates() : []).map(e => [e.id, e.tname, e.title, e.look]));
let lastSig = tplSig();
function refreshTemplates() {
  const s = tplSig(); if (s === lastSig) return; lastSig = s;
  // keep keyboard focus where it was when the row is redrawn
  const f = document.activeElement, row = $('tplRow');
  const keep = f && row && row.contains(f) ? (f.dataset.menu ? `[data-menu="${CSS.escape(f.dataset.menu)}"]` : f.dataset.ut ? `[data-ut="${CSS.escape(f.dataset.ut)}"]` : null) : null;
  A.drawTemplates();
  if (keep) document.querySelector(keep)?.focus({ preventScroll: true });
}
Lib.onChange(w => { if (w === 'list' || (w && w.remoteDoc)) refreshTemplates(); });
addEventListener('storage', () => setTimeout(refreshTemplates, 0));

// the editor says when it's a template that's open, not a document
const chip = document.createElement('span'); chip.id = 'xTplChip'; chip.className = 'xchip'; chip.hidden = true; chip.textContent = 'Template';
$('titleIn')?.after(chip);
function markEditor() {
  const e = state.id ? Lib.entry(state.id) : null;
  chip.hidden = !(e && e.template && A.mode === 'ed');
  // the template's own name, when it isn't the document title shown beside it
  const nm = e && e.template ? String(e.tname || '').trim() : '';
  chip.textContent = nm && nm !== e.title ? `Template: ${nm}` : 'Template'; chip.title = nm ? `Template: ${nm}` : '';
  $('titleIn')?.setAttribute('aria-label', e && e.template ? 'Template’s document title' : 'Document title');
}
let tplMsg = '';
A.on('open', id => {
  markEditor();
  const e = Lib.entry(id);
  if (e && e.template) {
    const msg = tplMsg = `You’re editing the template “${e.tname || e.title}”. Documents you make from it later start from this.`;
    setTimeout(() => { if (A.mode === 'ed' && state.id === id) A.toast(msg, 5000); }, 60);
  }
});
// the note is about the editor: going back to the library takes it away
A.on('library', () => { markEditor(); const t = $('toast'); if (tplMsg && t && t.textContent === tplMsg) t.classList.remove('show'); tplMsg = ''; });
A.on('chrome', markEditor);

A.commands(({ inDoc, inLib }) => {
  const rows = [];
  const cur = inDoc && state.id ? Lib.entry(state.id) : null;
  if (cur && !cur.template) rows.push(['Save as a template', 'File', () => A.saveAsTemplate(state.id), undefined, 'my own template reuse custom']);
  if (cur && cur.template) rows.push(['New document from this template', 'File', () => { A.flushSave(); A.newFromTemplate(state.id); }, undefined, 'my own']);
  (Lib.templates ? Lib.templates() : []).forEach(e => rows.push([`New from your template: ${e.tname || e.title}`, 'File', () => A.newFromTemplate(e.id), undefined, 'my own custom']));
  if (inLib) rows.push([selOn ? 'Stop selecting' : 'Select documents', 'Edit', () => setMode(!selOn), undefined, 'select several multiple bulk choose pick']);
  return rows;
});

/* ───────── 2. select several documents ───────── */
let selOn = false, anchor = null;
const sel = new Set();
const grid = $('docGrid'), head = document.querySelector('#lib .docshead');
const lib = $('lib');

const selBtn = document.createElement('button');
selBtn.className = 'tb'; selBtn.id = 'xSelBtn'; selBtn.type = 'button'; selBtn.textContent = 'Select';
selBtn.setAttribute('aria-pressed', 'false'); selBtn.title = 'Select several documents to pin, tag, export or move to the trash together';
const seg = head && head.querySelector('.seg');
if (head) { if (seg) head.insertBefore(selBtn, seg); else head.appendChild(selBtn); }

const bar = document.createElement('div');
bar.className = 'xbar'; bar.id = 'xBar'; bar.hidden = true; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Selected items');
bar.innerHTML = `<span class="xcount" id="xCount" role="status" aria-live="polite">None selected</span>
<button class="tb" type="button" data-x="all">Select all</button>
<button class="tb" type="button" data-x="pin">Pin</button>
<button class="tb" type="button" data-x="tag">Add a tag</button>
<button class="tb" type="button" data-x="zip">Export as .zip</button>
<button class="tb" type="button" data-x="restore">Restore</button>
<button class="tb danger" type="button" data-x="trash">Move to the trash</button>
<button class="tb danger" type="button" data-x="purge">Delete for good</button>
<span class="xgap"></span>
<button class="tb" type="button" data-x="done">Done</button>`;
if (head) head.after(bar);

const inTrash = () => A.state.filter === 'trash';
const cards = () => [...grid.querySelectorAll('.dcard[data-id]')];
const visibleIds = () => cards().map(c => c.dataset.id);
const isFormId = id => !!(Forms && Forms.entry(id));
const entryOf = id => isFormId(id) ? Forms.entry(id) : Lib.entry(id);
const titleOf = id => { const e = entryOf(id); return e ? (e.template ? e.tname || e.title : e.title) : ''; };

function setMode(on) {
  if (on === selOn) return;
  selOn = on; sel.clear(); anchor = null;
  selBtn.setAttribute('aria-pressed', String(on));
  lib.classList.toggle('xsel-mode', on);
  bar.hidden = !on;
  decorate();
  if (on) { const first = grid.querySelector('.xck input'); (first || bar.querySelector('[data-x=done]')).focus({ preventScroll: true }); }
}
function decorate() {
  const ids = new Set(visibleIds());
  // a selection only ever holds what's shown
  [...sel].forEach(id => { if (!ids.has(id)) sel.delete(id); });
  cards().forEach(c => {
    const id = c.dataset.id, open = c.querySelector('.open');
    let ck = c.querySelector('.xck');
    if (!selOn) { if (ck) ck.remove(); c.classList.remove('xon'); if (open) { open.removeAttribute('tabindex'); open.removeAttribute('aria-hidden'); } return; }
    if (!ck) {
      ck = document.createElement('label'); ck.className = 'xck';
      ck.innerHTML = `<input type="checkbox" aria-label="Select ${esc(titleOf(id) || 'this item')}">`;
      c.prepend(ck);
    }
    ck.querySelector('input').checked = sel.has(id);
    c.classList.toggle('xon', sel.has(id));
    // while selecting, the checkbox is the one control on a card
    if (open) { open.tabIndex = -1; open.setAttribute('aria-hidden', 'true'); }
  });
  selBtn.hidden = !selOn && !ids.size;
  drawBar();
}
function drawBar() {
  if (!selOn) return;
  const ids = [...sel], docs = ids.filter(id => !isFormId(id)), forms = ids.length - docs.length, n = ids.length, trash = inTrash();
  $('xCount').textContent = n ? `${n.toLocaleString()} selected` : 'None selected';
  const b = k => bar.querySelector(`[data-x="${k}"]`);
  const shown = visibleIds().length;
  b('all').textContent = shown && n === shown ? 'Select none' : 'Select all';
  b('all').disabled = !shown;
  ['pin', 'tag', 'zip', 'trash'].forEach(k => { b(k).hidden = trash; });
  ['restore', 'purge'].forEach(k => { b(k).hidden = !trash; });
  const allPinned = n && ids.every(id => entryOf(id)?.pinned);
  b('pin').textContent = allPinned ? 'Unpin' : 'Pin';
  ['pin', 'zip', 'trash', 'restore', 'purge'].forEach(k => { b(k).disabled = !n; });
  // tags live in a document's text: PDF forms have none
  b('tag').disabled = !docs.length;
  b('tag').title = n && !docs.length ? 'PDF forms can’t have tags. Select a document to add a tag.' : forms && docs.length ? 'PDF forms in the selection are skipped: they can’t have tags.' : '';
}
function toggle(id, on, range) {
  const ids = visibleIds();
  if (range && anchor && ids.includes(anchor)) {
    const a = ids.indexOf(anchor), z = ids.indexOf(id);
    ids.slice(Math.min(a, z), Math.max(a, z) + 1).forEach(x => on ? sel.add(x) : sel.delete(x));
  } else if (on) sel.add(id); else sel.delete(id);
  anchor = id;
  decorate();
}
function selectAll() {
  const ids = visibleIds();
  if (ids.length && sel.size === ids.length) sel.clear(); else ids.forEach(id => sel.add(id));
  decorate();
}

// while selecting, a click anywhere on a card selects it instead of opening it (capture: before app.js sees it)
grid.addEventListener('click', e => {
  if (!selOn) return;
  const c = e.target.closest('.dcard[data-id]'); if (!c) return;
  e.stopPropagation();
  const id = c.dataset.id;
  const box = e.target.closest('.xck input');
  if (box) { toggle(id, box.checked, e.shiftKey); return; }   // the checkbox has already changed itself
  if (e.target.closest('.xck')) return;                        // the label: its click reaches the checkbox next
  e.preventDefault();
  toggle(id, !sel.has(id), e.shiftKey);
  c.querySelector('.xck input')?.focus({ preventScroll: true });
}, true);
grid.addEventListener('keydown', e => {
  if (!selOn) return;
  const box = e.target.closest && e.target.closest('.xck input'); if (!box) return;
  // arrow keys move between cards' checkboxes: left and right one card, up and down one row
  if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
    const all = [...grid.querySelectorAll('.xck input')], i = all.indexOf(box);
    let cols = 1; const top0 = all[0].getBoundingClientRect().top;
    while (cols < all.length && Math.abs(all[cols].getBoundingClientRect().top - top0) < 4) cols++;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (i >= 0) { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i + step))].focus(); }
  }
  if (e.key === 'Enter') { e.preventDefault(); box.click(); }
});
selBtn.addEventListener('click', () => setMode(!selOn));
document.addEventListener('keydown', e => {
  if (!selOn || A.mode !== 'lib' || document.querySelector('.scrim.show')) return;
  const menuOpen = !$('cardMenu')?.hidden;
  if (e.key === 'Escape' && !menuOpen && !e.defaultPrevented) {
    if (document.activeElement === $('libQ') && $('libQ').value) return;   // Escape clears the search first
    e.preventDefault(); setMode(false); selBtn.focus({ preventScroll: true }); return;
  }
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const ae = document.activeElement, typing = ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || (ae.tagName === 'INPUT' && ae.type !== 'checkbox'));
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' && !typing) {
    e.preventDefault(); const ids = visibleIds(); ids.forEach(id => sel.add(id)); decorate();
  }
});
// any redraw of the grid (a filter, a search, a change from another tab): checkboxes come back, selection is pruned
new MutationObserver(() => decorate()).observe(grid, { childList: true });
A.on('open', () => setMode(false));
A.on('library', () => decorate());
decorate();

/* actions */
bar.addEventListener('click', async e => {
  const b = e.target.closest('[data-x]'); if (!b || b.disabled) return;
  const k = b.dataset.x, ids = [...sel];
  if (k === 'done') { setMode(false); selBtn.focus({ preventScroll: true }); return; }
  if (k === 'all') return selectAll();
  if (!ids.length) return;
  if (k === 'pin') return pinAll(ids);
  if (k === 'tag') return tagAll(ids);
  if (k === 'zip') return zipAll(ids, b);
  if (k === 'trash') return trashAll(ids);
  if (k === 'restore') return restoreAll(ids);
  if (k === 'purge') return purgeAll(ids);
});

function pinAll(ids) {
  const on = !ids.every(id => entryOf(id)?.pinned);
  ids.forEach(id => { if (isFormId(id)) Forms.pin(id, on); else Lib.pin(id, on); });
  A.toast(on ? `Pinned ${plural(ids.length, 'item', 'items')}.` : `Unpinned ${plural(ids.length, 'item', 'items')}.`);
  decorate();
}

/* Tags are kept in the front matter, as `tags:` (or `keywords:`, which the library also reads). The new tag goes
   into whichever list is there, in its own style: an inline list, a [bracketed] list or a YAML list. */
function fmEnd(lines) {
  if (!/^---\s*$/.test(lines[0] || '')) return -1;
  let k = 1; while (k < lines.length && !lines[k].trim()) k++;
  if (k >= lines.length || !/^[A-Za-z][\w-]*:(\s|$)/.test(lines[k])) return -1;
  for (let j = k; j < lines.length; j++) if (/^(---|\.\.\.)\s*$/.test(lines[j])) return j;
  return -1;
}
function addTag(src, tag) {
  const lines = src.split('\n'); const end = fmEnd(lines);
  if (end < 0) return `---\ntags: ${tag}\n---\n\n` + src;
  const find = key => { for (let k = 1; k < end; k++) if (new RegExp(`^${key}:(\\s|$)`, 'i').test(lines[k])) return k; return -1; };
  let at = find('tags'); if (at < 0) at = find('keywords');
  if (at < 0) { lines.splice(end, 0, `tags: ${tag}`); return lines.join('\n'); }
  const m = lines[at].match(/^([A-Za-z][\w-]*:)\s*(.*?)\s*$/); const val = m[2];
  if (!val || /^[|>][-+]?$/.test(val)) {
    // a YAML list (or folded text) on the lines below
    let last = at; while (last + 1 < end && /^\s+\S|^\s*-\s/.test(lines[last + 1])) last++;
    const li = last > at && lines[last].match(/^(\s*)-\s/);
    if (li) lines.splice(last + 1, 0, `${li[1]}- ${tag}`);
    else if (last > at) lines[last] = lines[last].replace(/\s*$/, '') + ', ' + tag;
    else lines[at] = `${m[1]} ${tag}`;
  } else if (/^\[.*\]$/.test(val)) lines[at] = `${m[1]} ${val.slice(0, -1).replace(/\s+$/, '')}${/^\[\s*$/.test(val.slice(0, -1)) ? '' : ', '}${tag}]`;
  else lines[at] = `${m[1]} ${val.replace(/[,;]\s*$/, '')}, ${tag}`;
  return lines.join('\n');
}
async function tagAll(ids) {
  const docs = ids.filter(id => !isFormId(id)); if (!docs.length) return;
  let t = await A.askText(docs.length === 1 ? 'Add a tag to 1 document' : `Add a tag to ${docs.length.toLocaleString()} documents`, '');
  if (t == null) return refocusBar('tag');
  t = t.trim().replace(/^#+/, '').trim();
  if (!t) return refocusBar('tag');
  if (/[,;\n]/.test(t)) { A.toast('A tag can’t contain commas or semicolons. Add one tag at a time.', 5000); return refocusBar('tag'); }
  if (/^["'[\]{}|>&*!%@`]/.test(t) || /:\s|\s#/.test(t)) t = `"${t.replace(/"/g, '')}"`;   // keep the front matter readable
  const plain = t.replace(/^"|"$/g, '').toLowerCase();
  let n = 0, had = 0, failed = 0;
  for (const id of docs) {
    const d = Lib.get(id); if (!d) continue;
    if ((d.tags || Lib.metaOf(d.src).tags || []).some(x => x.toLowerCase() === plain)) { had++; continue; }
    const out = addTag(d.src, t);
    if (!Lib.metaOf(out).tags.some(x => x.toLowerCase() === plain)) { failed++; continue; }   // a front matter this can't safely extend
    if (Lib.save(id, out)) n++; else failed++;
  }
  // the open document's editor is reloaded from storage when it's next opened; nothing else to refresh
  const skipped = ids.length - docs.length;
  const parts = [n ? `Added “${t.replace(/^"|"$/g, '')}” to ${plural(n, 'document', 'documents')}.` : `No documents were changed.`];
  if (had) parts.push(`${plural(had, 'document already has', 'documents already have')} it.`);
  if (failed) parts.push(`${plural(failed, 'document', 'documents')} couldn’t be tagged. Add the tag in ${failed === 1 ? 'its' : 'their'} settings block instead.`);
  if (skipped) parts.push(`${plural(skipped, 'PDF form was', 'PDF forms were')} skipped: forms can’t have tags.`);
  A.toast(parts.join(' '), 4500);
  refocusBar('tag');
}
function refocusBar(k) { requestAnimationFrame(() => { const b = bar.querySelector(`[data-x="${k}"]`); (b && !b.disabled && !b.hidden ? b : bar.querySelector('[data-x=done]'))?.focus({ preventScroll: true }); }); }

/** A file name stem from a title, as the folder copy names files: letters and digits in any script, other runs as '-'. */
function slug(t) {
  let s = String(t || '').normalize('NFKD').replace(/([A-Za-z])[\u0300-\u036f]+/g, '$1').normalize('NFC');
  s = s.replace(/\\[a-zA-Z]+/g, ' ').replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^[-\p{M}]+|-+$/gu, '');
  const cp = [...s];
  if (cp.length > 60) { s = cp.slice(0, 60).join(''); const k = s.lastIndexOf('-'); if (k > 30) s = s.slice(0, k); }
  return s || 'document';
}
const safeName = n => { const s = String(n || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 120); return s || 'image'; };
let zipping = false;
async function zipAll(ids, btn) {
  if (zipping) return;
  const Exp = A.Exp; if (!Exp || !Exp.zip) { A.toast('The export tools didn’t load. Reload Galley and try again.', 5000); return; }
  zipping = true; btn.disabled = true;
  const files = [], used = new Set(); let docs = 0, forms = 0, noPdf = 0, noImg = 0;
  const stemFor = t => { const b = slug(t); let s = b, k = 2; while (used.has(s.toLowerCase())) s = `${b}-${k++}`; used.add(s.toLowerCase()); return s; };
  try {
    A.toast(`Packing ${plural(ids.length, 'item', 'items')}…`, 20000);
    for (const id of ids) {
      if (isFormId(id)) {
        const e = Forms.entry(id); if (!e) continue;
        try { const bytes = await Forms.filledBytes(id, { quiet: true }); files.push({ name: stemFor(e.title || 'form') + '.pdf', data: bytes instanceof Blob ? bytes : new Uint8Array(bytes) }); forms++; }
        catch (err) { noPdf++; }
        continue;
      }
      const d = Lib.get(id); if (!d) continue;
      const s = stemFor(d.title);
      files.push({ name: s + '.galley.md', data: d.src || '' });
      for (const k of Object.keys(d.images || {})) {
        const blob = await Lib.imageBlob(id, k).catch(() => null);
        if (blob) files.push({ name: `images/${s}/${safeName(k)}`, data: blob }); else noImg++;
      }
      docs++;
    }
    if (!files.length) { A.toast(noPdf ? 'The selected PDF forms couldn’t be written, so there’s nothing to export. Try again in a moment.' : 'Nothing to export.', 5000); return; }
    const blob = await Exp.zip(files);
    const d = new Date(); const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const name = ids.length === 1 && files[0] ? `${files[0].name.replace(/(\.galley\.md|\.pdf)$/, '')}.zip` : `galley-export-${day}.zip`;
    await A.saveFile(name, blob);
    const what = [docs ? plural(docs, 'document', 'documents') : '', forms ? plural(forms, 'PDF form', 'PDF forms') : ''].filter(Boolean).join(' and ');
    let msg = `Exported ${what} as ${name}.`;
    if (noPdf) msg += ` ${plural(noPdf, 'PDF form', 'PDF forms')} couldn’t be written and ${noPdf === 1 ? 'isn’t' : 'aren’t'} in it.`;
    if (noImg) msg += ` ${plural(noImg, 'image', 'images')} couldn’t be read and ${noImg === 1 ? 'isn’t' : 'aren’t'} in it.`;
    A.toast(msg, noPdf || noImg ? 6000 : 3500);
  } catch (err) { A.toast(err && err.message ? err.message : 'The .zip couldn’t be made. Try again.', 6000); }
  finally { zipping = false; drawBar(); }
}

/* Move to the trash, with one Undo for the lot */
let undoEl = null, undoTimer = 0;
function hideUndo() { clearTimeout(undoTimer); if (undoEl) { const had = undoEl.contains(document.activeElement); undoEl.remove(); undoEl = null; if (had) refocusBar('done'); } }
function showUndo(text, run) {
  hideUndo();
  undoEl = document.createElement('div'); undoEl.className = 'xundo'; undoEl.setAttribute('role', 'status');
  const p = document.createElement('span'); p.textContent = text;
  const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Undo';
  b.onclick = () => { run(); hideUndo(); };
  undoEl.append(p, b); document.body.appendChild(undoEl);
  undoTimer = setTimeout(hideUndo, 9000);
  undoEl.addEventListener('focusin', () => clearTimeout(undoTimer));
  undoEl.addEventListener('focusout', () => { clearTimeout(undoTimer); undoTimer = setTimeout(hideUndo, 4000); });
  undoEl.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); hideUndo(); } });
  return b;
}
function trashAll(ids) {
  ids.forEach(id => { if (isFormId(id)) Forms.trash(id); else Lib.trash(id); });
  sel.clear(); decorate();
  const b = showUndo(`Moved ${plural(ids.length, 'item', 'items')} to the trash.`, () => {
    // only what's still in the trash comes back (it may have been restored or deleted for good since)
    let n = 0;
    ids.forEach(id => { const e = entryOf(id); if (!e || !e.trashed) return; if (isFormId(id)) Forms.restore(id); else Lib.restore(id); n++; });
    A.toast(n ? `Restored ${plural(n, 'item', 'items')}.` : 'Those items are no longer in the trash.');
  });
  b.focus({ preventScroll: true });
}
function restoreAll(ids) {
  ids.forEach(id => { if (isFormId(id)) Forms.restore(id); else Lib.restore(id); });
  sel.clear(); decorate();
  A.toast(`Restored ${plural(ids.length, 'item', 'items')}.`);
  refocusBar('done');
}
async function purgeAll(ids) {
  const nd = ids.filter(id => !isFormId(id)).length, nf = ids.length - nd;
  const what = [nd ? plural(nd, 'document', 'documents') : '', nf ? plural(nf, 'PDF form', 'PDF forms') : ''].filter(Boolean).join(' and ');
  if (!(await A.ask({ title: `Delete ${what} for good?`, body: `${nd ? (nd === 1 ? 'The document goes with its images and history. ' : 'Documents go with their images and history. ') : ''}This can’t be undone.`, yes: 'Delete for good', danger: true }))) return refocusBar('purge');
  ids.forEach(id => { if (isFormId(id)) Forms.purge(id); else Lib.purge(id); });
  sel.clear(); decorate();
  A.toast(`Deleted ${what} for good.`);
  refocusBar('done');
}
A.on('open', hideUndo);

window.GalleyMyTemplates = { addTag, setMode, get selected() { return [...sel]; } };
})();
