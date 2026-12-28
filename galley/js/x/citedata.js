/* Galley citation engine: identifier detection, lookups, parsing, BibTeX writing (window.GalleyCite).
   Pure logic and fetch; no DOM. Used by js/x/cite.js.

   A Source is {type, fields, key?, found?}: type is a BibTeX entry type (article, book, incollection, inbook,
   inproceedings, online, techreport, phdthesis, mastersthesis, misc, dataset, software); fields are plain strings
   in BibTeX conventions (author/editor "Last, First and Last, First", "{Corporate Name}"; pages "12--19";
   doi bare; month "1".."12"; date and urldate YYYY-MM-DD). Text fields hold Unicode and may hold LaTeX markup
   (\textit{…}, $x^2$); toBibTeX escapes & % # _ and parse() reads them back, so parse(toBibTeX(s)) gives s.

     detect(text)                → {kind, value}
     lookup(text, {signal, claude}) → {items, via, sources?, note?}   (throws Error with a friendly .message and .code)
     parse(text)                 → [Source]  BibTeX, RIS, CSL-JSON, PubMed MEDLINE (.nbib)
     parseFormatted(text, {signal, claude}) → [Source]  a reference already formatted in APA, MLA, Chicago…
     toBibTeX(source, key), makeKey(source, existingKeys), fromCSL(csl)

   Lookups go straight to public APIs that send CORS headers (doi.org, Crossref, Open Library, Google Books,
   NCBI E-utilities). Where they can't be reached (claude.ai's content security policy, offline, not found) and
   the caller passes {claude:true} from a user action, Claude with web search is asked instead; its answers are
   validated, trimmed to known fields and marked found.confidence = 'check'. */
(() => {
'use strict';
const G = window.Galley || {};

/* ───────── small helpers ───────── */
const TIMEOUT = 10000;
const str = v => v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : '';
const clean = s => str(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
const first = v => Array.isArray(v) ? str(v.find(x => str(x).trim())) : str(v);
const pad2 = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Mar", "march", "3", "03" → "3"; '' if not a month. */
function monthNum(m) {
  m = clean(m).toLowerCase().replace(/\.$/, '');
  if (/^\d{1,2}$/.test(m) && +m >= 1 && +m <= 12) return String(+m);
  const i = MONTHS.indexOf(m.slice(0, 3)); return i >= 0 && /^[a-z]+$/.test(m) ? String(i + 1) : '';
}
/** "357-362", "357–62", "e1234" → "357--362", "e1234". Abbreviated ends are written out in full. */
function normPages(p) {
  p = clean(p).replace(/^pp?\.\s*/i, '');
  const m = p.match(/^([A-Za-z]?\d+)\s*(?:-+|–|—|‐|‑|−|to)\s*([A-Za-z]?\d+)$/);
  if (!m) return p.replace(/\s*(?:–|—)\s*/g, '--');
  let [, a, b] = m;
  if (/^\d+$/.test(a) && /^\d+$/.test(b) && b.length < a.length && +b < +a.slice(-b.length) + 1e9) {
    const full = a.slice(0, a.length - b.length) + b;
    if (+full >= +a) b = full;
  }
  return `${a}--${b}`;
}
/** Bare DOI from "doi:10.…", "https://doi.org/10.…" etc., or ''. Trailing punctuation is dropped. */
function bareDOI(s) {
  s = str(s).trim();
  try { if (/%2F/i.test(s)) s = decodeURIComponent(s); } catch (e) { /* keep as typed */ }
  const m = s.match(/10\.\d{4,9}\/[^\s"'<>]+/);
  if (!m) return '';
  let d = m[0].replace(/[.,;:\]}>]+$/, '');
  // a closing parenthesis belongs to the DOI only when it closes one inside it: 10.1016/0021-9991(85)90001-4
  while (d.endsWith(')') && (d.match(/\(/g) || []).length < (d.match(/\)/g) || []).length) d = d.slice(0, -1).replace(/[.,;:\]}>]+$/, '');
  return d.replace(/\/(?:full|abstract|pdf|epdf|html|fulltext|summary|references|figures)$/i, '');
}
const HTMLENT = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:'\u00a0', ndash:'–', mdash:'—', hellip:'…', rsquo:'’', lsquo:'‘', rdquo:'”', ldquo:'“' };
const decodeEntities = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch (x) { return m; } }
  return HTMLENT[e.toLowerCase()] ?? m;
});
/** Crossref/DataCite titles carry JATS/HTML (<i>, <sub>, <mml:math>…): italic and sub/superscripts become LaTeX
    that Galley sets, other tags go, entities are decoded. */
function htmlToText(s) {
  s = str(s);
  if (!/[<&]/.test(s)) return clean(s);
  s = s.replace(/<(mml:)?math\b[\s\S]*?<\/(mml:)?math>/gi, m => m.replace(/<[^>]+>/g, ''));
  const wrap = { i:'textit', em:'textit', b:'textbf', strong:'textbf', sub:'textsubscript', sup:'textsuperscript', scp:'textsc' };
  for (let k = 0; k < 3; k++) s = s.replace(/<(i|em|b|strong|sub|sup|scp)\b[^>]*>([^<]*)<\/\1>/gi, (m, t, x) => x.trim() ? `\\${wrap[t.toLowerCase()]}{${x}}` : x);
  s = s.replace(/<[^>]*>/g, '');
  return clean(decodeEntities(s));
}
/** A title's closing full stop (APA PsycNet and some publishers deposit "Title."), but not an abbreviation's. */
const dropStop = t => /[^.]\.$/.test(t) && !/(?:^|[\s(])(?:\p{Lu}|\p{L}\.\p{L}|etc|al|vs|Inc|Ltd|Co|Jr|Sr|St|No|Vol|ed|eds|U\.S|e\.g|i\.e)\.$/u.test(t) ? t.slice(0, -1) : t;
const STOP = new Set('a an the of on in at to for from by with and or but is are was were be as its it this that these those into onto über der die das ein eine le la les un une des du de el los las del al il lo una et y und'.split(' '));
const CYR = { а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'e', ж:'zh', з:'z', и:'i', й:'i', к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f', х:'kh', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya', і:'i', ї:'i', є:'e', ґ:'g' };
const GRK = { α:'a', β:'b', γ:'g', δ:'d', ε:'e', ζ:'z', η:'e', θ:'th', ι:'i', κ:'k', λ:'l', μ:'m', ν:'n', ξ:'x', ο:'o', π:'p', ρ:'r', σ:'s', ς:'s', τ:'t', υ:'y', φ:'ph', χ:'ch', ψ:'ps', ω:'o' };
const LIG = { ß:'ss', æ:'ae', œ:'oe', ø:'o', ł:'l', đ:'d', ð:'d', þ:'th', ı:'i' };
/** Lowercase ASCII letters and digits only (accents dropped, Cyrillic and Greek transliterated). */
function ascii(s) {
  s = str(s).toLowerCase().replace(/\\(ss|ae|oe|aa|o|l|i|j|(?:la|bib|xe|lua|pdf)?tex)(?![a-z])\s*/g, '$1').replace(/\\[a-zA-Z]+\s*/g, '');   // \o{}rsted → orsted, \TeX → tex
  if (G.accentsToUnicode) s = G.accentsToUnicode(s);
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return [...s].map(c => CYR[c] ?? GRK[c] ?? LIG[c] ?? c).join('').replace(/[^a-z0-9]/g, '');
}
/** Tokens for comparing titles: lowercase, accents dropped, punctuation removed. */
const tokens = s => str(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\\(ss|ae|oe|aa|o|l|i|j|(?:la|bib|xe|lua|pdf|xela|luala|pdfla)?tex)(?![a-z])\s*(?:\{\})?/g, '$1').replace(/\\[a-z]+/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/* ───────── names ───────── */
/** Split a BibTeX name list on " and " outside braces. */
function splitNames(s) {
  const out = []; let d = 0, cur = '';
  s = str(s);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { cur += c + (s[i + 1] || ''); i++; continue; }
    if (c === '{') d++; else if (c === '}') d = Math.max(0, d - 1);
    if (!d && /\s/.test(c) && /^\s+and\s+/i.test(s.slice(i))) { out.push(cur); cur = ''; i += s.slice(i).match(/^\s+and\s+/i)[0].length - 1; continue; }
    cur += c;
  }
  out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}
const PARTICLE = /^(van|von|der|den|de|del|della|di|da|dos|das|du|la|le|ter|ten|bin|ibn|al|el|st\.?|zu|af|av)$/i;
/** "Charles R. Harris" → "Harris, Charles R."; keeps "van der Walt" together and "{Corporate}" as it is. */
function invertName(n) {
  n = clean(n).replace(/^[,;]+|[,;]+$/g, '');
  if (!n) return '';
  if (/^\{.*\}$/.test(n) || n.includes(',')) return n;
  if (/^others$/i.test(n)) return 'others';
  const w = n.split(' ');
  if (w.length === 1) return n;
  let k = w.length - 1;
  while (k > 1 && PARTICLE.test(w[k - 1])) k--;
  // "Jr." / "III" at the end belongs with the family name
  const suf = /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w[w.length - 1]) && w.length > 2 ? w.pop() : '';
  if (suf) { k = w.length - 1; while (k > 1 && PARTICLE.test(w[k - 1])) k--; }
  return `${w.slice(k).join(' ')}, ${suf ? suf + ', ' : ''}${w.slice(0, k).join(' ')}`;
}
/** A name that is clearly an organisation: braced, so BibTeX styles don't split it into first and last names. */
const corp = s => `{${clean(s).replace(/[{}]/g, '')}}`;
const ORGWORD = /\b(team|group|consortium|committee|association|organi[sz]ation|society|institute|university|council|agency|department|ministry|office|foundation|project|collaboration|network|center|centre|inc\.?|ltd\.?|llc|gmbh|corporation|company|board|commission|federation|authority|bureau|nations|broadcasting|programme|initiative|alliance|laborator(?:y|ies)|museum|hospital|academy|government|parliament|news|media|developers|contributors)\b/i;
/* words that are also surnames (William Press, Emily Post) count only in longer names */
const ORGWEAK = /\b(press|post|bank|court|college|library|school|times|union|world|national|international|service|fund|magazine|research)\b/i;
/** A name that reads as an organisation: an organisation word, or an acronym ("BBC", "NASA"). */
const isOrg = n => { n = str(n); return ORGWORD.test(n) || ORGWEAK.test(n) && n.trim().split(/\s+/).length >= 3 || /(^|\s)(?!(?:II|III|IV|VI|VII|VIII|IX|XI|XII)\b)[A-Z]{3,}(\s|$)/.test(n); };
function cslName(p) {
  if (!p || typeof p !== 'object') return typeof p === 'string' && clean(p) ? (isOrg(p) ? corp(p) : invertName(p)) : '';
  if (p.literal || p.name) return corp(p.literal || p.name);
  const fam = clean([p['non-dropping-particle'], htmlToText(p.family)].filter(Boolean).join(' '));
  // "C.H." → "C. H." so styles abbreviate each initial
  const giv = clean([htmlToText(p.given).replace(/(\p{Lu})\.(?=\p{Lu})/gu, '$1. '), p['dropping-particle']].filter(Boolean).join(' '));
  if (!fam && !giv) return '';
  if (!giv) return /\s/.test(fam) || isOrg(fam) ? corp(fam) : fam;
  if (!fam) return giv;
  return `${fam}, ${p.suffix ? clean(p.suffix) + ', ' : ''}${giv}`;
}
const joinNames = a => a.filter(Boolean).join(' and ');

/* ───────── detect ───────── */
/** decodeURIComponent that keeps a malformed escape ("%zz") as it is instead of throwing. */
const decodeURL = s => s.replace(/(?:%[0-9a-f]{2})+/gi, m => { try { return decodeURIComponent(m); } catch (e) { return m; } });
function isbnOK(d) {
  if (/^\d{9}[\dX]$/.test(d)) { let s = 0; for (let i = 0; i < 10; i++) s += (d[i] === 'X' ? 10 : +d[i]) * (10 - i); return s % 11 === 0; }
  if (/^97[89]\d{10}$/.test(d)) { let s = 0; for (let i = 0; i < 13; i++) s += +d[i] * (i % 2 ? 3 : 1); return s % 10 === 0; }
  return false;
}
const ARXIV_NEW = /^(\d{4}\.\d{4,5})(v\d+)?$/, ARXIV_OLD = /^([a-z][a-z-]*(?:\.[A-Z]{2})?\/\d{7})(v\d+)?$/;
function arxivId(s) {
  s = s.trim().replace(/^arxiv:\s*/i, '').replace(/\.pdf$/i, '');
  const m = s.match(ARXIV_NEW) || s.match(ARXIV_OLD);
  return m ? m[1] : '';
}
function looksCSL(o) {
  const one = x => x && typeof x === 'object' && !Array.isArray(x) && (typeof x.type === 'string' || x.title != null) && (x.title != null || x.author || x.DOI || x.issued);
  return Array.isArray(o) ? o.length > 0 && o.every(one) : one(o) || (o && one(o.message)) || (o && Array.isArray(o.items) && o.items.length > 0 && o.items.every(one));
}
/** What the user typed or pasted: {kind, value}. value is the bare identifier for doi/isbn/arxiv/pmid, the
    normalised URL for url, and the text for the rest. */
function detect(text) {
  const t = str(text).replace(/^\uFEFF/, '').trim();
  if (!t) return { kind:'search', value:'' };
  if (/^@\s*[a-zA-Z]+\s*[{(]/.test(t) || /^\s*@\s*(article|book|inproceedings|incollection|misc|online|techreport|phdthesis|mastersthesis|inbook|conference|unpublished|manual|proceedings|dataset|software|report|thesis|electronic|www)\s*[{(]/im.test(t)) return { kind:'bibtex', value:t };
  if (/^TY {2}- /m.test(t) && /^ER {2}-/m.test(t + '\nER  -')) return { kind:'ris', value:t };
  if (/^PMID- \d+/m.test(t)) return { kind:'ris', value:t, format:'medline' };
  if (/^[[{]/.test(t)) { try { const o = JSON.parse(t); if (looksCSL(o)) return { kind:'csl', value:t }; } catch (e) { /* not JSON */ } }
  const one = !/\s/.test(t) || t.length < 120 && /^(doi|isbn|pmid|pmcid|arxiv|issn)\b/i.test(t);
  if (one) {
    // URLs: doi.org, arxiv.org and pubmed links carry an identifier; publisher links that contain a literal DOI too
    const d0 = /^(doi:?\s*)?10\.\d{4,9}\//i.test(t) ? bareDOI(t) : '';
    if (d0) return { kind:'doi', value:d0 };
    // an old-style arXiv id looks like a web address to the URL test below: "math.GT/0309136"
    if (ARXIV_OLD.test(t.replace(/^arxiv\s*:?\s*/i, ''))) return { kind:'arxiv', value: arxivId(t.replace(/^arxiv\s*:?\s*/i, '')) };
    // a PubMed Central id is looked up through PubMed ("PMC7095418", "PMCID: PMC7095418")
    const pmc = t.match(/^(?:pmcid\s*:?\s*)?(pmc\d{4,9})$/i);
    if (pmc) return { kind:'pmid', value: pmc[1].toUpperCase() };
    let u = null;
    if (/^(https?:\/\/|www\.)/i.test(t) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(t)) { try { u = new URL(/^https?:/i.test(t) ? t : 'https://' + t); } catch (e) { u = null; } }
    if (u) {
      const host = u.hostname.replace(/^www\./, '').toLowerCase(), path = decodeURL(u.pathname);
      if (/^(dx\.)?doi\.org$/.test(host)) { const d = bareDOI(path.slice(1)); if (d) return { kind:'doi', value:d }; }
      if (/(^|\.)arxiv\.org$/.test(host)) { const m = path.match(/^\/(?:abs|pdf|html|format)\/(.+?)\/?$/); const id = m && arxivId(m[1]); if (id) return { kind:'arxiv', value:id }; }
      if (/^(pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov)$/.test(host)) { const m = path.match(/^\/(?:pubmed\/)?(\d{1,9})\/?$/); if (m) return { kind:'pmid', value:m[1] }; }
      if (/^((pmc\.)?ncbi\.nlm\.nih\.gov|europepmc\.org)$/.test(host)) { const m = path.match(/\/(PMC\d{4,9})\/?$/i); if (m) return { kind:'pmid', value:m[1].toUpperCase() }; }
      const d = bareDOI(path + (u.search ? decodeURL(u.search) : ''));
      if (d) return { kind:'doi', value:d };
      return { kind:'url', value:u.href };
    }
    const ax = arxivId(t.replace(/^arxiv\s*:?\s*/i, 'arxiv:'));
    if (ax && (/^arxiv/i.test(t) || ARXIV_NEW.test(t) || ARXIV_OLD.test(t))) return { kind:'arxiv', value:ax };
    const pm = t.match(/^pmid\s*:?\s*(\d{1,9})$/i) || t.match(/^(\d{6,8})$/);
    if (pm) return { kind:'pmid', value:pm[1] };
    const ib = t.replace(/^isbn(?:-1[03])?\s*:?\s*/i, '').replace(/[\s‐-]/g, '').toUpperCase();
    if (/^(\d{9}[\dX]|\d{13})$/.test(ib) && isbnOK(ib)) return { kind:'isbn', value:ib };
  }
  // a DOI inside a short line ("doi: 10.1000/x") with nothing else much
  if (t.length < 80) { const d = bareDOI(t); if (d && t.replace(d, '').replace(/doi|https?:\/\/(dx\.)?doi\.org\/|[\s:]/gi, '') === '') return { kind:'doi', value:d }; }
  const ib = t.match(/^(?:isbn(?:-1[03])?\s*:?\s*)?([\d\s‐-]{9,17}[\dXx])$/i);
  if (ib) { const v = ib[1].replace(/[\s‐-]/g, '').toUpperCase(); if (isbnOK(v)) return { kind:'isbn', value:v }; }
  if (looksFormatted(t)) return { kind:'formatted', value:t };
  return { kind:'search', value:t };
}
function looksFormatted(t) {
  if (t.length < 50) return false;
  if (/\((1[5-9]\d\d|20\d\d)[a-z]?(,[^)]{0,20})?\)/.test(t) && /\.\s/.test(t)) return true;
  const periods = (t.match(/\.(\s|$)/g) || []).length, commas = (t.match(/,/g) || []).length;
  const year = /\b(1[5-9]\d\d|20\d\d)\b/.test(t);
  if (t.length >= 60 && year && periods + commas >= 4 && periods >= 2) return true;
  if (/[“"][^”"]{8,}[”"]/.test(t) && year) return true;
  return /\b(vol\.|pp\.|no\.|doi:|https?:\/\/doi\.org|Retrieved from|Accessed)\b/i.test(t) && year && t.length >= 60;
}

/* ───────── errors and fetch ───────── */
function fail(code, msg) { const e = new Error(msg); e.code = code; return e; }
/** An AbortError (DOMException where there is one; its read-only numeric .code is shadowed with 'abort'). */
function abortErr() {
  let e; try { e = new DOMException('The lookup was stopped.', 'AbortError'); } catch (x) { e = new Error('The lookup was stopped.'); e.name = 'AbortError'; }
  try { Object.defineProperty(e, 'code', { value:'abort' }); } catch (x) { /* keep the native code */ }
  return e;
}
const isAbort = e => e && (e.name === 'AbortError' || e.code === 'abort');
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const OFFLINE = 'You’re offline. Connect to the internet and try again, or fill in the source yourself.';
/** fetch → parsed body, with a timeout, the caller's AbortSignal and errors written for people. */
async function get(url, { signal, headers, service, text = false, timeout = TIMEOUT } = {}) {
  if (signal && signal.aborted) throw abortErr();
  if (typeof fetch !== 'function') throw fail('blocked', `Galley can’t reach ${service} from here. Fill in the source yourself, or paste its reference.`);
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  const tm = setTimeout(() => { timedOut = true; ctl && ctl.abort(); }, timeout);
  const stop = () => ctl && ctl.abort();
  if (signal) signal.addEventListener('abort', stop, { once:true });
  try {
    let res;
    try { res = await fetch(url, { headers: headers || {}, signal: ctl ? ctl.signal : undefined, credentials:'omit', redirect:'follow' }); }
    catch (e) {
      if (signal && signal.aborted) throw abortErr();
      if (timedOut) throw fail('timeout', `${service} took too long to answer. Try again, or fill in the source yourself.`);
      if (offline()) throw fail('offline', OFFLINE);
      throw fail('blocked', `Galley can’t reach ${service} from here. Fill in the source yourself, or paste its reference.`);
    }
    if (res.status === 404 || res.status === 410) throw fail('not_found', `${service} has no record of that.`);
    if (res.status === 429 || res.status === 503) throw fail('busy', `${service} is busy right now. Try again in a minute.`);
    if (!res.ok) throw fail('server', `${service} couldn’t answer (error ${res.status}). Try again later, or fill in the source yourself.`);
    try { return text ? await res.text() : await res.json(); }
    catch (e) {
      if (signal && signal.aborted) throw abortErr();
      if (timedOut) throw fail('timeout', `${service} took too long to answer. Try again, or fill in the source yourself.`);
      throw fail('server', `${service} sent an answer Galley can’t read. Try again, or fill in the source yourself.`);
    }
  } finally { clearTimeout(tm); if (signal) signal.removeEventListener('abort', stop); }
}

/* ───────── CSL-JSON (doi.org, Crossref, DataCite) → Source ───────── */
const CSLTYPE = {
  'article-journal':'article', 'journal-article':'article', 'article-magazine':'article', 'article-newspaper':'article', 'review':'article', 'review-book':'article',
  book:'book', monograph:'book', 'edited-book':'book', 'reference-book':'book', 'book-set':'book', 'book-track':'book', proceedings:'book', 'book-series':'book', collection:'book', classic:'book',
  chapter:'incollection', 'book-chapter':'incollection', 'book-section':'incollection', 'book-part':'incollection', 'reference-entry':'incollection', entry:'incollection', 'entry-encyclopedia':'incollection', 'entry-dictionary':'incollection',
  'paper-conference':'inproceedings', 'proceedings-article':'inproceedings',
  report:'techreport', 'report-component':'techreport', standard:'techreport',
  thesis:'phdthesis', dissertation:'phdthesis',
  webpage:'online', 'post-weblog':'online', post:'online', 'web-page':'online',
  dataset:'dataset', software:'software',
  manuscript:'misc', preprint:'misc', 'posted-content':'misc', article:'misc', 'peer-review':'misc', speech:'misc', interview:'misc', motion_picture:'misc', 'motion-picture':'misc', broadcast:'misc', song:'misc', graphic:'misc', map:'misc', patent:'misc', legislation:'misc', legal_case:'misc', 'legal-case':'misc', bill:'misc', treaty:'misc', pamphlet:'misc', personal_communication:'misc', 'personal-communication':'misc', document:'misc', other:'misc', component:'misc', database:'dataset',
};
function cslDate(o) {
  if (!o) return null;
  if (typeof o === 'string') { const m = o.match(/(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/); return m ? [+m[1], m[2] && +m[2], m[3] && +m[3]].filter(Boolean) : null; }
  const dp = o['date-parts'] && o['date-parts'][0];
  if (Array.isArray(dp) && dp[0] && /^\d{3,4}$/.test(String(dp[0]))) return dp.map(Number).filter(x => isFinite(x) && x > 0);
  if (o.raw || o.literal) return cslDate(String(o.raw || o.literal));
  return null;
}
const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i;
/** DataCite writes old arXiv ids in capitals (HEP-TH/9711200): archive lowercase, subject class uppercase. */
const arxivCase = id => id.replace(/^([A-Za-z-]+)(\.[A-Za-z]{2})?\/(\d{7})$/, (m, a, s, n) => `${a.toLowerCase()}${s ? s.toUpperCase() : ''}/${n}`);
/** One CSL-JSON (or Crossref works) item → Source. Abstracts and other extras are dropped. */
function fromCSL(csl) {
  const c = csl && csl.message && !csl.type ? csl.message : csl || {};
  const ctype = str(c.type).toLowerCase();
  let type = CSLTYPE[ctype] || 'misc';
  const f = {};
  const set = (k, v) => { v = clean(v); if (v) f[k] = v; };
  const authors = (c.author || []).map(cslName).filter(Boolean);
  const editors = (c.editor || []).map(cslName).filter(Boolean);
  if (authors.length) f.author = joinNames(authors);
  if (editors.length) f.editor = joinNames(editors);
  let title = htmlToText(first(c.title));
  const sub = htmlToText(first(c.subtitle));
  if (sub && title && !title.includes(':') && !title.toLowerCase().includes(sub.toLowerCase())) title += ': ' + sub;
  set('title', dropStop(title));
  // Crossref lists a chapter's series and book as two container titles: the book is the last
  const conts = (Array.isArray(c['container-title']) ? c['container-title'] : [c['container-title']]).map(htmlToText).filter(Boolean);
  let cont = conts[conts.length - 1] || (ctype === 'proceedings-article' ? htmlToText(first(c.event && c.event.name || c.event)) : '');
  if (conts.length > 1 && (type === 'incollection' || type === 'inproceedings')) f.series = conts[0];
  else if (conts.length > 1) cont = conts[0];
  if (!f.series && c['collection-title'] && type !== 'article') f.series = htmlToText(first(c['collection-title']));
  const d = cslDate(c.issued) || cslDate(c['published-print']) || cslDate(c['published-online']) || cslDate(c.published) || cslDate(c.posted) || cslDate(c.created && type === 'misc' ? c.created : null);
  // a full date only where styles print one (news, magazines, web pages, posts)
  const daily = /newspaper|magazine|webpage|web-page|post|blog/.test(ctype);
  if (d) { f.year = String(d[0]); if (d[1]) f.month = String(d[1]); if (d[2] && d[1] && daily) f.date = `${d[0]}-${pad2(d[1])}-${pad2(d[2])}`; }
  if (type === 'article') set('journal', cont);
  else if (type === 'incollection' || type === 'inproceedings') set('booktitle', cont);
  else if (type === 'online' || type === 'misc' || type === 'dataset' || type === 'software') { if (cont && cont !== clean(c.publisher)) set('howpublished', cont); }
  set('volume', c.volume); set('number', c.issue || (type === 'techreport' ? c.number : ''));
  set('pages', normPages(str(c.page) || str(c['article-number'])));
  set('edition', str(c.edition) || str(c['edition-number']));
  let pub = clean(c.publisher), place = clean(c['publisher-place'] || c['publisher-location']);
  // Crossref runs some publishers into their place: "Oxford University PressNew York, NY"
  const run = pub.match(/^(.*\b(?:Press|Publishing|Publishers|Verlag))(\p{Lu}[\p{L} .'-]*(?:,\s*[\p{L} .]+)?)$/u);
  if (run) { pub = run[1]; if (!place) place = run[2]; }
  // a preprint server (SSRN, Research Square…) names the work better than its owner (Elsevier BV)
  if (/^(posted-content|preprint)$/.test(ctype) && clean(first(c['group-title']))) pub = clean(first(c['group-title']));
  if (type === 'phdthesis') { set('school', pub); if (/master|msc|m\.s\.|mphil|ma thesis/i.test(str(c.genre))) type = 'mastersthesis'; }
  else if (type === 'techreport') { set('institution', pub); set('type', c.genre); }
  else if (type !== 'article') set('publisher', pub);   // a journal's publisher isn't part of the reference
  if (type !== 'article') set('address', place);
  const doi = bareDOI(c.DOI);
  if (doi) f.doi = doi;
  const url = clean(c.URL);
  if (url && /^https?:\/\//i.test(url) && (!doi || type === 'online') && !/^https?:\/\/(dx\.)?doi\.org\//i.test(url)) f.url = url;
  const isbn = first(c.ISBN).replace(/[^\dXx]/g, '').toUpperCase();
  if (isbn && /^(book|incollection|inbook|inproceedings|techreport)$/.test(type)) f.isbn = isbn;
  if (c.ISSN && type !== 'article') { /* ISSNs clutter a reference list; kept only from RIS/MEDLINE where the user chose them */ }
  if (c.PMID) set('pmid', c.PMID);
  const acc = cslDate(c.accessed); if (acc && acc.length === 3) f.urldate = `${acc[0]}-${pad2(acc[1])}-${pad2(acc[2])}`;
  if (c.version && (type === 'software' || type === 'dataset')) set('version', String(c.version).replace(/^v(?=\d)/i, ''));
  if (c.language && !/^en/i.test(c.language)) set('language', c.language);
  const ax = doi && doi.match(ARXIV_DOI);
  if (ax) {
    f.eprint = arxivCase(ax[1].replace(/v\d+$/, '')); f.eprinttype = 'arxiv'; f.doi = '10.48550/arXiv.' + f.eprint;
    if (/^arxiv$/i.test(f.journal || '')) delete f.journal;
    if (!f.journal) type = 'misc';
    if (/^arxiv$/i.test(f.publisher || '')) delete f.publisher;
  }
  return { type, fields: f };
}

/* ───────── direct lookups ───────── */
const CSLACCEPT = { Accept:'application/vnd.citationstyles.csl+json' };
const doiURL = d => 'https://doi.org/' + d.split('/').map(encodeURIComponent).join('/');
async function byDOI(doi, signal) {
  let j;
  try { j = await get(doiURL(doi), { signal, headers: CSLACCEPT, service:'doi.org' }); }
  catch (e) { if (e.code === 'not_found') throw fail('not_found', `No source has the DOI ${doi}. Check it for typos, or search by title.`); throw e; }
  const s = fromCSL(j);
  if (!s.fields.title && !s.fields.author) throw fail('not_found', `doi.org has no details for ${doi}. Fill in the source yourself.`);
  // a withdrawn DOI resolves to a placeholder record whose title is the DOI itself
  if (/listing of deleted dois/i.test(s.fields.journal || '') || (s.fields.title || '').toLowerCase() === doi.toLowerCase())
    throw fail('not_found', `The DOI ${doi} was withdrawn, so it has no details. Search by title instead.`);
  // keep the DOI as the user wrote it when the registry only changed its case
  if (s.fields.doi && s.fields.doi.toLowerCase() === doi.toLowerCase() && !ARXIV_DOI.test(doi)) s.fields.doi = doi;
  // doi.org's CSL gives a Springer chapter's series (Lecture Notes in…) but not its book: Crossref's record has both
  if ((s.type === 'incollection' || s.type === 'inproceedings') && /crossref/i.test(str(j.source)) && !s.fields.series) {
    try {
      const w = await get('https://api.crossref.org/works/' + doi.split('/').map(encodeURIComponent).join('/'), { signal, service:'Crossref', timeout: 6000 });
      const x = fromCSL(w);
      if (x.fields.booktitle && x.fields.series) { s.fields.booktitle = x.fields.booktitle; s.fields.series = x.fields.series; }
      if (x.fields.editor && !s.fields.editor) s.fields.editor = x.fields.editor;
    } catch (e) { if (isAbort(e)) throw e; }
  }
  s.found = { via:'doi.org', confidence:'exact' };
  return s;
}
const CR_SELECT = 'DOI,title,subtitle,author,editor,issued,container-title,type,page,volume,issue,publisher,publisher-location,ISBN,URL,score,event,published-print,published-online,article-number,is-referenced-by-count';
const CR_SKIP = new Set(['peer-review', 'component', 'grant', 'journal-issue', 'journal-volume', 'journal', 'proceedings-series', 'book-series', 'report-series', 'standard-series', 'book-track']);
function rankHit(q, it) {
  const tq = new Set(tokens(q)), title = first(it.title) + ' ' + first(it.subtitle);
  const tt = tokens(htmlToText(title));
  if (!tt.length) return -1;
  const extra = new Set([...tt, ...(it.author || []).flatMap(a => tokens(a.family || a.name || '')), ...tokens(first(it['container-title']))]);
  const d = cslDate(it.issued); if (d) extra.add(String(d[0]));
  const a = tt.filter(x => tq.has(x)).length / tt.length;                 // how much of the title the query has
  const b = tq.size ? [...tq].filter(x => extra.has(x)).length / tq.size : 0; // how much of the query this explains
  const exact = tt.join(' ') === tokens(q).join(' ') ? 0.5 : 0;
  const cites = Math.log10(1 + (+it['is-referenced-by-count'] || 0));
  return a * b + exact + 0.06 * cites + 0.002 * (+it.score || 0);
}
/** Title or keyword search on Crossref: query.title and query.bibliographic together, ranked, up to `rows`. */
async function crossref(q, signal, rows = 5, onlyBib = false) {
  const base = `https://api.crossref.org/works?rows=10&select=${CR_SELECT}&`;
  const reqs = [get(base + 'query.bibliographic=' + encodeURIComponent(q.slice(0, 600)), { signal, service:'Crossref' })];
  if (!onlyBib) reqs.push(get(base + 'query.title=' + encodeURIComponent(q.slice(0, 300)), { signal, service:'Crossref' }));
  const got = await Promise.allSettled(reqs);
  const ok = got.filter(r => r.status === 'fulfilled');
  if (!ok.length) throw got[0].reason;
  const seen = new Map();
  ok.forEach(r => ((r.value && r.value.message && r.value.message.items) || []).forEach(it => {
    if (!it || CR_SKIP.has(it.type) || !first(it.title) || /deleted dois/i.test(first(it['container-title']))) return;
    const k = str(it.DOI).toLowerCase(); if (!seen.has(k)) seen.set(k, it);
  }));
  // the same work deposited several times (preprint servers do this) shows once
  const twins = new Set();
  return [...seen.values()].map(it => ({ it, r: rankHit(q, it) })).sort((x, y) => y.r - x.r)
    .filter(({ it }) => { const k = tokens(first(it.title)).join(' ') + '|' + str((it.author || [])[0] && it.author[0].family).toLowerCase() + '|' + ((cslDate(it.issued) || [])[0] || ''); if (twins.has(k)) return false; twins.add(k); return true; })
    .slice(0, rows)
    .map(({ it, r }) => { const s = fromCSL(it); s.found = { via:'Crossref', confidence:'check', score: Math.round(r * 100) / 100 }; return s; });
}
/** Open Library author names → BibTeX names, one per person: it lists "James Lamar Roberts" and "Roberts, James L." both. */
function olNames(list) {
  const out = [], seen = [];
  // same family name and a compatible first given name ("James" and "James", or "J." and "James")
  const same = (a, b) => a.last === b.last && (a.g === b.g || (a.g.length <= 1 || b.g.length <= 1) && a.g[0] === b.g[0]);
  list.forEach(n => {
    const v = isOrg(n) ? corp(n) : invertName(n); if (!v) return;
    const [last, given = ''] = v.split(/,\s*/);
    const id = { last: ascii(last), g: ascii(given.split(/[\s.]+/)[0] || '') };
    if (!seen.some(x => same(x, id))) { seen.push(id); out.push(v); }
  });
  return out;
}
const LATIN = /^[\p{Script=Latin}\p{N}\s.,'’()&-]+$/u;
async function openLibrarySearch(q, signal, rows = 3) {
  const j = await get(`https://openlibrary.org/search.json?q=${encodeURIComponent(q.slice(0, 300))}&limit=${rows}&fields=title,subtitle,author_name,first_publish_year`, { signal, service:'Open Library' });
  // a bare title with no author or year is too little to cite
  return ((j && j.docs) || []).filter(d => d.title && ((d.author_name && d.author_name.length) || d.first_publish_year)).map(d => {
    const f = { title: clean(d.title + (d.subtitle ? ': ' + d.subtitle : '')) };
    if (d.author_name && d.author_name.length) f.author = joinNames(olNames(d.author_name.slice(0, 12)));
    if (d.first_publish_year) f.year = String(d.first_publish_year);
    return { type:'book', fields:f, found:{ via:'Open Library', confidence:'check' } };
  });
}
async function byISBN(isbn, signal) {
  let err = null;
  try {
    const j = await get(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`, { signal, service:'Open Library' });
    const b = j && j['ISBN:' + isbn];
    if (b && b.title) {
      const f = { title: clean(b.title + (b.subtitle ? ': ' + b.subtitle : '')) };
      let names = (b.authors || []).map(a => clean(a.name)).filter(Boolean);
      // a translation may list its author in the original script ("Фёдор Достоевский"); the edition's own
      // statement ("Fyodor Dostoyevsky ; translated by …") has the name as this book prints it
      const by = clean(str(b.by_statement).split(/\s*[;/]\s*|,\s*(?:translated|edited|with|introduction)\b/i)[0]).replace(/^by\s+/i, '').replace(/[.,]+$/, '');
      if (names.length === 1 && !LATIN.test(names[0]) && by && LATIN.test(by) && by.split(/\s+/).length <= 5 && !/\b(and|&)\b/i.test(by)) names = [by];
      const au = olNames(names);
      if (au.length) f.author = joinNames(au);
      const y = str(b.publish_date).match(/\b(1[4-9]\d\d|20\d\d)\b/); if (y) f.year = y[1];
      if (b.publishers && b.publishers[0]) f.publisher = clean(b.publishers[0].name);
      // Open Library drops an abbreviation's last full stop: "Englewood Cliffs, N.J"
      if (b.publish_places && b.publish_places[0]) f.address = clean(b.publish_places[0].name).replace(/\b(\p{Lu}\.\p{Lu})$/u, '$1.');
      const ed = str(b.edition_name).match(/^(\d+)/); if (ed) f.edition = ed[1];
      f.isbn = isbn;
      return { type:'book', fields:f, found:{ via:'Open Library', confidence:'exact' } };
    }
  } catch (e) { if (isAbort(e)) throw e; err = e; }
  try {
    const j = await get(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`, { signal, service:'Google Books' });
    const v = j && j.items && j.items[0] && j.items[0].volumeInfo;
    if (v && v.title) {
      const f = { title: clean(v.title + (v.subtitle ? ': ' + v.subtitle : '')) };
      if (v.authors && v.authors.length) f.author = joinNames(v.authors.map(n => isOrg(n) ? corp(n) : invertName(n)));
      const y = str(v.publishedDate).match(/^(\d{4})/); if (y) f.year = y[1];
      if (v.publisher) f.publisher = clean(v.publisher);
      f.isbn = isbn;
      return { type:'book', fields:f, found:{ via:'Google Books', confidence:'exact' } };
    }
  } catch (e) { if (isAbort(e)) throw e; if (!err || err.code === 'not_found') err = e; }
  if (err && err.code !== 'not_found') throw err;
  throw fail('not_found', `No book with ISBN ${isbn} turned up. Check the number, or search by title.`);
}
/** A PubMed id, or a PubMed Central id ("PMC7095418"), which has the same summary in the pmc database. */
async function byPMID(id, signal) {
  const pmc = /^PMC/i.test(id), uid = pmc ? id.replace(/^PMC/i, '') : id;
  let j;
  try { j = await get(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=${pmc ? 'pmc' : 'pubmed'}&id=${uid}&retmode=json`, { signal, service:'PubMed' }); }
  catch (e) { if (e.code === 'not_found') throw fail('not_found', `PubMed has no article ${id}. Check the number.`); throw e; }
  const r = j && j.result && j.result[uid];
  if (!r || r.error || !r.title) throw fail('not_found', `PubMed has no article ${id}. Check the number.`);
  const pmid = pmc ? str(((r.articleids || []).find(a => a.idtype === 'pmid') || {}).value).replace(/\D/g, '') : id;
  const doi = ((r.articleids || []).find(a => a.idtype === 'doi') || {}).value;
  // the DOI record has full author names; PubMed's summary only initials
  if (doi) {
    try { const s = await byDOI(bareDOI(doi), signal); if (pmid) s.fields.pmid = pmid; s.found = { via:'PubMed', confidence:'exact' }; return s; }
    catch (e) { if (isAbort(e)) throw e; }
  }
  const f = { title: clean(r.title).replace(/\.$/, '') };
  const au = (r.authors || []).filter(a => !a.authtype || a.authtype === 'Author').map(a => {
    const m = clean(a.name).match(/^(.+?)\s+([A-Z]{1,4})$/);
    return m ? `${m[1]}, ${m[2].split('').join('. ')}.` : isOrg(a.name) ? corp(a.name) : clean(a.name);
  });
  if (au.length) f.author = joinNames(au);
  const y = str(r.pubdate).match(/^(\d{4})(?:\s+([A-Za-z]{3}))?/); if (y) { f.year = y[1]; const mo = monthNum(y[2] || ''); if (mo) f.month = mo; }
  const book = r.booktitle && !r.source;
  if (book) { f.booktitle = clean(r.booktitle); } else f.journal = clean(r.fulljournalname || r.source);
  ['volume', 'issue', 'pages'].forEach(k => r[k] && (f[k === 'issue' ? 'number' : k] = k === 'pages' ? normPages(r[k]) : clean(r[k])));
  if (r.publishername) f.publisher = clean(r.publishername);
  if (doi) f.doi = bareDOI(doi);
  if (pmid) f.pmid = pmid;
  return { type: book ? 'incollection' : 'article', fields:f, found:{ via:'PubMed', confidence:'exact' } };
}
async function byArxiv(id, signal) {
  try { const s = await byDOI('10.48550/arXiv.' + id, signal); s.fields.eprint = id; s.fields.eprinttype = 'arxiv'; s.fields.doi = '10.48550/arXiv.' + id; s.found = { via:'arXiv', confidence:'exact' }; return s; }
  catch (e) { if (e.code === 'not_found') throw fail('not_found', `arXiv has no paper ${id}. Check the number, or search by title.`); throw e; }
}
function urlSource(url) {
  return { type:'online', fields:{ url, urldate: today(), title:'' }, found:{ via:'url', confidence:'check' } };
}

/* ───────── Claude (claude.ai only) ───────── */
const FIELDS = ['author', 'editor', 'title', 'journal', 'booktitle', 'year', 'month', 'date', 'volume', 'number', 'pages', 'publisher', 'address', 'edition', 'doi', 'url', 'urldate', 'isbn', 'issn', 'institution', 'school', 'type', 'howpublished', 'note', 'eprint', 'eprinttype', 'pmid', 'language', 'version', 'organization', 'series', 'chapter'];
const TYPES = ['article', 'book', 'incollection', 'inbook', 'inproceedings', 'online', 'techreport', 'phdthesis', 'mastersthesis', 'misc', 'dataset', 'software'];
const FIELDSET = new Set(FIELDS), TYPESET = new Set(TYPES);
const CAP = { author: 3000, editor: 1500, title: 500, journal: 300, booktitle: 400, note: 400, howpublished: 300, publisher: 200, institution: 200, school: 200, url: 1000 };
async function getSample() {
  try {
    const c = typeof window !== 'undefined' && window.claude;
    if (!c || typeof c.use !== 'function') return null;
    const s = await c.use('sample');
    return typeof s === 'function' || (s && typeof s.json === 'function') ? s : null;
  } catch (e) { return null; }
}
async function canSearch(sample) { try { const l = sample.limits ? await sample.limits() : null; return !!(l && l.webSearch); } catch (e) { return false; } }
/** Plain text from untrusted text: entities decoded, then tags (and script or style contents) removed. */
const noTags = v => clean(decodeEntities(str(v)).replace(/<(script|style)\b[^]*?(?:<\/\1\s*>|$)/gi, ' ').replace(/<\/?[a-z!?][^>]*>?/gi, ' '));
/** Everything Claude returns is checked: known types and fields only, strings, trimmed, capped, no markup. */
function sanitize(type, fields) {
  const t = str(type).toLowerCase().trim();
  const f = {};
  if (!fields || typeof fields !== 'object') return null;
  for (const k of Object.keys(fields)) {
    const key = k.toLowerCase();
    if (!FIELDSET.has(key)) continue;
    let v = fields[k];
    if (Array.isArray(v) && (key === 'author' || key === 'editor')) v = v.map(x => typeof x === 'string' ? x : cslName(x)).filter(Boolean).join(' and ');
    v = noTags(v);
    if (!v || /^(n\/?a|null|undefined|unknown|none)$/i.test(v)) continue;
    v = v.slice(0, CAP[key] || 120);
    if (key === 'doi') { v = bareDOI(v); if (!v) continue; }
    else if (key === 'url') { if (!/^https?:\/\/[^\s<>"]+$/i.test(v)) continue; }
    else if (key === 'year') { const m = v.match(/\b(1[0-9]\d\d|20\d\d)\b/); if (!m) continue; v = m[1]; }
    else if (key === 'month') { v = monthNum(v); if (!v) continue; }
    else if (key === 'date' || key === 'urldate') { const m = v.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/); if (!m) continue; v = [m[1], m[2] && pad2(m[2]), m[3] && pad2(m[3])].filter(Boolean).join('-'); }
    else if (key === 'pages') v = normPages(v);
    else if (key === 'isbn') { v = v.replace(/[^\dXx]/g, '').toUpperCase(); if (!/^(\d{9}[\dX]|\d{13})$/.test(v)) continue; }
    else if (key === 'pmid') { if (!/^\d{1,9}$/.test(v)) continue; }
    else if (key === 'author' || key === 'editor') v = splitNames(v.replace(/\s*;\s*/g, ' and ').replace(/\s*&\s*/g, ' and ')).map(n => n.includes(',') || /^\{.*\}$/.test(n) ? n : isOrg(n) ? corp(n) : invertName(n)).join(' and ');
    f[key] = v;
  }
  if (!f.title && !f.author) return null;
  return { type: TYPESET.has(t) ? t : t === 'webpage' || t === 'website' ? 'online' : t === 'conference' ? 'inproceedings' : t === 'thesis' ? 'phdthesis' : t === 'report' ? 'techreport' : 'misc', fields: f };
}
function cleanSources(list) {
  const out = [], seen = new Set();
  (Array.isArray(list) ? list : []).forEach(x => {
    const url = clean(typeof x === 'string' ? x : x && x.url), title = noTags(x && typeof x === 'object' ? x.title : '').slice(0, 200);
    if (!/^https?:\/\/[^\s<>"]+$/i.test(url) || seen.has(url) || out.length >= 8) return;
    seen.add(url); out.push({ url: url.slice(0, 1000), title });
  });
  return out;
}
const SHAPE = `{"items":[{"type":"article","fields":{"author":"Last, First and Last, First","title":"…","journal":"…","year":"2020","volume":"…","number":"…","pages":"12--19","doi":"10.…"}}],"sources":["https://…"]}`;
const RULES = [
  `type is one of: ${TYPES.join(', ')} (online = a web page, incollection = a chapter in an edited book, inproceedings = a conference paper).`,
  `fields may only use these keys: ${FIELDS.join(', ')}. Every value is a string. Leave a key out rather than guess.`,
  'author and editor: "Last, First and Last, First", with an organisation in braces, e.g. "{World Health Organization}".',
  'year is four digits; month is a number 1-12; date and urldate are YYYY-MM-DD; pages use two hyphens, e.g. "12--19"; doi is bare, e.g. "10.1038/nature12373", never a URL.',
  'Keep titles in their original capitalisation and language. Plain text only: no HTML, Markdown or LaTeX.',
];
async function askClaude(sample, prompt, signal, web) {
  const opts = { signal }; if (web) opts.webSearch = true;
  let v, srcs = [];
  try {
    if (typeof sample.json === 'function') v = await sample.json(prompt, opts);
    else { const r = await sample(prompt, opts); srcs = (r && r.sources) || []; const m = str(r && r.text).match(/\{[\s\S]*\}/); v = m ? JSON.parse(m[0]) : null; }
  } catch (e) {
    if (signal && signal.aborted) throw abortErr();
    const code = e && e.code;
    if (code === 'rate_limited') throw fail('busy', 'Claude has looked up a lot just now. Try again in a minute, or fill in the source yourself.');
    if (code === 'not_granted') throw fail('blocked', 'Claude isn’t allowed to look sources up here. Fill in the source yourself, or paste its reference.');
    throw fail('claude', 'Claude couldn’t look that up. Fill in the source yourself, or paste its reference.');
  }
  if (signal && signal.aborted) throw abortErr();
  const items = (v && Array.isArray(v.items) ? v.items : v && v.fields ? [v] : []).slice(0, 5)
    .map(x => x && sanitize(x.type, x.fields)).filter(Boolean)
    .map(s => (s.found = { via:'claude', confidence:'check' }, s));
  return { items, sources: cleanSources([...(v && v.sources || []), ...srcs]) };
}
const KINDNAME = { doi:'DOI', isbn:'ISBN', arxiv:'arXiv identifier', pmid:'PubMed ID (PMID)', url:'web page', search:'title or description', formatted:'reference' };
async function claudeLookup(det, signal) {
  const sample = await getSample();
  if (!sample || !(await canSearch(sample))) return null;
  const what = det.kind === 'url' ? `the web page at this URL: ${JSON.stringify(det.value.slice(0, 1000))}. Give its title, its author (a person or the organisation that publishes it), the site name in howpublished, and its publication date if it shows one`
    : det.kind === 'search' ? `the published work that best matches this title or description: ${JSON.stringify(det.value.slice(0, 500))}. Give up to 3 likely matches, best first`
    : `the work with this ${KINDNAME[det.kind]}: ${JSON.stringify(det.value.slice(0, 500))}`;
  const prompt = [
    `You help a citation manager fill in a bibliography entry. Use web search to find ${what}.`,
    'Use only facts you found on the pages you searched, ideally the publisher’s page, the DOI record, a library catalogue or PubMed. Never invent a detail.',
    ...RULES,
    `Reply with JSON only, exactly in this shape: ${SHAPE}`,
    '"sources" lists the URLs of the pages you took the details from. If you can’t find the work, reply {"items":[],"sources":[]}.',
  ].join('\n');
  const r = await askClaude(sample, prompt, signal, true);
  // an identifier names one work: only the first answer can carry it
  if (det.kind !== 'search') r.items = r.items.slice(0, 1);
  r.items.forEach(s => {
    const f = s.fields;
    if (det.kind === 'doi' && !f.doi) f.doi = det.value;
    if (det.kind === 'isbn' && !f.isbn) f.isbn = det.value;
    if (det.kind === 'pmid' && !f.pmid && /^\d+$/.test(det.value)) f.pmid = det.value;
    if (det.kind === 'arxiv' && !f.eprint) { f.eprint = det.value; f.eprinttype = 'arxiv'; }
    if (det.kind === 'url') { if (!f.url) f.url = det.value; if (!f.urldate) f.urldate = today(); }
  });
  return r;
}

/* ───────── lookup ───────── */
const CHECK_NOTE = 'Claude found these details on the web. Check them against the sources before you cite.';
/** Find a source from what the user typed: an identifier, a URL, a title, a formatted reference or pasted
    BibTeX/RIS/CSL-JSON. opts.claude allows the Claude fallback (pass it only from a click). */
async function lookup(text, opts = {}) {
  const { signal } = opts, useClaude = !!opts.claude;
  if (signal && signal.aborted) throw abortErr();
  const det = detect(text);
  if (!det.value) throw fail('empty', 'Type a DOI, ISBN, URL or title first.');
  if (det.kind === 'bibtex' || det.kind === 'ris' || det.kind === 'csl') {
    const items = parse(det.value);
    if (!items.length) throw fail('unreadable', det.kind === 'bibtex' ? 'Galley couldn’t read that BibTeX. Check that each entry starts with @type{key, and that its braces match.' : `Galley couldn’t read that ${det.kind === 'csl' ? 'CSL-JSON' : det.format === 'medline' ? 'PubMed record' : 'RIS'}. Check it’s complete, or fill in the source yourself.`);
    return { items, via: det.kind === 'bibtex' ? 'BibTeX' : det.kind === 'csl' ? 'CSL-JSON' : det.format === 'medline' ? 'PubMed' : 'RIS' };
  }
  if (det.kind === 'formatted') return lookupFormatted(det.value, signal, useClaude);
  if (offline() && det.kind !== 'url') throw fail('offline', OFFLINE);
  let err;
  try {
    switch (det.kind) {
      case 'doi': return { items: [await byDOI(det.value, signal)], via:'doi.org' };
      case 'isbn': { const s = await byISBN(det.value, signal); return { items:[s], via:s.found.via }; }
      case 'pmid': return { items: [await byPMID(det.value, signal)], via:'PubMed' };
      case 'arxiv': return { items: [await byArxiv(det.value, signal)], via:'arXiv' };
      case 'url': {
        if (useClaude && !offline()) {
          try { const r = await claudeLookup(det, signal); if (r && r.items.length) return { items: r.items.slice(0, 1), via:'claude', sources: r.sources, note: CHECK_NOTE }; }
          catch (e) { if (isAbort(e)) throw e; }
        }
        return { items: [urlSource(det.value)], via:'url', note:'Browsers can’t read another website’s details, so fill in the title and author yourself. Today is set as the date you accessed it.' };
      }
      default: {
        const [cr, ol] = await Promise.allSettled([crossref(det.value, signal, 5), openLibrarySearch(det.value, signal, 3)]);
        if (signal && signal.aborted) throw abortErr();
        let items = cr.status === 'fulfilled' ? cr.value : [];
        const books = ol.status === 'fulfilled' ? ol.value : [];
        // an Open Library book whose title is the query outranks weak Crossref hits
        const q = tokens(det.value).join(' ');
        const bookHit = books.filter(b => tokens(b.fields.title).join(' ') === q || tokens(b.fields.title.split(':')[0]).join(' ') === q);
        if (bookHit.length && !(items[0] && tokens(items[0].fields.title).join(' ') === q)) items = [...bookHit.slice(0, 2), ...items].slice(0, 5);
        // both match the title exactly (a classic and a chapter about it): show the book second, not past the cut
        else if (bookHit.length) items = [items[0], bookHit[0], ...items.slice(1)].slice(0, 5);
        else if (items.length < 5) items = [...items, ...books].slice(0, 5);
        if (items.length) return { items, via: items[0].found.via, note:'Pick the one you mean, then check its details.' };
        err = cr.status === 'rejected' ? cr.reason : fail('not_found', `Nothing matched “${det.value.slice(0, 80)}”. Try the full title, or add an author’s last name.`);
        if (isAbort(err)) throw err;
      }
    }
  } catch (e) { if (isAbort(e)) throw e; err = e; }
  if (useClaude && err && err.code !== 'offline' && err.code !== 'empty') {
    let r = null, cerr = null;
    try { r = await claudeLookup(det, signal); } catch (e) { if (isAbort(e)) throw e; cerr = e; }
    if (r && r.items.length) return { items: r.items, via:'claude', sources: r.sources, note: CHECK_NOTE };
    // where the databases can't be reached (claude.ai), what Claude said is the useful part
    if (err.code === 'blocked' || err.code === 'timeout') {
      if (cerr) throw cerr;
      if (r) throw fail('not_found', det.kind === 'search' ? `Nothing matched “${det.value.slice(0, 80)}”. Try the full title, or add an author’s last name.` : `No details turned up for the ${KINDNAME[det.kind]} ${det.value.slice(0, 80)}. Check it for typos, or fill in the source yourself.`);
    }
  }
  throw err;
}
async function lookupFormatted(text, signal, useClaude) {
  const local = readFormatted(text);
  const doi = local.src.fields.doi;
  if (doi) {
    try { const s = await byDOI(doi, signal); return { items:[s], via:'doi.org' }; }
    catch (e) { if (isAbort(e)) throw e; }
  }
  // Crossref matches formatted references well: take its best hit when the titles agree
  if (!offline()) {
    try {
      const hits = await crossref(text, signal, 3, true);
      const lt = local.src.fields.title;
      // the same title by someone else (a chapter called "Crime and Punishment") isn't a match
      const lead = s => ascii((splitNames(s.fields.author || '')[0] || '').split(',')[0].replace(/^(?:van|von|de|der|del|la|le)\s+/i, ''));
      const la = lead(local.src);
      const best = hits.find(h => lt && similar(h.fields.title, lt) >= 0.85 && (!local.src.fields.year || !h.fields.year || Math.abs(+h.fields.year - +local.src.fields.year) <= 1)
        && (!la || !h.fields.author || lead(h) === la));
      if (best) { best.found = { via:'Crossref', confidence:'exact' }; return { items:[best], via:'Crossref' }; }
    } catch (e) { if (isAbort(e)) throw e; }
  }
  const items = await parseFormatted(text, { signal, claude: useClaude, _local: local });
  if (!items.length) throw fail('unreadable', 'Galley couldn’t read that reference. Fill in the source yourself, or paste it as BibTeX.');
  return { items, via: items[0].found.via, note: items[0].found.via === 'claude' ? 'Claude read this reference. Check the details before you cite.' : 'Galley read this reference itself. Check the details before you cite.' };
}
function similar(a, b) {
  const x = tokens(a), y = tokens(b); if (!x.length || !y.length) return 0;
  const sy = new Set(y); const both = x.filter(t => sy.has(t)).length;
  return 2 * both / (x.length + y.length);
}

/* ───────── formatted references (APA, MLA, Chicago, Harvard, IEEE, Vancouver) ───────── */
const INITS = /^(\p{Lu}\.?[\s-]*){1,4}$/u;
const isGiven = s => INITS.test(s.trim()) || /^(\p{Lu}[\p{Ll}'’-]+\.?|\p{Lu}\.)(\s+(\p{Lu}[\p{Ll}'’-]+|\p{Lu}\.?))*$/u.test(s.trim());
/** Author text in any common style → BibTeX names. */
function parseNameList(s) {
  s = clean(s).replace(/\s*\.\.\.\s*|\s*…\s*/g, ', ').replace(/[,;\s]+$/, '');
  if (!/(^|[\s.,-])\p{Lu}\.$/u.test(s)) s = s.replace(/\.+$/, '');   // keep the full stop of a final initial
  if (!s) return '';
  let others = false;
  s = s.replace(/,?\s*\bet\s+al\b\.?/i, () => { others = true; return ''; });
  s = s.replace(/\s*\((eds?|editors?|hrsg)\.?\)\s*$/i, '');
  const parts = s.split(/\s*(?:,\s*(?:&|and)\s+|\s+&\s+|\s+and\s+|;\s*|,)\s*/).map(x => x.trim()).filter(Boolean);
  const out = [];
  const vanc = parts.length && parts.every(p => /^[\p{L}'’ -]+\s\p{Lu}{1,4}$/u.test(p));
  if (vanc) parts.forEach(p => { const m = p.match(/^(.+)\s(\p{Lu}{1,4})$/u); out.push(`${m[1]}, ${[...m[2]].join('. ')}.`); });
  else {
    const apa = parts.length > 1 && INITS.test(parts[1]);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i], q = parts[i + 1];
      const shortP = p.split(/\s+/).filter(w => !PARTICLE.test(w)).length <= 2 && !/^(\p{Lu}\.\s*)+/u.test(p);
      if (q && shortP && (apa ? INITS.test(q) : i === 0 && isGiven(q))) { out.push(`${p}, ${q}`); i++; }
      else out.push(isOrg(p) && !/,/.test(p) ? corp(p) : invertName(p));
    }
  }
  if (others) out.push('others');
  return joinNames(out);
}
/* IEEE names come first-initials-first and end with a comma before the title: "D. E. Knuth, " "A. Lee and B. Wu, " */
const IEEE_BOOK = /^((?:\p{Lu}\.(?:\s*-?\s*\p{Lu}\.)*\s+(?:\p{Ll}+\s+)*\p{Lu}[\p{L}'’-]+(?:,?\s+(?:Jr|Sr)\.)?(?:,\s*(?:and\s+)?|\s+and\s+|,?\s+et\s+al\.,\s*))+)(\p{Lu}.*)$/u;
const PUBWORD = /\b(press|publish(?:er|ers|ing)|books|verlag|editions?|university|universit[äé]|wiley|springer|elsevier|routledge|penguin|sage|norton|macmillan|pearson|mcgraw|o'reilly|addison|prentice|cambridge|oxford|mit|harper|random house|vintage|knopf|basic|academic|bloomsbury|palgrave|taylor|crc|ieee|acm|siam|ams|world scientific)\b/i;
/** Local reading of a formatted reference: {src, score} (score 0–5: how much of it was read with confidence). */
function readFormatted(text) {
  let t = clean(text).replace(/[‐‑]/g, '-');
  const f = {};
  // identifiers and access notes first, wherever they are
  t = t.replace(/\b(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)(10\.\d{4,9}\/\S+)/i, (m, d) => { f.doi = bareDOI(d); return ''; });
  if (!f.doi) { const d = t.match(/\b10\.\d{4,9}\/\S+/); if (d) { f.doi = bareDOI(d[0]); t = t.replace(d[0], ''); } }
  t = t.replace(/\b(?:Retrieved|Accessed|Available)(?:\s+(?:on|from|at))?\s*:?\s*((?:[A-Z][a-z]+\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Z][a-z]+\.?\s+\d{4}|\d{4}-\d{2}-\d{2}))?,?\s*(?:from\s*)?/i, (m, d) => { if (d) { const x = new Date(d.replace(/\./g, '')); if (!isNaN(x)) f.urldate = `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; } return ' '; });
  t = t.replace(/<?(https?:\/\/[^\s<>]+?)>?(?=[\s,]|\.?$)/i, (m, u) => { f.url = u.replace(/[.,;]+$/, ''); return ''; });
  if (!f.url) t = t.replace(/(^|\s)((?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|int|io|co|uk|de|fr|info|ac\.[a-z]{2})\/[^\s,]*)/i, (m, sp, u) => { f.url = 'https://' + u.replace(/[.,;]+$/, ''); return sp; });
  t = t.replace(/\b(?:PMID|PubMed ID)\s*:?\s*(\d{1,9})\.?/i, (m, n) => { f.pmid = n; return ''; }).replace(/\bPMCID:\s*PMC\d+\.?/i, '');
  t = t.replace(/\barXiv:\s*(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(v\d+)?(\s*\[[^\]]+\])?\.?/i, (m, id) => { f.eprint = id; f.eprinttype = 'arxiv'; return ''; });
  t = t.replace(/\bISBN(?:-1[03])?:?\s*([\dXx-]{10,17})\.?/, (m, i) => { f.isbn = i.replace(/-/g, '').toUpperCase(); return ''; });
  t = t.replace(/\s+([.,;])/g, '$1').replace(/[\s.,;]+$/, '').trim();
  let type = 'misc', authors = '', title = '', rest = '', score = 0, ie;
  const yearRe = /\b(1[5-9]\d\d|20\d\d)[a-z]?\b/;
  // 1. a quoted title (MLA, Chicago, IEEE, Harvard for articles)
  const q = t.match(/[“"]([^”"]{3,}?)[,.]?[”"]/);
  // 2. APA/Harvard: "Authors (2020). Title." or "Authors (2020) Title."
  const apa = t.match(/^(.*?)\s*\(((?:1[5-9]\d\d|20\d\d)[a-z]?|n\.d\.)(?:,\s*([^)]+))?\)\.?\s*(.*)$/);
  if (q) {
    title = q[1].trim();
    authors = t.slice(0, q.index).trim();
    rest = t.slice(q.index + q[0].length).trim();
    const y = authors.match(/[.(,]\s*\(?(1[5-9]\d\d|20\d\d)[a-z]?\)?\.?\s*$/);
    if (y) { f.year = y[1]; authors = authors.slice(0, y.index); }
  } else if (apa && apa[1].length < 1000) {
    authors = apa[1]; if (/^\d/.test(apa[2])) f.year = apa[2].slice(0, 4);
    if (apa[3]) { const mo = monthNum(apa[3].split(/\s+/)[0]); if (mo) f.month = mo; const dd = apa[3].match(/\b(\d{1,2})\b/); if (mo && dd && f.year) f.date = `${f.year}-${pad2(mo)}-${pad2(dd[1])}`; }
    const body = apa[4];
    const cut = sentenceEnd(body);
    title = body.slice(0, cut).trim(); rest = body.slice(cut + 1).trim();
    // Harvard runs on with commas: "Title, Journal, 585(7825), pp. 357–362"
    const hv = !rest && title.match(/^(.+?),\s*((?:In:?\s+)?[^,]+,\s*(?:vol\.?\s*)?\d+\s*[(,:].*)$/i);
    if (hv) { title = hv[1]; rest = hv[2]; }
  } else if ((ie = t.match(IEEE_BOOK))) {
    // 3. IEEE without quotes, i.e. a book: "D. E. Knuth, The Art of Computer Programming, 3rd ed. Reading, MA: Addison-Wesley, 1997"
    authors = ie[1].replace(/,?\s*et\s+al\.,?\s*$/, ', et al.');
    const body = ie[2], ed = body.match(/^(.*?),\s*(\d+)(?:st|nd|rd|th)\s+ed\.\s*(.*)$/i);
    if (ed) { title = ed[1]; f.edition = ed[2]; rest = ed[3]; }
    else { const c = sentenceEnd(body); title = body.slice(0, c); rest = body.slice(c + 1); }
  } else {
    // 4. "Authors. Title. Rest" (Vancouver, Chicago notes-free, plain); a "2020." sentence after the names is the year
    const parts = []; let s = t;
    for (let k = 0; k < 3 && s; k++) { const c = sentenceEnd(s, k === 0); parts.push(s.slice(0, c).trim()); s = s.slice(c + 1).trim(); }
    if (s) parts.push(s);
    authors = parts[0] || '';
    // Chicago author-date: "Kuhn, Thomas S. 1962. The Structure…"
    const yn = authors.match(/[.,]?\s+(1[5-9]\d\d|20\d\d)[a-z]?$/);
    if (yn) { f.year = yn[1]; authors = authors.slice(0, yn.index); }
    let i = 1;
    if (parts[i] && /^(1[5-9]\d\d|20\d\d)[a-z]?$/.test(parts[i])) { f.year = parts[i].slice(0, 4); i++; }
    title = parts[i] || ''; rest = parts.slice(i + 1).join('. ');
  }
  authors = authors.replace(/[,\s]+$/, '');
  if (authors) {
    f.author = parseNameList(authors);
    // names start with a capital (or a particle, or are braced organisations); anything else wasn't a name list
    const okNames = splitNames(f.author).every(n => /^(\{|others$|\p{Lu}|(van|von|de|der|del|della|di|da|du|la|le|ter|ten)\s)/u.test(n));
    if (f.author && okNames) score++; else delete f.author;
  }
  title = title.replace(/^[“"‘']([^]*)[”"’']$/, '$1').replace(/^[“"]|[”"]$/g, '').replace(/[.,]$/, '').trim();
  // an edition in the title "(2nd ed.)"
  title = title.replace(/\s*\((\d+)(?:st|nd|rd|th)\s+ed\.?\)/i, (m, n) => { f.edition = n; return ''; });
  if (title) { f.title = title; score += title.split(/\s+/).length >= 2 ? 1 : 0.5; }
  rest = rest.replace(/^[.,\s]+/, '').replace(/\b(\d+)(?:st|nd|rd|th)\s+(?:ed\.|edition)[,.]?\s*/i, (m, n) => { if (!f.edition) f.edition = n; return ''; });
  // thesis
  const THESIS = /\[?(Doctoral dissertation|PhD thesis|Ph\.D\. thesis|PhD diss\.|Dissertation|Master['’]s thesis|MA thesis|MSc thesis)[,.]?\s*([^\]]*)\]?/i;
  const thT = f.title && f.title.match(/\s*\[(Doctoral dissertation|Master['’]s thesis)[^\]]*\]\s*$/i);
  if (thT) { rest = thT[0].trim() + ' ' + rest; f.title = f.title.slice(0, thT.index).trim(); }
  const th = rest.match(THESIS);
  if (th) { type = /master|ma thesis|msc/i.test(th[1]) ? 'mastersthesis' : 'phdthesis'; const sch = clean(th[2].replace(/\b(1[5-9]\d\d|20\d\d)\b/, '').replace(/[.,]+$/, '')); if (sch) f.school = sch; rest = ''; }
  // "In Editors (Eds.), Book title (pp. 1–10). Publisher."
  const inn = rest.match(/^In:?\s+(.*)$/i);
  if (!th && inn) {
    let r = inn[1];
    const ed = r.match(/^(.*?)\s*\((?:Eds?|eds?|Hrsg)\.?\),?\s*/) || r.match(/^(?:edited by|ed\. by)\s+(.*?),\s*/i);
    if (ed && ed[1].length < 300) { f.editor = parseNameList(ed[1]); r = r.slice(ed.index + ed[0].length); }
    const pp = r.match(/\(?\bpp?\.\s*([A-Za-z]?\d+\s*[-–—]+\s*[A-Za-z]?\d+|[A-Za-z]?\d+)\)?/);
    if (pp) { f.pages = normPages(pp[1]); }
    const stop = r.search(/\s*\((?:pp?\.|vol)|,\s*(?:pp?\.|vol\.|(?:1[5-9]|20)\d\d\b)/i);
    const bt = stop >= 0 ? r.slice(0, stop) : r.slice(0, sentenceEnd(r));
    if (bt) f.booktitle = bt.replace(/[.,]+$/, '').trim();
    const after = pp ? r.slice(r.indexOf(pp[0]) + pp[0].length) : r.slice(bt.length);
    const pub = after.replace(/^[).,\s]+/, '').replace(yearRe, '').replace(/[.,\s]+$/, '').trim();
    if (pub) setPublisher(f, pub);
    type = /\bproc\b|proceedings|conference|\bconf\b|symposium|workshop|congress|meeting/i.test(f.booktitle || '') ? 'inproceedings' : 'incollection';
    score++;
  } else if (!th) {
    // a journal: "Nature, 585(7825), 357–362" / "Nature 585 (7825): 357–62" / "Nature. 2020;585(7825):357-62" / "Nature, vol. 585, no. 7825, pp. 357–362, 2020"
    const r = rest;
    const vi = r.match(/(\d+)\s*\(([^)]+)\)\s*[:,]?\s*(?:pp?\.\s*)?([A-Za-z]?\d+(?:\s*[-–—]+\s*[A-Za-z]?\d+)?)?/);
    const vol = r.match(/\bvol(?:ume)?\.?\s*(\d+)/i), no = r.match(/\b(?:no|issue|iss)\.?\s*(\d+)/i), pp = r.match(/\bpp?\.\s*([A-Za-z]?\d+(?:\s*[-–—]+\s*[A-Za-z]?\d+)?)/i);
    const vc = !vi && r.match(/(?:^|[\s,;])(\d+)\s*:\s*([A-Za-z]?\d+(?:\s*[-–—]+\s*[A-Za-z]?\d+)?)/);
    if (vi || vol || vc) {
      type = 'article';
      if (vi) { f.volume = vi[1]; f.number = vi[2].trim(); if (vi[3]) f.pages = normPages(vi[3]); }
      else if (vc) { f.volume = vc[1]; f.pages = normPages(vc[2]); }
      if (vol) f.volume = vol[1];
      if (no) f.number = no[1];
      if (pp) f.pages = normPages(pp[1]);
      const jEnd = r.search(/[,.;]?\s*(?:\bvol\b|\d+\s*[(:]|\b\d{1,4}\b,|\d{4};)/i);
      let j = (jEnd > 0 ? r.slice(0, jEnd) : r.split(/[,.]/)[0]).replace(/[.,\s]+$/, '').trim();
      j = j.replace(/\s*\b(1[5-9]\d\d|20\d\d)$/, '');
      if (j && j.length < 250) { f.journal = j; score++; }
      if (!f.year) { const y = r.match(yearRe); if (y) f.year = y[1]; }
    } else {
      // a full date after the container: a newspaper or magazine article ("The New York Times, May 3, 2021")
      const dm = r.match(/,?\s*(?:([A-Z][a-z]{2,8})\.?\s+(\d{1,2}),?\s+(\d{4})|(\d{1,2})\s+([A-Z][a-z]{2,8})\.?\s+(\d{4}))/);
      const mo = dm && monthNum(dm[1] || dm[5]);
      if (dm && mo) {
        const y = dm[3] || dm[6], day = dm[2] || dm[4];
        if (!f.year) f.year = y;
        if (y === f.year) { f.month = mo; f.date = `${y}-${pad2(mo)}-${pad2(day)}`; }
        const j = r.slice(0, dm.index).replace(/[.,\s]+$/, '').trim();
        if (j && j.length < 120 && !/\d/.test(j)) { type = 'article'; f.journal = j; score++; }
      }
    }
    if (type !== 'article' && !vi && !vol && !vc) {
      const r2 = r.replace(yearRe, m => { if (!f.year) f.year = m.slice(0, 4); return ''; }).replace(/\(\s*\)|,\s*,/g, '').replace(/^[\s.,]+|[\s.,]+$/g, '').trim();
      if (r2 && (PUBWORD.test(r2) || /^[\p{Lu}][\p{L} .'-]+:\s*\S/u.test(r2)) && !f.url) { type = 'book'; setPublisher(f, r2); score++; }
      else if (f.url) { type = 'online'; if (r2) f.howpublished = r2; }
      else if (r2) { f.howpublished = r2; if (/^[\p{Lu}]/u.test(r2) && r2.length < 80 && !/\d/.test(r2)) { type = 'book'; setPublisher(f, r2); delete f.howpublished; } }
      else if (!f.url && f.title) type = 'book';
    }
  }
  if (!f.year) { const y = t.match(/\((1[5-9]\d\d|20\d\d)[a-z]?\)/) || t.match(yearRe); if (y) f.year = y[1].slice(0, 4); }
  if (f.year) score++;
  if (f.doi || f.url || f.isbn || f.pmid || f.eprint) score++;
  if (f.eprint && type === 'misc') type = 'misc';
  if (type === 'online' && !f.urldate) f.urldate = today();
  Object.keys(f).forEach(k => { f[k] = clean(f[k]); if (!f[k]) delete f[k]; });
  return { src: { type, fields: f, found: { via:'text', confidence:'check' } }, score: Math.min(5, score) };
}
function setPublisher(f, s) {
  s = clean(s).replace(/[.,]+$/, '');
  const m = s.match(/^([^:]{2,60}):\s*(.+)$/);   // Chicago "New York: Penguin"
  if (m) { f.address = m[1].trim(); f.publisher = m[2].trim(); }
  else { const c = s.match(/^(.+?),\s*([^,]{2,40})$/); if (c && PUBWORD.test(c[1]) && !PUBWORD.test(c[2])) { f.publisher = c[1].trim(); f.address = c[2].trim(); } else f.publisher = s; }
}
/** Index of the end of the first sentence: a ". " (or "? " "! ") that isn't after an initial or an abbreviation. */
function sentenceEnd(s, names) {
  const re = /([.?!])(\s+|$)/g; let m;
  while ((m = re.exec(s))) {
    const before = s.slice(0, m.index), w = (before.match(/(\S+)$/) || ['', ''])[1];
    // in a name list "et al." ends the names (Vancouver: "Zhou P, Yang XL, et al. A pneumonia…")
    if (m[1] === '.' && names && w === 'al' && /\bet\s+al$/.test(before)) return m.index;
    if (m[1] === '.' && (/^\p{Lu}$/u.test(w) || /^(\p{Lu}\.)+\p{Lu}$/u.test(w) || /^(al|eds?|vol|no|pp?|Jr|Sr|St|Dr|Mr|Mrs|Ms|Inc|Ltd|Co|vs|ed|rev|trans|Univ|Dept)$/i.test(w))) continue;
    // in a name list, "Smith, J." is followed by more names: keep going while the next word is a name, not a title
    if (names && /,\s*\p{Lu}\.?$/u.test(before)) continue;
    return m.index;
  }
  return s.length;
}
/** A reference already formatted in some style → [Source]. Galley reads it itself; when that's not confident
    and Claude is available (claude.ai), Claude reads it (no web search). */
async function parseFormatted(text, opts = {}) {
  const { signal } = opts;
  if (signal && signal.aborted) throw abortErr();
  const t = clean(text);
  if (!t) return [];
  const local = opts._local || readFormatted(t);
  if (local.score >= 4 || opts.claude === false) return local.score >= 3 ? [local.src] : [];
  const sample = await getSample();
  if (sample) {
    const prompt = [
      'You help a citation manager. Split this formatted bibliography reference into BibTeX-style fields. Copy the text exactly as written; add nothing that isn’t in the reference.',
      `Reference: ${JSON.stringify(t.slice(0, 1500))}`,
      ...RULES,
      `Reply with JSON only, exactly in this shape: ${SHAPE.replace(',"sources":["https://…"]', '')}`,
      'If it isn’t a reference, reply {"items":[]}.',
    ].join('\n');
    try {
      const r = await askClaude(sample, prompt, signal, false);
      if (r.items.length) return r.items.slice(0, 1);
    } catch (e) { if (isAbort(e)) throw e; }
  }
  return local.score >= 3 ? [local.src] : [];
}

/* ───────── parse: BibTeX, RIS, CSL-JSON, MEDLINE ───────── */
const RAWKEYS = new Set(['url', 'doi', 'urldate', 'date', 'isbn', 'issn', 'eprint', 'eprinttype', 'pmid', 'year', 'month', 'file', 'langid']);
const NAMEKEYS = new Set(['author', 'editor', 'translator']);
/** A BibTeX field value as read by Galley's parser → the plain string a Source holds (inverse of texValue). */
function fromTeX(k, v) {
  v = str(v);
  if (k === 'doi') return bareDOI(v) || clean(v);
  if (k === 'month') return monthNum(v) || clean(v);
  if (k === 'pages') return normPages(v);
  if (RAWKEYS.has(k)) return clean(v.replace(/\\([_%#&])/g, '$1'));
  if (G.accentsToUnicode) v = G.accentsToUnicode(v);
  v = v.replace(/\{(\\[a-zA-Z]+)\s*\}/g, '$1{}');   // {\TeX}book → \TeX{}book, so the command keeps apart from the next letter
  if (!NAMEKEYS.has(k)) for (let i = 0; i < 6; i++) { const w = v.replace(/(^|[^\\a-zA-Z])\{([^{}]*)\}/g, '$1$2'); if (w === v) break; v = w; }
  v = v.replace(/\\textasciitilde\{\}/g, '~').replace(/\\textbackslash\{\}/g, '\\');
  v = mapOutsideMath(v, s => s.replace(/\\([&%#_])/g, '$1').replace(/\\([{}])/g, '$1'));
  return clean(v);
}
/** A Source field → BibTeX value text (without the outer braces). */
function texValue(k, v) {
  v = clean(v);
  if (k === 'doi') v = bareDOI(v) || v;
  if (RAWKEYS.has(k)) return v.replace(/[{}]/g, c => c === '{' ? '%7B' : '%7D');
  if (k === 'pages') v = normPages(v);
  // escape TeX specials outside $…$ math; an escaped one stays as it is
  v = mapOutsideMath(v, s => s.replace(/(?<!\\)[&%#_]/g, '\\$&'));
  if (!balanced(v)) v = v.replace(/(?<!\\)[{}]/g, '\\$&');
  else if (k === 'title') v = mapOutsideMath(v, protectCaps);
  return v;
}
function mapOutsideMath(s, fn) {
  const parts = s.split(/(\$\$[^$]*\$\$|(?<!\\)\$[^$]*(?<!\\)\$)/);
  return parts.map((p, i) => i % 2 ? p : fn(p)).join('');
}
function balanced(s) { let d = 0; for (let i = 0; i < s.length; i++) { if (s[i] === '\\') { i++; continue; } if (s[i] === '{') d++; else if (s[i] === '}' && --d < 0) return false; } return d === 0; }
/** Braces around words BibTeX styles would otherwise lowercase: acronyms and inner capitals (NumPy, DNA, U-Net, iPhone). */
function protectCaps(v) {
  // whole words only: not a command name (\emph), not already braced
  return v.replace(/(?<![\\\p{L}\p{N}{'’-])[\p{L}\p{N}][\p{L}\p{N}'’-]*(?![\p{L}\p{N}}])/gu, w => {
    const caps = (w.match(/\p{Lu}/gu) || []).length;
    return caps >= 2 || /\p{Ll}\p{Lu}/u.test(w) || /^\p{Lu}\d/u.test(w) ? `{${w}}` : w;
  });
}
const BIBTYPE = { conference:'inproceedings', electronic:'online', www:'online', webpage:'online', website:'online', thesis:'phdthesis', report:'techreport', data:'dataset', patent:'misc' };
function parseBibTeX(text) {
  if (typeof G.parseBib !== 'function') return [];
  const doc = { bib: G.dict ? G.dict() : Object.create(null), issues: [] };
  // keys in source order (an object would list numeric-looking keys first)
  const order = [];
  text.replace(/@\s*([a-zA-Z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/g, (m, t, k) => { if (!/^(string|comment|preamble)$/i.test(t)) order.push(k); return m; });
  try { G.parseBib(text, 0, doc); } catch (e) { return []; }
  const keys = [...new Set([...order.filter(k => own(doc.bib, k)), ...Object.keys(doc.bib)])];
  return keys.map(k => {
    const e = doc.bib[k], f = {};
    Object.keys(e.fields || {}).forEach(n => {
      let name = n.toLowerCase(); if (name === 'abstract' || name === 'file' || name === 'keywords' || name === 'mendeley-tags') return;
      if (name === 'journaltitle' && !e.fields.journal) name = 'journal'; if (name === 'location' && !e.fields.address) name = 'address'; if (name === 'archiveprefix' && !e.fields.eprinttype) name = 'eprinttype';
      const v = fromTeX(name, e.fields[n]); if (v) f[name] = name === 'eprinttype' ? v.toLowerCase() : v;
    });
    const type = BIBTYPE[e.type] || e.type;
    return { type, fields:f, key:k, found:{ via:'BibTeX', confidence:'exact' } };
  });
}
const RISTYPE = { JOUR:'article', JFULL:'article', MGZN:'article', NEWS:'article', EJOUR:'article', INPR:'article', ABST:'article', BOOK:'book', EBOOK:'book', EDBOOK:'book', CHAP:'incollection', ECHAP:'incollection', CONF:'inproceedings', CPAPER:'inproceedings', THES:'phdthesis', RPRT:'techreport', ELEC:'online', WEB:'online', BLOG:'online', DATA:'dataset', COMP:'software', GEN:'misc', UNPB:'misc', MANSCPT:'misc' };
function parseRIS(text) {
  const out = [];
  let cur = null, last = null;
  const recs = [];
  text.replace(/\r\n?/g, '\n').split('\n').forEach(line => {
    const m = line.match(/^([A-Z][A-Z0-9])  -\s?(.*)$/);
    if (!m) { if (cur && last && line.trim()) cur[last][cur[last].length - 1] += ' ' + line.trim(); return; }
    const [, tag, val] = m;
    if (tag === 'TY') { cur = { TY:[val.trim()] }; recs.push(cur); last = 'TY'; return; }
    if (!cur) return;
    if (tag === 'ER') { cur = null; return; }
    (cur[tag] = cur[tag] || []).push(val.trim()); last = tag;
  });
  recs.forEach(r => {
    const g = k => (r[k] || []).map(clean).filter(Boolean);
    const one = (...ks) => { for (const k of ks) { const v = g(k)[0]; if (v) return v; } return ''; };
    const ty = (one('TY') || 'GEN').toUpperCase();
    let type = RISTYPE[ty] || 'misc';
    // Zotero and EndNote put the thesis kind in M3 ("Master's thesis", "PhD Thesis")
    if (type === 'phdthesis' && /master|m\.?a\.? thesis|m\.?sc|mphil/i.test(one('M3') + ' ' + one('TA'))) type = 'mastersthesis';
    const f = {};
    const au = [...g('AU'), ...g('A1')].map(n => n.includes(',') ? suffixLast(n.replace(/,\s*$/, '')) : isOrg(n) ? corp(n) : invertName(n));
    if (au.length) f.author = joinNames([...new Set(au)]);
    const ed = [...g('ED'), ...(type === 'incollection' || type === 'inproceedings' ? g('A2') : [])].map(n => n.includes(',') ? n : invertName(n));
    if (ed.length) f.editor = joinNames([...new Set(ed)]);
    const title = one('TI', 'T1', 'CT'); if (title) f.title = title;
    const cont = one('T2', 'JF', 'JO', 'JA', 'BT', 'J2');
    if (type === 'article') { const j = one('JF', 'T2', 'JO', 'JA', 'J2'); if (j) f.journal = j; }
    else if (type === 'incollection' || type === 'inproceedings') { const b = one('BT', 'T2'); if (b) f.booktitle = b; const se = one('T3'); if (se) f.series = se; }
    else if (type === 'book') { const se = one('T3', 'T2'); if (se && se !== title) f.series = se; }
    else if (cont && type === 'online') f.howpublished = cont;
    const py = one('PY', 'Y1', 'DA'); const ym = py.match(/(\d{4})(?:[/-](\d{1,2}))?(?:[/-](\d{1,2}))?/);
    if (ym) { f.year = ym[1]; const da = one('DA').match(/(\d{4})[/-](\d{1,2})(?:[/-](\d{1,2}))?/) || ym; if (da[2] && +da[2]) f.month = String(+da[2]); if (da[3] && +da[3] && da[2]) f.date = `${da[1]}-${pad2(da[2])}-${pad2(da[3])}`; }
    const vl = one('VL'); if (vl) f.volume = vl;
    const is = one('IS', 'M1'); if (is && type !== 'book') f.number = is;
    const sp = one('SP'), ep = one('EP'); if (sp) f.pages = normPages(ep && !sp.includes('-') ? `${sp}-${ep}` : sp);
    const pb = one('PB'); if (pb && type !== 'article') { if (type === 'phdthesis' || type === 'mastersthesis') f.school = pb; else if (type === 'techreport') f.institution = pb; else f.publisher = pb; }
    const cy = one('CY', 'PP'); if (cy) f.address = cy;
    const et = one('ET'); if (et) f.edition = et.replace(/(st|nd|rd|th)?\s*(ed\.?|edition)$/i, '').trim();
    const sn = one('SN');
    // SN may hold several ISBNs ("978-… (print) 978-… (online)"): the first is the one to cite
    if (sn) { const d = (sn.match(/[\dXx][\dXx-]{7,15}[\dXx]/) || [sn])[0].replace(/[^\dXx]/g, ''); if (/^(book|incollection|inbook)$/.test(type) || d.length >= 10) f.isbn = d.toUpperCase(); else f.issn = sn; }
    const doi = bareDOI(one('DO') || g('UR').find(u => /doi\.org\/10\./.test(u)) || ''); if (doi) f.doi = doi;
    const url = g('UR').find(u => /^https?:/i.test(u) && !/doi\.org\/10\./i.test(u)); if (url) f.url = url;
    const y2 = one('Y2').match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/); if (y2) f.urldate = `${y2[1]}-${pad2(y2[2])}-${pad2(y2[3])}`;
    const la = one('LA'); if (la && !/^en/i.test(la)) f.language = la;
    const n1 = one('N1'); if (n1 && n1.length < 300 && !/^<p>/.test(n1)) f.note = n1;
    if (type === 'techreport') { const no = one('IS', 'M1', 'VL'); if (no) { f.number = no; delete f.volume; } }
    if (f.title || f.author) out.push({ type, fields:f, found:{ via:'RIS', confidence:'exact' } });
  });
  return out;
}
/** "Mukundan, Srinivasan Jr" → "Mukundan, Jr, Srinivasan" (BibTeX's place for Jr., Sr., III). */
const suffixLast = n => n.replace(/^([^,]+),\s*(.+?),?\s+(Jr\.?|Sr\.?|II|III|IV)$/, '$1, $3, $2');
function parseMedline(text) {
  const out = [];
  text.replace(/\r\n?/g, '\n').split(/\n\s*\n(?=PMID-)/).forEach(block => {
    const r = {}; let last = null;
    block.split('\n').forEach(line => {
      const m = line.match(/^([A-Z]{2,4})\s*- (.*)$/);
      if (m) { last = m[1]; (r[last] = r[last] || []).push(m[2]); }
      else if (last && /^\s{4,}\S/.test(line)) r[last][r[last].length - 1] += ' ' + line.trim();
    });
    if (!r.PMID) return;
    const one = k => clean((r[k] || [])[0]);
    const f = {};
    // full names (FAU, FED) where PubMed has them, else "Smith JA" (AU, ED) as "Smith, J. A."
    const people = (full, short) => (full || []).length ? full.map(n => suffixLast(clean(n))) : (short || []).map(clean).map(n => { const m = n.match(/^(.+?)\s+([A-Z]{1,4})$/); return m ? `${m[1]}, ${[...m[2]].join('. ')}.` : n; });
    const names = people(r.FAU, r.AU), eds = people(r.FED, r.ED);
    if (eds.length) f.editor = joinNames(eds);
    (r.CN || []).forEach(c => names.push(corp(c)));
    if (names.length) f.author = joinNames(names);
    const book = !!r.BTI;
    const ti = (one('TI') || one('BTI')).replace(/\(\(R\)\)/g, '®'); if (ti) f.title = ti.replace(/\.$/, '');
    if (book && r.TI) f.booktitle = one('BTI').replace(/\(\(R\)\)/g, '®');
    // NLM writes journal titles in sentence case ("The New England journal of medicine"); styles want title case
    const j = one('JT') || one('TA'); if (j && !book) f.journal = j.replace(/(^|\s)(\p{Ll}+)(?=\s|$)/gu, (m, sp, w) => sp + (STOP.has(w) && sp ? w : w[0].toUpperCase() + w.slice(1)));
    const dp = one('DP').match(/^(\d{4})(?:\s+([A-Za-z]{3}))?(?:\s+(\d{1,2}))?/);
    if (dp) { f.year = dp[1]; const mo = monthNum(dp[2] || ''); if (mo) { f.month = mo; if (dp[3]) f.date = `${dp[1]}-${pad2(mo)}-${pad2(dp[3])}`; } }
    if (one('VI')) f.volume = one('VI');
    if (one('IP')) f.number = one('IP');
    if (one('PG')) f.pages = normPages(one('PG'));
    const ids = [...(r.AID || []), ...(r.LID || [])];
    const doi = ids.find(x => /\[doi\]/.test(x)); if (doi) f.doi = bareDOI(doi.replace(/\s*\[doi\]/, ''));
    if (r.PB) f.publisher = one('PB');
    if (r.PL && book) f.address = one('PL');
    f.pmid = one('PMID');
    const la = one('LA'); if (la && !/^eng/i.test(la)) f.language = la;
    out.push({ type: book ? (r.TI ? 'incollection' : 'book') : 'article', fields:f, found:{ via:'PubMed', confidence:'exact' } });
  });
  return out;
}
/** BibTeX, RIS, CSL-JSON (an item, an array or {items}) or PubMed MEDLINE text → [Source]; [] if none. */
function parse(text) {
  const t = str(text).replace(/^\uFEFF/, '').trim();
  if (!t) return [];
  try {
    if (/^[[{]/.test(t)) {
      let o = null; try { o = JSON.parse(t); } catch (e) { o = null; }
      if (o) {
        const list = Array.isArray(o) ? o : Array.isArray(o.items) ? o.items : o.message && o.message.items ? o.message.items : [o.message && !o.type ? o.message : o];
        return list.filter(x => x && typeof x === 'object').map(x => { const s = fromCSL(x); s.found = { via:'CSL-JSON', confidence:'exact' }; if (x.id && typeof x.id === 'string' && /^[\w:.-]+$/.test(x.id) && !/^https?:/.test(x.id)) s.key = x.id; return s; }).filter(s => s.fields.title || s.fields.author);
      }
    }
    if (/^PMID- \d+/m.test(t)) return parseMedline(t);
    if (/^TY {2}- /m.test(t)) return parseRIS(t);
    if (/@\s*[a-zA-Z]+\s*[{(]/.test(t)) return parseBibTeX(t);
  } catch (e) { /* unreadable: fall through */ }
  return [];
}

/* ───────── toBibTeX, makeKey ───────── */
const ORDER = ['author', 'editor', 'title', 'journal', 'booktitle', 'series', 'edition', 'chapter', 'volume', 'number', 'pages', 'year', 'month', 'date', 'publisher', 'organization', 'institution', 'school', 'address', 'type', 'howpublished', 'version', 'isbn', 'issn', 'doi', 'eprint', 'eprinttype', 'pmid', 'url', 'urldate', 'language', 'note'];
const MONTHMACRO = MONTHS;
/** A Source → one BibTeX entry with a stable field order, braced values and TeX specials escaped. */
function toBibTeX(source, key) {
  const s = source || {}, f = s.fields || {};
  const type = (str(s.type).toLowerCase().replace(/[^a-z]/g, '') || 'misc');
  key = str(key || s.key).replace(/[^\w:.+/-]/g, '') || makeKey(s, []);
  const names = Object.keys(f).filter(k => /^[a-z][\w-]*$/i.test(k) && clean(f[k]));
  const ks = [...ORDER.filter(k => names.includes(k)), ...names.filter(k => !ORDER.includes(k)).sort()];
  const lines = ks.map(k => {
    if (k === 'month') { const m = monthNum(f[k]); if (m) return `  month = ${MONTHMACRO[+m - 1]}`; }
    return `  ${k} = {${texValue(k, f[k])}}`;
  });
  return `@${type}{${key},\n${lines.join(',\n')}\n}`;
}
/** 'smith2020deep': first author's last name (ASCII), year, first significant title word; b, c… if taken. */
function makeKey(source, existing) {
  const f = (source && source.fields) || {};
  const n = splitNames(f.author || f.editor || '')[0] || '';
  let last = '';
  if (/^\{.*\}$/.test(n)) last = n.slice(1, -1).split(/\s+/).map(ascii).find(w => w.length > 1 && !STOP.has(w)) || '';
  else if (n.includes(',')) last = ascii(n.split(',')[0]);
  else last = ascii(n.split(/\s+/).pop());
  const year = (str(f.year).match(/\d{4}/) || str(f.date).match(/\d{4}/) || [''])[0];
  const words = tokens(fromTeX('title', f.title || '')).map(ascii).filter(w => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));
  const word = words[0] || '';
  // no author: the title word leads ('numpy2020'), as BibTeX tools do
  let base = (last ? last + year + word : word + year).slice(0, 40) || 'ref';
  if (!/^[a-z]/.test(base)) base = 'ref' + base;
  const has = existing instanceof Set ? k => existing.has(k)
    : existing instanceof Map ? k => existing.has(k)
    : Array.isArray(existing) ? (s => k => s.has(k))(new Set(existing))
    : existing && typeof existing === 'object' ? k => own(existing, k) : () => false;
  if (!has(base)) return base;
  for (let i = 1; i < 26 * 27; i++) {
    const suf = i < 26 ? String.fromCharCode(97 + i) : String.fromCharCode(96 + Math.floor(i / 26)) + String.fromCharCode(97 + i % 26);
    if (!has(base + suf)) return base + suf;
  }
  return base + Date.now().toString(36);
}

window.GalleyCite = { detect, lookup, parse, parseFormatted, toBibTeX, makeKey, fromCSL,
  // helpers the citation sheet may reuse
  isbnOK, normPages, bareDOI, monthNum, splitNames, invertName, parseNameList, today, TYPES, FIELDS,
  _readFormatted: readFormatted };
})();
