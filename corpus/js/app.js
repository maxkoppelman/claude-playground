// Corpus: the app shell. Owns all UI and state; the other modules (ingest, embedder, layout,
// connections, map, store) are used strictly through their contract interfaces.

import { ACCEPT, isSupported, filesFromDataTransfer, filesFromInput, extractFile } from './ingest.js';
import { MODEL, chooseBackend, createEmbedder } from './embedder.js';
import { runLayout, placeNew, cancelLayout } from './layout.js';
import { documentOverlap, closestDocuments } from './connections.js';
import { CorpusMap } from './map.js';
import { openStore, exportCorpus, importCorpus, deleteEverything } from './store.js';
import { $, h, icon, clear, isTyping, fmt, excerpt, excerptAround, highlightInto, prefs, announce, toast, openDialog, download, throttle } from './ui-dom.js';
import { computeColors, docSlots, docColorCss, regionColorCss, rampGradientCss } from './ui-colors.js';
import { ListView } from './ui-list.js';
import { Panel } from './ui-sheet.js';
import { docTermStats, sharedTerms } from './ui-terms.js';

const DIMS = 384;
const TOP_K = 60;
// Light up a share of the corpus, not a fixed 60: in a 250-passage corpus 60 hits would be a quarter of the map.
const hitCount = (n) => Math.max(1, Math.min(TOP_K, n, Math.max(8, Math.round(n * 0.06))));
const DARK = window.matchMedia('(prefers-color-scheme: dark)');
const PHONE = window.matchMedia('(max-width: 899px)');
const TYPE_NAMES = { pdf: 'PDF', md: 'Markdown', txt: 'Text', docx: 'Word' };
const STAGES = { neighbours: 'Finding neighbours', arranging: 'Arranging the map', regions: 'Drawing regions', labels: 'Naming places' };

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------
const S = {
  store: null,
  docs: [], docById: new Map(), docNum: new Map(),
  passages: [], n: 0,
  vecBuf: new Float32Array(0),          // grows by doubling; vectors() is the live view
  layout: null, meta: {},
  docOf: new Int32Array(0), docPassages: new Map(), docCounts: new Int32Array(0), slots: new Int32Array(0),
  docT: new Float32Array(0), dateRange: null,
  regionOrd: null, regions: [], groupOrder: null, lower: null, termStats: null, pairs: null,
  map: null, mapFailed: false, mapDirty: true,
  view: prefs.get('view', 'map') === 'list' ? 'list' : 'map',
  colourBy: ['doc', 'region', 'date'].includes(prefs.get('colourBy', 'doc')) ? prefs.get('colourBy', 'doc') : 'doc',
  searchMode: prefs.get('searchMode', 'meaning') === 'words' ? 'words' : 'meaning',
  highlight: null,   // { kind: 'meaning'|'similar'|'docs', label, indices: Int32Array, scores: Float32Array|null, strengths, docs?, source? }
  filter: null,      // { query, terms, mask: Uint8Array, count }
  selected: -1,
  embedder: null, embedderPrefer: null, modelReady: false, modelLoading: null,
  busy: false, queue: [], abort: null, work: null, layingOut: false,
  job: null, gen: 0, deleting: false,   // the running exclusive job; gen changes when everything is deleted
  statuses: new Map(),
  panelView: null, panelArg: null, panelBack: null, panelReturn: null, panelScroll: {},
};
const vectors = () => S.vecBuf.subarray(0, S.n * DIMS);
const validLayout = () => {
  const L = S.layout;
  return !!(L && !L.stale && L.n > 0 && L.n <= S.n && L.xy && L.xy.length === 2 * L.n);
};
const mapN = () => (validLayout() ? S.layout.n : 0);
const docOfIndex = (i) => S.docById.get(S.passages[i]?.doc);
const docTitle = (doc) => (doc ? (doc.title || doc.name || 'Untitled') : 'Unknown document');
const isAbort = (e) => e && (e.name === 'AbortError' || /abort/i.test(e.message || ''));

const panel = new Panel($('panel'), { handle: $('panelHandle'), head: $('panelHead'), onLayout: onPanelLayout });
const list = new ListView($('listScroll'), $('listSpacer'), { heightOf: rowHeight, render: renderListRow });

// ---------------------------------------------------------------------------------------------
// Store and corpus state
// ---------------------------------------------------------------------------------------------
async function getStore() {
  if (!S.store) S.store = await openStore();
  return S.store;
}

function setCorpus({ docs = [], passages = [], vectors: vecs = null, layout = null, meta = {} } = {}) {
  S.docs = docs.slice();
  S.passages = passages;
  S.n = passages.length;
  S.vecBuf = vecs && vecs.length >= S.n * DIMS ? vecs : new Float32Array(S.n * DIMS);
  S.layout = layout || null;
  S.meta = meta || {};
  S.highlight = null; S.filter = null; S.selected = -1;
  rebuildDerived();
}

function appendVectors(rows) {
  const used = S.n * DIMS, need = used + rows.length;
  if (need > S.vecBuf.length) {
    const cap = Math.max(need, Math.ceil(S.vecBuf.length * 1.6), 2048 * DIMS);
    const next = new Float32Array(cap);
    next.set(S.vecBuf.subarray(0, used));
    S.vecBuf = next;
  }
  S.vecBuf.set(rows, used);
}

function rebuildDerived() {
  S.docById = new Map(S.docs.map((d) => [d.id, d]));
  S.docNum = new Map(S.docs.map((d, k) => [d.id, k]));
  const nd = S.docs.length;
  S.docOf = new Int32Array(S.n);
  S.docCounts = new Int32Array(nd);
  const dp = new Map(S.docs.map((d) => [d.id, []]));
  for (let i = 0; i < S.n; i++) {
    const p = S.passages[i];
    const k = S.docNum.get(p.doc);
    if (k === undefined) { S.docOf[i] = -1; continue; }
    S.docOf[i] = k;
    S.docCounts[k]++;
    dp.get(p.doc).push(i);
  }
  for (const arr of dp.values()) arr.sort((a, b) => S.passages[a].i - S.passages[b].i);
  S.docPassages = dp;
  S.slots = docSlots(S.docCounts);
  // Dates: authored date when known, else file date; mapped to 0..1 for the ramp.
  S.docT = new Float32Array(nd).fill(NaN);
  let lo = Infinity, hi = -Infinity;
  const dates = S.docs.map((d) => (Number.isFinite(d.date) ? d.date : Number.isFinite(d.mtime) ? d.mtime : NaN));
  dates.forEach((t, k) => { if (Number.isFinite(t) && S.docCounts[k] > 0) { lo = Math.min(lo, t); hi = Math.max(hi, t); } });
  if (Number.isFinite(lo)) {
    S.dateRange = { lo, hi };
    dates.forEach((t, k) => { if (Number.isFinite(t)) S.docT[k] = hi > lo ? (t - lo) / (hi - lo) : 0.5; });
  } else S.dateRange = null;
  S.lower = null; S.termStats = null;
  rebuildLayoutDerived();
}

function rebuildLayoutDerived() {
  S.groupOrder = null; S.pairs = null;
  if (!validLayout()) { S.regionOrd = null; S.regions = []; return; }
  const cl = S.layout.clusters || [];
  S.regionOrd = new Int32Array(cl.length).fill(-1);
  let k = 0;
  cl.forEach((c, ci) => { if (c.level === 0) S.regionOrd[ci] = k++; });
  S.regions = cl.map((c, ci) => ({ c, ci })).filter((x) => x.c.level === 0 && x.c.size > 0).sort((a, b) => b.c.size - a.c.size);
}

// Passages are always held in increasing id order (load, append and removal all preserve it),
// so the last one carries the largest id: O(1) instead of a scan per saved document.
function nextId() {
  const last = S.n ? Number(S.passages[S.n - 1].id) : -1;
  return Math.max(Number(S.meta.nextId) || 0, (Number.isFinite(last) ? last : -1) + 1);
}

async function saveMeta(extra = {}) {
  S.meta = { model: MODEL.id, dims: DIMS, createdAt: S.meta.createdAt || Date.now(), ...S.meta, ...extra };
  try { await (await getStore()).setMeta(S.meta); } catch (e) { console.warn('Could not save meta', e); }
}

// ---------------------------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------------------------
function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name) => cs.getPropertyValue(name).trim();
  return { paper: v('--paper'), ink: v('--ink'), faint: v('--faint'), grid: v('--grid'), gilt: v('--gilt'), label: v('--ink'), labelHalo: v('--paper') };
}

function onThemeChange() {
  if (S.map) {
    S.map.setTheme(readTheme());
    const n = mapN();
    if (n) S.map.setColors(colours(n));
  }
  renderLegend();
  if (S.view === 'list') list.refreshVisible();
  if (panel.isOpen && S.panelView !== 'work') renderPanel({ keepScroll: true });
}

// ---------------------------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------------------------
function ensureMap() {
  if (S.map) return S.map;
  if (S.mapFailed) return null;
  const host = $('mapHost');
  host.hidden = false;
  try {
    S.map = new CorpusMap(host, {
      onHover: (i, x, y) => showHover(i, x, y),
      onClick: (i) => { hideHover(); if (i >= 0) openReader(i, { from: 'map' }); },
      onView: () => hideHover(),
    });
    S.map.setTheme(readTheme());
    syncInsets();
  } catch (e) {
    console.error(e);
    S.mapFailed = true;
    S.map = null;
    host.hidden = true;
    const note = $('mapNote');
    note.hidden = false;
    note.textContent = "This browser can't draw the map because WebGL 2 is turned off or unsupported. The list view has everything the map offers.";
    if (S.view === 'map') setView('list', { quiet: true });
    return null;
  }
  host.setAttribute('role', 'application');
  host.setAttribute('aria-roledescription', 'map');
  if (!host.hasAttribute('tabindex')) host.tabIndex = 0;
  if (!host.dataset.keys) {
    // Keyboard reading: while the map has focus a crosshair marks its centre, and Enter opens the passage nearest it.
    host.dataset.keys = '1';
    host.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.target !== host || !S.map) return;
      const i = nearestToCentre();
      if (i >= 0) { e.preventDefault(); openReader(i, { from: 'map' }); }
      else announce('No passages near the centre of the map. Pan or zoom out with the arrow and minus keys.');
    });
  }
  updateMapLabel();
  return S.map;
}

// Keep fitting and fly-to clear of the floating chrome: the top bar, and the bottom sheet on phones.
// A heading often repeats the document title ("Federalist No. 10: The Same Subject…"); show only what it adds.
function sectionOf(p, title) {
  const hd = (p.heading || '').trim();
  if (!hd || !title) return hd;
  if (hd === title) return '';
  if (hd.startsWith(title)) return hd.slice(title.length).replace(/^[\s:,.\u2013\u2014-]+/, '');
  return hd;
}

function syncInsets() {
  if (!S.map || typeof S.map.setInsets !== 'function') return;
  const H = $('mapHost').clientHeight || innerHeight;
  const topH = $('top').getBoundingClientRect().height;
  const top = Math.max(0, Math.round(topH - 24));
  let bottom = panel.isOpen && panel.phone ? Math.max(0, Math.round(panel.heights()[panel.snap] - 20)) : 0;
  // Never squeeze the visible plate below a usable height (a full-height sheet covers most of it).
  bottom = Math.min(bottom, Math.max(0, H - top - Math.max(160, H * 0.3)));
  // On desktop the expanded key floats over the lower left of the plate; keep points clear of it.
  const key = $('key');
  let left = 0;
  if (!panel.phone && key && !key.hidden && key.classList.contains('expanded')) left = Math.round(key.getBoundingClientRect().width + 8);
  S.map.setInsets({ top, right: 0, bottom, left });
}

function nearestToCentre() {
  const n = mapN(), xy = S.layout?.xy;
  if (!n || !xy || !S.map) return -1;
  const { cx, cy } = S.map.getView();
  const mask = S.filter?.mask;
  let best = -1, bd = Infinity;
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue;
    const dx = xy[2 * i] - cx, dy = xy[2 * i + 1] - cy, d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function updateMapLabel() {
  const host = $('mapHost');
  const n = mapN();
  host.setAttribute('aria-label', n
    ? `Map of ${fmt.plural(n, 'passage', 'passages')} in ${fmt.plural(S.regions.length, 'region', 'regions')}. Arrow keys pan, plus and minus zoom, 0 resets, Enter reads the passage nearest the centre. The list view offers the same content as text.`
    : 'Map of passages');
}

function colours(n) {
  return computeColors({
    n, mode: S.colourBy, docOf: S.docOf, slots: S.slots,
    coarse: validLayout() ? S.layout.coarse : null, regionOrd: S.regionOrd,
    docT: S.docT, dark: DARK.matches,
  });
}

function visibleClusters() {
  return validLayout() ? (S.layout.clusters || []).filter((c) => c.size > 0 && c.label) : [];
}

function refreshMap({ animate = false } = {}) {
  const n = mapN();
  if (!n || S.view !== 'map') { S.mapDirty = true; return; }
  if (!ensureMap()) return;
  S.map.setPositions(S.layout.xy, { animate });
  S.map.setColors(colours(n));
  S.map.setLabels(visibleClusters());
  applyHighlightToMap();
  applyFilterToMap();
  S.map.setSelected(S.selected >= 0 && S.selected < n ? S.selected : -1);
  S.mapDirty = false;
  updateMapLabel();
}

function applyHighlightToMap() {
  if (!S.map) return;
  const n = mapN();
  if (!S.highlight || !n) { S.map.setEmphasis(null); return; }
  const em = new Float32Array(n);
  const { indices, strengths } = S.highlight;
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k];
    if (i < n) em[i] = strengths ? strengths[k] : 1;
  }
  S.map.setEmphasis(em);
}

function applyFilterToMap() {
  if (!S.map) return;
  const n = mapN();
  S.map.setFilter(S.filter && n ? S.filter.mask.subarray(0, n) : null);
}

function flyTo(indices) {
  if (!S.map || S.view !== 'map') return;
  const n = mapN();
  const pts = [];
  for (const i of indices) if (i >= 0 && i < n) pts.push(i);
  syncInsets();
  if (pts.length) S.map.flyTo(pts);
}

// A passage plus its nearest neighbours gives flyTo a sensible zoom instead of an extreme close-up.
function neighbourhood(i) {
  const L = S.layout;
  const out = [i];
  if (validLayout() && L.knn && i < L.n) {
    for (let j = 0; j < Math.min(L.k, 8); j++) { const nb = L.knn[i * L.k + j]; if (nb >= 0) out.push(nb); }
  }
  return out;
}

function setSelected(i) {
  S.selected = i;
  if (S.map) S.map.setSelected(i >= 0 && i < mapN() ? i : -1);
  if (S.view === 'list') list.refreshVisible();
}

// ---------------------------------------------------------------------------------------------
// Hover card
// ---------------------------------------------------------------------------------------------
function showHover(i, x, y) {
  const card = $('hover');
  if (i < 0 || i >= S.n || PHONE.matches && matchMedia('(pointer: coarse)').matches) { card.hidden = true; return; }
  const p = S.passages[i], doc = docOfIndex(i);
  { const sec = sectionOf(p, docTitle(doc)); $('hoverT').textContent = sec ? `${docTitle(doc)}, ${sec}` : docTitle(doc); }
  const terms = S.filter?.terms;
  highlightInto($('hoverX'), terms ? excerptAround(p.text, terms, 170) : excerpt(p.text, 160), terms);
  const hp = clear($('hoverP'));
  const dot = h('span', { class: 'dot', style: { background: pointColourCss(i) } });
  hp.append(dot, p.page ? `Page ${p.page}` : `Passage ${p.i + 1}`, ', click to read');
  card.hidden = false;
  const r = card.getBoundingClientRect();
  let left = x + 16, top = y + 16;
  if (left + r.width > innerWidth - 8) left = x - 16 - r.width;
  if (top + r.height > innerHeight - 8) top = y - 16 - r.height;
  card.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
}
function hideHover() { $('hover').hidden = true; }

function pointColourCss(i) {
  const d = S.docOf[i];
  if (S.colourBy === 'region' && validLayout() && i < S.layout.n) return regionColorCss(S.regionOrd?.[S.layout.coarse[i]] ?? -1, DARK.matches);
  if (S.colourBy === 'date') {
    const c = computeColors({ n: 1, mode: 'date', docOf: Int32Array.of(d), docT: S.docT, dark: DARK.matches });
    return `rgb(${c[0]} ${c[1]} ${c[2]})`;
  }
  return docColorCss(d >= 0 ? S.slots[d] : -1, DARK.matches);
}

// ---------------------------------------------------------------------------------------------
// Chrome: cartouche, status, empty state, views
// ---------------------------------------------------------------------------------------------
function renderChrome() {
  const n = S.n, withText = S.docs.filter((d) => d.passageCount > 0 || S.docCounts[S.docNum.get(d.id)] > 0).length;
  $('summary').textContent = n
    ? `${S.meta.isSample ? 'The example, ' : ''}${fmt.plural(n, 'passage', 'passages')} from ${fmt.plural(withText, 'document', 'documents')}`
    : 'A map of what you have read';

  const empty = n === 0 && !S.busy;
  $('empty').hidden = !empty;
  const skipped = S.docs.filter((d) => d.status !== 'ok' || !d.passageCount);
  const notes = $('emptyNotes');
  notes.hidden = !(empty && skipped.length);
  if (!notes.hidden) {
    clear(notes).append(`${fmt.plural(skipped.length, 'file', 'files')} had no readable text. `,
      h('button', { class: 'btn sm quiet', type: 'button', onclick: () => showPanel('documents') }, 'See documents'));
  }

  const hasMap = (mapN() > 0 || S.layingOut) && !S.mapFailed;
  $('mapHost').hidden = !(S.view === 'map' && hasMap);
  $('listView').hidden = !(S.view === 'list' && n > 0);
  $('plate').hidden = S.view === 'list' && n > 0 || (S.view === 'map' && hasMap);
  $('key').hidden = !(S.view === 'map' && hasMap) || S.layingOut;
  $('mapNote').hidden = !(S.mapFailed && S.view === 'map' && n > 0);

  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === S.view));
  for (const b of document.querySelectorAll('[data-colour]')) b.setAttribute('aria-pressed', String(b.dataset.colour === S.colourBy));
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === S.searchMode));

  const q = $('q');
  q.disabled = n === 0;
  q.placeholder = n === 0 ? 'Add files to search' : S.searchMode === 'meaning' ? 'Search by meaning' : 'Filter by words';
  $('qLabel').textContent = S.searchMode === 'meaning' ? 'Search passages by meaning' : 'Filter passages by words';
  $('qHelp').textContent = S.searchMode === 'meaning' ? 'Press Enter to search. Press Escape to clear.' : 'Passages update as you type. Press Enter to list them. Press Escape to clear.';
  $('connBtn').disabled = n === 0;
  const menu = $('menu');
  const set = (act, disabled) => { const b = menu.querySelector(`[data-act="${act}"]`); if (b) b.disabled = disabled; };
  set('connections', n === 0);
  set('documents', S.docs.length === 0);
  set('remap', n === 0 || S.busy);
  set('export', n === 0 || S.busy);
  set('import', S.busy);
  renderStatus();
  renderQueryMeta();
}

function setStatus(key, s) { S.statuses.delete(key); S.statuses.set(key, s); renderStatusSoon(); }
function clearStatus(key) { if (S.statuses.delete(key)) renderStatusSoon(); }
const renderStatusSoon = throttle(renderStatus, 120);
function renderStatus() {
  const el = $('status');
  const entries = [...S.statuses.values()];
  const s = entries[entries.length - 1];
  if (!s) { el.hidden = true; return; }
  el.hidden = false;
  $('statusText').textContent = s.text;
  const bar = $('statusBar');
  bar.hidden = s.fraction === undefined;
  if (!bar.hidden) {
    bar.classList.toggle('indef', s.fraction === null);
    bar.firstElementChild.style.width = s.fraction === null ? '' : `${Math.round(Math.min(1, Math.max(0, s.fraction)) * 100)}%`;
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', s.text);
    if (s.fraction === null) bar.removeAttribute('aria-valuenow');
    else bar.setAttribute('aria-valuenow', String(Math.round(s.fraction * 100)));
    bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
  }
  const act = $('statusAct');
  act.hidden = !s.action;
  if (s.action) { act.textContent = s.action.label; act.onclick = s.action.fn; }
  // Without the bar, the text must still reach assistive tech.
  $('statusText').setAttribute('aria-hidden', bar.hidden ? 'false' : 'true');
}

function setView(view, { quiet = false } = {}) {
  if (view === 'map' && S.mapFailed) { toast("This browser can't draw the map. The list view has everything."); view = 'list'; }
  S.view = view;
  prefs.set('view', view);
  hideHover();
  renderChrome();
  if (view === 'map') {
    if (S.map) S.map.resize();
    if (S.mapDirty || !S.map) refreshMap();
  } else {
    rebuildList();
  }
  renderLegend();
  if (panel.isOpen && S.panelView === 'reader') renderPanel({ keepScroll: true });
  if (!quiet) announce(view === 'map' ? 'Map view' : `List view, ${listSummaryText()}`);
}

function onPanelLayout() {
  $('app').classList.toggle('panel-open', panel.isOpen && !panel.phone);
  requestAnimationFrame(() => {
    syncInsets();
    if (S.map) S.map.resize();
    if (S.view === 'list') list.render();
  });
}

// ---------------------------------------------------------------------------------------------
// Key / legend
// ---------------------------------------------------------------------------------------------
function renderLegend() {
  const root = clear($('legend'));
  const dark = DARK.matches;
  if (!S.n) return;
  if (S.colourBy === 'doc') {
    const ul = h('ul', { class: 'legend', 'aria-label': 'Documents' });
    const coloured = [];
    for (let d = 0; d < S.docs.length; d++) if (S.slots[d] >= 0) coloured.push(d);
    coloured.sort((a, b) => S.slots[a] - S.slots[b]);
    for (const d of coloured) {
      ul.append(h('li', null, h('button', {
        type: 'button', title: docTitle(S.docs[d]),
        'aria-label': `${docTitle(S.docs[d])}, ${fmt.plural(S.docCounts[d], 'passage', 'passages')}. Show this document`,
        onclick: () => focusDocs([d]),
      }, h('span', { class: 'dot', style: { background: docColorCss(S.slots[d], dark) } }), h('span', { class: 'nm' }, docTitle(S.docs[d])), h('span', { class: 'ct' }, fmt.int(S.docCounts[d])))));
    }
    root.append(ul);
    const rest = S.docs.filter((_, d) => S.slots[d] < 0 && S.docCounts[d] > 0).length;
    if (rest) root.append(h('p', { class: 'legend more' }, h('span', { class: 'dot', style: { background: docColorCss(-1, dark) } }), `${fmt.plural(rest, 'more document', 'more documents')}`));
  } else if (S.colourBy === 'region') {
    if (!S.regions.length) { root.append(h('p', { class: 'ramp-cap' }, 'Regions appear once the map is drawn.')); return; }
    const ul = h('ul', { class: 'legend', 'aria-label': 'Regions' });
    for (const { c, ci } of S.regions) {
      ul.append(h('li', null, h('button', {
        type: 'button', title: c.terms?.length ? c.terms.join(', ') : c.label,
        'aria-label': `${c.label || 'Unnamed region'}, ${fmt.plural(c.size, 'passage', 'passages')}. Go to this region`,
        onclick: () => goToRegion(ci),
      }, h('span', { class: 'dot', style: { background: regionColorCss(S.regionOrd[ci], dark) } }), h('span', { class: 'nm rg' }, c.label || 'Unnamed region'), h('span', { class: 'ct' }, fmt.int(c.size)))));
    }
    root.append(ul);
  } else {
    if (!S.dateRange) { root.append(h('p', { class: 'ramp-cap' }, 'None of these documents has a date.')); return; }
    const { lo, hi } = S.dateRange;
    root.append(h('div', { class: 'ramp', style: { background: rampGradientCss(dark) }, role: 'img', 'aria-label': `Colour ramp from ${fmt.year(lo)}, oldest, to ${fmt.year(hi)}, newest` }));
    const years = [...new Set([fmt.year(lo), fmt.year((lo + hi) / 2), fmt.year(hi)])];
    root.append(h('div', { class: 'ramp-ticks', 'aria-hidden': 'true' }, years.map((y) => h('span', null, y))));
    root.append(h('p', { class: 'ramp-cap' }, 'By each document’s authored date where known, else its file date.'));
  }
}

function goToRegion(ci) {
  if (S.view === 'list') {
    const idx = list.findRow((r) => r.t === 'region' && r.ci === ci);
    if (idx >= 0) list.focusRow(idx);
    return;
  }
  const L = S.layout, out = [];
  for (let i = 0; i < L.n; i++) if (L.coarse[i] === ci) out.push(i);
  flyTo(out);
  announce(`Showing the region ${L.clusters[ci]?.label || ''}`);
}

// ---------------------------------------------------------------------------------------------
// List view
// ---------------------------------------------------------------------------------------------
function rowHeight(r) {
  if (r.t === 'region') return 68;
  if (r.t === 'place') return 42;
  if (r.t === 'note') return 56;
  return 114;
}

function groupOrder() {
  if (S.groupOrder) return S.groupOrder;
  const n = S.n;
  const arr = new Array(n);
  for (let i = 0; i < n; i++) arr[i] = i;
  const kR = new Float64Array(n), kF = new Float64Array(n);
  if (validLayout()) {
    const L = S.layout, cl = L.clusters || [];
    const rRank = new Float64Array(cl.length).fill(1e9);
    S.regions.forEach((x, r) => { rRank[x.ci] = r; });
    const fine = cl.map((c, ci) => ({ c, ci })).filter((x) => x.c.level === 1)
      .sort((a, b) => (rRank[a.c.parent] ?? 1e9) - (rRank[b.c.parent] ?? 1e9) || b.c.size - a.c.size);
    const fRank = new Float64Array(cl.length).fill(1e9);
    fine.forEach((x, r) => { fRank[x.ci] = r; });
    for (let i = 0; i < n; i++) {
      if (i < L.n) { kR[i] = rRank[L.coarse[i]] ?? 1e9; kF[i] = fRank[L.fine[i]] ?? 1e9; }
      else { kR[i] = 2e9; kF[i] = 0; }
    }
  }
  const P = S.passages, D = S.docOf;
  arr.sort((a, b) => kR[a] - kR[b] || kF[a] - kF[b] || D[a] - D[b] || P[a].i - P[b].i);
  S.groupOrder = arr;
  return arr;
}

function buildListRows() {
  const rows = [];
  const mask = S.filter?.mask;
  const hl = S.highlight;
  if (hl && hl.kind !== 'docs') {
    rows.push({ t: 'note', key: 'results', label: listSummaryText(), clear: true });
    for (let k = 0; k < hl.indices.length; k++) {
      const i = hl.indices[k];
      if (mask && !mask[i]) continue;
      if (hl.kind === 'similar' && i === hl.source) continue;
      rows.push({ t: 'p', i, score: hl.scores ? hl.scores[k] : null });
    }
    return rows;
  }
  const focus = hl && hl.kind === 'docs' ? new Set(hl.docs) : null;
  if (focus) rows.push({ t: 'note', key: 'focus', label: listSummaryText(), clear: true });
  const order = groupOrder();
  const L = validLayout() ? S.layout : null;
  let curR = null, curF = null, head = null, place = null;
  for (const i of order) {
    if (mask && !mask[i]) continue;
    if (focus && !focus.has(S.docOf[i])) continue;
    let rKey, rLabel, ci = -1, fKey = null, fLabel = '';
    if (L) {
      if (i < L.n) {
        ci = L.coarse[i];
        rKey = 'r' + ci; rLabel = L.clusters[ci]?.label || 'Unnamed region';
        const fi = L.fine[i];
        fKey = 'f' + fi; fLabel = L.clusters[fi]?.label || 'Unnamed place';
      } else { rKey = 'unplaced'; rLabel = 'Not yet on the map'; }
    } else { rKey = 'd' + S.docOf[i]; rLabel = docTitle(docOfIndex(i)); }
    if (rKey !== curR) {
      head = { t: 'region', key: rKey, label: rLabel, ci, count: 0 };
      rows.push(head); curR = rKey; curF = null;
    }
    if (fKey && fKey !== curF) {
      place = { t: 'place', key: fKey + rKey, label: fLabel, count: 0 };
      rows.push(place); curF = fKey;
    }
    head.count++;
    if (fKey && place) place.count++;
    rows.push({ t: 'p', i });
  }
  return rows;
}

function listSummaryText() {
  const hl = S.highlight, f = S.filter;
  if (hl?.kind === 'meaning') return `${fmt.plural(hl.indices.length, 'passage', 'passages')} closest in meaning to “${hl.label}”`;
  if (hl?.kind === 'similar') return `${fmt.plural(hl.indices.length, 'passage', 'passages')} like the one from ${hl.label}`;
  if (hl?.kind === 'docs') return `Passages from ${hl.label}`;
  if (f) return `${fmt.int(f.count)} of ${fmt.plural(S.n, 'passage', 'passages')} contain “${f.query}”`;
  return S.regions.length ? `${fmt.plural(S.n, 'passage', 'passages')} in ${fmt.plural(S.regions.length, 'region', 'regions')}, grouped by region and place` : `${fmt.plural(S.n, 'passage', 'passages')}, grouped by document`;
}

function rebuildList({ keepScroll = false } = {}) {
  if (S.view !== 'list' || !S.n) return;
  const rows = buildListRows();
  $('listSummary').textContent = listSummaryText();
  list.setRows(rows, { keepScroll });
  const jump = clear($('jump'));
  const regionRows = [];
  rows.forEach((r, idx) => { if (r.t === 'region') regionRows.push([idx, r]); });
  $('jumpWrap').hidden = regionRows.length < 2;
  jump.append(h('option', { value: '' }, 'Choose a region'));
  for (const [idx, r] of regionRows) jump.append(h('option', { value: String(idx) }, `${r.label} (${fmt.int(r.count)})`));
  if (rows.filter((r) => r.t === 'p').length === 0) {
    list.setRows([{ t: 'note', key: 'none', label: S.filter ? `No passages contain “${S.filter.query}”.` : 'No passages to show.', clear: !!(S.filter || S.highlight) }]);
  }
}
const rebuildListSoon = throttle(() => rebuildList(), 160);

function renderListRow(row) {
  if (row.t === 'region') {
    return h('div', { class: 'lrow lr-region', role: 'listitem' },
      h('h3', { tabindex: '-1' }, row.label),
      h('span', { class: 'ct' }, fmt.plural(row.count, 'passage', 'passages')));
  }
  if (row.t === 'place') {
    return h('div', { class: 'lrow lr-place', role: 'listitem' }, h('h4', null, row.label), h('span', { class: 'ct' }, fmt.int(row.count)));
  }
  if (row.t === 'note') {
    return h('div', { class: 'lrow lr-note', role: 'listitem' }, h('span', null, row.label),
      row.clear ? h('button', { class: 'btn sm', type: 'button', onclick: () => { clearSearch(); $('q').focus(); } }, 'Show all passages') : null);
  }
  const i = row.i, p = S.passages[i], doc = docOfIndex(i);
  if (!p) return h('div', { class: 'lrow', role: 'listitem' });
  const title = docTitle(doc);
  const where = p.page ? `page ${p.page}` : `passage ${p.i + 1}`;
  const terms = S.filter?.terms;
  const ex = h('p', { class: 'lx' });
  highlightInto(ex, terms ? excerptAround(p.text, terms, 280) : excerpt(p.text, 280), terms);
  const meta = h('span', { class: 'lt' }, h('b', null, title), `, ${where}`, sectionOf(p, title) ? `, ${sectionOf(p, title)}` : '');
  const score = row.score != null ? scoreEl(row.score) : null;
  return h('div', { class: 'lrow lr-p' + (S.selected === i ? ' sel' : ''), role: 'listitem' },
    h('div', { class: 'lm' },
      h('span', { class: 'dot', style: { background: pointColourCss(i) } }),
      meta, score,
      h('div', { class: 'la' },
        h('button', { class: 'btn sm quiet', type: 'button', 'data-role': 'read', 'aria-label': `Read ${title}, ${where}`, onclick: () => openReader(i, { from: 'list' }) }, 'Read'),
        h('button', { class: 'btn sm quiet', type: 'button', 'data-role': 'similar', 'aria-label': `More like this: ${title}, ${where}`, onclick: () => moreLikeThis(i) }, 'More like this'))),
    ex);
}

function scoreEl(score) {
  const s = Math.max(0, Math.min(1, score));
  return h('span', { class: 'score', title: 'Similarity' }, h('i', { 'aria-hidden': 'true' }, h('b', { style: { width: `${Math.round(s * 100)}%` } })),
    h('span', { class: 'sr-only' }, 'similarity '), s.toFixed(2).replace(/^0/, ''));
}

// ---------------------------------------------------------------------------------------------
// Search: meaning, words, more like this, document focus
// ---------------------------------------------------------------------------------------------
function topK(qv, K, exclude = -1) {
  const V = vectors(), n = S.n;
  const bi = new Int32Array(K).fill(-1), bs = new Float32Array(K).fill(-Infinity);
  let filled = 0;
  for (let i = 0; i < n; i++) {
    if (i === exclude) continue;
    let s = 0;
    const o = i * DIMS;
    for (let d = 0; d < DIMS; d++) s += V[o + d] * qv[d];
    if (filled < K || s > bs[K - 1]) {
      let j = Math.min(filled, K - 1);
      while (j > 0 && bs[j - 1] < s) { bs[j] = bs[j - 1]; bi[j] = bi[j - 1]; j--; }
      bs[j] = s; bi[j] = i;
      if (filled < K) filled++;
    }
  }
  return { indices: bi.slice(0, filled), scores: bs.slice(0, filled) };
}

function rankStrengths(count) {
  const st = new Float32Array(count);
  for (let k = 0; k < count; k++) st[k] = 1 - 0.7 * (count > 1 ? k / (count - 1) : 0);
  return st;
}

function setHighlight(hl, { fly = true } = {}) {
  S.highlight = hl;
  applyHighlightToMap();
  if (fly && hl) flyTo(hl.indices.length > 4000 ? hl.indices.slice(0, 4000) : hl.indices);
  if (S.view === 'list') rebuildList();
  renderQueryMeta();
}

function clearHighlight() {
  if (!S.highlight) return;
  S.highlight = null;
  applyHighlightToMap();
  if (S.view === 'list') rebuildList({ keepScroll: false });
  renderQueryMeta();
  if (panel.isOpen && S.panelView === 'results') closePanel();
}

function clearSearch() {
  const hadAny = S.highlight || S.filter;
  $('q').value = '';
  $('qClear').hidden = true;
  S.filter = null;
  applyFilterToMap();
  S.highlight = null;
  applyHighlightToMap();
  if (S.view === 'list') rebuildList();
  renderQueryMeta();
  if (panel.isOpen && S.panelView === 'results') closePanel();
  if (hadAny) announce('Search cleared. Showing all passages.');
}

async function meaningSearch(query) {
  if (!query || !S.n) return;
  if (S.meta.model && S.meta.model !== MODEL.id) {
    toast('This corpus was made with a different model, so search by meaning may be unreliable. Re-adding the files fixes it.');
  }
  const ready = await ensureModel('search');
  if (!ready) return;
  setStatus('search', { text: 'Searching', fraction: null });
  try {
    const qv = await S.embedder.embedQuery(query);
    const { indices, scores } = topK(qv, hitCount(S.n));
    if (S.filter) { S.filter = null; applyFilterToMap(); }
    setHighlight({ kind: 'meaning', label: query, indices, scores, strengths: rankStrengths(indices.length) });
    showPanel('results', null, { focus: false });
    const top = indices.length ? docTitle(docOfIndex(indices[0])) : '';
    announce(`Found ${fmt.plural(indices.length, 'passage', 'passages')} close in meaning to “${query}”. The closest is from ${top}.`);
  } catch (e) {
    toast(e.message || 'Search failed. Try again.');
  } finally { clearStatus('search'); }
}

function moreLikeThis(i) {
  if (i < 0 || i >= S.n) return;
  const qv = vectors().slice(i * DIMS, (i + 1) * DIMS);
  const { indices, scores } = topK(qv, Math.min(hitCount(S.n), S.n - 1), i);
  const doc = docOfIndex(i);
  const label = `${docTitle(doc)}${S.passages[i].page ? `, page ${S.passages[i].page}` : ''}`;
  if (S.filter) { S.filter = null; $('q').value = ''; $('qClear').hidden = true; applyFilterToMap(); }
  setHighlight({ kind: 'similar', label, source: i, indices: Int32Array.from([i, ...indices]), scores: Float32Array.from([1, ...scores]), strengths: Float32Array.from([1, ...rankStrengths(indices.length)]) });
  setSelected(i);
  showPanel('results', null, { focus: true });
  announce(`${fmt.plural(indices.length, 'passage', 'passages')} like this one, strongest first.`);
}

function ensureLower() {
  if (S.lower && S.lower.length === S.n) return S.lower;
  S.lower = new Array(S.n);
  for (let i = 0; i < S.n; i++) { const p = S.passages[i]; S.lower[i] = (p.heading ? `${p.heading}\n${p.text}` : p.text).toLowerCase(); }
  return S.lower;
}

function applyWords(query) {
  const terms = query.toLowerCase().split(/\s+/).map((t) => t.replace(/^["“”']+|["“”']+$/g, '')).filter(Boolean);
  if (!terms.length) {
    if (S.filter) { S.filter = null; applyFilterToMap(); if (S.view === 'list') rebuildList(); renderQueryMeta(); }
    return;
  }
  const low = ensureLower();
  const mask = new Uint8Array(S.n);
  let count = 0;
  outer: for (let i = 0; i < S.n; i++) {
    const s = low[i];
    for (const t of terms) if (s.indexOf(t) < 0) continue outer;
    mask[i] = 1; count++;
  }
  S.filter = { query, terms, mask, count };
  applyFilterToMap();
  if (S.view === 'list') rebuildListSoon();
  renderQueryMeta();
  announceWords();
  if (panel.isOpen && S.panelView === 'results') renderPanel();
}
const applyWordsSoon = throttle(() => applyWords($('q').value.trim()), 140);
const announceWords = throttle(() => {
  if (S.filter) announce(`${fmt.plural(S.filter.count, 'passage contains', 'passages contain')} “${S.filter.query}”.`);
}, 900);

function focusDocs(docNums, { fly = true } = {}) {
  const docs = docNums.filter((d) => d >= 0 && d < S.docs.length);
  if (!docs.length) return;
  const indices = [], strengths = [];
  docs.forEach((d, k) => {
    for (const i of S.docPassages.get(S.docs[d].id) || []) { indices.push(i); strengths.push(k === 0 ? 1 : 0.7); }
  });
  if (!indices.length) { toast('That document has no passages on the map.'); return; }
  const label = docs.length === 1 ? docTitle(S.docs[docs[0]]) : docs.map((d) => docTitle(S.docs[d])).join(' and ');
  setHighlight({ kind: 'docs', docs, label, indices: Int32Array.from(indices), scores: null, strengths: Float32Array.from(strengths) }, { fly });
  announce(`Showing ${label}, ${fmt.plural(indices.length, 'passage', 'passages')}.`);
}

function renderQueryMeta() {
  const root = clear($('qMeta'));
  if (S.filter) root.append(h('span', { class: 'chip plain num' }, h('span', null, `${fmt.int(S.filter.count)} of ${fmt.plural(S.n, 'passage', 'passages')}`)));
  const hl = S.highlight;
  if (hl) {
    const text = hl.kind === 'docs' ? `Showing ${hl.label}` : hl.kind === 'similar' ? 'More like this' : `${hl.indices.length} closest in meaning`;
    root.append(h('span', { class: 'chip' }, h('span', null, text),
      h('button', { type: 'button', 'aria-label': `Stop ${hl.kind === 'docs' ? 'showing ' + hl.label : 'highlighting results'}`, onclick: () => { if (hl.kind === 'docs') clearHighlight(); else clearSearch(); } }, icon('x', 'i sm'))));
  }
}

// ---------------------------------------------------------------------------------------------
// Panel views
// ---------------------------------------------------------------------------------------------
function showPanel(view, arg = null, { focus = true, back = null } = {}) {
  if (!panel.isOpen) S.panelReturn = document.activeElement;
  if (S.panelView && S.panelView !== view) S.panelScroll[S.panelView] = $('panelBody').scrollTop;
  const changed = S.panelView !== view || S.panelArg !== arg;
  S.panelView = view; S.panelArg = arg; S.panelBack = back;
  if (view !== 'reader' && S.selected >= 0 && !(S.highlight?.kind === 'similar')) setSelected(-1);
  renderPanel({ keepScroll: !changed });
  if (changed) $('panelBody').scrollTop = 0;
  panel.open();
  if (focus) requestAnimationFrame(() => $('panelTitle').focus({ preventScroll: true }));
}

function closePanel() {
  if (!panel.isOpen) return;
  panel.close();
  if (S.panelView === 'reader') setSelected(-1);
  S.panelView = null; S.panelArg = null;
  const r = S.panelReturn;
  S.panelReturn = null;
  if (r && r.isConnected && !r.closest('.panel') && typeof r.focus === 'function') r.focus({ preventScroll: true });
}
$('panel').addEventListener('sheetclose', () => {
  if (S.panelView === 'reader') setSelected(-1);
  S.panelView = null;
});

function renderPanel({ keepScroll = false } = {}) {
  const body = $('panelBody');
  const top = body.scrollTop;
  clear(body);
  switch (S.panelView) {
    case 'reader': renderReader(body, S.panelArg); break;
    case 'results': renderResults(body); break;
    case 'connections': renderConnections(body); break;
    case 'documents': renderDocuments(body); break;
    case 'work': renderWork(body); break;
    default: break;
  }
  if (keepScroll) body.scrollTop = top;
}

function backButton(body) {
  const b = S.panelBack;
  if (!b) return;
  body.append(h('button', { class: 'back', type: 'button', onclick: () => {
    showPanel(b.view, b.arg, { focus: true });
    requestAnimationFrame(() => { $('panelBody').scrollTop = S.panelScroll[b.view] || 0; });
  } }, icon('left', 'i sm'), b.label));
}

// ---- reader ----
function openReader(i, { from = 'map' } = {}) {
  if (i < 0 || i >= S.n) return;
  let back = null;
  if (panel.isOpen && S.panelView && S.panelView !== 'reader' && S.panelView !== 'work') {
    const labels = { results: 'Back to results', connections: 'Back to connections', documents: 'Back to documents' };
    back = { view: S.panelView, arg: S.panelArg, label: labels[S.panelView] };
  } else if (S.panelView === 'reader' && S.panelBack) back = S.panelBack;
  setSelected(i);
  showPanel('reader', i, { back, focus: from !== 'nav' });
  if (from !== 'map' && S.view === 'map') flyTo(neighbourhood(i));
  if (from === 'list' || S.view === 'list') {
    const idx = list.findRow((r) => r.t === 'p' && r.i === i);
    if (idx >= 0) list.scrollToRow(idx, { onlyIfHidden: true, align: 'center' });
  }
}

function renderReader(body, i) {
  const p = S.passages[i];
  if (!p) { closePanel(); return; }
  const doc = docOfIndex(i), dn = S.docOf[i];
  const title = docTitle(doc);
  $('panelTitle').textContent = title;
  backButton(body);
  const seq = S.docPassages.get(p.doc) || [i];
  const pos = seq.indexOf(i);
  const where = [doc?.name !== title ? doc?.name : null, p.page ? `page ${p.page}` : null].filter(Boolean).join(', ');
  body.append(h('p', { class: 'note num' }, where || `Passage ${pos + 1} of ${seq.length}`));

  const ul = h('ul', { class: 'ctx-list', 'aria-label': 'Passage in context' });
  let lastHeading = null;
  const from = Math.max(0, pos - 2), to = Math.min(seq.length - 1, pos + 2);
  if (from > 0) ul.append(h('li', { class: 'gap', 'aria-hidden': 'true' }, '⁂'));
  for (let k = from; k <= to; k++) {
    const j = seq[k], q = S.passages[j];
    const hd = q.heading && q.heading !== lastHeading ? h('span', { class: 'hd' }, q.heading) : null;
    lastHeading = q.heading;
    if (j === i) {
      ul.append(h('li', null, h('p', { class: 'psg cur', id: 'readerCur' }, hd, h('span', { class: 'sr-only' }, 'Current passage: '), q.text)));
    } else {
      ul.append(h('li', null, h('button', { class: 'psg', type: 'button', 'aria-label': `Read the ${k < pos ? 'previous' : 'next'} passage: ${excerpt(q.text, 80)}`, onclick: () => openReader(j, { from: 'nav' }) }, hd, q.text)));
    }
  }
  if (to < seq.length - 1) ul.append(h('li', { class: 'gap', 'aria-hidden': 'true' }, '⁂'));
  body.append(ul);

  body.append(h('div', { class: 'pnav' },
    h('button', { class: 'btn sm quiet', type: 'button', disabled: pos <= 0, onclick: () => openReader(seq[pos - 1], { from: 'nav' }) }, icon('left', 'i sm'), 'Previous passage'),
    h('button', { class: 'btn sm quiet', type: 'button', disabled: pos >= seq.length - 1, onclick: () => openReader(seq[pos + 1], { from: 'nav' }) }, 'Next passage', icon('right', 'i sm'))));

  const showLabel = S.view === 'map' && !S.mapFailed ? 'Show this document on the map' : 'Show only this document';
  body.append(h('div', { class: 'acts' },
    h('button', { class: 'btn pri', type: 'button', onclick: () => moreLikeThis(i) }, icon('similar'), 'More like this'),
    h('button', { class: 'btn', type: 'button', onclick: () => focusDocs([dn]) }, icon('target'), showLabel)));

  const facts = h('dl', { class: 'facts' });
  const fact = (k, v) => { if (v) facts.append(h('dt', null, k), h('dd', null, v)); };
  fact('File', doc?.name);
  if (doc?.path && doc.path !== doc.name) fact('Path', doc.path);
  fact('Page', p.page ? (doc?.pages ? `${p.page} of ${doc.pages}` : String(p.page)) : null);
  fact('Section', p.heading);
  fact('Author', doc?.author);
  fact('Date', Number.isFinite(doc?.date) ? fmt.date(doc.date) : null);
  fact('Passage', `${pos + 1} of ${seq.length}`);
  if (validLayout() && i < S.layout.n) {
    const L = S.layout;
    const region = L.clusters[L.coarse[i]]?.label, place = L.clusters[L.fine[i]]?.label;
    fact('On the map', [region, place].filter(Boolean).join(', '));
  }
  body.append(h('section', { class: 'sec' }, h('h3', null, 'Details'), facts));

  if (S.docs.length > 1 && validLayout()) {
    const near = closestDocuments(dn, getPairs()).slice(0, 5);
    const sec = h('section', { class: 'sec' }, h('h3', null, 'Closest documents'));
    if (!near.length) sec.append(h('p', { class: 'note' }, 'No other document overlaps much with this one.'));
    else {
      const ul2 = h('ul', { class: 'items' });
      for (const { doc: od, score } of near) {
        const t = docTitle(S.docs[od]);
        ul2.append(h('li', { class: 'item' }, h('button', { class: 'hit', type: 'button', 'aria-label': `${t}, overlap ${Math.round(score * 100)} percent. Show both documents`, onclick: () => focusDocs([dn, od]) },
          h('span', { class: 'mt' }, h('span', { class: 't' }, h('span', { class: 'dot', style: { background: docColorCss(S.slots[od], DARK.matches), display: 'inline-block', marginRight: '8px' } }), t), scoreEl(score)))));
      }
      sec.append(ul2);
    }
    body.append(sec);
  }
}

// ---- results ----
function renderResults(body) {
  const hl = S.highlight, f = S.filter;
  if (hl && (hl.kind === 'meaning' || hl.kind === 'similar')) {
    $('panelTitle').textContent = hl.kind === 'meaning' ? 'Closest in meaning' : 'More like this';
    if (hl.kind === 'meaning') body.append(h('p', { class: 'lede' }, `“${hl.label}”`));
    else {
      const src = S.passages[hl.source];
      body.append(h('p', { class: 'lede' }, `Passages that read like this one from ${hl.label}:`));
      body.append(h('p', { class: 'psg cur', style: { fontSize: '16.5px' } }, excerpt(src.text, 220)));
    }
    body.append(h('p', { class: 'note' }, `${fmt.plural(hl.kind === 'similar' ? hl.indices.length - 1 : hl.indices.length, 'passage', 'passages')}, strongest first. They are marked in gold on the map.`));
    const ul = h('ul', { class: 'items', style: { marginTop: '14px' }, 'aria-label': 'Results' });
    for (let k = 0; k < hl.indices.length; k++) {
      const i = hl.indices[k];
      if (hl.kind === 'similar' && i === hl.source) continue;
      ul.append(h('li', { class: 'item' }, hitButton(i, hl.scores ? hl.scores[k] : null, null)));
    }
    body.append(ul);
    return;
  }
  if (f) {
    $('panelTitle').textContent = 'Passages with these words';
    body.append(h('p', { class: 'lede' }, `“${f.query}”`));
    body.append(h('p', { class: 'note' }, f.count ? `${fmt.plural(f.count, 'passage contains', 'passages contain')} every word. Other passages are hidden on the map.` : 'No passage contains all of these words.'));
    const ul = h('ul', { class: 'items', style: { marginTop: '14px' }, 'aria-label': 'Matching passages' });
    let shown = 0;
    for (const i of groupOrder()) {
      if (!f.mask[i]) continue;
      ul.append(h('li', { class: 'item' }, hitButton(i, null, f.terms)));
      if (++shown >= 200) break;
    }
    body.append(ul);
    if (f.count > 200) body.append(h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => setView('list') }, icon('list'), `Show all ${fmt.int(f.count)} in the list view`)));
    return;
  }
  closePanel();
}

function hitButton(i, score, terms) {
  const p = S.passages[i], doc = docOfIndex(i);
  const t = docTitle(doc);
  const where = p.page ? `page ${p.page}` : `passage ${p.i + 1}`;
  const ex = h('span', { class: 'ex' });
  highlightInto(ex, terms ? excerptAround(p.text, terms, 260) : excerpt(p.text, 260), terms);
  return h('button', { class: 'hit', type: 'button', onclick: () => openReader(i, { from: 'results' }) },
    h('span', { class: 'mt' }, h('span', { class: 't' }, `${t}, ${where}`), score != null ? scoreEl(score) : null), ex);
}

// ---- connections ----
function getPairs() {
  if (S.pairs) return S.pairs;
  if (!validLayout() || !S.layout.knn || S.docs.length < 2) return (S.pairs = []);
  try {
    const n = S.layout.n;
    S.pairs = documentOverlap({ knn: S.layout.knn, k: S.layout.k, docIndex: S.docOf.subarray(0, n), nDocs: S.docs.length, vectors: vectors().subarray(0, n * DIMS), dims: DIMS });
  } catch (e) {
    console.error(e);
    S.pairs = [];
  }
  return S.pairs;
}

function renderConnections(body) {
  $('panelTitle').textContent = 'Connections';
  const docsWithText = S.docCounts.filter((c) => c > 0).length;
  if (docsWithText < 2) { body.append(h('p', { class: 'lede' }, 'Add another document to see where documents overlap.')); return; }
  if (!validLayout()) { body.append(h('p', { class: 'lede' }, 'Connections appear once the map is drawn.')); return; }
  const pairs = getPairs();
  body.append(h('p', { class: 'lede' }, 'Documents that overlap most, measured by how often passages from one sit among the nearest neighbours of passages from the other.'));
  if (!pairs.length) { body.append(h('p', { class: 'note' }, 'No two documents overlap much yet.')); return; }
  if (!S.termStats) S.termStats = docTermStats(S.passages, S.docOf, S.docs.length);
  const ul = h('ul', { class: 'items', 'aria-label': 'Overlapping document pairs' });
  const limit = S.panelArg?.limit || 40;
  for (const pr of pairs.slice(0, limit)) ul.append(h('li', { class: 'item' }, pairEl(pr)));
  body.append(ul);
  if (pairs.length > limit) {
    body.append(h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => { S.panelArg = { limit: limit + 40 }; renderPanel({ keepScroll: true }); } }, `Show ${Math.min(40, pairs.length - limit)} more pairs`)));
  }
}

function pairEl(pr) {
  const dark = DARK.matches;
  const A = S.docs[pr.a], B = S.docs[pr.b];
  const pct = Math.round(pr.score * 100);
  const terms = sharedTerms(S.termStats, pr.a, pr.b, 4);
  const el = h('div', { class: 'pair' },
    h('div', { class: 'who' },
      h('span', null, h('span', { class: 'dot', style: { background: docColorCss(S.slots[pr.a], dark) } }), docTitle(A)),
      h('span', null, h('span', { class: 'dot', style: { background: docColorCss(S.slots[pr.b], dark) } }), docTitle(B))),
    h('div', { class: 'ov num' }, h('i', { 'aria-hidden': 'true' }, h('b', { style: { width: `${Math.max(2, pct)}%` } })),
      `${pct}% overlap, ${fmt.plural(pr.links, 'close link', 'close links')}`),
    terms.length ? h('p', { class: 'note' }, 'Shared terms: ', h('b', null, terms.join(', '))) : null);
  const ex = pr.examples?.[0];
  if (ex) {
    const [pa, pb] = ex;
    el.append(h('div', { class: 'eg' },
      h('button', { type: 'button', 'aria-label': `Read from ${docTitle(A)}: ${excerpt(S.passages[pa].text, 80)}`, onclick: () => openReader(pa, { from: 'results' }) }, excerpt(S.passages[pa].text, 200)),
      h('button', { type: 'button', 'aria-label': `Read from ${docTitle(B)}: ${excerpt(S.passages[pb].text, 80)}`, onclick: () => openReader(pb, { from: 'results' }) }, excerpt(S.passages[pb].text, 200))));
  }
  el.append(h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => focusDocs([pr.a, pr.b]) }, icon('target', 'i sm'), S.view === 'map' ? 'Show both on the map' : 'Show both documents')));
  return el;
}

// ---- documents ----
function renderDocuments(body) {
  $('panelTitle').textContent = 'Documents';
  const dark = DARK.matches;
  body.append(h('p', { class: 'lede num' }, S.docs.length ? `${fmt.plural(S.docs.length, 'document', 'documents')}, ${fmt.plural(S.n, 'passage', 'passages')}.` : 'No documents yet.'));
  body.append(h('div', { class: 'acts', style: { marginTop: '0' } },
    h('button', { class: 'btn', type: 'button', onclick: () => $('fileInput').click() }, icon('file'), 'Add files'),
    h('button', { class: 'btn', type: 'button', onclick: () => $('folderInput').click() }, icon('folder'), 'Add a folder')));
  const order = S.docs.map((d, k) => k).sort((a, b) => docTitle(S.docs[a]).localeCompare(docTitle(S.docs[b]), undefined, { numeric: true }));
  const ul = h('ul', { class: 'items', style: { marginTop: '18px' }, 'aria-label': 'Documents' });
  for (const k of order) {
    const d = S.docs[k];
    const count = S.docCounts[k];
    const bits = [TYPE_NAMES[d.type] || d.type, d.pages ? fmt.plural(d.pages, 'page', 'pages') : null, fmt.plural(count, 'passage', 'passages'), Number.isFinite(d.date) ? fmt.date(d.date) : null].filter(Boolean);
    ul.append(h('li', { class: 'item doc' },
      h('p', { class: 'ttl' }, count ? h('span', { class: 'dot', style: { background: docColorCss(S.slots[k], dark) } }) : icon('warn', 'i sm'), h('span', null, docTitle(d))),
      h('p', { class: 'note sub num' }, d.path && d.path !== d.name ? d.path : d.name, h('br'), bits.join(', ')),
      d.status !== 'ok' || !count ? h('p', { class: 'warn' }, d.note || (d.status === 'scan' ? 'This PDF is a scan with no text layer.' : 'No readable text was found in this file.')) : null,
      h('div', { class: 'acts' },
        count ? h('button', { class: 'btn sm', type: 'button', onclick: () => focusDocs([k]) }, icon('target', 'i sm'), S.view === 'map' ? 'Show on the map' : 'Show its passages') : null,
        h('button', { class: 'btn sm quiet', type: 'button', 'aria-label': `Remove ${docTitle(d)}`, onclick: () => removeDocument(d.id) }, icon('trash', 'i sm'), 'Remove'))));
  }
  body.append(ul);
}

// ---- work (adding files) ----
const renderWorkSoon = throttle(() => { if (panel.isOpen && S.panelView === 'work') renderPanel({ keepScroll: true }); }, 250);

function renderWork(body) {
  const w = S.work;
  $('panelTitle').textContent = 'Adding files';
  if (!w) { body.append(h('p', { class: 'lede' }, 'Nothing is being added right now.')); return; }
  const prog = h('div', { class: 'progress' });
  prog.append(h('p', { class: 'big num' }, w.headline || 'Getting ready'));
  if (w.detail) prog.append(h('p', { class: 'small' }, w.detail));
  if (w.fraction !== undefined && !w.finished) {
    const bar = h('div', { class: 'bar' + (w.fraction === null ? ' indef' : ''), role: 'progressbar', 'aria-label': w.headline || 'Progress', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i', { style: { width: w.fraction === null ? '' : `${Math.round(w.fraction * 100)}%` } }));
    if (w.fraction !== null) bar.setAttribute('aria-valuenow', String(Math.round(w.fraction * 100)));
    prog.append(bar);
  }
  body.append(prog);
  body.append(h('div', { class: 'acts' }, w.finished
    ? h('button', { class: 'btn', type: 'button', onclick: closePanel }, 'Done')
    : h('button', { class: 'btn', type: 'button', onclick: () => { S.abort?.abort(); w.headline = 'Stopping…'; renderWorkSoon(); } }, 'Stop')));
  const ul = h('ul', { class: 'files', 'aria-label': 'Files' });
  const MAX = 400;
  for (const f of w.files.slice(0, MAX)) {
    const [ic, label, ok] = fileState(f);
    ul.append(h('li', { class: f.state === 'reading' || f.state === 'embedding' ? 'on' : '' },
      h('span', { class: 'fi' }, icon(ic, 'i sm')),
      h('span', { class: 'fn', title: f.path }, f.name),
      h('span', { class: 'fs num' + (ok ? ' ok' : '') }, label),
      f.note && f.state !== 'skipped' ? h('span', { class: 'fnote' }, f.note) : null));
  }
  body.append(ul);
  if (w.files.length > MAX) body.append(h('p', { class: 'note', style: { marginTop: '10px' } }, `and ${fmt.plural(w.files.length - MAX, 'more file', 'more files')}`));
}

function fileState(f) {
  switch (f.state) {
    case 'waiting': return ['dot', 'Waiting', false];
    case 'reading': return ['file', f.progress ? `Reading, ${Math.round(f.progress * 100)}%` : 'Reading', false];
    case 'read': return ['file', fmt.plural(f.count, 'passage', 'passages'), true];
    case 'embedding': return ['similar', f.embedDone ? `${fmt.int(f.embedDone)} of ${fmt.int(f.count)}` : 'Reading passages', false];
    case 'saved': return ['check', fmt.plural(f.count, 'passage', 'passages'), true];
    case 'scan': return ['warn', 'Scan, no text', false];
    case 'empty': return ['warn', 'No text', false];
    case 'error': return ['warn', 'Couldn’t read', false];
    case 'skipped': return ['check', 'Already added', false];
    case 'stopped': return ['dot', 'Not added', false];
    default: return ['dot', '', false];
  }
}

// ---------------------------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------------------------
function getEmbedder() {
  const prefer = prefs.get('backend', 'auto') === 'wasm' ? 'wasm' : 'auto';
  if (S.embedder && S.embedderPrefer === prefer) return S.embedder;
  if (S.embedder) { try { S.embedder.dispose(); } catch { /* already gone */ } }
  S.embedder = createEmbedder({ prefer });
  S.embedderPrefer = prefer;
  S.modelReady = false;
  S.modelLoading = null;
  return S.embedder;
}

async function backendChoices() {
  try {
    const [auto, small] = await Promise.all([chooseBackend('auto'), chooseBackend('wasm')]);
    return { auto, small };
  } catch {
    const small = { device: 'wasm', dtype: 'q8', downloadBytes: MODEL.bytes.q8, reason: '' };
    return { auto: small, small };
  }
}

// Asks once before the one-time download. Resolves true if the model is (or may now be) downloaded.
async function askDownload(purpose) {
  const { auto, small } = await backendChoices();
  const offer = auto.device === 'webgpu' && auto.downloadBytes !== small.downloadBytes;
  const pref = prefs.get('backend', 'auto');
  const chosen = offer && pref !== 'wasm' ? auto : small;
  const intro = purpose === 'search'
    ? 'To search by meaning, Corpus reads your question with the same small language model it uses for your files. It runs on this device.'
    : 'Corpus reads with a small language model that runs on this device.';
  const sizeP = h('p', null, `It downloads once: ${fmt.bytes(chosen.downloadBytes)}. After that it works offline, and your files are never uploaded.`);
  const body = [h('p', null, intro), sizeP];
  let rFast = null, rSmall = null;
  if (offer) {
    rFast = h('input', { type: 'radio', name: 'dl', value: 'auto' });
    rSmall = h('input', { type: 'radio', name: 'dl', value: 'wasm' });
    (pref === 'wasm' ? rSmall : rFast).checked = true;
    const update = () => { sizeP.textContent = `It downloads once: ${fmt.bytes((rSmall.checked ? small : auto).downloadBytes)}. After that it works offline, and your files are never uploaded.`; };
    rFast.addEventListener('change', update); rSmall.addEventListener('change', update);
    body.push(h('fieldset', { class: 'choice' }, h('legend', null, 'Choose a version'),
      h('label', null, rFast, h('span', { class: 't' }, 'Faster'), h('span', { class: 's' }, fmt.bytes(auto.downloadBytes)), h('span', { class: 'd' }, 'Runs on your graphics card. Best for large collections.')),
      h('label', null, rSmall, h('span', { class: 't' }, 'Smaller download'), h('span', { class: 's' }, fmt.bytes(small.downloadBytes)), h('span', { class: 'd' }, 'Runs on the processor. Slower on big folders, with nearly identical results.'))));
  }
  body.push(h('p', { class: 'note' }, `The model is ${MODEL.name}, ${MODEL.params} parameters, ${MODEL.licence} licence. It stays in this browser until you delete it.`));
  const v = await openDialog({
    title: 'Download the reading model',
    body,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Download and continue', value: 'ok', kind: 'pri', autofocus: true }],
  });
  if (v !== 'ok') return false;
  if (offer) prefs.set('backend', rSmall.checked ? 'wasm' : 'auto');
  getEmbedder();
  return true;
}

async function ensureModelConsent(purpose) {
  if (S.modelReady) return true;
  const emb = getEmbedder();
  let downloaded = false;
  try { downloaded = await emb.isDownloaded(); } catch { downloaded = false; }
  if (downloaded) return true;
  return askDownload(purpose);
}

function loadModel() {
  if (S.modelReady) return Promise.resolve(S.embedder);
  if (S.modelLoading) return S.modelLoading;
  const emb = getEmbedder();
  setStatus('model', { text: 'Preparing the reading model', fraction: null });
  S.modelLoading = emb.load({
    onProgress: (ev) => {
      if (!ev) return;
      if (ev.note) { toast(ev.note); return; }
      if (ev.total > 0) {
        setStatus('model', { text: `Downloading the reading model, ${fmt.bytes(ev.loaded)} of ${fmt.bytes(ev.total)}`, fraction: ev.loaded / ev.total });
        if (S.work && !S.work.embedding) { S.work.modelLine = `Downloading the reading model, ${fmt.bytes(ev.loaded)} of ${fmt.bytes(ev.total)}`; }
      }
    },
  }).then(() => {
    S.modelReady = true;
    clearStatus('model');
    return emb;
  }, (e) => {
    S.modelLoading = null;
    clearStatus('model');
    console.error(e);
    throw new Error(e?.message && !/^\s*$/.test(e.message) ? e.message : "The reading model didn't download. Check your connection, then try again.");
  });
  return S.modelLoading;
}

async function ensureModel(purpose) {
  const ok = await ensureModelConsent(purpose);
  if (!ok) return false;
  try { await loadModel(); return true; } catch (e) { toast(e.message); return false; }
}

// ---------------------------------------------------------------------------------------------
// Exclusive jobs (adding, importing, re-mapping) and the queue of dropped files
// ---------------------------------------------------------------------------------------------
function exclusive(fn) {
  if (S.busy || S.deleting) { toast('Corpus is still working. Try again when it finishes.'); return Promise.resolve(undefined); }
  S.busy = true;
  S.abort = new AbortController();
  renderChrome();
  let job = null;
  job = (async () => {
    try {
      return await fn(S.abort.signal);
    } catch (e) {
      if (!isAbort(e)) { console.error(e); toast(e.message || 'Something went wrong. Try again.'); }
      return undefined;
    } finally {
      S.busy = false;
      S.abort = null;
      if (S.job === job) S.job = null;
      renderChrome();
      if (S.queue.length && !S.deleting) { const next = S.queue.splice(0); setTimeout(() => addFiles(next), 0); }
    }
  })();
  S.job = job;
  return job;
}

// Everything was deleted while a job was running: its results must not be saved or shown.
const stale = (gen) => gen !== S.gen;
function checkGen(gen) { if (stale(gen)) throw new DOMException('Everything was deleted.', 'AbortError'); }

async function docIdFor(file, path) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${path}|${file.size}|${file.lastModified}`));
    return Array.from(new Uint8Array(buf).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

async function resetStore() {
  try { await (await getStore()).clear(); } catch (e) { console.warn(e); }
  S.store = null;
  resetView();
}

// The in-memory half of a reset: forget the corpus on screen, keep what is stored.
function resetView() {
  if (S.map) { try { S.map.destroy(); } catch { /* ignore */ } S.map = null; }
  $('mapHost').hidden = true;
  // A finished add-files report belongs to the corpus being replaced; a running one stays visible.
  if (panel.isOpen && (S.panelView !== 'work' || !S.work || S.work.finished)) closePanel();
  list.setRows([]);
  setCorpus({});
  clearStatus('remap');
  $('q').value = '';
  renderChrome();
  renderLegend();
}

// ---------------------------------------------------------------------------------------------
// Adding files
// ---------------------------------------------------------------------------------------------
async function addFiles(items) {
  const supported = items.filter((x) => x && x.file && isSupported(x.file));
  if (!supported.length) {
    toast(items.length ? 'None of those can be read. Corpus reads PDF, Markdown, text and Word (.docx) files.' : 'No files were found there.');
    return;
  }
  if (S.busy) {
    S.queue.push(...supported);
    toast(`${fmt.plural(supported.length, 'file', 'files')} will be added when the current job finishes`);
    return;
  }
  await exclusive(async (signal) => {
    const gen = S.gen;
    // Stop must not wait for work that ignores the signal (the model download, reading a big PDF).
    const untilAbort = (p) => {
      if (signal.aborted) return Promise.reject(new DOMException('Stopped', 'AbortError'));
      const stop = new Promise((_, rej) => signal.addEventListener('abort', () => rej(new DOMException('Stopped', 'AbortError')), { once: true }));
      stop.catch(() => {});
      return Promise.race([p, stop]);
    };
    // A record without passages (an error, a scan, an empty file) can be retried by adding the file again.
    const already = (id) => S.docById.get(id)?.status === 'ok';
    const w = S.work = {
      files: supported.map(({ file, path }) => ({ file, path: path || file.name, name: file.name, state: 'waiting', note: '', count: 0, id: null })),
      headline: 'Getting ready', detail: '', fraction: null, finished: false,
    };
    // Skip files already in the corpus (and duplicates within this drop).
    const seen = new Set();
    for (const f of w.files) {
      f.id = await docIdFor(f.file, f.path);
      if (f.id && (already(f.id) || seen.has(f.id))) { f.state = 'skipped'; f.note = 'Already in the corpus'; }
      if (f.id) seen.add(f.id);
    }
    const todo = w.files.filter((f) => f.state === 'waiting');
    if (!todo.length) {
      S.work = null;
      toast(supported.length === 1 ? 'That file is already in the corpus' : 'Those files are already in the corpus');
      return;
    }
    if (!(await ensureModelConsent('add'))) {
      S.work = null;
      toast('Nothing was added. The reading model is needed to place passages on the map.');
      return;
    }
    if (S.meta.isSample && S.docs.length) {
      await resetStore();
      toast('Cleared the example to make room for your files');
    }
    showPanel('work', null, { focus: false });
    announce(`Adding ${fmt.plural(todo.length, 'file', 'files')}.`);
    // Start the model download while files are being read.
    const modelP = loadModel().then((e) => e, (e) => e instanceof Error ? e : new Error(String(e)));

    let added = 0, addedDocs = 0;
    try {
    // 1. Read every file.
    let readCount = 0;
    const stopped = () => signal.aborted;
    for (const f of todo) {
      if (stopped()) break;
      f.state = 'reading';
      w.headline = `Reading ${fmt.int(readCount + 1)} of ${fmt.plural(todo.length, 'file', 'files')}`;
      w.detail = w.modelLine || f.name;
      w.fraction = readCount / todo.length;
      setStatus('work', { text: w.headline, fraction: w.fraction, action: { label: 'Details', fn: () => showPanel('work') } });
      renderWorkSoon();
      let res;
      try {
        res = await untilAbort(extractFile(f.file, f.path, { onProgress: (p) => { f.progress = p; renderWorkSoon(); } }));
      } catch (e) {
        if (isAbort(e)) break;
        throw e;
      }
      readCount++;
      f.doc = res.doc;
      f.passages = res.passages || [];
      f.count = f.passages.length;
      f.note = res.doc.note || '';
      if (already(res.doc.id)) { f.state = 'skipped'; f.note = 'Already in the corpus'; continue; }
      if (res.doc.status === 'ok' && f.count) f.state = 'read';
      else {
        f.state = res.doc.status === 'scan' ? 'scan' : res.doc.status === 'error' ? 'error' : 'empty';
        if (!f.note) f.note = f.state === 'empty' ? 'No readable text was found in this file.' : '';
        // Keep a record so the Documents view can explain what happened.
        await commitDocument({ ...res.doc, passageCount: 0 }, [], new Float32Array(0));
      }
    }

    // 2. Embed and save each document as soon as its vectors are ready.
    const toEmbed = todo.filter((f) => f.state === 'read');
    const total = toEmbed.reduce((s, f) => s + f.count, 0);
    if (toEmbed.length && !stopped()) {
      w.headline = 'Preparing the reading model';
      w.detail = w.modelLine || '';
      w.fraction = null;
      setStatus('work', { text: w.headline, fraction: null, action: { label: 'Details', fn: () => showPanel('work') } });
      renderWorkSoon();
      let emb = null;
      try { emb = await untilAbort(modelP); } catch (e) { if (!isAbort(e)) throw e; }
      if (emb instanceof Error) throw emb;
      if (emb) w.embedding = true;
      const e0 = performance.now();
      for (const f of emb ? toEmbed : []) {
        if (stopped()) break;
        f.state = 'embedding';
        const base = added;
        const progress = (done) => {
          f.embedDone = done;
          const all = base + done;
          const secs = (performance.now() - e0) / 1000;
          const rate = secs > 1.5 ? all / secs : 0;
          w.headline = `Reading passages, ${fmt.int(all)} of ${fmt.int(total)}`;
          w.detail = rate ? `${fmt.int(rate)} a second, ${fmt.eta((total - all) / rate)}` : f.name;
          w.fraction = total ? all / total : null;
          setStatus('work', { text: w.headline, fraction: w.fraction, action: { label: 'Details', fn: () => showPanel('work') } });
          renderWorkSoon();
        };
        progress(0);
        let vecs;
        try {
          vecs = await emb.embed(f.passages.map((p) => p.text), { onProgress: (d) => progress(d), signal });
        } catch (e) {
          if (isAbort(e) || stopped()) break;
          throw e;
        }
        await commitDocument(f.doc, f.passages, vecs);
        f.state = 'saved';
        added += f.count; addedDocs++;
        renderWorkSoon();
      }
    }
    for (const f of todo) if (f.state === 'read' || f.state === 'embedding' || f.state === 'waiting' || f.state === 'reading') f.state = 'stopped';
    if (stale(gen)) return;
    rebuildDerived();
    renderChrome();
    renderLegend();
    if (S.filter) applyWords(S.filter.query);
    rebuildList({ keepScroll: true });
    if (addedDocs) navigator.storage?.persist?.().catch(() => {});

    // 3. Lay out the map. If Stop was pressed while reading passages, what was saved still gets placed;
    // a fresh controller lets Stop interrupt the layout too.
    if (added > 0 || (S.n && !validLayout())) {
      let layoutSignal = signal;
      if (signal.aborted) { S.abort = new AbortController(); layoutSignal = S.abort.signal; }
      w.headline = 'Arranging the map';
      w.detail = '';
      w.fraction = null;
      renderWorkSoon();
      try {
        await updateLayout(layoutSignal, (stage, frac) => {
          w.headline = STAGES[stage] || 'Arranging the map';
          w.fraction = frac;
          renderWorkSoon();
        });
      } catch (e) {
        if (!isAbort(e)) throw e;
        if (stale(gen)) return;
        setStatus('remap', { text: 'The map was not updated.', action: { label: 'Re-map', fn: remap } });
      }
      if (stale(gen)) return;
    } else if (validLayout() && S.layout.n === S.n && todo.some((f) => f.doc)) {
      // Only passage-less records (scans, unreadable files) were saved. The store marked the saved
      // layout stale when they were written; it still covers every passage, so save it again.
      try { await (await getStore()).saveLayout(S.layout); } catch (e) { console.warn('Could not save the layout', e); }
    }
    } catch (e) {
      if (stale(gen)) throw e;
      // Whatever was saved stays saved; say what happened in the panel, not only in a toast.
      for (const f of todo) if (['read', 'embedding', 'waiting', 'reading'].includes(f.state)) f.state = 'stopped';
      w.finished = true;
      w.headline = addedDocs ? `Added ${fmt.plural(addedDocs, 'document', 'documents')}, then stopped.` : 'Adding files stopped.';
      w.detail = e.message || 'Something went wrong.';
      rebuildDerived();
      clearStatus('work');
      renderChrome();
      renderLegend();
      if (S.filter) applyWords(S.filter.query);
      rebuildList({ keepScroll: true });
      if (S.n && (!validLayout() || S.layout.n < S.n)) setStatus('remap', { text: 'Some passages are not on the map yet.', action: { label: 'Re-map', fn: remap } });
      if (panel.isOpen && S.panelView === 'work') renderPanel({ keepScroll: true });
      throw e;
    }

    // 4. Report.
    const scans = todo.filter((f) => f.state === 'scan').length;
    const failed = todo.filter((f) => f.state === 'error' || f.state === 'empty').length;
    const skipped = w.files.filter((f) => f.state === 'skipped').length;
    const parts = [];
    parts.push(addedDocs ? `Added ${fmt.plural(addedDocs, 'document', 'documents')}, ${fmt.plural(added, 'passage', 'passages')}.` : 'No new passages were added.');
    if (scans) parts.push(scans === 1 ? '1 PDF is a scan with no text.' : `${scans} PDFs are scans with no text.`);
    if (failed) parts.push(`${fmt.plural(failed, 'file', 'files')} could not be read.`);
    if (skipped) parts.push(`${fmt.plural(skipped, 'file was', 'files were')} already in the corpus.`);
    if (signal.aborted) parts.unshift('Stopped.');
    w.headline = parts[0];
    w.detail = parts.slice(1).join(' ');
    w.finished = true;
    clearStatus('work');
    renderWorkSoon.flush?.();
    if (panel.isOpen && S.panelView === 'work') renderPanel({ keepScroll: true });
    announce(parts.join(' '));
    if (!(panel.isOpen && S.panelView === 'work')) toast(parts.join(' '));
  });
  clearStatus('work');
}

// Persist one document and append it to the in-memory corpus.
async function commitDocument(doc, rawPassages, vecs) {
  const gen = S.gen;
  const start = nextId();
  const ps = rawPassages.map((p, k) => ({ id: start + k, doc: doc.id, i: Number.isFinite(p.i) ? p.i : k, page: p.page ?? null, heading: p.heading || '', text: p.text }));
  const full = { ...doc, passageCount: ps.length, addedAt: doc.addedAt || Date.now() };
  const store = await getStore();
  checkGen(gen);
  await store.addDocument(full, ps, vecs);
  checkGen(gen);
  // Retrying a file that failed before: the store replaced its old record, so drop it here too.
  if (S.docById.has(full.id)) {
    S.docs = S.docs.filter((d) => d.id !== full.id);
    S.docById = new Map(S.docs.map((d) => [d.id, d]));
    S.docNum = new Map(S.docs.map((d, k) => [d.id, k]));
  }
  S.docs.push(full);
  S.docById.set(full.id, full);
  S.docNum.set(full.id, S.docs.length - 1);
  if (ps.length) {
    appendVectors(vecs);
    for (const p of ps) S.passages.push(p);
    S.n += ps.length;
  }
  S.meta.nextId = start + ps.length;
  await saveMeta({ isSample: false });
  checkGen(gen);
  $('summary').textContent = `${fmt.plural(S.n, 'passage', 'passages')} from ${fmt.plural(S.docs.filter((d) => d.passageCount > 0).length, 'document', 'documents')}`;
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------
async function updateLayout(signal, onStage, { force = false } = {}) {
  if (!S.n) return;
  const L = validLayout() ? S.layout : null;
  const oldN = L ? L.n : 0, add = S.n - oldN;
  if (force || !L || oldN < 20 || add > 0.25 * oldN) return doFullLayout(signal, onStage);
  if (add > 0) return doPlaceNew(signal, onStage);
}

async function doFullLayout(signal, onStage) {
  const gen = S.gen;
  const n = S.n;
  const label = (stage, f) => {
    const text = STAGES[stage] || 'Arranging the map';
    setStatus('layout', { text: f > 0 ? `${text}, ${Math.round(f * 100)}%` : text, fraction: f ?? null });
    onStage?.(stage, f);
  };
  label('neighbours', 0);
  announce('Arranging the map. Related passages drift together.');
  // During the run, colour by document (regions are not known yet).
  const frameColours = computeColors({ n, mode: S.colourBy === 'date' ? 'date' : 'doc', docOf: S.docOf, slots: S.slots, docT: S.docT, dark: DARK.matches });
  let first = true;
  const showFrames = S.view === 'map' && !S.mapFailed;
  S.layingOut = showFrames;
  if (showFrames && ensureMap()) {
    $('mapHost').hidden = false;
    $('plate').hidden = true;
    $('key').hidden = true;
    S.map.resize();
    S.map.setEmphasis(null); S.map.setFilter(null); S.map.setLabels([]); S.map.setSelected(-1);
  }
  try {
    const layout = await runLayout({
      vectors: vectors().slice(), n, dims: DIMS, texts: S.passages.map((p) => p.text), signal,
      onFrame: (xy) => {
        if (!showFrames || !S.map || signal.aborted) return;
        // Frames arrive about every 120 ms; a slightly longer linear tween joins them into one drift.
        S.map.setPositions(xy, { animate: !first, duration: 140 });
        if (first) { S.map.setColors(frameColours); S.map.flyTo(null, { duration: 0 }); first = false; }
      },
      onProgress: (stage, f) => label(stage, f),
    });
    checkGen(gen);
    S.layout = layout;
    S.layingOut = false;
    rebuildLayoutDerived();
    try { await (await getStore()).saveLayout(layout); } catch (e) { console.warn('Could not save the layout', e); }
    checkGen(gen);
    clearStatus('remap');
    afterLayout({ animate: !first });
    if (S.view === 'map' && S.map && !S.highlight) S.map.flyTo(null);
    announce(`The map is ready: ${fmt.plural(n, 'passage', 'passages')} in ${fmt.plural(S.regions.length, 'region', 'regions')}.`);
  } finally {
    clearStatus('layout');
    if (S.layingOut) {
      // Stopped or failed mid-run: put the previous map (if any) back.
      S.layingOut = false;
      if (S.map) { try { S.map.destroy(); } catch { /* ignore */ } S.map = null; }
      renderChrome();
      refreshMap();
    }
  }
}

async function doPlaceNew(signal, onStage) {
  const gen = S.gen;
  setStatus('layout', { text: 'Placing new passages', fraction: null });
  onStage?.('arranging', null);
  try {
    const layout = await placeNew({ vectors: vectors().slice(), n: S.n, dims: DIMS, texts: S.passages.map((p) => p.text), prev: S.layout, signal });
    checkGen(gen);
    S.layout = layout;
    rebuildLayoutDerived();
    try { await (await getStore()).saveLayout(layout); } catch (e) { console.warn('Could not save the layout', e); }
    checkGen(gen);
    afterLayout({ animate: true });
  } finally {
    clearStatus('layout');
  }
}

function afterLayout({ animate }) {
  S.mapDirty = true;
  renderChrome();
  refreshMap({ animate });
  renderLegend();
  if (S.view === 'list') rebuildList({ keepScroll: true });
  if (S.layout && S.layout.full === false) {
    setStatus('remap', { text: 'New passages sit near their closest neighbours.', action: { label: 'Re-map', fn: remap } });
  }
  if (panel.isOpen && (S.panelView === 'connections' || S.panelView === 'reader')) renderPanel({ keepScroll: true });
}

function remap() {
  if (!S.n) return;
  closeMenu();
  exclusive(async (signal) => {
    clearSearch();
    try { await doFullLayout(signal); }
    catch (e) { if (isAbort(e)) toast('Re-mapping stopped. The previous map is kept.'); else throw e; refreshMap(); }
  });
}

// ---------------------------------------------------------------------------------------------
// Removing a document, importing, exporting, the example, deleting everything
// ---------------------------------------------------------------------------------------------
async function removeDocument(docId) {
  const doc = S.docById.get(docId);
  if (!doc) return;
  const dn = S.docNum.get(docId);
  const count = S.docCounts[dn] || 0;
  const v = await openDialog({
    title: `Remove “${docTitle(doc)}”?`,
    body: [h('p', null, count ? `Its ${fmt.plural(count, 'passage', 'passages')} leave the map. The file on your computer is not touched.` : 'It leaves the list of documents. The file on your computer is not touched.')],
    actions: [{ label: 'Keep it', value: 'keep' }, { label: 'Remove', value: 'ok', kind: 'danger' }],
  });
  if (v !== 'ok') return;
  await exclusive(async () => {
    await (await getStore()).removeDocument(docId);
    const oldL = validLayout() ? S.layout : null;
    const keep = [];
    for (let i = 0; i < S.n; i++) if (S.passages[i].doc !== docId) keep.push(i);
    const V = vectors();
    const nv = new Float32Array(Math.max(keep.length * DIMS, DIMS * 1024));
    keep.forEach((old, k) => nv.set(V.subarray(old * DIMS, (old + 1) * DIMS), k * DIMS));
    const passages = keep.map((old) => S.passages[old]);
    let layout = null;
    // A passage-less document (a scan) leaves the map untouched; otherwise trim the removed points.
    if (oldL && keep.length) layout = keep.length === S.n ? oldL : subsetLayout(oldL, keep);
    S.docs = S.docs.filter((d) => d.id !== docId);
    S.passages = passages;
    S.n = passages.length;
    S.vecBuf = nv;
    S.layout = layout;
    S.highlight = null; S.filter = null; S.selected = -1;
    $('q').value = '';
    rebuildDerived();
    if (layout) {
      try { await (await getStore()).saveLayout(layout); } catch (e) { console.warn(e); }
    }
    if (S.map) { try { S.map.destroy(); } catch { /* ignore */ } S.map = null; }
    renderChrome();
    renderLegend();
    refreshMap();
    if (S.view === 'list') rebuildList();
    if (panel.isOpen) { if (S.panelView === 'reader') closePanel(); else renderPanel({ keepScroll: true }); }
    if (count && layout && layout.full === false) setStatus('remap', { text: 'The map was trimmed, not redrawn.', action: { label: 'Re-map', fn: remap } });
    if (!S.n) clearStatus('remap');
    // The toast is itself a polite live region, so it is not announced a second time.
    toast(`Removed “${docTitle(doc)}”`);
  });
  if (S.n && !validLayout()) exclusive((signal) => updateLayout(signal));
}

// Drop removed points from a layout without re-running UMAP: positions stay put.
function subsetLayout(L, keep) {
  const placed = keep.filter((old) => old < L.n);
  const m = placed.length;
  if (!m) return null;
  const remap = new Int32Array(L.n).fill(-1);
  placed.forEach((old, k) => { remap[old] = k; });
  const xy = new Float32Array(2 * m), fine = new Int32Array(m), coarse = new Int32Array(m);
  const k = L.k || 0;
  const knn = new Int32Array(m * k).fill(-1);
  const sizes = new Int32Array((L.clusters || []).length);
  placed.forEach((old, j) => {
    xy[2 * j] = L.xy[2 * old]; xy[2 * j + 1] = L.xy[2 * old + 1];
    fine[j] = L.fine[old]; coarse[j] = L.coarse[old];
    if (fine[j] >= 0) sizes[fine[j]]++;
    if (coarse[j] >= 0) sizes[coarse[j]]++;
    let w = 0;
    for (let t = 0; t < k; t++) { const nb = L.knn[old * k + t]; const mapped = nb >= 0 ? remap[nb] : -1; if (mapped >= 0) knn[j * k + w++] = mapped; }
  });
  const clusters = (L.clusters || []).map((c, ci) => ({ ...c, size: sizes[ci], label: sizes[ci] ? c.label : '' }));
  return { n: m, xy, fine, coarse, clusters, knn, k, full: false, version: L.version || 1 };
}

async function confirmReplace(what) {
  if (!S.docs.length) return true;
  const v = await openDialog({
    title: 'Replace the current corpus?',
    body: [h('p', null, `${what} replaces the ${fmt.plural(S.docs.length, 'document', 'documents')} now in Corpus. Export first if you want to keep them.`)],
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Replace corpus', value: 'ok', kind: 'danger' }],
  });
  return v === 'ok';
}

async function importFlow(file) {
  closeMenu();
  if (!(await confirmReplace(`Importing “${file.name}”`))) return;
  await loadCorpusFile(file, { isSample: false });
}

async function loadCorpusFile(blob, { isSample }) {
  await exclusive(async (signal) => {
    const gen = S.gen;
    setStatus('import', { text: isSample ? 'Opening the example' : 'Opening the corpus', fraction: null });
    try {
      const data = await importCorpus(blob);
      checkGen(gen);
      setStatus('import', { text: isSample ? 'Opening the example' : 'Saving the corpus to this device', fraction: null });
      const store = await getStore();
      const dims = data.dims || DIMS;
      const docs = data.docs || [];
      const passages = (data.passages || []).map((p, k) => ({
        id: k,
        doc: typeof p.doc === 'number' ? docs[p.doc]?.id : p.doc,
        i: Number.isFinite(p.i) ? p.i : k, page: p.page ?? null, heading: p.heading || '', text: p.text || '',
      }));
      const byDoc = new Map(docs.map((d) => [d.id, []]));
      passages.forEach((p, k) => { byDoc.get(p.doc)?.push(k); });
      const denseDocs = docs.map((d) => ({ ...d, passageCount: (byDoc.get(d.id) || []).length }));
      const vecs = data.vectors.subarray(0, passages.length * dims);
      const layoutOk = data.layout && data.layout.n === passages.length && data.layout.xy;
      const meta = { ...(data.meta || {}), isSample: !!isSample, nextId: passages.length, model: data.model || data.meta?.model || MODEL.id, dims, createdAt: data.meta?.createdAt || Date.now() };
      // Stop is honoured before the write or not at all: one transaction replaces the old corpus,
      // so a failure (storage full, a closed connection) leaves it as it was.
      if (signal.aborted) return;
      checkGen(gen);
      await store.replaceAll({ docs: denseDocs, passages, vectors: vecs, layout: layoutOk ? data.layout : null, meta });
      checkGen(gen);
      resetView();
      setCorpus({ docs: denseDocs, passages, vectors: data.vectors, layout: layoutOk ? data.layout : null, meta });
      clearStatus('import');
      renderChrome();
      renderLegend();
      rebuildList();
      if (validLayout()) { refreshMap(); if (S.map) S.map.flyTo(null); }
      else await updateLayout(signal);
      const msg = isSample
        ? `Opened the example: ${fmt.plural(docs.length, 'document', 'documents')}, ${fmt.plural(passages.length, 'passage', 'passages')}. Hover a point to preview it; click to read.`
        : `Imported ${fmt.plural(docs.length, 'document', 'documents')}, ${fmt.plural(passages.length, 'passage', 'passages')}.`;
      toast(msg);
    } finally {
      clearStatus('import');
    }
  });
}

async function trySample() {
  if (S.busy) { toast('Corpus is still working. Try again when it finishes.'); return; }
  if (!(await confirmReplace('Opening the example'))) return;
  const btn = $('emptySample');
  btn.disabled = true;
  try {
    setStatus('import', { text: 'Opening the example', fraction: null });
    let res;
    try { res = await fetch('./sample/federalist.corpus'); } catch { res = null; }
    if (!res || !res.ok) throw new Error('The example could not be loaded. Check your connection and try again.');
    const blob = await res.blob();
    await loadCorpusFile(blob, { isSample: true });
  } catch (e) {
    toast(e.message || 'The example could not be loaded.');
  } finally {
    clearStatus('import');
    btn.disabled = false;
  }
}

async function exportFlow() {
  closeMenu();
  if (!S.n) { toast('There is nothing to export yet.'); return; }
  try {
    setStatus('export', { text: 'Preparing the export', fraction: null });
    const blob = await exportCorpus({ docs: S.docs, passages: S.passages, vectors: vectors(), layout: validLayout() ? S.layout : null, meta: { ...S.meta, model: S.meta.model || MODEL.id, dims: DIMS } });
    const name = `corpus-${fmt.isoDay()}.corpus`;
    download(blob, name);
    toast(`Exported ${fmt.plural(S.docs.length, 'document', 'documents')} to ${name} (${fmt.bytes(blob.size)})`);
  } catch (e) {
    toast(e.message || 'The export failed. Try again.');
  } finally { clearStatus('export'); }
}

async function deleteFlow() {
  closeMenu();
  const items = [];
  if (S.docs.length) items.push(h('li', null, `${fmt.plural(S.docs.length, 'document', 'documents')} and ${fmt.plural(S.n, 'passage', 'passages')}, with their map`));
  items.push(h('li', null, `the downloaded reading model (up to ${fmt.bytes(MODEL.bytes.fp16)})`));
  items.push(h('li', null, 'your settings'));
  const v = await openDialog({
    title: 'Delete everything from this device?',
    body: [h('p', null, 'This deletes from this browser:'), h('ul', { class: 'del num' }, items),
      h('p', null, 'Files on your computer are not touched. This can’t be undone.')],
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete everything', value: 'ok', kind: 'danger solid' }],
  });
  if (v !== 'ok') return;
  // Stop the running job and wait for it, so nothing it does afterwards writes to a fresh database.
  S.gen++;
  S.deleting = true;
  S.queue = [];
  S.abort?.abort();
  cancelLayout();
  await S.job?.catch(() => {});
  try {
    if (S.embedder) { try { await S.embedder.deleteModelCache(); } catch (e) { console.warn(e); } try { S.embedder.dispose(); } catch { /* ignore */ } }
    else { try { const e = createEmbedder({}); await e.deleteModelCache(); e.dispose(); } catch (e) { console.warn(e); } }
    S.embedder = null; S.modelReady = false; S.modelLoading = null;
    try { await (await getStore()).clear(); } catch (e) { console.warn(e); }
    S.store = null;
    await deleteEverything();
  } catch (e) {
    toast(e.message || 'Some data could not be deleted. Close other Corpus tabs and try again.');
  }
  if (S.map) { try { S.map.destroy(); } catch { /* ignore */ } S.map = null; }
  closePanel();
  S.statuses.clear();
  S.view = 'map'; S.colourBy = 'doc'; S.searchMode = 'meaning';
  $('q').value = '';
  S.work = null;
  list.setRows([]);
  setCorpus({});
  S.deleting = false;
  renderChrome();
  renderLegend();
  toast('Deleted everything from this device');
  $('emptyFiles').focus();
}

async function aboutFlow() {
  closeMenu();
  const { auto, small } = await backendChoices();
  let info = null;
  if (S.modelReady && S.embedder) { try { info = await S.embedder.info(); } catch { info = null; } }
  let downloaded = false;
  try { downloaded = S.modelReady || await getEmbedder().isDownloaded(); } catch { downloaded = false; }
  const pref = prefs.get('backend', 'auto');
  const running = info
    ? (info.device === 'webgpu' ? `Your graphics card (WebGPU, ${info.dtype})` : `Your processor (WebAssembly, ${info.dtype})`)
    : `Not loaded yet. It would run on ${(pref === 'wasm' ? small : auto).device === 'webgpu' ? 'your graphics card' : 'your processor'}.`;
  const facts = h('dl', { class: 'facts' },
    h('dt', null, 'Model'), h('dd', null, `${MODEL.name} (sentence-transformers)`),
    h('dt', null, 'Size'), h('dd', null, `${fmt.bytes(MODEL.bytes.q8)} (8-bit), or ${fmt.bytes(MODEL.bytes.fp16)} (16-bit, for graphics cards)`),
    h('dt', null, 'Parameters'), h('dd', null, MODEL.params),
    h('dt', null, 'Licence'), h('dd', null, MODEL.licence),
    h('dt', null, 'Output'), h('dd', null, `${MODEL.dims} numbers per passage`),
    h('dt', null, 'Runs on'), h('dd', null, running),
    h('dt', null, 'Downloaded'), h('dd', null, downloaded ? 'Yes, stored in this browser' : 'Not yet'));
  const rAuto = h('input', { type: 'radio', name: 'be', value: 'auto' });
  const rWasm = h('input', { type: 'radio', name: 'be', value: 'wasm' });
  (pref === 'wasm' ? rWasm : rAuto).checked = true;
  const choice = h('fieldset', { class: 'choice' }, h('legend', null, 'Version to use'),
    h('label', null, rAuto, h('span', { class: 't' }, 'Automatic'), h('span', { class: 's' }, fmt.bytes(auto.downloadBytes)), h('span', { class: 'd' }, auto.device === 'webgpu' ? 'Uses your graphics card when it can.' : 'This device will use the processor.')),
    h('label', null, rWasm, h('span', { class: 't' }, 'Smaller download'), h('span', { class: 's' }, fmt.bytes(small.downloadBytes)), h('span', { class: 'd' }, 'Always runs on the processor.')));
  const keys = h('dl', { class: 'kbd' },
    h('dt', null, '/'), h('dd', null, 'Search'),
    h('dt', null, 'Esc'), h('dd', null, 'Close the panel, then clear the search'),
    h('dt', null, 'Arrows'), h('dd', null, 'Pan the map'),
    h('dt', null, '+ and −'), h('dd', null, 'Zoom the map; 0 resets'));
  const v = await openDialog({
    title: 'About the model',
    body: [
      h('p', null, `Corpus turns each passage into ${MODEL.dims} numbers that describe what it means, using a small sentence-embedding model. Passages with similar numbers sit near each other on the map. Everything runs on this device; the only download is the model itself, once.`),
      facts, choice,
      h('p', { class: 'note' }, h('a', { href: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2', target: '_blank', rel: 'noopener noreferrer' }, 'Read the model card on Hugging Face')),
      h('section', { class: 'sec', style: { marginTop: '6px' } }, h('h3', null, 'Keyboard'), keys),
    ],
    actions: [{ label: 'Done', value: 'ok', kind: 'pri', autofocus: true }],
  });
  const nextPref = rWasm.checked ? 'wasm' : 'auto';
  if (v !== null && nextPref !== pref) {
    if (S.busy) { toast('The new version will be used after the current job.'); }
    prefs.set('backend', nextPref);
    if (!S.busy) getEmbedder();
    toast(nextPref === 'wasm' ? 'Corpus will use the smaller download' : 'Corpus will use the graphics card when it can');
  }
}

// ---------------------------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------------------------
function openMenu() {
  const menu = $('menu'), btn = $('menuBtn');
  renderChrome();
  menu.hidden = false;
  const r = btn.getBoundingClientRect();
  menu.style.top = `${r.bottom + 6}px`;
  menu.style.right = `${Math.max(8, innerWidth - r.right)}px`;
  btn.setAttribute('aria-expanded', 'true');
  menuItems()[0]?.focus();
}
function closeMenu(returnFocus = false) {
  const menu = $('menu');
  if (menu.hidden) return;
  menu.hidden = true;
  $('menuBtn').setAttribute('aria-expanded', 'false');
  if (returnFocus) $('menuBtn').focus();
}
const menuItems = () => [...$('menu').querySelectorAll('button')].filter((b) => !b.disabled && b.offsetParent !== null);

$('menuBtn').addEventListener('click', () => ($('menu').hidden ? openMenu() : closeMenu()));
$('menu').addEventListener('keydown', (e) => {
  const items = menuItems();
  const at = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
  else if (e.key === 'Tab') closeMenu();
});
$('menu').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  closeMenu();
  ({
    add: () => $('fileInput').click(),
    folder: () => $('folderInput').click(),
    connections: () => showPanel('connections'),
    documents: () => showPanel('documents'),
    remap,
    export: exportFlow,
    import: () => $('importInput').click(),
    about: aboutFlow,
    delete: deleteFlow,
  })[act]?.();
});
document.addEventListener('pointerdown', (e) => {
  if (!$('menu').hidden && !e.target.closest('#menu') && !e.target.closest('#menuBtn')) closeMenu();
});

// ---------------------------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------------------------
function wire() {
  $('fileInput').setAttribute('accept', ACCEPT);
  const fromInput = (input) => {
    const items = filesFromInput(input.files);
    input.value = '';
    if (items.length) addFiles(items);
    else toast('No files were chosen.');
  };
  $('fileInput').addEventListener('change', (e) => fromInput(e.target));
  $('folderInput').addEventListener('change', (e) => fromInput(e.target));
  $('importInput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importFlow(f); });

  $('emptyFiles').addEventListener('click', () => $('fileInput').click());
  $('emptyFolder').addEventListener('click', () => $('folderInput').click());
  $('emptySample').addEventListener('click', trySample);
  $('addBtn').addEventListener('click', () => $('fileInput').click());
  $('connBtn').addEventListener('click', () => (panel.isOpen && S.panelView === 'connections' ? closePanel() : showPanel('connections')));
  $('panelClose').addEventListener('click', closePanel);

  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { if (S.view !== b.dataset.view) setView(b.dataset.view); });
  for (const b of document.querySelectorAll('[data-colour]')) b.addEventListener('click', () => {
    S.colourBy = b.dataset.colour;
    prefs.set('colourBy', S.colourBy);
    renderChrome();
    renderLegend();
    if (S.map && mapN()) S.map.setColors(colours(mapN()));
    if (S.view === 'list') list.refreshVisible();
    announce(`Colouring by ${b.textContent.toLowerCase()}`);
  });
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => {
    if (S.searchMode === b.dataset.mode) return;
    const query = $('q').value.trim();
    S.searchMode = b.dataset.mode;
    prefs.set('searchMode', S.searchMode);
    // Switching modes re-runs the current words in the new mode, so nothing typed is lost.
    S.filter = null; applyFilterToMap();
    if (S.highlight && S.highlight.kind !== 'docs') { S.highlight = null; applyHighlightToMap(); }
    if (panel.isOpen && S.panelView === 'results') closePanel();
    renderChrome();
    if (S.view === 'list') rebuildList();
    if (query) { if (S.searchMode === 'words') applyWords(query); else meaningSearch(query); }
    $('q').focus();
  });

  const keyToggle = $('keyToggle');
  const setKey = (open, remember = true) => {
    keyToggle.setAttribute('aria-expanded', String(open));
    $('keyBody').hidden = !open;
    $('key').classList.toggle('expanded', open);
    if (remember && !PHONE.matches) prefs.set('keyOpen', open);
    syncInsets();
    // The key's space changed: re-fit the whole map unless the reader has moved it or something is highlighted.
    if (remember && S.map && S.view === 'map' && !S.map.userMoved && !S.highlight) S.map.flyTo(null, { duration: 350 });
  };
  // On phones the key starts as a small chip so it doesn't cover the map.
  setKey(PHONE.matches ? false : prefs.get('keyOpen', true), false);
  keyToggle.addEventListener('click', () => setKey(keyToggle.getAttribute('aria-expanded') !== 'true'));

  // Search
  const q = $('q');
  $('searchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const query = q.value.trim();
    if (!query) return;
    if (S.searchMode === 'meaning') meaningSearch(query);
    else { applyWords(query); showPanel('results', null, { focus: false }); }
  });
  q.addEventListener('input', () => {
    $('qClear').hidden = !q.value;
    if (S.searchMode === 'words') applyWordsSoon();
    else if (!q.value.trim() && S.highlight && S.highlight.kind === 'meaning') clearHighlight();
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (q.value || S.highlight || S.filter) clearSearch(); else q.blur();
    }
  });
  $('qClear').addEventListener('click', () => { clearSearch(); q.focus(); });

  $('jump').addEventListener('change', (e) => {
    const idx = parseInt(e.target.value, 10);
    if (Number.isFinite(idx)) list.focusRow(idx);
    e.target.value = '';
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ($('dlg').open) return;
    if (e.key === '/' && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (q.disabled) return;
      e.preventDefault(); q.focus(); q.select();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('menu').hidden) { closeMenu(true); return; }
      if (!$('hover').hidden) hideHover();
      if (panel.isOpen) { e.preventDefault(); closePanel(); return; }
      if (S.highlight || S.filter) { e.preventDefault(); clearSearch(); }
    }
  });

  // Drag and drop anywhere, folders included.
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; $('drop').hidden = false; });
  window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) $('drop').hidden = true; });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    $('drop').hidden = true;
    const dt = e.dataTransfer;
    const one = dt.files && dt.files.length === 1 ? dt.files[0] : null;
    if (one && /\.corpus$/i.test(one.name)) { importFlow(one); return; }
    // filesFromDataTransfer must read the items synchronously inside this handler.
    filesFromDataTransfer(dt).then(addFiles, (err) => toast(err?.message || 'Those files could not be read.'));
  });

  // The list view and empty state start below the top bar, whose height varies (status line, phone layout).
  const top = $('top');
  const syncTop = () => { $('app').style.setProperty('--top-h', `${Math.ceil(top.getBoundingClientRect().height)}px`); syncInsets(); };
  if ('ResizeObserver' in window) new ResizeObserver(syncTop).observe(top);
  syncTop();

  DARK.addEventListener('change', onThemeChange);
  PHONE.addEventListener('change', () => { hideHover(); renderChrome(); });
  window.addEventListener('resize', () => { if ($('menu').hidden === false) closeMenu(); });
}

// ---------------------------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------------------------
async function boot() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
  }
  wire();
  renderChrome();
  try {
    const store = await getStore();
    const data = await store.load();
    setCorpus(data || {});
  } catch (e) {
    console.error(e);
    setCorpus({});
    toast(`Corpus couldn't open its saved data. ${e.message || ''}`.trim());
  }
  renderChrome();
  renderLegend();
  if (!S.n) return;
  if (validLayout()) {
    if (S.view === 'map') { refreshMap(); }
    else rebuildList();
    if (S.layout.full === false) setStatus('remap', { text: 'New passages sit near their closest neighbours.', action: { label: 'Re-map', fn: remap } });
    if (S.layout.n < S.n) exclusive((signal) => updateLayout(signal));
  } else {
    if (S.view === 'list') rebuildList();
    exclusive((signal) => updateLayout(signal, null, { force: true }));
  }
}

boot();
