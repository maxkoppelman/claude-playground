/* Galley export: Markdown, plain text, standalone HTML, PDF, Word and LaTeX bundles.
   Exposes window.GalleyExport. Depends only on window.Galley (core.js) and window.katex;
   heavier libraries (html2canvas, jsPDF, docx, JSZip) are loaded from CDNs on first use.

   Inline text is converted by running it through Galley.inl() with a fresh context and then
   walking the resulting HTML. That way every export sees exactly the same footnote numbers,
   citation numbers, cross-reference text and smart punctuation as the typeset proof. */
(() => {
'use strict';

const G = () => window.Galley;

/* CDN defaults; window.GalleyLibURLs (set before the scripts load) can point any of them elsewhere,
   for example at local copies when testing offline. */
const CDN = Object.assign({
  html2canvas: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  docx: 'https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js',
  jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  katexCSS: 'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.css',
  fontsCSS: 'https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,600;0,700;1,400&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;0,8..60,700;1,8..60,400&family=Source+Sans+3:ital,wght@0,400;0,600;0,700;1,400&family=JetBrains+Mono:ital,wght@0,400;0,700;1,400&display=swap'
}, window.GalleyLibURLs || {});

/* ───────────── small helpers ───────────── */
const escHTML = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const frag = html => { const t = document.createElement('template'); t.innerHTML = html || ''; return t.content; };
/** TeX source of a rendered KaTeX element (KaTeX keeps it in a MathML annotation). */
const texOf = el => { const a = el.querySelector('annotation[encoding="application/x-tex"]'); return (a ? a.textContent : el.textContent).trim(); };
const SUPS = { 0:'⁰', 1:'¹', 2:'²', 3:'³', 4:'⁴', 5:'⁵', 6:'⁶', 7:'⁷', 8:'⁸', 9:'⁹' };
const supDigits = n => String(n).replace(/\d/g, d => SUPS[d]);
const isArr = Array.isArray;
/* Right-to-left scripts: a document in one of these languages reads right to left unless dir says otherwise. */
const RTL_LANGS = /^(ar|arc|ckb|dv|fa|ha-arab|he|iw|khw|ks|ku-arab|ps|sd|syr|ug|ur|yi)(-|$)/i;
/** Language and direction from front matter (lang: de, dir: rtl), both optional. lang falls back to `fallback`. */
function langOf(meta, fallback) {
  // core reads lang: as the pages do (a name like "Arabic" or "Français" too), so files match what's on screen
  const g = window.Galley, C = g && g.langOf ? g.langOf({ lang: (meta && meta.lang) || '', dir: (meta && meta.dir) || '' }) : null;
  if (C) return { lang: C.tag || fallback || '', dir: C.dir === 'rtl' ? 'rtl' : 'ltr' };
  const raw = String((meta && meta.lang) || '').trim().replace(/_/g, '-');
  const lang = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(raw) ? raw : (fallback || '');
  const d = String((meta && meta.dir) || '').trim().toLowerCase();
  const dir = d === 'rtl' || d === 'ltr' ? d : RTL_LANGS.test(lang) ? 'rtl' : 'ltr';
  return { lang, dir };
}

/** Visit every block, including those nested in quotes, environments and list items. */
function walkBlocks(blocks, fn) {
  (blocks || []).forEach(b => {
    if (!b) return;
    fn(b);
    if (isArr(b.blocks)) walkBlocks(b.blocks, fn);
    if (isArr(b.items)) b.items.forEach(it => { if (it && isArr(it.children)) walkBlocks(it.children, fn); if (it && isArr(it.blocks)) walkBlocks(it.blocks, fn); });
  });
}

/** A fresh inline context whose citation numbers are pinned to the proof's. */
function freshCx(R) {
  const cx = G().makeCx(R.doc, R.num);
  cx.heads = R.num.heads;
  cx.citeOrder = (R.cx && R.cx.citeOrder || []).slice();
  cx.citeNum = Object.assign({}, R.cx && R.cx.citeNum);
  // the document's language, as render() sets it: quotes («…», „…“) and \\today follow it
  cx.lang = R.cx && R.cx.lang !== undefined ? R.cx.lang : (G().langOf ? G().langOf(R.doc.meta) : null);
  return cx;
}

/** The reference list of a document with a citestyle: other than numeric (Galley.refList), or null. */
function styledRefs(R) {
  const g = G();
  if (!R || !R.cx || !R.cx.cstyle || R.cx.cstyle === 'numeric' || !g.refList) return null;
  const RL = g.refList(R.doc, R.cx);
  return RL.items.length ? RL : null;
}

/** Copy the CSS custom properties (and only those) from an element's inline style. */
function customProps(el) {
  const out = [];
  if (!el || !el.style) return out;
  for (let i = 0; i < el.style.length; i++) {
    const p = el.style[i];
    if (p.startsWith('--')) out.push([p, el.style.getPropertyValue(p).trim()]);
  }
  return out;
}

/** An invisible container attached to <body>, laid out at zoom 1 with the proof's variables. */
function offscreenHost(pagesEl) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;left:-30000px;top:0;width:max-content;zoom:1;pointer-events:none;contain:layout style;';
  customProps(pagesEl).forEach(([p, v]) => host.style.setProperty(p, v));
  host.style.setProperty('--paper', '#ffffff');
  host.style.setProperty('--pencil', 'transparent');
  document.body.appendChild(host);
  return host;
}

/** Clone a page, dropping the editor's transient highlight classes. */
function cleanClone(page) {
  const c = page.cloneNode(true);
  [c, ...c.querySelectorAll('.on, .flash')].forEach(e => e.classList.remove('on', 'flash'));
  return c;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function fontsReady() {
  if (!document.fonts || !document.fonts.ready) return;
  await Promise.race([document.fonts.ready, sleep(4000)]);
}
async function imagesReady(root) {
  await Promise.all([...root.querySelectorAll('img')].map(img => {
    if (img.complete && img.naturalWidth) return null;
    return Promise.race([img.decode ? img.decode().catch(() => {}) : null, sleep(5000)]);
  }));
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not be read'));
    img.src = url;
  });
}
function canvasBytes(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => b ? b.arrayBuffer().then(a => resolve(new Uint8Array(a)), reject) : reject(new Error('Canvas export failed')), type, quality);
  });
}
async function dataURLBlob(url) {
  const r = await fetch(url);
  return r.blob();
}

/* ───────────── script loading ───────────── */
const scriptCache = new Map();
/** Load a script once per URL. Rejects with a plain Error if it fails or takes too long. */
function loadScript(url) {
  if (scriptCache.has(url)) return scriptCache.get(url);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    let done = false;
    const fail = why => {
      if (done) return; done = true;
      s.remove(); scriptCache.delete(url);
      let host = url; try { host = new URL(url).host; } catch (e) {}
      reject(new Error(`Couldn't load a needed tool from ${host}${why ? ` (${why})` : ''}. Check your connection and try again.`));
    };
    const timer = setTimeout(() => fail('it took too long'), 45000);
    s.src = url; s.async = true;
    s.onload = () => { if (done) return; done = true; clearTimeout(timer); resolve(); };
    s.onerror = () => { clearTimeout(timer); fail(''); };
    document.head.appendChild(s);
  });
  scriptCache.set(url, p);
  return p;
}
/** What each library's global must look like. Checked so that an element whose id happens to be
    "docx" (browsers expose those as window.docx) is never mistaken for the library. */
const LIB_OK = {
  html2canvas: v => typeof v === 'function',
  jspdf: v => !!v && typeof v.jsPDF === 'function',
  docx: v => !!v && typeof v.Document === 'function' && typeof v.Packer === 'function',
  JSZip: v => typeof v === 'function' && typeof v.loadAsync === 'function'
};
/** Make sure a library is available as window[global]; `what` names it for error messages. */
async function need(key, global, what) {
  const ok = LIB_OK[global] || (v => !!v);
  if (ok(window[global])) return window[global];
  try { await loadScript(CDN[key]); }
  catch (e) { throw new Error(`Couldn't load the ${what}. Check your connection and try again.`); }
  if (!ok(window[global])) throw new Error(`The ${what} didn't start properly. Reload Galley and try again.`);
  return window[global];
}

/* ───────────── file names and zips ───────────── */
/** Safe filename stem: ASCII letters, digits and hyphens, at most 60 characters. */
function slug(title) {
  let s = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  s = s.replace(/\\[a-zA-Z]+/g, ' ').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > 60) {
    s = s.slice(0, 60);
    const k = s.lastIndexOf('-');
    if (k > 30) s = s.slice(0, k);
    s = s.replace(/-+$/, '');
  }
  return s || 'document';
}

/** files = [{name, data: string|Blob|Uint8Array}] -> Promise<Blob> (a .zip). */
async function zip(files) {
  const JSZip = await need('jszip', 'JSZip', 'zip maker');
  try {
    const z = new JSZip();
    const seen = new Set();
    (files || []).forEach(f => {
      if (!f || !f.name || seen.has(f.name)) return;
      seen.add(f.name);
      z.file(f.name, f.data == null ? '' : f.data);
    });
    return await z.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  } catch (e) {
    throw new Error("Couldn't pack the zip file. Try again, or export the formats one at a time.");
  }
}

/** Images and plots the document refers to, with the paths exports store them under. */
function mediaOf(doc) {
  const out = [];
  walkBlocks(doc.blocks, b => {
    if (b.t === 'fig' && typeof b.src === 'string') {
      if (b.src.startsWith('img:')) { const name = b.src.slice(4); out.push({ b, kind: 'img', name, path: 'images/' + name }); }
      else if (/^data:image\//i.test(b.src)) {
        const ext = ((b.src.match(/^data:image\/([\w+.-]+)/i) || [])[1] || 'png').toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg');
        out.push({ b, kind: 'data', name: `figure-${b.n || out.length + 1}.${ext}`, path: `images/figure-${b.n || out.length + 1}.${ext}` });
      }
    } else if (b.t === 'plot') out.push({ b, kind: 'plot', path: `figure-${b.n || out.length + 1}.svg` });
  });
  return out;
}

/** Plot SVG as a standalone file: namespace, explicit size, white background, a real font. */
function plotFile(b, meta) {
  const g = G();
  let svg = '';
  const S = g.settings(meta || {});
  try { svg = g.plotSVG(b, { issue() {}, plotAccent: S.style && S.style !== 'article' ? S.accent : '' }); } catch (e) { svg = '<svg viewBox="0 0 420 260"></svg>'; }
  const font = String((g.FONTS[S.font] || {}).doc || 'Georgia,serif').replace(/KaTeX_Main,?/g, '').replace(/"/g, "'");
  const vb = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const W = vb ? vb[1] : 420, H = vb ? vb[2] : 260;
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + svg.replace(/^<svg\b([^>]*)>/, (_, at) => {
    at = at.replace(/\s(width|height|style|xmlns)="[^"]*"/g, '');
    return `<svg xmlns="http://www.w3.org/2000/svg"${at} width="${W}" height="${H}" font-family="${escHTML(font)}"><rect width="100%" height="100%" fill="#ffffff"/>`;
  }) + '\n';
}

/* ───────────── Markdown ───────────── */
/** Expand the document's \newcommand macros so math renders in any Markdown viewer. */
function expandMacros(tex, macros) {
  const names = Object.keys(macros || {});
  if (!names.length || !tex) return tex;
  const nargs = {};
  names.forEach(k => { nargs[k] = Math.max(0, ...((macros[k].match(/#(\d)/g) || []).map(x => +x[1]))); });
  const group = (s, j) => {
    // read one argument starting at j: a {balanced group}, a \command, or a single character
    while (s[j] === ' ') j++;
    if (s[j] === '{') {
      let d = 0, k = j;
      for (; k < s.length; k++) { if (s[k] === '\\') { k++; continue; } if (s[k] === '{') d++; else if (s[k] === '}' && --d === 0) break; }
      return [s.slice(j + 1, k), k + 1];
    }
    const m = /^\\[a-zA-Z]+|^\\.|^./.exec(s.slice(j));
    return m ? [m[0], j + m[0].length] : ['', j];
  };
  for (let pass = 0; pass < 8; pass++) {
    let out = '', i = 0, changed = false;
    while (i < tex.length) {
      if (tex[i] !== '\\') { out += tex[i++]; continue; }
      const m = /^\\([a-zA-Z]+)/.exec(tex.slice(i));
      if (!m) { out += tex.slice(i, i + 2); i += 2; continue; }
      const key = '\\' + m[1];
      if (macros[key] === undefined) { out += m[0]; i += m[0].length; continue; }
      let j = i + m[0].length; const args = [];
      for (let k = 0; k < nargs[key]; k++) { const [a, nj] = group(tex, j); args.push(a); j = nj; }
      out += '{' + macros[key].replace(/#(\d)/g, (_, d) => args[d - 1] ?? '') + '}';
      i = j; changed = true;
    }
    tex = out;
    if (!changed) break;
  }
  return tex;
}

const mdWrap = (s, m) => { const r = /^(\s*)([\s\S]*?)(\s*)$/.exec(s); return r[2] ? r[1] + m + r[2] + m + r[3] : s; };
function codeSpan(t, o) {
  const ticks = t.match(/`+/g) || [];
  const f = '`'.repeat(ticks.length ? Math.max(...ticks.map(x => x.length)) + 1 : 1);
  const pad = /^`|`$/.test(t) ? ' ' : '';
  const s = f + pad + t + pad + f;
  return o.table ? s.replace(/\|/g, '\\|') : s;
}

/** Convert inline HTML produced by Galley.inl() to Markdown (or plain text with o.plain). */
function mdInline(html, o = {}) {
  const esc = s => {
    if (o.plain) return s;
    s = s.replace(/[\\`*_[\]<$~]/g, '\\$&');
    return o.table ? s.replace(/\|/g, '\\|') : s;
  };
  const math = t => {
    t = expandMacros(t.trim(), o.macros).replace(/\s*\n\s*/g, ' ');
    const s = '$' + t + '$';
    return o.table ? s.replace(/\|/g, '\\|') : s;
  };
  const kids = el => [...el.childNodes].map(node).join('');
  function node(n) {
    if (n.nodeType === 3) return esc(n.nodeValue.replace(/[ \t\r\n]+/g, ' '));
    if (n.nodeType !== 1) return '';
    const tag = n.tagName.toLowerCase(), cl = n.classList;
    if (cl.contains('katex')) return math(texOf(n));
    if (cl.contains('texerr')) return math(n.textContent);
    if (cl.contains('fnref')) return o.plain || !n.dataset.fn ? '' : `[^${n.dataset.fn}]`;
    // citations, cross references and the LaTeX logo become their visible text
    // unresolved references ("[^key]", "??") are escaped so they can't turn into footnotes or links
    if (cl.contains('unres')) return esc(n.textContent);
    if (cl.contains('cite') || cl.contains('xref') || cl.contains('latex')) {
      const t = n.textContent; return o.plain ? t : (o.table ? t.replace(/\|/g, '\\|') : t);
    }
    if (tag === 'br') return o.plain ? ' ' : '<br>';
    if (tag === 'a') {
      const href = n.getAttribute('href') || '', inner = kids(n);
      if (o.plain || !/^(https?:|mailto:)/i.test(href)) return inner;
      // encodeURIComponent leaves ( and ) alone, and either would end the link early
      const PCT = { '(': '%28', ')': '%29', '<': '%3C', '>': '%3E' };
      return `[${inner}](${href.replace(/[\s()<>]/g, c => PCT[c] || encodeURIComponent(c))})`;
    }
    if (tag === 'code') return o.plain ? n.textContent : codeSpan(n.textContent, o);
    const inner = kids(n);
    if (o.plain) return inner;
    switch (tag) {
      case 'strong': case 'b': return mdWrap(inner, '**');
      case 'em': case 'i': return o.noEm ? inner : mdWrap(inner, '*');
      case 'del': case 's': return mdWrap(inner, '~~');
      case 'u': return inner.trim() ? `<u>${inner}</u>` : inner;
      case 'mark': return inner.trim() ? `<mark>${inner}</mark>` : inner;
      case 'sup': return `<sup>${inner}</sup>`;
      case 'sub': return `<sub>${inner}</sub>`;
    }
    return inner;
  }
  return [...frag(html).childNodes].map(node).join('').replace(/ {2,}/g, ' ').trim();
}

/** Keep a paragraph from being read as a heading, list or quote. */
const guardStart = s => s.replace(/^(\d+)([.)])(\s)/, '$1\\$2$3').replace(/^([#>+|=]|-(?=\s|$))/, '\\$1');
const quoteMd = s => s.split('\n').map(l => l ? '> ' + l : '>').join('\n');
const indentMd = (s, pad) => s.split('\n').map(l => l ? pad + l : l).join('\n');
const yq = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ').trim() + '"';
const mdPath = p => encodeURI(p).replace(/\(/g, '%28').replace(/\)/g, '%29');
/** GitHub's heading anchor algorithm (lowercase, drop punctuation, spaces to hyphens, dedupe). */
function ghSlug(text, used) {
  const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
  let s = base, k = 1;
  while (used.has(s)) s = `${base}-${k++}`;
  used.add(s);
  return s;
}
const ALERTS = { callout:'NOTE', info:'NOTE', tip:'TIP', hint:'TIP', important:'IMPORTANT', warning:'WARNING', warn:'WARNING', caution:'CAUTION', danger:'CAUTION' };

/** Portable GitHub-flavoured Markdown for the document. */
function toMarkdown(src, R) {
  const g = G();
  R = R || g.render(src);
  const doc = R.doc, meta = doc.meta || {};
  const cx = freshCx(R);
  const macros = Object.assign({}, doc.macros);
  const md = (t, o) => mdInline(g.inl(t || '', cx), Object.assign({ macros }, o));
  const plainVia = (c, t) => mdInline(g.inl(t || '', c), { plain: true, macros });
  // fixed words (References, Table, Theorem) and today's date in the document's language, as the pages print them
  const W = w => (cx.lang && cx.lang.W && cx.lang.W[w]) || w;
  const today = () => g.todayStr(cx.lang && cx.lang.tag);

  // Heading anchors, computed up front (with a scratch context) so a contents list can link ahead.
  const scratch = freshCx(R), used = new Set(), anchor = new Map();
  (R.num.heads || []).forEach(h => {
    const label = (h.num ? h.num + ' ' : '') + plainVia(scratch, h.text);
    anchor.set(h, { label, slug: ghSlug(label, used) });
  });
  const levels = (R.num.heads || []).map(h => h.level);
  const top = levels.length ? Math.min(...levels) : 2;

  // Front matter. Inline conversions run in the same order as Galley.render so footnote numbers match.
  const fm = [];
  const authors = g.authorsOf(meta);
  if (meta.title) {
    fm.push('title: ' + yq(plainVia(cx, meta.title)));
    if (typeof meta.subtitle === 'string' && meta.subtitle.trim()) fm.push('subtitle: ' + yq(plainVia(cx, meta.subtitle.trim())));
    const names = authors.map(a => { const n = plainVia(cx, a.n); if (a.a) plainVia(cx, a.a); return n; });
    const date = !meta.date ? '' : /^(today|\\today)$/i.test(meta.date.trim()) ? today() : plainVia(cx, meta.date);
    if (names.length === 1) fm.push('author: ' + yq(names[0]));
    else if (names.length) fm.push('author:', ...names.map(n => '  - ' + yq(n)));
    if (date) fm.push('date: ' + yq(date));
  } else {
    const names = authors.map(a => plainVia(scratch, a.n));
    if (names.length === 1) fm.push('author: ' + yq(names[0]));
    else if (names.length) fm.push('author:', ...names.map(n => '  - ' + yq(n)));
    if (meta.date) fm.push('date: ' + yq(/^(today|\\today)$/i.test(meta.date.trim()) ? today() : plainVia(scratch, meta.date)));
  }
  // the document style's own keys and the page setup pass through as written, so the file opens in Galley
  // looking the same (Pandoc reads fontsize too, and leaves the others alone)
  ['lang', 'dir', 'style', 'accent', 'contact', 'font', 'fontsize', 'margins', 'pagenumbers', 'citestyle'].forEach(k => { if (typeof meta[k] === 'string' && meta[k].trim()) fm.push(k + ': ' + yq(meta[k].trim())); });

  const media = mediaOf(doc);
  const pathOf = b => { const m = media.find(x => x.b === b); return m ? mdPath(m.path) : mdPath(b.src || ''); };

  // A block list; `lead` is prepended to the first paragraph, `qed` appended to the last.
  function blocks(bs, opts = {}) {
    const chunks = (bs || []).map(b => ({ t: b.t, s: block(b) })).filter(c => c.s);
    if (opts.lead) {
      if (chunks[0] && chunks[0].t === 'p') chunks[0].s = opts.lead + ' ' + chunks[0].s;
      else chunks.unshift({ t: 'p', s: opts.lead });
    }
    if (opts.qed) {
      const last = chunks[chunks.length - 1];
      if (last && last.t === 'p') last.s += ' ∎'; else chunks.push({ t: 'p', s: '∎' });
    }
    return chunks.map(c => c.s).join('\n\n');
  }

  function list(b, pad) {
    return (b.items || []).map((it, k) => {
      const mk = b.ord ? `${(b.start ?? 1) + k}.` : '-';
      const task = it.task === true ? '[x] ' : it.task === false ? '[ ] ' : '';
      const sub = pad + ' '.repeat(mk.length + 1);
      let s = pad + mk + ' ' + task + md(it.text);
      (it.children || []).forEach(c => { s += '\n' + (c.t === 'list' ? list(c, sub) : indentMd(block(c), sub)); });
      return s;
    }).join('\n');
  }

  function env(b) {
    const k = String(b.kind || 'note').toLowerCase();
    const THM = g.THM || {};
    const title = b.title ? md(b.title) : '';
    const inner = isArr(b.blocks) ? b.blocks : (b.text ? [{ t: 'p', text: b.text }] : []);
    if (THM[k] || k === 'proof') {
      const lead = k === 'proof'
        ? `*${W('Proof')}${title ? ` (${title})` : ''}.*`
        : `**${W(g.cap(k))}${b.n ? ' ' + b.n : ''}${title ? ` (${title})` : ''}.**`;
      return blocks(inner, { lead, qed: k === 'proof' });
    }
    const body = blocks(inner);
    if (ALERTS[k]) return quoteMd(`[!${ALERTS[k]}]\n` + (title ? `**${title}**\n\n` : '') + body);
    if (k === 'note' || k === 'box') return quoteMd((title ? `**${title}**\n\n` : '') + body);
    return quoteMd(`**${W(g.cap(k))}${title ? ` (${title})` : ''}.**` + (body ? '\n\n' + body : ''));
  }

  function block(b) {
    switch (b.t) {
      case 'h': return `${'#'.repeat(Math.min(6, Math.max(1, b.level)))} ${b.num ? b.num + ' ' : ''}${md(b.text)}`;
      case 'p': return guardStart(md(b.text));
      case 'math': {
        let t = expandMacros(String(b.tex || '').trim(), macros);
        if (b.num && b.n) t += ` \\tag{${b.n}}`;
        return `$$\n${t}\n$$`;
      }
      case 'code': {
        const text = String(b.text || '');
        const ticks = text.match(/`{3,}/g) || [];
        const f = '`'.repeat(Math.max(3, ...ticks.map(x => x.length + 1)));
        return `${f}${b.lang || ''}\n${text}\n${f}`;
      }
      case 'list': return list(b, '');
      case 'quote': return quoteMd(blocks(b.blocks));
      case 'hr': return '***'; // not ---, which some apps read as front matter at the top of a file
      case 'brk': return '';
      case 'toc': {
        const hs = (R.num.heads || []).filter(h => h.level <= 3);
        hs.forEach(h => g.inl(h.text, cx)); // keeps footnote numbering in step with the proof's contents list
        if (!hs.length) return '';
        const min = Math.min(...hs.map(h => h.level));
        return `**${W('Contents')}**\n\n` + hs.map(h => {
          const a = anchor.get(h) || { label: h.text, slug: '' };
          return '  '.repeat(h.level - min) + `- [${a.label.replace(/[[\]]/g, '\\$&')}](#${a.slug})`;
        }).join('\n');
      }
      case 'fig': {
        const capHtml = g.inl(b.cap || '', cx);
        const alt = mdInline(capHtml, { plain: true, macros }).replace(/[[\]]/g, '');
        const label = `${W('Figure')} ${b.n || ''}`.trim();
        const capMd = mdInline(capHtml, { macros, noEm: true });
        return `![${label}${alt ? '. ' + alt : ''}](${pathOf(b)})` + (capMd ? `\n\n*${label}. ${capMd}*` : '');
      }
      case 'plot': {
        const c = b.a && b.a.kv ? b.a.kv.caption : undefined;
        const capHtml = c !== undefined ? g.inl(c, cx) : '';
        const alt = mdInline(capHtml, { plain: true, macros }).replace(/[[\]]/g, '');
        const label = `${W('Figure')} ${b.n || ''}`.trim();
        const capMd = mdInline(capHtml, { macros, noEm: true });
        return `![${label}${alt ? '. ' + alt : ''}](${pathOf(b)})` + (capMd ? `\n\n*${label}. ${capMd}*` : '');
      }
      case 'table': {
        const capMd = b.cap ? md(b.cap, { noEm: true }) : '';
        const head = (b.head || []).map(h => md(h, { table: true }));
        const rows = (b.rows || []).map(r => (b.head || []).map((_, k) => md(r[k] || '', { table: true })));
        const al = (b.head || []).map((_, k) => { const a = (b.align || [])[k]; return a === 'center' ? ':---:' : a === 'right' ? '---:' : ':---'; });
        const line = cells => '| ' + cells.map(c => c || ' ').join(' | ') + ' |';
        const t = [line(head), '|' + al.join('|') + '|', ...rows.map(line)].join('\n');
        return (b.cap ? `*${W('Table')} ${b.n || ''}. ${capMd}*\n\n` : '') + t;
      }
      case 'env': return env(b);
      case 'callout': return env(Object.assign({}, b, { kind: b.kind || 'callout' }));
      default: {
        // Unknown block types: recurse into children, list items, or fall back to their text.
        if (isArr(b.blocks)) return blocks(b.blocks);
        if (isArr(b.items)) return b.items.map(it => {
          const term = it.term || it.dt ? `**${md(it.term || it.dt)}**` : '';
          const def = it.text || it.def || it.dd || it.desc;
          // a description list's definitions (Term, then ": definition" lines), each its own paragraph in the item
          const body = def ? md(def) : isArr(it.defs) && it.defs.length ? it.defs.map(d => md(d)).join('\n\n  ') : isArr(it.blocks) ? blocks(it.blocks) : '';
          return '- ' + [term, body].filter(Boolean).join(': ');
        }).join('\n');
        if (typeof b.text === 'string') return guardStart(md(b.text));
        return '';
      }
    }
  }

  const out = [];
  if (fm.length) out.push('---\n' + fm.join('\n') + '\n---');
  if (meta.abstract || doc.abstract) {
    const lead = g.settings(meta).style === 'article' ? `**${W('Abstract')}.**` : `**${W('Summary')}.**`;   // as the proof labels it
    if (doc.abstract) out.push(blocks(doc.abstract.blocks, { lead }));
    else out.push(lead + ' ' + md(meta.abstract));
  }
  const body = blocks(doc.blocks);
  if (body) out.push(body);

  const RL = styledRefs(R);
  if (RL) {
    // citestyle: the style's heading and entries; author-date and MLA entries are paragraphs, sorted by author
    out.push(`${'#'.repeat(top)} ${RL.head}`);
    out.push(RL.numbered ? RL.items.map(it => `${it.n}. ${md(it.text)}`).join('\n') : RL.items.map(it => md(it.text)).join('\n\n'));
  } else if (cx.citeOrder.length) {
    const keys = cx.citeOrder.slice();
    out.push(`${'#'.repeat(top)} ${W('References')}`);
    out.push(keys.map((k, i) => `${i + 1}. ${doc.bib[k] ? md(doc.bib[k].text) : k}`).join('\n'));
  }
  if (cx.notes.length) out.push(cx.notes.map(n => `[^${n.n}]: ${mdInline(n.html, { macros }) || ' '}`).join('\n'));

  return out.filter(Boolean).join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

/** Markdown plus its images and plots: a zip when there are any, otherwise just the text. */
async function toMarkdownBundle(src, R, opts = {}) {
  const g = G();
  R = R || g.render(src);
  const text = toMarkdown(src, R);
  const media = mediaOf(R.doc);
  if (!media.length) return { name: 'md', data: text };
  const files = [{ name: 'document.md', data: text }];
  const missing = [];
  for (const m of media) {
    if (files.some(f => f.name === m.path)) continue;
    if (m.kind === 'img') {
      let blob = null;
      try { blob = opts.imageBlob ? await opts.imageBlob(m.name) : null; } catch (e) { blob = null; }
      if (blob) files.push({ name: m.path, data: blob }); else missing.push(m.name);
    } else if (m.kind === 'data') {
      try { files.push({ name: m.path, data: await dataURLBlob(m.b.src) }); } catch (e) { missing.push(m.name); }
    } else files.push({ name: m.path, data: plotFile(m.b, R.doc.meta) });
  }
  if (missing.length) files.push({ name: 'MISSING-IMAGES.txt', data: `These images are referenced in document.md but weren't in the document's library, so they aren't in this zip:\n\n${missing.map(n => '  images/' + n).join('\n')}\n` });
  return { name: 'zip', data: await zip(files) };
}

/* ───────────── plain text ───────────── */
/** Clean plain text of the typeset proof, one form-feed line between pages. */
function toText(R, pagesEl) {
  const pages = pagesEl ? [...pagesEl.querySelectorAll('.page')] : [];
  if (!pages.length) return pagesEl ? (pagesEl.innerText || '').trim() + '\n' : '';
  const host = offscreenHost(pagesEl);
  try {
    const out = pages.map(page => {
      const c = cleanClone(page);
      prepareForText(c);
      host.appendChild(c);
      const parts = ['.pbody', '.pnotes'].map(sel => c.querySelector(sel)).filter(Boolean).map(e => e.innerText.replace(/\u00a0/g, ' ').trim()).filter(Boolean);
      c.remove();
      return parts.join('\n\n').split('\n').map(l => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n');
    });
    return out.join('\n\f\n') + '\n';
  } finally { host.remove(); }
}

/** Rewrite a cloned page so innerText reads naturally (TeX for math, list markers, no plot labels). */
function prepareForText(c) {
  const txt = s => document.createTextNode(s);
  c.querySelectorAll('.eq').forEach(eq => {
    const k = eq.querySelector('.katex'); const n = eq.querySelector('.eqn');
    const line = (k ? `$$${texOf(k)}$$` : eq.textContent.trim()) + (n ? '    ' + n.textContent.trim() : '');
    eq.replaceChildren(txt(line));
  });
  c.querySelectorAll('.katex-display').forEach(k => { const inner = k.querySelector('.katex'); k.replaceWith(txt(`$$${inner ? texOf(inner) : k.textContent}$$`)); });
  c.querySelectorAll('.katex').forEach(k => k.replaceWith(txt(`$${texOf(k)}$`)));
  c.querySelectorAll('sup.fnref').forEach(s => s.replaceWith(txt(supDigits(s.textContent.trim()))));
  c.querySelectorAll('.pnotes p > sup').forEach(s => s.replaceWith(txt(supDigits(s.textContent.trim()) + ' ')));
  c.querySelectorAll('.qed').forEach(q => q.replaceWith(txt(' ∎')));
  c.querySelectorAll('.bx').forEach(b => b.replaceWith(txt(b.classList.contains('x') ? '☑ ' : '☐ ')));
  c.querySelectorAll('.hd .num, figcaption .fl, .eh').forEach(e => e.append(txt(' ')));
  c.querySelectorAll('svg, img, .ph').forEach(e => e.remove());
  c.querySelectorAll('.toc a').forEach(a => {
    const get = s => (a.querySelector(s) || { textContent: '' }).textContent.trim();
    const tn = get('.tn'), pg = get('.pg');
    const title = [...a.children].filter(x => !x.matches('.tn, .dots, .pg')).map(x => x.textContent).join('').trim();
    const indent = a.classList.contains('t3') ? '    ' : a.classList.contains('t2') ? '  ' : '';
    a.replaceChildren(txt(`${indent}${tn ? tn + '  ' : ''}${title}${pg ? ' … ' + pg : ''}`));
    a.style.display = 'block';
  });
  // References: the [n] labels are CSS counters, which innerText cannot see.
  c.querySelectorAll('.refs ol').forEach(ol => {
    const off = parseInt((ol.style.counterReset || '').replace(/^\D+/, ''), 10) || 0;
    const van = !!ol.closest('.cs-vancouver');   // Vancouver numbers its entries "1."
    [...ol.children].forEach((li, i) => li.prepend(txt(van ? `${off + i + 1}. ` : `[${off + i + 1}] `)));
  });
  // Ordinary lists: add bullets and numbers, indented by depth.
  c.querySelectorAll('ul, ol').forEach(l => {
    if (l.closest('.refs')) return;
    let depth = 0; for (let p = l.parentElement; p && p !== c; p = p.parentElement) if (p.matches('ul, ol')) depth++;
    const start = parseInt(l.getAttribute('start'), 10) || 1;
    [...l.children].forEach((li, i) => {
      if (li.tagName !== 'LI') return;
      const mk = li.classList.contains('task') ? '' : l.tagName === 'OL' ? `${start + i}. ` : '• ';
      li.prepend(txt('  '.repeat(depth) + mk));
    });
  });
}

/* ───────────── standalone HTML ───────────── */
function sameHost(href) {
  try { return new URL(href, location.href).host === location.host; } catch (e) { return false; }
}
/** CSS rules from the app's own stylesheets that style the typeset pages. */
function pageCSS() {
  const keep = /\.page\b|\.pbody|\.pnotes|\.pfoot|\.katex|#pages/;
  const skip = /\.(on|flash)\b/;
  const out = [];
  for (const sheet of [...document.styleSheets]) {
    if (sheet.href && !sameHost(sheet.href)) continue; // KaTeX and fonts are linked from their CDNs instead
    let rules;
    try { rules = sheet.cssRules; } catch (e) { continue; }
    if (!rules) continue;
    for (const r of [...rules]) {
      if (r.type === 1 && r.selectorText && keep.test(r.selectorText) && !skip.test(r.selectorText)) out.push(r.cssText);
    }
  }
  return out.join('\n');
}
/** Used only if the page stylesheet can't be read, so the file still looks like a document. */
const FALLBACK_CSS = `.page{--fs:14.667px;width:var(--pw);height:var(--ph);padding:var(--mt) var(--mx) 0;background:#fff;color:#141414;display:flex;flex-direction:column;margin:0 auto 30px;position:relative;font-size:var(--fs);line-height:1.36;font-family:var(--doc);hyphens:auto}
.page.tall{height:auto;min-height:var(--ph)}.pbody{flex:1 1 auto;position:relative}.pbody.two{column-count:2;column-gap:.28in;column-fill:auto}
.pnotes{font-size:.82em;line-height:1.3}.pfoot{height:var(--mb);display:flex;align-items:center;justify-content:center}
.page p{margin:0;text-align:justify;text-indent:1.5em}.page .hd{font-weight:700;margin:1.3em 0 .6em}.page .hd .num{margin-right:.9em}
.page .titleblock{text-align:center;margin:.4in 0 .35in}.page .titleblock h1{font-size:1.75em;font-weight:400}.page .titleblock h1.has-sub{margin-bottom:.3em}.page .subtitle{font-size:1.3em;margin-bottom:1em}.page .abstract{margin:0 .55in 1.6em;font-size:.92em}
.page .eq{display:grid;grid-template-columns:1fr minmax(0,max-content) 1fr;align-items:center;margin:.75em 0}.page .eq .katex-display{grid-column:2;margin:0}.page .eq .eqn{grid-column:3;justify-self:end}
.page figure{margin:1em 0;text-align:center}.page figure img,.page figure svg{max-width:100%;height:auto}.page table{border-collapse:collapse;margin:0 auto}
.page table thead tr{border-top:1.2px solid #111;border-bottom:.6px solid #111}.page table tbody tr:last-child{border-bottom:1.2px solid #111}.page th,.page td{padding:.25em .8em;font-weight:400}
.page a{color:inherit;text-decoration:none}.page pre.code{background:#f4f5f6;padding:.7em .9em;white-space:pre-wrap}.page .note{border:.5px solid #444;padding:.6em .8em}
.page:is(.st-report,.st-resume,.st-letter) p{text-indent:0}.page:is(.st-report,.st-resume,.st-letter) p+p{margin-top:calc(var(--fs) * .6)}.page:is(.st-resume,.st-letter,.st-report.f-sans) :where(p,li,dd){text-align:left;hyphens:manual}.page:is(.st-report,.st-resume,.st-letter) :where(li,li>p,dd){text-align:left;hyphens:manual}
.page:is(.st-report,.st-resume,.st-letter) tbody tr.total td{border-top:.05em solid #000}.page:is(.st-report,.st-resume,.st-letter) figure:not(.tbl) :is(img,svg){margin-left:0}
.page:is(.st-report,.st-resume,.st-letter) .titleblock{text-align:left;margin-top:0}.page:is(.st-report,.st-resume,.st-letter) .titleblock h1{font-weight:700;margin:0}.page .hfr{float:right}
.page:is(.st-report,.st-resume,.st-letter) figure.tbl table{width:100%}.page:is(.st-report,.st-resume,.st-letter) thead th{background:color-mix(in srgb,var(--accent) 8%,#fff);font-family:var(--head,var(--doc));font-weight:600}.page:is(.st-report,.st-resume,.st-letter) figcaption{text-align:left}
.page:is(.st-report,.st-resume,.st-letter) .env.callout:not(.box){border:0;border-left:2pt solid var(--accent);background:color-mix(in srgb,var(--accent) 5%,#fff);padding:.6em .9em}
.page:is(.st-report,.st-resume,.st-letter) dl{display:grid;grid-template-columns:fit-content(40%) minmax(0,1fr);column-gap:1em}.page:is(.st-report,.st-resume,.st-letter) dd{margin:0}
.page.st-report .titleblock{font-family:var(--head,var(--doc));margin-bottom:calc(var(--fs) * 1.6)}.page.st-report .tb-org{font-size:.92em;font-weight:600;color:var(--accent);margin-bottom:.55em}.page.st-report .titleblock h1{font-size:calc(var(--LARGE,1.75) * 1.18em);line-height:1.15}
.page.st-report .subtitle{font-size:1.1em;color:#3a3a3a;margin:.35em 0 0}.page.st-report .tb-meta{display:flex;justify-content:space-between;margin-top:.9em;font-size:.92em;color:#333}.page.st-report .tb-rule{border-top:1.2pt solid var(--accent);margin-top:.55em}
.page.st-report h2.hd{color:var(--accent);font-family:var(--head,var(--doc))}.page.st-report .abstract{font-size:1em;margin:0 0 1.4em;padding-left:1em;border-left:2.5pt solid var(--accent)}.page.st-report .abstract h6{font-family:var(--head,var(--doc));text-transform:uppercase;letter-spacing:.1em;color:var(--accent);text-align:left}
.page.st-report .pfoot{border-top:.5pt solid #bbb;font-size:.82em;color:#555;justify-content:space-between;font-family:var(--head,var(--doc))}
.page.st-resume .titleblock h1{font-size:calc(var(--LARGE,1.75) * 1.3em);line-height:1.1}.page.st-resume .subtitle{color:var(--accent);margin:.2em 0 0}.page:is(.st-resume,.st-letter) .tb-contact{color:#333;font-size:.92em;margin-top:.45em}.page:is(.st-resume,.st-letter) .tb-contact .sep{margin:0 .55em;color:#999}
.page.st-resume .tb-rule{border-top:.8pt solid var(--accent);margin:.6em 0 .9em}.page.st-resume h2.hd{font-variant:small-caps;letter-spacing:.06em;color:var(--accent);border-bottom:.5pt solid #b5b5b5;padding-bottom:.15em;margin:1.05em 0 .5em}
.page.st-letter .titleblock h1{color:var(--accent)}.page.st-letter .tb-rule{border-top:.6pt solid var(--accent);margin:.55em 0 2.2em}.page.st-letter .tb-date{margin-bottom:1.6em}.page.st-letter p+p{margin-top:calc(var(--fs) * .9)}`;

/** Inline an already-loaded image as a data: URL so the file works on its own. */
function inlineImage(orig, clone) {
  const src = orig.getAttribute('src') || '';
  if (/^data:/i.test(src)) return;
  try {
    if (!orig.complete || !orig.naturalWidth) throw new Error('not loaded');
    const cv = document.createElement('canvas');
    cv.width = orig.naturalWidth; cv.height = orig.naturalHeight;
    cv.getContext('2d').drawImage(orig, 0, 0);
    const big = cv.width * cv.height > 1600000;
    clone.setAttribute('src', big ? cv.toDataURL('image/jpeg', 0.9) : cv.toDataURL('image/png'));
    cv.width = cv.height = 0;
  } catch (e) {
    try { clone.setAttribute('src', new URL(src, location.href).href); } catch (e2) {}
  }
}

/** A complete standalone HTML document that looks like the proof and prints one sheet per page. */
function toHTMLFile(pagesEl, opts = {}) {
  const title = String(opts.title || 'Document');
  const pages = pagesEl ? [...pagesEl.querySelectorAll('.page')] : [];
  const box = document.createElement('div');
  pages.forEach(p => {
    const c = cleanClone(p);
    const o = p.querySelectorAll('img'), n = c.querySelectorAll('img');
    o.forEach((img, i) => n[i] && inlineImage(img, n[i]));
    box.appendChild(c);
  });
  // Make cross references, citations and contents entries real in-page links.
  const g = G();
  box.querySelectorAll('a[data-to]').forEach(a => {
    const to = a.getAttribute('data-to');
    const ids = [to, g && g.domId ? g.domId(to) : null].filter(Boolean);
    const id = ids.find(x => box.querySelector(`[id="${CSS.escape(x)}"]`));
    if (id) a.setAttribute('href', '#' + id);
  });
  const vars = customProps(pagesEl).map(([p, v]) => `${p}:${v}`).join(';');
  const pw = parseFloat((pagesEl && pagesEl.style.getPropertyValue('--pw')) || '816');
  const paper = opts.paper ? (String(opts.paper).toLowerCase() === 'a4' ? 'A4' : 'letter') : (Math.abs(pw - 794) < 4 ? 'A4' : 'letter');
  let css = pageCSS();
  if (!/\.page\s*\{/.test(css)) css = FALLBACK_CSS + '\n' + css;
  const L = langOf({ lang: opts.lang, dir: opts.dir }, 'en');
  return `<!DOCTYPE html>
<html lang="${escHTML(L.lang)}"${L.dir === 'rtl' ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Galley">
<title>${escHTML(title)}</title>
<link rel="stylesheet" href="${CDN.katexCSS}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${CDN.fontsCSS}">
<style>
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#e4e3de}
#pages{${vars}}
${css}
#pages{--paper:#ffffff;--pencil:transparent;width:max-content;min-width:100%;margin:0;padding:40px 16px 56px}
#pages .page{margin:0 auto 32px;box-shadow:0 1px 2px rgba(0,0,0,.12),0 12px 32px rgba(0,0,0,.14)}
#pages a[href]{cursor:pointer}
@page{size:${paper};margin:0}
@media print{
  html,body{background:#fff}
  #pages{padding:0;min-width:0}
  #pages .page{margin:0;box-shadow:none;break-after:page;page-break-after:always}
  #pages .page:not(.tall){height:calc(var(--ph) - 1px);overflow:hidden}
  #pages .page:last-child{break-after:auto;page-break-after:auto}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
</style>
</head>
<body>
<main id="pages">
${[...box.children].map(c => c.outerHTML).join('\n')}
</main>
</body>
</html>
`;
}

/* ───────────── PDF ───────────── */
/* List markers from css/page.css's @counter-style rules (g-item bullets, g-enum numbers), which html2canvas
   can't draw: it leaves such lists without bullets or numbers. */
const alphaOf = n => { let s = ''; for (n = Math.max(1, n); n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + (n - 1) % 26) + s; return s; };
const romanOf = n => { if (n < 1 || n > 3999) return String(n); let s = ''; [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].forEach(([v, r]) => { while (n >= v) { s += r; n -= v; } }); return s; };
const MARKERS = { 'g-item1': () => '\u2022', 'g-item2': () => '\u2013', 'g-item3': () => '\u2217', 'g-item4': () => '\u00B7',
  'g-enum1': n => n + '.', 'g-enum2': n => `(${alphaOf(n)})`, 'g-enum3': n => romanOf(n) + '.', 'g-enum4': n => alphaOf(n).toUpperCase() + '.' };
/** Draw each such marker as an absolutely positioned span where the browser put it. `page` must be laid out. */
function bakeMarkers(page) {
  const pr = page.getBoundingClientRect(), range = document.createRange(), todo = [];
  for (const li of page.querySelectorAll('li')) {
    const cs = getComputedStyle(li), mk = MARKERS[cs.listStyleType];
    // right-to-left lists are left as they are: html2canvas doesn't place right-to-left text where the browser does
    if (!mk || cs.display !== 'list-item' || cs.listStylePosition !== 'outside' || cs.direction === 'rtl') continue;
    let n = 1;
    const list = li.parentElement;
    if (list && list.localName === 'ol') {
      n = list.hasAttribute('start') ? parseInt(list.getAttribute('start'), 10) || 1 : 1;
      for (const x of list.children) { if (x.localName !== 'li') continue; if (x.hasAttribute('value')) n = parseInt(x.getAttribute('value'), 10) || n; if (x === li) break; n++; }
    }
    // the item's first character gives the first line's position (its text box, so the marker shares its baseline)
    const tw = document.createTreeWalker(li, NodeFilter.SHOW_TEXT, { acceptNode: x => /\S/.test(x.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
    const tn = tw.nextNode(); if (!tn) continue;
    const at = tn.nodeValue.search(/\S/);
    range.setStart(tn, at); range.setEnd(tn, at + 1);
    const first = [...range.getClientRects()].find(r => r.height > 0); if (!first) continue;
    todo.push({ li, cs, text: mk(n) + '\u2002', top: first.top - pr.top, h: first.height, edge: li.getBoundingClientRect().left - pr.left });
  }
  for (const t of todo) {
    const s = document.createElement('span');
    s.textContent = t.text;
    s.style.cssText = `position:absolute;top:${t.top}px;height:${t.h}px;line-height:${t.h}px;margin:0;padding:0;text-indent:0;white-space:pre;pointer-events:none;color:${t.cs.color};font-family:${t.cs.fontFamily};font-size:${t.cs.fontSize};font-weight:normal;font-style:normal;font-variant-numeric:tabular-nums;visibility:hidden`;
    page.appendChild(s);
    const w = s.getBoundingClientRect().width;
    s.style.left = (t.edge - w) + 'px';
    s.style.visibility = '';
    t.li.style.listStyleType = 'none';
  }
  if (range.detach) range.detach();
}
/** html2canvas cannot see hyphens the browser adds with `hyphens:auto`, and it splits such words
    at the wrong letter. For every word the browser broke across lines: cut the text node at the
    break (a zero-width space keeps the break where it was), then draw the missing hyphen as an
    absolutely positioned glyph. The line contents stay the same, so no line or page moves.
    `page` must be laid out (attached to the document). */
function bakeHyphens(page) {
  const splits = [];
  const tw = document.createTreeWalker(page, NodeFilter.SHOW_TEXT, {
    acceptNode: n => {
      const p = n.parentElement;
      if (!p || !n.nodeValue.trim() || p.closest('.katex, pre, code, svg')) return NodeFilter.FILTER_REJECT;
      const cs = getComputedStyle(p);
      return (cs.hyphens || cs.webkitHyphens) === 'auto' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  const range = document.createRange();
  // the letter's own box: at a hyphenation break the same offset also yields an empty box at the end of the line above
  const rectOf = (node, i) => { range.setStart(node, i); range.setEnd(node, i + 1); const rs = [...range.getClientRects()]; return rs.reverse().find(r => r.width > 0) || rs[0] || null; };
  for (let node = tw.nextNode(); node; node = tw.nextNode()) {
    const text = node.nodeValue, re = /[^\s\u00ad]{4,}/g; let m;
    while ((m = re.exec(text))) {
      range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
      if (range.getClientRects().length < 2) continue;
      const r0 = rectOf(node, m.index);
      for (let k = m.index + 1; r0 && k < m.index + m[0].length; k++) {
        const r = rectOf(node, k);
        if (r && r.top > r0.top + 2) {
          // a break right after a dash or slash is an ordinary break, not hyphenation
          if (!/[-\u2010\u2013\u2014/]/.test(text[k - 1])) splits.push([node, k]);
          break;
        }
      }
    }
  }
  // Cut later splits first so earlier offsets in the same text node stay valid.
  const heads = [];
  for (let i = splits.length - 1; i >= 0; i--) {
    const [node, k] = splits[i];
    const rest = node.splitText(k);
    rest.nodeValue = '\u200b' + rest.nodeValue;
    heads.push(node);
  }
  const pr = page.getBoundingClientRect();
  heads.forEach(node => {
    const r = node.nodeValue.length ? rectOf(node, node.nodeValue.length - 1) : null;
    if (!r) return;
    const cs = getComputedStyle(node.parentElement);
    const s = document.createElement('span');
    s.textContent = '-';
    s.style.cssText = `position:absolute;left:${r.right - pr.left}px;top:${r.top - pr.top}px;height:${r.height}px;line-height:${r.height}px;` +
      `margin:0;padding:0;text-indent:0;white-space:pre;pointer-events:none;color:${cs.color};font-family:${cs.fontFamily};` +
      `font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle};font-variant:${cs.fontVariant}`;
    page.appendChild(s);
  });
  if (range.detach) range.detach();
}

/** Draw each page with html2canvas and assemble a PDF. Tall pages are sliced across sheets. */
/** html2canvas 1.4 throws on colours it can't parse, such as the color(srgb …) a browser reports for
    color-mix() (the document styles tint table header rows and callouts with it). On a laid-out clone,
    rewrite every such computed colour as rgb(), drawn through a 1×1 canvas so any CSS colour works. */
const COLOR_PROPS = ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-color', 'text-decoration-color', 'column-rule-color', 'box-shadow', 'text-shadow', 'fill', 'stroke'];
const COLOR_FN = /\b(?:color|lab|lch|oklab|oklch|hwb|color-mix)\((?:[^()]|\([^()]*\))*\)/g;
let colorProbe = null;
function plainColor(c) {
  if (!colorProbe) { const cv = document.createElement('canvas'); cv.width = cv.height = 1; colorProbe = cv.getContext('2d', { willReadFrequently: true }); }
  const x = colorProbe;
  x.clearRect(0, 0, 1, 1); x.fillStyle = '#000'; x.fillStyle = c; x.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = x.getImageData(0, 0, 1, 1).data;
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
}
function plainColors(root) {
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const cs = getComputedStyle(el);
    for (const p of COLOR_PROPS) {
      const v = cs.getPropertyValue(p);
      if (v && COLOR_FN.test(v)) { COLOR_FN.lastIndex = 0; el.style.setProperty(p, v.replace(COLOR_FN, plainColor), 'important'); }
      COLOR_FN.lastIndex = 0;
    }
  }
}

async function toPDF(pagesEl, opts = {}) {
  const pages = pagesEl ? [...pagesEl.querySelectorAll('.page')] : [];
  if (!pages.length) throw new Error('There are no pages to export yet. Write something first.');
  let h2c, jspdf;
  try {
    [h2c, jspdf] = await Promise.all([need('html2canvas', 'html2canvas', 'PDF maker'), need('jspdf', 'jspdf', 'PDF maker')]);
  } catch (e) { throw new Error("Couldn't load the PDF maker. Check your connection and try again."); }
  const paper = String(opts.paper || '').toLowerCase() === 'a4' ? 'a4' : 'letter';
  const [PW, PH] = paper === 'a4' ? [595.28, 841.89] : [612, 792]; // points
  const pdf = new jspdf.jsPDF({ unit: 'pt', format: paper, orientation: 'portrait', compress: true });
  const n = pages.length;
  const host = offscreenHost(pagesEl);
  let sheets = 0;
  try {
    for (let i = 0; i < n; i++) {
      const c = cleanClone(pages[i]);
      c.style.margin = '0'; c.style.boxShadow = 'none';
      c.querySelectorAll('.katex-mathml').forEach(e => e.remove()); // hidden MathML would otherwise print as stray text
      host.replaceChildren(c);
      void c.offsetHeight; // force layout so any needed fonts start loading
      await fontsReady();
      await imagesReady(c);
      try { bakeHyphens(c); } catch (e) { /* cosmetic only */ }
      try { bakeMarkers(c); } catch (e) { /* cosmetic only */ }
      plainColors(c);
      let canvas;
      try {
        canvas = await h2c(c, { scale: 2.5, backgroundColor: '#ffffff', useCORS: true, logging: false });
      } catch (e) {
        throw new Error(`Couldn't draw page ${i + 1} of the PDF. Try again, or export as a web page and print that to PDF.`);
      }
      // One sheet per paper-height slice: ordinary pages give exactly one, .tall pages several.
      const ratio = canvas.width / Math.max(1, c.offsetWidth);
      const phCss = parseFloat(getComputedStyle(c).getPropertyValue('--ph')) || (c.offsetWidth * PH / PW);
      const sliceH = Math.max(1, Math.round(phCss * ratio));
      const count = Math.max(1, Math.ceil((canvas.height - 2) / sliceH));
      for (let s = 0; s < count; s++) {
        let img;
        if (count === 1) img = canvas.toDataURL('image/jpeg', 0.92);
        else {
          const part = document.createElement('canvas');
          part.width = canvas.width; part.height = sliceH;
          const ctx = part.getContext('2d');
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, part.width, part.height);
          ctx.drawImage(canvas, 0, s * sliceH, canvas.width, Math.min(sliceH, canvas.height - s * sliceH), 0, 0, canvas.width, Math.min(sliceH, canvas.height - s * sliceH));
          img = part.toDataURL('image/jpeg', 0.92);
          part.width = part.height = 0;
        }
        if (sheets > 0) pdf.addPage(paper, 'portrait');
        pdf.addImage(img, 'JPEG', 0, 0, PW, PH, undefined, 'FAST');
        sheets++;
      }
      canvas.width = canvas.height = 0;
      if (opts.onProgress) { try { opts.onProgress(i + 1, n); } catch (e) {} }
      await sleep(0); // let the interface repaint between pages
    }
    pdf.setProperties({ title: String(opts.title || 'Document'), creator: 'Galley', producer: 'Galley' });
    return pdf.output('blob');
  } finally {
    host.remove();
  }
}

/* ───────────── Word ───────────── */
/** The formula's own box: KaTeX struts give its exact height and depth, the .base spans its
    width. A little padding keeps italic overhangs and large delimiters from being clipped. */
function tightBox(el) {
  let L = Infinity, T = Infinity, Rt = -Infinity, B = -Infinity;
  const grow = (r, v) => { if (!r.width && !r.height) return; if (v) { T = Math.min(T, r.top); B = Math.max(B, r.bottom); } else { L = Math.min(L, r.left); Rt = Math.max(Rt, r.right); } };
  el.querySelectorAll('.katex-html .strut').forEach(s => grow(s.getBoundingClientRect(), true));
  el.querySelectorAll('.katex-html > .base, .katex-html > .tag').forEach(b => grow(b.getBoundingClientRect(), false));
  const r = el.getBoundingClientRect();
  if (!isFinite(T) || !isFinite(L)) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  return { left: Math.max(r.left, L - 2), top: Math.max(r.top, T - 2), right: Math.min(r.right, Rt + 2), bottom: Math.min(r.bottom, B + 2) };
}
/** Rasterize TeX with KaTeX + html2canvas. jobs: Map key -> {tex, display}. Returns Map key -> {data, w, h}. */
async function rasterizeMath(jobs, { fsPx, macros, onProgress }) {
  const out = new Map();
  const list = [...jobs.entries()];
  if (!list.length) return out;
  if (!window.katex) throw new Error("The math typesetter isn't loaded. Reload Galley and try again.");
  let h2c;
  try { h2c = await need('html2canvas', 'html2canvas', 'equation renderer'); }
  catch (e) { throw new Error("Couldn't load the equation renderer for Word. Check your connection and try again."); }
  const SCALE = 3, BATCH = 40;
  const report = (d) => { if (onProgress) { try { onProgress(d, list.length); } catch (e) {} } };
  report(0);
  // Many formulas are laid out side by side and captured in one pass, then cut apart; far faster
  // than one html2canvas call per formula, since each call clones the whole page.
  for (let s = 0; s < list.length; s += BATCH) {
    const chunk = list.slice(s, s + BATCH);
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:absolute;left:-30000px;top:0;width:1600px;display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px;padding:6px;font-size:${(fsPx * 1.08).toFixed(3)}px;line-height:1.2;color:#141414;background:transparent;zoom:1;pointer-events:none;`;
    const items = chunk.map(([key, job]) => {
      const el = document.createElement('div');
      el.style.cssText = 'display:inline-block;padding:3px 4px;white-space:nowrap;';
      try {
        el.innerHTML = window.katex.renderToString(job.tex, { displayMode: job.display, output: 'html', throwOnError: false, strict: 'ignore', trust: false, macros: Object.assign({}, macros) });
      } catch (e) { el.textContent = job.tex; }
      // a zero-size marker sitting on the baseline, to measure how far the formula descends below it
      if (!job.display) el.insertAdjacentHTML('beforeend', '<span data-bl style="display:inline-block;width:0;height:0;vertical-align:baseline"></span>');
      el.querySelectorAll('.katex-display').forEach(d => { d.style.margin = '0'; });
      host.appendChild(el);
      return [key, el];
    });
    document.body.appendChild(host);
    try {
      void host.offsetHeight;
      await fontsReady();
      const canvas = await h2c(host, { scale: SCALE, backgroundColor: null, logging: false, useCORS: true });
      const hr = host.getBoundingClientRect();
      const k = canvas.width / Math.max(1, hr.width);
      for (const [key, el] of items) {
        const r = tightBox(el);
        const bl = el.querySelector('[data-bl]');
        const depth = bl ? Math.max(0, r.bottom - bl.getBoundingClientRect().bottom) : 0;
        const sx = Math.max(0, Math.floor((r.left - hr.left) * k)), sy = Math.max(0, Math.floor((r.top - hr.top) * k));
        const sw = Math.max(1, Math.min(canvas.width - sx, Math.ceil((r.right - r.left) * k))), sh = Math.max(1, Math.min(canvas.height - sy, Math.ceil((r.bottom - r.top) * k)));
        const cut = document.createElement('canvas');
        cut.width = sw; cut.height = sh;
        cut.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
        try { out.set(key, { data: await canvasBytes(cut, 'image/png'), w: sw / k, h: sh / k, depth }); } catch (e) {}
        cut.width = cut.height = 0;
      }
      canvas.width = canvas.height = 0;
    } catch (e) {
      // This batch failed to draw; its formulas fall back to TeX text in the document.
    } finally {
      host.remove();
    }
    report(Math.min(s + BATCH, list.length));
  }
  return out;
}

/** Image blob -> {data, w, h} in a format Word accepts (PNG/JPEG/GIF/BMP; others converted to PNG). */
/** Decode an image blob without a blob: URL (the sandbox may not allow those as image sources):
    createImageBitmap for raster formats, a data: URL for anything it can't decode (such as SVG). */
async function decodeImage(blob) {
  if (window.createImageBitmap && !/svg/i.test(blob.type || '')) {
    try { const bm = await createImageBitmap(blob); return { src: bm, w: bm.width, h: bm.height, close: () => bm.close && bm.close() }; } catch (e) { /* fall through */ }
  }
  const url = await new Promise((resolve, reject) => {
    const rd = new FileReader();
    rd.onload = () => resolve(String(rd.result)); rd.onerror = () => reject(new Error('Image could not be read'));
    rd.readAsDataURL(blob);
  });
  const img = await loadImage(url);
  return { src: img, w: img.naturalWidth || 0, h: img.naturalHeight || 0, close() {} };
}
async function prepImage(blob) {
  const im = await decodeImage(blob);
  try {
    let w = im.w, h = im.h;
    if (!w || !h) { w = 600; h = 400; }
    if (/^image\/(png|jpe?g|gif|bmp)$/i.test(blob.type || '')) return { data: new Uint8Array(await blob.arrayBuffer()), w, h };
    const k = Math.min(1, 2400 / Math.max(w, h)) * (/svg/i.test(blob.type) ? 2 : 1);
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(im.src, 0, 0, cv.width, cv.height);
    const data = await canvasBytes(cv, 'image/png');
    cv.width = cv.height = 0;
    return { data, w, h };
  } finally { im.close(); }
}
/** Any image blob the browser can decode -> PNG blob (white background, at most 3000px a side). */
async function toPNGBlob(blob) {
  const im = await decodeImage(blob);
  try {
    let w = im.w || 600, h = im.h || 400;
    const k = Math.min(/svg/i.test(blob.type || '') ? 2 : 1, 3000 / Math.max(w, h));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(im.src, 0, 0, cv.width, cv.height);
    const out = await new Promise((resolve, reject) => cv.toBlob(b => b ? resolve(b) : reject(new Error('Canvas export failed')), 'image/png'));
    cv.width = cv.height = 0;
    return out;
  } finally { im.close(); }
}
/** Plot SVG -> PNG at 3x via an <img> and a canvas. */
async function plotPNG(b, meta) {
  const svg = plotFile(b, meta);
  const vb = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const w = vb ? +vb[1] : 420, h = vb ? +vb[2] : 260;
  const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * 3); cv.height = Math.round(h * 3);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  const data = await canvasBytes(cv, 'image/png');
  cv.width = cv.height = 0;
  return { data, w, h };
}

/** Inline HTML from Galley.inl() -> flat list of styled runs for Word. */
function runsOf(html, base = {}) {
  const out = [];
  const walk = (root, st) => {
    for (const n of root.childNodes) {
      if (n.nodeType === 3) { const t = n.nodeValue.replace(/[ \t\r\n]+/g, ' '); if (t) out.push(Object.assign({}, st, { text: t })); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toLowerCase(), cl = n.classList;
      if (cl.contains('katex')) { out.push({ math: texOf(n), href: st.href }); continue; }
      if (cl.contains('texerr')) { out.push(Object.assign({}, st, { text: n.textContent, code: true, color: 'C4352B' })); continue; }
      if (cl.contains('fnref') && n.dataset.fn) { out.push({ fn: +n.dataset.fn }); continue; }
      if (cl.contains('cite') || cl.contains('xref') || cl.contains('unres') || cl.contains('latex')) { out.push(Object.assign({}, st, { text: n.textContent })); continue; }
      if (tag === 'br') { out.push({ br: true }); continue; }
      if (cl.contains('hfr')) { out.push({ tab: true }); walk(n, st); continue; }   // \hfill: the rest of the line goes to a right tab stop
      const s = Object.assign({}, st);
      if (tag === 'a') { const h = n.getAttribute('href') || ''; if (/^(https?:|mailto:)/i.test(h)) s.href = h; }
      else if (tag === 'strong' || tag === 'b') s.b = true;
      else if (tag === 'em' || tag === 'i') s.i = !st.i; // like \emph: upright inside italic text
      else if (tag === 'u') s.u = true;
      else if (tag === 'del' || tag === 's') s.s = true;
      else if (tag === 'mark') s.mark = true;
      else if (tag === 'code') s.code = true;
      else if (tag === 'sup') s.sup = true;
      else if (tag === 'sub') s.sub = true;
      else if (cl.contains('sc')) s.sc = true;
      walk(n, s);
    }
  };
  walk(frag(html), base);
  // merge neighbouring text runs that share a style, and trim the ends
  const same = (a, b) => ['b', 'i', 'u', 's', 'mark', 'code', 'sup', 'sub', 'sc', 'href', 'color'].every(k => (a[k] || false) === (b[k] || false));
  const merged = [];
  out.forEach(r => {
    const last = merged[merged.length - 1];
    if (r.text !== undefined && last && last.text !== undefined && same(last, r)) last.text += r.text;
    else merged.push(r);
  });
  const first = merged.find(r => r.text !== undefined || r.math !== undefined);
  if (first && first.text !== undefined) first.text = first.text.replace(/^ +/, '');
  for (let i = merged.length - 1; i >= 0; i--) { const r = merged[i]; if (r.text !== undefined) { r.text = r.text.replace(/ +$/, ''); break; } if (r.math !== undefined || r.fn) break; }
  return merged.filter(r => r.text === undefined || r.text !== '');
}
const runsText = runs => runs.map(r => r.text || (r.math ? r.math : '')).join('');

const DOCX_FONTS = {
  classic: { ascii: 'Latin Modern Roman', hAnsi: 'Latin Modern Roman', cs: 'Cambria', eastAsia: 'Cambria' },
  garamond: 'EB Garamond',
  serif: 'Source Serif 4',
  sans: 'Source Sans 3'
};
/* LaTeX's \normalsize, \large, \Large and \LARGE in points for each class size (the proof's --large etc. are the same ratios). */
const DOCX_PT = { '10pt': [10, 12, 14.4, 17.28], '11pt': [10.95, 12, 14.4, 17.28], '12pt': [12, 14.4, 17.28, 20.74] };
/* Callout bar colours in the document styles (page.css): note and info take the accent. */
const DOCX_CALLOUT = { tip: '2F6B45', hint: '2F6B45', important: '5A3F86', warning: '8A6418', caution: '962E26', danger: '962E26', box: '4A4A4A' };
/** #RRGGBB mixed with white: share f of the colour (CSS color-mix(in srgb, c f, #fff)). */
const tint = (hex, f) => hex.replace('#', '').match(/../g).map(x => Math.round(parseInt(x, 16) * f + 255 * (1 - f)).toString(16).padStart(2, '0')).join('').toUpperCase();
const DOCX_PAPER = { letter: { w: 12240, h: 15840 }, a4: { w: 11906, h: 16838 } }; // twips
const CODE_FONT = 'Consolas';

/** Build a real Word document from the AST. */
async function toDocx(src, R, opts = {}) {
  const g = G();
  R = R || g.render(src);
  // JSZip is needed for the finishing pass (see lowerInlineMath); load both up front so a
  // connection problem is reported before any work is done.
  const [D] = await Promise.all([need('docx', 'docx', 'Word document maker'), need('jszip', 'JSZip', 'zip maker')])
    .catch(() => { throw new Error("Couldn't load the Word document maker. Check your connection and try again."); });
  const doc = R.doc, meta = doc.meta || {};
  const S = g.settings(meta);
  const THM = g.THM || {}, THMSTYLE = g.THMSTYLE || {};
  const cx = freshCx(R);
  const inl = t => g.inl(t || '', cx);

  // ── measurements (twips unless noted; half-points for font sizes)
  const HP = Math.round(parseFloat(S.size) * 2) || 22;
  const fsPx = (g.SIZES && g.SIZES[S.size]) || 14.667;
  const PAPER = DOCX_PAPER[S.paper] || DOCX_PAPER.letter;
  const MARGIN = { tight: 1080, narrow: 1080, normal: 1440, wide: 1800 }[S.margins] || 1440;
  // document styles (report, résumé, letter): the proof's own margins, no paragraph indents, accent-coloured headings and rules
  // ragged right: résumé, letter, and a report in Source Sans (justified sans opens rivers); list items in every style
  const ST = S.style || 'article', styled = ST !== 'article', ragged = ST === 'resume' || ST === 'letter' || (ST === 'report' && S.font === 'sans');
  const PM = styled && g.pageMargins ? g.pageMargins(S) : null;
  const MX = PM ? Math.round(PM.x * 1440) : MARGIN, MT = PM ? Math.round(PM.top * 1440) : MARGIN, MB = PM ? Math.round(PM.bottom * 1440) : MARGIN;
  const TW = PAPER.w - 2 * MX;
  const COLGAP = 403;
  const BTW = S.cols === 2 ? Math.floor((TW - COLGAP) / 2) : TW; // body text width
  const LINE = S.spacing === 'double' ? 480 : S.spacing === '1.5' ? 360 : 264;
  const FONT = DOCX_FONTS[S.font] || 'Cambria';
  const sz = f => Math.round(HP * f);
  const em = f => Math.round(f * HP * 10); // f em in twips (1pt = 20 twips, HP = 2*pt)
  const ACC = String(S.accent || '#000000').replace('#', '').toUpperCase();
  const HEAD = ST === 'report' && S.font === 'serif' ? 'Source Sans 3' : FONT;   // the proof's --head
  const ALIGN = ragged ? D.AlignmentType.LEFT : D.AlignmentType.JUSTIFIED;
  const PSP = styled ? em({ report: 0.6, resume: 0.3, letter: 0.9 }[ST]) : 0;   // space after a paragraph
  const PT = DOCX_PT[S.size] || DOCX_PT['11pt'], rel = k => PT[k] / PT[0];      // 1 large, 2 Large, 3 LARGE, as a ratio of the body size

  // ── pass 1 collects deferred builders; math and images are prepared before they run
  const mathJobs = new Map();
  const tasks = [];
  const runs = (html, base) => {
    const r = runsOf(html, base);
    r.forEach(x => { if (x.math !== undefined && x.math !== '') mathJobs.set('I' + x.math, { tex: x.math, display: false }); });
    return r;
  };
  let raster = new Map();

  const numCfg = new Map(); let listInstance = 0;
  function numberingRef(ord, start) {
    const key = ord ? 'ol-' + start : 'ul';
    if (!numCfg.has(key)) {
      const levels = [];
      for (let l = 0; l < 9; l++) {
        const ind = { left: 420 + 420 * l, hanging: 340 };
        levels.push(ord
          ? { level: l, format: [D.LevelFormat.DECIMAL, D.LevelFormat.LOWER_LETTER, D.LevelFormat.LOWER_ROMAN][l % 3], text: l % 3 === 1 ? `(%${l + 1})` : `%${l + 1}.`, alignment: D.AlignmentType.LEFT, start, style: { paragraph: { indent: ind } } }
          : { level: l, format: D.LevelFormat.BULLET, text: ['•', '◦', '▪'][l % 3], alignment: D.AlignmentType.LEFT, style: { paragraph: { indent: ind } } });
      }
      numCfg.set(key, { reference: key, levels });
    }
    return key;
  }

  // ── run builders (pass 2)
  // Word sits an inline picture on the baseline. Each inline formula gets a numbered name so the
  // finished file can be patched to lower it by its depth (see lowerInlineMath).
  const lowerBy = {}; let mathSeq = 0;
  function mathRun(tex, display, scale) {
    const m = raster.get((display ? 'D' : 'I') + tex);
    if (!m) return new D.TextRun({ text: display ? tex : `$${tex}$`, font: CODE_FONT, size: sz(0.85) });
    const h = Math.max(1, Math.round(m.h * scale));
    let name = 'Equation';
    if (!display) {
      name = `Equation ${++mathSeq}`;
      // depth in CSS px -> half-points (1px = 0.75pt), measured on the rounded image height
      lowerBy[mathSeq] = Math.round((m.depth || 0) * scale * (h / (m.h * scale)) * 1.5);
    }
    return new D.ImageRun({
      data: m.data,
      transformation: { width: Math.max(1, Math.round(m.w * scale)), height: h },
      altText: { title: 'Equation', description: tex, name }
    });
  }
  function mkRun(r, c) {
    if (r.br) return new D.TextRun({ break: 1 });
    if (r.tab) return new D.TextRun({ children: [new D.Tab()] });
    if (r.fn) return new D.FootnoteReferenceRun(r.fn);
    if (r.math !== undefined) return mathRun(r.math, false, c.mathScale || 1);
    const o = { text: r.text };
    if (r.b) o.bold = true;
    if (r.i) o.italics = true;
    if (r.u) o.underline = {};
    if (r.s) o.strike = true;
    if (r.sc) o.smallCaps = true;
    if (r.sup) o.superScript = true;
    if (r.sub) o.subScript = true;
    if (r.mark) o.highlight = 'yellow';
    if (r.code) { o.font = CODE_FONT; o.size = Math.round((c.size || HP) * 0.9); }
    else if (c.size) o.size = c.size;
    if (c.font && !r.code) o.font = c.font;
    if (c.spacing) o.characterSpacing = c.spacing;
    if (r.color || c.color) o.color = r.color || c.color;
    if (r.href) o.style = 'Hyperlink';
    return new D.TextRun(o);
  }
  /** Styled runs -> docx children, grouping linked runs into hyperlinks. */
  function mk(rs, c = {}) {
    const out = []; let link = null;
    rs.forEach(r => {
      const el = mkRun(r, c);
      if (r.href) {
        if (!link || link.href !== r.href) { link = { href: r.href, kids: [] }; out.push(link); }
        link.kids.push(el);
      } else { link = null; out.push(el); }
    });
    return out.map(x => x.kids ? new D.ExternalHyperlink({ link: x.href, children: x.kids }) : x);
  }
  const tw = c => BTW - (c.indent || 0) - (c.right || 0);
  const pxMax = c => Math.floor(tw(c) / 15); // twips -> CSS px at 96 dpi
  const paraOpts = (c, extra) => {
    const o = Object.assign({}, extra);
    const ind = Object.assign({}, o.indent || {});
    if (c.indent) ind.left = (ind.left || 0) + c.indent;
    if (c.right) ind.right = (ind.right || 0) + c.right;
    if (Object.keys(ind).length) o.indent = ind;
    if (c.border && !o.border) o.border = c.border;
    if (c.shade && !o.shading) o.shading = { type: D.ShadingType.CLEAR, color: 'auto', fill: c.shade };
    return o;
  };

  // ── block walker (pass 1); returns builders
  function blocks(bs, c, opts = {}) {
    const out = []; let prev = c.first ? null : (c.prev || null);
    const list = (bs || []).filter(Boolean);
    list.forEach((b, idx) => {
      const isFirst = idx === 0, isLast = idx === list.length - 1;
      const lead = isFirst && opts.lead && b.t === 'p' ? opts.lead : null;
      const qed = isLast && opts.qed && b.t === 'p';
      if (isFirst && opts.lead && b.t !== 'p') { const L = opts.lead; out.push(() => new D.Paragraph(paraOpts(c, { children: mk(L, c), keepNext: true }))); }
      out.push(...block(b, c, prev, lead, qed));
      prev = b.t;
    });
    if (opts.qed && (!list.length || list[list.length - 1].t !== 'p')) {
      out.push(() => new D.Paragraph(paraOpts(c, { alignment: D.AlignmentType.RIGHT, children: [new D.TextRun({ text: '∎', size: c.size })] })));
    }
    return out;
  }

  function block(b, c, prev, lead, qed) {
    const out = [];
    const base = c.italic ? { i: true } : {};
    switch (b.t) {
      case 'h': {
        const rs = runs(inl(b.text));
        const lvl = Math.min(4, Math.max(1, b.level || 1));
        // résumé sections sit on a grey hairline
        const rule = ST === 'resume' && lvl === 1 ? { bottom: { style: D.BorderStyle.SINGLE, size: 4, color: 'B5B5B5', space: 2 } } : undefined;
        out.push(() => new D.Paragraph({ heading: D.HeadingLevel['HEADING_' + lvl], keepNext: true, border: rule, children: [...(b.num ? [new D.TextRun({ text: b.num + (styled ? '\u2002' : '\u2003') })] : []), ...mk(rs, { mathScale: [1.2, 1.07, 1, 1][lvl - 1] })] }));
        break;
      }
      case 'p': {
        let rs = runs(inl(b.text), base);
        if (lead) rs = lead.concat([{ text: ' ' }], rs);
        const hfill = rs.some(r => r.tab);   // \hfill sends the rest of its line to the right edge (as a proof's QED does)
        if (qed) rs = rs.concat([{ tab: true }, { text: '∎' }]);
        const indent = !c.noIndent && !styled && prev === 'p' && !lead ? { firstLine: em(1.5) } : undefined;
        out.push(() => new D.Paragraph(paraOpts(c, {
          // a line with a right-aligned part is set flush left: Word would stretch a justified line that ends in a break
          alignment: c.align || (hfill ? D.AlignmentType.LEFT : ALIGN),
          indent, children: mk(rs, c),
          spacing: PSP ? { after: c.psp ?? PSP } : undefined,
          tabStops: qed || hfill ? [{ type: D.TabStopType.RIGHT, position: BTW - (c.right || 0) }] : undefined
        })));
        break;
      }
      case 'math': {
        const tex = String(b.tex || '');
        mathJobs.set('D' + tex, { tex, display: true });
        out.push(() => {
          const m = raster.get('D' + tex);
          const maxW = pxMax(c);
          const k = m && m.w > maxW ? maxW / m.w : 1;
          const img = mathRun(tex, true, k * (c.mathScale || 1));
          const spacing = { before: 120, after: 120 };
          if (b.num && b.n) {
            const left = c.indent || 0, right = BTW - (c.right || 0);
            return new D.Paragraph(paraOpts(c, {
              spacing, keepLines: true,
              tabStops: [{ type: D.TabStopType.CENTER, position: Math.round((left + right) / 2) }, { type: D.TabStopType.RIGHT, position: right }],
              children: [new D.TextRun({ children: [new D.Tab()] }), img, new D.TextRun({ children: [new D.Tab(), `(${b.n})`], size: c.size })]
            }));
          }
          return new D.Paragraph(paraOpts(c, { spacing, keepLines: true, alignment: D.AlignmentType.CENTER, children: [img] }));
        });
        break;
      }
      case 'code': {
        const lines = String(b.text || '').replace(/\t/g, '    ').split('\n');
        lines.forEach((ln, i) => out.push(() => new D.Paragraph(paraOpts(c, {
          shading: { type: D.ShadingType.CLEAR, color: 'auto', fill: 'F4F5F6' },
          border: { left: { style: D.BorderStyle.SINGLE, size: 12, color: 'C9CED3', space: 8 } },
          indent: { left: 160, right: 0 },
          spacing: { before: i === 0 ? 160 : 0, after: i === lines.length - 1 ? 160 : 0, line: 240 },
          keepNext: i < lines.length - 1, keepLines: true,
          children: [new D.TextRun({ text: ln || ' ', font: CODE_FONT, size: sz(0.85) })]
        }))));
        break;
      }
      case 'list': out.push(...listOf(b, 0, c)); break;
      case 'quote': out.push(...blocks(b.blocks, Object.assign({}, c, { indent: (c.indent || 0) + 576, right: (c.right || 0) + 576, size: sz(0.96), first: true }))); break;
      case 'hr': {
        const w = tw(c);
        out.push(() => new D.Paragraph(paraOpts(c, { indent: { left: Math.round(w / 4), right: Math.round(w / 4) }, spacing: { before: 200, after: 200 }, border: { bottom: { style: D.BorderStyle.SINGLE, size: 4, color: '555555', space: 1 } }, children: [] })));
        break;
      }
      case 'brk': out.push(() => new D.Paragraph({ children: [new D.PageBreak()] })); break;
      case 'vsp': {
        // \vspace{3em} (a letter's signature space) as an empty line of exactly that height; styled documents only,
        // so article exports stay as they were
        if (!styled) break;
        const v = String(b.size || '').trim(), k = v.match(/^(-?[\d.]+)\s*(em|ex|pt|px|in|cm|mm)$/);
        const sk = { bigskip: 240, medskip: 120, smallskip: 60 }[v];
        const t = sk || (k ? Math.round(parseFloat(k[1]) * { em: em(1), ex: em(0.5), pt: 20, px: 15, in: 1440, cm: 567, mm: 56.7 }[k[2]]) : 0);
        if (t > 0) out.push(() => new D.Paragraph({ spacing: { before: 0, after: 0, line: t, lineRule: D.LineRuleType.EXACT }, children: [] }));
        break;
      }
      case 'toc': {
        (R.num.heads || []).filter(h => h.level <= 3).forEach(h => inl(h.text)); // keeps footnote numbers in step with the proof
        usesToc = true;
        out.push(() => new D.Paragraph({ spacing: { before: 240, after: 120 }, keepNext: true, children: [new D.TextRun({ text: 'Contents', bold: true, size: sz(1.2) })] }));
        out.push(() => new D.TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-3' }));
        break;
      }
      case 'fig': {
        const capRs = runs(inl(b.cap || ''));
        const job = { img: null };
        const name = String(b.src || '');
        tasks.push((async () => {
          let blob = null;
          try {
            if (name.startsWith('img:')) blob = opts.imageBlob ? await opts.imageBlob(name.slice(4)) : null;
            else if (/^data:image\//i.test(name)) blob = await dataURLBlob(name);
          } catch (e) { blob = null; }
          if (blob) { try { job.img = await prepImage(blob); } catch (e) { job.img = null; } }
        })());
        out.push(...figure(job, b, capRs, c, () => `[Image “${name.replace(/^img:/, '')}” isn’t available]`, b.a && b.a.kv && b.a.kv.width));
        break;
      }
      case 'plot': {
        const cap = b.a && b.a.kv ? b.a.kv.caption : undefined;
        const capRs = cap !== undefined ? runs(inl(cap)) : null;
        const job = { img: null };
        tasks.push(plotPNG(b, meta).then(x => { job.img = x; x.max = 4.6 * 96; }, () => { job.img = null; }));
        out.push(...figure(job, b, capRs, c, () => '[Plot could not be drawn]'));
        break;
      }
      case 'table': {
        const capRs = b.cap ? runs(inl(b.cap)) : null;
        const head = (b.head || []).map(h => runs(inl(h), { b: true }));
        const rows = (b.rows || []).map(r => (b.head || []).map((_, k) => runs(inl(r[k] || ''))));
        out.push(...table(b, capRs, head, rows, c));
        break;
      }
      case 'env': out.push(...envOf(b, c)); break;
      case 'callout': out.push(...envOf(Object.assign({}, b, { kind: b.kind || 'callout' }), c)); break;
      default: {
        if (isArr(b.blocks)) out.push(...blocks(b.blocks, c));
        else if (isArr(b.items)) {
          // the term column of a styled list: as wide as the longest term (estimated), at most 40% of the measure
          const termW = Math.round(Math.min(tw(c) * 0.4, Math.max(...b.items.map(it => String(it.term || it.dt || '').length)) * fsPx * 0.55 * 15 + em(1)));
          b.items.forEach(it => {
            const term = it.term || it.dt;
            const defs = isArr(it.defs) ? it.defs : [it.text || it.def || it.dd || it.desc].filter(Boolean);
            const kids = isArr(it.children) ? it.children : isArr(it.blocks) ? it.blocks : [];
            if (styled) {
              // Term <tab> text, the text's further lines hanging at the tab
              const t = term ? runs(inl(term), { b: true }) : [];
              const ds = defs.map(d => runs(inl(d), base));
              const first = t.concat([{ tab: true }], ds[0] || []);
              const hang = { left: (c.indent || 0) + termW, hanging: termW };
              out.push(() => new D.Paragraph(paraOpts(c, { alignment: D.AlignmentType.LEFT, indent: hang, spacing: { after: em(0.25) }, tabStops: [{ type: D.TabStopType.LEFT, position: (c.indent || 0) + termW }], children: mk(first, c) })));
              ds.slice(1).forEach(d => out.push(() => new D.Paragraph(paraOpts(c, { alignment: ALIGN, indent: { left: (c.indent || 0) + termW }, spacing: { after: em(0.25) }, children: mk(d, c) }))));
              if (kids.length) out.push(...blocks(kids, Object.assign({}, c, { indent: (c.indent || 0) + termW, first: true })));
              return;
            }
            if (term) { const t = runs(inl(term), { b: true }); out.push(() => new D.Paragraph(paraOpts(c, { keepNext: true, spacing: { before: 80 }, children: mk(t, c) }))); }
            defs.forEach(def => { const d = runs(inl(def), base); out.push(() => new D.Paragraph(paraOpts(c, { alignment: D.AlignmentType.JUSTIFIED, indent: { left: 432 }, children: mk(d, c) }))); });
            if (kids.length) out.push(...blocks(kids, Object.assign({}, c, { indent: (c.indent || 0) + 432 })));
          });
        }
        else if (typeof b.text === 'string') { const rs = runs(inl(b.text), base); out.push(() => new D.Paragraph(paraOpts(c, { alignment: ALIGN, children: mk(rs, c) }))); }
      }
    }
    return out;
  }

  function listOf(b, depth, c) {
    const out = [];
    const ref = numberingRef(!!b.ord, b.start ?? 1);
    const instance = ++listInstance;
    const base = c.italic ? { i: true } : {};
    (b.items || []).forEach((it, k) => {
      let rs = runs(inl(it.text), base);
      const isTask = it.task === true || it.task === false;
      if (isTask) rs = [{ text: (it.task ? '☑' : '☐') + '\u2002' }].concat(rs);
      const left = (c.indent || 0) + 420 + 420 * depth;
      const first = k === 0, last = k === b.items.length - 1 && !(it.children || []).length;
      out.push(() => new D.Paragraph({
        alignment: styled ? D.AlignmentType.LEFT : ALIGN,
        numbering: isTask ? undefined : { reference: ref, level: Math.min(depth, 8), instance },
        indent: { left, hanging: isTask ? 300 : 340, right: c.right || undefined },
        spacing: { before: first && depth === 0 ? 100 : 30, after: last && depth === 0 ? 100 : 30 },
        border: c.border,
        shading: c.shade ? { type: D.ShadingType.CLEAR, color: 'auto', fill: c.shade } : undefined,
        tabStops: rs.some(r => r.tab) ? [{ type: D.TabStopType.RIGHT, position: BTW - (c.right || 0) }] : undefined,
        children: mk(rs, c)
      }));
      (it.children || []).forEach(ch => {
        if (ch.t === 'list') out.push(...listOf(ch, depth + 1, c));
        else out.push(...blocks([ch], Object.assign({}, c, { indent: left, first: true, noIndent: true })));
      });
    });
    return out;
  }

  function figure(job, b, capRs, c, missingText, widthAttr) {
    const out = [];
    out.push(() => {
      const im = job.img;
      if (!im) return new D.Paragraph(paraOpts(c, { alignment: D.AlignmentType.CENTER, keepNext: true, spacing: { before: 200, after: 80 }, children: [new D.TextRun({ text: missingText(), italics: true, color: '777777', size: c.size })] }));
      const maxW = pxMax(c);
      let w = Math.min(im.w, im.max || Infinity, maxW);
      const pct = widthAttr && /%\s*$/.test(widthAttr) ? parseFloat(widthAttr) / 100 : 0;
      if (pct > 0) w = maxW * Math.min(1, pct);
      let h = im.h * (w / im.w);
      const maxH = 8 * 96;
      if (h > maxH) { w *= maxH / h; h = maxH; }
      return new D.Paragraph(paraOpts(c, {
        alignment: styled ? D.AlignmentType.LEFT : D.AlignmentType.CENTER, keepNext: !!capRs, keepLines: true, spacing: { before: 200, after: capRs ? 80 : 200 },
        children: [new D.ImageRun({ data: im.data, transformation: { width: Math.round(w), height: Math.round(h) }, altText: { title: `Figure ${b.n || ''}`.trim(), description: runsText(capRs || []) || `Figure ${b.n || ''}`, name: `Figure ${b.n || ''}`.trim() } })]
      }));
    });
    if (capRs) {
      const cs = { size: sz(0.92), mathScale: 0.92 };
      // styled: left-aligned under the figure, the label in bold (in the heading face)
      out.push(() => new D.Paragraph(paraOpts(c, {
        alignment: styled ? D.AlignmentType.LEFT : D.AlignmentType.JUSTIFIED, indent: styled ? undefined : { left: 360, right: 360 }, spacing: { after: 200 },
        children: [new D.TextRun({ text: `Figure ${b.n || ''}.`.replace(' .', '.') + '\u2002', size: cs.size, bold: styled || undefined, font: styled ? HEAD : undefined }), ...mk(capRs, cs)]
      })));
    }
    return out;
  }

  function table(b, capRs, head, rows, c) {
    const out = [];
    const cs = { size: sz(0.95), mathScale: 0.95 };
    if (capRs) out.push(() => new D.Paragraph(paraOpts(c, {
      alignment: styled ? D.AlignmentType.LEFT : D.AlignmentType.CENTER, keepNext: true, spacing: { before: 200, after: 100 },
      children: [new D.TextRun({ text: `Table ${b.n || ''}.`.replace(' .', '.') + '\u2002', size: sz(0.92), bold: styled || undefined, font: styled ? HEAD : undefined }), ...mk(capRs, { size: sz(0.92), mathScale: 0.92 })]
    })));
    out.push(() => {
      const ncol = Math.max(1, head.length);
      // Column widths from content length (math measured from its rendered size), fitted to the text width.
      const wOf = rs => rs.reduce((s, r) => s + (r.text ? r.text.length * fsPx * 0.95 * 0.5 : r.math !== undefined ? ((raster.get('I' + r.math) || { w: r.math.length * 6 }).w * 0.95) : 0), 0) * 15;
      const widths = Array.from({ length: ncol }, (_, k) => Math.max(700, 260 + Math.max(wOf(head[k] || []), ...rows.map(r => wOf(r[k] || [])))));
      const total = widths.reduce((a, x) => a + x, 0), avail = tw(c);
      // styled tables spread to the full measure, as in the proof
      const cw = widths.map(x => Math.floor(total > avail || styled ? x * avail / total : x));
      const hs = styled ? Object.assign({}, cs, { font: HEAD }) : cs;
      const line = s => ({ style: D.BorderStyle.SINGLE, size: s, color: '111111' });
      const none = { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' };
      const al = k => ({ center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT })[(b.align || [])[k]] || D.AlignmentType.LEFT;
      // styled: a tinted header row (accent at 8%) over a rule in the accent colour
      // and a bold total row (**Total** in its first cell) under a rule of its own, as booktabs' \midrule
      const cell = (rs, k, isHead, isLast, isTotal) => new D.TableCell({
        width: { size: cw[k], type: D.WidthType.DXA },
        margins: { top: 50, bottom: 50, left: 140, right: 140 },
        shading: styled && isHead ? { type: D.ShadingType.CLEAR, color: 'auto', fill: tint(ACC, 0.08) } : undefined,
        borders: { top: isHead ? line(8) : isTotal ? line(4) : none, bottom: isHead ? (styled ? { style: D.BorderStyle.SINGLE, size: 4, color: ACC } : line(4)) : isLast ? line(8) : none, left: none, right: none },
        children: [new D.Paragraph({ alignment: al(k), children: mk(rs || [], isHead ? hs : cs) })]
      });
      const trs = [new D.TableRow({ tableHeader: true, cantSplit: true, children: Array.from({ length: ncol }, (_, k) => cell(head[k], k, true, !rows.length)) })];
      rows.forEach((r, i) => trs.push(new D.TableRow({ cantSplit: true, children: Array.from({ length: ncol }, (_, k) => cell(r[k], k, false, i === rows.length - 1, styled && !!g.isTotalRow && g.isTotalRow(b, i))) })));
      return new D.Table({
        rows: trs, columnWidths: cw, alignment: D.AlignmentType.CENTER,
        borders: { top: line(8), bottom: line(8), left: none, right: none, insideHorizontal: none, insideVertical: none }
      });
    });
    out.push(() => new D.Paragraph({ spacing: { after: 120 }, children: [] }));
    return out;
  }

  function envOf(b, c) {
    const k = String(b.kind || 'note').toLowerCase();
    const titleRs = b.title ? runs(inl(b.title)) : null; // the title is converted first, as in the proof
    const inner = isArr(b.blocks) ? b.blocks : (b.text ? [{ t: 'p', text: b.text }] : []);
    const spaced = arr => {
      if (!arr.length) return arr;
      return [() => new D.Paragraph({ spacing: { before: 60 }, children: [] }), ...arr];
    };
    if (THM[k] || k === 'proof') {
      const isProof = k === 'proof';
      const lead = isProof
        ? [{ text: 'Proof', i: true }, ...(titleRs ? [{ text: ' (', i: true }, ...titleRs.map(r => Object.assign({}, r, { i: true })), { text: ')', i: true }] : []), { text: '.', i: true }]
        : [{ text: `${g.cap(k)}${b.n ? ' ' + b.n : ''}`, b: true }, ...(titleRs ? [{ text: ' (', b: true }, ...titleRs.map(r => Object.assign({}, r, { b: true })), { text: ')', b: true }] : []), { text: '.', b: true }];
      const ic = Object.assign({}, c, { italic: !!THMSTYLE[k], first: true });
      return spaced(blocks(inner, ic, { lead, qed: isProof }));
    }
    const bold = rs => rs.map(r => Object.assign({}, r, { b: true }));
    if (styled) {
      // document styles: a bar down the left in the kind's colour on a light wash of it, the label on its own line
      const col = DOCX_CALLOUT[k] || ACC;
      const sc = Object.assign({}, c, { border: { left: { style: D.BorderStyle.SINGLE, size: 16, color: col, space: 8 } }, shade: tint(col, 0.05), indent: (c.indent || 0) + 220, right: (c.right || 0) + 120, first: true, noIndent: true, psp: em(0.4) });
      const name = (g.CALLOUT && Object.prototype.hasOwnProperty.call(g.CALLOUT, k)) ? g.CALLOUT[k] : g.cap(k);
      const lab = titleRs ? bold(titleRs) : name ? [{ text: name, b: true }] : null;
      const head = lab ? [() => new D.Paragraph(paraOpts(sc, { keepNext: true, spacing: { before: 80, after: 60 }, children: mk(lab, Object.assign({}, sc, { font: HEAD })) }))] : [];
      const body = blocks(inner, sc);
      return spaced(head.concat(body.length ? body : head.length ? [] : [() => new D.Paragraph(paraOpts(sc, { children: [] }))]));
    }
    // Notes, boxes, callouts and unknown environments: a thin ruled box.
    const box = { style: D.BorderStyle.SINGLE, size: 4, color: '444444', space: 6 };
    const bc = Object.assign({}, c, { border: { top: box, bottom: box, left: box, right: box }, indent: (c.indent || 0) + 140, right: (c.right || 0) + 140, first: true, noIndent: true });
    if (k === 'note' || k === 'box') {
      // a titled note gets its title on a line of its own
      const head = titleRs ? [() => new D.Paragraph(paraOpts(bc, { keepNext: true, children: mk(bold(titleRs), bc) }))] : [];
      const body = blocks(inner, bc);
      return spaced(head.concat(body.length ? body : head.length ? [] : [() => new D.Paragraph(paraOpts(bc, { children: [] }))]));
    }
    const label = [{ text: g.cap(k), b: true }, ...(titleRs ? [{ text: ' (', b: true }, ...bold(titleRs), { text: ')', b: true }] : []), { text: '.', b: true }];
    const body = blocks(inner, bc, { lead: label });
    return spaced(body.length ? body : [() => new D.Paragraph(paraOpts(bc, { children: mk(label, bc) }))]);
  }

  let usesToc = false;

  /** The title block of the document styles, left-aligned as in the proof (core.js styledTitle). Inline text is
      converted in the proof's order (title, subtitle, then the rest) so footnote numbers match. */
  function styledFront() {
    const out = [];
    const titleRs = runs(inl(meta.title));
    const sub = typeof meta.subtitle === 'string' ? meta.subtitle.trim() : '';
    const subRs = sub ? runs(inl(sub)) : null;
    const dateRs = () => !meta.date ? null : /^(today|\\today)$/i.test(meta.date.trim()) ? [{ text: g.todayStr() }] : runs(inl(meta.date));
    const P = (rs, c, o) => ({ rs, c, o: o || {} });   // one paragraph: runs, run context, paragraph options
    const parts = [];
    const A = g.authorBlock ? g.authorBlock(meta) : { names: g.authorsOf(meta).map(a => ({ n: a.n })), affs: [] };
    let ruleW = 6, after = em(0.9), tail = null;
    if (ST === 'report') {
      const orgs = [...new Set((A.affs || []).map(a => a.text))].map(t => runs(inl(t)));
      const who = A.names.map(a => runs(inl(a.n)));
      const date = dateRs();
      if (orgs.length) parts.push(P([].concat(...orgs.map((o, i) => (i ? [{ text: ' · ' }] : []).concat(o))).map(r => Object.assign({ b: true }, r)), { size: sz(0.92), color: ACC, font: HEAD }, { spacing: { after: em(0.55) } }));
      parts.push(P(titleRs.map(r => Object.assign({ b: true }, r)), { size: sz(rel(3) * 1.18), font: HEAD, mathScale: 1.6 }, { spacing: { line: 240 } }));
      if (subRs) parts.push(P(subRs, { size: sz(rel(1)), color: '3A3A3A', font: HEAD, mathScale: 1.1 }, { spacing: { before: em(0.35) } }));
      if (who.length || date) parts.push(P([].concat(...who.map((w, i) => (i ? [{ text: ', ' }] : []).concat(w))).concat(date ? [{ tab: true }].concat(date) : []), { size: sz(0.92), color: '333333', font: HEAD }, { spacing: { before: em(0.9) }, tabStops: [{ type: D.TabStopType.RIGHT, position: TW }] }));
      ruleW = 10; after = em(1.6);
    } else {
      // résumé and letter: the contact line comes from contact: (items separated by ;), else the authors
      let items = g.contactItems ? g.contactItems(meta) : [];
      if (!items.length) items = A.names.map(a => a.n).filter(n => n.trim() !== String(meta.title).trim());
      const link = x => x.replace(/(^|[\s(:])([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?=$|[\s),;])/g, '$1<$2>');
      const contact = [].concat(...items.map((x, i) => (i ? [{ text: '\u2002|\u2002', color: '999999' }] : []).concat(runs(inl(link(x))))));
      const date = ST === 'letter' ? dateRs() : null;
      if (ST === 'resume') {
        parts.push(P(titleRs.map(r => Object.assign({ b: true }, r)), { size: sz(rel(3) * 1.3), mathScale: 1.6 }, { spacing: { line: 240 } }));
        if (subRs) parts.push(P(subRs, { size: sz(rel(1)), color: ACC }, { spacing: { before: em(0.2) } }));
        if (contact.length) parts.push(P(contact, { size: sz(0.92), color: '333333' }, { spacing: { before: em(0.45) } }));
        ruleW = 6; after = em(0.9);
      } else {
        parts.push(P(titleRs.map(r => Object.assign({ b: true }, r)), { size: sz(rel(2) * 1.15), color: ACC, mathScale: 1.4 }, { spacing: { line: 240 } }));
        if (subRs) parts.push(P(subRs, { size: sz(0.95), color: '444444' }, { spacing: { before: em(0.15) } }));
        if (contact.length) parts.push(P(contact, { size: sz(0.88), color: '333333' }, { spacing: { before: em(0.35) } }));
        ruleW = 5; after = em(2.2);
        if (date) tail = P(date, {}, { spacing: { after: em(1.6) } });
      }
    }
    // the rule in the accent colour is the last line's bottom border, .55em below it
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const o = Object.assign({ alignment: D.AlignmentType.LEFT, keepNext: true }, p.o);
      if (last) { o.border = { bottom: { style: D.BorderStyle.SINGLE, size: ruleW, color: ACC, space: Math.max(1, Math.round(em(0.55) / 20)) } }; o.spacing = Object.assign({}, o.spacing, { after }); }
      out.push(() => new D.Paragraph(Object.assign(o, { children: mk(p.rs, p.c) })));
    });
    if (tail) out.push(() => new D.Paragraph(Object.assign({ alignment: D.AlignmentType.LEFT }, tail.o, { children: mk(tail.rs, tail.c) })));
    return out;
  }

  // ── front matter: title block and abstract (same order as Galley.render)
  const front = [];
  if (meta.title && styled) front.push(...styledFront());
  else if (meta.title) {
    // converted in the proof's order (title, authors, date) so footnote numbers match
    const titleRs = runs(inl(meta.title));
    const au = g.authorsOf(meta).map(a => ({ n: runs(inl(a.n)), a: a.a ? runs(inl(a.a)) : null }));
    const date = !meta.date ? null : /^(today|\\today)$/i.test(meta.date.trim()) ? [{ text: g.todayStr() }] : runs(inl(meta.date));
    const subRs = typeof meta.subtitle === 'string' && meta.subtitle.trim() ? runs(inl(meta.subtitle.trim())) : null;
    front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 240, after: subRs ? 80 : 240, line: 240 }, children: mk(titleRs, { size: sz(1.75), mathScale: 1.6 }) }));
    if (subRs) front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { after: 240, line: 240 }, children: mk(subRs, { size: sz(1.3), mathScale: 1.2 }) }));
    const affs = au.map(a => a.a ? runsText(a.a) : '').filter(Boolean);
    const shared = affs.length <= 1 || affs.every(x => x === affs[0]);
    if (au.length && shared) {
      front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { after: affs.length ? 40 : 120 }, children: mk(au.flatMap((a, i) => (i ? [{ text: '\u2003\u2003' }] : []).concat(a.n)), { size: sz(1.1) }) }));
      const first = au.find(a => a.a);
      if (first) front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { after: 120 }, children: mk(first.a, { size: sz(0.98) }) }));
    } else au.forEach(a => {
      front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 60 }, children: mk(a.n, { size: sz(1.1) }) }));
      if (a.a) front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { after: 60 }, children: mk(a.a, { size: sz(0.98) }) }));
    });
    if (date) front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 120 }, children: mk(date, { size: sz(1.05) }) }));
    front.push(() => new D.Paragraph({ spacing: { after: 360 }, children: [] }));
  }
  if ((meta.abstract || doc.abstract) && styled) {
    // the Summary: report, a bar in the accent colour beside a small capital label; résumé, a section; letter, a bold label
    const bar = Math.max(1, Math.round(em(1) / 20) - 3);
    const ac = ST === 'report' ? { border: { left: { style: D.BorderStyle.SINGLE, size: 20, color: ACC, space: bar } }, indent: em(1), noIndent: true, first: true, psp: em(0.4) } : { noIndent: true, first: true };
    const label = ST === 'report' ? { text: 'SUMMARY', b: true } : { text: 'Summary', b: true };
    if (ST === 'resume') front.push(() => new D.Paragraph({ heading: D.HeadingLevel.HEADING_1, keepNext: true, border: { bottom: { style: D.BorderStyle.SINGLE, size: 4, color: 'B5B5B5', space: 2 } }, children: [new D.TextRun('Summary')] }));
    else front.push(() => new D.Paragraph(paraOpts(ac, { keepNext: true, spacing: { after: em(0.35) }, children: mk([label], { size: sz(ST === 'report' ? 0.8 : 0.92), color: ACC, font: HEAD, spacing: ST === 'report' ? 16 : 0 }) })));
    if (doc.abstract) front.push(...blocks(doc.abstract.blocks, ac));
    else { const rs = runs(inl(meta.abstract)); front.push(() => new D.Paragraph(paraOpts(ac, { alignment: ALIGN, spacing: { after: PSP }, children: mk(rs, ac) }))); }
    if (meta.keywords) { const kw = String(meta.keywords).split(/\s*[,;]\s*/).filter(Boolean); const rs = [{ text: 'Keywords: ', b: true }].concat(...kw.map((k, i) => (i ? [{ text: ' · ' }] : []).concat(runs(inl(k))))); front.push(() => new D.Paragraph(paraOpts(ac, { alignment: D.AlignmentType.LEFT, children: mk(rs, Object.assign({}, ac, { size: sz(0.92) })) }))); }
    front.push(() => new D.Paragraph({ spacing: { after: ST === 'report' ? em(1.4) - PSP : 0 }, children: [] }));
  } else if (meta.abstract || doc.abstract) {
    const ac = { indent: 792, right: 792, size: sz(0.92), mathScale: 0.92, noIndent: true, first: true };
    front.push(() => new D.Paragraph({ alignment: D.AlignmentType.CENTER, keepNext: true, spacing: { after: 80 }, children: [new D.TextRun({ text: 'Abstract', bold: true, size: sz(0.92) })] }));
    if (doc.abstract) front.push(...blocks(doc.abstract.blocks, ac));
    else { const rs = runs(inl(meta.abstract)); front.push(() => new D.Paragraph(paraOpts(ac, { alignment: D.AlignmentType.JUSTIFIED, children: mk(rs, ac) }))); }
    front.push(() => new D.Paragraph({ spacing: { after: 320 }, children: [] }));
  }

  // ── body, references, footnotes
  const body = blocks(doc.blocks, { first: true });
  const RL = styledRefs(R);
  if (RL) {
    // citestyle: the style's heading; numbered styles keep their labels ([1] or 1.), the others hang their entries
    body.push(() => new D.Paragraph({ heading: D.HeadingLevel.HEADING_1, keepNext: true, children: [new D.TextRun(RL.head)] }));
    RL.items.forEach(it => {
      const rs = runs(inl(it.text));
      const lab = RL.style === 'vancouver' ? `${it.n}.` : `[${it.n}]`;
      body.push(() => RL.numbered
        ? new D.Paragraph({ indent: { left: 560, hanging: 560 }, spacing: { after: 60 }, children: [new D.TextRun({ text: lab, size: sz(0.95) }), new D.TextRun({ children: [new D.Tab()] }), ...mk(rs, { size: sz(0.95), mathScale: 0.95 })] })
        : new D.Paragraph({ indent: { left: 560, hanging: 560 }, spacing: { after: 60 }, children: mk(rs, { size: sz(0.95), mathScale: 0.95 }) }));
    });
  } else if (cx.citeOrder.length) {
    const keys = cx.citeOrder.slice();
    body.push(() => new D.Paragraph({ heading: D.HeadingLevel.HEADING_1, keepNext: true, children: [new D.TextRun('References')] }));
    keys.forEach((k, i) => {
      const rs = doc.bib[k] ? runs(inl(doc.bib[k].text)) : [{ text: k }];
      body.push(() => new D.Paragraph({ indent: { left: 560, hanging: 560 }, spacing: { after: 60 }, children: [new D.TextRun({ text: `[${i + 1}]`, size: sz(0.95) }), new D.TextRun({ children: [new D.Tab()] }), ...mk(rs, { size: sz(0.95), mathScale: 0.95 })] }));
    });
  }
  const noteRuns = cx.notes.map(n => ({ n: n.n, rs: runs(n.html) }));

  // ── prepare math and images
  try {
    const [r] = await Promise.all([
      rasterizeMath(mathJobs, { fsPx, macros: cx.macros || doc.macros || {}, onProgress: opts.onProgress }),
      Promise.all(tasks)
    ]);
    raster = r;
  } catch (e) {
    throw e instanceof Error && /^Couldn't|^The /.test(e.message) ? e : new Error("Couldn't prepare the equations and images for Word. Try again.");
  }

  // ── pass 2: build the document
  try {
    const footnotes = {};
    noteRuns.forEach(({ n, rs }) => { footnotes[n] = { children: [new D.Paragraph({ children: mk(rs, { size: sz(0.82), mathScale: 0.82 }) })] }; });
    const run = arr => { const out = []; arr.forEach(f => { const x = f(); if (x) out.push(x); }); return out; };
    const frontKids = run(front), bodyKids = run(body);
    // report: a running footer, the title left (shortened to fit) and the page number right, over a grey hairline
    const ft = { size: sz(0.82), color: '555555', font: HEAD };
    const fTitle = (() => { const t = runsText(runsOf(g.inl(meta.title || '', freshCx(R)))); const n = Math.floor(TW * 0.8 / (sz(0.82) * 5)); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t; })();
    const rFoot = t => new D.Footer({ children: [new D.Paragraph({ border: { top: { style: D.BorderStyle.SINGLE, size: 4, color: 'BBBBBB', space: 4 } }, tabStops: [{ type: D.TabStopType.RIGHT, position: TW }], children: [...(t ? [new D.TextRun(Object.assign({ text: t }, ft))] : []), new D.TextRun(Object.assign({ children: [new D.Tab(), D.PageNumber.CURRENT] }, ft))] })] });
    // page 1 opens with the title, so its footer is the folio alone (a title page footer: titlePage on the first section)
    const firstPlain = ST === 'report' && S.pagenumbers !== 'none' && !!meta.title;
    const footer = S.pagenumbers === 'none' ? undefined : ST === 'report' ? Object.assign({ default: rFoot(fTitle) }, firstPlain ? { first: rFoot('') } : {}) : {
      default: new D.Footer({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [new D.TextRun({ children: [D.PageNumber.CURRENT], size: sz(0.95) })] })] })
    };
    const page = { size: { width: PAPER.w, height: PAPER.h }, margin: { top: MT, right: MX, bottom: MB, left: MX, header: 708, footer: styled ? Math.min(708, Math.round(MB / 2)) : 708 } };
    const sections = [];
    if (S.cols === 2 && frontKids.length) {
      sections.push({ properties: { page, titlePage: firstPlain || undefined }, footers: footer, children: frontKids });
      sections.push({ properties: { page, type: D.SectionType.CONTINUOUS, column: { count: 2, space: COLGAP, equalWidth: true } }, footers: footer, children: bodyKids.length ? bodyKids : [new D.Paragraph('')] });
    } else {
      const props = { page };
      if (firstPlain) props.titlePage = true;
      if (S.cols === 2) props.column = { count: 2, space: COLGAP, equalWidth: true };
      const kids = frontKids.concat(bodyKids);
      sections.push({ properties: props, footers: footer, children: kids.length ? kids : [new D.Paragraph('')] });
    }
    const heading = (f, before, after, extra) => ({ run: Object.assign({ font: FONT, size: sz(f), bold: true, color: '000000' }, extra || {}), paragraph: { spacing: { before: em(before), after: em(after), line: 240 }, keepNext: true } });
    const titleText = runsText(runsOf(g.inl(meta.title || '', freshCx(R)))) || 'Document';
    const wordDoc = new D.Document({
      creator: 'Galley', title: titleText, description: 'Typeset with Galley',
      features: usesToc ? { updateFields: true } : undefined,
      styles: {
        default: {
          document: { run: { font: FONT, size: HP }, paragraph: { spacing: { line: LINE, before: 0, after: 0 } } },
          ...(ST === 'report' ? {
            heading1: heading(rel(2) * 0.92, 1.5, 0.45, { font: HEAD, color: ACC }),
            heading2: heading(rel(1), 1.1, 0.3, { font: HEAD }),
            heading3: heading(1, 0.9, 0.2, { font: HEAD }),
            heading4: heading(1, 0.9, 0.2, { font: HEAD })
          } : ST === 'resume' ? {
            heading1: heading(1.06, 1.05, 0.5, { color: ACC, smallCaps: true, characterSpacing: 12 }),
            heading2: heading(1, 0.7, 0.1),
            heading3: heading(1, 0.4, 0.1, { bold: false, italics: true }),
            heading4: heading(1, 0.4, 0.1, { bold: false, italics: true })
          } : ST === 'letter' ? {
            heading1: heading(1, 1.2, 0.4, { color: ACC }),
            heading2: heading(1, 1.2, 0.4, { color: ACC }),
            heading3: heading(1, 1.2, 0.4, { color: ACC }),
            heading4: heading(1, 1.2, 0.4, { color: ACC })
          } : {
            heading1: heading(1.2, 1.3, 0.6),
            heading2: heading(1.07, 1.2, 0.5),
            heading3: heading(1, 1.1, 0.4),
            heading4: heading(1, 1, 0.3, { italics: true })
          }),
          hyperlink: { run: { color: '14518A', underline: {} } }
        }
      },
      numbering: { config: [...numCfg.values()] },
      footnotes,
      sections
    });
    const blob = await D.Packer.toBlob(wordDoc);
    return await lowerInlineMath(blob, lowerBy, langOf(meta, ''));
  } catch (e) {
    throw new Error("Couldn't assemble the Word document. Try again, or export to LaTeX or Markdown instead.");
  }
}

/** Finishing pass on the .docx:
    - lower each inline formula picture by its depth (w:position), so formulas sit on the text
      baseline instead of floating above it;
    - give every picture a unique drawing id (Word is happier that way);
    - link pictures inside footnotes. docx 8.5 only writes image relationships for the main
      document, so a formula in a footnote is left pointing at a placeholder ("rId{name.png}") that
      Word reports as unreadable content. Each placeholder gets a real relationship in that part's
      .rels file, pointing at the image the library already stored under word/media/.
    Any failure here rejects, and toDocx reports it, rather than handing over a file Word can't open. */
async function lowerInlineMath(blob, lowerBy, L) {
  const JSZip = await need('jszip', 'JSZip', 'zip maker');
  const z = await JSZip.loadAsync(blob);
  // the document's language (lang: in the front matter) for spelling and hyphenation, and right-to-left paragraphs for dir: rtl
  const sf = z.file('word/styles.xml');
  if (sf && L && (L.lang || L.dir === 'rtl')) {
    let xml = await sf.async('string');
    const lx = L.lang ? `<w:lang w:val="${escHTML(L.lang)}" w:eastAsia="${escHTML(L.lang)}" w:bidi="${escHTML(L.lang)}"/>` : '';
    const rtl = L.dir === 'rtl' ? '<w:rtl/>' : '';
    xml = xml.replace(/<w:rPrDefault>\s*<w:rPr>([\s\S]*?)<\/w:rPr>/, (all, inner) => `<w:rPrDefault><w:rPr>${inner.replace(/<w:lang\b[^>]*\/>/, '')}${rtl}${lx}</w:rPr>`);
    if (!/<w:rPrDefault>/.test(xml)) xml = xml.replace(/<w:docDefaults>/, `<w:docDefaults><w:rPrDefault><w:rPr>${rtl}${lx}</w:rPr></w:rPrDefault>`);
    if (rtl) xml = xml.replace(/<w:pPrDefault>\s*<w:pPr>/, '<w:pPrDefault><w:pPr><w:bidi/>');
    z.file('word/styles.xml', xml);
  }
  let id = 0, rel = 0;
  const parts = Object.keys(z.files).filter(n => /^word\/[^/]+\.xml$/.test(n) && /^word\/(document|footnotes|endnotes|header\d*|footer\d*)\.xml$/.test(n));
  for (const part of parts) {
    let xml = await z.file(part).async('string');
    xml = xml.replace(/<wp:docPr id="\d+"/g, () => `<wp:docPr id="${++id}"`);
    xml = xml.replace(/<w:r>(<w:drawing>(?:(?!<\/w:drawing>)[\s\S])*?name="Equation (\d+)"[\s\S]*?<\/w:drawing>)/g, (all, inner, n) => {
      const d = lowerBy[n];
      return d > 0 ? `<w:r><w:rPr><w:position w:val="${-d}"/></w:rPr>${inner}` : all;
    });
    const missing = new Map();
    xml = xml.replace(/r:embed="rId\{([^}"]+)\}"/g, (all, name) => {
      if (!missing.has(name)) missing.set(name, `rIdGalleyImg${++rel}`);
      return `r:embed="${missing.get(name)}"`;
    });
    if (missing.size) {
      const relsPath = part.replace(/^word\//, 'word/_rels/') + '.rels';
      const rf = z.file(relsPath);
      let rels = rf ? await rf.async('string') : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
      rels = rels.replace(/<Relationships([^>]*)\/>/, '<Relationships$1></Relationships>');
      const add = [...missing].map(([name, rid]) => {
        if (!z.file('word/media/' + name)) throw new Error('missing media ' + name);
        return `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`;
      }).join('');
      rels = rels.replace('</Relationships>', add + '</Relationships>');
      z.file(relsPath, rels);
    }
    z.file(part, xml);
  }
  return z.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', compression: 'DEFLATE' });
}

/* ───────────── LaTeX bundle ───────────── */
/** main.tex plus every referenced image under the names \includegraphics uses, and a README. */
async function toTexBundle(src, opts = {}) {
  const g = G();
  let tex;
  try { tex = g.toLatex(src); } catch (e) { throw new Error("Couldn't write the LaTeX for this document. Check the issues list for errors and try again."); }
  const doc = g.parseDoc(src); g.number(doc);
  const files = [], missing = [], converted = [];
  const taken = n => files.some(f => f.name === n) || n === 'main.tex' || n === 'README.txt';
  // Point every \includegraphics{from} at `to` instead.
  const retarget = (from, to) => { tex = tex.split(`{${from}}`).join(`{${to}}`); };
  // pdflatex reads only PNG, JPEG and PDF images; anything else (WebP, GIF, SVG…) is converted to PNG.
  const add = async (name, blob) => {
    if (/\.(png|jpe?g|pdf)$/i.test(name)) { files.push({ name, data: blob }); return name; }
    const stem = name.replace(/\.[^./]+$/, '');
    let png = stem + '.png', k = 2;
    while (taken(png)) png = `${stem}-${k++}.png`;
    try { files.push({ name: png, data: await toPNGBlob(blob) }); converted.push(`${name} -> ${png}`); return png; }
    catch (e) { files.push({ name, data: blob }); return name; }
  };
  const seen = new Set();
  for (const m of mediaOf(doc)) {
    if (m.kind === 'img') {
      if (seen.has(m.name)) continue;
      seen.add(m.name);
      let blob = null;
      try { blob = opts.imageBlob ? await opts.imageBlob(m.name) : null; } catch (e) { blob = null; }
      if (!blob) { missing.push(m.name); continue; }
      const stored = await add(m.name, blob);
      if (stored !== m.name) retarget(m.name, stored);
    } else if (m.kind === 'data') {
      // toLatex writes the whole data: URL into \includegraphics; give it a real file instead.
      let blob = null;
      try { blob = await dataURLBlob(m.b.src); } catch (e) { blob = null; }
      if (!blob) { retarget(m.b.src, m.name); missing.push(m.name); continue; }
      retarget(m.b.src, await add(m.name, blob));
    }
  }
  const title = (doc.meta && doc.meta.title) ? doc.meta.title.replace(/[*_`$\\{}]/g, '') : 'Document';
  const readme = [
    title,
    `Exported from Galley on ${g.todayStr()}.`,
    '',
    'To make the PDF, compile main.tex with pdflatex twice (the second run fills in',
    'cross-references, citations and the table of contents):',
    '',
    '    pdflatex main.tex',
    '    pdflatex main.tex',
    '',
    'Or upload this zip to Overleaf (New Project > Upload Project) and press Recompile.',
    'Images sit next to main.tex under the names main.tex uses.',
    ...(converted.length ? ['', 'Converted to PNG, since pdflatex cannot read the original format:', ...converted.map(n => '    ' + n)] : []),
    ...(missing.length ? ['', 'Missing images (add them next to main.tex before compiling):', ...missing.map(n => '    ' + n)] : []),
    ''
  ].join('\n');
  return zip([{ name: 'main.tex', data: tex }, ...files, { name: 'README.txt', data: readme }]);
}

window.GalleyExport = { loadScript, toMarkdown, toMarkdownBundle, toText, toHTMLFile, toPDF, toDocx, toTexBundle, zip, slug,
  // building blocks for the extra formats in js/x/exporters.js
  need, langOf, escHTML, texOf, walkBlocks, freshCx, mediaOf, plotFile, plotPNG, prepImage, toPNGBlob, dataURLBlob, rasterizeMath,
  offscreenHost, cleanClone, fontsReady, imagesReady, bakeHyphens, bakeMarkers, plainColors, expandMacros };
})();
