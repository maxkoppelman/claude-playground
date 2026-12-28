// Ingest: find supported files in a drop or picker, extract their text, and split it into passages.
// Nothing here touches the DOM; every function works on File objects and plain data.
//
// Block format (input to splitIntoPassages):
//   { kind: 'heading' | 'text', text: string, page: number | null }
// Passage format (output):
//   { page, heading, text }   — text is whitespace-normalised; merged paragraphs / list items are joined by '\n'.

import { extractDocx } from './docx.js';

export const ACCEPT = '.pdf,.md,.markdown,.txt,.text,.docx';

const EXT_TYPE = { pdf: 'pdf', md: 'md', markdown: 'md', txt: 'txt', text: 'txt', docx: 'docx' };
const MIME_TYPE = {
  'application/pdf': 'pdf',
  'text/markdown': 'md',
  'text/x-markdown': 'md',
  'text/plain': 'txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', '__macosx', '.trash', '.trashes', '$recycle.bin', '.ds_store']);

// Passage sizing, in words (the model truncates at 256 word-pieces, roughly 190 English words).
const MIN_WORDS = 4;
const TINY = 25;
const MAX_PIECE = 180;
const MAX_PASSAGE = 200;

const SCAN_NOTE = 'This PDF is a scan with no text layer, so there is nothing to read. Run it through OCR and add it again.';
const EMPTY_NOTE = 'There is no readable text in this file.';

// ---------------------------------------------------------------------------------------------
// Finding files

function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function typeOf(file) {
  return EXT_TYPE[extensionOf(file.name || '')] || (extensionOf(file.name || '') === '' ? MIME_TYPE[file.type] : undefined) || null;
}

function isHiddenName(name) {
  return name.startsWith('.') || name.startsWith('~$') || name === 'Thumbs.db' || name === 'desktop.ini';
}

export function isSupported(file) {
  if (!file || !file.name || isHiddenName(file.name)) return false;
  return typeOf(file) != null;
}

function pathIsSkipped(path) {
  const parts = path.split('/').filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (SKIP_DIRS.has(p.toLowerCase()) || p.startsWith('.')) return true;
  }
  return false;
}

export function filesFromInput(fileList) {
  const out = [];
  for (const file of Array.from(fileList || [])) {
    const path = file.webkitRelativePath || file.name;
    if (pathIsSkipped(path) || !isSupported(file)) continue;
    out.push({ file, path });
  }
  return out;
}

function readAllEntries(dirEntry) {
  // readEntries returns results in batches (100 in Chrome); keep reading until an empty batch.
  const reader = dirEntry.createReader();
  const all = [];
  return new Promise((resolve) => {
    const next = () => reader.readEntries(
      (batch) => {
        if (!batch.length) resolve(all);
        else { all.push(...batch); next(); }
      },
      () => resolve(all), // unreadable folder: keep what we have
    );
    next();
  });
}

function entryFile(entry) {
  return new Promise((resolve) => entry.file(resolve, () => resolve(null)));
}

async function walkEntry(entry, out) {
  if (isHiddenName(entry.name)) return;
  if (entry.isDirectory) {
    if (SKIP_DIRS.has(entry.name.toLowerCase())) return;
    const children = await readAllEntries(entry);
    for (const child of children) await walkEntry(child, out);
  } else if (entry.isFile) {
    const file = await entryFile(entry);
    if (file && isSupported(file)) {
      const path = (entry.fullPath || file.name).replace(/^\/+/, '') || file.name;
      out.push({ file, path });
    }
  }
}

async function walkHandle(handle, prefix, out) {
  if (isHiddenName(handle.name)) return;
  if (handle.kind === 'directory') {
    if (SKIP_DIRS.has(handle.name.toLowerCase())) return;
    try {
      for await (const child of handle.values()) await walkHandle(child, `${prefix}${handle.name}/`, out);
    } catch {
      /* unreadable folder: keep what we have */
    }
  } else {
    const file = await handle.getFile().catch(() => null);
    if (file && isSupported(file)) out.push({ file, path: prefix + file.name });
  }
}

export async function filesFromDataTransfer(dataTransfer) {
  if (!dataTransfer) return [];
  // DataTransfer items are only valid synchronously inside the drop handler,
  // so capture every entry/file before the first await.
  const entries = [];
  const handlePromises = [];
  const loose = [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry) { entries.push(entry); continue; }
    // Grab the plain File now too: it can't be fetched after an await, and the handle may resolve to null.
    const file = item.getAsFile();
    if (typeof item.getAsFileSystemHandle === 'function') {
      let pending;
      try { pending = Promise.resolve(item.getAsFileSystemHandle()); } catch { pending = Promise.resolve(null); }
      handlePromises.push(pending.catch(() => null).then((handle) => ({ handle, file })));
      continue;
    }
    if (file) loose.push(file);
  }
  if (!items.length && dataTransfer.files) loose.push(...Array.from(dataTransfer.files));

  const out = [];
  for (const entry of entries) await walkEntry(entry, out);
  for (const { handle, file } of await Promise.all(handlePromises)) {
    if (handle) await walkHandle(handle, '', out);
    else if (file) loose.push(file);
  }
  for (const file of loose) if (isSupported(file)) out.push({ file, path: file.name });

  // The same file can arrive twice (entry + loose fallback); keep the first.
  const seen = new Set();
  return out.filter(({ path, file }) => {
    const key = `${path}|${file.size}|${file.lastModified}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Shared text helpers

function userError(message) {
  const err = new Error(message);
  err.userMessage = message;
  return err;
}

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
const CJK_END = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]$/;
const CJK_START = /^[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

function normalizeSpace(s) {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufeff\ufffd]/g, '')
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\t]/g, ' ')
    .replace(/[\u200b-\u200d\u2060]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Keeps single newlines (between merged paragraphs / list items), normalises everything else.
function normalizeKeepLines(s) {
  return s.split(/\r\n?|\n/).map(normalizeSpace).filter(Boolean).join('\n');
}

// Size of a text in "words"; CJK characters count individually since they carry no spaces.
function wordCount(s) {
  const words = s.match(/\S+/g);
  let n = words ? words.length : 0;
  const cjk = s.match(CJK);
  if (cjk) n += cjk.length;
  return n;
}

function hasLetters(s) {
  return /\p{L}/u.test(s);
}

function parseDate(value) {
  if (value == null) return null;
  const s = String(value).trim().replace(/^["']|["']$/g, '');
  if (!s) return null;
  let m;
  if ((m = /^(-?\d{1,4})$/.exec(s))) return Date.UTC(Number(m[1]), 0, 1);
  if ((m = /^(\d{4})-(\d{1,2})$/.exec(s))) return Date.UTC(Number(m[1]), Number(m[2]) - 1, 1);
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function stem(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

const KEEP_HYPHEN = new Set(['self', 'well', 'non', 'cross', 'ex', 'all', 'half', 'quasi', 'ill', 'much', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']);

// Joins wrapped lines, removing line-end hyphenation ("experi-" + "ment" → "experiment").
function joinLines(lines) {
  let s = '';
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    if (!s) { s = t; continue; }
    if (s.endsWith('\u00ad')) { s = s.slice(0, -1) + t; continue; }
    const m = /(\p{L}+)[-\u2010]$/u.exec(s);
    if (m && /^\p{Ll}/u.test(t)) {
      s = KEEP_HYPHEN.has(m[1].toLowerCase()) ? s + t : s.slice(0, -1) + t;
    } else if (CJK_END.test(s) && CJK_START.test(t)) {
      s += t;
    } else {
      s += ' ' + t;
    }
  }
  return s.replace(/\u00ad/g, '');
}

async function decodeText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const text = new TextDecoder('utf-8').decode(bytes);
  // Count invalid sequences (U+FFFD) against valid non-ASCII characters. A stray byte in an otherwise
  // UTF-8 file keeps UTF-8; older text files that are mostly Windows-1252 (smart quotes from Word) switch.
  let bad = 0, good = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0xfffd) bad++;
    else if (c > 0x7f) good++;
  }
  if (bad && (good === 0 || bad > good)) return new TextDecoder('windows-1252').decode(bytes);
  return text;
}

// ---------------------------------------------------------------------------------------------
// Sentence splitting and passage packing

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'messrs', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'no', 'nos', 'vs', 'v', 'etc', 'e.g', 'i.e', 'cf', 'viz',
  'fig', 'figs', 'eq', 'eqs', 'ref', 'refs', 'vol', 'vols', 'pp', 'p', 'ch', 'chap', 'sec', 'secs', 'art', 'para', 'ed', 'eds',
  'al', 'approx', 'dept', 'inc', 'ltd', 'co', 'corp', 'gen', 'gov', 'rev', 'hon', 'col', 'capt', 'lt', 'sgt', 'op', 'ibid',
  'esp', 'ca', 'c', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'u.s', 'u.k', 'a.d',
  'b.c', 'ph.d', 'b.a', 'm.a', 'trans', 'repr', 'n.b', 'resp', 'max', 'min', 'est', 'dist', 'univ', 'assn', 'bros',
]);

export function splitSentences(text) {
  const out = [];
  let start = 0;
  const re = /[.!?\u2026]+["'\u201d\u2019\u00bb)\]]*\s+/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const next = text.charAt(end);
    const punct = m[0].trim();
    if (punct[0] === '.' && !punct.includes('!') && !punct.includes('?')) {
      // Word before the period, without leading brackets/quotes.
      // Only the tail matters; slicing from `start` would grow quadratically across many abbreviations.
      const before = text.slice(Math.max(start, m.index - 48), m.index);
      const word = (/(\S+)$/.exec(before)?.[1] || '').replace(/^[("'\u201c\u2018[]+/, '');
      const lower = word.toLowerCase();
      if (ABBREVIATIONS.has(lower) || /^\p{L}$/u.test(word) || /^(\p{L}\.)+\p{L}$/u.test(word)) continue;
      if (/^\d+$/.test(word) && /^\d/.test(next)) continue;
    }
    // A lowercase continuation means the punctuation didn't end the sentence ("etc. and so on").
    if (/\p{Ll}/u.test(next)) continue;
    out.push(text.slice(start, end).trim());
    start = end;
  }
  if (start < text.length) out.push(text.slice(start).trim());
  // CJK full stops carry no following space.
  const final = [];
  for (const s of out) {
    if (/[\u3002\uff01\uff1f]/.test(s)) final.push(...s.split(/(?<=[\u3002\uff01\uff1f])/).map((x) => x.trim()).filter(Boolean));
    else if (s) final.push(s);
  }
  return final;
}

// Breaks one over-long sentence into units of at most `max` words: clauses first, then commas, then hard cuts.
function splitLongSentence(sentence, max) {
  const n = wordCount(sentence);
  if (n <= max) return [{ text: sentence, n }];
  // ASCII separators need a following space ("3,000" stays whole); fullwidth CJK ones carry none.
  for (const sep of [/(?<=[;:\u2014])\s+|(?<=[\uff1b\uff1a\u3001])\s*/, /(?<=,)\s+|(?<=\uff0c)\s*/]) {
    const parts = sentence.split(sep).filter(Boolean);
    if (parts.length < 2) continue;
    const units = parts.map((t) => ({ text: t, n: wordCount(t) }));
    if (units.every((u) => u.n <= max)) return pack(units, max, ' ').map((t) => ({ text: t, n: wordCount(t) }));
    // Some clause is still too long: recurse on that clause only.
    return units.flatMap((u) => (u.n <= max ? [u] : splitLongSentence(u.text, max)));
  }
  // No usable punctuation: cut by words (or by characters for unspaced CJK).
  const words = sentence.split(/\s+/);
  const out = [];
  // Many more counted words than spaces means mostly unspaced CJK: cut by characters.
  if (words.length > 1 && n <= words.length * 1.5) {
    const pieces = Math.ceil(words.length / max);
    const size = Math.ceil(words.length / pieces);
    for (let i = 0; i < words.length; i += size) {
      const t = words.slice(i, i + size).join(' ');
      out.push({ text: t, n: wordCount(t) });
    }
  } else if (words.length > 1) {
    // Mixed CJK and spaced words: grow each piece until it would pass `max`.
    let cur = '';
    for (const ch of Array.from(sentence)) {
      const next = cur + ch;
      if (cur.trim() && wordCount(next) > max) { const t = cur.trim(); out.push({ text: t, n: wordCount(t) }); cur = ch; }
      else cur = next;
    }
    const t = cur.trim();
    if (t) out.push({ text: t, n: wordCount(t) });
  } else {
    const chars = Array.from(sentence);
    const pieces = Math.ceil(n / max);
    const size = Math.ceil(chars.length / pieces);
    for (let i = 0; i < chars.length; i += size) {
      const t = chars.slice(i, i + size).join('');
      out.push({ text: t, n: wordCount(t) });
    }
  }
  return out;
}

// Groups units (each ≤ max) into near-equal pieces of ≤ max words, cutting only between units.
function pack(units, max, joiner) {
  const pieces = [];
  let remaining = units.reduce((a, u) => a + u.n, 0);
  let i = 0;
  while (i < units.length) {
    const left = Math.max(1, Math.ceil(remaining / max));
    const target = remaining / left;
    const cur = [units[i].text];
    let n = units[i].n;
    i++;
    while (i < units.length) {
      const next = n + units[i].n;
      if (next > max) break;
      // Take the unit if it keeps us under target, or overshoots by less than we'd undershoot.
      if (next <= target || next - target < target - n) {
        cur.push(units[i].text);
        n = next;
        i++;
      } else break;
    }
    pieces.push(cur.join(joiner));
    remaining -= n;
  }
  return pieces;
}

function splitLongParagraph(text) {
  const units = [];
  // Respect existing line breaks (list items) as natural cut points.
  for (const line of text.split('\n')) {
    for (const s of splitSentences(line)) units.push(...splitLongSentence(s, MAX_PIECE));
    if (units.length) units[units.length - 1].lineEnd = true;
  }
  // Join units within a line with a space, across lines with a newline.
  const pieces = [];
  let remaining = units.reduce((a, u) => a + u.n, 0);
  let i = 0;
  while (i < units.length) {
    const left = Math.max(1, Math.ceil(remaining / MAX_PIECE));
    const target = remaining / left;
    let s = units[i].text;
    let n = units[i].n;
    let lineEnd = units[i].lineEnd;
    i++;
    while (i < units.length) {
      const next = n + units[i].n;
      if (next > MAX_PIECE) break;
      if (next <= target || next - target < target - n) {
        s += (lineEnd ? '\n' : ' ') + units[i].text;
        n = next;
        lineEnd = units[i].lineEnd;
        i++;
      } else break;
    }
    pieces.push({ text: s, n });
    remaining -= n;
  }
  return pieces;
}

function isMeaningful(text, n) {
  return n >= MIN_WORDS && hasLetters(text);
}

/**
 * Turns extracted blocks into passages of roughly 40–200 words.
 * Headings set `heading` and are not passages themselves. Tiny paragraphs merge with neighbours
 * under the same heading and page; long ones split at sentence boundaries into near-equal pieces.
 */
export function splitIntoPassages(blocks) {
  const out = [];
  let heading = '';
  let pending = null; // { parts: string[], n, page, heading }

  const flush = () => {
    if (pending) {
      const text = pending.parts.join('\n');
      if (isMeaningful(text, pending.n)) out.push({ page: pending.page, heading: pending.heading, text });
    }
    pending = null;
  };

  for (const block of blocks || []) {
    if (!block || typeof block.text !== 'string') continue;
    const page = block.page ?? null;
    if (block.kind === 'heading') {
      const h = normalizeSpace(block.text);
      if (!h) continue;
      flush();
      heading = h.length > 160 ? `${h.slice(0, 157).trimEnd()}...` : h;
      continue;
    }
    const text = normalizeKeepLines(block.text);
    if (!text || !hasLetters(text)) continue;
    const n = wordCount(text);

    const samePlace = pending && pending.page === page && pending.heading === heading;
    if (pending && !samePlace) flush();

    if (n > MAX_PASSAGE) {
      const pieces = splitLongParagraph(text);
      // A short lead-in ("To the People of the State of New York:") rides along with the first piece.
      if (pending && pending.n + pieces[0].n <= MAX_PASSAGE) {
        pieces[0] = { text: `${pending.parts.join('\n')}\n${pieces[0].text}`, n: pending.n + pieces[0].n };
        pending = null;
      } else flush();
      for (let k = 0; k < pieces.length - 1; k++) out.push({ page, heading, text: pieces[k].text });
      const last = pieces[pieces.length - 1];
      pending = { parts: [last.text], n: last.n, page, heading };
      continue;
    }

    if (!pending) {
      pending = { parts: [text], n, page, heading };
    } else if (n < MIN_WORDS) {
      // A fragment of 1–3 words (a signature, a stray label) only leads into what follows; never trails.
      flush();
      pending = { parts: [text], n, page, heading };
    } else if ((pending.n < TINY || n < TINY) && pending.n + n <= MAX_PASSAGE) {
      pending.parts.push(text);
      pending.n += n;
    } else {
      flush();
      pending = { parts: [text], n, page, heading };
    }
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// Markdown

function parseFrontmatter(src) {
  const m = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { meta: {}, body: src };
  const meta = {};
  let lastKey = null, keys = 0;
  let block = null; // a YAML block scalar ("title: >-" then indented lines)
  const endBlock = () => {
    if (block) meta[block.key] = block.lines.join(block.fold ? ' ' : '\n').trim();
    block = null;
  };
  for (const line of m[1].split(/\r?\n/)) {
    if (block && (/^\s+\S/.test(line) || !line.trim())) { if (line.trim()) block.lines.push(line.trim()); continue; }
    endBlock();
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (kv) {
      keys++;
      lastKey = kv[1].toLowerCase();
      const value = kv[2].trim();
      if (/^[|>][-+]?\d*$/.test(value)) { block = { key: lastKey, fold: value[0] === '>', lines: [] }; meta[lastKey] = ''; continue; }
      meta[lastKey] = value.replace(/^["']|["']$/g, '');
    } else if (lastKey && /^\s*-\s+/.test(line) && !meta[lastKey]) {
      // First item of a YAML list ("author:\n  - Name").
      meta[lastKey] = line.replace(/^\s*-\s+/, '').trim().replace(/^["']|["']$/g, '');
    } else if (line.trim() && !/^\s*-(\s|$)/.test(line) && !/^\s+\S/.test(line) && !/^\s*#/.test(line)) {
      // Prose, not YAML: the opening "---" was a thematic break.
      return { meta: {}, body: src };
    }
  }
  endBlock();
  if (!keys) return { meta: {}, body: src };
  return { meta, body: src.slice(m[0].length) };
}

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', copy: '\u00a9' };
function decodeHtmlEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return HTML_ENTITIES[e] ?? m;
  });
}

// Strips inline Markdown syntax, leaving readable text.
function stripInline(s) {
  return normalizeSpace(decodeHtmlEntities(
    s
      // Protect backslash escapes from the emphasis rules below.
      .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, (m, c) => String.fromCharCode(0xe000 + c.charCodeAt(0)))
      .replace(/`+([^`]*?)`+/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, '$1')
      .replace(/\[\^[^\]]+\]/g, '')
      .replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
      .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
      .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1$2')
      .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?![\w_])/g, '$1$2')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
      .replace(/[\ue000-\ue07f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xe000)),
  ));
}

function parseMarkdown(src) {
  const { meta, body } = parseFrontmatter(src);
  const lines = body.replace(/<!--[\s\S]*?-->/g, '').split(/\r\n?|\n/);
  const blocks = [];
  let firstH1 = '';
  let para = [];
  let list = null; // array of item strings
  let listGap = false; // saw a blank line inside the current list
  let listIsTable = false; // the grouped block holds table rows rather than list items
  let fence = null; // { marker, lines }

  const flushPara = () => {
    if (para.length) {
      const text = stripInline(para.join(' '));
      if (text) blocks.push({ kind: 'text', text, page: null });
    }
    para = [];
  };
  const flushList = () => {
    if (list && list.length) {
      const items = list.map(stripInline).filter(Boolean);
      if (items.length) blocks.push({ kind: 'text', text: items.join('\n'), page: null });
    }
    list = null;
    listGap = false;
  };
  const flushAll = () => { flushPara(); flushList(); };
  const addHeading = (raw, level) => {
    const text = stripInline(raw);
    if (!text) return;
    if (level === 1 && !firstH1) firstH1 = text;
    blocks.push({ kind: 'heading', text, page: null });
  };

  for (let idx = 0; idx < lines.length; idx++) {
    let line = lines[idx];

    if (fence) {
      if (new RegExp(`^\\s{0,3}${fence.marker[0] === '`' ? '`' : '~'}{${fence.marker.length},}\\s*$`).test(line)) {
        const code = normalizeSpace(fence.lines.join(' '));
        // Code is kept as text, but tiny snippets add nothing to a map of ideas.
        if (wordCount(code) >= 8) blocks.push({ kind: 'text', text: code, page: null });
        fence = null;
      } else fence.lines.push(line);
      continue;
    }

    // Blockquotes: read the quoted content as ordinary lines.
    while (/^\s{0,3}>/.test(line)) line = line.replace(/^\s{0,3}>\s?/, '');

    if (!line.trim()) {
      flushPara();
      if (list) listGap = true;
      continue;
    }

    // A backtick fence's info string can't hold a backtick ("```foo``` is ..." is inline code).
    const fenceOpen = /^\s{0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(line);
    if (fenceOpen) { flushAll(); fence = { marker: fenceOpen[1] || fenceOpen[2], lines: [] }; continue; }

    const atx = /^\s{0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/.exec(line);
    if (atx) { flushAll(); addHeading(atx[2] || '', atx[1].length); continue; }

    // Setext heading underline directly after a one- or two-line paragraph.
    if (/^\s{0,3}(=+|-+)\s*$/.test(line) && para.length > 0 && para.length <= 2 && !list) {
      const level = line.trim()[0] === '=' ? 1 : 2;
      const raw = para.join(' ');
      para = [];
      addHeading(raw, level);
      continue;
    }

    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flushAll(); continue; }

    if (/^\s{0,3}\[[^\]^]+\]:\s*\S+/.test(line)) continue; // link reference definition
    const footnote = /^\s{0,3}\[\^[^\]]+\]:\s*(.*)$/.exec(line);
    if (footnote) { flushAll(); para.push(footnote[1]); continue; }

    // Tables: each row becomes a line of a grouped block; separator rows are dropped.
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)) continue;
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara();
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).filter(Boolean);
      if (list && !listIsTable) flushList();
      if (!list) { list = []; listIsTable = true; }
      list.push(cells.join(', '));
      continue;
    }

    const item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    if (item) {
      flushPara();
      if (list && listIsTable) flushList();
      if (!list) { list = []; listIsTable = false; }
      list.push(item[3].replace(/^\[[ xX]\]\s+/, ''));
      listGap = false;
      continue;
    }

    if (list && listIsTable) flushList();
    if (list) {
      // Lazy or indented continuation of the last item; after a blank line only indented text continues it.
      if (!listGap || /^\s{2,}/.test(line)) {
        list[list.length - 1] += ' ' + line.trim();
        listGap = false;
        continue;
      }
      flushList();
    }

    para.push(line.trim());
  }
  if (fence) {
    const code = normalizeSpace(fence.lines.join(' '));
    if (wordCount(code) >= 8) blocks.push({ kind: 'text', text: code, page: null });
  }
  flushAll();

  return {
    title: stripInline(meta.title || '') || firstH1,
    author: stripInline(meta.author || meta.authors || meta.creator || ''),
    date: parseDate(meta.date || meta.created || meta.published || null),
    blocks,
  };
}

// ---------------------------------------------------------------------------------------------
// Plain text

function isTextHeading(line) {
  const t = line.trim();
  if (!t || t.length > 80 || /[.,;:!?]$/.test(t)) return false;
  const words = t.split(/\s+/).length;
  if (words > 10 || !/\p{L}.*\p{L}/u.test(t)) return false;
  const letters = t.replace(/[^\p{L}]/gu, '');
  const allCaps = letters.length >= 2 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
  const numbered = /^(\d+(\.\d+)*\.?|[IVXLC]+\.|§\s*\d+)\s+\p{Lu}/u.test(t) || /^(chapter|part|section|book|appendix)\s+[\dIVXLCivxlc]+\b/i.test(t);
  return allCaps || numbered;
}

function parsePlainText(src) {
  const lines = src.replace(/\f/g, '\n\n').split(/\r\n?|\n/);
  const nonBlank = lines.filter((l) => l.trim()).length;
  const blank = lines.length - nonBlank;
  const blocks = [];
  if (!nonBlank) return { blocks };

  const lengths = lines.filter((l) => l.trim()).map((l) => l.trim().length).sort((a, b) => a - b);
  const typical = lengths[Math.floor(lengths.length * 0.8)] || 80;
  const unwrapped = typical > 300; // one paragraph per line, no hard wrapping
  const indentCommon = lines.filter((l) => /^\s{2,}\S/.test(l)).length > nonBlank * 0.5;

  const pushPara = (group) => {
    if (!group.length) return;
    blocks.push({ kind: 'text', text: joinLines(group), page: null });
  };

  // Splits a run of consecutive non-blank lines into paragraphs using indentation / short-line cues.
  const splitRun = (run, allowHeadings) => {
    let group = [];
    for (let i = 0; i < run.length; i++) {
      const line = run[i];
      const t = line.trim();
      if (unwrapped) { pushPara([t]); continue; }
      if (allowHeadings && isTextHeading(t) && t.length < typical * 0.7) {
        const prev = i > 0 ? run[i - 1].trim() : '';
        const prevEnds = !prev || /[.!?:"\u201d)]$/.test(prev) || prev.length < typical * 0.7;
        if (prevEnds) {
          pushPara(group);
          group = [];
          blocks.push({ kind: 'heading', text: t, page: null });
          continue;
        }
      }
      const indented = !indentCommon && /^(\s{2,}|\t)\S/.test(line);
      if (group.length && indented) { pushPara(group); group = []; }
      group.push(t);
      const ends = /[.!?"\u201d\u2019)]$/.test(t);
      const short = t.length < typical * 0.7;
      const next = run[i + 1];
      if (ends && short && next !== undefined && !/^\p{Ll}/u.test(next.trim())) { pushPara(group); group = []; }
    }
    pushPara(group);
  };

  const hardWrappedNoBlanks = nonBlank > 30 && blank < nonBlank * 0.05;
  if (hardWrappedNoBlanks) {
    splitRun(lines.filter((l) => l.trim()), true);
    return { blocks };
  }

  // Normal case: paragraphs separated by blank lines.
  let run = [];
  const flushRun = (followedByBlank) => {
    if (!run.length) return;
    if (run.length === 1 && followedByBlank && isTextHeading(run[0])) {
      blocks.push({ kind: 'heading', text: run[0].trim(), page: null });
    } else if (unwrapped) {
      for (const l of run) pushPara([l.trim()]);
    } else {
      // Inside a blank-separated block, only indentation starts a new paragraph.
      let group = [];
      for (const line of run) {
        if (group.length && !indentCommon && /^(\s{2,}|\t)\S/.test(line)) { pushPara(group); group = []; }
        group.push(line.trim());
      }
      pushPara(group);
    }
    run = [];
  };
  for (const line of lines) {
    if (line.trim()) run.push(line);
    else flushRun(true);
  }
  flushRun(true);
  return { blocks };
}

// ---------------------------------------------------------------------------------------------
// PDF

let pdfjsPromise = null;
let pdfWorker = null;

async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdfjs/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
}

function cleanPdfTitle(t) {
  const s = normalizeSpace(t || '');
  if (s.length < 3) return '';
  if (/^(untitled|microsoft (word|powerpoint)|document\d*|slide \d+|title|new document|layout \d+)\b/i.test(s)) return '';
  if (/\.(docx?|pdf|tex|indd|dvi|ps|rtf|pages|odt|qxd|eps)$/i.test(s)) return '';
  if (/^[\w-]+$/.test(s) && /[_\d]/.test(s) && !/\s/.test(s)) return ''; // "paper_v3_final", "1234567"
  return s;
}

// Rotates a point so text with angle `deg` reads left-to-right with y up.
function rotatePoint(x, y, deg) {
  switch (deg) {
    case 90: return [y, -x];
    case 180: return [-x, -y];
    case 270: return [-y, x];
    default: return [x, y];
  }
}

// Builds lines from one page's text items, in content-stream order (which follows columns in most PDFs).
function buildPageLines(items, view) {
  // Dominant text direction, weighted by characters, so pages typeset sideways still read.
  const dirChars = [0, 0, 0, 0];
  for (const it of items) {
    if (!it.str) continue;
    const [a, b] = it.transform;
    const deg = ((Math.round(Math.atan2(b, a) / (Math.PI / 2)) % 4) + 4) % 4;
    dirChars[deg] += it.str.length;
  }
  let dir = 0;
  for (let d = 1; d < 4; d++) if (dirChars[d] > dirChars[dir]) dir = d;
  const deg = dir * 90;

  // Page box in the rotated frame, for header/footer bands.
  const corners = [[view[0], view[1]], [view[2], view[1]], [view[0], view[3]], [view[2], view[3]]].map(([x, y]) => rotatePoint(x, y, deg));
  const box = {
    x0: Math.min(...corners.map((c) => c[0])), x1: Math.max(...corners.map((c) => c[0])),
    y0: Math.min(...corners.map((c) => c[1])), y1: Math.max(...corners.map((c) => c[1])),
  };

  const lines = [];
  let line = null;
  let pendingSpace = false;
  let rawChars = 0;

  const finish = () => {
    if (line) {
      const text = normalizeSpace(line.text.normalize('NFKC')).replace(/(\s?\.){4,}\s*\d*\s*$/, '').replace(/(\.\s?){5,}/g, ' ').trim();
      if (text) lines.push({ text, x0: line.x0, x1: line.x1, y: line.y, size: line.sizeSum / Math.max(1, line.chars) });
    }
    line = null;
    pendingSpace = false;
  };

  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    rawChars += it.str.replace(/\s/g, '').length;
    if (!it.str) { if (it.hasEOL) pendingSpace = true; continue; }
    const [a, b, c, d, e, f] = it.transform;
    const itDeg = ((Math.round(Math.atan2(b, a) / (Math.PI / 2)) % 4) + 4) % 4;
    if (itDeg !== dir) continue; // margin stamps and rotated labels (e.g. arXiv sidebars)
    const [x, y] = rotatePoint(e, f, deg);
    const size = Math.hypot(c, d) || it.height || Math.hypot(a, b) || 10;
    const width = it.width || 0;
    if (!it.str.trim()) { pendingSpace = true; continue; }

    if (line) {
      const ref = Math.max(line.size, size);
      const dy = y - line.y;
      const sameRow = Math.abs(dy) <= 0.5 * ref;
      const raisedSmall = size < 0.8 * line.size && dy > 0 && dy < 0.75 * line.size;
      // A gap much wider than a word space is a column gutter: start a new line so reorderRowColumns can
      // see side-by-side columns. Numbers keep the wider allowance so table rows stay together.
      const reach = /^[\s\d.,%$()+\-\u2212]+$/.test(it.str) ? 4 : 1.5;
      const forward = x >= line.x1 - 0.6 * ref && x - line.x1 < reach * ref;
      if ((sameRow || raisedSmall) && forward) {
        // Superscript footnote markers ("word¹") would pollute the text; drop them.
        if (raisedSmall && !sameRow && /^[\d*\u2020\u2021\u00a7,\s]+$/.test(it.str)) { line.x1 = Math.max(line.x1, x + width); continue; }
        if (raisedSmall && sameRow && size < 0.75 * line.size && dy > 0.2 * line.size && /^[\d*\u2020\u2021,]+$/.test(it.str.trim())) {
          line.x1 = Math.max(line.x1, x + width);
          continue;
        }
        const gap = x - line.x1;
        if ((pendingSpace || gap > 0.15 * ref) && !line.text.endsWith(' ') && !it.str.startsWith(' ')) line.text += ' ';
        line.text += it.str;
        line.x1 = Math.max(line.x1, x + width);
        line.sizeSum += size * it.str.length;
        line.chars += it.str.length;
        if (size > line.size) { line.size = size; line.y = y; }
        pendingSpace = false;
        continue;
      }
      finish();
    }
    line = { text: it.str, x0: x, x1: x + width, y, size, sizeSum: size * it.str.length, chars: it.str.length };
    pendingSpace = false;
  }
  finish();

  return { lines: reorderRowColumns(lines, box), box, rawChars };
}

// Some PDFs emit two-column text row by row (left, right, left, right...). Detect that and read column by column.
function reorderRowColumns(lines, box) {
  if (lines.length < 12) return lines;
  let siblings = 0;
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i - 1], l = lines[i];
    if (Math.abs(p.y - l.y) < 0.3 * l.size && (l.x0 > p.x1 || p.x0 > l.x1)) siblings++;
  }
  if (siblings < lines.length * 0.3) return lines;

  const width = box.x1 - box.x0;
  let best = null;
  for (let s = 0.3; s <= 0.7001; s += 0.02) {
    const x = box.x0 + width * s;
    let crossing = 0;
    for (const l of lines) if (l.x0 < x && l.x1 > x) crossing++;
    if (!best || crossing < best.crossing) best = { x, crossing };
  }
  if (!best || best.crossing > lines.length * 0.1) return lines;

  const sorted = [...lines].sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const out = [];
  let left = [], right = [];
  const flushBand = () => { out.push(...left, ...right); left = []; right = []; };
  for (const l of sorted) {
    if (l.x0 < best.x && l.x1 > best.x) { flushBand(); out.push(l); }
    else if (l.x1 <= best.x) left.push(l);
    else right.push(l);
  }
  flushBand();
  return out;
}

function median(arr) {
  if (!arr.length) return NaN;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const TERMINAL = /[.!?:"\u201d\u2019)\]]$/;
const BARE_PAGE_NUMBER = /^(page\s*)?([\divxlcIVXLC]{1,6}|\d+\s*(of|\/)\s*\d+|[-\u2013\u2014]\s*\d+\s*[-\u2013\u2014])$/i;

function headerKey(text) {
  return text.toLowerCase().replace(/\d+/g, '#').replace(/[^\p{L}#]+/gu, ' ').trim();
}

async function extractPdf(file, onProgress) {
  const lib = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  // One shared pdf.js worker for every file; start a fresh one if it died.
  if (pdfWorker?.destroyed) pdfWorker = null;
  if (!pdfWorker) {
    try { pdfWorker = new lib.PDFWorker({ name: 'corpus-pdf' }); } catch { pdfWorker = null; }
  }
  const task = lib.getDocument({
    data,
    cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href,
    cMapPacked: true,
    isEvalSupported: false,
    disableFontFace: true,
    stopAtErrors: false,
    // Text only: don't spin up pdf.js's OffscreenCanvas rendering worker for every document.
    disableWorkerRendering: true,
    verbosity: lib.VerbosityLevel ? lib.VerbosityLevel.ERRORS : 0,
    ...(pdfWorker ? { worker: pdfWorker } : {}),
  });

  let pdf;
  try {
    pdf = await task.promise;
  } catch (err) {
    // destroy() re-throws the load failure; swallow it so it isn't an unhandled rejection.
    Promise.resolve(task.destroy?.()).catch(() => {});
    if (err && err.name === 'PasswordException') throw userError('This PDF is password-protected.');
    if (err && err.name === 'InvalidPDFException') throw userError("This file isn't a readable PDF. It may be damaged.");
    throw err;
  }

  try {
    const numPages = pdf.numPages;
    let info = {};
    try { info = (await pdf.getMetadata())?.info || {}; } catch { /* metadata is optional */ }

    const pages = [];
    let rawChars = 0, failedPages = 0, textPages = 0, bare = 0;
    for (let p = 1; p <= numPages; p++) {
      let page;
      try {
        page = await pdf.getPage(p);
        const content = await page.getTextContent({ disableNormalization: false });
        const built = buildPageLines(content.items, page.view);
        rawChars += built.rawChars;
        if (built.rawChars >= 20) textPages++;
        if (built.rawChars < 25) bare++;
        pages.push({ number: p, lines: built.lines, box: built.box });
      } catch {
        failedPages++;
        pages.push({ number: p, lines: [], box: { x0: 0, x1: 612, y0: 0, y1: 792 } });
      } finally {
        page?.cleanup?.();
      }
      onProgress?.(p / numPages);
    }

    let date = null;
    if (info.CreationDate && lib.PDFDateString) {
      try {
        const d = lib.PDFDateString.toDateObject(info.CreationDate);
        if (d && Number.isFinite(d.getTime())) date = d.getTime();
      } catch { /* malformed date: fall back to the file's mtime */ }
    }
    const meta = { title: cleanPdfTitle(info.Title), author: normalizeSpace(info.Author || ''), date, pages: numPages };

    // Pages that threw are not scans: if (nearly) all of them failed, the file itself is the problem.
    if (numPages > 0 && failedPages > 0 && failedPages >= 0.8 * numPages) throw userError("This PDF couldn't be read. It may be damaged or too large.");
    // A scan only when (almost) no page carries text; a few text pages in a scanned book are still read.
    if (numPages > 0 && (textPages === 0 || (rawChars < 200 && rawChars / numPages < 25))) return { ...meta, scan: true, blocks: [] };

    const notes = [];
    if (bare >= 0.2 * numPages) notes.push(`${bare} of ${numPages} pages appear to be scanned images and were skipped.`);
    if (failedPages) notes.push(failedPages === 1 ? "1 page couldn't be read." : `${failedPages} pages couldn't be read.`);
    // pdfBlocks may fill in meta.title (the largest heading on page 1), so build the blocks before copying meta.
    const blocks = pdfBlocks(pages, meta);
    return { ...meta, blocks, note: notes.join(' ') };
  } finally {
    Promise.resolve(pdf.destroy?.()).catch(() => {});
  }
}

// Turns positioned lines into heading/text blocks: drops running heads, rebuilds paragraphs, dehyphenates.
function pdfBlocks(pages, meta) {
  // Body font size: the size carrying the most characters.
  const sizeHist = new Map();
  for (const pg of pages) for (const l of pg.lines) {
    const k = Math.round(l.size * 2) / 2;
    sizeHist.set(k, (sizeHist.get(k) || 0) + l.text.length);
  }
  let body = 10, bestChars = -1;
  for (const [k, v] of sizeHist) if (v > bestChars) { bestChars = v; body = k; }

  // Running headers and footers: short lines in the outer bands that repeat across pages.
  const nPages = pages.length;
  const candidateIdx = pages.map((pg) => {
    const h = pg.box.y1 - pg.box.y0 || 792;
    const byY = pg.lines.map((l, i) => i).sort((a, b) => pg.lines[b].y - pg.lines[a].y);
    const picks = new Set([...byY.slice(0, 3), ...byY.slice(-3)]);
    return [...picks].filter((i) => {
      const l = pg.lines[i];
      return l.text.length < 120 && (l.y > pg.box.y1 - 0.13 * h || l.y < pg.box.y0 + 0.13 * h);
    });
  });
  const keyPages = new Map();
  pages.forEach((pg, p) => {
    const keys = new Set(candidateIdx[p].map((i) => headerKey(pg.lines[i].text)).filter(Boolean));
    for (const k of keys) keyPages.set(k, (keyPages.get(k) || 0) + 1);
  });
  const repeatThreshold = Math.max(2, Math.ceil(nPages * 0.4));
  const drop = pages.map((pg, p) => {
    const set = new Set();
    for (const i of candidateIdx[p]) {
      const t = pg.lines[i].text;
      const k = headerKey(t);
      if (BARE_PAGE_NUMBER.test(t.trim())) set.add(i);
      else if (nPages >= 3 && k && keyPages.get(k) >= repeatThreshold) set.add(i);
    }
    return set;
  });

  // Typical baseline-to-baseline distance for body text, as a multiple of font size.
  const ratios = [];
  for (const pg of pages) {
    for (let i = 1; i < pg.lines.length; i++) {
      const a = pg.lines[i - 1], b = pg.lines[i];
      if (Math.abs(a.size - body) > body * 0.1 || Math.abs(b.size - body) > body * 0.1) continue;
      const dist = a.y - b.y;
      if (dist > 0.5 * b.size && dist < 3 * b.size) ratios.push(dist / b.size);
    }
  }
  const leading = Number.isFinite(median(ratios)) ? median(ratios) : 1.2;

  const blocks = [];
  let cur = null; // { lines: [], page, size, left }
  let colRight = -Infinity;

  const isHeadingPara = (para) => {
    const text = joinLines(para.lines.map((l) => l.text));
    const words = wordCount(text);
    if (!hasLetters(text) || words > 20 || para.lines.length > 3) return false;
    if (para.size >= body * 1.15 && words >= 1 && !/^[\d\s.,]+$/.test(text)) return true;
    if (para.lines.length === 1 && words <= 10 && para.size >= body * 0.95 && !/[.,;]$/.test(text)) {
      if (/^((\d+(\.\d+)*\.?)|([IVXLC]+\.)|(§\s*\d+))\s+\p{Lu}/u.test(text)) return true;
      if (/^(chapter|part|section|appendix|book)\s+[\dIVXLC]+\b/i.test(text)) return true;
      const letters = text.replace(/[^\p{L}]/gu, '');
      if (letters.length >= 4 && words <= 6 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return true;
    }
    return false;
  };

  const finish = () => {
    if (!cur || !cur.lines.length) { cur = null; return; }
    const text = joinLines(cur.lines.map((l) => l.text));
    if (text) blocks.push({ kind: isHeadingPara(cur) ? 'heading' : 'text', text, page: cur.page, size: cur.size });
    cur = null;
  };

  const start = (l, page) => {
    cur = { lines: [l], page, size: l.size, left: l.x0 };
    colRight = Math.max(colRight, l.x1);
  };

  for (const pg of pages) {
    let prev = null; // previous kept line on this page
    colRight = -Infinity;
    for (let i = 0; i < pg.lines.length; i++) {
      if (drop[pg.number - 1].has(i)) continue;
      const l = pg.lines[i];
      const sizeMismatch = cur && (Math.max(l.size, cur.size) / Math.max(0.1, Math.min(l.size, cur.size)) > 1.12);

      if (!cur) { start(l, pg.number); prev = l; continue; }

      const last = cur.lines[cur.lines.length - 1];
      const newColumn = prev && l.y > prev.y + 0.5 * l.size;
      if (!prev || newColumn) {
        // Page or column boundary: continue the paragraph only when the text clearly runs on.
        if (newColumn) colRight = -Infinity;
        const runsOn = !sizeMismatch && !TERMINAL.test(last.text) && (/^[\p{Ll}\d,;(]/u.test(l.text) || /[-\u00ad,;]$/.test(last.text) || /\p{Ll}$/u.test(last.text));
        if (runsOn) { cur.lines.push(l); colRight = Math.max(colRight, l.x1); }
        else { finish(); start(l, pg.number); }
        prev = l;
        continue;
      }

      const dist = prev.y - l.y;
      const bigGap = dist > l.size * leading * 1.45;
      const left = Math.min(cur.left, prev.x0);
      const indent = l.x0 - left > 0.8 * l.size && l.x0 - left < 8 * l.size && prev.x0 <= left + 0.3 * l.size;
      const shortEnd = TERMINAL.test(prev.text) && colRight - left > 15 * l.size && prev.x1 < colRight - 2.5 * l.size;

      if (sizeMismatch || bigGap || indent || shortEnd) {
        finish();
        start(l, pg.number);
      } else {
        cur.lines.push(l);
        cur.left = Math.min(cur.left, l.x0);
        colRight = Math.max(colRight, l.x1);
      }
      prev = l;
    }
  }
  finish();

  // Merge consecutive heading blocks of the same size (multi-line titles split by a gap).
  const merged = [];
  for (const b of blocks) {
    const p = merged[merged.length - 1];
    if (p && p.kind === 'heading' && b.kind === 'heading' && p.page === b.page && Math.abs(p.size - b.size) < 0.5 && wordCount(p.text) + wordCount(b.text) <= 24) {
      p.text = `${p.text} ${b.text}`;
    } else merged.push({ ...b });
  }

  // Title fallback: the largest heading on the first page.
  if (!meta.title) {
    let best = null;
    for (const b of merged) {
      if (b.page !== merged[0]?.page) break;
      if (b.kind === 'heading' && b.size >= body * 1.3 && (!best || b.size > best.size)) best = b;
    }
    if (best) meta.title = best.text.length > 160 ? `${best.text.slice(0, 157).trimEnd()}...` : best.text;
  }

  return merged.map(({ kind, text, page }) => ({ kind, text, page }));
}

// ---------------------------------------------------------------------------------------------
// Document ids and the public entry point

function fnv1a64Hex(str) {
  // Fallback when crypto.subtle is unavailable (insecure context): two 32-bit FNV-1a lanes.
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    h2 ^= h2 >>> 13;
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

async function documentId(path, size, mtime) {
  const key = `${path}|${size}|${mtime}`;
  if (globalThis.crypto?.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
      return Array.from(new Uint8Array(digest).subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch { /* fall through */ }
  }
  return fnv1a64Hex(key);
}

/**
 * Extracts and splits one file. Never throws for a bad file: returns status 'error' with a note.
 * onProgress(fraction 0..1) is called as pages are read (PDF) and at completion (all types).
 */
export async function extractFile(file, path, { onProgress } = {}) {
  const name = file.name || String(path || 'untitled');
  path = path || name;
  const type = typeOf(file) || 'txt';
  const mtime = Number.isFinite(file.lastModified) ? file.lastModified : Date.now();
  const doc = {
    id: await documentId(path, file.size, mtime),
    name,
    path,
    type,
    size: file.size,
    mtime,
    date: mtime,
    title: stem(name),
    author: '',
    pages: null,
    status: 'ok',
    note: '',
    passageCount: 0,
    addedAt: Date.now(),
  };

  const report = (f) => { try { onProgress?.(Math.max(0, Math.min(1, f))); } catch { /* caller's problem */ } };
  let passages = [];

  try {
    if (!file.size) {
      doc.status = 'empty';
      doc.note = 'This file is empty.';
      report(1);
      return { doc, passages };
    }

    let result;
    if (type === 'pdf') result = await extractPdf(file, (f) => report(f * 0.98));
    else if (type === 'docx') result = await extractDocx(await file.arrayBuffer());
    else if (type === 'md') result = parseMarkdown(await decodeText(file));
    else result = parsePlainText(await decodeText(file));

    if (result.title) doc.title = result.title;
    if (result.author) doc.author = result.author;
    if (result.note) doc.note = result.note;
    if (Number.isFinite(result.date)) doc.date = result.date;
    if (type === 'pdf') doc.pages = result.pages ?? null;

    if (result.scan) {
      doc.status = 'scan';
      doc.note = SCAN_NOTE;
    } else {
      passages = splitIntoPassages(result.blocks).map((p, i) => ({ page: p.page, heading: p.heading, text: p.text, i }));
      if (!passages.length) {
        doc.status = 'empty';
        doc.note = EMPTY_NOTE;
      }
    }
  } catch (err) {
    passages = [];
    doc.status = 'error';
    doc.note = err?.userMessage || `This file couldn't be read${err?.message ? ` (${err.message})` : ''}. It may be damaged or in an unusual format.`;
  }

  doc.passageCount = passages.length;
  report(1);
  return { doc, passages };
}
