// Small DOM helpers shared by the Corpus UI: element builder, formatting, preferences,
// the live region, toasts and modal dialogs. No framework; everything is plain DOM.

export const $ = (id) => document.getElementById(id);

// h('div', { class: 'x', onclick, 'aria-label': '…' }, child, 'text', [more children])
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = 'i') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

export function isTyping(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

// ---------- formatting ----------
const nf = new Intl.NumberFormat('en');
export const fmt = {
  int: (n) => nf.format(Math.round(n)),
  plural: (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`,
  bytes(b) {
    if (!Number.isFinite(b) || b <= 0) return '0 MB';
    const mb = b / 1e6;
    return mb < 10 ? `${mb.toFixed(1).replace(/\.0$/, '')} MB` : `${Math.round(mb)} MB`;
  },
  date(ms) {
    if (!Number.isFinite(ms)) return '';
    return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  },
  year(ms) { return Number.isFinite(ms) ? String(new Date(ms).getFullYear()) : ''; },
  eta(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    if (seconds < 50) return 'less than a minute left';
    const m = Math.round(seconds / 60);
    if (m < 60) return `about ${m} min left`;
    const hrs = Math.floor(m / 60);
    return `about ${hrs} h ${m % 60} min left`;
  },
  isoDay() {
    const d = new Date();
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },
};

export function excerpt(text, max = 160) {
  if (!text) return '';
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(' ', max);
  return text.slice(0, cut > max * 0.6 ? cut : max).replace(/[\s,;:.]+$/, '') + '…';
}

// Excerpt that starts near the first occurrence of any term, so a keyword hit is visible in a clamped line.
export function excerptAround(text, terms, max = 220) {
  if (!terms || !terms.length) return excerpt(text, max);
  const low = text.toLowerCase();
  let first = -1;
  for (const t of terms) { const at = low.indexOf(t); if (at >= 0 && (first < 0 || at < first)) first = at; }
  if (first < 60) return excerpt(text, max);
  let start = text.lastIndexOf(' ', first - 40);
  if (start < 0) start = 0;
  return '…' + excerpt(text.slice(start).trimStart(), max);
}

// Writes text into el, wrapping every occurrence of the given lower-case terms in <mark>. Never uses innerHTML.
export function highlightInto(el, text, terms) {
  clear(el);
  if (!terms || !terms.length) { el.textContent = text; return el; }
  const low = text.toLowerCase();
  const ranges = [];
  for (const t of terms) {
    if (!t) continue;
    let at = low.indexOf(t);
    while (at >= 0) { ranges.push([at, at + t.length]); at = low.indexOf(t, at + t.length); }
  }
  if (!ranges.length) { el.textContent = text; return el; }
  ranges.sort((a, b) => a[0] - b[0]);
  let pos = 0;
  for (const [s, e] of ranges) {
    if (s < pos) continue;
    if (s > pos) el.append(document.createTextNode(text.slice(pos, s)));
    el.append(h('mark', null, text.slice(s, e)));
    pos = e;
  }
  if (pos < text.length) el.append(document.createTextNode(text.slice(pos)));
  return el;
}

// ---------- preferences (localStorage, prefix "corpus.") ----------
export const prefs = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem('corpus.' + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('corpus.' + key, JSON.stringify(value)); } catch { /* storage full or blocked: prefs are optional */ }
  },
};

// ---------- live region ----------
let announceTimer = 0;
export function announce(message) {
  const el = $('announce');
  if (!el) return;
  clearTimeout(announceTimer);
  el.textContent = '';
  // A short delay makes screen readers re-read identical consecutive messages.
  announceTimer = setTimeout(() => { el.textContent = message; }, 60);
}

// ---------- toast ----------
let toastTimer = 0;
export function toast(message, action) {
  const t = $('toast'), b = $('toastB');
  $('toastT').textContent = message;
  if (action) {
    b.hidden = false;
    b.textContent = action.label;
    b.onclick = () => { t.classList.remove('show'); action.fn(); };
  } else {
    b.hidden = true;
    b.onclick = null;
  }
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 7000 : Math.min(9000, 3200 + message.length * 30));
}

// ---------- dialogs ----------
// openDialog({ title, body: Node | Node[] | string, actions: [{ label, value, kind: 'pri'|'danger'|'' , autofocus }] })
// Resolves to the chosen action's value, or null when dismissed (Escape, backdrop).
let dialogResolve = null;
export function openDialog({ title, body, actions = [{ label: 'Done', value: 'ok', kind: 'pri' }], label }) {
  const dlg = $('dlg');
  if (dlg.open) { dlg.close(''); }
  const returnFocus = document.activeElement;
  const form = h('form', { method: 'dialog', class: 'dlg' });
  form.append(h('h2', { id: 'dlgTitle' }, title));
  if (typeof body === 'string') form.append(h('p', null, body));
  else if (Array.isArray(body)) form.append(...body.filter(Boolean));
  else if (body) form.append(body);
  const row = h('div', { class: 'acts' });
  let focusBtn = null;
  for (const a of actions) {
    const btn = h('button', { class: 'btn' + (a.kind ? ' ' + a.kind : ''), value: a.value, type: 'submit' }, a.label);
    if (a.autofocus) focusBtn = btn;
    row.append(btn);
  }
  form.append(row);
  clear(dlg).append(form);
  if (label) dlg.setAttribute('aria-label', label); else dlg.removeAttribute('aria-label');
  return new Promise((resolve) => {
    dialogResolve = resolve;
    const onClose = () => {
      dlg.removeEventListener('close', onClose);
      const v = dlg.returnValue;
      dlg.returnValue = '';
      if (dialogResolve === resolve) dialogResolve = null;
      resolve(v ? v : null);
      if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') returnFocus.focus({ preventScroll: true });
    };
    dlg.addEventListener('close', onClose);
    dlg.returnValue = '';
    dlg.showModal();
    // Default focus: the explicitly marked action, else the least destructive (first) one.
    (focusBtn || row.querySelector('button'))?.focus();
  });
}

// Clicking the backdrop dismisses a dialog, as people expect from sheets.
// Module scripts run after parsing, so the dialog element already exists.
$('dlg')?.addEventListener('click', (e) => { const dlg = $('dlg'); if (e.target === dlg) dlg.close(''); });

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function onFrame(fn) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
}

export function throttle(fn, ms) {
  let last = 0, timer = 0;
  const run = () => { last = performance.now(); timer = 0; fn(); };
  const wrapped = () => {
    const wait = ms - (performance.now() - last);
    if (wait <= 0) { if (timer) { clearTimeout(timer); timer = 0; } run(); }
    else if (!timer) timer = setTimeout(run, wait);
  };
  wrapped.flush = () => { if (timer) { clearTimeout(timer); } run(); };
  return wrapped;
}
