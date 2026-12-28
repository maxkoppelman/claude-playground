/* Galley feature module: importers (see window.GalleyApp in js/app.js).
   More formats for Import, a drop on the documents screen, and a drop on an open document:
   - Word .docx (mammoth.js; equations are converted from Word's math markup to LaTeX here)
   - OpenDocument .odt (content.xml read directly; LibreOffice formulas from their MathML)
   - Rich Text .rtf (a parser of its own)
   - Jupyter .ipynb, .csv / .tsv, BibTeX .bib
   - .zip: a folder of Markdown (Obsidian, Notion, Bear, a Galley folder copy or Markdown export), or a
     LaTeX project (Overleaf's Download source)
   Each registers with GalleyImport.register and resolves an import result: {kind:'doc', src, name, images, note},
   {kind:'docs', docs, note} or {kind:'bib', …}. Images are [{name, blob, data}] for Lib.putImage. */
(() => {
'use strict';
const Imp = window.GalleyImport;
if (!Imp || !Imp.register) return;

/* ───────────── libraries ───────────── */
const URLS = Object.assign({
  mammoth: 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.13.1/mammoth.browser.min.js',
  jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'
}, window.GalleyLibURLs || {});
const scripts = new Map();
function loadScript(url) {
  if (window.GalleyExport && window.GalleyExport.loadScript) return window.GalleyExport.loadScript(url);
  if (scripts.has(url)) return scripts.get(url);
  const p = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = url; s.async = true;
    s.onload = res; s.onerror = () => { scripts.delete(url); s.remove(); rej(new Error('load')); };
    document.head.appendChild(s);
  });
  scripts.set(url, p); return p;
}
const LIB_OK = {
  mammoth: v => !!v && typeof v.convertToHtml === 'function',
  JSZip: v => typeof v === 'function' && typeof v.loadAsync === 'function'
};
async function need(key, global, what) {
  if (LIB_OK[global](window[global])) return window[global];
  try { await loadScript(URLS[key]); }
  catch (e) { throw new Error(`Couldn’t load the ${what}. Check your connection and try again.`); }
  if (!LIB_OK[global](window[global])) throw new Error(`The ${what} didn’t start properly. Reload Galley and try again.`);
  return window[global];
}
const needZip = () => need('jszip', 'JSZip', 'zip reader');

/* ───────────── helpers ───────────── */
const escHTML = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MB = 1024 * 1024;
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
function checkSize(file, mb) {
  if (file.size > mb * MB) throw new Error(`${file.name} is larger than ${mb} MB, which is more than Galley can import at once. Split it into smaller files.`);
}
const stemOf = name => Imp.stemOf ? Imp.stemOf(name) : String(name).replace(/\.[^.]+$/, '');
const baseOf = p => String(p).replace(/^.*[\/\\]/, '');
const dirOf = p => { const i = String(p).lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i + 1); };
const extOf = p => (String(p).match(/\.([^.\/]+)$/) || [, ''])[1].toLowerCase();
const fmLine = v => String(v).replace(/\s+/g, ' ').trim();
const frontMatter = meta => { const ks = Object.entries(meta).filter(([, v]) => v); return ks.length ? `---\n${ks.map(([k, v]) => `${k}: ${fmLine(v)}`).join('\n')}\n---\n\n` : ''; };
const stripANSI = s => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');

/* images: kept the way the editor keeps a dropped image (large photos scaled to 1,600 pixels) */
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };
const SHOWABLE = /^(png|jpe?g|gif|webp|svg|bmp)$/;
/** Same rule as Lib.putImage, so the name written in the source is the name it is stored under. */
function cleanName(raw) {
  raw = String(raw || 'image.png').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const em = raw.match(/\.([A-Za-z0-9]{1,8})$/); let ext = em ? em[0].toLowerCase() : '';
  let base = raw.slice(0, raw.length - (em ? em[0].length : 0)).replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  if (!/[A-Za-z0-9]/.test(base)) { base = 'image'; ext = ext || '.png'; }
  return base + ext;
}
/** A name not yet in `taken` (a Set, updated). */
function uniqueName(raw, taken) {
  const n = cleanName(raw); const m = n.match(/^(.*?)(\.[^.]+)?$/); let out = n, k = 2;
  while (taken.has(out.toLowerCase())) out = `${m[1]}-${k++}${m[2] || ''}`;
  taken.add(out.toLowerCase()); return out;
}
const blobToDataURL = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
const b64ToBlob = (b64, type) => { const bin = atob(String(b64).replace(/\s+/g, '')); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type }); };
function shrink(dataURL, type) {
  return new Promise(res => {
    const im = new Image();
    im.onload = () => {
      const s = Math.min(1, 1600 / Math.max(im.width, im.height));
      if (s >= 1 && type !== 'image/bmp') return res(null);
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * s)); c.height = Math.max(1, Math.round(im.height * s));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      const t = type === 'image/png' || type === 'image/bmp' ? 'image/png' : 'image/jpeg';
      const url = c.toDataURL(t, 0.88); c.toBlob(b => res(b ? { blob: b, data: url, type: t } : null), t, 0.88);
    };
    im.onerror = () => res(null); im.src = dataURL;
  });
}
/** {name, blob, data} ready for Lib.putImage; a BMP becomes a PNG. */
async function prepImage(blob, name) {
  const ext = extOf(name); const type = MIME[ext] || blob.type || 'image/png';
  if (blob.type !== type) blob = new Blob([blob], { type });
  let data = await blobToDataURL(blob);
  if (type !== 'image/svg+xml' && (blob.size >= 350000 || type === 'image/bmp')) {
    const s = await shrink(data, type);
    if (s) { blob = s.blob; data = s.data; if (type === 'image/bmp') name = name.replace(/\.bmp$/i, '.png'); }
  }
  return { name, blob, data };
}

/* Equations travel through the HTML converter as placeholders it leaves alone (private-use characters),
   then come back as $…$ (inline) or a $$ display on lines of its own. */
const EQ_IN = (k) => `\uE000${k}\uE001`, EQ_DISP = (k) => `\uE002${k}\uE001`;
function putEquations(src, eqs) {
  return src
    .replace(/^[ \t]*\uE002(\d+)\uE001[ \t]*$/gm, (_, k) => `$$\n${eqs[k]}\n$$`)
    .replace(/\uE002(\d+)\uE001/g, (_, k) => `$$${eqs[k]}$$`)
    .replace(/\uE000(\d+)\uE001/g, (_, k) => `$${eqs[k]}$`)
    .replace(/[\uE000-\uE002]/g, '');
}

/* ───────────── math → LaTeX (shared by Word and OpenDocument) ───────────── */
const UNI = {
  'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'δ': '\\delta', 'ε': '\\varepsilon', 'ϵ': '\\epsilon', 'ζ': '\\zeta', 'η': '\\eta', 'θ': '\\theta', 'ϑ': '\\vartheta',
  'ι': '\\iota', 'κ': '\\kappa', 'λ': '\\lambda', 'μ': '\\mu', 'ν': '\\nu', 'ξ': '\\xi', 'π': '\\pi', 'ϖ': '\\varpi', 'ϰ': '\\varkappa', 'ρ': '\\rho', 'ϱ': '\\varrho', 'σ': '\\sigma',
  'ς': '\\varsigma', 'τ': '\\tau', 'υ': '\\upsilon', 'φ': '\\varphi', 'ϕ': '\\phi', 'χ': '\\chi', 'ψ': '\\psi', 'ω': '\\omega',
  'Γ': '\\Gamma', 'Δ': '\\Delta', 'Θ': '\\Theta', 'Λ': '\\Lambda', 'Ξ': '\\Xi', 'Π': '\\Pi', 'Σ': '\\Sigma', 'Υ': '\\Upsilon', 'Φ': '\\Phi', 'Ψ': '\\Psi', 'Ω': '\\Omega',
  '±': '\\pm', '∓': '\\mp', '×': '\\times', '÷': '\\div', '⋅': '\\cdot', '·': '\\cdot', '∗': '\\ast', '∘': '\\circ', '∙': '\\bullet', '−': '-', '∖': '\\setminus',
  '≤': '\\le', '≥': '\\ge', '≠': '\\ne', '≈': '\\approx', '≡': '\\equiv', '∼': '\\sim', '≃': '\\simeq', '≅': '\\cong', '∝': '\\propto', '≪': '\\ll', '≫': '\\gg', '≺': '\\prec', '≻': '\\succ', '≔': '\\coloneqq',
  '∞': '\\infty', '∂': '\\partial', '∇': '\\nabla', '∈': '\\in', '∉': '\\notin', '∋': '\\ni', '⊂': '\\subset', '⊆': '\\subseteq', '⊃': '\\supset', '⊇': '\\supseteq',
  '∪': '\\cup', '∩': '\\cap', '∅': '\\emptyset', '∀': '\\forall', '∃': '\\exists', '∄': '\\nexists', '¬': '\\neg', '∧': '\\wedge', '∨': '\\vee', '⊕': '\\oplus', '⊗': '\\otimes', '⊥': '\\perp', '∥': '\\parallel',
  '→': '\\to', '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '⇐': '\\Leftarrow', '⇔': '\\Leftrightarrow', '↦': '\\mapsto', '↑': '\\uparrow', '↓': '\\downarrow', '⟶': '\\longrightarrow', '⟹': '\\implies', '⟺': '\\iff',
  '…': '\\ldots', '⋯': '\\cdots', '⋮': '\\vdots', '⋱': '\\ddots', '′': "'", '″': "''", '‴': "'''", '°': '^\\circ',
  '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge', '⨁': '\\bigoplus', '⨂': '\\bigotimes',
  'ℝ': '\\mathbb{R}', 'ℕ': '\\mathbb{N}', 'ℤ': '\\mathbb{Z}', 'ℚ': '\\mathbb{Q}', 'ℂ': '\\mathbb{C}', 'ℏ': '\\hbar', 'ℓ': '\\ell', 'ℜ': '\\Re', 'ℑ': '\\Im', 'ℵ': '\\aleph', '√': '\\surd',
  '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '‖': '\\|', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil',
  '{': '\\{', '}': '\\}', '#': '\\#', '%': '\\%', '&': '\\&', '$': '\\$', '_': '\\_', '\\': '\\backslash', '~': '\\sim', '^': '\\hat{}',
  '\u2061': '', '\u2062': '', '\u2063': ',', '\u200b': '', '\u00a0': '\\ ', '\u2009': '\\,', '\u2005': '\\;', '\u2003': '\\quad'
};
/** Text from an equation as LaTeX: symbols become commands; "styled" letters (𝑥, 𝐱) become plain ones. */
function mathText(t) {
  let s = '';
  for (const ch of String(t)) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x1D400 && cp <= 0x1D6A3) { const k = (cp - 0x1D400) % 52; s += String.fromCharCode(k < 26 ? 65 + k : 97 + k - 26); continue; }
    if (cp === 0x210E) { s += 'h'; continue; }
    if (cp >= 0x1D6A8 && cp <= 0x1D7C9) {   // styled Greek (Word writes 𝜃 for θ)
      const k = (cp - 0x1D6A8) % 58;
      const g = k < 25 ? (k === 17 ? 'Θ' : String.fromCharCode(0x391 + k)) : k === 25 ? '∇' : k < 51 ? String.fromCharCode(0x3B1 + k - 26) : '∂ϵϑϰϕϱϖ'[k - 51];
      s += mathText(g); continue;
    }
    if (cp >= 0x1D7CE && cp <= 0x1D7FF) { s += String((cp - 0x1D7CE) % 10); continue; }
    if (ch in UNI) { const c = UNI[ch]; s += /^\\[a-zA-Z]+$/.test(c) ? c + ' ' : c; continue; }
    s += ch;
  }
  return s;
}
const texText = t => String(t).replace(/[\\{}#%&$_^~]/g, c => ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }[c] || '\\' + c));
const FUNCS = new Set('sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp lim liminf limsup max min sup inf det dim ker deg gcd arg hom Pr mod'.split(' '));
const DELIM = { '': '.', '(': '(', ')': ')', '[': '[', ']': ']', '{': '\\{', '}': '\\}', '|': '|', '‖': '\\|', '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil', '/': '/' };
const delim = c => c in DELIM ? DELIM[c] : (mathText(c).trim() || '.');
const ACC = { '\u0302': '\\hat', '^': '\\hat', '\u0303': '\\tilde', '~': '\\tilde', '\u0304': '\\bar', '\u00af': '\\bar', '\u0305': '\\overline', '\u20d7': '\\vec', '→': '\\vec', '\u0307': '\\dot', '˙': '\\dot', '\u0308': '\\ddot', '¨': '\\ddot', '\u030c': '\\check', 'ˇ': '\\check', '\u0306': '\\breve', '\u0301': '\\acute', '\u0300': '\\grave', '\u20d6': '\\overleftarrow', '\u20e1': '\\overleftrightarrow' };
const BIGOP = /^(\\(sum|prod|coprod|int|iint|iiint|oint|bigcup|bigcap|bigvee|bigwedge|bigoplus|bigotimes)\s*)$/;
const tidy = s => s.replace(/\s+/g, ' ').replace(/(^|[^\\a-zA-Z]) ([\^_}])/g, '$1$2').trim();

/* Word's math (OMML) */
const kids = el => [...el.children];
const kid = (el, name) => el && kids(el).find(c => c.localName === name) || null;
const mval = el => el ? (el.getAttribute('m:val') ?? el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/math', 'val')) : null;
const prop = (el, pr, name) => mval(kid(kid(el, pr), name));
const on = v => v != null && !/^(0|off|false)$/i.test(v);
function omml(el) { return el ? kids(el).map(ommlNode).join('') : ''; }
function ommlNode(n) {
  const L = n.localName, sub = name => omml(kid(n, name)), g = s => `{${s}}`;
  switch (L) {
    case 'r': {
      const t = [...n.getElementsByTagNameNS('*', 't')].map(x => x.textContent).join('');
      const rpr = kid(n, 'rPr'); const sty = mval(kid(rpr, 'sty'));
      if (rpr && kid(rpr, 'nor')) return `\\text{${texText(t)}}`;
      if (sty === 'p' && /^[A-Za-z]{2,}$/.test(t)) return FUNCS.has(t) ? `\\${t} ` : `\\mathrm{${t}}`;
      if (sty === 'b') return `\\mathbf{${mathText(t)}}`;
      return mathText(t);
    }
    case 'f': {
      const type = prop(n, 'fPr', 'type'), a = sub('num'), b = sub('den');
      if (type === 'lin') return `${a}/${b}`;
      if (type === 'noBar') return `\\genfrac{}{}{0pt}{}${g(a)}${g(b)}`;
      return `\\frac${g(a)}${g(b)}`;
    }
    case 'sSup': return `${g(sub('e'))}^${g(sub('sup'))}`;
    case 'sSub': return `${g(sub('e'))}_${g(sub('sub'))}`;
    case 'sSubSup': return `${g(sub('e'))}_${g(sub('sub'))}^${g(sub('sup'))}`;
    case 'sPre': return `{}_${g(sub('sub'))}^${g(sub('sup'))}${g(sub('e'))}`;
    case 'rad': { const d = sub('deg'); return on(prop(n, 'radPr', 'degHide')) || !d.trim() ? `\\sqrt${g(sub('e'))}` : `\\sqrt[${d}]${g(sub('e'))}`; }
    case 'nary': {
      const chr = prop(n, 'naryPr', 'chr') || '∫'; let op = mathText(chr).trim() || '\\int';
      const lo = on(prop(n, 'naryPr', 'subHide')) ? '' : sub('sub'), hi = on(prop(n, 'naryPr', 'supHide')) ? '' : sub('sup');
      if (prop(n, 'naryPr', 'limLoc') === 'undOvr' && /int/.test(op)) op += '\\limits';
      return `${op}${lo ? '_' + g(lo) : ''}${hi ? '^' + g(hi) : ''} ${sub('e')}`;
    }
    case 'd': {
      const pr = kid(n, 'dPr'), has = k => !!kid(pr, k);
      const beg = has('begChr') ? prop(n, 'dPr', 'begChr') || '' : '(', end = has('endChr') ? prop(n, 'dPr', 'endChr') || '' : ')';
      const sep = has('sepChr') ? prop(n, 'dPr', 'sepChr') || '' : '|';
      const parts = kids(n).filter(c => c.localName === 'e').map(omml);
      const mid = sep === '|' ? ' \\mid ' : sep ? ' ' + mathText(sep) + ' ' : ' ';
      return `\\left${delim(beg)} ${parts.join(mid)} \\right${delim(end)}`;
    }
    case 'func': {
      const fn = kid(n, 'fName'), raw = fn ? fn.textContent.trim() : '';
      const name = FUNCS.has(raw) ? `\\${raw} ` : omml(fn);
      return `${name}${g(sub('e'))}`;
    }
    case 'limLow': { const raw = (kid(n, 'e') || n).textContent.trim(); return FUNCS.has(raw) ? `\\${raw}_${g(sub('lim'))}` : `\\underset${g(sub('lim'))}${g(sub('e'))}`; }
    case 'limUpp': return `\\overset${g(sub('lim'))}${g(sub('e'))}`;
    case 'acc': { const c = prop(n, 'accPr', 'chr') || '\u0302'; return `${ACC[c] || '\\hat'}${g(sub('e'))}`; }
    case 'bar': return `${prop(n, 'barPr', 'pos') === 'top' ? '\\overline' : '\\underline'}${g(sub('e'))}`;
    case 'groupChr': {
      const c = prop(n, 'groupChrPr', 'chr') || '⏟', top = prop(n, 'groupChrPr', 'pos') === 'top';
      if (c === '⏟' || c === '⏞') return `${c === '⏞' ? '\\overbrace' : '\\underbrace'}${g(sub('e'))}`;
      return `${top ? '\\overset' : '\\underset'}${g(mathText(c))}${g(sub('e'))}`;
    }
    case 'm': return `\\begin{matrix} ${kids(n).filter(c => c.localName === 'mr').map(r => kids(r).filter(c => c.localName === 'e').map(omml).join(' & ')).join(' \\\\ ')} \\end{matrix}`;
    case 'eqArr': return `\\begin{gathered} ${kids(n).filter(c => c.localName === 'e').map(omml).join(' \\\\ ')} \\end{gathered}`;
    case 'borderBox': return `\\boxed${g(sub('e'))}`;
    case 'phant': return `\\phantom${g(sub('e'))}`;
    default:
      if (/Pr$/.test(L) || L === 'ctrlPr') return '';
      return omml(n);
  }
}

/* MathML (LibreOffice formulas, and MathML in general) */
function mml(el) { return el ? kids(el).map(mmlNode).join(' ') : ''; }
function mmlNode(n) {
  const L = n.localName, c = kids(n), g = s => `{${s}}`, t = n.textContent.trim();
  switch (L) {
    case 'semantics': return c.length ? mmlNode(c[0]) : '';
    case 'annotation': case 'annotation-xml': return '';
    case 'mi': if (t.length > 1) return FUNCS.has(t) ? `\\${t} ` : `\\mathrm{${t}}`; return n.getAttribute('mathvariant') === 'normal' && /^[A-Za-z]$/.test(t) ? `\\mathrm{${t}}` : mathText(t);
    case 'mn': return mathText(t);
    case 'mo': return mathText(t);
    case 'mtext': return t ? `\\text{${texText(n.textContent)}}` : '';
    case 'mspace': return '\\ ';
    case 'mfrac': return n.getAttribute('linethickness') === '0' ? `\\genfrac{}{}{0pt}{}${g(mmlNode(c[0]))}${g(mmlNode(c[1]))}` : `\\frac${g(mmlNode(c[0]))}${g(mmlNode(c[1]))}`;
    case 'msup': return `${g(mmlNode(c[0]))}^${g(mmlNode(c[1]))}`;
    case 'msub': return `${g(mmlNode(c[0]))}_${g(mmlNode(c[1]))}`;
    case 'msubsup': return `${g(mmlNode(c[0]))}_${g(mmlNode(c[1]))}^${g(mmlNode(c[2]))}`;
    case 'msqrt': return `\\sqrt${g(mml(n))}`;
    case 'mroot': return `\\sqrt[${mmlNode(c[1])}]${g(mmlNode(c[0]))}`;
    case 'munder': case 'mover': case 'munderover': {
      const base = mmlNode(c[0]).trim(), a = c[1] ? mmlNode(c[1]).trim() : '', b = c[2] ? mmlNode(c[2]).trim() : '';
      if (BIGOP.test(base + ' ') || /^\\(lim|max|min|sup|inf)\s*$/.test(base)) return L === 'munder' ? `${base}_${g(a)}` : L === 'mover' ? `${base}^${g(a)}` : `${base}_${g(a)}^${g(b)}`;
      if (L === 'mover' && c[1] && c[1].localName === 'mo') { const acc = ACC[c[1].textContent.trim()]; if (acc) return `${acc}${g(base)}`; if (c[1].textContent.trim() === '⏞') return `\\overbrace${g(base)}`; }
      if (L === 'munder' && c[1] && c[1].textContent.trim() === '⏟') return `\\underbrace${g(base)}`;
      if (L === 'munder') return `\\underset${g(a)}${g(base)}`;
      if (L === 'mover') return `\\overset${g(a)}${g(base)}`;
      return `\\underset${g(a)}{\\overset${g(b)}${g(base)}}`;
    }
    case 'mfenced': {
      const open = n.getAttribute('open') ?? '(', close = n.getAttribute('close') ?? ')', sep = (n.getAttribute('separators') ?? ',').trim()[0] || '';
      return `\\left${delim(open)} ${c.map(mmlNode).join(sep ? ' ' + mathText(sep) + ' ' : ' ')} \\right${delim(close)}`;
    }
    case 'mtable': return `\\begin{matrix} ${c.map(r => kids(r).map(mml).join(' & ')).join(' \\\\ ')} \\end{matrix}`;
    case 'menclose': return /box/.test(n.getAttribute('notation') || '') ? `\\boxed${g(mml(n))}` : mml(n);
    case 'mphantom': return `\\phantom${g(mml(n))}`;
    default: return mml(n);
  }
}

/* ───────────── Word (.docx) ───────────── */
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
async function openZip(file, what) {
  const JSZip = await needZip();
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0)
    throw new Error(`${file.name} is protected with a password, or is an older ${what} file. Open it, remove the password or save it in the newer format, then import it again.`);
  try { return await JSZip.loadAsync(file); }
  catch (e) { throw new Error(`${file.name} couldn’t be opened. It may be damaged or not really a ${what} file. ${what === 'zip' ? 'Make the zip again' : 'Open it and save it again'}, then import it.`); }
}
/** Replace Word equations with placeholders mammoth keeps as text; returns how many could and couldn't be read. */
async function wordEquations(zip, eqs) {
  let bad = 0, changed = false;
  for (const part of ['word/document.xml', 'word/footnotes.xml', 'word/endnotes.xml']) {
    const f = zip.file(part); if (!f) continue;
    const xml = await f.async('string'); if (!/<m:oMath[\s>]|title="Equation"/.test(xml)) continue;
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) { bad += (xml.match(/<m:oMath[\s>]/g) || []).length; continue; }
    const token = (node, tok) => {
      const r = doc.createElementNS(W_NS, 'w:r'), t = doc.createElementNS(W_NS, 'w:t');
      t.setAttribute('xml:space', 'preserve'); t.textContent = tok; r.appendChild(t);
      node.parentNode.replaceChild(r, node); changed = true;
    };
    const conv = el => { try { const s = tidy(omml(el)); return s || null; } catch (e) { return null; } };
    for (const para of [...doc.getElementsByTagNameNS(M_NS, 'oMathPara')]) {
      const rows = kids(para).filter(c => c.localName === 'oMath').map(conv);
      if (!rows.length || rows.some(x => x == null)) { bad++; token(para, ''); continue; }
      eqs.push(rows.join(' \\\\\n')); token(para, EQ_DISP(eqs.length - 1));
    }
    for (const m of [...doc.getElementsByTagNameNS(M_NS, 'oMath')]) {
      const s = conv(m); if (s == null) { bad++; token(m, ''); continue; }
      eqs.push(s); token(m, EQ_IN(eqs.length - 1));
    }
    // Galley's own Word export sets each formula as a picture titled "Equation" with its LaTeX as the description
    for (const pr of [...doc.getElementsByTagNameNS('*', 'docPr')]) {
      const tex = pr.getAttribute('title') === 'Equation' && (pr.getAttribute('descr') || '').trim();
      let run = pr; while (run && !(run.localName === 'r' && run.namespaceURI === W_NS)) run = run.parentNode;
      if (!tex || !run) continue;
      const para = run.parentNode; eqs.push(tex);
      const alone = para && para.localName === 'p' && ![...para.getElementsByTagNameNS(W_NS, 't')].some(t => t.textContent.trim()) && para.getElementsByTagNameNS(W_NS, 'drawing').length === 1;
      token(run, alone ? EQ_DISP(eqs.length - 1) : EQ_IN(eqs.length - 1));
    }
    if (changed) zip.file(part, new XMLSerializer().serializeToString(doc));
  }
  return { bad, changed };
}
// the number may be missing when Word's SEQ field wasn't kept ("Figure : Sales")
const CAPTION_LEAD = /^\s*(figure|fig\.?|table|tab\.?|illustration|image|chart|graph|drawing|abbildung|abb\.|tabelle|figura|tabla|tableau|afbeelding|tabel)\s*(?:(\d+|[IVX]+)([.\-–]\d+)*\s*[:.\-–—]?|[:.\-–—])\s*/i;
/** Headings that all carry their own numbers ("2.1 Methods") lose them: Galley numbers sections itself. */
function unnumber(src) {
  const heads = src.match(/^#{1,6} .*$/gm) || [];
  const NUM = /^(#{1,6}) (?:\d+(?:\.\d+)*|[A-Z](?:\.\d+)+)\.?\s+(?=\S)/;
  if (!heads.length || !heads.every(h => NUM.test(h))) return src;
  return src.replace(/^#{1,6} .*$/gm, h => h.replace(NUM, '$1 '));
}
async function fromDocx(file) {
  checkSize(file, 100);
  const [mammoth, zip] = await Promise.all([need('mammoth', 'mammoth', 'Word reader'), openZip(file, 'Word')]);
  if (!zip.file('word/document.xml')) throw new Error(`${file.name} isn’t a Word document Galley can read. Open it in Word, save it as .docx, then import it again.`);
  const eqs = []; let eqBad = 0, buf;
  try { const r = await wordEquations(zip, eqs); eqBad = r.bad; buf = r.changed ? await zip.generateAsync({ type: 'arraybuffer' }) : await file.arrayBuffer(); }
  catch (e) { buf = await file.arrayBuffer(); eqBad = eqs.length || 1; eqs.length = 0; }
  // title from the document's properties, if Word has one
  let propTitle = '';
  try { const c = zip.file('docProps/core.xml'); if (c) propTitle = ((await c.async('string')).match(/<dc:title>([^<]*)<\/dc:title>/) || [])[1] || ''; } catch (e) {}
  const images = [], taken = new Set(); let odd = 0;
  const convertImage = mammoth.images.imgElement(async image => {
    const type = (image.contentType || '').toLowerCase(), ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/webp': 'webp', 'image/bmp': 'bmp' }[type];
    if (!ext) { odd++; return { src: '' }; }
    const b64 = await image.read('base64');
    const name = uniqueName(`image-${images.length + 1}.${ext}`, taken);
    images.push(prepImage(b64ToBlob(b64, type), name).then(im => { im.name = name; return im; }));
    return { src: name };
  });
  let res;
  try {
    res = await mammoth.convertToHtml({ arrayBuffer: buf }, {
      convertImage,
      styleMap: [
        "p[style-name='Title'] => h1.title:fresh", "p[style-name='Subtitle'] => p.subtitle:fresh",
        "p[style-name='Caption'] => p.caption:fresh", "p[style-name='Quote'] => blockquote > p:fresh", "p[style-name='Intense Quote'] => blockquote > p:fresh",
        "p[style-name='Code'] => pre:separator('\\n')", "p[style-name='HTML Preformatted'] => pre:separator('\\n')",
        "r[style-name='Code Char'] => code", "r[style-name='HTML Code'] => code", 'u => u', 'strike => s'
      ]
    });
  } catch (e) { throw new Error(`${file.name} couldn’t be read. It may be damaged. Open it in Word, save it again as .docx, then import it.`); }
  const dom = new DOMParser().parseFromString(res.value, 'text/html');
  dom.querySelectorAll('a[href^="#footnote-ref-"], a[href^="#endnote-ref-"]').forEach(a => a.remove());
  dom.querySelectorAll('img[src=""]').forEach(i => i.remove());
  const meta = {};
  const t = dom.querySelector('h1.title'); if (t) { meta.title = t.textContent; t.remove(); }
  const st = dom.querySelector('p.subtitle'); if (st && meta.title) { meta.subtitle = st.textContent; st.remove(); }
  dom.querySelectorAll('h1.title').forEach(h => h.classList.remove('title'));
  // captions: an image paragraph and the caption under or over it become one figure; a table caption is written as "Table:"
  // without a Caption style: "Figure 2. …" under an image, "Table 1: …" next to a table
  dom.querySelectorAll('p:not(.caption)').forEach(p => {
    const t = p.textContent.trim(), prev = p.previousElementSibling, next = p.nextElementSibling;
    const imgP = el => el && el.tagName === 'P' && el.querySelectorAll('img').length === 1 && !el.textContent.trim();
    if (/^(figure|fig\.)\s*\d+[.:]\s/i.test(t) && imgP(prev)) p.classList.add('caption');
    else if (/^table\s*\d+[.:]\s/i.test(t) && ((prev && prev.tagName === 'TABLE') || (next && next.tagName === 'TABLE'))) p.classList.add('caption');
  });
  dom.querySelectorAll('p.caption').forEach(cap => {
    const txt = cap.textContent.replace(CAPTION_LEAD, '').trim();
    const isImgP = el => el && el.tagName === 'P' && el.querySelector('img') && !el.textContent.trim() && el.querySelectorAll('img').length === 1;
    const prev = cap.previousElementSibling, next = cap.nextElementSibling;
    const imgP = isImgP(prev) ? prev : isImgP(next) ? next : null;
    if (imgP) {
      const fig = dom.createElement('figure'), img = imgP.querySelector('img'), fc = dom.createElement('figcaption');
      fc.innerHTML = cap.innerHTML;
      const first = dom.createTreeWalker(fc, NodeFilter.SHOW_TEXT).nextNode();
      if (first) first.nodeValue = first.nodeValue.replace(CAPTION_LEAD, '');
      if (!fc.textContent.trim()) fc.textContent = txt;
      fig.append(img, fc); imgP.replaceWith(fig); cap.remove(); return;
    }
    if ((prev && prev.tagName === 'TABLE') || (next && next.tagName === 'TABLE')) { const p = dom.createElement('p'); p.textContent = 'Table: ' + txt; cap.replaceWith(p); }
  });
  let src = unnumber(Imp.fromHTML(dom.body.innerHTML));
  src = putEquations(src, eqs);
  const title = meta.title || '';
  src = title ? frontMatter(meta) + src : Imp.withTitle(src, propTitle.trim() || stemOf(file.name));
  const notes = [];
  if (eqBad) notes.push(eqBad === 1 ? 'One equation from Word couldn’t be read, so it was left out.' : `${eqBad} equations from Word couldn’t be read, so they were left out.`);
  if (odd) notes.push(`${plural(odd, 'image is', 'images are')} in a format browsers can’t show (such as EMF or TIFF), so ${odd === 1 ? 'it was' : 'they were'} left out.`);
  return { kind: 'doc', src: src.trim() + '\n', name: file.name, images: await Promise.all(images), note: notes.join(' ') };
}

/* ───────────── OpenDocument (.odt) ───────────── */
const NS = {
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0', style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0', table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', xlink: 'http://www.w3.org/1999/xlink', office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0'
};
const at = (el, ns, name) => el && el.getAttributeNS ? el.getAttributeNS(NS[ns], name) : null;
const is = (el, ns, name) => el && el.nodeType === 1 && el.namespaceURI === NS[ns] && el.localName === name;
function odtStyles(docs) {
  const raw = {}, lists = {};
  docs.forEach(d => {
    if (!d) return;
    [...d.getElementsByTagNameNS(NS.style, 'style')].forEach(s => {
      const fam = at(s, 'style', 'family'), name = at(s, 'style', 'name'); if (!name) return;
      const tp = [...s.children].find(c => is(c, 'style', 'text-properties'));
      const f = { parent: at(s, 'style', 'parent-style-name'), display: at(s, 'style', 'display-name') || name.replace(/_20_/g, ' '), list: at(s, 'style', 'list-style-name'), outline: at(s, 'style', 'default-outline-level') };
      if (tp) {
        const fw = at(tp, 'fo', 'font-weight'); if (fw) f.b = /bold|[6-9]00/.test(fw);
        const fs = at(tp, 'fo', 'font-style'); if (fs) f.i = /italic|oblique/.test(fs);
        const ul = at(tp, 'style', 'text-underline-style'); if (ul) f.u = ul !== 'none';
        const lt = at(tp, 'style', 'text-line-through-style'); if (lt) f.s = lt !== 'none';
        const pos = at(tp, 'style', 'text-position'); if (pos) { const p = pos.trim().split(/\s+/)[0]; f.pos = p === 'super' || parseFloat(p) > 0 ? 'sup' : p === 'sub' || parseFloat(p) < 0 ? 'sub' : ''; }
        const font = at(tp, 'style', 'font-name') || at(tp, 'fo', 'font-family'); if (font) f.mono = /mono|courier|consol|menlo|code|liberation mono|dejavu sans mono/i.test(font);
      }
      raw[fam + ':' + name] = f;
    });
    [...d.getElementsByTagNameNS(NS.text, 'list-style')].forEach(ls => {
      const name = at(ls, 'style', 'name'); const lv = {};
      [...ls.children].forEach(c => { const n = +at(c, 'text', 'level') || 1; lv[n] = c.localName === 'list-level-style-number' ? 'number' : 'bullet'; });
      lists[name] = lv;
    });
  });
  const cache = {};
  const get = (fam, name, depth = 0) => {
    const k = fam + ':' + name; if (cache[k]) return cache[k];
    const f = raw[k]; if (!f || depth > 20) return {};
    const p = f.parent ? get(fam, f.parent, depth + 1) : {};
    const out = { ...p }; Object.entries(f).forEach(([kk, v]) => { if (v != null && kk !== 'parent') out[kk] = v; });
    out.names = [f.display, ...(p.names || [])];
    return (cache[k] = out);
  };
  return { get, lists };
}
async function fromOdt(file) {
  checkSize(file, 100);
  const zip = await openZip(file, 'OpenDocument');
  const mt = zip.file('mimetype') ? (await zip.file('mimetype').async('string')).trim() : '';
  if (/spreadsheet/.test(mt)) throw new Error(`${file.name} is a spreadsheet. Save the sheet as CSV, then import that to make a table.`);
  if (/presentation/.test(mt)) throw new Error(`${file.name} is a presentation, which Galley can’t import. Copy its text into a document instead.`);
  const cx = zip.file('content.xml'); if (!cx) throw new Error(`${file.name} isn’t an OpenDocument text file Galley can read. Open it and save it as .odt, then import it again.`);
  const parse = s => s ? new DOMParser().parseFromString(s, 'application/xml') : null;
  const content = parse(await cx.async('string'));
  if (content.getElementsByTagName('parsererror').length) throw new Error(`${file.name} couldn’t be read. It may be damaged. Open it and save it again, then import it.`);
  const styles = parse(zip.file('styles.xml') ? await zip.file('styles.xml').async('string') : '');
  const S = odtStyles([styles, content]);
  let docTitle = '';
  try { const m = zip.file('meta.xml'); if (m) docTitle = ((await m.async('string')).match(/<dc:title>([^<]*)<\/dc:title>/) || [])[1] || ''; } catch (e) {}

  // formulas live in sub-documents ("Object 1/content.xml"): read them first
  const eqs = [], formulas = new Map(); let eqBad = 0, odd = 0;
  for (const o of [...content.getElementsByTagNameNS(NS.draw, 'object')]) {
    const href = (at(o, 'xlink', 'href') || '').replace(/^\.\//, '').replace(/\/$/, '');
    const f = href && zip.file(href + '/content.xml'); if (!f) continue;
    try {
      const m = parse(await f.async('string')); const root = m.documentElement;
      if (root.localName !== 'math') continue;
      const s = tidy(mmlNode(root)); if (s) formulas.set(o, s); else eqBad++;
    } catch (e) { eqBad++; }
  }
  const images = [], taken = new Set(), imgByHref = new Map();
  const imageFor = (frame) => {
    const ims = [...frame.children].filter(c => is(c, 'draw', 'image')); if (!ims.length) return null;
    const im = ims.find(c => SHOWABLE.test(extOf(at(c, 'xlink', 'href') || '')) || [...c.children].some(x => is(x, 'office', 'binary-data'))) || ims[0];
    const href = at(im, 'xlink', 'href') || '';
    const bin = [...im.children].find(c => is(c, 'office', 'binary-data'));
    const ext = extOf(href) || (bin ? 'png' : '');
    if (!SHOWABLE.test(ext)) { odd++; return null; }
    if (href && imgByHref.has(href)) return imgByHref.get(href);
    const name = uniqueName(baseOf(href) || `image-${images.length + 1}.${ext}`, taken);
    const f = href && zip.file(href.replace(/^\.\//, ''));
    if (f) images.push(f.async('blob').then(b => prepImage(b, name)).then(x => { x.name = name; return x; }));
    else if (bin) images.push(prepImage(b64ToBlob(bin.textContent, MIME[ext]), name).then(x => { x.name = name; return x; }));
    else return null;
    if (href) imgByHref.set(href, name);
    return name;
  };
  const altOf = frame => { const t = [...frame.children].find(c => is(c, 'svg', 'title') || is(c, 'svg', 'desc')); return t ? t.textContent.trim() : ''; };
  const notes = [];
  const SKIP = new Set(['bookmark', 'bookmark-start', 'bookmark-end', 'reference-mark', 'reference-mark-start', 'reference-mark-end', 'soft-page-break', 'annotation', 'annotation-end', 'change', 'change-start', 'change-end', 'note-citation', 'alphabetical-index-mark', 'toc-mark', 'user-index-mark', 'bibliography-mark']);
  const wrap = (f, h) => {
    if (!h.trim()) return h;
    if (f.mono) h = `<code>${h}</code>`;
    if (f.pos === 'sup') h = `<sup>${h}</sup>`; else if (f.pos === 'sub') h = `<sub>${h}</sub>`;
    if (f.u) h = `<u>${h}</u>`; if (f.s) h = `<s>${h}</s>`; if (f.i) h = `<i>${h}</i>`; if (f.b) h = `<b>${h}</b>`;
    return h;
  };
  // inline content; blocks found inside (a captioned image frame) go to `lift`
  const inl = (node, lift) => {
    let h = '';
    node.childNodes.forEach(n => {
      if (n.nodeType === 3) { h += escHTML(n.nodeValue); return; }
      if (n.nodeType !== 1) return;
      const L = n.localName, ns = n.namespaceURI;
      if (ns === NS.office && /^annotation/.test(L)) return;
      if (ns === NS.text) {
        if (SKIP.has(L)) return;
        if (L === 's') { h += ' '.repeat(Math.min(+at(n, 'text', 'c') || 1, 20)); return; }
        if (L === 'tab') { h += ' '; return; }
        if (L === 'line-break') { h += '<br>'; return; }
        if (L === 'span') { h += wrap(S.get('text', at(n, 'text', 'style-name')), inl(n, lift)); return; }
        if (L === 'a') { const href = at(n, 'xlink', 'href') || ''; h += /^(https?:|mailto:)/i.test(href) ? `<a href="${escHTML(href)}">${inl(n, lift)}</a>` : inl(n, lift); return; }
        if (L === 'note') {
          const body = [...n.children].find(c => is(c, 'text', 'note-body'));
          const k = notes.length + 1; notes.push(body ? [...body.children].map(c => inl(c, [])).filter(x => x.trim()).join(' ') : '');
          h += `<sup><a href="#gx-fn${k}">[${k}]</a></sup>`; return;
        }
        h += inl(n, lift); return;
      }
      if (ns === NS.draw && L === 'frame') { h += frame(n, lift); return; }
      if (ns === NS.draw && L === 'a') { h += inl(n, lift); return; }
      if (ns === NS.draw) return;   // shapes, connectors
      h += inl(n, lift);
    });
    return h;
  };
  const frame = (fr, lift) => {
    const obj = [...fr.children].find(c => is(c, 'draw', 'object'));
    if (obj) { if (formulas.has(obj)) { eqs.push(formulas.get(obj)); return EQ_IN(eqs.length - 1); } return ''; }
    const box = [...fr.children].find(c => is(c, 'draw', 'text-box'));
    if (box) {
      // LibreOffice's captioned image: a frame holding the image and "Illustration 1: caption"
      const inner = [...box.getElementsByTagNameNS(NS.draw, 'frame')];
      const imgFrame = inner.find(f => [...f.children].some(c => is(c, 'draw', 'image')));
      if (imgFrame) {
        const name = imageFor(imgFrame);
        const cap = [...box.children].map(p => { const c = p.cloneNode(true); [...c.getElementsByTagNameNS(NS.draw, 'frame')].forEach(x => x.remove()); return inl(c, []); }).join(' ');
        const d = document.createElement('div'); d.innerHTML = cap;
        const capText = d.textContent.replace(CAPTION_LEAD, '').trim();
        if (name) lift.push(`<figure><img src="${escHTML(name)}" alt="${escHTML(altOf(imgFrame))}"><figcaption>${escHTML(capText)}</figcaption></figure>`);
        return '';
      }
      [...box.children].forEach(c => lift.push(block(c)));
      return '';
    }
    const name = imageFor(fr);
    return name ? `<img src="${escHTML(name)}" alt="${escHTML(altOf(fr))}">` : '';
  };
  const classify = f => {
    for (const n of f.names || []) {
      if (/^title$/i.test(n)) return 'title';
      if (/^subtitle$/i.test(n)) return 'subtitle';
      const h = n.match(/^heading\s*(\d)$/i); if (h) return 'h' + h[1];
      if (/^(quotations|quote|block quotation)$/i.test(n)) return 'quote';
      if (/^(preformatted text|source code|code)$/i.test(n)) return 'pre';
      if (/^(illustration|figure|table|drawing|caption|text)$/i.test(n)) return '';
    }
    return '';
  };
  const meta = {};
  let pre = [];
  const flushPre = () => { if (!pre.length) return ''; const h = `<pre>${escHTML(pre.join('\n'))}</pre>`; pre = []; return h; };
  const para = (p, heading) => {
    const f = S.get('paragraph', at(p, 'text', 'style-name'));
    const kind = heading ? 'h' + Math.min(+at(p, 'text', 'outline-level') || 1, 6) : classify(f);
    if (kind === 'pre') { pre.push(p.textContent); return ''; }
    const lift = []; let body = inl(p, lift);
    const out = flushPre();
    const isTitle = kind === 'title' || (heading && classify(f) === 'title');
    if (isTitle && !meta.title) { const d = document.createElement('div'); d.innerHTML = body; meta.title = d.textContent; return out + lift.join(''); }
    if (kind === 'subtitle' && meta.title && !meta.subtitle) { const d = document.createElement('div'); d.innerHTML = body; meta.subtitle = d.textContent; return out + lift.join(''); }
    // a paragraph that is only an equation is a display
    if (/^\s*\uE000\d+\uE001\s*$/.test(body)) body = body.replace('\uE000', '\uE002');
    if (/^h\d$/.test(kind)) return out + `<${kind}>${body}</${kind}>` + lift.join('');
    body = wrap({ b: f.b, i: f.i }, body);
    if (kind === 'quote') return out + `<blockquote><p>${body}</p></blockquote>` + lift.join('');
    return out + (body.trim() ? `<p>${body}</p>` : '') + lift.join('');
  };
  const ordered = (style, depth) => { const lv = S.lists[style]; return !!(lv && (lv[depth] || lv[1]) === 'number'); };
  const list = (el, depth, style) => {
    style = at(el, 'text', 'style-name') || style;
    const items = [...el.children].filter(c => is(c, 'text', 'list-item') || is(c, 'text', 'list-header'));
    // outline-numbered headings sit in lists: they are headings
    if (items.length && items.every(it => [...it.children].some(c => is(c, 'text', 'h') || is(c, 'text', 'list')) && ![...it.children].some(c => is(c, 'text', 'p'))) && el.getElementsByTagNameNS(NS.text, 'h').length)
      return items.map(it => [...it.children].map(c => is(c, 'text', 'list') ? list(c, depth + 1, style) : block(c)).join('')).join('');
    const tag = ordered(style, depth) ? 'ol' : 'ul', lift = [];
    return `<${tag}>` + items.map(it => {
      const parts = [], subs = [];
      [...it.children].forEach(c => {
        if (is(c, 'text', 'list')) subs.push(list(c, depth + 1, style));
        else if (is(c, 'text', 'p') || is(c, 'text', 'h')) { const pf = S.get('paragraph', at(c, 'text', 'style-name')); parts.push(wrap({ b: pf.b, i: pf.i }, inl(c, lift))); }
        else lift.push(block(c));
      });
      return `<li>${parts.filter(x => x.trim()).join('<br>')}${subs.join('')}</li>`;
    }).join('') + `</${tag}>` + lift.join('');
  };
  const table = el => {
    const rows = [];
    const walk = node => [...node.children].forEach(c => {
      if (is(c, 'table', 'table-row')) rows.push(c);
      else if (is(c, 'table', 'table-header-rows') || is(c, 'table', 'table-rows') || is(c, 'table', 'table-row-group')) walk(c);
    });
    walk(el);
    let h = '<table>';
    rows.forEach(r => {
      const cells = [];
      [...r.children].forEach(c => {
        if (!is(c, 'table', 'table-cell') && !is(c, 'table', 'covered-table-cell')) return;
        const txt = [...c.children].map(x => is(x, 'text', 'list') ? list(x, 1).replace(/<\/?(ul|ol)>/g, '').replace(/<li>/g, '').replace(/<\/li>/g, '; ') : inl(x, [])).filter(x => x.trim()).join(' ');
        const rep = Math.min(+at(c, 'table', 'number-columns-repeated') || 1, 64);
        for (let k = 0; k < rep; k++) cells.push(txt);
      });
      while (cells.length && !cells[cells.length - 1].trim()) cells.pop();
      if (cells.length) h += '<tr>' + cells.map(x => `<td>${x}</td>`).join('') + '</tr>';
    });
    return h + '</table>';
  };
  const BLOCK_SKIP = new Set(['sequence-decls', 'variable-decls', 'user-field-decls', 'tracked-changes', 'alphabetical-index', 'bibliography', 'user-index', 'illustration-index', 'table-index', 'object-index', 'soft-page-break', 'bookmark', 'bookmark-start', 'bookmark-end']);
  function block(n) {
    if (!n || n.nodeType !== 1) return '';
    const L = n.localName;
    if (n.namespaceURI === NS.text) {
      if (L === 'p') return para(n, false);
      if (L === 'h') return para(n, true);
      if (L === 'list') return flushPre() + list(n, 1);
      if (L === 'table-of-content') return flushPre() + '<p>[toc]</p>';
      if (BLOCK_SKIP.has(L)) return '';
      return [...n.children].map(block).join('');
    }
    if (n.namespaceURI === NS.table && L === 'table') return flushPre() + table(n);
    if (n.namespaceURI === NS.draw && L === 'frame') { const lift = []; const h = frame(n, lift); return flushPre() + (h ? `<p>${h}</p>` : '') + lift.join(''); }
    if (n.namespaceURI === NS.office && /^(forms|annotation)/.test(L)) return '';
    return [...n.children].map(block).join('');
  }
  const body = content.getElementsByTagNameNS(NS.office, 'text')[0];
  if (!body) throw new Error(`${file.name} has no text in it that Galley can read.`);
  let html = [...body.children].map(block).join('') + flushPre();
  if (notes.length) html += '<ol>' + notes.map((t, i) => `<li id="gx-fn${i + 1}"><p>${t}</p></li>`).join('') + '</ol>';
  let src = putEquations(unnumber(Imp.fromHTML(html)), eqs);
  src = meta.title ? frontMatter(meta) + src : Imp.withTitle(src, docTitle.trim() || stemOf(file.name));
  const msg = [];
  if (eqBad) msg.push(eqBad === 1 ? 'One formula couldn’t be read, so it was left out.' : `${eqBad} formulas couldn’t be read, so they were left out.`);
  if (odd) msg.push(`${plural(odd, 'image is', 'images are')} in a format browsers can’t show, so ${odd === 1 ? 'it was' : 'they were'} left out.`);
  return { kind: 'doc', src: src.trim() + '\n', name: file.name, images: await Promise.all(images), note: msg.join(' ') };
}

/* ───────────── Rich Text (.rtf) ───────────── */
const CHARSET_CP = { 0: 1252, 77: 10000, 128: 932, 129: 949, 130: 1361, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250, 255: 437 };
const CP_LABEL = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 20127: 'us-ascii', 65001: 'utf-8' };
const decoders = {};
function decodeBytes(bytes, cp) {
  if (!bytes.length) return '';
  const label = CP_LABEL[cp] || (cp >= 874 && cp <= 1258 ? 'windows-' + cp : 'windows-1252');
  let d = decoders[label];
  if (!d) { try { d = new TextDecoder(label); } catch (e) { d = new TextDecoder('windows-1252'); } decoders[label] = d; }
  return d.decode(new Uint8Array(bytes));
}
const IGNORE_DEST = new Set('fonttbl colortbl stylesheet info listtable listoverridetable rsidtbl generator xmlnstbl mmathPr pgdsctbl revtbl filetbl fldtype bkmkstart bkmkend nonshppict header headerl headerr headerf footer footerl footerr footerf xe tc tcn pn datastore themedata colorschememapping latentstyles fchars lchars ftnsep ftnsepc ftncn aftnsep aftnsepc aftncn docvar userprops wgrffmtfilter listpicture pnseclvl operator author creatim revtim printim buptim comment company category keywords doccomm hlinkbase atnid atnauthor annotation atrfstart atrfend atndate objdata objclass objname template blipuid passwordhash protusertbl'.split(' '));
const PAR_STYLE = name => {
  const n = String(name || '').trim().toLowerCase();
  const h = n.match(/^heading\s*(\d)$/); if (h) return 'h' + h[1];
  if (n === 'title') return 'title'; if (n === 'subtitle') return 'subtitle';
  if (/^(quote|block text|intense quote|quotations)$/.test(n)) return 'quote';
  if (/^(code|html preformatted|preformatted text|plain text)$/.test(n)) return 'pre';
  return '';
};
function rtfToHTML(s) {
  const n = s.length;
  const fonts = {}, styles = {};
  let defCp = 1252, curFontDef = null;
  let st = { b: 0, i: 0, u: 0, s: 0, pos: '', cp: 0, uc: 1, dest: '', href: '' };
  const stack = [];
  let pp = { s: 0, outline: null, ls: 0, ilvl: 0, intbl: false, marker: '' };
  const blocks = [], images = [], taken = new Set(), notes = [];
  let runs = [], bytes = [], skip = 0, star = false, odd = 0, ssBuf = '', ssNum = 0, ssChar = false, title = '';
  let row = null, rowCells = [], cellParas = [], tableRows = [];
  const sinkStack = [];   // footnotes collect into their own runs
  const fmtKey = f => `${f.b ? 1 : 0}${f.i ? 1 : 0}${f.u ? 1 : 0}${f.s ? 1 : 0}${f.pos}|${f.href}`;
  const cp = () => st.cp || defCp;
  const out = txt => {
    if (!txt) return;
    if (st.dest === 'skip') return;
    if (st.dest === 'fonttbl') { if (curFontDef != null && /;/.test(txt)) curFontDef = null; return; }
    if (st.dest === 'stylesheet') {
      for (const c of txt) { if (c === ';') { if (!ssChar && ssBuf.trim()) styles[ssNum] = ssBuf.trim(); ssBuf = ''; } else ssBuf += c; }
      return;
    }
    if (st.dest === 'title') { title += txt; return; }
    if (st.dest === 'info') return;
    if (st.dest === 'fldinst') { if (st.fld) st.fld.inst += txt; return; }
    if (st.dest === 'listtext') { pp.marker += txt; return; }
    if (st.dest === 'pict') { st.pict.hex.push(txt.replace(/[^0-9a-fA-F]/g, '')); return; }
    const last = runs[runs.length - 1], key = fmtKey(st);
    if (last && !last.raw && last.key === key) last.t += txt;
    else runs.push({ t: txt, key, f: { b: st.b, i: st.i, u: st.u, s: st.s, pos: st.pos, href: st.href } });
  };
  const flushBytes = () => { if (bytes.length) { const b = bytes; bytes = []; out(decodeBytes(b, cp())); } };
  const text = t => { flushBytes(); out(t); };
  const renderRuns = rs => {
    let h = '', i = 0;
    while (i < rs.length) {
      const href = rs[i].raw ? '' : rs[i].f.href; let j = i, inner = '';
      while (j < rs.length && (rs[j].raw ? '' : rs[j].f.href) === href && (j === i || !!href)) {
        const r = rs[j];
        if (r.raw) inner += r.raw;
        else { let t = escHTML(r.t); const f = r.f; if (t.trim()) { if (f.pos === 'sup') t = `<sup>${t}</sup>`; else if (f.pos === 'sub') t = `<sub>${t}</sub>`; if (f.u) t = `<u>${t}</u>`; if (f.s) t = `<s>${t}</s>`; if (f.i) t = `<i>${t}</i>`; if (f.b) t = `<b>${t}</b>`; } inner += t; }
        j++;
      }
      h += href ? `<a href="${escHTML(href)}">${inner}</a>` : inner; i = j;
    }
    return h;
  };
  const endPara = () => {
    flushBytes();
    const html = renderRuns(runs); runs = [];
    if (sinkStack.length) { sinkStack[sinkStack.length - 1].paras.push(html); return; }
    const p = { html, s: pp.s, outline: pp.outline, ls: pp.ls, ilvl: pp.ilvl, marker: pp.marker };
    pp.marker = '';
    if (pp.intbl) { cellParas.push(p); return; }
    closeTable(); blocks.push(p);
  };
  const closeTable = () => {
    if (cellParas.length || rowCells.length) { endRow(); }
    if (tableRows.length) { blocks.push({ table: tableRows }); tableRows = []; }
  };
  const endCell = () => { flushBytes(); if (runs.length) { const html = renderRuns(runs); runs = []; cellParas.push({ html }); } rowCells.push(cellParas.map(p => p.html).filter(x => x.trim()).join('<br>')); cellParas = []; };
  const endRow = () => { if (cellParas.length || runs.length) endCell(); if (rowCells.length) tableRows.push(rowCells); rowCells = []; };
  const raw = h => { flushBytes(); runs.push({ raw: h }); };
  const popGroup = () => {
    flushBytes();
    const done = st; st = stack.pop() || st;
    if (done.pictOwner && done.pict) {
      const hex = done.pict.hex.join('');
      if (done.pict.type && hex.length > 16) {
        const ext = done.pict.type, a = new Uint8Array(hex.length >> 1);
        for (let k = 0; k < a.length; k++) a[k] = parseInt(hex.substr(k * 2, 2), 16);
        const name = uniqueName(`image-${images.length + 1}.${ext}`, taken);
        images.push({ name, blob: new Blob([a], { type: MIME[ext] }) });
        raw(`<img src="${name}" alt="">`);
      } else if (!done.pict.type) odd++;
    }
    if (done.fldOwner && done.fld) { /* field result already written */ }
    if (done.noteOwner) {
      flushBytes(); if (runs.length) { sinkStack[sinkStack.length - 1].paras.push(renderRuns(runs)); runs = []; }
      const sink = sinkStack.pop(); runs = sink.saved; pp = sink.pp;
      const k = notes.length + 1; notes.push(sink.paras.filter(x => x.trim()).join(' '));
      raw(`<sup><a href="#gx-rn${k}">[${k}]</a></sup>`);
    }
  };
  for (let i = 0; i < n;) {
    const c = s[i];
    if (c === '{') {
      flushBytes(); stack.push(st); st = { ...st, pictOwner: false, fldOwner: false, noteOwner: false };
      if (st.dest === 'stylesheet' && !st.inStyle) { st.inStyle = true; ssBuf = ''; ssNum = 0; ssChar = false; }
      i++; continue;
    }
    if (c === '}') { popGroup(); i++; continue; }
    if (c === '\\') {
      const d = s[i + 1];
      if (d === "'") {
        const b = parseInt(s.substr(i + 2, 2), 16); i += 4;
        if (skip > 0) { skip--; continue; }
        if (!isNaN(b)) { if (st.dest === 'pict') continue; bytes.push(b); }
        continue;
      }
      if (/[a-zA-Z]/.test(d || '')) {
        let j = i + 1; while (j < n && j - i < 34 && /[a-zA-Z]/.test(s[j])) j++;
        const word = s.slice(i + 1, j); let num = null;
        const m = /^-?\d{1,10}/.exec(s.slice(j, j + 11)); if (m) { num = +m[0]; j += m[0].length; }
        if (s[j] === ' ') j++;
        i = j;
        if (skip > 0 && word !== 'bin') { skip--; continue; }
        const wasStar = star; star = false;
        // destinations
        if (st.dest === 'fonttbl') { if (word === 'f') curFontDef = num; else if (word === 'fcharset' && curFontDef != null) fonts[curFontDef] = num; continue; }
        if (st.dest === 'stylesheet') { if (word === 's') ssNum = num || 0; else if (word === 'cs' || word === 'ds' || word === 'ts') ssChar = true; continue; }
        if (word === 'bin') { const len = Math.max(0, num || 0); if (st.dest === 'pict') { let hx = ''; for (let k = 0; k < len && i + k < n; k++) hx += (s.charCodeAt(i + k) & 255).toString(16).padStart(2, '0'); st.pict.hex.push(hx); } i += len; continue; }
        if (st.dest === 'skip') continue;
        switch (word) {
          case 'fonttbl': flushBytes(); st.dest = 'fonttbl'; continue;
          case 'stylesheet': flushBytes(); st.dest = 'stylesheet'; ssBuf = ''; continue;
          case 'info': st.dest = 'info'; continue;
          case 'title': if (st.dest === 'info') st.dest = 'title'; else st.dest = 'skip'; continue;
          case 'fldinst': st.dest = 'fldinst'; continue;
          case 'fldrslt': { st.dest = ''; const fld = st.fld; const hm = fld && fld.inst.match(/HYPERLINK\s+(?:\\l\s+)?"([^"]+)"/i); if (hm && /^(https?:|mailto:)/i.test(hm[1])) st.href = hm[1]; continue; }
          case 'field': st.fld = { inst: '' }; st.fldOwner = true; continue;
          case 'pict': flushBytes(); st.dest = 'pict'; st.pict = { type: '', hex: [] }; st.pictOwner = true; continue;
          case 'pngblip': if (st.pict) st.pict.type = 'png'; continue;
          case 'jpegblip': if (st.pict) st.pict.type = 'jpg'; continue;
          case 'shppict': continue;
          case 'listtext': case 'pntext': st.dest = 'listtext'; continue;
          case 'footnote': {
            flushBytes(); st.noteOwner = true; sinkStack.push({ paras: [], saved: runs, pp: { ...pp } }); runs = []; continue;
          }
          case 'chftn': continue;
          case 'result': st.dest = ''; continue;
          case 'object': st.dest = 'skip'; continue;   // {\object … {\result …}}: the result is read
        }
        if (IGNORE_DEST.has(word) || (wasStar && !['fldinst', 'shppict', 'footnote', 'pict'].includes(word))) { st.dest = 'skip'; continue; }
        if (st.dest === 'info') continue;
        if (st.dest === 'listtext' && /^(pard|s|ls|ilvl|intbl|outlinelevel|par)$/.test(word)) continue;
        switch (word) {
          case 'ansicpg': defCp = num || 1252; break;
          case 'mac': defCp = 10000; break;
          case 'pc': defCp = 437; break;
          case 'pca': defCp = 850; break;
          case 'f': { flushBytes(); const cs = fonts[num]; st.cp = cs == null || cs <= 2 ? 0 : (CHARSET_CP[cs] || 0); break; }
          case 'uc': st.uc = num == null ? 1 : num; break;
          case 'u': { flushBytes(); let code = num || 0; if (code < 0) code += 65536; out(String.fromCharCode(code)); skip = st.uc; break; }
          case 'par': case 'sect': case 'page': if (st.dest === 'listtext') break; endPara(); break;
          case 'line': raw('<br>'); break;
          case 'tab': if (st.dest !== 'listtext') text(' '); break;
          case 'emdash': text('—'); break; case 'endash': text('–'); break; case 'bullet': text('•'); break;
          case 'lquote': text('‘'); break; case 'rquote': text('’'); break; case 'ldblquote': text('“'); break; case 'rdblquote': text('”'); break;
          case 'emspace': case 'enspace': case 'qmspace': text(' '); break;
          case 'pard': pp = { s: 0, outline: null, ls: 0, ilvl: 0, intbl: false, marker: '' }; break;
          case 'plain': flushBytes(); Object.assign(st, { b: 0, i: 0, u: 0, s: 0, pos: '' }); break;
          case 'b': flushBytes(); st.b = num !== 0; break;
          case 'i': flushBytes(); st.i = num !== 0; break;
          case 'ul': case 'uld': case 'uldash': case 'uldashd': case 'uldashdd': case 'uldb': case 'ulth': case 'ulw': case 'ulwave': flushBytes(); st.u = num !== 0; break;
          case 'ulnone': flushBytes(); st.u = 0; break;
          case 'strike': case 'striked': flushBytes(); st.s = num !== 0; break;
          case 'super': flushBytes(); st.pos = num === 0 ? '' : 'sup'; break;
          case 'sub': flushBytes(); st.pos = num === 0 ? '' : 'sub'; break;
          case 'nosupersub': flushBytes(); st.pos = ''; break;
          case 'up': flushBytes(); st.pos = num ? 'sup' : ''; break;
          case 'dn': flushBytes(); st.pos = num ? 'sub' : ''; break;
          case 's': pp.s = num || 0; break;
          case 'outlinelevel': pp.outline = num; break;
          case 'ls': pp.ls = num || 0; break;
          case 'ilvl': pp.ilvl = num || 0; break;
          case 'intbl': pp.intbl = true; break;
          case 'cell': endCell(); break;
          case 'row': endRow(); break;
          case 'nestcell': text(' '); break;
          case 'trowd': break;
        }
        continue;
      }
      // control symbols
      i += 2;
      if (d === '*') { star = true; continue; }
      if (skip > 0 && d !== '\n' && d !== '\r') { skip--; continue; }
      if (d === '\\' || d === '{' || d === '}') text(d);
      else if (d === '~') text('\u00a0');
      else if (d === '_') text('\u2011');
      else if (d === '\n' || d === '\r') endPara();
      continue;
    }
    if (c === '\r' || c === '\n') { i++; continue; }
    if (skip > 0) { skip--; i++; continue; }
    // literal characters: bytes in the current code page
    const code = s.charCodeAt(i);
    if (code > 127) bytes.push(code & 255); else { flushBytes(); out(c); }
    i++;
  }
  flushBytes(); if (runs.length) endPara();
  closeTable();
  // blocks → HTML; Word's list paragraphs are written the way Word pastes them, which fromHTML reads
  let html = '', preBuf = [], meta = {}, pnType = '', pnId = 0;
  const flushPre = () => { if (preBuf.length) { html += `<pre>${preBuf.join('\n')}</pre>`; preBuf = []; } };
  blocks.forEach(b => {
    if (!(b.marker && b.marker.trim()) || b.ls) pnType = '';
    if (b.table) { flushPre(); html += '<table>' + b.table.map(r => '<tr>' + r.map(c => `<td>${c}</td>`).join('') + '</tr>').join('') + '</table>'; return; }
    const kind = b.outline != null && b.outline >= 0 && b.outline < 9 ? 'h' + Math.min(b.outline + 1, 6) : PAR_STYLE(styles[b.s]);
    if (kind === 'pre') { const d = document.createElement('div'); d.innerHTML = b.html; preBuf.push(escHTML(d.textContent)); return; }
    flushPre();
    if (!b.html.trim()) return;
    if (kind === 'title' && !meta.title) { const d = document.createElement('div'); d.innerHTML = b.html; meta.title = d.textContent; return; }
    if (kind === 'subtitle' && meta.title && !meta.subtitle) { const d = document.createElement('div'); d.innerHTML = b.html; meta.subtitle = d.textContent; return; }
    if (/^h\d$/.test(kind)) { html += `<${kind}>${b.html}</${kind}>`; return; }
    if (kind === 'quote') { html += `<blockquote><p>${b.html}</p></blockquote>`; return; }
    // a list paragraph: Word's \ls, or an older list (WordPad) that only writes its marker in \pntext
    if (b.ls || b.marker.trim()) {
      const mk = escHTML(b.marker.replace(/[\t\s]+$/, '').trim() || '•');
      let id = b.ls;
      if (!id) { const t = /\d/.test(mk) ? 'n' : 'b'; if (pnType !== t) { pnType = t; pnId++; } id = 10000 + pnId; }   // each \pntext list is its own
      html += `<p style="mso-list:l${id} level${b.ilvl + 1}"><span style="mso-list:ignore">${mk}</span> ${b.html}</p>`; return; }
    html += `<p>${b.html}</p>`;
  });
  flushPre();
  if (notes.length) html += '<ol>' + notes.map((t, i) => `<li id="gx-rn${i + 1}"><p>${t}</p></li>`).join('') + '</ol>';
  return { html, images, meta, title: title.trim(), odd };
}
async function fromRtf(file) {
  checkSize(file, 50);
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
  if (!/^\s*\{\\rtf/.test(s.slice(0, 64))) throw new Error(`${file.name} isn’t a Rich Text file Galley can read. Open it in your word processor and save it as .rtf or .docx, then import it again.`);
  let r; try { r = rtfToHTML(s); } catch (e) { throw new Error(`${file.name} couldn’t be read. It may be damaged. Open it and save it again, then import it.`); }
  let src = unnumber(Imp.fromHTML(r.html));
  src = r.meta.title ? frontMatter(r.meta) + src : Imp.withTitle(src, r.title || stemOf(file.name));
  const images = await Promise.all(r.images.map(im => prepImage(im.blob, im.name).then(x => { x.name = im.name; return x; })));
  const note = r.odd ? `${plural(r.odd, 'picture is', 'pictures are')} in a format browsers can’t show (such as WMF or EMF), so ${r.odd === 1 ? 'it was' : 'they were'} left out.` : '';
  return { kind: 'doc', src: src.trim() + '\n', name: file.name, images, note };
}

/* ───────────── Jupyter (.ipynb) ───────────── */
const joinSrc = v => Array.isArray(v) ? v.join('') : String(v ?? '');
const fence = (code, lang = '') => { const f = /^```/m.test(code) ? '~~~~' : '```'; return `${f}${lang}\n${code.replace(/\n+$/, '')}\n${f}`; };
const clip = (t, max = 200) => { const ls = t.replace(/\n+$/, '').split('\n'); return ls.length > max ? ls.slice(0, max).join('\n') + `\n… ${(ls.length - max).toLocaleString()} more lines` : ls.join('\n'); };
async function fromIpynb(file) {
  checkSize(file, 50);
  let nb; try { nb = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
  catch (e) { throw new Error(`${file.name} isn’t a Jupyter notebook Galley can read: it isn’t valid JSON. Open it in Jupyter, save it again, then import it.`); }
  const cells = Array.isArray(nb && nb.cells) ? nb.cells : nb && Array.isArray(nb.worksheets) && nb.worksheets[0] && Array.isArray(nb.worksheets[0].cells) ? nb.worksheets[0].cells : null;
  if (!cells) throw new Error(`${file.name} isn’t a Jupyter notebook: it has no cells. Choose an .ipynb file saved by Jupyter, VS Code or Colab.`);
  const md = nb.metadata || {};
  const lang = String((md.kernelspec && md.kernelspec.language) || (md.language_info && md.language_info.name) || nb.language || 'python').toLowerCase();
  const out = [], images = [], taken = new Set(); let figs = 0;
  const addImg = (b64, ext, alt = '') => {
    const name = uniqueName(`output-${++figs}.${ext}`, taken);
    images.push(prepImage(ext === 'svg' ? new Blob([b64], { type: MIME.svg }) : b64ToBlob(b64, MIME[ext]), name).then(x => { x.name = name; return x; }));
    return `![${alt}](img:${name})`;
  };
  cells.forEach((cell, ci) => {
    const type = cell.cell_type;
    if (type === 'markdown') {
      let s = joinSrc(cell.source).replace(/\r\n?/g, '\n');
      const att = cell.attachments || {};
      s = s.replace(/\]\(attachment:([^)\s]+)\)/g, (m, nm) => {
        const a = att[nm] || att[decodeURIComponent(nm)]; if (!a) return m;
        const mime = Object.keys(a).find(k => /^image\/(png|jpeg|gif|svg\+xml)$/.test(k)); if (!mime) return m;
        const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/svg+xml' ? 'svg' : mime.slice(6);
        const name = uniqueName(nm, taken);
        images.push(prepImage(ext === 'svg' ? new Blob([joinSrc(a[mime])], { type: MIME.svg }) : b64ToBlob(joinSrc(a[mime]), mime), name).then(x => { x.name = name; return x; }));
        return `](img:${name})`;
      });
      if (s.trim()) out.push(Imp.atxHeadings ? Imp.atxHeadings(s.trim()) : s.trim());
      return;
    }
    if (type === 'heading') { const s = joinSrc(cell.source).trim(); if (s) out.push('#'.repeat(Math.min(cell.level || 1, 4)) + ' ' + s); return; }
    if (type === 'raw') {
      const fmt = (cell.metadata && (cell.metadata.format || cell.metadata.raw_mimetype)) || '';
      const s = joinSrc(cell.source).trim(); if (s && /latex|markdown/.test(fmt)) out.push(s);
      return;
    }
    if (type !== 'code') return;
    const code = joinSrc(cell.source ?? cell.input);
    if (code.trim()) out.push(fence(code, lang));
    let stream = '';
    const flushStream = () => { if (stream.trim()) out.push(fence(clip(stripANSI(stream)))); stream = ''; };
    (cell.outputs || []).forEach(o => {
      const ot = o.output_type;
      if (ot === 'stream') { stream += joinSrc(o.text); return; }
      flushStream();
      if (ot === 'error' || ot === 'pyerr') {
        const tb = Array.isArray(o.traceback) ? o.traceback.join('\n') : `${o.ename}: ${o.evalue}`;
        out.push(fence(clip(stripANSI(tb), 60))); return;
      }
      const d = o.data || o;   // nbformat 3 keeps the data on the output itself
      const get = k => d[k] != null ? joinSrc(d[k]) : null;
      const png = get('image/png') ?? get('png'), jpg = get('image/jpeg') ?? get('jpeg'), svg = get('image/svg+xml') ?? get('svg');
      if (png) { out.push(addImg(png, 'png')); return; }
      if (jpg) { out.push(addImg(jpg, 'jpg')); return; }
      if (svg) { out.push(addImg(svg, 'svg')); return; }
      const html = get('text/html') ?? get('html');
      if (html && /<table[\s>]/i.test(html)) { const t = Imp.fromHTML(html); if (t.trim()) { out.push(t); return; } }
      const latex = get('text/latex') ?? get('latex');
      if (latex && latex.trim()) { const l = latex.trim(); out.push(/^\$|^\\begin|^\\\[/.test(l) ? l : `$$\n${l}\n$$`); return; }
      const mdo = get('text/markdown'); if (mdo && mdo.trim()) { out.push(mdo.trim()); return; }
      const txt = get('text/plain') ?? get('text');
      if (txt && txt.trim()) out.push(fence(clip(stripANSI(txt))));
    });
    flushStream();
  });
  let src = out.join('\n\n') + '\n';
  const t = md.title || '';
  src = Imp.withTitle(src, String(t).trim() || stemOf(file.name));
  return { kind: 'doc', src, name: file.name, images: await Promise.all(images) };
}

/* ───────────── CSV / TSV ───────────── */
async function readTextGuess(file) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, ''); }
  catch (e) {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf).replace(/^\uFEFF/, '');
    if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf).replace(/^\uFEFF/, '');
    return new TextDecoder('windows-1252').decode(buf);   // Excel saves CSV in the system code page
  }
}
/** Rows of fields: quoted fields may hold the delimiter, line breaks and "" for a quote. */
function parseCSV(text, delim) {
  const rows = []; let row = [], f = '', q = false, i = 0; const n = text.length;
  while (i < n) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i += 2; continue; } q = false; i++; continue; }
      f += c; i++; continue;
    }
    if (c === '"' && !f.trim()) { q = true; f = ''; i++; continue; }
    if (c === delim) { row.push(f); f = ''; i++; continue; }
    if (c === '\r' || c === '\n') { row.push(f); rows.push(row); row = []; f = ''; i += c === '\r' && text[i + 1] === '\n' ? 2 : 1; continue; }
    f += c; i++;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
/** The delimiter that splits the first lines into the same number of fields (Europe uses ; where , is the decimal mark). */
function sniff(text) {
  const sample = text.slice(0, 20000);
  let best = ',', bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const rows = parseCSV(sample, d).slice(0, 30).filter(r => r.length > 1 || r[0] !== '');
    if (rows.length > 1) rows.pop();   // the sample may cut the last line short
    if (!rows.length) continue;
    const counts = rows.map(r => r.length); const w = counts[0];
    if (w < 2) continue;
    const same = counts.filter(c => c === w).length / counts.length;
    const score = same * 100 + Math.min(w, 50);
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}
const NUMERIC = /^[-+(]?[$€£¥]?\s?\d[\d\s.,'’]*%?\)?$|^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i;
const cellText = v => {
  const t = String(v).replace(/\s*\r?\n\s*/g, ' ').trim();
  return Imp.escText(t).replace(/\|/g, '\\|');
};
const MAX_ROWS = 5000;
function csvTable(text, delim, caption, label) {
  let lines = text.replace(/^\uFEFF/, '');
  const sep = lines.match(/^sep=(.)\s*\r?\n/i); if (sep) { delim = sep[1]; lines = lines.slice(sep[0].length); }
  if (!delim) delim = sniff(lines);
  let rows = parseCSV(lines, delim).map(r => r.map(c => c.trim()));
  rows = rows.filter(r => r.some(c => c !== ''));
  if (!rows.length) return null;
  let w = Math.max(...rows.map(r => r.length));
  rows = rows.map(r => { while (r.length < w) r.push(''); return r; });
  while (w > 1 && rows.every(r => r[w - 1] === '')) { rows.forEach(r => r.pop()); w--; }
  let cut = 0; if (rows.length > MAX_ROWS + 1) { cut = rows.length - MAX_ROWS - 1; rows = rows.slice(0, MAX_ROWS + 1); }
  const head = rows[0], body = rows.slice(1);
  const align = head.map((_, k) => { const vals = body.map(r => r[k]).filter(Boolean); return vals.length && vals.every(v => NUMERIC.test(v)) ? '--:' : ':--'; });
  const line = r => '| ' + r.map(c => cellText(c) || ' ').join(' | ') + ' |';
  const t = [`Table: ${Imp.escText(caption)} {#tbl:${label}}`, '', line(head.map(h => h || ' ')), '|' + align.join('|') + '|', ...body.map(line)].join('\n');
  return { table: t, rows: body.length, cols: w, cut };
}
const labelOf = s => (String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'data');
async function fromCSV(file) {
  checkSize(file, 10);
  const text = await readTextGuess(file);
  const stem = stemOf(file.name);
  const r = csvTable(text, extOf(file.name) === 'tsv' || extOf(file.name) === 'tab' ? '\t' : '', stem, labelOf(stem));
  if (!r) throw new Error(`${file.name} is empty, so there was no table to make.`);
  const note = r.cut ? `Only the first ${MAX_ROWS.toLocaleString()} rows were imported; ${r.cut.toLocaleString()} more were left out.` : '';
  return { kind: 'doc', src: `---\ntitle: ${fmLine(stem)}\n---\n\n${r.table}\n`, name: file.name, note, table: true };
}

/* ───────────── BibTeX (.bib) ───────────── */
/** Entries in BibTeX text: [{type, key, text}]; @comment is left out. */
function bibEntries(text) {
  const out = []; const re = /@([A-Za-z]+)\s*([{(])/g; let m;
  while ((m = re.exec(text))) {
    const type = m[1].toLowerCase(), open = m[2], close = open === '{' ? '}' : ')';
    let d = 0, j = m.index + m[0].length - 1, inQ = false;
    for (; j < text.length; j++) {
      const c = text[j];
      if (c === '\\') { j++; continue; }
      if (c === '"' && d === 1 && open === '{') inQ = !inQ;
      if (c === open || (open === '(' && c === '{')) d++;
      else if (c === close || (open === '(' && c === '}')) { d--; if (!d) break; }
    }
    if (j >= text.length) break;
    const body = text.slice(m.index, j + 1); re.lastIndex = j + 1;
    if (type === 'comment') continue;
    const key = /^(string|preamble)$/.test(type) ? null : (body.slice(m[0].length).match(/^\s*([^,\s{}()]+)\s*,/) || [])[1] || null;
    out.push({ type, key, text: body.trim() });
  }
  return out;
}
async function fromBib(file) {
  checkSize(file, 5);
  const text = (await readTextGuess(file)).replace(/\r\n?/g, '\n');
  // a key used twice keeps its first entry, as BibTeX does
  const seen = new Set(), dup = new Set();
  const es = bibEntries(text).filter(e => { if (!e.key) return true; if (seen.has(e.key)) { dup.add(e.key); return false; } seen.add(e.key); return true; });
  const n = es.filter(e => e.key).length;
  if (!n) throw new Error(`${file.name} has no BibTeX entries in it. Entries start with @article{, @book{ and so on.`);
  const bib = es.map(e => e.text).join('\n\n');
  const d = [...dup], note = d.length ? `${d.length === 1 ? `The key ${d[0]} is` : `${d.length.toLocaleString()} keys (${d.slice(0, 3).join(', ')}${d.length > 3 ? ' and more' : ''}) are`} used twice in ${file.name}, so only the first entry for ${d.length === 1 ? 'it' : 'each'} was kept.` : '';
  return { kind: 'bib', src: `---\ntitle: References\nnocite: *\n---\n\n\`\`\`bib\n${bib}\n\`\`\`\n`, bib, name: file.name, count: n, note };
}
/** Where and what to insert so the entries in `bibText` join the document's last BibTeX block (or a new one at the
    end), leaving out keys the document already has. → {at, text, added, skipped, total} */
function mergeBib(src, bibText) {
  const have = new Set();
  bibEntries(src).forEach(e => e.key && have.add(e.key));
  (src.match(/^\[@([^\]\s]+)\]:/gm) || []).forEach(x => have.add(x.slice(2, -2)));
  const haveText = new Set(bibEntries(src).filter(e => !e.key).map(e => e.text.replace(/\s+/g, ' ')));
  const es = bibEntries(bibText), seen = new Set();
  const add = es.filter(e => {
    if (!e.key) return !haveText.has(e.text.replace(/\s+/g, ' '));
    if (have.has(e.key) || seen.has(e.key)) return false;
    seen.add(e.key); return true;
  });
  const total = es.filter(e => e.key).length, added = add.filter(e => e.key).length;
  const res = { added, skipped: total - added, total, at: src.length, text: '' };
  if (!added) return res;
  const body = add.map(e => e.text).join('\n\n');
  // the last ```bib block, found while skipping other fenced code
  const lines = src.split('\n'); let pos = 0, open = null, last = null;
  for (const l of lines) {
    if (!open) { const m = l.match(/^(`{3,}|~{3,})\s*(\w*)/); if (m) open = { f: m[1], bib: /^(bib|bibtex)$/i.test(m[2]), start: pos + l.length + 1 }; }
    else if (l.trim().startsWith(open.f) && /^(`{3,}|~{3,})\s*$/.test(l.trim())) { if (open.bib) last = { close: pos, start: open.start }; open = null; }
    pos += l.length + 1;
  }
  if (last) {
    const inside = src.slice(last.start, last.close);
    res.at = last.close; res.text = (inside.trim() ? (inside.endsWith('\n\n') ? '' : inside.endsWith('\n') ? '\n' : '\n\n') : '') + body + '\n';
  } else {
    res.at = src.length; res.text = (src.endsWith('\n\n') || !src ? '' : src.endsWith('\n') ? '\n' : '\n\n') + '```bib\n' + body + '\n```\n';
  }
  return res;
}

/* ───────────── zip folders ───────────── */
const MD_EXT = /\.(galley\.md|md|markdown|mdown|mkd|mkdn|qmd|rmd|txt|text)$/i;
const OTHER_EXT = /\.(docx|odt|rtf|ipynb|html?)$/i;
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;
const UNSHOWN_EXT = /\.(pdf|eps|ps|tiff?|heic|emf|wmf)$/i;
/** Notion names files "Title 0123456789abcdef0123456789abcdef.md": the hash isn't part of the title. */
const cleanStem = name => stemOf(baseOf(name).replace(/\.galley\.md$/i, '.md').replace(/\s+[0-9a-f]{32}(?=\.\w+$)/i, ''));
function normPath(p) {
  const out = [];
  p.split('/').forEach(s => { if (!s || s === '.') return; if (s === '..') out.pop(); else out.push(s); });
  return out.join('/');
}
async function fromZip(file) {
  checkSize(file, 300);
  const zip = await openZip(file, 'zip');
  const all = Object.values(zip.files).filter(f => !f.dir && !f.name.split('/').some(seg => seg === '__MACOSX' || seg.startsWith('.')));
  const byPath = new Map(all.map(f => [f.name, f]));
  const byBase = new Map(); all.forEach(f => { const b = baseOf(f.name).toLowerCase(); if (!byBase.has(b)) byBase.set(b, f); });
  const findFile = (rel, dir) => {
    let p = rel; try { p = decodeURIComponent(rel); } catch (e) {}
    p = p.replace(/^<|>$/g, '').split(/[?#]/)[0];
    return byPath.get(normPath(dir + p)) || byPath.get(normPath(p)) || byBase.get(baseOf(p).toLowerCase()) || null;
  };
  // LaTeX projects: each file with \documentclass is a document; the files it \inputs are part of it
  const texs = all.filter(f => /\.tex$/i.test(f.name));
  const texText = new Map(); for (const f of texs) texText.set(f.name, await f.async('string'));
  const mains = texs.filter(f => /\\documentclass/.test(texText.get(f.name)));
  const cands = [
    ...all.filter(f => MD_EXT.test(f.name) && !/^MISSING-IMAGES\.txt$/i.test(baseOf(f.name)) && !/^(license|licence|copying|requirements)(\.\w+)?$/i.test(baseOf(f.name))),
    ...mains, ...all.filter(f => OTHER_EXT.test(f.name))
  ].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!cands.length) throw new Error(`${file.name} has no documents Galley can open. It looks for Markdown, text, LaTeX, Word, OpenDocument, RTF and notebook files.`);
  const App = window.GalleyApp;
  if (cands.length > 50 && App && App.ask && !(await App.ask({ title: `Import ${cands.length.toLocaleString()} documents?`, body: `${file.name} holds ${cands.length.toLocaleString()} documents. Each one becomes a document in your library.`, yes: `Import ${cands.length.toLocaleString()} documents` })))
    return { kind: 'docs', docs: [], cancelled: true };
  const docs = []; let failed = 0; const unshown = new Set(), missing = new Set();
  const imgCache = new Map();
  const attach = async (zf, taken, list) => {
    if (UNSHOWN_EXT.test(zf.name)) { unshown.add(baseOf(zf.name)); return null; }
    if (!IMG_EXT.test(zf.name)) return null;
    const name = uniqueName(baseOf(zf.name), taken);
    if (!imgCache.has(zf.name)) imgCache.set(zf.name, zf.async('blob').then(b => prepImage(b, cleanName(baseOf(zf.name)))));
    const im = await imgCache.get(zf.name);
    list.push({ name, blob: im.blob, data: im.data });
    return name;
  };
  for (const f of cands) {
    try {
      const dir = dirOf(f.name), images = [], taken = new Set(), done = new Map();
      const img = async rel => {
        const zf = findFile(rel, dir); if (!zf) { let b = rel; try { b = decodeURIComponent(rel); } catch (e) {} missing.add(baseOf(b.split(/[?#]/)[0])); return null; }
        // the same image may be named twice in one pass, so the promise is kept, not the name
        if (!done.has(zf.name)) done.set(zf.name, attach(zf, taken, images));
        return done.get(zf.name);
      };
      // rewrite with an async replacer: collect matches, then substitute
      const replaceAsync = async (s, re, fn) => { const ms = [...s.matchAll(re)]; const rs = await Promise.all(ms.map(m => fn(...m))); let k = 0; return s.replace(re, () => rs[k++]); };
      if (/\.galley\.md$/i.test(f.name)) {
        const src = (await f.async('string')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const stem = baseOf(f.name).replace(/\.galley\.md$/i, '');
        const names = [...new Set([...src.matchAll(/img:([^)\s}]+)/g)].map(m => m[1]))];
        for (const nm of names) {
          const zf = byPath.get(normPath(`${dir}images/${stem}/${nm}`)) || byPath.get(normPath(`${dir}images/${nm}`)) || byBase.get(nm.toLowerCase());
          if (zf && IMG_EXT.test(zf.name)) { taken.add(nm.toLowerCase()); const im = await (imgCache.get(zf.name) || (imgCache.set(zf.name, zf.async('blob').then(b => prepImage(b, nm))), imgCache.get(zf.name))); images.push({ name: nm, blob: im.blob, data: im.data }); }
          else if (!zf) missing.add(nm);
        }
        docs.push({ kind: 'doc', src, name: baseOf(f.name), images }); continue;
      }
      if (MD_EXT.test(f.name)) {
        let src = (await f.async('string')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        if (/\u0000/.test(src.slice(0, 2000))) { failed++; continue; }
        const isMd = !/\.(txt|text)$/i.test(f.name);
        if (isMd) {
          if (Imp.atxHeadings) src = Imp.atxHeadings(src);
          const parts = src.split(/(^(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^(?:`{3,}|~{3,})[ \t]*$)/m);
          for (let k = 0; k < parts.length; k += 2) {
            let p = parts[k];
            // ![alt](path "title"), with the path in <> when it has spaces
            p = await replaceAsync(p, /!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g, async (m, alt, path) => {
              const raw = path.replace(/^<|>$/g, '');
              if (/^(https?:|data:|img:|mailto:)/i.test(raw)) return m;
              const n = await img(raw); if (!n) return m;
              // Notion writes the file name as the alt text when an image has no caption
              let file = raw; try { file = decodeURIComponent(raw); } catch (e) {}
              if (alt === baseOf(file) || alt === baseOf(file).replace(/\.\w+$/, '') || /^untitled( \d+)?$/i.test(alt.trim())) alt = '';
              return `![${alt}](img:${n})`;
            });
            // Obsidian: ![[photo.png]], ![[photo.png|300]]
            p = await replaceAsync(p, /!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g, async (m, target) => {
              if (!IMG_EXT.test(target) && !UNSHOWN_EXT.test(target)) return `*${target.replace(/#.*$/, '').trim()}*`;
              const n = await img(target.trim()); return n ? `![](img:${n})` : m;
            });
            // HTML images in Markdown
            p = await replaceAsync(p, /<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi, async (m, s) => {
              if (/^(https?:|data:)/i.test(s)) return m;
              const alt = (m.match(/\balt=["']([^"']*)["']/i) || [, ''])[1];
              const n = await img(s); return n ? `![${alt}](img:${n})` : m;
            });
            // Obsidian and wiki links: [[Note]] and [[Note|shown text]] read as their text
            p = p.replace(/(?<!!)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, t, shown) => (shown || baseOf(t.replace(/#.*$/, ''))).trim());
            // links to other notes in the folder (Notion, Bear) read as their text too: they can't be followed in Galley
            p = p.replace(/(?<!!)\[([^\]\n]+)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g, (m, text, path) => /^[a-z][\w+.-]*:/i.test(path) || !MD_EXT.test(path.replace(/^<|>$/g, '').split(/[?#]/)[0]) ? m : text);
            // Obsidian callouts: > [!note] Title → a quote that starts with its title in bold
            p = p.replace(/^(>[ \t]*)\[!(\w+)\][+-]?[ \t]*(.*)$/gm, (_, q, type, title) => `${q}**${title.trim() || type[0].toUpperCase() + type.slice(1).toLowerCase()}**`);
            parts[k] = p;
          }
          src = parts.join('');
        }
        docs.push({ kind: 'doc', src: Imp.withTitle(src, cleanStem(f.name)), name: baseOf(f.name), images }); continue;
      }
      if (/\.tex$/i.test(f.name)) {
        let tex = texText.get(f.name); const seenTex = new Set([f.name]);
        const inline = (s, depth) => s.replace(/^([^%\n]*?)\\(input|include|subfile)\s*\{([^}]+)\}/gm, (m, pre, cmd, p) => {
          const path = p.trim(), cand = [path, path + '.tex'];
          const zf = cand.map(c => byPath.get(normPath(dir + c)) || byPath.get(normPath(c))).find(Boolean);
          if (!zf || depth > 8 || seenTex.has(zf.name) || !texText.has(zf.name)) return m;
          seenTex.add(zf.name);
          let body = texText.get(zf.name);
          if (cmd === 'subfile') { const b = body.indexOf('\\begin{document}'), e = body.lastIndexOf('\\end{document}'); if (b >= 0) body = body.slice(b + 16, e > b ? e : undefined); }
          return pre + inline(body, depth + 1) + (cmd === 'include' ? '\n' : '');
        });
        tex = inline(tex, 0);
        // figures: \includegraphics{fig/plot} → the image, by its file name
        const gpaths = ['']; (tex.match(/\\graphicspath\s*\{((?:\{[^}]*\})+)\}/) || [, ''])[1].replace(/\{([^}]*)\}/g, (_, d) => { gpaths.push(d.replace(/\/?$/, '/')); });
        tex = await replaceAsync(tex, /\\includegraphics\s*(\[[^\]]*\])?\s*\{([^}]+)\}/g, async (m, opt, p) => {
          const path = p.trim(); let zf = null;
          for (const g of gpaths) { for (const ext of ['', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.pdf', '.eps']) { const c = g + path + ext; zf = byPath.get(normPath(dir + c)) || byPath.get(normPath(c)); if (zf && (ext || /\.\w+$/.test(path))) break; zf = null; } if (zf) break; }
          if (!zf) { missing.add(baseOf(path)); return m; }
          if (!done.has(zf.name)) done.set(zf.name, attach(zf, taken, images));
          const n = await done.get(zf.name);
          return n ? `\\includegraphics${opt || ''}{${n}}` : m;
        });
        let src = Imp.fromTex(tex);
        // the bibliography files it names go in as a ```bib block
        const bibs = []; tex.replace(/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g, (_, l) => { l.split(',').forEach(b => bibs.push(b.trim())); });
        const bibText = [];
        for (const b of bibs) { const zf = [b, b + '.bib'].map(c => byPath.get(normPath(dir + c)) || byPath.get(normPath(c))).find(Boolean); if (zf) bibText.push((await zf.async('string')).replace(/\r\n?/g, '\n').trim()); }
        if (bibText.length) src = src.replace(/\s*$/, '\n\n```bib\n' + bibText.join('\n\n') + '\n```\n');
        if (!/^---[\s\S]*?\ntitle:/m.test(src.slice(0, 2000))) src = Imp.withTitle(src, cleanStem(f.name));
        docs.push({ kind: 'doc', src, name: baseOf(f.name), images }); continue;
      }
      // Word, OpenDocument, RTF, notebooks and HTML inside the zip: as if imported one by one
      const blob = await f.async('blob');
      const r = await Imp.importFile(new File([blob], baseOf(f.name)));
      if (r.kind === 'doc' || r.kind === 'bib') docs.push(r);
    } catch (e) { failed++; }
  }
  if (!docs.length) throw new Error(`None of the documents in ${file.name} could be read. Check that the files in it aren’t damaged, then try again.`);
  const msg = [];
  if (failed) msg.push(`${plural(failed, 'file', 'files')} in ${file.name} couldn’t be read, so ${failed === 1 ? 'it was' : 'they were'} skipped.`);
  const some = set => { const a = [...set]; return a.slice(0, 3).join(', ') + (a.length > 3 ? ' and others' : ''); };
  if (unshown.size) msg.push(unshown.size === 1 ? `The image ${some(unshown)} is a PDF, EPS or TIFF file, which browsers can’t show in a page. Save it as PNG and add it again.`
    : `${unshown.size.toLocaleString()} images (${some(unshown)}) are PDF, EPS or TIFF files, which browsers can’t show in a page. Save them as PNG and add them again.`);
  if (missing.size) msg.push(missing.size === 1 ? `The image ${some(missing)} wasn’t in the zip.` : `${missing.size.toLocaleString()} images linked from the documents (${some(missing)}) weren’t in the zip.`);
  return { kind: 'docs', docs, name: file.name, note: msg.join(' ') };
}

/* ───────────── register ───────────── */
Imp.register('docx', fromDocx);
Imp.register('odt', fromOdt);
Imp.register('rtf', fromRtf);
Imp.register('ipynb', fromIpynb);
Imp.register(['csv', 'tsv', 'tab'], fromCSV);
Imp.register('bib', fromBib);
Imp.register('zip', fromZip);
Object.assign(Imp, { mergeBib, parseCSV, csvTable, bibEntries, rtfToHTML, ommlToTex: omml, mathmlToTex: mmlNode });
})();
