// Tiny .docx reader: a minimal zip reader (stored + deflate via DecompressionStream)
// and a streaming-style WordprocessingML scanner. Regex-based rather than DOMParser
// so it also works inside a Web Worker, and so large documents don't build a DOM.

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

function userError(message) {
  const err = new Error(message);
  err.userMessage = message;
  return err;
}

/**
 * Reads the central directory of a zip archive.
 * Returns { names, has(name), bytes(name): Promise<Uint8Array>, text(name): Promise<string> }.
 */
export function readZip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // OLE compound file: encrypted Office documents and legacy .doc files look like this.
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw userError('This Word document is password-protected or in the old .doc format. Save it as an unprotected .docx and add it again.');
  }
  if (bytes.length < 22 || view.getUint32(0, true) !== SIG_LOCAL) {
    throw userError("This file isn't a readable .docx. It may be damaged.");
  }

  // The end-of-central-directory record sits in the last 22 + up to 65535 (comment) bytes.
  let eocd = -1;
  const stop = Math.max(0, bytes.length - 22 - 65535);
  for (let p = bytes.length - 22; p >= stop; p--) {
    if (view.getUint32(p, true) === SIG_EOCD) { eocd = p; break; }
  }
  if (eocd < 0) throw userError("This file isn't a readable .docx. It may be damaged.");

  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || count === 0xffff) {
    throw userError('This .docx is too large to read here (zip64 archives are not supported).');
  }

  const decoder = new TextDecoder('utf-8');
  const entries = new Map();
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== SIG_CENTRAL) {
      throw userError("This file isn't a readable .docx. Its zip directory is damaged.");
    }
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { flags, method, compSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }

  async function entryBytes(name) {
    const e = entries.get(name);
    if (!e) return null;
    if (e.flags & 1) throw userError('This .docx is password-protected.');
    const lp = e.localOffset;
    if (view.getUint32(lp, true) !== SIG_LOCAL) throw userError("This file isn't a readable .docx. It may be damaged.");
    // Sizes come from the central directory: local headers may defer them to a data descriptor.
    const start = lp + 30 + view.getUint16(lp + 26, true) + view.getUint16(lp + 28, true);
    const data = bytes.subarray(start, start + e.compSize);
    if (e.method === 0) return data;
    if (e.method === 8) return inflateRaw(data);
    throw userError('This .docx uses a compression method that cannot be read here.');
  }

  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    bytes: entryBytes,
    async text(name) {
      const b = await entryBytes(name);
      return b ? decoder.decode(b) : null;
    },
  };
}

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') {
    throw userError('This browser cannot unzip .docx files. Try a recent Chrome, Edge, Firefox or Safari.');
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
export function decodeXmlEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e] ?? m;
  });
}

function attr(attrs, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
  return m ? decodeXmlEntities(m[1]) : null;
}

// styleId → { heading: boolean } from word/styles.xml, so localised style ids
// ("Überschrift1", "Titre1") and custom heading styles are recognised by name/outline level.
function parseStyles(xml) {
  const styles = new Map();
  if (!xml) return styles;
  const re = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g;
  let m;
  while ((m = re.exec(xml))) {
    const id = attr(m[1], 'w:styleId');
    if (!id) continue;
    const nameM = /<w:name\b[^>]*w:val="([^"]*)"/.exec(m[2]);
    const name = nameM ? nameM[1].toLowerCase() : '';
    const outline = /<w:outlineLvl\b[^>]*w:val="(\d+)"/.exec(m[2]);
    const heading = /^(heading \d|title|subtitle)$/.test(name) || (outline != null && Number(outline[1]) < 9);
    styles.set(id, { heading });
  }
  return styles;
}

function isHeadingStyleId(id, styles) {
  if (!id) return false;
  const s = styles.get(id);
  if (s) return s.heading;
  return /^(heading\s?\d|title|subtitle)$/i.test(id);
}

function tagContent(xml, tag) {
  if (!xml) return '';
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? decodeXmlEntities(m[1]).trim() : '';
}

// Elements whose contents are skipped (their properties must not override the current ones).
const SKIP = new Set([
  'mc:Fallback', 'w:del', 'w:moveFrom',
  'w:pPrChange', 'w:rPrChange', 'w:sectPrChange', 'w:tblPrChange', 'w:trPrChange', 'w:tcPrChange', 'w:numberingChange',
]);

// Walks WordprocessingML and returns heading/text blocks (list paragraphs grouped into one block).
function scanDocument(docXml, styles) {
  const blocks = [];
  let list = null; // consecutive list paragraphs grouped into one block

  const flushList = () => {
    if (list && list.length) blocks.push({ kind: 'text', text: list.join('\n'), page: null });
    list = null;
  };
  const emit = (para) => {
    const text = para.parts.join('').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
    if (!text) return;
    const heading = para.outline || isHeadingStyleId(para.style, styles);
    if (heading) {
      flushList();
      blocks.push({ kind: 'heading', text: text.replace(/\n/g, ' '), page: null });
    } else if (para.list) {
      (list ||= []).push(text.replace(/\n/g, ' '));
    } else {
      flushList();
      blocks.push({ kind: 'text', text, page: null });
    }
  };

  // Paragraphs can nest (text boxes inside a run), so keep a stack.
  const stack = [];
  let inText = false;
  let skipDepth = 0; // inside mc:Fallback (duplicate of mc:Choice) or w:del (deleted revisions)
  const re = /<(\/?)([A-Za-z_][\w.\-]*(?::[\w.\-]+)?)([^>]*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(docXml))) {
    if (m[5] !== undefined) {
      if (inText && !skipDepth && stack.length) stack[stack.length - 1].parts.push(decodeXmlEntities(m[5]));
      continue;
    }
    const closing = m[1] === '/';
    const name = m[2];
    const selfClosing = m[4] === '/';
    const attrs = m[3];

    // Skipped: alternate content, deleted text, and the old properties of tracked formatting changes.
    if (SKIP.has(name)) {
      if (selfClosing) continue;
      skipDepth += closing ? -1 : 1;
      if (skipDepth < 0) skipDepth = 0;
      continue;
    }
    if (skipDepth) continue;
    const top = stack[stack.length - 1];

    switch (name) {
      case 'w:p':
        if (closing) { const para = stack.pop(); if (para) emit(para); }
        else if (selfClosing) { /* empty paragraph */ }
        else stack.push({ parts: [], style: null, outline: false, list: false });
        break;
      case 'w:t':
        inText = !closing && !selfClosing;
        break;
      case 'w:tab':
        // Tab stops inside w:tabs (paragraph properties) are not text; extra spaces get normalised anyway.
        if (top && !closing) top.parts.push(' ');
        break;
      case 'w:br':
      case 'w:cr':
        if (top && !closing) top.parts.push('\n');
        break;
      case 'w:noBreakHyphen':
        if (top && !closing) top.parts.push('-');
        break;
      case 'w:pStyle':
        if (top && !closing) top.style = attr(attrs, 'w:val');
        break;
      case 'w:outlineLvl':
        if (top && !closing) { const v = Number(attr(attrs, 'w:val')); if (v < 9) top.outline = true; }
        break;
      case 'w:numPr':
        if (top && !closing) top.list = true;
        break;
      default:
        break;
    }
  }
  flushList();
  return blocks;
}

/**
 * Extracts a .docx into metadata and blocks.
 * Returns { title, author, date (ms|null), blocks: Array<{kind:'heading'|'text', text, page:null}> }.
 */
export async function extractDocx(arrayBuffer) {
  const zip = readZip(arrayBuffer);
  const docXml = await zip.text('word/document.xml');
  if (docXml == null) throw userError("This file isn't a Word document (word/document.xml is missing).");
  const [stylesXml, coreXml] = await Promise.all([zip.text('word/styles.xml'), zip.text('docProps/core.xml')]);
  const styles = parseStyles(stylesXml);

  const title = tagContent(coreXml, 'dc:title');
  const author = tagContent(coreXml, 'dc:creator');
  const createdStr = tagContent(coreXml, 'dcterms:created');
  const created = createdStr ? Date.parse(createdStr) : NaN;

  const blocks = scanDocument(docXml, styles);

  return { title, author, date: Number.isFinite(created) ? created : null, blocks };
}
