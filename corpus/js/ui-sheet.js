// The side panel. On desktop it is a margin column that slides in from the right; on phones it
// is a bottom sheet with three snap points (peek, half, full) that can be dragged by its handle or header.

const PHONE = window.matchMedia('(max-width: 899px)');
const SNAPS = ['peek', 'half', 'full'];

export class Panel {
  constructor(el, { handle, head, onLayout }) {
    this.el = el;
    this.handle = handle;
    this.head = head;
    this.onLayout = onLayout || (() => {});
    this.isOpen = false;
    this.snap = 'half';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.inert = true;

    this.handle.addEventListener('click', () => {
      if (this.dragMoved) return;
      this.setSnap(this.snap === 'full' ? 'half' : this.snap === 'half' ? 'full' : 'half');
    });
    this.handle.addEventListener('keydown', (e) => {
      const i = SNAPS.indexOf(this.snap);
      if (e.key === 'ArrowUp') { e.preventDefault(); this.setSnap(SNAPS[Math.min(2, i + 1)]); }
      if (e.key === 'ArrowDown') { e.preventDefault(); this.setSnap(SNAPS[Math.max(0, i - 1)]); }
    });
    for (const target of [this.handle, this.head]) this.bindDrag(target);
    PHONE.addEventListener('change', () => { this.measure(); this.onLayout(); });
    window.addEventListener('resize', () => { if (this.phone) this.measure(); });
    this.measure();
  }

  get phone() { return PHONE.matches; }

  heights() {
    const vh = window.innerHeight;
    const top = document.getElementById('top');
    const topH = top ? top.getBoundingClientRect().height : 110;
    const full = Math.max(260, vh - Math.min(topH, vh * 0.2) - 8);
    return { full, half: Math.min(full, Math.round(vh * 0.52)), peek: Math.min(full, 150) };
  }

  measure() {
    const hs = this.heights();
    this.el.style.setProperty('--sheet-full', hs.full + 'px');
    this.el.style.setProperty('--sheet-h', hs[this.snap] + 'px');
  }

  setSnap(snap) {
    this.snap = snap;
    this.measure();
    this.handle.setAttribute('aria-label', snap === 'full' ? 'Shrink panel' : 'Expand panel');
  }

  open({ snap } = {}) {
    if (snap) this.snap = snap;
    else if (!this.isOpen && this.phone) this.snap = 'half';
    this.measure();
    this.isOpen = true;
    this.el.classList.add('open');
    this.el.removeAttribute('aria-hidden');
    this.el.inert = false;
    this.onLayout();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.classList.remove('open');
    this.el.setAttribute('aria-hidden', 'true');
    this.el.inert = true;
    this.onLayout();
  }

  bindDrag(target) {
    let startY = 0, startH = 0, pid = null, lastY = 0, lastT = 0, vel = 0;
    target.addEventListener('pointerdown', (e) => {
      if (!this.phone || !this.isOpen) return;
      if (e.target.closest('button') && e.target.closest('button') !== this.handle) return;
      pid = e.pointerId;
      startY = lastY = e.clientY;
      lastT = performance.now();
      vel = 0;
      startH = this.heights()[this.snap];
      this.dragMoved = false;
      target.setPointerCapture(pid);
    });
    target.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid) return;
      const dy = e.clientY - startY;
      if (!this.dragMoved && Math.abs(dy) < 4) return;
      this.dragMoved = true;
      this.el.classList.add('dragging');
      const hs = this.heights();
      const hNow = Math.max(60, Math.min(hs.full, startH - dy));
      this.el.style.setProperty('--sheet-h', hNow + 'px');
      const t = performance.now();
      vel = (e.clientY - lastY) / Math.max(1, t - lastT);
      lastY = e.clientY; lastT = t;
    });
    const end = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      this.el.classList.remove('dragging');
      if (!this.dragMoved) return;
      const hs = this.heights();
      const cur = parseFloat(this.el.style.getPropertyValue('--sheet-h')) || hs[this.snap];
      // A quick flick down past peek closes; otherwise snap to the nearest stop, nudged by velocity.
      if (vel > 0.9 && this.snap === 'peek') { this.close(); this.el.dispatchEvent(new CustomEvent('sheetclose')); }
      else {
        const projected = cur - vel * 180;
        let best = 'half', bd = Infinity;
        for (const s of SNAPS) { const d = Math.abs(hs[s] - projected); if (d < bd) { bd = d; best = s; } }
        if (projected < hs.peek * 0.55) { this.close(); this.el.dispatchEvent(new CustomEvent('sheetclose')); }
        else this.setSnap(best);
      }
      setTimeout(() => { this.dragMoved = false; }, 0);
    };
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }
}
