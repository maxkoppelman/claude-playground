/* Galley core: parsing, numbering, inline and block rendering, LaTeX export, editor highlighting, completion data.
   Exposes window.Galley. Loaded after plot.js and before paginate.js. */
(() => {
'use strict';
/* ───────────── sample ───────────── */
const SAMPLE = String.raw`---
title: The Shape of a Hanging Chain
author: A. N. Author; B. Coauthor
affiliation: Department of Applied Mathematics
date: today
abstract: A flexible chain hung from two points settles into the curve that minimises its potential energy. We derive that curve, the catenary, from a variational principle, prove it is the unique minimiser, and measure how far it strays from the parabola Galileo compared it to.
font: classic
paper: letter
columns: 1
fontsize: 11pt
---

\newcommand{\dd}{\,\mathrm{d}}

# Introduction {#sec:intro}

Galileo compared a hanging chain to a parabola.^[In the *Two New Sciences* (1638) he described the hanging chain as closely approximating a parabola.] The exact curve was found in 1691, independently by Leibniz, Huygens and Johann Bernoulli [@bernoulli1691; @truesdell1960]. It is called the *catenary*, from the Latin *catena*, a chain.

We derive the catenary in @sec:derivation, show in @thm:unique that it is the only minimiser, and measure its distance from the parabola in @sec:compare.

# Derivation {#sec:derivation}

Let the chain have uniform linear density $\rho$ and hang in a gravitational field $g$. Writing its shape as a graph $y(x)$ over $[-a, a]$, the potential energy and the length are

$$
U[y] = \rho g \int_{-a}^{a} y\sqrt{1 + y'^2}\dd x,
\qquad
L[y] = \int_{-a}^{a} \sqrt{1 + y'^2}\dd x.
$$ {#eq:energy}

We minimise $U$ subject to $L = \ell$ with a Lagrange multiplier $\lambda$. The integrand in @eq:energy does not depend on $x$, so the Beltrami identity gives a first integral, which integrates once more:

\begin{equation}\label{eq:catenary}
y(x) = c \cosh\left(\frac{x}{c}\right) - \lambda .
\end{equation}

The constant $c = T_0 / \rho g$ is the ratio of the horizontal tension to the weight per unit length.[^tension]

[^tension]: The horizontal component of tension is the same at every point of the chain, since no horizontal force acts on it.

::: theorem Uniqueness {#thm:unique}
For every length $\ell > 2a$ there is exactly one $c > 0$ for which the curve in @eq:catenary has length $\ell$, and that curve is the unique minimiser of $U$.
:::

::: proof
The length of the curve in @eq:catenary is $2c\sinh(a/c)$. Its derivative in $c$ is $2\cosh(a/c)\,(\tanh u - u)$ with $u = a/c$, which is negative, so the length falls strictly from $\infty$ to $2a$ and the equation $2c\sinh(a/c) = \ell$ has a single root. Convexity of the constrained problem rules out other minimisers [@truesdell1960].
:::

# Catenary or parabola? {#sec:compare}

Near its lowest point the catenary is very nearly a parabola, since $\cosh u = 1 + \tfrac{1}{2}u^2 + \tfrac{1}{24}u^4 + \cdots$ agrees with one to second order. @fig:compare draws both through the same endpoints and vertex.

` + "```plot {#fig:compare caption=\"A catenary with $c = 1$ (solid) and the parabola through the same endpoints and vertex (dashed).\"}\ndomain: -2.5, 2.5\ncatenary(x) = cosh(x)\nparabola(x) = 1 + (cosh(2.5) - 1)*(x/2.5)^2\n```" + String.raw`

The gap grows quickly with the span. @tbl:gap gives the largest vertical distance between the two curves as a share of the sag $h$.

Table: Largest gap $\Delta$ between catenary and parabola. {#tbl:gap}

| Span $2a/c$ | Sag $h/c$ | Span-to-sag | Gap $\Delta/h$ |
|:--|--:|--:|--:|
| 1 | 0.128 | 7.84 | 0.5% |
| 2 | 0.543 | 3.68 | 2.0% |
| 4 | 2.762 | 1.45 | 7.4% |
| 6 | 9.068 | 0.66 | 14.4% |
| 8 | 26.308 | 0.30 | 21.8% |

## What it means in practice

For a shallow chain, with a span-to-sag ratio near eight, the two curves differ by about half a percent of the sag. The distinction matters once the chain hangs deep:

- A chain carrying only its own weight hangs as a **catenary**.
- A cable carrying a deck that is uniform along its span hangs as a **parabola**.
- An arch shaped like an inverted catenary stands in pure compression [@hooke1676].

[@bernoulli1691]: J. Bernoulli. Solutio problematis funicularii. *Acta Eruditorum*, pages 274–276, 1691.
[@truesdell1960]: C. Truesdell. *The Rational Mechanics of Flexible or Elastic Bodies, 1638–1788*. Orell Füssli, Zürich, 1960.
[@hooke1676]: R. Hooke. *A Description of Helioscopes, and Some Other Instruments*. London, 1676.
`;

const BLANK = `---
title: Untitled
author: Your Name
date: today
font: classic
paper: letter
columns: 1
fontsize: 11pt
---

# Introduction

Start writing. Type / at the start of a line to insert an equation, theorem, table or plot.
`;

/* ───────────── helpers ───────────── */
const { FN, normExpr, compile, niceTicks, parsePlot, plotSVG } = window.GalleyPlot;
let imageURL = () => null;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
/** Today as a long date: in English (December 21, 2026), or in the document's language when given a tag (21 décembre 2026). */
const todayStr = tag => { const o = {year:'numeric', month:'long', day:'numeric'}; if (tag) { try { return new Date().toLocaleDateString(tag, o); } catch (e) { /* not a locale the browser knows */ } } return new Date().toLocaleDateString('en-US', o); };
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
const store = { get(k){ try { return localStorage.getItem(k); } catch(e){ return null; } }, set(k,v){ try { localStorage.setItem(k,v); return true; } catch(e){ return false; } } };
/* Lookup tables keyed by user text (labels, citation keys, macro names, front-matter keys) must not
   inherit from Object.prototype, or names like "constructor" and "__proto__" would look defined. */
const dict = () => Object.create(null);
const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
/** DOM id for a document label, so labels can never collide with the app's own element ids. */
const domId = label => 'L-' + String(label).replace(/[^\w:.-]/g, '_');
/** DOM id of a reference-list entry (a separate namespace from labels). */
const bibId = key => 'B-' + String(key).replace(/[^\w:.-]/g, '_');
/** Levenshtein distance, capped: used for "did you mean" hints. */
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1, prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/* Nearest name within a small edit distance (1 for short words, 2 for longer ones), or null. */
const closest = (w, list) => { let best = null, d = (w.length >= 6 ? 2 : 1) + 1; list.forEach(x => { if (x.length < 3) return; const e = lev(w, x); if (e < d && e > 0) { d = e; best = x; } }); return best; };
/** Index of the brace that closes the group opening at s[i] ('{'), or -1. Backslash-escaped braces are skipped. */
function matchBrace(s, i, open = '{', close = '}') {
  let d = 0;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '\\') { k++; continue; }
    if (c === open) d++;
    else if (c === close && !--d) return k;
  }
  return -1;
}
/** Calls fn(name, args, opt) for every \name with `nargs(name)` balanced {…} arguments (and an optional [opt]
    when withOpt), replacing the whole call. Calls with missing arguments are left alone. With eatEmpty, a
    command that takes no arguments also swallows a following {} (\pkg{} is \pkg, as in LaTeX). */
function scanCmds(s, re, nargs, fn, withOpt, eatEmpty) {
  let out = '', last = 0, m;
  re.lastIndex = 0;
  while ((m = re.exec(s))) {
    let k = re.lastIndex, opt = null;
    const want = nargs(m[1]);
    if (withOpt) { const o = /^\s*\[([^\[\]]*)\]/.exec(s.slice(k, k + 200)); if (o) { opt = o[1]; k += o[0].length; } }
    const args = [];
    while (args.length < want) {
      while (s[k] === ' ') k++;
      if (s[k] !== '{') break;
      const e = matchBrace(s, k); if (e < 0) break;
      args.push(s.slice(k + 1, e)); k = e + 1;
    }
    if (args.length < want) continue;
    if (eatEmpty && !want && s.startsWith('{}', k)) k += 2;
    out += s.slice(last, m.index) + fn(m[1], args, opt, m[0]);
    last = k; re.lastIndex = k;
  }
  return out + s.slice(last);
}

const FONTS = {
  classic: { label:'Computer Modern', doc:'"Galley LM",KaTeX_Main,"Latin Modern Roman","CMU Serif",Georgia,serif', code:'KaTeX_Typewriter,"Courier New",monospace', tex:'\\usepackage{lmodern}' },
  garamond:{ label:'Garamond', doc:'"EB Garamond",Garamond,Georgia,serif', code:'"JetBrains Mono",monospace', tex:'\\usepackage{ebgaramond}' },
  serif:   { label:'Source Serif', doc:'"Source Serif 4",Charter,Georgia,serif', code:'"JetBrains Mono",monospace', tex:'\\usepackage{charter}' },
  sans:    { label:'Source Sans', doc:'"Source Sans 3","Source Sans Pro","Helvetica Neue",Arial,sans-serif', code:'"JetBrains Mono",monospace', tex:'\\usepackage[default]{sourcesanspro}' }
};
/* Document styles (like LaTeX document classes): article is the classic paper; report, resume and
   letter are modern layouts (no paragraph indents, accent-coloured headings and rules, their own
   title blocks). Each gives defaults for the settings a document leaves out. */
const STYLES = {
  article: { label:'Article', accent:'ink',  margins:'normal', pagenumbers:'bottom' },
  report:  { label:'Report',  accent:'navy', margins:'narrow', pagenumbers:'bottom' },
  resume:  { label:'Résumé',  accent:'navy', margins:'tight',  pagenumbers:'none' },
  letter:  { label:'Letter',  accent:'navy', margins:'narrow', pagenumbers:'none' }
};
/* Accent colours (headings, rules and the title line in report, resume and letter). */
const ACCENTS = { ink:'#000000', navy:'#1F3A5F', oxblood:'#7A2430', forest:'#2D5240', slate:'#3D4852', plum:'#4B2E52' };
/* Sans face for report headings, title and footer when the body is Source Serif (a designed pair). */
const HEADSANS = '"Source Sans 3","Source Sans Pro","Helvetica Neue",Arial,sans-serif';
const PAPER = { letter:{label:'US Letter', w:816, h:1056, tex:'letterpaper'}, a4:{label:'A4', w:794, h:1123, tex:'a4paper'} };
const SIZES = { '10pt':13.333, '11pt':14.667, '12pt':16 };
/** Page margins in inches for settings().margins, as paginate.js lays the proof out: narrow is geometry's
    margin=1in, tight is margin=0.75in, wide is hmargin=2in,vmargin=1.75in, and normal is the article class's own layout (null: no
    geometry package). The LaTeX export takes its page setup from Galley.pageLatex (paginate.js) when it is
    loaded, and from pageSetupTex below otherwise; both describe the same pages. */
const MARGINS = {
  tight:  { x1:.75, x2:.75, top:.75, bottom:.75 },
  narrow: { x1:1, x2:1, top:1, bottom:1 },
  normal: null,
  wide:   { x1:2, x2:2, top:1.75, bottom:1.75 }
};
const pageMargins = S => { const M = MARGINS[S.margins]; return M ? { x: S.cols === 2 ? M.x2 : M.x1, top: M.top, bottom: M.bottom } : null; };
/** Preamble lines for margins, spacing and page numbers (the same as paginate.js's pageLatex). */
function pageSetupTex(S) {
  const pre = [], M = pageMargins(S);
  if (M) pre.push(M.x === M.top ? `\\usepackage[margin=${M.x}in]{geometry}` : `\\usepackage[hmargin=${M.x}in,vmargin=${M.top}in]{geometry}`);
  if (S.spacing === '1.5') pre.push('\\usepackage{setspace}\n\\onehalfspacing');
  else if (S.spacing === 'double') pre.push('\\usepackage{setspace}\n\\doublespacing');
  if (S.pagenumbers === 'none') pre.push('\\pagestyle{empty}');
  return { preamble: pre.join('\n'), afterTitle: S.pagenumbers === 'none' ? '\\thispagestyle{empty}' : '' };
}

/* ───────────── KaTeX ───────────── */
const kcache = new Map();
/** Turns a KaTeX error into a short, plain message (no "at position" tail or combining underlines). */
function mathMsg(e) {
  let m = String((e && (e.rawMessage || e.message)) || e).replace(/^KaTeX parse error: /, '');
  m = m.replace(/\s+at (?:position \d+|end of input):[\s\S]*$/, '').replace(/\u0332/g, '').trim();
  let k;
  if ((k = m.match(/^Undefined control sequence: \\([a-zA-Z]+)/))) {
    const s = closest(k[1], MATHNAMES());
    return `Unknown command \\${k[1]}` + (s ? `. Did you mean \\${s}?` : '. Define it with \\newcommand or check the spelling.');
  }
  if (/^Expected '\}'/.test(m)) return 'A { has no matching }';
  if (/^Extra \}/.test(m) || /^Unexpected '\}'/.test(m)) return 'A } has no matching {';
  if (/Expected '\\right'/.test(m)) return '\\left has no matching \\right';
  if (/^Expected 'EOF'/.test(m)) return m.replace(/^Expected 'EOF', got '(.*)'/, 'Unexpected $1 (a bracket or command may be unbalanced)');
  if (/can't use '&'|Unexpected '&'|&' in|alignment/i.test(m)) return 'Use & only inside align, cases or a matrix';
  if (/Double (subscript|superscript)/.test(m)) return m + ': add braces, as in x_{a_b} or {x^a}^b';
  if (/Too many expansions|maxExpand/i.test(m)) return 'A macro expands too many times (it may call itself)';
  return m;
}
function tex(src, display, cx) {
  const key = (display?'D':'I') + (cx ? cx.mkey : '') + '\u0000' + src;
  let r = kcache.get(key);
  if (r === undefined) {
    try {
      // maxSize caps \rule and sizing so one formula can't make a page thousands of pixels tall.
      r = { h: window.katex.renderToString(src, { displayMode:display, throwOnError:true, strict:'ignore', macros: cx ? {...cx.macros} : {}, trust:false, maxSize:25, maxExpand:500 }) };
    } catch (e) {
      const msg = mathMsg(e);
      r = { h: `<span class="texerr" title="${esc(msg)}">${esc(src)}</span>`, e: msg };
    }
    if (kcache.size > 3000) kcache.clear();
    kcache.set(key, r);
  }
  if (r.e && cx && cx.issue) cx.issue(`Math: ${r.e}`);
  return r.h;
}

/* ───────────── kinds of block ───────────── */
/* Theorem-like kinds and the counter family they share: 'thm' kinds use the plain (italic) style and one counter;
   'def' kinds use the definition (upright) style and a second counter. The LaTeX export declares them the same way. */
const THM = dict(); Object.assign(THM, {
  theorem:'thm', lemma:'thm', corollary:'thm', proposition:'thm', conjecture:'thm', claim:'thm', fact:'thm', observation:'thm', hypothesis:'thm',
  definition:'def', example:'def', remark:'def', exercise:'def', problem:'def', question:'def', notation:'def', assumption:'def'
});
const THMSTYLE = dict(); Object.keys(THM).forEach(k => { if (THM[k] === 'thm') THMSTYLE[k] = 'thm'; });
/* Proof-like kinds: an italic run-in label, no number; only proof ends with ∎. */
const PROOFLIKE = dict(); Object.assign(PROOFLIKE, { proof:'Proof', solution:'Solution', answer:'Answer' });
/* Callouts: a ruled box with a small label (box has no label unless given a title). */
const CALLOUT = dict(); Object.assign(CALLOUT, { note:'Note', tip:'Tip', info:'Info', hint:'Hint', warning:'Warning', important:'Important', caution:'Caution', danger:'Danger', box:'' });
/* ───────────── document language ───────────── */
/* lang: (BCP-47) and dir: (rtl | ltr) in the front matter. Each language below gives the fixed words Galley
   prints, in the order of LWORDS, separated by |; the last two are the joins in "Figures 1 and 2" and
   "Equations (1) to (3)", spaces included. Words are the ones babel (or ctex, kotex, jsarticle) prints, and
   amsthm's usual theorem names. A document with no lang: and no dir: prints exactly what it always did. */
const LWORDS = ['Contents', 'List of Figures', 'List of Tables', 'References', 'Abstract', 'Summary', 'Keywords', 'Figure', 'Figures', 'Table', 'Tables',
  'Equation', 'Equations', 'Section', 'Sections', 'Appendix', 'Theorem', 'Lemma', 'Corollary', 'Proposition', 'Conjecture', 'Claim', 'Fact', 'Observation',
  'Hypothesis', 'Definition', 'Example', 'Remark', 'Exercise', 'Problem', 'Question', 'Notation', 'Assumption', 'Proof', 'Solution', 'Answer',
  'Note', 'Tip', 'Info', 'Hint', 'Warning', 'Important', 'Caution', 'Danger', 'Listing', ' and ', ' to '];
/* name: the language's own name; en: its English name; q: double quotes [open, close] when they differ from “ ”;
   lc: cross-references are written in lower case ("la figure 2"); colon: before a caption or after Keywords;
   pair: straight quotes open and close in turn (Chinese, Japanese and Korean put no space before an opening quote);
   babel: the pdflatex option (Spanish: es-tabla prints Tabla as Galley does, not Cuadro);
   poly: what a XeLaTeX or LuaLaTeX user loads instead (polyglossia, or the CJK packages). */
const LANGS = dict(); Object.assign(LANGS, {
  en: { name:'English', en:'English' },
  fr: { name:'Français', en:'French', babel:'french', lc:1, q:['«\u202F', '\u202F»'], colon:'\u202F:',
    w:'Table des matières|Table des figures|Liste des tableaux|Références|Résumé|Résumé|Mots-clés|Figure|Figures|Tableau|Tableaux|Équation|Équations|Section|Sections|Annexe|Théorème|Lemme|Corollaire|Proposition|Conjecture|Assertion|Fait|Observation|Hypothèse|Définition|Exemple|Remarque|Exercice|Problème|Question|Notation|Hypothèse|Démonstration|Solution|Réponse|Note|Conseil|Information|Indication|Avertissement|Important|Attention|Danger|Code| et | à ' },
  de: { name:'Deutsch', en:'German', babel:'ngerman', q:['„', '“'],
    w:'Inhaltsverzeichnis|Abbildungsverzeichnis|Tabellenverzeichnis|Literatur|Zusammenfassung|Zusammenfassung|Schlüsselwörter|Abbildung|Abbildungen|Tabelle|Tabellen|Gleichung|Gleichungen|Abschnitt|Abschnitte|Anhang|Satz|Lemma|Korollar|Proposition|Vermutung|Behauptung|Fakt|Beobachtung|Hypothese|Definition|Beispiel|Bemerkung|Übung|Aufgabe|Frage|Notation|Annahme|Beweis|Lösung|Antwort|Anmerkung|Tipp|Info|Hinweis|Warnung|Wichtig|Vorsicht|Gefahr|Listing| und | bis ' },
  es: { name:'Español', en:'Spanish', babel:'spanish,es-tabla', lc:1, q:['«', '»'],
    w:'Índice|Índice de figuras|Índice de tablas|Referencias|Resumen|Resumen|Palabras clave|Figura|Figuras|Tabla|Tablas|Ecuación|Ecuaciones|Sección|Secciones|Apéndice|Teorema|Lema|Corolario|Proposición|Conjetura|Afirmación|Hecho|Observación|Hipótesis|Definición|Ejemplo|Observación|Ejercicio|Problema|Pregunta|Notación|Supuesto|Demostración|Solución|Respuesta|Nota|Consejo|Información|Sugerencia|Advertencia|Importante|Precaución|Peligro|Listado| y | a ' },
  it: { name:'Italiano', en:'Italian', babel:'italian', lc:1, q:['«', '»'],
    w:'Indice|Elenco delle figure|Elenco delle tabelle|Riferimenti bibliografici|Sommario|Sommario|Parole chiave|Figura|Figure|Tabella|Tabelle|Equazione|Equazioni|Sezione|Sezioni|Appendice|Teorema|Lemma|Corollario|Proposizione|Congettura|Affermazione|Fatto|Osservazione|Ipotesi|Definizione|Esempio|Osservazione|Esercizio|Problema|Domanda|Notazione|Ipotesi|Dimostrazione|Soluzione|Risposta|Nota|Consiglio|Informazione|Suggerimento|Avvertenza|Importante|Attenzione|Pericolo|Listato| e | a ' },
  pt: { name:'Português', en:'Portuguese', babel:'portuguese', lc:1, q:['«', '»'],
    w:'Índice|Lista de Figuras|Lista de Tabelas|Referências|Resumo|Resumo|Palavras-chave|Figura|Figuras|Tabela|Tabelas|Equação|Equações|Secção|Secções|Apêndice|Teorema|Lema|Corolário|Proposição|Conjetura|Afirmação|Facto|Observação|Hipótese|Definição|Exemplo|Observação|Exercício|Problema|Questão|Notação|Suposição|Demonstração|Solução|Resposta|Nota|Sugestão|Informação|Dica|Aviso|Importante|Cuidado|Perigo|Listagem| e | a ' },
  'pt-BR': { name:'Português (Brasil)', en:'Portuguese (Brazil)', babel:'brazil', lc:1, base:'pt', q:null,
    o:{ Contents:'Sumário', Section:'Seção', Sections:'Seções', Fact:'Fato', Conjecture:'Conjectura', Tip:'Dica' } },
  nl: { name:'Nederlands', en:'Dutch', babel:'dutch', lc:1,
    w:'Inhoudsopgave|Lijst van figuren|Lijst van tabellen|Referenties|Samenvatting|Samenvatting|Trefwoorden|Figuur|Figuren|Tabel|Tabellen|Vergelijking|Vergelijkingen|Sectie|Secties|Bijlage|Stelling|Lemma|Gevolg|Propositie|Vermoeden|Bewering|Feit|Observatie|Hypothese|Definitie|Voorbeeld|Opmerking|Oefening|Probleem|Vraag|Notatie|Aanname|Bewijs|Oplossing|Antwoord|Noot|Tip|Informatie|Hint|Waarschuwing|Belangrijk|Let op|Gevaar|Listing| en | tot ' },
  sv: { name:'Svenska', en:'Swedish', babel:'swedish', lc:1, q:['”', '”'],
    w:'Innehåll|Figurer|Tabeller|Referenser|Sammanfattning|Sammanfattning|Nyckelord|Figur|Figurer|Tabell|Tabeller|Ekvation|Ekvationer|Avsnitt|Avsnitt|Bilaga|Sats|Lemma|Följdsats|Proposition|Förmodan|Påstående|Faktum|Observation|Hypotes|Definition|Exempel|Anmärkning|Övning|Problem|Fråga|Notation|Antagande|Bevis|Lösning|Svar|Obs|Tips|Information|Ledtråd|Varning|Viktigt|Försiktighet|Fara|Kodlistning| och | till ' },
  da: { name:'Dansk', en:'Danish', babel:'danish', lc:1, q:['»', '«'],
    w:'Indhold|Figurer|Tabeller|Litteratur|Resumé|Resumé|Nøgleord|Figur|Figurer|Tabel|Tabeller|Ligning|Ligninger|Afsnit|Afsnit|Bilag|Sætning|Lemma|Korollar|Proposition|Formodning|Påstand|Faktum|Observation|Hypotese|Definition|Eksempel|Bemærkning|Øvelse|Opgave|Spørgsmål|Notation|Antagelse|Bevis|Løsning|Svar|Note|Tip|Information|Vink|Advarsel|Vigtigt|Forsigtig|Fare|Kodeliste| og | til ' },
  nb: { name:'Norsk bokmål', en:'Norwegian', babel:'norsk', lc:1, q:['«', '»'],
    w:'Innhold|Figurer|Tabeller|Referanser|Sammendrag|Sammendrag|Nøkkelord|Figur|Figurer|Tabell|Tabeller|Likning|Likninger|Avsnitt|Avsnitt|Tillegg|Teorem|Lemma|Korollar|Proposisjon|Formodning|Påstand|Faktum|Observasjon|Hypotese|Definisjon|Eksempel|Merknad|Øving|Oppgave|Spørsmål|Notasjon|Antakelse|Bevis|Løsning|Svar|Merk|Tips|Informasjon|Hint|Advarsel|Viktig|Forsiktig|Fare|Kodeliste| og | til ' },
  fi: { name:'Suomi', en:'Finnish', babel:'finnish', lc:1, q:['”', '”'],
    w:'Sisältö|Kuvat|Taulukot|Viitteet|Tiivistelmä|Tiivistelmä|Avainsanat|Kuva|Kuvat|Taulukko|Taulukot|Yhtälö|Yhtälöt|Osio|Osiot|Liite|Lause|Lemma|Seurauslause|Propositio|Konjektuuri|Väite|Fakta|Havainto|Hypoteesi|Määritelmä|Esimerkki|Huomautus|Harjoitus|Tehtävä|Kysymys|Merkintä|Oletus|Todistus|Ratkaisu|Vastaus|Huomio|Vinkki|Tieto|Vihje|Varoitus|Tärkeää|Varo|Vaara|Listaus| ja |–' },
  pl: { name:'Polski', en:'Polish', babel:'polish', lc:1, q:['„', '”'],
    w:'Spis treści|Spis rysunków|Spis tabel|Literatura|Streszczenie|Streszczenie|Słowa kluczowe|Rysunek|Rysunki|Tabela|Tabele|Równanie|Równania|Sekcja|Sekcje|Dodatek|Twierdzenie|Lemat|Wniosek|Stwierdzenie|Hipoteza|Teza|Fakt|Obserwacja|Hipoteza|Definicja|Przykład|Uwaga|Ćwiczenie|Zadanie|Pytanie|Oznaczenie|Założenie|Dowód|Rozwiązanie|Odpowiedź|Notatka|Wskazówka|Informacja|Podpowiedź|Ostrzeżenie|Ważne|Ostrożnie|Niebezpieczeństwo|Listing| i |–' },
  cs: { name:'Čeština', en:'Czech', babel:'czech', lc:1, q:['„', '“'],
    w:'Obsah|Seznam obrázků|Seznam tabulek|Reference|Abstrakt|Shrnutí|Klíčová slova|Obrázek|Obrázky|Tabulka|Tabulky|Rovnice|Rovnice|Oddíl|Oddíly|Příloha|Věta|Lemma|Důsledek|Tvrzení|Domněnka|Tvrzení|Fakt|Pozorování|Hypotéza|Definice|Příklad|Poznámka|Cvičení|Úloha|Otázka|Značení|Předpoklad|Důkaz|Řešení|Odpověď|Poznámka|Tip|Informace|Nápověda|Varování|Důležité|Pozor|Nebezpečí|Výpis| a |–' },
  tr: { name:'Türkçe', en:'Turkish', babel:'turkish',
    w:'İçindekiler|Şekil Listesi|Tablo Listesi|Kaynaklar|Özet|Özet|Anahtar Kelimeler|Şekil|Şekiller|Tablo|Tablolar|Denklem|Denklemler|Bölüm|Bölümler|Ek|Teorem|Lemma|Sonuç|Önerme|San|İddia|Olgu|Gözlem|Hipotez|Tanım|Örnek|Not|Alıştırma|Problem|Soru|Gösterim|Varsayım|İspat|Çözüm|Cevap|Not|Öneri|Bilgi|İpucu|Uyarı|Önemli|Dikkat|Tehlike|Kod| ve |–' },
  ru: { name:'Русский', en:'Russian', poly:'russian', font:'CMU Serif', lc:1, q:['«', '»'],
    w:'Содержание|Список иллюстраций|Список таблиц|Список литературы|Аннотация|Резюме|Ключевые слова|Рисунок|Рисунки|Таблица|Таблицы|Уравнение|Уравнения|Раздел|Разделы|Приложение|Теорема|Лемма|Следствие|Предложение|Гипотеза|Утверждение|Факт|Наблюдение|Гипотеза|Определение|Пример|Замечание|Упражнение|Задача|Вопрос|Обозначение|Предположение|Доказательство|Решение|Ответ|Примечание|Совет|Информация|Подсказка|Предупреждение|Важно|Осторожно|Опасность|Листинг| и |–' },
  uk: { name:'Українська', en:'Ukrainian', poly:'ukrainian', font:'CMU Serif', lc:1, q:['«', '»'],
    w:'Зміст|Список ілюстрацій|Список таблиць|Література|Анотація|Резюме|Ключові слова|Рисунок|Рисунки|Таблиця|Таблиці|Рівняння|Рівняння|Розділ|Розділи|Додаток|Теорема|Лема|Наслідок|Твердження|Гіпотеза|Твердження|Факт|Спостереження|Гіпотеза|Означення|Приклад|Зауваження|Вправа|Задача|Питання|Позначення|Припущення|Доведення|Розв’язання|Відповідь|Примітка|Порада|Інформація|Підказка|Попередження|Важливо|Обережно|Небезпека|Лістинг| і |–' },
  el: { name:'Ελληνικά', en:'Greek', poly:'greek', font:'GFS Didot', lc:1, q:['«', '»'],
    w:'Περιεχόμενα|Κατάλογος σχημάτων|Κατάλογος πινάκων|Αναφορές|Περίληψη|Περίληψη|Λέξεις-κλειδιά|Σχήμα|Σχήματα|Πίνακας|Πίνακες|Εξίσωση|Εξισώσεις|Ενότητα|Ενότητες|Παράρτημα|Θεώρημα|Λήμμα|Πόρισμα|Πρόταση|Εικασία|Ισχυρισμός|Γεγονός|Παρατήρηση|Υπόθεση|Ορισμός|Παράδειγμα|Παρατήρηση|Άσκηση|Πρόβλημα|Ερώτηση|Συμβολισμός|Παραδοχή|Απόδειξη|Λύση|Απάντηση|Σημείωση|Συμβουλή|Πληροφορία|Υπόδειξη|Προειδοποίηση|Σημαντικό|Προσοχή|Κίνδυνος|Κώδικας| και |–' },
  ja: { name:'日本語', en:'Japanese', pair:1, colon:'：', cjk:'\\usepackage{luatexja} % compile with LuaLaTeX', q:['「', '」'],
    w:'目次|図目次|表目次|参考文献|概要|概要|キーワード|図|図|表|表|式|式|節|節|付録|定理|補題|系|命題|予想|主張|事実|観察|仮説|定義|例|注意|演習|問題|問|記法|仮定|証明|解|答|注|ヒント|情報|ヒント|警告|重要|注意|危険|コード|、|〜' },
  zh: { name:'中文', en:'Chinese', pair:1, q:['“', '”'], colon:'：', cjk:'\\usepackage{ctex} % compile with XeLaTeX',
    w:'目录|插图|表格|参考文献|摘要|摘要|关键词|图|图|表|表|式|式|节|节|附录|定理|引理|推论|命题|猜想|断言|事实|观察|假设|定义|例|注|习题|问题|问题|记号|假设|证明|解|答|注|提示|信息|提示|警告|重要|注意|危险|代码|、|至' },
  'zh-Hant': { name:'中文（繁體）', en:'Chinese (Traditional)', pair:1, colon:'：', cjk:'\\usepackage{ctex} % compile with XeLaTeX', q:['「', '」'],
    w:'目錄|插圖|表格|參考文獻|摘要|摘要|關鍵詞|圖|圖|表|表|式|式|節|節|附錄|定理|引理|推論|命題|猜想|斷言|事實|觀察|假設|定義|例|註|習題|問題|問題|記號|假設|證明|解|答|註|提示|資訊|提示|警告|重要|注意|危險|程式碼|、|至' },
  ko: { name:'한국어', en:'Korean', pair:1, q:['“', '”'], cjk:'\\usepackage{kotex} % compile with XeLaTeX or LuaLaTeX',
    w:'차례|그림 차례|표 차례|참고 문헌|요약|요약|주제어|그림|그림|표|표|식|식|절|절|부록|정리|보조정리|따름정리|명제|추측|주장|사실|관찰|가설|정의|예|비고|연습문제|문제|질문|표기법|가정|증명|풀이|답|참고|팁|정보|힌트|경고|중요|주의|위험|코드| 및 |~' },
  ar: { name:'العربية', en:'Arabic', poly:'arabic', font:'Amiri', rtl:1, q:['«', '»'],
    w:'المحتويات|قائمة الأشكال|قائمة الجداول|المراجع|ملخص|ملخص|الكلمات المفتاحية|شكل|الأشكال|جدول|الجداول|معادلة|المعادلات|قسم|الأقسام|ملحق|مبرهنة|توطئة|نتيجة|قضية|حدسية|ادعاء|حقيقة|ملاحظة|فرضية|تعريف|مثال|ملاحظة|تمرين|مسألة|سؤال|ترميز|افتراض|برهان|حل|جواب|ملاحظة|نصيحة|معلومة|تلميح|تحذير|مهم|تنبيه|خطر|شيفرة| و| إلى ' },
  he: { name:'עברית', en:'Hebrew', poly:'hebrew', font:'David CLM', rtl:1, q:['”', '”'],
    w:'תוכן העניינים|רשימת האיורים|רשימת הטבלאות|מקורות|תקציר|תקציר|מילות מפתח|איור|איורים|טבלה|טבלאות|משוואה|משוואות|סעיף|סעיפים|נספח|משפט|למה|מסקנה|טענה|השערה|טענה|עובדה|הבחנה|היפותזה|הגדרה|דוגמה|הערה|תרגיל|בעיה|שאלה|סימון|הנחה|הוכחה|פתרון|תשובה|הערה|עצה|מידע|רמז|אזהרה|חשוב|זהירות|סכנה|קוד| ו| עד ' },
  fa: { name:'فارسی', en:'Persian', poly:'persian', font:'Vazirmatn', rtl:1, q:['«', '»'],
    w:'فهرست مطالب|فهرست تصاویر|فهرست جداول|مراجع|چکیده|چکیده|واژه‌های کلیدی|شکل|شکل‌های|جدول|جدول‌های|معادله|معادله‌های|بخش|بخش‌های|پیوست|قضیه|لم|نتیجه|گزاره|حدس|ادعا|واقعیت|مشاهده|فرضیه|تعریف|مثال|تذکر|تمرین|مسئله|پرسش|نمادگذاری|فرض|اثبات|راه‌حل|پاسخ|یادداشت|نکته|اطلاعات|راهنمایی|هشدار|مهم|احتیاط|خطر|کد| و | تا ' },
  ur: { name:'اردو', en:'Urdu', poly:'urdu', font:'Noto Nastaliq Urdu', rtl:1 }
});
/* other spellings people write: language names, old codes, scripts */
const LALIAS = dict(); Object.assign(LALIAS, { no:'nb', nn:'nb', iw:'he', 'pt-br':'pt-BR' });
const LNAMES = dict(); Object.keys(LANGS).forEach(k => { const L = LANGS[k]; LNAMES[L.en.toLowerCase()] = k; LNAMES[L.name.toLowerCase()] = k; });
const RTL = /^(ar|he|fa|ur|ps|sd|ug|yi|dv|ckb)$/;
const lwCache = dict();
/** The word table of a LANGS key ({Figure:'Abbildung', …}), or null for English. */
function langWords(key) {
  if (own(lwCache, key)) return lwCache[key];
  const L = LANGS[key]; let W = null;
  const base = L && (L.w ? L : L.base && LANGS[L.base]);
  if (base && base.w) { W = dict(); base.w.split('|').forEach((x, k) => { if (k < LWORDS.length) W[LWORDS[k]] = x; }); if (L.o) Object.assign(W, L.o); }
  return (lwCache[key] = W);
}
/** The document's language from lang: and dir:, or null when it sets neither (then nothing changes).
    {tag:'pt-BR', key:'pt-BR', base:'pt', dir:'ltr'|'rtl', W: words or null, q: [open, close] or null, lc, colon, babel, poly, cjk, font, bad} */
function langOf(meta) {
  meta = meta || {};
  const raw = String(own(meta, 'lang') ? meta.lang : '').trim(), d = String(own(meta, 'dir') ? meta.dir : '').trim().toLowerCase();
  if (!raw && !d) return null;
  let tag = '', key = '', bad = '';
  if (raw) {
    const low = raw.toLowerCase().replace(/_/g, '-');
    // a language's name (French, Français) stands for its code
    if (own(LNAMES, low)) tag = LNAMES[low];
    else if (/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/.test(low)) { try { tag = Intl.getCanonicalLocales(low)[0]; } catch (e) { tag = ''; } }
    if (!tag) bad = raw;
    if (tag) {
      const t = tag.toLowerCase(), b = t.split('-')[0];
      key = own(LANGS, tag) ? tag : own(LALIAS, t) ? LALIAS[t] : /^zh-(hant|tw|hk|mo)\b/.test(t) ? 'zh-Hant' : own(LALIAS, b) ? LALIAS[b] : own(LANGS, b) ? b : '';
    }
  }
  const L = key ? LANGS[key] : null, base = (key || tag).split('-')[0].toLowerCase();
  const dir = d === 'rtl' || d === 'ltr' ? d : RTL.test(base) ? 'rtl' : 'ltr';
  const q = L ? (L.q !== undefined ? L.q : L.base && LANGS[L.base].q) || null : null;
  const P = L && L.base ? LANGS[L.base] : L;
  return { tag, key, base, dir, W: key ? langWords(key) : null, q, lc: !!(L && L.lc), pair: !!(P && P.pair), colon: (L && L.colon) || (P && P.colon) || ':',
    babel: (L && L.babel) || '', poly: (P && P.poly) || '', cjk: (P && P.cjk) || '', font: (P && P.font) || '', bad, badDir: d && d !== 'rtl' && d !== 'ltr' ? d : '' };
}
/** A fixed word in the document's language: tw(cx, 'Figure') → 'Abbildung'. English (or no lang:) gives the word back. */
const tw = (cx, w) => (cx && cx.lang && cx.lang.W && own(cx.lang.W, w) && cx.lang.W[w]) || w;
/** A kind as a cross-reference prints it: plural for several, lower case where the language writes it so ("la figure 2"). */
const refWord = (cx, kind, many) => {
  const W = cx && cx.lang && cx.lang.W;
  if (!W) return many ? PLURAL(kind) : kind;
  const w = (many && own(W, PLURAL(kind)) && W[PLURAL(kind)]) || (own(W, kind) && W[kind]) || kind;
  return cx.lang.lc ? w.toLocaleLowerCase(cx.lang.tag) : w;
};
/* Short names people use in their own LaTeX preambles. */
const ALIAS = dict(); Object.assign(ALIAS, {
  thm:'theorem', lem:'lemma', lemm:'lemma', cor:'corollary', coro:'corollary', prop:'proposition', conj:'conjecture', clm:'claim', obs:'observation', hyp:'hypothesis',
  defn:'definition', def:'definition', dfn:'definition', ex:'example', exa:'example', exm:'example', eg:'example', rem:'remark', rmk:'remark',
  exer:'exercise', exr:'exercise', prob:'problem', ques:'question', qn:'question', nota:'notation', assum:'assumption', asm:'assumption',
  sol:'solution', soln:'solution', pf:'proof', ans:'answer', quotation:'quote', note:'note', alert:'warning', attention:'important'
});
const KINDS = () => Object.keys(THM).concat(Object.keys(PROOFLIKE), Object.keys(CALLOUT), ['center', 'abstract', 'quote']);
const MATHENV = /^(equation|align|gather|multline|eqnarray|alignat|flalign)(\*?)$/;
/* Math environments that are only valid inside display math; at block level they become a display. */
const MATHBLOCK = /^(cases|dcases|rcases|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|matrix|smallmatrix|array|split|aligned|gathered|alignedat|subarray|CD)$/;
/* Environments shown as source in the proof and passed through unchanged to LaTeX. */
const RAWENV = /^(verbatim|Verbatim|lstlisting|minted|tikzpicture|tikzcd|picture|forest|circuitikz|algorithm|algorithmic|algorithm2e|longtable|tabularx|tabular\*|multicols)$/;

/* ───────────── parser ───────────── */
/* Every pattern here is linear on long lines: trailing {attributes} are split off with splitAttr instead of
   with "(.*?)\s*(\{…\})?\s*$", which backtracks cubically on long runs of spaces. */
const RX = {
  head:/^(#{1,6})\s+(.*)$/,
  sec:/^\\(section|subsection|subsubsection|paragraph|subparagraph)(\*?)\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}\s*(?:\\label\{([^}]+)\}\s*)?$/,
  fence:/^(`{3,}|~{3,})(.*)$/,
  env:/^:{3,}\s*([a-zA-Z][\w-]*)(\*?)(.*)$/,
  envEnd:/^:{3,}\s*$/,
  begin:/^\\begin\{([a-zA-Z]+\*?)\}(.*)$/,
  list:/^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/,
  fig:/^!\[((?:[^\[\]]|\[[^\]]*\])*)\]\(([^)\s]*)\)\s*(\{[^}]*\})?$/,
  tsep:/^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/,
  fndef:/^\[\^([^\]\s]+)\]:\s*(.*)$/,
  bibdef:/^\[@([^\]]+)\]:\s*(.*)$/,
  cap:/^Table:\s+(.*)$/,
  bibstart:/^@\s*([a-zA-Z]+)\s*[{(]/,
  dd:/^:\s+\S/
};
const BIBTYPES = /^(article|book|booklet|inbook|incollection|inproceedings|conference|manual|mastersthesis|phdthesis|thesis|misc|online|electronic|www|proceedings|techreport|report|unpublished|patent|dataset|software|string|preamble|comment)$/i;
/** Splits a trailing {#id .class key=val -} attribute block off s. Linear: one lastIndexOf and an anchored test. */
function splitAttr(s) {
  s = s.trimEnd();
  if (s.endsWith('}')) {
    const k = s.lastIndexOf('{');
    if (k >= 0 && /^\{[#.-][^{}]*\}$/.test(s.slice(k))) return [s.slice(0, k).trimEnd(), s.slice(k)];
  }
  return [s, ''];
}
function attrs(s) {
  const a = { id:'', kv:dict(), un:false, cls:[] };
  if (!s) return a;
  s = s.trim().replace(/^\{|\}$/g, '');
  const re = /#([\w:.-]+)|([\w-]+)=(?:"([^"]*)"|'([^']*)'|(\S+))|\.([\w-]+)|(?:^|\s)(-)(?=\s|$)/g; let m;
  while ((m = re.exec(s))) {
    if (m[1]) a.id = m[1];
    else if (m[2]) a.kv[m[2]] = m[3] ?? m[4] ?? m[5];
    else if (m[6]) { if (m[6] === 'unnumbered') a.un = true; else a.cls.push(m[6]); }
    else a.un = true;
  }
  return a;
}
function splitCells(s) {
  s = s.trim().replace(/^\|/, '').replace(/\|\s*$/, '');
  const out = []; let cur = '', inM = false, inC = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i+1] === '|') { cur += '|'; i++; continue; }
    if (c === '\\' && s[i+1] === '$') { cur += '\\$'; i++; continue; }
    if (c === '$' && !inC) inM = !inM;
    if (c === '`' && !inM) inC = !inC;
    if (c === '|' && !inM && !inC) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}
/* Commands that stand alone on a line and start a new block. */
const LINECMD = /^\\(newpage|pagebreak|clearpage|cleardoublepage|tableofcontents|listoffigures|listoftables|appendix|maketitle|noindent|bigskip|medskip|smallskip|vfill|vspace\*?\{[^}]*\})$/;
/** True when line s starts a block, so it ends the paragraph above it.
    As in CommonMark, only an ordered list starting at 1 may interrupt a paragraph, so a wrapped line that
    begins with a year ("1984. A good year.") stays in its paragraph. */
function isStart(s) {
  const t = s.trim(); if (!t) return false;
  const c = t[0];
  if (c === '#') return RX.head.test(t);
  if (c === '\\') return RX.sec.test(t) || /^\\begin\{/.test(t) || /^\\\[/.test(t) || /^\\label\{[^}]+\}$/.test(t) || LINECMD.test(t) || /^\\((re|provide)?newcommand|DeclareMathOperator|def\\)/.test(t);
  if (c === '`' || c === '~') return /^(`{3,}|~{3,})/.test(t);
  if (c === ':') return /^:::/.test(t);
  if (c === '$') return t.startsWith('$$');
  if (c === '!') return RX.fig.test(t);
  if (c === '>' || c === '|') return true;
  if (c === '[') return RX.fndef.test(t) || RX.bibdef.test(t) || /^\[(toc|lof|lot)\]$/i.test(t);
  if (c === '@') return RX.bibstart.test(t) && BIBTYPES.test(t.match(RX.bibstart)[1]);
  if (/^Table:\s/.test(t)) return true;
  if (/^(\*\*\*+|---+|___+)$/.test(t)) return true;
  return /^[-*+]\s+\S/.test(t) || /^1[.)]\s+\S/.test(t);
}

/** Cleans pasted text: byte-order mark, Windows/old-Mac line ends, and control characters (which could
    otherwise fake the renderer's internal \u0001n\u0002 placeholders). Line count is unchanged. */
const normSrc = src => String(src ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
/** Index of the line closing the front matter, or -1. Front matter must open with --- on line 0 and its first
    non-blank line must look like "key: value", so a document that merely starts with a rule isn't swallowed. */
function fmEnd(lines) {
  if (!/^---\s*$/.test(lines[0] || '')) return -1;
  let k = 1; while (k < lines.length && !lines[k].trim()) k++;
  if (k >= lines.length || !/^[A-Za-z][\w-]*:(\s|$)/.test(lines[k])) return -1;
  for (let j = k; j < lines.length; j++) if (/^(---|\.\.\.)\s*$/.test(lines[j])) return j;
  return -1;
}
function parseDoc(src) {
  src = normSrc(src);
  const lines = src.split('\n');
  const doc = { meta:dict(), metaLine:dict(), blocks:[], fn:dict(), bib:dict(), macros:dict(), macroDefs:[], fmEnd:-1, abstract:null, issues:[], src, nocite:[] };
  let i = 0;
  const j = fmEnd(lines);
  if (j > 0) {
    let key = null;
    for (let k = 1; k < j; k++) {
      const ln = lines[k]; if (!ln.trim() || /^\s*#/.test(ln)) continue;
      const m = ln.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
      if (m) {
        key = m[1].toLowerCase(); let v = m[2].trim();
        if (/^[|>][-+]?$/.test(v)) v = '';   // YAML block scalar: the text follows on indented lines
        doc.meta[key] = v; doc.metaLine[key] = k;
      } else if (key) {
        const li = ln.match(/^\s*-\s+(.*)$/);   // YAML list item: join with "; ", the author separator
        const add = li ? li[1].trim() : ln.trim();
        doc.meta[key] = doc.meta[key] ? doc.meta[key] + (li ? '; ' : ' ') + add : add;
      }
    }
    // strip matching outer quotes: title: "Quoted: Title"
    for (const k in doc.meta) doc.meta[k] = doc.meta[k].replace(/^(["'])([\s\S]*)\1$/, '$2');
    doc.fmEnd = j; i = j + 1;
  }
  doc.blocks = parseBlocks(lines.slice(i), i, doc);
  if (typeof doc.meta.subtitle === 'string' && doc.meta.subtitle.trim() && !(typeof doc.meta.title === 'string' && doc.meta.title.trim()))
    doc.issues.push({ line: doc.metaLine.subtitle ?? 0, msg: 'The subtitle isn’t shown because the document has no title. Add a title: line to the settings at the top (or \\title{…}); a # heading is a section, not the title' });
  // a style or accent Galley doesn't know falls back to the default: say so, or the change seems to do nothing
  const fm = k => typeof doc.meta[k] === 'string' ? doc.meta[k].trim() : '', S = settings(doc.meta);
  if (fm('style') && S.style === 'article' && fm('style').toLowerCase() !== 'article')
    doc.issues.push({ line: doc.metaLine.style ?? 0, msg: `Unknown style “${fm('style')}”: use article, report, resume or letter` });
  if (fm('accent') && S.accentName !== 'custom' && S.accentName !== fm('accent').toLowerCase())
    doc.issues.push({ line: doc.metaLine.accent ?? 0, msg: `Unknown accent “${fm('accent')}”: use ink, navy, oxblood, forest, slate, plum or a colour like #1F3A5F` });
  const LG = langOf(doc.meta);
  if (LG && LG.bad) doc.issues.push({ line: doc.metaLine.lang ?? 0, msg: `“${LG.bad}” isn’t a language code: write it like fr, de, pt-BR or ja` });
  if (LG && LG.badDir) doc.issues.push({ line: doc.metaLine.dir ?? 0, msg: `Unknown direction “${fm('dir')}”: use rtl or ltr` });
  if (fm('citestyle') && !citeStyleOf(fm('citestyle')))
    doc.issues.push({ line: doc.metaLine.citestyle ?? 0, msg: `Unknown citation style “${fm('citestyle')}”, so citations are numbered: use ${Object.keys(CITESTYLES).join(', ').replace(/, (\w+)$/, ' or $1')}` });
  return doc;
}

/** Joins lines from i until the braces opened on them balance (for multi-line \newcommand bodies). */
function readGroup(L, i) {
  let d = 0, seen = false, text = '';
  for (let j = i; j < L.length && j < i + 60; j++) {
    const u = L[j].replace(/(^|[^\\])%.*$/, '$1');
    text += (j > i ? '\n' : '') + u;
    for (let k = 0; k < u.length; k++) { const c = u[k]; if (c === '\\') { k++; continue; } if (c === '{') { d++; seen = true; } else if (c === '}') d--; }
    if (seen && d <= 0) return { text, end: j };
  }
  return { text: L[i], end: i };
}
/** Reads one macro definition. Keeps the arity and the kind of definition so the LaTeX export can
    reproduce it exactly (\newcommand{\norm}[1]{…} must not lose its [1]). */
function defineMacro(text, line, doc) {
  const t = text.trim(); let m, d = null;
  if ((m = t.match(/^\\(newcommand|renewcommand|providecommand)\*?\s*(?:\{\s*(\\[a-zA-Z]+)\s*\}|(\\[a-zA-Z]+))\s*(?:\[\s*(\d)\s*\])?\s*(?:\[([^\]]*)\])?\s*\{([\s\S]*)\}$/)))
    d = { kind:m[1], name:m[2] || m[3], n:+m[4] || 0, opt:m[5] ?? null, body:m[6] };
  else if ((m = t.match(/^\\DeclareMathOperator(\*?)\s*\{\s*(\\[a-zA-Z]+)\s*\}\s*\{([\s\S]*)\}$/)))
    d = { kind:'op', star:!!m[1], name:m[2], n:0, opt:null, body:`\\operatorname${m[1]}{${m[3]}}`, text:m[3] };
  else if ((m = t.match(/^\\def\s*(\\[a-zA-Z]+)\s*((?:#\d)*)\s*\{([\s\S]*)\}$/)))
    d = { kind:'def', name:m[1], n:(m[2].match(/#/g) || []).length, opt:null, body:m[3] };
  if (!d) return false;
  if (matchBrace('{' + d.body + '}', 0) !== d.body.length + 1) return false;
  d.line = line; d.raw = t;
  doc.macros[d.name] = d.body;
  doc.macroDefs = doc.macroDefs.filter(x => x.name !== d.name).concat(d);
  return true;
}

/** Collects the body of \begin{env} … \end{env}, tracking nesting. If the env is never closed, it ends at
    the first blank line (math) or the next heading (anything else), so the rest of the document survives. */
function collectEnv(L, i, env, rest, math) {
  const e = env.replace('*', '\\*');
  const reB = new RegExp('\\\\begin\\{' + e + '\\}', 'g'), reE = new RegExp('\\\\end\\{' + e + '\\}');
  const body = []; let depth = 1, j;
  if (rest) {
    depth += (rest.match(reB) || []).length;
    const k = rest.search(reE);
    if (k >= 0 && depth === 1) return { body:[rest.slice(0, k)], end:i, closed:true, after: rest.slice(k).replace(reE, '') };
    body.push(rest);
  }
  for (j = i + 1; j < L.length; j++) {
    const u = L[j];
    depth += (u.match(reB) || []).length;
    const k = u.search(reE);
    if (k >= 0) { depth--; if (!depth) { if (u.slice(0, k).trim()) body.push(u.slice(0, k)); return { body, end:j, closed:true, after:u.slice(k).replace(reE, '') }; } }
    body.push(u);
  }
  // never closed
  let stop = L.length;
  for (let k = i + 1; k < L.length; k++) {
    const u = L[k].trim();
    if (math ? !u : (RX.head.test(u) || RX.sec.test(u))) { stop = k; break; }
  }
  return { body: (rest ? [rest] : []).concat(L.slice(i + 1, stop)), end: stop - 1, closed:false, after:'' };
}

/* Splits an amsmath body into rows at top-level \\ (not inside braces or a nested \begin…\end). */
function splitRows(tx) {
  const rows = []; let d = 0, envD = 0, cur = '';
  for (let i = 0; i < tx.length; ) {
    const c = tx[i];
    if (c === '\\') {
      if (tx.startsWith('\\begin{', i)) envD++;
      else if (tx.startsWith('\\end{', i)) envD--;
      if (tx[i+1] === '\\' && !d && !envD) {
        rows.push(cur); cur = ''; i += 2;
        const sp = /^\[\s*-?[\d.]+\s*[a-z]{2}\s*\]/.exec(tx.slice(i, i + 20));   // \\[2pt]
        if (sp) i += sp[0].length;
        continue;
      }
      cur += c + (tx[i+1] || ''); i += 2; continue;
    }
    if (c === '{') d++; else if (c === '}') d--;
    cur += c; i++;
  }
  rows.push(cur);
  return rows;
}
const TAGRE = /\\tag(\*?)\{((?:[^{}]|\{[^{}]*\})*)\}/;
/** Builds a display-math block. Multi-row numbered environments (align, gather, …) get one number per row,
    as in LaTeX: \label names a row, \nonumber/\notag skips it, \tag{X} sets it. */
function mathBlock(o, doc) {
  const issue = msg => doc.issues.push({ line:o.line, msg });
  const b = { t:'math', env:o.env || '', src:o.src, id:o.id || '', num:o.num, line:o.line, end:o.end, raw:o.body, arg:o.arg || '' };
  let tx = o.body;
  const multi = /^(align|gather|alignat|flalign|eqnarray)$/.test(b.env);
  if (multi) {
    let rows = splitRows(tx).map(r => {
      const labs = [...r.matchAll(/\\label\{([^}]*)\}/g)].map(x => x[1]);
      const tg = r.match(TAGRE);
      const body = r.replace(/\\label\{[^}]*\}/g, '').replace(new RegExp(TAGRE.source, 'g'), '').replace(/\\(nonumber|notag)(?![a-zA-Z])/g, '');
      if (labs.length > 1) issue(`One row has two labels (${labs.join(', ')}); LaTeX allows one per row`);
      return { body, raw: r.trim(), id: labs[0] || '', tag: tg ? { star: !!tg[1], text: tg[2] } : null, num: b.num && !tg && !/\\(nonumber|notag)(?![a-zA-Z])/.test(r) };
    });
    // a trailing \\ makes an empty last row, which LaTeX would number: drop it (the export drops it too)
    if (rows.length > 1 && !rows[rows.length-1].body.trim() && !rows[rows.length-1].id && !rows[rows.length-1].tag) rows.pop();
    if (b.id) { if (!rows[0].id) rows[0].id = b.id; b.id = ''; }
    b.rows = rows;
    b.raw = rows.map(r => r.raw).join(' \\\\\n');
    b.kenv = b.env === 'gather' ? 'gather' : b.env === 'alignat' ? 'alignat' : 'align';
    b.tex = '';   // built by number() once the row numbers are known
    return b;
  }
  const lab = tx.match(/\\label\{([^}]+)\}/);
  if (lab) { if (!b.id) b.id = lab[1]; tx = tx.replace(/\\label\{[^}]+\}/g, ''); if (o.src === '$$') b.num = !o.un; }
  const tg = tx.match(TAGRE);
  if (tg) { b.tag = { star: !!tg[1], text: tg[2] }; b.num = false; tx = tx.replace(new RegExp(TAGRE.source, 'g'), ''); }
  if (/\\(nonumber|notag)(?![a-zA-Z])/.test(tx)) { b.num = false; tx = tx.replace(/\\(nonumber|notag)(?![a-zA-Z])/g, ''); }
  b.body = tx;
  // several rows in one display ($$ a \\ b $$, equation, multline): KaTeX needs them inside aligned/gathered,
  // which is also what the export writes
  const rowsIn = /\\\\/.test(tx) && !/\\begin\{/.test(tx);
  b.tex = b.env === 'multline' || rowsIn ? `\\begin{${/&/.test(tx) && b.env !== 'multline' ? 'aligned' : 'gathered'}}${tx}\\end{${/&/.test(tx) && b.env !== 'multline' ? 'aligned' : 'gathered'}}` : tx;
  return b;
}

/* BibTeX ─ a ```bib block or pasted @article{…} entries become doc.bib[key] = {text, line, fields, …}. */
const MONTHS = { jan:'January', feb:'February', mar:'March', apr:'April', may:'May', jun:'June', jul:'July', aug:'August', sep:'September', oct:'October', nov:'November', dec:'December' };
function parseBib(src, line0, doc) {
  const strings = dict(); Object.assign(strings, MONTHS);
  const n = src.length; let i = 0, count = 0;
  const lineAt = k => line0 + (src.slice(0, k).match(/\n/g) || []).length;
  while (i < n) {
    const at = src.indexOf('@', i); if (at < 0) break;
    const m = /^@\s*([a-zA-Z]+)\s*([{(])/.exec(src.slice(at, at + 60));
    if (!m) { i = at + 1; continue; }
    const type = m[1].toLowerCase(), open = m[2], close = open === '{' ? '}' : ')';
    const start = at + m[0].length - 1;
    const e = matchBrace(src, start, open, close);
    const line = lineAt(at);
    if (e < 0) { doc.issues.push({ line, msg:`The BibTeX entry @${m[1]} is never closed; check its braces` }); break; }
    const body = src.slice(start + 1, e); i = e + 1;
    if (type === 'comment' || type === 'preamble') continue;
    if (type === 'string') { const f = bibFields(body, strings); Object.keys(f).forEach(k => strings[k.toLowerCase()] = f[k]); continue; }
    const c = body.indexOf(','); const key = (c < 0 ? body : body.slice(0, c)).trim();
    if (!key) { doc.issues.push({ line, msg:`A BibTeX @${type} entry has no key` }); continue; }
    if (own(doc.bib, key)) doc.issues.push({ line, msg:`Reference @${key} is defined twice` });
    const f = c < 0 ? dict() : bibFields(body.slice(c + 1), strings);
    doc.bib[key] = { text: bibFormat(type, f), line, end: lineAt(e), fields:f, type, bibtex:true };
    count++;
  }
  return count;
}
function bibFields(s, strings) {
  const f = dict(); let i = 0; const n = s.length;
  while (i < n) {
    const m = /^[\s,]*([A-Za-z][\w:-]*)\s*=\s*/.exec(s.slice(i, i + 80));
    if (!m) break;
    const name = m[1].toLowerCase(); i += m[0].length;
    let val = '';
    for (;;) {
      while (s[i] === ' ' || s[i] === '\n' || s[i] === '\t') i++;
      if (s[i] === '{') { const e = matchBrace(s, i); if (e < 0) { i = n; break; } val += s.slice(i + 1, e); i = e + 1; }
      else if (s[i] === '"') { let e = i + 1, d = 0; for (; e < n; e++) { const c = s[e]; if (c === '\\') { e++; continue; } if (c === '{') d++; else if (c === '}') d--; else if (c === '"' && !d) break; } val += s.slice(i + 1, e); i = e + 1; }
      else { const w = /^[\w:.+-]+/.exec(s.slice(i, i + 200)); if (!w) break; val += /^\d+$/.test(w[0]) ? w[0] : (strings[w[0].toLowerCase()] ?? w[0]); i += w[0].length; }
      while (s[i] === ' ' || s[i] === '\n' || s[i] === '\t') i++;
      if (s[i] === '#') { i++; continue; }
      break;
    }
    f[name] = val.replace(/\s+/g, ' ').trim();
  }
  return f;
}
/** BibTeX field text → Galley inline text: accents decoded, protective braces removed, Markdown specials escaped. */
function bibText(v) {
  // $…$ math is passed through as typed: its braces and underscores belong to it
  return String(v).split(/(\$\$[^$]*\$\$|(?<!\\)\$[^$]*(?<!\\)\$)/).map((s, i) => {
    if (i % 2) return s;
    s = accentsToUnicode(s).replace(/\\&/g, '&').replace(/~/g, '\u00a0');
    // a command in its own braces keeps apart from the next letter: {\TeX}book → \TeX{}book, {\o}rsted → \o{}rsted
    s = s.replace(/\{(\\[a-zA-Z]+)\s*\}/g, '$1{}');
    for (let k = 0; k < 6; k++) { const w = s.replace(/(^|[^\\a-zA-Z])\{([^{}]*)\}/g, '$1$2'); if (w === s) break; s = w; }
    return s.replace(/([*_])/g, '\\$1');
  }).join('');
}
function bibNames(s) {
  if (!s) return [];
  return splitTop(String(s), 'and').map(x => {   // " and " inside braces ({Food and Agriculture Organization}) doesn't split
    if (/^others$/i.test(x)) return { full:'others', last:'others' };
    const t = bibText(x);
    // a whole name in braces is an organisation: {World Health Organization} is cited by its full name
    if (x[0] === '{' && matchBrace(x, 0) === x.length - 1 && !/^\{\\/.test(x)) return { full: t, last: t };
    if (t.includes(',')) { const [last, first] = t.split(/,\s*/); return { full: (first ? first + ' ' : '') + last, last }; }
    const parts = t.split(/\s+/); const last = parts.pop();
    return { full: t, last };
  });
}
function joinNames(ns) {
  const a = ns.map(x => x.full === 'others' ? 'et al.' : x.full);
  if (a[a.length - 1] === 'et al.') return a.slice(0, -1).join(', ') + ' et al.';
  return a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ', and ' + a[a.length - 1];
}
function bibFormat(type, f) {
  const T = k => f[k] ? bibText(f[k]) : '';
  const names = bibNames(f.author), eds = bibNames(f.editor);
  const who = names.length ? joinNames(names) : eds.length ? joinNames(eds) + (eds.length > 1 ? ', editors' : ', editor') : '';
  const year = T('year') || (T('date') || '').slice(0, 4);
  const month = f.month ? (MONTHS[f.month.toLowerCase().slice(0, 3)] || (/^\d{1,2}$/.test(f.month.trim()) && Object.values(MONTHS)[+f.month - 1]) || T('month')) + ' ' : '';
  const when = year ? month + year : '';
  const vol = T('volume') ? T('volume') + (T('number') ? `(${T('number')})` : '') : '';
  const pages = T('pages').replace(/\s*-+\s*/g, '--');
  const segs = [who, T('title') && !/^(book|proceedings|phdthesis|mastersthesis|thesis|manual|booklet)$/.test(type) ? T('title') : T('title') ? `*${T('title')}*` : ''];
  switch (type) {
    case 'article': segs.push([T('journal') || T('journaltitle') ? `*${T('journal') || T('journaltitle')}*` : '', vol + (pages ? (vol ? ':' : 'pages ') + pages : ''), when].filter(Boolean).join(', ')); break;
    case 'book': case 'booklet': case 'manual': case 'proceedings':
      segs.push([T('edition') ? T('edition') + ' edition' : '', T('publisher') || T('organization'), T('address'), when].filter(Boolean).join(', ')); break;
    case 'inproceedings': case 'conference': case 'incollection': case 'inbook':
      segs.push(['In ' + (T('booktitle') ? `*${T('booktitle')}*` : 'proceedings'), pages ? 'pages ' + pages : ''].filter(Boolean).join(', '));
      segs.push([T('publisher') || T('organization'), T('address'), when].filter(Boolean).join(', ')); break;
    case 'phdthesis': case 'mastersthesis': case 'thesis':
      segs.push([type === 'phdthesis' ? 'PhD thesis' : type === 'mastersthesis' ? 'Master’s thesis' : (T('type') || 'Thesis'), T('school') || T('institution'), when].filter(Boolean).join(', ')); break;
    case 'techreport': case 'report':
      segs.push([(T('type') || 'Technical report') + (T('number') ? ' ' + T('number') : ''), T('institution'), when].filter(Boolean).join(', ')); break;
    default: {
      // a preprint names its arXiv number (arXiv:1706.03762) unless howpublished already says where it is
      const ep = T('eprint').replace(/^arxiv:\s*/i, ''), ax = ep && (/arxiv/i.test(f.eprinttype || f.archiveprefix || '') || /^\d{4}\.\d{4,5}(v\d+)?$/.test(ep)) && !/arxiv/i.test(T('howpublished')) ? 'arXiv:' + ep : '';
      segs.push([T('howpublished') || T('publisher') || T('journal') || T('organization'), ax, when].filter(Boolean).join(', '));
    }
  }
  if (f.note) segs.push(T('note'));
  let s = segs.filter(Boolean).map(x => x.replace(/[.\s]+$/, '')).filter(Boolean).join('. ');
  if (s) s += '.';
  if (f.doi) s += `${s ? ' ' : ''}<https://doi.org/${f.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}>`;
  else if (f.url) s += `${s ? ' ' : ''}<${f.url}>`;
  return s;
}
/** Short author text and year for \citet and author-year forms. BibTeX entries use their fields; plain
    "[@k]: A. Author and B. Author. Title. … 1991." lines are guessed from the leading names. */
function bibShort(e) {
  if (!e) return { au:'?', year:'' };
  if (e.fields) {
    const ns = bibNames(e.fields.author || e.fields.editor);
    const au = !ns.length ? (e.fields.title ? bibText(e.fields.title) : '?') : ns.length === 1 ? ns[0].last : ns.length === 2 && ns[1].full !== 'others' ? `${ns[0].last} and ${ns[1].last}` : `${ns[0].last} et al.`;
    return { au, year: bibText(e.fields.year || (e.fields.date || '').slice(0, 4)) };
  }
  const txt = e.text.replace(/[*_]/g, '');
  // the names run up to the first ". " that doesn't follow an initial ("D. E. Knuth. Title …")
  const re = /\.\s+/g; let mm, end = -1;
  while ((mm = re.exec(txt))) { const w = txt.slice(0, mm.index).match(/(\S+)$/); if (w && w[1].replace(/[^A-Za-z\u00C0-\u024F]/g, '').length > 1 && !/^(al|Jr|Sr|St|eds?)$/i.test(w[1])) { end = mm.index; break; } }
  const names = (end >= 0 ? txt.slice(0, end) : txt.split(',')[0]).split(/,?\s+and\s+|;\s*|\s*&\s*/).map(x => x.trim()).filter(Boolean);
  const last = x => { const p = x.replace(/,.*$/, '').split(/\s+/); return p[p.length - 1]; };
  const au = names.length === 0 ? '?' : names.length === 1 ? last(names[0]) : names.length === 2 ? `${last(names[0])} and ${last(names[1])}` : `${last(names[0])} et al.`;
  const y = txt.match(/\b(1[5-9]\d\d|20\d\d)[a-z]?\b(?!.*\b(1[5-9]\d\d|20\d\d)\b)/);
  return { au, year: y ? y[0] : '' };
}

/* ───────────── citation styles ─────────────
   citestyle: in the front matter picks how citations and the reference list are written. numeric (the
   default) is Galley's own: [1] in the text and bibFormat()'s entries, in citation order. The others follow
   their manuals: APA 7th, MLA 9th, Chicago 17th (author-date), Harvard (Cite Them Right), IEEE and
   Vancouver (ICMJE/NLM). Only BibTeX entries can be restyled: a "[@k]: text" line prints as written, and
   its author and year for author-date citations are guessed by bibShort(). Titles keep the capitals they
   were typed with. kind: 'num' styles number the list in citation order, 'ad' styles sort it by author. */
const CITESTYLES = {
  numeric:   { label:'Numbered [1]', short:'Numbered', kind:'num' },
  apa:       { label:'APA 7', short:'APA', kind:'ad' },
  mla:       { label:'MLA 9', short:'MLA', kind:'ad' },
  chicago:   { label:'Chicago (author-date)', short:'Chicago', kind:'ad' },
  harvard:   { label:'Harvard', short:'Harvard', kind:'ad' },
  ieee:      { label:'IEEE', short:'IEEE', kind:'num' },
  vancouver: { label:'Vancouver', short:'Vancouver', kind:'num' }
};
/** citestyle: value → a CITESTYLES key ('' when unknown). Case doesn't matter; "numbered" is numeric. */
const citeStyleOf = v => { const s = String(v ?? '').trim().toLowerCase(); return s === 'numbered' ? 'numeric' : own(CITESTYLES, s) ? s : ''; };
const MON_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON_MLA = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
const MON_IEEE = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'Jun.', 'Jul.', 'Aug.', 'Sep.', 'Oct.', 'Nov.', 'Dec.'];
const MON_NLM = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Splits a BibTeX name list at top-level " and " (not inside {…}, so {Food and Agriculture Organization} stays whole). */
function splitTop(s, sep) {
  const out = []; let d = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '{') d++; else if (c === '}') d--;
    else if (!d) {
      if (sep === ',' && c === ',') { out.push(s.slice(from, i)); from = i + 1; }
      else if (sep === ' ' && /\s/.test(c)) { out.push(s.slice(from, i)); from = i + 1; }
      else if (sep === 'and' && /\s/.test(c)) { const m = /^\s+and\s+/i.exec(s.slice(i, i + 12)); if (m) { out.push(s.slice(from, i)); i += m[0].length - 1; from = i + 1; } }
    }
  }
  out.push(s.slice(from));
  return out.map(x => x.trim()).filter(Boolean);
}
/** BibTeX names → [{family, given, suffix, corp, others}]: "Last, First", "Last, Jr, First", "First von Last",
    a whole name in braces ({World Health Organization}) is an organisation, "others" stands for et al. */
function csNames(raw) {
  if (!raw) return [];
  return splitTop(String(raw), 'and').map(x => {
    if (/^others$/i.test(x)) return { others:true, family:'', given:'', suffix:'' };
    if (x[0] === '{' && matchBrace(x, 0) === x.length - 1 && !/^\{\\/.test(x)) return { corp:true, family: bibText(x.slice(1, -1)).trim(), given:'', suffix:'' };
    const p = splitTop(x, ',');
    let family, given = '', suffix = '';
    if (p.length >= 3) { family = p[0]; suffix = p[1]; given = p.slice(2).join(' '); }
    else if (p.length === 2) { family = p[0]; given = p[1]; }
    else {
      const w = splitTop(x, ' ');
      if (w.length < 2) family = w[0] || x;
      else {   // First von Last: the family name starts at the first lower-case word before the last ("Ludwig van Beethoven")
        let j = w.length - 1;
        for (let k = 1; k < w.length - 1; k++) if (/^\p{Ll}/u.test(bibText(w[k]))) { j = k; break; }
        family = w.slice(j).join(' '); given = w.slice(0, j).join(' ');
      }
    }
    return { family: bibText(family).trim(), given: bibText(given).trim(), suffix: bibText(suffix).trim() };
  });
}
/** "John Ronald" → "J. R." (sep between initials, dot after each); "Jean-Paul" → "J.-P."; "J.R.R." → "J. R. R.". */
function initials(given, sep = ' ', dot = '.', hy = '-') {
  return given.replace(/\./g, '. ').split(/\s+/).filter(Boolean).map(tok => tok.split('-').map(p => {
    const m = p.match(/\p{L}/u); return m ? m[0].toUpperCase() + dot : '';
  }).filter(Boolean).join(hy)).filter(Boolean).join(sep);
}
/** "12--19" → "12–19" (or a hyphen for Vancouver); {first, last, text, range}. */
function csPages(v, dash = '–', abbr = '') {
  const s = String(v || '').trim(); if (!s) return null;
  return { text: s.replace(/\s*(?:-{1,3}|–|—)\s*/g, dash).replace(new RegExp(`\\b(\\d+)${dash}(\\d+)\\b`, 'g'), (m, a, b) => a + dash + csRangeEnd(a, b, abbr)) };
}
/** The second number of a range as a style shortens it. mla (MLA 9, 2.137): in full up to 99, then the last two
    digits, or more when needed (101–20, 395–401, 1608–774). chicago (CMOS 17, 9.64): in full below 100 and from
    multiples of 100; 101–8, 1103–4; 321–28, 1087–89; all four digits when three of four change (1496–1504).
    nlm (Citing Medicine): repeated leading digits dropped (123–9, 1023–37). '' keeps the number whole. */
function csRangeEnd(a, b, abbr) {
  if (!abbr || a.length !== b.length || +b <= +a || a[0] === '0') return b;
  const n = +a, L = a.length;
  if (abbr !== 'nlm' && n < 100) return b;
  if (abbr === 'chicago' && n % 100 === 0) return b;
  const min = abbr === 'nlm' ? 1 : abbr === 'chicago' && n % 100 < 10 ? 1 : 2;
  let k = min; while (k < L && a.slice(0, L - k) !== b.slice(0, L - k)) k++;
  if (abbr === 'chicago' && L === 4 && k >= 3) return b;
  return b.slice(L - k).replace(abbr === 'chicago' && n % 100 < 10 ? /^0+(?=\d)/ : /^$/, '');
}
const ordinal = n => { const k = +n; if (!k) return String(n); const s = k % 100 >= 11 && k % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][k % 10] || 'th'; return k + s; };
/** Edition field → "2nd", "Revised", …: a bare number becomes an ordinal, "2nd edition" loses its word. */
const csEdition = v => { const s = String(v || '').trim().replace(/\s*(ed\.?|edn\.?|edition)$/i, ''); return /^\d+$/.test(s) ? ordinal(s) : s; };
const csDOI = v => String(v || '').trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '');
/* An address inside <…> or (…): spaces and the brackets that would end it are percent-encoded. */
const csURL = u => String(u || '').trim().replace(/\s/g, '%20').replace(/[<>]/g, c => c === '<' ? '%3C' : '%3E');
const csLink = u => u ? `<${csURL(u)}>` : '';
/* Markup characters in a DOI shown as text ([, ], *, _ would start links or emphasis). */
const csDOIText = d => d.replace(/([\\[\]*_`$<>])/g, '\\$1');
const csDOILink = d => `[${csDOIText(d)}](https://doi.org/${csURL(d).replace(/[()]/g, c => c === '(' ? '%28' : '%29')})`;
/** Parses a date field: "2023-05-04", "2023-05", "2023". */
const csDate = s => { const m = String(s || '').trim().match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/); return m ? { y: m[1], m: m[2] ? +m[2] : 0, d: m[3] ? +m[3] : 0 } : null; };
/** month field: "mar", "March", "3" → 1–12 (0 if none). */
const csMonth = v => { const s = String(v || '').trim().toLowerCase(); if (!s) return 0; if (/^\d{1,2}$/.test(s)) return +s >= 1 && +s <= 12 ? +s : 0; const k = MON_FULL.findIndex(x => x.toLowerCase().startsWith(s.slice(0, 3))); return k + 1; };
/** Entry type → the kind of work the styles know. */
function csKind(type, f) {
  const t = String(type || 'misc').toLowerCase();
  if (t === 'conference') return 'inproceedings';
  if (t === 'electronic' || t === 'www' || t === 'webpage') return 'online';
  if (t === 'report') return 'techreport';
  if (t === 'thesis') return /master|m\.?a\b|m\.?s\b|msc/i.test(f.type || '') ? 'mastersthesis' : 'phdthesis';
  if (t === 'booklet' || t === 'manual' || t === 'proceedings') return 'book';
  if (t === 'unpublished' || t === 'patent') return 'misc';
  return /^(article|book|incollection|inbook|inproceedings|online|techreport|phdthesis|mastersthesis|misc|dataset|software)$/.test(t) ? t : 'misc';
}
/** Everything a style needs from one entry, as Galley inline text. */
function csData(type, f) {
  f = f || {};
  const T = k => f[k] ? bibText(String(f[k])).trim() : '';
  const kind = csKind(type, f);
  const dt = csDate(f.date), ud = csDate(f.urldate);
  const year = T('year').match(/\d{4}/)?.[0] || (dt ? dt.y : '') || T('year');
  const month = csMonth(f.month) || (dt && dt.y === year ? dt.m : 0);
  const day = (dt && dt.y === year && dt.m === month ? dt.d : 0) || (/^\d{1,2}$/.test(String(f.day || '').trim()) ? +f.day : 0);
  const eprint = T('eprint'), arxiv = eprint && (/arxiv/i.test(f.eprinttype || f.archiveprefix || '') || /^\d{4}\.\d{4,5}(v\d+)?$/.test(eprint)) ? eprint.replace(/^arxiv:/i, '') : '';
  let doi = csDOI(f.doi);
  return {
    kind, T, year, month, day, access: ud,
    authors: csNames(f.author), editors: csNames(f.editor),
    title: T('title'), container: T('journal') || T('journaltitle'), booktitle: T('booktitle'),
    volume: T('volume'), number: T('number') || T('issue'), pages: T('pages'), edition: csEdition(T('edition')),
    publisher: T('publisher'), address: T('address') || T('location'), institution: T('institution') || T('organization'), school: T('school') || T('institution'),
    site: T('howpublished') || T('journal') || T('journaltitle') || T('publisher') || T('organization'),
    howpublished: T('howpublished'), note: T('note'), rtype: T('type'), pmid: T('pmid'), version: /^(software|dataset|misc)$/.test(kind) ? T('version') : '',
    doi, url: String(f.url || '').trim() || (arxiv && !doi ? `https://arxiv.org/abs/${arxiv}` : ''), arxiv,
    arxivDOI: arxiv ? `10.48550/arXiv.${arxiv.replace(/v\d+$/, '')}` : ''
  };
}
/* punctuation helpers: a sentence ends once (no "?." or ".."), quoted titles take the comma or period inside */
const csBare = s => String(s).replace(/[*”’"']+$/, '');
const csEnd = (s, p = '.') => !s ? '' : /[.?!]$/.test(csBare(s)) && (p === '.' || p === ',') ? s : s + p;
const csQ = (t, p = '', q = ['“', '”']) => t ? q[0] + t + (p && !/[.?!]$/.test(t) ? p : '') + q[1] : '';
const csI = t => t ? `*${t}*` : '';
const csJoin = parts => parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
/** Joins names: list "A, B, and C" with the style's word and serial comma. */
const csList = (a, and, serial) => a.length < 2 ? (a[0] || '') : a.length === 2 ? `${a[0]}${serial === 'always' ? ',' : ''} ${and} ${a[1]}` : a.slice(0, -1).join(', ') + (serial ? ', ' : ' ') + and + ' ' + a[a.length - 1];
const hasOthers = ns => ns.some(n => n.others);
const real = ns => ns.filter(n => !n.others);
/* one name, in each style's form */
const nmInv = n => n.corp || !n.given ? n.family : `${n.family}, ${n.given}${n.suffix ? ', ' + n.suffix : ''}`;          // Smith, John A.
const nmDir = n => n.corp || !n.given ? n.family : `${n.given} ${n.family}${n.suffix ? ', ' + n.suffix : ''}`;            // John A. Smith
const nmAPA = n => n.corp || !n.given ? n.family : `${n.family}, ${initials(n.given)}${n.suffix ? ', ' + n.suffix : ''}`;  // Smith, J. A.
const nmIni = n => n.corp || !n.given ? n.family : `${initials(n.given)} ${n.family}${n.suffix ? ', ' + n.suffix : ''}`;   // J. A. Smith
const nmCTR = n => n.corp || !n.given ? n.family : `${n.family}, ${initials(n.given, '')}${n.suffix ? ' ' + n.suffix : ''}`; // Smith, J.A.
const nmNLM = n => n.corp || !n.given ? n.family : `${n.family} ${initials(n.given, '', '', '')}${n.suffix ? ' ' + n.suffix.replace(/\./g, '') : ''}`; // Smith JA
/** The authors at the head of an entry, in a style ('' when there are none). */
function csAuthors(ns, style) {
  const a = real(ns), more = hasOthers(ns);
  if (!a.length) return '';
  switch (style) {
    case 'apa': {   // up to 20; 21 or more: the first 19, an ellipsis, the last
      const L = a.map(nmAPA);
      if (L.length >= 21) return L.slice(0, 19).join(', ') + ', . . . ' + L[L.length - 1];
      if (more) return L.join(', ') + ', et al.';
      return L.length === 1 ? L[0] : L.slice(0, -1).join(', ') + ', & ' + L[L.length - 1];
    }
    case 'mla':     // one, two, or the first and et al.
      if (a.length >= 3 || more) return nmInv(a[0]) + ', et al.';
      return a.length === 1 ? nmInv(a[0]) : `${nmInv(a[0])}, and ${nmDir(a[1])}`;
    case 'chicago': { // up to 10; 11 or more: the first 7 and et al.
      if (a.length >= 11 || more) return [nmInv(a[0]), ...a.slice(1, a.length >= 11 ? 7 : a.length).map(nmDir)].join(', ') + ', et al.';
      const L = [nmInv(a[0]), ...a.slice(1).map(nmDir)];
      return L.length === 1 ? L[0] : L.length === 2 ? `${L[0]}, and ${L[1]}` : csList(L, 'and', true);
    }
    case 'harvard': { const L = a.map(nmCTR); return more ? L.join(', ') + ' et al.' : csList(L, 'and', false); }
    case 'ieee':    // up to 6; 7 or more: the first and et al.
      if (a.length > 6 || more) return nmIni(a[0]) + ' et al.';
      return csList(a.map(nmIni), 'and', true);
    case 'vancouver': // up to 6; more: the first 6 and et al.
      return a.slice(0, 6).map(nmNLM).join(', ') + (a.length > 6 || more ? ', et al.' : '');
  }
  return '';
}
/** Editors inside an entry ("In E. Editor (Ed.)", "edited by …", "In: Editor E, editor."). */
function csEditorsIn(ns, style) {
  const a = real(ns), more = hasOthers(ns), n = a.length + (more ? 1 : 0);
  if (!a.length) return '';
  switch (style) {
    case 'apa': return (a.length > 2 ? csList(a.map(nmIni), '&', true) : a.map(nmIni).join(' & ')) + (more ? ' et al.' : '') + (n > 1 ? ' (Eds.)' : ' (Ed.)');
    case 'mla': return 'edited by ' + (a.length >= 3 || more ? nmDir(a[0]) + ' et al.' : csList(a.map(nmDir), 'and', false));
    case 'chicago': return 'edited by ' + csList(a.map(nmDir), 'and', true) + (more ? ' et al.' : '');
    case 'harvard': return csList(a.map(nmCTR), 'and', false) + (more ? ' et al.' : '') + (n > 1 ? ' (eds)' : ' (ed.)');
    case 'ieee': return (a.length > 6 || more ? nmIni(a[0]) + ' et al.' : csList(a.map(nmIni), 'and', true)) + (n > 1 ? ', Eds.' : ', Ed.');
    case 'vancouver': return a.slice(0, 6).map(nmNLM).join(', ') + (a.length > 6 || more ? ', et al.' : '') + (n > 1 ? ', editors' : ', editor');
  }
  return '';
}
/** Editors standing in for missing authors, at the head of the entry. */
function csEditorsHead(ns, style) {
  const n = ns.length, s = csAuthors(ns, style); if (!s) return '';
  switch (style) {
    case 'apa': return s + (n > 1 ? ' (Eds.)' : ' (Ed.)');
    case 'mla': return s + (n > 1 ? ', editors' : ', editor');
    case 'chicago': return s + (n > 1 ? ', eds' : ', ed');
    case 'harvard': return s + (n > 1 ? ' (eds)' : ' (ed.)');
    case 'ieee': return s + (n > 1 ? ', Eds.' : ', Ed.');
    case 'vancouver': return s + (n > 1 ? ', editors' : ', editor');
  }
  return s;
}
/* Kinds of work whose title is set in italics (a whole publication), as opposed to a part of one in quotes. */
/* MLA: a work whose author is also its publisher (or the website it is on) begins with its title; the organisation is named as publisher only. */
const mlaOrgOnly = d => d.authors.length === 1 && d.authors[0].corp && [d.publisher, d.institution, d.howpublished].includes(d.authors[0].family);
const csWhole = k => /^(book|techreport|phdthesis|mastersthesis|online|misc|dataset|software)$/.test(k);
/* The website a web page belongs to. */
const csSite = d => d.howpublished || d.container || d.publisher || d.institution;
/** True when a style sets this work's title in italics (in the list and in author-less citations), false for quotes.
    MLA quotes a page that is part of a website; Chicago quotes theses, preprints and web pages. */
function csWholeIn(style, d) {
  const k = d.kind, pre = !!(d.arxiv && !d.container);
  if (style === 'mla') return csWhole(k) && !pre && !(k === 'online' && csSite(d));
  if (style === 'chicago') return csWhole(k) && !/thesis$/.test(k) && !pre && k !== 'online';
  if (style === 'ieee') return k === 'book';
  return csWhole(k);
}
/** One reference-list entry in a style, as Galley inline markup. opts.suffix: the year's letter (2020a). */
function formatRef(type, fields, style, opts = {}) {
  style = citeStyleOf(style) || 'numeric';
  const f = fields || {};
  if (style === 'numeric') return bibFormat(String(type || 'misc').toLowerCase(), f);
  const d = csData(type, f), k = d.kind, sx = opts.suffix || '';
  const chap = k === 'incollection' || k === 'inbook' || k === 'inproceedings';
  const head = style === 'mla' && mlaOrgOnly(d) ? '' : d.authors.length ? csAuthors(d.authors, style) : !chap && d.editors.length ? csEditorsHead(d.editors, style) : '';
  const fn = FORMATS_CS[style];
  let s = fn(d, head, sx, chap);
  s = s.replace(/\s+/g, ' ').replace(/([.?!])(\**[”’]?)\.(?![\s.]*\.)/g, '$1$2').replace(/,\./g, '.').trim();
  return s;
}
const csPg = (d, dash, abbr) => csPages(d.pages, dash, abbr);
/* a no-break space keeps "pp." with its number at a line end */
const pp = (p, one = 'p.\u00a0', many = 'pp.\u00a0') => p ? (/[–\-,]/.test(p.text) ? many : one) + p.text : '';
/* the address of a work: its DOI as a link, else its URL */
const csWhere = d => d.doi ? `<https://doi.org/${csURL(d.doi)}>` : d.arxivDOI && !f0(d.url) ? `<https://doi.org/${d.arxivDOI}>` : csLink(d.url);
const f0 = u => u && !/arxiv\.org\/abs\//.test(u);
const FORMATS_CS = {
  /* APA 7: Author, A. A., & Author, B. (2020). Title. *Journal, 12*(3), 45–67. https://doi.org/… */
  apa(d, head, sx, chap) {
    const k = d.kind, p = csPg(d);
    const yr = (d.year || 'n.d.') + (sx ? (d.year ? sx : '-' + sx) : '');
    // web pages, and magazine or newspaper articles (dated to the day), give the month and day: (2021, June 12)
    const date = `(${yr}${d.year && d.month && (/^(online|misc)$/.test(k) || (k === 'article' && d.day)) ? `, ${MON_FULL[d.month - 1]}${d.day ? ' ' + d.day : ''}` : ''}).`;
    const whole = csWhole(k) || (k === 'book');
    const extra = [];
    if (d.edition && k === 'book') extra.push(`${d.edition} ed.`);
    if (k === 'techreport' && d.number) extra.push(`${d.rtype || 'Report'} No. ${d.number}`);
    if (d.version) extra.push(`Version ${d.version}`);
    if (d.arxiv && !d.container) extra.push(`arXiv:${d.arxiv}`);
    const desc = k === 'phdthesis' || k === 'mastersthesis' ? `[${k === 'phdthesis' ? 'Doctoral dissertation' : 'Master’s thesis'}${d.school ? ', ' + d.school : ''}]`
      : k === 'dataset' ? '[Data set]' : k === 'software' ? '[Computer software]' : '';
    const t = d.title ? (whole ? csI(d.title) : d.title) : '';
    const title = t ? csEnd(t + (extra.length ? ` (${extra.join(', ')})` : '') + (desc ? ' ' + desc : '')) : '';
    const sameAsAuthor = x => x && d.authors.length === 1 && d.authors[0].corp && d.authors[0].family === x;
    let src = '';
    if (k === 'article') {
      const vol = d.volume ? `, ${d.volume}` : '';
      src = d.container ? csI(d.container + vol) + (d.number ? `(${d.number})` : '') + (p ? ', ' + p.text : '') + '.' : '';
    } else if (chap) {
      const eds = csEditorsIn(d.editors, 'apa');
      const bt = d.booktitle ? csI(d.booktitle) + (d.edition ? ` (${d.edition} ed.${p ? ', ' + pp(p) : ''})` : p ? ` (${pp(p)})` : '') : '';
      src = bt || eds ? csEnd(`In ${eds ? eds + (bt ? ', ' : '') : ''}${bt}`) : '';
      if (d.publisher) src += ' ' + csEnd(d.publisher);
    } else if (k === 'techreport') {
      const pub = d.institution || d.publisher; src = pub && !sameAsAuthor(pub) ? csEnd(pub) : '';
    } else if (k === 'phdthesis' || k === 'mastersthesis') {
      src = d.publisher ? csEnd(d.publisher) : '';
    } else if (k === 'online') {
      const site = d.howpublished || d.publisher || d.institution || d.container; src = site && !sameAsAuthor(site) ? csEnd(site) : '';
    } else {
      const pub = d.arxiv && !d.publisher ? 'arXiv' : d.publisher || d.howpublished || d.institution;
      src = pub && !sameAsAuthor(pub) ? csEnd(pub) : '';
    }
    let where = csWhere(d);
    // a page without a date that may change: "Retrieved May 4, 2024, from https://…"
    if (where && !d.year && !d.doi && d.access && d.access.m && k === 'online') where = `Retrieved ${MON_FULL[d.access.m - 1]} ${d.access.d ? d.access.d + ', ' : ''}${d.access.y}, from ${where}`;
    const lead = head ? [csEnd(head), date, title] : [title, date];
    return csJoin([...lead, src, d.note ? csEnd(d.note) : '', where]);
  },
  /* MLA 9: Author. “Title.” *Container*, vol. 12, no. 3, 2020, pp. 45–67, https://doi.org/…. */
  mla(d, head, sx, chap) {
    const k = d.kind, p = csPg(d, '–', 'mla');
    const when = d.year ? (d.day && d.month ? `${d.day} ${MON_MLA[d.month - 1]} ${d.year}` : d.month ? `${MON_MLA[d.month - 1]} ${d.year}` : d.year) : '';
    const whole = csWholeIn('mla', d);
    const title = d.title ? (whole ? csEnd(csI(d.title)) : csQ(d.title, '.')) : '';
    const sameAsAuthor = () => false;   // the organisation then stays as publisher (mlaOrgOnly)
    const where = d.doi ? `<https://doi.org/${csURL(d.doi)}>` : d.arxivDOI && !f0(d.url) ? `<https://doi.org/${d.arxivDOI}>` : csLink(d.url);
    const acc = d.access && (k === 'online' || (!d.doi && d.url && /^(misc|dataset|software)$/.test(k))) ? `Accessed ${d.access.d ? d.access.d + ' ' : ''}${d.access.m ? MON_MLA[d.access.m - 1] + ' ' : ''}${d.access.y}.` : '';
    let c = [];
    if (k === 'article') c = [d.container ? csI(d.container) : '', d.volume ? 'vol. ' + d.volume : '', d.number ? 'no. ' + d.number : '', when, pp(p)];
    else if (chap) c = [d.booktitle ? csI(d.booktitle) : '', d.edition ? d.edition + ' ed.' : '', csEditorsIn(d.editors, 'mla'), d.publisher, when, pp(p)];
    else if (k === 'book') c = [d.edition ? d.edition + ' ed.' : '', sameAsAuthor(d.publisher) ? '' : d.publisher, when];
    else if (k === 'phdthesis' || k === 'mastersthesis') c = [when];
    else if (k === 'techreport') c = [d.number ? `${d.rtype || 'Report'} no. ${d.number}` : '', sameAsAuthor(d.institution || d.publisher) ? '' : (d.institution || d.publisher), when];
    else if (k === 'online') { const site = d.howpublished || d.container || d.publisher || d.institution; c = [site && !sameAsAuthor(site) ? csI(site) : '', when]; }
    else if (d.arxiv && !d.container) c = [csI('arXiv'), when];
    else c = [d.version ? 'Version ' + d.version : '', d.publisher || d.howpublished || d.institution, when];
    c = c.filter(Boolean);
    if (where) c.push(where);
    let body = c.length ? csEnd(c.join(', ')) : '';
    if (k === 'phdthesis' || k === 'mastersthesis') body += ' ' + csEnd([d.school, k === 'phdthesis' ? 'PhD dissertation' : 'Master’s thesis'].filter(Boolean).join(', '));
    return csJoin([head ? csEnd(head) : '', title, body, d.note ? csEnd(d.note) : '', acc]);
  },
  /* Chicago 17 author-date: Author. 2020. “Title.” *Journal* 12 (3): 45–67. https://doi.org/…. */
  chicago(d, head, sx, chap) {
    const k = d.kind, p = csPg(d, '–', 'chicago');
    const yr = (d.year || 'n.d.') + (sx ? (d.year ? sx : '-' + sx) : '');
    const whole = csWholeIn('chicago', d);
    const title = d.title ? (whole ? csEnd(csI(d.title)) : csQ(d.title, '.')) : '';
    const place = (pub) => pub ? csEnd((d.address ? d.address + ': ' : '') + pub) : '';
    let src = '';
    if (k === 'article' && d.day && !d.volume) src = d.container ? csEnd([csI(d.container), `${MON_FULL[d.month - 1]} ${d.day}, ${d.year}`, p ? p.text : ''].join(', ')) : '';   // a magazine or newspaper (CMOS 15.49)
    else if (k === 'article') src = d.container ? csEnd(csI(d.container) + (d.volume ? ' ' + d.volume : '') + (d.number ? ` (${d.number})` : '') + (p ? (d.volume ? ': ' : ', ') + p.text : '')) : '';
    else if (chap) {
      const bits = [d.booktitle ? 'In ' + csI(d.booktitle) : '', d.edition ? d.edition + ' ed.' : '', csEditorsIn(d.editors, 'chicago'), p ? p.text : ''].filter(Boolean);
      src = (bits.length ? csEnd(bits.join(', ')) : '') + ' ' + place(d.publisher);
    } else if (k === 'book') src = (d.edition ? d.edition + ' ed. ' : '') + place(d.publisher);
    else if (k === 'phdthesis' || k === 'mastersthesis') src = csEnd([k === 'phdthesis' ? 'PhD diss.' : 'Master’s thesis', d.school].filter(Boolean).join(', '));
    else if (k === 'techreport') src = (d.number ? csEnd(`${d.rtype || 'Report'} ${d.number}`) + ' ' : '') + place(d.institution || d.publisher);
    else if (k === 'online') {
      const site = d.howpublished || d.container || d.publisher || d.institution;
      src = [site ? csEnd(site) : '', d.year && d.month ? csEnd(`${MON_FULL[d.month - 1]}${d.day ? ' ' + d.day + ',' : ''} ${d.year}`) : ''].filter(Boolean).join(' ');
    } else if (d.arxiv && !d.container) src = 'arXiv.';
    else src = (d.version ? `Version ${d.version}. ` : '') + place(d.publisher || d.howpublished || d.institution);
    const acc = d.access && !d.year && !d.doi && d.url ? `Accessed ${MON_FULL[d.access.m - 1] || ''} ${d.access.d ? d.access.d + ', ' : ''}${d.access.y}.`.replace(/ +/g, ' ') : '';
    const where = csWhere(d);
    const lead = head ? [csEnd(head), csEnd(yr), title] : [title, csEnd(yr)];
    return csJoin([...lead, src, d.note ? csEnd(d.note) : '', acc, where ? where + '.' : '']);
  },
  /* Harvard (Cite Them Right): Author, A.A. (2020) ‘Title’, *Journal*, 12(3), pp. 45–67. Available at: https://doi.org/…. */
  harvard(d, head, sx, chap) {
    const k = d.kind, p = csPg(d);
    const yr = `(${(d.year || 'no date') + (sx ? (d.year ? sx : ' ' + sx) : '')})`;
    const whole = csWhole(k);
    const sq = ['‘', '’'];
    const desc = (d.version ? ` (Version ${d.version})` : '') + (k === 'software' ? ' [Computer program]' : k === 'dataset' ? ' [Dataset]' : '');
    const title = d.title ? (whole ? csI(d.title) : csQ(d.title, '', sq)) + desc : '';
    const place = pub => pub ? (d.address ? d.address + ': ' : '') + pub : '';
    let tail = '';
    if (k === 'article') tail = ', ' + [d.container ? csI(d.container) : '', d.volume ? d.volume + (d.number ? `(${d.number})` : '') : d.number ? `(${d.number})` : '', pp(p)].filter(Boolean).join(', ') + '.';
    else if (chap) {
      const eds = csEditorsIn(d.editors, 'harvard');
      tail = `, in ${eds ? eds + ' ' : ''}${d.booktitle ? csI(d.booktitle) : ''}.` + (d.edition ? ` ${d.edition} edn.` : '') + ' ' + [place(d.publisher), pp(p)].filter(Boolean).join(', ') + '.';
    }
    else if (k === 'book') tail = '. ' + (d.edition ? d.edition + ' edn. ' : '') + csEnd(place(d.publisher));
    else if (k === 'phdthesis' || k === 'mastersthesis') tail = '. ' + (k === 'phdthesis' ? 'PhD thesis. ' : 'Master’s thesis. ') + csEnd(d.school);
    else if (k === 'techreport') tail = '. ' + (d.number ? csEnd(`${d.rtype || 'Report'} ${d.number}`) + ' ' : '') + csEnd(place(d.institution || d.publisher));
    else if (k === 'online') tail = '.';
    else if (d.arxiv && !d.container) tail = `. arXiv:${d.arxiv}.`;
    else tail = '. ' + csEnd(place(d.publisher || d.howpublished || d.institution));
    const link = d.doi ? `https://doi.org/${csURL(d.doi)}` : d.arxivDOI && !f0(d.url) ? `https://doi.org/${d.arxivDOI}` : csURL(d.url);
    const acc = link && !d.doi && d.access ? ` (Accessed: ${d.access.d ? d.access.d + ' ' : ''}${d.access.m ? MON_FULL[d.access.m - 1] + ' ' : ''}${d.access.y})` : '';
    const lead = head ? `${head} ${yr} ${title}` : `${title} ${yr}`;
    return csJoin([lead + tail, d.note ? csEnd(d.note) : '', link ? `Available at: <${link}>${acc}.` : '']);
  },
  /* IEEE: J. A. Smith and K. Lee, “Title,” *Journal*, vol. 12, no. 3, pp. 45–67, Mar. 2020, doi: 10…. */
  ieee(d, head, sx, chap) {
    const k = d.kind, p = csPg(d);
    const when = d.year ? (d.month ? MON_IEEE[d.month - 1] + ' ' + (d.day && k === 'online' ? d.day + ', ' : '') : '') + d.year : '';
    const doi = d.doi ? 'doi: ' + csDOILink(d.doi) : '';
    const whole = k === 'book';
    const q = d.title ? (whole ? csI(d.title) : csQ(d.title, ',')) : '';
    const sep = whole ? ',' : '';
    const ad = (pub) => pub ? (d.address ? d.address + ': ' : '') + pub : '';
    const online = d.url && !d.doi && !(k === 'article') ? `[Online]. Available: ${csLink(d.url)}` + (d.access ? ` (accessed ${d.access.m ? MON_IEEE[d.access.m - 1] + ' ' : ''}${d.access.d ? d.access.d + ', ' : ''}${d.access.y}).` : '') : '';
    let parts;
    if (k === 'article') parts = [d.container ? csI(d.container) : '', d.volume ? 'vol. ' + d.volume : '', d.number ? 'no. ' + d.number : '', pp(p), when, doi];
    else if (chap) {
      const eds = csEditorsIn(d.editors, 'ieee');
      const inb = (d.booktitle ? 'in ' + csI(d.booktitle) : '') + (d.edition ? `, ${d.edition} ed.` : '');
      if (k === 'inproceedings') parts = [inb, eds, d.address, when, pp(p), doi];
      else { const bits = [inb, eds].filter(Boolean).join(', '); return ieeeOut(head, q, [csEnd(bits) + ' ' + [ad(d.publisher), when, pp(p), doi].filter(Boolean).join(', ')], online); }
    } else if (k === 'book') {
      return ieeeOut(head, q + (d.edition ? `, ${d.edition} ed` : '') , [[ad(d.publisher), when].filter(Boolean).join(', '), doi], online, true);
    }
    else if (k === 'phdthesis' || k === 'mastersthesis') parts = [k === 'phdthesis' ? 'Ph.D. dissertation' : 'M.S. thesis', d.school, d.address, when];
    else if (k === 'techreport') parts = [d.institution || d.publisher, d.address, (d.rtype || 'Tech. Rep.') + (d.number ? ' ' + d.number : ''), when];
    else if (k === 'online') {
      // IEEE Reference Guide, websites: J. Smith. “Page title.” Website. Accessed: Feb. 1, 2009. [Online]. Available: URL
      const acc = d.access ? `Accessed: ${d.access.m ? MON_IEEE[d.access.m - 1] + ' ' : ''}${d.access.d ? d.access.d + ', ' : ''}${d.access.y}.` : '';
      const site = csSite(d);
      return csJoin([head ? csEnd(head) : '', d.title ? csQ(d.title, '.') : '', site ? csEnd(site) : '', !d.url && when ? csEnd(when) : '', acc, d.url ? `[Online]. Available: ${csLink(d.url)}` : '']);
    }
    else if (d.arxiv && !d.container) parts = [when, `arXiv:${d.arxiv}`];
    else parts = [d.howpublished || d.publisher || d.institution, d.version ? 'Version ' + d.version : '', when, doi];
    return ieeeOut(head, q + sep, [parts.filter(Boolean).join(', ')], online);
  },
  /* Vancouver: Smith JA, Lee K. Title. Journal. 2020 Mar;12(3):45-67. doi:10… */
  vancouver(d, head, sx, chap) {
    const k = d.kind, p = csPg(d, '-', 'nlm');
    const web = !!(d.url && !d.doi && k !== 'article');
    const pre = d.arxiv && !d.container;
    const t = d.title ? d.title + (k === 'phdthesis' ? ' [dissertation]' : k === 'mastersthesis' ? ' [master’s thesis]' : pre ? ' [Preprint]' : k === 'software' ? ' [computer program]' : k === 'dataset' ? ' [dataset]' : web ? ' [Internet]' : '') + (d.version ? `. Version ${d.version}` : '') : '';
    const cited = d.access && web ? ` [cited ${d.access.y}${d.access.m ? ' ' + MON_NLM[d.access.m - 1] : ''}${d.access.d ? ' ' + d.access.d : ''}]` : '';
    // Citing Medicine places: "New York (NY)", "Reading (MA)"
    const addr = d.address.replace(/^(.+?),\s*([A-Z]{2})$/, '$1 ($2)');
    const pub = (who) => who ? (addr ? addr + ': ' : '') + who : addr;
    const yr = (d.year || '[date unknown]') + (d.year && d.month && k !== 'article' && !chap && !/^(book|techreport|phdthesis|mastersthesis)$/.test(k) ? ' ' + MON_NLM[d.month - 1] + (d.day ? ' ' + d.day : '') : '');
    const pyr = who => csEnd([pub(who), yr + cited].filter(Boolean).join('; '));
    let body;
    if (k === 'article') body = [csEnd(d.container), `${yr}${d.month ? ' ' + MON_NLM[d.month - 1] + (d.day ? ' ' + d.day : '') : ''}${d.volume || d.number ? ';' + d.volume + (d.number ? `(${d.number})` : '') : ''}${p ? ':' + p.text : ''}.`];
    else if (chap) body = [`In: ${d.editors.length ? csEnd(csEditorsIn(d.editors, 'vancouver')) + ' ' : ''}${csEnd(d.booktitle)}`, d.edition ? d.edition + ' ed.' : '', pyr(d.publisher), p ? `p.\u00a0${p.text}.` : ''];
    else if (k === 'book') body = [d.edition ? d.edition + ' ed.' : '', pyr(d.publisher)];
    else if (k === 'phdthesis' || k === 'mastersthesis') body = [pyr(d.school)];
    else if (k === 'techreport') body = [pyr(d.institution || d.publisher), d.number ? `Report No.: ${d.number}.` : ''];
    else if (pre) body = [csEnd(`arXiv; ${yr}${cited}`)];
    else { const who = d.howpublished || d.container || d.publisher || d.institution; body = [pyr(who)]; }
    const tail = [d.doi ? 'doi:' + csDOILink(d.doi) : '', d.pmid ? `PMID: ${d.pmid}.` : '', web ? 'Available from: ' + csLink(d.url) : ''];
    return csJoin([head ? csEnd(head) : '', t ? csEnd(t) : '', ...body, d.note ? csEnd(d.note) : '', ...tail]).replace(/;:/g, ':');
  }
};
function ieeeOut(head, title, parts, online, book) {
  // a book's title ends its sentence; a quoted title carries its comma inside the quotes
  const p = parts.filter(Boolean).join(book ? ', ' : ', ');
  if (book) return csJoin([head ? head + ',' : '', csEnd(title), csEnd(p), online]);
  return csJoin([head ? head + ',' : '', title, csEnd(p), online]);
}

/* ───────────── in-text citations in a style ───────────── */
/** A work's short title for an author-date citation without authors: up to its first colon. */
const csShortTitle = t => t.replace(/[:.?!].*$/, '').trim() || t;
/** Author text for in-text citations: {p: parenthetical, t: narrative}, '' when the work has no authors. */
function csCiteAuthor(ns, style) {
  const a = real(ns), more = hasOthers(ns); if (!a.length) return null;
  const fam = a.map(n => n.family);
  const etal = (/^(mla|ieee|vancouver)$/.test(style) && (a.length >= 3 || more)) || (style === 'apa' && (a.length >= 3 || more)) || ((style === 'chicago' || style === 'harvard') && (a.length >= 4 || more));
  if (etal) { const s = `${fam[0]} et al.`; return { p: s, t: s }; }
  if (fam.length === 1) return { p: fam[0], t: fam[0] };
  if (style === 'apa') return { p: fam.length === 2 ? `${fam[0]} & ${fam[1]}` : csList(fam, '&', true), t: csList(fam, 'and', fam.length > 2) };
  const s = csList(fam, 'and', style === 'chicago' || style === 'mla');
  return { p: s, t: s };
}
/** What an in-text citation needs from one reference entry (BibTeX or a plain "[@k]: text" line). */
function citeBits(e, style, sx) {
  if (!e) return { au: '?', an: '?', yr: '', title: '' };
  if (!e.fields) {   // a plain entry: author and year guessed from its text
    const sh = bibShort(e);
    const p = style === 'apa' ? sh.au.replace(/ and /g, ' & ') : sh.au;
    return { au: p, an: sh.au, yr: (sh.year || 'n.d.') + (sx || ''), year: sh.year, title: '' };
  }
  const d = csData(e.type, e.fields);
  const chap = /^(incollection|inbook|inproceedings)$/.test(d.kind);
  let A = style === 'mla' && mlaOrgOnly(d) ? null : csCiteAuthor(d.authors, style) || (!chap && csCiteAuthor(d.editors, style));
  const whole = csWholeIn(style, d);
  const st = d.title ? csShortTitle(d.title) : '';
  const tt = st ? (whole ? csI(st) : csQ(st, '', style === 'harvard' ? ['‘', '’'] : ['“', '”'])) : '?';
  if (!A) A = { p: tt, t: tt };
  const nd = style === 'harvard' ? 'no date' : 'n.d.';
  const yr = (d.year || nd) + (sx ? (d.year ? sx : (style === 'harvard' ? ' ' : '-') + sx) : '');
  return { au: A.p, an: A.t, yr, year: d.year, title: tt };
}
/** A locator in a style: "23" → "p. 23" (APA, Harvard, IEEE, Vancouver) or "23" (MLA, Chicago); "23-25" → "pp. 23–25"
    or "23–25". Anything else ("chap. 2", "para. 4") is kept as written. */
function csLoc(loc, style) {
  const s = String(loc || '').trim(); if (!s) return '';
  const m = s.match(/^(?:(?:p|pp|pg|page|pages)\.?\s*)?(\d+[a-z]?(?:\s*(?:-{1,3}|–|—)\s*\d+[a-z]?)?(?:\s*,\s*\d+[a-z]?(?:\s*(?:-{1,3}|–|—)\s*\d+[a-z]?)?)*)$/i);
  if (!m) return s;
  const ab = style === 'mla' ? 'mla' : style === 'chicago' ? 'chicago' : style === 'vancouver' ? 'nlm' : '';
  const nums = m[1].replace(/\s*(?:-{1,3}|–|—)\s*/g, style === 'vancouver' ? '-' : '–').replace(/\s*,\s*/g, ', ').replace(/(\d+)([–-])(\d+)/g, (x, a, h, b) => a + h + csRangeEnd(a, b, ab));
  if (style === 'mla' || style === 'chicago') return nums;
  return (/[–,-]/.test(nums) ? 'pp.\u00a0' : 'p.\u00a0') + nums;
}
/** Sort key: names, then year, then title (leading articles ignored). */
const csFold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[*_\\“”‘’"'{}]/g, '').toLowerCase().trim();
const csNoArt = s => csFold(s).replace(/^(the|a|an)\s+/, '');
function csSortKey(e, style) {
  if (!e.fields) { const sh = bibShort(e); return [csFold(sh.au), sh.year || '9999', csNoArt(e.text)]; }
  const d = csData(e.type, e.fields);
  const ns = style === 'mla' && mlaOrgOnly(d) ? [] : real(d.authors.length ? d.authors : d.editors);
  const who = ns.length ? ns.map(n => csFold(n.family) + ' ' + csFold(n.given)).join('  ') : csNoArt(d.title);
  // MLA orders one author's works by title; the author-date styles by year
  return style === 'mla' ? [who, csNoArt(d.title), d.year || '9999'] : [who, d.year || '9999', csNoArt(d.title)];
}
const csCmp = (a, b) => { for (let i = 0; i < 3; i++) { const c = a[i] < b[i] ? -1 : a[i] > b[i] ? 1 : 0; if (c) return c; } return 0; };
/** Keys a document cites anywhere in its text (a quick scan of the source; nocite included), for year letters. */
function citedKeys(doc) {
  const keys = Object.keys(doc.bib);
  if (/^\*$/.test(String(doc.meta.nocite || '').trim()) || doc.nocite.includes('*')) return new Set(keys);
  const skip = new Set(); Object.values(doc.bib).forEach(e => { for (let l = e.line; l <= (e.end ?? e.line); l++) skip.add(l); });
  const src = String(doc.src || '').split('\n').map((l, i) => skip.has(i) || i <= doc.fmEnd ? '' : l).join('\n');
  const out = new Set(doc.nocite.filter(k => own(doc.bib, k)));
  let m; const re1 = /(^|[^\w\\])-?@([\w:.\/+-]*[\w])/g, re2 = /\\(?:cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|parencite|textcite|autocite|footcite|nocite)\*?(?:\[[^\]]*\])?(?:\[[^\]]*\])?\{([^}]*)\}/g;
  while ((m = re1.exec(src))) if (own(doc.bib, m[2])) out.add(m[2]);
  while ((m = re2.exec(src))) m[1].split(',').map(x => x.trim()).forEach(k => { if (own(doc.bib, k)) out.add(k); });
  return out;
}
/** Per-document plan for a style: year letters (2020a, 2020b) for works with the same author text and year
    (APA, Chicago, Harvard), and in MLA the authors cited for more than one work (their citations add a short title). */
function citePlan(doc, style) {
  if (doc._cplan && doc._cplan.style === style) return doc._cplan;
  const plan = { style, sfx: dict(), dupAu: dict() };
  if (CITESTYLES[style] && CITESTYLES[style].kind === 'ad') {
    const groups = new Map();
    [...citedKeys(doc)].forEach(k => {
      const b = citeBits(doc.bib[k], style, '');
      const g = style === 'mla' ? b.an : b.an + '\u0000' + (b.year || '');
      if (!groups.has(g)) groups.set(g, []); groups.get(g).push(k);
    });
    groups.forEach(ks => {
      if (ks.length < 2) return;
      if (style === 'mla') { ks.forEach(k => { plan.dupAu[k] = true; }); return; }
      ks.map(k => ({ k, t: doc.bib[k].fields ? csNoArt(bibText(doc.bib[k].fields.title || '')) : csNoArt(doc.bib[k].text) }))
        .sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0)
        .forEach((x, i) => { plan.sfx[x.k] = i < 26 ? String.fromCharCode(97 + i) : 'z' + (i - 25); });
    });
  }
  return (doc._cplan = plan);
}
/** An in-text citation in a non-numeric style, as segments: strings are inline markup, {key, t} is markup
    linked to the entry, {bad:key} an unknown key. pre is set before the citation, cite inside its span.
    parts: [{key, loc, n (number in citation order, NaN if unknown), e (the entry or undefined), sup (true for
    [-@key]: the author is named in the sentence, so an author-date citation gives only the year)}].
    mode: 'p' (parenthetical), 't' (narrative), 'author', 'year'. */
function citeSegs(parts, style, mode, plan) {
  plan = plan || { sfx: dict(), dupAu: dict() };
  const num = CITESTYLES[style].kind === 'num';
  const L = p => ({ key: p.key, t: p.txt });
  const bits = p => p.e ? citeBits(p.e, style, plan.sfx[p.key]) : null;
  const xs = parts.map(p => Object.assign({}, p, { b: bits(p), l: csLoc(p.loc, style) }));
  if (mode === 'author' || mode === 'year') {
    return { pre: [xs.map(x => !x.b ? '?' : mode === 'author' ? x.b.an : style === 'mla' ? (x.b.year || 'n.d.') : x.b.yr).join(', ')], cite: [] };
  }
  if (num) {
    const lab = x => isFinite(x.n) ? String(x.n) : null;
    if (mode === 't') {
      const pre = [], cite = [];
      // "Smith et al. [3]" for each work, joined by "; "
      xs.forEach((x, i) => {
        if (i) cite.push('; ');
        const o = style === 'ieee' ? '[' : '(', c = style === 'ieee' ? ']' : ')';
        cite.push((x.b ? x.b.an : '?') + ' ' + o, lab(x) ? { key: x.key, t: lab(x) + (x.l ? (style === 'ieee' ? ', ' : ' ') + x.l : '') } : { bad: x.key }, c);
      });
      return { pre, cite };
    }
    const ok = xs.filter(x => lab(x)), bad = xs.filter(x => !lab(x));
    const sorted = ok.slice().sort((a, b) => a.n - b.n);
    const out = [];
    if (style === 'ieee') {
      // [1], [3]; three or more in a row without page numbers: [1]–[3]
      let i = 0;
      const one = x => ['[', { key: x.key, t: String(x.n) + (x.l ? ', ' + x.l : '') }, ']'];
      while (i < sorted.length) {
        let j = i; while (j + 1 < sorted.length && sorted[j + 1].n === sorted[j].n + 1 && !sorted[j + 1].l && !sorted[i].l) j++;
        if (out.length) out.push(', ');
        if (j - i >= 2) { out.push(...one(sorted[i]), '–', ...one(sorted[j])); i = j + 1; }
        else { out.push(...one(sorted[i])); i++; }
      }
      bad.forEach(x => { if (out.length) out.push(', '); out.push('[', { bad: x.key }, ']'); });
      return { pre: [], cite: out };
    }
    // Vancouver: (1,3–5), (2, p. 23)
    const anyLoc = sorted.some(x => x.l); const sep = anyLoc ? ', ' : ',';
    out.push('(');
    let i = 0, first = true;
    while (i < sorted.length) {
      let j = i; while (!anyLoc && j + 1 < sorted.length && sorted[j + 1].n === sorted[j].n + 1) j++;
      if (!first) out.push(sep); first = false;
      if (j - i >= 2) { out.push({ key: sorted[i].key, t: String(sorted[i].n) }, '–', { key: sorted[j].key, t: String(sorted[j].n) }); i = j + 1; }
      else { out.push({ key: sorted[i].key, t: String(sorted[i].n) + (sorted[i].l ? ' ' + sorted[i].l : '') }); i++; }
    }
    bad.forEach(x => { if (!first) out.push(sep); first = false; out.push({ bad: x.key }); });
    out.push(')');
    return { pre: [], cite: out };
  }
  // author-date and MLA
  const sep = style === 'chicago' ? ' ' : ', ';
  if (mode === 't') {
    const cite = [];
    xs.forEach((x, i) => {
      if (i) cite.push('; ');
      if (!x.b) { cite.push({ bad: x.key }); return; }
      if (style === 'mla') {
        const extra = plan.dupAu[x.key] && x.b.title ? ', ' + x.b.title : '';
        if (x.l || extra) cite.push(x.b.an + ' (', { key: x.key, t: (extra ? extra.slice(2) : '') + (x.l ? (extra ? ' ' : '') + x.l : '') }, ')');
        else cite.push({ key: x.key, t: x.b.an });
        return;
      }
      cite.push(x.b.an + ' (', { key: x.key, t: x.b.yr + (x.l ? ', ' + x.l : '') }, ')');
    });
    return { pre: [], cite };
  }
  // parenthetical: APA puts several works in alphabetical order; one author's works share the name: (Lee, 2019, 2020)
  let list = xs.slice();
  if (style === 'apa') list.sort((a, b) => !a.b || !b.b ? 0 : csCmp([csFold(a.b.au), a.b.yr, ''], [csFold(b.b.au), b.b.yr, '']));
  else if (style !== 'mla') {   // Chicago, Harvard: the order is the writer's, but one author's works run by year (Lee 2020a, 2020b)
    for (let i = 0; i < list.length;) {
      let j = i; while (j + 1 < list.length && list[i].b && list[j + 1].b && list[j + 1].b.au === list[i].b.au) j++;
      if (j > i) list.splice(i, j - i + 1, ...list.slice(i, j + 1).sort((a, b) => a.b.yr < b.b.yr ? -1 : a.b.yr > b.b.yr ? 1 : 0));
      i = j + 1;
    }
  }
  const out = ['('];
  list.forEach((x, i) => {
    const prev = list[i - 1];
    if (!x.b) { if (i) out.push('; '); out.push({ bad: x.key }); return; }
    if (style === 'mla') {
      if (i) out.push('; ');
      const extra = plan.dupAu[x.key] && x.b.title ? ', ' + x.b.title : '';
      // [-@key, 23]: the author is already named in the sentence, so only the page (or the title) is given
      out.push({ key: x.key, t: x.sup ? (extra.slice(2) + (x.l ? (extra ? ' ' : '') + x.l : '')) || x.b.au : x.b.au + extra + (x.l ? ' ' + x.l : '') });
      return;
    }
    if (x.sup) { if (i) out.push('; '); out.push({ key: x.key, t: x.b.yr + (x.l ? ', ' + x.l : '') }); return; }
    if (prev && prev.b && prev.b.au === x.b.au && !prev.l) { out.push(', ', { key: x.key, t: x.b.yr + (x.l ? ', ' + x.l : '') }); return; }
    if (i) out.push('; ');
    out.push({ key: x.key, t: x.b.au + sep + x.b.yr + (x.l ? ', ' + x.l : '') });
  });
  out.push(')');
  return { pre: [], cite: out };
}
/** The in-text citation of one source in a style, as inline markup: "(Smith & Lee, 2020)", "[3]".
    opts: {n: its number for numbered styles, page: a locator, suffix: a year letter, mode: 'p'|'t'|'author'|'year'}. */
function formatCite(type, fields, style, opts = {}) {
  style = citeStyleOf(style) || 'numeric';
  const n = opts.n ?? 1, loc = opts.page || opts.loc || '', mode = opts.mode || 'p';
  const e = { type: String(type || 'misc').toLowerCase(), fields: fields || {}, bibtex: true };
  if (style === 'numeric') {
    if (mode === 'author') return bibShort(e).au;
    if (mode === 'year') return bibShort(e).year;
    const c = `[${n}${loc ? ', ' + loc : ''}]`;
    return mode === 't' ? `${bibShort(e).au} ${c}` : c;
  }
  const plan = { sfx: dict(), dupAu: dict() }; if (opts.suffix) plan.sfx.k = opts.suffix;
  const r = citeSegs([{ key: 'k', loc, n, e }], style, mode, plan);
  return [...r.pre, ...r.cite].map(s => typeof s === 'string' ? s : s.bad ? '?' : s.t).join('');
}
/** The reference list as the document's style prints it: {style, head, numbered, items:[{key, n, text}]}.
    text is inline markup; n the entry's number (citation order). cx: the render's context (R.cx). */
function refList(doc, cx) {
  const style = (cx && cx.cstyle) || settings(doc.meta).citestyle;
  const keys = refKeys(doc, cx), kind = CITESTYLES[style].kind;
  const plan = citePlan(doc, style);
  const items = keys.map((k, i) => {
    const e = doc.bib[k];
    return { key: k, n: i + 1, text: e.fields && style !== 'numeric' ? formatRef(e.type, e.fields, style, { suffix: plan.sfx[k] }) : e.text };
  });
  if (kind === 'ad') {
    const sk = dict(); keys.forEach(k => { sk[k] = csSortKey(doc.bib[k], style); });
    items.sort((a, b) => csCmp(sk[a.key], sk[b.key]) || (plan.sfx[a.key] || '').localeCompare(plan.sfx[b.key] || ''));
  }
  if (style === 'mla' || style === 'chicago') {   // MLA 9 (5.123) and Chicago 17 (15.17): a further work by the same authors begins with a 3-em dash
    const au = it => { const e = doc.bib[it.key]; return e.fields && !(style === 'mla' && mlaOrgOnly(csData(e.type, e.fields))) ? csAuthors(csNames(e.fields.author), style) : ''; };
    for (let i = items.length - 1; i > 0; i--) { const a = au(items[i]); const h = csEnd(a); if (a && a === au(items[i - 1]) && items[i].text.startsWith(h)) items[i].text = '———.' + items[i].text.slice(h.length); }
  }
  const en = !cx || !cx.lang || /^en\b/i.test(cx.lang.tag || '');
  const head = style === 'mla' && en ? 'Works Cited' : tw(cx, 'References');
  return { style, head, numbered: kind === 'num', items };
}

/* Labels for \begin{enumerate}[label=(\alph*)] (enumitem) or [(a)] (enumerate package). */
function enumLabel(fmt, k) {
  const roman = n => { const R = [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']]; let s = ''; R.forEach(([v, r]) => { while (n >= v) { s += r; n -= v; } }); return s; };
  const alph = n => { let s = ''; while (n > 0) { n--; s = String.fromCharCode(97 + n % 26) + s; n = Math.floor(n / 26); } return s; };
  const lm = fmt.match(/label\s*=\s*(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|[^,]*)/);
  if (lm) {
    const L = lm[1].replace(/^\{|\}$/g, '');
    return L.replace(/\\(alph|Alph|roman|Roman|arabic)\*/g, (_, t) => t === 'alph' ? alph(k) : t === 'Alph' ? alph(k).toUpperCase() : t === 'roman' ? roman(k) : t === 'Roman' ? roman(k).toUpperCase() : String(k)).replace(/\\(textbf|textit|emph)\{([^{}]*)\}/g, '$2');
  }
  if (/=/.test(fmt)) return null;
  const s = fmt.replace(/[aAiI1]/, c => c === 'a' ? alph(k) : c === 'A' ? alph(k).toUpperCase() : c === 'i' ? roman(k) : c === 'I' ? roman(k).toUpperCase() : String(k));
  return s === fmt ? null : s.replace(/[{}]/g, '');
}
/** \begin{itemize|enumerate|description} → list block, splitting on \item only at nesting depth 0 so nested
    lists become children instead of leaking "\begin{itemize}" text into the items. */
function latexList(env, opt, src, line, end, doc) {
  const items = []; const segs = []; let depth = 0, cur = null, m;
  const re = /\\begin\{(itemize|enumerate|description)\}|\\end\{(itemize|enumerate|description)\}|\\item(?![a-zA-Z])/g;
  while ((m = re.exec(src))) {
    if (m[1]) depth++; else if (m[2]) depth--;
    else if (!depth) { if (cur) cur.e = m.index; cur = { s: re.lastIndex, e: src.length }; segs.push(cur); }
  }
  if (segs.length && src.slice(0, src.indexOf('\\item')).trim()) doc.issues.push({ line, msg:'Text before the first \\item of a list is not shown' });
  segs.forEach((seg, k) => {
    let txt = src.slice(seg.s, seg.e); let label = null;
    const lm = /^\s*\[((?:[^\[\]]|\[[^\]]*\])*)\]/.exec(txt); if (lm) { label = lm[1]; txt = txt.slice(lm[0].length); }
    const children = []; let text = '', p = 0, nm;
    const nre = /\\begin\{(itemize|enumerate|description)\}(?:\[([^\]]*)\])?/g;
    while ((nm = nre.exec(txt))) {
      // find the matching \end at the same depth
      const r2 = /\\begin\{(?:itemize|enumerate|description)\}|\\end\{(?:itemize|enumerate|description)\}/g; r2.lastIndex = nre.lastIndex; let d = 1, x, endAt = txt.length, after = txt.length;
      while ((x = r2.exec(txt))) { if (x[0][1] === 'b') d++; else if (!--d) { endAt = x.index; after = r2.lastIndex; break; } }
      text += txt.slice(p, nm.index);
      children.push(latexList(nm[1], nm[2] || '', txt.slice(nre.lastIndex, endAt), line, end, doc));
      p = after; nre.lastIndex = after;
    }
    text += txt.slice(p);
    let auto = false;
    if (label === null && env === 'enumerate' && opt) { const L = enumLabel(opt, k + 1); if (L !== null) { label = L; auto = true; } }
    items.push({ text: text.replace(/\s*\n\s*/g, '\n').trim(), label, auto, children, task:null });
  });
  if (env === 'description') return { t:'dl', items: items.map(it => ({ term: it.label || '', defs:[it.text], children: it.children })), line, end };
  return { t:'list', ord: env === 'enumerate', start:1, items, fmt: opt || '', latex:true, line, end };
}
/** \begin{tabular}{lcr} … → a table block (first row is the header). Rules and \cline are ignored. */
function latexTable(spec, src) {
  const align = (spec.replace(/\{[^{}]*\}/g, '').match(/[lcrpmbX]/g) || []).map(c => c === 'c' ? 'center' : c === 'r' ? 'right' : 'left');
  const rows = splitRows(src.replace(/\\(hline|toprule|midrule|bottomrule)\b|\\cline\{[^}]*\}|\\cmidrule(\([^)]*\))?\{[^}]*\}/g, ''))
    .map(r => r.trim()).filter(Boolean)
    .map(r => { const cells = []; let cur = '', d = 0; for (let i = 0; i < r.length; i++) { const c = r[i]; if (c === '\\') { cur += c + (r[i+1] || ''); i++; continue; } if (c === '{') d++; else if (c === '}') d--; if (c === '&' && !d) { cells.push(cur.trim()); cur = ''; continue; } cur += c; } cells.push(cur.trim());
      return cells.map(x => x.replace(/^\\multicolumn\{\d+\}\{[^}]*\}\{([\s\S]*)\}$/, '$1')); });
  if (!rows.length) return null;
  return { head: rows[0], rows: rows.slice(1), align };
}

let nest = 0;
/** Reads a run of \title{…} \subtitle{…} \author{…} \date{…} commands (braces may nest, arguments may span
    lines, which are joined with spaces). Returns [[name, argument], …], or null if anything else is in the text. */
function titleCmds(text) {
  const s = text.replace(/(^|[^\\])%.*$/gm, '$1'); const out = []; let k = 0;
  while (k < s.length) {
    while (k < s.length && /\s/.test(s[k])) k++;
    if (k >= s.length) break;
    const m = s.slice(k).match(/^\\(title|subtitle|author|date)\s*\{/); if (!m) return null;
    let j = k + m[0].length, d = 1; const a = j;
    for (; j < s.length && d; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === '{') d++; else if (s[j] === '}') d--; }
    if (d) return null;
    out.push([m[1], s.slice(a, j - 1).replace(/\s*\n\s*/g, ' ').trim()]); k = j;
  }
  return out.length ? out : null;
}
function parseBlocks(L, base, doc) {
  // very deep nesting (>>>>>…, ::: inside :::) is read as text rather than overflowing the stack
  if (nest > 40) return L.some(x => x.trim()) ? [{ t:'p', text: L.filter(x => x.trim()).join('\n'), line:base, end: base + L.length - 1 }] : [];
  nest++;
  try { return parseBlocksIn(L, base, doc); } finally { nest--; }
}
function parseBlocksIn(L, base, doc) {
  const out = []; let i = 0; const n = L.length; let pendCap = null, pendNi = false;
  const issue = (line, msg) => doc.issues.push({ line, msg });
  const flushCap = () => {
    if (!pendCap) return;
    issue(pendCap.line, 'This “Table:” caption isn’t followed by a table, so it is shown as text');
    out.push({ t:'p', text:'Table: ' + pendCap.text, line:pendCap.line, end:pendCap.line }); pendCap = null;
  };
  const LABELABLE = { h:1, math:1, fig:1, plot:1, table:1, env:1, code:1 };
  while (i < n) {
    const s = L[i], t = s.trim(), ln = base + i; let m;
    if (!t || t[0] === '%') { i++; continue; }
    if (pendCap && t[0] !== '|') flushCap();
    // macro definitions (may span lines)
    if (/^\\((re|provide)?newcommand|DeclareMathOperator|def\\)/.test(t)) {
      const r = readGroup(L, i);
      if (!defineMacro(r.text, ln, doc)) issue(ln, 'This macro definition couldn’t be read. Write it as \\newcommand{\\name}[arguments]{body}');
      i = r.end + 1; continue;
    }
    // a \label on its own line names the block above it (\section{…} then \label{…} on the next line)
    if ((m = t.match(/^\\label\{([^}]+)\}$/))) {
      const p = out[out.length - 1];
      if (p && own(LABELABLE, p.t)) {
        if (p.t === 'math' && p.rows) { const r = [...p.rows].reverse().find(r => !r.id && (r.num || r.tag)) || p.rows.find(r => !r.id); if (r) r.id = m[1]; else issue(ln, `“${m[1]}” has nothing left to label here`); }
        else if (p.id) issue(ln, `This block already has the label “${p.id}”; “${m[1]}” is ignored`);
        else { p.id = m[1]; if (p.t === 'math' && p.src === '$$' && !p.tag) p.num = true; }
        p.end = ln;
      } else issue(ln, `\\label{${m[1]}} has nothing to label; put it right after a heading, equation, figure, table or theorem`);
      i++; continue;
    }
    // \title{…}, \subtitle{…}, \author{…}, \date{…}: one or several on a line, an argument may run over lines
    if (/^\\(title|subtitle|author|date)\s*\{/.test(t)) {
      const r = readGroup(L, i); const cmds = titleCmds(r.text);
      if (cmds) {
        cmds.forEach(([k, v]) => { if (!own(doc.meta, k)) { doc.meta[k] = v; doc.metaLine[k] = ln; } });
        i = r.end + 1; continue;
      }
    }
    if (/^\\(maketitle|documentclass\b.*|usepackage\b.*|begin\{document\}|end\{document\}|centering|raggedright|raggedleft|onehalfspacing|doublespacing|singlespacing|(this)?pagestyle\{.*\}|setlength\b.*|addtolength\b.*|setcounter\b.*|bibliographystyle\{.*\}|theoremstyle\{.*\}|newtheorem\b.*|numberwithin\b.*|linespread\{.*\}|graphicspath\b.*|hypersetup\b.*|geometry\{.*\}|frontmatter|mainmatter|backmatter|sloppy|raggedbottom|flushbottom|printbibliography\b.*|nocite\{.*\})$/.test(t)) {
      if ((m = t.match(/^\\nocite\{(.*)\}$/))) doc.nocite.push(...m[1].split(',').map(x => x.trim()));
      i++; continue;
    }
    if ((m = t.match(/^\\bibliography\{(.*)\}$/))) { doc.bibCmd = { line:ln, name:m[1] }; i++; continue; }
    if (t === '\\noindent') { pendNi = true; i++; continue; }
    if ((m = t.match(/^\\(?:vspace\*?\{([^}]*)\}|(bigskip|medskip|smallskip|vfill))$/))) { out.push({ t:'vsp', size: m[1] || m[2], line:ln, end:ln }); i++; continue; }
    if (t === '\\appendix') { out.push({ t:'appendix', line:ln, end:ln }); i++; continue; }
    if (/^(\[toc\]|\\tableofcontents)$/i.test(t)) { out.push({ t:'toc', line:ln, end:ln }); i++; continue; }
    if (/^(\[lof\]|\\listoffigures)$/i.test(t)) { out.push({ t:'lof', line:ln, end:ln }); i++; continue; }
    if (/^(\[lot\]|\\listoftables)$/i.test(t)) { out.push({ t:'lot', line:ln, end:ln }); i++; continue; }
    if (/^\\(newpage|pagebreak|clearpage|cleardoublepage)$/.test(t)) { out.push({ t:'brk', line:ln, end:ln }); i++; continue; }
    if (/^(\*\*\*+|---+|___+)$/.test(t)) { out.push({ t:'hr', line:ln, end:ln }); i++; continue; }
    if ((m = t.match(RX.head))) {
      const [tx, at] = splitAttr(m[2]); const a = attrs(at); const lv = m[1].length;
      out.push({ t:'h', level:lv, text:tx, id:a.id, un:a.un || lv >= 5, line:ln, end:ln }); i++; continue;
    }
    if ((m = t.match(RX.sec))) { const lv = { section:1, subsection:2, subsubsection:3, paragraph:4, subparagraph:5 }[m[1]]; out.push({ t:'h', level:lv, text:m[3], id:m[4] || '', un: !!m[2] || lv >= 5, line:ln, end:ln }); i++; continue; }
    if ((m = t.match(RX.fndef))) {
      let txt = m[2], j = i + 1; while (j < n && /^\s{2,}\S/.test(L[j])) { txt += ' ' + L[j].trim(); j++; }
      if (own(doc.fn, m[1])) issue(ln, `Footnote [^${m[1]}] is defined twice`);
      doc.fn[m[1]] = { text:txt, line:ln }; i = j; continue;
    }
    if ((m = t.match(RX.bibdef))) { const k = m[1].trim(); if (own(doc.bib, k)) issue(ln, `Reference @${k} is defined twice`); doc.bib[k] = { text:m[2], line:ln, end:ln }; i++; continue; }
    if ((m = t.match(RX.bibstart)) && BIBTYPES.test(m[1])) {
      // a pasted BibTeX entry: read until its braces balance
      let j = i, d = 0, seen = false;
      for (; j < n; j++) { const u = L[j]; for (let k = 0; k < u.length; k++) { const c = u[k]; if (c === '\\') { k++; continue; } if (c === '{' || c === '(') { d++; seen = true; } else if (c === '}' || c === ')') d--; } if (seen && d <= 0) break; }
      const e = Math.min(j, n - 1);
      parseBib(L.slice(i, e + 1).join('\n'), ln, doc); i = e + 1; continue;
    }
    if ((m = t.match(RX.cap)) && !pendCap) {
      const [tx, at] = splitAttr(m[1]); const a = attrs(at); pendCap = { text:tx, id:a.id, line:ln }; i++;
      // caption after a table: attach to the table above unless a table follows
      const prev = out[out.length-1];
      let k = i; while (k < n && !L[k].trim()) k++;
      if (prev && prev.t === 'table' && !prev.cap && !(k < n && L[k].trim().startsWith('|'))) { prev.cap = pendCap.text; prev.id = prev.id || pendCap.id; prev.end = ln; pendCap = null; }
      continue;
    }
    if ((m = t.match(RX.fence)) && !(m[1][0] === '`' && m[2].includes('`'))) {
      const f = m[1]; const im = m[2].trim().match(/^([\w+#.-]*)\s*(.*)$/); const lang = im[1].toLowerCase();
      const a = attrs(/^\{.*\}$/.test(im[2]) ? im[2] : '');
      const closeRe = new RegExp('^\\s*' + (f[0] === '`' ? '`' : '~') + '{' + f.length + ',}\\s*$');
      let j = i + 1; const body = [];
      while (j < n && !closeRe.test(L[j])) { body.push(L[j]); j++; }
      if (j >= n) issue(ln, `This code block is never closed. Add ${f} on its own line where it ends`);
      if (lang === 'bib' || lang === 'bibtex') parseBib(body.join('\n'), ln + 1, doc);
      else out.push({ t: lang === 'plot' ? 'plot' : 'code', lang, text: body.join('\n'), a, id:a.id, line:ln, end: base + Math.min(j, n-1) });
      i = j + 1; continue;
    }
    if (t.startsWith('$$') || /^\\\[/.test(t)) {
      // display math; an unclosed one stops at the first blank line (LaTeX forbids blank lines in math)
      const dollars = t.startsWith('$$'), close = dollars ? '$$' : '\\]';
      const rest = t.slice(2); const body = []; let j = i, tail = '', closed = true;
      const k0 = rest.indexOf(close);
      if (k0 >= 0) { body.push(rest.slice(0, k0)); tail = rest.slice(k0 + 2); }
      else {
        if (rest.trim()) body.push(rest);
        for (j = i + 1; j < n; j++) {
          const u = L[j]; if (!u.trim()) { closed = false; break; }
          const k = u.indexOf(close); if (k >= 0) { body.push(u.slice(0, k)); tail = u.slice(k + 2); break; }
          body.push(u);
        }
        if (j >= n) closed = false;
      }
      let endIdx = j;
      if (!closed) { issue(ln, `This ${close} display is never closed. Add ${close} on its own line where the equation ends`); endIdx = j - 1; }
      const tt = tail.trim(); const a = attrs(dollars && /^\{.*\}$/.test(tt) ? tt : '');
      out.push(mathBlock({ src: dollars ? '$$' : '\\[', body: body.join('\n'), id:a.id, num: dollars && !!a.id && !a.un, un:a.un, line:ln, end: base + Math.min(endIdx, n - 1) }, doc));
      i = closed ? j + 1 : j; continue;
    }
    if ((m = t.match(RX.begin))) {
      const env = m[1], bare0 = env.replace('*', ''); const bare = ALIAS[bare0.toLowerCase()] && !/^(quotation)$/.test(bare0) ? ALIAS[bare0.toLowerCase()] : bare0;
      let rest = m[2], arg = '', opt = '', lab = '';
      if (/^(alignat|tabular|tabularx|array|minipage|multicols|subfigure|wrapfigure)$/.test(bare0)) { const g = /^\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(rest); if (g) { arg = g[1]; rest = rest.slice(g[0].length); } }
      const o = /^\s*\[([^\]]*)\]/.exec(rest); if (o) { opt = o[1]; rest = rest.slice(o[0].length); }
      if (bare0 === 'tabularx' || bare0 === 'tabular*') { const g = /^\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(rest); if (g) { arg = g[1]; rest = rest.slice(g[0].length); } }
      const lb = /^\s*\\label\{([^}]+)\}/.exec(rest); if (lb) { lab = lb[1]; rest = rest.slice(lb[0].length); }
      const isMath = MATHENV.test(env) || MATHBLOCK.test(bare0);
      const r = collectEnv(L, i, env, rest.trim(), isMath);
      const body = r.body;
      const endLn = base + r.end; let me;
      if (!r.closed) issue(ln, `\\begin{${env}} is never closed. Add \\end{${env}} where it ends`);
      const rawSrc = () => L.slice(i, r.end + 1).join('\n');
      if ((me = env.match(MATHENV))) {
        out.push(mathBlock({ src:'env', env:me[1], body: (lab ? `\\label{${lab}}` : '') + body.join('\n'), num: !me[2], arg, line:ln, end:endLn }, doc));
      } else if (MATHBLOCK.test(bare0)) {
        out.push({ t:'math', env:'', src:'block', tex: `\\begin{${env}}${arg ? `{${arg}}` : ''}${body.join('\n')}\\end{${env}}`, id:'', num:false, line:ln, end:endLn, raw: rawSrc() });
      } else if (bare0 === 'itemize' || bare0 === 'enumerate' || bare0 === 'description') {
        out.push(latexList(bare0, opt, body.join('\n'), ln, endLn, doc));
      } else if (bare0 === 'abstract') {
        doc.abstract = { blocks: parseBlocks(body, base + i + 1, doc), line:ln, end:endLn };
      } else if (/^(quote|quotation|verse)$/.test(bare0)) {
        out.push({ t:'quote', blocks: parseBlocks(body, base + i + 1, doc), line:ln, end:endLn });
      } else if (/^(center|flushleft|flushright)$/.test(bare0)) {
        out.push({ t:'center', align: bare0 === 'center' ? 'center' : bare0 === 'flushleft' ? 'left' : 'right', blocks: parseBlocks(body, base + i + 1, doc), line:ln, end:endLn });
      } else if (bare0 === 'comment') {
        /* skipped */
      } else if (/^(verbatim|Verbatim|lstlisting|minted)$/.test(bare0)) {
        out.push({ t:'code', lang: bare0 === 'minted' ? arg || opt : '', text: body.join('\n'), a: attrs(''), id:lab, line:ln, end:endLn, rawTex: rawSrc() });
      } else if (/^(figure|table)$/.test(bare0) && r.closed) {
        out.push(latexFloat(bare0, body.join('\n'), lab, ln, endLn, rawSrc(), doc));
      } else if (/^tabular$/.test(bare0) && r.closed) {
        const tb = latexTable(arg, body.join('\n'));
        out.push(tb ? { t:'table', ...tb, cap:'', id:lab, line:ln, end:endLn, rawTex: rawSrc() } : { t:'raw', env:bare0, text: rawSrc(), line:ln, end:endLn });
      } else if (RAWENV.test(env) || RAWENV.test(bare0) || /^(figure|table)$/.test(bare0)) {
        out.push({ t:'raw', env:bare0, text: rawSrc(), line:ln, end:endLn });
      } else {
        let id = lab;
        if (!id && body.length) { const lb2 = body[0].match(/^\s*\\label\{([^}]+)\}\s*(.*)$/); if (lb2) { id = lb2[1]; body[0] = lb2[2]; } }
        const kind = bare.toLowerCase();
        const known = own(THM, kind) || own(PROOFLIKE, kind) || own(CALLOUT, kind);
        if (!known) { const s2 = closest(kind, KINDS()); issue(ln, `\\begin{${env}} isn’t a block Galley knows${s2 ? ` (did you mean ${s2}?)` : ''}; its contents are shown as plain text`); }
        out.push({ t:'env', kind: known ? kind : '', latexName: known ? '' : bare0, title: opt, id, un: env.endsWith('*'), blocks: parseBlocks(body, base + i + 1, doc), line:ln, end:endLn });
      }
      if (r.closed && r.after && r.after.trim()) {
        // text after \end{…} on the same line continues as a paragraph
        L = L.slice(); L[r.end] = r.after; i = r.end; continue;
      }
      i = r.end + 1; continue;
    }
    if ((m = t.match(RX.env))) {
      let kind = m[1].toLowerCase(); kind = ALIAS[kind] || kind; const star = !!m[2];
      const [rest, at] = splitAttr(m[3].trim()); const a = attrs(at);
      const title = rest.trim().replace(/^\[(.*)\]$|^\((.*)\)$|^"(.*)"$/, '$1$2$3').trim();
      let depth = 1, j = i + 1;
      for (; j < n; j++) { const u = L[j].trim(); if (RX.envEnd.test(u)) { depth--; if (!depth) break; } else if (RX.env.test(u)) depth++; }
      let endIdx = j, next = j + 1;
      if (j >= n) {
        // never closed: end before the next heading so later sections stay out of the block
        let k = i + 1; while (k < n && !RX.head.test(L[k].trim()) && !RX.sec.test(L[k].trim())) k++;
        endIdx = k - 1; next = k; j = k;
        issue(ln, `“::: ${m[1]}” is never closed. Add ::: on its own line where it ends`);
      }
      const inner = parseBlocks(L.slice(i + 1, j), base + i + 1, doc);
      const endLn = base + Math.min(endIdx, n - 1);
      if (kind === 'abstract') doc.abstract = { blocks: inner, line:ln, end:endLn };
      else if (kind === 'center') out.push({ t:'center', align:'center', blocks: inner, line:ln, end:endLn });
      else if (kind === 'quote') out.push({ t:'quote', blocks: inner, line:ln, end:endLn });
      else {
        if (!own(THM, kind) && !own(PROOFLIKE, kind) && !own(CALLOUT, kind)) {
          const s2 = closest(kind, KINDS());
          if (s2) issue(ln, `“::: ${m[1]}” isn’t a known block, so it is shown as a labelled box. Did you mean ::: ${s2}?`);
        }
        out.push({ t:'env', kind, title, id:a.id, un: a.un || star, cls:a.cls, blocks:inner, line:ln, end:endLn });
      }
      i = next; continue;
    }
    if ((m = t.match(RX.fig))) {
      const a = attrs(m[3]); const b = { t:'fig', cap:m[1], src:m[2], a, id:a.id, line:ln, end:ln };
      const w = a.kv.width;
      if (w !== undefined) { if (/^\d+(\.\d+)?(%|px|pt|in|cm|mm|em)$/.test(w)) b.width = w; else issue(ln, `width “${w}” isn’t a size; write it like 60%, 3in or 8cm`); }
      out.push(b); i++; continue;
    }
    if (t[0] === '|' && i + 1 < n && RX.tsep.test(L[i+1].trim()) && L[i+1].includes('-')) {
      const head = splitCells(L[i]); const align = splitCells(L[i+1]).map(c => /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : 'left');
      const rows = []; let j = i + 2;
      while (j < n && L[j].trim().startsWith('|')) {
        const r = splitCells(L[j]);
        if (r.length > head.length) issue(base + j, `This row has ${r.length} cells but the header has ${head.length}; extra columns were added`);
        rows.push(r); j++;
      }
      const w = Math.max(head.length, ...rows.map(r => r.length));
      while (head.length < w) head.push('');
      while (align.length < w) align.push('left');
      align.length = w;
      const b = { t:'table', head, align, rows, cap: pendCap ? pendCap.text : '', id: pendCap ? pendCap.id : '', line: pendCap ? pendCap.line : ln, end: base + j - 1 };
      pendCap = null; out.push(b); i = j; continue;
    }
    if (RX.list.test(s)) {
      const items = []; let j = i;
      while (j < n) {
        const u = L[j]; const lm = u.match(RX.list);
        if (lm) { const ord = /\d/.test(lm[2]); let txt = lm[3], task = null; const tm = txt.match(/^\[([ xX])\]\s+(.*)$/); if (tm) { task = tm[1] !== ' '; txt = tm[2]; }
          items.push({ ind: lm[1].replace(/\t/g,'    ').length, ord, num: ord ? parseInt(lm[2], 10) : 1, text: txt, task, line: base + j, last: base + j }); j++; continue; }
        // continuation: an indented line, or (lazily) any plain line directly under an item
        if (u.trim() && items.length && (/^\s{2,}\S/.test(u) || !isStart(u)) && L[j-1].trim()) { const it = items[items.length-1]; it.text += '\n' + u.trim(); it.last = base + j; j++; continue; }
        if (!u.trim() && j + 1 < n && RX.list.test(L[j+1])) { j++; continue; }
        break;
      }
      // a change between bullets and numbers at the same depth starts a new list, as in Markdown
      const build = (k, ind) => {
        const node = { t:'list', ord: items[k].ord, start: items[k].num, items: [], line: items[k].line, end: items[k].last };
        while (k < items.length && items[k].ind >= ind && !(items[k].ind === ind && items[k].ord !== node.ord && node.items.length)) {
          if (items[k].ind === ind || !node.items.length) { node.items.push({ text: items[k].text, task: items[k].task, children: [] }); node.end = items[k].last; k++; }
          else { const [sub, k2] = build(k, items[k].ind); node.items[node.items.length-1].children.push(sub); node.end = sub.end; k = k2; }
        }
        return [node, k];
      };
      let k = 0;
      while (k < items.length) { const [node, k2] = build(k, items[k].ind); out.push(node); k = k2; }
      i = j; continue;
    }
    if (t[0] === '>') {
      let j = i; const q = [];
      while (j < n && /^\s*>/.test(L[j])) { q.push(L[j].replace(/^\s*>\s?/, '')); j++; }
      const cm = q[0].trim().match(/^\[!(\w+)\][+-]?\s*(.*)$/);   // GitHub/Obsidian callout: > [!WARNING] Title
      if (cm) { const kind = cm[1].toLowerCase(); out.push({ t:'env', kind: own(CALLOUT, kind) ? kind : 'note', title: cm[2] || (own(CALLOUT, kind) ? '' : cap(kind)), id:'', un:false, blocks: parseBlocks(q.slice(1), base + i + 1, doc), line:ln, end: base + j - 1 }); }
      else out.push({ t:'quote', blocks: parseBlocks(q, base + i, doc), line:ln, end: base + j - 1 });
      i = j; continue;
    }
    if (i + 1 < n && RX.dd.test(L[i+1].trim()) && t[0] !== ':') {
      // description list: "Term" then lines starting ": "
      const items = []; let j = i, last = i;
      while (j < n) {
        const u = L[j], ut = u.trim();
        if (!ut) { let k = j + 1; while (k < n && !L[k].trim()) k++; if (k < n && (RX.dd.test(L[k].trim()) || (k + 1 < n && RX.dd.test(L[k+1].trim()) && !isStart(L[k])))) { j = k; continue; } break; }
        if (RX.dd.test(ut)) { if (!items.length) break; items[items.length-1].defs.push(ut.replace(/^:\s+/, '')); last = j; j++; continue; }
        if (j + 1 < n && RX.dd.test(L[j+1].trim()) && !isStart(u)) { items.push({ term: ut, defs: [], children:[] }); last = j; j++; continue; }
        if (/^\s{2,}\S/.test(u) && items.length && items[items.length-1].defs.length) { const d = items[items.length-1].defs; d[d.length-1] += '\n' + ut; last = j; j++; continue; }
        break;
      }
      out.push({ t:'dl', items, line:ln, end: base + last }); i = last + 1; continue;
    }
    let j = i; const p = [];
    while (j < n && L[j].trim() && (j === i || !isStart(L[j]))) {
      if (j > i && j + 1 < n && RX.dd.test(L[j+1].trim())) break;   // L[j] is the term of a description list
      if (!/^%/.test(L[j].trim())) p.push(L[j]);
      j++;
    }
    let text = p.join('\n'); let ni = pendNi; pendNi = false;
    if (/^\s*\\noindent\b\s*/.test(text)) { text = text.replace(/^\s*\\noindent\b\s*/, ''); ni = true; }
    out.push({ t:'p', text, ni, line:ln, end: base + j - 1 });
    i = j;
  }
  flushCap();
  return out;
}
/** A LaTeX figure/table float → fig or table block (exported as its original source). */
function latexFloat(kind, src, lab, line, end, raw, doc) {
  const capM = /\\caption(?:\[[^\]]*\])?\s*\{/.exec(src);
  let capText = '';
  if (capM) { const s0 = capM.index + capM[0].length - 1; const e = matchBrace(src, s0); if (e > 0) capText = src.slice(s0 + 1, e); }
  const lm = src.match(/\\label\{([^}]+)\}/); const id = lab || (lm ? lm[1] : '');
  if (kind === 'figure') {
    const g = src.match(/\\includegraphics\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/);
    if (g) {
      const wm = (g[1] || '').match(/width\s*=\s*([\d.]*)\s*\\(?:line|text|column)width/); const wm2 = (g[1] || '').match(/width\s*=\s*([\d.]+(?:in|cm|mm|pt))/);
      const a = attrs(''); const b = { t:'fig', cap:capText, src:'img:' + g[2].replace(/^.*\//, ''), a, id, line, end, rawTex: raw };
      if (wm) b.width = Math.round((parseFloat(wm[1] || '1')) * 100) + '%'; else if (wm2) b.width = wm2[1];
      // graphicx finds files without an extension: match the image stored under that name with any extension
      b.loose = !/\.\w+$/.test(g[2]);
      return b;
    }
  } else {
    const tm = /\\begin\{tabular\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}([\s\S]*?)\\end\{tabular\}/.exec(src);
    if (tm) { const tb = latexTable(tm[1], tm[2]); if (tb) return { t:'table', ...tb, cap:capText, id, line, end, rawTex: raw }; }
  }
  return { t:'raw', env:kind, text: raw, line, end };
}

/* ───────────── numbering ───────────── */
const PLURAL = k => /y$/.test(k) ? k.slice(0, -1) + 'ies' : /(x|s)$/.test(k) ? k + 'es' : k + 's';
const slugify = s => String(s).replace(/\$[^$]*\$/g, '').replace(/\\[a-zA-Z]+/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
function number(doc) {
  const labels = dict(), heads = [], maths = [], issues = [], figs = [], tbls = [];
  const c = { sec:[0,0,0,0,0,0], eq:0, fig:0, tbl:0, thm:0, def:0 }; let appendix = false;
  // résumé and letter headings are never numbered (as if every one were written {-})
  const plainHeads = /^(resume|letter)$/.test(settings(doc.meta).style);
  const add = (id, o, line) => {
    if (!id) return;
    if (own(labels, id)) { issues.push({ line, msg:`Label “${id}” is defined twice (first on line ${labels[id].line + 1})` }); return; }
    labels[id] = { ...o, line };
  };
  const capOf = b => b.t === 'plot' ? (b.a.kv.caption || '') : (b.cap || '');
  const walk = bs => bs.forEach(b => {
    if (b.t === 'appendix') { appendix = true; c.sec = [0,0,0,0,0,0]; }
    else if (b.t === 'h') {
      if (!b.un && !plainHeads && b.level <= 4) {
        c.sec[b.level-1]++; for (let k = b.level; k < 6; k++) c.sec[k] = 0;
        b.num = c.sec.slice(0, b.level).map((v, k) => !k && appendix ? String.fromCharCode(64 + v) : v).join('.');
      }
      b.kind = appendix && b.level === 1 ? 'Appendix' : 'Section';
      heads.push(b); add(b.id, { kind:b.kind, num:b.num || '', text:b.text, ...(plainHeads && !b.un && { plain:true }) }, b.line);
    } else if (b.t === 'math') {
      maths.push(b);
      if (b.rows) {
        b.rows.forEach(r => {
          if (r.tag) add(r.id, { kind:'Equation', num:r.tag.text, eq:!r.tag.star }, b.line);
          else if (r.num) { r.n = ++c.eq; add(r.id, { kind:'Equation', num:r.n, eq:true }, b.line); }
          else add(r.id, { kind:'Equation', num:'', eq:true }, b.line);
        });
        // KaTeX numbers each row itself: \tag{n} on numbered rows, \notag on the rest
        const arg = b.kenv === 'alignat' ? `{${b.arg || 1}}` : '';
        b.tex = `\\begin{${b.kenv}}${arg}` + b.rows.map(r => r.body + (r.tag ? `\\tag${r.tag.star ? '*' : ''}{${r.tag.text}}` : r.num ? `\\tag{${r.n}}` : '\\notag')).join('\\\\') + `\\end{${b.kenv}}`;
      } else if (b.tag) add(b.id, { kind:'Equation', num:b.tag.text, eq:!b.tag.star }, b.line);
      else if (b.num) { b.n = ++c.eq; add(b.id, { kind:'Equation', num:b.n, eq:true }, b.line); }
      else add(b.id, { kind:'Equation', num:'', eq:true }, b.line);
    } else if (b.t === 'fig' || b.t === 'plot' || b.t === 'table') {
      // as in LaTeX, only captioned floats are numbered
      const isT = b.t === 'table', capt = capOf(b);
      if (capt.trim()) { b.n = isT ? ++c.tbl : ++c.fig; (isT ? tbls : figs).push(b); b.autoId = '_' + (isT ? 'tbl' : 'fig') + b.n; }
      else if (b.id) issues.push({ line:b.line, msg:`“${b.id}” has no caption, so it has no number to refer to. Add a caption` });
      add(b.id, { kind: isT ? 'Table' : 'Figure', num:b.n || '', text:capt }, b.line);
    } else if (b.t === 'env') {
      const fam = own(THM, b.kind) ? THM[b.kind] : null;
      if (fam && !b.un) b.n = ++c[fam];
      if (b.id) add(b.id, { kind: b.kind ? cap(b.kind) : 'Block', num:b.n || '', text:b.title }, b.line);
      walk(b.blocks);
    } else if (b.t === 'quote' || b.t === 'center') walk(b.blocks);
    else if (b.t === 'code' && b.id) add(b.id, { kind:'Listing', num:'', text:'' }, b.line);
  });
  walk(doc.blocks);
  // headings without a label get a readable, stable id from their text (#introduction), unique in the document
  const used = new Set(Object.keys(labels));
  heads.forEach(h => { if (h.id) return; let sl = slugify(h.text), k = 2; while (used.has(sl)) sl = slugify(h.text) + '-' + k++; used.add(sl); h.slug = sl; });
  return { labels, heads, maths, issues, figs, tbls };
}

/* ───────────── inline text ───────────── */
/* Text-mode symbols: command → character. */
const TEXTSYM = dict(); Object.assign(TEXTSYM, {
  ldots:'…', dots:'…', textellipsis:'…', S:'§', P:'¶', dag:'†', ddag:'‡', copyright:'©', textcopyright:'©', textregistered:'®', texttrademark:'™',
  pounds:'£', textsterling:'£', euro:'€', texteuro:'€', textdegree:'°', textbullet:'•', textperiodcentered:'·', textendash:'–', textemdash:'—',
  textbackslash:'\\', textasciitilde:'~', textasciicircum:'^', textbar:'|', textless:'<', textgreater:'>', textunderscore:'_', slash:'/',
  ss:'ß', ae:'æ', AE:'Æ', oe:'œ', OE:'Œ', o:'ø', O:'Ø', aa:'å', AA:'Å', l:'ł', L:'Ł', i:'ı', j:'ȷ',
  textquoteleft:'‘', textquoteright:'’', textquotedblleft:'“', textquotedblright:'”', guillemotleft:'«', guillemotright:'»', textsection:'§', textparagraph:'¶',
  checkmark:'✓', textonehalf:'½', textmu:'µ', textpm:'±', texttimes:'×', textdiv:'÷', textdagger:'†', textdaggerdbl:'‡', textexclamdown:'¡', textquestiondown:'¿',
  quad:'\u2003', qquad:'\u2003\u2003', enspace:'\u2002', enskip:'\u2002', thinspace:'\u2009', space:' ', textvisiblespace:'␣', textcent:'¢', textyen:'¥', textnumero:'№'
});
/* In the LaTeX export these are written differently (or need a package we don't load). */
const TEXTSYM_TEX = { euro:'\\texteuro{}', checkmark:'\\ensuremath{\\checkmark}' };
const ACCENT = { "'":'\u0301', '`':'\u0300', '^':'\u0302', '"':'\u0308', '~':'\u0303', '=':'\u0304', '.':'\u0307', c:'\u0327', v:'\u030C', u:'\u0306', H:'\u030B', r:'\u030A', k:'\u0328', d:'\u0323', b:'\u0331' };
/* \'e, \"{u}, {\"u}, \c{c}, \v s → é, ü, ü, ç, š. A brace group wrapping one accented letter is absorbed. */
const ACC_L = String.raw`(\\[ij](?![a-zA-Z])|[A-Za-z])`;
const ACC_A = String.raw`(?:\\(['\x60^"~=.])\s*|\\([cvuHrkdb])(?![a-zA-Z])\s*)`;
const RE_ACC = new RegExp(String.raw`\{${ACC_A}(?:\{\s*${ACC_L}\s*\}|${ACC_L})\}|${ACC_A}(?:\{\s*${ACC_L}\s*\}|${ACC_L})`, 'g');
const accentsToUnicode = s => String(s).replace(RE_ACC, (...m) => {
  const a = m[1] || m[2] || m[5] || m[6]; let x = m[3] || m[4] || m[7] || m[8];
  x = x === '\\i' ? 'i' : x === '\\j' ? 'j' : x;
  return (x + ACCENT[a]).normalize('NFC');
});
/* Commands that wrap their argument in an element: name → [tag, class]. */
const WRAP = dict(); Object.assign(WRAP, {
  textbf:['strong'], textit:['em'], emph:['em'], textsl:['em'], texttt:['code'], underline:['u'], uline:['u'], textsc:['span','sc'], textsf:['span','sf'],
  sout:['del'], st:['del'], hl:['mark'], textrm:['span'], textup:['span'], textmd:['span'], textnormal:['span'], text:['span'], mbox:['span','nobr'], makebox:['span','nobr'],
  fbox:['span','fbox'], framebox:['span','fbox'], textsuperscript:['sup'], textsubscript:['sub'], enquote:['q'], textls:['span'], ul:['u'], uwave:['u'], xout:['del']
});
/* LaTeX equivalents for the export (same names unless listed). */
const WRAP_TEX = { uline:'uline', ul:'uline', st:'sout', hl:'hl', enquote:'enquote' };
const SIZE = { tiny:.5, scriptsize:.7, footnotesize:.8, small:.9, normalsize:1, large:1.2, Large:1.44, LARGE:1.728, huge:2.074, Huge:2.488 };
const DECL = { bfseries:'font-weight:700', bf:'font-weight:700', itshape:'font-style:italic', it:'font-style:italic', em:'font-style:italic', slshape:'font-style:italic', sl:'font-style:italic',
  scshape:'font-variant:small-caps', sc:'font-variant:small-caps', ttfamily:'font-family:var(--code)', tt:'font-family:var(--code)', sffamily:'font-family:sans-serif', sf:'font-family:sans-serif',
  rmfamily:'', rm:'', upshape:'font-style:normal', mdseries:'font-weight:400', normalfont:'font-weight:400;font-style:normal' };
/* Commands that are accepted and simply produce nothing in the proof. */
const NOOP = new Set('noindent indent centering raggedright raggedleft par allowbreak nobreak xspace relax protect leavevmode null smallskip medskip bigskip vfill hfil nolinebreak newblock selectlanguage maketitle label index phantom hphantom vphantom footnotemark'.split(' '));
const SPACING = { ',':'\u2009', ';':'\u2005', ':':'\u2005', '!':'', ' ':' ', '@':'', '/':'', '-':'\u00ad' };
const CSSCOLORS = new Set('black white red green blue cyan magenta yellow gray grey darkgray lightgray brown lime olive orange pink purple teal violet navy maroon'.split(' '));
/** \textcolor colour → CSS. Accepts names, xcolor mixes (red!40 → 40% red on white) and #hex; null if unknown. */
function cssColor(c) {
  c = c.trim(); let m;
  if ((m = c.match(/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/)) && (c[0] === '#' || /[a-f\d]{6}/i.test(c))) return '#' + m[1];
  if ((m = c.match(/^([a-zA-Z]+)(?:!(\d{1,3})(?:!([a-zA-Z]+))?)?$/)) && CSSCOLORS.has(m[1].toLowerCase())) {
    if (!m[2]) return m[1].toLowerCase();
    const other = m[3] && CSSCOLORS.has(m[3].toLowerCase()) ? m[3].toLowerCase() : 'white';
    return `color-mix(in srgb, ${m[1].toLowerCase()} ${Math.min(100, +m[2])}%, ${other})`;
  }
  return null;
}
const cssLen = v => { const m = String(v).trim().match(/^(-?\d*\.?\d+)\s*(pt|em|ex|cm|mm|in|px|bp|pc)$/); return m ? (m[2] === 'bp' ? m[1] + 'pt' : m[2] === 'pc' ? (12 * m[1]) + 'pt' : m[1] + m[2]) : null; };
const INLINE_HTML = 'sub|sup|u|ins|kbd|mark|small|s|del|strike|b|strong|i|em|code|q|abbr|cite|var|samp|dfn|span';
/* Footnotes, citations and cross-references are matched by one pattern, so they are numbered in reading order. */
const RE_NOTES = new RegExp([
  String.raw`\^\[((?:[^\[\]]|\[(?:[^\[\]]|\[[^\]]*\])*\])*)\]`,                                           // 1 ^[inline note]
  String.raw`\\footnote\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}`,                                       // 2 \footnote{…}
  String.raw`\[\^([^\]\s]+)\]`,                                                                         // 3 [^key]
  String.raw`\[(-?@[^\[\]]+)\]`,                                                                         // 4 [@a; @b, p. 3]
  String.raw`\\(cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|parencite|textcite|autocite|footcite|nocite)\*?(?:\[([^\]]*)\])?(?:\[([^\]]*)\])?\{([^}]*)\}`, // 5-8
  String.raw`\\(eqref|ref|pageref|nameref|cref|Cref|autoref|Autoref|cpageref|Cpageref|labelcref)\*?\{([^}]*)\}`, // 9-10
  String.raw`(^|[^\w@\\])@([A-Za-z](?:[\w:.-]*\w)?)`                                                     // 11-12 @key
].join('|'), 'g');
const RE_MATH = /(?<!\\)\$\$([\s\S]+?)\$\$|(?<!\\)\$(?![\s$])((?:[^$\\\n]|\\[\s\S]|\n(?![ \t]*\n))+?)(?<!\s)\$(?!\d)|\\\(([\s\S]+?)\\\)/g;
/** Bare {…} groups left in prose are LaTeX grouping: each balanced pair is replaced by open()/close().
    Unmatched braces, and the braces of an unknown \command{…} (printed as typed), are left as they are. */
function groupBraces(s, open, close) {
  const st = [], pairs = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') st.push(/\\[a-zA-Z]+\*?$/.test(s.slice(Math.max(0, i - 40), i)) ? -1 - i : i);
    else if (s[i] === '}' && st.length) { const o = st.pop(); if (o >= 0) pairs.push(o, i); }
  }
  if (!pairs.length) return s;
  const at = new Set(pairs); let out = '';
  for (let i = 0; i < s.length; i++) out += at.has(i) ? (s[i] === '{' ? open() : close()) : s[i];
  return out;
}
const restoreT = (s, T) => { for (let k = 0; k < 8 && /\u0001\d+\u0002/.test(s); k++) s = s.replace(/\u0001(\d+)\u0002/g, (_, i) => T[i] ?? ''); return s; };
/** True when a user macro body is plain text (so it can be expanded in prose, outside math). */
function textSafe(body) {
  if (/[\^_&]/.test(body)) return false;
  return (body.match(/\\[a-zA-Z]+/g) || []).every(c => { const k = c.slice(1); return own(WRAP, k) || own(TEXTSYM, k) || /^(LaTeX|TeX|today|textcolor|colorbox|href|url|footnote|cite|ref)$/.test(k); });
}
/** Expands user macros in prose. Text macros are substituted (up to 5 levels deep); math macros used in
    text are typeset with KaTeX, as \ensuremath would. */
function expandMacros(s, cx, onMath) {
  if (!cx || !cx.macroDefs || !cx.macroDefs.length || !/\\[a-zA-Z]/.test(s)) return s;
  const defs = dict(); cx.macroDefs.forEach(d => defs[d.name.slice(1)] = d);
  const re = new RegExp('\\\\(' + Object.keys(defs).sort((a, b) => b.length - a.length).map(x => x.replace(/[^\w]/g, '\\$&')).join('|') + ')(?![a-zA-Z])', 'g');
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    s = scanCmds(s, re, k => defs[k].n, (k, args, _o, whole) => {
      const d = defs[k];
      if (d.kind !== 'op' && textSafe(d.body)) { changed = true; return d.body.replace(/#(\d)/g, (_, i) => args[i - 1] ?? ''); }
      return onMath('\\' + k + args.map(a => `{${a}}`).join(''));
    }, false, true);
    if (!changed) break;
  }
  return s;
}
/** Markdown/LaTeX inline text → HTML. Internally everything already converted is parked in T behind
    \u0001n\u0002 placeholders so later passes can't touch it; nested calls share T (pass it as the 3rd argument)
    and the top-level call restores everything at the end. */
function inl(s, cx, Tin) {
  if (!s) return '';
  cx = cx || stubCx();
  const T = Tin || []; const put = h => '\u0001' + (T.push(h) - 1) + '\u0002';
  const sub = t => inl(t, cx, T);   // nested text, same placeholder table
  // verbatim first: \verb|…| and `code`
  s = s.replace(/\\verb\*?([^a-zA-Z\s*])(.*?)\1/g, (_, d, c) => put('<code>' + esc(c) + '</code>'));
  s = s.replace(/``([\s\S]+?)``|`([^`\n]+)`/g, (_, a, b) => put('<code>' + esc((a ?? b).replace(/^ (.*) $/, '$1')) + '</code>'));
  // math: $$…$$ inside a paragraph, $…$ (may wrap onto the next line), \(…\), \ensuremath{…}
  s = s.replace(RE_MATH, (_, d, a, b) => put(d !== undefined ? tex(d, true, cx) : tex(a ?? b, false, cx)));
  s = scanCmds(s, /\\(ensuremath)(?![a-zA-Z])/g, () => 1, (_, [x]) => put(tex(x, false, cx)));
  s = expandMacros(s, cx, call => put(tex(call, false, cx)));
  // line breaks, accents, escaped characters and spacing commands
  s = s.replace(/\\\\(?:\[[^\]]*\])?|\\(?:newline|linebreak)(?![a-zA-Z])|  \n/g, () => put('<br>'));
  s = s.replace(/\\~\{\}/g, () => put('~')).replace(/\\\^\{\}/g, () => put('^'));
  s = s.replace(RE_ACC, m => put(esc(accentsToUnicode(m))));
  s = s.replace(/\\([&%#_{}$*<>|[\]])/g, (_, c) => put(esc(c)));
  s = s.replace(/\\([,;:! @\/-])/g, (_, c) => put(SPACING[c]));
  // footnotes, citations and cross-references, in reading order
  // a styled citation that ends in "et al." takes the sentence's full stop ("… said Nguyen et al." not "et al..")
  const dots = new Set(), putC = h => { const ph = put(h); if (cx.cstyle && cx.cstyle !== 'numeric' && /\.$/.test(h.replace(/<[^>]*>/g, ''))) dots.add(ph); return ph; };
  s = s.replace(RE_NOTES, (all, f1, f2, f3, bc, cc, o1, o2, ck, rc, rk, ap, ak) => {
    if (f1 !== undefined || f2 !== undefined) { const n = cx.noteOpen(); if (!n) return ''; cx.notes[n-1].html = restoreT(sub(f1 ?? f2), T); return put(cx.fnSup(n)); }
    if (f3 !== undefined) return put(cx.footRef(f3));
    if (bc !== undefined) {
      const ks = bc.split(';').map(x => { const mm = x.trim().match(/^-?@([\w:.\/+-]*[\w])(?:,\s*(.+))?$/); return mm ? { key:mm[1], loc:mm[2], sup: x.trim()[0] === '-' } : null; }).filter(Boolean);
      if (!ks.length) return all;
      if (ks.every(k => !own(cx.bib, k.key) && own(cx.labels, k.key))) return put(cx.refs(ks.map(k => k.key), 'full'));
      return putC(cx.cite(ks, 'p'));
    }
    if (cc !== undefined) {
      const keys = ck.split(',').map(x => x.trim()).filter(Boolean); const loc = o2 !== undefined ? o2 : o1;
      if (cc === 'nocite') { cx.nocite(keys); return ''; }
      const list = keys.map(k => ({ key:k })); if (loc && list.length) list[list.length-1].loc = loc;
      const mode = /^(citet|textcite)$/.test(cc) ? 't' : cc === 'citeauthor' ? 'author' : /^citeyear/.test(cc) ? 'year' : 'p';
      return putC(mode === 'year' && cc === 'citeyearpar' ? '(' + cx.cite(list, 'year') + ')' : cx.cite(list, mode));
    }
    if (rc !== undefined) {
      const keys = rk.split(',').map(x => x.trim()).filter(Boolean);
      if (/^(cref|Cref|autoref|Autoref|labelcref)$/.test(rc)) return put(cx.refs(keys, rc === 'labelcref' ? 'nums' : 'full'));
      return put(keys.map(k => cx.ref(k, rc === 'eqref' ? 'eq' : /pageref/.test(rc) ? 'page' : rc === 'nameref' ? 'name' : 'num')).join(', '));
    }
    // bare @key: a cross-reference (@fig:x) or, for a reference-list key, a textual citation
    if (/^[a-z]+:/.test(ak) && !own(cx.bib, ak)) return ap + put(cx.refs([ak], 'full'));
    if (own(cx.bib, ak)) return ap + putC(cx.cite([{ key:ak }], 't'));
    if (own(cx.labels, ak)) return ap + put(cx.refs([ak], 'full'));
    return all;
  });
  if (dots.size) s = s.replace(/(\u0001\d+\u0002)\.(?!\.)/g, (m, ph) => dots.has(ph) ? ph : m);
  // links and images
  s = s.replace(/!\[((?:[^\[\]]|\[[^\]]*\])*)\]\(((?:img:|data:image\/)[^)\s]+)\)/g, (_, alt, u) => { const src = u.startsWith('img:') ? imageURL(u.slice(4)) : u; if (!src) cx.issue(`Image “${u}” is missing`); return put(src ? `<img class="inlimg" src="${esc(src)}" alt="${esc(alt)}">` : `<span class="unres">[${esc(alt || u)}]</span>`); });
  const link = (u, inner) => {
    if (u[0] === '#') { const id = cx.anchor(u.slice(1)); if (!id) cx.issue(`The link target “${u}” doesn’t exist. Use a label like #sec:intro or a heading’s name`); return put(`<a class="xref" data-to="${esc(id || '')}">`) + inner + put('</a>'); }
    if (/^(https?:|mailto:|ftp:)/i.test(u)) return put(`<a href="${esc(u)}" target="_blank" rel="noopener">`) + inner + put('</a>');
    if (/^www\./i.test(u)) return put(`<a href="https://${esc(u)}" target="_blank" rel="noopener">`) + inner + put('</a>');
    return inner;
  };
  s = s.replace(/\[((?:[^\[\]]|\[[^\]]*\])+)\]\(\s*((?:[^()\s]|\([^()\s]*\))+)(?:\s+"([^"]*)")?\s*\)/g, (_, t, u) => link(u, t));
  s = s.replace(/<((?:https?|ftp):\/\/[^>\s]+)>/g, (_, u) => put(`<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>`));
  s = s.replace(/<([\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/g, (_, u) => put(`<a href="mailto:${esc(u)}">${esc(u)}</a>`));
  s = scanCmds(s, /\\(url|nolinkurl)(?![a-zA-Z])/g, () => 1, (_, [u]) => put(`<a href="${esc(/^[a-z]+:/i.test(u) ? u : 'https://' + u)}" target="_blank" rel="noopener"><code class="url">${esc(u)}</code></a>`));
  s = scanCmds(s, /\\(href)(?![a-zA-Z])/g, () => 2, (_, [u, t]) => link(u.replace(/\\([%#&_])/g, '$1'), t));
  s = scanCmds(s, /\\(hyperref)(?![a-zA-Z])/g, () => 1, (_, [t], opt) => opt ? link('#' + opt, t) : t, true);
  s = s.replace(/(^|[\s(\[{>"'])((?:https?:\/\/|www\.)[^\s<>"\u0001\u0002]+)/g, (all, p, u) => {
    // leave trailing punctuation (and an unmatched closing paren) outside the link
    let tail = ''; const tm = u.match(/[.,;:!?'"]+$/); if (tm) { tail = tm[0]; u = u.slice(0, -tail.length); }
    while (u.endsWith(')') && (u.match(/\)/g) || []).length > (u.match(/\(/g) || []).length) { tail = ')' + tail; u = u.slice(0, -1); }
    return p + put(`<a href="${esc(/^www\./i.test(u) ? 'https://' + u : u)}" target="_blank" rel="noopener">${esc(u)}</a>`) + tail;
  });
  // a small set of inline HTML tags, and Pandoc spans [text]{.smallcaps}
  s = s.replace(new RegExp(`<(${INLINE_HTML})>([\\s\\S]*?)<\\/\\1>`, 'gi'), (_, tg, x) => { tg = tg.toLowerCase(); const t2 = tg === 'strike' ? 's' : tg; return put(`<${t2}>`) + x + put(`</${t2}>`); });
  s = s.replace(/<br\s*\/?>/gi, () => put('<br>'));
  s = s.replace(/\[([^\[\]]+)\]\{\.(smallcaps|underline|mark|sc)\}/g, (_, x, c) => c === 'underline' ? put('<u>') + x + put('</u>') : c === 'mark' ? put('<mark>') + x + put('</mark>') : put('<span class="sc">') + x + put('</span>'));
  // commands that wrap their argument, size and font switches, colour, spacing
  const wrapAll = str => {
    str = scanCmds(str, /\\(textcolor|colorbox)(?![a-zA-Z])/g, () => 2, (c, [col, x], opt) => {
      const v = opt === 'HTML' ? cssColor('#' + col) : cssColor(col);
      if (!v) cx.issue(`Colour “${col}” isn’t known; use a name like red or blue, or [HTML]{FF8800}`);
      return put(v ? `<span style="${c === 'colorbox' ? 'background:' : 'color:'}${esc(v)}">` : '<span>') + wrapAll(x) + put('</span>');
    }, true);
    str = scanCmds(str, /\\([a-zA-Z]+)(?![a-zA-Z])\*?/g, k => own(WRAP, k) ? 1 : 0, (k, args, _o, whole) => {
      if (!own(WRAP, k)) return whole;
      const [tg, cl] = WRAP[k]; return put(`<${tg}${cl ? ` class="${cl}"` : ''}>`) + wrapAll(args[0]) + put(`</${tg}>`);
    });
    return str;
  };
  s = wrapAll(s);
  s = s.replace(/\{\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|bfseries|bf|itshape|it|em|slshape|sl|scshape|sc|ttfamily|tt|sffamily|sf|rmfamily|rm|upshape|mdseries|normalfont)(?![a-zA-Z])\s*/g, (all, k) => put(`<span style="${own(SIZE, k) ? 'font-size:' + SIZE[k] + 'em' : DECL[k]}">`) + '\u0003');
  if (s.includes('\u0003')) {
    // close each opened group at its matching brace
    let out = '', depth = [], d = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\u0003') { depth.push(d); continue; }
      if (ch === '{') d++;
      else if (ch === '}') { if (depth.length && depth[depth.length - 1] === d) { depth.pop(); out += put('</span>'); continue; } d--; }
      out += ch;
    }
    s = out + depth.map(() => put('</span>')).join('');
  }
  s = scanCmds(s, /\\(hspace)\*?(?![a-zA-Z])/g, () => 1, (_, [L]) => { const v = cssLen(L); if (!v) cx.issue(`\\hspace{${L}} needs a length like 1em or 2cm`); return put(v ? `<span style="display:inline-block;width:${v}"></span>` : ''); });
  s = scanCmds(s, /\\(vspace|phantom|hphantom|vphantom|label|index|setlength|addvspace)\*?(?![a-zA-Z])/g, k => k === 'setlength' ? 2 : 1, () => '');
  s = s.replace(/\\hfill(?![a-zA-Z])\s*/g, '\u0004');   // a bare marker (not a placeholder): the end of inl() finds it
  s = s.replace(/\\(LaTeXe|LaTeX|TeX)(?![a-zA-Z])(\{\})?/g, (_, w) => put(w === 'TeX' ? '<span class="latex">T<sub>e</sub>X</span>' : `<span class="latex">L<sup>a</sup>T<sub>e</sub>X${w === 'LaTeXe' ? '\u20092<sub>ε</sub>' : ''}</span>`));
  s = s.replace(/\\today(?![a-zA-Z])(\{\})?/g, () => todayStr(cx && cx.lang && cx.lang.tag));
  s = s.replace(/\\([a-zA-Z]+)(?![a-zA-Z])(\{\})?/g, (all, k) => own(TEXTSYM, k) ? put(esc(TEXTSYM[k])) : NOOP.has(k) ? '' : all);
  s = groupBraces(s, () => '', () => '');   // {grouped} text prints without its braces, as in LaTeX
  // typography
  // double quotes in the document's language («…» in French, „…“ in German); single quotes and apostrophes stay ‘ ’
  const Q = (cx && cx.lang && cx.lang.q) || ['“', '”'];
  s = s.replace(/---/g, '—').replace(/--/g, '–').replace(/\.\.\./g, '…').replace(/``/g, Q[0]).replace(/''/g, Q[1]);
  if (cx && cx.lang && cx.lang.pair) { let k = 0; s = s.replace(/"/g, () => Q[k++ % 2]); }
  s = s.replace(/(^|[\s(\[{\u2014\u2013\/\u0002])"/g, '$1' + Q[0]).replace(/"/g, Q[1]).replace(/(^|[\s(\[{\u2014\u2013\u0002])'/g, '$1‘').replace(/'/g, '’');
  s = esc(s);
  s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>');
  s = s.replace(/(^|[^*\w])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/g, '$1<em>$2</em>').replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>').replace(/==(?=\S)([\s\S]*?\S)==/g, '<mark>$1</mark>');
  // Pandoc superscript ^x^ and subscript ~x~ (no spaces inside); a lone ~ is a non-breaking space
  s = s.replace(/\^([^\s^\u0001\u0002]+)\^/g, '<sup>$1</sup>').replace(/(?<!~)~([^\s~\u0001\u0002]+)~(?!~)/g, '<sub>$1</sub>');
  s = s.replace(/~/g, '&nbsp;');
  // anything still looking like a command is printed as typed: say so
  const unk = s.match(/\\[a-zA-Z]+/g);
  if (unk) [...new Set(unk)].forEach(c => { if (/^\\(title|subtitle|author|date)$/.test(c)) { cx.issue(`${c}{…} works only on a line of its own, with its {…} closed, so here it is printed as typed`); return; } const sg = closest(c.slice(1), TEXTNAMES()); cx.issue(`Unknown command ${c} is printed as typed` + (sg ? `. Did you mean \\${sg}?` : '. For a literal backslash write \\textbackslash or use `code`')); });
  if (s.includes('\u0004')) {
    // \hfill: the rest of its line (up to the next \\ or \newline, or the end) is set flush right, so
    // "**Role** \hfill 2021 \\ *Company* \hfill Boston" gives each line its own right-hand part
    // The span must nest properly: inline tags still open at the \hfill (\textbf{a \hfill b}, a link, **…**) are closed
    // before it and reopened inside it, and the same again where it ends. A second \hfill on the line adds nothing.
    const open = [], shut = () => open.slice().reverse().map(t => `</${t.n}>`).join(''), reopen = () => open.map(t => t.o).join('');
    const track = h => h.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (o, c, n) => {
      n = n.toLowerCase(); if (/^(br|img|wbr|hr)$/.test(n)) return o;
      if (!c) open.push({ n, o }); else { const i = open.map(t => t.n).lastIndexOf(n); if (i >= 0) open.splice(i, 1); }
      return o;
    });
    let out = '', inR = false;
    s.split(/(\u0001\d+\u0002|\u0004)/).forEach(x => {
      if (x === '\u0004') { if (!inR) { out += shut() + '<span class="hfr">' + reopen(); inR = true; } return; }
      const ph = /^\u0001\d+\u0002$/.test(x), h = ph ? restoreT(x, T) : x;
      if (inR && h === '<br>') { out += shut() + '</span>' + reopen(); inR = false; }
      track(h); out += x;
    });
    s = out + (inR ? shut() + '</span>' + reopen() : '');
  }
  return Tin ? s : restoreT(s, T);
}
/* A minimal context for rendering text outside a document (completion previews, tests). */
const stubCx = () => { const cx = makeCx(parseDoc(''), { labels:dict(), issues:[], heads:[] }); cx.issue = () => {}; return cx; };
let _mathNames = null, _textNames = null;
const MATHNAMES = () => _mathNames || (_mathNames = CMDS.filter(c => !c.t).map(c => c.k).concat(G, SYM).filter(k => /^[a-zA-Z]+$/.test(k)));
const TEXTNAMES = () => _textNames || (_textNames = Object.keys(WRAP).concat(Object.keys(TEXTSYM), CMDS.filter(c => c.t).map(c => c.k.replace(/\{.*$/, ''))).filter(k => /^[a-zA-Z]+$/.test(k)));

/* ───────────── blocks → HTML ───────────── */
function makeCx(doc, num) {
  const issues = [...num.issues, ...(doc.issues || [])]; let curLine = 0;
  const macros = dict(); Object.keys(doc.macros).forEach(k => macros[k] = doc.macros[k]);
  const cx = { labels: num.labels, bib: doc.bib, macros, macroDefs: doc.macroDefs || [], mkey: JSON.stringify(macros), notes: [], fnSeen: dict(), citeOrder: [], citeNum: dict(), issues, heads: num.heads, noNotes:false };
  cx.cstyle = citeStyleOf(doc.meta && doc.meta.citestyle) || 'numeric';
  cx.issue = (msg, line) => issues.push({ line: line ?? curLine, msg });
  cx.at = l => { curLine = l; };
  cx.noteOpen = () => { if (cx.noNotes) return 0; cx.notes.push({ n: cx.notes.length + 1, html:'' }); return cx.notes.length; };
  cx.fnSup = n => `<sup class="fnref" data-fn="${n}">${n}</sup>`;
  cx.foot = t => { const n = cx.noteOpen(); if (!n) return ''; cx.notes[n-1].html = inl(t, cx); return cx.fnSup(n); };
  cx.footRef = k => {
    if (own(cx.fnSeen, k)) return cx.fnSup(cx.fnSeen[k]);
    if (!own(doc.fn, k)) { cx.issue(`Footnote “${k}” has no text. Add a line [^${k}]: …`); return `<span class="unres">[^${esc(k)}]</span>`; }
    const n = cx.noteOpen(); if (!n) return '';
    cx.fnSeen[k] = n; cx.notes[n-1].html = inl(doc.fn[k].text, cx);
    return cx.fnSup(n);
  };
  const numOf = key => { if (!own(cx.citeNum, key)) { cx.citeOrder.push(key); cx.citeNum[key] = cx.citeOrder.length; } return cx.citeNum[key]; };
  cx.nocite = keys => keys.forEach(k => { if (k === '*') cx.nociteAll = true; else if (own(doc.bib, k)) numOf(k); else cx.issue(`No reference entry for @${k}`); });
  /* mode: 'p' → [1, 2], 't' → Knuth [1], 'author' → Knuth, 'year' → 1984 */
  cx.cite = (list, mode = 'p') => {
    const parts = list.map(({ key, loc, sup }) => {
      if (!own(doc.bib, key)) { cx.issue(`No reference entry for @${key}. Add a line [@${key}]: … or a BibTeX entry`); return { h:'<span class="unres">?</span>', n: NaN, loc, key, sup }; }
      const n = numOf(key);
      return { h: `<a data-to="${esc(bibId(key))}">${n}</a>`, n, loc, key, sup };
    });
    if (cx.cstyle !== 'numeric') {
      // another style (citestyle:): its own text, each work linked to its entry
      const r = citeSegs(parts.map(p => ({ key:p.key, loc:p.loc, n:p.n, sup:p.sup, e: own(doc.bib, p.key) ? doc.bib[p.key] : undefined })), cx.cstyle, mode, citePlan(doc, cx.cstyle));
      const H = segs => segs.map(s => typeof s === 'string' ? inl(s, cx) : s.bad ? '<span class="unres">?</span>' : `<a data-to="${esc(bibId(s.key))}">${inl(s.t, cx)}</a>`).join('');
      return H(r.pre) + (r.cite.length ? `<span class="cite">${H(r.cite)}</span>` : '');
    }
    if (mode === 'author' || mode === 'year' || mode === 't') {
      return parts.map(p => {
        const sh = bibShort(doc.bib[p.key]);
        if (mode === 'author') return esc(sh.au);
        if (mode === 'year') return esc(sh.year);
        return `${esc(sh.au)} <span class="cite">[${p.h}${p.loc ? ', ' + esc(p.loc) : ''}]</span>`;
      }).join(mode === 't' ? '; ' : ', ');
    }
    const nums = parts.map(p => p.n);
    if (parts.length > 2 && parts.every(p => !p.loc && isFinite(p.n)) && nums.every((v, k) => !k || v === nums[k-1] + 1))
      return `<span class="cite">[${parts[0].h}–${parts[parts.length-1].h}]</span>`;
    return `<span class="cite">[${parts.map(p => p.h + (p.loc ? ', ' + esc(p.loc) : '')).join(', ')}]</span>`;
  };
  const target = k => {
    if (!own(cx.labels, k)) { cx.issue(`Nothing is labelled “${k}”`); return null; }
    return cx.labels[k];
  };
  /* A target's own text (a heading or caption) repeated in a reference: its footnotes stay with the original. */
  /* A reference inside that text (a heading that mentions itself) is not expanded again, or it would recurse forever. */
  const textOf = (t, kind) => {
    if (cx.inRefText) return esc(kind);
    const was = cx.noNotes; cx.noNotes = true; cx.inRefText = true;
    // links inside it are dropped: the whole reference is already one link, and <a> can't nest
    try { return inl(t, cx).replace(/<\/?a\b[^>]*>/g, ''); } finally { cx.noNotes = was; cx.inRefText = false; }
  };
  // a heading the style leaves unnumbered (résumé, letter) is referenced by its text, as intended: no issue
  const unnum = (k, L) => { if (!L.plain) cx.issue(`“${k}” is unnumbered, so the reference shows its text instead of a number`); return `<a class="xref" data-to="${esc(domId(k))}">${L.text ? textOf(L.text, refWord(cx, L.kind)) : esc(refWord(cx, L.kind))}</a>`; };
  /* mode: 'num' → 3, 'eq' → (3), 'page' → page number, 'name' → the target's text */
  cx.ref = (k, mode) => {
    const L = target(k);
    if (!L) return `<span class="unres" title="Unknown label ${esc(k)}">??</span>`;
    const id = esc(domId(k));
    if (mode === 'page') return `<a class="xref" data-to="${id}"><span data-pg="${id}">?</span></a>`;
    if (mode === 'name') { const kn = refWord(cx, L.kind) + ' ' + L.num; return `<a class="xref" data-to="${id}">${L.text ? textOf(L.text, kn) : esc(kn)}</a>`; }
    if (L.num === '') return unnum(k, L);
    return `<a class="xref" data-to="${id}">${mode === 'eq' ? `(${L.num})` : L.num}</a>`;
  };
  /* @a, \cref{a,b}: "Figure 1", "Figures 1 and 2", "Equations (1) to (3)", "Figure 1 and Table 2" */
  cx.refs = (keys, mode) => {
    const groups = [];
    keys.forEach(k => {
      const L = target(k);
      if (!L) { groups.push({ bad:true, h:`<span class="unres" title="Unknown label ${esc(k)}">??</span>` }); return; }
      if (L.num === '') { groups.push({ bad:true, h: unnum(k, L) }); return; }
      const g = groups[groups.length - 1];
      const it = { k, L };
      if (g && !g.bad && g.kind === L.kind) g.items.push(it); else groups.push({ kind:L.kind, eq:L.eq, items:[it] });
    });
    const fmt = (it, eq) => `<a class="xref" data-to="${esc(domId(it.k))}">${eq ? `(${it.L.num})` : it.L.num}</a>`;
    // the joins in the document's language: " and ", " to ", and ", " (、 in Chinese and Japanese, ، in Arabic script)
    const AND = tw(cx, ' and '), TO = tw(cx, ' to '), COM = AND === '、' ? '、' : cx.lang && /^(ar|fa|ur)$/.test(cx.lang.base) ? '، ' : ', ';
    const phr = g => {
      if (g.bad) return g.h;
      const its = g.items, eq = g.eq;
      // runs of 3+ consecutive numbers collapse to "1 to 3", as cleveref does
      const runs = []; its.forEach(it => { const r = runs[runs.length - 1]; const v = +it.L.num; if (r && isFinite(v) && v === +r[r.length - 1].L.num + 1) r.push(it); else runs.push([it]); });
      const bits = runs.flatMap(r => r.length >= 3 ? [`${fmt(r[0], eq)}${TO}${fmt(r[r.length - 1], eq)}`] : r.map(it => fmt(it, eq)));
      const list = bits.length < 3 ? bits.join(AND) : bits.slice(0, -1).join(COM) + AND + bits[bits.length - 1];
      if (mode === 'nums') return list;
      return refWord(cx, g.kind, its.length > 1) + ' ' + list;
    };
    // a single reference links the whole phrase ("Figure 2"), as cleveref does
    if (groups.length === 1 && !groups[0].bad && groups[0].items.length === 1) { const it = groups[0].items[0]; return `<a class="xref" data-to="${esc(domId(it.k))}">${it.L.eq ? `${refWord(cx, 'Equation')} (${it.L.num})` : `${refWord(cx, it.L.kind)} ${it.L.num}`}</a>`; }
    const ps = groups.map(phr);
    return ps.length < 3 ? ps.join(AND) : ps.slice(0, -1).join(COM) + AND + ps[ps.length - 1];
  };
  /* [text](#name): a label, or a heading's slug */
  cx.anchor = k => {
    if (own(cx.labels, k)) return domId(k);
    const h = num.heads.find(h => h.slug === k);
    return h ? domId(h.slug) : null;
  };
  return cx;
}

const D = b => `data-line="${b.line}" data-end="${b.end}"`;
const idA = id => id ? ` id="${esc(domId(id))}"` : '';
/* "Figure 1:" as in article; the modern styles write "Figure 1." */
/** A table's last row is a total when its first cell is all bold (**Total**): the styles set a rule above it. */
const isTotalRow = (b, k) => k > 0 && k === b.rows.length - 1 && /^\s*(\*\*[^*]+\*\*|__[^_]+__|\\textbf\{[^{}]*\})\s*$/.test(b.rows[k][0] || '');
/** In a right-to-left document, left and right alignment swap sides (the start of a line is on the right). */
const side = (a, cx) => cx && cx.lang && cx.lang.dir === 'rtl' ? (a === 'left' ? 'right' : a === 'right' ? 'left' : a) : a;
const capLabel = (kind, n, cx) => `<span class="fl">${tw(cx, kind)} ${n}${cx && cx.style && cx.style !== 'article' ? '.' : cx && cx.lang ? cx.lang.colon : ':'}</span>${cx && cx.lang && cx.lang.colon === '：' && cx.style === 'article' ? '' : ' '}`;
function listHTML(b, cx, top) {
  const tag = b.ord ? 'ol' : 'ul';
  const st = b.ord && b.start !== 1 ? ` start="${b.start}"` : '';
  return `<${tag}${st}${top ? ' ' + D(b) : ''}>` + b.items.map(it => {
    // \item[label]: the label replaces the bullet or number and hangs in the list's left gutter
    const hasLab = it.label !== null && it.label !== undefined && it.task === null;
    const cls = it.task !== null ? ' class="task"' : hasLab ? ' class="lab" style="list-style:none"' : '';
    const lab = hasLab ? `<span class="ilab" style="${cx.lang && cx.lang.dir === 'rtl' ? 'display:inline-block;min-width:2.2em;margin-right:-2.2em;padding-left:.45em;box-sizing:border-box;text-align:left' : 'display:inline-block;min-width:2.2em;margin-left:-2.2em;padding-right:.45em;box-sizing:border-box;text-align:right'}">${inl(it.label, cx)}</span>` : '';
    return `<li${cls}>${lab}${it.task !== null ? `<span class="bx${it.task ? ' x' : ''}"></span>` : ''}${inl(it.text, cx)}${it.children.map(c => c.t === 'dl' ? dlHTML(c, cx, false) : listHTML(c, cx, false)).join('')}</li>`;
  }).join('') + `</${tag}>`;
}
function dlHTML(b, cx, top) {
  return `<dl${top ? ' ' + D(b) : ''}>` + b.items.map(it => `<dt>${inl(it.term, cx)}</dt>` + it.defs.map((d, k) => `<dd>${inl(d, cx)}${k === it.defs.length - 1 ? (it.children || []).map(c => c.t === 'dl' ? dlHTML(c, cx, false) : listHTML(c, cx, false)).join('') : ''}</dd>`).join('')).join('') + '</dl>';
}
/** Renders a run of blocks: merges a level-5/6 heading into the paragraph after it (run-in, as LaTeX's
    \paragraph), and marks a paragraph that continues straight after a display (no blank line) as class "ni". */
function blocksHTML(list, cx, doc) {
  let html = '';
  for (let k = 0; k < list.length; k++) {
    const b = list[k], prev = list[k - 1], next = list[k + 1];
    if (b.t === 'h' && b.level >= 5 && next && next.t === 'p') {
      cx.at(b.line);
      const head = `<span class="runin" style="font-weight:700"${idA(b.id || b.slug)}>${inl(b.text, cx)}</span> `;
      cx.at(next.line);
      html += `<p class="ri" data-line="${b.line}" data-end="${next.end}">${head}${pHTMLInner(next, cx)}</p>`; k++; continue;
    }
    if (b.t === 'p' && !b.ni && prev && prev.t === 'math' && b.line === prev.end + 1) b.ni = true;
    html += blockHTML(b, cx, doc);
  }
  return html;
}
const pHTMLInner = (b, cx) => inl(b.text, cx);
function tocHTML(kind, cx) {
  // footnotes are left out of the contents (they belong to the heading in the text)
  cx.noNotes = true;
  try {
    const depth = Math.max(1, Math.min(4, parseInt(cx.meta && cx.meta.tocdepth, 10) || 3));
    const row = (cls, id, n, text) => `<a class="${cls}" data-to="${esc(domId(id))}"><span class="tn">${n}</span><span>${inl(text, cx)}</span><span class="dots"></span><span class="pg" data-pg="${esc(domId(id))}"></span></a>`;
    if (kind === 'toc') return `<h2 class="hd">${esc(tw(cx, 'Contents'))}</h2>` + cx.heads.filter(h => h.level <= depth && h.num).map(h => row('t' + h.level, h.id || h.slug, h.num, h.text)).join('');
    const items = kind === 'lof' ? cx.figs : cx.tbls;
    return `<h2 class="hd">${esc(tw(cx, kind === 'lof' ? 'List of Figures' : 'List of Tables'))}</h2>` + items.map(b => row('t2', b.id || b.autoId, b.n, b.t === 'plot' ? b.a.kv.caption : b.cap)).join('');
  } finally { cx.noNotes = false; }
}
function blockHTML(b, cx, doc) {
  cx.at(b.line);
  switch (b.t) {
    case 'h': { const tg = 'h' + Math.min(b.level + 1, 6); return `<${tg} class="hd" ${D(b)}${idA(b.id || b.slug)}>${b.num ? `<span class="num">${b.num}</span>` : ''}${inl(b.text, cx)}</${tg}>`; }
    case 'p': return `<p${b.ni ? ' class="ni"' : ''} ${D(b)}>${pHTMLInner(b, cx)}</p>`;
    case 'math': {
      if (b.rows) {
        // KaTeX draws one tag per row; the block spans the full width so tags sit at the right margin
        const anchors = b.rows.filter(r => r.id).map(r => `<span class="eqa"${idA(r.id)}></span>`).join('');
        return `<div class="eq rows" style="display:block" ${D(b)}>${anchors}${tex(b.tex, true, cx)}</div>`;
      }
      const tag = b.tag ? (b.tag.star ? b.tag.text : `(${b.tag.text})`) : b.num ? `(${b.n})` : '';
      return `<div class="eq" ${D(b)}${idA(b.id)}>${tex(b.tex, true, cx)}${tag ? `<span class="eqn">${esc(tag)}</span>` : ''}</div>`;
    }
    case 'code': return `<pre class="code"${b.lang ? ` data-lang="${esc(b.lang)}"` : ''} ${D(b)}${idA(b.id)}><code>${esc(b.text)}</code></pre>`;
    case 'raw': return `<div class="rawtex" ${D(b)}><div class="rl">LaTeX ${esc(b.env)}: shown as source here, typeset in the LaTeX export</div><pre class="code"><code>${esc(b.text)}</code></pre></div>`;
    case 'list': return listHTML(b, cx, true);
    case 'dl': return dlHTML(b, cx, true);
    case 'quote': return `<blockquote ${D(b)}>${blocksHTML(b.blocks, cx, doc)}</blockquote>`;
    case 'center': return `<div class="center" style="text-align:${side(b.align, cx)}" ${D(b)}>${blocksHTML(b.blocks, cx, doc)}</div>`;
    case 'hr': return `<hr ${D(b)}>`;
    case 'brk': return `<div data-brk ${D(b)}></div>`;
    case 'appendix': return '';
    case 'vsp': { const h = { bigskip:'1em', medskip:'.5em', smallskip:'.25em', vfill:'2em' }[b.size] || cssLen(b.size); if (!h) cx.issue(`\\vspace{${b.size}} needs a length like 1em or 2cm`); return `<div class="vsp" style="height:${h || '1em'}" ${D(b)}></div>`; }
    case 'toc': case 'lof': case 'lot': return `<nav class="toc${b.t === 'toc' ? '' : ' ' + b.t}" ${D(b)}>${tocHTML(b.t, cx)}</nav>`;
    case 'fig': {
      const w = b.width ? ` style="max-width:${b.width}"` : '';
      let img;
      const name = b.src.startsWith('img:') ? b.src.slice(4) : null;
      const src = name ? (imageURL(name) || (b.loose ? looseImage(name) : null)) : /^data:image\//.test(b.src) ? b.src : null;
      if (src) img = `<img src="${esc(src)}" alt="${esc(b.cap)}"${w}>`;
      else if (/^https?:\/\//.test(b.src)) { img = `<div class="ph">Images from the web can’t be shown. Download “${esc(b.src)}” and drop the file onto the editor.</div>`; cx.issue(`Image “${b.src}” is a web address; drop the file onto the editor instead`); }
      else { img = `<div class="ph">Image “${esc(b.src)}” isn’t in this document yet. Drop the file onto the editor to add it.</div>`; cx.issue(`Image “${b.src}” is missing`); }
      return `<figure ${D(b)}${idA(b.id || b.autoId)}>${img}${b.n ? `<figcaption>${capLabel('Figure', b.n, cx)}${inl(b.cap, cx)}</figcaption>` : ''}</figure>`;
    }
    case 'plot': return `<figure ${D(b)}${idA(b.id || b.autoId)}>${plotSVG(b, cx)}${b.n ? `<figcaption>${capLabel('Figure', b.n, cx)}${inl(b.a.kv.caption, cx)}</figcaption>` : ''}</figure>`;
    case 'table': {
      const td = (c, k, tg) => `<${tg} style="text-align:${side(b.align[k] || 'left', cx)}">${inl(c || '', cx)}</${tg}>`;
      return `<figure class="tbl" ${D(b)}${idA(b.id || b.autoId)}>${b.n ? `<figcaption>${capLabel('Table', b.n, cx)}${inl(b.cap, cx)}</figcaption>` : ''}<table><thead><tr>${b.head.map((h, k) => td(h, k, 'th')).join('')}</tr></thead><tbody>${b.rows.map((r, i) => `<tr${cx.style && cx.style !== 'article' && isTotalRow(b, i) ? ' class="total"' : ''}>${b.head.map((_, k) => td(r[k], k, 'td')).join('')}</tr>`).join('')}</tbody></table></figure>`;
    }
    case 'env': {
      const k = b.kind;
      if (!k) return `<div class="env" ${D(b)}${idA(b.id)}>${blocksHTML(b.blocks, cx, doc)}</div>`;   // unknown \begin{…}: contents only
      const isThm = own(THM, k), isProof = own(PROOFLIKE, k), isCall = !isThm && !isProof;
      if (isCall) {
        const label = b.title ? inl(b.title, cx) : own(CALLOUT, k) ? esc(tw(cx, CALLOUT[k])) : esc(tw(cx, cap(k)));
        return `<div class="env callout ${esc(k)}${k === 'box' ? ' note' : ''}" ${D(b)}${idA(b.id)}>${label ? `<div class="ct">${label}</div>` : ''}${blocksHTML(b.blocks, cx, doc)}</div>`;
      }
      // proof-like: the title replaces the word ("Proof of Lemma 2."), as amsthm's optional argument does
      const name = isProof ? (b.title ? inl(b.title, cx) : esc(tw(cx, PROOFLIKE[k]))) : esc(tw(cx, cap(k)));
      const head = `<span class="eh">${name}${b.n ? ' ' + b.n : ''}${b.title && !isProof ? ` <i>(${inl(b.title, cx)})</i>` : ''}.</span> `;
      const inner = b.blocks.map((x, j) => blocksHTML([x], cx, doc));
      if (b.blocks[0] && b.blocks[0].t === 'p') inner[0] = inner[0].replace(/^(<p[^>]*>)/, '$1' + head);
      else inner.unshift(`<p>${head}</p>`);
      if (k === 'proof') { const last = inner.length - 1; inner[last] = /<\/p>$/.test(inner[last]) ? inner[last].replace(/<\/p>$/, '<span class="qed">∎</span></p>') : inner[last] + '<p><span class="qed">∎</span></p>'; }
      const cls = THMSTYLE[k] ? 'thm' : isProof ? 'prf' + (k !== 'proof' ? ' sol' : '') : 'dfn';
      return `<div class="env ${cls} ${esc(k)}" ${D(b)}${idA(b.id)}>${inner.join('')}</div>`;
    }
  }
  return '';
}
/* \includegraphics{photo} names no extension: find a stored image with that stem. */
let looseImage = () => null;

/* ───────────── title block ───────────── */
/** Authors and affiliations from front matter. Supports
      author: A. Author^1,*; B. Coauthor^1,2      affiliation: 1=Dept., MIT; 2=ETH Zürich      email: a@x.org; b@y.org
    and the simple forms (one affiliation shared by everyone, or one per author in order). */
function authorBlock(meta) {
  const names = String(meta.author || '').split(/\s*;\s*|\s*\\and\b\s*|\s+and\s+/).map(x => x.trim()).filter(Boolean).map(x => {
    const m = x.match(/^(.*?)\s*\^\{?([\w*†‡§,\s]+)\}?$/);
    return m ? { n: m[1].trim(), marks: m[2].split(',').map(y => y.trim()).filter(Boolean) } : { n: x, marks: [] };
  });
  const affRaw = String(meta.affiliation || meta.affiliations || '').split(/\s*;\s*|,\s*(?=[\w*†‡]{1,3}\s*=)/).map(x => x.trim()).filter(Boolean);
  const affs = affRaw.map(x => { const m = x.match(/^([\w*†‡]{1,3})\s*=\s*(.*)$/); return m ? { key: m[1], text: m[2] } : { key: '', text: x }; });
  const emails = String(meta.email || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
  const keyed = affs.some(a => a.key) || names.some(a => a.marks.length);
  const mode = !affs.length ? 'none' : keyed ? 'marks' : affs.length === names.length && names.length > 1 ? 'each' : 'shared';
  names.forEach((a, k) => { a.email = emails.length === names.length ? emails[k] : ''; });
  return { names, affs, mode, emails: emails.length === names.length ? [] : emails };
}
function authorsOf(meta) {   // kept for older callers: [{n, a}]
  const A = authorBlock(meta);
  return A.names.map((x, k) => ({ n: x.n, a: A.mode === 'each' ? A.affs[k].text : '' }));
}
function titleHTML(doc, cx) {
  const m = doc.meta;
  cx.at(0);
  // front matter spans lines 0…fmEnd; a title given as \title{…} \author{…} in the body spans those lines
  const subtitle = typeof m.subtitle === 'string' ? m.subtitle.trim() : '';
  const ls = ['title', 'subtitle', 'author', 'date'].filter(k => own(doc.metaLine, k)).map(k => doc.metaLine[k]);
  const l0 = doc.fmEnd >= 0 ? 0 : Math.min(...ls), l1 = doc.fmEnd >= 0 ? doc.fmEnd : Math.max(...ls);
  if (cx.style && cx.style !== 'article') return styledTitle(doc, cx, subtitle, l0, l1);
  const date = !m.date ? '' : /^(today|\\today)$/i.test(m.date) ? todayStr(cx.lang && cx.lang.tag) : inl(m.date, cx);
  const A = authorBlock(m);
  const au = A.names.map((a, k) => `<div><div>${inl(a.n, cx)}${a.marks.length ? `<sup>${esc(a.marks.join(','))}</sup>` : ''}</div>${A.mode === 'each' ? `<div class="affil">${inl(A.affs[k].text, cx)}</div>` : ''}${a.email ? `<div class="email">${inl('<' + a.email + '>', cx)}</div>` : ''}</div>`).join('');
  const affs = A.mode === 'marks' || A.mode === 'shared' ? `<div class="affils">${A.affs.map(a => `<div class="affil">${a.key ? `<sup>${esc(a.key)}</sup>` : ''}${inl(a.text, cx)}</div>`).join('')}</div>` : '';
  const em = A.emails.length ? `<div class="affils"><div class="email">${A.emails.map(e => inl('<' + e + '>', cx)).join(', ')}</div></div>` : '';
  return `<header class="titleblock" data-line="${l0}" data-end="${l1}"><h1${subtitle ? ' class="has-sub"' : ''}>${inl(m.title, cx)}</h1>${subtitle ? `<div class="subtitle">${inl(subtitle, cx)}</div>` : ''}${au ? `<div class="authors">${au}</div>` : ''}${affs}${em}${date ? `<div class="date">${date}</div>` : ''}</header>`;
}
/** Title blocks of the modern styles (page.css styles them under .page.st-<style>):
      report  <header class="titleblock">[div.tb-org] h1 [div.subtitle] [div.tb-meta > span.tb-authors + span.tb-date] div.tb-rule</header>
      résumé  <header class="titleblock">h1 [div.subtitle] [div.tb-contact > span.ci, span.sep, …] div.tb-rule</header>
      letter  the same as the résumé, then [div.tb-date] after the rule.
    The résumé and letter take their contact line from contact: (items separated by ;), else the authors. */
function styledTitle(doc, cx, sub, l0, l1) {
  const m = doc.meta, st = cx.style, A = authorBlock(m);
  const dateOf = () => !m.date ? '' : /^(today|\\today)$/i.test(m.date) ? todayStr(cx.lang && cx.lang.tag) : inl(m.date, cx);
  const open = `<header class="titleblock" data-line="${l0}" data-end="${l1}">`, rule = '<div class="tb-rule"></div>';
  const h1 = `<h1${sub ? ' class="has-sub"' : ''}>${inl(m.title, cx)}</h1>`, subH = sub ? `<div class="subtitle">${inl(sub, cx)}</div>` : '';
  if (st === 'report') {
    // organisation line above the title; the meta row shows names only (per-author affiliations and emails are left out)
    const orgs = [...new Set(A.affs.map(a => a.text))];
    const org = orgs.length ? `<div class="tb-org">${orgs.map(t => inl(t, cx)).join(' · ')}</div>` : '';
    const who = A.names.map(a => inl(a.n, cx)).join(', '), date = dateOf();
    const row = who || date ? `<div class="tb-meta"><span class="tb-authors">${who}</span>${date ? `<span class="tb-date">${date}</span>` : ''}</div>` : '';
    return open + org + h1 + subH + row + rule + '</header>';
  }
  let items = contactItems(m);
  if (!items.length) items = A.names.map(a => a.n).filter(n => n.trim() !== String(m.title).trim());
  // bare email addresses become mailto links, as <a@b.org> does
  const link = x => x.replace(/(^|[\s(:])([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?=$|[\s),;])/g, '$1<$2>');
  const contact = items.length ? `<div class="tb-contact">${items.map(x => `<span class="ci">${inl(link(x), cx)}</span>`).join('<span class="sep" aria-hidden="true">|</span>')}</div>` : '';
  const date = st === 'letter' ? dateOf() : '';
  return open + h1 + subH + contact + rule + (date ? `<div class="tb-date">${date}</div>` : '') + '</header>';
}

function render(src) {
  const doc = parseDoc(src);
  const num = number(doc);
  const cx = makeCx(doc, num); cx.figs = num.figs; cx.tbls = num.tbls; cx.meta = doc.meta; cx.style = settings(doc.meta).style;
  cx.lang = langOf(doc.meta);   // null without lang: or dir:
  if (cx.style !== 'article') cx.plotAccent = settings(doc.meta).accent;   // plots draw their first series in it
  let html = '';
  const m = doc.meta;
  if (m.title) html += titleHTML(doc, cx);
  const kw = m.keywords ? String(m.keywords).split(/\s*[,;]\s*/).filter(Boolean) : [];
  const kwHTML = kw.length ? `<p class="kw"><span class="kwl">${esc(tw(cx, 'Keywords'))}${cx.lang ? cx.lang.colon : ':'}</span>${cx.lang && cx.lang.colon === '：' ? '' : ' '}${kw.map(k => inl(k, cx)).join(' · ')}</p>` : '';
  if (m.abstract || doc.abstract) {
    const ab = doc.abstract;
    if (!ab) cx.at(doc.metaLine.abstract ?? 0);
    const body = ab ? blocksHTML(ab.blocks, cx, doc) : `<p>${inl(m.abstract, cx)}</p>`;
    const l0 = ab ? ab.line : (doc.metaLine.abstract ?? 0), l1 = ab ? ab.end : (doc.metaLine.abstract ?? 0);
    html += `<section class="abstract" data-line="${l0}" data-end="${l1}"><h6>${esc(tw(cx, cx.style === 'article' ? 'Abstract' : 'Summary'))}</h6>${body}${kwHTML}</section>`;
  } else if (kwHTML) html += kwHTML.replace('<p class="kw"', `<p class="kw" data-line="${doc.metaLine.keywords}" data-end="${doc.metaLine.keywords}"`);
  html += blocksHTML(doc.blocks, cx, doc);
  // reference list: cited entries in citation order, then the rest if "nocite: *" or \nocite{*}
  if (/^\*$/.test(String(m.nocite || '').trim())) cx.nociteAll = true;
  if (doc.nocite.length) cx.nocite(doc.nocite);
  const keys = refKeys(doc, cx);
  Object.keys(doc.bib).forEach(k => { if (!keys.includes(k) && !doc.bib[k].bibtex) cx.issue(`Reference @${k} is never cited, so it is left out of the list. Cite it, or add nocite: * to the front matter`, doc.bib[k].line); });
  Object.keys(doc.fn).forEach(k => { if (!own(cx.fnSeen, k)) cx.issue(`Footnote [^${k}] is never used`, doc.fn[k].line); });
  if (doc.bibCmd && !Object.values(doc.bib).some(e => e.bibtex)) cx.issue(`Galley can’t read ${doc.bibCmd.name}.bib from disk: paste its entries into a \`\`\`bib block`, doc.bibCmd.line);
  if (keys.length && cx.cstyle !== 'numeric') {
    // another style: its heading and entries. Numbered styles keep the <ol>; author-date and MLA entries are
    // sorted by author and set as paragraphs with hanging indents (in a role=list, so they still read as a list),
    // which every exporter copies without adding numbers or bullets
    const ls = keys.map(k => doc.bib[k].line), le = keys.map(k => doc.bib[k].end ?? doc.bib[k].line);
    const RL = refList(doc, cx);
    const item = (it, tag, role) => { const e = doc.bib[it.key]; cx.at(e.line); return `<${tag}${role} id="${esc(bibId(it.key))}" data-line="${e.line}" data-end="${e.end ?? e.line}">${inl(it.text, cx)}</${tag}>`; };
    const list = RL.numbered ? `<ol>${RL.items.map(it => item(it, 'li', '')).join('')}</ol>` : `<div class="rl" role="list">${RL.items.map(it => item(it, 'p', ' role="listitem"')).join('')}</div>`;
    html += `<section class="refs cs-${RL.style}${RL.numbered ? '' : ' cs-ad'}" data-line="${Math.min(...ls)}" data-end="${Math.max(...le)}"><h2 class="hd">${esc(RL.head)}</h2>${list}</section>`;
  } else if (keys.length) {
    const ls = keys.map(k => doc.bib[k].line), le = keys.map(k => doc.bib[k].end ?? doc.bib[k].line);
    html += `<section class="refs" data-line="${Math.min(...ls)}" data-end="${Math.max(...le)}"><h2 class="hd">${esc(tw(cx, 'References'))}</h2><ol>${keys.map(k => { cx.at(doc.bib[k].line); return `<li id="${esc(bibId(k))}" data-line="${doc.bib[k].line}" data-end="${doc.bib[k].end ?? doc.bib[k].line}">${inl(doc.bib[k].text, cx)}</li>`; }).join('')}</ol></section>`;
  }
  return { doc, num, cx, html };
}
/** Keys shown in the reference list (and written to \thebibliography), in order. */
function refKeys(doc, cx) {
  const keys = cx.citeOrder.slice();
  if (cx.nociteAll) Object.keys(doc.bib).forEach(k => { if (!keys.includes(k)) keys.push(k); });
  return keys;
}

/* ───────────── document settings ───────────── */
/** Settings read from front matter. Contract shared by core, paginate, app and export:
 *  {style:'article'|'report'|'resume'|'letter', accent:'#RRGGBB', accentName:'ink'|'navy'|…|'custom',
 *   font:'classic'|'garamond'|'serif'|'sans', paper, cols, size, margins:'tight'|'narrow'|'normal'|'wide',
 *   spacing:'single'|'1.5'|'double', pagenumbers:'bottom'|'none', lang:'fr'|'pt-BR'|…|'' (lang: as a BCP-47 tag), dir:'ltr'|'rtl',
 *   citestyle:'numeric'|'apa'|'mla'|'chicago'|'harvard'|'ieee'|'vancouver'}
 *  A key left out takes the style's default (STYLES): article keeps LaTeX's article layout. */
function settings(meta) {
  meta = meta || {};
  const low = k => String(own(meta, k) ? meta[k] : '').trim().toLowerCase();
  // style: article | report | resume (also résumé, cv) | letter
  const st = low('style').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const style = st === 'cv' ? 'resume' : own(STYLES, st) ? st : 'article', D = STYLES[style];
  const font = own(FONTS, low('font')) ? low('font') : 'classic';
  const paper = own(PAPER, low('paper')) ? low('paper') : 'letter';
  const cols = low('columns') === '2' ? 2 : 1;
  const size = own(SIZES, low('fontsize')) ? low('fontsize') : '11pt';
  const margins = own(MARGINS, low('margins')) ? low('margins') : D.margins;
  const sp = low('spacing'); const spacing = sp === 'double' || sp === '2' ? 'double' : sp === '1.5' || sp === 'onehalf' ? '1.5' : 'single';
  const pn = low('pagenumbers'); const pagenumbers = pn === 'none' || pn === 'off' ? 'none' : pn ? 'bottom' : D.pagenumbers;
  // accent: a name from ACCENTS or #RRGGBB
  const ac = low('accent'), hex = ac.match(/^#?([0-9a-f]{6})$/);
  const accentName = own(ACCENTS, ac) ? ac : hex ? 'custom' : D.accent;
  const accent = hex && accentName === 'custom' ? '#' + hex[1].toUpperCase() : ACCENTS[accentName];
  // language: lang: as a tag ('' when unset), dir: from dir: or the language (rtl for Arabic, Hebrew, Persian, Urdu)
  const LG = langOf(meta);
  // citestyle: a CITESTYLES key (numeric when unset or unknown)
  const citestyle = citeStyleOf(low('citestyle')) || 'numeric';
  return { style, accent, accentName, font, paper, cols, size, margins, spacing, pagenumbers, lang: LG ? LG.tag : '', dir: LG ? LG.dir : 'ltr', citestyle };
}
/** The contact: line as a list of items (separated by ;), for the résumé and letter headers. */
const contactItems = meta => String((meta && own(meta, 'contact') && meta.contact) || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);

/* ───────────── LaTeX export ───────────── */
const TEXESC = { '\\':'\\textbackslash{}', '{':'\\{', '}':'\\}', '$':'\\$', '&':'\\&', '%':'\\%', '#':'\\#', '_':'\\_', '^':'\\textasciicircum{}', '~':'\\textasciitilde{}' };
/** Escapes every LaTeX special character in one pass (so the braces of \textbackslash{} survive). */
const texEsc = s => String(s).replace(/[\\{}$&%#_^~]/g, c => TEXESC[c]);
const urlEsc = u => String(u).replace(/([%#])/g, '\\$1');
/* Unicode that pdflatex can't typeset from utf8 input: written as commands (math mode) instead. */
const UNI = {
  'α':'alpha','β':'beta','γ':'gamma','δ':'delta','ε':'varepsilon','ϵ':'epsilon','ζ':'zeta','η':'eta','θ':'theta','ϑ':'vartheta','ι':'iota','κ':'kappa','λ':'lambda','μ':'mu','ν':'nu','ξ':'xi','π':'pi','ρ':'rho','σ':'sigma','ς':'varsigma','τ':'tau','υ':'upsilon','φ':'varphi','ϕ':'phi','χ':'chi','ψ':'psi','ω':'omega',
  'Γ':'Gamma','Δ':'Delta','Θ':'Theta','Λ':'Lambda','Ξ':'Xi','Π':'Pi','Σ':'Sigma','Υ':'Upsilon','Φ':'Phi','Ψ':'Psi','Ω':'Omega',
  '≤':'leq','≥':'geq','≠':'neq','≈':'approx','≡':'equiv','∼':'sim','≃':'simeq','≅':'cong','∝':'propto','≪':'ll','≫':'gg','→':'to','←':'leftarrow','↔':'leftrightarrow','⇒':'Rightarrow','⇐':'Leftarrow','⇔':'Leftrightarrow','↦':'mapsto','↑':'uparrow','↓':'downarrow',
  '∓':'mp','∞':'infty','∂':'partial','∇':'nabla','∑':'sum','∏':'prod','∫':'int','∮':'oint','√':'surd','∈':'in','∉':'notin','∋':'ni','⊂':'subset','⊆':'subseteq','⊃':'supset','⊇':'supseteq','∪':'cup','∩':'cap','∅':'emptyset','∀':'forall','∃':'exists','∧':'wedge','∨':'vee',
  '⊕':'oplus','⊗':'otimes','⊥':'perp','∥':'parallel','∠':'angle','′':'prime','ℓ':'ell','ℏ':'hbar','ℝ':'mathbb{R}','ℕ':'mathbb{N}','ℤ':'mathbb{Z}','ℚ':'mathbb{Q}','ℂ':'mathbb{C}','⋯':'cdots','⟨':'langle','⟩':'rangle','∘':'circ','⊢':'vdash','⊨':'models','∖':'setminus','⌊':'lfloor','⌋':'rfloor','⌈':'lceil','⌉':'rceil','□':'square','■':'blacksquare','★':'star',
  // Latin-1 symbols: fine in text, but not in math
  '×':'times','÷':'div','±':'pm','·':'cdot','¬':'neg','°':'circ','…':'ldots'
};
const UNI_TEXT = new RegExp('[' + Object.keys(UNI).filter(c => c.charCodeAt(0) > 0xff && c !== '…').join('') + '−]', 'g');
const UNI_MATH = new RegExp('[' + Object.keys(UNI).join('') + '−]', 'g');
const mathU = s => String(s).replace(UNI_MATH, c => c === '−' ? '-' : c === '°' ? '^{\\circ}' : `{\\${UNI[c]}}`);
const textU = s => String(s).replace(UNI_TEXT, c => c === '−' ? '\\ensuremath{-}' : `\\ensuremath{\\${UNI[c]}}`);
const hasNote = s => /\^\[|\\footnote\{|\[\^[^\]\s]+\]/.test(s || '');
const stripNotes = s => String(s || '').replace(/\^\[((?:[^\[\]]|\[(?:[^\[\]]|\[[^\]]*\])*\])*)\]|\\footnote\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}|\[\^[^\]\s]+\]/g, '');
/* LaTeX colour from a \textcolor argument: names and xcolor mixes pass; #hex becomes [HTML]{…}. */
const texColor = (c, opt) => { if (opt) return `[${opt}]{${c}}`; const m = c.trim().match(/^#([0-9a-fA-F]{6})$/); if (m) return `[HTML]{${m[1].toUpperCase()}}`; return cssColor(c) ? `{${c.trim()}}` : null; };
const RAWPKG = { tikzpicture:'tikz', tikzcd:'tikz-cd', circuitikz:'circuitikz', forest:'forest', lstlisting:'listings', minted:'minted', multicols:'multicol', longtable:'longtable', tabularx:'tabularx', algorithm:'algorithm', algorithmic:'algorithmic', algorithm2e:'algorithm2e', Verbatim:'fancyvrb' };
/* Raw LaTeX passed through unchanged (tabular, figure, verbatim-like environments) may use commands from
   packages Galley doesn't otherwise load: [pattern, package]. */
const RAWUSE = [
  [/\\(toprule|midrule|bottomrule|cmidrule|addlinespace)(?![a-zA-Z])/, 'booktabs'], [/\\multirow(?![a-zA-Z])/, 'multirow'],
  [/\\begin\{tabularx\}/, 'tabularx'], [/\\begin\{longtable\}/, 'longtable'], [/\\begin\{tikzpicture\}|\\tikz(?![a-zA-Z])/, 'tikz'],
  [/\\begin\{lstlisting\}|\\lstinline(?![a-zA-Z])/, 'listings'], [/\\begin\{Verbatim\}/, 'fancyvrb'], [/\\begin\{multicols\}/, 'multicol'],
  [/\\(textcolor|color|colorbox|fcolorbox)(?![a-zA-Z])/, 'xcolor'], [/\\begin\{subfigure\}|\\subcaption(?![a-zA-Z])/, 'subcaption'],
  [/\\(SI|si|num|qty|unit)\{/, 'siunitx'], [/\\(hl|sethlcolor)(?![a-zA-Z])/, 'soul']
];
const rawNeeds = (text, needs) => RAWUSE.forEach(([re, p]) => { if (re.test(text)) needs.add(p); });
const HTMLTEX = { sub:'textsubscript', sup:'textsuperscript', u:'underline', ins:'underline', kbd:'texttt', code:'texttt', samp:'texttt', var:'emph', mark:'hl', s:'sout', del:'sout', strike:'sout', b:'textbf', strong:'textbf', i:'emph', em:'emph', cite:'emph', dfn:'emph', small:'small', q:'q', abbr:'', span:'' };

function texCtx(R, opts) {
  const doc = R.doc;
  const ctx = { doc, cx:R.cx, labels:R.num.labels, needs:new Set(), textMath:new Set(), thmUsed:new Set(), fnCount:0, fnSeen:dict(), cellNotes:null, files:(opts && opts.files) || null, dataImgs:new Map(), slugLinks: /\]\(#/.test(doc.src) };
  const defs = doc.macroDefs || [];
  if (defs.length) {
    ctx.macroN = dict(); defs.forEach(d => ctx.macroN[d.name.slice(1)] = d.n);
    ctx.macroRe = new RegExp('\\\\(' + Object.keys(ctx.macroN).sort((a, b) => b.length - a.length).join('|') + ')(?![a-zA-Z])', 'g');
    ctx.macroDef = dict(); defs.forEach(d => ctx.macroDef[d.name.slice(1)] = d);
  }
  return ctx;
}
/** File name for an image source: img:name stays name. Inline data: URLs get figure-N.ext and are listed in
    opts.files when the caller passed that array; otherwise the URL is left in place, because export.js's
    toTexBundle finds it there and swaps in its own file name. */
function texImage(src, ctx) {
  if (src.startsWith('img:')) return src.slice(4);
  const m = src.match(/^data:image\/(\w+)/);
  if (m && ctx.files) {
    if (!ctx.dataImgs.has(src)) { const name = `figure-${ctx.dataImgs.size + 1}.${m[1] === 'jpeg' ? 'jpg' : m[1].replace('svg+xml', 'svg')}`; ctx.dataImgs.set(src, name); ctx.files.push({ name, dataURL: src }); }
    return ctx.dataImgs.get(src);
  }
  return src;
}
/** Inline text → LaTeX. Mirrors inl(): the same constructs, the same order, with every remaining special
    character escaped at the end so prose like "$5", "x^2", "a{b" or "C:\Users" compiles. */
function tinl(s, ctx, Tin) {
  if (!s) return '';
  ctx = ctx || texCtx(render(''), null);
  const T = Tin || []; const put = h => '\u0001' + (T.push(h) - 1) + '\u0002';
  const sub = t => tinl(t, ctx, T);
  const doc = ctx.doc, cx = ctx.cx;
  s = s.replace(/\\verb\*?([^a-zA-Z\s*])(.*?)\1/g, (_, d, c) => put('\\texttt{' + texEsc(c) + '}'));
  s = s.replace(/``([\s\S]+?)``|`([^`\n]+)`/g, (_, a, b) => put('\\texttt{' + texEsc((a ?? b).replace(/^ (.*) $/, '$1')) + '}'));
  s = s.replace(RE_MATH, (_, d, a, b) => put(d !== undefined ? '\\[' + mathU(d) + '\\]' : a !== undefined ? '$' + mathU(a) + '$' : '\\(' + mathU(b) + '\\)'));
  s = scanCmds(s, /\\(ensuremath)(?![a-zA-Z])/g, () => 1, (_, [x]) => put('\\ensuremath{' + mathU(x) + '}'));
  if (ctx.macroRe) s = scanCmds(s, ctx.macroRe, k => ctx.macroN[k], (k, args) => { const d = ctx.macroDef[k]; if (d.kind === 'op' || !textSafe(d.body)) ctx.textMath.add(d.name); return put('\\' + k + args.map(a => `{${mathU(a)}}`).join('') + (args.length ? '' : '{}')); }, false, true);
  s = s.replace(/\\\\(?:\[[^\]]*\])?|\\(?:newline|linebreak)(?![a-zA-Z])/g, m => put(m.startsWith('\\\\') ? m + '{}' : '\\newline{}'));
  s = s.replace(/  \n/g, () => put('\\\\\n'));
  s = s.replace(/\\~\{\}|\\\^\{\}/g, m => put(m));
  s = s.replace(RE_ACC, m => put(m));
  s = s.replace(/\\([&%#_{}$])/g, (_, c) => put('\\' + c)).replace(/\\([*<>|[\]])/g, (_, c) => put(c === '<' ? '\\textless{}' : c === '>' ? '\\textgreater{}' : c === '|' ? '\\textbar{}' : c));
  s = s.replace(/\\([,;:! @\/-])/g, (_, c) => put('\\' + c));
  /* The note takes its number before its text is converted (text() is called after), as LaTeX steps the
     counter before typesetting the note: a note inside a note gets the next number. Returns the markup. */
  const foot = text => {
    if (ctx.cellNotes) { const k = ctx.cellNotes.push('') - 1; ctx.cellNotes[k] = restoreT(text(), T); return put('\\footnotemark{}'); }
    ctx.fnCount++; return put('\\footnote{' + text() + '}');
  };
  const nextNote = () => (ctx.cellNotes ? ctx.fnCount + ctx.cellNotes.length : ctx.fnCount) + 1;
  const refOne = k => {
    const L = own(ctx.labels, k) ? ctx.labels[k] : null;
    if (!L) return `\\ref{${k}}`;
    if (L.num === '') {
      // the target's own text; a reference inside it (a heading that mentions itself) is not expanded again
      if (!L.text || ctx.inRefText) return `\\hyperref[${k}]{${texEsc(refWord(ctx.cx, L.kind))}}`;
      ctx.inRefText = true;
      try { return `\\hyperref[${k}]{${sub(stripNotes(L.text))}}`; } finally { ctx.inRefText = false; }
    }
    return L.eq ? `${texEsc(refWord(ctx.cx, 'Equation'))}~\\eqref{${k}}` : `${texEsc(refWord(ctx.cx, L.kind))}~\\ref{${k}}`;
  };
  const refMany = keys => {
    if (keys.length === 1) return refOne(keys[0]);
    if (keys.every(k => own(ctx.labels, k) && ctx.labels[k].num !== '')) { ctx.needs.add('cleveref'); return `\\cref{${keys.join(',')}}`; }
    return keys.map(refOne).join(', ');
  };
  /* citestyle: other than numeric: the citation's text as the proof prints it, each work linked to its entry */
  const cst = cx && cx.cstyle && cx.cstyle !== 'numeric' ? cx.cstyle : '';
  // a styled citation that ends in "et al." takes the sentence's full stop (see inl)
  const dots = new Set(); let sdot = false;
  const putS = h => { const ph = put(h); if (sdot) dots.add(ph); sdot = false; return ph; };
  const styledCite = (list, mode) => {
    const r = citeSegs(list.map(p => ({ key:p.key, loc:p.loc, sup:p.sup, n: own(cx.citeNum, p.key) ? cx.citeNum[p.key] : NaN, e: own(doc.bib, p.key) ? doc.bib[p.key] : undefined })), cst, mode, citePlan(doc, cst));
    const last = [...r.pre, ...r.cite].pop();
    sdot = !!last && /\.$/.test(typeof last === 'string' ? last : last.t || '');
    // an abbreviation's full stop is followed by an ordinary space, not a sentence space ("et al.\ (2020)", "p.\ 23")
    return [...r.pre, ...r.cite].map(x => typeof x === 'string' ? sub(x) : x.bad ? '?' : `\\hyperlink{cite.${x.key}}{${sub(x.t)}}`).join('').replace(/\b(al|pp?|ch|chap|para|sec|vol|no|ed|eds)\. /g, '$1.\\ ');
  };
  const citeText = (keys, mode) => keys.map(k => { const sh = bibShort(doc.bib[k]); return mode === 'author' ? texEsc(sh.au) : mode === 'year' ? texEsc(sh.year) : `${texEsc(sh.au)}~\\cite{${k}}`; }).join(mode === 't' ? '; ' : ', ');
  s = s.replace(RE_NOTES, (all, f1, f2, f3, bc, cc, o1, o2, ck, rc, rk, ap, ak) => {
    if (f1 !== undefined || f2 !== undefined) return foot(() => sub(f1 ?? f2));
    if (f3 !== undefined) {
      if (!own(doc.fn, f3)) return put(texEsc(all));
      if (own(ctx.fnSeen, f3)) return put(`\\footnotemark[${ctx.fnSeen[f3]}]`);
      // a note made inside a table cell is numbered when the table ends (fnCount + its place in the cell list)
      // the number is recorded before the text is converted, so a note that mentions itself can't recurse
      ctx.fnSeen[f3] = nextNote();
      return foot(() => sub(doc.fn[f3].text));
    }
    if (bc !== undefined) {
      const ks = bc.split(';').map(x => x.trim().match(/^-?@([\w:.\/+-]*[\w])(?:,\s*(.+))?$/)).filter(Boolean);
      if (!ks.length) return all;
      if (ks.every(p => !own(doc.bib, p[1]) && own(ctx.labels, p[1]))) return put(refMany(ks.map(p => p[1])));
      if (cst) return putS(styledCite(ks.map(p => ({ key:p[1], loc:p[2], sup: p[0][0] === '-' })), 'p'));
      const loc = ks.map(p => p[2]).filter(Boolean).pop();
      return put(`\\cite${loc ? '[' + sub(loc) + ']' : ''}{${ks.map(p => p[1]).join(',')}}`);
    }
    if (cc !== undefined) {
      const keys = ck.split(',').map(x => x.trim()).filter(Boolean); const loc = o2 !== undefined ? o2 : o1;
      if (cc === 'nocite') return put(`\\nocite{${keys.join(',')}}`);
      if (cst) {
        const list = keys.map(k => ({ key:k })); if (loc && list.length) list[list.length - 1].loc = loc;
        const mode = /^(citet|textcite)$/.test(cc) ? 't' : cc === 'citeauthor' ? 'author' : /^citeyear/.test(cc) ? 'year' : 'p';
        if (cc === 'citeyearpar') { const t = '(' + styledCite(list, 'year') + ')'; sdot = false; return put(t); }
        return putS(styledCite(list, mode));
      }
      if (/^(citet|textcite)$/.test(cc)) return put(citeText(keys, 't'));
      if (cc === 'citeauthor') return put(citeText(keys, 'author'));
      if (cc === 'citeyear') return put(citeText(keys, 'year'));
      if (cc === 'citeyearpar') return put('(' + citeText(keys, 'year') + ')');
      return put(`\\cite${loc ? '[' + sub(loc) + ']' : ''}{${keys.join(',')}}`);
    }
    if (rc !== undefined) {
      const keys = rk.split(',').map(x => x.trim()).filter(Boolean);
      if (/^(cref|Cref|autoref|Autoref|labelcref)$/.test(rc)) {
        if (keys.every(k => own(ctx.labels, k) && ctx.labels[k].num !== '')) { ctx.needs.add('cleveref'); return put(`\\${rc === 'labelcref' ? 'labelcref' : rc[0] === 'C' || rc[0] === 'A' ? 'Cref' : 'cref'}{${keys.join(',')}}`); }
        return put(keys.map(refOne).join(', '));
      }
      if (rc === 'nameref' || /pageref/.test(rc)) return put(keys.map(k => `\\${rc.replace(/^C?c/, '')}{${k}}`).join(', '));
      return put(keys.map(k => own(ctx.labels, k) && ctx.labels[k].num === '' ? refOne(k) : `\\${rc}{${k}}`).join(', '));
    }
    if (/^[a-z]+:/.test(ak) && !own(doc.bib, ak)) return ap + put(refOne(ak));
    if (own(doc.bib, ak)) return ap + (cst ? putS(styledCite([{ key:ak }], 't')) : put(citeText([ak], 't')));
    if (own(ctx.labels, ak)) return ap + put(refOne(ak));
    return all;
  });
  if (dots.size) s = s.replace(/(\u0001\d+\u0002)\.(?!\.)/g, (m, ph) => dots.has(ph) ? ph : m);
  s = s.replace(/!\[((?:[^\[\]]|\[[^\]]*\])*)\]\(((?:img:|data:image\/)[^)\s]+)\)/g, (_, alt, u) => put(`\\raisebox{-.15em}{\\includegraphics[height=1em]{${texImage(u, ctx)}}}`));
  const link = (u, inner) => {
    if (u[0] === '#') { const k = u.slice(1); const target = own(ctx.labels, k) ? k : cx.heads.some(h => h.slug === k) ? k : null; return target ? put(`\\hyperref[${target}]{`) + inner + put('}') : inner; }
    if (/^(https?:|mailto:|ftp:)/i.test(u)) return put(`\\href{${urlEsc(u)}}{`) + inner + put('}');
    if (/^www\./i.test(u)) return put(`\\href{https://${urlEsc(u)}}{`) + inner + put('}');
    return inner;
  };
  s = s.replace(/\[((?:[^\[\]]|\[[^\]]*\])+)\]\(\s*((?:[^()\s]|\([^()\s]*\))+)(?:\s+"([^"]*)")?\s*\)/g, (_, t, u) => link(u, t));
  s = s.replace(/<((?:https?|ftp):\/\/[^>\s]+)>/g, (_, u) => put(`\\url{${urlEsc(u)}}`));
  s = s.replace(/<([\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/g, (_, u) => put(`\\href{mailto:${u}}{\\nolinkurl{${u}}}`));
  s = scanCmds(s, /\\(url|nolinkurl)(?![a-zA-Z])/g, () => 1, (c, [u]) => put(`\\${c}{${urlEsc(u.replace(/\\([%#])/g, '$1'))}}`));
  s = scanCmds(s, /\\(href)(?![a-zA-Z])/g, () => 2, (_, [u, t]) => link(u.replace(/\\([%#&_])/g, '$1'), t));
  s = scanCmds(s, /\\(hyperref)(?![a-zA-Z])/g, () => 1, (_, [t], opt) => opt ? link('#' + opt, t) : t, true);
  s = s.replace(/(^|[\s(\[{>"'])((?:https?:\/\/|www\.)[^\s<>"\u0001\u0002]+)/g, (all, p, u) => {
    let tail = ''; const tm = u.match(/[.,;:!?'"]+$/); if (tm) { tail = tm[0]; u = u.slice(0, -tail.length); }
    while (u.endsWith(')') && (u.match(/\)/g) || []).length > (u.match(/\(/g) || []).length) { tail = ')' + tail; u = u.slice(0, -1); }
    return p + put(/^www\./i.test(u) ? `\\href{https://${urlEsc(u)}}{\\nolinkurl{${urlEsc(u)}}}` : `\\url{${urlEsc(u)}}`) + tail;
  });
  const wrapTex = (cmd, x) => {
    if (cmd === 'q') return put('``') + x + put("''");
    if (cmd === 'small') return put('{\\small ') + x + put('}');
    if (!cmd) return x;
    if (cmd === 'hl') { ctx.needs.add('soul'); ctx.needs.add('xcolor'); }
    return put(`\\${cmd}{`) + x + put('}');
  };
  s = s.replace(new RegExp(`<(${INLINE_HTML})>([\\s\\S]*?)<\\/\\1>`, 'gi'), (_, tg, x) => wrapTex(HTMLTEX[tg.toLowerCase()], x));
  s = s.replace(/<br\s*\/?>/gi, () => put('\\newline{}'));
  s = s.replace(/\[([^\[\]]+)\]\{\.(smallcaps|underline|mark|sc)\}/g, (_, x, c) => wrapTex(c === 'underline' ? 'underline' : c === 'mark' ? 'hl' : 'textsc', x));
  const wrapAll = str => {
    str = scanCmds(str, /\\(textcolor|colorbox)(?![a-zA-Z])/g, () => 2, (c, [col, x], opt) => {
      const v = texColor(col, opt); if (!v) return wrapAll(x);
      ctx.needs.add('xcolor'); return put(`\\${c}${v}{`) + wrapAll(x) + put('}');
    }, true);
    str = scanCmds(str, /\\([a-zA-Z]+)(?![a-zA-Z])\*?/g, k => own(WRAP, k) ? 1 : 0, (k, args, _o, whole) => {
      if (!own(WRAP, k)) return whole;
      if (k === 'textls') return wrapAll(args[0]);
      if (k === 'enquote') return wrapTex('q', wrapAll(args[0]));
      if (k === 'hl') { ctx.needs.add('soul'); ctx.needs.add('xcolor'); }
      return put(`\\${WRAP_TEX[k] || k}{`) + wrapAll(args[0]) + put('}');
    });
    return str;
  };
  s = wrapAll(s);
  s = s.replace(/\{\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|bfseries|bf|itshape|it|em|slshape|sl|scshape|sc|ttfamily|tt|sffamily|sf|rmfamily|rm|upshape|mdseries|normalfont)(?![a-zA-Z])\s*/g, (all, k) => {
    const modern = { bf:'bfseries', it:'itshape', sl:'slshape', sc:'scshape', tt:'ttfamily', sf:'sffamily', rm:'rmfamily' }[k] || k;
    return put(`{\\${modern} `) + '\u0003';
  });
  if (s.includes('\u0003')) {
    let out = '', depth = [], d = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\u0003') { depth.push(d); continue; }
      if (ch === '{') d++;
      else if (ch === '}') { if (depth.length && depth[depth.length - 1] === d) { depth.pop(); out += put('}'); continue; } d--; }
      out += ch;
    }
    s = out + depth.map(() => put('}')).join('');
  }
  s = scanCmds(s, /\\(hspace|vspace)(\*?)(?![a-zA-Z])/g, () => 1, (c, [L], _o, whole) => cssLen(L) ? put(`\\${c}{${L.trim()}}`) : '');
  s = scanCmds(s, /\\(phantom|hphantom|vphantom|label)(?![a-zA-Z])/g, () => 1, (c, [x]) => put(`\\${c}{${c === 'label' ? x : mathU(x)}}`));
  s = scanCmds(s, /\\(index|setlength|addvspace|selectlanguage)(?![a-zA-Z])/g, k => k === 'setlength' ? 2 : 1, () => '');
  s = s.replace(/\\hfill(?![a-zA-Z])/g, () => put('\\hfill{}'));
  s = s.replace(/\\(LaTeXe|LaTeX|TeX|today)(?![a-zA-Z])(\{\})?/g, (_, w) => put(`\\${w}{}`));
  s = s.replace(/\\([a-zA-Z]+)(?![a-zA-Z])(\{\})?/g, (all, k) => {
    if (own(TEXTSYM, k)) return put(TEXTSYM_TEX[k] || (k === 'dots' ? '\\dots{}' : `\\${k}{}`));
    if (NOOP.has(k)) return /^(xspace|newblock|maketitle|selectlanguage|index)$/.test(k) ? '' : put(`\\${k}{}`);
    return all;   // unknown: escaped below, so it prints as typed (as in the proof)
  });
  s = groupBraces(s, () => put('{'), () => put('}'));   // balanced {groups} stay groups; stray braces are escaped below
  // typography and Markdown emphasis
  s = s.replace(/(^|[\s(\[{\u2014\u2013\/\u0002])"/g, '$1``').replace(/"/g, "''").replace(/(^|[\s(\[{\u2014\u2013\u0002])'/g, '$1`');
  const W = (c, x) => put(`\\${c}{`) + x + put('}');
  s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, (_, x) => W('textbf', x)).replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, (_, p, x) => p + W('textbf', x));
  s = s.replace(/(^|[^*\w])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/g, (_, p, x) => p + W('emph', x)).replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, (_, p, x) => p + W('emph', x));
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, (_, x) => W('sout', x)).replace(/==(?=\S)([\s\S]*?\S)==/g, (_, x) => { ctx.needs.add('soul'); ctx.needs.add('xcolor'); return W('hl', x); });
  s = s.replace(/\^([^\s^\u0001\u0002]+)\^/g, (_, x) => W('textsuperscript', x)).replace(/(?<!~)~([^\s~\u0001\u0002]+)~(?!~)/g, (_, x) => W('textsubscript', x));
  // everything left is literal text: escape it (~ stays a tie, as in the proof's non-breaking space)
  s = s.replace(/[\\{}$&%#_^]/g, c => TEXESC[c]).replace(/\u00a0/g, '~');   // a no-break space is a tie
  s = textU(s);
  return Tin ? s : restoreT(s, T);
}
/** LaTeX for the document styles (report, résumé, letter), mirroring page.css: preamble lines, the packages they
    need (added to toLatex's needs), and the front of the document (title block, then the Summary) that replaces
    \maketitle and the abstract environment. o: {sub, date, abstract, kw, title, plain, callouts} already in LaTeX.
    Every package is loaded once without options (settings go through \setlength, \titleformat, \captionsetup…),
    so nothing clashes with geometry/setspace from pageLatex or with packages raw LaTeX asks for. */
const TEXPT = { '10pt':[10, 12, 14.4, 17.28], '11pt':[10.95, 12, 14.4, 17.28], '12pt':[12, 14.4, 17.28, 20.74] };   // \normalsize \large \Large \LARGE
function styleTex(S, m, A, T, o) {
  const st = S.style, pt = TEXPT[S.size] || TEXPT['11pt'];
  const fsz = (v, lead) => `\\fontsize{${+v.toFixed(2)}pt}{${+(v * lead).toFixed(2)}pt}\\selectfont`;
  const P = [], needs = ['xcolor', 'enumitem'];
  // spacing between paragraphs, as page.css: report .6, résumé .3, letter .9 of the type size (parskip also sets \parindent to 0)
  const ps = { report:'0.6em plus 0.2em', resume:'0.3em plus 0.1em', letter:'0.9em plus 0.2em' }[st];
  P.push(`\\definecolor{accent}{HTML}{${S.accent.slice(1).toUpperCase()}}`);
  if (o.callouts) P.push('\\definecolor{galleytip}{HTML}{2F6B45}\\definecolor{galleyimportant}{HTML}{5A3F86}\\definecolor{galleywarning}{HTML}{8A6418}\\definecolor{galleycaution}{HTML}{962E26}\\definecolor{galleybox}{HTML}{4A4A4A}');
  P.push('\\usepackage{parskip}', `\\setlength{\\parskip}{${ps}}`);
  // a justified report sets its list items ragged right, as the proof (both lengths: \\@trivlist copies \\@rightskip
  // into \\rightskip, whichever side of it enumitem's before= runs)
  const rr = st === 'report' && S.font !== 'sans' ? ',before={\\setlength{\\@rightskip}{0pt plus 1fil}\\setlength{\\rightskip}{\\@rightskip}}' : '';
  P.push(st === 'resume' ? '\\setlist{topsep=0.15em,partopsep=0pt,parsep=0pt,itemsep=0.12em}\n\\setlist[itemize]{leftmargin=1.15em}'
    : rr ? `\\makeatletter\\setlist{topsep=0.25em,partopsep=0pt,parsep=0pt,itemsep=0.2em${rr}}\\makeatother` : '\\setlist{topsep=0.25em,partopsep=0pt,parsep=0pt,itemsep=0.2em}');
  // report headings, title, Summary label, captions and footer: Source Sans beside Source Serif (Charter here), else the body face
  const sansHead = st === 'report' && S.font === 'serif';
  if (sansHead) P.push('\\usepackage{sourcesanspro}');
  P.push(`\\newcommand{\\galleyhead}{${sansHead ? '\\sffamily' : ''}}`);
  P.push('\\usepackage{caption}', `\\captionsetup{labelsep=period,labelfont={bf${sansHead ? ',sf' : ''}},font=small,justification=raggedright,singlelinecheck=false}`, '\\captionsetup[table]{position=top}');
  // a bar down the left (framed breaks it across pages): the report's Summary, and callouts on a light wash of their colour
  const summary = st === 'report' && !!o.abstract;
  if (summary || o.callouts) P.push('\\usepackage{framed}');
  if (summary) P.push('\\newenvironment{galleysummary}{\\def\\FrameCommand{{\\color{accent}\\vrule width 2.5pt}\\hspace{1em}}\\MakeFramed{\\advance\\hsize-\\width\\FrameRestore}\\setlength{\\parskip}{0.4em plus 0.1em}\\vspace{-\\parskip}}{\\endMakeFramed}');
  if (o.callouts) P.push('\\newenvironment{galleycallout}[2][accent]{\\def\\FrameCommand{{\\color{#1}\\vrule width 2pt}\\fboxsep=0.6em\\colorbox{#1!5}}\\MakeFramed{\\advance\\hsize-\\width\\FrameRestore}\\setlength{\\parskip}{0.4em plus 0.1em}\\vspace{-\\parskip}\\if\\relax\\detokenize{#2}\\relax\\else{\\noindent\\galleyhead\\bfseries #2\\par}\\fi}{\\endMakeFramed}');
  P.push('\\usepackage{titlesec}');
  if (st === 'report') P.push(
    `\\titleformat{\\section}{\\galleyhead${fsz(pt[2] * .92, 1.2)}\\bfseries\\color{accent}}{\\thesection}{0.6em}{}`,
    '\\titlespacing*{\\section}{0pt}{1.1em plus 0.3em minus 0.2em}{0pt}',
    '\\titleformat{\\subsection}{\\galleyhead\\large\\bfseries}{\\thesubsection}{0.6em}{}',
    '\\titlespacing*{\\subsection}{0pt}{0.7em plus 0.2em minus 0.1em}{0pt}',
    '\\titleformat{\\subsubsection}{\\galleyhead\\normalsize\\bfseries}{\\thesubsubsection}{0.6em}{}',
    '\\titlespacing*{\\subsubsection}{0pt}{0.5em plus 0.2em minus 0.1em}{0pt}');
  else if (st === 'resume') P.push(
    // small caps where the face has them: Charter has none (bold instead), Latin Modern and EB Garamond only at regular weight
    `\\titleformat{\\section}{\\large${({ serif:'\\bfseries', sans:'\\bfseries\\scshape' })[S.font] || '\\scshape'}\\color{accent}}{}{0em}{}[{\\color[HTML]{B5B5B5}\\titlerule[0.5pt]}]`,
    '\\titlespacing*{\\section}{0pt}{0.8em plus 0.2em minus 0.1em}{0.2em}',
    '\\titleformat{\\subsection}{\\normalsize\\bfseries}{}{0em}{}',
    '\\titlespacing*{\\subsection}{0pt}{0.4em plus 0.1em}{0pt}',
    '\\titleformat{\\subsubsection}{\\normalsize\\itshape}{}{0em}{}',
    '\\titlespacing*{\\subsubsection}{0pt}{0.1em plus 0.1em}{0pt}');
  else P.push(
    '\\titleformat{\\section}{\\normalsize\\bfseries\\color{accent}}{}{0em}{}',
    '\\titlespacing*{\\section}{0pt}{0.3em plus 0.1em}{0pt}',
    '\\titleformat{\\subsection}{\\normalsize\\bfseries\\color{accent}}{}{0em}{}',
    '\\titlespacing*{\\subsection}{0pt}{0.3em plus 0.1em}{0pt}',
    '\\titleformat{\\subsubsection}{\\normalsize\\bfseries\\color{accent}}{}{0em}{}',
    '\\titlespacing*{\\subsubsection}{0pt}{0.3em plus 0.1em}{0pt}');
  if (st !== 'report') P.push('\\setcounter{secnumdepth}{0}');   // résumé and letter headings are never numbered
  // ragged right (résumé, letter, a report in Source Sans) without redefining \\ (as \raggedright does), so
  // "Role \hfill 2021 \\ City" stays one paragraph; list items are ragged in every style, as in the proof
  if (st !== 'report' || S.font === 'sans') P.push('\\setlength{\\rightskip}{0pt plus 1fil}\n\\makeatletter\\setlength{\\@rightskip}{0pt plus 1fil}\\makeatother');

  // report: running footer, title left and page number right over a hairline (pagenumbers: none keeps \pagestyle{empty})
  if (st === 'report' && S.pagenumbers !== 'none') P.push('\\usepackage{fancyhdr}', '\\usepackage{truncate}', '\\pagestyle{fancy}', '\\fancyhf{}',
    '\\renewcommand{\\headrulewidth}{0pt}', '\\renewcommand{\\footrulewidth}{0.4pt}',
    `\\fancyfoot[L]{\\galleyhead\\footnotesize\\color[HTML]{555555}${o.plain ? `\\truncate{0.8\\headwidth}{${o.plain}}` : ''}}`,
    '\\fancyfoot[R]{\\galleyhead\\footnotesize\\color[HTML]{555555}\\thepage}',
    // page 1 opens with the title itself, so its footer is the folio alone (\\thispagestyle{plain} after the title block)
    '\\fancypagestyle{plain}{\\fancyhf{}\\renewcommand{\\headrulewidth}{0pt}\\renewcommand{\\footrulewidth}{0.4pt}\\fancyfoot[R]{\\galleyhead\\footnotesize\\color[HTML]{555555}\\thepage}}');

  // ── the front: title block (left-aligned, a rule in the accent colour), then the Summary
  const F = [];
  // full measure: \\textwidth even inside a two-column document's \\twocolumn[…], where \\linewidth may still be a column
  const rule = (w, gap) => `\\par\\vspace{${gap}}\\nointerlineskip\n\\noindent{\\color{accent}\\rule{\\textwidth}{${w}}}\\par`;
  if (o.title) {
    F.push(`\\begingroup\\raggedright\\setlength{\\parskip}{0pt}${st === 'report' ? '\\galleyhead' : ''}`);
    if (st === 'report') {
      const orgs = [...new Set(A.affs.map(a => a.text))].map(T);
      const who = A.names.map(a => T(a.n)).join(', ');
      if (orgs.length) F.push(`{\\noindent\\small\\bfseries\\color{accent}${orgs.join('\\enspace\\textperiodcentered\\enspace ')}\\par}`, '\\vspace{0.55em}');
      F.push(`{\\noindent${fsz(pt[3] * 1.18, 1.15)}\\bfseries ${o.title}\\par}`);
      if (o.sub) F.push('\\vspace{0.35em}', `{\\noindent\\large\\color[HTML]{3A3A3A}${T(o.sub)}\\par}`);
      if (who || o.date) F.push('\\vspace{0.9em}', `{\\noindent\\small\\color[HTML]{333333}${who}\\hfill ${o.date}\\par}`);
      F.push(rule('1.2pt', '0.55em'), '\\endgroup', '\\vspace{1em}');
    } else {
      // résumé and letter: name, headline, contact line (contact: items, else the author names), rule
      let items = contactItems(m);
      if (!items.length) items = A.names.map(a => a.n).filter(n => n.trim() !== String(m.title).trim());
      const link = x => x.replace(/(^|[\s(:])([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?=$|[\s),;])/g, '$1<$2>');
      const contact = items.map(x => `\\mbox{${T(link(x))}}`).join('\\nobreak\\hspace{0.55em}\\textcolor[HTML]{999999}{\\textbar}\\hspace{0.55em}');
      if (st === 'resume') {
        F.push(`{\\noindent${fsz(pt[3] * 1.3, 1.1)}\\bfseries ${o.title}\\par}`);
        if (o.sub) F.push('\\vspace{0.2em}', `{\\noindent\\large\\color{accent}${T(o.sub)}\\par}`);
        if (contact) F.push('\\vspace{0.45em}', `{\\noindent\\small\\color[HTML]{333333}${contact}\\par}`);
        F.push(rule('0.8pt', '0.6em'), '\\endgroup', '\\vspace{0.6em}');
      } else {
        F.push(`{\\noindent${fsz(pt[2] * 1.15, 1.15)}\\bfseries\\color{accent}${o.title}\\par}`);
        if (o.sub) F.push('\\vspace{0.15em}', `{\\noindent\\color[HTML]{444444}${T(o.sub)}\\par}`);
        if (contact) F.push('\\vspace{0.35em}', `{\\noindent\\small\\color[HTML]{333333}${contact}\\par}`);
        F.push(rule('0.6pt', '0.55em'), '\\endgroup', '\\vspace{1.3em}');
        if (o.date) F.push(`\\noindent ${o.date}\\par`, '\\vspace{0.7em}');
      }
    }
    // a two-column document sets the title block across both columns, as \maketitle does
    if (S.cols === 2) { const i = F.indexOf('\\endgroup'); F.splice(0, i + 1, '\\twocolumn[{' + F.slice(0, i + 1).join('\n') + '}]'); }
    // straight after the title block: page 1's style (folio only in a report; empty when page numbers are off)
    const ps = [o.afterTitle, st === 'report' && S.pagenumbers !== 'none' ? '\\thispagestyle{plain}' : ''].filter(Boolean);
    if (ps.length) { const i = F.findIndex(x => x === '\\endgroup' || x.startsWith('\\twocolumn[')); F.splice(i + 1, 0, ...ps); }
  }
  if (o.abstract) {
    const kw = o.kw ? `\n{\\small\\textbf{${o.kwName || 'Keywords'}:} ${o.kw}\\par}\n` : '';
    const sum = o.sumName || 'Summary';
    if (st === 'report') F.push('\\begin{galleysummary}', `{\\noindent\\galleyhead\\footnotesize\\bfseries\\color{accent}${o.sumName ? `\\MakeUppercase{${sum}}` : 'SUMMARY'}\\par}`, o.abstract + kw + '\\end{galleysummary}', '\\vspace{0.8em}');
    else if (st === 'resume') F.push(`\\section{${sum}}`, o.abstract + kw);
    else F.push(`{\\noindent\\small\\bfseries\\color{accent}${sum}\\par}`, o.abstract + kw);
  } else if (o.kw) F.push(`\\noindent\\textbf{${o.kwName || 'Keywords'}:} ${o.kw}\n`);
  return { preamble: P, needs, front: F.length ? F.join('\n') + '\n' : '' };
}
/** The comment at the top of a .tex file in a language pdflatex can't set: what to load under XeLaTeX or LuaLaTeX. */
function langNote(LG) {
  const nm = own(LANGS, LG.key) ? LANGS[LG.key].en : LG.tag;
  if (LG.cjk) return `% This document is in ${nm}. pdflatex can't set it: delete the inputenc and fontenc lines and add\n%   ${LG.cjk}\n`;
  const script = /^(ar|fa|ur)$/.test(LG.base) ? 'Arabic' : LG.base === 'he' ? 'Hebrew' : '';
  const font = script ? `%   \\newfontfamily\\${LG.poly}font[Script=${script}]{${LG.font}}\n` : `%   \\setmainfont{${LG.font}}\n`;
  return `% This document is in ${nm}. pdflatex can't set its script: compile with XeLaTeX or LuaLaTeX,\n% delete the inputenc and fontenc lines, and add these to the preamble:\n%   \\usepackage{fontspec}\n%   \\usepackage{polyglossia}\n%   \\setmainlanguage{${LG.poly}}\n%   \\setotherlanguage{english}\n` + font;
}
function toLatex(src, opts) {
  const R = render(src); const doc = R.doc;
  const ctx = texCtx(R, opts);
  const S = settings(doc.meta); const m = doc.meta;
  // report, résumé and letter (document styles) get their own title block, headings, spacing and footer below
  const ST = S.style, styled = ST !== 'article';
  const needs = ctx.needs;
  const T = s => tinl(s, ctx);
  // the document's language (null without lang: or dir:): its fixed words, and babel or a note for XeLaTeX
  const LG = R.cx.lang, TW = w => texEsc(tw(R.cx, w));
  const lab = id => id ? `\\label{${id}}` : '';
  const opt = s => /[\[\]]/.test(s) ? `{${s}}` : s;   // an optional argument that itself contains brackets
  let numbered4 = false;
  // math bodies may not contain blank lines in LaTeX
  const mb = s => mathU(s).replace(/\n[ \t]*(?=\n)/g, '');
  const ENUMC = ['enumi', 'enumii', 'enumiii', 'enumiv'];
  const join = (list, ind = '', ed = 0) => {
    let out = '';
    list.forEach((b, k) => {
      const prev = list[k - 1];
      // a paragraph and a display with no blank line between them stay one LaTeX paragraph
      const tight = prev && b.line === prev.end + 1 && ((b.t === 'math' && prev.t === 'p') || (b.t === 'p' && prev.t === 'math'));
      out += (k && !tight ? '\n' : '') + blk(b, ind, ed, tight);
    });
    return out;
  };
  const caption = c => hasNote(c) ? `\\caption[${opt(T(stripNotes(c)))}]{${T(c)}}` : `\\caption{${T(c)}}`;
  const blk = (b, ind = '', ed = 0, tight = false) => {
    switch (b.t) {
      case 'h': {
        const c = ['section','subsection','subsubsection','paragraph','subparagraph','subparagraph'][b.level-1];
        if (b.level === 4 && b.num) numbered4 = true;   // b.num: number() left résumé and letter headings unnumbered
        const star = b.un && b.level <= 4 ? '*' : '';
        const short = hasNote(b.text) ? `[${opt(T(stripNotes(b.text)))}]` : '';
        return `\\${c}${star}${short}{${T(b.text)}}${lab(b.id || (ctx.slugLinks ? b.slug : ''))}\n`;
      }
      case 'p': { const t = T(b.text); return (b.ni && !tight ? '\\noindent ' : '') + (/^\s*\[/.test(t) ? '{}' : '') + t + '\n'; }
      case 'math': {
        if (b.src === 'block') return `\\[\n${mb(b.tex)}\n\\]\n`;
        if (b.rows) {
          const e = (b.env === 'flalign' || b.env === 'eqnarray' ? b.env : b.env) + (b.num ? '' : '*');
          const arg = b.env === 'alignat' ? `{${b.arg || 1}}` : '';
          // rows are rebuilt from b.rows so a \label written on its own line after \end{align} lands on its row
          const rows = b.rows.map(r => r.raw + (r.id && !/\\label\{/.test(r.raw) ? ` \\label{${r.id}}` : '')).join(' \\\\\n');
          return `\\begin{${e}}${arg}\n${mb(rows)}\n\\end{${e}}\n`;
        }
        const body = mb(b.body.trim());
        const tag = b.tag ? `\\tag${b.tag.star ? '*' : ''}{${b.tag.text}}` : '';
        if (b.env === 'equation' || b.env === 'multline') { const e = b.env + (b.num ? '' : '*'); return `\\begin{${e}}${lab(b.id)}\n${body}${tag}\n\\end{${e}}\n`; }
        const multi = /\\\\/.test(body) && !/^\\begin\{/.test(body), al = multi && /&/.test(body);
        const inner = multi ? `\\begin{${al ? 'aligned' : 'gathered'}}\n${body}\n\\end{${al ? 'aligned' : 'gathered'}}` : body;
        if (b.num || b.tag || b.id) { const e = b.num ? 'equation' : 'equation*'; return `\\begin{${e}}${lab(b.id)}\n${inner}${tag}\n\\end{${e}}\n`; }
        if (multi) { const e = al ? 'align*' : 'gather*'; return `\\begin{${e}}\n${body}\n\\end{${e}}\n`; }
        return `\\[\n${body}\n\\]\n`;
      }
      case 'code': if (b.rawTex) { rawNeeds(b.rawTex, needs); return b.rawTex + '\n'; } return `\\begin{verbatim}\n${b.text}\n\\end{verbatim}\n`;
      case 'raw': if (own(RAWPKG, b.env)) needs.add(RAWPKG[b.env]); rawNeeds(b.text, needs); return b.text + '\n';
      case 'list': {
        const e = b.ord ? 'enumerate' : 'itemize';
        let o = '';
        if (b.latex && b.fmt) { needs.add('enumitem'); o = `[${b.fmt}]`; }
        let s = `${ind}\\begin{${e}}${o}\n`;
        if (b.ord && b.start !== 1 && ed < 4) s += `${ind}  \\setcounter{${ENUMC[ed]}}{${b.start - 1}}\n`;
        b.items.forEach(it => {
          const lb = it.label !== null && it.label !== undefined && !it.auto ? `[{${T(it.label)}}]` : it.task !== null ? `[$${it.task ? '\\boxtimes' : '\\square'}$]` : '';
          const t = T(it.text);
          s += `${ind}  \\item${lb} ${/^\[/.test(t) && !lb ? '{}' : ''}${t}\n` + it.children.map(c => blk(c, ind + '  ', ed + (b.ord ? 1 : 0))).join('');
        });
        return s + `${ind}\\end{${e}}\n`;
      }
      case 'dl': {
        // report, résumé, letter: the proof's two columns, terms as wide as the widest (a long one wraps in its column)
        let o = '';
        if (styled) {
          const w = b.items.map(it => T(it.term)).reduce((x, y) => y.length > x.length ? y : x, '');
          if (w && w.length <= 28) { needs.add('calc'); o = `[style=multiline,labelindent=0pt,itemindent=0pt,labelsep=1em,labelwidth=\\widthof{\\textbf{${w}}},leftmargin=!]`; }
        }
        return `${ind}\\begin{description}${o}\n` + b.items.map(it => `${ind}  \\item[{${T(it.term)}}] ${it.defs.map(T).join('\\par ')}\n` + (it.children || []).map(c => blk(c, ind + '  ', ed)).join('')).join('') + `${ind}\\end{description}\n`;
      }
      case 'quote': return `\\begin{quote}\n${join(b.blocks)}\\end{quote}\n`;
      case 'center': { const e = b.align === 'center' ? 'center' : b.align === 'left' ? 'flushleft' : 'flushright'; return `\\begin{${e}}\n${join(b.blocks)}\\end{${e}}\n`; }
      case 'hr': return styled ? '\\par\\vspace{0.4em}\\noindent{\\color[HTML]{B5B5B5}\\rule{\\linewidth}{0.5pt}}\\par\\vspace{0.4em}\n'   // a full-width hairline, as page.css
        : `\\begin{center}\\rule{0.5\\linewidth}{0.4pt}\\end{center}\n`;
      case 'brk': return `\\newpage\n`;
      case 'toc': return `\\tableofcontents\n`;
      case 'lof': return `\\listoffigures\n`;
      case 'lot': return `\\listoftables\n`;
      case 'appendix': return `\\appendix\n`;
      case 'vsp': return /^(bigskip|medskip|smallskip|vfill)$/.test(b.size) ? `\\${b.size}\n` : cssLen(b.size) ? `\\vspace{${b.size.trim()}}\n` : '';
      case 'fig': {
        if (b.rawTex) { rawNeeds(b.rawTex, needs); return b.rawTex + '\n'; }
        const wv = b.width || '';
        const w = /%$/.test(wv) ? +(parseFloat(wv) / 100).toFixed(3) + '\\linewidth' : /px$/.test(wv) ? +(parseFloat(wv) * 0.75).toFixed(1) + 'pt' : wv || '0.8\\linewidth';
        const g = `\\includegraphics[width=${w},height=0.8\\textheight,keepaspectratio]{${texImage(b.src, ctx)}}`;
        if (!b.n) return `\\begin{center}\n  ${g}\n\\end{center}\n`;
        // styled: the figure sits at the left margin over its left-aligned caption, as in the proof
        return `\\begin{figure}[htbp]\n${styled ? '' : '  \\centering\n'}  ${g}\n  ${caption(b.cap)}${lab(b.id)}\n\\end{figure}\n`;
      }
      case 'plot': {
        needs.add('pgfplots');
        const GP = window.GalleyPlot;
        let pic;
        if (GP && typeof GP.toPgfplots === 'function') pic = GP.toPgfplots(b, { tinl: t => T(t), accent: styled ? 'accent' : '' });
        else {
          let P; try { P = parsePlot(b); } catch (e) { P = { curves:[], dom:[-5,5] }; }
          const styles = ['solid', 'dashed', 'dotted', 'dashdotted'];
          const o = [`width=0.8\\linewidth`, `domain=${P.dom[0]}:${P.dom[1]}`, 'samples=200', 'trig format plots=rad', 'no markers', 'axis lines=box'];
          if (P.range) o.push(`ymin=${P.range[0]}`, `ymax=${P.range[1]}`);
          if (P.xl) o.push(`xlabel={${T(P.xl)}}`); if (P.yl) o.push(`ylabel={${T(P.yl)}}`);
          if (P.curves.some(c => c.name)) o.push('legend pos=north east');
          const plots = P.curves.map((c, k) => `    \\addplot[black, thick, ${styles[k % 4]}] {${c.norm.replace(/\^/g, '^').replace(/\blog\(/g, 'ln(').replace(/\be\b/g, 'exp(1)')}};` + (c.name ? `\n    \\addlegendentry{${T(c.name)}}` : '')).join('\n');
          pic = `\\begin{tikzpicture}\n  \\begin{axis}[${o.join(', ')}]\n${plots}\n  \\end{axis}\n\\end{tikzpicture}`;
        }
        pic = pic.replace(/\n+$/, '').split('\n').map(x => '  ' + x).join('\n');
        if (!b.n) return `\\begin{center}\n${pic}\n\\end{center}\n`;
        return `\\begin{figure}[htbp]\n${styled ? '' : '  \\centering\n'}${pic}\n  ${caption(b.a.kv.caption)}${lab(b.id)}\n\\end{figure}\n`;
      }
      case 'table': {
        if (b.rawTex) { rawNeeds(b.rawTex, needs); return b.rawTex + '\n'; }
        needs.add('booktabs');
        ctx.cellNotes = [];
        const longest = b.head.map((_, k) => Math.max(...[b.head].concat(b.rows).map(r => (r[k] || '').length)));
        const wide = longest.reduce((a, v) => a + v, 0) > 90;
        const spec = b.align.map((a, k) => wide && longest[k] > 24 ? `>{\\${a === 'center' ? 'centering' : a === 'right' ? 'raggedleft' : 'raggedright'}\\arraybackslash}X` : a[0]).join('');
        // a row that starts with [ would be read as a rule's optional width after \toprule or \midrule
        const row = r => { const t = b.head.map((_, k) => T(r[k] || '')).join(' & '); return '    ' + (t.startsWith('[') ? '{}' : '') + t + ' \\\\'; };
        const tabular = wide ? (needs.add('tabularx'), `\\begin{tabularx}{\\linewidth}{${spec}}`) : `\\begin{tabular}{${spec}}`;
        const body = `  ${tabular}\n    \\toprule\n${row(b.head)}\n    \\midrule\n${b.rows.map((r, i) => (styled && isTotalRow(b, i) ? '    \\midrule\n' : '') + row(r)).join('\n')}${b.rows.length ? '\n' : ''}    \\bottomrule\n  \\end{${wide ? 'tabularx' : 'tabular'}}\n`;
        const notes = ctx.cellNotes; ctx.cellNotes = null;
        // footnotes in cells: \footnotemark inside, \footnotetext after (numbered to match)
        const after = notes.length ? `\\addtocounter{footnote}{-${notes.length}}\n` + notes.map(x => `\\stepcounter{footnote}\\footnotetext{${x}}`).join('\n') + '\n' : '';
        ctx.fnCount += notes.length;
        const capT = b.n ? `  ${caption(b.cap)}${lab(b.id)}\n` : '';
        return `\\begin{table}[htbp]\n  \\centering\n${capT}${body}\\end{table}\n${after}`;
      }
      case 'env': {
        const k = b.kind;
        if (!k) return join(b.blocks);
        const title = b.title ? `[${opt(T(b.title))}]` : '';
        if (own(THM, k)) { const e = k + (b.un ? '*' : ''); ctx.thmUsed.add(e); return `\\begin{${e}}${title}${lab(b.id)}\n${join(b.blocks)}\\end{${e}}\n`; }
        if (k === 'proof') return `\\begin{proof}${title}${lab(b.id)}\n${join(b.blocks)}\\end{proof}\n`;
        if (own(PROOFLIKE, k)) { needs.add('galleysolution'); return `\\begin{galleysolution}[${opt(b.title ? T(b.title) : TW(PROOFLIKE[k]))}]${lab(b.id)}\n${join(b.blocks)}\\end{galleysolution}\n`; }
        needs.add('galleycallout');
        const label = b.title ? T(b.title) : own(CALLOUT, k) ? TW(CALLOUT[k]) : TW(cap(k));
        // in the document styles each kind has its own bar colour (as page.css): \definecolor'd below
        const cc = !styled ? '' : `[${({ tip:'galleytip', hint:'galleytip', important:'galleyimportant', warning:'galleywarning', caution:'galleycaution', danger:'galleycaution', box:'galleybox' })[k] || 'accent'}]`;
        return `\\begin{galleycallout}${cc}{${label}}${lab(b.id)}\n${join(b.blocks)}\\end{galleycallout}\n`;
      }
    }
    return '';
  };
  const body = join(doc.blocks);
  // title block
  const A = authorBlock(m);
  let authorTex = '';
  if (A.names.length && !styled) {
    const nm = a => T(a.n) + (a.email && A.mode !== 'each' ? `\\thanks{\\texttt{${texEsc(a.email)}}}` : '');
    if (A.mode === 'marks' || A.mode === 'shared') {
      needs.add('authblk');
      authorTex = A.names.map(a => `\\author${a.marks.length ? `[${a.marks.map(texEsc).join(',')}]` : ''}{${nm(a)}}`).join('\n') + '\n' + A.affs.map(f => `\\affil${f.key ? `[${texEsc(f.key)}]` : ''}{${T(f.text)}}`).join('\n') + '\n';
    } else {
      authorTex = `\\author{${A.names.map((a, k) => T(a.n) + (A.mode === 'each' ? ` \\\\ \\small ${T(A.affs[k].text)}` : '') + (a.email && A.mode === 'each' ? ` \\\\ \\small\\texttt{${texEsc(a.email)}}` : a.email ? `\\thanks{\\texttt{${texEsc(a.email)}}}` : '')).join(' \\and ')}}\n`;
    }
  }
  const date = !m.date ? '' : /^(today|\\today)$/i.test(m.date) ? '\\today' : T(m.date);
  const abstract = doc.abstract ? join(doc.abstract.blocks) : m.abstract ? T(m.abstract) + '\n' : '';
  const kw = m.keywords ? String(m.keywords).split(/\s*[,;]\s*/).filter(Boolean).map(T).join(', ') : '';
  const keys = refKeys(doc, R.cx);
  let bibl = R.cx.cstyle === 'numeric' ? (keys.length ? `\n\\begin{thebibliography}{${'9'.repeat(String(keys.length).length)}}\n` + keys.map(k => `\\bibitem{${k}} ${T(doc.bib[k].text)}`).join('\n') + `\n\\end{thebibliography}\n` : '') : '';
  if (keys.length && R.cx.cstyle !== 'numeric') {
    // citestyle: the entries as the style writes them. Numbered styles keep thebibliography (Vancouver labels "1.");
    // author-date and MLA lists are sorted paragraphs with hanging indents, each a link target for its citations.
    const RL = refList(doc, R.cx);
    // \frenchspacing: the full stops of "pp.", "Ed." and "et al." are not ends of sentences
    if (RL.numbered) bibl = (RL.style === 'vancouver' ? '\n\\makeatletter\\renewcommand\\@biblabel[1]{#1.}\\makeatother' : '') + `\n{\\frenchspacing\n\\begin{thebibliography}{${'9'.repeat(String(keys.length).length)}}\n` + RL.items.map(it => `\\bibitem{${it.key}} ${T(it.text)}`).join('\n') + `\n\\end{thebibliography}}\n`;
    else bibl = `\n\\section*{${texEsc(RL.head)}}\n{\\frenchspacing\\setlength{\\parindent}{-2em}\\setlength{\\leftskip}{2em}\\setlength{\\parskip}{0.4\\baselineskip}\\par\n` + RL.items.map(it => `\\hypertarget{cite.${it.key}}{}${T(it.text)}\\par`).join('\n') + `\n}\n`;
  }
  // theorem declarations: one plain family sharing the theorem counter, one definition family sharing its own,
  // exactly as the proof numbers them (Theorem 1, Lemma 2; Definition 1, Example 2)
  const sub = typeof m.subtitle === 'string' ? m.subtitle.trim() : '';
  const front = styled ? '' : (m.title ? `\\title{${T(m.title)}${sub ? `\\\\[0.5ex]\\large ${T(sub)}` : ''}}\n` : '') + authorTex + (m.title ? `\\date{${date}}\n` : '');
  // page setup from paginate.js when it is loaded, so the PDF has the proof's margins
  let PS = null;
  try { if (typeof window.Galley.pageLatex === 'function') PS = window.Galley.pageLatex(S); } catch (e) { PS = null; }
  if (!PS || typeof PS.preamble !== 'string') PS = pageSetupTex(S);
  const SX = styled ? styleTex(S, m, A, T, { sub, date, abstract, kw, title: m.title ? T(m.title) : '', plain: m.title ? T(stripNotes(m.title)) : '', callouts: needs.has('galleycallout'), afterTitle: PS.afterTitle, ...(LG && LG.W && { kwName: TW('Keywords'), sumName: TW('Summary') }) }) : null;
  if (SX) SX.needs.forEach(p => needs.add(p));
  const thm = [];
  const fam = (f, base, style) => {
    const ks = [...ctx.thmUsed].filter(e => THM[e.replace('*', '')] === f);
    if (!ks.length) return;
    thm.push(`\\theoremstyle{${style}}`, `\\newtheorem{${base}}{${TW(cap(base))}}`);
    [...new Set(ks)].sort().forEach(e => {
      const k = e.replace('*', '');
      if (e.endsWith('*')) thm.push(`\\newtheorem*{${e}}{${TW(cap(k))}}`);
      else if (k !== base) thm.push(`\\newtheorem{${k}}[${base}]{${TW(cap(k))}}`);
    });
  };
  fam('thm', 'theorem', 'plain'); fam('def', 'definition', 'definition');
  // cleveref's names: in English its own (and these); in another language the same words the proof prints
  const crefN = (k, w) => `\\crefname{${k}}{${TW(w)}}{${texEsc(LG && LG.W ? (own(LG.W, PLURAL(w)) ? LG.W[PLURAL(w)] : tw(R.cx, w)) : PLURAL(w))}}`;
  if (needs.has('cleveref')) [...ctx.thmUsed].filter(e => !e.endsWith('*')).forEach(k => thm.push(crefN(k, cap(k))));
  if (needs.has('cleveref') && LG && LG.W) [['figure', 'Figure'], ['table', 'Table'], ['equation', 'Equation'], ['section', 'Section'], ['subsection', 'Section'], ['subsubsection', 'Section'], ['appendix', 'Appendix']].forEach(([k, w]) => thm.push(crefN(k, w)));
  const macros = (doc.macroDefs || []).map(d => {
    if (d.kind === 'op') return `\\DeclareMathOperator${d.star ? '*' : ''}{${d.name}}{${d.text}}`;
    if (d.kind === 'def') return d.raw.replace(/\s*\n\s*/g, ' ');
    // a text macro (\newcommand{\pkg}{Galley°}) must not get math-only commands such as ^{\circ}
    let body = textSafe(d.body) ? textU(d.body) : mathU(d.body);
    if (ctx.textMath.has(d.name) && !/&|\\\\/.test(body)) body = `\\ensuremath{${body}}`;
    // \providecommand then \renewcommand works whether or not LaTeX already defines the name
    return `\\providecommand{${d.name}}{}\\renewcommand{${d.name}}${d.n ? `[${d.n}]` : ''}${d.opt !== null ? `[${d.opt}]` : ''}{${body}}`;
  });
  const clsOpts = [S.size, PAPER[S.paper].tex].concat(S.cols === 2 ? ['twocolumn'] : []);
  const P = [];
  P.push('\\usepackage[utf8]{inputenc}', '\\usepackage[T1]{fontenc}', FONTS[S.font].tex);
  // shorthands=off: German's "a would print ä in \texttt{"a"}, Spanish's < and > break tabularx's >{…}. French keeps its
  // shorthands, which space : ; ! ? as French typesetting does
  if (LG && LG.babel) P.push(`\\usepackage[${LG.key === 'fr' ? '' : 'shorthands=off,'}${LG.babel}]{babel}`);
  if (PS.preamble) P.push(PS.preamble);
  P.push('\\usepackage{amsmath,amssymb,amsthm}', '\\usepackage{graphicx}', '\\usepackage[normalem]{ulem}');
  if (needs.has('xcolor')) P.push('\\usepackage{xcolor}');
  if (needs.has('soul')) P.push('\\usepackage{soul}');
  if (needs.has('booktabs')) P.push('\\usepackage{booktabs}');
  if (needs.has('tabularx')) P.push('\\usepackage{tabularx}');
  if (needs.has('calc')) P.push('\\usepackage{calc}');
  if (needs.has('enumitem')) P.push('\\usepackage[shortlabels]{enumitem}');
  if (needs.has('authblk')) P.push('\\usepackage{authblk}');
  if (SX) P.push(...SX.preamble);   // before subcaption (it loads caption) and hyperref
  if (needs.has('pgfplots')) P.push('\\usepackage{pgfplots}', '\\pgfplotsset{compat=1.18}');
  [...new Set(Object.values(RAWPKG).concat('multirow', 'subcaption', 'siunitx'))].forEach(p => { if (needs.has(p) && p !== 'tabularx') P.push(`\\usepackage{${p}}`); });
  P.push('\\usepackage[hidelinks]{hyperref}');
  if (needs.has('cleveref')) P.push('\\usepackage[capitalise,noabbrev]{cleveref}');
  if (numbered4) P.push('\\setcounter{secnumdepth}{4}');
  const td = parseInt(m.tocdepth, 10); if (td >= 1 && td <= 4) P.push(`\\setcounter{tocdepth}{${td}}`);
  if (thm.length) P.push(...thm);
  if (needs.has('galleycallout') && !SX) P.push('\\newenvironment{galleycallout}[1]{\\begin{quote}\\if\\relax\\detokenize{#1}\\relax\\else\\textbf{#1}\\par\\smallskip\\fi}{\\end{quote}}');
  if (needs.has('galleysolution')) P.push('\\newenvironment{galleysolution}[1][Solution]{\\begin{trivlist}\\item[\\hskip\\labelsep\\itshape #1.]\\ignorespaces}{\\end{trivlist}}');
  P.push(...macros);
  const out = `% Exported from Galley
${LG && !LG.babel && (LG.poly || LG.cjk) ? langNote(LG) : ''}\\documentclass[${clsOpts.join(',')}]{article}
${P.filter(Boolean).join('\n')}
\u0005
${front}
\\begin{document}
${SX ? SX.front : m.title ? '\\maketitle\n' + (PS.afterTitle ? PS.afterTitle + '\n' : '') : ''}${SX ? '' : abstract ? `\\begin{abstract}\n${abstract}${kw ? `\n\\noindent\\textbf{${TW('Keywords')}:} ${kw}\n` : ''}\\end{abstract}\n` : kw ? `\\noindent\\textbf{${TW('Keywords')}:} ${kw}\n\n` : ''}
${body}${bibl}
\\end{document}
`.normalize('NFC');
  // pdflatex stops at characters its fonts lack (emoji, CJK, Cyrillic…): print those as a boxed ? instead
  const bad = [...new Set([...out].filter(ch => ch !== '\u0005' && !texCharOK(ch.codePointAt(0))))];
  const decl = bad.length ? '% pdflatex can\'t typeset these characters, so they print as ?. Compile with xelatex or lualatex\n% (and delete the inputenc and fontenc lines and these) to keep them.\n' + bad.map(ch => `\\DeclareUnicodeCharacter{${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}}{\\fbox{?}}`).join('\n') + '\n' : '';
  return out.replace('\u0005', decl);
}
/* Characters pdflatex typesets from utf8 input with T1 fonts: ASCII, Latin-1, Latin Extended-A and common punctuation. */
const TEXOK = new Set([0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203A, 0x20AC, 0x2122, 0x2116, 0x0218, 0x0219, 0x021A, 0x021B, 0x02C6, 0x02DC]);
const texCharOK = u => u === 10 || u === 9 || (u >= 0x20 && u < 0x7F) || (u >= 0xA0 && u < 0x180 && u !== 0x149 && u !== 0x17F) || TEXOK.has(u);

/* ───────────── editor highlighting ───────────── */
/* Every branch must output each character of the line exactly once (the overlay sits on the textarea). */
const sp = (c, s) => `<span class="${c}">${esc(s)}</span>`;
function inlHL(s) {
  const re = /(\\[\\$&%#_{}'"`^~=.,;:!@\/ -])|(`[^`]+`)|(\$\$?(?:[^$\\]|\\.)+\$\$?)|(\\\(.+?\\\))|(\[@[^\]]+\]|\[\^[^\]]+\]|(?<![\w@])@[a-z]+:[\w.-]*\w)|(\\[a-zA-Z]+\*?)|(\*\*[^*]+\*\*)|((?<![*\w])\*[^*\s][^*]*\*)|(\{[#.-][^}]*\})|(!?\[[^\]]*\]\([^)]*\))|(\^\[[^\]]*\])/g;
  let o = '', last = 0, m;
  while ((m = re.exec(s))) {
    o += esc(s.slice(last, m.index)); const x = m[0];
    const c = m[1] ? '' : m[2] ? 'cd' : (m[3] || m[4]) ? 'mt' : m[5] ? 'rf' : m[6] ? 'cmd' : m[7] ? 'b' : m[8] ? 'i' : m[9] ? 'at' : m[10] ? 'ln' : 'rf';
    o += c ? sp(c, x) : esc(x); last = m.index + x.length;
  }
  return o + esc(s.slice(last));
}
const braceDelta = s => { let d = 0; for (let k = 0; k < s.length; k++) { const c = s[k]; if (c === '\\') { k++; continue; } if (c === '{' || c === '(') d++; else if (c === '}' || c === ')') d--; } return d; };
function highlight(src) {
  const L = String(src).split('\n'); const out = []; let st = '', closeRe = null, depth = 0;
  const fe = fmEnd(L);
  for (let k = 0; k < L.length; k++) {
    const s = L[k]; const t = s.trim(); let m;
    if (k <= fe) { if (k === 0 || k === fe) out.push(sp('mk', s)); else { m = s.match(/^([A-Za-z][\w-]*:)(.*)$/); out.push(m ? sp('fk', m[1]) + sp('fv', m[2]) : sp('fv', s)); } continue; }
    if (st === 'code') { if (closeRe.test(s)) { st = ''; out.push(sp('mk', s)); } else out.push(sp('cd', s)); continue; }
    if (st === 'bib') { depth += braceDelta(s); out.push(sp('rf', s)); if (depth <= 0) st = ''; continue; }
    if (st === 'math' || st === 'br' || st === 'menv') {
      if (!t) { st = ''; out.push(esc(s)); continue; }   // the parser ends an unclosed display at a blank line too
      if (st === 'math' ? s.includes('$$') : st === 'br' ? s.includes('\\]') : /\\end\{(equation|align|gather|multline|eqnarray|alignat|flalign)/.test(s)) st = '';
      out.push(sp('mt', s)); continue;
    }
    if ((m = t.match(/^(`{3,}|~{3,})(.*)$/)) && !(m[1][0] === '`' && m[2].includes('`'))) { st = 'code'; closeRe = new RegExp('^\\s*' + (m[1][0] === '`' ? '`' : '~') + '{' + m[1].length + ',}\\s*$'); out.push(sp('mk', s)); continue; }
    if (t.startsWith('$$')) { if (!t.slice(2).includes('$$')) st = 'math'; out.push(sp('mt', s)); continue; }
    if (/^\\\[/.test(t)) { if (!t.includes('\\]')) st = 'br'; out.push(sp('mt', s)); continue; }
    if (/^\\begin\{(equation|align|gather|multline|eqnarray|alignat|flalign)\*?\}/.test(t)) { if (!/\\end\{/.test(s)) st = 'menv'; out.push(sp('mt', s)); continue; }
    if (/^%/.test(t)) { out.push(sp('cm', s)); continue; }
    if ((m = s.match(/^(#{1,6}\s)(.*)$/))) { out.push(sp('mk', m[1]) + '<span class="hh">' + inlHL(m[2]) + '</span>'); continue; }
    if (/^:::/.test(t)) { out.push(sp('env', s)); continue; }
    if ((m = t.match(RX.bibstart)) && BIBTYPES.test(m[1])) { depth = braceDelta(s); if (depth > 0) st = 'bib'; out.push(sp('rf', s)); continue; }
    if ((m = s.match(/^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/))) { out.push(esc(m[1]) + sp('mk', m[2]) + m[3] + inlHL(m[4])); continue; }
    if ((m = s.match(/^(\s*:)(\s+\S.*)$/))) { out.push(sp('mk', m[1]) + inlHL(m[2])); continue; }
    if ((m = s.match(/^(\s*>\s?)(.*)$/))) { out.push(sp('mk', m[1]) + inlHL(m[2])); continue; }
    if (/^\s*\|/.test(s)) { out.push(inlHL(s).replace(/\|/g, '<span class="mk">|</span>')); continue; }
    if ((m = s.match(/^(\[[\^@][^\]]+\]:)(.*)$/))) { out.push(sp('rf', m[1]) + inlHL(m[2])); continue; }
    if ((m = s.match(/^(Table:)(.*)$/))) { out.push(sp('env', m[1]) + inlHL(m[2])); continue; }
    out.push(inlHL(s));
  }
  return out.join('\n') + '\n ';
}

/* ───────────── completion data ───────────── */
/* SNIPS rows: [name, snippet (‸…‸ marks the selection; null = choose a file), search tags, icon]. */
const SNIPS = [
  ['Section', '# ‸Section title‸', 'heading h1', '§'],
  ['Subsection', '## ‸Subsection title‸', 'heading h2', '§§'],
  ['Subsubsection', '### ‸Title‸', 'heading h3', '§§§'],
  ['Run-in heading', '##### ‸Heading‸\nThe paragraph continues on the same line.', 'paragraph heading h5 runin', '¶'],
  ['Numbered equation', '$$\n‸E = mc^2‸\n$$ {#eq:label}', 'math display', '(1)'],
  ['Unnumbered equation', '$$\n‸a^2 + b^2 = c^2‸\n$$', 'math display', '∫'],
  ['Aligned equations', '\\begin{align}\n  ‸f(x) &= (x+1)^2 \\label{eq:expand} \\\\\n       &= x^2 + 2x + 1‸\n\\end{align}', 'math align rows numbered', '='],
  ['Aligned, one number', '\\begin{align}\n  ‸f(x) &= (x+1)^2 \\nonumber \\\\\n       &= x^2 + 2x + 1‸ \\label{eq:expand}\n\\end{align}', 'math align nonumber notag', '≡'],
  ['Gathered equations', '\\begin{gather}\n  ‸a = b‸ \\\\\n  c = d\n\\end{gather}', 'math gather centred', '≡'],
  ['Cases', '$$\nf(x) = \\begin{cases} ‸1‸ & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}\n$$', 'piecewise brace', '{'],
  ['Matrix', '$$\n\\begin{pmatrix} ‸a & b \\\\ c & d‸ \\end{pmatrix}\n$$', 'pmatrix bmatrix', '▦'],
  ['Inline math', '$‸x‸$', 'math', '$'],
  ['Theorem', '::: theorem ‸Name‸ {#thm:label}\nStatement of the theorem.\n:::', 'env', 'Thm'],
  ['Lemma', '::: lemma {#lem:label}\n‸Statement.‸\n:::', 'env', 'Lem'],
  ['Corollary', '::: corollary {#cor:label}\n‸Statement.‸\n:::', 'env', 'Cor'],
  ['Proposition', '::: proposition {#prop:label}\n‸Statement.‸\n:::', 'env', 'Prop'],
  ['Conjecture', '::: conjecture\n‸Statement.‸\n:::', 'env', 'Conj'],
  ['Claim', '::: claim\n‸Statement.‸\n:::', 'env', 'Clm'],
  ['Definition', '::: definition ‸Term‸ {#def:label}\nA definition.\n:::', 'env', 'Def'],
  ['Example', '::: example\n‸An example.‸\n:::', 'env', 'Ex'],
  ['Remark', '::: remark\n‸A remark.‸\n:::', 'env', 'Rem'],
  ['Notation', '::: notation\n‸We write …‸\n:::', 'env', 'Not'],
  ['Assumption', '::: assumption {#asm:label}\n‸Statement.‸\n:::', 'env hypothesis', 'Asm'],
  ['Problem', '::: problem {#prob:1}\n‸Show that …‸\n:::', 'env homework exercise', 'Prob'],
  ['Exercise', '::: exercise\n‸Prove that …‸\n:::', 'env homework', 'Exr'],
  ['Question', '::: question\n‸Is it true that …?‸\n:::', 'env homework', '?'],
  ['Solution', '::: solution\n‸Answer.‸\n:::', 'env homework answer', 'Sol'],
  ['Proof', '::: proof\n‸Argument.‸\n:::', 'env qed', '∎'],
  ['Note', '::: note\n‸Something to set apart.‸\n:::', 'callout boxed', 'ℹ'],
  ['Tip', '::: tip\n‸A helpful hint.‸\n:::', 'callout hint', '✓'],
  ['Warning', '::: warning\n‸Be careful about …‸\n:::', 'callout caution danger', '⚠'],
  ['Important', '::: important\n‸Don’t miss this.‸\n:::', 'callout', '!'],
  ['Box', '::: box\n‸Framed text.‸\n:::', 'callout frame border', '▭'],
  ['Centred text', '::: center\n‸Centred text‸\n:::', 'center align', '≡'],
  ['Abstract', '::: abstract\n‸Summary of the paper.‸\n:::', 'env', '¶'],
  ['Table', 'Table: ‸Caption‸ {#tbl:label}\n\n| Column | Column | Column |\n|:--|:-:|--:|\n| a | b | c |\n| d | e | f |', 'grid', '▦'],
  ['Plot', '```plot {#fig:label caption="‸A caption.‸"}\ndomain: -3.14, 3.14\nsine(x) = sin(x)\ncosine(x) = cos(x)\n```', 'graph chart figure function', '∿'],
  ['Image from file', null, 'figure picture photo upload', '▣'],
  ['Bulleted list', '- ‸Item‸\n- Item', 'ul', '•'],
  ['Numbered list', '1. ‸Item‸\n2. Item', 'ol enumerate', '1.'],
  ['Lettered list', '\\begin{enumerate}[(a)]\n  \\item ‸First part‸\n  \\item Second part\n\\end{enumerate}', 'alph roman parts homework', '(a)'],
  ['Task list', '- [ ] ‸Task‸\n- [x] Done', 'todo checkbox', '☐'],
  ['Description list', '‸Term‸\n: What the term means.\n\nAnother term\n: Its meaning.', 'definition glossary dl', '≔'],
  ['Quote', '> ‸Quoted text‸', 'blockquote', '“'],
  ['Code block', '```\n‸code‸\n```', 'verbatim', '{ }'],
  ['Footnote', '^[‸Footnote text.‸]', 'note', '¹'],
  ['Citation', '[@‸key‸]', 'cite reference', '[1]'],
  ['Reference entry', '[@‸key‸]: Author. *Title*. Publisher, Year.', 'bibliography bib', '[1]:'],
  ['BibTeX entries', '```bib\n@article{‸key‸,\n  author  = {Last, First and Other, Second},\n  title   = {Title},\n  journal = {Journal},\n  year    = {2024},\n}\n```', 'bibliography bib bibtex import', '@'],
  ['Cross-reference', '@', 'ref label', '@'],
  ['Link', '[‸text‸](https://)', 'url href hyperlink', '↗'],
  ['Table of contents', '[toc]', 'toc contents', '≡'],
  ['List of figures', '[lof]', 'lof figures', '≡'],
  ['List of tables', '[lot]', 'lot tables', '≡'],
  ['Page break', '\\newpage', 'newpage', '⤓'],
  ['Appendix', '\\appendix\n\n# ‸Appendix title‸', 'appendices A B', 'A'],
  ['Divider', '---', 'rule hr', '—'],
  ['Macro', '\\newcommand{\\‸R‸}{\\mathbb{R}}', 'newcommand define', '\\'],
].map(([k, s, tags, icon]) => ({ k, s, tags: tags || '', icon }));
const ICONS = SNIPS.map(s => s.icon);

const G = 'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega'.split(' ');
const SYM = 'infty partial nabla cdot times pm mp div leq geq neq approx equiv sim simeq cong propto to mapsto Rightarrow Leftrightarrow iff implies in notin subset subseteq supset cup cap setminus emptyset forall exists neg land lor ell hbar Re Im aleph circ oplus otimes perp parallel angle ldots cdots vdots ddots langle rangle lfloor rfloor lceil rceil sin cos tan log ln exp sinh cosh tanh max min sup inf lim det arg deg dim ker gcd Pr int iint oint sum prod coprod bigcup bigcap prime star dagger ll gg mid nmid'.split(' ');
/* CMDS rows: [name, snippet, preview (math rows: KaTeX source shown as the glyph), 't' for text-mode]. */
const CMDS = [
  ['title', '\\title{‸‸}', 'Document title', 't'], ['subtitle', '\\subtitle{‸‸}', 'Subtitle, under the title', 't'], ['author', '\\author{‸‸}', 'Authors (separate with \\and)', 't'], ['date', '\\date{‸\\today‸}', 'Date under the title', 't'],
  ['section', '\\section{‸‸}', 'Section', 't'], ['subsection', '\\subsection{‸‸}', 'Subsection', 't'], ['subsubsection', '\\subsubsection{‸‸}', 'Subsubsection', 't'],
  ['paragraph', '\\paragraph{‸‸}', 'Run-in heading', 't'], ['appendix', '\\appendix', 'Start the appendices (A, B, …)', 't'],
  ['textbf', '\\textbf{‸‸}', 'Bold', 't'], ['emph', '\\emph{‸‸}', 'Emphasis', 't'], ['textit', '\\textit{‸‸}', 'Italic', 't'], ['texttt', '\\texttt{‸‸}', 'Typewriter', 't'],
  ['textsc', '\\textsc{‸‸}', 'Small caps', 't'], ['textsf', '\\textsf{‸‸}', 'Sans serif', 't'], ['underline', '\\underline{‸‸}', 'Underline', 't'], ['sout', '\\sout{‸‸}', 'Strike out', 't'],
  ['textcolor', '\\textcolor{‸red‸}{text}', 'Coloured text', 't'], ['colorbox', '\\colorbox{‸yellow‸}{text}', 'Highlighted box', 't'],
  ['textsuperscript', '\\textsuperscript{‸‸}', 'Superscript text', 't'], ['textsubscript', '\\textsubscript{‸‸}', 'Subscript text', 't'],
  ['footnote', '\\footnote{‸‸}', 'Footnote', 't'], ['verb', '\\verb|‸‸|', 'Inline verbatim', 't'],
  ['href', '\\href{‸https://‸}{text}', 'Link', 't'], ['url', '\\url{‸https://‸}', 'Web address', 't'],
  ['cite', '\\cite{‸‸}', 'Citation [1]', 't'], ['citet', '\\citet{‸‸}', 'Citation: Author [1]', 't'], ['citep', '\\citep{‸‸}', 'Citation [1]', 't'], ['citeauthor', '\\citeauthor{‸‸}', 'Cited author', 't'], ['citeyear', '\\citeyear{‸‸}', 'Cited year', 't'], ['nocite', '\\nocite{‸*‸}', 'List without citing', 't'],
  ['ref', '\\ref{‸‸}', 'Reference number', 't'], ['eqref', '\\eqref{‸‸}', 'Equation reference (1)', 't'], ['cref', '\\cref{‸‸}', 'Reference with its name: Figure 1', 't'], ['Cref', '\\Cref{‸‸}', 'Reference with its name', 't'], ['autoref', '\\autoref{‸‸}', 'Reference with its name', 't'], ['pageref', '\\pageref{‸‸}', 'Page of a label', 't'], ['label', '\\label{‸‸}', 'Label', 't'],
  ['begin{equation}', '\\begin{equation}\n  ‸‸\n\\end{equation}', 'Numbered equation', 't'], ['begin{align}', '\\begin{align}\n  ‸a &= b‸\n\\end{align}', 'Aligned equations, one number per row', 't'], ['begin{gather}', '\\begin{gather}\n  ‸‸\n\\end{gather}', 'Centred equations', 't'],
  ['begin{theorem}', '\\begin{theorem}[‸Name‸]\n\n\\end{theorem}', 'Theorem', 't'], ['begin{lemma}', '\\begin{lemma}\n‸‸\n\\end{lemma}', 'Lemma', 't'], ['begin{definition}', '\\begin{definition}\n‸‸\n\\end{definition}', 'Definition', 't'], ['begin{proof}', '\\begin{proof}\n‸‸\n\\end{proof}', 'Proof', 't'],
  ['begin{itemize}', '\\begin{itemize}\n  \\item ‸‸\n\\end{itemize}', 'Bulleted list', 't'], ['begin{enumerate}', '\\begin{enumerate}\n  \\item ‸‸\n\\end{enumerate}', 'Numbered list', 't'], ['begin{description}', '\\begin{description}\n  \\item[‸Term‸] Meaning\n\\end{description}', 'Description list', 't'],
  ['item', '\\item ', 'List item', 't'], ['begin{center}', '\\begin{center}\n‸‸\n\\end{center}', 'Centred', 't'], ['begin{quote}', '\\begin{quote}\n‸‸\n\\end{quote}', 'Quotation', 't'],
  ['tableofcontents', '\\tableofcontents', 'Contents', 't'], ['listoffigures', '\\listoffigures', 'List of figures', 't'], ['listoftables', '\\listoftables', 'List of tables', 't'], ['newpage', '\\newpage', 'Page break', 't'],
  ['noindent', '\\noindent ', 'No paragraph indent', 't'], ['vspace', '\\vspace{‸1em‸}', 'Vertical space', 't'], ['hspace', '\\hspace{‸1em‸}', 'Horizontal space', 't'], ['hfill', '\\hfill ', 'Push to the right', 't'], ['newline', '\\newline ', 'Line break', 't'],
  ['newcommand', '\\newcommand{\\‸name‸}{}', 'Define a macro', 't'], ['renewcommand', '\\renewcommand{\\‸name‸}{}', 'Redefine a macro', 't'], ['DeclareMathOperator', '\\DeclareMathOperator{\\‸tr‸}{tr}', 'Define an operator', 't'],
  ['small', '{\\small ‸text‸}', 'Smaller text', 't'], ['large', '{\\large ‸text‸}', 'Larger text', 't'],
  ['LaTeX', '\\LaTeX', 'LaTeX logo', 't'], ['today', '\\today', 'Today’s date', 't'], ['ldots', '\\ldots', '…', 't'], ['S', '\\S', '§ section sign', 't'], ['dag', '\\dag', '† dagger', 't'], ['copyright', '\\copyright', '©', 't'], ['textdegree', '\\textdegree', '°', 't'], ['euro', '\\euro', '€', 't'],
  ['frac', '\\frac{‸a‸}{b}', '\\frac{a}{b}'], ['dfrac', '\\dfrac{‸a‸}{b}', '\\dfrac{a}{b}'], ['tfrac', '\\tfrac{‸a‸}{b}', '\\tfrac{a}{b}'], ['sqrt', '\\sqrt{‸x‸}', '\\sqrt{x}'], ['binom', '\\binom{‸n‸}{k}', '\\binom{n}{k}'],
  ['sum', '\\sum_{‸i=1‸}^{n}', '\\sum_{i=1}^{n}'], ['prod', '\\prod_{‸i=1‸}^{n}', '\\prod_{i=1}^n'], ['int', '\\int_{‸a‸}^{b}', '\\int_a^b'], ['lim', '\\lim_{‸x \\to 0‸}', '\\lim_{x\\to 0}'],
  ['mathbb', '\\mathbb{‸R‸}', '\\mathbb{R}'], ['mathcal', '\\mathcal{‸L‸}', '\\mathcal{L}'], ['mathfrak', '\\mathfrak{‸g‸}', '\\mathfrak{g}'], ['mathbf', '\\mathbf{‸v‸}', '\\mathbf{v}'], ['boldsymbol', '\\boldsymbol{‸\\alpha‸}', '\\boldsymbol{\\alpha}'], ['mathrm', '\\mathrm{‸d‸}', '\\mathrm{d}'], ['mathsf', '\\mathsf{‸A‸}', '\\mathsf{A}'], ['operatorname', '\\operatorname{‸tr‸}', '\\operatorname{tr}'],
  ['hat', '\\hat{‸x‸}', '\\hat{x}'], ['bar', '\\bar{‸x‸}', '\\bar{x}'], ['vec', '\\vec{‸v‸}', '\\vec{v}'], ['dot', '\\dot{‸x‸}', '\\dot{x}'], ['ddot', '\\ddot{‸x‸}', '\\ddot{x}'], ['tilde', '\\tilde{‸x‸}', '\\tilde{x}'], ['widehat', '\\widehat{‸AB‸}', '\\widehat{AB}'], ['overline', '\\overline{‸AB‸}', '\\overline{AB}'],
  ['overbrace', '\\overbrace{‸a+b‸}^{n}', '\\overbrace{a+b}^{n}'], ['underbrace', '\\underbrace{‸a+b‸}_{n}', '\\underbrace{a+b}_{n}'], ['xrightarrow', '\\xrightarrow{‸f‸}', '\\xrightarrow{f}'],
  ['left(', '\\left( ‸‸ \\right)', '\\left(\\tfrac{a}{b}\\right)'], ['left[', '\\left[ ‸‸ \\right]', '\\left[x\\right]'], ['left|', '\\left| ‸‸ \\right|', '\\left|x\\right|'], ['left\\{', '\\left\\{ ‸‸ \\right\\}', '\\left\\{x\\right\\}'],
  ['begin{pmatrix}', '\\begin{pmatrix} ‸a & b \\\\ c & d‸ \\end{pmatrix}', '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}'], ['begin{bmatrix}', '\\begin{bmatrix} ‸a & b \\\\ c & d‸ \\end{bmatrix}', '\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}'], ['begin{cases}', '\\begin{cases} ‸1‸ & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}', '\\begin{cases}1&x>0\\\\0&x\\le0\\end{cases}'],
  ['begin{aligned}', '\\begin{aligned} ‸a &= b‸ \\\\ &= c \\end{aligned}', '\\begin{aligned}a&=b\\\\&=c\\end{aligned}'],
  ['text', '\\text{‸ if ‸}', '\\text{text}'], ['quad', '\\quad', 'a\\quad b'], ['qquad', '\\qquad', 'a\\qquad b'],
  ['tag', '\\tag{‸*‸}', '\\text{tag}'], ['nonumber', '\\nonumber', '\\text{no number}'], ['notag', '\\notag', '\\text{no number}'],
  ...G.map(g => [g, '\\' + g, '\\' + g]), ...SYM.map(g => [g, '\\' + g, '\\' + g])
].map(([k, s, p, t]) => ({ k, s, p, t: t === 't' }));

/* GUIDE rows: [what, Galley syntax, LaTeX syntax]. */
const GUIDE = [
  ['Section', '# Introduction {#sec:intro}', '\\section{Introduction}\\label{sec:intro}'],
  ['Subsection, subsubsection', '## Method\n### Details', '\\subsection{Method}\n\\subsubsection{Details}'],
  ['Unnumbered heading', '# Preface {-}', '\\section*{Preface}'],
  ['Run-in heading', '##### Note.\nText continues here.', '\\paragraph{Note.} Text continues here.'],
  ['Appendix (A, B, …)', '', '\\appendix\n\\section{Proofs}'],
  ['Bold, italic', '**bold**, *italic*', '\\textbf{bold}, \\emph{italic}'],
  ['Strike, highlight', '~~struck~~, ==marked==', '\\sout{struck}, \\hl{marked}'],
  ['Superscript, subscript text', '2^nd^, H~2~O', '2\\textsuperscript{nd}, H\\textsubscript{2}O'],
  ['Small caps, code', '`code`', '\\textsc{Name}, \\texttt{code}, \\verb|a_b|'],
  ['Colour', '', '\\textcolor{red}{urgent}, \\colorbox{yellow}{note}'],
  ['Accents and symbols', 'café, naïve, §, …', 'caf\\\'e, na\\"{\\i}ve, \\S, \\ldots, \\copyright, \\textdegree'],
  ['Link', '[Galley](https://example.com), <https://example.com>', '\\href{https://example.com}{Galley}, \\url{https://example.com}'],
  ['Link to a heading or label', '[see the method](#sec:method)', '\\hyperref[sec:method]{see the method}'],
  ['Line break, no indent', 'end of line\\\\', '\\\\, \\noindent'],
  ['Inline math', '$e^{i\\pi} + 1 = 0$', '\\(e^{i\\pi} + 1 = 0\\)'],
  ['Numbered equation', '$$\nF = ma\n$$ {#eq:newton}', '\\begin{equation}\\label{eq:newton}\nF = ma\n\\end{equation}'],
  ['Equation with your own tag', '$$\nx = y \\tag{*}\n$$', '\\begin{equation*}\nx = y \\tag{*}\n\\end{equation*}'],
  ['Aligned equations (a number per row)', '', '\\begin{align}\na &= b \\label{eq:a} \\\\\n  &= c \\nonumber\n\\end{align}'],
  ['Theorem, lemma, proposition, claim', '::: theorem Pythagoras {#thm:py}\nStatement.\n:::', '\\begin{theorem}[Pythagoras]\\label{thm:py}\nStatement.\n\\end{theorem}'],
  ['Definition, example, remark, notation', '::: definition Group\nA set with …\n:::', '\\begin{definition}[Group] … \\end{definition}'],
  ['Problem, exercise, question, solution', '::: problem\nShow that …\n:::\n\n::: solution\n…\n:::', '\\begin{problem} … \\end{problem}'],
  ['Unnumbered theorem', '::: theorem* Name\n…\n:::', '\\begin{theorem*}[Name] … \\end{theorem*}'],
  ['Proof', '::: proof\nArgument.\n:::', '\\begin{proof} … \\end{proof}'],
  ['Callout box', '::: warning\nCareful.\n:::\n(note, tip, important, caution, box)', '> [!WARNING]\n> Careful.'],
  ['Centred text', '::: center\nText\n:::', '\\begin{center} … \\end{center}'],
  ['Cross-reference', '@sec:intro, @eq:newton, @fig:plot', '\\ref{sec:intro}, \\eqref{eq:newton}, \\cref{fig:a,fig:b}'],
  ['Footnote', 'Text.^[A note.]   or   Text.[^n]\n[^n]: A note.', '\\footnote{A note.}'],
  ['Citation', '[@knuth1984, p. 3], @knuth1984 says', '\\cite[p. 3]{knuth1984}, \\citet{knuth1984}'],
  ['Reference entry', '[@knuth1984]: D. Knuth. *Literate Programming*. 1984.', ''],
  ['BibTeX', '```bib\n@book{knuth1984, author={Knuth, Donald}, title={…}, year={1984}}\n```', '(paste @article{…} entries anywhere)'],
  ['Citation style', '---\ncitestyle: apa\n---\n(numeric, apa, mla, chicago, harvard, ieee or vancouver; [-@knuth1984] leaves out the author)', ''],
  ['Lists', '- item\n1. step\n- [ ] task', '\\begin{itemize} \\item … \\end{itemize}'],
  ['Lettered or labelled items', '', '\\begin{enumerate}[(a)] \\item … \\end{enumerate}\n\\item[(ii)] …'],
  ['Description list', 'Term\n: Meaning', '\\begin{description} \\item[Term] Meaning \\end{description}'],
  ['Table', 'Table: Caption {#tbl:id}\n\n| a | b |\n|:--|--:|\n| 1 | 2 |', '\\begin{tabular}{lr} a & b \\\\ 1 & 2 \\end{tabular}'],
  ['Plot', '```plot {#fig:id caption="…"}\ndomain: 0, 10\nsin(x)/x\n```', ''],
  ['Image', '![Caption](img:photo.png){#fig:id width=60%}', '(drop an image onto the editor)'],
  ['Contents, lists of figures and tables', '[toc]  [lof]  [lot]', '\\tableofcontents, \\listoffigures, \\listoftables'],
  ['Page break, space', '', '\\newpage, \\vspace{1em}, \\bigskip'],
  ['Macro', '', '\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand{\\norm}[1]{\\lVert #1 \\rVert}'],
  ['Comment', '% not printed', '% not printed'],
  ['Authors and affiliations', 'author: A. Author^1; B. Coauthor^1,2\naffiliation: 1=Dept. of Mathematics, MIT; 2=ETH Zürich\nemail: a@mit.edu; b@ethz.ch\nkeywords: catenary, variational calculus', ''],
  ['Document settings', '---\ntitle: …\nsubtitle: …\nauthor: A; B\nstyle: article | report | resume | letter\naccent: navy | oxblood | forest | slate | plum | ink | #RRGGBB\ncontact: email; phone; city\nfont: classic | garamond | serif | sans\npaper: letter | a4\ncolumns: 1 | 2\nfontsize: 10pt | 11pt | 12pt\nmargins: tight | narrow | normal | wide\nspacing: single | 1.5 | double\npagenumbers: bottom | none\ntocdepth: 1 | 2 | 3\nnocite: *\ncitestyle: numeric | apa | mla | chicago | harvard | ieee | vancouver\nlang: en | fr | de | es | ja | ar | …\ndir: rtl | ltr\n---', '\\documentclass[11pt,twocolumn]{article}'],
  ['Document language', '---\nlang: fr\n---', '\\usepackage[french]{babel}'],
];

window.Galley = { BLANK, SAMPLE, $, esc, cap, todayStr, LANGS, LWORDS, langOf, langWords, debounce, store, FONTS, PAPER, SIZES, MARGINS, pageMargins, STYLES, ACCENTS, HEADSANS, contactItems, isTotalRow, tex, kcache, RX, MATHENV, THM, THMSTYLE, PROOFLIKE, CALLOUT, attrs, splitCells, parseDoc, parseBlocks, number, inl, normExpr, compile, parsePlot, plotSVG, makeCx, blockHTML, blocksHTML, authorsOf, authorBlock, render, settings, texEsc, tinl, toLatex, highlight, inlHL, SNIPS, ICONS, CMDS, GUIDE, G, SYM, parseBib, accentsToUnicode, normSrc, dict, own,
  setImageResolver: f => { imageURL = f; },
  /* optional: f(stem) → URL for \includegraphics{name} written without an extension */
  setLooseImageResolver: f => { looseImage = f; },
  domId, bibId, CITESTYLES, citeStyleOf, formatRef, formatCite, refList, refKeys };
})();
