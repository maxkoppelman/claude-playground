/* Galley import: turn files and pasted rich text into Galley source.
   - .md / .markdown / .txt / .galley: used as they are (front matter kept).
   - .tex: preamble read for title, author, date, abstract and macros; body kept,
     since Galley reads most LaTeX directly.
   - pasted HTML (Word, Google Docs, web pages): converted to Markdown-style source.
   - .docx, .odt, .rtf, .ipynb, .csv, .tsv, .bib, .zip: js/x/importers.js, through register(). */
(() => {
'use strict';

/* ── LaTeX files ── */
function braceArg(s, i) {
  // s[i] must be '{'; returns [content, indexAfter]
  if (s[i] !== '{') return ['', i];
  let d = 0, j = i;
  for (; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '{') d++;
    else if (c === '}') { d--; if (!d) break; }
  }
  return [s.slice(i + 1, j), j + 1];
}
function cmdArg(s, name) {
  const re = new RegExp('\\\\' + name + '\\*?(?:\\[[^\\]]*\\])?\\s*\\{');
  const m = re.exec(s); if (!m) return null;
  return braceArg(s, m.index + m[0].length - 1)[0];
}
const oneLine = t => t.replace(/%.*$/gm, '').replace(/\s*\n\s*/g, ' ').trim();

function fromTex(text) {
  text = text.replace(/\r\n?/g, '\n');
  const bi = text.indexOf('\\begin{document}'), ei = text.lastIndexOf('\\end{document}');
  const pre = bi >= 0 ? text.slice(0, bi) : '';
  let body = bi >= 0 ? text.slice(bi + 16, ei > bi ? ei : undefined) : text;
  const meta = [];
  const title = cmdArg(pre + body, 'title'), author = cmdArg(pre + body, 'author'), date = cmdArg(pre + body, 'date');
  if (title) meta.push('title: ' + oneLine(title));
  const subtitle = cmdArg(pre + body, 'subtitle');
  if (title && subtitle) meta.push('subtitle: ' + oneLine(subtitle));
  if (author) {
    const parts = oneLine(author).split(/\\and/).map(a => a.split(/\\\\/).map(x => x.replace(/\\(small|footnotesize|normalsize|textit|it)\b/g, '').replace(/[{}]/g, '').trim()));
    meta.push('author: ' + parts.map(p => p[0]).filter(Boolean).join('; '));
    const aff = parts.map(p => p.slice(1).join(', ')).filter(Boolean);
    if (aff.length) meta.push('affiliation: ' + aff.join('; '));
  }
  if (date !== null) meta.push('date: ' + (/\\today/.test(date || '') || !date ? 'today' : oneLine(date)));
  const cls = (pre.match(/\\documentclass\[([^\]]*)\]/) || [])[1] || '';
  if (/twocolumn/.test(cls)) meta.push('columns: 2');
  if (/a4paper/.test(cls)) meta.push('paper: a4');
  const fs = cls.match(/\b(10|11|12)pt\b/); if (fs) meta.push('fontsize: ' + fs[0]);
  if (/\\usepackage(\[[^\]]*\])?\{ebgaramond\}/.test(pre)) meta.push('font: garamond');
  else if (/\\usepackage(\[[^\]]*\])?\{(charter|XCharter)\}/.test(pre)) meta.push('font: serif');
  // Source Sans as the body face (Galley's font: sans); without [default] it only sets the sans family
  else if (/\\usepackage\[[^\]]*\bdefault\b[^\]]*\]\{(sourcesanspro|sourcesans)\}/.test(pre)) meta.push('font: sans');
  const abs = body.match(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/);
  if (abs) { meta.push('abstract: ' + oneLine(abs[1])); body = body.replace(abs[0], ''); }
  const macros = (pre.match(/^\s*\\(?:re)?newcommand.*$/gm) || []).map(s => s.trim());
  body = body
    .replace(/\\maketitle\b/g, '')
    .replace(/\\(title|author|date)\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
    .replace(/\\begin\{thebibliography\}\{[^}]*\}([\s\S]*?)\\end\{thebibliography\}/, (_, b) =>
      b.split(/\\bibitem/).slice(1).map(it => { const m = it.match(/^\s*(?:\[[^\]]*\])?\{([^}]+)\}([\s\S]*)$/); return m ? `[@${m[1].trim()}]: ${oneLine(m[2])}` : ''; }).filter(Boolean).join('\n'))
    .replace(/\\(?:bibliographystyle|bibliography)\{[^}]*\}/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
  const fm = meta.length ? `---\n${meta.join('\n')}\n---\n\n` : '';
  return fm + (macros.length ? macros.join('\n') + '\n\n' : '') + body + '\n';
}

/* ── pasted HTML ── */
const BLOCK_TAGS = new Set('address article aside blockquote body center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html li main nav ol p pre section summary table tbody thead tfoot tr td th ul'.split(' '));
const BLOCK_SEL = [...BLOCK_TAGS].filter(t => t !== 'html' && t !== 'body').join(',');
const MONO = /font-family:[^;]*(courier|consolas|monaco|menlo|monospace|source code|fira code|jetbrains)/i;
const WORD = /[\p{L}\p{N}]/u;
/** Escape text so Galley reads it as the same words: no stray math, commands, emphasis or HTML. */
function escText(s) {
  return s.replace(/[\\{}$~^*_<]/g, (c, i, str) => {
    if (c === '\\') return '\\textbackslash{}';
    if (c === '~') return '\\~{}';
    if (c === '^') return '\\^{}';
    if (c === '_') return WORD.test(str[i - 1] || '') && WORD.test(str[i + 1] || '') ? '_' : '\\_';
    if (c === '<') return /[A-Za-z\/!]/.test(str[i + 1] || '') ? '\\<' : '<';
    return '\\' + c;
  });
}
/** A line of a paragraph must not read as a heading, comment, quote or table row. */
const guardLine = l => l.replace(/^(\s*)([#%>|])/, '$1\\$2');
const imageName = src => {
  const f = decodeURIComponent((String(src || '').split(/[?#]/)[0].match(/[^\/\\]+$/) || [''])[0]);
  return /^data:/i.test(src || '') || !/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(f) ? 'pasted-image' : f.replace(/[^\w.-]+/g, '-');
};
const urlOK = u => u.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

function fromHTML(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  doc.querySelectorAll('script,style,meta,link,title,head,noscript,template,iframe,object,svg,button,input:not([type=checkbox]),select,textarea').forEach(n => n.remove());
  const tagOf = n => n.tagName.toLowerCase();
  const styleOf = n => (n.getAttribute && n.getAttribute('style') || '').toLowerCase();
  const hidden = n => /display:\s*none|mso-list:\s*ignore|visibility:\s*hidden/.test(styleOf(n));
  const isBlock = n => n.nodeType === 1 && (BLOCK_TAGS.has(tagOf(n)) || !!n.querySelector(BLOCK_SEL));

  /* footnotes: a reference like [1] that links to a note further down becomes ^[note]; the note itself
     is left out where it stood (Word, Google Docs and web pages all paste them this way) */
  const notes = new Map(), drop = new Set();
  doc.querySelectorAll('a[href^="#"]').forEach(a => {
    if (drop.has(a)) return;
    const label = a.textContent.replace(/\s+/g, '');
    if (!/^\[?(\d{1,3}|[ivx]{1,5}|[a-z]|[*†‡§])\]?$/i.test(label)) return;
    let id = a.getAttribute('href').slice(1); try { id = decodeURIComponent(id); } catch (e) {}
    const target = id && (doc.getElementById(id) || doc.getElementsByName(id)[0]);
    if (!target || target === a || !(a.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
    const body = target.closest('[style*="mso-element:footnote"]') || target.closest('li') || target.closest('p') || target;
    if (body.contains(a)) return;
    // a link to a heading or a section (a contents list, an A–Z index) is not a footnote: keep that text where it is
    const HEAD = 'h1,h2,h3,h4,h5,h6,section,article,main,table';
    if (body.matches(HEAD) || body.querySelector(HEAD) || target.closest('h1,h2,h3,h4,h5,h6')) return;
    notes.set(a, body); drop.add(body);
  });
  if (notes.size) doc.querySelectorAll('[style*="mso-element:footnote-list"]').forEach(n => drop.add(n));
  const noteText = body => {
    const skip = new Set([...body.querySelectorAll('a[href^="#"]')].filter(x => /^\[?\w{1,3}\]?$|^[*†‡§]$/.test(x.textContent.trim()) || /^#_?ftn|^#ftnt|^#cite_ref/i.test(x.getAttribute('href'))));
    body.querySelectorAll('.MsoFootnoteReference, [class*="FootnoteReference"]').forEach(x => skip.add(x));
    return inline(body, {}, skip).replace(/\\\\\n/g, ' ').replace(/^\s*(\[\d+\]|\d+[.)]?)\s+/, '').replace(/\s+/g, ' ').replace(/]/g, ')').trim();
  };

  /* inline text with emphasis; fmt says which styles are already on, so they aren't opened twice */
  const inline = (node, fmt = {}, skip = null) => {
    let s = '', last = null;
    node.childNodes.forEach(n => {
      if (n.nodeType === 3) { s += escText(n.nodeValue.replace(/\s+/g, ' ')); last = null; return; }
      if (n.nodeType !== 1 || (skip && skip.has(n)) || drop.has(n) || hidden(n)) return;
      const tag = tagOf(n), st = styleOf(n);
      if (tag === 'ul' || tag === 'ol' || tag === 'table') return;
      if (tag === 'br') { s += '\\\\\n'; last = null; return; }
      if (tag === 'img') { const alt = (n.getAttribute('alt') || '').replace(/[\[\]\n]/g, ' ').trim(); s += `![${escText(alt)}](img:${imageName(n.getAttribute('src'))})`; last = null; return; }
      if (tag === 'a' && notes.has(n)) { const t = noteText(notes.get(n)); s = s.replace(/\s+$/, ''); if (t) s += `^[${t}]`; last = null; return; }
      if (tag === 'a' && /^#/.test(n.getAttribute('href') || '') && /^\[?\d{1,3}\]?$/.test(n.textContent.trim()) && !doc.getElementById(n.getAttribute('href').slice(1))) return;   // a note marker whose note wasn't copied
      const mono = !fmt.code && (tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt' || MONO.test(st));
      if (mono) {
        const raw = n.textContent.replace(/\s+/g, ' '); if (!raw.trim()) { s += raw; return; }
        const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0], core = raw.trim();
        const tick = core.includes('`') ? '``' : '`'; s += lead + tick + (tick.length > 1 ? ' ' + core + ' ' : core) + tick + trail; last = null; return;
      }
      const bold = !fmt.b && (tag === 'b' || tag === 'strong' || /font-weight:\s*(bold|[6-9]00)/.test(st)) && !/font-weight:\s*(normal|[1-5]00)/.test(st);
      const ital = !fmt.i && (tag === 'i' || tag === 'em' || tag === 'cite' || tag === 'var' || tag === 'dfn' || /font-style:\s*italic/.test(st));
      const strike = !fmt.s && (tag === 's' || tag === 'del' || tag === 'strike' || /line-through/.test(st));
      const sup = tag === 'sup' || /vertical-align:\s*super/.test(st), sub = tag === 'sub' || /vertical-align:\s*sub/.test(st);
      const under = !fmt.u && (tag === 'u' || tag === 'ins') && !n.closest('a');
      const mark = tag === 'mark';
      const blockish = /^(p|div|li|h[1-6]|tr|td|th|dt|dd|blockquote)$/.test(tag);
      let t = inline(n, { b: fmt.b || bold, i: fmt.i || ital, s: fmt.s || strike, u: fmt.u || under, code: fmt.code }, skip);
      if (blockish && s && !/\s$/.test(s) && t.trim()) s += ' ';
      if (!t.trim()) { s += t; last = null; return; }
      const lead = t.match(/^\s*/)[0], trail = t.match(/\s*$/)[0], core = t.trim();
      if (tag === 'a') {
        const href = (n.getAttribute('href') || '').trim();
        s += /^(https?:|mailto:)/i.test(href) ? `${lead}[${core}](${urlOK(href)})${trail}` : t; last = null; return;
      }
      let a = '', b = '', out = core;
      if (sup && !/^\^\[/.test(core)) out = /\s/.test(core) ? `<sup>${core}</sup>` : `^${core}^`;
      else if (sub) out = /\s/.test(core) ? `<sub>${core}</sub>` : `~${core}~`;
      if (under) out = `[${out}]{.underline}`;
      if (mark) { a = '=='; }
      else if (strike) a = '~~';
      else if (bold && ital) a = '***';
      else if (bold) a = '**';
      else if (ital) a = '*';
      b = a;
      // two runs in the same style next to each other read as one: **a****b** → **ab**
      if (a && last === a && !lead && s.endsWith(a)) s = s.slice(0, -a.length) + out + b + trail;
      else s += lead + a + out + b + trail;
      last = a && !trail ? a : null;
    });
    return s;
  };

  const out = [];
  let inList = false;
  const endList = () => { if (inList) { out.push(''); inList = false; } };
  const para = t => {
    // a <br> at the very start or end of a paragraph would print an empty line inside it
    t = t.replace(/[ \t]+\n/g, '\n').trim().replace(/^(\\\\\s*)+|(\s*\\\\)+$/g, '').trim().split('\n').map(guardLine).join('\n');
    if (!t || t === '\\\\') return; endList(); out.push(t, '');
  };
  // Word marks list paragraphs with mso-list styles and writes the bullet or number as text
  const wl = { stack: [], count: [], list: null };
  const wordItem = (p, level, marker, listId = null) => {
    let t = inline(p).trim().replace(/\\\\\n/g, ' ');
    // no separate marker (older Word, or a typed bullet): it is the start of the text
    const m = !marker && t.match(/^(?:[·•▪◦§o\uf0b7\uf0a7\uf0d8\uf076–-]|\(?(\d{1,3}|[a-zA-Z]|[ivxlcdm]{1,6})[.)])(?:\s|\u00a0)+/);
    if (m) { marker = m[0]; t = t.slice(m[0].length).trim(); }
    const ordered = /^\(?(\d{1,3}|[a-zA-Z]|[ivxlcdm]{1,6})[.)]/.test((marker || '').trim());
    if (inList && listId !== wl.list) endList();    // Word numbers each list separately
    if (!inList) { if (out.length && out[out.length - 1] !== '') out.push(''); wl.stack = []; wl.count = []; }
    wl.list = listId;
    wl.count.length = level; wl.count[level - 1] = (wl.count[level - 1] || 0) + 1;
    const mk = ordered ? wl.count[level - 1] + '.' : '-';
    let ind = 0; for (let k = 0; k < level - 1; k++) ind += wl.stack[k] || 3;
    wl.stack.length = level; wl.stack[level - 1] = mk.length + 1;
    out.push(' '.repeat(ind) + mk + ' ' + t); inList = true;
  };
  const block = node => {
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const box = { childNodes: run }; run = [];
      para(inline(box));
    };
    node.childNodes.forEach(n => {
      if (n.nodeType === 3) { if (n.nodeValue.trim() || run.length) run.push(n); return; }
      if (n.nodeType !== 1 || drop.has(n) || hidden(n)) return;
      if (!isBlock(n)) { if (tagOf(n) === 'br' && !run.length) return; run.push(n); return; }
      flush();
      const tag = tagOf(n), st = styleOf(n), cls = n.getAttribute('class') || '';
      if (/^h[1-6]$/.test(tag) || /^MsoTitle$/i.test(cls)) {
        const lv = /^h/.test(tag) ? Math.min(+tag[1], 4) : 1;
        const t = inline(n, { b: true }).replace(/\\\\\n/g, ' ').trim(); if (t) { endList(); out.push('#'.repeat(lv) + ' ' + t, ''); } return;
      }
      if ((tag === 'p' || tag === 'div' || tag === 'li') && !n.querySelector(BLOCK_SEL)) {
        const lv = st.match(/mso-list:\s*l(\d+)\s+level(\d+)/);
        if (lv || /MsoListParagraph/i.test(cls)) {
          const ign = [...n.querySelectorAll('span')].find(x => /mso-list:\s*ignore/.test(styleOf(x)));
          return wordItem(n, lv ? +lv[2] : 1, ign ? ign.textContent : '', lv ? lv[1] : null);
        }
        if (/^[\s\u00a0]*[·•▪\uf0b7][\s\u00a0]+\S/.test(n.textContent)) return wordItem(n, 1, '');
        if (tag === 'li') { endList(); const t = inline(n).trim(); if (t) out.push('- ' + t, ''); return; }
        return para(inline(n));
      }
      if (tag === 'ul' || tag === 'ol') { endList(); if (out.length && out[out.length - 1] !== '') out.push(''); list(n, 0); out.push(''); return; }
      if (tag === 'blockquote') {
        endList(); const save = out.length; block(n);
        const q = out.splice(save).filter((x, i, a) => !(x === '' && (i === 0 || a[i - 1] === '')));
        while (q.length && q[q.length - 1] === '') q.pop();
        if (q.length) out.push(...q.map(x => x ? '> ' + x : '>'), '');
        return;
      }
      if (tag === 'pre') { endList(); const code = n.textContent.replace(/\n$/, ''); const f = code.includes('```') ? '~~~' : '```'; out.push(f, code, f, ''); return; }
      if (tag === 'hr') { endList(); out.push('---', ''); return; }
      if (tag === 'table') { endList(); table(n); return; }
      if (tag === 'figure') {
        const img = n.querySelector('img'), cap = n.querySelector('figcaption');
        if (img && !n.querySelector('table,p img + img')) {
          endList(); const c = cap ? inline(cap).replace(/\\\\\n/g, ' ').trim().replace(/[\[\]]/g, '') : escText((img.getAttribute('alt') || '').replace(/[\[\]\n]/g, ' ').trim());
          out.push(`![${c}](img:${imageName(img.getAttribute('src'))})`, ''); return;
        }
      }
      if (tag === 'dt') { const t = inline(n).trim(); if (t) { endList(); out.push(`**${t}**`, ''); } return; }
      block(n);
    });
    flush();
  };
  const list = (el, ind) => {
    const counts = {}; let start = parseInt(el.getAttribute('start'), 10); if (!(start >= 0)) start = 1;
    const ordered = tagOf(el) === 'ol';
    [...el.children].forEach(li => {
      if (tagOf(li) !== 'li' || drop.has(li)) { if (/^(ul|ol)$/.test(tagOf(li))) list(li, ind + 2); return; }
      const lvl = Math.max(1, parseInt(li.getAttribute('aria-level'), 10) || 1);   // Google Docs: nesting by aria-level
      Object.keys(counts).forEach(k => { if (+k > lvl) delete counts[k]; });
      counts[lvl] = (counts[lvl] ?? start - 1) + 1;
      const box = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox], :scope > label > input[type=checkbox]');
      let t = inline(li).trim().replace(/\\\\\n/g, ' ').replace(/\n+/g, ' ');
      const mark = ordered ? counts[lvl] + '.' : '-';
      if (box) t = (box.checked ? '[x] ' : '[ ] ') + t;
      out.push(' '.repeat(ind + (lvl - 1) * 3) + mark + ' ' + t);
      [...li.children].filter(c => /^(ul|ol)$/i.test(c.tagName)).forEach(sub => list(sub, ind + (lvl - 1) * 3 + mark.length + 1));
      li.querySelectorAll(':scope > div > ul, :scope > div > ol, :scope > p ~ ul, :scope > p ~ ol').forEach(sub => { if (sub.parentElement !== li) list(sub, ind + mark.length + 1); });
    });
  };
  const table = el => {
    const trs = [...el.querySelectorAll('tr')].filter(tr => tr.closest('table') === el);
    const rows = trs.map(tr => [...tr.children].filter(c => /^t[dh]$/i.test(c.tagName)));
    // merged cells (colspan, rowspan) keep their place in the grid; the places they span over stay empty
    const grid = rows.map(() => []);
    rows.forEach((r, i) => {
      let c = 0;
      r.forEach(td => {
        while (grid[i][c] !== undefined) c++;
        const cs = Math.min(Math.max(parseInt(td.getAttribute('colspan'), 10) || 1, 1), 64), rs = Math.min(Math.max(parseInt(td.getAttribute('rowspan'), 10) || 1, 1), rows.length - i);
        for (let y = 0; y < rs; y++) for (let x = 0; x < cs; x++) grid[i + y][c + x] = x || y ? null : td;
        c += cs;
      });
    });
    const w = Math.max(0, ...grid.map(r => r.length));
    if (!rows.length || !w) return;
    // a table that only lays out one cell (common on web pages and in email) is just its contents
    if (rows.length === 1 && w === 1) { block(rows[0][0]); return; }
    let cells = grid.map(r => Array.from(r, td => td ? inline(td).replace(/\\\\\n/g, ' ').trim().replace(/\|/g, '\\|').replace(/\s*\n+\s*/g, ' ') : ''));
    const pad = r => { while (r.length < w) r.push(''); return r; };
    if (cells[0].every(c => !c || /^\*\*[^*]+\*\*$/.test(c))) cells[0] = cells[0].map(c => c.replace(/^\*\*([^*]+)\*\*$/, '$1'));
    out.push('| ' + pad(cells[0]).join(' | ') + ' |', '|' + Array(w).fill('---').join('|') + '|', ...cells.slice(1).map(r => '| ' + pad(r).join(' | ') + ' |'), '');
  };
  block(doc.body);
  endList();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+$/gm, '').replace(/(\n+---)+\s*$/, '').trim();
}
/** Is this pasted HTML worth converting (it has structure or emphasis), rather than plain text? */
function richEnough(html) {
  return /<(h[1-6]|ul|ol|li|table|strong|b|em|i|u|s|del|sup|sub|code|blockquote|pre|a\s)[\s>]/i.test(html) || /font-weight:\s*(bold|[6-9]00)|font-style:\s*italic|mso-list|text-decoration:\s*line-through/i.test(html);
}

/* ── files ── */
const readText = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error(`Couldn’t read ${file.name}. Check that the file isn’t open in another program, then try again.`)); r.readAsText(file); });
const stemOf = name => name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Index of the line that closes the front matter, or -1 (the typesetter's rule: blank lines may follow the
    opening ---, then a key: line must come first). */
const fmEnd = lines => {
  if (!/^---\s*$/.test(lines[0] || '')) return -1;
  let k = 1; while (k < lines.length && !lines[k].trim()) k++;
  if (k >= lines.length || !/^[A-Za-z][\w-]*:(\s|$)/.test(lines[k])) return -1;
  for (let j = k; j < lines.length; j++) if (/^(---|\.\.\.)\s*$/.test(lines[j])) return j;
  return -1;
};
const hasTitle = src => {
  const lines = src.split('\n'), j = fmEnd(lines);
  for (let k = 1; k < j; k++) if (/^title:\s*\S/i.test(lines[k])) return true;
  return /^#\s/m.test(src.slice(0, 2000)) || /^\s*\\title\{.*\S.*\}\s*$/m.test(src.slice(0, 4000));
};
/** Setext headings (Title / =====) aren't read by Galley; write them as # headings. */
const atxHeadings = src => {
  const lines = src.split('\n'), j = fmEnd(lines); let fence = false;
  for (let i = Math.max(1, j + 2); i < lines.length; i++) {   // never inside the front matter
    if (/^(```|~~~)/.test(lines[i - 1])) fence = !fence;
    if (fence) continue;
    const prev = lines[i - 1], u = lines[i];
    if (!prev.trim() || /^(#|>|\s*[-*+]\s|\s*\d+[.)]\s|\||---|%|:::|\\)/.test(prev) || (i >= 2 && i - 2 !== j && lines[i - 2].trim())) continue;
    if (/^=+\s*$/.test(u)) { lines[i - 1] = '# ' + prev.trim(); lines.splice(i, 1); }
    else if (/^-{2,}\s*$/.test(u) && (i + 1 >= lines.length || !lines[i + 1].trim())) { lines[i - 1] = '## ' + prev.trim(); lines.splice(i, 1); }
  }
  return lines.join('\n');
};
const withTitle = (src, title) => {
  title = (title || '').replace(/\s+/g, ' ').trim(); if (!title || hasTitle(src)) return src;
  if (fmEnd(src.split('\n')) > 0) return src.replace(/^---[ \t]*\n/, `---\ntitle: ${title}\n`);
  return `---\ntitle: ${title}\ndate: today\n---\n\n` + src;
};

/* More formats (Word, OpenDocument, RTF, notebooks, CSV, BibTeX, zip folders) are added by js/x/importers.js
   with register(ext, fn): fn(file) resolves an import result like importFile's. */
const handlers = Object.create(null);
const KINDS = 'It opens Markdown, LaTeX, plain text, HTML, Word (.docx), OpenDocument (.odt), RTF, Jupyter notebooks, CSV, BibTeX, zip folders of Markdown and Galley backups.';
function register(exts, fn) { [].concat(exts).forEach(e => { handlers[String(e).toLowerCase()] = fn; }); }
const extOf = name => (String(name || '').match(/\.([^.\/]+)$/) || [, ''])[1].toLowerCase();

/** Returns {kind:'doc', src, name, images?, note?}, {kind:'docs', docs:[…], note?} (a folder of documents),
    {kind:'bib', src, bib, name, count} or {kind:'backup', data} (data.documents and, from newer backups,
    data.forms: PDF forms for GalleyForms.restoreItems). images are [{name, blob, data}] to store with the
    document; note is a sentence to show once it is made. PDFs are added as forms by the app, not here. */
async function importFile(file) {
  const name = file.name || 'document';
  const ext = extOf(name);
  if (ext === 'pdf') throw new Error(`${name} is a PDF. Galley can’t turn a PDF into a document, but it can fill in a PDF that has form fields: choose Fill a PDF form in your library.`);
  if (handlers[ext] && !/\.galley\.md$/i.test(name)) return handlers[ext](file);
  if (ext === 'doc') throw new Error(`${name} is an older Word file (.doc), which Galley can’t read. Open it in Word or Pages, save it as .docx, then import that.`);
  if (/^(docx|odt|rtf|pages)$/.test(ext)) throw new Error(`Galley can’t read .${ext} files. Copy the text from your word processor and paste it into a document (formatting comes along), or save it as HTML or plain text and import that.`);
  if (/^(png|jpe?g|gif|webp|svg|heic)$/.test(ext)) throw new Error(`${name} is an image. Open a document and drop the image onto the source to add it as a figure.`);
  // a backup carries PDF forms too, so it may be far larger than any document
  if (ext === 'json' && file.size > 400 * 1024 * 1024) throw new Error(`${name} is larger than 400 MB, which is more than this browser can restore at once.`);
  if (ext !== 'json' && file.size > 5 * 1024 * 1024) throw new Error(`${name} is larger than 5 MB, which is more than a document can hold. Split it into smaller files.`);
  const text = (await readText(file)).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (ext === 'json') {
    let data; try { data = JSON.parse(text); } catch (e) { throw new Error(`${name} isn’t a Galley backup: it couldn’t be read as JSON. Choose a file made with Back up everything.`); }
    if (!data || data.kind !== 'galley-backup' || !(Array.isArray(data.documents) || Array.isArray(data.forms))) throw new Error(`${name} isn’t a Galley backup. Choose a file made with Back up everything.`);
    return { kind: 'backup', data };
  }
  if (/\u0000/.test(text.slice(0, 2000))) throw new Error(`${name} isn’t a text file, so Galley can’t open it. ${KINDS}`);
  if (ext === 'tex' || ext === 'ltx' || /\\documentclass|\\begin\{document\}/.test(text.slice(0, 4000))) return { kind: 'doc', src: fromTex(text), name };
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') {
    const t = (text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
    const title = t ? new DOMParser().parseFromString(t, 'text/html').body.textContent : stemOf(name);
    return { kind: 'doc', src: withTitle(fromHTML(text), title) + '\n', name };
  }
  if (['md', 'markdown', 'txt', 'text', 'galley', 'mdown', 'mkd', 'mkdn', 'qmd', 'rmd', ''].includes(ext)) {
    const src = /^(md|markdown|mdown|mkd|mkdn|qmd|rmd)$/.test(ext) ? atxHeadings(text) : text;
    return { kind: 'doc', src: withTitle(src, stemOf(name)), name };
  }
  throw new Error(`Galley can’t open .${ext} files. ${KINDS}`);
}

window.GalleyImport = { fromTex, fromHTML, richEnough, importFile, register, escText, withTitle, atxHeadings, stemOf, readText };
})();
