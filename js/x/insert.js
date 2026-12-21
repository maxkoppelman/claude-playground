/* Galley feature module: insert (see window.GalleyApp in js/app.js).
   Visual inserters for people who don't know LaTeX: a symbol picker, a table builder and a matrix builder. */
(() => {
'use strict';
const A = window.GalleyApp, G = window.Galley;
if (!A || !G) return;
const { esc, store } = G;
const ta = A.ta;
const SHORT = A.IS_MAC ? '⌘⇧X' : 'Ctrl+Shift+X';
const RECENT_KEY = 'galley.symbols.recent';

/* ───────────── symbols ─────────────
   Each item: g glyph shown (null: render the math with KaTeX), n name, m LaTeX in math, t text to insert in
   running text (null: math only, inserted as $m$), mt the math to wrap in $…$ from text when it differs from m,
   k extra search words, xe true when pdflatex can't set the character (the LaTeX export prints ? for it). */
const GROUPS = [];
const group = (id, title, items) => GROUPS.push({ id, title, items });
// math-only: [glyph, command, name, keywords]
const M = rows => rows.map(([g, m, n, k = '', mt]) => ({ g, m, n, k, t: null, mt }));
// text characters: [char, name, keywords, math form (default \text{char}), text form (default the char)]
const T = rows => rows.map(([g, n, k = '', m, t, xe]) => ({ g, n, k, m: m || `\\text{${g}}`, t: t == null ? g : t, xe }));

group('greek', 'Greek lowercase', M([
  ['α', '\\alpha', 'alpha'], ['β', '\\beta', 'beta'], ['γ', '\\gamma', 'gamma'], ['δ', '\\delta', 'delta'],
  ['ϵ', '\\epsilon', 'epsilon'], ['ε', '\\varepsilon', 'epsilon, curly', 'varepsilon'], ['ζ', '\\zeta', 'zeta'], ['η', '\\eta', 'eta'],
  ['θ', '\\theta', 'theta'], ['ϑ', '\\vartheta', 'theta, curly', 'vartheta'], ['ι', '\\iota', 'iota'], ['κ', '\\kappa', 'kappa'],
  ['λ', '\\lambda', 'lambda', 'wavelength eigenvalue'], ['μ', '\\mu', 'mu', 'micro mean'], ['ν', '\\nu', 'nu', 'frequency'], ['ξ', '\\xi', 'xi'],
  ['π', '\\pi', 'pi'], [null, '\\varpi', 'pi, variant', 'varpi'], ['ρ', '\\rho', 'rho', 'density'], ['ϱ', '\\varrho', 'rho, curly', 'varrho'],
  ['σ', '\\sigma', 'sigma', 'standard deviation'], ['ς', '\\varsigma', 'sigma, final', 'varsigma'], ['τ', '\\tau', 'tau'], ['υ', '\\upsilon', 'upsilon'],
  ['ϕ', '\\phi', 'phi'], ['φ', '\\varphi', 'phi, curly', 'varphi'], ['χ', '\\chi', 'chi'], ['ψ', '\\psi', 'psi'], ['ω', '\\omega', 'omega', 'angular frequency'],
]));
group('Greek', 'Greek uppercase', M([
  ['Γ', '\\Gamma', 'Gamma, capital'], ['Δ', '\\Delta', 'Delta, capital', 'change difference'], ['Θ', '\\Theta', 'Theta, capital'],
  ['Λ', '\\Lambda', 'Lambda, capital'], ['Ξ', '\\Xi', 'Xi, capital'], ['Π', '\\Pi', 'Pi, capital'], ['Σ', '\\Sigma', 'Sigma, capital'],
  ['Υ', '\\Upsilon', 'Upsilon, capital'], ['Φ', '\\Phi', 'Phi, capital'], ['Ψ', '\\Psi', 'Psi, capital'], ['Ω', '\\Omega', 'Omega, capital', 'ohm'],
]));
group('ops', 'Operators and relations', M([
  ['×', '\\times', 'times', 'multiply multiplication cross'], ['÷', '\\div', 'divided by', 'division obelus'],
  ['±', '\\pm', 'plus or minus', 'plus minus'], ['∓', '\\mp', 'minus or plus'], ['·', '\\cdot', 'dot operator', 'centred dot multiply product'],
  ['∗', '\\ast', 'asterisk operator', 'star convolution'], ['∘', '\\circ', 'ring operator', 'compose composition'],
  ['≠', '\\neq', 'not equal', 'ne unequal'], ['≤', '\\leq', 'less than or equal', 'le'], ['≥', '\\geq', 'greater than or equal', 'ge'],
  ['≰', '\\nleq', 'not less than or equal'], ['≱', '\\ngeq', 'not greater than or equal'],
  ['≪', '\\ll', 'much less than'], ['≫', '\\gg', 'much greater than'], ['≈', '\\approx', 'approximately equal', 'about almost'],
  ['≡', '\\equiv', 'identical to', 'equivalent congruent modulo'], ['≅', '\\cong', 'congruent', 'isomorphic'],
  ['∼', '\\sim', 'similar', 'tilde distributed as'], ['≃', '\\simeq', 'asymptotically equal', 'similar equal'],
  ['∝', '\\propto', 'proportional to'], ['≐', '\\doteq', 'approaches the limit', 'dot equal'], ['≜', '\\triangleq', 'defined as', 'definition equal'],
  ['≺', '\\prec', 'precedes'], ['≻', '\\succ', 'succeeds'], ['⪯', '\\preceq', 'precedes or equal'], ['⪰', '\\succeq', 'succeeds or equal'],
  ['⊥', '\\perp', 'perpendicular', 'orthogonal'], ['∥', '\\parallel', 'parallel'], ['∣', '\\mid', 'divides', 'such that bar'],
  ['∤', '\\nmid', 'does not divide'], ['⊕', '\\oplus', 'circled plus', 'direct sum xor'], ['⊗', '\\otimes', 'circled times', 'tensor product'],
  ['⊙', '\\odot', 'circled dot'], ['⊢', '\\vdash', 'proves', 'turnstile'], ['⊨', '\\models', 'models', 'entails satisfies'],
]));
group('arrows', 'Arrows', M([
  ['→', '\\to', 'right arrow', 'to tends rightarrow'], ['←', '\\leftarrow', 'left arrow', 'gets'], ['↔', '\\leftrightarrow', 'left right arrow', 'both ways'],
  ['⇒', '\\Rightarrow', 'double right arrow', 'implies'], ['⇐', '\\Leftarrow', 'double left arrow', 'implied by'],
  ['⇔', '\\Leftrightarrow', 'double left right arrow', 'equivalent iff'], ['⟹', '\\implies', 'implies', 'long double right arrow'],
  ['⟸', '\\impliedby', 'implied by', 'long double left arrow'], ['⟺', '\\iff', 'if and only if', 'iff long double arrow equivalent'],
  ['⟶', '\\longrightarrow', 'long right arrow'], ['⟵', '\\longleftarrow', 'long left arrow'], ['↦', '\\mapsto', 'maps to', 'function'],
  ['⟼', '\\longmapsto', 'long maps to'], ['↑', '\\uparrow', 'up arrow'], ['↓', '\\downarrow', 'down arrow'], ['↕', '\\updownarrow', 'up down arrow'],
  ['⇑', '\\Uparrow', 'double up arrow'], ['⇓', '\\Downarrow', 'double down arrow'], ['↗', '\\nearrow', 'north-east arrow', 'up right diagonal'],
  ['↘', '\\searrow', 'south-east arrow', 'down right diagonal'], ['↙', '\\swarrow', 'south-west arrow', 'down left diagonal'],
  ['↖', '\\nwarrow', 'north-west arrow', 'up left diagonal'], ['↪', '\\hookrightarrow', 'hooked right arrow', 'injection inclusion embedding'],
  ['↠', '\\twoheadrightarrow', 'two-headed right arrow', 'surjection onto'], ['⇀', '\\rightharpoonup', 'right harpoon', 'vector'],
  ['⇌', '\\rightleftharpoons', 'equilibrium arrows', 'harpoons reversible reaction chemistry'], ['⇝', '\\leadsto', 'leads to', 'squiggly wavy arrow'],
  [null, '\\xrightarrow{‸f‸}', 'right arrow with a label', 'over above xrightarrow'],
]));
group('sets', 'Sets and logic', M([
  ['∈', '\\in', 'element of', 'in member belongs'], ['∉', '\\notin', 'not an element of', 'not in'], ['∋', '\\ni', 'contains as a member', 'owns'],
  ['⊂', '\\subset', 'subset'], ['⊆', '\\subseteq', 'subset or equal'], ['⊊', '\\subsetneq', 'proper subset', 'strict'],
  ['⊃', '\\supset', 'superset'], ['⊇', '\\supseteq', 'superset or equal'], ['∪', '\\cup', 'union', 'cup or'], ['∩', '\\cap', 'intersection', 'cap and'],
  ['∖', '\\setminus', 'set minus', 'difference backslash'], ['∅', '\\emptyset', 'empty set', 'null'], [null, '\\varnothing', 'empty set, round', 'null varnothing'],
  ['ℕ', '\\mathbb{N}', 'natural numbers', 'N blackboard bold'], ['ℤ', '\\mathbb{Z}', 'integers', 'Z blackboard bold'],
  ['ℚ', '\\mathbb{Q}', 'rational numbers', 'rationals Q blackboard bold'], ['ℝ', '\\mathbb{R}', 'real numbers', 'reals R blackboard bold'],
  ['ℂ', '\\mathbb{C}', 'complex numbers', 'C blackboard bold'], ['∀', '\\forall', 'for all', 'every each universal'],
  ['∃', '\\exists', 'there exists', 'some existential'], ['∄', '\\nexists', 'there does not exist'], ['¬', '\\neg', 'not', 'negation logical'],
  ['∧', '\\land', 'and', 'logical conjunction wedge'], ['∨', '\\lor', 'or', 'logical disjunction vee'], ['⊤', '\\top', 'true', 'top tee'],
  ['⊥', '\\bot', 'false', 'bottom contradiction'], ['∴', '\\therefore', 'therefore'], ['∵', '\\because', 'because'], ['ℵ', '\\aleph', 'aleph', 'cardinal'],
  [null, '\\{‸x‸ \\mid \\}', 'set-builder braces', 'set braces such that curly'],
]));
group('calc', 'Calculus and big operators', M([
  ['∑', '\\sum', 'sum', 'sigma summation'], [null, '\\sum_{‸i=1‸}^{n}', 'sum with limits', 'sigma summation'],
  ['∏', '\\prod', 'product', 'pi'], ['∫', '\\int', 'integral'], [null, '\\int_{‸a‸}^{b}', 'integral with limits', 'definite'],
  ['∬', '\\iint', 'double integral'], ['∭', '\\iiint', 'triple integral'], ['∮', '\\oint', 'contour integral', 'line closed'],
  ['∂', '\\partial', 'partial', 'derivative curly d'], ['∇', '\\nabla', 'nabla', 'del gradient'], ['∞', '\\infty', 'infinity'],
  [null, '\\lim_{‸x \\to a‸}', 'limit', 'lim tends'], [null, '\\frac{‸a‸}{b}', 'fraction', 'divide over numerator denominator'],
  [null, '\\frac{d}{d‸x‸}', 'derivative', 'd dx differentiate'], [null, '\\frac{\\partial}{\\partial ‸x‸}', 'partial derivative', 'differentiate'],
  [null, '\\sqrt{‸x‸}', 'square root', 'radical'], [null, '\\sqrt[‸n‸]{x}', 'nth root', 'cube root radical'],
  [null, '^{‸2‸}', 'superscript', 'power exponent squared', 'x^{‸2‸}'], [null, '_{‸i‸}', 'subscript', 'index', 'x_{‸i‸}'],
  [null, '\\binom{‸n‸}{k}', 'binomial coefficient', 'choose'], ['⋃', '\\bigcup', 'big union'], ['⋂', '\\bigcap', 'big intersection'],
  ['⨁', '\\bigoplus', 'big direct sum'], ['⨂', '\\bigotimes', 'big tensor product'], ['∐', '\\coprod', 'coproduct'],
  [null, '\\sin', 'sine', 'trig function'], [null, '\\cos', 'cosine', 'trig function'], [null, '\\tan', 'tangent', 'trig function'],
  [null, '\\log', 'logarithm', 'log function'], [null, '\\ln', 'natural logarithm', 'ln log function'], [null, '\\exp', 'exponential', 'function e'],
  [null, '\\max', 'maximum', 'function'], [null, '\\min', 'minimum', 'function'], [null, '\\det', 'determinant', 'function'],
]));
const LETTERS = [
  ['á', 'a acute'], ['à', 'a grave'], ['â', 'a circumflex'], ['ä', 'a umlaut'], ['ã', 'a tilde'], ['å', 'a ring'], ['ā', 'a macron'], ['ą', 'a ogonek'],
  ['æ', 'ae ligature'], ['ç', 'c cedilla'], ['ć', 'c acute'], ['č', 'c caron'], ['ď', 'd caron'], ['ð', 'eth'], ['é', 'e acute'], ['è', 'e grave'],
  ['ê', 'e circumflex'], ['ë', 'e umlaut'], ['ē', 'e macron'], ['ę', 'e ogonek'], ['ě', 'e caron'], ['ğ', 'g breve'], ['í', 'i acute'], ['ì', 'i grave'],
  ['î', 'i circumflex'], ['ï', 'i umlaut'], ['ı', 'dotless i'], ['ł', 'l stroke'], ['ñ', 'n tilde'], ['ń', 'n acute'], ['ň', 'n caron'], ['ó', 'o acute'],
  ['ò', 'o grave'], ['ô', 'o circumflex'], ['ö', 'o umlaut'], ['õ', 'o tilde'], ['ø', 'o slash'], ['ő', 'o double acute'], ['œ', 'oe ligature'],
  ['ř', 'r caron'], ['ś', 's acute'], ['š', 's caron'], ['ş', 's cedilla'], ['ș', 's comma'], ['ß', 'sharp s', 'eszett'], ['ť', 't caron'], ['ț', 't comma'],
  ['þ', 'thorn'], ['ú', 'u acute'], ['ù', 'u grave'], ['û', 'u circumflex'], ['ü', 'u umlaut'], ['ů', 'u ring'], ['ű', 'u double acute'], ['ý', 'y acute'],
  ['ÿ', 'y umlaut'], ['ź', 'z acute'], ['ż', 'z dot'], ['ž', 'z caron'],
];
const UPPER = LETTERS.map(([c, n]) => [c.toUpperCase(), 'capital ' + n]).filter(([c], k) => c.length === 1 && c !== LETTERS[k][0] && c !== 'I');
group('acc', 'Accents and letters', M([
  [null, '\\hat{‸a‸}', 'hat', 'circumflex accent'], [null, '\\bar{‸a‸}', 'bar', 'macron mean accent'], [null, '\\vec{‸a‸}', 'vector arrow', 'accent'],
  [null, '\\dot{‸a‸}', 'dot', 'time derivative accent'], [null, '\\ddot{‸a‸}', 'double dot', 'second derivative accent'],
  [null, '\\tilde{‸a‸}', 'tilde', 'accent'], [null, '\\acute{‸a‸}', 'acute', 'accent'], [null, '\\grave{‸a‸}', 'grave', 'accent'],
  [null, '\\breve{‸a‸}', 'breve', 'accent'], [null, '\\check{‸a‸}', 'caron', 'check hacek accent'],
  [null, '\\overline{‸ab‸}', 'overline', 'bar conjugate'], [null, '\\underline{‸ab‸}', 'underline'], [null, '\\widehat{‸ab‸}', 'wide hat'],
  [null, '\\widetilde{‸ab‸}', 'wide tilde'], [null, '\\overrightarrow{‸AB‸}', 'arrow over', 'vector segment'],
]).concat(T(LETTERS.concat(UPPER).map(([c, n, k]) => [c, n, (k || '') + ' letter diacritic']))));
group('typo', 'Punctuation and typography', T([
  ['—', 'em dash', 'dash long'], ['–', 'en dash', 'dash range'], ['…', 'ellipsis', 'dots three', '\\ldots'],
  ['«', 'left guillemet', 'angle quote french'], ['»', 'right guillemet', 'angle quote french'], ['‹', 'single left guillemet', 'angle quote'],
  ['›', 'single right guillemet', 'angle quote'], ['‘', 'left single quote', 'quotation mark'], ['’', 'right single quote', 'apostrophe quotation mark'],
  ['“', 'left double quote', 'quotation mark'], ['”', 'right double quote', 'quotation mark'], ['„', 'low double quote', 'german quotation mark'],
  ['‚', 'low single quote', 'quotation mark'], ['§', 'section sign', 'paragraph law', '\\S'], ['¶', 'pilcrow', 'paragraph sign', '\\P'],
  ['†', 'dagger', 'obelisk footnote', '\\dagger'], ['‡', 'double dagger', 'footnote', '\\ddagger'], ['©', 'copyright', 'c circle', '\\copyright'],
  ['®', 'registered trademark', 'r circle', '\\circledR'], ['™', 'trademark', 'tm'], ['°', 'degree', 'temperature angle', '^{\\circ}'],
  ['′', 'prime', 'minutes feet apostrophe', "'", "$'$"], ['″', 'double prime', 'seconds inches', "''", "$''$"],
  ['‰', 'per mille', 'per thousand'], ['•', 'bullet', 'dot', '\\bullet'], ['·', 'middle dot', 'interpunct', '\\cdot'],
  ['¡', 'inverted exclamation mark', 'spanish'], ['¿', 'inverted question mark', 'spanish'], ['№', 'numero sign', 'number'],
  ['&', 'ampersand', 'and', '\\&', '\\&'], ['%', 'percent sign', 'per cent', '\\%', '\\%'], ['#', 'number sign', 'hash pound', '\\#', '\\#'],
]));
group('cur', 'Currency', T([
  ['$', 'dollar', 'usd money', '\\$', '\\$'], ['¢', 'cent', 'money'], ['£', 'pound sterling', 'gbp money', '\\pounds'], ['¥', 'yen', 'yuan jpy cny money'],
  ['€', 'euro', 'eur money'], ['₹', 'rupee', 'indian inr money', null, null, true], ['₽', 'ruble', 'rouble rub money', null, null, true],
  ['₩', 'won', 'korean krw money', null, null, true], ['₺', 'lira', 'turkish try money', null, null, true], ['₪', 'shekel', 'israeli ils money', null, null, true],
  ['₫', 'dong', 'vietnamese money', null, null, true], ['₱', 'peso', 'philippine money', null, null, true], ['₴', 'hryvnia', 'ukrainian money', null, null, true],
  ['₦', 'naira', 'nigerian money', null, null, true], ['₿', 'bitcoin', 'btc crypto money', null, null, true], ['¤', 'currency sign', 'generic money'],
]));
group('misc', 'Fractions and more', T([
  ['½', 'one half', 'fraction', '\\tfrac{1}{2}'], ['¼', 'one quarter', 'fraction', '\\tfrac{1}{4}'], ['¾', 'three quarters', 'fraction', '\\tfrac{3}{4}'],
]).concat(M([
  ['⅓', '\\tfrac{1}{3}', 'one third', 'fraction'], ['⅔', '\\tfrac{2}{3}', 'two thirds', 'fraction'], ['⅕', '\\tfrac{1}{5}', 'one fifth', 'fraction'],
  ['⅛', '\\tfrac{1}{8}', 'one eighth', 'fraction'], ['✓', '\\checkmark', 'check mark', 'tick done yes'], ['★', '\\star', 'star', 'asterisk'],
  ['♠', '\\spadesuit', 'spade', 'cards suit'], ['♥', '\\heartsuit', 'heart', 'cards suit love'], ['♦', '\\diamondsuit', 'diamond', 'cards suit'],
  ['♣', '\\clubsuit', 'club', 'cards suit'], ['∎', '\\blacksquare', 'end of proof', 'qed tombstone square'], ['□', '\\square', 'square', 'box'],
  ['△', '\\triangle', 'triangle'], ['◇', '\\diamond', 'diamond operator'], ['∠', '\\angle', 'angle'], ['ℓ', '\\ell', 'script l', 'ell length'],
  ['ℏ', '\\hbar', 'h-bar', 'planck reduced'], ['ℜ', '\\Re', 'real part'], ['ℑ', '\\Im', 'imaginary part'], ['♯', '\\sharp', 'sharp', 'music'],
  ['♭', '\\flat', 'flat', 'music'], ['⋯', '\\cdots', 'centred dots', 'ellipsis horizontal'], ['⋮', '\\vdots', 'vertical dots', 'ellipsis'],
  ['⋱', '\\ddots', 'diagonal dots', 'ellipsis'], [null, '\\lvert ‸x‸ \\rvert', 'absolute value', 'modulus bars'],
  [null, '\\lVert ‸x‸ \\rVert', 'norm', 'double bars length'], [null, '\\lfloor ‸x‸ \\rfloor', 'floor', 'round down'],
  [null, '\\lceil ‸x‸ \\rceil', 'ceiling', 'round up'], [null, '\\langle ‸x‸ \\rangle', 'angle brackets', 'inner product bra ket'],
  [null, '\\left( ‸x‸ \\right)', 'parentheses that grow', 'brackets auto size left right'],
])));

const ALL = [];
GROUPS.forEach(gr => gr.items.forEach(it => { it.grp = gr.title; it.id = it.n + '|' + it.m; it.hay = `${it.n} ${it.k} ${it.m} ${it.g || ''} ${gr.title}`.toLowerCase(); ALL.push(it); }));
const BYID = new Map(ALL.map(it => [it.id, it]));

const strip = s => s.replace(/‸/g, '');
const glyphCache = new Map();
function glyphHTML(it) {
  if (it.g) return esc(it.g);
  if (glyphCache.has(it.id)) return glyphCache.get(it.id);
  const src = strip(it.mt || it.m);
  let h = esc(src);
  if (window.katex) try { h = katex.renderToString(src, { throwOnError: false, strict: false }); } catch (e) {}
  glyphCache.set(it.id, h); return h;
}
/** What inserting the item gives at the caret: math → the command, text → the character or $command$. */
function snippetFor(it, inMath, next = '') {
  if (inMath) {
    let s = it.m;
    // a command ending in a letter needs a space before a following letter or digit (\alpha x, not \alphax);
    // never before the closing $, which a space would stop from closing the math
    if (/\\[a-zA-Z]+$/.test(s) && (next === '' || next === '\n' || /[\w]/.test(next))) s += ' ';
    return s;
  }
  return it.t != null ? it.t : '$' + (it.mt || it.m) + '$';
}

let recent = [];
try { recent = JSON.parse(store.get(RECENT_KEY) || '[]').filter(id => BYID.has(id)); } catch (e) { recent = []; }
function remember(it) { recent = [it.id].concat(recent.filter(x => x !== it.id)).slice(0, 16); store.set(RECENT_KEY, JSON.stringify(recent)); }

/* ───────────── shared helpers ───────────── */
const STYLE = `
.xs .xs-top{padding:12px 20px 10px;border-bottom:1px solid var(--rule);flex:none}
.xs .xs-top .askin{width:100%}
.xs-ctx{margin:8px 0 0;font-size:12.5px;color:var(--mute);line-height:1.4}
.xs-body{padding-top:4px!important;min-height:min(46vh,420px)}
.xs-body h3,.xb h3{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin:14px 0 6px}
.xs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(46px,1fr));gap:4px}
.xs-c{min-height:46px;min-width:0;border:1px solid var(--rule);background:var(--pane);border-radius:8px;font:20px/1.1 KaTeX_Main,"Latin Modern Roman",Georgia,serif;color:var(--ink);display:grid;place-items:center;padding:2px;overflow:hidden;cursor:pointer}
.xs-c:hover{background:var(--soft);border-color:var(--line)}
.xs-c.on{background:var(--sel);border-color:color-mix(in srgb,var(--focus) 45%,var(--rule))}
.xs-c:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.xs-c .katex{font-size:.82em;white-space:nowrap}
.xs-info{flex:none;border-top:1px solid var(--rule);padding:10px 20px calc(10px + env(safe-area-inset-bottom,0px));display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;min-height:46px;font-size:13.5px}
.xs-info b{font-weight:600}
.xs-info code,.xb code{font:12.5px var(--mono);color:var(--mute);overflow-wrap:anywhere}
.xs-info .xe{color:var(--mute);font-size:12.5px}
.xs-info .xs-hint{margin-left:auto;color:var(--mute);font-size:12.5px}
.xb .set{grid-template-columns:96px minmax(0,1fr)}
.xb .set>label,.xb .set>.lab{font-size:14px;color:var(--mute)}
.xb .dims{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.xb .dims .askin{width:76px}
.xb .dims span{color:var(--mute)}
.xb .askin.wide{width:100%}
.xb .chk{display:flex;gap:8px;align-items:center;font-size:14px;color:var(--ink);min-height:var(--tap)}
.xb .chk input{width:18px;height:18px;margin:0;accent-color:var(--focus)}
.xb .pre{display:flex;align-items:center;min-width:0;border:1px solid var(--line);border-radius:9px;background:var(--pane)}
.xb .pre:focus-within{outline:2px solid var(--focus);outline-offset:-1px;border-color:transparent}
.xb .pre code{padding-left:12px;flex:none}
.xb .pre .askin{border:0;padding-left:2px;outline:none;min-width:0;flex:1}
.xb .seg{flex-wrap:wrap}
.xg{display:inline-grid;gap:3px;padding:6px;border-radius:9px;border:1px solid var(--rule);background:var(--soft);touch-action:manipulation;cursor:pointer}
.xg:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.xg i{display:block;width:24px;height:20px;border:1px solid var(--line);border-radius:3px;background:var(--pane)}
.xg i.on{background:var(--sel);border-color:var(--focus)}
.xg-size{font-size:13.5px;color:var(--mute);margin:6px 0 0;font-variant-numeric:tabular-nums}
.xb .out{max-height:180px;margin-top:16px;white-space:pre;overflow:auto}
.xb .xm-prev{margin-top:16px;min-height:64px;display:grid;place-items:center;border:1px solid var(--rule);border-radius:8px;background:var(--paper);color:#151515;padding:10px;overflow:auto;font-size:17px}
.xb .row.end{justify-content:flex-end}
/* the buttons stay at the foot of the sheet when the options and preview are taller than the window */
.xb>.row.end{position:sticky;bottom:-22px;z-index:1;background:var(--pane);margin:14px -20px -22px;padding:12px 20px 22px;border-top:1px solid var(--rule)}
@media (max-width:600px){.xb>.row.end{bottom:calc(-20px - env(safe-area-inset-bottom,0px));margin:14px -16px calc(-20px - env(safe-area-inset-bottom,0px));padding:12px 16px calc(20px + env(safe-area-inset-bottom,0px))}}
.xb .sethint{grid-column:2;margin:-8px 0 0;font-size:12.5px;color:var(--mute)}
/* a table whose header row is empty is set without one */
.page figure.tbl thead:not(:has(th:not(:empty))){display:none}
.page figure.tbl table:has(thead:not(:has(th:not(:empty)))) tbody tr:first-child td{border-top:.08em solid #000}
@media (hover:none),(max-width:600px){.xs-info .xs-hint{display:none}}
@media (max-width:480px){.xb .set{grid-template-columns:minmax(0,1fr);gap:6px 0}.xb .set>label,.xb .set>.lab{margin-top:8px}.xb .sethint{grid-column:1;margin:0}.xg i{width:22px;height:20px}}
@media (forced-colors:active){.xg i.on,.xs-c.on{background:Highlight;border-color:Highlight}}
`;
function addCSS() { if (document.getElementById('x-insert-css')) return; const s = document.createElement('style'); s.id = 'x-insert-css'; s.textContent = STYLE; document.head.appendChild(s); }
addCSS();

function makeSheet(id, title, inner, cls = '') {
  const d = document.createElement('div'); d.className = 'scrim'; d.id = id;
  d.innerHTML = `<div class="sheet ${cls}" role="dialog" aria-labelledby="${id}T"><header><h2 id="${id}T">${esc(title)}</h2><button type="button" class="x" data-close aria-label="Close">×</button></header>${inner}</div>`;
  d.addEventListener('mousedown', e => { if (e.target === d || e.target.closest('[data-close]')) { e.preventDefault(); A.closeSheets(); } });
  document.body.appendChild(d); return d;
}
/* The caret in the source when a sheet opened: inserting goes back there. */
let saved = null;
function rememberCaret() { saved = { a: ta.selectionStart, b: ta.selectionEnd }; return saved; }
function restoreCaret() {
  A.closeSheets(false);
  if (A.mode !== 'ed') return false;
  ta.focus({ preventScroll: true });
  const n = ta.value.length; if (saved) ta.setSelectionRange(Math.min(saved.a, n), Math.min(saved.b, n));
  return true;
}
const inDoc = () => A.mode === 'ed' && !!A.state.id;
function needDoc() { if (inDoc()) return true; A.toast('Open a document first.'); return false; }
const cleanLabel = (s, prefix) => String(s || '').trim().replace(new RegExp('^#?' + prefix + ':'), '').replace(/\s+/g, '-').replace(/[^\w.-]/g, '').replace(/^[-.]+|[-.]+$/g, '');
function uniqueLabel(prefix, base) {
  const v = ta.value; let name = base, n = 1;
  const taken = x => v.includes(`#${prefix}:${x}}`) || v.includes(`#${prefix}:${x} `) || v.includes(`\\label{${prefix}:${x}}`);
  while (taken(name)) name = `${base}-${++n}`;
  return name;
}
function segHTML(name, label, opts, val) {
  return `<div class="seg" role="radiogroup" aria-label="${esc(label)}" data-seg="${name}">${opts.map(([v, t, aria]) => `<button type="button" role="radio" data-v="${v}" aria-checked="${v === val}" aria-pressed="${v === val}"${aria ? ` aria-label="${esc(aria)}"` : ''} tabindex="${v === val ? 0 : -1}">${esc(t)}</button>`).join('')}</div>`;
}
/* radio-style segmented control: click or arrow keys choose; calls onPick(value) */
function wireSeg(root, onPick, onEnter) {
  root.querySelectorAll('[data-seg]').forEach(seg => {
    const set = b => { seg.querySelectorAll('button').forEach(x => { const on = x === b; x.setAttribute('aria-pressed', on); x.setAttribute('aria-checked', on); x.tabIndex = on ? 0 : -1; }); onPick(seg.dataset.seg, b.dataset.v); };
    seg.addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) set(b); });
    seg.addEventListener('keydown', e => {
      const bs = [...seg.querySelectorAll('button:not(:disabled)')]; const i = bs.indexOf(document.activeElement); if (i < 0) return;
      // Enter inserts, as it does from the text fields (Space still picks the option)
      if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); return; }
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
      e.preventDefault(); const b = bs[(i + d + bs.length) % bs.length]; b.focus(); set(b);
    });
  });
}
function setSeg(root, name, v) { root.querySelectorAll(`[data-seg="${name}"] button`).forEach(x => { const on = x.dataset.v === v; x.setAttribute('aria-pressed', on); x.setAttribute('aria-checked', on); x.tabIndex = on ? 0 : -1; }); }

/* Size picker: a grid of cells to hover or arrow through. o: {max:[rows, cols], get() -> [r, c], set(r, c), label} */
function sizePicker(el, sizeEl, o) {
  const [MR, MC] = o.max; let hover = null;
  el.style.gridTemplateColumns = `repeat(${MC}, auto)`;
  el.innerHTML = Array.from({ length: MR * MC }, (_, k) => `<i data-r="${Math.floor(k / MC) + 1}" data-c="${k % MC + 1}"></i>`).join('');
  el.tabIndex = 0; el.setAttribute('role', 'group');
  el.setAttribute('aria-label', `${o.label}. Use the arrow keys to choose up to ${MR} rows and ${MC} columns`);
  el.setAttribute('aria-describedby', sizeEl.id);
  const paint = () => {
    const [r, c] = hover || o.get();
    el.querySelectorAll('i').forEach(i => i.classList.toggle('on', +i.dataset.r <= r && +i.dataset.c <= c));
    sizeEl.textContent = `${r} ${r === 1 ? 'row' : 'rows'} × ${c} ${c === 1 ? 'column' : 'columns'}`;
  };
  el.addEventListener('mousemove', e => { const i = e.target.closest('i'); if (!i) return; const h = [+i.dataset.r, +i.dataset.c]; if (!hover || hover[0] !== h[0] || hover[1] !== h[1]) { hover = h; paint(); } });
  el.addEventListener('mouseleave', () => { hover = null; paint(); });
  el.addEventListener('click', e => { const i = e.target.closest('i'); if (!i) return; hover = null; o.set(+i.dataset.r, +i.dataset.c); });
  el.addEventListener('keydown', e => {
    let [r, c] = o.get();
    const k = e.key;
    if (k === 'ArrowRight') c++; else if (k === 'ArrowLeft') c--; else if (k === 'ArrowDown') r++; else if (k === 'ArrowUp') r--;
    else if (k === 'Home') c = 1; else if (k === 'End') c = MC; else if (k === 'PageUp') r = 1; else if (k === 'PageDown') r = MR;
    else if (k === 'Enter') { e.preventDefault(); o.enter && o.enter(); return; }
    else return;
    e.preventDefault(); o.set(Math.max(1, Math.min(MR, r)), Math.max(1, Math.min(MC, c)));
  });
  return paint;
}
const clampInt = (v, lo, hi, dflt) => { const n = parseInt(v, 10); return isNaN(n) ? dflt : Math.max(lo, Math.min(hi, n)); };

/* ───────────── symbol picker ───────────── */
let symS = null, symCtx = { inMath: false, next: '' }, symActive = null;
function buildSym() {
  symS = makeSheet('xSymS', 'Insert a symbol', `
    <div class="xs-top"><input id="xSymQ" class="askin" type="search" placeholder="Search, like alpha, euro or em dash" aria-label="Search symbols" aria-controls="xSymG" autocomplete="off" spellcheck="false" autocapitalize="off">
    <p class="xs-ctx" id="xSymCtx"></p></div>
    <div class="body xs-body" id="xSymG"></div>
    <div class="xs-info" id="xSymI" aria-hidden="true"></div>`, 'wide xs');
  const q = symS.querySelector('#xSymQ'), grid = symS.querySelector('#xSymG');
  q.addEventListener('input', drawSym);
  q.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { const b = grid.querySelector('.xs-c'); if (b) { e.preventDefault(); focusCell(b); } }
    if (e.key === 'Enter') { e.preventDefault(); const b = grid.querySelector('.xs-c'); if (b) pick(b.dataset.id, e.shiftKey); }
  });
  grid.addEventListener('click', e => { const b = e.target.closest('.xs-c'); if (b) pick(b.dataset.id, e.shiftKey); });
  grid.addEventListener('mouseover', e => { const b = e.target.closest('.xs-c'); if (b) info(b.dataset.id); });
  grid.addEventListener('focusin', e => { const b = e.target.closest('.xs-c'); if (b) { setActive(b); info(b.dataset.id); } });
  grid.addEventListener('keydown', e => {
    const b = e.target.closest('.xs-c'); if (!b) return;
    const cells = [...grid.querySelectorAll('.xs-c')]; const i = cells.indexOf(b);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); return pick(b.dataset.id, e.shiftKey); }
    let t = null;
    if (e.key === 'ArrowRight') t = cells[i + 1];
    else if (e.key === 'ArrowLeft') t = cells[i - 1];
    else if (e.key === 'Home') t = e.ctrlKey || e.metaKey ? cells[0] : rowOf(cells, b)[0];
    else if (e.key === 'End') t = e.ctrlKey || e.metaKey ? cells[cells.length - 1] : rowOf(cells, b).slice(-1)[0];
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp') t = vertical(cells, b, /Down/.test(e.key) ? 1 : -1, /Page/.test(e.key) ? 4 : 1);
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { q.focus(); return; } // typing searches
    else return;
    e.preventDefault();
    if (t) focusCell(t); else if (e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && i === 0)) q.focus();
  });
}
const top = el => el.getBoundingClientRect().top;
function rowOf(cells, b) { const y = top(b); return cells.filter(c => Math.abs(top(c) - y) < 4); }
function vertical(cells, b, dir, steps) {
  const r0 = b.getBoundingClientRect(), x = r0.left + r0.width / 2;
  let y = r0.top, target = null;
  for (let s = 0; s < steps; s++) {
    const rows = cells.map(c => top(c)).filter(t => dir > 0 ? t > y + 4 : t < y - 4);
    if (!rows.length) break;
    y = dir > 0 ? Math.min(...rows) : Math.max(...rows);
    target = y;
  }
  if (target == null) return null;
  let best = null, bd = Infinity;
  cells.forEach(c => { if (Math.abs(top(c) - target) >= 4) return; const r = c.getBoundingClientRect(); const d = Math.abs(r.left + r.width / 2 - x); if (d < bd) { bd = d; best = c; } });
  return best;
}
function setActive(b) {
  symS.querySelectorAll('.xs-c[tabindex="0"]').forEach(x => { if (x !== b) x.tabIndex = -1; });
  b.tabIndex = 0; symActive = b.dataset.id;
}
function focusCell(b) { setActive(b); b.focus(); b.scrollIntoView({ block: 'nearest' }); }
function info(id) {
  const it = BYID.get(id); const el = symS.querySelector('#xSymI'); if (!it) { el.innerHTML = ''; return; }
  const s = strip(snippetFor(it, symCtx.inMath, symCtx.next));
  el.innerHTML = `<b>${esc(cap1(it.n))}</b><span>Inserts <code>${esc(s.trim() || s)}</code></span>${it.xe ? '<span class="xe">LaTeX export needs XeLaTeX for this character</span>' : ''}<span class="xs-hint">Shift+Enter inserts and keeps this open</span>`;
}
const cap1 = s => s[0].toUpperCase() + s.slice(1);
function cellHTML(it) {
  const s = strip(snippetFor(it, symCtx.inMath, symCtx.next)).trim();
  return `<button type="button" class="xs-c" data-id="${esc(it.id)}" tabindex="-1" title="${esc(cap1(it.n))}: ${esc(s)}" aria-label="${esc(cap1(it.n))}">${glyphHTML(it)}</button>`;
}
function drawSym() {
  const grid = symS.querySelector('#xSymG'), raw = symS.querySelector('#xSymQ').value.trim().toLowerCase();
  const words = raw.split(/\s+/).filter(Boolean);
  let html = '';
  if (!words.length) {
    const rec = recent.map(id => BYID.get(id)).filter(Boolean);
    if (rec.length) html += sect('recent', 'Recently used', rec);
    GROUPS.forEach(gr => { html += sect(gr.id, gr.title, gr.items); });
  } else {
    // whole-name and name-start matches first, then anything containing every word
    const score = it => { const n = it.n.toLowerCase(); return n === raw || it.g === raw || strip(it.m) === raw || strip(it.m) === '\\' + raw ? 0 : n.startsWith(raw) ? 1 : 2; };
    // a word matches at the start of a word in the name or command (pi finds \pi and capital pi, not capital);
    // when that finds nothing, anywhere inside one (arrow finds \leftarrow)
    const starts = words.map(w => /^[\p{L}\p{N}]/u.test(w) ? new RegExp('(^|[^\\p{L}\\p{N}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u') : null);
    let found = ALL.filter(it => words.every((w, k) => starts[k] ? starts[k].test(it.hay) : it.hay.includes(w)));
    if (!found.length) found = ALL.filter(it => words.every(w => it.hay.includes(w)));
    const hits = found.map((it, k) => [score(it), k, it]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
    html = hits.length ? sect('res', `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`, hits) : `<p class="empty">No symbols match “${esc(raw)}”.</p>`;
  }
  grid.innerHTML = html;
  const first = (symActive && grid.querySelector(`.xs-c[data-id="${CSS.escape(symActive)}"]`)) || grid.querySelector('.xs-c');
  if (first) { first.tabIndex = 0; info(first.dataset.id); } else info('');
}
function sect(id, title, items) {
  return `<section aria-labelledby="xSymH-${id}"><h3 id="xSymH-${id}">${esc(title)}</h3><div class="xs-grid" role="group" aria-labelledby="xSymH-${id}">${items.map(cellHTML).join('')}</div></section>`;
}
function openSymbols() {
  if (!needDoc()) return;
  if (!symS) buildSym();
  const c = rememberCaret();
  symCtx = { inMath: !!A.inMathAt(c.a), next: ta.value.slice(c.b, c.b + 1) };
  symS.querySelector('#xSymCtx').textContent = symCtx.inMath
    ? 'The cursor is in math, so symbols go in as LaTeX commands.'
    : 'The cursor is in text: characters go in as they are, math symbols inside $…$.';
  symS.querySelector('#xSymQ').value = '';
  symActive = null;
  drawSym();
  A.openSheet('xSymS', '#xSymQ');
  symS.querySelector('#xSymG').scrollTop = 0;
}
function pick(id, keepOpen) {
  const it = BYID.get(id); if (!it) return;
  if (!restoreCaret()) return;
  const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value, sel = v.slice(a, b);
  const inMath = !!A.inMathAt(a);
  let s = snippetFor(it, inMath, v.slice(b, b + 1));
  // a selection goes into the placeholder (\hat{x}, \sqrt{x}); otherwise the placeholder is selected
  if (sel && !sel.includes('\n') && /‸[^‸]*‸/.test(s)) s = s.replace(/‸[^‸]*‸/, sel.replace(/\$/g, '')) + '‸‸';
  // keep $…$ from touching another $ (which would read as $$)
  if (!inMath && s.startsWith('$') && v[a - 1] === '$') s = ' ' + s;
  if (!inMath && s.endsWith('$') && v[b] === '$') s += ' ';
  A.insertSnippet(a, b, s);
  remember(it);
  if (keepOpen) { rememberCaret(); symCtx = { inMath: !!A.inMathAt(ta.selectionStart), next: ta.value.slice(ta.selectionEnd, ta.selectionEnd + 1) }; drawSym(); A.openSheet('xSymS', `.xs-c[data-id="${CSS.escape(id)}"]`); A.toast(`Inserted ${it.n}.`, 1400); }
}

/* ───────────── table builder ───────────── */
const TB = { rows: 3, cols: 3, header: true, align: 'left', cap: '', label: '' };
let tblS = null, tblPaint = null;
function tableSrc(o) {
  const al = { left: ':--', center: ':-:', right: '--:' };
  const aligns = Array.from({ length: o.cols }, (_, k) => o.align === 'num' ? (k ? al.right : al.left) : al[o.align]);
  const row = first => '|' + Array.from({ length: o.cols }, (_, k) => first && !k ? ' ‸‸ ' : '  ').join('|') + '|';
  const body = o.header ? o.rows - 1 : o.rows;
  const lines = [row(o.header), '|' + aligns.join('|') + '|'];
  for (let r = 0; r < body; r++) lines.push(row(!o.header && r === 0));
  const cap = o.cap.trim().replace(/\s*\n\s*/g, ' ');
  const lab = cap ? cleanLabel(o.label, 'tbl') : '';
  return (cap ? `Table: ${cap}${lab ? ` {#tbl:${lab}}` : ''}\n\n` : '') + lines.join('\n');
}
function buildTable() {
  tblS = makeSheet('xTblS', 'Insert a table', `<div class="body xb">
    <div class="xg" id="xTblG"></div><p class="xg-size" id="xTblZ" aria-live="polite"></p>
    <div class="set" style="margin-top:14px">
      <span class="lab" id="xTblDL">Size</span>
      <div class="dims" role="group" aria-labelledby="xTblDL"><input class="askin" id="xTblR" type="number" min="1" max="10" inputmode="numeric" aria-label="Rows"><span aria-hidden="true">rows ×</span><input class="askin" id="xTblC" type="number" min="1" max="8" inputmode="numeric" aria-label="Columns"><span aria-hidden="true">columns</span></div>
      <span class="lab">Header</span>
      <label class="chk"><input type="checkbox" id="xTblH"> First row is a header</label>
      <span class="lab" id="xTblAL">Align</span>
      ${segHTML('align', 'Column alignment', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['num', 'Numbers', 'First column left, the rest right, for numbers']], TB.align)}
      <label for="xTblCap">Caption</label>
      <input class="askin wide" id="xTblCap" type="text" placeholder="Optional" autocomplete="off">
      <label for="xTblL">Label</label>
      <div class="pre"><code aria-hidden="true">tbl:</code><input class="askin" id="xTblL" type="text" placeholder="name" autocomplete="off" spellcheck="false" autocapitalize="off" aria-describedby="xTblLH"></div>
      <p class="sethint" id="xTblLH"></p>
    </div>
    <pre class="out" id="xTblP" aria-label="Markup that will be inserted"></pre>
    <div class="row end"><button type="button" class="tb" data-close>Cancel</button><button type="button" class="tb pri" id="xTblGo">Insert table</button></div>
  </div>`);
  const $t = id => tblS.querySelector('#' + id);
  const sync = () => {
    $t('xTblR').value = TB.rows; $t('xTblC').value = TB.cols; $t('xTblH').checked = TB.header;
    const hasCap = !!$t('xTblCap').value.trim();
    $t('xTblL').disabled = !hasCap;
    const lab = cleanLabel($t('xTblL').value, 'tbl');
    $t('xTblLH').textContent = !hasCap ? 'Add a caption to number the table and give it a label.' : lab ? `Refer to it in the text with @tbl:${lab}.` : 'Optional. Name it to refer to it in the text, like @tbl:results.';
    $t('xTblP').textContent = strip(tableSrc(TB));
    tblPaint();
  };
  tblPaint = sizePicker($t('xTblG'), $t('xTblZ'), { max: [10, 8], label: 'Table size', get: () => [TB.rows, TB.cols], set: (r, c) => { TB.rows = r; TB.cols = c; sync(); }, enter: () => insertTable() });
  $t('xTblR').addEventListener('input', e => { TB.rows = clampInt(e.target.value, 1, 10, TB.rows); $t('xTblP').textContent = strip(tableSrc(TB)); tblPaint(); });
  $t('xTblC').addEventListener('input', e => { TB.cols = clampInt(e.target.value, 1, 8, TB.cols); $t('xTblP').textContent = strip(tableSrc(TB)); tblPaint(); });
  ['xTblR', 'xTblC'].forEach(id => $t(id).addEventListener('change', sync));
  $t('xTblH').addEventListener('change', e => { TB.header = e.target.checked; sync(); });
  $t('xTblCap').addEventListener('input', e => { TB.cap = e.target.value; sync(); });
  $t('xTblL').addEventListener('input', e => { TB.label = e.target.value; sync(); });
  wireSeg(tblS, (k, v) => { TB.align = v; sync(); }, () => insertTable());
  tblS.querySelectorAll('input.askin, #xTblH').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); insertTable(); } }));
  $t('xTblGo').addEventListener('click', insertTable);
  tblS._sync = sync;
}
function openTable() {
  if (!needDoc()) return;
  if (!tblS) buildTable();
  rememberCaret();
  TB.cap = ''; TB.label = '';
  tblS.querySelector('#xTblCap').value = ''; tblS.querySelector('#xTblL').value = '';
  setSeg(tblS, 'align', TB.align);
  tblS._sync();
  A.openSheet('xTblS', '#xTblG');
}
function insertTable() {
  const src = tableSrc(TB);
  if (!restoreCaret()) return;
  A.insertBlock(src);
}

/* ───────────── matrix builder ───────────── */
const MX = { rows: 2, cols: 2, br: 'pmatrix', place: 'display', fill: 'letters', label: '' };
const BRACKETS = [['pmatrix', '( )', 'Parentheses'], ['bmatrix', '[ ]', 'Square brackets'], ['vmatrix', '| |', 'Bars, for a determinant'], ['Vmatrix', '‖ ‖', 'Double bars, for a norm'], ['matrix', 'None', 'No brackets']];
let mxS = null, mxPaint = null, mxInMath = false, mxInline = false;
function matrixTex(o, oneLine) {
  const big = o.rows > 9 || o.cols > 9;
  const cell = (i, j) => o.fill === 'letters' ? `a_{${i + 1}${big ? ',' : ''}${j + 1}}` : o.fill === 'zeros' ? '0' : o.fill === 'identity' ? (i === j ? '1' : '0') : '';
  const rows = Array.from({ length: o.rows }, (_, i) => Array.from({ length: o.cols }, (_, j) => {
    const c = cell(i, j); return i || j ? c : `‸${c}‸`;
  }).join(' & '));
  return oneLine ? `\\begin{${o.br}} ${rows.join(' \\\\ ')} \\end{${o.br}}` : `\\begin{${o.br}}\n  ${rows.join(' \\\\\n  ')}\n\\end{${o.br}}`;
}
function matrixLabel() { return cleanLabel(MX.label, 'eq') || uniqueLabel('eq', 'matrix'); }
function matrixSrc() {
  if (mxInMath) return matrixTex(MX, mxInline);
  if (MX.place === 'inline') return `$${matrixTex(MX, true)}$`;
  const env = matrixTex(MX, false);
  return MX.place === 'numbered' ? `$$\n${env}\n$$ {#eq:${matrixLabel()}}` : `$$\n${env}\n$$`;
}
function buildMatrix() {
  mxS = makeSheet('xMxS', 'Insert a matrix', `<div class="body xb">
    <div class="xg" id="xMxG"></div><p class="xg-size" id="xMxZ" aria-live="polite"></p>
    <div class="set" style="margin-top:14px">
      <span class="lab" id="xMxDL">Size</span>
      <div class="dims" role="group" aria-labelledby="xMxDL"><input class="askin" id="xMxR" type="number" min="1" max="12" inputmode="numeric" aria-label="Rows"><span aria-hidden="true">rows ×</span><input class="askin" id="xMxC" type="number" min="1" max="12" inputmode="numeric" aria-label="Columns"><span aria-hidden="true">columns</span></div>
      <span class="lab">Brackets</span>
      ${segHTML('br', 'Brackets', BRACKETS.map(([v, t, a]) => [v, t, a]), MX.br)}
      <span class="lab">Entries</span>
      ${segHTML('fill', 'Entries', [['letters', 'a₁₁ a₁₂ …', 'Letters with indices'], ['blank', 'Blank'], ['zeros', 'Zeros'], ['identity', 'Identity']], MX.fill)}
      <span class="lab">Placement</span>
      ${segHTML('place', 'Placement', [['inline', 'In the line'], ['display', 'Own line'], ['numbered', 'Numbered']], MX.place)}
      <p class="sethint" id="xMxPH"></p>
      <label for="xMxL" class="xmx-lab">Label</label>
      <div class="pre xmx-lab"><code aria-hidden="true">eq:</code><input class="askin" id="xMxL" type="text" placeholder="matrix" autocomplete="off" spellcheck="false" autocapitalize="off" aria-describedby="xMxLH"></div>
      <p class="sethint xmx-lab" id="xMxLH"></p>
    </div>
    <div class="xm-prev" id="xMxV" aria-hidden="true"></div>
    <pre class="out" id="xMxP" aria-label="LaTeX that will be inserted"></pre>
    <div class="row end"><button type="button" class="tb" data-close>Cancel</button><button type="button" class="tb pri" id="xMxGo">Insert matrix</button></div>
  </div>`);
  const $m = id => mxS.querySelector('#' + id);
  const sync = () => {
    $m('xMxR').value = MX.rows; $m('xMxC').value = MX.cols;
    const showLab = !mxInMath && MX.place === 'numbered';
    mxS.querySelectorAll('.xmx-lab').forEach(x => { x.hidden = !showLab; x.style.display = showLab ? '' : 'none'; });
    mxS.querySelectorAll('[data-seg="place"] button').forEach(b => { b.disabled = mxInMath; });
    $m('xMxPH').textContent = mxInMath ? 'The cursor is in math, so the matrix goes into that equation.' : '';
    $m('xMxPH').style.display = mxInMath ? '' : 'none';
    $m('xMxLH').textContent = `Refer to it in the text with @eq:${matrixLabel()}.`;
    preview();
    mxPaint();
  };
  const preview = () => {
    const src = matrixSrc(); $m('xMxP').textContent = strip(src);
    const tex = strip(matrixTex(MX, true)).replace(/\{\}/g, '');
    if (window.katex) try { katex.render(tex || '\\,', $m('xMxV'), { displayMode: true, throwOnError: false }); } catch (e) { $m('xMxV').textContent = ''; }
  };
  mxPaint = sizePicker($m('xMxG'), $m('xMxZ'), { max: [8, 8], label: 'Matrix size', get: () => [Math.min(MX.rows, 8), Math.min(MX.cols, 8)], set: (r, c) => { MX.rows = r; MX.cols = c; sync(); }, enter: () => insertMatrix() });
  $m('xMxR').addEventListener('input', e => { MX.rows = clampInt(e.target.value, 1, 12, MX.rows); preview(); mxPaint(); });
  $m('xMxC').addEventListener('input', e => { MX.cols = clampInt(e.target.value, 1, 12, MX.cols); preview(); mxPaint(); });
  ['xMxR', 'xMxC'].forEach(id => $m(id).addEventListener('change', sync));
  $m('xMxL').addEventListener('input', e => { MX.label = e.target.value; sync(); });
  wireSeg(mxS, (k, v) => { MX[k] = v; sync(); }, () => insertMatrix());
  mxS.querySelectorAll('input.askin').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); insertMatrix(); } }));
  $m('xMxGo').addEventListener('click', insertMatrix);
  mxS._sync = sync;
}
function openMatrix() {
  if (!needDoc()) return;
  if (!mxS) buildMatrix();
  const c = rememberCaret();
  mxInMath = !!A.inMathAt(c.a);
  // inline math ($…$ on this line) takes the one-line form; a display block takes rows on their own lines
  const L = A.lineOf(c.a), line = ta.value.slice(A.posOfLine(L), c.a);
  mxInline = mxInMath && (line.replace(/\\\$/g, '').split('$').length - 1) % 2 === 1 && !/^\s*\$\$/.test(line);
  MX.label = ''; mxS.querySelector('#xMxL').value = '';
  ['br', 'fill', 'place'].forEach(k => setSeg(mxS, k, MX[k]));
  mxS._sync();
  A.openSheet('xMxS', '#xMxG');
}
function insertMatrix() {
  const src = matrixSrc();
  if (!restoreCaret()) return;
  const a = ta.selectionStart, b = ta.selectionEnd;
  if (mxInMath || MX.place === 'inline') {
    const v = ta.value; let s = src;
    if (!mxInMath && v[a - 1] === '$') s = ' ' + s;
    if (!mxInMath && v[b] === '$') s += ' ';
    A.insertSnippet(a, b, s);
  } else A.insertBlock(src);
}

/* ───────────── entry points ───────────── */
A.commands(({ inDoc: d }) => d ? [
  ['Insert a symbol…', 'Insert', openSymbols, SHORT, 'character special greek letter accent arrow emoji math dash quote currency euro unicode'],
  ['Insert a table…', 'Insert', openTable, '', 'grid rows columns tabular'],
  ['Insert a matrix…', 'Insert', openMatrix, '', 'pmatrix bmatrix determinant vector array brackets math'],
] : []);
// these rows stand in for the palette's plain "Insert table" and "Insert matrix" snippets
A.ownSnips = (A.ownSnips || []).concat(['Table', 'Matrix']);

// toolbar: a symbols button beside the math tools, and the Table button opens the builder
(function tools() {
  const T = A.TOOLS;
  if (!T.some(t => t[2] === 'Insert a symbol')) {
    let at = T.findIndex(t => t[2] === 'Numbered equation');
    if (at < 0) at = T.findIndex(t => t[2] === 'Inline math');
    const entry = ['', 'Ω', 'Insert a symbol', SHORT, openSymbols];
    if (at >= 0) T.splice(at + 1, 0, entry); else T.push(entry);
  }
  const tb = T.find(t => t[2] === 'Table'); if (tb) { tb[2] = 'Insert a table'; tb[4] = openTable; }
  try { A.drawTools(); } catch (e) { console.error(e); }
})();

// keyboard: Cmd+Shift+X (Ctrl+Shift+X) opens the symbol picker, or closes it
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || !e.shiftKey || e.altKey || !(A.IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
  if (e.code !== 'KeyX' && e.key.toLowerCase() !== 'x') return;
  if (symS && symS.classList.contains('show')) { e.preventDefault(); A.closeSheets(); return; }
  if (A.mode !== 'ed' || document.querySelector('.scrim.show')) return;
  e.preventDefault(); openSymbols();
});

window.GalleyInsert = { openSymbols, openTable, openMatrix, SYMBOLS: ALL };
})();
