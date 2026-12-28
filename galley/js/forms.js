/* Galley forms: fill in PDF forms that already have fields (AcroForm), the way Adobe Acrobat does,
   and keep them in the library next to documents.

   Pages are drawn exactly as the PDF draws them (pdf.js), with real HTML controls laid over every
   field. "Download filled PDF" writes the values into the original file (pdf-lib), with appearances
   generated so every viewer shows them, optionally flattened into the page.

   Libraries load only when a form is added or opened: pdf.js 3.11.174 (rendering), pdf-lib 1.17.1
   (reading fields, writing values) and, only for text Helvetica can't draw (Greek, Cyrillic…),
   @pdf-lib/fontkit 1.1.1 with Noto Sans (and Noto Sans SC / JP / KR for Chinese, Japanese and Korean),
   embedded as subsets, one font per run of text that needs it. PDFs locked with an owner password
   (opened without a password, with permissions) are filled through pdf.js, which writes the answers as an
   encrypted incremental update; they can't be flattened. window.GalleyLibURLs[key] overrides any URL (tests).

   Storage
     localStorage 'galley.v2.forms'        index: [{id, kind:'form', title, pages, fields, filled, updated,
                                            created, trashed, pinned, size, synced, asset, secured}]
                                            secured: locked with an owner password (filled through pdf.js,
                                            can't be flattened)
     localStorage 'galley.v2.form.<id>'    {values: {fieldName: value}, updated, names: [fillable names]}
                                            value: text → string; checkbox/radio → export value or 'Off';
                                            dropdown → string; list → string[]
     IndexedDB 'galley' / store 'pdfs'      the PDF bytes, key = id (memory for the session if unavailable)
     claude.ai (db + user + assets)         PDF uploaded once as an asset; one row per form in
                                            db.collection('data/users/' + uid).doc(id) =
                                            {kind:'galley-form', title, asset, values, pages, fields, filled,
                                             created, updated, trashed, pinned, size, secured, valuesLocal?}
   Form ids start with 'f'.

   API (window.GalleyForms)
     init() -> GalleyForms                          start storage and account sync; call once
     onChange(fn) -> unsubscribe                    fn('list' | 'status' | {warn: string} | {remoteForm: id})
     list({trashed = false, q = ''}) -> entries     pinned first, then newest; q matches every word of the
                                                    title and the filled-in values, ignoring case and accents
     count(trashed = false) -> number
     entry(id) -> entry | undefined
     async add(fileOrBlob, {name}) -> id            throws Error(message for people) when the file isn't a
                                                    PDF, needs a password to open, doesn't allow form
                                                    filling, is an XFA-only form or is damaged.
                                                    A PDF without fields is added (entry.fields === 0).
     rename(id, title), duplicate(id) -> id, pin(id, on), trash(id), restore(id),
     purge(id), emptyTrash()
     async open(id, host, {toast, onTitle, onState, onAction, onPage}) -> controller
          renders the form into host (an empty element filling the work area).
          toast(msg) shows a message; onTitle(title); onState('saving' | 'saved' | 'error');
          onAction('pdf' | 'library') from the buttons on the card shown when the form can't be opened;
          onPage(page, pages) when the page most in view changes.
          controller = { close(), dirty (getter), error (getter), async save(), focusFirstEmpty({required}),
                         stats (getter) -> {fields, filled, required, requiredEmpty},
                         clearAll(), zoom('fit' | percent) }
          Keyboard: Alt+N moves to the next empty field.
     async filledBytes(id, {flatten = false, quiet = false, onStatus}) -> Uint8Array
          the original PDF with the saved values written in. The result may carry .galleyWarnings
          (strings, also sent as {warn} unless quiet) when some text could only be stored for viewers
          to draw. Throws if flatten is asked for and some text can't be drawn into the page, or the
          form is secured. onStatus(message) is told when a large font starts downloading.
     async originalBytes(id) -> Uint8Array         the PDF as it was added, without the answers
     thumbnail(id) -> data URL | null               page 1 as a small JPEG, if one was made before
     async makeThumbnail(id, {width = 300}) -> data URL   draws page 1 (pdf.js) and keeps it in
                                                    localStorage 'galley.v2.formthumb2.<id>'; throws
                                                    Error with .code 'lib' when pdf.js can't load
     countNew(items) -> {total, fresh, skipped}     for a backup's forms: how many restoreItems would add, and
                                                    how many it can't (their PDF is only in a claude.ai account)
     async backupItems({withPdf = true}) -> [{id, title, values, created, updated, pinned, trashed,
                                              pages, fields, size, asset, pdf: base64}]
     async restoreItems(items) -> number added
     status (getter): 'local' | 'connecting' | 'synced' | 'offline' | 'error' | 'full'           */
(() => {
'use strict';

/* ───────────── libraries ───────────── */
const CDN = {
  pdfjs: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  pdfjsWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  pdfjsCmaps: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
  pdfjsFonts: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/standard_fonts/',
  pdflib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js',
  fontkit: 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js',
  unifont: 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/noto-sans@0.2.3/NotoSans_400Regular.ttf',
  // Chinese, Japanese and Korean: loaded only when an answer needs them (they're large). TrueType (glyf)
  // fonts only: pdf-lib draws CID-keyed CFF fonts (.otf, and the npm "SC/KR" .ttf files, which are CFF
  // inside) with the wrong glyphs. These are Google Fonts' variable fonts, pinned to one commit of
  // github.com/google/fonts so they never change; written as Regular (wght 400) and subset.
  cjk: 'https://cdn.jsdelivr.net/gh/google/fonts@ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf',
  jp: 'https://cdn.jsdelivr.net/gh/google/fonts@ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf',
  kr: 'https://cdn.jsdelivr.net/gh/google/fonts@ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf'
};
/* what a download is for, and about how much is sent (jsDelivr compresses them), for the progress message */
const FONT_NOTE = { cjk: 'Getting the font for Chinese text (about 9 MB)…', jp: 'Getting the font for Japanese text (about 5 MB)…', kr: 'Getting the font for Korean text (about 5 MB)…' };
const libURL = k => (window.GalleyLibURLs && window.GalleyLibURLs[k]) || CDN[k];
const scripts = new Map();
function loadScript(url) {
  if (scripts.has(url)) return scripts.get(url);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script'); let done = false;
    const fail = () => { if (done) return; done = true; clearTimeout(t); s.remove(); scripts.delete(url); reject(new Error('load')); };
    const t = setTimeout(fail, 45000);
    s.src = url; s.async = true;
    s.onload = () => { if (done) return; done = true; clearTimeout(t); resolve(); };
    s.onerror = fail;
    document.head.appendChild(s);
  });
  scripts.set(url, p); return p;
}
const NEED_NET = 'Check your connection and try again.';
async function needPdfLib() {
  if (window.PDFLib && window.PDFLib.PDFDocument) return window.PDFLib;
  try { await loadScript(libURL('pdflib')); } catch (e) { throw new Error('Couldn’t load the PDF form tools. ' + NEED_NET); }
  if (!window.PDFLib || !window.PDFLib.PDFDocument) throw new Error('The PDF form tools didn’t start. Reload Galley and try again.');
  return window.PDFLib;
}
async function needPdfJs() {
  if (window.pdfjsLib && window.pdfjsLib.getDocument && window.pdfjsWorker) return window.pdfjsLib;
  try {
    // the worker runs in this page: a cross-origin Worker can't start in the claude.ai sandbox
    await loadScript(libURL('pdfjsWorker'));
    await loadScript(libURL('pdfjs'));
  } catch (e) { throw new Error('Couldn’t load the PDF viewer. ' + NEED_NET); }
  const lib = window.pdfjsLib;
  if (!lib || !lib.getDocument) throw new Error('The PDF viewer didn’t start. Reload Galley and try again.');
  try { lib.GlobalWorkerOptions.workerSrc = new URL(libURL('pdfjsWorker'), location.href).href; } catch (e) {}
  return lib;
}
const fontBytes = new Map();
let fontNote = null;                    // set while a PDF is being written: told when a big font starts downloading
/** TrueType outlines (0x00010000 or 'true'): anything else (an HTML error page, a CFF font) isn't used. */
const isTrueType = u8 => u8.length > 12 && ((u8[0] === 0 && u8[1] === 1 && u8[2] === 0 && u8[3] === 0) || (u8[0] === 0x74 && u8[1] === 0x72 && u8[2] === 0x75 && u8[3] === 0x65));
/** A font file (with fontkit), for text the standard PDF fonts can't encode: 'unifont' (Noto Sans: Latin,
    Greek, Cyrillic…), 'cjk' (Chinese), 'jp' (Japanese), 'kr' (Korean). Resolves null when it can't load;
    nothing is kept then, so the next try downloads it again. */
function needFont(key) {
  if (!fontBytes.has(key)) {
    const p = (async () => {
      try {
        if (!window.fontkit) await loadScript(libURL('fontkit'));
        if (!window.fontkit) return null;
        if (fontNote && FONT_NOTE[key]) { try { fontNote(FONT_NOTE[key]); } catch (e) {} }
        const r = await fetch(libURL(key)); if (!r.ok) return null;
        const u8 = new Uint8Array(await r.arrayBuffer());
        return isTrueType(u8) ? u8 : null;      // e.g. a sign-in page from a hotel or airport network
      } catch (e) { return null; }
    })();
    fontBytes.set(key, p); p.then(b => { if (!b) fontBytes.delete(key); });   // try again next time
  }
  return fontBytes.get(key);
}
/* the instanced fonts' names in the PDF (their own name is the default instance's, Thin) */
const FONT_NAME = { cjk: 'NotoSansSC-Regular', jp: 'NotoSansJP-Regular', kr: 'NotoSansKR-Regular' };
/* fontkit as pdf-lib should use it: variable fonts at Regular weight (their default is Thin) */
const instanceKit = { create(b) { const f = window.fontkit.create(b); try { if (f.directory && f.directory.tables && f.directory.tables.fvar) return f.getVariation({ wght: 400 }); } catch (e) {} return f; } };
/** fontkit 1.1.1's subsetter has two bugs that blank out or garble glyphs (why pdf-lib subsets looked
    broken): it copies glyph data of odd length into a table it then indexes in 2-byte units (short loca),
    and it writes a variable font's glyphs with an encoder that drops points (B, D, P, X…). patchSubsetter
    pads every glyph to 4 bytes, and writes each glyph of an instanced font from its outline instead, as a
    simple TrueType glyph (composite glyphs come out right too, at the chosen weight). */
function glyfFromPath(path) {
  const xs = [], ys = [], on = [], ends = [];
  const cmds = path.commands;
  for (let f = 0; f < cmds.length; f++) {
    const c = cmds[f];
    if (c.command === 'bezierCurveTo') throw new Error('cubic outline');
    for (let d = 0; d < c.args.length; d += 2) {
      const x = c.args[d], y = c.args[d + 1];
      // an on-curve point halfway between two control points is implied in TrueType: leave it out
      if (c.command === 'quadraticCurveTo' && d === 2) {
        const n = cmds[f + 1];
        if (n && n.command === 'quadraticCurveTo' && x === (c.args[0] + n.args[0]) / 2 && y === (c.args[1] + n.args[1]) / 2) continue;
      }
      xs.push(Math.round(x)); ys.push(Math.round(y)); on.push(!(c.command === 'quadraticCurveTo' && d === 0));
    }
    if (c.command === 'closePath' && xs.length && ends[ends.length - 1] !== xs.length - 1) ends.push(xs.length - 1);
  }
  if (xs.length && ends[ends.length - 1] !== xs.length - 1) ends.push(xs.length - 1);
  if (!xs.length) return new Uint8Array(0);
  const flags = [], X = [], Y = []; let px = 0, py = 0;
  for (let i = 0; i < xs.length; i++) {
    let fl = on[i] ? 1 : 0; const dx = xs[i] - px, dy = ys[i] - py;
    if (dx === 0) fl |= 16; else if (Math.abs(dx) < 256) { fl |= 2 | (dx > 0 ? 16 : 0); X.push(Math.abs(dx)); } else X.push((dx >> 8) & 255, dx & 255);
    if (dy === 0) fl |= 32; else if (Math.abs(dy) < 256) { fl |= 4 | (dy > 0 ? 32 : 0); Y.push(Math.abs(dy)); } else Y.push((dy >> 8) & 255, dy & 255);
    flags.push(fl); px = xs[i]; py = ys[i];
  }
  const len = 12 + 2 * ends.length + flags.length + X.length + Y.length;
  const u = new Uint8Array(len + ((4 - len % 4) % 4)); const dv = new DataView(u.buffer); let o = 0;
  for (const v of [ends.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]) { dv.setInt16(o, v); o += 2; }
  for (const e of ends) { dv.setUint16(o, e); o += 2; }
  dv.setUint16(o, 0); o += 2;          // no hinting instructions (they were written for the default outlines)
  for (const b of flags) u[o++] = b; for (const b of X) u[o++] = b; for (const b of Y) u[o++] = b;
  return u;
}
function patchSubsetter(fk, sample) {
  let proto; try { proto = Object.getPrototypeOf(fk.create(sample).createSubset()); } catch (e) { return; }
  if (!proto || proto.__galley || typeof proto._addGlyph !== 'function') return;
  const orig = proto._addGlyph;
  proto._addGlyph = function (gid) {
    const B = this.font._getTableStream('glyf').readBuffer(0).constructor;   // fontkit's Buffer
    if (!this.font._variationProcessor) {
      const r = orig.call(this, gid); const i = this.glyf.length - 1; const b = this.glyf[i];
      if (b && b.length % 4) { const u = new Uint8Array(b.length + 4 - b.length % 4); u.set(b); this.glyf[i] = B.from(u); this.offset += u.length - b.length; }
      return r;
    }
    const glyph = this.font.getGlyph(gid); const p = glyph.path;
    const buf = B.from(glyfFromPath(p));
    this.glyf.push(buf); this.loca.offsets.push(this.offset);
    this.hmtx.metrics.push({ advance: Math.max(0, Math.round(glyph.advanceWidth)), bearing: Number.isFinite(p.bbox.minX) ? Math.round(p.bbox.minX) : 0 });
    this.offset += buf.length; return this.glyf.length - 1;
  };
  proto.__galley = true;
}
const HAN = /[\u2E80-\u2FFF\u3000-\u30FF\u3100-\u312F\u3190-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]|[\u{20000}-\u{3FFFF}]/u;
const KANA = /[\u3040-\u30FF\u31F0-\u31FF\uFF66-\uFF9F]/;
const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7AF\uD7B0-\uD7FF]/;
/** Which font files might draw this text, best first. */
const fontKeysFor = s => [...(HANGUL.test(s) ? ['kr'] : []), ...(KANA.test(s) ? ['jp'] : []), ...(HAN.test(s) ? ['cjk'] : []), 'unifont'];
/** The font file the viewer sizes this text with. */
const fontKeyOf = s => HANGUL.test(s) ? 'kr' : KANA.test(s) ? 'jp' : HAN.test(s) ? 'cjk' : 'unifont';
/* text the standard PDF fonts (WinAnsi) can draw */
const WIN_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
function winAnsi(s) {
  for (const ch of String(s)) { const c = ch.codePointAt(0); if ((c >= 0x20 && c < 0x7F) || (c >= 0xA0 && c <= 0xFF) || c === 9 || c === 10 || c === 13) continue; if (!WIN_EXTRA.includes(ch)) return false; }
  return true;
}
/* Line height factors (font height × 1.2, as pdf-lib sizes auto text) for the fonts the written PDF uses */
const LINE_OF = { Helvetica: 1.11, HelveticaBold: 1.11, Courier: 0.943, CourierBold: 0.943, TimesRoman: 1.08, TimesRomanBold: 1.08, unifont: 1.634, cjk: 1.738, jp: 1.738, kr: 1.738 };
/** The standard font a field's DA asks for (/Helv, /Cour, /TiRo…), as a pdf-lib StandardFonts key. */
function daFontKey(da) {
  const m = /\/([^\s/]+)\s+[\d.]+\s+Tf/.exec(da || ''); const n = m ? m[1] : '';
  const bold = /^(HeBo|CoBo|TiBo)$|Bold/i.test(n);
  if (/^(Cour|CoBo|CoOb|Courier)/i.test(n)) return bold ? 'CourierBold' : 'Courier';
  if (/^(TiRo|TiBo|TiIt|TiBI|Times)/i.test(n)) return bold ? 'TimesRomanBold' : 'TimesRoman';
  return bold ? 'HelveticaBold' : 'Helvetica';
}
/** A PDF name's bytes (as pdf-lib's Latin-1 string) read the way people expect: UTF-8 first (PDF 2.0), then Windows-1252. */
function nameLabel(s) {
  s = String(s);
  if ([...s].some(c => c.codePointAt(0) > 0xFF)) return s;
  const bytes = Uint8Array.from(s, c => c.charCodeAt(0));
  if (!bytes.some(b => b > 0x7F)) return s;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) {}
  if (bytes.some(b => b >= 0x80 && b <= 0x9F)) { try { return new TextDecoder('windows-1252').decode(bytes); } catch (e) {} }
  return s;
}
/* What to call a field: its tooltip (TU), else its name made readable. A short or generic last part
   ('first', 'date', 'one') gets its parent's name too: 'applicant.name.first' → 'Applicant name: first'.
   extra: how many more parent parts to add, so names that would be the same aren't ('employer 1: address'). */
const GENERIC = new Set(['first', 'last', 'middle', 'date', 'name', 'one', 'two', 'three', 'four', 'five', 'text', 'value', 'number', 'other', 'yes', 'no', 'day', 'month', 'year', 'line', 'field', 'total', 'amount', 'initial', 'initials', 'signature', 'street', 'city', 'state', 'zip', 'code', 'phone', 'email', 'title', 'type', 'item', 'description']);
const cap1 = t => t.charAt(0).toUpperCase() + t.slice(1);
// XFA-made forms put every field under 'topmostSubform[0]' (or 'form1[0]'): that part tells fields apart from nothing
const BOILER = /^(topmost ?subform|form ?1|subform)$/i;
const nameParts = name => String(name).replace(/\[\d+\]/g, '').split('.').map(p => p.replace(/_+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()).filter(p => p && !BOILER.test(p));
// 'line1' → 'line 1', 'p2note' → 'p2 note', 'Page1' → 'Page 1'
const splitDigits = p => p.replace(/([A-Za-z]{2,})(\d)/g, '$1 $2').replace(/(\d)([A-Za-z]{2,})/g, '$1 $2');
function humanName(name, tu, extra = 0) {
  if (tu && String(tu).trim()) return cap1(String(tu).trim().slice(0, 120));
  const parts = nameParts(name);
  let last = parts.pop(); if (!last) return String(name) || 'Field';
  last = splitDigits(last);
  // short or generic, also with a number after it ('line 1', 'date 2')
  const stem = last.replace(/\s*\d+$/, '');
  const short = parts.length && (stem.length <= 4 || /^[\d\s]+$/.test(last) || GENERIC.has(stem.toLowerCase()));
  const take = Math.min(parts.length, (short ? 2 : 0) + extra);
  if (take) {
    const parent = parts.slice(-take).map(splitDigits).join(' ').toLowerCase();
    return cap1(parent) + ': ' + (/^[A-Z0-9 ]+$/.test(last) ? last : last.toLowerCase());
  }
  return cap1(last);
}
/** Names for every field of a form ([{name, tu}]) that are unique where the field names allow: a name
    shared with another field gets more of its parents' names until it isn't shared. Names that differ only
    by an index ('c1_3[0]', 'c1_3[1]'), which parents can't tell apart, are numbered in order: 'C1 3 (2)'.
    Map name → label. */
function uniqueLabels(list) {
  const out = new Map(); const derived = [];
  for (const x of list) { if (x.tu && String(x.tu).trim()) out.set(x.name, humanName(x.name, x.tu)); else derived.push(x); }
  const fixed = [...out.values()].map(l => l.toLowerCase());
  const extra = new Map(derived.map(x => [x.name, 0])); let lab;
  const countAll = () => { const c = new Map(); for (const l of [...fixed, ...[...lab.values()].map(l => l.toLowerCase())]) c.set(l, (c.get(l) || 0) + 1); return c; };
  for (let round = 0; round < 12; round++) {
    lab = new Map(derived.map(x => [x.name, humanName(x.name, '', extra.get(x.name))]));
    const count = countAll();
    let more = false;
    for (const x of derived) if (count.get(lab.get(x.name).toLowerCase()) > 1 && extra.get(x.name) < nameParts(x.name).length - 1) { extra.set(x.name, extra.get(x.name) + 1); more = true; }
    if (!more) break;
  }
  // still shared: the parents didn't help, so take the fewest that keep the group apart from other fields, then number it
  const count = countAll(); const groups = new Map();
  for (const x of derived) { const k = lab.get(x.name).toLowerCase(); if (count.get(k) > 1) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); } }
  for (const [k, g] of groups) {
    const others = new Set([...fixed, ...derived.filter(x => !g.includes(x)).map(x => lab.get(x.name).toLowerCase())]);
    let base = null;
    for (let e = 0; e <= 12 && base === null; e++) {
      const ls = g.map(x => humanName(x.name, '', e));
      if (ls.every(l => l.toLowerCase() === ls[0].toLowerCase()) && !others.has(ls[0].toLowerCase())) base = ls[0];
    }
    if (base === null) base = lab.get(g[0].name);
    g.forEach((x, i) => lab.set(x.name, `${base} (${i + 1})`));
  }
  lab.forEach((v, k) => out.set(k, v));
  return out;
}

/* ───────────── small helpers ───────────── */
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  json(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } }
};
// thumbnails: 'formthumb2' since they're drawn with the PDF's own field appearances (older ones left them out)
const K = { index: 'galley.v2.forms', vals: id => 'galley.v2.form.' + id, thumb: id => 'galley.v2.formthumb2.' + id, oldThumb: id => 'galley.v2.formthumb.' + id };
const memThumbs = new Map();            // thumbnails localStorage had no room for
const VALUES_LIMIT = 200 * 1024;
const ASSET_LIMIT = 32 * 1024 * 1024;
const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const newId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const copyName = t => { const m = t.match(/^(.*?)\s*\(copy(?:\s+(\d+))?\)$/); return m ? `${m[1]} (copy ${m[2] ? +m[2] + 1 : 2})` : `${t} (copy)`; };
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const isFilled = v => Array.isArray(v) ? v.length > 0 : (v != null && v !== '' && v !== 'Off');
const el = (tag, cls, attrs) => { const e = document.createElement(tag); if (cls) e.className = cls; if (attrs) for (const k in attrs) { if (k === 'text') e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); } return e; };
function cleanValues(v) {
  const o = {}; if (!v || typeof v !== 'object' || Array.isArray(v)) return o;
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') o[k] = x.slice(0, 100000);
    else if (Array.isArray(x)) o[k] = x.filter(s => typeof s === 'string').slice(0, 500);
    else if (typeof x === 'boolean') o[k] = x ? 'Yes' : 'Off';
  }
  return o;
}
function toB64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(b) { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
const ERR = {
  notPdf: 'That file isn’t a PDF. Choose a PDF form (a file ending in .pdf).',
  notPdfNamed: 'This file is named .pdf but isn’t a PDF inside. Download it again, or ask whoever sent it for the original.',
  onAccount: 'This form’s PDF is kept in your claude.ai account. Open Galley on claude.ai to fill it in.',
  encrypted: 'This PDF needs a password to open, so Galley can’t fill it in. Remove the password in the app that set it (or ask whoever sent it for a copy without one), then add it again.',
  noFill: 'This PDF’s security settings don’t allow filling in its fields. Ask whoever sent it for a copy that allows form filling.',
  noFlatten: 'This PDF’s security settings don’t allow flattening here. Download the filled PDF instead.',
  xfa: 'This is an XFA form (made with Adobe LiveCycle Designer), which only Adobe Acrobat or Adobe Reader can fill. Open it there instead.',
  damaged: 'This PDF is damaged, so Galley can’t read it. Download it again or ask whoever sent it for a new copy.',
  empty: 'That file is empty. Choose a PDF form.'
};

/* ───────────── PDF bytes: IndexedDB, or memory for this session ───────────── */
const Bytes = (() => {
  let dbp = null; const mem = new Map(); let useMem = false; let warned = false;
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('none')); return; }
      // open whatever version exists; add the store with a version bump only if it's missing, so this
      // never fights another part of Galley that uses the same database
      let req; try { req = indexedDB.open('galley'); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => { const d = req.result; if (!d.objectStoreNames.contains('pdfs')) d.createObjectStore('pdfs'); };
      req.onerror = () => reject(req.error || new Error('idb'));
      req.onblocked = () => reject(new Error('blocked'));
      req.onsuccess = () => {
        const d = req.result;
        if (d.objectStoreNames.contains('pdfs')) { watch(d); resolve(d); return; }
        const v = d.version + 1; d.close();
        const r2 = indexedDB.open('galley', v);
        r2.onupgradeneeded = () => { const x = r2.result; if (!x.objectStoreNames.contains('pdfs')) x.createObjectStore('pdfs'); };
        r2.onsuccess = () => { watch(r2.result); resolve(r2.result); };
        r2.onerror = () => reject(r2.error || new Error('idb')); r2.onblocked = () => reject(new Error('blocked'));
      };
    });
    dbp.catch(() => { useMem = true; dbp = null; warnOnce(); });
    return dbp;
  }
  function watch(d) { d.onversionchange = () => { d.close(); dbp = null; }; d.onclose = () => { dbp = null; }; }
  function warnOnce() { if (warned) return; warned = true; emit({ warn: 'This browser won’t store PDF files, so forms you add stay only until you close this page. Download your filled copies before you leave.' }); }
  async function tx(mode, fn) {
    if (useMem) return null;
    let d; try { d = await openDB(); } catch (e) { return null; }
    return new Promise((resolve, reject) => {
      let t; try { t = d.transaction('pdfs', mode); } catch (e) { dbp = null; reject(e); return; }
      const st = t.objectStore('pdfs'); let out;
      const r = fn(st); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => resolve({ v: out });
      t.onerror = () => reject(t.error || new Error('idb')); t.onabort = () => reject(t.error || new Error('abort'));
    });
  }
  return {
    async get(id) {
      if (mem.has(id)) return mem.get(id);
      try { const r = await tx('readonly', s => s.get(id)); if (r && r.v) return new Uint8Array(r.v); } catch (e) {}
      return null;
    },
    async put(id, u8) {
      const buf = u8.buffer.byteLength === u8.byteLength && u8.byteOffset === 0 ? u8.buffer.slice(0) : u8.slice().buffer;
      try { const r = await tx('readwrite', s => s.put(buf, id)); if (r) { mem.delete(id); return true; } }
      catch (e) {
        if (e && e.name === 'QuotaExceededError') throw new Error('This browser is out of storage, so the PDF couldn’t be kept. Empty the trash or delete forms you no longer need, then try again.');
        useMem = true; warnOnce();
      }
      mem.set(id, new Uint8Array(buf)); return false;
    },
    async del(id) { mem.delete(id); try { await tx('readwrite', s => s.delete(id)); } catch (e) {} },
    has(id) { return mem.has(id); }
  };
})();

/* ───────────── index and values ───────────── */
const storageWorks = (() => { try { localStorage.setItem('galley.probe', '1'); localStorage.removeItem('galley.probe'); return true; } catch (e) { return false; } })();
function loadIndex() { const a = LS.json(K.index, []); return Array.isArray(a) ? a.filter(e => e && typeof e.id === 'string' && e.id[0] === 'f') : []; }
let index = loadIndex();
const memVals = new Map();              // values when localStorage refuses them
function fresh() { if (storageWorks) index = loadIndex(); }
function saveIndex() { return LS.set(K.index, JSON.stringify(index)); }
function entry(id) { return index.find(e => e.id === id); }
function upsert(e) {
  fresh(); const i = index.findIndex(x => x.id === e.id);
  if (i < 0) index.push({ kind: 'form', created: e.updated || Date.now(), trashed: false, pinned: false, synced: false, ...e }); else index[i] = { ...index[i], ...e };
  return saveIndex();
}
function readVals(id) { const r = memVals.get(id) || LS.json(K.vals(id), null); return r && typeof r === 'object' ? { values: cleanValues(r.values), updated: r.updated || 0, names: Array.isArray(r.names) ? r.names : null, labels: r.labels && typeof r.labels === 'object' ? r.labels : null } : null; }
function writeVals(id, rec) { const ok = LS.set(K.vals(id), JSON.stringify(rec)); if (ok) memVals.delete(id); else memVals.set(id, rec); return ok; }
function filledCount(rec) { if (!rec) return 0; const names = rec.names || Object.keys(rec.values); return names.filter(n => isFilled(rec.values[n])).length; }

const listeners = new Set();
function emit(what) { listeners.forEach(f => { try { f(what); } catch (e) { console.error(e); } }); }

/* ───────────── account sync (mirrors library.js) ───────────── */
let db = null, uid = null, assets = null, coll = null, unsub = null, status = 'local', remoteLoaded = false, started = false;
const pending = new Map(), writing = new Map(), copying = new Map(), warnedBig = new Set();
async function connect() {
  if (!window.claude || !window.claude.use) return;
  status = 'connecting'; emit('status');
  try {
    const [d, u, a] = await Promise.all([window.claude.use('db'), window.claude.use('user'), Promise.resolve(window.claude.use('assets')).catch(() => null)]);
    assets = a;
    if (!d || !u || !a) { status = 'local'; emit('status'); return; }
    uid = await u.id();
    if (!uid) { status = 'local'; emit('status'); return; }
    db = d; coll = db.collection('data/users/' + uid);
  } catch (e) { status = 'local'; emit('status'); return; }
  const timer = setTimeout(() => { if (!remoteLoaded) { status = 'offline'; emit('status'); } }, 10000);
  unsub = coll.onSnapshot(snap => {
    if (snap.metadata && snap.metadata.fromCache && !remoteLoaded) { mergeRemote(snap, false); return; }
    clearTimeout(timer);
    const first = !remoteLoaded; remoteLoaded = true; status = 'synced';
    mergeRemote(snap, true);
    if (first) index.filter(e => !e.synced).forEach(e => queueRemote(e.id, 0));
    emit('status');
  }, err => { clearTimeout(timer); status = err && err.code === 'revoked' ? 'local' : 'error'; emit('status'); });
}
function mergeRemote(snap, definitive) {
  fresh(); let changed = false; const seen = new Set();
  snap.docs.forEach(s => {
    if (!s.exists) return; const r = s.data() || {}; const id = s.id;
    if (r.kind !== 'galley-form' || id[0] !== 'f') return; seen.add(id);
    if (pending.has(id) || writing.has(id)) return;
    const loc = entry(id); const lv = readVals(id);
    const meta = { title: String(r.title || 'Untitled form').slice(0, 300), pages: +r.pages || 0, fields: +r.fields || 0, size: +r.size || 0, asset: typeof r.asset === 'string' ? r.asset : (loc && loc.asset) || null, secured: !!r.secured };
    if (!loc || !lv || (r.updated || 0) > (lv.updated || 0)) {
      const values = r.valuesLocal && lv ? lv.values : cleanValues(r.values);
      const rec = { values, updated: r.updated || 0, names: Array.isArray(r.names) ? r.names.filter(n => typeof n === 'string') : (lv && lv.names) || null };
      if (r.labels && typeof r.labels === 'object') rec.labels = r.labels; else if (lv && lv.labels) rec.labels = lv.labels;
      writeVals(id, rec);
      upsert({ id, ...meta, filled: typeof r.filled === 'number' ? r.filled : filledCount(rec), created: r.created || r.updated || 0, updated: r.updated || 0, trashed: !!r.trashed, pinned: !!r.pinned, synced: true });
      changed = true; emit({ remoteForm: id });
    } else if (loc && (loc.trashed !== !!r.trashed || loc.pinned !== !!r.pinned || loc.title !== meta.title) && (r.updated || 0) >= (loc.updated || 0)) {
      upsert({ id, title: meta.title, trashed: !!r.trashed, pinned: !!r.pinned, synced: true }); changed = true;
      if (loc.title !== meta.title) emit({ remoteForm: id });
    } else if (loc && !loc.synced && (r.updated || 0) === (lv.updated || 0)) { upsert({ id, synced: true }); changed = true; }
  });
  if (definitive) {
    // deleted on another device: drop it here too (only forms that had been uploaded)
    index.filter(e => e.synced && !seen.has(e.id) && !pending.has(e.id) && !writing.has(e.id)).forEach(e => {
      LS.del(K.vals(e.id)); LS.del(K.thumb(e.id)); LS.del(K.oldThumb(e.id)); memVals.delete(e.id); Bytes.del(e.id); index = index.filter(x => x.id !== e.id); changed = true;
    });
    saveIndex();
  }
  if (changed) emit('list');
}
function queueRemote(id, delay = 1500) {
  if (!coll) return;
  clearTimeout(pending.get(id));
  pending.set(id, setTimeout(() => { pending.delete(id); flushRemote(id); }, delay));
}
async function flushRemote(id) {
  if (!coll) return;
  if (writing.has(id)) await writing.get(id).catch(() => {});
  const run = (async () => {
    const e = entry(id);
    if (!e) { await coll.doc(id).delete(); return; }
    const rec = readVals(id) || { values: {}, updated: e.updated };
    let asset = e.asset;
    if (!asset) {
      if (copying.has(id)) await copying.get(id).catch(() => {});
      const bytes = await Bytes.get(id); if (!bytes) return;
      if (bytes.length > ASSET_LIMIT) { if (!warnedBig.has(id)) { warnedBig.add(id); emit({ warn: `“${e.title}” is over 32 MB, so it’s kept in this browser only and won’t appear on your other devices.` }); } return; }
      try { const up = await assets.upload(new Blob([bytes], { type: 'application/pdf' }), { type: 'application/pdf' }); asset = up.id; upsert({ id, asset }); }
      catch (err) {
        if (err && err.code === 'unavailable') throw err;
        if (err && err.code === 'quota_exceeded') throw err;
        if (!warnedBig.has(id)) { warnedBig.add(id); emit({ warn: `“${e.title}” couldn’t be uploaded to your account${err && err.message ? ` (${err.message})` : ''}. It’s still kept in this browser.` }); }
        return;
      }
    }
    const json = JSON.stringify(rec.values); const tooBig = json.length > VALUES_LIMIT;
    if (tooBig && !warnedBig.has(id + 'v')) { warnedBig.add(id + 'v'); emit({ warn: `The answers in “${e.title}” are too long to sync (over 200 KB). They’re kept in this browser; the form itself still syncs.` }); }
    const row = { kind: 'galley-form', title: e.title, asset, values: tooBig ? {} : rec.values, names: rec.names || [], labels: rec.labels || {}, pages: e.pages || 0, fields: e.fields || 0, filled: e.filled || 0, created: e.created || rec.updated, updated: rec.updated || e.updated || Date.now(), trashed: !!e.trashed, pinned: !!e.pinned, size: e.size || 0, secured: !!e.secured };
    if (tooBig) row.valuesLocal = true;
    await coll.doc(id).set(row);
    upsert({ id, synced: true }); emit('list');
  })();
  writing.set(id, run);
  try { await run; if (status !== 'synced' && remoteLoaded) { status = 'synced'; emit('status'); } }
  catch (err) {
    const code = err && err.code;
    if (code === 'unavailable') setTimeout(() => queueRemote(id, 0), 2500 + Math.random() * 2000);
    else { status = code === 'quota_exceeded' ? 'full' : 'error'; emit('status'); }
  } finally { writing.delete(id); }
}
function flushAll() { [...pending.keys()].forEach(id => { clearTimeout(pending.get(id)); pending.delete(id); flushRemote(id); }); }

const onClaude = () => !!(window.claude && window.claude.use);
/** The PDF of a form: this browser's copy, else the account's (then kept here). */
async function getBytes(id) {
  if (copying.has(id)) await copying.get(id).catch(() => {});
  const b = await Bytes.get(id); if (b) return b;
  const e = entry(id); if (!e) throw new Error('That form is no longer in your library.');
  if (!e.asset) throw new Error('This form’s PDF isn’t in this browser any more (its storage was cleared). Add the PDF again to keep filling it.');
  if (!onClaude()) throw new Error(ERR.onAccount);
  let r; try { r = await fetch('/_blob/' + encodeURIComponent(e.asset)); } catch (err) { r = null; }
  if (!r || !r.ok) throw new Error('This form’s PDF couldn’t be downloaded from your account. Check your connection and open it again.');
  const u8 = new Uint8Array(await r.arrayBuffer());
  try { await Bytes.put(id, u8); } catch (err) {}
  return u8;
}

/* ───────────── reading and writing PDFs (pdf-lib) ───────────── */
const FLAG = { readOnly: 1, required: 2, multiline: 1 << 12, password: 1 << 13, radio: 1 << 15, push: 1 << 16, combo: 1 << 17, edit: 1 << 18, multi: 1 << 21, comb: 1 << 24 };
function widgetHidden(w) { const F = w.dict.get(window.PDFLib.PDFName.of('F')); const n = F && typeof F.asNumber === 'function' ? F.asNumber() : 0; return !!(n & 2) || !!(n & 32); }
function isPdf(u8) { const n = Math.min(u8.length, 1024); for (let i = 0; i < n - 4; i++) if (u8[i] === 0x25 && u8[i + 1] === 0x50 && u8[i + 2] === 0x44 && u8[i + 3] === 0x46 && u8[i + 4] === 0x2D) return true; return false; }
async function loadDoc(L, bytes) {
  try { return await L.PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (e) {
    // encrypted: pdf-lib can't read or write it; owner-password PDFs go through pdf.js instead
    if (e && (e.name === 'EncryptedPDFError' || /encrypt/i.test(String(e.message)))) throw Object.assign(new Error(ERR.encrypted), { code: 'encrypted' });
    throw new Error(ERR.damaged);
  }
}
/* PDFs locked with an owner password: they open without a password and set permissions (most government
   and bank forms). pdf.js reads them, and writes answers into them as an encrypted incremental update. */
const PDFJS_OPTS = () => ({ isEvalSupported: false, useSystemFonts: true, cMapUrl: libURL('pdfjsCmaps'), cMapPacked: true, standardFontDataUrl: libURL('pdfjsFonts'), verbosity: 0, enableXfa: false });
async function openSecured(bytes) {
  const lib = await needPdfJs(); try { lib.verbosity = 0; } catch (e) {}
  let pdf;
  try { pdf = await lib.getDocument({ data: bytes.slice(), ...PDFJS_OPTS() }).promise; }
  catch (e) { throw new Error(e && e.name === 'PasswordException' ? ERR.encrypted : ERR.damaged); }
  let perms = null; try { perms = await pdf.getPermissions(); } catch (e) {}
  // pdf.js PermissionFlag: MODIFY_ANNOTATIONS 0x20, FILL_INTERACTIVE_FORMS 0x100
  if (Array.isArray(perms) && !perms.includes(0x20) && !perms.includes(0x100)) { try { pdf.destroy(); } catch (e) {} throw new Error(ERR.noFill); }
  return pdf;
}
/** Every fillable widget of a pdf.js document: [{a (annotation data), page}] */
async function securedWidgets(pdf) {
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    let an = []; try { an = await (await pdf.getPage(i)).getAnnotations({ intent: 'display' }); } catch (e) {}
    for (const a of an) if (a.subtype === 'Widget' && a.fieldName && ['Tx', 'Btn', 'Ch'].includes(a.fieldType)) out.push({ a, page: i });
  }
  return out;
}
const pjKind = a => a.fieldType === 'Tx' ? 'text' : a.fieldType === 'Ch' ? (a.combo ? 'combo' : 'list') : a.pushButton ? 'other' : a.radioButton ? 'radio' : 'check';
const pjHidden = a => { const fl = a.annotationFlags || 0; return !!a.hidden || !!(fl & 2) || !!(fl & 32); };
async function inspectSecured(bytes) {
  const pdf = await openSecured(bytes);
  try {
    if (pdf.isPureXfa) throw new Error(ERR.xfa);
    const pages = pdf.numPages; if (!pages) throw new Error(ERR.damaged);
    const names = [], required = [], values = {}, labels = {}; const byName = new Map();
    for (const { a } of await securedWidgets(pdf)) {
      const kind = pjKind(a); if (kind === 'other') continue;
      if (!byName.has(a.fieldName)) byName.set(a.fieldName, { kind, ws: [], a });
      byName.get(a.fieldName).ws.push(a);
    }
    for (const [name, { kind, ws, a }] of byName) {
      const pv = a.fieldValue;
      values[name] = kind === 'list' ? (Array.isArray(pv) ? pv : pv ? [pv] : []) : kind === 'combo' ? (Array.isArray(pv) ? pv[0] || '' : pv || '') : kind === 'text' ? (pv || '') : (pv && pv !== 'Off' ? String(pv) : 'Off');
      if (a.alternativeText && String(a.alternativeText).trim()) (labels.__tu = labels.__tu || {})[name] = String(a.alternativeText).trim().slice(0, 300);
      const ff = a.fieldFlags || 0;
      if (a.readOnly || (ff & FLAG.readOnly) || ws.every(pjHidden)) continue;
      names.push(name); if (a.required || (ff & FLAG.required)) required.push(name);
    }
    return { pages, names, required, values, labels, secured: true };
  } finally { try { pdf.destroy(); } catch (e) {} }
}
function getForm(L, doc) {
  const acro = doc.catalog.getAcroForm();
  const xfa = !!(acro && acro.dict.has(L.PDFName.of('XFA')));
  if (xfa) acro.dict.delete(L.PDFName.of('XFA'));   // hybrid forms: the AcroForm fields are what gets filled
  let fields;
  try { fields = acro ? doc.getForm().getFields() : []; } catch (e) { throw new Error(ERR.damaged); }
  return { xfa, form: acro ? doc.getForm() : null, fields };
}
const kindOf = (L, f) => f instanceof L.PDFTextField ? 'text' : f instanceof L.PDFCheckBox ? 'check' : f instanceof L.PDFRadioGroup ? 'radio' : f instanceof L.PDFDropdown ? 'combo' : f instanceof L.PDFOptionList ? 'list' : 'other';
function fieldValue(L, f, kind) {
  try {
    if (kind === 'text') return f.getText() || '';
    if (kind === 'check' || kind === 'radio') { const v = f.acroField.getInheritableAttribute ? f.acroField.getInheritableAttribute(L.PDFName.of('V')) : f.acroField.dict.lookup(L.PDFName.of('V')); return v instanceof L.PDFName ? v.decodeText() : 'Off'; }
    if (kind === 'combo') return (f.getSelected() || [])[0] || '';
    if (kind === 'list') return f.getSelected() || [];
  } catch (e) {}
  return kind === 'list' ? [] : kind === 'check' || kind === 'radio' ? 'Off' : '';
}
const refKey = ref => ref && typeof ref.objectNumber === 'number' ? ref.objectNumber + 'R' + (ref.generationNumber ? ref.generationNumber : '') : '';
/** Per widget, keyed the way pdf.js names annotations ('12R'): the on-state of a checkbox or radio
    button as pdf-lib reads it (what the writer matches), its /MK /CA mark and its /MK /R rotation. The
    viewer uses these so both sides agree on names pdf.js and pdf-lib decode differently. */
function widgetInfo(L, fields) {
  const out = {};
  const MK = L.PDFName.of('MK'), R = L.PDFName.of('R'), CA = L.PDFName.of('CA');
  for (const f of fields) {
    const kind = kindOf(L, f); if (kind === 'other') continue;
    let kids = null, ws = [];
    try { kids = f.acroField.Kids(); ws = f.acroField.getWidgets(); } catch (e) { continue; }
    ws.forEach((w, i) => {
      const ref = kids ? kids.get(i) : f.ref; const key = refKey(ref); if (!key) return;
      const o = {};
      if (kind === 'check' || kind === 'radio') { try { const on = w.getOnValue(); if (on) o.on = on.decodeText(); } catch (e) {} }
      try {
        const mk = w.dict.lookup(MK);
        if (mk instanceof L.PDFDict) {
          const r = mk.lookup(R); const deg = r && typeof r.asNumber === 'function' ? ((r.asNumber() % 360) + 360) % 360 : 0; if (deg && deg % 90 === 0) o.r = deg;
          const ca = mk.lookup(CA); if ((kind === 'check' || kind === 'radio') && ca && ca.decodeText) { const c = ca.decodeText(); if (c) o.ca = c.slice(0, 2); }
        }
      } catch (e) {}
      if (Object.keys(o).length) out[key] = o;
    });
  }
  return out;
}
/** Pages, fillable field names and the values already in the PDF. Throws the messages in ERR. */
async function inspect(bytes, fileName = '') {
  if (!bytes.length) throw new Error(ERR.empty);
  if (!isPdf(bytes)) throw new Error(/\.pdf$/i.test(fileName) ? ERR.notPdfNamed : ERR.notPdf);
  const L = await needPdfLib();
  let doc;
  try { doc = await loadDoc(L, bytes); } catch (e) { if (e.code === 'encrypted') return inspectSecured(bytes); throw e; }
  let pages = 0; try { pages = doc.getPageCount(); } catch (e) {}
  if (!pages) throw new Error(ERR.damaged);
  const { xfa, fields } = getForm(L, doc);
  const names = [], required = [], values = {}, labels = {};
  let widgets = 0;
  for (const f of fields) {
    let ws = []; try { ws = f.acroField.getWidgets(); } catch (e) {}
    widgets += ws.length;
    const kind = kindOf(L, f); if (kind === 'other') continue;
    const name = f.getName(); values[name] = fieldValue(L, f, kind);
    try { const tu = f.acroField.dict.lookup(L.PDFName.of('TU')); if (tu && tu.decodeText && tu.decodeText().trim()) (labels.__tu = labels.__tu || {})[name] = tu.decodeText().trim().slice(0, 300); } catch (e) {}
    if (kind === 'radio' || kind === 'check') {
      // /Opt gives the export values people see when the appearance states are just 0, 1, 2…
      try {
        const opt = f.acroField.dict.lookup(L.PDFName.of('Opt'));
        if (opt instanceof L.PDFArray) ws.forEach((w, i) => { const on = w.getOnValue(); const o = i < opt.size() ? opt.lookup(i) : null; if (on && o && o.decodeText) (labels[name] = labels[name] || {})[on.decodeText()] = o.decodeText(); });
      } catch (e) {}
    }
    if (f.isReadOnly() || !ws.length || ws.every(w => widgetHidden(w))) continue;
    names.push(name); if (f.isRequired()) required.push(name);
  }
  if (xfa && !widgets) throw new Error(ERR.xfa);
  try { const wi = widgetInfo(L, fields); if (Object.keys(wi).length) labels.__w = wi; } catch (e) {}
  return { pages, names, required, values, labels };
}
/* Auto font size (DA size 0), the same in the viewer and in the written PDF. Single line: as large as
   the height allows (pdf-lib's rule, so what you see is what's saved), shrunk to fit the width.
   Multiline: up to 12 pt, shrunk until the wrapped lines fit, like Acrobat. widthAt(text, size) in points. */
const LINE = 1.11;
const LIST_ROW = 1.15;   // list rows: about the viewer's option height and pdf-lib's Helvetica rows, × the size
function singleSize(text, wPt, hPt, widthAt, line = LINE) {
  let fs = Math.max(4, Math.floor((hPt - 4) / line)); const w = widthAt(text, fs);
  if (w > wPt - 4) fs = Math.max(4, Math.floor(fs * (wPt - 4) / w));
  return fs;
}
/** Text wrapped the way multiline fields wrap it: at spaces, within maxW points. */
function wrapLines(text, maxW, widthAt) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) { const t = line + word; if (line && widthAt(t) > maxW) { out.push(line); line = word.trimStart(); } else line = t; }
    out.push(line);
  }
  return out;
}
function multiSize(text, wPt, hPt, widthAt, line = LINE) {
  const maxW = wPt - 4, maxH = hPt - 4;
  for (let fs = 12; fs > 4; fs -= 0.5) if (wrapLines(text, maxW, t => widthAt(t, fs)).length * fs * line <= maxH) return fs;
  return 4;
}
/** Comb fields (one character per cell) with auto size: as tall as the box allows, never wider than a cell. */
function combSize(wPt, hPt, cells, line = LINE) { const cell = wPt / Math.max(1, cells); return Math.max(4, Math.min(Math.floor((hPt - 4) / line), Math.floor(cell / 0.75))); }
const daSize = da => { const m = /([\d.]+)\s+Tf/.exec(da || ''); return m ? +m[1] : 0; };
const listNames = a => { const q = a.map(x => '“' + x + '”'); return q.length < 3 ? q.join(' and ') : q.slice(0, -1).join(', ') + ' and ' + q[q.length - 1]; };
function canEncode(font, s) { try { font.encodeText(s); return true; } catch (e) { return false; } }
/** The characters a font file has (read once per session), or null when it can't load. */
const charSets = new Map();
function fontCharSet(key) {
  if (!charSets.has(key)) {
    const p = needFont(key).then(b => { if (!b || !window.fontkit) return null; try { return new Set(window.fontkit.create(b).characterSet); } catch (e) { return null; } });
    charSets.set(key, p); p.then(s => { if (!s) charSets.delete(key); });
  }
  return charSets.get(key);
}
/** A choice field's options: export value and the text people see. */
const optionsOf = f => { try { return f.acroField.getOptions().map(o => ({ exp: o.value.decodeText(), disp: (o.display || o.value).decodeText() })); } catch (e) { return []; } };
/** Write values into a PDF. Returns {bytes, warnings}. */
async function writeFilled(bytes, values, { flatten = false } = {}) {
  const L = await needPdfLib();
  const doc = await loadDoc(L, bytes);
  const { form, fields } = getForm(L, doc);
  const warnings = [];
  if (!form) { if (flatten) return { bytes: await doc.save(), warnings }; return { bytes: bytes.slice(), warnings }; }
  const N = n => L.PDFName.of(n);
  // what to call a field in messages: the same name the viewer gives it
  const tuOf = f => { try { const t = f.acroField.dict.lookup(N('TU')); return t && t.decodeText ? t.decodeText() : ''; } catch (e) { return ''; } };
  const titles = uniqueLabels(fields.map(f => ({ name: f.getName(), tu: tuOf(f) })));
  const fieldTitle = f => titles.get(f.getName()) || humanName(f.getName(), tuOf(f));
  // fonts are embedded only when a field uses them (pdf-lib writes every embedded font into the file)
  const std = new Map(), custom = new Map();
  const stdFont = k => { if (!std.has(k)) std.set(k, doc.embedFont(L.StandardFonts[k] || L.StandardFonts.Helvetica)); return std.get(k); };
  const customFont = key => {
    if (!custom.has(key)) custom.set(key, (async () => {
      const fb = await needFont(key); if (!fb) return null;
      // a subset: only the characters used go into the file (tens of KB, not the font's megabytes)
      try { patchSubsetter(window.fontkit, fb); doc.registerFontkit(instanceKit); return await doc.embedFont(fb, { subset: true, customName: FONT_NAME[key] }); }
      catch (e) { console.warn('Galley forms: couldn’t embed a font', key, e); return null; }
    })());
    return custom.get(key);
  };
  let fontsFailed = false;
  /** How to draw some text: the form's own font when it can draw all of it ({std}); otherwise font files,
      one per run of characters ({keys, primary, fontOf(ch), missing: characters no font here has}).
      null when the font files couldn't load. */
  async function fontPlan(text, stdKey) {
    const s = await stdFont(stdKey); if (canEncode(s, text)) return { std: s };
    const chars = [...new Set([...String(text).replace(/[\r\n\t]/g, '')])];
    const sets = []; let left = chars; let failed = false;
    for (const key of fontKeysFor(text)) {
      const set = await fontCharSet(key); if (!set) { failed = true; continue; }
      sets.push({ key, set }); left = left.filter(ch => !set.has(ch.codePointAt(0)));
      if (!left.length) break;
    }
    if (!sets.length) { fontsFailed = true; return null; }
    // the font that draws most of the text draws everything it can; the others only what it can't
    let primary = sets[0]; let most = -1;
    for (const x of sets) { const n = chars.filter(ch => x.set.has(ch.codePointAt(0))).length; if (n > most) { most = n; primary = x; } }
    const order = [primary, ...sets.filter(x => x !== primary)];
    const fontOf = ch => { const c = ch.codePointAt(0); const x = order.find(o => o.set.has(c)); return x ? x.key : null; };
    const missing = chars.filter(ch => !fontOf(ch));
    // characters left out because a font didn't download (not because no font here has them)
    if (failed && missing.length) fontsFailed = true;
    const keys = [...new Set(chars.map(fontOf).filter(Boolean))]; if (!keys.includes(primary.key)) keys.unshift(primary.key);
    return { keys, primary: primary.key, fontOf, missing };
  }
  const fallback = [], dropped = [], cutOff = new Set();
  const visibleMissing = chars => chars.filter(ch => /\S/u.test(ch) && !/^[\u200B-\u200F\uFE00-\uFE0F]$/.test(ch) && !/^[\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]$/u.test(ch));
  /** Draw a field's appearance. Text the form's font can draw uses it (pdf-lib draws it); other text is
      drawn here with Noto Sans (and Noto Sans SC/JP/KR for Chinese, Japanese and Korean), each run of
      characters in a font that has them. Characters no font here has (emoji) are left out of the drawing
      only, with a warning. Returns false when nothing sensible can be drawn: the value is then left for viewers. */
  async function appear(f, kind, shown = []) {
    const acro = f.acroField; const value = acro.dict.get(N('V'));
    const das = [acro, ...acro.getWidgets()].map(w => [w, w.dict.get(N('DA'))]);
    let daText = ''; for (const [, d] of das) if (d && d.decodeText) daText = d.decodeText();
    if (!daText) { try { const a = form.acroForm.dict.lookup(N('DA')); if (a && a.decodeText) daText = a.decodeText(); } catch (e) {} }
    const text = kind === 'text' ? (f.getText() || '') : kind === 'combo' ? (shown[0] || '') : '';
    const opts = kind === 'list' ? optionsOf(f).map(o => o.disp) : [];
    const all = (kind === 'list' ? opts.concat(shown) : [text]).join('').replace(/[\r\n\t]/g, '');
    const plan = await fontPlan(all, daFontKey(daText)); if (!plan) return false;
    if (!plan.std) {
      const ink = visibleMissing(plan.missing.filter(ch => (kind === 'list' ? shown.join('') : text).includes(ch)));
      if (kind !== 'list' && text.trim() && ![...text].some(ch => /\S/u.test(ch) && plan.fontOf(ch))) return false;
      try { if (!(await drawRuns(f, kind, { text, opts, shown, plan }))) return false; }
      catch (e) { console.warn('Galley forms: couldn’t draw', f.getName(), e); return false; }
      if (ink.length) dropped.push({ name: fieldTitle(f), chars: ink, offline: fontsFailed });
      return true;
    }
    // pdf-lib writes the font size it picked into each widget's DA; keep the form's own (often 0 = auto)
    const addedBS = [];
    const restore = () => {
      das.forEach(([w, da]) => { if (da) w.dict.set(N('DA'), da); else w.dict.delete(N('DA')); });
      if (value) acro.dict.set(N('V'), value); else acro.dict.delete(N('V'));
      addedBS.forEach(w => w.dict.delete(N('BS')));
    };
    try {
      // a border colour with no /BS: pdf-lib would stroke a hairline; draw the 1 pt (or /Border) width viewers and drawRuns use
      for (const w of acro.getWidgets()) {
        if (w.dict.has(N('BS'))) continue;
        let bc = null; try { const mk = w.getAppearanceCharacteristics(); bc = mk && mk.getBorderColor(); } catch (e) {}
        if (bc && bc.length) { w.dict.set(N('BS'), doc.context.obj({ W: borderWidth(w) })); addedBS.push(w); }
      }
      // choices show their display text, not the export value pdf-lib would draw: set it for the drawing only
      if (kind === 'combo') acro.dict.set(N('V'), L.PDFHexString.fromText(text));
      else if (kind === 'list') { if (!shown.length) acro.dict.delete(N('V')); else acro.dict.set(N('V'), shown.length === 1 ? L.PDFHexString.fromText(shown[0]) : doc.context.obj(shown.map(t => L.PDFHexString.fromText(t)))); }
      sizeFor(f, kind, plan.std, text, das);
      f.updateAppearances(plan.std);
      return true;
    } catch (e) { console.warn('Galley forms: couldn’t draw', f.getName(), e); return false; }
    finally { restore(); }
  }
  /* PDF content-stream helpers */
  const num = v => String(+(+v).toFixed(3));
  const colorOps = (c, stroke) => !c || !c.length ? '' : c.length === 1 ? `${num(c[0])} ${stroke ? 'G' : 'g'}` : c.length === 3 ? `${c.map(num).join(' ')} ${stroke ? 'RG' : 'rg'}` : c.length === 4 ? `${c.map(num).join(' ')} ${stroke ? 'K' : 'k'}` : '';
  /** The text colour a DA asks for ('0 g', '1 0 0 rg', '0 0 0 1 k'), as an operator string. */
  const daColor = da => { const m = /(?:^|\s)((?:-?[\d.]+\s+){0,3}-?[\d.]+)\s+(g|rg|k)(?=\s|$)/.exec(da || ''); if (!m) return '0 g'; const n = m[1].trim().split(/\s+/).map(Number); const want = { g: 1, rg: 3, k: 4 }[m[2]]; return n.length >= want ? `${n.slice(-want).map(num).join(' ')} ${m[2]}` : '0 g'; };
  /** A widget's border width: /BS /W, else /Border's third number, else 1 (the PDF default, as viewers draw it). */
  const borderWidth = w => {
    try {
      const bs = w.dict.lookup(N('BS')); if (bs instanceof L.PDFDict) { const v = bs.lookup(N('W')); return v && v.asNumber ? Math.max(0, v.asNumber()) : 1; }
      const b = w.dict.lookup(N('Border')); if (b instanceof L.PDFArray && b.size() >= 3) { const v = b.lookup(2); return v && v.asNumber ? Math.max(0, v.asNumber()) : 1; }
    } catch (e) {}
    return 1;
  };
  const metrics = font => { try { const fk = font.embedder.font; const u = fk.unitsPerEm || 1000; return { A: fk.ascent / u, D: Math.abs(fk.descent) / u }; } catch (e) { return { A: 0.9, D: 0.25 }; } };
  /** Draw a text, dropdown or list field's widgets with font runs (pdf-lib's own drawing takes one font).
      Matches the viewer: auto sizes from the same rules, text centred on the font's ascent + descent. */
  async function drawRuns(f, kind, { text, opts, shown, plan }) {
    const fonts = {}; for (const k of plan.keys) { const ft = await customFont(k); if (!ft) { fontsFailed = true; return false; } fonts[k] = ft; }
    const names = {}; plan.keys.forEach((k, i) => { names[k] = 'GF' + i; });
    const P = fonts[plan.primary]; const { A, D } = metrics(P); const LH = (A + D) * 1.2;
    const runs = s => { const out = []; for (const ch of s) { const k = plan.fontOf(ch); if (!k) continue; const r = out[out.length - 1]; if (r && r.k === k) r.t += ch; else out.push({ k, t: ch }); } return out; };
    const widthAt = (s, fs) => runs(s.replace(/[\r\n\t]/g, ' ')).reduce((w, r) => w + fonts[r.k].widthOfTextAtSize(r.t, fs), 0);
    const show = (s, x, y, fs) => { let o = '', cx = x; for (const r of runs(s)) { o += `/${names[r.k]} ${num(fs)} Tf 1 0 0 1 ${num(cx)} ${num(y)} Tm ${fonts[r.k].encodeText(r.t).toString()} Tj\n`; cx += fonts[r.k].widthOfTextAtSize(r.t, fs); } return o; };
    const acro = f.acroField;
    const fieldDA = (() => { const d = acro.dict.lookup(N('DA')); if (d && d.decodeText) return d.decodeText(); try { const a = form.acroForm.dict.lookup(N('DA')); return a && a.decodeText ? a.decodeText() : ''; } catch (e) { return ''; } })();
    let q = 0; try { const v = acro.dict.lookup(N('Q')); q = v && v.asNumber ? v.asNumber() : 0; } catch (e) {}
    const multi = kind === 'text' && f.isMultiline(); const comb = kind === 'text' && !multi && f.isCombed() && f.getMaxLength() > 0;
    for (const w of acro.getWidgets()) {
      const rect = w.getRectangle();
      let rot = 0, bc = null, bg = null, bw = 0;
      try { const mk = w.getAppearanceCharacteristics(); if (mk) { rot = (((mk.getRotation() || 0) % 360) + 360) % 360; bc = mk.getBorderColor(); bg = mk.getBackgroundColor(); } } catch (e) {}
      bw = borderWidth(w);
      if (rot % 90) rot = 0;
      const side = rot === 90 || rot === 270; const W = side ? rect.height : rect.width, H = side ? rect.width : rect.height;
      const wd = w.dict.lookup(N('DA')); const da = wd && wd.decodeText ? wd.decodeText() : fieldDA;
      let fs = daSize(da);
      let o = 'q\n';
      if (rot === 90) o += `0 1 -1 0 ${num(rect.width)} 0 cm\n`; else if (rot === 180) o += `-1 0 0 -1 ${num(rect.width)} ${num(rect.height)} cm\n`; else if (rot === 270) o += `0 -1 1 0 0 ${num(rect.height)} cm\n`;
      // background and border (/MK /BG, /BC), as pdf-lib draws them
      const fill = colorOps(bg, false), stroke = bw > 0 ? colorOps(bc, true) : '';
      if (fill || stroke) o += `q ${fill} ${stroke} ${stroke ? num(bw) + ' w' : ''} ${num(bw / 2)} ${num(bw / 2)} ${num(W - bw)} ${num(H - bw)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'} Q\n`;
      const pad = bw + (comb ? 0 : 1);
      o += `${num(pad)} ${num(pad)} ${num(Math.max(0, W - 2 * pad))} ${num(Math.max(0, H - 2 * pad))} re W n\n`;
      let body = '', marks = '';
      const tc = daColor(da);
      if (kind === 'list') {
        // rows as far apart as the viewer's list (and pdf-lib's Helvetica rows), not the taller Noto line
        const room = H - 2 * pad, rowsAt = z => Math.max(1, Math.floor(room / (z * LIST_ROW)));
        const sel = new Set(shown); const picked = opts.map((t, i) => sel.has(t) ? i : -1).filter(i => i >= 0);
        const span = picked.length ? picked[picked.length - 1] - picked[0] + 1 : 1;
        // auto size: the viewer's 11 pt, smaller (down to 6 pt) so every option shows when they can,
        // and (down to 4 pt) so every chosen option does
        if (!fs) {
          fs = Math.max(6, Math.min(11, Math.floor(room / (Math.max(1, opts.length) * LIST_ROW) * 2) / 2));
          while (fs > 4 && rowsAt(fs) < span) fs -= 0.5;
        }
        const lh = fs * LIST_ROW, top = H - pad, rows = rowsAt(fs);
        let start = 0; try { const ti = acro.dict.lookup(N('TI')); if (ti && ti.asNumber) start = Math.max(0, Math.min(opts.length - 1, ti.asNumber())); } catch (e) {}
        // scrolled so every chosen option shows; when they can't all, from the first one, with a warning
        if (picked.length) {
          const first = picked[0], last = picked[picked.length - 1];
          start = span <= rows ? Math.min(first, Math.max(start, last - rows + 1)) : first;
          if (span > rows) cutOff.add(fieldTitle(f));
        }
        for (let i = start, r = 0; i < opts.length && r <= rows; i++, r++) {
          const yTop = top - r * lh;
          if (sel.has(opts[i])) marks += `${num(pad)} ${num(yTop - lh)} ${num(W - 2 * pad)} ${num(lh)} re\n`;
          body += show(opts[i], pad + 1, yTop - (lh - (A + D) * fs) / 2 - A * fs, fs);
        }
        if (marks) marks = `q 0.6 0.757 0.855 rg\n${marks}f Q\n`;
      } else if (multi) {
        if (!fs) fs = multiSize(text, W, H, widthAt, LH);
        const lh = fs * LH; const lines = wrapLines(text, W - 4, t => widthAt(t, fs));
        lines.forEach((ln, i) => {
          const tw = widthAt(ln, fs); const x = q === 1 ? (W - tw) / 2 : q === 2 ? W - 2 - tw : 2;
          body += show(ln, x, H - 2 - i * lh - (lh - (A + D) * fs) / 2 - A * fs, fs);
        });
      } else if (comb) {
        const cells = f.getMaxLength(); const cw = W / cells;
        if (!fs) fs = combSize(W, H, cells, LH);
        const y = (H - (A + D) * fs) / 2 + D * fs;
        [...text].slice(0, cells).forEach((ch, i) => { if (!plan.fontOf(ch)) return; const tw = widthAt(ch, fs); body += show(ch, i * cw + (cw - tw) / 2, y, fs); });
      } else {
        const t = text.replace(/[\r\n]+/g, ' ');
        if (!fs) fs = singleSize(t, W, H, widthAt, LH);
        const tw = widthAt(t, fs); const al = kind === 'text' ? q : 0;
        const x = al === 1 ? (W - tw) / 2 : al === 2 ? W - 2 - tw : 2;
        // centred on ascent + descent, so descenders stay inside the box
        body += show(t, x, (H - (A + D) * fs) / 2 + D * fs, fs);
      }
      o += marks + `/Tx BMC\nq BT ${tc}\n${body}ET Q\nEMC\nQ\n`;
      const fontDict = {}; plan.keys.forEach(k => { fontDict[names[k]] = fonts[k].ref; });
      const stream = doc.context.flateStream(o, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, rect.width, rect.height], Resources: { Font: fontDict } });
      w.dict.set(N('AP'), doc.context.obj({ N: doc.context.register(stream) }));
    }
    return true;
  }
  // multiline with auto size: pdf-lib would grow the text to fill the box; use Acrobat's 12 pt and shrink instead.
  // comb with auto size: the viewer's rule (height, capped by the cell), so what you see is what's saved.
  function sizeFor(f, kind, font, text, das) {
    if (kind !== 'text') return;
    const multi = f.isMultiline(), comb = !multi && f.isCombed() && f.getMaxLength() > 0;
    if (!multi && !comb) return;
    const own = das.filter(([, d]) => d && d.decodeText); const da = own.length ? own[own.length - 1][1].decodeText() : '';
    if (daSize(da)) return;
    let w, r; try { w = f.acroField.getWidgets()[0]; r = w.getRectangle(); } catch (e) { return; }
    let rot = 0; try { const mk = w.dict.lookup(N('MK')); const rr = mk && mk.lookup && mk.lookup(N('R')); rot = rr && rr.asNumber ? rr.asNumber() : 0; } catch (e) {}
    const sideways = Math.abs(rot) % 180 === 90; const W = sideways ? r.height : r.width, H = sideways ? r.width : r.height;
    const line = font.heightAtSize(1) * 1.2;
    const fs = comb ? combSize(W, H, f.getMaxLength(), line) : multiSize(text, W, H, (t, z) => font.widthOfTextAtSize(t.replace(/[\r\n\t]/g, ''), z), line);
    if (own.length) own.forEach(([x, d]) => x.dict.set(N('DA'), L.PDFString.of(d.decodeText().replace(/([\d.]+)\s+Tf/, fs + ' Tf'))));
    else try { f.setFontSize(fs); } catch (e) {}
  }
  const shownOf = f => { const o = optionsOf(f); let sel = []; try { sel = f.getSelected() || []; } catch (e) {} return sel.map(s => (o.find(x => x.exp === s) || { disp: s }).disp); };
  const touched = new Set();
  for (const f of fields) {
    const kind = kindOf(L, f); if (kind === 'other') continue;
    const name = f.getName(); if (!(name in values)) continue;
    let ro = false; try { ro = f.isReadOnly(); } catch (e) {}
    if (ro) continue;
    const v = values[name]; const acro = f.acroField; let wrote = false;
    try {
      if (kind === 'text') {
        // MaxLen counts characters: cut by code points, so an emoji is never split in half
        let t = String(v ?? ''); const ml = f.getMaxLength(); if (ml !== undefined && ml > 0 && [...t].length > ml) t = [...t].slice(0, ml).join('');
        if (!f.isMultiline()) t = t.replace(/[\r\n]+/g, ' ');
        if ((f.getText() || '') === t) continue;
        // set /V directly: pdf-lib's setText counts MaxLen in UTF-16 units and refuses emoji near the limit
        if (t) acro.dict.set(N('V'), L.PDFHexString.fromText(t)); else acro.dict.delete(N('V'));
        wrote = true; touched.add(f);
        if (!(await appear(f, kind))) fallback.push({ f, name: fieldTitle(f) });
      } else if (kind === 'check' || kind === 'radio') {
        const want = isFilled(v) ? String(v) : 'Off';
        if (fieldValue(L, f, kind) === want) continue;
        const ws = acro.getWidgets(); let on = null;
        if (want !== 'Off') {
          // reuse the button's own name object: a name rebuilt from text can't hold every byte
          for (const w of ws) { const o = w.getOnValue(); if (o && o.decodeText() === want) { on = o; break; } }
          if (!on && ws.every(w => !w.getOnValue()) && [...want].every(c => c.codePointAt(0) <= 0xFF)) on = N(want);
          if (!on) { warnings.push(`“${fieldTitle(f)}” couldn’t be written into the PDF, because the choice doesn’t match any of its buttons. It’s left as it was.`); continue; }
        }
        const target = on || N('Off');
        acro.dict.set(N('V'), target); wrote = true;
        for (const w of ws) { const o = w.getOnValue(); w.setAppearanceState(o && o === target ? o : N('Off')); }
        try { if (f.needsAppearancesUpdate()) f.updateAppearances(); } catch (e) {}
      } else {
        // /V holds export values; /I the chosen options' positions. Not setValues: pdf-lib checks values
        // against the display text, so options with a separate export value couldn't be chosen.
        const opts = optionsOf(f);
        const arr = (Array.isArray(v) ? v : isFilled(v) ? [String(v)] : []).map(String);
        const cur = fieldValue(L, f, kind); const curA = Array.isArray(cur) ? cur : cur ? [cur] : [];
        if (arr.length === curA.length && arr.every((x, i) => x === curA[i])) continue;
        if (!arr.length) { acro.dict.delete(N('V')); acro.dict.delete(N('I')); }
        else {
          const enc = arr.map(s => L.PDFHexString.fromText(s));
          acro.dict.set(N('V'), enc.length === 1 ? enc[0] : doc.context.obj(enc));
          const idx = arr.map(s => opts.findIndex(o => o.exp === s));
          if (kind === 'list' && idx.every(i => i >= 0)) acro.dict.set(N('I'), doc.context.obj(idx.slice().sort((a, b) => a - b))); else acro.dict.delete(N('I'));
        }
        wrote = true; touched.add(f);
        const shown = arr.map(s => (opts.find(o => o.exp === s) || { disp: s }).disp);
        if (!(await appear(f, kind, shown))) fallback.push({ f, name: fieldTitle(f) });
      }
    } catch (e) {
      console.warn('Galley forms: couldn’t set', name, e);
      if (wrote) fallback.push({ f, name: fieldTitle(f) });
      else warnings.push(`“${fieldTitle(f)}” couldn’t be written into the PDF, so it’s left as it was.`);
    }
  }
  if (fallback.length) {
    if (flatten && fontsFailed) throw new Error(`Galley couldn’t download the font it needs to draw ${listNames(fallback.map(x => x.name))} into the page, so the PDF can’t be flattened. ${NEED_NET}`);
    if (flatten) throw new Error(`${listNames(fallback.map(x => x.name))} ${fallback.length === 1 ? 'uses' : 'use'} characters that can’t be drawn into the page here, so the PDF can’t be flattened. Download the filled PDF without flattening instead.`);
    // store the value and let the viewer draw it (Acrobat, Chrome and others do; some viewers may show it in a different font)
    for (const { f } of fallback) for (const w of f.acroField.getWidgets()) w.dict.delete(N('AP'));
    form.acroForm.dict.set(N('NeedAppearances'), L.PDFBool.True);
    warnings.push(`${listNames(fallback.map(x => x.name))} ${fallback.length === 1 ? 'uses' : 'use'} characters the PDF’s font can’t show${fontsFailed ? ', and the font that can didn’t download' : ''}. ${fallback.length === 1 ? 'The answer is' : 'The answers are'} saved in the file, but may look different (or be blank) in some PDF viewers.${fontsFailed ? ' ' + NEED_NET : ''}`);
  }
  if (cutOff.size) { const one = cutOff.size === 1; warnings.push(`${listNames([...cutOff])} ${one ? 'is' : 'are'} too small to show every option you chose, so ` + (flatten ? 'some of your choices don’t show in the flattened PDF.' : `some of your choices are out of view on the page. They’re saved in the ${one ? 'field' : 'fields'}.`)); }
  // a flattened PDF can't be fixed later: don't leave characters out just because a download failed
  const offline = dropped.filter(d => d.offline);
  if (flatten && offline.length) throw new Error(`Galley couldn’t download the font it needs to draw ${listNames(offline.map(d => d.name))} into the page, so the PDF can’t be flattened. ${NEED_NET}`);
  for (const { name, chars, offline } of dropped) {
    const c = chars.length ? chars.join(' ') : 'Some characters';
    if (offline) { warnings.push(`“${name}”: ${c} ${chars.length === 1 ? 'isn’t' : 'aren’t'} drawn on the page, because the font for ${chars.length === 1 ? 'it' : 'them'} didn’t download. The full answer is saved in the field. ${NEED_NET}`); continue; }
    warnings.push(flatten ? `“${name}”: ${c} can’t be drawn into the page, so ${chars.length === 1 ? 'it’s' : 'they’re'} left out of the flattened PDF.`
      : `“${name}”: ${c} can’t be drawn into the page, so ${chars.length === 1 ? 'it’s' : 'they’re'} left out of what the page shows. The full answer is saved in the field.`);
  }
  if (flatten) {
    for (const f of form.getFields()) {
      const kind = kindOf(L, f); let ws = []; try { ws = f.acroField.getWidgets(); } catch (e) {}
      // hidden fields stay invisible; fields with nothing to draw (unsigned signatures) are dropped
      if (ws.length && ws.every(w => widgetHidden(w))) { form.removeField(f); continue; }
      let ok = true;
      try {
        if (!touched.has(f) && f.needsAppearancesUpdate()) {
          if (kind === 'text' || kind === 'combo' || kind === 'list') ok = await appear(f, kind, kind === 'text' ? [] : shownOf(f));
          else if (kind !== 'other') f.updateAppearances();
        }
      } catch (e) { ok = false; }
      const drawable = ws.every(w => { try { const n = w.getAppearances(); return n && n.normal; } catch (e) { return false; } });
      if (!ok && kind !== 'other') throw new Error(fontsFailed ? `Galley couldn’t download the font it needs to draw “${fieldTitle(f)}” into the page, so the PDF can’t be flattened. ${NEED_NET}` : `“${fieldTitle(f)}” can’t be drawn into the page here, so the PDF can’t be flattened. Download the filled PDF without flattening instead.`);
      if (!drawable) form.removeField(f);
    }
    form.flatten({ updateFieldAppearances: false });
  }
  const out = await doc.save({ updateFieldAppearances: false });
  return { bytes: out, warnings };
}
/* pdf.js writes no appearance for a field when the form has /NeedAppearances true (viewers are to draw
   them). Apple's PDF apps (Preview, Quick Look, iOS) don't, so they'd show those answers blank. pdf.js reads
   the flag from the file's bytes, and booleans aren't encrypted: it's hidden ('true' → 'null', the same
   length, so nothing moves) while pdf.js writes, then put back. Returns the offsets of 'true'. */
const latin1 = u8 => new TextDecoder('latin1').decode(u8);   // one character per byte
function needAppearancesAt(u8) {
  const s = latin1(u8); const at = []; const re = /\/NeedAppearances\s*true(?![A-Za-z0-9])/g; let m;
  while ((m = re.exec(s))) at.push(m.index + m[0].length - 4);
  return at;
}
const setWord = (u8, at, w) => { for (const i of at) for (let k = 0; k < 4; k++) u8[i + k] = w.charCodeAt(k); };
/** Write values into an owner-password PDF with pdf.js: the answers go in as an incremental update that
    pdf.js encrypts with the file's own key, so the security settings stay as they were. pdf.js draws the
    appearances with the form's fonts; text those fonts can't draw gets none (viewers are asked to draw it). */
async function writeSecured(bytes, values) {
  const flagAt = needAppearancesAt(bytes);
  if (flagAt.length) { bytes = bytes.slice(); setWord(bytes, flagAt, 'null'); }
  const pdf = await openSecured(bytes);
  try {
    const st = pdf.annotationStorage; const warnings = [];
    const ws = await securedWidgets(pdf);
    const titles = uniqueLabels([...new Map(ws.map(({ a }) => [a.fieldName, { name: a.fieldName, tu: a.alternativeText || '' }])).values()]);
    const garbled = new Set(), cleared = new Set();
    const fillable = a => pjKind(a) !== 'other' && !a.readOnly && !((a.fieldFlags || 0) & FLAG.readOnly);
    // an answer already in the file with no appearance (the form leaves drawing to viewers, or an earlier
    // download had characters its fonts lack): pdf.js draws it again when it's given the widget's rotation
    const redraw = a => { if (!a.hasAppearance && isFilled(a.fieldValue)) st.setValue(a.id, { value: a.fieldValue, rotation: a.rotation || 0 }); };
    for (const { a } of ws) {
      if (!fillable(a)) continue;
      const name = a.fieldName, kind = pjKind(a);
      if (!(name in values)) { if (kind !== 'check' && kind !== 'radio') redraw(a); continue; }
      const v = values[name]; const title = titles.get(name) || humanName(name, a.alternativeText);
      if (kind === 'text') {
        let t = String(v ?? ''); if (a.maxLen > 0) t = cut(t, a.maxLen); if (!a.multiLine) t = t.replace(/[\r\n]+/g, ' ');
        if (t === (a.fieldValue || '')) { redraw(a); continue; }
        st.setValue(a.id, { value: t });
      } else if (kind === 'check' || kind === 'radio') {
        const on = String(kind === 'radio' ? a.buttonValue : a.exportValue);
        const want = isFilled(v) && String(v) === on, was = a.fieldValue === on;
        if (want !== was) st.setValue(a.id, { value: want });
        if (kind === 'radio' && !isFilled(v) && isFilled(a.fieldValue)) cleared.add(title);
      } else {
        const arr = (Array.isArray(v) ? v : isFilled(v) ? [String(v)] : []).map(String);
        const cur = Array.isArray(a.fieldValue) ? a.fieldValue : a.fieldValue ? [a.fieldValue] : [];
        if (arr.length === cur.length && arr.every((x, i) => x === cur[i])) { redraw(a); continue; }
        st.setValue(a.id, { value: kind === 'list' ? arr : arr[0] || '' });
        const shown = kind === 'list' ? (a.options || []).map(o => String(o.displayValue ?? '')) : arr.map(x => { const o = (a.options || []).find(o => o.exportValue === x); return String(o ? o.displayValue : x); });
        if (!shown.every(winAnsi)) garbled.add(title);
      }
    }
    let out = await pdf.saveDocument();
    // put the form's own /NeedAppearances back (pdf.js appends its update after the original bytes)
    if (flagAt.length && flagAt.every(i => i + 4 <= out.length && latin1(out.subarray(i, i + 4)) === 'null')) { out = out.slice(); setWord(out, flagAt, 'true'); }
    /* Answers with no appearance after all: characters the form's fonts lack (pdf.js leaves those to
       viewers), or a flag that couldn't be hidden. Apple's PDF apps show them blank: say so. */
    const blank = new Set(), fonts = new Set();
    let back = null;
    try {
      const copy = out.slice(); setWord(copy, needAppearancesAt(copy), 'null');
      back = await (await needPdfJs()).getDocument({ data: copy, ...PDFJS_OPTS() }).promise;
      for (const { a } of await securedWidgets(back)) {
        const kind = pjKind(a); if (!fillable(a) || pjHidden(a) || kind === 'check' || kind === 'radio' || a.hasAppearance || !isFilled(a.fieldValue)) continue;
        if (kind === 'text' && !String(a.fieldValue).trim()) continue;
        const title = titles.get(a.fieldName) || humanName(a.fieldName, a.alternativeText); blank.add(title);
        const text = kind === 'text' ? [String(a.fieldValue)] : (a.options || []).map(o => String(o.displayValue ?? ''));
        if (!text.every(winAnsi)) fonts.add(title);
      }
    } catch (e) { console.warn('Galley forms: couldn’t check the saved PDF', e); }
    finally { if (back) { try { back.destroy(); } catch (e) {} } }
    const apps = n => `some PDF apps, such as Preview on Mac and iPhone, may show ${n === 1 ? 'it' : 'them'} blank. Adobe Acrobat and web browsers show ${n === 1 ? 'it' : 'them'}`;
    const byFont = [...blank].filter(t => fonts.has(t)), other = [...blank].filter(t => !fonts.has(t));
    if (byFont.length) warnings.push(`${listNames(byFont)} ${byFont.length === 1 ? 'uses' : 'use'} characters this PDF’s fonts don’t include. ${byFont.length === 1 ? 'The answer is' : 'The answers are'} saved, but ${apps(byFont.length)}.`);
    if (other.length) warnings.push(`${listNames(other)} ${other.length === 1 ? 'is' : 'are'} saved, but ${apps(other.length)}.`);
    garbled.forEach(t => { if (blank.has(t)) garbled.delete(t); });
    if (garbled.size) warnings.push(`${listNames([...garbled])} ${garbled.size === 1 ? 'has' : 'have'} options in characters this PDF’s fonts don’t include, so some PDF apps may show them garbled. Your choices are saved correctly.`);
    if (cleared.size) warnings.push(`Galley can’t clear ${listNames([...cleared])} in a secured PDF like this one, so ${cleared.size === 1 ? 'it keeps its' : 'they keep their'} earlier choice in the download.`);
    return { bytes: out, warnings };
  } finally { try { pdf.destroy(); } catch (e) {} }
}

/* ───────────── library API ───────────── */
function setFlag(id, k, v) {
  const e = entry(id); if (!e) return; const now = Date.now();
  upsert({ id, [k]: v, updated: k === 'trashed' || k === 'title' ? now : e.updated, synced: false });
  if (k === 'trashed' || k === 'title') { const r = readVals(id); if (r) { r.updated = now; writeVals(id, r); } }
  queueRemote(id, 0); emit('list');
}
function makeEntry({ id, title, pages, names, values, labels, size, created, updated, trashed, pinned, asset, secured }) {
  const now = Date.now();
  const when = t => (+t > 0 && +t <= now + 864e5 ? +t : 0);
  updated = when(updated) || now; created = Math.min(when(created) || updated, updated);
  const rec = { values, updated, names }; if (labels && Object.keys(labels).length) rec.labels = labels;
  if (!writeVals(id, rec)) emit({ warn: 'This browser is out of storage, so this form’s answers are kept only until you close the page. Empty the trash or delete old documents.' });
  const ok = upsert({ id, title, pages, fields: names.length, filled: filledCount(rec), size, created, updated, trashed: !!trashed, pinned: !!pinned, synced: false, asset: asset || null, secured: !!secured });
  if (!ok) { index = index.filter(e => e.id !== id); LS.del(K.vals(id)); memVals.delete(id); throw new Error('This browser is out of storage, so the form couldn’t be added. Empty the trash or delete forms you no longer need, then try again.'); }
}

const Forms = {
  get status() { return status; },
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  init() { if (!started) { started = true; connect(); } return Forms; },
  list({ trashed = false, q = '' } = {}) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return index.filter(e => !!e.trashed === trashed)
      .filter(e => {
        if (!words.length) return true;
        const t = fold(e.title); const rest = words.filter(w => !t.includes(w)); if (!rest.length) return true;
        const r = readVals(e.id); if (!r) return false;
        const body = fold(Object.values(r.values).filter(isFilled).map(v => Array.isArray(v) ? v.join(' ') : v).join(' '));
        return rest.every(w => body.includes(w));
      })
      .sort((a, b) => (b.pinned - a.pinned) || ((b.updated || 0) - (a.updated || 0)));
  },
  count(trashed = false) { return index.filter(e => !!e.trashed === trashed).length; },
  entry,

  async add(file, { name } = {}) {
    if (!file || typeof file.arrayBuffer !== 'function') throw new Error(ERR.notPdf);
    let bytes; try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) { throw new Error('That file couldn’t be read. Try choosing it again.'); }
    const info = await inspect(bytes, String(file.name || name || ''));
    const id = newId();
    const title = String(name || file.name || 'Untitled form').replace(/\.pdf$/i, '').trim().slice(0, 200) || 'Untitled form';
    await Bytes.put(id, bytes);
    try { makeEntry({ id, title, pages: info.pages, names: info.names, values: info.values, labels: info.labels, size: bytes.length, secured: info.secured }); }
    catch (e) { Bytes.del(id); throw e; }
    queueRemote(id, 0); emit('list');
    return id;
  },
  rename(id, title) { title = String(title || '').trim().slice(0, 200); if (!title || !entry(id)) return; setFlag(id, 'title', title); },
  duplicate(id) {
    const e = entry(id); if (!e) return null; const r = readVals(id) || { values: {}, names: null };
    fresh(); const taken = new Set(index.map(x => x.title)); let title = copyName(e.title);
    for (let k = 0; k < 200 && taken.has(title); k++) title = copyName(title);
    const nid = newId();
    makeEntry({ id: nid, title, pages: e.pages, names: r.names || Object.keys(r.values), values: JSON.parse(JSON.stringify(r.values)), labels: r.labels, size: e.size, asset: e.asset, secured: e.secured });
    const th = Forms.thumbnail(id); if (th && !LS.set(K.thumb(nid), th)) memThumbs.set(nid, th);
    const job = (async () => { const b = await Bytes.get(id); if (b) await Bytes.put(nid, b); })();
    copying.set(nid, job); job.catch(() => {}).finally(() => { copying.delete(nid); queueRemote(nid, 0); });
    emit('list');
    return nid;
  },
  pin(id, on) { setFlag(id, 'pinned', !!on); },
  trash(id) { setFlag(id, 'trashed', true); },
  restore(id) { setFlag(id, 'trashed', false); },
  purge(id) {
    const e = entry(id); fresh();
    index = index.filter(x => x.id !== id); saveIndex(); LS.del(K.vals(id)); LS.del(K.thumb(id)); LS.del(K.oldThumb(id)); memThumbs.delete(id); memVals.delete(id); Bytes.del(id);
    clearTimeout(pending.get(id)); pending.delete(id);
    if (coll) coll.doc(id).delete().catch(() => {});
    if (assets && e && e.asset && !index.some(x => x.asset === e.asset)) Promise.resolve().then(() => assets.delete(e.asset)).catch(() => {});
    emit('list');
  },
  emptyTrash() { fresh(); index.filter(e => e.trashed).map(e => e.id).forEach(id => Forms.purge(id)); },

  async filledBytes(id, { flatten = false, quiet = false, onStatus = null } = {}) {
    const bytes = await getBytes(id); const r = readVals(id) || { values: {} };
    let res;
    fontNote = onStatus;
    try { res = await writeFilled(bytes, r.values, { flatten }); }
    catch (e) {
      if (e.code !== 'encrypted') throw e;
      // locked with an owner password: pdf.js writes it, encrypted as before; it can't be flattened here
      if (flatten) throw new Error(ERR.noFlatten);
      res = await writeSecured(bytes, r.values);
    } finally { if (fontNote === onStatus) fontNote = null; }
    const { bytes: out, warnings } = res;
    if (warnings.length) { out.galleyWarnings = warnings; if (!quiet) warnings.forEach(w => emit({ warn: w })); }
    return out;
  },
  async originalBytes(id) { return (await getBytes(id)).slice(); },

  thumbnail(id) {
    if (LS.get(K.oldThumb(id)) !== null) LS.del(K.oldThumb(id));
    const t = memThumbs.get(id) || LS.get(K.thumb(id));
    return typeof t === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(t) ? t : null;
  },
  async makeThumbnail(id, { width = 300 } = {}) {
    const have = Forms.thumbnail(id); if (have) return have;
    let lib; try { lib = await needPdfJs(); } catch (e) { throw Object.assign(new Error(e.message), { code: 'lib' }); }
    const bytes = await getBytes(id);
    let pdf = null;
    try {
      try { lib.verbosity = 0; } catch (e) {}
      pdf = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: true, cMapUrl: libURL('pdfjsCmaps'), cMapPacked: true, standardFontDataUrl: libURL('pdfjsFonts'), verbosity: 0, enableXfa: false }).promise;
      const page = await pdf.getPage(1);
      const vp0 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: width / vp0.width });
      const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      const ctx = cv.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      // ENABLE: the fields' own drawing (boxes, values already in the PDF) shows, so the card looks like the form
      await page.render({ canvasContext: ctx, viewport: vp, annotationMode: lib.AnnotationMode.ENABLE }).promise;
      const url = cv.toDataURL('image/jpeg', 0.72); cv.width = cv.height = 0;
      if (!entry(id)) return url;
      if (LS.set(K.thumb(id), url)) memThumbs.delete(id); else memThumbs.set(id, url);
      return url;
    } finally { if (pdf) { try { pdf.destroy(); } catch (e) {} } }
  },
  countNew(items) {
    if (!Array.isArray(items)) return { total: 0, fresh: 0, skipped: 0 };
    fresh(); let total = 0, n = 0, skipped = 0;
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      const hasPdf = typeof it.pdf === 'string' && it.pdf, hasAsset = typeof it.asset === 'string' && /^[\w-]{1,200}$/.test(it.asset);
      if (!hasPdf && !hasAsset) continue;
      const have = typeof it.id === 'string' && entry(it.id);
      const same = have && JSON.stringify((readVals(it.id) || {}).values) === JSON.stringify(cleanValues(it.values));
      // a PDF kept only in the claude.ai account can't be fetched anywhere else
      if (!hasPdf && !onClaude()) { if (!same) skipped++; continue; }
      total++;
      if (same) continue;
      n++;
    }
    return { total, fresh: n, skipped };
  },

  async backupItems({ withPdf = true } = {}) {
    fresh(); const items = [];
    for (const e of index) {
      const r = readVals(e.id) || { values: {} };
      const it = { id: e.id, title: e.title, values: r.values, created: e.created, updated: e.updated, pinned: !!e.pinned, trashed: !!e.trashed, pages: e.pages, fields: e.fields, size: e.size, asset: e.asset || null, secured: !!e.secured };
      if (withPdf) { try { it.pdf = toB64(await getBytes(e.id)); } catch (err) { it.pdf = null; } }
      items.push(it);
    }
    return items;
  },
  async restoreItems(items) {
    if (!Array.isArray(items)) return 0;
    fresh(); let n = 0;
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      const have = typeof it.id === 'string' && entry(it.id);
      if (have && JSON.stringify((readVals(it.id) || {}).values) === JSON.stringify(cleanValues(it.values))) continue;
      let bytes = null; try { if (typeof it.pdf === 'string' && it.pdf) bytes = fromB64(it.pdf); } catch (e) { bytes = null; }
      const asset = typeof it.asset === 'string' && /^[\w-]{1,200}$/.test(it.asset) ? it.asset : null;
      let info;
      if (bytes) { try { info = await inspect(bytes); } catch (e) { continue; } }
      else if (asset && onClaude()) info = { pages: +it.pages || 0, names: Object.keys(cleanValues(it.values)), values: {}, secured: !!it.secured };
      else continue;
      const keep = typeof it.id === 'string' && /^f[\w-]{3,60}$/.test(it.id) && !have && (!coll || remoteLoaded);
      const id = keep ? it.id : newId();
      if (bytes) await Bytes.put(id, bytes);
      const values = { ...info.values, ...cleanValues(it.values) };
      makeEntry({ id, title: String(it.title || 'Untitled form').slice(0, 200), pages: info.pages, names: info.names, values, labels: info.labels, size: bytes ? bytes.length : +it.size || 0, created: it.created, updated: it.updated, trashed: it.trashed, pinned: it.pinned, asset: bytes ? null : asset, secured: info.secured });
      queueRemote(id, 0); n++;
    }
    if (n) emit('list');
    return n;
  },

  open(id, host, opts) { return openViewer(id, host, opts || {}); }
};

/* ───────────── the viewer ───────────── */
const PT = 96 / 72;                 // CSS pixels per PDF point at 100%
let viewerSeq = 0;
let measureCtx = null;
function textWidth(s, font) { measureCtx = measureCtx || document.createElement('canvas').getContext('2d'); measureCtx.font = font; return measureCtx.measureText(s).width; }
const PAGE_FONT = 'Helvetica, Arial, "Liberation Sans", sans-serif';
const COMB_FONT = '"Courier New", Courier, "Liberation Mono", monospace';
const SERIF_FONT = '"Times New Roman", Times, "Liberation Serif", serif';
const UNI_FONT = '"Noto Sans", Helvetica, Arial, sans-serif';
const CSS_FONT = { Helvetica: PAGE_FONT, HelveticaBold: PAGE_FONT, Courier: COMB_FONT, CourierBold: COMB_FONT, TimesRoman: SERIF_FONT, TimesRomanBold: SERIF_FONT };
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const ALT_N = IS_MAC ? '⌥N' : 'Alt N';
/* /MK /CA: the ZapfDingbats character a checkbox draws when on */
const cut = (s, n) => n > 0 && [...s].length > n ? [...s].slice(0, n).join('') : s;   // to n characters (code points)
const rgb = c => c && c.length >= 3 ? `rgb(${c[0]},${c[1]},${c[2]})` : '';
const CA_CLASS = { '4': '', '8': 'gf-ca-cross', 'l': 'gf-ca-circle', 'H': 'gf-ca-star', 'u': 'gf-ca-diamond', 'n': 'gf-ca-square' };

async function openViewer(id, host, { toast = () => {}, onTitle = () => {}, onState = () => {}, onAction = null, onPage = () => {} }) {
  const seq = ++viewerSeq;
  host.textContent = '';
  const root = el('div', 'gf'); host.appendChild(root);
  const bar = el('div', 'gf-bar', { role: 'toolbar', 'aria-label': 'Form' });
  const stat = el('span', 'gf-stat', { role: 'status', 'aria-live': 'polite' });
  const note = el('p', 'gf-note'); note.hidden = true;
  const bNext = el('button', 'gf-btn', { type: 'button', 'aria-keyshortcuts': 'Alt+N', title: `Next empty field (${IS_MAC ? '⌥N' : 'Alt+N'})` });
  bNext.append(el('span', 'gf-lg', { text: 'Next empty field' }), el('span', 'gf-sm', { text: 'Next empty' }), el('kbd', '', { text: ALT_N }));
  const zoomBox = el('div', 'gf-zoom', { role: 'group', 'aria-label': 'Zoom' });
  const pctId = 'gfpct' + seq;
  const bFit = el('button', 'gf-zb', { type: 'button', text: 'Fit', 'aria-pressed': 'true', title: 'Fit the page width' });
  const bOut = el('button', 'gf-zb', { type: 'button', text: '−', 'aria-label': 'Zoom out', 'aria-describedby': pctId });
  const pct = el('span', 'gf-pct', { id: pctId });
  const bIn = el('button', 'gf-zb', { type: 'button', text: '+', 'aria-label': 'Zoom in', 'aria-describedby': pctId });
  zoomBox.append(bFit, bOut, pct, bIn);
  const bClear = el('button', 'gf-btn', { type: 'button', text: 'Clear all' });
  const confirmRow = el('div', 'gf-confirm', { role: 'group', 'aria-label': 'Clear all answers?' }); confirmRow.hidden = true;
  const cYes = el('button', 'gf-btn gf-danger', { type: 'button', text: 'Clear all' });
  const cNo = el('button', 'gf-btn', { type: 'button', text: 'Cancel' });
  const cQ = el('span', 'gf-q', { text: 'Clear all answers?' });
  confirmRow.append(cQ, cNo, cYes);
  const tools = el('div', 'gf-tools'); tools.append(bNext, el('span', 'gf-sp'), zoomBox, bClear);
  bar.append(stat, note, tools, confirmRow);
  // focusable, so the pages scroll from the keyboard in every browser
  const desk = el('div', 'gf-desk', { tabindex: '0', role: 'region', 'aria-label': 'Form pages' }); const pagesEl = el('div', 'gf-pages'); desk.appendChild(pagesEl);
  root.append(bar, desk);
  const say = el('div', 'gf-msg', { role: 'status' }); say.textContent = 'Opening the form…'; pagesEl.appendChild(say);
  [bNext, bFit, bOut, bIn, bClear].forEach(b => b.disabled = true);

  let closed = false, pdf = null, io = null, ro = null, failed = false;
  const fields = new Map();          // name -> {name, kind, widgets:[{el, input, data, page}], readOnly, required, fillable, value, export?}
  const pages = [];
  let S = PT, fitMode = true, saveTimer = null, dirty = false, unsubscribe = null;
  const showError = msg => {
    failed = true; pagesEl.textContent = '';
    const box = el('div', 'gf-msg gf-err', { role: 'alert' });
    box.append(el('strong', '', { text: 'This form can’t be shown.' }), el('p', '', { text: msg }));
    if (onAction) {
      const acts = el('div', 'gf-acts');
      const again = el('button', 'gf-btn', { type: 'button', text: 'Add the PDF again' });
      const back = el('button', 'gf-btn', { type: 'button', text: 'Back to your documents' });
      again.addEventListener('click', () => onAction('pdf')); back.addEventListener('click', () => onAction('library'));
      acts.append(again, back); box.appendChild(acts);
      requestAnimationFrame(() => { if (!closed && again.isConnected) again.focus(); });
    }
    pagesEl.appendChild(box); stat.textContent = ''; note.hidden = true;
  };
  // answers typed in the last moment before the page goes away are written now, not lost
  const onHide = () => { if (dirty && !closed) commit(); flushAll(); };
  const onVis = () => { if (document.visibilityState === 'hidden') onHide(); };
  addEventListener('pagehide', onHide); document.addEventListener('visibilitychange', onVis);
  const ctrl = {
    close() {
      if (closed) return;
      if (dirty) commit();
      closed = true;
      removeEventListener('pagehide', onHide); document.removeEventListener('visibilitychange', onVis);
      if (io) io.disconnect(); if (ro) ro.disconnect(); if (unsubscribe) unsubscribe();
      pages.forEach(p => { if (p.task) try { p.task.cancel(); } catch (e) {} });
      if (pdf) { try { pdf.destroy(); } catch (e) {} pdf = null; }
      document.removeEventListener('keydown', onKey);
      if (root.isConnected) host.textContent = '';
    },
    get dirty() { return dirty; },
    get error() { return failed; },
    async save() { if (dirty) commit(); },
    focusFirstEmpty({ required = false } = {}) { return nextEmpty(true, required); },
    get stats() { return stats(); },
    clearAll() { clearAll(); },
    zoom(z) { setZoom(z); }
  };

  // the app opened something else in this host while this one was loading: stop and clean up
  function stale() { if (!closed && !root.isConnected) ctrl.close(); return closed; }
  const e0 = entry(id);
  if (!e0) { showError('That form is no longer in your library.'); return ctrl; }
  onTitle(e0.title);
  let rec = readVals(id) || { values: {}, updated: 0, names: null };
  let labels = rec.labels;

  let lib, bytes;
  try { [lib, bytes] = await Promise.all([needPdfJs(), getBytes(id)]); }
  catch (err) { if (!closed) showError(err.message); return ctrl; }
  if (stale()) return ctrl;
  // forms added by an older Galley have no per-widget details (button names as pdf-lib reads them,
  // rotation, checkbox marks): read them once with pdf-lib and keep them with the answers
  let winfo = labels && labels.__w && typeof labels.__w === 'object' ? labels.__w : null;
  let winfoNew = false;
  if (!winfo && !e0.secured) {
    try {
      const L = await needPdfLib(); const d = await L.PDFDocument.load(bytes, { updateMetadata: false });
      const { fields: fl } = getForm(L, d); winfo = widgetInfo(L, fl); winfoNew = true;
    } catch (e) { winfo = {}; }
    if (stale()) return ctrl;
  }
  try {
    try { lib.verbosity = 0; } catch (e) {}
    const task = lib.getDocument({ data: bytes.slice(), ...PDFJS_OPTS() });
    pdf = await task.promise;
  } catch (err) {
    showError(err && err.name === 'PasswordException' ? ERR.encrypted : ERR.damaged); return ctrl;
  }
  if (stale()) return ctrl;
  if (pdf.isPureXfa) { showError(ERR.xfa); return ctrl; }

  /* pages and widgets */
  const n = pdf.numPages; const all = [];
  try {
    for (let i = 1; i <= n; i++) {
      if (n > 3 && (i === 1 || i % 5 === 0)) say.textContent = `Reading page ${i} of ${n}…`;
      const page = await pdf.getPage(i); if (stale()) return ctrl;
      const vp = page.getViewport({ scale: 1 });
      let annots = []; try { annots = await page.getAnnotations({ intent: 'display' }); } catch (e) {}
      pages.push({ i, page, w: vp.width, h: vp.height, vp, rot: ((vp.rotation || 0) % 360 + 360) % 360, el: null, canvas: null, rendered: 0, task: null, visible: false });
      annots.forEach((a, k) => { if (a.subtype === 'Widget' && a.fieldName && ['Tx', 'Btn', 'Ch'].includes(a.fieldType)) all.push({ a, p: i - 1, k }); });
    }
  } catch (err) { showError(ERR.damaged); return ctrl; }
  pagesEl.textContent = '';

  /* field model */
  let migrated = false;
  for (const { a } of all) {
    if (a.fieldType === 'Btn' && a.pushButton) continue;
    const kind = a.fieldType === 'Tx' ? 'text' : a.fieldType === 'Ch' ? (a.combo ? 'combo' : 'list') : (a.radioButton ? 'radio' : 'check');
    let f = fields.get(a.fieldName);
    if (!f) {
      const ff = a.fieldFlags || 0;
      f = { name: a.fieldName, kind, widgets: [], readOnly: !!a.readOnly || !!(ff & FLAG.readOnly), required: !!a.required || !!(ff & FLAG.required), label: a.alternativeText || (labels && labels.__tu && typeof labels.__tu[a.fieldName] === 'string' ? labels.__tu[a.fieldName] : ''), editable: !!(ff & FLAG.edit), multi: !!a.multiSelect, options: a.options || [] };
      const pv = a.fieldValue;
      let v = rec.values[a.fieldName];
      if (v === undefined) v = kind === 'list' ? (Array.isArray(pv) ? pv : pv ? [pv] : []) : kind === 'combo' ? (Array.isArray(pv) ? pv[0] || '' : pv || '') : kind === 'text' ? (pv || '') : (pv && pv !== 'Off' ? String(pv) : 'Off');
      if (kind === 'list' && !Array.isArray(v)) v = v ? [String(v)] : [];
      if (kind !== 'list' && Array.isArray(v)) v = v[0] || '';
      f.value = v; fields.set(a.fieldName, f);
    }
    f.widgets.push({ a, info: (winfo && a.id && winfo[a.id]) || {} });
  }
  fields.forEach(f => {
    f.fillable = !f.readOnly && f.widgets.some(w => !isHidden(w.a));
    if (f.kind !== 'check' && f.kind !== 'radio') return;
    // each button's on-state as the writer (pdf-lib) reads it; pdf.js decodes some names differently
    f.widgets.forEach(w => { const pj = f.kind === 'radio' ? w.a.buttonValue : w.a.exportValue; w.pj = pj == null ? 'Yes' : String(pj); w.exp = typeof w.info.on === 'string' ? w.info.on : w.pj; });
    // answers saved with pdf.js's reading of the name: map them to the button they meant, once
    if (isFilled(f.value) && !f.widgets.some(w => w.exp === f.value)) {
      const w = f.widgets.find(x => x.pj === String(f.value));
      if (w) { f.value = w.exp; migrated = true; }
    }
  });

  /* accessible names: unique within the form ('Employer 1: address', not 'Address' twice) */
  const names = uniqueLabels([...fields.values()].map(f => ({ name: f.name, tu: f.label })));

  /* build pages */
  const ns = 'gf' + seq + '-' + Math.random().toString(36).slice(2, 6);
  for (const p of pages) {
    const sec = el('section', 'gf-page', { 'aria-label': `Page ${p.i} of ${n}` });
    sec.style.setProperty('--pw', p.w); sec.style.setProperty('--ph', p.h);
    const cv = el('canvas', 'gf-cv', { 'aria-hidden': 'true' }); cv.width = 0; cv.height = 0;
    const layer = el('div', 'gf-layer');
    sec.append(cv, layer); pagesEl.appendChild(sec);
    p.el = sec; p.canvas = cv; p.layer = layer; sec._gfPage = p;
    // tab order: top to bottom, then left to right (rows within 4 pt count as one line)
    const ws = all.filter(x => x.p === p.i - 1).map(x => ({ x, r: rectOf(p.vp, x.a.rect) }));
    ws.sort((A, B) => (Math.abs(A.r.y - B.r.y) > 4 ? A.r.y - B.r.y : A.r.x - B.r.x) || A.x.k - B.x.k);
    for (const { x, r } of ws) {
      const f = fields.get(x.a.fieldName); if (!f || isHidden(x.a)) continue;
      const w = f.widgets.find(w => w.a === x.a); if (!w) continue;
      buildWidget(f, w, r, p, layer, ns);
    }
  }
  syncAll();
  [bNext, bFit, bOut, bIn, bClear].forEach(b => b.disabled = false);
  updateStats();
  if (!fieldsCount()) {
    // nothing to fill: say so where it stays, and drop the controls that would do nothing
    bNext.hidden = true; bClear.hidden = true;
    note.textContent = 'This PDF has no fields to fill in. You can still view and download it.'; note.hidden = false;
  }
  if (winfoNew) { labels = { ...(labels || {}), __w: winfo }; rec = { ...rec, labels }; writeVals(id, rec); }
  if (migrated) changed();

  function isHidden(a) { const fl = a.annotationFlags || 0; return !!a.hidden || !!(fl & 2) || !!(fl & 32); }
  function rectOf(vp, rect) {
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(rect);
    const x = Math.min(x1, x2), y = Math.min(y1, y2);
    return { x, y, w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }
  function labelFor(f, extra) {
    let t = names.get(f.name) || humanName(f.name, f.label);
    if (extra) t += ': ' + extra;
    return t;
  }
  function buildWidget(f, w, r, p, layer, nsKey) {
    const a = w.a;
    const box = el(f.kind === 'check' || f.kind === 'radio' ? 'label' : 'div', 'gf-w gf-' + f.kind);
    box.style.left = (r.x / p.w * 100) + '%'; box.style.top = (r.y / p.h * 100) + '%';
    box.style.width = (r.w / p.w * 100) + '%'; box.style.height = (r.h / p.h * 100) + '%';
    if (f.readOnly) box.classList.add('gf-ro');
    if (f.required && !f.readOnly) box.classList.add('gf-req');
    const da = a.defaultAppearanceData || {};
    const col = da.fontColor && da.fontColor.length >= 3 ? `rgb(${da.fontColor[0]},${da.fontColor[1]},${da.fontColor[2]})` : '#000';
    box.style.color = col;
    // the form's own font (its DA): Helvetica, Courier or Times, as the written PDF uses
    w.fontKey = daFontKey(da.fontName ? '/' + da.fontName + ' 0 Tf' : ''); w.family = CSS_FONT[w.fontKey] || PAGE_FONT;
    box.style.setProperty('--ff', w.family); if (/Bold$/.test(w.fontKey)) box.style.setProperty('--fw', '700');
    // the border and background the form asks for (/MK /BC, /BG): pdf.js leaves fillable widgets' own drawing out
    const bc = rgb(a.borderColor), bg = rgb(a.backgroundColor), bs = a.borderStyle || {}, bw = typeof bs.width === 'number' ? bs.width : 1;
    if (!f.readOnly && ((bc && bw > 0) || bg)) {
      const bd = el('span', 'gf-bd', { 'aria-hidden': 'true' });
      if (bc && bw > 0) { bd.style.setProperty('--bc', bc); bd.style.setProperty('--bw', Math.min(bw, 6)); if (bs.style === 2) bd.classList.add('gf-dash'); if (bs.style === 5) bd.classList.add('gf-under'); }
      if (bg) bd.style.background = bg;
      if (f.kind === 'radio') bd.classList.add('gf-round');
      box.appendChild(bd); box.classList.add('gf-hasbd');
    }
    // turned text: the page's /Rotate less the widget's own /MK /R; the control is laid out unturned and rotated
    const rot = ((p.rot - (a.rotation || 0)) % 360 + 360) % 360;
    const side = rot === 90 || rot === 270;
    const wPt = side ? r.h : r.w, hPt = side ? r.w : r.h;
    if (rot && f.kind !== 'check' && f.kind !== 'radio') { box.classList.add('gf-rot'); box.style.setProperty('--uw', wPt.toFixed(2)); box.style.setProperty('--uh', hPt.toFixed(2)); box.style.setProperty('--rot', rot + 'deg'); }
    let input;
    if (f.kind === 'text') {
      const multi = !!a.multiLine;
      input = el(multi ? 'textarea' : 'input', 'gf-f');
      if (!multi) input.type = 'text';
      input.setAttribute('autocomplete', 'off'); input.spellcheck = !(a.fieldFlags & (1 << 22));
      // MaxLen counts characters, as in Acrobat (input.maxLength would count UTF-16 units): kept in onInput
      w.maxLen = a.maxLen > 0 ? a.maxLen : 0;
      if (a.fieldFlags & FLAG.password) input.type = 'password';
      const al = ['left', 'center', 'right'][a.textAlignment] || 'left';
      input.style.textAlign = al;
      w.fs = da.fontSize || 0; w.multi = multi; w.wPt = wPt; w.hPt = hPt;
      if (a.comb && a.maxLen > 0) {
        box.classList.add('gf-combbox');
        input.classList.add('gf-comb');
        input.style.textAlign = 'left';
        // comb cells, drawn faintly so the spacing makes sense; sized in fit()
        box.style.setProperty('--cells', a.maxLen);
        w.comb = a.maxLen; w.fixed = true;
      } else if (w.fs) { input.style.setProperty('--fs', w.fs.toFixed(2)); w.fixed = true; }
    } else if (f.kind === 'check' || f.kind === 'radio') {
      input = el('input', 'gf-f'); input.type = f.kind === 'radio' ? 'radio' : 'checkbox';
      if (f.kind === 'radio') input.name = nsKey + ':' + f.name;
      input.value = w.exp;
      const many = new Set(f.widgets.map(x => x.exp)).size > 1;
      const shown = (labels && labels[f.name] && typeof labels[f.name][w.exp] === 'string' && labels[f.name][w.exp]) || nameLabel(w.exp);
      input.setAttribute('aria-label', labelFor(f, many || f.kind === 'radio' ? shown : ''));
      // the mark the form draws when on (/MK /CA): check, cross, circle, star, diamond or square
      const ca = typeof w.info.ca === 'string' ? w.info.ca : '';
      const caCls = f.kind === 'radio' ? (!ca || ca === 'l' ? '' : ca === '4' ? 'gf-ca-check' : CA_CLASS[ca] || '') : (CA_CLASS[ca] || '');
      const mk = el('span', 'gf-mark' + (caCls ? ' ' + caCls : ''), { 'aria-hidden': 'true' }); box.style.setProperty('--fs', (Math.min(wPt, hPt) * 0.8).toFixed(2));
      box.append(input, mk);
    } else if (f.kind === 'combo' && f.editable) {
      input = el('input', 'gf-f'); input.type = 'text'; input.setAttribute('autocomplete', 'off');
      const dl = el('datalist'); dl.id = nsKey + '-dl-' + (fieldsSeq++);
      f.options.forEach(o => { const op = el('option'); op.value = o.displayValue ?? o.exportValue; dl.appendChild(op); });
      input.setAttribute('list', dl.id); box.appendChild(dl);
      w.fs = da.fontSize || 0; w.wPt = wPt; w.hPt = hPt; if (w.fs) { input.style.setProperty('--fs', w.fs.toFixed(2)); w.fixed = true; }
    } else {
      input = el('select', 'gf-f');
      if (f.kind === 'list') { input.size = Math.max(2, Math.floor(hPt / ((da.fontSize || 11) * 1.25))); if (f.multi) input.multiple = true; }
      if (f.kind === 'combo') { const blank = el('option', '', { value: '', text: '' }); input.appendChild(blank); }
      f.options.forEach(o => { const op = el('option'); op.value = String(o.exportValue ?? o.displayValue ?? ''); op.textContent = String(o.displayValue ?? o.exportValue ?? ''); input.appendChild(op); });
      const fs = da.fontSize || Math.max(6, Math.min(12, (f.kind === 'combo' ? hPt * 0.62 : 11)));
      input.style.setProperty('--fs', fs.toFixed(2)); w.fixed = true;
    }
    if (f.kind !== 'check' && f.kind !== 'radio') { input.setAttribute('aria-label', labelFor(f)); box.appendChild(input); }
    if (f.required && !f.readOnly) input.setAttribute('aria-required', 'true');
    if (f.readOnly) { if (input.tagName === 'SELECT' || input.type === 'checkbox' || input.type === 'radio') input.disabled = true; else input.readOnly = true; input.tabIndex = -1; }
    if (f.label && f.kind !== 'check' && f.kind !== 'radio') input.title = f.label;
    input._gf = { f, w };
    w.el = box; w.input = input; w.page = p;
    layer.appendChild(box);
  }

  /* values ⇄ controls */
  function showValue(f, skip) {
    for (const w of f.widgets) {
      const i = w.input; if (!i || i === skip) continue;
      if (f.kind === 'text') { if (i.value !== f.value) i.value = f.value; fit(w); }
      else if (f.kind === 'check' || f.kind === 'radio') i.checked = f.value === w.exp;
      else if (f.kind === 'combo' && f.editable) { const o = f.options.find(o => o.exportValue === f.value); const t = o ? (o.displayValue ?? o.exportValue) : f.value; if (i.value !== t) i.value = t; fit(w); }
      else if (f.kind === 'combo') {
        if (f.value && ![...i.options].some(o => o.value === f.value)) { const op = el('option'); op.value = f.value; op.textContent = f.value; i.appendChild(op); }
        i.value = f.value || '';
      } else { const set = new Set(f.value); [...i.options].forEach(o => { o.selected = set.has(o.value); }); }
    }
    f.widgets.forEach(w => w.el && w.el.classList.toggle('gf-empty', !isFilled(f.value)));
  }
  function syncAll() { fields.forEach(f => showValue(f)); }
  /** Font size for fields whose PDF size is "auto": like Acrobat, fit the height, shrink to fit the text.
      Text the form's font can't draw is written in Noto Sans (taller lines): size it with that font's metrics. */
  function fit(w) {
    if (!w.input) return;
    const t = w.input.value; const latin = winAnsi(t);
    const key = latin ? w.fontKey : fontKeyOf(t);
    const line = LINE_OF[key] || LINE;
    const family = latin ? w.family : UNI_FONT;
    if (w.comb) {
      // the writer's comb rule: as tall as the box allows (by the line of the font that draws the text), never wider than a cell
      const cell = w.wPt / w.comb; const fs = w.fs || combSize(w.wPt, w.hPt, w.comb, line);
      const n = [...t].length; const adv = (latin || !n ? textWidth('0', `100px ${family}`) : textWidth(t, `100px ${family}`) / n) / 100 * fs;
      w.input.style.setProperty('--fs', fs.toFixed(2));
      w.input.style.setProperty('--ls', (cell - adv).toFixed(3));
      w.input.style.setProperty('--pl', ((cell - adv) / 2).toFixed(3));
      w.input.style.fontFamily = latin ? '' : UNI_FONT;
      return;
    }
    // lines as far apart as the written PDF puts them
    if (w.multi) w.input.style.setProperty('--lh', (latin ? LINE : line).toFixed(3));
    if (w.fixed) return;
    const widthAt = (s, z) => textWidth(s, `${z}px ${family}`);
    const fs = (w.multi ? multiSize : singleSize)(t, w.wPt, w.hPt, widthAt, line);
    w.input.style.setProperty('--fs', fs.toFixed(2));
    w.input.style.fontFamily = latin ? '' : UNI_FONT;
  }
  function readInput(i) {
    const { f, w } = i._gf;
    if (f.kind === 'text') return cut(i.value, w.maxLen);
    if (f.kind === 'check') return i.checked ? w.exp : 'Off';
    if (f.kind === 'radio') return i.checked ? w.exp : f.value;
    if (f.kind === 'combo' && f.editable) { const o = f.options.find(o => (o.displayValue ?? o.exportValue) === i.value); return o ? String(o.exportValue) : i.value; }
    if (f.kind === 'combo') return i.value;
    return [...i.selectedOptions].map(o => o.value);
  }
  root.addEventListener('input', onInput); root.addEventListener('change', onInput);
  function onInput(ev) {
    const i = ev.target; if (!i || !i._gf) return; const { f, w } = i._gf; if (f.readOnly) return;
    if (f.kind === 'text' && ev.type === 'change') return;
    // MaxLen in characters: trim what goes past it (not while an input method is still composing)
    if (f.kind === 'text' && w.maxLen && !ev.isComposing && [...i.value].length > w.maxLen) {
      const at = i.selectionStart; i.value = cut(i.value, w.maxLen);
      try { const c = Math.min(at ?? i.value.length, i.value.length); i.setSelectionRange(c, c); } catch (e) {}
    }
    const v = readInput(i);
    if (JSON.stringify(v) === JSON.stringify(f.value)) { if (f.kind === 'text') fit(w); return; }
    f.value = v; showValue(f, f.kind === 'text' || f.kind === 'combo' ? i : null);
    if (f.kind === 'text' || (f.kind === 'combo' && f.editable)) fit(w);
    changed();
  }
  function changed() {
    dirty = true; onState('saving'); updateStats();
    clearTimeout(saveTimer); saveTimer = setTimeout(commit, 500);
  }
  function commit() {
    clearTimeout(saveTimer); saveTimer = null;
    if (closed) return;
    if (!entry(id)) { dirty = false; onState('error'); toast('This form was deleted in another tab or window, so these answers aren’t saved.'); return; }
    const values = { ...rec.values }; fields.forEach(f => { values[f.name] = f.value; });
    const names = [...fields.values()].filter(f => f.fillable).map(f => f.name);
    const now = Date.now(); rec = { values, updated: now, names }; if (labels) rec.labels = labels;
    const ok = writeVals(id, rec);
    upsert({ id, filled: filledCount(rec), fields: names.length, updated: now, synced: false });
    queueRemote(id); emit('list');
    dirty = false;
    if (ok) onState('saved'); else { onState('error'); toast('This browser is out of storage, so the latest answers are kept only until you close the page. Download the filled PDF, then empty the trash or delete old documents.'); }
  }
  unsubscribe = Forms.onChange(what => {
    if (!what || what.remoteForm !== id || closed) return;
    const e = entry(id); if (e) onTitle(e.title);
    if (dirty) return;
    const r = readVals(id); if (!r || r.updated <= rec.updated) return;
    rec = r; fields.forEach(f => { if (rec.values[f.name] !== undefined) f.value = rec.values[f.name]; });
    syncAll(); updateStats();
  });

  /* status */
  function fieldsCount() { let k = 0; fields.forEach(f => { if (f.fillable) k++; }); return k; }
  function stats() {
    let fl = 0, filled = 0, req = 0, reqE = 0;
    fields.forEach(f => { if (!f.fillable) return; fl++; const ok = isFilled(f.value); if (ok) filled++; if (f.required) { req++; if (!ok) reqE++; } });
    return { fields: fl, filled, required: req, requiredEmpty: reqE };
  }
  function updateStats() {
    const s = stats();
    const t = !s.fields ? 'This PDF has no fillable fields.' : `${s.filled} of ${plural(s.fields, 'field', 'fields')} filled` + (s.required ? (s.requiredEmpty ? ` · ${s.requiredEmpty} required left` : ' · every required field is filled') : '');
    // a live region: write only when the words change, so screen readers aren't interrupted on every key
    if (stat.textContent !== t) stat.textContent = t;
    if (!bClear.hidden) bClear.disabled = !s.filled;
    fields.forEach(f => { if (f.required) f.widgets.forEach(w => w.el && w.el.classList.toggle('gf-empty', !isFilled(f.value))); });
  }

  /* next empty field */
  function controls() { return [...pagesEl.querySelectorAll('.gf-f')].filter(i => i._gf && i._gf.f.fillable && !i.disabled && !i.readOnly); }
  function nextEmpty(fromStart, requiredOnly = false) {
    const list = controls(); if (!list.length) return false;
    const cur = fromStart ? -1 : list.indexOf(document.activeElement);
    for (let k = 1; k <= list.length; k++) {
      const i = list[(cur + k) % list.length]; const f = i._gf.f;
      if (isFilled(f.value) || (requiredOnly && !f.required)) continue;
      if (f.kind === 'radio' && i !== list.find(x => x._gf.f === f)) continue;
      focusControl(i); return true;
    }
    toast('Every field is filled in.'); return false;
  }
  function focusControl(i) {
    const p = i._gf.w.page; if (p && !p.rendered) renderPage(p);
    i.focus({ preventScroll: true });
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    (i.closest('.gf-w') || i).scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }
  bNext.addEventListener('click', () => nextEmpty(false));
  function onKey(ev) {
    if (ev.defaultPrevented || !root.isConnected || !root.getClientRects().length) return;
    if (ev.altKey && !ev.ctrlKey && !ev.metaKey && (ev.code === 'KeyN' || ev.key === 'n' || ev.key === 'N')) { ev.preventDefault(); nextEmpty(false); }
    else if (ev.key === 'Escape' && !confirmRow.hidden) { ev.preventDefault(); hideConfirm(); }
  }
  document.addEventListener('keydown', onKey);   // Alt+N works wherever focus is while the form is open

  /* clear all, with an inline confirm */
  // the question takes the tools' place; the bar keeps its height so the pages don't jump
  function showConfirm() {
    const k = stats().filled; if (!k) return;
    cQ.textContent = k === 1 ? 'Clear your 1 answer?' : `Clear all ${plural(k, 'answer', 'answers')}?`; confirmRow.setAttribute('aria-label', cQ.textContent);
    cYes.textContent = k === 1 ? 'Clear it' : 'Clear all';
    bar.style.minHeight = bar.offsetHeight + 'px'; tools.hidden = true; confirmRow.hidden = false; cNo.focus();
  }
  function hideConfirm() { confirmRow.hidden = true; tools.hidden = false; bar.style.minHeight = ''; (bClear.disabled ? bNext : bClear).focus(); }
  bClear.addEventListener('click', showConfirm);
  cNo.addEventListener('click', hideConfirm);
  cYes.addEventListener('click', () => { const k = stats().filled; clearAll(); hideConfirm(); toast(k === 1 ? 'The answer is cleared.' : 'Every answer is cleared.'); });
  function clearAll() {
    let any = false;
    fields.forEach(f => { if (!f.fillable) return; const v = f.kind === 'list' ? [] : f.kind === 'check' || f.kind === 'radio' ? 'Off' : ''; if (JSON.stringify(v) !== JSON.stringify(f.value)) { f.value = v; any = true; } });
    syncAll(); if (any) changed(); else updateStats();
  }

  /* zoom and rendering */
  const maxW = Math.max(...pages.map(p => p.w));
  // like a reading measure: the page never grows past about 960px wide, so wide screens keep the desk around it
  function fitScale() { const cs = getComputedStyle(pagesEl); const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight); const avail = Math.max(120, Math.min(desk.clientWidth - pad, 960)); return Math.max(0.25 * PT, Math.min(1.5 * PT, avail / maxW)); }
  function setZoom(z) {
    if (closed || !pages.length) return;
    // keep the middle of what you're looking at in view, once you've scrolled (a form opens at its top)
    const anchor = desk.scrollTop > 0 && desk.scrollHeight ? (desk.scrollTop + desk.clientHeight / 2) / desk.scrollHeight : 0;
    if (z === 'fit' || z == null) { fitMode = true; S = fitScale(); }
    else { fitMode = false; S = Math.max(25, Math.min(400, +z || 100)) / 100 * PT; }
    pagesEl.style.setProperty('--gf-s', S.toFixed(4));
    bFit.setAttribute('aria-pressed', String(fitMode));
    pct.textContent = Math.round(S / PT * 100) + '%';
    bOut.disabled = S / PT <= 0.26; bIn.disabled = S / PT >= 3.99;
    if (anchor) desk.scrollTop = anchor * desk.scrollHeight - desk.clientHeight / 2;
    pages.forEach(p => { if (p.visible) renderPage(p); });
    reportPage();
  }
  /* which page is in view: the one taking up most of the desk */
  let lastPage = 0, pageRaf = 0;
  function reportPage() {
    if (pageRaf || closed) return;
    pageRaf = setTimeout(() => {
      pageRaf = 0; if (closed || !pages.length) return;
      const d = desk.getBoundingClientRect(); let best = 1, most = -1;
      for (const p of pages) { if (!p.visible) continue; const r = p.el.getBoundingClientRect(); const v = Math.min(r.bottom, d.bottom) - Math.max(r.top, d.top); if (v > most) { most = v; best = p.i; } }
      if (best !== lastPage) { lastPage = best; try { onPage(best, pages.length); } catch (e) {} }
    }, 80);
  }
  desk.addEventListener('scroll', reportPage, { passive: true });
  const STEPS = [25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];
  bFit.addEventListener('click', () => setZoom('fit'));
  bIn.addEventListener('click', () => { const c = S / PT * 100; setZoom(STEPS.find(s => s > c + 1) || 400); });
  bOut.addEventListener('click', () => { const c = S / PT * 100; setZoom([...STEPS].reverse().find(s => s < c - 1) || 25); });
  /* touch: pinch the pages to zoom them (the desk takes two-finger gestures; one finger still scrolls) */
  const touches = new Map(); let pinch = null, pinchRaf = 0;
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  desk.addEventListener('pointerdown', ev => {
    if (ev.pointerType !== 'touch') return;
    touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (touches.size === 2) pinch = { d0: spread() || 1, z0: S / PT * 100 };
  });
  desk.addEventListener('pointermove', ev => {
    if (!touches.has(ev.pointerId)) return;
    touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (!pinch || touches.size !== 2 || pinchRaf) return;
    pinchRaf = setTimeout(pinchZoom, 32);
  });
  function pinchZoom() {
    clearTimeout(pinchRaf); pinchRaf = 0; if (!pinch || touches.size !== 2) return;
    const z = Math.max(25, Math.min(400, pinch.z0 * spread() / pinch.d0));
    if (Math.abs(z - S / PT * 100) >= 2) setZoom(Math.round(z));
  }
  const lift = ev => { if (!touches.has(ev.pointerId)) return; if (pinchRaf) pinchZoom(); touches.delete(ev.pointerId); if (touches.size < 2) pinch = null; };
  desk.addEventListener('pointerup', lift); desk.addEventListener('pointercancel', lift); desk.addEventListener('pointerleave', lift);
  /* touch: a tap that just misses a checkbox or radio button (small on a phone at Fit) goes to the nearest
     one within 12px, unless another field is nearer, so each has a target at least 24px across (WCAG 2.5.8)
     and neighbours never share one */
  const coarse = matchMedia('(pointer: coarse)');
  pagesEl.addEventListener('click', ev => {
    if (!coarse.matches || ev.target.closest('.gf-w')) return;
    const page = ev.target.closest('.gf-page'); if (!page) return;
    let best = null, bd = Infinity;
    for (const b of page.querySelectorAll('.gf-w')) {
      const r = b.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - ev.clientX, 0, ev.clientX - r.right), Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom));
      if (d < bd) { bd = d; best = b; }
    }
    if (!best || bd > 12 || best.classList.contains('gf-ro') || !(best.classList.contains('gf-check') || best.classList.contains('gf-radio'))) return;
    const i = best.querySelector('.gf-f'); if (!i || i.disabled) return;
    ev.preventDefault(); i.click(); i.focus({ preventScroll: true });
  });
  async function renderPage(p) {
    if (closed || p.rendered === S) return;
    const want = S;
    if (p.task) { try { p.task.cancel(); } catch (e) {} p.task = null; }
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    let scale = want * dpr; const cap = 16e6;
    if (p.w * p.h * scale * scale > cap) scale = Math.sqrt(cap / (p.w * p.h));
    const vp = p.page.getViewport({ scale });
    const cv = document.createElement('canvas'); cv.className = 'gf-cv'; cv.setAttribute('aria-hidden', 'true');
    cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
    const ctx = cv.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    const task = p.page.render({ canvasContext: ctx, viewport: vp, annotationMode: lib.AnnotationMode.ENABLE_FORMS });
    p.task = task;
    try { await task.promise; } catch (e) { if (p.task === task) p.task = null; return; }
    if (p.task === task) p.task = null;
    if (closed || want !== S) return;
    p.canvas.replaceWith(cv); p.canvas = cv; p.rendered = want;
  }
  function freePage(p) { if (p.task) { try { p.task.cancel(); } catch (e) {} p.task = null; } if (p.rendered) { p.canvas.width = 0; p.canvas.height = 0; p.rendered = 0; } }
  io = new IntersectionObserver(es => { es.forEach(en => {
    const p = en.target._gfPage; if (!p) return;
    p.visible = en.isIntersecting;
    if (en.isIntersecting) renderPage(p); else freePage(p);
  }); reportPage(); }, { root: desk, rootMargin: '700px 0px' });
  pages.forEach(p => io.observe(p.el));
  let lastW = 0;
  ro = new ResizeObserver(() => { const wdt = desk.clientWidth; if (wdt && wdt !== lastW) { lastW = wdt; if (fitMode) setZoom('fit'); } });
  ro.observe(desk);
  setZoom('fit'); desk.scrollTop = 0;
  return ctrl;
}
let fieldsSeq = 0;

addEventListener('pagehide', flushAll);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });
addEventListener('storage', e => { if (e.key === K.index || e.key === null) { index = loadIndex(); emit('list'); } });
window.GalleyForms = Forms;
})();
