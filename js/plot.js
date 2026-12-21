/* Galley plots: expression parser, SVG preview and pgfplots export.
   Exposes window.GalleyPlot. Loaded before core.js.

   A plot block body is a list of lines:
     domain: -2pi, 2pi          (also "x:"; values may be expressions without x)
     range: -1.5, 1.5           (also "y:"; clips the view; otherwise it is automatic)
     xlabel: time t (s)         ylabel: …        title: …
     samples: 300               (2–2000; default 200, used by preview and export alike)
     points: (0,1) (1,2.1)      (a data series drawn as marks; "points Name: …" puts it in the legend)
     sine(x) = sin(x)           (a named curve goes in the legend; "Two words"(x) = … also works)
     y = x^2   or just   x^2   (an unnamed curve)
     % a comment

   Expressions are tokenized and parsed (Pratt parser) into an AST. The same AST
   is turned into a JS closure tree for the preview (user text never reaches
   new Function or eval) and into a pgfmath string for the LaTeX export, so the
   two always agree. */
(() => {
'use strict';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ───────────── function table ─────────────
   n: number of arguments (-1 = one or more). js: implementation. pgf: pgfmath name,
   or tex(args) when the function is written out in basic pgfmath (sec, cot, log2 and
   sign are not available in every pgf/FPU version; min and max are nested pairwise).
   log is the natural logarithm, like ln (pgfmath has no "log"). */
const FUNCS = {
  sin:{n:1, js:Math.sin}, cos:{n:1, js:Math.cos}, tan:{n:1, js:Math.tan},
  sec:{n:1, js:x => 1 / Math.cos(x), tex:a => `1/cos(${a[0]})`}, csc:{n:1, js:x => 1 / Math.sin(x), tex:a => `1/sin(${a[0]})`},
  cot:{n:1, js:x => 1 / Math.tan(x), tex:a => `cos(${a[0]})/sin(${a[0]})`},
  asin:{n:1, js:Math.asin}, acos:{n:1, js:Math.acos}, atan:{n:1, js:Math.atan},
  arcsin:{n:1, js:Math.asin, pgf:'asin'}, arccos:{n:1, js:Math.acos, pgf:'acos'}, arctan:{n:1, js:Math.atan, pgf:'atan'},
  sinh:{n:1, js:Math.sinh}, cosh:{n:1, js:Math.cosh}, tanh:{n:1, js:Math.tanh},
  exp:{n:1, js:Math.exp}, ln:{n:1, js:Math.log}, log:{n:1, js:Math.log, pgf:'ln'},
  log10:{n:1, js:Math.log10}, log2:{n:1, js:Math.log2, tex:a => `ln(${a[0]})/ln(2)`},
  sqrt:{n:1, js:Math.sqrt}, abs:{n:1, js:Math.abs}, floor:{n:1, js:Math.floor}, ceil:{n:1, js:Math.ceil},
  round:{n:1, js:Math.round}, sign:{n:1, js:Math.sign, tex:a => `((${a[0]})>0)-((${a[0]})<0)`},
  min:{n:-1, js:Math.min, tex:a => a.reduceRight((r, v) => `min(${v}, ${r})`)},
  max:{n:-1, js:Math.max, tex:a => a.reduceRight((r, v) => `max(${v}, ${r})`)}, pow:{n:2, js:Math.pow},
};
// FN kept for compatibility (name → 1): other modules use it to recognise function names.
const FN = Object.fromEntries(Object.keys(FUNCS).map(k => [k, 1]));
const CONSTS = { pi: Math.PI, e: Math.E };
// Every word the tokenizer can recognise, longest first so "sinh" beats "sin" and "exp" beats "e".
const WORDS = [...Object.keys(FUNCS), ...Object.keys(CONSTS), 'x'].sort((a, b) => b.length - a.length);

/* ───────────── tokenizer ───────────── */
// Unicode conveniences people paste in from other places.
function normText(s) {
  return String(s).replace(/π/g, ' pi ').replace(/[·×⋅∙]/g, '*').replace(/[−–—]/g, '-').replace(/÷/g, '/')
    .replace(/²/g, '^2').replace(/³/g, '^3').replace(/√/g, ' sqrt ').replace(/\*\*/g, '^');
}
function tokenize(src) {
  const s = normText(src), toks = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    // Numbers: 12, 1.5, .5, 1e-3, 2.5E+4. A bare "e" after digits ("2e") is Euler's number, not an exponent.
    if ((m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i)))) {
      toks.push({ t:'num', v: parseFloat(m[0]), s: m[0] }); i += m[0].length;
      // "1.5.3" or "2..3" is a typo, not the product 1.5·0.3.
      if (s[i] === '.') throw new Error(`A number has a second decimal point: “${m[0]}.”`);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      // A word with trailing digits is taken whole only if it is a known name (log10, log2);
      // otherwise the digits are a separate number ("x2" = x·2).
      const wd = /^[A-Za-z_]+\d*/.exec(s.slice(i))[0].toLowerCase();
      if (has(FUNCS, wd)) { toks.push({ t:'name', v: wd }); i += wd.length; continue; }
      const run = /^[A-Za-z_]+/.exec(s.slice(i))[0];
      splitWord(run.toLowerCase(), run).forEach(w => toks.push({ t:'name', v: w }));
      i += run.length; continue;
    }
    if ('+-*/^(),|'.includes(c)) { toks.push({ t: c }); i++; continue; }
    throw new Error(`Unexpected character “${c}”`);
  }
  toks.push({ t:'end' });
  return toks;
}
// Split a run of letters into known names: "pix" → pi x, "sinx" → sin x, "xe" → x e.
function splitWord(w, orig) {
  const out = []; let i = 0;
  while (i < w.length) {
    const hit = WORDS.find(k => w.startsWith(k, i));
    if (!hit) {
      const hint = /^[a-z]$/.test(orig) ? ' (the variable is x)' : '';
      throw new Error(`Unknown name “${orig}”${hint}`);
    }
    out.push(hit); i += hit.length;
  }
  return out;
}

/* ───────────── Pratt parser ─────────────
   AST nodes: {t:'num', v} {t:'x'} {t:'const', name} {t:'neg', a} {t:'bin', op, a, b} {t:'call', fn, args:[]}
   Binding powers: + − 10, × ÷ and implicit products 20, unary minus 30, ^ 40 (right-associative),
   so -x^2 = -(x^2), 2^-x = 2^(-x), 2x^2 = 2·(x^2), x^2x = (x^2)·x. */
const BP = { '+':10, '-':10, '*':20, '/':20, '^':40 };
function parseExpr(src) {
  const toks = tokenize(src); let p = 0, absDepth = 0;
  const peek = () => toks[p], next = () => toks[p++];
  const isFn = t => t.t === 'name' && has(FUNCS, t.v);
  // Can this token begin an operand? Used to detect implicit multiplication.
  // Inside |…| a bar in operator position closes the bars instead.
  const startsOperand = t => t.t === 'num' || t.t === 'name' || t.t === '(' || (t.t === '|' && absDepth === 0);
  const what = t => t.t === 'end' ? 'the end' : `“${t.t === 'num' ? t.s : t.t === 'name' ? t.v : t.t}”`;

  // bare: parsing the argument of a function written without parentheses ("sin 2x").
  // There implicit products continue the argument, but an explicit operator or another
  // function name ends it, so "sin x cos x" = sin(x)·cos(x) and "sin x / 2" = sin(x)/2.
  function expr(rbp, bare) {
    let left = prefix();
    for (;;) {
      const t = peek();
      if (BP[t.t] !== undefined) {
        const bp = BP[t.t]; if (bp <= rbp) break;
        next();
        if (t.t === '^') {
          const r = expr(bp - 1, false); // right-associative
          left = { t:'bin', op:'^', a:left, b:r };
        } else left = { t:'bin', op:t.t, a:left, b:expr(bp, false) };
        continue;
      }
      if (startsOperand(t)) {
        if (bare && isFn(t)) break;
        const bp = bare ? 25 : 20; if (bp <= rbp) break;
        left = { t:'bin', op:'*', a:left, b:expr(bp, bare) };
        continue;
      }
      break;
    }
    return left;
  }
  function prefix() {
    const t = next();
    if (t.t === 'num') return { t:'num', v:t.v };
    if (t.t === '-') return { t:'neg', a: expr(30, false) };
    if (t.t === '+') return expr(30, false);
    if (t.t === '(') { const e = expr(0, false); expect(')', 'Missing closing parenthesis'); return e; }
    if (t.t === '|') { absDepth++; const e = expr(0, false); expect('|', 'Missing closing bar |'); absDepth--; return { t:'call', fn:'abs', args:[e] }; }
    if (t.t === 'name') {
      if (t.v === 'x') return { t:'x' };
      if (has(CONSTS, t.v)) return { t:'const', name:t.v };
      const F = FUNCS[t.v];
      // sin^2(x) = (sin x)^2
      let power = null;
      if (peek().t === '^') { next(); power = expr(39, false); }
      let args;
      if (peek().t === '(') {
        next(); args = [];
        if (peek().t !== ')') { args.push(expr(0, false)); while (peek().t === ',') { next(); args.push(expr(0, false)); } }
        expect(')', `Missing closing parenthesis after ${t.v}(`);
      } else {
        if (!startsOperand(peek()) && peek().t !== '-' && peek().t !== '+') throw new Error(`${t.v} needs an argument, as in ${t.v}(x)`);
        args = [expr(20, true)];
      }
      if (F.n > 0 && args.length !== F.n) throw new Error(`${t.v} takes ${F.n === 1 ? 'one value' : F.n + ' values'}, not ${args.length}`);
      if (F.n < 0 && !args.length) throw new Error(`${t.v} needs at least one value`);
      const call = { t:'call', fn:t.v, args };
      return power ? { t:'bin', op:'^', a:call, b:power } : call;
    }
    if (t.t === 'end') throw new Error('The expression is incomplete');
    throw new Error(`Unexpected ${what(t)}`);
  }
  function expect(tt, msg) { if (peek().t !== tt) throw new Error(peek().t === 'end' ? msg : `${msg}; found ${what(peek())}`); next(); }

  if (peek().t === 'end') throw new Error('Empty expression');
  let ast;
  try { ast = expr(0, false); }
  catch (e) { if (e instanceof RangeError) throw new Error('The expression is nested too deeply'); throw e; }
  if (peek().t !== 'end') throw new Error(peek().t === ')' ? 'Unmatched closing parenthesis' : `Unexpected ${what(peek())}`);
  return ast;
}

const usesX = n => n.t === 'x' || (n.a && usesX(n.a)) || (n.b && usesX(n.b)) || (n.args ? n.args.some(usesX) : false);

/* ───────────── evaluator: AST → closure tree (no eval) ───────────── */
function build(n) {
  if (!usesX(n)) { const v = evalConst(n); return () => v; } // fold constant subtrees once
  return buildRaw(n);
}
function evalConst(n) { return buildRaw(n)(0); }
function buildRaw(n) {
  switch (n.t) {
    case 'num': { const v = n.v; return () => v; }
    case 'x': return x => x;
    case 'const': { const v = CONSTS[n.name]; return () => v; }
    case 'neg': { const a = build(n.a); return x => -a(x); }
    case 'bin': {
      if (n.op === '^' && n.a.t === 'const' && n.a.name === 'e') { const b = build(n.b); return x => Math.exp(b(x)); }
      const a = build(n.a), b = build(n.b);
      switch (n.op) {
        case '+': return x => a(x) + b(x);
        case '-': return x => a(x) - b(x);
        case '*': return x => a(x) * b(x);
        case '/': return x => a(x) / b(x);
        default:  return x => Math.pow(a(x), b(x));
      }
    }
    case 'call': {
      const f = FUNCS[n.fn].js, as = n.args.map(build);
      if (as.length === 1) { const a = as[0]; return x => f(a(x)); }
      if (as.length === 2) { const a = as[0], b = as[1]; return x => f(a(x), b(x)); }
      return x => f(...as.map(g => g(x)));
    }
  }
  throw new Error('Bad expression');
}

/* ───────────── AST → pgfmath ─────────────
   Parenthesised generously: pgfmath gives unary minus a higher precedence than ^
   (so "-x^2" would be +x²), hence -(x^2), and a negation as a right operand is
   bracketed (2*(-x)). Very large or small numbers become (m*10^(k)), which every
   pgfmath version parses. */
const PREC = n => n.t === 'bin' ? BP[n.op] : n.t === 'neg' ? 30 : 99;
function pgfNum(v) {
  if (!isFinite(v)) return '0';
  const a = Math.abs(v);
  if (a === 0 || (a < 1e5 && a >= 1e-4)) return String(+v.toPrecision(15));
  const [m, k] = v.toExponential(12).split('e');
  return `(${+m}*10^(${+k}))`;
}
function toPgf(n) {
  const wrap = (c, need) => need ? `(${toPgf(c)})` : toPgf(c);
  switch (n.t) {
    case 'num': return pgfNum(n.v);
    case 'x': return 'x';
    case 'const': return n.name === 'pi' ? 'pi' : 'exp(1)';
    case 'neg': return '-' + wrap(n.a, PREC(n.a) < 99);
    case 'call': {
      const F = FUNCS[n.fn], as = n.args.map(toPgf);
      // Written-out forms are bracketed whole so they bind like a function call.
      if (F.tex) return `(${F.tex(as)})`;
      return `${F.pgf || n.fn}(${as.join(', ')})`;
    }
    case 'bin': {
      const p = BP[n.op];
      if (n.op === '^') {
        if (n.a.t === 'const' && n.a.name === 'e') return `exp(${toPgf(n.b)})`;
        return wrap(n.a, PREC(n.a) < 99) + '^' + wrap(n.b, PREC(n.b) < 99);
      }
      const left = wrap(n.a, PREC(n.a) < p);
      const right = wrap(n.b, PREC(n.b) < p || n.b.t === 'neg' || (PREC(n.b) === p && (n.op === '-' || n.op === '/')));
      return left + (n.op === '*' ? '*' : n.op) + right;
    }
  }
  return '0';
}

/* compile(expr) → { f(x), norm, pgf, ast, usesX }. norm is the canonical (pgfmath) text. */
function compile(e) {
  const ast = parseExpr(e), f = build(ast), pgf = toPgf(ast);
  return { f, norm: pgf, pgf, ast, usesX: usesX(ast) };
}
function normExpr(e) { return toPgf(parseExpr(e)); }
// A number written as an expression (domain, range, data points). Throws if it uses x or is not finite.
function constValue(s) {
  const ast = parseExpr(s);
  if (usesX(ast)) throw new Error(`“${s.trim()}” must be a number, not depend on x`);
  const v = evalConst(ast);
  if (!isFinite(v)) throw new Error(`“${s.trim()}” is not a finite number`);
  return v;
}

/* ───────────── ticks ─────────────
   Nice 1–2–5 steps. Always terminates: at most 50 ticks, and degenerate input
   (NaN, infinite, empty span, a step below the floating-point resolution) returns [lo]. */
function niceTicks(lo, hi, want) {
  if (!isFinite(lo) || !isFinite(hi)) return [];
  if (lo > hi) [lo, hi] = [hi, lo];
  want = want > 0 ? want : 5;
  const span = hi - lo; if (!(span > 0)) return [lo];
  const raw = span / want, p = Math.pow(10, Math.floor(Math.log10(raw)));
  if (!isFinite(p) || p <= 0) return [lo];
  const r = raw / p, step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * p;
  if (!(step > 0) || lo + step === lo || hi + step === hi) return [lo];
  const out = [], i0 = Math.ceil(lo / step - 1e-9), i1 = Math.floor(hi / step + 1e-9);
  for (let i = i0; i <= i1 && out.length < 50; i++) out.push(+(i * step).toPrecision(12));
  return out.length ? out : [lo];
}

/* ───────────── block parsing ───────────── */
const DEFAULT_SAMPLES = 200;
// Split "a, b" / "a..b" / "a:b" at the top level (not inside parentheses).
function splitPair(s) {
  const parts = []; let depth = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++; else if (c === ')') depth--;
    if (depth === 0 && (c === ',' || c === ':' || (c === '.' && s[i + 1] === '.'))) {
      parts.push(cur); cur = '';
      while (s[i + 1] === '.') i++;
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  return parts.map(x => x.trim()).filter(x => x !== '');
}
function interval(v, what) {
  const parts = splitPair(v);
  if (parts.length !== 2) throw new Error(`${what} needs two numbers, as in “${what}: -5, 5”`);
  let [a, b] = parts.map(constValue);
  if (a > b) [a, b] = [b, a];
  if (!isFinite(b - a)) throw new Error(`The ${what} is too wide`);
  // pgfplots computes with about six significant digits, so a narrower interval would collapse in the export.
  if (!(b - a > Math.max(Math.abs(a), Math.abs(b)) * 1e-5)) throw new Error(`The ${what} is empty, or too narrow for numbers this large`);
  return [a, b];
}
// "(x, y) (x, y) …": pairs separated by spaces, commas or semicolons. A value may be
// an expression with its own parentheses, as in (sqrt(2), pi/4).
function parsePoints(v) {
  const pts = [], bad = 'Write points as (x, y) pairs, as in “points: (0, 1) (1, 2.5)”';
  let i = 0;
  while (i < v.length) {
    if (/[\s,;]/.test(v[i])) { i++; continue; }
    if (v[i] !== '(') throw new Error(bad);
    let depth = 0, j = i;
    for (; j < v.length; j++) { if (v[j] === '(') depth++; else if (v[j] === ')' && --depth === 0) break; }
    if (j >= v.length) throw new Error('A point is missing its closing parenthesis');
    const inner = v.slice(i + 1, j), parts = []; let d = 0, cur = '';
    for (const c of inner) { if (c === '(') d++; else if (c === ')') d--; if (c === ',' && d === 0) { parts.push(cur); cur = ''; } else cur += c; }
    parts.push(cur);
    if (parts.length !== 2) throw new Error(`“(${inner})” is not an (x, y) pair`);
    pts.push(parts.map(constValue));
    i = j + 1;
  }
  if (!pts.length) throw new Error('No points given; write them as (x, y) pairs');
  return pts;
}
const unquote = s => { s = s.trim(); return /^(["“]).*(["”])$/.test(s) && s.length > 1 ? s.slice(1, -1).trim() : s; };

/* parsePlot(b) → { dom, domSet, range, xl, yl, title, samples, curves:[{name,f,norm,pgf,src,line}],
   points:[{name,pts,line}], errors:[msg], errLines:[line], err } — never throws.
   A curve or setting that fails is left out and its message is in errors. */
function parsePlot(b) {
  const P = { dom:[-5, 5], domSet:false, range:null, xl:'', yl:'', title:'', samples:DEFAULT_SAMPLES,
              curves:[], points:[], errors:[], errLines:[], err:'' };
  const base = (b.line || 0) + 1;
  String(b.text || '').split('\n').forEach((l, k) => {
    const t = l.trim(); if (!t || t.startsWith('%')) return;
    const line = base + k; let m;
    try {
      if ((m = t.match(/^(?:domain|x)\s*:\s*(.*)$/i))) { P.dom = interval(m[1], 'domain'); P.domSet = true; return; }
      if ((m = t.match(/^(?:range|y)\s*:\s*(.*)$/i))) { P.range = interval(m[1], 'range'); return; }
      if ((m = t.match(/^xlabel\s*:\s*(.*)$/i))) { P.xl = unquote(m[1]); return; }
      if ((m = t.match(/^ylabel\s*:\s*(.*)$/i))) { P.yl = unquote(m[1]); return; }
      if ((m = t.match(/^title\s*:\s*(.*)$/i))) { P.title = unquote(m[1]); return; }
      if ((m = t.match(/^samples\s*:\s*(.*)$/i))) {
        const n = Math.round(constValue(m[1]));
        if (!(n >= 2 && n <= 2000)) throw new Error('samples must be between 2 and 2000');
        P.samples = n; return;
      }
      if ((m = t.match(/^points(?:\s+(.*?))?\s*:\s*(.*)$/i))) { P.points.push({ name: unquote(m[1] || ''), pts: parsePoints(m[2]), line }); return; }
      if ((m = t.match(/^([A-Za-z][\w ]*?)\s*:/)) && !/\(\s*x\s*\)\s*=/.test(t)) throw new Error(`Unknown setting “${m[1]}”. Use domain, range, xlabel, ylabel, title, samples or points`);
      // name(x) = expr, "Quoted name"(x) = expr, y = expr, or a bare expr.
      m = t.match(/^(?:["“]([^"”]*)["”]|([A-Za-z][\w '.\-]*?))\s*\(\s*x\s*\)\s*=\s*(.*)$/) || t.match(/^()()(?:y\s*=\s*)?(.*)$/);
      const name = (m[1] !== undefined && m[1] !== '' ? m[1] : m[2] || '').trim(), src = m[3];
      if (/=/.test(src)) throw new Error('Write a curve as “name(x) = …”, “y = …” or just the expression');
      const c = compile(src);
      P.curves.push({ name, f:c.f, norm:c.norm, pgf:c.pgf, src, line });
    } catch (e) {
      P.errors.push(`Plot: ${e.message} in “${t}”`); P.errLines.push(line);
    }
  });
  // With data and no domain, fit the domain to the data.
  if (!P.domSet && P.points.length) {
    const xs = P.points.flatMap(s => s.pts.map(p => p[0]));
    let a = Math.min(...xs), c = Math.max(...xs); const d = (c - a) * 0.05 || Math.max(1, Math.abs(a) * 0.05);
    P.dom = [a - d, c + d];
  }
  P.err = P.errors[0] || '';
  return P;
}

/* ───────────── sampling and view (shared by preview and export) ─────────────
   Samples every curve, finds discontinuities (poles of tan, 1/x …) and chooses the
   visible y-range. A pair of neighbouring samples is a jump when the value at their
   midpoint is not finite or lies well outside the two values while they differ by a
   lot: a continuous function stays roughly between them. */
function quantile(sorted, q) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))] : NaN; }
// Bisect [xa, xb] towards its steepest change. For a continuous function the change
// shrinks with the interval; across a pole or a step it does not. Returns the change
// left at the end and the largest |value| met (Infinity once a value is infinite).
function probe(ev, xa, ya, xb, yb) {
  let L = [xa, ya], R = [xb, yb], big = Math.max(Math.abs(ya), Math.abs(yb));
  for (let i = 0; i < 50; i++) {
    const xm = (L[0] + R[0]) / 2; if (!(xm > L[0] && xm < R[0])) break;
    const ym = ev(xm);
    if (Math.abs(ym) === Infinity) return { d: Infinity, big: Infinity };
    if (ym !== ym) return { d: Infinity, big }; // NaN: a gap in the domain, not a pole
    big = Math.max(big, Math.abs(ym));
    if (Math.abs(ym - L[1]) > Math.abs(R[1] - ym)) R = [xm, ym]; else L = [xm, ym];
  }
  return { d: Math.abs(R[1] - L[1]), big };
}
// Largest |f| on [a, b] by ternary search. |f| rises towards a pole from both sides
// (1/x², tan), so near one this climbs without bound; NaN counts as small.
function peak(ev, a, b) {
  const mag = x => { const y = Math.abs(ev(x)); return y === y ? y : -1; };
  let big = 0;
  for (let i = 0; i < 60; i++) {
    const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3; if (!(m1 > a && m2 < b && m1 < m2)) break;
    const f1 = mag(m1), f2 = mag(m2); big = Math.max(big, f1, f2);
    if (big === Infinity) break;
    if (f1 < f2) a = m1; else b = m2;
  }
  return big;
}
function sampleCurve(c, x0, x1, N) {
  const ev = x => { const y = c.f(x); return typeof y === 'number' ? y : NaN; };
  const pts = [];
  for (let k = 0; k <= N; k++) { const x = x0 + (x1 - x0) * k / N; pts.push([x, ev(x)]); }
  const fin = pts.map(p => p[1]).filter(isFinite).sort((a, b) => a - b);
  const q05 = quantile(fin, 0.05), q95 = quantile(fin, 0.95);
  const spread = (q95 - q05) || (fin[fin.length - 1] - fin[0]) || 1;
  // Typical size of the values; a jump that reaches far beyond it is a pole.
  const typical = Math.max(Math.abs(q05), Math.abs(q95)) + spread;
  const jumps = new Set(); let pole = false;
  for (let k = 0; k < N; k++) {
    const [xa, ya] = pts[k], [xb, yb] = pts[k + 1];
    if (k > 0 && Math.abs(ya) === Infinity) pole = true; // an infinity inside the domain
    if (!isFinite(ya) || !isFinite(yb)) continue;
    const d = Math.abs(yb - ya); if (d < spread * 0.25) continue;
    // A jump: the midpoint leaves the two values (an even pole like 1/x²), the change
    // does not shrink under bisection (a pole a sample landed right next to, where tan
    // gives ±1e16 and the midpoint test is fooled), or |f| climbs far beyond both ends
    // (an even pole next to a sample: 1/x² at x = 0.0005 is already 4e6).
    const ym = ev((xa + xb) / 2), tol = 0.1 * d;
    const out = !isFinite(ym) || ym > Math.max(ya, yb) + tol || ym < Math.min(ya, yb) - tol;
    const pr = probe(ev, xa, ya, xb, yb), big = Math.max(pr.big, peak(ev, xa, xb));
    if (out || pr.d > 0.5 * d || big > 4 * Math.max(Math.abs(ya), Math.abs(yb))) {
      jumps.add(k);
      if (Math.abs(ym) === Infinity || Math.max(big, isFinite(ym) ? Math.abs(ym) : 0) > 20 * typical) pole = true;
    }
  }
  // An infinity at an end of the domain (log x or 1/x from 0) only counts when the
  // values are heavy-tailed; otherwise log x on [0, 5] would lose its steep part.
  const endInf = [pts[0][1], pts[N][1]].some(y => Math.abs(y) === Infinity);
  const heavy = fin.length > 1 && fin[fin.length - 1] - fin[0] > 5 * spread;
  // singular = has a pole: the automatic view is trimmed and the export restricts y.
  // Plain steps (floor, sign) break the path but are not singular.
  return { pts, fin, jumps, singular: pole || (endInf && heavy), ev };
}
function frame(P) {
  const [x0, x1] = P.dom, N = P.samples || DEFAULT_SAMPLES;
  const series = P.curves.map(c => sampleCurve(c, x0, x1, N));
  let lo, hi;
  if (P.range) [lo, hi] = P.range;
  else {
    lo = Infinity; hi = -Infinity;
    const take = (a, b) => { if (isFinite(a)) lo = Math.min(lo, a); if (isFinite(b)) hi = Math.max(hi, b); };
    series.forEach(s => {
      if (!s.fin.length) return;
      // A singular curve would otherwise blow the view up to its largest sample near the pole.
      if (s.singular) take(quantile(s.fin, 0.05), quantile(s.fin, 0.95));
      else take(s.fin[0], s.fin[s.fin.length - 1]);
    });
    P.points.forEach(s => s.pts.forEach(([x, y]) => { if (x >= x0 && x <= x1) take(y, y); }));
    if (!isFinite(lo) || !isFinite(hi)) { lo = -1; hi = 1; }
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  }
  // A flat curve (y = 10^17, y = 3) still needs a visible, representable span.
  // The 1e-5 relative floor matches what pgfplots' FPU can still tell apart.
  if (!(hi - lo > Math.max(Math.abs(hi), Math.abs(lo)) * 1e-5)) {
    const d = Math.max(1, Math.abs(hi) * 0.05); lo -= d; hi += d;
  }
  return { x0, x1, lo, hi, series };
}

/* ───────────── text in the SVG ─────────────
   Labels are plain text, but $…$ gets light math treatment so a label like
   "speed $v^2$ (m$^2$/s$^2$)" reads properly: italic letters, super/subscripts,
   Greek letters. The export passes the same text to tinl. */
const GREEK = { alpha:'α', beta:'β', gamma:'γ', delta:'δ', epsilon:'ε', varepsilon:'ε', zeta:'ζ', eta:'η', theta:'θ', vartheta:'ϑ', iota:'ι', kappa:'κ', lambda:'λ', mu:'μ', nu:'ν', xi:'ξ', pi:'π', rho:'ρ', sigma:'σ', tau:'τ', upsilon:'υ', phi:'φ', varphi:'φ', chi:'χ', psi:'ψ', omega:'ω',
  Gamma:'Γ', Delta:'Δ', Theta:'Θ', Lambda:'Λ', Xi:'Ξ', Pi:'Π', Sigma:'Σ', Phi:'Φ', Psi:'Ψ', Omega:'Ω',
  cdot:'·', times:'×', pm:'±', infty:'∞', le:'≤', leq:'≤', ge:'≥', geq:'≥', ne:'≠', approx:'≈', circ:'∘', degree:'°', partial:'∂', ell:'ℓ', to:'→', ',':' ', ';':' ', ' ':' ', '%':'%', '$':'$', '_':'_', '&':'&' };
function mathChunks(s, out) {
  let i = 0;
  const word = () => { // one group or one symbol
    if (s[i] === '{') { let d = 0, j = i; for (; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}' && --d === 0) break; } const r = s.slice(i + 1, j); i = j + 1; return r; }
    if (s[i] === '\\') { const m = /^\\([A-Za-z]+|.?)/.exec(s.slice(i)); i += m[0].length; return m[0]; } // ".?": a lone trailing backslash
    return s[i++] || '';
  };
  const text = (t, shift) => {
    t = t.replace(/\\([A-Za-z]+|.)/g, (_, w) => has(GREEK, w) ? GREEK[w] : '').replace(/[{}]/g, '');
    t.split(/([A-Za-z]+)/).forEach((p, k) => { if (p) out.push({ s: p.replace(/-/g, '−'), it: k % 2 === 1, shift }); });
  };
  let buf = '';
  while (i < s.length) {
    const c = s[i];
    if (c === '^' || c === '_') { text(buf, 0); buf = ''; i++; const g = word(); text(g.replace(/^\\(?:mathrm|text|textrm|operatorname)\{?/, ''), c === '^' ? 1 : -1); continue; }
    const m = /^\\(?:mathrm|text|textrm|operatorname|mathit|mathbf)\s*/.exec(s.slice(i));
    if (m) { text(buf, 0); buf = ''; i += m[0].length; const g = word(); out.push({ s: g.replace(/\\[,; ]/g, ' '), it: /mathit/.test(m[0]), shift: 0 }); continue; }
    buf += c; i++;
  }
  text(buf, 0);
}
function chunks(s) {
  const out = [];
  String(s).split(/(?<!\\)\$/).forEach((part, k) => {
    if (k % 2 === 1) mathChunks(part, out);
    else if (part) out.push({ s: part.replace(/\\([$%&#_])/g, '$1').replace(/\*\*|__/g, ''), it: false, shift: 0 });
  });
  return out;
}
// SVG tspans for a label; super/subscripts shift with dy and the next run shifts back.
function svgText(s) {
  let cur = 0;
  return chunks(s).map(c => {
    const target = c.shift * -4, dy = target - cur; cur = target;
    const a = (dy ? ` dy="${dy}"` : '') + (c.it ? ' font-style="italic"' : '') + (c.shift ? ' font-size="8"' : '');
    return a ? `<tspan${a}>${esc(c.s)}</tspan>` : esc(c.s);
  }).join('');
}
const textWidth = s => chunks(s).reduce((w, c) => w + c.s.length * (c.shift ? 4.6 : 5.9), 0);

/* ───────────── SVG preview ───────────── */
const DASH = ['', '4.5 3.5', '1.2 2.6', '6 2.6 1.2 2.6']; // solid, dashed, dotted, dash-dotted
const PGF_STYLE = ['solid', 'dashed', 'dotted', 'dashdotted'];
const MARK = ['*', 'square*', 'triangle*', 'o'];
let uid = 0;
function markSVG(k, x, y, ink) {
  const s = 2.4;
  switch (k % 4) {
    case 0: return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${s}" fill="${ink || '#111'}"/>`;
    case 1: return `<rect x="${(x - s).toFixed(2)}" y="${(y - s).toFixed(2)}" width="${2 * s}" height="${2 * s}" fill="#111"/>`;
    case 2: return `<path d="M${x.toFixed(2)} ${(y - s * 1.25).toFixed(2)}l${s * 1.15} ${s * 2}h${-s * 2.3}z" fill="#111"/>`;
    default: return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${s}" fill="#fff" stroke="#111" stroke-width=".8"/>`;
  }
}
// Tick label like pgfplots: true minus sign, decimals from the step, 10^k for very large/small values.
function tickLabel(v, step) {
  if (Math.abs(v) < step * 1e-9) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-4) {
    const [m, k] = v.toExponential(2).split('e'); const mm = String(+m).replace('-', '−');
    return `${mm === '1' ? '' : mm === '−1' ? '−' : mm + '·'}10<tspan dy="-4" font-size="8">${String(+k).replace('-', '−')}</tspan>`;
  }
  const dec = Math.max(0, Math.min(10, -Math.floor(Math.log10(step) + 1e-9)));
  return String(+v.toFixed(dec)).replace('-', '−');
}
const tickChars = l => l.replace(/<[^>]+>/g, '').length;

function plotSVG(b, cx) {
  const P = (() => { try { return parsePlot(b); } catch (e) { return { dom:[-5,5], range:null, xl:'', yl:'', title:'', samples:DEFAULT_SAMPLES, curves:[], points:[], errors:['Plot: ' + e.message], errLines:[b.line] }; } })();
  if (cx && cx.issue) P.errors.forEach((m, k) => cx.issue(m, P.errLines[k]));
  const F = frame(P), { x0, x1, lo, hi } = F;
  const xt = niceTicks(x0, x1, 6), yt = niceTicks(lo, hi, 5).filter(v => v >= lo - (hi - lo) * 1e-9 && v <= hi + (hi - lo) * 1e-9);
  const xs = xt.length > 1 ? xt[1] - xt[0] : x1 - x0, ys = yt.length > 1 ? yt[1] - yt[0] : hi - lo;
  const ylabs = yt.map(v => tickLabel(v, ys));

  // Legend entries: named curves and named point series, laid out in rows beneath the axes.
  const entries = [];
  P.curves.forEach((c, k) => { if (c.name) entries.push({ name: c.name, k, mark: false }); });
  P.points.forEach((s, k) => { if (s.name) entries.push({ name: s.name, k, mark: true }); });

  // Margins grow to fit the tick labels, axis labels, title and legend.
  const W = 420, mr = 14;
  const ml = 10 + Math.max(2, ...ylabs.map(tickChars)) * 5.9 + (P.yl ? 16 : 0);
  const pw = W - ml - mr;
  const rows = []; { let row = [], w = 0; entries.forEach(e => { const ew = 30 + textWidth(e.name); if (row.length && w + ew > pw) { rows.push([row, w]); row = []; w = 0; } row.push([e, ew]); w += ew; }); if (row.length) rows.push([row, w]); }
  const mt = P.title ? 26 : 10, ph = 216;
  const mb = 22 + (P.xl ? 16 : 0) + (rows.length ? 6 + rows.length * 15 : 0), H = mt + ph + mb;
  const X = x => ml + (x - x0) / (x1 - x0) * pw, Y = y => mt + (1 - (y - lo) / (hi - lo)) * ph;
  const clip = `gp${++uid}`;
  // the first curve and the first point series in the document's accent (report, résumé, letter: cx.plotAccent)
  const ink = k => (k === 0 && cx && cx.plotAccent) || '#111';

  const desc = P.title || 'Plot of ' + (P.curves.map(c => (c.name ? c.name + '(x) = ' : 'y = ') + c.src).join('; ') || 'nothing');
  let g = `<svg viewBox="0 0 ${W} ${H.toFixed(1)}" width="${W}" role="img" aria-label="${esc(desc)}" style="width:min(100%,4.6in)" font-size="11">`;
  if (P.title) g += `<text x="${ml + pw / 2}" y="${mt - 9}" text-anchor="middle" font-size="12">${svgText(P.title)}</text>`;
  // Faint zero lines, then the curves (clipped to the axes), then the frame and ticks on top.
  if (x0 < 0 && x1 > 0) g += `<line x1="${X(0)}" x2="${X(0)}" y1="${mt}" y2="${mt + ph}" stroke="#bbb" stroke-width=".5"/>`;
  if (lo < 0 && hi > 0) g += `<line x1="${ml}" x2="${ml + pw}" y1="${Y(0)}" y2="${Y(0)}" stroke="#bbb" stroke-width=".5"/>`;
  g += `<clipPath id="${clip}"><rect x="${ml}" y="${mt}" width="${pw}" height="${ph}"/></clipPath><g clip-path="url(#${clip})">`;
  F.series.forEach((s, k) => { const d = curvePath(s, F, X, Y); if (d) g += `<path d="${d}" fill="none" stroke="${ink(k)}" stroke-width="1.2" stroke-linejoin="round" stroke-dasharray="${DASH[k % 4]}"/>`; });
  P.points.forEach((s, k) => s.pts.forEach(([x, y]) => { if (isFinite(x) && isFinite(y) && x >= x0 && x <= x1 && y >= lo && y <= hi) g += markSVG(k, X(x), Y(y), k === 0 ? ink(0) : ''); }));
  g += '</g>';
  g += `<rect x="${ml}" y="${mt}" width="${pw}" height="${ph}" fill="none" stroke="#111" stroke-width=".7"/>`;
  xt.forEach(v => { const x = X(v); g += `<line x1="${x}" x2="${x}" y1="${mt + ph}" y2="${mt + ph - 4}" stroke="#111" stroke-width=".6"/><text x="${x}" y="${mt + ph + 14}" text-anchor="middle">${tickLabel(v, xs)}</text>`; });
  yt.forEach((v, k) => { const y = Y(v); g += `<line x1="${ml}" x2="${ml + 4}" y1="${y}" y2="${y}" stroke="#111" stroke-width=".6"/><text x="${ml - 5}" y="${y + 3.5}" text-anchor="end">${ylabs[k]}</text>`; });
  if (P.xl) g += `<text x="${ml + pw / 2}" y="${mt + ph + 30}" text-anchor="middle">${svgText(P.xl)}</text>`;
  if (P.yl) g += `<text transform="translate(11 ${mt + ph / 2}) rotate(-90)" text-anchor="middle">${svgText(P.yl)}</text>`;
  let ly = mt + ph + 22 + (P.xl ? 16 : 0) + 6 + 11;
  rows.forEach(([row, w]) => {
    let lx = ml + pw / 2 - (w - 8) / 2;
    row.forEach(([e, ew]) => {
      g += e.mark ? markSVG(e.k, lx + 9, ly - 3.5, e.k === 0 ? ink(0) : '')
                  : `<line x1="${lx}" x2="${lx + 18}" y1="${ly - 3.5}" y2="${ly - 3.5}" stroke="${ink(e.k)}" stroke-width="1.2" stroke-dasharray="${DASH[e.k % 4]}"/>`;
      g += `<text x="${lx + 23}" y="${ly}">${svgText(e.name)}</text>`; lx += ew;
    });
    ly += 15;
  });
  return g + '</svg>';
}

/* Path for one sampled curve. Segments are cut to a band one view-height above and
   below the axes (so no coordinate is huge), broken at non-finite values and at jumps,
   and at a jump the pole is approached by bisection so the curve runs to the edge. */
function curvePath(s, F, X, Y) {
  const { lo, hi } = F, span = hi - lo, bl = lo - span, bh = hi + span;
  let d = '', pen = false;
  const P2 = (x, y) => X(x).toFixed(2) + ' ' + Y(y).toFixed(2);
  const seg = (xa, ya, xb, yb) => { // draw a→b clipped to [bl, bh]
    let ta = 0, tb = 1;
    if (ya === yb) { if (ya < bl || ya > bh) { pen = false; return; } }
    else {
      const t1 = (bl - ya) / (yb - ya), t2 = (bh - ya) / (yb - ya);
      ta = Math.max(0, Math.min(t1, t2)); tb = Math.min(1, Math.max(t1, t2));
      if (ta > tb) { pen = false; return; }
    }
    const pa = [xa + (xb - xa) * ta, ya + (yb - ya) * ta], pb = [xa + (xb - xa) * tb, ya + (yb - ya) * tb];
    if (!pen || ta > 0) d += 'M' + P2(pa[0], pa[1]);
    d += 'L' + P2(pb[0], pb[1]);
    pen = tb >= 1;
  };
  // Walk towards a pole between xa and xb; returns the last point on each side.
  const approach = (xa, ya, xb, yb) => {
    let L = [xa, ya], R = [xb, yb];
    for (let i = 0; i < 30; i++) {
      const xm = (L[0] + R[0]) / 2, ym = s.ev(xm);
      if (!isFinite(ym)) break;
      // Keep the half that still contains the jump: the one whose ends differ more.
      if (Math.abs(ym - L[1]) > Math.abs(R[1] - ym)) R = [xm, ym]; else L = [xm, ym];
      if ((L[1] > bh || L[1] < bl) && (R[1] > bh || R[1] < bl)) break;
    }
    return [L, R];
  };
  const pts = s.pts;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [xa, ya] = pts[k], [xb, yb] = pts[k + 1];
    if (!isFinite(ya) || !isFinite(yb)) { pen = false; continue; }
    if (s.jumps.has(k)) {
      const [L, R] = approach(xa, ya, xb, yb);
      if (isFinite(L[1])) seg(xa, ya, L[0], L[1]);
      pen = false;
      if (isFinite(R[1])) { seg(R[0], R[1], xb, yb); }
      continue;
    }
    seg(xa, ya, xb, yb);
  }
  return d;
}

/* ───────────── pgfplots export ─────────────
   toPgfplots(b, {tinl, issue}) → a tikzpicture with one axis (no figure wrapper).
   tinl turns label text into LaTeX; issue(msg, line), if given, receives each problem. */
// Fallback when no tinl is given: $…$ stays math, everything else is escaped text.
function texEscape(s) {
  return String(s).split(/(?<!\\)(\$[^$]*\$)/).map((part, k) => k % 2 ? part
    : part.replace(/\\[$%&#_{}]|[\\{}$&#^_%~]/g, c => c.length > 1 ? c // already escaped, as in \$5
      : ({ '\\':'\\textbackslash{}', '~':'\\textasciitilde{}', '^':'\\textasciicircum{}' }[c] || '\\' + c))).join('');
}
// Escape any % # & that tinl left bare: inside an option list they would comment out or break the rest.
function guardTex(s) {
  let out = '', bs = 0;
  for (const c of String(s)) {
    if ((c === '%' || c === '#' || c === '&') && bs % 2 === 0) out += '\\';
    out += c; bs = c === '\\' ? bs + 1 : 0;
  }
  return out.replace(/\n+/g, ' ');
}
// Axis option numbers: plain, with e-notation for very large/small values (pgfplots reads it).
const axNum = v => {
  const n = +(+v).toPrecision(8);
  return n !== 0 && (Math.abs(n) >= 1e6 || Math.abs(n) < 1e-4) ? n.toExponential().replace('e+', 'e') : String(n);
};

function toPgfplots(b, o) {
  o = o || {};
  const lab = s => guardTex(typeof o.tinl === 'function' ? o.tinl(s) : texEscape(s));
  const P = parsePlot(b), F = frame(P), { x0, x1, lo, hi } = F, span = hi - lo;
  if (typeof o.issue === 'function') P.errors.forEach((m, k) => o.issue(m, P.errLines[k]));
  const named = P.curves.some(c => c.name) || P.points.some(s => s.name);
  const opts = [
    'scale only axis', 'width=0.72\\linewidth', 'height=0.42\\linewidth',
    `xmin=${axNum(x0)}`, `xmax=${axNum(x1)}`, `ymin=${axNum(lo)}`, `ymax=${axNum(hi)}`,
    `domain=${axNum(x0)}:${axNum(x1)}`, `samples=${P.samples}`,
    'trig format plots=rad', 'unbounded coords=jump', 'axis lines=box', 'tick align=inside', 'tick pos=left',
  ];
  const xt = niceTicks(x0, x1, 6), yt = niceTicks(lo, hi, 5);
  if (xt.length > 1) opts.push(`xtick={${xt.map(axNum).join(',')}}`);
  if (yt.length > 1) opts.push(`ytick={${yt.map(axNum).join(',')}}`);
  if (P.title) opts.push(`title={${lab(P.title)}}`);
  if (P.xl) opts.push(`xlabel={${lab(P.xl)}}`);
  if (P.yl) opts.push(`ylabel={${lab(P.yl)}}`);
  // Legend in a single row beneath the axes, as in the preview.
  if (named) opts.push(`legend style={at={(xticklabel cs:0.5)}, anchor=north, yshift=${P.xl ? '-1.9em' : '-0.4em'}, draw=none, legend columns=-1, /tikz/every even column/.append style={column sep=1em}}`);

  const body = [];
  // "^^M" in a comment would be read by TeX as an end of line, so ^^ is split up.
  P.errors.forEach(m => body.push(`% Galley: left out. ${m.replace(/\s+/g, ' ').replace(/\^\^/g, '^ ^')}`));
  if (x0 < 0 && x1 > 0) body.push(`\\draw[black!30, very thin] (axis cs:0,${axNum(lo)}) -- (axis cs:0,${axNum(hi)});`);
  if (lo < 0 && hi > 0) body.push(`\\draw[black!30, very thin] (axis cs:${axNum(x0)},0) -- (axis cs:${axNum(x1)},0);`);
  P.curves.forEach((c, k) => {
    const s = F.series[k], st = [k === 0 && o.accent || 'black', 'thick', 'mark=none', PGF_STYLE[k % 4]];
    // Drop samples far outside the view so poles break the line instead of joining
    // +∞ to −∞ (and so huge values never reach TeX's dimension arithmetic).
    if (s.singular) st.push(`restrict y to domain=${axNum(lo - span)}:${axNum(hi + span)}`);
    else if (P.range) st.push(`restrict y to domain=${axNum(lo - 10 * span)}:${axNum(hi + 10 * span)}`);
    if (named && !c.name) st.push('forget plot'); // keeps legend entries attached to the right curves
    body.push(`\\addplot[${st.join(', ')}] {${c.pgf}};` + (c.name ? `\n\\addlegendentry{${lab(c.name)}}` : ''));
  });
  P.points.forEach((s, k) => {
    const st = [k === 0 && o.accent || 'black', 'only marks', `mark=${MARK[k % 4]}`, 'mark size=1.6pt'];
    if (MARK[k % 4] === 'o') st.push('mark options={fill=white}');
    if (named && !s.name) st.push('forget plot');
    body.push(`\\addplot[${st.join(', ')}] coordinates {${s.pts.map(([x, y]) => `(${axNum(x)},${axNum(y)})`).join(' ')}};` + (s.name ? `\n\\addlegendentry{${lab(s.name)}}` : ''));
  });
  if (!P.curves.length && !P.points.length) body.push('% Galley: this plot has no curves or points.');
  return `\\begin{tikzpicture}\n\\begin{axis}[\n  ${opts.join(',\n  ')}\n]\n${body.join('\n')}\n\\end{axis}\n\\end{tikzpicture}`;
}

window.GalleyPlot = { FN, normExpr, compile, niceTicks, parsePlot, plotSVG, toPgfplots, parseExpr, toPgf };
})();
