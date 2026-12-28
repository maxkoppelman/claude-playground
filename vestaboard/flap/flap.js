/* Flap: a split-flap board renderer for the Vestaboard character set.
   Self-contained (no dependencies, no build step). Draws on a <canvas> with the 2D API.

   const f = new Flap(canvas, {rows:3, cols:15, finish:'black'});
   f.set(grid)                 // grid: rows of Vestaboard codes (0 blank, 1-26 A-Z, 63-70 colours)
   f.set(Flap.text('HELLO'))   // or lay out text
   f.setSound(true)            // synthesized flap clicks (Web Audio); call from a user gesture
   await f.whenSettled()
   Flap.png(grid, opts)        // Promise<Blob> of a still frame
   Flap.record(grid, opts)     // Promise<Blob> of the flip animation (MediaRecorder)

   Each tile turns forward through the drum in code order until it reaches its target,
   the way a real split-flap does, with staggered starts and hinge shading. */
(function (root) {
  'use strict';

  /* ---------- character set ---------- */
  const CHAR = { 0: ' ' };
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => (CHAR[i + 1] = c));
  '1234567890'.split('').forEach((c, i) => (CHAR[27 + i] = c));
  Object.assign(CHAR, { 37: '!', 38: '@', 39: '#', 40: '$', 41: '(', 42: ')', 44: '-', 46: '+', 47: '&', 48: '=', 49: ';', 50: ':', 52: "'", 53: '"', 54: '%', 55: ',', 56: '.', 59: '/', 60: '?', 62: '°' });
  const COLOR = { 63: '#e4382c', 64: '#f08a24', 65: '#f6c83b', 66: '#2e9e5b', 67: '#2f6fd6', 68: '#7b4bc4', 69: '#f4f4f1', 70: '#0b0b0c' };
  const CNAME = { 63: 'red', 64: 'orange', 65: 'yellow', 66: 'green', 67: 'blue', 68: 'violet', 69: 'white', 70: 'black', 71: 'filled' };
  // The drum: every flap, in the order a tile turns through them.
  const SEQ = Object.keys(CHAR).map(Number).concat([63, 64, 65, 66, 67, 68, 69, 70, 71]).sort((a, b) => a - b);
  const POS = {};
  SEQ.forEach((c, i) => (POS[c] = i));
  const CODE = {};
  for (const k in CHAR) CODE[CHAR[k]] = +k;
  const norm = c => (c in POS ? +c : 0);

  const FINISH = {
    black: { board: ['#1d1d20', '#0a0a0b'], rim: 'rgba(255,255,255,.07)', well: '#030304', tile: '#202023', ink: '#f2f1ec', filled: '#f2f1ec', back: '#0c0c0e', hi: 'rgba(255,255,255,.07)', lo: 'rgba(0,0,0,.30)', glyphShadow: 'rgba(0,0,0,.35)' },
    white: { board: ['#fbfbf8', '#dfded7'], rim: 'rgba(255,255,255,.9)', well: '#b9b7ae', tile: '#f7f7f3', ink: '#161616', filled: '#161616', back: '#e9e8e2', hi: 'rgba(255,255,255,.55)', lo: 'rgba(0,0,0,.10)', glyphShadow: 'rgba(0,0,0,0)' }
  };

  // Board proportions, in tile widths.
  const ASPECT = 4 / 3, GAP = 0.15, PAD = 0.62;

  // Board sizes: a Note is 3 × 15 and a Vestaboard 6 × 22; custom boards go up to MAX_ROWS × MAX_COLS.
  const MAX_ROWS = 12, MAX_COLS = 40;
  const clampInt = (v, lo, hi, d) => { v = Math.round(+v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

  const prefersReduced = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const blankGrid = (r = 3, c = 15) => Array.from({ length: r }, () => Array(c).fill(0));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- audio: one shared noise buffer, short filtered clicks ---------- */
  let noiseBuf = null;
  function getNoise(ctx) {
    if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
    const n = Math.floor(ctx.sampleRate * 0.03);
    noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    return noiseBuf;
  }

  class Flap {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = Object.assign({ rows: 3, cols: 15, finish: 'black', sound: false, backdrop: false, size: null, autoHeight: true, font: 'Archivo, "Helvetica Neue", Arial, sans-serif', reducedMotion: null, maxHeight: null, audio: 'speakers', onChange: null, onSettle: null }, Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)));
      const { rows, cols } = this.opts;
      this.rows = rows; this.cols = cols;
      this.tiles = Array.from({ length: rows * cols }, () => ({ cur: 0, tgt: 0, moving: false, start: 0, a: 0, b: 0, t0: 0, dur: 0 }));
      this.continuous = false;
      this._raf = 0; this._last = 0; this._settleWaiters = [];
      this._mq = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
      this._onMQ = () => { if (this.reduced) this._snap(); };
      if (this._mq && this._mq.addEventListener) this._mq.addEventListener('change', this._onMQ);
      this.layout();
      if (!this.opts.size && root.ResizeObserver) {
        this._ro = new ResizeObserver(() => { if (this._sized()) { this.layout(); this.draw(); } });
        this._ro.observe(canvas);
        if (canvas.parentElement) this._ro.observe(canvas.parentElement);
      }
      this.setSound(this.opts.sound);
      this.ready = (document.fonts && document.fonts.load ? document.fonts.load(`800 40px ${this.opts.font}`).catch(() => {}) : Promise.resolve())
        .then(() => { this._atlas = null; this.draw(); });
      this.draw();
    }

    get reduced() { return this.opts.reducedMotion == null ? !!(this._mq && this._mq.matches) : !!this.opts.reducedMotion; }
    get settled() { return this.tiles.every(t => !t.moving && t.cur === t.tgt); }
    get grid() { const g = blankGrid(this.rows, this.cols); this.tiles.forEach((t, i) => (g[Math.floor(i / this.cols)][i % this.cols] = t.tgt)); return g; }
    /** Width / height of the board drawing. */
    get ratio() { const { rows: r, cols: c } = this; return (c + (c - 1) * GAP + 2 * PAD) / (r * ASPECT + (r - 1) * GAP + 2 * PAD); }

    /** Show a grid. Tiles turn through the drum to reach it unless instant or reduced motion. */
    set(grid, o = {}) {
      const now = performance.now(), instant = o.instant || this.reduced;
      let changed = false;
      for (let y = 0; y < this.rows; y++) for (let x = 0; x < this.cols; x++) {
        const t = this.tiles[y * this.cols + x], c = norm(grid && grid[y] ? grid[y][x] : 0);
        if (t.tgt === c && (instant ? t.cur === c : true)) continue;
        t.tgt = c; changed = true;
        if (instant) { t.cur = c; t.moving = false; }
        else if (!t.moving && t.cur !== c) { t.start = now + x * 32 + y * 70 + Math.random() * 40; t.waiting = true; }
      }
      if (!changed) return this;
      this._announce = true;
      if (this.opts.onChange) this.opts.onChange(this.grid);
      if (instant) { this.draw(); this._settled(); } else this._kick();
      return this;
    }

    /** Change the number of rows and columns. The board redraws blank; call set() afterwards. */
    setSize(rows, cols) {
      rows = clampInt(rows, 1, MAX_ROWS, this.rows); cols = clampInt(cols, 1, MAX_COLS, this.cols);
      if (rows === this.rows && cols === this.cols) return this;
      this.rows = this.opts.rows = rows; this.cols = this.opts.cols = cols;
      this.tiles = Array.from({ length: rows * cols }, () => ({ cur: 0, tgt: 0, moving: false, start: 0, a: 0, b: 0, t0: 0, dur: 0 }));
      this.L = null; this._cw = this._ch = -1;
      this._announce = false;
      this.layout(); this.draw(); this._settled();
      if (this.opts.onChange) this.opts.onChange(this.grid);
      return this;
    }

    setFinish(f) { if (FINISH[f] && f !== this.opts.finish) { this.opts.finish = f; this._atlas = null; this._bg = null; this.draw(); } return this; }

    setSound(on) {
      this.opts.sound = !!on;
      if (on && !this.audio) {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) { this.opts.sound = false; return this; }
        const ctx = new AC();
        const out = ctx.createGain(); out.gain.value = 0.9;
        if (this.opts.audio === 'stream' && ctx.createMediaStreamDestination) { this.audioStream = ctx.createMediaStreamDestination(); out.connect(this.audioStream); }
        else out.connect(ctx.destination);
        this.audio = { ctx, out };
      }
      if (on && this.audio && this.audio.ctx.state === 'suspended') this.audio.ctx.resume().catch(() => {});
      return this;
    }

    whenSettled() { return this.settled ? Promise.resolve() : new Promise(r => this._settleWaiters.push(r)); }

    destroy() {
      cancelAnimationFrame(this._raf); this._raf = 0;
      if (this._ro) this._ro.disconnect();
      if (this._mq && this._mq.removeEventListener) this._mq.removeEventListener('change', this._onMQ);
      if (this.audio) this.audio.ctx.close().catch(() => {});
      this._settleWaiters.forEach(r => r()); this._settleWaiters = [];
    }

    /* ---------- layout ---------- */
    _sized() {
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight, p = this.canvas.parentElement ? this.canvas.parentElement.clientWidth : 0;
      if (w === this._cw && h === this._ch && p === this._pw) return false;
      this._pw = p;
      return true;
    }
    layout() {
      const fixed = this.opts.size, cv = this.canvas;
      const dpr = fixed ? 1 : Math.min(root.devicePixelRatio || 1, 2);
      if (!fixed && this.opts.autoHeight && !this.opts.backdrop) {
        cv.style.aspectRatio = this.ratio.toFixed(4);
        // a tall, narrow board would grow taller than the screen: narrow it to fit maxHeight instead
        const mh = typeof this.opts.maxHeight === 'function' ? this.opts.maxHeight() : this.opts.maxHeight;
        const avail = cv.parentElement ? cv.parentElement.clientWidth : 0;
        const w = mh && avail && avail / this.ratio > mh ? Math.floor(mh * this.ratio) + 'px' : '';
        if (cv.style.width !== w) cv.style.width = w;
      }
      const cw = fixed ? fixed[0] : cv.clientWidth || 600, ch = fixed ? fixed[1] : cv.clientHeight || Math.round(cw / this.ratio);
      this._cw = cw; this._ch = ch;
      const W = Math.max(1, Math.round(cw * dpr)), H = Math.max(1, Math.round(ch * dpr));
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      const { rows: r, cols: c } = this;
      const m = this.opts.backdrop ? Math.min(W, H) * 0.09 : 0;
      const RW = c + (c - 1) * GAP + 2 * PAD, RH = r * ASPECT + (r - 1) * GAP + 2 * PAD;
      const u = Math.max(4, Math.min((W - 2 * m) / RW, (H - 2 * m) / RH));
      const tw = Math.floor(u), th = Math.round(u * ASPECT / 2) * 2, g = Math.max(1, Math.round(u * GAP));
      const bw = Math.round(c * tw + (c - 1) * g + 2 * u * PAD), bh = Math.round(r * th + (r - 1) * g + 2 * u * PAD);
      const bx = Math.round((W - bw) / 2), by = Math.round((H - bh) / 2);
      const px = bx + Math.round((bw - (c * tw + (c - 1) * g)) / 2), py = by + Math.round((bh - (r * th + (r - 1) * g)) / 2);
      const L = { W, H, dpr, u, tw, th, hh: th / 2, g, bw, bh, bx, by, px, py, rad: Math.round(u * 0.55), trad: Math.max(1, Math.round(tw * 0.07)) };
      const old = this.L;
      this.L = L;
      if (!old || old.tw !== tw || old.th !== th) this._atlas = null;
      this._bg = null;
      if (!fixed && !this.opts.backdrop) cv.style.borderRadius = (L.rad / dpr) + 'px';
    }

    /* ---------- cached layers ---------- */
    _rr(ctx, x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else { ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); } }

    _makeBg() {
      const L = this.L, F = FINISH[this.opts.finish] || FINISH.black;
      const cv = document.createElement('canvas'); cv.width = L.W; cv.height = L.H;
      const x = cv.getContext('2d');
      if (this.opts.backdrop) { x.fillStyle = F.back; x.fillRect(0, 0, L.W, L.H); x.save(); x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = L.u * 2.2; x.shadowOffsetY = L.u * 0.9; }
      const gr = x.createLinearGradient(L.bx, L.by, L.bx + L.bw * 0.35, L.by + L.bh);
      gr.addColorStop(0, F.board[0]); gr.addColorStop(1, F.board[1]);
      x.fillStyle = gr; this._rr(x, L.bx, L.by, L.bw, L.bh, L.rad); x.fill();
      if (this.opts.backdrop) x.restore();
      // a fine top rim catches the light
      x.save(); this._rr(x, L.bx, L.by, L.bw, L.bh, L.rad); x.clip();
      x.strokeStyle = F.rim; x.lineWidth = Math.max(1, L.dpr); this._rr(x, L.bx + 0.5, L.by + 0.5, L.bw - 1, L.bh - 1, L.rad); x.stroke(); x.restore();
      // the slot behind each tile
      x.fillStyle = F.well;
      const e = Math.max(1, Math.round(L.tw * 0.035));
      for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
        const tx = L.px + c * (L.tw + L.g), ty = L.py + r * (L.th + L.g);
        this._rr(x, tx - e, ty - e, L.tw + 2 * e, L.th + 2 * e, L.trad + e); x.fill();
      }
      this._bg = cv;
    }

    _makeAtlas() {
      const L = this.L, F = FINISH[this.opts.finish] || FINISH.black, { tw, th, hh } = L;
      const per = 8, rowsN = Math.ceil(SEQ.length / per);
      const cv = document.createElement('canvas'); cv.width = per * tw; cv.height = rowsN * th;
      const x = cv.getContext('2d');
      const fs = Math.round(th * 0.64);
      x.font = `800 ${fs}px ${this.opts.font}`;
      if ('fontStretch' in x) { try { x.fontStretch = 'semi-expanded'; } catch (e) {} }
      x.textAlign = 'center'; x.textBaseline = 'alphabetic';
      const m = x.measureText('H'), cap = m.actualBoundingBoxAscent || fs * 0.72;
      const seam = Math.max(1, Math.round(th * 0.016));
      this._pos = {};
      SEQ.forEach((code, i) => {
        const ox = (i % per) * tw, oy = Math.floor(i / per) * th;
        this._pos[code] = [ox, oy];
        x.save(); this._rr(x, ox, oy, tw, th, L.trad); x.clip();
        x.fillStyle = code === 71 ? F.filled : COLOR[code] || F.tile; x.fillRect(ox, oy, tw, th);
        const ch = CHAR[code];
        if (ch && ch !== ' ') {
          x.fillStyle = F.ink; x.shadowColor = F.glyphShadow; x.shadowBlur = th * 0.02; x.shadowOffsetY = th * 0.01;
          x.fillText(ch, ox + tw / 2, oy + hh + cap / 2);
          x.shadowColor = 'transparent';
        }
        // each half is a curved card: lit from above, shaded under the hinge
        let gr = x.createLinearGradient(0, oy, 0, oy + hh);
        gr.addColorStop(0, F.hi); gr.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = gr; x.fillRect(ox, oy, tw, hh);
        gr = x.createLinearGradient(0, oy + hh, 0, oy + th);
        gr.addColorStop(0, F.lo); gr.addColorStop(0.35, 'rgba(0,0,0,.03)'); gr.addColorStop(1, 'rgba(0,0,0,.08)');
        x.fillStyle = gr; x.fillRect(ox, oy + hh, tw, hh);
        x.restore();
        // the split between the two flaps, with the hinge pins showing at each end
        x.save(); x.globalCompositeOperation = 'destination-out';
        x.fillRect(ox, oy + hh - Math.floor(seam / 2), tw, seam);
        const pin = Math.max(1, Math.round(tw * 0.05));
        x.fillRect(ox, oy + hh - seam * 1.5, pin, seam * 3); x.fillRect(ox + tw - pin, oy + hh - seam * 1.5, pin, seam * 3);
        x.restore();
      });
      this._atlas = cv;
    }

    /* ---------- animation ---------- */
    _kick() { if (!this._raf) { this._last = performance.now(); this._raf = requestAnimationFrame(t => this._frame(t)); } }

    _dur(t) {
      const left = (POS[t.tgt] - POS[t.cur] + SEQ.length) % SEQ.length;
      return left <= 1 ? 120 : left <= 3 ? 85 : 46;
    }

    _snap() { this.tiles.forEach(t => { t.cur = t.tgt; t.moving = false; t.waiting = false; }); this.draw(); }

    _frame(now) {
      this._raf = 0;
      // after a hidden tab or a long stall, jump to the end instead of playing catch-up
      if (now - this._last > 600 && !this.continuous) this._snap(); // never while recording
      this._last = now;
      let busy = false, steps = 0;
      for (const t of this.tiles) {
        if (t.waiting) {
          if (now < t.start) { busy = true; continue; }
          t.waiting = false;
          if (t.cur === t.tgt) continue;
          t.moving = true; t.a = t.cur; t.b = SEQ[(POS[t.cur] + 1) % SEQ.length]; t.t0 = t.start; t.dur = this._dur(t) + 30;
        }
        if (!t.moving) continue;
        while (now - t.t0 >= t.dur) {
          t.cur = t.b; steps++;
          if (t.cur === t.tgt) { t.moving = false; break; }
          t.t0 += t.dur; t.a = t.cur; t.b = SEQ[(POS[t.cur] + 1) % SEQ.length]; t.dur = this._dur(t);
        }
        if (t.moving) busy = true;
      }
      if (steps) this._click(steps);
      this.draw(now);
      if (busy || this.continuous) this._raf = requestAnimationFrame(t => this._frame(t));
      if (!busy) this._settled();
    }

    _settled() {
      if (!this.settled) return;
      const w = this._settleWaiters; this._settleWaiters = [];
      w.forEach(r => r());
      if (this._announce) { this._announce = false; if (this.opts.onSettle) this.opts.onSettle(this.grid); }
    }

    _click(n) {
      if (!this.opts.sound || !this.audio || this.reduced) return;
      const { ctx, out } = this.audio;
      if (ctx.state !== 'running') return;
      const buf = getNoise(ctx), k = Math.min(3, n);
      for (let i = 0; i < k; i++) {
        const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = 0.8 + Math.random() * 0.5;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800 + Math.random() * 1600; bp.Q.value = 1.1;
        const g = ctx.createGain(); const at = ctx.currentTime + i * 0.004 + Math.random() * 0.006;
        g.gain.setValueAtTime(Math.min(0.5, 0.11 * Math.sqrt(n / k)), at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.035);
        s.connect(bp).connect(g).connect(out); s.start(at); s.stop(at + 0.04);
      }
    }

    /* ---------- drawing ---------- */
    drawNow() { this.draw(performance.now()); }

    draw(now = performance.now()) {
      if (!this.L) return;
      if (!this._bg) this._makeBg();
      if (!this._atlas) this._makeAtlas();
      const ctx = this.ctx, L = this.L;
      ctx.clearRect(0, 0, L.W, L.H);
      ctx.drawImage(this._bg, 0, 0);
      for (let i = 0; i < this.tiles.length; i++) {
        const t = this.tiles[i], X = L.px + (i % this.cols) * (L.tw + L.g), Y = L.py + Math.floor(i / this.cols) * (L.th + L.g);
        if (!t.moving) { const [sx, sy] = this._pos[t.cur]; ctx.drawImage(this._atlas, sx, sy, L.tw, L.th, X, Y, L.tw, L.th); continue; }
        this._drawFlip(t, X, Y, Math.min(1, Math.max(0, (now - t.t0) / t.dur)));
      }
    }

    // Draw half a tile (top or bottom), optionally scaled toward the hinge and darkened.
    // The shade is a path the shape of the half (rounded on its outer corners), so no offscreen pass is needed.
    _half(code, bottom, dx, dy, dw, dh, dark) {
      const L = this.L, [sx, sy] = this._pos[code], ctx = this.ctx;
      if (dh < 0.5) return;
      ctx.drawImage(this._atlas, sx, sy + (bottom ? L.hh : 0), L.tw, L.hh, dx, dy, dw, dh);
      if (dark <= 0.01) return;
      const r = Math.min(L.trad, dh / 2);
      ctx.fillStyle = `rgba(0,0,0,${dark.toFixed(3)})`;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(dx, dy, dw, dh, bottom ? [0, 0, r, r] : [r, r, 0, 0]); else ctx.rect(dx, dy, dw, dh);
      ctx.fill();
    }

    _drawFlip(t, X, Y, p) {
      const L = this.L, hh = L.hh, tw = L.tw, mid = Y + hh;
      const shade = this.opts.finish === 'white' ? 0.32 : 0.6;
      if (p < 0.5) {
        const s = Math.cos(p * Math.PI);                      // 1 → 0 as the flap falls toward you
        this._half(t.b, false, X, Y, tw, hh, 0.35 * shade * s);  // the next flap, still in the flap's shadow
        this._half(t.a, true, X, mid, tw, hh, 0);
        const w = tw * (1 + 0.06 * (1 - s)), h = hh * s;      // the edge nearest you looks wider
        this._half(t.a, false, X - (w - tw) / 2, mid - h, w, h, shade * (1 - s));
      } else {
        const s = -Math.cos(p * Math.PI);                     // 0 → 1 as it lands
        this._half(t.b, false, X, Y, tw, hh, 0);
        this._half(t.a, true, X, mid, tw, hh, 0.5 * shade * (1 - s)); // the falling flap's shadow
        const w = tw * (1 + 0.06 * (1 - s)), h = hh * s;
        this._half(t.b, true, X - (w - tw) / 2, mid, w, h, 0.8 * shade * (1 - s));
      }
    }

    /** Current frame as a Blob. */
    toBlob(type = 'image/png') { return new Promise((res, rej) => this.canvas.toBlob(b => (b ? res(b) : rej(new Error('toBlob failed'))), type)); }
  }

  /* ---------- helpers ---------- */
  Flap.CHAR = CHAR; Flap.CODE = CODE; Flap.COLOR = COLOR; Flap.SEQ = SEQ;
  Flap.blank = blankGrid;
  Flap.MAX_ROWS = MAX_ROWS; Flap.MAX_COLS = MAX_COLS;
  /** A safe {rows, cols} from any input, falling back to 3 × 15. */
  Flap.size = (rows, cols) => ({ rows: clampInt(rows, 1, MAX_ROWS, 3), cols: clampInt(cols, 1, MAX_COLS, 15) });

  /** Put a grid on a board of another size. A grid that fits is centred (and unchanged at the same size);
      one that doesn't is cropped around its content, so the words stay on the board. */
  Flap.fit = function (grid, rows, cols) {
    const out = blankGrid(rows, cols);
    if (!grid || !grid.length) return out;
    const sr = grid.length, sc = Math.max(...grid.map(r => (r ? r.length : 0)));
    let y0 = Infinity, y1 = -1, x0 = Infinity, x1 = -1;
    const rowHas = [], colHas = [];
    grid.forEach((r, y) => (r || []).forEach((c, x) => { if (norm(c)) { rowHas[y] = colHas[x] = true; y0 = Math.min(y0, y); y1 = Math.max(y1, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); } }));
    if (y1 < 0) return out;
    // offset from source index to target index along one axis
    const axis = (src, dst, a, b, has) => {
      if (src <= dst) return Math.floor((dst - src) / 2);
      const span = b - a + 1, clamp = v => Math.min(src - dst, Math.max(0, v));
      let w = Math.round((a + b + 1) / 2 - dst / 2);
      if (span <= dst) w = Math.min(a, Math.max(b - dst + 1, w));
      w = clamp(w);
      // if the window landed on a gap between words, move it to the nearest content
      let any = false;
      for (let i = w; i < w + dst; i++) if (has[i]) { any = true; break; }
      if (!any) {
        const mid = w + (dst - 1) / 2;
        let best = a;
        for (let i = a; i <= b; i++) if (has[i] && Math.abs(i - mid) < Math.abs(best - mid)) best = i;
        w = clamp(best - Math.floor((dst - 1) / 2));
      }
      return -w;
    };
    const oy = axis(sr, rows, y0, y1, rowHas), ox = axis(sc, cols, x0, x1, colHas);
    grid.forEach((r, y) => (r || []).forEach((c, x) => {
      const ty = y + oy, tx = x + ox;
      if (ty >= 0 && ty < rows && tx >= 0 && tx < cols) out[ty][tx] = norm(c);
    }));
    return out;
  };

  /** Lay text out on the board: uppercase, word-wrapped, centred both ways. Newlines start a new row. */
  Flap.text = function (text, o = {}) {
    const rows = o.rows || 3, cols = o.cols || 15, out = [];
    for (const para of String(text || '').toUpperCase().replace(/\r/g, '').split('\n')) {
      const words = para.split(/\s+/).map(w => w.split('').filter(c => c in CODE).join('')).filter(Boolean);
      let line = '';
      for (let w of words) {
        while (w.length > cols) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, cols)); w = w.slice(cols); }
        if (!w) continue;
        if (!line) line = w; else if ((line + ' ' + w).length <= cols) line += ' ' + w; else { out.push(line); line = w; }
      }
      out.push(line);
    }
    while (out.length > 1 && !out[out.length - 1]) out.pop();
    const lines = out.slice(0, rows), top = Math.floor((rows - lines.length) / 2);
    const g = blankGrid(rows, cols);
    lines.forEach((s, i) => { const l = Math.floor((cols - s.length) / 2); s.split('').forEach((c, j) => (g[top + i][l + j] = CODE[c])); });
    return g;
  };

  /** Plain-language description of a grid, for screen readers. */
  Flap.describe = function (grid) {
    const parts = [];
    grid.forEach(r => {
      const txt = r.map(c => CHAR[c] || ' ').join('').trim().replace(/\s+/g, ' ');
      const p = txt || (r.some(c => CNAME[c]) ? 'colour tiles' : '');
      if (p && parts[parts.length - 1] !== p) parts.push(p);
    });
    return parts.length ? parts.join(', ') : 'blank';
  };

  /** Compact URL-safe encoding: two base-36 characters per tile. */
  Flap.encode = grid => grid.flat().map(c => norm(c).toString(36).padStart(2, '0')).join('');
  Flap.decode = function (s, rows = 3, cols = 15) {
    if (typeof s !== 'string' || s.length !== rows * cols * 2 || /[^0-9a-z]/i.test(s)) return null;
    const g = blankGrid(rows, cols);
    for (let i = 0; i < rows * cols; i++) g[Math.floor(i / cols)][i % cols] = norm(parseInt(s.substr(i * 2, 2), 36));
    return g;
  };

  /** Best video type this browser can record, or '' if none. */
  Flap.videoType = function () {
    const MR = root.MediaRecorder;
    if (!MR || !MR.isTypeSupported || !root.HTMLCanvasElement || !HTMLCanvasElement.prototype.captureStream) return '';
    return ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MR.isTypeSupported(t)) || '';
  };

  function offscreen(o) {
    const cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1';
    document.body.appendChild(cv);
    const f = new Flap(cv, { rows: o.rows, cols: o.cols, finish: o.finish || 'black', backdrop: true, size: [o.width || 1920, o.height || 1080], sound: !!o.sound, audio: 'stream', reducedMotion: false });
    return { cv, f };
  }

  /** A still image of a grid on a backdrop. Resolves to a PNG Blob. */
  Flap.png = async function (grid, o = {}) {
    const { cv, f } = offscreen(o);
    try { await f.ready; f.set(grid, { instant: true }); f.drawNow(); return await f.toBlob('image/png'); }
    finally { f.destroy(); cv.remove(); }
  };

  /** Record the board flipping from `from` (blank by default) to `grid`. Resolves to a video Blob. */
  Flap.record = async function (grid, o = {}) {
    const type = Flap.videoType();
    if (!type) throw new Error('Video recording is not supported in this browser');
    const { cv, f } = offscreen(o); // created synchronously so the AudioContext counts as user-started
    try {
      await f.ready;
      f.set(o.from || blankGrid(f.rows, f.cols), { instant: true });
      f.continuous = true; f._kick();
      const stream = cv.captureStream(o.fps || 60);
      if (f.audioStream) f.audioStream.stream.getAudioTracks().forEach(t => stream.addTrack(t));
      const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: o.bitrate || 6e6 });
      const chunks = [];
      rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      const stopped = new Promise(r => (rec.onstop = r));
      rec.start(250);
      await sleep(o.lead == null ? 700 : o.lead);
      f.set(grid);
      await sleep(80);
      await Promise.race([f.whenSettled(), sleep(15000)]);
      await sleep(o.hold == null ? 1800 : o.hold);
      rec.stop(); await stopped;
      stream.getTracks().forEach(t => t.stop());
      return new Blob(chunks, { type: type.split(';')[0] });
    } finally { f.continuous = false; f.destroy(); cv.remove(); }
  };

  root.Flap = Flap;
})(typeof window !== 'undefined' ? window : this);
