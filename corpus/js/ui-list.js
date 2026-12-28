// A virtualised list with fixed row heights per row type, so 50,000 passages scroll smoothly.
// Rows are absolutely positioned inside a spacer; only the visible window (plus overscan) is in the DOM.
// Rendered rows are keyed by row index so a focused button survives scrolling (keyboard users can
// Tab through the list: the browser scrolls the focused row into view, which renders the next rows).

export class ListView {
  // scroller: the overflow element; spacer: the positioned container (role="list")
  // heightOf(row) -> px; render(row, index) -> HTMLElement
  constructor(scroller, spacer, { heightOf, render, overscan = 600 }) {
    this.scroller = scroller;
    this.spacer = spacer;
    this.heightOf = heightOf;
    this.renderRow = render;
    this.overscan = overscan;
    this.rows = [];
    this.offsets = new Float64Array(1);
    this.live = new Map(); // row index -> element
    this.queued = false;
    this.scroller.addEventListener('scroll', () => this.schedule(), { passive: true });
    if ('ResizeObserver' in window) new ResizeObserver(() => this.schedule()).observe(this.scroller);
  }

  setRows(rows, { keepScroll = false } = {}) {
    // Remember what had focus so it can be restored if that row still exists.
    const active = document.activeElement;
    let focusKey = null, focusRole = null;
    if (active && this.spacer.contains(active)) {
      const rowEl = active.closest('[data-key]');
      focusKey = rowEl?.dataset.key ?? null;
      focusRole = active.dataset.role ?? null;
    }
    this.rows = rows;
    const off = new Float64Array(rows.length + 1);
    for (let i = 0; i < rows.length; i++) off[i + 1] = off[i] + this.heightOf(rows[i]);
    this.offsets = off;
    this.spacer.style.height = off[rows.length] + 'px';
    for (const el of this.live.values()) el.remove();
    this.live.clear();
    if (!keepScroll) this.scroller.scrollTop = 0;
    this.render();
    if (focusKey !== null) {
      const idx = rows.findIndex((r) => rowKey(r) === focusKey);
      if (idx >= 0) {
        this.scrollToRow(idx, { onlyIfHidden: true });
        const el = this.live.get(idx);
        const target = el && (focusRole ? el.querySelector(`[data-role="${focusRole}"]`) : null);
        (target || el?.querySelector('button'))?.focus({ preventScroll: true });
      }
    }
  }

  schedule() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.render(); });
  }

  // Binary search: first row whose bottom edge is below y.
  rowAt(y) {
    const off = this.offsets;
    let lo = 0, hi = this.rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (off[mid + 1] <= y) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  render() {
    const n = this.rows.length;
    if (!n || this.scroller.offsetParent === null) { if (!n) { for (const el of this.live.values()) el.remove(); this.live.clear(); } return; }
    const top = this.scroller.scrollTop - this.overscan;
    const bottom = this.scroller.scrollTop + this.scroller.clientHeight + this.overscan;
    const first = this.rowAt(Math.max(0, top));
    let last = this.rowAt(Math.max(0, bottom));
    if (last < n - 1) last++;
    const focused = document.activeElement;
    for (const [i, el] of this.live) {
      if (i < first || i > last) {
        // Keep the row holding focus in the DOM so focus isn't lost mid-scroll.
        if (focused && el.contains(focused)) continue;
        el.remove();
        this.live.delete(i);
      }
    }
    const frag = document.createDocumentFragment();
    for (let i = first; i <= last; i++) {
      if (this.live.has(i)) continue;
      const row = this.rows[i];
      const el = this.renderRow(row, i);
      el.style.top = this.offsets[i] + 'px';
      el.style.height = this.heightOf(row) + 'px';
      el.dataset.key = rowKey(row);
      el.setAttribute('aria-setsize', String(n));
      el.setAttribute('aria-posinset', String(i + 1));
      this.live.set(i, el);
      frag.append(el);
    }
    if (frag.childNodes.length) this.spacer.append(frag);
  }

  scrollToRow(index, { onlyIfHidden = false, align = 'start' } = {}) {
    if (index < 0 || index >= this.rows.length) return;
    const y = this.offsets[index], hgt = this.offsets[index + 1] - y;
    const st = this.scroller.scrollTop, ch = this.scroller.clientHeight;
    if (onlyIfHidden && y >= st && y + hgt <= st + ch) return;
    this.scroller.scrollTop = align === 'center' ? Math.max(0, y - (ch - hgt) / 2) : y;
    this.render();
  }

  findRow(pred) { return this.rows.findIndex(pred); }

  // Focus the first button inside a row, rendering it first if needed.
  focusRow(index, role) {
    this.scrollToRow(index, { onlyIfHidden: true, align: 'center' });
    const el = this.live.get(index);
    const target = el && ((role && el.querySelector(`[data-role="${role}"]`)) || el.querySelector('button, [tabindex]'));
    target?.focus({ preventScroll: true });
  }

  refreshVisible() {
    for (const el of this.live.values()) el.remove();
    this.live.clear();
    this.render();
  }
}

function rowKey(r) {
  if (r.t === 'p') return 'p' + r.i;
  return r.t + ':' + (r.key ?? r.label ?? '');
}
